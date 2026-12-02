import { createHash } from 'crypto'
import { getArchiveProvider } from '@/modules/archives/providers'
import type {
  ArchiveImportInput,
  ArchiveImportResult,
  ArchiveImportSummary,
  ArchiveImportStatus,
  NormalizedArchive,
} from '@/modules/archives/types'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'

type AdminClient = SupabaseClient<Database>

function buildSummary(normalized: NormalizedArchive, dryRun: boolean): ArchiveImportSummary {
  const channels = normalized.spaces.reduce((acc, space) => acc + space.channels.length, 0)
  const messages = normalized.spaces.reduce(
    (acc, space) => acc + space.channels.reduce((inner, channel) => inner + channel.messages.length, 0),
    0
  )
  const attachments = normalized.spaces.reduce(
    (acc, space) =>
      acc +
      space.channels.reduce(
        (inner, channel) =>
          inner + channel.messages.reduce((msgAcc, msg) => msgAcc + msg.attachments.length, 0),
        0
      ),
    0
  )

  return {
    provider: normalized.provider,
    sourceName: normalized.sourceName,
    spaces: normalized.spaces.length,
    channels,
    messages,
    attachments,
    dryRun,
  }
}

export async function createImportJob(
  admin: AdminClient,
  createdBy: string,
  input: ArchiveImportInput
) {
  const payloadHash = createHash('sha256').update(input.provider).update(input.sourceName).update(input.jsonPayload).digest('hex')
  const idempotencyKey = payloadHash
  const { data: existing } = await admin
    .from('archive_import_jobs')
    .select('id')
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle()

  if (existing?.id) return existing.id

  const requestedId =
    input.jobId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.jobId) ? input.jobId : undefined

  const { data, error } = await admin
    .from('archive_import_jobs')
    .insert({
      ...(requestedId ? { id: requestedId } : {}),
      provider: input.provider,
      source_name: input.sourceName,
      status: 'queued',
      dry_run: input.dryRun,
      idempotency_key: idempotencyKey,
      input_filename: input.inputFilename || null,
      created_by: createdBy,
    })
    .select('id')
    .single()

  if (error || !data?.id) {
    throw new Error(error?.message || 'Failed to create archive import job')
  }
  return data.id
}

async function setJobStatus(
  admin: AdminClient,
  jobId: string,
  status: ArchiveImportStatus,
  patch: Partial<Database['public']['Tables']['archive_import_jobs']['Update']> = {}
) {
  const update: Database['public']['Tables']['archive_import_jobs']['Update'] = {
    status,
    ...patch,
  }
  if (status === 'running') {
    update.started_at = new Date().toISOString()
    update.error_text = null
  }
  if (status === 'completed' || status === 'failed') {
    update.finished_at = new Date().toISOString()
  }
  await admin.from('archive_import_jobs').update(update).eq('id', jobId)
}

async function persistNormalizedArchive(
  admin: AdminClient,
  createdBy: string,
  normalized: NormalizedArchive
): Promise<string> {
  const { data: source, error: sourceError } = await admin
    .from('archive_sources')
    .insert({
      provider: normalized.provider,
      source_name: normalized.sourceName,
      source_external_id: normalized.sourceExternalId || null,
      imported_by: createdBy,
      metadata: normalized.metadata,
    })
    .select('id')
    .single()
  if (sourceError || !source?.id) {
    throw new Error(sourceError?.message || 'Failed to create archive source')
  }

  for (let spaceIndex = 0; spaceIndex < normalized.spaces.length; spaceIndex += 1) {
    const space = normalized.spaces[spaceIndex]
    const { data: savedSpace, error: spaceError } = await admin
      .from('archive_spaces')
      .upsert(
        {
          source_id: source.id,
          name: space.name,
          external_id: space.externalId || null,
          position: Number.isFinite(space.position) ? Number(space.position) : spaceIndex,
        },
        { onConflict: 'source_id,external_id' }
      )
      .select('id')
      .single()
    if (spaceError || !savedSpace?.id) {
      throw new Error(spaceError?.message || `Failed to upsert archive space ${space.name}`)
    }

    for (let channelIndex = 0; channelIndex < space.channels.length; channelIndex += 1) {
      const channel = space.channels[channelIndex]
      const { data: savedChannel, error: channelError } = await admin
        .from('archive_channels')
        .upsert(
          {
            source_id: source.id,
            space_id: savedSpace.id,
            name: channel.name,
            external_id: channel.externalId || null,
            topic: channel.topic || null,
            position: Number.isFinite(channel.position) ? Number(channel.position) : channelIndex,
            message_count: channel.messages.length,
          },
          { onConflict: 'source_id,external_id' }
        )
        .select('id')
        .single()
      if (channelError || !savedChannel?.id) {
        throw new Error(channelError?.message || `Failed to upsert archive channel ${channel.name}`)
      }

      for (const message of channel.messages) {
        const { data: savedMessage, error: messageError } = await admin
          .from('archive_messages')
          .upsert(
            {
              source_id: source.id,
              channel_id: savedChannel.id,
              external_id: message.externalId,
              author_external_id: message.authorExternalId || null,
              author_name: message.authorName,
              author_avatar_url: message.authorAvatarUrl || null,
              content: message.content,
              message_created_at: message.messageCreatedAt,
              raw_payload: message.rawPayload,
            },
            { onConflict: 'channel_id,external_id' }
          )
          .select('id')
          .single()
        if (messageError || !savedMessage?.id) {
          throw new Error(messageError?.message || `Failed to upsert archive message ${message.externalId}`)
        }

        if (message.attachments.length > 0) {
          const rows = message.attachments.map((attachment: NonNullable<(typeof message)['attachments']>[number]) => ({
            source_id: source.id,
            channel_id: savedChannel.id,
            message_id: savedMessage.id,
            external_id: attachment.externalId || null,
            kind: attachment.kind,
            file_name: attachment.fileName || null,
            mime_type: attachment.mimeType || null,
            file_size_bytes: attachment.fileSizeBytes ?? null,
            remote_url: attachment.remoteUrl || null,
            storage_path: null,
          }))
          const { error: attachmentError } = await admin.from('archive_attachments').insert(rows)
          if (attachmentError) {
            throw new Error(attachmentError.message || `Failed to insert attachments for ${message.externalId}`)
          }
        }
      }
    }
  }

  return source.id
}

export async function runArchiveImport(
  admin: AdminClient,
  createdBy: string,
  input: ArchiveImportInput
): Promise<{ jobId: string; result: ArchiveImportResult; sourceId: string | null }> {
  const jobId = await createImportJob(admin, createdBy, input)
  await setJobStatus(admin, jobId, 'running')
  try {
    const adapter = getArchiveProvider(input.provider)
    const result = adapter.normalize({
      sourceName: input.sourceName,
      payload: input.jsonPayload,
    })
    const summary = buildSummary(result.normalized, input.dryRun)

    if (input.dryRun) {
      await setJobStatus(admin, jobId, 'completed', {
        summary,
      })
      return { jobId, result: { ...result, summary }, sourceId: null }
    }

    const sourceId = await persistNormalizedArchive(admin, createdBy, result.normalized)
    await setJobStatus(admin, jobId, 'completed', {
      summary,
      source_id: sourceId,
    })
    return { jobId, result: { ...result, summary }, sourceId }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Archive import failed'
    await setJobStatus(admin, jobId, 'failed', { error_text: message })
    throw error
  }
}
