/**
 * How an imported archive source is marked in the list: a coloured tile with
 * the source's initials. The colour is stored in archive_sources.metadata
 * (accent_color); until an administrator picks one it is derived from the
 * name, so two sources rarely look alike. No logos and no name matching.
 */
export const SOURCE_ACCENT_COLORS = [
  { value: '#ef4444', label: 'Red' },
  { value: '#f97316', label: 'Orange' },
  { value: '#eab308', label: 'Yellow' },
  { value: '#22c55e', label: 'Green' },
  { value: '#14b8a6', label: 'Teal' },
  { value: '#3b82f6', label: 'Blue' },
  { value: '#8b5cf6', label: 'Violet' },
  { value: '#ec4899', label: 'Pink' },
  { value: '#64748b', label: 'Slate' },
] as const

export function isSourceAccentColor(value: unknown): value is string {
  return typeof value === 'string' && SOURCE_ACCENT_COLORS.some((option) => option.value === value)
}

export function resolveSourceAccent(metadata: unknown, sourceName: string): { color: string; chosen: boolean } {
  const stored =
    metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>).accent_color : null
  if (isSourceAccentColor(stored)) return { color: stored, chosen: true }
  let hash = 0
  for (const char of sourceName) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return { color: SOURCE_ACCENT_COLORS[hash % SOURCE_ACCENT_COLORS.length].value, chosen: false }
}

export function sourceInitials(sourceName: string): string {
  // Split on anything that is not a letter or digit in any script, without the regex u flag.
  const words = sourceName
    .trim()
    .split(/[\s!-\/:-@\[-`{-~]+/)
    .filter(Boolean)
  const letters = words.length >= 2 ? words[0][0] + words[1][0] : (words[0] ?? '?').slice(0, 2)
  return letters.toUpperCase()
}
