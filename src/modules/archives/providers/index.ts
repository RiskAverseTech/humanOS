import { discordChatExporterAdapter } from '@/modules/archives/providers/discord-chat-exporter'
import type { ArchiveProviderAdapter } from '@/modules/archives/providers/types'
import type { ArchiveProvider } from '@/modules/archives/types'

const providers: Record<ArchiveProvider, ArchiveProviderAdapter> = {
  discord_chat_exporter: discordChatExporterAdapter,
}

export function getArchiveProvider(provider: ArchiveProvider): ArchiveProviderAdapter {
  return providers[provider]
}
