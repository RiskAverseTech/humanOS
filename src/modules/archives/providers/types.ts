import type { ArchiveProvider, ArchiveImportResult } from '@/modules/archives/types'

export type ArchiveProviderAdapter = {
  provider: ArchiveProvider
  normalize(input: { sourceName: string; payload: string }): ArchiveImportResult
}
