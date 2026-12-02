'use client'

import { isGenericPreviewUrl } from '@/lib/link-preview/previewable'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { createClient as createBrowserSupabaseClient } from '@/lib/supabase/client'
import { optimizeImageUpload } from '@/lib/media/client-image'
import { useProfile } from '@/components/providers/profile-provider'
import { EmojiPickerButton } from '@/components/ui/emoji-picker'
import type { ProfileSummary } from '@/lib/supabase/profile'
import { HumanProfileModal, type HumanProfileCardUser } from './profile-card'
import {
  archiveHumanChannel,
  copyGeneratedImageToHumanChatUpload,
  deleteHumanChannel,
  deleteHumanMessage,
  editHumanMessage,
  forwardHumanMessage,
  getGeneratedImagesForHumanChatPicker,
  getHumanChatUploadUrl,
  pinHumanChannel,
  postHumanMessage,
  renameHumanChannel,
  toggleHumanMessageReaction,
  updateHumanChannelAccess,
  updateHumanChannelBots,
  unpinHumanChannel,
  unarchiveHumanChannel,
  type HumanChannelAccessMember,
  type HumanGeneratedImagePickerItem,
  type HumanChannelRow,
  type HumanMessageRow,
} from './actions'
import styles from './room.module.css'

type Props = {
  channel: HumanChannelRow
  messages: HumanMessageRow[]
  ownerNames: Record<string, string>
  ownerAvatars?: Record<string, string | null>
  ownerProfiles?: Record<string, ProfileSummary>
  reactionsByMessageId?: Record<string, Array<{ emoji: string; userId: string }>>
  availableHumanChannels?: Array<{ id: string; name: string }>
  availableAiThreads?: Array<{ id: string; title: string }>
  accessConfig?: {
    allowedUserIds: string[]
    members: HumanChannelAccessMember[]
  } | null
}

type UploadedAttachment = {
  storagePath: string
  mimeType: string
  previewUrl: string
  kind: 'image' | 'audio'
  fileName?: string
}

type GiphyPickerItem = {
  id: string
  title: string
  previewUrl: string
  messageUrl: string
}

type SavedGiphyItem = GiphyPickerItem & {
  savedAt: number
}

type LinkPreview = {
  url: string
  title: string | null
  description: string | null
  image: string | null
  siteName: string | null
}

const DEFAULT_QUICK_REACTIONS = ['👍', '❤️', '😂'] as const
const MAX_QUICK_REACTIONS = 3
const INITIAL_VISIBLE_MESSAGE_COUNT = 160
const LOAD_OLDER_MESSAGE_STEP = 120

function parseStoredReadMap(raw: string | null): Record<string, string> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const next: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') next[key] = value
    }
    return next
  } catch {
    return {}
  }
}
const LIKE_EMOJI = '❤️'
const GIPHY_API_KEY = process.env.NEXT_PUBLIC_GIPHY_API_KEY ?? ''
const HUMAN_READ_KEY = 'humanos_human_channel_reads_v1'
const CHAT_READ_UPDATED_EVENT = 'humanos-chat-read-updated'
const CHAT_UPLOAD_URL_CACHE_KEY = 'humanos_chat_upload_signed_urls_v1'
const SIGNED_URL_CACHE_TTL_MS = 45 * 60 * 1000
const URL_REGEX = /(https?:\/\/[^\s]+|\/(?:chat|channels)\/[^\s]+)/gi
const WEATHER_PAYLOAD_PREFIX = '__WEATHERBOT_V1__:'
const TIME_BOT_TIMER_PREFIX = '__TIMEBOT_TIMER_V1__:'
const TIME_BOT_STOPWATCH_PREFIX = '__TIMEBOT_STOPWATCH_V1__:'
const BOT_HELP_PREFIX = '__BOTHELP_V1__:'
const GIPHY_FAVORITES_STORAGE_PREFIX = 'humanos_giphy_favorites_v1'
const DISPLAY_TIME_ZONE = 'America/New_York'
const TEMP_MESSAGE_LIFETIME_MS = 15_000
const EXACT_URL_REGEX = /^https?:\/\/[^\s]+$/i
const URL_SUFFIX_TRIM_REGEX = /[),.!?]+$/
const linkPreviewCache = new Map<string, LinkPreview | null>()

type WeatherBotPayload = {
  version: number
  kind: 'weather_report'
  zip: string
  location: string
  nowTempF: number | null
  feelsLikeF: number | null
  nowCondition: string
  windMph: number | null
  windDirDeg: number | null
  humidityPct: number | null
  precipMmNow: number | null
  pressureMslHpa: number | null
  todayHighF: number | null
  todayLowF: number | null
  rainChancePct: number | null
  todayCondition: string
  sunrise: string | null
  sunset: string | null
  updatedAt: string
}

type TimeBotTimerPayload = {
  dueAt: string
  durationMs: number
  startedByUserId?: string
}

type TimeBotStopwatchPayload = {
  mode: 'start' | 'stop' | 'reset'
  startedAt?: string
  stoppedAt?: string
  elapsedMs: number
}

type BotHelpPayload = {
  channelName: string
  generatedAt: string
  activeCount: number
  sections: Array<{
    bot: string
    status: 'enabled' | 'disabled'
    commands: Array<{ command: string; example: string }>
  }>
}

function sortHumanMessagesByCreatedAtThenId(a: HumanMessageRow, b: HumanMessageRow) {
  const aTime = new Date(a.created_at).getTime()
  const bTime = new Date(b.created_at).getTime()
  if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) {
    return aTime - bTime
  }
  return a.id.localeCompare(b.id)
}

function tempHumanMessageMatchesIncoming(temp: HumanMessageRow, incoming: HumanMessageRow) {
  if (!temp.id.startsWith('temp-')) return false
  const tempAt = new Date(temp.created_at).getTime()
  const incomingAt = new Date(incoming.created_at).getTime()
  if (!Number.isFinite(tempAt) || !Number.isFinite(incomingAt)) return false
  if (Math.abs(incomingAt - tempAt) > TEMP_MESSAGE_LIFETIME_MS) return false

  return (
    (temp.author_id ?? null) === (incoming.author_id ?? null) &&
    (temp.bot_name ?? null) === (incoming.bot_name ?? null) &&
    (temp.content ?? '').trim() === (incoming.content ?? '').trim() &&
    (temp.image_storage_path ?? null) === (incoming.image_storage_path ?? null) &&
    (temp.reply_to_message_id ?? null) === (incoming.reply_to_message_id ?? null)
  )
}

function mergeHumanMessage(prev: HumanMessageRow[], incoming: HumanMessageRow) {
  const existingIndex = prev.findIndex((msg) => msg.id === incoming.id)
  if (existingIndex >= 0) {
    const next = [...prev]
    next[existingIndex] = incoming
    return next.sort(sortHumanMessagesByCreatedAtThenId)
  }

  const withoutMatchedTemp = prev.filter((msg) => !tempHumanMessageMatchesIncoming(msg, incoming))
  return [...withoutMatchedTemp, incoming].sort(sortHumanMessagesByCreatedAtThenId)
}

function sanitizeFileStem(name: string) {
  return name
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
}

function getAudioDisplayName(path: string | null | undefined) {
  if (!path) return 'Audio file'
  const raw = path.split('/').pop() ?? path
  const decoded = decodeURIComponent(raw)
  const withoutPrefix = decoded.replace(/^\d+-[a-z0-9]+-/, '')
  return withoutPrefix || 'Audio file'
}

function nextRecentReactions(prev: string[], emoji: string) {
  const normalized = emoji.trim()
  if (!normalized) return prev
  const deduped = prev.filter((item) => item !== normalized)
  return [normalized, ...deduped].slice(0, MAX_QUICK_REACTIONS)
}

function parseWeatherBotPayload(content: string | null | undefined): WeatherBotPayload | null {
  if (!content || !content.startsWith(WEATHER_PAYLOAD_PREFIX)) return null
  const raw = content.slice(WEATHER_PAYLOAD_PREFIX.length)
  try {
    const parsed = JSON.parse(raw) as Partial<WeatherBotPayload>
    if (parsed.kind !== 'weather_report') return null
    if (typeof parsed.zip !== 'string' || typeof parsed.location !== 'string') return null
    return parsed as WeatherBotPayload
  } catch {
    return null
  }
}

function parseTimeBotTimerPayload(content: string | null | undefined): TimeBotTimerPayload | null {
  if (!content || !content.startsWith(TIME_BOT_TIMER_PREFIX)) return null
  const raw = content.slice(TIME_BOT_TIMER_PREFIX.length)
  try {
    const parsed = JSON.parse(raw) as Partial<TimeBotTimerPayload>
    if (typeof parsed.dueAt !== 'string' || typeof parsed.durationMs !== 'number') return null
    return parsed as TimeBotTimerPayload
  } catch {
    return null
  }
}

function parseTimeBotStopwatchPayload(content: string | null | undefined): TimeBotStopwatchPayload | null {
  if (!content || !content.startsWith(TIME_BOT_STOPWATCH_PREFIX)) return null
  const raw = content.slice(TIME_BOT_STOPWATCH_PREFIX.length)
  try {
    const parsed = JSON.parse(raw) as Partial<TimeBotStopwatchPayload>
    if (parsed.mode !== 'start' && parsed.mode !== 'stop' && parsed.mode !== 'reset') return null
    if (typeof parsed.elapsedMs !== 'number') return null
    return parsed as TimeBotStopwatchPayload
  } catch {
    return null
  }
}

function formatElapsedDuration(elapsedMs: number) {
  const safe = Math.max(0, elapsedMs)
  const hours = Math.floor(safe / (60 * 60 * 1000))
  const minutes = Math.floor((safe / (60 * 1000)) % 60)
  const seconds = Math.floor((safe / 1000) % 60)
  return `${hours}h ${minutes}m ${seconds}s`
}

function formatChatDate(value: string, options: Intl.DateTimeFormatOptions) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return fallbackDateText(value)
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: DISPLAY_TIME_ZONE,
      ...options,
    }).format(date)
  } catch {
    return fallbackDateText(value)
  }
}

function normalizeDetectedUrl(raw: string) {
  return raw.trim().replace(URL_SUFFIX_TRIM_REGEX, '')
}

function extractSupportedPreviewUrls(content: string | null | undefined) {
  if (!content) return []
  const parts = content.split(URL_REGEX)
  const urls: string[] = []
  for (const part of parts) {
    if (!EXACT_URL_REGEX.test(part)) continue
    const normalized = normalizeDetectedUrl(part)
    if (normalized && isGenericPreviewUrl(normalized)) {
      urls.push(normalized)
    }
  }
  return Array.from(new Set(urls)).slice(0, 1)
}

function fallbackDateText(value: string) {
  if (!value) return '--'
  const trimmed = value.replace('T', ' ').replace('Z', ' UTC')
  return trimmed.slice(0, 19)
}

function displayChatDate(hydrated: boolean, value: string, options: Intl.DateTimeFormatOptions) {
  return hydrated ? formatChatDate(value, options) : fallbackDateText(value)
}

function parseBotHelpPayload(content: string | null | undefined): BotHelpPayload | null {
  if (!content || !content.startsWith(BOT_HELP_PREFIX)) return null
  const raw = content.slice(BOT_HELP_PREFIX.length)
  try {
    const parsed = JSON.parse(raw) as Partial<BotHelpPayload>
    if (!Array.isArray(parsed.sections)) return null
    return parsed as BotHelpPayload
  } catch {
    return null
  }
}

function playTimerBeep() {
  try {
    const audio = new window.AudioContext()
    const gain = audio.createGain()
    gain.gain.value = 0.0001
    gain.connect(audio.destination)
    const now = audio.currentTime
    const startBurst = (offset: number, frequency: number) => {
      const osc = audio.createOscillator()
      osc.type = 'square'
      osc.frequency.value = frequency
      osc.connect(gain)
      gain.gain.setValueAtTime(0.0001, now + offset)
      gain.gain.exponentialRampToValueAtTime(0.45, now + offset + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.24)
      osc.start(now + offset)
      osc.stop(now + offset + 0.25)
    }
    startBurst(0, 1046)
    startBurst(0.32, 1174)
    startBurst(0.64, 1318)
    window.setTimeout(() => {
      void audio.close().catch(() => {})
    }, 1400)
  } catch {
    // ignore audio failures
  }
}

