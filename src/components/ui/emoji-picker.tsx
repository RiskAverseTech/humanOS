'use client'

import { useEffect, useId, useRef, useState } from 'react'
import styles from './emoji-picker.module.css'

const RECENT_CATEGORY_KEY = 'recent'
const RECENT_EMOJI_STORAGE_KEY = 'humanos_recent_emojis_v1'

const EMOJI_CATEGORIES = [
  {
    key: 'smileys',
    label: '🙂',
    title: 'Smileys',
    emojis: ['😀', '😁', '😂', '🤣', '😊', '😍', '🥰', '😘', '😉', '🙂', '😅', '😭', '😎', '🤔', '🤩', '🥳', '😇', '😬', '🤯', '😴', '😡', '😌', '😋', '🫠'],
  },
  {
    key: 'people',
    label: '🙌',
    title: 'People',
    emojis: ['👍', '👎', '🙏', '🙌', '👏', '💪', '🤝', '👌', '🤗', '👋', '🫡', '🫶', '🔥', '👏🏻', '👏🏽', '👏🏿', '👍🏻', '👍🏽', '👍🏿', '👀', '💯'],
  },
  {
    key: 'animals',
    label: '🐶',
    title: 'Animals',
    emojis: ['🐶', '🐱', '😺', '😸', '😹', '😻', '😼', '😽', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯', '🦁', '🐮', '🐷', '🐸', '🐵', '🐔', '🐧', '🐦', '🦉', '🦆', '🦅', '🐺', '🐗', '🐴', '🦄', '🐙', '🐬', '🐳', '🦈', '🐢', '🦋', '🐝', '🐞', '🕷️', '🐈', '🐕'],
  },
  {
    key: 'nature',
    label: '🌿',
    title: 'Nature',
    emojis: ['☀️', '🌙', '⭐', '🌈', '⚡', '🌟', '🔥', '✨', '🌻', '🌹', '🌷', '🌴', '🌲', '🌳', '🌿', '🍀', '🌵', '🌊', '⛈️', '🌧️', '🌨️', '❄️', '🌫️', '🌋'],
  },
  {
    key: 'food',
    label: '🍕',
    title: 'Food',
    emojis: ['☕', '🍕', '🍿', '🎂', '🍔', '🍟', '🌮', '🍣', '🍝', '🍜', '🍛', '🥗', '🍩', '🍪', '🍎', '🍓', '🍉', '🥤', '🍺', '🍷', '🧋', '🥐', '🥞'],
  },
  {
    key: 'objects',
    label: '📦',
    title: 'Objects',
    emojis: ['🎉', '🎁', '🏆', '🎵', '🎮', '⚽', '🏀', '🏈', '⚾', '📚', '🧠', '📌', '📝', '📷', '🖼️', '🤖', '💬', '🚀', '✈️', '🚗', '🚲', '🏠', '📦', '✅', '❌', '⚠️'],
  },
  {
    key: 'symbols',
    label: '❤️',
    title: 'Symbols',
    emojis: ['❤️', '💖', '💙', '💚', '🧡', '💜', '🩷', '🤍', '🖤', '💕', '💞', '💥', '⭐', '✨', '✅', '❌', '➕', '➖', '➡️', '⬅️', '⬆️', '⬇️', '📍', '🎯'],
  },
  {
    key: 'flags',
    label: '🏳️',
    title: 'Flags',
    emojis: [
      '🇺🇸', '🇭🇺', '🇮🇹', '🇯🇵', '🇬🇧', '🇫🇷', '🇩🇪', '🇪🇸', '🇵🇹', '🇳🇱',
      '🇧🇪', '🇮🇪', '🇨🇦', '🇲🇽', '🇧🇷', '🇦🇷', '🇨🇱', '🇦🇺', '🇳🇿', '🇰🇷',
      '🇨🇳', '🇮🇳', '🇸🇪', '🇳🇴', '🇩🇰', '🇫🇮', '🇵🇱', '🇺🇦', '🇬🇷', '🇹🇷',
      '🇨🇿', '🇷🇴', '🇦🇹', '🇨🇭', '🇭🇷', '🇷🇸', '🇸🇰', '🇸🇮', '🇪🇪', '🇱🇻',
      '🇱🇹', '🇮🇸', '🇿🇦', '🇪🇬', '🇮🇱', '🇸🇦', '🇦🇪', '🇹🇭', '🇻🇳', '🇵🇭',
    ],
  },
] as const

type EmojiCategoryKey = typeof RECENT_CATEGORY_KEY | (typeof EMOJI_CATEGORIES)[number]['key']

const EXTRA_EMOJIS: Record<(typeof EMOJI_CATEGORIES)[number]['key'], string[]> = {
  smileys: ['😃', '😄', '😆', '😋', '😛', '😜', '🤪', '🤨', '🧐', '😏', '😒', '😔', '😕', '🙃', '🫣', '🫢', '😶', '😐', '🫤', '😮', '😲', '🥺', '😢', '😱', '😤', '😈', '👻', '💀', '🤖'],
  people: ['🫵', '✍️', '💅', '🧑‍💻', '👨‍💻', '👩‍💻', '🧑‍🍳', '👨‍🍳', '👩‍🍳', '🧑‍🔬', '👨‍🔬', '👩‍🔬', '🕺', '💃', '🧎', '🏃', '🚶', '🧘', '🫂', '🤲', '🤟', '✌️', '🤞', '👊', '🤛', '🤜', '🙏🏻', '🙏🏽', '🙏🏿'],
  animals: ['🦝', '🦔', '🦦', '🦥', '🦨', '🦌', '🦬', '🐘', '🦒', '🦓', '🦘', '🦙', '🦣', '🦏', '🐆', '🐅', '🦍', '🦧', '🦮', '🐩', '🐓', '🦃', '🦚', '🦜', '🦩', '🦢', '🐇', '🦎', '🐍', '🦕', '🦖', '🦐', '🦀', '🐡', '🐠', '🐟', '🦭', '🪼'],
  nature: ['🌎', '🌍', '🌏', '🪐', '☄️', '🌠', '🌌', '🌤️', '⛅', '🌥️', '☁️', '🌪️', '🌬️', '☔', '🫧', '🌱', '🌾', '🪴', '🍁', '🍂', '🍄', '🪵', '🪨', '🏔️', '🗻', '🏜️', '🏖️', '🏝️', '🧭'],
  food: ['🍗', '🥓', '🍖', '🧀', '🥚', '🍳', '🥪', '🌭', '🍤', '🍙', '🍚', '🍲', '🍱', '🥘', '🥟', '🥠', '🍦', '🍨', '🍧', '🍰', '🧁', '🍫', '🍬', '🍭', '🥜', '🫘', '🥝', '🍍', '🥭', '🍒', '🍇', '🍊', '🍋', '🥥', '🥑', '🧃'],
  objects: ['📱', '💻', '⌨️', '🖥️', '🖨️', '🕹️', '🎧', '🎤', '🔊', '🔔', '⏰', '⏱️', '📅', '🗓️', '📎', '✂️', '🧷', '🧸', '🛒', '🧳', '🔑', '🗝️', '💡', '🔦', '🕯️', '🧯', '🛠️', '⚙️', '🔧', '🔨', '🧪', '🧬', '💉', '💊', '🩹', '🩺'],
  symbols: ['❗', '❓', '‼️', '⁉️', '♻️', '🔁', '🔂', '🔄', '🆕', '🆒', '🆗', '🟢', '🟡', '🔴', '⚫', '🔵', '🟣', '🟤', '🟥', '🟧', '🟨', '🟩', '🟦', '🟪', '🟫', '🔷', '🔶', '💠', '〽️', '♾️'],
  flags: ['🇺🇳', '🇺🇳', '🏳️', '🏴', '🏁', '🚩', '🇺🇾', '🇵🇷', '🇨🇴', '🇵🇪', '🇻🇪', '🇨🇷', '🇬🇹', '🇩🇴', '🇨🇺', '🇯🇲', '🇲🇦', '🇳🇬', '🇰🇪', '🇪🇹', '🇹🇼', '🇸🇬', '🇲🇾', '🇮🇩', '🇵🇰', '🇧🇩'],
}

const EMOJI_DATA_CACHE_KEY = 'humanos_emoji_dataset_v1'
const EMOJI_DATASET_URLS = [
  'https://cdn.jsdelivr.net/gh/github/gemoji/db/emoji.json',
  'https://raw.githubusercontent.com/github/gemoji/master/db/emoji.json',
]

type DynamicEmojiItem = {
  emoji: string
  description: string
  category: string
}

const EMOJI_RANGES: Array<[number, number]> = [
  [0x1f300, 0x1f5ff],
  [0x1f600, 0x1f64f],
  [0x1f680, 0x1f6ff],
  [0x1f700, 0x1f77f],
  [0x1f780, 0x1f7ff],
  [0x1f800, 0x1f8ff],
  [0x1f900, 0x1f9ff],
  [0x1fa70, 0x1faff],
  [0x2600, 0x26ff],
  [0x2700, 0x27bf],
]

function mapCodePointToCategory(cp: number): (typeof EMOJI_CATEGORIES)[number]['key'] {
  if (cp >= 0x1f600 && cp <= 0x1f64f) return 'smileys'
  if ((cp >= 0x1f466 && cp <= 0x1f64f) || (cp >= 0x1f90c && cp <= 0x1f93a)) return 'people'
  if ((cp >= 0x1f400 && cp <= 0x1f43e) || (cp >= 0x1f980 && cp <= 0x1f9ae)) return 'animals'
  if ((cp >= 0x1f300 && cp <= 0x1f3ff) || (cp >= 0x2600 && cp <= 0x26ff)) return 'nature'
  if (cp >= 0x1f950 && cp <= 0x1f96f) return 'food'
  if (cp >= 0x1f680 && cp <= 0x1f6ff) return 'objects'
  return 'symbols'
}

function buildEmojiFallbackDataset(): DynamicEmojiItem[] {
  const rows: DynamicEmojiItem[] = []
  for (const [start, end] of EMOJI_RANGES) {
    for (let cp = start; cp <= end; cp += 8) {
      const char = String.fromCodePoint(cp)
      rows.push({
        emoji: char,
        description: `emoji ${cp.toString(16)}`,
        category: mapCodePointToCategory(cp),
      })
    }
  }
  return uniqueEmoji(rows)
}

const FALLBACK_DYNAMIC_EMOJIS: DynamicEmojiItem[] = []

function uniqueEmoji(items: DynamicEmojiItem[]) {
  const seen = new Set<string>()
  const out: DynamicEmojiItem[] = []
  for (const item of items) {
    const emoji = item.emoji?.trim()
    if (!emoji || seen.has(emoji)) continue
    seen.add(emoji)
    out.push(item)
  }
  return out
}

function categoryMatches(catKey: (typeof EMOJI_CATEGORIES)[number]['key'], sourceCategory: string) {
  const value = sourceCategory.toLowerCase()
  if (catKey === 'smileys') return value.includes('smiley') || value.includes('emotion') || value.includes('face')
  if (catKey === 'people') return value.includes('people') || value.includes('body') || value.includes('person') || value.includes('hand')
  if (catKey === 'animals') return value.includes('animal') || value.includes('nature')
  if (catKey === 'nature') return value.includes('travel') || value.includes('place') || value.includes('nature') || value.includes('weather') || value.includes('sky')
  if (catKey === 'food') return value.includes('food') || value.includes('drink')
  if (catKey === 'objects') return value.includes('object') || value.includes('activity')
  if (catKey === 'symbols') return value.includes('symbol')
  if (catKey === 'flags') return value.includes('flag')
  return false
}

function readRecentEmojis(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_EMOJI_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
  } catch {
    return []
  }
}

