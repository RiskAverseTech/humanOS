export type NoteMetadata = {
  topic: string
  status: string
  people: string[]
  date: string
}

export const RESERVED_PREFIXES = ['topic:', 'status:', 'person:', 'date:'] as const

export function isReservedTag(tag: string): boolean {
  const lower = tag.toLowerCase()
  return RESERVED_PREFIXES.some((prefix) => lower.startsWith(prefix))
}

export function extractMetadataFromTags(tags: string[]): NoteMetadata {
  const metadata: NoteMetadata = {
    topic: '',
    status: '',
    people: [],
    date: '',
  }

  for (const rawTag of tags) {
    const tag = rawTag.trim()
    const lower = tag.toLowerCase()
    if (lower.startsWith('topic:')) {
      metadata.topic = tag.slice(6).trim()
      continue
    }
    if (lower.startsWith('status:')) {
      metadata.status = tag.slice(7).trim()
      continue
    }
    if (lower.startsWith('person:')) {
      const person = tag.slice(7).trim()
      if (person) metadata.people.push(person)
      continue
    }
    if (lower.startsWith('date:')) {
      metadata.date = tag.slice(5).trim()
      continue
    }
  }

  return metadata
}

export function buildTagsWithMetadata(input: {
  visibleTags: string[]
  topic?: string
  status?: string
  people?: string[]
  date?: string
}): string[] {
  const cleanedVisible = input.visibleTags
    .map((tag) => tag.trim())
    .filter(Boolean)
    .filter((tag, index, arr) => arr.findIndex((x) => x.toLowerCase() === tag.toLowerCase()) === index)
    .filter((tag) => !isReservedTag(tag))

  const metadataTags: string[] = []
  const topic = input.topic?.trim()
  if (topic) metadataTags.push(`topic:${topic}`)

  const status = input.status?.trim()
  if (status) metadataTags.push(`status:${status}`)

  const people = (input.people ?? [])
    .map((person) => person.trim())
    .filter(Boolean)
    .filter((person, index, arr) => arr.findIndex((x) => x.toLowerCase() === person.toLowerCase()) === index)
  for (const person of people) metadataTags.push(`person:${person}`)

  const date = input.date?.trim()
  if (date) metadataTags.push(`date:${date}`)

  return [...cleanedVisible, ...metadataTags]
}

export function extractWikiLinksFromHtml(html: string | null | undefined): string[] {
  if (!html) return []
  const text = stripHtml(html)
  const linkPattern = /\[\[([^\]]+)\]\]/g
  const result = new Set<string>()

  let match: RegExpExecArray | null
  match = linkPattern.exec(text)
  while (match) {
    const raw = match[1]?.trim()
    if (raw) {
      const pipeIdx = raw.indexOf('|')
      const value = (pipeIdx >= 0 ? raw.slice(0, pipeIdx) : raw).trim()
      if (value) result.add(value)
    }
    match = linkPattern.exec(text)
  }

  return Array.from(result)
}

export function stripHtml(html: string): string {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

export function normalizeLinkToken(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
}