export function HumanChatRoom({
  channel,
  messages: initialMessages,
  ownerNames,
  ownerAvatars,
  ownerProfiles = {},
  reactionsByMessageId: initialReactionsByMessageId,
  availableHumanChannels = [],
  availableAiThreads = [],
  accessConfig,
}: Props) {
  const profile = useProfile()
  const router = useRouter()
  const searchParams = useSearchParams()
  const jumpMessageIdParam = searchParams.get('m')
  const hasJumpTarget = Boolean(jumpMessageIdParam)
  const [messages, setMessages] = useState(initialMessages)
  const [input, setInput] = useState('')
  const [draftName, setDraftName] = useState(channel.name)
  const [renaming, setRenaming] = useState(false)
  const [savingName, setSavingName] = useState(false)
  const [archivingChannel, setArchivingChannel] = useState(false)
  const [deletingChannel, setDeletingChannel] = useState(false)
  const [pinningChannel, setPinningChannel] = useState(false)
  const [showArchiveModal, setShowArchiveModal] = useState(false)
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [showForwardModal, setShowForwardModal] = useState(false)
  const [forwardingMessageId, setForwardingMessageId] = useState<string | null>(null)
  const [forwardTargetType, setForwardTargetType] = useState<'human' | 'ai'>('human')
  const [forwardTargetId, setForwardTargetId] = useState('')
  const [forwarding, setForwarding] = useState(false)
  const [forwardError, setForwardError] = useState('')
  const [archiveModalError, setArchiveModalError] = useState('')
  const [deleteModalError, setDeleteModalError] = useState('')
  const [showAccessModal, setShowAccessModal] = useState(false)
  const [savingAccess, setSavingAccess] = useState(false)
  const [accessError, setAccessError] = useState('')
  const [accessSelection, setAccessSelection] = useState<string[]>(accessConfig?.allowedUserIds ?? [])
  const [showBotModal, setShowBotModal] = useState(false)
  const [savingBotConfig, setSavingBotConfig] = useState(false)
  const [botConfigError, setBotConfigError] = useState('')
  const [weatherBotEnabledDraft, setWeatherBotEnabledDraft] = useState(Boolean(channel.weather_bot_enabled))
  const [weatherZipDraft, setWeatherZipDraft] = useState(channel.weather_zip ?? '')
  const [timeBotEnabledDraft, setTimeBotEnabledDraft] = useState(Boolean(channel.time_bot_enabled))
  const [timeFavoritesDraft, setTimeFavoritesDraft] = useState(
    ((channel.time_bot_favorites ?? []) as string[]).slice(0, 8).join(', ')
  )
  const [fullscreenImage, setFullscreenImage] = useState<{ src: string; alt: string } | null>(null)
  const [fullscreenZoom, setFullscreenZoom] = useState(1)
  const [fullscreenPan, setFullscreenPan] = useState({ x: 0, y: 0 })
  const [sending, setSending] = useState(false)
  const [attachments, setAttachments] = useState<UploadedAttachment[]>([])
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({})
  const [uploadingImage, setUploadingImage] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const [avatarUrls, setAvatarUrls] = useState<Record<string, string>>({})
  const [bannerUrls, setBannerUrls] = useState<Record<string, string>>({})
  const [onlineMap, setOnlineMap] = useState<Record<string, boolean>>({})
  const [selectedProfileUserId, setSelectedProfileUserId] = useState<string | null>(null)
  const [hydrated, setHydrated] = useState(false)
  const [initialPositioned, setInitialPositioned] = useState(false)
  const [showGeneratedPicker, setShowGeneratedPicker] = useState(false)
  const [generatedPickerLoading, setGeneratedPickerLoading] = useState(false)
  const [generatedPickerError, setGeneratedPickerError] = useState('')
  const [generatedPickerItems, setGeneratedPickerItems] = useState<HumanGeneratedImagePickerItem[]>([])
  const [selectingGeneratedImageId, setSelectingGeneratedImageId] = useState<string | null>(null)
  const [showGifPicker, setShowGifPicker] = useState(false)
  const [gifQuery, setGifQuery] = useState('')
  const [gifItems, setGifItems] = useState<GiphyPickerItem[]>([])
  const [gifSource, setGifSource] = useState<'trending' | 'search' | 'favorites'>('trending')
  const [gifFavorites, setGifFavorites] = useState<SavedGiphyItem[]>([])
  const [gifLoading, setGifLoading] = useState(false)
  const [gifError, setGifError] = useState('')
  const [sendingGifId, setSendingGifId] = useState<string | null>(null)
  const [replyingToMessageId, setReplyingToMessageId] = useState<string | null>(null)
  const [mobileActionsMessageId, setMobileActionsMessageId] = useState<string | null>(null)
  const [jumpHighlightMessageId, setJumpHighlightMessageId] = useState<string | null>(null)
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null)
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null)
  const [editingDraft, setEditingDraft] = useState('')
  const [savingEditMessage, setSavingEditMessage] = useState(false)
  const [likedOnly, setLikedOnly] = useState(false)
  const [timerAlert, setTimerAlert] = useState<string | null>(null)
  const [completedTimerMessageIds, setCompletedTimerMessageIds] = useState<string[]>([])
  const [runningStopwatchStartedAt, setRunningStopwatchStartedAt] = useState<string | null>(channel.time_bot_stopwatch_started_at ?? null)
  const [stopwatchNowMs, setStopwatchNowMs] = useState(0)
  const [timerNowMs, setTimerNowMs] = useState(0)
  const [timeActionBusy, setTimeActionBusy] = useState<string | null>(null)
  const [quickReactions, setQuickReactions] = useState<string[]>([...DEFAULT_QUICK_REACTIONS])
  const [reactionsByMessageId, setReactionsByMessageId] = useState(
    initialReactionsByMessageId ?? {} as Record<string, Array<{ emoji: string; userId: string }>>
  )
  const forwardableHumanChannels = availableHumanChannels.filter((c) => c.id !== channel.id)
  const hasHumanForwardTargets = forwardableHumanChannels.length > 0
  const hasAiForwardTargets = availableAiThreads.length > 0
  const canForwardMessages = hasHumanForwardTargets || hasAiForwardTargets
  const fileInputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const messagesRef = useRef<HTMLDivElement>(null)
  const initialScrolledForChannelRef = useRef<string | null>(null)
  const prevChannelIdRef = useRef<string | null>(null)
  const initialLoadedImageIdsRef = useRef<Set<string>>(new Set())
  const initialRevealTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const initialPostRevealAnchorsRef = useRef<number[]>([])
  const postSendAnchorTimeoutsRef = useRef<number[]>([])
  const initialAutoAnchorUntilRef = useRef<number>(0)
  const postSendAutoAnchorUntilRef = useRef<number>(0)
  const userTookScrollControlRef = useRef(false)
  const lastObservedScrollHeightRef = useRef<number>(0)
  const readingScrollAnchorRef = useRef<{ messageId: string; offsetTop: number } | null>(null)
  const programmaticScrollRef = useRef(false)
  const suppressScrollEventsUntilRef = useRef<number>(0)
  const nearBottomRef = useRef(true)
  const loadOlderRestoreRef = useRef<{ previousScrollHeight: number; previousScrollTop: number } | null>(null)
  const pendingIncomingAutoScrollRef = useRef(false)
  const prevRenderedMessageCountRef = useRef(initialMessages.length)
  const prevRenderedLastMessageIdRef = useRef<string | null>(initialMessages.at(-1)?.id ?? null)
  const initialJumpHandledRef = useRef<string | null>(null)
  const fullscreenDragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    panX: number
    panY: number
  } | null>(null)
  const scheduledTimerMessageIdsRef = useRef<Set<string>>(new Set())
  const [visibleMessageCount, setVisibleMessageCount] = useState(() =>
    Math.min(messages.length, INITIAL_VISIBLE_MESSAGE_COUNT)
  )

  const filteredMessages = useMemo(
    () =>
      messages.filter((msg) => {
        if (!likedOnly) return true
        const rows = reactionsByMessageId[msg.id] ?? []
        return rows.some((r) => r.emoji === LIKE_EMOJI)
      }),
    [likedOnly, messages, reactionsByMessageId]
  )

  const hiddenMessageCount = Math.max(0, filteredMessages.length - visibleMessageCount)
  const visibleMessages =
    hiddenMessageCount > 0
      ? filteredMessages.slice(filteredMessages.length - visibleMessageCount)
      : filteredMessages

  const initialImageMessageIds = messages
    .filter((msg) => Boolean(msg.image_storage_path))
    .map((msg) => msg.id)

  async function loadSignedImageUrl(messageId: string, path: string) {
    try {
      const supabase = createBrowserSupabaseClient()
      const { data } = await supabase.storage.from('chat-uploads').createSignedUrl(path, 3600)
      const signedUrl = data?.signedUrl
      if (!signedUrl) return
      setImageUrls((prev) => {
        if (prev[messageId] === signedUrl) return prev
        return { ...prev, [messageId]: signedUrl }
      })
    } catch {
      // Ignore preview signing failures; the rest of the message should still render.
    }
  }

  async function reconcileMessagesFromDb() {
    try {
      const supabase = createBrowserSupabaseClient()
      const { data, error } = await supabase
        .from('human_chat_messages')
        .select('*')
        .eq('channel_id', channel.id)
        .order('created_at', { ascending: true })

      if (error) return

      const rows = (data ?? []) as HumanMessageRow[]
      const now = Date.now()
      setMessages((prev) => {
        const nextRows = [...rows]
        for (const msg of prev) {
          if (!msg.id.startsWith('temp-')) continue
          const tempAt = new Date(msg.created_at).getTime()
          if (!Number.isFinite(tempAt) || now - tempAt > TEMP_MESSAGE_LIFETIME_MS) continue
          const alreadyCovered = rows.some((row) => tempHumanMessageMatchesIncoming(msg, row))
          if (!alreadyCovered) nextRows.push(msg)
        }
        const next = nextRows.sort(sortHumanMessagesByCreatedAtThenId)
        const previousLastId = prev.at(-1)?.id ?? null
        const nextLastId = next.at(-1)?.id ?? null
        const hasNewMessages = next.length > prev.length || nextLastId !== previousLastId
        if (hasNewMessages && nearBottomRef.current && !userTookScrollControlRef.current) {
          pendingIncomingAutoScrollRef.current = true
        }
        return next
      })

      for (const row of rows) {
        if (row.image_storage_path) {
          void loadSignedImageUrl(row.id, row.image_storage_path)
        }
      }
    } catch {
      // Ignore reconcile failures and rely on the next realtime/poll cycle.
    }
  }

  function scrollMessagesToBottom(behavior: ScrollBehavior = 'auto') {
    if (!messagesRef.current) return
    programmaticScrollRef.current = true
    suppressScrollEventsUntilRef.current = Date.now() + 250
    messagesRef.current.scrollTo({ top: messagesRef.current.scrollHeight, behavior })
    nearBottomRef.current = true
    window.setTimeout(() => {
      programmaticScrollRef.current = false
    }, 120)
  }

  const captureReadingScrollAnchor = useCallback(() => {
    const container = messagesRef.current
    if (!container) return
    const containerRect = container.getBoundingClientRect()
    const probeX = containerRect.left + Math.min(24, Math.max(1, containerRect.width / 2))
    const probeOffsets = [2, 10, 24, 48, 80]

    for (const offset of probeOffsets) {
      const probeY = Math.min(containerRect.bottom - 1, containerRect.top + offset)
      const row = document
        .elementFromPoint(probeX, probeY)
        ?.closest<HTMLElement>('[data-human-message-id]')
      if (!row || !container.contains(row)) continue
      const rowRect = row.getBoundingClientRect()
      readingScrollAnchorRef.current = {
        messageId: row.dataset.humanMessageId ?? '',
        offsetTop: rowRect.top - containerRect.top,
      }
      return
    }

    readingScrollAnchorRef.current = null
  }, [])

  const preserveReadingScrollAnchor = useCallback(() => {
    const container = messagesRef.current
    const anchor = readingScrollAnchorRef.current
    if (!container || !anchor?.messageId) return
    const row = document.getElementById(`human-msg-${anchor.messageId}`)
    if (!row) {
      captureReadingScrollAnchor()
      return
    }

    const nextOffsetTop = row.getBoundingClientRect().top - container.getBoundingClientRect().top
    const delta = nextOffsetTop - anchor.offsetTop
    if (Math.abs(delta) >= 1) {
      container.scrollTop += delta
    }
    captureReadingScrollAnchor()
  }, [captureReadingScrollAnchor])

  function handleLoadOlderMessages() {
    const container = messagesRef.current
    if (container) {
      loadOlderRestoreRef.current = {
        previousScrollHeight: container.scrollHeight,
        previousScrollTop: container.scrollTop,
      }
    }
    setVisibleMessageCount((prev) => Math.min(filteredMessages.length, prev + LOAD_OLDER_MESSAGE_STEP))
  }

  function scrollToMessage(messageId: string) {
    const node = document.getElementById(`human-msg-${messageId}`)
    if (!node) return false
    const container = messagesRef.current
    if (container) {
      const containerRect = container.getBoundingClientRect()
      const nodeRect = node.getBoundingClientRect()
      const desiredTopOffset = Math.round(container.clientHeight * 0.25)
      const delta = nodeRect.top - containerRect.top - desiredTopOffset
      container.scrollTop += delta
    } else {
      node.scrollIntoView({ block: 'center' })
    }
    setJumpHighlightMessageId(messageId)
    window.setTimeout(
      () => setJumpHighlightMessageId((prev) => (prev === messageId ? null : prev)),
      2800
    )
    return true
  }

  function jumpToMessage(messageId: string) {
    const targetIndex = messages.findIndex((message) => message.id === messageId)
    if (targetIndex < 0) return

    userTookScrollControlRef.current = true
    initialAutoAnchorUntilRef.current = 0
    postSendAutoAnchorUntilRef.current = 0
    setInitialPositioned(true)
    setMobileActionsMessageId(null)

    if (likedOnly) setLikedOnly(false)
    setVisibleMessageCount((prev) => Math.max(prev, messages.length - targetIndex))

    const runJump = () => {
      scrollToMessage(messageId)
    }
    requestAnimationFrame(runJump)
    const retryDelays = [120, 320, 700, 1300]
    retryDelays.forEach((ms) => {
      window.setTimeout(runJump, ms)
    })
  }

  const quickReactionStorageKey = `humanos_quick_reactions_${profile.userId}`
  const giphyFavoritesStorageKey = `${GIPHY_FAVORITES_STORAGE_PREFIX}:${profile.userId}`

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(quickReactionStorageKey)
      if (!raw) {
        setQuickReactions([...DEFAULT_QUICK_REACTIONS])
        return
      }
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed)) {
        setQuickReactions([...DEFAULT_QUICK_REACTIONS])
        return
      }
      const next = parsed
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .slice(0, MAX_QUICK_REACTIONS)
      setQuickReactions(next.length > 0 ? next : [...DEFAULT_QUICK_REACTIONS])
    } catch {
      setQuickReactions([...DEFAULT_QUICK_REACTIONS])
    }
  }, [quickReactionStorageKey])

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(giphyFavoritesStorageKey)
      if (!raw) {
        setGifFavorites([])
        return
      }
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed)) {
        setGifFavorites([])
        return
      }
      const next = parsed
        .filter((x): x is SavedGiphyItem => (
          x &&
          typeof x.id === 'string' &&
          typeof x.title === 'string' &&
          typeof x.previewUrl === 'string' &&
          typeof x.messageUrl === 'string' &&
          typeof x.savedAt === 'number'
        ))
        .slice(0, 120)
      setGifFavorites(next)
    } catch {
      setGifFavorites([])
    }
  }, [giphyFavoritesStorageKey])

  useEffect(() => {
    setAccessSelection(accessConfig?.allowedUserIds ?? [])
    setAccessError('')
    setShowAccessModal(false)
  }, [channel.id, accessConfig?.allowedUserIds])

  useEffect(() => {
    setWeatherBotEnabledDraft(Boolean(channel.weather_bot_enabled))
    setWeatherZipDraft(channel.weather_zip ?? '')
    setTimeBotEnabledDraft(Boolean(channel.time_bot_enabled))
    setTimeFavoritesDraft((((channel.time_bot_favorites ?? []) as string[]).slice(0, 8)).join(', '))
    setRunningStopwatchStartedAt(channel.time_bot_stopwatch_started_at ?? null)
    setBotConfigError('')
    setShowBotModal(false)
  }, [channel.id, channel.weather_bot_enabled, channel.weather_zip, channel.time_bot_enabled, channel.time_bot_favorites, channel.time_bot_stopwatch_started_at])

  useEffect(() => {
    if (!runningStopwatchStartedAt) return
    const id = window.setInterval(() => setStopwatchNowMs(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [runningStopwatchStartedAt])

  useEffect(() => {
    const hasActiveTimers = messages.some((msg) => {
      const payload = parseTimeBotTimerPayload(msg.content)
      if (!payload) return false
      return new Date(payload.dueAt).getTime() > Date.now()
    })
    if (!hasActiveTimers) return
    const id = window.setInterval(() => setTimerNowMs(Date.now()), 500)
    return () => window.clearInterval(id)
  }, [messages])

  useEffect(() => {
    const jumpMessageId = jumpMessageIdParam
    if (!jumpMessageId) return
    const jumpKey = `${channel.id}:${jumpMessageId}`
    if (initialJumpHandledRef.current === jumpKey) return
    const target = messages.find((m) => m.id === jumpMessageId)
    if (!target) return
    const el = document.getElementById(`human-msg-${jumpMessageId}`)
    if (!el) return
    initialJumpHandledRef.current = jumpKey
    // Do not let initial auto-bottom logic fight deep-link navigation.
    userTookScrollControlRef.current = true
    initialAutoAnchorUntilRef.current = 0
    postSendAutoAnchorUntilRef.current = 0
    setInitialPositioned(true)

    const runJump = () => {
      scrollToMessage(jumpMessageId)
    }
    requestAnimationFrame(runJump)
    const timers = [120, 320, 700, 1300].map((ms) => window.setTimeout(runJump, ms))
    return () => {
      for (const timer of timers) window.clearTimeout(timer)
    }
  }, [messages, jumpMessageIdParam, channel.id])

  useEffect(() => {
    if (hasHumanForwardTargets) {
      setForwardTargetType('human')
      setForwardTargetId((prev) => prev || forwardableHumanChannels[0]?.id || '')
      return
    }
    if (hasAiForwardTargets) {
      setForwardTargetType('ai')
      setForwardTargetId((prev) => prev || availableAiThreads[0]?.id || '')
      return
    }
    setForwardTargetId('')
  }, [hasHumanForwardTargets, hasAiForwardTargets, forwardableHumanChannels, availableAiThreads])

  function revealAtBottom() {
    scrollMessagesToBottom()
    requestAnimationFrame(() => {
      scrollMessagesToBottom()
      initialAutoAnchorUntilRef.current = Math.max(initialAutoAnchorUntilRef.current, Date.now() + 6000)
      setInitialPositioned(true)
      schedulePostRevealAnchors()
    })
  }

  function clearAnchorTimeouts(ref: React.MutableRefObject<number[]>) {
    for (const timeoutId of ref.current) {
      clearTimeout(timeoutId)
    }
    ref.current = []
  }

  function queueAnchorBursts(
    delays: number[],
    untilRef: React.MutableRefObject<number>,
    timeoutsRef: React.MutableRefObject<number[]>
  ) {
    for (const delay of delays) {
      const timeoutId = window.setTimeout(() => {
        if (userTookScrollControlRef.current) return
        if (Date.now() > untilRef.current) return
        scrollMessagesToBottom()
      }, delay)
      timeoutsRef.current.push(timeoutId)
    }
  }

  function schedulePostRevealAnchors() {
    clearAnchorTimeouts(initialPostRevealAnchorsRef)
    queueAnchorBursts([0, 40, 120, 260, 600, 1000, 1800, 3000, 4500, 6500, 8500], initialAutoAnchorUntilRef, initialPostRevealAnchorsRef)
  }

  function startAutoAnchorWindow(ms: number) {
    const until = Date.now() + ms
    initialAutoAnchorUntilRef.current = Math.max(initialAutoAnchorUntilRef.current, until)
    postSendAutoAnchorUntilRef.current = until
    userTookScrollControlRef.current = false
    scrollMessagesToBottom('smooth')
    requestAnimationFrame(() => {
      scrollMessagesToBottom()
    })
    clearAnchorTimeouts(postSendAnchorTimeoutsRef)
    queueAnchorBursts([0, 40, 120, 260, 600, 1000, 1600], postSendAutoAnchorUntilRef, postSendAnchorTimeoutsRef)
  }

  useEffect(() => {
    setHydrated(true)
    const now = Date.now()
    setStopwatchNowMs(now)
    setTimerNowMs(now)
  }, [])

  useEffect(() => {
    setVisibleMessageCount(Math.min(messages.length, INITIAL_VISIBLE_MESSAGE_COUNT))
  }, [channel.id, messages.length])

  useEffect(() => {
    setVisibleMessageCount((prev) => Math.min(Math.max(prev, INITIAL_VISIBLE_MESSAGE_COUNT), filteredMessages.length))
  }, [filteredMessages.length])

  useLayoutEffect(() => {
    const restore = loadOlderRestoreRef.current
    const container = messagesRef.current
    if (!restore || !container) return
    const heightDelta = container.scrollHeight - restore.previousScrollHeight
    container.scrollTop = restore.previousScrollTop + Math.max(heightDelta, 0)
    loadOlderRestoreRef.current = null
  }, [visibleMessageCount])

  useEffect(() => {
    const latestMessageTs = messages.reduce<number>((max, msg) => {
      const ts = new Date(msg.created_at).getTime()
      return Number.isFinite(ts) ? Math.max(max, ts) : max
    }, 0)
    const channelUpdatedTs = new Date(channel.updated_at ?? channel.created_at).getTime()
    const latestTs = Math.max(latestMessageTs, Number.isFinite(channelUpdatedTs) ? channelUpdatedTs : 0)
    if (!latestTs) return
    const latest = new Date(latestTs).toISOString()
    try {
      const current = parseStoredReadMap(window.localStorage.getItem(HUMAN_READ_KEY))
      const prev = current[channel.id]
      if (prev && new Date(prev).getTime() >= new Date(latest).getTime()) return
      current[channel.id] = latest
      window.localStorage.setItem(HUMAN_READ_KEY, JSON.stringify(current))
      window.dispatchEvent(new Event(CHAT_READ_UPDATED_EVENT))
    } catch {
      // ignore localStorage issues
    }
  }, [channel.id, channel.created_at, channel.updated_at, messages])

  // Load signed avatar URLs
  useEffect(() => {
    let active = true
    async function loadAvatars() {
      if (!ownerAvatars) return
      const supabase = createBrowserSupabaseClient()
      const entries = await Promise.all(Object.entries(ownerAvatars).map(async ([userId, raw]) => {
        if (!raw) return null
        if (/^https?:\/\//i.test(raw)) return [userId, raw] as const
        const { data } = await supabase.storage.from('avatars').createSignedUrl(raw, 3600)
        if (!data?.signedUrl) return null
        return [userId, data.signedUrl] as const
      }))
      const resolved: Record<string, string> = Object.fromEntries(entries.filter(Boolean) as Array<readonly [string, string]>)
      if (active) setAvatarUrls(resolved)
    }
    void loadAvatars()
    return () => { active = false }
  }, [ownerAvatars])

  useEffect(() => {
    let active = true
    async function loadBanners() {
      const supabase = createBrowserSupabaseClient()
      const entries = await Promise.all(Object.entries(ownerProfiles).map(async ([userId, summary]) => {
        const raw = summary.profile_banner_url
        if (!raw) return null
        if (/^https?:\/\//i.test(raw) || raw.startsWith('/')) return [userId, raw] as const
        const { data } = await supabase.storage.from('avatars').createSignedUrl(raw, 3600)
        if (!data?.signedUrl) return null
        return [userId, data.signedUrl] as const
      }))
      const resolved: Record<string, string> = Object.fromEntries(entries.filter(Boolean) as Array<readonly [string, string]>)
      if (active) setBannerUrls(resolved)
    }
    void loadBanners()
    return () => { active = false }
  }, [ownerProfiles])

  useEffect(() => {
    let cancelled = false
    const userIds = Object.keys(ownerProfiles).filter((id) => /^[0-9a-f-]{36}$/i.test(id))
    if (userIds.length === 0) return

    async function heartbeat() {
      try {
        await fetch('/api/presence', { method: 'POST' })
      } catch {
        // ignore
      }
    }

    async function loadPresence() {
      try {
        const q = encodeURIComponent(userIds.join(','))
        const res = await fetch(`/api/presence?userIds=${q}`, { cache: 'no-store' })
        if (!res.ok) return
        const data = await res.json() as { statuses: Record<string, { online: boolean }> }
        if (cancelled) return
        const next: Record<string, boolean> = {}
        for (const id of userIds) next[id] = !!data.statuses?.[id]?.online
        next[profile.userId] = true
        setOnlineMap(next)
      } catch {
        // ignore
      }
    }

    void heartbeat()
    void loadPresence()
    const pollInterval = window.setInterval(() => { void loadPresence() }, 15000)
    return () => {
      cancelled = true
      window.clearInterval(pollInterval)
    }
  }, [ownerProfiles, profile.userId])

  useEffect(() => {
    const nextLastMessageId = initialMessages.at(-1)?.id ?? null
    const isSameChannel = prevChannelIdRef.current === channel.id
    const hasNewMessages =
      isSameChannel &&
      (initialMessages.length > prevRenderedMessageCountRef.current ||
        (nextLastMessageId !== null && nextLastMessageId !== prevRenderedLastMessageIdRef.current))

    if (
      initialPositioned &&
      hasNewMessages &&
      nearBottomRef.current &&
      !userTookScrollControlRef.current
    ) {
      pendingIncomingAutoScrollRef.current = true
    }

    setMessages(initialMessages)
    if (!renaming && !savingName) {
      setDraftName(channel.name)
    }

    prevRenderedMessageCountRef.current = initialMessages.length
    prevRenderedLastMessageIdRef.current = nextLastMessageId
  }, [initialMessages, channel.id, channel.name, renaming, savingName])

  useEffect(() => {
    const activeTimers = new Set<string>()
    const staleCompleted = new Set(completedTimerMessageIds)
    for (const msg of messages) {
      const payload = parseTimeBotTimerPayload(msg.content)
      if (!payload) continue
      activeTimers.add(msg.id)
      staleCompleted.delete(msg.id)
      if (scheduledTimerMessageIdsRef.current.has(msg.id)) continue
      scheduledTimerMessageIdsRef.current.add(msg.id)
      const dueAtMs = new Date(payload.dueAt).getTime()
      if (dueAtMs < Date.now() - 5000) {
        setCompletedTimerMessageIds((prev) => (prev.includes(msg.id) ? prev : [...prev, msg.id]))
        continue
      }
      const delay = Math.max(0, dueAtMs - Date.now())
      window.setTimeout(() => {
        playTimerBeep()
        setCompletedTimerMessageIds((prev) => (prev.includes(msg.id) ? prev : [...prev, msg.id]))
        setTimerAlert(`⏰ Time Bot timer done (${Math.round(payload.durationMs / 1000)}s).`)
        window.setTimeout(() => {
          setTimerAlert((prev) => (prev ? null : prev))
        }, 8000)
      }, delay)
    }
    if (staleCompleted.size > 0) {
      setCompletedTimerMessageIds((prev) => prev.filter((id) => !staleCompleted.has(id)))
    }
    for (const id of Array.from(scheduledTimerMessageIdsRef.current)) {
      if (!activeTimers.has(id)) scheduledTimerMessageIdsRef.current.delete(id)
    }
  }, [messages, completedTimerMessageIds])

  useEffect(() => {
    setReactionsByMessageId(initialReactionsByMessageId ?? {})
  }, [initialReactionsByMessageId, channel.id])

  useEffect(() => {
    if (prevChannelIdRef.current !== null && prevChannelIdRef.current !== channel.id) {
      initialScrolledForChannelRef.current = null
      initialLoadedImageIdsRef.current = new Set()
      setInitialPositioned(false)
    }
    initialAutoAnchorUntilRef.current = Date.now() + 9000
    userTookScrollControlRef.current = false
    readingScrollAnchorRef.current = null
    lastObservedScrollHeightRef.current = 0
    clearAnchorTimeouts(initialPostRevealAnchorsRef)
    clearAnchorTimeouts(postSendAnchorTimeoutsRef)
    nearBottomRef.current = true
    pendingIncomingAutoScrollRef.current = false
    prevRenderedMessageCountRef.current = initialMessages.length
    prevRenderedLastMessageIdRef.current = initialMessages.at(-1)?.id ?? null
    prevChannelIdRef.current = channel.id
  }, [channel.id])

  useEffect(() => {
    let active = true

    type SignedUrlCache = Record<string, { url: string; expiresAt: number }>

    function readSignedUrlCache(): SignedUrlCache {
      try {
        const raw = window.sessionStorage.getItem(CHAT_UPLOAD_URL_CACHE_KEY)
        if (!raw) return {}
        return JSON.parse(raw) as SignedUrlCache
      } catch {
        return {}
      }
    }

    function writeSignedUrlCache(cache: SignedUrlCache) {
      try {
        window.sessionStorage.setItem(CHAT_UPLOAD_URL_CACHE_KEY, JSON.stringify(cache))
      } catch {
        // ignore storage issues
      }
    }

    async function loadUrls() {
      const next: Record<string, string> = {}
      const cache = readSignedUrlCache()
      const now = Date.now()
      const pendingPaths = new Set<string>()

      for (const msg of initialMessages) {
        if (!msg.image_storage_path) continue
        const cached = cache[msg.image_storage_path]
        if (cached && cached.expiresAt > now) {
          next[msg.id] = cached.url
        } else {
          pendingPaths.add(msg.image_storage_path)
        }
      }

      if (pendingPaths.size > 0) {
        const resolved = await Promise.all(
          Array.from(pendingPaths).map(async (path) => {
            const signed = await getHumanChatUploadUrl(path)
            return [path, signed] as const
          })
        )
        for (const [path, signed] of resolved) {
          if (!signed) continue
          cache[path] = { url: signed, expiresAt: now + SIGNED_URL_CACHE_TTL_MS }
        }
        writeSignedUrlCache(cache)

        for (const msg of initialMessages) {
          if (!msg.image_storage_path) continue
          const cached = cache[msg.image_storage_path]
          if (cached?.url) next[msg.id] = cached.url
        }
      }

      if (active) setImageUrls(next)
    }
    void loadUrls()
    return () => {
      active = false
    }
  }, [initialMessages])

  useLayoutEffect(() => {
    if (!messagesRef.current) return
    if (hasJumpTarget) return
    if (initialPositioned && initialScrolledForChannelRef.current === channel.id) return
    scrollMessagesToBottom()
    initialScrolledForChannelRef.current = channel.id
  }, [channel.id, messages.length, imageUrls, initialPositioned, hasJumpTarget])

  useEffect(() => {
    if (hasJumpTarget) return
    if (initialPositioned) return
    revealAtBottom()
  }, [channel.id, initialPositioned, hasJumpTarget])

  useEffect(() => {
    if (hasJumpTarget) return
    if (!initialPositioned) return
    if (userTookScrollControlRef.current) return
    if (Date.now() > initialAutoAnchorUntilRef.current) return

    requestAnimationFrame(() => {
      if (userTookScrollControlRef.current) return
      if (Date.now() > initialAutoAnchorUntilRef.current) return
      scrollMessagesToBottom()
    })
  }, [imageUrls, messages.length, initialPositioned, hasJumpTarget])

  useEffect(() => {
    if (hasJumpTarget) return
    if (!initialPositioned) return
    const container = messagesRef.current
    if (!container) return

    lastObservedScrollHeightRef.current = container.scrollHeight
    const keepAtBottom = () => {
      const nextHeight = container.scrollHeight
      if (nextHeight === lastObservedScrollHeightRef.current) return
      lastObservedScrollHeightRef.current = nextHeight

      const initialAnchorActive = Date.now() <= initialAutoAnchorUntilRef.current
      const shouldStayPinned = nearBottomRef.current && !userTookScrollControlRef.current
      if (initialAnchorActive || shouldStayPinned) {
        scrollMessagesToBottom()
      } else if (userTookScrollControlRef.current) {
        preserveReadingScrollAnchor()
      }
    }

    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(keepAtBottom)
    resizeObserver?.observe(container)
    for (const child of Array.from(container.children)) {
      resizeObserver?.observe(child)
    }
    const interval = window.setInterval(keepAtBottom, 250)
    return () => {
      resizeObserver?.disconnect()
      window.clearInterval(interval)
    }
  }, [channel.id, visibleMessages.length, initialPositioned, hasJumpTarget, preserveReadingScrollAnchor])

  useEffect(() => {
    if (!initialPositioned) return
    if (!pendingIncomingAutoScrollRef.current) return
    pendingIncomingAutoScrollRef.current = false
    startAutoAnchorWindow(1400)
  }, [messages.length, imageUrls, initialPositioned])

  useEffect(() => {
    let supabase: ReturnType<typeof createBrowserSupabaseClient> | null = null
    let realtimeChannel:
      | ReturnType<ReturnType<typeof createBrowserSupabaseClient>['channel']>
      | null = null

    try {
      supabase = createBrowserSupabaseClient()
      realtimeChannel = supabase
        .channel(`channels-${channel.id}`)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'human_chat_messages',
            filter: `channel_id=eq.${channel.id}`,
          },
          (payload) => {
            const incoming = payload.new as HumanMessageRow
            if (!incoming?.id) return
            if (nearBottomRef.current && !userTookScrollControlRef.current) {
              pendingIncomingAutoScrollRef.current = true
            }
            setMessages((prev) => mergeHumanMessage(prev, incoming))
            if (incoming.image_storage_path) {
              void loadSignedImageUrl(incoming.id, incoming.image_storage_path)
            }
          }
        )
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'human_chat_messages',
            filter: `channel_id=eq.${channel.id}`,
          },
          (payload) => {
            const incoming = payload.new as HumanMessageRow
            if (!incoming?.id) return
            setMessages((prev) => mergeHumanMessage(prev, incoming))
            if (incoming.image_storage_path) {
              void loadSignedImageUrl(incoming.id, incoming.image_storage_path)
            }
          }
        )
        .on(
          'postgres_changes',
          {
            event: 'DELETE',
            schema: 'public',
            table: 'human_chat_messages',
            filter: `channel_id=eq.${channel.id}`,
          },
          (payload) => {
            const deleted = payload.old as { id?: string }
            if (!deleted?.id) return
            setMessages((prev) => prev.filter((msg) => msg.id !== deleted.id))
            setReactionsByMessageId((prev) => {
              if (!(deleted.id! in prev)) return prev
              const next = { ...prev }
              delete next[deleted.id!]
              return next
            })
          }
        )
        .subscribe((status) => {
          if (status === 'CHANNEL_ERROR') {
            console.warn('Human chat realtime unavailable; using polling fallback.')
          }
        })
    } catch (error) {
      console.warn('Human chat realtime unavailable; using polling fallback.', error)
    }

    return () => {
      if (supabase && realtimeChannel) {
        void supabase.removeChannel(realtimeChannel)
      }
    }
  }, [channel.id])

  useEffect(() => {
    let active = true
    let inFlight = false

    const tick = async () => {
      if (!active || inFlight) return
      if (
        document.visibilityState !== 'visible' ||
        showArchiveModal ||
        archivingChannel ||
        showDeleteModal ||
        deletingChannel ||
        showAccessModal ||
        savingAccess ||
        showBotModal ||
        savingBotConfig
      ) return
      inFlight = true
      try {
        await reconcileMessagesFromDb()
      } finally {
        inFlight = false
      }
    }

    const interval = window.setInterval(() => {
      void tick()
    }, 8000)
    void tick()

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void tick()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      active = false
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [channel.id, showArchiveModal, archivingChannel, showDeleteModal, deletingChannel, showAccessModal, savingAccess, showBotModal, savingBotConfig])

  useEffect(() => {
    return () => {
      if (initialRevealTimeoutRef.current) {
        clearTimeout(initialRevealTimeoutRef.current)
      }
      for (const timeoutId of initialPostRevealAnchorsRef.current) {
        clearTimeout(timeoutId)
      }
      for (const timeoutId of postSendAnchorTimeoutsRef.current) {
        clearTimeout(timeoutId)
      }
    }
  }, [])

  useEffect(() => {
    if (!fullscreenImage) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFullscreenImage(null)
        return
      }
      if (e.key === '+' || e.key === '=') {
        setFullscreenZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)))
      }
      if (e.key === '-') {
        setFullscreenZoom((z) => {
          const next = Math.max(1, +(z - 0.25).toFixed(2))
          if (next === 1) setFullscreenPan({ x: 0, y: 0 })
          return next
        })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [fullscreenImage])

  useEffect(() => {
    if (!fullscreenImage) {
      setFullscreenZoom(1)
      setFullscreenPan({ x: 0, y: 0 })
      fullscreenDragRef.current = null
      return
    }
    setFullscreenZoom(1)
    setFullscreenPan({ x: 0, y: 0 })
  }, [fullscreenImage])

  useEffect(() => {
    if (fullscreenZoom <= 1) {
      setFullscreenPan({ x: 0, y: 0 })
      fullscreenDragRef.current = null
    }
  }, [fullscreenZoom])

  useEffect(() => {
    if (!replyingToMessageId) return
    requestAnimationFrame(() => {
      textareaRef.current?.focus()
      textareaRef.current?.scrollIntoView({ block: 'nearest' })
    })
    startAutoAnchorWindow(1200)
  }, [replyingToMessageId])

  async function handleRename() {
    const next = draftName.trim()
    if (!next || next === channel.name) {
      setRenaming(false)
      setDraftName(channel.name)
      return
    }
    setSavingName(true)
    const result = await renameHumanChannel(channel.id, next)
    setSavingName(false)
    if (result.success) {
      setRenaming(false)
      setDraftName(next)
      router.refresh()
    }
  }

  async function handleArchiveChannel() {
    if (archivingChannel) return
    const actionLabel = channel.archived_at ? 'unarchive' : 'archive'
    setArchiveModalError('')
    setArchivingChannel(true)
    try {
      const result = channel.archived_at
        ? await unarchiveHumanChannel(channel.id)
        : await archiveHumanChannel(channel.id)
      if (result.success) {
        setShowArchiveModal(false)
        window.location.assign(channel.archived_at ? `/channels/${channel.id}` : '/channels')
        return
      }
      setArchiveModalError(result.error || `Could not ${actionLabel} channel`)
    } catch {
      setArchiveModalError(`Could not ${actionLabel} channel`)
    } finally {
      setArchivingChannel(false)
    }
  }

  async function handleDeleteChannel() {
    if (deletingChannel) return
    setDeleteModalError('')
    setDeletingChannel(true)
    try {
      const result = await deleteHumanChannel(channel.id)
      if (result.success) {
        setShowDeleteModal(false)
        window.location.assign('/channels')
        return
      }
      setDeleteModalError(result.error || 'Could not delete channel')
    } catch {
      setDeleteModalError('Could not delete channel')
    } finally {
      setDeletingChannel(false)
    }
  }

  async function handleSaveAccess() {
    if (savingAccess) return
    setSavingAccess(true)
    setAccessError('')
    try {
      const result = await updateHumanChannelAccess(channel.id, accessSelection)
      if (!result.success) {
        setAccessError(result.error || 'Could not update channel access')
        return
      }
      setShowAccessModal(false)
      router.refresh()
    } catch {
      setAccessError('Could not update channel access')
    } finally {
      setSavingAccess(false)
    }
  }

  async function handleSaveBotConfig() {
    if (savingBotConfig) return
    setSavingBotConfig(true)
    setBotConfigError('')
    const zip = weatherZipDraft.trim()
    if (zip && !/^\d{5}$/.test(zip)) {
      setSavingBotConfig(false)
      setBotConfigError('ZIP must be a 5-digit US ZIP code')
      return
    }
    const favorites = Array.from(
      new Set(
        timeFavoritesDraft
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean)
      )
    ).slice(0, 8)
    try {
      const result = await updateHumanChannelBots(channel.id, {
        weatherEnabled: weatherBotEnabledDraft,
        weatherZip: zip || null,
        timeEnabled: timeBotEnabledDraft,
        timeFavorites: favorites,
      })
      if (!result.success) {
        setBotConfigError(result.error || 'Could not update bot settings')
        return
      }
      setShowBotModal(false)
      router.refresh()
    } catch {
      setBotConfigError('Could not update bot settings')
    } finally {
      setSavingBotConfig(false)
    }
  }

  function toggleAccessUser(userId: string) {
    setAccessSelection((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    )
  }

  async function handleTogglePinChannel() {
    if (pinningChannel) return
    setPinningChannel(true)
    try {
      const result = channel.pinned_at
        ? await unpinHumanChannel(channel.id)
        : await pinHumanChannel(channel.id)
      if (!result.success) {
        window.alert(result.error || `Could not ${channel.pinned_at ? 'unpin' : 'pin'} channel`)
        return
      }
      router.refresh()
    } finally {
      setPinningChannel(false)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if ((!input.trim() && attachments.length === 0) || sending) return

    const rawInput = input
    const pendingAttachments = attachments
    const pendingReplyToMessageId = replyingToMessageId
    const trimmedContent = rawInput.trim()
    const entries = pendingAttachments.length > 0
      ? pendingAttachments.map((pendingAttachment, index) => ({
          attachment: pendingAttachment,
          content: index === 0 ? (trimmedContent || null) : null,
          replyToMessageId: index === 0 ? pendingReplyToMessageId : null,
        }))
      : [{ attachment: null, content: trimmedContent || null, replyToMessageId: pendingReplyToMessageId }]
    const tempMessages: HumanMessageRow[] = entries.map(({ attachment: pendingAttachment, content, replyToMessageId }, index) => ({
      id: `temp-${Date.now()}-${index}`,
      channel_id: channel.id,
      author_id: profile.userId,
      bot_name: null,
      content,
      image_storage_path: pendingAttachment?.storagePath ?? null,
      image_mime_type: pendingAttachment?.mimeType ?? null,
      reply_to_message_id: replyToMessageId,
      created_at: new Date().toISOString(),
      edited_at: null,
    }))

    setInput('')
    setAttachments([])
    setReplyingToMessageId(null)
    setMessages((prev) => tempMessages.reduce((next, message) => mergeHumanMessage(next, message), prev))
    setImageUrls((prev) => {
      const next = { ...prev }
      for (let index = 0; index < tempMessages.length; index += 1) {
        const tempMessage = tempMessages[index]
        const previewUrl = entries[index]?.attachment?.previewUrl
        if (previewUrl) next[tempMessage.id] = previewUrl
      }
      return next
    })
    startAutoAnchorWindow(2500)
    setSending(true)
    setUploadError('')
    let firstFailure: string | null = null
    let failureIndex = -1
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index]
      const result = await postHumanMessage({
        channelId: channel.id,
        content: entry.content,
        imageStoragePath: entry.attachment?.storagePath,
        imageMimeType: entry.attachment?.mimeType,
        replyToMessageId: entry.replyToMessageId,
      })
      if (!result.success) {
        firstFailure = result.error || 'Could not send message'
        failureIndex = index
        break
      }
    }
    setSending(false)

    if (!firstFailure) {
      setUploadError('')
      void reconcileMessagesFromDb()
      return
    }
    const unsentTempIds = tempMessages.slice(Math.max(failureIndex, 0)).map((msg) => msg.id)
    setMessages((prev) => prev.filter((msg) => !unsentTempIds.includes(msg.id)))
    setImageUrls((prev) => {
      const next = { ...prev }
      for (const tempId of unsentTempIds) delete next[tempId]
      return next
    })
    setAttachments(entries.slice(Math.max(failureIndex, 0)).map((entry) => entry.attachment).filter((value): value is UploadedAttachment => Boolean(value)))
    if (failureIndex <= 0) {
      setInput(rawInput)
      setReplyingToMessageId(pendingReplyToMessageId)
    }
    setUploadError(firstFailure)
    void reconcileMessagesFromDb()
  }

  async function sendTimeBotCommand(command: string) {
    if (!command.trim() || timeActionBusy) return
    setTimeActionBusy(command)
    setUploadError('')
    const result = await postHumanMessage({
      channelId: channel.id,
      content: command,
    })
    if (!result.success) {
      setUploadError(result.error || 'Could not run Time Bot command')
      setTimeActionBusy(null)
      return
    }

    if (command === '/stopwatch start') {
      setRunningStopwatchStartedAt(new Date().toISOString())
    }
    if (command === '/stopwatch stop' || command === '/stopwatch reset') {
      setRunningStopwatchStartedAt(null)
    }

    setTimeActionBusy(null)
    startAutoAnchorWindow(1200)
    void reconcileMessagesFromDb()
  }

  async function handleMessageDelete(id: string) {
    await deleteHumanMessage(id)
    router.refresh()
  }

  function beginEditMessage(msg: HumanMessageRow) {
    if (!msg.author_id) return
    if (!(msg.author_id === profile.userId || profile.role === 'admin')) return
    if (!msg.content?.trim()) return
    setMobileActionsMessageId(null)
    setEditingMessageId(msg.id)
    setEditingDraft(msg.content)
  }

  function cancelEditMessage() {
    setEditingMessageId(null)
    setEditingDraft('')
  }

  async function saveEditMessage(msg: HumanMessageRow) {
    if (!editingMessageId || editingMessageId !== msg.id) return
    const nextContent = editingDraft.trim()
    if (!nextContent) return
    if (nextContent === (msg.content ?? '').trim()) {
      cancelEditMessage()
      return
    }
    setSavingEditMessage(true)
    const result = await editHumanMessage({ messageId: msg.id, content: nextContent })
    setSavingEditMessage(false)
    if (!result.success) {
      setUploadError(result.error || 'Could not edit message')
      return
    }
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msg.id
          ? { ...m, content: result.content ?? nextContent, edited_at: result.editedAt ?? new Date().toISOString() }
          : m
      )
    )
    cancelEditMessage()
  }

  async function handleToggleReaction(messageId: string, emoji: string) {
    const normalized = emoji.trim()
    if (!normalized) return
    setQuickReactions((prev) => {
      const next = nextRecentReactions(prev, normalized)
      try {
        window.localStorage.setItem(quickReactionStorageKey, JSON.stringify(next))
      } catch {
        // ignore
      }
      return next
    })
    setReactionsByMessageId((prev) => {
      const current = prev[messageId] ?? []
      const exists = current.some((r) => r.userId === profile.userId && r.emoji === normalized)
      const nextRows = exists
        ? current.filter((r) => !(r.userId === profile.userId && r.emoji === normalized))
        : [...current, { emoji: normalized, userId: profile.userId }]
      return { ...prev, [messageId]: nextRows }
    })
    const result = await toggleHumanMessageReaction({ channelId: channel.id, messageId, emoji: normalized })
    if (!result.success) {
      router.refresh()
    }
  }

  function openForwardModal(messageId: string) {
    setForwardingMessageId(messageId)
    setForwardError('')
    if (hasHumanForwardTargets) {
      setForwardTargetType('human')
      setForwardTargetId(forwardableHumanChannels[0]?.id || '')
    } else {
      setForwardTargetType('ai')
      setForwardTargetId(availableAiThreads[0]?.id || '')
    }
    setShowForwardModal(true)
  }

  async function handleForwardSubmit() {
    if (!forwardingMessageId) return
    if (!forwardTargetId) {
      setForwardError('Select a destination first')
      return
    }
    setForwarding(true)
    setForwardError('')
    const result = await forwardHumanMessage({
      sourceChannelId: channel.id,
      messageId: forwardingMessageId,
      destinationType: forwardTargetType,
      destinationId: forwardTargetId,
    })
    setForwarding(false)
    if (!result.success) {
      setForwardError(result.error || 'Could not forward message')
      return
    }
    setShowForwardModal(false)
    setForwardingMessageId(null)
  }

  async function uploadChatMedia(file: File) {
    const isImage = file.type.startsWith('image/')
    const isMp3 = file.type === 'audio/mpeg' || /\.mp3$/i.test(file.name)
    if (!isImage && !isMp3) {
      setUploadError('Only image or MP3 uploads are supported in Human Chat right now.')
      return
    }
    const maxSizeMb = isMp3 ? 20 : 10
    if (file.size > maxSizeMb * 1024 * 1024) {
      setUploadError(`${isMp3 ? 'MP3' : 'Image'} must be ${maxSizeMb}MB or smaller.`)
      return
    }

    setUploadingImage(true)
    setUploadError('')
    try {
      const uploadFile = isImage
        ? await optimizeImageUpload(file, {
            maxWidth: 1600,
            maxHeight: 1600,
            quality: 0.82,
          })
        : file
      const supabase = createBrowserSupabaseClient()
      const ext = uploadFile.name.split('.').pop() || (isMp3 ? 'mp3' : 'png')
      const randomPart = Math.random().toString(36).slice(2)
      const safeStem = sanitizeFileStem(uploadFile.name)
      const suffix = safeStem ? `-${safeStem}` : ''
      const storagePath = `${profile.userId}/${Date.now()}-${randomPart}${suffix}.${ext}`
      const { error } = await supabase.storage
        .from('chat-uploads')
        .upload(storagePath, uploadFile, { cacheControl: '3600', upsert: false })

      if (error) throw new Error(error.message)

      const previewUrl = URL.createObjectURL(uploadFile)
      return {
        storagePath,
        mimeType: uploadFile.type || (isMp3 ? 'audio/mpeg' : 'image/png'),
        previewUrl,
        kind: isMp3 ? 'audio' : 'image',
        fileName: uploadFile.name,
      } satisfies UploadedAttachment
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Upload failed')
      return null
    } finally {
      setUploadingImage(false)
    }
  }

  async function uploadChatMediaFiles(files: File[]) {
    if (files.length === 0) return
    const audioFiles = files.filter((file) => file.type === 'audio/mpeg' || /\.mp3$/i.test(file.name))
    if (audioFiles.length > 1 || (audioFiles.length === 1 && files.length > 1)) {
      setUploadError('Upload MP3 files one at a time. Multiple-image upload is supported, but audio stays single for now.')
      return
    }

    const nextAttachments: UploadedAttachment[] = []
    for (const file of files) {
      const uploaded = await uploadChatMedia(file)
      if (uploaded) nextAttachments.push(uploaded)
    }
    if (nextAttachments.length === 0) return
    setAttachments((prev) => [...prev, ...nextAttachments])
  }

  async function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(e.clipboardData.items)
      .map((item) => (item.kind === 'file' ? item.getAsFile() : null))
      .filter((file): file is File => Boolean(file && file.type.startsWith('image/')))

    if (files.length === 0) return
    e.preventDefault()
    await uploadChatMediaFiles(files)
  }

  async function openGeneratedImagePicker() {
    setShowGeneratedPicker(true)
    if (generatedPickerItems.length > 0 || generatedPickerLoading) return
    setGeneratedPickerLoading(true)
    setGeneratedPickerError('')
    try {
      const items = await getGeneratedImagesForHumanChatPicker(24)
      setGeneratedPickerItems(items)
    } catch {
      setGeneratedPickerError('Could not load generated images.')
    } finally {
      setGeneratedPickerLoading(false)
    }
  }

  async function handleSelectGeneratedImage(imageId: string) {
    setSelectingGeneratedImageId(imageId)
    setGeneratedPickerError('')
    const result = await copyGeneratedImageToHumanChatUpload(imageId)
    setSelectingGeneratedImageId(null)
    if (!result.success || !result.attachment) {
      setGeneratedPickerError(result.error || 'Could not attach selected image.')
      return
    }
    const selectedAttachment = result.attachment
    setAttachments((prev) => [...prev, {
      storagePath: selectedAttachment.storagePath,
      mimeType: selectedAttachment.mimeType,
      previewUrl: selectedAttachment.previewUrl,
      kind: 'image',
    }])
    setShowGeneratedPicker(false)
  }

  async function fetchGiphyItems(kind: 'trending' | 'search', query = '') {
    if (!GIPHY_API_KEY) {
      setGifError('GIPHY key is missing in env.')
      return
    }
    setGifLoading(true)
    setGifError('')
    try {
      const params = new URLSearchParams({
        api_key: GIPHY_API_KEY,
        rating: 'g',
        limit: '24',
        bundle: 'messaging_non_clips',
      })
      if (kind === 'search') params.set('q', query.trim())
      const endpoint = kind === 'search' ? 'search' : 'trending'
      const res = await fetch(`https://api.giphy.com/v1/gifs/${endpoint}?${params.toString()}`)
      if (!res.ok) throw new Error(`GIPHY request failed (${res.status})`)
      const data = await res.json() as {
        data?: Array<{
          id: string
          title?: string
          images?: Record<string, { url?: string }>
        }>
      }
      const items = (data.data ?? [])
        .map((gif): GiphyPickerItem | null => {
          const previewUrl =
            gif.images?.fixed_width_small?.url ||
            gif.images?.fixed_width?.url ||
            gif.images?.downsized?.url ||
            ''
          const messageUrl =
            gif.images?.downsized?.url ||
            gif.images?.original?.url ||
            gif.images?.fixed_width?.url ||
            ''
          if (!previewUrl || !messageUrl) return null
          return {
            id: gif.id,
            title: gif.title?.trim() || 'GIF',
            previewUrl,
            messageUrl,
          }
        })
        .filter((v): v is GiphyPickerItem => Boolean(v))
      setGifItems(items)
      setGifSource(kind)
    } catch (error) {
      setGifError(error instanceof Error ? error.message : 'Could not load GIFs.')
    } finally {
      setGifLoading(false)
    }
  }

  function isGifFavorited(gifId: string) {
    return gifFavorites.some((x) => x.id === gifId)
  }

  function handleToggleGifFavorite(gif: GiphyPickerItem) {
    setGifFavorites((prev) => {
      const exists = prev.some((x) => x.id === gif.id)
      const next = exists
        ? prev.filter((x) => x.id !== gif.id)
        : [{ ...gif, savedAt: Date.now() }, ...prev].slice(0, 120)
      try {
        window.localStorage.setItem(giphyFavoritesStorageKey, JSON.stringify(next))
      } catch {
        // ignore localStorage issues
      }
      if (gifSource === 'favorites') {
        setGifItems(next.map((item) => ({
          id: item.id,
          title: item.title,
          previewUrl: item.previewUrl,
          messageUrl: item.messageUrl,
        })))
      }
      return next
    })
  }

  async function openGifPicker() {
    setShowGifPicker(true)
    if (gifItems.length > 0 || gifLoading) return
    await fetchGiphyItems('trending')
  }

  async function handleGifSearchSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!gifQuery.trim()) {
      await fetchGiphyItems('trending')
      return
    }
    await fetchGiphyItems('search', gifQuery)
  }

  function showFavoriteGifs() {
    setGifSource('favorites')
    setGifError('')
    setGifLoading(false)
    setGifItems(gifFavorites.map((item) => ({
      id: item.id,
      title: item.title,
      previewUrl: item.previewUrl,
      messageUrl: item.messageUrl,
    })))
  }

  async function handleSendGif(gif: GiphyPickerItem) {
    if (sendingGifId) return
    setSendingGifId(gif.id)
    setGifError('')
    const result = await postHumanMessage({
      channelId: channel.id,
      content: gif.messageUrl,
      replyToMessageId: replyingToMessageId,
    })
    setSendingGifId(null)
    if (!result.success) {
      setGifError(result.error || 'Could not send GIF.')
      return
    }
    setShowGifPicker(false)
    setReplyingToMessageId(null)
    startAutoAnchorWindow(1800)
    void reconcileMessagesFromDb()
  }

  function insertEmoji(emoji: string) {
    const el = textareaRef.current
    if (!el) {
      setInput((prev) => `${prev}${emoji}`)
      return
    }
    const start = el.selectionStart ?? input.length
    const end = el.selectionEnd ?? input.length
    const next = input.slice(0, start) + emoji + input.slice(end)
    setInput(next)
    requestAnimationFrame(() => {
      el.focus()
      const pos = start + emoji.length
      el.setSelectionRange(pos, pos)
    })
  }

  function handleComposerKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if ((!input.trim() && attachments.length === 0) || sending) return
      void handleSubmit(e)
    }
  }

  function handleInitialMessageImageReady(messageId: string) {
    if (!userTookScrollControlRef.current && Date.now() <= initialAutoAnchorUntilRef.current) {
      scrollMessagesToBottom()
    }
    if (initialPositioned) return
    initialLoadedImageIdsRef.current.add(messageId)
    if (initialImageMessageIds.every((id) => initialLoadedImageIdsRef.current.has(id))) {
      revealAtBottom()
    }
  }

  function handleMessagesScroll() {
    if (!initialPositioned) return
    if (messagesRef.current) {
      const distanceFromBottom =
        messagesRef.current.scrollHeight - messagesRef.current.scrollTop - messagesRef.current.clientHeight
      nearBottomRef.current = distanceFromBottom <= 120
    }
    if (programmaticScrollRef.current) return
    if (Date.now() <= suppressScrollEventsUntilRef.current) return
    if (nearBottomRef.current) {
      userTookScrollControlRef.current = false
      readingScrollAnchorRef.current = null
      return
    }
    userTookScrollControlRef.current = true
    initialAutoAnchorUntilRef.current = 0
    postSendAutoAnchorUntilRef.current = 0
    captureReadingScrollAnchor()
  }

  function handleMessageRowTap(e: React.MouseEvent<HTMLDivElement>, messageId: string) {
    e.stopPropagation()
    const target = e.target as HTMLElement | null
    if (target?.closest('button,a,input,textarea,select,iframe')) return
    setMobileActionsMessageId((prev) => (prev === messageId ? null : messageId))
  }

  function renderTextWithLinks(text: string) {
    const parts = text.split(URL_REGEX)
    return parts.map((part, index) => {
      if (/^https?:\/\//i.test(part)) {
        return (
          <a
            key={`link-${index}-${part}`}
            href={part}
            target="_blank"
            rel="noreferrer"
            className={styles.inlineLink}
            onClick={(e) => e.stopPropagation()}
          >
            {part}
          </a>
        )
      }
      if (/^\/(?:chat|channels)\//i.test(part)) {
        return (
          <a
            key={`link-internal-${index}-${part}`}
            href={part}
            className={styles.inlineLink}
            onClick={(e) => e.stopPropagation()}
          >
            {part}
          </a>
        )
      }
      return <span key={`text-${index}`}>{part}</span>
    })
  }

  function getReactionGroups(messageId: string) {
    const rows = reactionsByMessageId[messageId] ?? []
    const grouped = new Map<string, { emoji: string; count: number; reactedByMe: boolean; userNames: string[] }>()
    for (const row of rows) {
      const name = row.userId === profile.userId ? profile.displayName : (ownerNames[row.userId] ?? 'Unknown')
      const existing = grouped.get(row.emoji)
      if (existing) {
        existing.count += 1
        if (row.userId === profile.userId) existing.reactedByMe = true
        if (!existing.userNames.includes(name)) existing.userNames.push(name)
      } else {
        grouped.set(row.emoji, {
          emoji: row.emoji,
          count: 1,
          reactedByMe: row.userId === profile.userId,
          userNames: [name],
        })
      }
    }
    return Array.from(grouped.values()).sort((a, b) => b.count - a.count || a.emoji.localeCompare(b.emoji))
  }

  const messageMap = new Map(messages.map((m) => [m.id, m]))

  function getReplyPreview(messageId: string | null) {
    if (!messageId) return null
    return messageMap.get(messageId) ?? null
  }

  function getMessageSnippet(message: HumanMessageRow | null) {
    if (!message) return 'Original message unavailable'
    const botHelpPayload = parseBotHelpPayload(message.content)
    if (botHelpPayload) return `Bot Help (${botHelpPayload.activeCount} active)`
    const stopwatchPayload = parseTimeBotStopwatchPayload(message.content)
    if (stopwatchPayload) {
      if (stopwatchPayload.mode === 'start') return 'Stopwatch started'
      if (stopwatchPayload.mode === 'stop') return `Stopwatch stopped (${formatElapsedDuration(stopwatchPayload.elapsedMs)})`
      return 'Stopwatch reset'
    }
    const timerPayload = parseTimeBotTimerPayload(message.content)
    if (timerPayload) {
      return `Timer ${Math.round(timerPayload.durationMs / 1000)}s (due ${displayChatDate(
        hydrated,
        timerPayload.dueAt,
        { hour: '2-digit', minute: '2-digit', second: '2-digit' }
      )})`
    }
    const weatherPayload = parseWeatherBotPayload(message.content)
    if (weatherPayload) return `Weather update for ${weatherPayload.zip}`
    if (extractGiphyGifUrl(message.content)) return 'GIF'
    if (extractSunoEmbedUrl(message.content)) return 'Suno track'
    if (extractYouTubeEmbedUrl(message.content)) return 'YouTube video'
    if (extractXEmbedUrl(message.content)) return 'X post'
    if (message.content?.trim()) return message.content.trim()
    if (message.image_mime_type?.startsWith('audio/')) return 'Audio'
    if (message.image_storage_path) return 'Image'
    return 'Message'
  }

  function getReplyPreviewImageSrc(message: HumanMessageRow | null) {
    if (!message) return null
    const giphyUrl = extractGiphyGifUrl(message.content)
    if (giphyUrl) return giphyUrl
    if (message.image_storage_path && imageUrls[message.id]) return imageUrls[message.id]
    return null
  }

  async function handleCopyMessage(msg: HumanMessageRow) {
    const botHelpPayload = parseBotHelpPayload(msg.content)
    const botHelpSummary = botHelpPayload
      ? `Bot Help: ${botHelpPayload.sections.map((s) => s.bot).join(', ') || 'No active bots'}`
      : null
    const stopwatchPayload = parseTimeBotStopwatchPayload(msg.content)
    const stopwatchSummary = stopwatchPayload
      ? stopwatchPayload.mode === 'start'
        ? `Stopwatch started at ${stopwatchPayload.startedAt ? new Date(stopwatchPayload.startedAt).toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : 'unknown time'}`
        : stopwatchPayload.mode === 'stop'
          ? `Stopwatch stopped after ${formatElapsedDuration(stopwatchPayload.elapsedMs)}`
          : 'Stopwatch reset'
      : null
    const timerPayload = parseTimeBotTimerPayload(msg.content)
    const timerSummary = timerPayload
      ? `Timer: ${Math.round(timerPayload.durationMs / 1000)}s, due ${new Date(timerPayload.dueAt).toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
      : null
    const weatherPayload = parseWeatherBotPayload(msg.content)
    const weatherSummary = weatherPayload
      ? `${weatherPayload.location} (${weatherPayload.zip}) • ${weatherPayload.nowTempF ?? '--'}°F, ${weatherPayload.nowCondition}`
      : null
    const text = botHelpSummary ?? stopwatchSummary ?? timerSummary ?? weatherSummary ?? msg.content?.trim()
    const giphyUrl = extractGiphyGifUrl(msg.content)
    const imageUrl = msg.image_storage_path ? imageUrls[msg.id] : null
    const value = text || giphyUrl || imageUrl
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      setCopiedMessageId(msg.id)
      window.setTimeout(() => {
        setCopiedMessageId((prev) => (prev === msg.id ? null : prev))
      }, 1200)
    } catch {
      // ignore clipboard failures
    }
  }

  async function handleFullscreenDownload() {
    if (!fullscreenImage) return
    try {
      const res = await fetch(fullscreenImage.src)
      if (!res.ok) throw new Error('Download failed')
      const blob = await res.blob()
      const objectUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = objectUrl
      a.download = 'chat-image'
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(objectUrl)
    } catch {
      // Some third-party URLs (for example GIF CDNs) may not allow programmatic download via fetch.
      // In those cases the Open button remains available.
    }
  }

  function handleFullscreenOpen() {
    if (!fullscreenImage) return
    window.open(fullscreenImage.src, '_blank', 'noopener,noreferrer')
  }

  function canForceDownloadFullscreenImage(src: string | null) {
    if (!src) return false
    try {
      const url = new URL(src)
      const host = url.hostname.toLowerCase()
      if (host.includes('giphy.com')) return false
      if (host.includes('tenor.com')) return false
      return true
    } catch {
      return false
    }
  }

  function handleFullscreenPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (fullscreenZoom <= 1) return
    fullscreenDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      panX: fullscreenPan.x,
      panY: fullscreenPan.y,
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function handleFullscreenPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const drag = fullscreenDragRef.current
    if (!drag || drag.pointerId !== e.pointerId || fullscreenZoom <= 1) return
    const dx = e.clientX - drag.startX
    const dy = e.clientY - drag.startY
    setFullscreenPan({ x: drag.panX + dx, y: drag.panY + dy })
  }

  function handleFullscreenPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    const drag = fullscreenDragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    fullscreenDragRef.current = null
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // ignore
    }
  }

  const selectedProfileSummary = selectedProfileUserId ? ownerProfiles[selectedProfileUserId] : null
  const selectedProfileCard: HumanProfileCardUser | null = selectedProfileUserId && selectedProfileSummary ? {
    userId: selectedProfileUserId,
    name: selectedProfileSummary.display_name ?? ownerNames[selectedProfileUserId] ?? 'Unknown',
    role: selectedProfileSummary.role,
    badge: selectedProfileUserId === channel.owner_id ? 'Owner' : undefined,
    handle: selectedProfileSummary.profile_handle,
    statusText: selectedProfileSummary.profile_status,
    bio: selectedProfileSummary.profile_bio,
    accentColor: selectedProfileSummary.profile_accent_color,
    profileBadges: selectedProfileSummary.profile_badges,
    favoriteGames: selectedProfileSummary.favorite_games,
    avatarUrl: avatarUrls[selectedProfileUserId] ?? null,
    bannerUrl: bannerUrls[selectedProfileUserId] ?? null,
    online: !!onlineMap[selectedProfileUserId],
  } : null

  return (
    <div className={styles.room}>
      <div className={styles.header}>
        <div className={styles.headerMain}>
          <span className={styles.hash}>#</span>
          {renaming && (channel.owner_id === profile.userId || profile.role === 'admin') ? (
            <>
              <input
                className={styles.renameInput}
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    void handleRename()
                  }
                  if (e.key === 'Escape') {
                    setRenaming(false)
                    setDraftName(channel.name)
                  }
                }}
                autoFocus
              />
              <button className={styles.headerBtn} onClick={() => void handleRename()} disabled={savingName}>
                {savingName ? 'Saving...' : 'Save'}
              </button>
            </>
            ) : (
              <>
                <h1 className={styles.title}>{channel.name}</h1>
                {(channel.owner_id === profile.userId || profile.role === 'admin') && (
                  <div className={styles.headerActionGroup}>
                    {(channel.owner_id === profile.userId || profile.role === 'admin') && (
                      <button className={styles.headerGhostBtn} onClick={() => setRenaming(true)}>
                        Rename
                      </button>
                    )}
                    {profile.role === 'admin' && accessConfig && (
                      <button
                        type="button"
                        className={styles.headerGhostBtn}
                        onClick={() => {
                          setAccessError('')
                          setShowAccessModal(true)
                        }}
                        title="Choose who can view and use this channel"
                      >
                        Access
                      </button>
                    )}
                    <button
                      type="button"
                      className={styles.headerGhostBtn}
                      onClick={() => {
                        setBotConfigError('')
                        setShowBotModal(true)
                      }}
                      title="Invite and configure channel bots"
                    >
                      Bots
                    </button>
                    <button
                      type="button"
                      className={styles.headerGhostBtn}
                      onClick={() => void handleTogglePinChannel()}
                      disabled={pinningChannel}
                      title={channel.pinned_at ? 'Remove from pinned channels' : 'Pin channel to top of list'}
                    >
                      {pinningChannel ? 'Saving...' : channel.pinned_at ? 'Unpin' : 'Pin'}
                    </button>
                    <button
                      className={`${styles.headerGhostBtn} ${channel.archived_at ? '' : styles.headerDangerBtn}`}
                      type="button"
                      onClick={() => {
                        setArchiveModalError('')
                        setShowArchiveModal(true)
                      }}
                      disabled={archivingChannel}
                      title={channel.archived_at ? 'Restore channel to main list' : 'Archive channel (soft delete)'}
                    >
                      {archivingChannel ? (channel.archived_at ? 'Restoring...' : 'Archiving...') : (channel.archived_at ? 'Unarchive' : 'Archive')}
                    </button>
                    <button
                      className={`${styles.headerGhostBtn} ${styles.headerDangerBtn}`}
                      type="button"
                      onClick={() => {
                        setDeleteModalError('')
                        setShowDeleteModal(true)
                      }}
                      disabled={deletingChannel}
                      title="Permanently delete channel and all its messages"
                    >
                      {deletingChannel ? 'Deleting...' : 'Delete'}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        <div className={styles.headerMeta}>
          <span>Owner: {ownerNames[channel.owner_id] ?? 'Unknown'}</span>
          <span>
            Created {displayChatDate(hydrated, channel.created_at, {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
            })}
          </span>
          <span>{messages.length} messages</span>
          <button
            type="button"
            className={`${styles.headerMetaFilterBtn} ${likedOnly ? styles.headerMetaFilterBtnActive : ''}`}
            onClick={() => setLikedOnly((v) => !v)}
            title={likedOnly ? 'Show all messages' : 'Show only liked messages'}
          >
            {likedOnly ? 'Liked only' : 'Liked'}
          </button>
          {channel.pinned_at && !channel.archived_at && <span>Pinned</span>}
          {channel.archived_at && <span>Archived</span>}
        </div>
      </div>

      <div className={styles.messagesShell} onClick={() => setMobileActionsMessageId(null)}>
        {!(hydrated && initialPositioned) && (
          <div className={styles.initialLoadingOverlay} aria-live="polite">
            <div className={styles.initialLoadingCard}>
              <div className={styles.initialLoadingSpinner} />
              <div className={styles.initialLoadingText}>
                <strong>Loading latest messages…</strong>
                <span>Jumping to the bottom of this channel</span>
              </div>
            </div>
          </div>
        )}

        <div
          className={styles.messages}
          ref={messagesRef}
          onScroll={handleMessagesScroll}
          onClick={(e) => e.stopPropagation()}
          style={{ visibility: hydrated && initialPositioned ? 'visible' : 'hidden' }}
        >
          {hydrated && hiddenMessageCount > 0 && (
            <div className={styles.historyBanner}>
              <button
                type="button"
                className={styles.historyBannerBtn}
                onClick={handleLoadOlderMessages}
              >
                Load older messages ({hiddenMessageCount} hidden)
              </button>
            </div>
          )}
          {hydrated && visibleMessages.map((msg) => {
            const reactionGroups = getReactionGroups(msg.id)
            const likedByAnyone = reactionGroups.some((r) => r.emoji === LIKE_EMOJI && r.count > 0)
            const likedByMe = reactionGroups.some((r) => r.emoji === LIKE_EMOJI && r.reactedByMe)
            const giphyUrl = extractGiphyGifUrl(msg.content)
            const sunoEmbedUrl = extractSunoEmbedUrl(msg.content)
            const youTubeEmbedUrl = extractYouTubeEmbedUrl(msg.content)
            const xEmbedUrl = extractXEmbedUrl(msg.content)
            const steamEmbedUrl = extractSteamEmbedUrl(msg.content)
            const previewUrls = extractSupportedPreviewUrls(msg.content)
            const weatherPayload = parseWeatherBotPayload(msg.content)
            const timerPayload = parseTimeBotTimerPayload(msg.content)
            const stopwatchPayload = parseTimeBotStopwatchPayload(msg.content)
            const botHelpPayload = parseBotHelpPayload(msg.content)
            const authorName = msg.bot_name || (msg.author_id ? ownerNames[msg.author_id] ?? 'Unknown' : 'Unknown')
            const authorAvatarUrl = msg.author_id ? avatarUrls[msg.author_id] : null
            const canEditMessage = !!msg.author_id && (msg.author_id === profile.userId || profile.role === 'admin')
            const canDeleteMessage = (msg.author_id === profile.userId || profile.role === 'admin')
            return (
            <div
              key={msg.id}
              id={`human-msg-${msg.id}`}
              data-human-message-id={msg.id}
              className={`${styles.messageRow} ${mobileActionsMessageId === msg.id ? styles.messageRowMobileActionsOpen : ''} ${likedByAnyone ? styles.messageRowLiked : ''} ${jumpHighlightMessageId === msg.id ? styles.messageRowJumpTarget : ''}`}
              onClick={(e) => handleMessageRowTap(e, msg.id)}
            >
              <button
                type="button"
                className={styles.avatar}
                onClick={(e) => {
                  e.stopPropagation()
                  if (msg.author_id && ownerProfiles[msg.author_id]) setSelectedProfileUserId(msg.author_id)
                }}
                aria-label={`Open ${authorName} profile`}
              >
                {authorAvatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={authorAvatarUrl} alt="" className={styles.avatarImg} />
                ) : msg.bot_name ? (
                  msg.bot_name.toLowerCase().includes('time')
                    ? '🕒'
                    : msg.bot_name.toLowerCase().includes('grocery')
                      ? '🛒'
                      : '🌤️'
                ) : (
                  (authorName ?? '?').charAt(0).toUpperCase()
                )}
              </button>
              <div className={styles.messageBody}>
                <div className={styles.messageMeta}>
                  <button
                    type="button"
                    className={styles.author}
                    onClick={(e) => {
                      e.stopPropagation()
                      if (msg.author_id && ownerProfiles[msg.author_id]) setSelectedProfileUserId(msg.author_id)
                    }}
                  >
                    {authorName}
                  </button>
                  <span className={styles.timestamp}>
                    {displayChatDate(hydrated, msg.created_at, {
                      day: 'numeric',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                  {!!msg.edited_at && <span className={styles.editedPill}>edited</span>}
                  {canDeleteMessage && (
                    <button className={styles.deleteMsgBtn} onClick={() => void handleMessageDelete(msg.id)}>
                      delete
                    </button>
                  )}
                </div>
                {giphyUrl ? (
                  <div className={styles.giphyMessageWrap}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={giphyUrl}
                      alt="GIF"
                      className={styles.messageImage}
                      loading="lazy"
                      decoding="async"
                      onClick={() => setFullscreenImage({ src: giphyUrl, alt: 'GIF' })}
                    />
                    <span className={styles.giphyAttribution}>GIF via GIPHY</span>
                  </div>
                ) : sunoEmbedUrl ? (
                  <div className={styles.audioEmbedWrap}>
                    <div className={styles.audioEmbedFrame}>
                      <iframe
                        src={sunoEmbedUrl}
                        title="Suno track"
                        loading="lazy"
                        allow="autoplay; clipboard-write; encrypted-media"
                      />
                    </div>
                    {msg.content && (
                      <a
                        href={msg.content.trim()}
                        target="_blank"
                        rel="noreferrer"
                        className={styles.videoEmbedLink}
                      >
                        Open on Suno
                      </a>
                    )}
                  </div>
                ) : youTubeEmbedUrl ? (
                  <div className={styles.videoEmbedWrap}>
                    <div className={styles.videoEmbedFrame}>
                      <iframe
                        src={youTubeEmbedUrl}
                        title="YouTube video"
                        loading="lazy"
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                        allowFullScreen
                      />
                    </div>
                    {msg.content && (
                      <a
                        href={msg.content.trim()}
                        target="_blank"
                        rel="noreferrer"
                        className={styles.videoEmbedLink}
                      >
                        Open on YouTube
                      </a>
                    )}
                  </div>
                ) : xEmbedUrl ? (
                  <div className={styles.videoEmbedWrap}>
                    <div className={`${styles.videoEmbedFrame} ${styles.tweetEmbedFrame}`}>
                      <iframe
                        src={xEmbedUrl}
                        title="X post"
                        loading="lazy"
                        allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share"
                      />
                    </div>
                    {msg.content && (
                      <a
                        href={msg.content.trim()}
                        target="_blank"
                        rel="noreferrer"
                        className={styles.videoEmbedLink}
                      >
                        Open on X
                      </a>
                    )}
                  </div>
                ) : steamEmbedUrl ? (
                  <div className={styles.videoEmbedWrap}>
                    <div className={`${styles.videoEmbedFrame} ${styles.steamEmbedFrame}`}>
                      <iframe
                        src={steamEmbedUrl}
                        title="Steam game"
                        loading="lazy"
                        allow="autoplay; clipboard-write; encrypted-media"
                      />
                    </div>
                    {msg.content && (
                      <a
                        href={msg.content.trim()}
                        target="_blank"
                        rel="noreferrer"
                        className={styles.videoEmbedLink}
                      >
                        Open on Steam
                      </a>
                    )}
                  </div>
                ) : previewUrls.length > 0 ? (
                  <>
                    {renderTextWithLinks(msg.content ?? '')}
                    <MessageLinkPreviewCard url={previewUrls[0]} />
                  </>
                ) : editingMessageId === msg.id ? (
                  <div className={styles.editComposerInline}>
                    <textarea
                      className={styles.editMessageInput}
                      value={editingDraft}
                      onChange={(e) => setEditingDraft(e.target.value)}
                      rows={3}
                      autoFocus
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.preventDefault()
                          cancelEditMessage()
                        }
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault()
                          void saveEditMessage(msg)
                        }
                      }}
                    />
                    <div className={styles.editMessageActions}>
                      <button
                        type="button"
                        className={styles.editMessageCancelBtn}
                        onClick={cancelEditMessage}
                        disabled={savingEditMessage}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className={styles.editMessageSaveBtn}
                        onClick={() => void saveEditMessage(msg)}
                        disabled={savingEditMessage || !editingDraft.trim()}
                      >
                        {savingEditMessage ? 'Saving...' : 'Save'}
                      </button>
                    </div>
                  </div>
                ) : weatherPayload ? (
                  <div className={styles.weatherCard}>
                    <div className={styles.weatherCardHeader}>
                      <span className={styles.weatherCardTitle}>Weather • {weatherPayload.location}</span>
                      <span className={styles.weatherCardZip}>ZIP {weatherPayload.zip}</span>
                    </div>
                    <div className={styles.weatherCardGrid}>
                      <div className={styles.weatherMetric}>
                        <span className={styles.weatherMetricLabel}>Now</span>
                        <span className={styles.weatherMetricValue}>
                          {weatherPayload.nowTempF !== null ? `${Math.round(weatherPayload.nowTempF)}°F` : '--'}
                        </span>
                        <span className={styles.weatherMetricSub}>{weatherPayload.nowCondition}</span>
                      </div>
                      <div className={styles.weatherMetric}>
                        <span className={styles.weatherMetricLabel}>Feels</span>
                        <span className={styles.weatherMetricValue}>
                          {weatherPayload.feelsLikeF !== null ? `${Math.round(weatherPayload.feelsLikeF)}°F` : '--'}
                        </span>
                        <span className={styles.weatherMetricSub}>Apparent</span>
                      </div>
                      <div className={styles.weatherMetric}>
                        <span className={styles.weatherMetricLabel}>Today</span>
                        <span className={styles.weatherMetricValue}>
                          {weatherPayload.todayHighF !== null ? Math.round(weatherPayload.todayHighF) : '--'}
                          {' / '}
                          {weatherPayload.todayLowF !== null ? Math.round(weatherPayload.todayLowF) : '--'}°F
                        </span>
                        <span className={styles.weatherMetricSub}>{weatherPayload.todayCondition}</span>
                      </div>
                      <div className={styles.weatherMetric}>
                        <span className={styles.weatherMetricLabel}>Rain</span>
                        <span className={styles.weatherMetricValue}>
                          {weatherPayload.rainChancePct ?? 0}%
                        </span>
                        <span className={styles.weatherMetricSub}>
                          Wind {weatherPayload.windMph !== null ? `${Math.round(weatherPayload.windMph)} mph` : '--'}
                        </span>
                      </div>
                      <div className={styles.weatherMetric}>
                        <span className={styles.weatherMetricLabel}>Humidity</span>
                        <span className={styles.weatherMetricValue}>
                          {weatherPayload.humidityPct !== null ? `${Math.round(weatherPayload.humidityPct)}%` : '--'}
                        </span>
                        <span className={styles.weatherMetricSub}>Relative</span>
                      </div>
                      <div className={styles.weatherMetric}>
                        <span className={styles.weatherMetricLabel}>Pressure</span>
                        <span className={styles.weatherMetricValue}>
                          {weatherPayload.pressureMslHpa !== null ? `${Math.round(weatherPayload.pressureMslHpa)} hPa` : '--'}
                        </span>
                        <span className={styles.weatherMetricSub}>MSL</span>
                      </div>
                      <div className={styles.weatherMetric}>
                        <span className={styles.weatherMetricLabel}>Wind Dir</span>
                        <span className={styles.weatherMetricValue}>
                          {weatherPayload.windDirDeg !== null ? `${Math.round(weatherPayload.windDirDeg)}°` : '--'}
                        </span>
                        <span className={styles.weatherMetricSub}>10m</span>
                      </div>
                      <div className={styles.weatherMetric}>
                        <span className={styles.weatherMetricLabel}>Precip Now</span>
                        <span className={styles.weatherMetricValue}>
                          {weatherPayload.precipMmNow !== null ? `${weatherPayload.precipMmNow.toFixed(1)} mm` : '--'}
                        </span>
                        <span className={styles.weatherMetricSub}>Current</span>
                      </div>
                      <div className={styles.weatherMetric}>
                        <span className={styles.weatherMetricLabel}>Sunrise</span>
                        <span className={styles.weatherMetricValue}>
                          {weatherPayload.sunrise
                            ? displayChatDate(hydrated, weatherPayload.sunrise, { hour: '2-digit', minute: '2-digit' })
                            : '--'}
                        </span>
                        <span className={styles.weatherMetricSub}>Local time</span>
                      </div>
                      <div className={styles.weatherMetric}>
                        <span className={styles.weatherMetricLabel}>Sunset</span>
                        <span className={styles.weatherMetricValue}>
                          {weatherPayload.sunset
                            ? displayChatDate(hydrated, weatherPayload.sunset, { hour: '2-digit', minute: '2-digit' })
                            : '--'}
                        </span>
                        <span className={styles.weatherMetricSub}>Local time</span>
                      </div>
                    </div>
                    <div className={styles.weatherCardFooter}>
                      Updated {displayChatDate(hydrated, weatherPayload.updatedAt, { hour: '2-digit', minute: '2-digit' })} • Commands: /weather /forecast /setzip
                    </div>
                  </div>
                ) : timerPayload ? (
                  <div className={styles.weatherCard}>
                    {(() => {
                      const dueAt = new Date(timerPayload.dueAt)
                      const isConcluded = completedTimerMessageIds.includes(msg.id) || dueAt.getTime() <= timerNowMs
                      const remainingMs = Math.max(0, dueAt.getTime() - timerNowMs)
                      const remainingSec = Math.ceil(remainingMs / 1000)
                      const finalCountdown = !isConcluded && remainingSec <= 10
                      return (
                        <>
                          <div className={styles.weatherCardHeader}>
                            <span className={styles.weatherCardTitle}>
                              {isConcluded ? '⏰ Timer Concluded' : '⏰ Timer Running'}
                            </span>
                            <span className={styles.weatherCardZip}>
                              {Math.round(timerPayload.durationMs / 1000)}s
                            </span>
                          </div>
                          {!isConcluded && (
                            <div className={`${styles.timerCountdown} ${finalCountdown ? styles.timerCountdownFinal : ''}`}>
                              {finalCountdown
                                ? `Final countdown: ${remainingSec}s`
                                : `${remainingSec}s remaining`}
                            </div>
                          )}
                          <div className={styles.weatherCardFooter}>
                            {isConcluded
                              ? `Concluded at ${displayChatDate(hydrated, timerPayload.dueAt, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}.`
                              : `Due at ${displayChatDate(hydrated, timerPayload.dueAt, { hour: '2-digit', minute: '2-digit', second: '2-digit' })} • You will hear a sound on this device.`}
                          </div>
                        </>
                      )
                    })()}
                  </div>
                ) : stopwatchPayload ? (
                  <div className={styles.weatherCard}>
                    <div className={styles.weatherCardHeader}>
                      <span className={styles.weatherCardTitle}>⏱️ Stopwatch</span>
                      <span className={styles.weatherCardZip}>
                        {stopwatchPayload.mode === 'start' ? 'Running' : stopwatchPayload.mode === 'stop' ? 'Stopped' : 'Reset'}
                      </span>
                    </div>
                    <div className={styles.weatherCardGrid}>
                      <div className={styles.weatherMetric}>
                        <span className={styles.weatherMetricLabel}>Elapsed</span>
                        <span className={styles.weatherMetricValue}>{formatElapsedDuration(stopwatchPayload.elapsedMs)}</span>
                        <span className={styles.weatherMetricSub}>Total</span>
                      </div>
                      <div className={styles.weatherMetric}>
                        <span className={styles.weatherMetricLabel}>Started</span>
                        <span className={styles.weatherMetricValue}>
                          {stopwatchPayload.startedAt
                            ? displayChatDate(hydrated, stopwatchPayload.startedAt, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
                            : '--'}
                        </span>
                        <span className={styles.weatherMetricSub}>Local time</span>
                      </div>
                    </div>
                    <div className={styles.timeBotControlRow}>
                      <button
                        type="button"
                        className={styles.timeBotCommandBtn}
                        onClick={() => void sendTimeBotCommand('/stopwatch start')}
                        disabled={timeActionBusy !== null}
                      >
                        Start
                      </button>
                      <button
                        type="button"
                        className={styles.timeBotCommandBtn}
                        onClick={() => void sendTimeBotCommand('/stopwatch stop')}
                        disabled={timeActionBusy !== null}
                      >
                        Stop
                      </button>
                      <button
                        type="button"
                        className={styles.timeBotCommandBtn}
                        onClick={() => void sendTimeBotCommand('/stopwatch reset')}
                        disabled={timeActionBusy !== null}
                      >
                        Reset
                      </button>
                    </div>
                    <div className={styles.weatherCardFooter}>
                      One tap controls also support commands: /stopwatch start, /stopwatch stop, /stopwatch reset
                    </div>
                  </div>
                ) : botHelpPayload ? (
                  <div className={styles.weatherCard}>
                    <div className={styles.weatherCardHeader}>
                      <span className={styles.weatherCardTitle}>🤖 Active Bots in #{botHelpPayload.channelName}</span>
                      <span className={styles.weatherCardZip}>{botHelpPayload.activeCount} active</span>
                    </div>
                    {botHelpPayload.sections.length === 0 ? (
                      <div className={styles.weatherCardFooter}>
                        No bots enabled. Open <strong>Bots</strong> in the channel header to enable Weather Bot or Time Bot. Grocery Bot is command-ready with <code>/grocery</code>.
                      </div>
                    ) : (
                      <div className={styles.botHelpList}>
                        {botHelpPayload.sections.map((section) => (
                          <div key={section.bot} className={styles.botHelpSection}>
                            <div className={styles.botHelpSectionTitle}>{section.bot}</div>
                            <div className={styles.botHelpCommands}>
                              {section.commands.map((c) => (
                                <div key={`${section.bot}-${c.command}`} className={styles.botHelpCommandRow}>
                                  <code>{c.command}</code>
                                  <span>Example: <code>{c.example}</code></span>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className={styles.weatherCardFooter}>
                      Run <code>/bothelp</code> anytime to refresh this panel for the current channel.
                    </div>
                  </div>
                ) : (
                  msg.content && <p className={styles.messageText}>{renderTextWithLinks(msg.content)}</p>
                )}
                {msg.reply_to_message_id && (
                  <button
                    type="button"
                    className={styles.replyPreview}
                    onClick={(e) => {
                      e.stopPropagation()
                      if (msg.reply_to_message_id) jumpToMessage(msg.reply_to_message_id)
                    }}
                    title="Jump to original message"
                  >
                    <span className={styles.replyPreviewLabel}>Replying to</span>
                    {(() => {
                      const replyTarget = getReplyPreview(msg.reply_to_message_id)
                      const replyThumb = getReplyPreviewImageSrc(replyTarget)
                      return (
                        <span className={styles.replyPreviewBody}>
                          {replyThumb && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={replyThumb} alt="" className={styles.replyPreviewThumb} />
                          )}
                          <span className={styles.replyPreviewText}>{getMessageSnippet(replyTarget)}</span>
                        </span>
                      )
                    })()}
                  </button>
                )}
                {msg.image_storage_path && !imageUrls[msg.id] && !msg.image_mime_type?.startsWith('audio/') && (
                  <div className={styles.messageImagePlaceholder} aria-hidden="true" />
                )}
                {msg.image_storage_path && imageUrls[msg.id] && msg.image_mime_type?.startsWith('audio/') && (
                  <div className={styles.messageAudioWrap}>
                    <div className={styles.messageAudioHeader}>
                      <div className={styles.messageAudioLabel} title={getAudioDisplayName(msg.image_storage_path)}>
                        {getAudioDisplayName(msg.image_storage_path)}
                      </div>
                      <div className={styles.messageAudioActions}>
                        <button
                          type="button"
                          className={styles.messageAudioActionBtn}
                          onClick={() => {
                            void navigator.clipboard.writeText(imageUrls[msg.id]).then(() => {
                              setCopiedMessageId(`audio-${msg.id}`)
                              window.setTimeout(() => {
                                setCopiedMessageId((prev) => (prev === `audio-${msg.id}` ? null : prev))
                              }, 1200)
                            }).catch(() => {})
                          }}
                          title={copiedMessageId === `audio-${msg.id}` ? 'Copied link' : 'Copy audio link'}
                          aria-label={copiedMessageId === `audio-${msg.id}` ? 'Copied audio link' : 'Copy audio link'}
                        >
                          {copiedMessageId === `audio-${msg.id}` ? '✅' : '📋'}
                        </button>
                        <a
                          href={imageUrls[msg.id]}
                          target="_blank"
                          rel="noreferrer"
                          className={styles.messageAudioActionBtn}
                          title="Open audio in new tab"
                        >
                          ↗
                        </a>
                      </div>
                    </div>
                    <audio
                      controls
                      preload="metadata"
                      className={styles.messageAudio}
                      src={imageUrls[msg.id]}
                      onLoadedMetadata={() => handleInitialMessageImageReady(msg.id)}
                      onError={() => handleInitialMessageImageReady(msg.id)}
                    >
                      Your browser does not support audio playback.
                    </audio>
                  </div>
                )}
                {msg.image_storage_path && imageUrls[msg.id] && !msg.image_mime_type?.startsWith('audio/') && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={imageUrls[msg.id]}
                    alt="Chat upload"
                    className={styles.messageImage}
                    loading="lazy"
                    decoding="async"
                    onClick={() => setFullscreenImage({ src: imageUrls[msg.id], alt: 'Chat upload' })}
                    onLoad={() => handleInitialMessageImageReady(msg.id)}
                    onError={() => handleInitialMessageImageReady(msg.id)}
                  />
                )}
                {reactionGroups.length > 0 && (
                  <div className={styles.reactionRow}>
                    {reactionGroups.map((reaction) => (
                      <button
                        key={`${msg.id}-${reaction.emoji}`}
                        type="button"
                      className={`${styles.reactionChip} ${reaction.reactedByMe ? styles.reactionChipActive : ''}`}
                      onClick={() => void handleToggleReaction(msg.id, reaction.emoji)}
                      title={`${reaction.emoji} • ${reaction.userNames.join(', ')}`}
                    >
                        <span>{reaction.emoji}</span>
                        <span className={styles.reactionCount}>{reaction.count}</span>
                      </button>
                    ))}
                  </div>
                )}
                <div className={styles.reactionActions}>
                  <button
                    type="button"
                    className={`${styles.quickReactionBtn} ${likedByMe ? styles.quickReactionBtnLiked : ''}`}
                    onClick={() => void handleToggleReaction(msg.id, LIKE_EMOJI)}
                    title={likedByMe ? 'Unlike' : 'Like'}
                    aria-label={likedByMe ? 'Unlike message' : 'Like message'}
                  >
                    {likedByMe ? '💖' : '🤍'}
                  </button>
                  <button
                    type="button"
                    className={styles.quickReactionBtn}
                    onClick={() => setReplyingToMessageId(msg.id)}
                    title="Reply"
                    aria-label="Reply to message"
                  >
                    ↩️
                  </button>
                  {canForwardMessages && (
                    <button
                      type="button"
                      className={styles.quickReactionBtn}
                      onClick={() => openForwardModal(msg.id)}
                      title="Forward"
                      aria-label="Forward message"
                    >
                      📤
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.quickReactionBtn}
                    onClick={() => void handleCopyMessage(msg)}
                    title={copiedMessageId === msg.id ? 'Copied' : 'Copy message'}
                    aria-label={copiedMessageId === msg.id ? 'Copied' : 'Copy message'}
                  >
                    {copiedMessageId === msg.id ? '✅' : '📋'}
                  </button>
                  {canEditMessage && !!msg.content?.trim() && (
                    <button
                      type="button"
                      className={styles.quickReactionBtn}
                      onClick={() => beginEditMessage(msg)}
                      title="Edit"
                      aria-label="Edit message"
                    >
                      ✏️
                    </button>
                  )}
                  {quickReactions.map((emoji) => (
                    <button
                      key={`${msg.id}-quick-${emoji}`}
                      type="button"
                      className={styles.quickReactionBtn}
                      onClick={() => void handleToggleReaction(msg.id, emoji)}
                      title={`React ${emoji}`}
                    >
                      {emoji}
                    </button>
                  ))}
                  <EmojiPickerButton
                    onSelect={(emoji) => { void handleToggleReaction(msg.id, emoji) }}
                    disabled={sending}
                    title="More reactions"
                    compact
                    triggerContent="➕"
                    panelAlign="right"
                  />
                </div>
              </div>
            </div>
            )
          })}
        </div>
      </div>

      <form className={styles.composer} onSubmit={handleSubmit}>
        {replyingToMessageId && (
          <div className={styles.replyComposerBar}>
            <div className={styles.replyComposerText}>
              <span className={styles.replyComposerLabel}>Replying to</span>
              {(() => {
                const replyTarget = getReplyPreview(replyingToMessageId)
                const replyThumb = getReplyPreviewImageSrc(replyTarget)
                return (
                  <span className={styles.replyComposerBody}>
                    {replyThumb && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={replyThumb} alt="" className={styles.replyComposerThumb} />
                    )}
                    <span className={styles.replyComposerSnippet}>
                      {getMessageSnippet(replyTarget)}
                    </span>
                  </span>
                )
              })()}
            </div>
            <button
              type="button"
              className={styles.replyComposerClear}
              onClick={() => setReplyingToMessageId(null)}
              aria-label="Cancel reply"
            >
              &times;
            </button>
          </div>
        )}
        {attachments.length > 0 && (
          <div className={styles.attachmentPreview}>
            <div className={styles.attachmentPreviewMediaList}>
              {attachments.map((attachment, index) => (
                <div key={`${attachment.storagePath}-${index}`} className={styles.attachmentPreviewMediaCard}>
                  <div className={styles.attachmentPreviewMedia}>
                    {attachment.kind === 'image' ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={attachment.previewUrl} alt="Upload preview" className={styles.attachmentThumb} loading="lazy" decoding="async" />
                    ) : (
                      <audio controls preload="metadata" className={styles.attachmentAudio} src={attachment.previewUrl}>
                        Your browser does not support audio playback.
                      </audio>
                    )}
                  </div>
                  <button
                    type="button"
                    className={styles.removeAttachmentBtn}
                    onClick={() => setAttachments((prev) => prev.filter((_, itemIndex) => itemIndex !== index))}
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
            <div className={styles.attachmentPreviewMeta}>
              <span className={styles.attachmentPreviewTitle}>
                {attachments.length === 1
                  ? (attachments[0]?.kind === 'audio'
                    ? `${attachments[0].fileName || 'Audio file'} ready`
                    : `${attachments[0]?.fileName || 'Image attached'} ready`)
                  : `${attachments.length} attachments ready`}
              </span>
              <span className={styles.attachmentPreviewHint}>
                Step 2: Tap <strong>Send</strong> to post {attachments.length === 1 ? 'it' : 'them'} in chat.
              </span>
            </div>
          </div>
        )}

        <div className={styles.composerRow}>
          <EmojiPickerButton onSelect={insertEmoji} disabled={sending} title="Add emoji to human chat" />
          <button
            type="button"
            className={styles.attachBtn}
            onClick={() => fileInputRef.current?.click()}
            disabled={uploadingImage || sending}
            title="Upload image"
          >
            {uploadingImage ? '...' : '📎'}
          </button>
          <button
            type="button"
            className={styles.attachBtn}
            onClick={() => void openGeneratedImagePicker()}
            disabled={sending || uploadingImage}
            title="Use image from Images gallery"
          >
            🖼️
          </button>
          <button
            type="button"
            className={`${styles.attachBtn} ${styles.gifBtn}`}
            onClick={() => void openGifPicker()}
            disabled={sending || uploadingImage}
            title="Send GIF (GIPHY)"
          >
            GIF
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,audio/mpeg,.mp3"
            multiple
            hidden
            onChange={async (e) => {
              const inputEl = e.currentTarget
              const files = Array.from(e.target.files ?? [])
              if (files.length > 0) await uploadChatMediaFiles(files)
              inputEl.value = ''
            }}
          />

          <textarea
            ref={textareaRef}
            className={styles.textarea}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleComposerKeyDown}
            onPaste={handlePaste}
            placeholder="Message the community... (paste image or upload, emojis work 🙂)"
            rows={2}
            disabled={sending}
          />

          <button
            type="submit"
            className={styles.sendBtn}
            disabled={sending || (!input.trim() && attachments.length === 0)}
          >
            {sending ? 'Sending...' : 'Send'}
          </button>
        </div>
        {channel.time_bot_enabled && channel.time_bot_controls_visible !== false && (
          <div className={styles.timeBotPanel}>
            <div className={styles.timeBotPanelHeader}>
              <span className={styles.timeBotPanelTitle}>🕒 Time Bot Controls</span>
              <span className={styles.timeBotPanelMeta}>
                {runningStopwatchStartedAt
                  ? `Stopwatch: ${formatElapsedDuration(Math.max(0, stopwatchNowMs - new Date(runningStopwatchStartedAt).getTime()))}`
                  : 'Stopwatch: idle'}
              </span>
            </div>
            <div className={styles.timeBotControlRow}>
              <button
                type="button"
                className={styles.timeBotCommandBtn}
                onClick={() => void sendTimeBotCommand('/stopwatch start')}
                disabled={timeActionBusy !== null}
              >
                {timeActionBusy === '/stopwatch start' ? 'Starting...' : 'Start'}
              </button>
              <button
                type="button"
                className={styles.timeBotCommandBtn}
                onClick={() => void sendTimeBotCommand('/stopwatch stop')}
                disabled={timeActionBusy !== null}
              >
                {timeActionBusy === '/stopwatch stop' ? 'Stopping...' : 'Stop'}
              </button>
              <button
                type="button"
                className={styles.timeBotCommandBtn}
                onClick={() => void sendTimeBotCommand('/stopwatch reset')}
                disabled={timeActionBusy !== null}
              >
                {timeActionBusy === '/stopwatch reset' ? 'Resetting...' : 'Reset'}
              </button>
              <button
                type="button"
                className={styles.timeBotCommandBtn}
                onClick={() => void sendTimeBotCommand('/timer 1m')}
                disabled={timeActionBusy !== null}
              >
                1m Timer
              </button>
              <button
                type="button"
                className={styles.timeBotCommandBtn}
                onClick={() => void sendTimeBotCommand('/timer 5m')}
                disabled={timeActionBusy !== null}
              >
                5m Timer
              </button>
              <button
                type="button"
                className={styles.timeBotCommandBtn}
                onClick={() => void sendTimeBotCommand('/time')}
                disabled={timeActionBusy !== null}
              >
                World Clocks
              </button>
              <button
                type="button"
                className={styles.timeBotCommandBtn}
                onClick={() => void sendTimeBotCommand('/timebot off')}
                disabled={timeActionBusy !== null}
                title="Hide Time Bot controls (keeps clocks active in sidebar)"
              >
                Hide Panel
              </button>
            </div>
          </div>
        )}
        {timerAlert && <p className={styles.timerAlert}>{timerAlert}</p>}
        {uploadError && <p className={styles.error}>{uploadError}</p>}
      </form>

      {showGeneratedPicker && (
        <div className={styles.pickerOverlay} onClick={() => setShowGeneratedPicker(false)}>
          <div className={styles.pickerModal} onClick={(e) => e.stopPropagation()}>
            <div className={styles.pickerHeader}>
              <h3 className={styles.pickerTitle}>Choose from Images</h3>
              <button className={styles.pickerCloseBtn} onClick={() => setShowGeneratedPicker(false)} aria-label="Close">
                &times;
              </button>
            </div>
            {generatedPickerLoading ? (
              <p className={styles.pickerEmpty}>Loading images...</p>
            ) : generatedPickerItems.length === 0 ? (
              <p className={styles.pickerEmpty}>No generated images found yet.</p>
            ) : (
              <div className={styles.pickerGrid}>
                {generatedPickerItems.map((img) => (
                  <button
                    key={img.id}
                    type="button"
                    className={styles.pickerCard}
                    onClick={() => void handleSelectGeneratedImage(img.id)}
                    disabled={selectingGeneratedImageId === img.id}
                    title={img.prompt}
                  >
                    {img.preview_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={img.preview_url} alt={img.prompt} className={styles.pickerThumb} loading="lazy" decoding="async" />
                    ) : (
                      <div className={styles.pickerThumbFallback}>🎨</div>
                    )}
                    <span className={styles.pickerCardPrompt}>
                      {selectingGeneratedImageId === img.id ? 'Attaching...' : img.prompt}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {generatedPickerError && <p className={styles.error}>{generatedPickerError}</p>}
          </div>
        </div>
      )}

      {showGifPicker && (
        <div className={styles.pickerOverlay} onClick={() => setShowGifPicker(false)}>
          <div className={styles.pickerModal} onClick={(e) => e.stopPropagation()}>
            <div className={styles.pickerHeader}>
              <h3 className={styles.pickerTitle}>Send a GIF</h3>
              <button className={styles.pickerCloseBtn} onClick={() => setShowGifPicker(false)} aria-label="Close">
                &times;
              </button>
            </div>
            <form className={styles.giphyToolbar} onSubmit={handleGifSearchSubmit}>
              <input
                type="text"
                className={styles.giphySearchInput}
                value={gifQuery}
                onChange={(e) => setGifQuery(e.target.value)}
                placeholder="Search GIFs (age-appropriate)"
              />
              <button type="submit" className={styles.headerGhostBtn} disabled={gifLoading}>
                {gifLoading ? '...' : 'Search'}
              </button>
              <button
                type="button"
                className={styles.headerGhostBtn}
                disabled={gifLoading}
                onClick={() => {
                  setGifQuery('')
                  void fetchGiphyItems('trending')
                }}
              >
                Trending
              </button>
              <button
                type="button"
                className={`${styles.headerGhostBtn} ${gifSource === 'favorites' ? styles.headerGhostBtnActive : ''}`}
                onClick={showFavoriteGifs}
                title="Your saved GIFs"
              >
                Favorites ({gifFavorites.length})
              </button>
            </form>
            <p className={styles.giphyProviderLine}>Powered by GIPHY • Rating G</p>
            {gifLoading ? (
              <p className={styles.pickerEmpty}>Loading GIFs...</p>
            ) : gifItems.length === 0 ? (
              <p className={styles.pickerEmpty}>
                {gifSource === 'favorites' ? 'No saved GIFs yet. Star GIFs to save them.' : 'No GIFs found.'}
              </p>
            ) : (
              <div className={styles.pickerGrid}>
                {gifItems.map((gif) => (
                  <div
                    key={gif.id}
                    className={styles.pickerCard}
                    title={gif.title}
                  >
                    <button
                      type="button"
                      className={`${styles.giphyFavoriteBtn} ${isGifFavorited(gif.id) ? styles.giphyFavoriteBtnActive : ''}`}
                      onClick={() => handleToggleGifFavorite(gif)}
                      title={isGifFavorited(gif.id) ? 'Remove from favorites' : 'Save to favorites'}
                      aria-label={isGifFavorited(gif.id) ? 'Remove from favorites' : 'Save to favorites'}
                    >
                      {isGifFavorited(gif.id) ? '★' : '☆'}
                    </button>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={gif.previewUrl} alt={gif.title} className={styles.pickerThumb} loading="lazy" decoding="async" />
                    <button
                      type="button"
                      className={styles.giphySendBtn}
                      onClick={() => void handleSendGif(gif)}
                      disabled={sendingGifId === gif.id}
                    >
                      {sendingGifId === gif.id ? 'Sending...' : 'Send GIF'}
                    </button>
                    <span className={styles.pickerCardPrompt}>{gif.title}</span>
                    <span className={styles.giphyBadge}>GIF</span>
                  </div>
                ))}
              </div>
            )}
            {gifError && <p className={styles.error}>{gifError}</p>}
          </div>
        </div>
      )}

      {showArchiveModal && (
        <div className={styles.pickerOverlay} onClick={() => !archivingChannel && setShowArchiveModal(false)}>
          <div className={styles.pickerModal} onClick={(e) => e.stopPropagation()}>
            <div className={styles.pickerHeader}>
              <h3 className={styles.pickerTitle}>{channel.archived_at ? 'Restore Channel' : 'Archive Channel'}</h3>
              <button
                type="button"
                className={styles.pickerCloseBtn}
                onClick={() => !archivingChannel && setShowArchiveModal(false)}
                aria-label="Close"
                disabled={archivingChannel}
              >
                &times;
              </button>
            </div>
            <p className={styles.pickerEmpty} style={{ textAlign: 'left', marginBottom: 12 }}>
              {channel.archived_at
                ? `#${channel.name} will return to Active Channels and be visible in the main list again.`
                : `#${channel.name} will move to Archived Channels. Messages stay intact and you can restore it anytime.`}
            </p>
            {archiveModalError && <p className={styles.error}>{archiveModalError}</p>}
            <div className={styles.modalActionRow}>
              <button
                type="button"
                className={styles.headerGhostBtn}
                onClick={() => setShowArchiveModal(false)}
                disabled={archivingChannel}
              >
                Cancel
              </button>
              <button
                type="button"
                className={`${styles.headerGhostBtn} ${channel.archived_at ? '' : styles.headerDangerBtn}`}
                onClick={() => void handleArchiveChannel()}
                disabled={archivingChannel}
              >
                {archivingChannel ? (channel.archived_at ? 'Restoring...' : 'Archiving...') : (channel.archived_at ? 'Restore Channel' : 'Archive Channel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {showDeleteModal && (
        <div className={styles.pickerOverlay} onClick={() => !deletingChannel && setShowDeleteModal(false)}>
          <div className={styles.pickerModal} onClick={(e) => e.stopPropagation()}>
            <div className={styles.pickerHeader}>
              <h3 className={styles.pickerTitle}>Delete Channel</h3>
              <button
                type="button"
                className={styles.pickerCloseBtn}
                onClick={() => !deletingChannel && setShowDeleteModal(false)}
                aria-label="Close"
                disabled={deletingChannel}
              >
                &times;
              </button>
            </div>
            <p className={styles.pickerEmpty} style={{ textAlign: 'left', marginBottom: 12 }}>
              <strong>This will permanently delete</strong> <strong>#{channel.name}</strong>, including all messages, reactions,
              and channel access settings. This action cannot be undone.
            </p>
            {deleteModalError && <p className={styles.error}>{deleteModalError}</p>}
            <div className={styles.modalActionRow}>
              <button
                type="button"
                className={styles.headerGhostBtn}
                onClick={() => setShowDeleteModal(false)}
                disabled={deletingChannel}
              >
                Cancel
              </button>
              <button
                type="button"
                className={`${styles.headerGhostBtn} ${styles.headerDangerBtn}`}
                onClick={() => void handleDeleteChannel()}
                disabled={deletingChannel}
              >
                {deletingChannel ? 'Deleting...' : 'Delete Forever'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showAccessModal && accessConfig && (
        <div className={styles.pickerOverlay} onClick={() => !savingAccess && setShowAccessModal(false)}>
          <div className={styles.pickerModal} onClick={(e) => e.stopPropagation()}>
            <div className={styles.pickerHeader}>
              <h3 className={styles.pickerTitle}>Channel Access</h3>
              <button
                type="button"
                className={styles.pickerCloseBtn}
                onClick={() => !savingAccess && setShowAccessModal(false)}
                aria-label="Close"
                disabled={savingAccess}
              >
                &times;
              </button>
            </div>
            <p className={styles.pickerEmpty} style={{ textAlign: 'left', marginBottom: 12 }}>
              Select who can view and use <strong>#{channel.name}</strong>. Unselected members will not see this channel anywhere.
              If no one is selected, the channel stays visible to all members by default.
            </p>
            <div className={styles.accessQuickRow}>
              <button
                type="button"
                className={styles.headerGhostBtn}
                onClick={() => setAccessSelection(accessConfig.members.map((m) => m.user_id))}
                disabled={savingAccess}
              >
                Select All
              </button>
              <button
                type="button"
                className={styles.headerGhostBtn}
                onClick={() => setAccessSelection([])}
                disabled={savingAccess}
              >
                Visible to All
              </button>
            </div>
            <div className={styles.accessList}>
              {accessConfig.members.map((member) => {
                const checked = accessSelection.includes(member.user_id)
                return (
                  <label key={member.user_id} className={styles.accessItem}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleAccessUser(member.user_id)}
                      disabled={savingAccess}
                    />
                    <span className={styles.accessItemName}>{member.display_name}</span>
                    <span className={styles.accessItemMeta}>{member.role === 'partner' ? 'member' : member.role}</span>
                  </label>
                )
              })}
            </div>
            {accessError && <p className={styles.error}>{accessError}</p>}
            <div className={styles.modalActionRow}>
              <button
                type="button"
                className={styles.headerGhostBtn}
                onClick={() => setShowAccessModal(false)}
                disabled={savingAccess}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.headerGhostBtn}
                onClick={() => void handleSaveAccess()}
                disabled={savingAccess}
              >
                {savingAccess ? 'Saving...' : 'Save Access'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showBotModal && (
        <div className={styles.pickerOverlay} onClick={() => !savingBotConfig && setShowBotModal(false)}>
          <div className={styles.pickerModal} onClick={(e) => e.stopPropagation()}>
            <div className={styles.pickerHeader}>
              <h3 className={styles.pickerTitle}>Channel Bots</h3>
              <button
                type="button"
                className={styles.pickerCloseBtn}
                onClick={() => !savingBotConfig && setShowBotModal(false)}
                aria-label="Close"
                disabled={savingBotConfig}
              >
                &times;
              </button>
            </div>
            <p className={styles.pickerEmpty} style={{ textAlign: 'left', marginBottom: 12 }}>
              Invite bots into <strong>#{channel.name}</strong>. Available bots: Weather Bot + Time Bot + Grocery Bot.
            </p>
            <label className={styles.accessItem}>
              <input
                type="checkbox"
                checked={weatherBotEnabledDraft}
                onChange={(e) => setWeatherBotEnabledDraft(e.target.checked)}
                disabled={savingBotConfig}
              />
              <span className={styles.accessItemName}>Enable Weather Bot</span>
              <span className={styles.accessItemMeta}>Free API (Open-Meteo)</span>
            </label>
            <div className={styles.accessQuickRow} style={{ justifyContent: 'flex-start', gap: 8 }}>
              <input
                className={styles.renameInput}
                style={{ maxWidth: 180 }}
                value={weatherZipDraft}
                onChange={(e) => setWeatherZipDraft(e.target.value.replace(/\D/g, '').slice(0, 5))}
                placeholder="Home ZIP (e.g. 28277)"
                disabled={savingBotConfig}
              />
            </div>
            <p className={styles.pickerEmpty} style={{ textAlign: 'left', marginBottom: 0 }}>
              Commands: <code>/setzip 28277</code>, <code>/weather</code>, <code>/weather 10001</code>, <code>/forecast 7</code>, <code>/forecast 10001 5</code>
            </p>
            <label className={styles.accessItem} style={{ marginTop: 12 }}>
              <input
                type="checkbox"
                checked={timeBotEnabledDraft}
                onChange={(e) => setTimeBotEnabledDraft(e.target.checked)}
                disabled={savingBotConfig}
              />
              <span className={styles.accessItemName}>Enable Time Bot</span>
              <span className={styles.accessItemMeta}>Global clocks + timers</span>
            </label>
            <div className={styles.accessQuickRow} style={{ justifyContent: 'flex-start', gap: 8 }}>
              <input
                className={styles.renameInput}
                value={timeFavoritesDraft}
                onChange={(e) => setTimeFavoritesDraft(e.target.value)}
                placeholder="Favorites (comma-separated, e.g. NYC, Budapest, Tokyo)"
                disabled={savingBotConfig}
              />
            </div>
            <p className={styles.pickerEmpty} style={{ textAlign: 'left', marginBottom: 0 }}>
              Commands: <code>/time</code>, <code>/time Tokyo</code>, <code>/timefav add Budapest</code>, <code>/timefav list</code>, <code>/timer 5m</code>, <code>/stopwatch start</code>, <code>/timebot on|off|status|disable</code>
            </p>
            <p className={styles.pickerEmpty} style={{ textAlign: 'left', marginBottom: 0, marginTop: 12 }}>
              Grocery commands: <code>/grocery yogurt</code>, <code>/grocery top 5 nutriscore for cottage cheese</code>, <code>/grocery top 5 ingredients for granola bar</code>, <code>/grocery help</code>
            </p>
            {botConfigError && <p className={styles.error}>{botConfigError}</p>}
            <div className={styles.modalActionRow}>
              <button
                type="button"
                className={styles.headerGhostBtn}
                onClick={() => setShowBotModal(false)}
                disabled={savingBotConfig}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.headerGhostBtn}
                onClick={() => void handleSaveBotConfig()}
                disabled={savingBotConfig}
              >
                {savingBotConfig ? 'Saving...' : 'Save Bots'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showForwardModal && (
        <div className={styles.pickerOverlay} onClick={() => !forwarding && setShowForwardModal(false)}>
          <div className={styles.pickerModal} onClick={(e) => e.stopPropagation()}>
            <div className={styles.pickerHeader}>
              <h3 className={styles.pickerTitle}>Forward Message</h3>
              <button
                type="button"
                className={styles.pickerCloseBtn}
                onClick={() => !forwarding && setShowForwardModal(false)}
                aria-label="Close"
                disabled={forwarding}
              >
                &times;
              </button>
            </div>
            <div className={styles.accessQuickRow} style={{ paddingTop: 0 }}>
              {hasHumanForwardTargets && (
                <button
                  type="button"
                  className={styles.headerGhostBtn}
                  onClick={() => {
                    setForwardTargetType('human')
                    setForwardTargetId(forwardableHumanChannels[0]?.id || '')
                  }}
                  disabled={forwarding || forwardTargetType === 'human'}
                >
                  Human Channel
                </button>
              )}
              {hasAiForwardTargets && (
                <button
                  type="button"
                  className={styles.headerGhostBtn}
                  onClick={() => {
                    setForwardTargetType('ai')
                    setForwardTargetId(availableAiThreads[0]?.id || '')
                  }}
                  disabled={forwarding || forwardTargetType === 'ai'}
                >
                  AI Chat
                </button>
              )}
            </div>
            <div className={styles.accessList}>
              {(forwardTargetType === 'human'
                ? forwardableHumanChannels.map((c) => ({ id: c.id, label: `# ${c.name}` }))
                : availableAiThreads.map((t) => ({ id: t.id, label: t.title }))
              ).map((item) => (
                <label key={item.id} className={styles.accessItem}>
                  <input
                    type="radio"
                    name="forward-destination"
                    checked={forwardTargetId === item.id}
                    onChange={() => setForwardTargetId(item.id)}
                    disabled={forwarding}
                  />
                  <span className={styles.accessItemName}>{item.label}</span>
                </label>
              ))}
            </div>
            {forwardError && <p className={styles.error}>{forwardError}</p>}
            <div className={styles.modalActionRow}>
              <button
                type="button"
                className={styles.headerGhostBtn}
                onClick={() => setShowForwardModal(false)}
                disabled={forwarding}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.headerGhostBtn}
                onClick={() => void handleForwardSubmit()}
                disabled={forwarding || !forwardTargetId}
              >
                {forwarding ? 'Forwarding...' : 'Forward'}
              </button>
            </div>
          </div>
        </div>
      )}

      <HumanProfileModal user={selectedProfileCard} onClose={() => setSelectedProfileUserId(null)} />

      {fullscreenImage && (
        <div className={styles.fullscreenOverlay} onClick={() => setFullscreenImage(null)}>
          <div className={styles.fullscreenToolbar} onClick={(e) => e.stopPropagation()}>
            <button type="button" className={styles.fullscreenToolBtn} onClick={() => setFullscreenZoom((z) => Math.max(1, +(z - 0.25).toFixed(2)))}>
              −
            </button>
            <button type="button" className={styles.fullscreenToolBtn} onClick={() => setFullscreenZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)))}>
              +
            </button>
            <button
              type="button"
              className={styles.fullscreenToolBtn}
              onClick={() => {
                setFullscreenZoom(1)
                setFullscreenPan({ x: 0, y: 0 })
              }}
            >
              Reset
            </button>
            <span className={styles.fullscreenZoomLabel}>{Math.round(fullscreenZoom * 100)}%</span>
            {canForceDownloadFullscreenImage(fullscreenImage.src) && (
              <button type="button" className={styles.fullscreenToolBtn} onClick={() => void handleFullscreenDownload()}>
                Download
              </button>
            )}
            <button type="button" className={styles.fullscreenToolBtn} onClick={handleFullscreenOpen}>
              Open
            </button>
          </div>
          <button
            type="button"
            className={styles.fullscreenClose}
            onClick={() => setFullscreenImage(null)}
            aria-label="Close fullscreen image"
          >
            &times;
          </button>
          <div
            className={`${styles.fullscreenContent} ${fullscreenZoom > 1 ? styles.fullscreenContentPannable : ''}`}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={handleFullscreenPointerDown}
            onPointerMove={handleFullscreenPointerMove}
            onPointerUp={handleFullscreenPointerUp}
            onPointerCancel={handleFullscreenPointerUp}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={fullscreenImage.src}
              alt={fullscreenImage.alt}
              className={styles.fullscreenImage}
              style={{
                transform: `translate(${fullscreenPan.x}px, ${fullscreenPan.y}px) scale(${fullscreenZoom})`,
                transformOrigin: 'center center',
              }}
              draggable={false}
            />
          </div>
        </div>
      )}
    </div>
  )
}

