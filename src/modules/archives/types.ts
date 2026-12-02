export type ArchiveProvider = 'discord_chat_exporter'

export type ArchiveImportStatus = 'queued' | 'running' | 'completed' | 'failed'

export type ArchiveImportInput = {
  provider: ArchiveProvider
  sourceName: string
  jsonPayload: string
  dryRun: boolean
  inputFilename?: string | null
  /** Id chosen by the caller, so progress can be looked up before the import returns. */
  jobId?: string | null
}

export type ArchiveAttachment = {
  externalId?: string | null
  kind: 'image' | 'video' | 'audio' | 'file' | 'link'
  fileName?: string | null
  mimeType?: string | null
  fileSizeBytes?: number | null
  remoteUrl?: string | null
}

export type ArchiveMessage = {
  externalId: string
  authorExternalId?: string | null
  authorName: string
  authorAvatarUrl?: string | null
  content: string
  messageCreatedAt: string
  rawPayload: Record<string, unknown>
  attachments: ArchiveAttachment[]
}

export type ArchiveChannel = {
  externalId?: string | null
  name: string
  topic?: string | null
  position?: number
  messages: ArchiveMessage[]
}

export type ArchiveSpace = {
  externalId?: string | null
  name: string
  position?: number
  channels: ArchiveChannel[]
}

export type NormalizedArchive = {
  provider: ArchiveProvider
  sourceName: string
  sourceExternalId?: string | null
  spaces: ArchiveSpace[]
  metadata: Record<string, unknown>
}

export type ArchiveImportSummary = {
  provider: ArchiveProvider
  sourceName: string
  spaces: number
  channels: number
  messages: number
  attachments: number
  dryRun: boolean
}

export type ArchiveImportResult = {
  summary: ArchiveImportSummary
  normalized: NormalizedArchive
}
