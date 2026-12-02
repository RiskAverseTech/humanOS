import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { ArchiveMessagesFeed } from '../archive-messages-feed'
import { ArchiveContinuationPanel } from '../archive-continuation-panel'
import { ArchiveAiPanel } from '../archive-ai-panel'
import { getAvailableModels } from '@/lib/ai/prompts'
import styles from '../archives.module.css'

type ChannelPageProps = {
  params: Promise<{ channelId: string }>
  searchParams: Promise<{ order?: string }>
}

type ArchiveMessageRow = {
  id: string
  author_name: string
  content: string
  message_created_at: string
}

type ArchiveAttachmentRow = {
  id: string
  message_id: string
  kind: string
  file_name: string | null
  remote_url: string | null
  mime_type: string | null
}

async function fetchChannelMessagesChunk(
  supabase: Awaited<ReturnType<typeof createClient>>,
  channelId: string,
  order: 'asc' | 'desc',
  offset: number,
  limit: number
): Promise<ArchiveMessageRow[]> {
  const from = offset
  const to = offset + limit - 1
  const { data, error } = await supabase
    .from('archive_messages')
    .select('id, author_name, content, message_created_at')
    .eq('channel_id', channelId)
    .order('message_created_at', { ascending: order === 'asc' })
    .range(from, to)

  if (error) throw new Error(error.message)
  return (data ?? []) as ArchiveMessageRow[]
}

async function fetchAttachmentsForMessages(
  supabase: Awaited<ReturnType<typeof createClient>>,
  messageIds: string[]
): Promise<Map<string, ArchiveAttachmentRow[]>> {
  if (messageIds.length === 0) return new Map()

  const { data, error } = await supabase
    .from('archive_attachments')
    .select('id, message_id, kind, file_name, remote_url, mime_type')
    .in('message_id', messageIds)

  if (error) throw new Error(error.message)

  const byMessage = new Map<string, ArchiveAttachmentRow[]>()
  for (const row of (data ?? []) as ArchiveAttachmentRow[]) {
    const list = byMessage.get(row.message_id) ?? []
    list.push(row)
    byMessage.set(row.message_id, list)
  }
  return byMessage
}

export default async function ArchiveChannelPage({ params, searchParams }: ChannelPageProps) {
  const { channelId } = await params
  const query = await searchParams
  const order = query.order === 'desc' ? 'desc' : 'asc'
  const pageSize = 120
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle()
  if (profile?.role !== 'admin') redirect('/dashboard')

  const { data: channel } = await supabase
    .from('archive_channels')
    .select('id, name, topic, source_id, message_count')
    .eq('id', channelId)
    .maybeSingle()
  if (!channel) notFound()

  const [{ data: source }, initialMessages] = await Promise.all([
    supabase
      .from('archive_sources')
      .select('id, source_name, provider, imported_at')
      .eq('id', channel.source_id)
      .maybeSingle(),
    fetchChannelMessagesChunk(supabase, channel.id, order, 0, pageSize),
  ])

  const attachmentsByMessage = await fetchAttachmentsForMessages(
    supabase,
    initialMessages.map((msg) => msg.id)
  )

  const initialFeed = initialMessages.map((msg) => ({
    ...msg,
    attachments: attachmentsByMessage.get(msg.id) ?? [],
  }))

  return (
    <div className={styles.container}>
      <div className={styles.pageHeader}>
        <h1 className={styles.title}>#{channel.name}</h1>
        <p className={styles.subtitle}>
          Archive view • Read-only • {channel.message_count} messages • {order === 'desc' ? 'Newest first' : 'Oldest first'}
        </p>
        <div className={styles.breadcrumbs}>
          <Link href="/archives" className={styles.channelLink}>Back to Archives</Link>
          <Link
            href={order === 'desc' ? `/archives/${channel.id}` : `/archives/${channel.id}?order=desc`}
            className={styles.orderToggleBtn}
          >
            {order === 'desc' ? 'Show oldest first' : 'Show newest first'}
          </Link>
          {source ? <span>{source.source_name}</span> : null}
        </div>
      </div>

      {channel.topic && (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>Channel Topic</h2>
          <p className={styles.topic}>{channel.topic}</p>
        </section>
      )}

      <ArchiveAiPanel
        channelId={channel.id}
        channelName={channel.name}
        models={getAvailableModels('admin')
          .filter((model) => model.provider === 'anthropic' || model.provider === 'openai')
          .map((model) => ({ id: model.id, label: model.label }))}
      />

      <ArchiveContinuationPanel channelId={channel.id} />

      <div className={styles.boundaryBanner}>
        <span className={styles.boundaryLine} />
        <strong>NEW HUMANOS POSTS ABOVE • ARCHIVE MESSAGES BELOW</strong>
        <span className={styles.boundaryLine} />
      </div>

      <section className={styles.card}>
        <h2 className={styles.cardTitle}>Messages</h2>
        <ArchiveMessagesFeed
          channelId={channel.id}
          order={order}
          initialMessages={initialFeed}
          pageSize={pageSize}
          totalMessages={channel.message_count ?? 0}
        />
      </section>
    </div>
  )
}