function saveRecentEmojis(emojis: string[]) {
  try {
    window.localStorage.setItem(RECENT_EMOJI_STORAGE_KEY, JSON.stringify(emojis))
  } catch {
    // ignore storage failures
  }
}

function pushRecentEmoji(prev: string[], emoji: string) {
  const normalized = emoji.trim()
  if (!normalized) return prev
  return [normalized, ...prev.filter((entry) => entry !== normalized)]
}

export function EmojiPickerButton({
  onSelect,
  disabled,
  title = 'Add emoji',
  compact = false,
  triggerContent,
  panelAlign = 'left',
}: {
  onSelect: (emoji: string) => void
  disabled?: boolean
  title?: string
  compact?: boolean
  triggerContent?: React.ReactNode
  panelAlign?: 'left' | 'right'
}) {
  const [open, setOpen] = useState(false)
  const [openBelow, setOpenBelow] = useState(false)
  const [activeCategory, setActiveCategory] = useState<EmojiCategoryKey>(RECENT_CATEGORY_KEY)
  const [search, setSearch] = useState('')
  const [dynamicEmojis, setDynamicEmojis] = useState<DynamicEmojiItem[]>(FALLBACK_DYNAMIC_EMOJIS)
  const [loadingDataset, setLoadingDataset] = useState(false)
  const [recentEmojis, setRecentEmojis] = useState<string[]>([])
  const reactId = useId()
  const id = `emoji-panel-${reactId.replace(/:/g, '')}`
  const panelRef = useRef<HTMLDivElement>(null)
  const activeCategoryData =
    activeCategory === RECENT_CATEGORY_KEY
      ? { key: RECENT_CATEGORY_KEY, label: '🕘', title: 'Recent', emojis: [] as string[] }
      : EMOJI_CATEGORIES.find((category) => category.key === activeCategory) ?? EMOJI_CATEGORIES[0]
  const staticCategoryEmojis = Array.from(new Set([
    ...activeCategoryData.emojis,
    ...(activeCategory === RECENT_CATEGORY_KEY ? [] : (EXTRA_EMOJIS[activeCategory] ?? [])),
  ]))
  const dynamicCategory =
    activeCategory === RECENT_CATEGORY_KEY
      ? []
      : dynamicEmojis.filter((item) => categoryMatches(activeCategory, item.category))
  const recentEntries = recentEmojis.map((emoji) => {
    const matchingDynamic = dynamicEmojis.find((item) => item.emoji === emoji)
    return {
      emoji,
      description: matchingDynamic?.description ?? '',
      category: RECENT_CATEGORY_KEY,
    }
  })
  const categoryEntries = uniqueEmoji([
    ...(activeCategory === RECENT_CATEGORY_KEY ? recentEntries : dynamicCategory),
    ...staticCategoryEmojis.map((emoji) => ({ emoji, description: '', category: activeCategory })),
  ])
  const staticAllEntries = EMOJI_CATEGORIES.flatMap((category) => [
    ...category.emojis.map((emoji) => ({ emoji, description: '', category: category.key })),
    ...(EXTRA_EMOJIS[category.key] ?? []).map((emoji) => ({ emoji, description: '', category: category.key })),
  ])
  const allEntries = uniqueEmoji([...dynamicEmojis, ...staticAllEntries])
  const query = search.trim().toLowerCase()
  const visibleEntries = query
    ? allEntries.filter((item) => item.emoji.includes(query) || item.description.toLowerCase().includes(query))
    : categoryEntries
  const visibleRecentEntries = recentEntries.slice(0, 18)

  useEffect(() => {
    if (!open || loadingDataset) return
    let cancelled = false

    async function loadDataset() {
      setLoadingDataset(true)
      try {
        const cached = window.localStorage.getItem(EMOJI_DATA_CACHE_KEY)
        if (cached) {
          const parsed = JSON.parse(cached) as DynamicEmojiItem[]
          if (Array.isArray(parsed) && parsed.length > 0) {
            if (!cancelled) setDynamicEmojis(uniqueEmoji(parsed))
            setLoadingDataset(false)
            return
          }
        }
      } catch {
        // ignore cache parse failures
      }

      let loaded = false
      for (const url of EMOJI_DATASET_URLS) {
        try {
          const controller = new AbortController()
          const timeoutId = window.setTimeout(() => controller.abort(), 4000)
          const res = await fetch(url, { signal: controller.signal })
          window.clearTimeout(timeoutId)
          if (!res.ok) continue
          const raw = await res.json() as Array<{ emoji?: string; description?: string; category?: string }>
          const normalized = uniqueEmoji(
            (raw ?? [])
              .map((item) => ({
                emoji: item.emoji?.trim() ?? '',
                description: item.description?.trim() ?? '',
                category: item.category?.trim() ?? '',
              }))
              .filter((item) => item.emoji.length > 0)
          )
          if (normalized.length > 0) {
            loaded = true
            if (!cancelled) {
              setDynamicEmojis(normalized)
              try {
                window.localStorage.setItem(EMOJI_DATA_CACHE_KEY, JSON.stringify(normalized))
              } catch {
                // ignore cache write failures
              }
            }
            break
          }
        } catch {
          // try next url
        }
      }
      if (!loaded && !cancelled) {
        setDynamicEmojis(buildEmojiFallbackDataset())
      }
      if (!cancelled) setLoadingDataset(false)
    }

    void loadDataset()
    return () => {
      cancelled = true
    }
  }, [open, loadingDataset])

  useEffect(() => {
    setRecentEmojis(readRecentEmojis())
  }, [])

  useEffect(() => {
    if (!open) {
      setOpenBelow(false)
      setActiveCategory(RECENT_CATEGORY_KEY)
      setSearch('')
      return
    }
    function positionPanel() {
      const panel = panelRef.current
      if (!panel) return
      const rect = panel.getBoundingClientRect()
      const viewportHeight = window.innerHeight
      const spaceAbove = rect.top
      const spaceBelow = viewportHeight - rect.top
      const needsFlipBelow = rect.top < 8 && spaceBelow > spaceAbove
      setOpenBelow(needsFlipBelow)
    }
    positionPanel()
    window.addEventListener('resize', positionPanel)
    return () => window.removeEventListener('resize', positionPanel)
  }, [open])

  useEffect(() => {
    if (typeof document === 'undefined') return
    if (!open) return
    document.body.classList.add('emoji-picker-open')
    return () => {
      document.body.classList.remove('emoji-picker-open')
    }
  }, [open])

  return (
    <div className={styles.wrap}>
      <button
        type="button"
        className={`${styles.trigger} ${compact ? styles.triggerCompact : ''}`}
        aria-label={title}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
        title={title}
      >
        {triggerContent ?? '😊'}
      </button>

      {open && (
        <>
          <button
            type="button"
            className={styles.backdrop}
            aria-label="Close emoji picker"
            onClick={() => setOpen(false)}
          />
          <div
            ref={panelRef}
            className={`${styles.panel} ${panelAlign === 'right' ? styles.panelRight : ''} ${openBelow ? styles.panelBelow : ''}`}
            id={id}
            role="dialog"
            aria-label="Emoji picker"
          >
            <div className={styles.header}>
              <span className={styles.title}>Pick an emoji • {activeCategoryData.title}</span>
              <button type="button" className={styles.close} onClick={() => setOpen(false)} aria-label="Close">
                ×
              </button>
            </div>
            <input
              type="text"
              className={styles.search}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search emoji (paste or type emoji)"
            />
            {!query && visibleRecentEntries.length > 0 && (
              <div className={styles.recentSection}>
                <div className={styles.recentSectionHeader}>
                  <span className={styles.recentSectionTitle}>Recent</span>
                  <button
                    type="button"
                    className={styles.recentSectionLink}
                    onClick={() => setActiveCategory(RECENT_CATEGORY_KEY)}
                  >
                    View all
                  </button>
                </div>
                <div className={styles.recentSectionGrid}>
                  {visibleRecentEntries.map((entry) => (
                    <button
                      key={`recent-${entry.emoji}`}
                      type="button"
                      className={styles.emojiBtn}
                      onClick={() => {
                        const nextRecent = pushRecentEmoji(recentEmojis, entry.emoji)
                        setRecentEmojis(nextRecent)
                        saveRecentEmojis(nextRecent)
                        onSelect(entry.emoji)
                        setOpen(false)
                      }}
                      aria-label={`Insert recent ${entry.emoji}`}
                      title={entry.description || entry.emoji}
                    >
                      {entry.emoji}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className={styles.tabs} role="tablist" aria-label="Emoji categories">
              <button
                key={RECENT_CATEGORY_KEY}
                type="button"
                role="tab"
                aria-selected={activeCategory === RECENT_CATEGORY_KEY}
                className={`${styles.tab} ${activeCategory === RECENT_CATEGORY_KEY ? styles.tabActive : ''} ${styles.recentTab}`}
                onClick={() => setActiveCategory(RECENT_CATEGORY_KEY)}
                title="Recent"
              >
                <span className={styles.tabLabel}>🕘</span>
                <span className={styles.tabText}>Recent</span>
              </button>
              {EMOJI_CATEGORIES.map((category) => (
                <button
                  key={category.key}
                  type="button"
                  role="tab"
                  aria-selected={activeCategory === category.key}
                  className={`${styles.tab} ${activeCategory === category.key ? styles.tabActive : ''}`}
                  onClick={() => setActiveCategory(category.key)}
                  title={category.title}
                >
                  <span className={styles.tabLabel}>{category.label}</span>
                  <span className={styles.tabText}>{category.title}</span>
                </button>
              ))}
            </div>
            <div className={styles.grid}>
              {visibleEntries.map((entry) => (
                <button
                  key={entry.emoji}
                  type="button"
                  className={styles.emojiBtn}
                  onClick={() => {
                    const nextRecent = pushRecentEmoji(recentEmojis, entry.emoji)
                    setRecentEmojis(nextRecent)
                    saveRecentEmojis(nextRecent)
                    onSelect(entry.emoji)
                    setOpen(false)
                  }}
                  aria-label={`Insert ${entry.emoji}`}
                  title={entry.description || entry.emoji}
                >
                  {entry.emoji}
                </button>
              ))}
              {loadingDataset && (
                <span className={styles.datasetInfo}>Loading full emoji library…</span>
              )}
              {visibleEntries.length === 0 && !loadingDataset && (
                <span className={styles.empty}>No emoji matched that search.</span>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