function extractGiphyGifUrl(content: string | null): string | null {
  const text = content?.trim()
  if (!text) return null
  const isGiphy =
    /^https?:\/\/([a-z0-9-]+\.)?giphy\.com\/media\//i.test(text) ||
    /^https?:\/\/media\d*\.giphy\.com\//i.test(text)
  if (!isGiphy) return null
  if (!/\.(gif|webp)(\?|$)/i.test(text)) return null
  return text
}

function extractYouTubeEmbedUrl(content: string | null): string | null {
  const text = content?.trim()
  if (!text) return null

  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }

  const host = url.hostname.toLowerCase()
  let videoId = ''

  if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
    videoId = url.pathname.split('/').filter(Boolean)[0] ?? ''
  } else if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
    if (url.pathname === '/watch') {
      videoId = url.searchParams.get('v') ?? ''
    } else if (url.pathname.startsWith('/shorts/')) {
      videoId = url.pathname.split('/').filter(Boolean)[1] ?? ''
    } else if (url.pathname.startsWith('/embed/')) {
      videoId = url.pathname.split('/').filter(Boolean)[1] ?? ''
    }
  }

  if (!/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) return null
  return `https://www.youtube.com/embed/${videoId}`
}

function extractSunoEmbedUrl(content: string | null): string | null {
  const text = content?.trim()
  if (!text) return null

  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }

  const host = url.hostname.toLowerCase()
  if (!(host === 'suno.com' || host.endsWith('.suno.com'))) return null

  const parts = url.pathname.split('/').filter(Boolean)
  if (parts.length === 0) return null

  const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)

  // Reliable embed support only for UUID-backed links.
  if ((parts[0] === 'embed' || parts[0] === 'song') && parts[1] && isUuid(parts[1])) {
    return `https://suno.com/embed/${parts[1]}`
  }

  return null
}

