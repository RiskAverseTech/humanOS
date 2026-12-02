import type { ArchiveProviderAdapter } from '@/modules/archives/providers/types'
import type {
  ArchiveAttachment,
  ArchiveChannel,
  ArchiveImportResult,
  ArchiveMessage,
  ArchiveSpace,
  NormalizedArchive,
} from '@/modules/archives/types'

function safeString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function normalizeAttachment(raw: unknown): ArchiveAttachment {
  const row = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const fileName = safeString(row.fileName || row.filename, '')
  const mimeType = safeString(row.contentType || row.mimeType, '')
  const url = safeString(row.url || row.proxyUrl, '')
  const lowerMime = mimeType.toLowerCase()
  const kind: ArchiveAttachment['kind'] =
    lowerMime.startsWith('image/')
      ? 'image'
      : lowerMime.startsWith('video/')
        ? 'video'
        : lowerMime.startsWith('audio/')
          ? 'audio'
          : url.startsWith('http')
            ? 'file'
            : 'link'

  return {
    externalId: safeString(row.id, '') || null,
    kind,
    fileName: fileName || null,
    mimeType: mimeType || null,
    fileSizeBytes: Number.isFinite(row.fileSizeBytes) ? Number(row.fileSizeBytes) : null,
    remoteUrl: url || null,
  }
}

function normalizeMessage(raw: unknown, index: number): ArchiveMessage {
  const row = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const author = (row.author && typeof row.author === 'object' ? row.author : {}) as Record<string, unknown>
  const timestamp = safeString(row.timestamp, '') || new Date().toISOString()
  const attachmentsRaw = Array.isArray(row.attachments) ? row.attachments : []
  return {
    externalId: safeString(row.id, '') || `generated-${index}-${Date.parse(timestamp)}`,
    authorExternalId: safeString(author.id, '') || null,
    authorName: safeString(author.name, '') || 'Unknown',
    authorAvatarUrl: safeString(author.avatarUrl, '') || null,
    content: safeString(row.content, ''),
    messageCreatedAt: timestamp,
    rawPayload: row,
    attachments: attachmentsRaw.map(normalizeAttachment),
  }
}

function normalizeFromDiscordChatExporter(sourceName: string, payload: string): ArchiveImportResult {
  const parsed = JSON.parse(payload) as unknown
  const root = (parsed && typeof parsed === 'object' ? parsed : {}) as Record<string, unknown>

  // Supports standard DiscordChatExporter JSON that contains one channel per export.
  const channelRow = (root.channel && typeof root.channel === 'object' ? root.channel : {}) as Record<string, unknown>
  const guildRow = (root.guild && typeof root.guild === 'object' ? root.guild : {}) as Record<string, unknown>
  const messagesRaw = Array.isArray(root.messages) ? root.messages : []

  const channelName = safeString(channelRow.name, '') || 'exported-channel'
  const spaceName = safeString(guildRow.name, '') || 'Discord Server'
  const sourceResolved = sourceName.trim() || `${spaceName} / ${channelName}`

  const channel: ArchiveChannel = {
    externalId: safeString(channelRow.id, '') || null,
    name: channelName,
    topic: safeString(channelRow.topic, '') || null,
    position: Number.isFinite(channelRow.position) ? Number(channelRow.position) : 0,
    messages: messagesRaw.map((row, idx) => normalizeMessage(row, idx)),
  }

  const space: ArchiveSpace = {
    externalId: safeString(guildRow.id, '') || null,
    name: spaceName,
    position: 0,
    channels: [channel],
  }

  const normalized: NormalizedArchive = {
    provider: 'discord_chat_exporter',
    sourceName: sourceResolved,
    sourceExternalId: safeString(guildRow.id, '') || safeString(channelRow.id, '') || null,
    spaces: [space],
    metadata: {
      exportedAt: safeString(root.exportedAt, '') || null,
      messageCount: channel.messages.length,
      format: 'discord-chat-exporter-json',
    },
  }

  const attachments = channel.messages.reduce((acc, msg) => acc + msg.attachments.length, 0)
  return {
    summary: {
      provider: 'discord_chat_exporter',
      sourceName: sourceResolved,
      spaces: 1,
      channels: 1,
      messages: channel.messages.length,
      attachments,
      dryRun: true,
    },
    normalized,
  }
}

export const discordChatExporterAdapter: ArchiveProviderAdapter = {
  provider: 'discord_chat_exporter',
  normalize: ({ sourceName, payload }) => normalizeFromDiscordChatExporter(sourceName, payload),
}