function extractXEmbedUrl(content: string | null): string | null {
  const text = content?.trim()
  if (!text) return null

  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }

  const host = url.hostname.toLowerCase()
  if (!(host === 'x.com' || host.endsWith('.x.com') || host === 'twitter.com' || host.endsWith('.twitter.com'))) {
    return null
  }

  const parts = url.pathname.split('/').filter(Boolean)
  // /{user}/status/{id} or /i/status/{id}
  let statusId = ''
  if (parts.length >= 3 && parts[1] === 'status') {
    statusId = parts[2]
  } else if (parts.length >= 3 && parts[0] === 'i' && parts[1] === 'status') {
    statusId = parts[2]
  }

  if (!/^\d{5,32}$/.test(statusId)) return null

  return `https://platform.twitter.com/embed/Tweet.html?id=${statusId}&dnt=true`
}

function extractSteamEmbedUrl(content: string | null): string | null {
  const text = content?.trim()
  if (!text) return null

  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }

  const host = url.hostname.toLowerCase()
  if (!(host === 'store.steampowered.com' || host.endsWith('.store.steampowered.com'))) {
    return null
  }

  const appMatch = url.pathname.match(/^\/app\/(\d+)(?:\/|$)/)
  const appId = appMatch?.[1]
  if (!appId) return null

  return `https://store.steampowered.com/widget/${appId}/`
}

function MessageLinkPreviewCard({ url }: { url: string }) {
  const [preview, setPreview] = useState<LinkPreview | null | undefined>(() =>
    linkPreviewCache.has(url) ? linkPreviewCache.get(url) ?? null : undefined
  )

  useEffect(() => {
    let cancelled = false

    async function load() {
      if (linkPreviewCache.has(url)) {
        const cached = linkPreviewCache.get(url) ?? null
        if (!cancelled) setPreview(cached)
        return
      }

      setPreview(undefined)
      let next: LinkPreview | null = null
      try {
        const params = new URLSearchParams({ url })
        const res = await fetch(`/api/link-preview?${params.toString()}`, {
          method: 'GET',
          cache: 'no-store',
        })
        if (res.ok) {
          const row = (await res.json()) as LinkPreview
          if (row?.title || row?.description || row?.image) next = row
        }
      } catch {
        next = null
      }

      linkPreviewCache.set(url, next)
      if (!cancelled) setPreview(next)
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [url])

  if (preview === undefined) {
    return (
      <div className={styles.linkPreviewList}>
        <div className={`${styles.linkPreviewCard} ${styles.linkPreviewCardLoading}`} aria-hidden="true">
          <div className={styles.linkPreviewImagePlaceholder} />
          <div className={styles.linkPreviewText}>
            <div className={`${styles.linkPreviewSkeletonLine} ${styles.linkPreviewSkeletonShort}`} />
            <div className={styles.linkPreviewSkeletonLine} />
            <div className={`${styles.linkPreviewSkeletonLine} ${styles.linkPreviewSkeletonMedium}`} />
          </div>
        </div>
      </div>
    )
  }

  let fallbackHost = 'Link preview'
  try {
    fallbackHost = new URL(url).hostname
  } catch {
    // Keep the generic label for malformed URLs.
  }

  return (
    <div className={styles.linkPreviewList}>
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className={styles.linkPreviewCard}
      >
        {preview?.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={preview.image}
            alt=""
            className={styles.linkPreviewImage}
            loading="lazy"
            decoding="async"
          />
        ) : (
          <div className={styles.linkPreviewImageFallback} aria-hidden="true" />
        )}
        <div className={styles.linkPreviewText}>
          <div className={styles.linkPreviewSite}>{preview?.siteName || fallbackHost}</div>
          <div className={styles.linkPreviewTitle}>{preview?.title || 'Open link'}</div>
          <div className={styles.linkPreviewDescription}>{preview?.description || url}</div>
        </div>
      </a>
    </div>
  )
}
