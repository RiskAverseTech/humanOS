'use client'

import { isGenericPreviewUrl } from '@/lib/link-preview/previewable'
import { useState, useRef, useEffect, useCallback, useLayoutEffect, useMemo } from 'react'
import { useProfile } from '@/components/providers/profile-provider'
import { createClient as createBrowserSupabaseClient } from '@/lib/supabase/client'
import { optimizeImageUpload } from '@/lib/media/client-image'
import { getAvailableModels } from '@/lib/ai/prompts'
import { getAiProfileCard, type AiProfileCard } from '@/lib/ai/profile-cards'
import type { ProfileSummary } from '@/lib/supabase/profile'
import { EmojiPickerButton } from '@/components/ui/emoji-picker'
import { HumanProfileModal, type HumanProfileCardUser } from '@/app/(app)/channels/profile-card'
import type { MessageRow, ThreadRow } from '@/app/(app)/chat/actions'
import { updateThread, deleteThread, toggleChatMessageReaction, archiveThread, unarchiveThread, pinThread, unpinThread, deleteChatMessage, forwardChatMessage } from '@/app/(app)/chat/actions'
import { useRouter, useSearchParams } from 'next/navigation'
import styles from './chat-messages.module.css'

const AI_READ_KEY = 'humanos_ai_thread_reads_v1'
const CHAT_READ_UPDATED_EVENT = 'humanos-chat-read-updated'
const AVATAR_URL_CACHE_KEY = 'humanos_avatar_signed_urls_v1'
const CHAT_UPLOAD_URL_CACHE_KEY = 'humanos_chat_upload_signed_urls_v1'
const SIGNED_URL_CACHE_TTL_MS = 45 * 60 * 1000
const URL_REGEX = /(https?:\/\/[^\s]+|\/(?:chat|channels)\/[^\s]+)/gi
const EXACT_URL_REGEX = /^https?:\/\/[^\s]+$/i
const URL_SUFFIX_TRIM_REGEX = /[),.!?]+$/
const NO_REPLY_PREFIXES = ['/note ', '/silent ', '/human ', '/aside '] as const
function sanitizeFileStem(name: string) {
  return name
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
}
const LIKE_EMOJI = '❤️'
const TEMP_MESSAGE_LIFETIME_MS = 2 * 60 * 1000
const DEFAULT_QUICK_REACTIONS = ['👍', '❤️', '😂'] as const
const MAX_QUICK_REACTIONS = 3
const INITIAL_VISIBLE_MESSAGE_COUNT = 160
const LOAD_OLDER_MESSAGE_STEP = 120
const linkPreviewCache = new Map<string, LinkPreview | null>()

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

function sortMessagesByCreatedAtThenId(a: MessageRow, b: MessageRow) {
  const ta = new Date(a.created_at).getTime()
  const tb = new Date(b.created_at).getTime()
  if (ta !== tb) return ta - tb
  return a.id.localeCompare(b.id)
}

function nextRecentReactions(prev: string[], emoji: string) {
  const normalized = emoji.trim()
  if (!normalized) return prev
  const deduped = prev.filter((item) => item !== normalized)
  return [normalized, ...deduped].slice(0, MAX_QUICK_REACTIONS)
}

type ChatMessagesProps = {
  thread: ThreadRow
  initialMessages: MessageRow[]
  threadOwnerName?: string
  memberNames?: Record<string, string>
  memberAvatars?: Record<string, string | null>
  memberProfiles?: Record<string, ProfileSummary>
  aiProfile?: AiProfileCard
  reactionsByMessageId?: Record<string, Array<{ emoji: string; userId: string }>>
  availableAiThreads?: Array<{ id: string; title: string }>
  availableHumanChannels?: Array<{ id: string; name: string }>
}

type UploadedAttachment = {
  storagePath: string
  mimeType: string
  previewUrl: string
  kind: 'image'
  fileName?: string
}

type LinkPreview = {
  url: string
  title: string | null
  description: string | null
  image: string | null
  siteName: string | null
}

export function ChatMessages({
  thread,
  initialMessages,
  threadOwnerName,
  memberNames,
  memberAvatars,
  memberProfiles = {},
  aiProfile,
  reactionsByMessageId: initialReactionsByMessageId,
  availableAiThreads = [],
  availableHumanChannels = [],
}: ChatMessagesProps) {
  const profile = useProfile()
  const router = useRouter()
  const searchParams = useSearchParams()
  const jumpMessageIdParam = searchParams.get('m')
  const hasJumpTarget = Boolean(jumpMessageIdParam)
  const [messages, setMessages] = useState<MessageRow[]>(initialMessages)
  const [input, setInput] = useState('')
  const [attachments, setAttachments] = useState<UploadedAttachment[]>([])
  const [uploadingImage, setUploadingImage] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [streamingText, setStreamingText] = useState('')
  const [title, setTitle] = useState(thread.title)
  const [draftTitle, setDraftTitle] = useState(thread.title)
  const [isRenaming, setIsRenaming] = useState(false)
  const [savingTitle, setSavingTitle] = useState(false)
  const [renameError, setRenameError] = useState('')
  const [isShared, setIsShared] = useState(thread.is_shared)
  const [savingPrivacy, setSavingPrivacy] = useState(false)
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [showForwardModal, setShowForwardModal] = useState(false)
  const [forwardingMessageId, setForwardingMessageId] = useState<string | null>(null)
  const [forwardTargetType, setForwardTargetType] = useState<'human' | 'ai'>('human')
  const [forwardTargetId, setForwardTargetId] = useState('')
  const [forwarding, setForwarding] = useState(false)
  const [forwardError, setForwardError] = useState('')
  const [showArchiveModal, setShowArchiveModal] = useState(false)
  const [archiving, setArchiving] = useState(false)
  const [pinning, setPinning] = useState(false)
  const [archiveError, setArchiveError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [avatarUrls, setAvatarUrls] = useState<Record<string, string>>({})
  const [bannerUrls, setBannerUrls] = useState<Record<string, string>>({})
  const [selectedProfileUserId, setSelectedProfileUserId] = useState<string | null>(null)
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({})
  const [localImagePreviewsByPath, setLocalImagePreviewsByPath] = useState<Record<string, string>>({})
  const [replyingToMessageId, setReplyingToMessageId] = useState<string | null>(null)
  const [mobileActionsMessageId, setMobileActionsMessageId] = useState<string | null>(null)
  const [jumpHighlightMessageId, setJumpHighlightMessageId] = useState<string | null>(null)
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null)
  const [fullscreenImage, setFullscreenImage] = useState<{ src: string; alt: string } | null>(null)
  const [likedOnly, setLikedOnly] = useState(false)
  const [quickReactions, setQuickReactions] = useState<string[]>([...DEFAULT_QUICK_REACTIONS])
  const [reactionsByMessageId, setReactionsByMessageId] = useState(
    initialReactionsByMessageId ?? {} as Record<string, Array<{ emoji: string; userId: string }>>
  )
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const messagesRef = useRef<HTMLDivElement>(null)
  const initialScrolledThreadRef = useRef<string | null>(null)
  const imageUrlRetryCountsRef = useRef<Record<string, number>>({})
  const initialAutoAnchorUntilRef = useRef<number>(0)
  const initialAnchorTimeoutsRef = useRef<number[]>([])
  const postSendAutoAnchorUntilRef = useRef<number>(0)
  const initialJumpHandledRef = useRef<string | null>(null)
  const nearBottomRef = useRef(true)
  const programmaticScrollRef = useRef(false)
  const suppressScrollEventsUntilRef = useRef<number>(0)
  const lastObservedScrollHeightRef = useRef<number>(0)
  const loadOlderRestoreRef = useRef<{ previousScrollHeight: number; previousScrollTop: number } | null>(null)

  const models = getAvailableModels(profile.role, profile)

  const aiDisplayName = getAiDisplayName(thread.model)
  const resolvedAiProfile = aiProfile ?? getAiProfileCard(thread.model)
  const forwardableAiThreads = availableAiThreads.filter((t) => t.id !== thread.id)
  const hasHumanForwardTargets = availableHumanChannels.length > 0
  const hasAiForwardTargets = forwardableAiThreads.length > 0
  const canForwardMessages = hasHumanForwardTargets || hasAiForwardTargets
  const isGrokVisionThread = thread.model.toLowerCase().includes('grok') && thread.model.toLowerCase().includes('vision')
  const inputPlaceholder = isGrokVisionThread
    ? 'Type a message... (/note no AI reply, /aside no reply + no memory, /imagine for image)'
    : 'Type a message... (/note no AI reply, /aside no reply + no memory)'
  const quickReactionStorageKey = `humanos_quick_reactions_${profile.userId}`
  const [visibleMessageCount, setVisibleMessageCount] = useState(() =>
    Math.min(initialMessages.length, INITIAL_VISIBLE_MESSAGE_COUNT)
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

  useEffect(() => {
    setVisibleMessageCount(Math.min(initialMessages.length, INITIAL_VISIBLE_MESSAGE_COUNT))
  }, [thread.id, initialMessages.length])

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

  // Load avatar signed URLs
  useEffect(() => {
    let active = true
    async function loadAvatars() {
      if (!memberAvatars) return
      const supabase = createBrowserSupabaseClient()

      type SignedUrlCache = Record<string, { url: string; expiresAt: number }>
      const readCache = (): SignedUrlCache => {
        try {
          const raw = window.sessionStorage.getItem(AVATAR_URL_CACHE_KEY)
          return raw ? (JSON.parse(raw) as SignedUrlCache) : {}
        } catch {
          return {}
        }
      }
      const writeCache = (cache: SignedUrlCache) => {
        try {
          window.sessionStorage.setItem(AVATAR_URL_CACHE_KEY, JSON.stringify(cache))
        } catch {
          // ignore storage issues
        }
      }

      const cache = readCache()
      const now = Date.now()
      const pending: Array<[string, string]> = []
      const resolved: Record<string, string> = {}

      for (const [userId, raw] of Object.entries(memberAvatars)) {
        if (!raw) continue
        if (/^https?:\/\//i.test(raw)) {
          resolved[userId] = raw
          continue
        }
        const cached = cache[raw]
        if (cached && cached.expiresAt > now) {
          resolved[userId] = cached.url
          continue
        }
        pending.push([userId, raw])
      }

      if (pending.length > 0) {
        const fetched = await Promise.all(
          pending.map(async ([userId, raw]) => {
            const { data } = await supabase.storage.from('avatars').createSignedUrl(raw, 3600)
            return [userId, raw, data?.signedUrl ?? null] as const
          })
        )
        for (const [userId, raw, signedUrl] of fetched) {
          if (!signedUrl) continue
          resolved[userId] = signedUrl
          cache[raw] = { url: signedUrl, expiresAt: now + SIGNED_URL_CACHE_TTL_MS }
        }
        writeCache(cache)
      }

      if (active) setAvatarUrls(resolved)
    }
    void loadAvatars()
    return () => { active = false }
  }, [memberAvatars])

  useEffect(() => {
    let active = true
    async function loadBanners() {
      const supabase = createBrowserSupabaseClient()
      const entries = await Promise.all(Object.entries(memberProfiles).map(async ([userId, summary]) => {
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
  }, [memberProfiles])

  useEffect(() => {
    let active = true
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    async function loadMessageImages() {
      const supabase = createBrowserSupabaseClient()
      const paths = Array.from(
        new Set(messages.map((msg) => msg.image_storage_path).filter((v): v is string => Boolean(v)))
      )
      if (paths.length === 0) {
        if (active) setImageUrls({})
        return
      }

      type SignedUrlCache = Record<string, { url: string; expiresAt: number }>
      const readCache = (): SignedUrlCache => {
        try {
          const raw = window.sessionStorage.getItem(CHAT_UPLOAD_URL_CACHE_KEY)
          return raw ? (JSON.parse(raw) as SignedUrlCache) : {}
        } catch {
          return {}
        }
      }
      const writeCache = (cache: SignedUrlCache) => {
        try {
          window.sessionStorage.setItem(CHAT_UPLOAD_URL_CACHE_KEY, JSON.stringify(cache))
        } catch {
          // ignore storage issues
        }
      }

      const cache = readCache()
      const now = Date.now()
      const resolved: Record<string, string> = {}
      const pending: string[] = []
      for (const path of paths) {
        const cached = cache[path]
        if (cached && cached.expiresAt > now) {
          resolved[path] = cached.url
          continue
        }
        pending.push(path)
      }

      if (pending.length > 0) {
        const fetched = await Promise.all(
          pending.map(async (path) => {
            const { data } = await supabase.storage.from('chat-uploads').createSignedUrl(path, 3600)
            return [path, data?.signedUrl ?? null] as const
          })
        )
        for (const [path, url] of fetched) {
          if (!url) continue
          resolved[path] = url
          cache[path] = { url, expiresAt: now + SIGNED_URL_CACHE_TTL_MS }
          delete imageUrlRetryCountsRef.current[path]
        }
        writeCache(cache)
      }

      if (!active) return
      const byMessage: Record<string, string> = {}
      for (const msg of messages) {
        if (msg.image_storage_path && resolved[msg.image_storage_path]) {
          byMessage[msg.id] = resolved[msg.image_storage_path]
        }
      }

      setImageUrls((prev) => {
        const next: Record<string, string> = {}
        for (const msg of messages) {
          if (byMessage[msg.id]) {
            next[msg.id] = byMessage[msg.id]
            continue
          }
          if (prev[msg.id]) {
            next[msg.id] = prev[msg.id]
          }
        }
        return next
      })

      // Storage object metadata can lag for a moment after upload/generation.
      // Retry unresolved paths briefly so images don't "disappear" until reload.
      const unresolved = paths.filter((path) => !resolved[path])
      const hasRetryable = unresolved.some((path) => (imageUrlRetryCountsRef.current[path] ?? 0) < 8)
      if (active && hasRetryable) {
        for (const path of unresolved) {
          imageUrlRetryCountsRef.current[path] = (imageUrlRetryCountsRef.current[path] ?? 0) + 1
        }
        retryTimer = setTimeout(() => {
          if (!active) return
          void loadMessageImages()
        }, 700)
      }
    }
    void loadMessageImages()
    return () => {
      active = false
      if (retryTimer) clearTimeout(retryTimer)
    }
  }, [messages])

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    programmaticScrollRef.current = true
    suppressScrollEventsUntilRef.current = Date.now() + 250
    messagesEndRef.current?.scrollIntoView({ behavior })
    const container = messagesRef.current
    if (container) {
      nearBottomRef.current = true
    }
    window.setTimeout(() => {
      programmaticScrollRef.current = false
    }, 140)
  }, [])

  const forceBottom = useCallback(() => {
    if (!messagesRef.current) return
    programmaticScrollRef.current = true
    suppressScrollEventsUntilRef.current = Date.now() + 250
    messagesRef.current.scrollTop = messagesRef.current.scrollHeight
    nearBottomRef.current = true
    window.setTimeout(() => {
      programmaticScrollRef.current = false
    }, 140)
  }, [])

  const queueInitialBottomAnchors = useCallback(() => {
    for (const timeoutId of initialAnchorTimeoutsRef.current) {
      window.clearTimeout(timeoutId)
    }
    initialAnchorTimeoutsRef.current = []
    const delays = [0, 40, 120, 260, 600, 1000, 1800, 3000, 4500, 6500, 8500]
    for (const delay of delays) {
      const timeoutId = window.setTimeout(() => {
        if (Date.now() > initialAutoAnchorUntilRef.current) return
        if (!nearBottomRef.current) return
        forceBottom()
      }, delay)
      initialAnchorTimeoutsRef.current.push(timeoutId)
    }
  }, [forceBottom])

  const handleMessagesScroll = useCallback(() => {
    const container = messagesRef.current
    if (!container) return
    const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight
    nearBottomRef.current = distanceFromBottom <= 80
    if (programmaticScrollRef.current) return
    if (Date.now() <= suppressScrollEventsUntilRef.current) return
    if (!nearBottomRef.current) {
      // user took manual scroll control; stop auto anchor immediately
      initialAutoAnchorUntilRef.current = 0
      postSendAutoAnchorUntilRef.current = 0
    }
  }, [])

  useEffect(() => {
    if (hasJumpTarget && !streaming && !streamingText) return
    const withinAutoWindow = Date.now() <= postSendAutoAnchorUntilRef.current
    if (!nearBottomRef.current && !withinAutoWindow) return
    scrollToBottom(withinAutoWindow ? 'auto' : 'smooth')
  }, [messages, streamingText, scrollToBottom, hasJumpTarget, streaming])

  useEffect(() => {
    if (!nearBottomRef.current && Date.now() > postSendAutoAnchorUntilRef.current) return
    requestAnimationFrame(() => {
      forceBottom()
    })
  }, [imageUrls, forceBottom])

  useEffect(() => {
    initialScrolledThreadRef.current = null
    initialAutoAnchorUntilRef.current = Date.now() + 9000
    nearBottomRef.current = true
    lastObservedScrollHeightRef.current = 0
    queueInitialBottomAnchors()
    return () => {
      for (const timeoutId of initialAnchorTimeoutsRef.current) {
        window.clearTimeout(timeoutId)
      }
      initialAnchorTimeoutsRef.current = []
    }
  }, [thread.id, queueInitialBottomAnchors])

  useEffect(() => {
    const jumpMessageId = jumpMessageIdParam
    if (!jumpMessageId) return
    const jumpKey = `${thread.id}:${jumpMessageId}`
    if (initialJumpHandledRef.current === jumpKey) return
    const target = messages.find((m) => m.id === jumpMessageId)
    if (!target) return
    const el = document.getElementById(`chat-msg-${jumpMessageId}`)
    if (!el) return
    initialJumpHandledRef.current = jumpKey
    const runJump = () => {
      const node = document.getElementById(`chat-msg-${jumpMessageId}`)
      if (!node) return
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
      setJumpHighlightMessageId(jumpMessageId)
    }
    requestAnimationFrame(runJump)
    const timers = [120, 320, 700, 1300].map((ms) => window.setTimeout(runJump, ms))
    const clearHighlight = window.setTimeout(
      () => setJumpHighlightMessageId((prev) => (prev === jumpMessageId ? null : prev)),
      2800
    )
    return () => {
      for (const timer of timers) window.clearTimeout(timer)
      window.clearTimeout(clearHighlight)
    }
  }, [messages, jumpMessageIdParam, thread.id])

  const reconcileMessagesFromDb = useCallback(async () => {
    const supabase = createBrowserSupabaseClient()
    const { data, error } = await supabase
      .from('chat_messages')
      .select('id, thread_id, role, content, image_storage_path, image_mime_type, sender_id, reply_to_message_id, created_at')
      .eq('thread_id', thread.id)
      .order('created_at', { ascending: false })
      .limit(250)

    if (error || !data) return
    const canonical = (data as MessageRow[]).slice().reverse()
    const canonicalSet = new Set(canonical.map((m) => m.id))

    setMessages((prev) => {
      const now = Date.now()
      const pendingTemps = prev.filter((msg) => {
        if (!msg.id.startsWith('temp-')) return false
        const age = now - new Date(msg.created_at).getTime()
        if (!Number.isFinite(age) || age > TEMP_MESSAGE_LIFETIME_MS) return false
        const matched = canonical.some((row) => {
          const sameRole = row.role === msg.role
          const sameSender = (row.sender_id ?? null) === (msg.sender_id ?? null)
          const sameContent = (row.content || '').trim() === (msg.content || '').trim()
          const sameImage = (row.image_storage_path ?? null) === (msg.image_storage_path ?? null)
          return sameRole && sameSender && sameContent && sameImage
        })
        return !matched
      })

      const merged = [...canonical]
      for (const temp of pendingTemps) {
        if (!canonicalSet.has(temp.id)) merged.push(temp)
      }
      return merged.sort(sortMessagesByCreatedAtThenId)
    })
  }, [thread.id])

  useEffect(() => {
    if (!messagesRef.current) return
    if (hasJumpTarget && !streaming && !streamingText) return
    if (initialScrolledThreadRef.current === thread.id) return
    forceBottom()
    nearBottomRef.current = true
    initialScrolledThreadRef.current = thread.id
  }, [thread.id, messages.length, avatarUrls, hasJumpTarget, streaming, streamingText, forceBottom])

  useEffect(() => {
    if (hasJumpTarget && !streaming && !streamingText) return
    const container = messagesRef.current
    if (!container) return

    lastObservedScrollHeightRef.current = container.scrollHeight
    const keepAtBottom = () => {
      if (Date.now() > initialAutoAnchorUntilRef.current) return
      if (!nearBottomRef.current) return
      const nextHeight = container.scrollHeight
      if (nextHeight !== lastObservedScrollHeightRef.current || nearBottomRef.current) {
        lastObservedScrollHeightRef.current = nextHeight
        forceBottom()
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
  }, [thread.id, visibleMessages.length, hasJumpTarget, streaming, streamingText, forceBottom])

  useEffect(() => {
    const latest = messages.at(-1)?.created_at ?? thread.created_at
    if (!latest) return
    try {
      const current = parseStoredReadMap(window.localStorage.getItem(AI_READ_KEY))
      const prev = current[thread.id]
      if (prev && new Date(prev).getTime() >= new Date(latest).getTime()) return
      current[thread.id] = latest
      window.localStorage.setItem(AI_READ_KEY, JSON.stringify(current))
      window.dispatchEvent(new Event(CHAT_READ_UPDATED_EVENT))
    } catch {
      // ignore localStorage issues
    }
  }, [thread.id, thread.created_at, messages])

  // Auto-resize textarea
  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.style.height = 'auto'
      inputRef.current.style.height = `${Math.min(inputRef.current.scrollHeight, 200)}px`
    }
  }, [input])

  useEffect(() => {
    if (!replyingToMessageId) return
    requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.scrollIntoView({ block: 'nearest' })
    })
    messagesEndRef.current?.scrollIntoView({ block: 'end' })
  }, [replyingToMessageId])

  useEffect(() => {
    setTitle(thread.title)
    if (!isRenaming && !savingTitle) {
      setDraftTitle(thread.title)
    }
    setRenameError('')
    setIsShared(thread.is_shared)
    setReplyingToMessageId(null)
  }, [thread.id, thread.title, thread.is_shared, isRenaming, savingTitle])

  useEffect(() => {
    if (hasHumanForwardTargets) {
      setForwardTargetType('human')
      setForwardTargetId((prev) => prev || availableHumanChannels[0]?.id || '')
      return
    }
    if (hasAiForwardTargets) {
      setForwardTargetType('ai')
      setForwardTargetId((prev) => prev || forwardableAiThreads[0]?.id || '')
      return
    }
    setForwardTargetId('')
  }, [hasHumanForwardTargets, hasAiForwardTargets, availableHumanChannels, forwardableAiThreads])

  useEffect(() => {
    setReactionsByMessageId(initialReactionsByMessageId ?? {})
  }, [initialReactionsByMessageId, thread.id])

  useEffect(() => {
    try {
      window.localStorage.setItem('last_ai_chat_thread_id', thread.id)
    } catch {
      // ignore storage errors
    }
  }, [thread.id])

  useEffect(() => {
    let supabase: ReturnType<typeof createBrowserSupabaseClient> | null = null
    let realtimeChannel:
      | ReturnType<ReturnType<typeof createBrowserSupabaseClient>['channel']>
      | null = null

    try {
      supabase = createBrowserSupabaseClient()
      realtimeChannel = supabase
        .channel(`ai-chat-${thread.id}`)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'chat_messages',
            filter: `thread_id=eq.${thread.id}`,
          },
          (payload) => {
            const incoming = payload.new as MessageRow
            if (!incoming?.id) return
            setMessages((prev) => {
              if (prev.some((m) => m.id === incoming.id)) return prev
              const incomingAt = new Date(incoming.created_at).getTime()
              const next = prev.filter((msg) => {
                if (!msg.id.startsWith('temp-')) return true
                const msgAt = new Date(msg.created_at).getTime()
                if (!Number.isFinite(msgAt) || !Number.isFinite(incomingAt)) return true
                const closeInTime = Math.abs(incomingAt - msgAt) <= TEMP_MESSAGE_LIFETIME_MS
                if (!closeInTime) return true
                const sameRole = msg.role === incoming.role
                const sameSender = (msg.sender_id ?? null) === (incoming.sender_id ?? null)
                const sameContent = (msg.content || '').trim() === (incoming.content || '').trim()
                const sameImage = (msg.image_storage_path ?? null) === (incoming.image_storage_path ?? null)
                const sameAssistantTurn =
                  sameRole &&
                  incoming.role === 'assistant' &&
                  sameSender &&
                  sameImage
                return !(sameRole && sameSender && sameContent && sameImage) && !sameAssistantTurn
              })
              return [...next, incoming].sort(sortMessagesByCreatedAtThenId)
            })
          }
        )
        .subscribe((status) => {
          if (status === 'CHANNEL_ERROR') {
            console.warn('AI chat realtime unavailable; using polling fallback.')
          }
        })
    } catch (error) {
      console.warn('AI chat realtime unavailable; using polling fallback.', error)
    }

    return () => {
      if (supabase && realtimeChannel) {
        void supabase.removeChannel(realtimeChannel)
      }
    }
  }, [thread.id])

  // Realtime can be delayed or dropped in some browser/device/network combinations.
  // Polling fallback keeps all participants in sync without manual refresh.
  useEffect(() => {
    let active = true
    let inFlight = false

    const tick = async () => {
      if (!active || inFlight || streaming) return
      inFlight = true
      try {
        await reconcileMessagesFromDb()
      } finally {
        inFlight = false
      }
    }

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void tick()
    }, 5000)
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
  }, [thread.id, streaming, reconcileMessagesFromDb])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if ((!input.trim() && attachments.length === 0) || streaming) return

    const rawUserMessage = input.trim()
    const lowered = rawUserMessage.toLowerCase()
    const matchedPrefix = NO_REPLY_PREFIXES.find((prefix) => lowered.startsWith(prefix))
    const normalizedUserMessage = matchedPrefix ? rawUserMessage.slice(matchedPrefix.length).trim() : rawUserMessage
    const userMessage = normalizedUserMessage || rawUserMessage
    setInput('')
    const pendingAttachments = attachments
    setAttachments([])
    setStreaming(true)
    setStreamingText('')
    postSendAutoAnchorUntilRef.current = Date.now() + 12000

    const entries = pendingAttachments.length > 0
      ? pendingAttachments.map((pendingAttachment, index) => {
          const isFinal = index === pendingAttachments.length - 1
          return {
            attachment: pendingAttachment,
            requestMessage: isFinal
              ? rawUserMessage
              : `/note Reference image ${index + 1} of ${pendingAttachments.length}.`,
            visibleContent: isFinal
              ? (userMessage || 'Image attachment')
              : `Reference image ${index + 1} of ${pendingAttachments.length}.`,
            replyToMessageId: isFinal ? replyingToMessageId : null,
            triggersAssistant: isFinal,
          }
        })
      : [{
          attachment: null,
          requestMessage: rawUserMessage,
          visibleContent: userMessage,
          replyToMessageId: replyingToMessageId,
          triggersAssistant: true,
        }]

    const tempUserMessages: MessageRow[] = entries.map((entry, index) => ({
      id: `temp-${Date.now()}-${index}`,
      thread_id: thread.id,
      role: 'user',
      content: entry.visibleContent || 'Image attachment',
      image_storage_path: entry.attachment?.storagePath ?? null,
      image_mime_type: entry.attachment?.mimeType ?? null,
      sender_id: profile.userId,
      reply_to_message_id: entry.replyToMessageId,
      created_at: new Date().toISOString(),
    }))
    setMessages((prev) => [...prev, ...tempUserMessages])

    try {
      let finalResponse: Response | null = null
      for (const entry of entries) {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            threadId: thread.id,
            message: entry.requestMessage,
            model: thread.model,
            replyToMessageId: entry.replyToMessageId,
            imageStoragePath: entry.attachment?.storagePath ?? null,
            imageMimeType: entry.attachment?.mimeType ?? null,
          }),
        })

        if (!res.ok) {
          const errText = await res.text().catch(() => '')
          throw new Error(errText || `Chat failed: ${res.status}`)
        }

        if (!entry.triggersAssistant) {
          await res.body?.cancel().catch(() => {})
          continue
        }

        finalResponse = res
      }

      const reader = finalResponse?.body?.getReader()
      if (!reader) throw new Error('No stream reader')

      const decoder = new TextDecoder()
      let fullText = ''
      let streamError: string | null = null
      let streamBuffer = ''
      let assistantImagePathFromStream: string | null = null
      let assistantImageMimeTypeFromStream: string | null = null

      const processSseLine = (line: string) => {
        if (!line.startsWith('data: ')) return false
        const jsonStr = line.slice(6)
        try {
          const data = JSON.parse(jsonStr) as {
            error?: string
            done?: boolean
            text?: string
            assistantImage?: { storagePath?: string; mimeType?: string }
          }

          if (data.error) {
            streamError = data.error
            console.error('Stream error:', data.error)
            return true
          }

          if (data.text) {
            fullText += data.text
            setStreamingText(fullText)
          }

          if (data.assistantImage?.storagePath) {
            assistantImagePathFromStream = data.assistantImage.storagePath
            assistantImageMimeTypeFromStream = data.assistantImage.mimeType || 'image/png'
          }
          return Boolean(data.done)
        } catch {
          return false
        }
      }

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        streamBuffer += decoder.decode(value, { stream: true })
        const lines = streamBuffer.split('\n')
        streamBuffer = lines.pop() ?? ''

        let doneEventSeen = false
        for (const line of lines) {
          if (!line.trim()) continue
          const shouldStop = processSseLine(line)
          if (shouldStop) {
            doneEventSeen = true
            break
          }
        }

        if (streamError) break
        if (doneEventSeen) break
      }

      if (!streamError && streamBuffer.trim()) {
        processSseLine(streamBuffer.trim())
      }

      if (streamError) {
        throw new Error(streamError)
      }

      // For assistant outputs, rely on realtime DB insert so all members see the same sequence.
      // Add a short-lived local fallback so the sender sees assistant output immediately
      // if realtime delivery is delayed.
      if (fullText.trim() || assistantImagePathFromStream) {
        const fallbackMsg: MessageRow = {
          id: `temp-assistant-${Date.now()}`,
          thread_id: thread.id,
          role: 'assistant',
          content: fullText.trim() || 'Generated image',
          image_storage_path: assistantImagePathFromStream,
          image_mime_type: assistantImageMimeTypeFromStream,
          sender_id: null,
          reply_to_message_id: null,
          created_at: new Date().toISOString(),
        }
        setMessages((prev) => [...prev, fallbackMsg])
      }
      void reconcileMessagesFromDb()
      setStreamingText('')
      setReplyingToMessageId(null)

      // Auto-title: if this is the first message, update the thread title
      if (messages.length === 0 && userMessage) {
        const titleSnippet = userMessage.slice(0, 60) + (userMessage.length > 60 ? '...' : '')
        await updateThread(thread.id, { title: titleSnippet })
        setTitle(titleSnippet)
        setDraftTitle(titleSnippet)
      }
    } catch (error) {
      console.error('Chat error:', error)
      if (pendingAttachments.length > 0) {
        setAttachments(pendingAttachments)
      }
      const message =
        error instanceof Error && error.message
          ? error.message
          : 'Sorry, something went wrong. Please try again.'
      const errMsg: MessageRow = {
        id: `temp-error-${Date.now()}`,
        thread_id: thread.id,
        role: 'assistant',
        content: message,
        image_storage_path: null,
        image_mime_type: null,
        sender_id: null,
        reply_to_message_id: null,
        created_at: new Date().toISOString(),
      }
      setMessages((prev) => [...prev, errMsg])
    } finally {
      setStreaming(false)
      setStreamingText('')
    }
  }

  async function handleDeleteThread() {
    if (deleting) return
    setDeleting(true)
    setDeleteError('')
    try {
      const result = await deleteThread(thread.id)
      if (!result.success) {
        setDeleteError(result.error || 'Could not delete conversation. Please try again.')
        return
      }
      setShowDeleteModal(false)
      router.push('/chat')
    } catch {
      setDeleteError('Could not delete conversation. Please try again.')
    } finally {
      setDeleting(false)
    }
  }

  async function handleArchiveThread() {
    if (archiving) return
    setArchiveError('')
    setArchiving(true)
    try {
      const result = thread.archived_at ? await unarchiveThread(thread.id) : await archiveThread(thread.id)
      if (!result.success) {
        setArchiveError(result.error || `Could not ${thread.archived_at ? 'restore' : 'archive'} chat`)
        return
      }
      setShowArchiveModal(false)
      if (thread.archived_at) {
        router.push(`/chat/${thread.id}`)
      } else {
        router.push('/chat')
      }
      router.refresh()
    } catch {
      setArchiveError(`Could not ${thread.archived_at ? 'restore' : 'archive'} chat`)
    } finally {
      setArchiving(false)
    }
  }

  async function handleTogglePinThread() {
    if (pinning) return
    setPinning(true)
    try {
      const result = thread.pinned_at ? await unpinThread(thread.id) : await pinThread(thread.id)
      if (!result.success) {
        window.alert(result.error || `Could not ${thread.pinned_at ? 'unpin' : 'pin'} chat`)
        return
      }
      router.refresh()
    } finally {
      setPinning(false)
    }
  }

  async function handleRenameSubmit() {
    setRenameError('')
    const nextTitle = draftTitle.trim() || 'New Chat'
    if (nextTitle === title) {
      setIsRenaming(false)
      return
    }

    setSavingTitle(true)
    const result = await updateThread(thread.id, { title: nextTitle })
    setSavingTitle(false)

    if (result.success) {
      setTitle(nextTitle)
      setDraftTitle(nextTitle)
      setIsRenaming(false)
      router.refresh()
    } else {
      setRenameError(result.error || 'Could not rename chat')
    }
  }

  async function handleTogglePrivacy() {
    if ((thread.owner_id !== profile.userId && profile.role !== 'admin') || savingPrivacy) return
    const nextShared = !isShared
    setSavingPrivacy(true)
    const result = await updateThread(thread.id, { is_shared: nextShared })
    setSavingPrivacy(false)
    if (result.success) {
      setIsShared(nextShared)
      router.refresh()
    }
  }

  function handleRenameCancel() {
    setRenameError('')
    setDraftTitle(title)
    setIsRenaming(false)
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSubmit(e)
    }
  }

  function insertEmoji(emoji: string) {
    const el = inputRef.current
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

  async function handleFilePick(e: React.ChangeEvent<HTMLInputElement>) {
    const inputEl = e.currentTarget
    const files = Array.from(inputEl.files ?? [])
    if (files.length === 0) return
    await uploadChatImages(files)
    inputEl.value = ''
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
    const result = await toggleChatMessageReaction({ threadId: thread.id, messageId, emoji: normalized })
    if (!result.success) router.refresh()
  }

  async function handleDeleteMessage(messageId: string) {
    const result = await deleteChatMessage({ threadId: thread.id, messageId })
    if (!result.success) {
      window.alert(result.error || 'Could not delete message')
      return
    }
    setMessages((prev) => prev.filter((m) => m.id !== messageId))
    setReactionsByMessageId((prev) => {
      const next = { ...prev }
      delete next[messageId]
      return next
    })
    if (replyingToMessageId === messageId) setReplyingToMessageId(null)
  }

  function openForwardModal(messageId: string) {
    setForwardingMessageId(messageId)
    setForwardError('')
    if (!hasHumanForwardTargets && hasAiForwardTargets) {
      setForwardTargetType('ai')
      setForwardTargetId(forwardableAiThreads[0]?.id || '')
    } else {
      setForwardTargetType('human')
      setForwardTargetId(availableHumanChannels[0]?.id || '')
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
    const result = await forwardChatMessage({
      sourceThreadId: thread.id,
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

  async function handleFullscreenDownload() {
    if (!fullscreenImage) return
    try {
      const response = await fetch(fullscreenImage.src)
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `humanos-chat-image-${Date.now()}.png`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch {
      window.open(fullscreenImage.src, '_blank', 'noopener,noreferrer')
    }
  }

  function getSenderName(msg: MessageRow): string {
    if (msg.role === 'assistant') return aiDisplayName
    if (msg.sender_id && memberNames?.[msg.sender_id]) return memberNames[msg.sender_id]
    return profile.displayName
  }

  function formatTimestamp(dateStr: string): string {
    const d = new Date(dateStr)
    const now = new Date()
    const isToday = d.toDateString() === now.toDateString()
    const yesterday = new Date(now)
    yesterday.setDate(yesterday.getDate() - 1)
    const isYesterday = d.toDateString() === yesterday.toDateString()

    const time = d.toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit' })
    if (isToday) return `Today at ${time}`
    if (isYesterday) return `Yesterday at ${time}`
    return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }) + ` at ${time}`
  }

  function renderAvatar(msg: MessageRow) {
    if (msg.role === 'assistant') {
      return (
        <button
          type="button"
          className={`${styles.avatar} ${styles.avatarAi}`}
          onClick={(e) => {
            e.stopPropagation()
            setSelectedProfileUserId(resolvedAiProfile.userId)
          }}
          aria-label={`Open ${resolvedAiProfile.name} profile`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/ai.png" alt="" className={styles.avatarImg} />
        </button>
      )
    }

    const userId = msg.sender_id || profile.userId
    const src = avatarUrls[userId]
    const name = getSenderName(msg)

    return (
      <button
        type="button"
        className={styles.avatar}
        onClick={(e) => {
          e.stopPropagation()
          setSelectedProfileUserId(userId)
        }}
        aria-label={`Open ${name} profile`}
      >
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" className={styles.avatarImg} />
        ) : (
          name.charAt(0).toUpperCase()
        )}
      </button>
    )
  }

  function getReactionGroups(messageId: string) {
    const rows = reactionsByMessageId[messageId] ?? []
    const grouped = new Map<string, { emoji: string; count: number; reactedByMe: boolean; userNames: string[] }>()
    for (const row of rows) {
      const name = row.userId === profile.userId ? profile.displayName : (memberNames?.[row.userId] ?? 'Unknown')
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

  function getMessageSnippet(message: MessageRow | null) {
    if (!message) return 'Original message unavailable'
    const text = message.content?.trim()
    return text ? text : 'Message'
  }

  async function handleCopyMessage(msg: MessageRow) {
    const text = msg.content?.trim()
    const imageUrl = msg.image_storage_path ? imageUrls[msg.id] : null
    const value = text || imageUrl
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

  async function uploadChatImage(file: File) {
    if (!file.type.startsWith('image/')) {
      setUploadError('Only image uploads are supported in AI chat right now.')
      return null
    }
    if (file.size > 10 * 1024 * 1024) {
      setUploadError('Image must be 10MB or smaller.')
      return null
    }

    setUploadingImage(true)
    setUploadError('')
    try {
      const uploadFile = await optimizeImageUpload(file, {
        maxWidth: 1600,
        maxHeight: 1600,
        quality: 0.82,
      })
      const supabase = createBrowserSupabaseClient()
      const ext = uploadFile.name.split('.').pop() || 'png'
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
        mimeType: uploadFile.type || 'image/png',
        previewUrl,
        kind: 'image',
        fileName: uploadFile.name,
      } satisfies UploadedAttachment
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Upload failed')
      return null
    } finally {
      setUploadingImage(false)
    }
  }

  async function uploadChatImages(files: File[]) {
    const nextAttachments: UploadedAttachment[] = []
    for (const file of files) {
      const uploaded = await uploadChatImage(file)
      if (uploaded) nextAttachments.push(uploaded)
    }
    if (nextAttachments.length === 0) return
    setAttachments((prev) => [...prev, ...nextAttachments])
    setLocalImagePreviewsByPath((prev) => {
      const next = { ...prev }
      for (const attachment of nextAttachments) {
        next[attachment.storagePath] = attachment.previewUrl
      }
      return next
    })
  }

  async function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(e.clipboardData.items)
      .map((item) => (item.kind === 'file' ? item.getAsFile() : null))
      .filter((file): file is File => Boolean(file && file.type.startsWith('image/')))
    if (files.length === 0) return
    e.preventDefault()
    await uploadChatImages(files)
  }

  function handleMessageRowTap(e: React.MouseEvent<HTMLDivElement>, messageId: string) {
    e.stopPropagation()
    const target = e.target as HTMLElement | null
    if (target?.closest('button,a,input,textarea,select,iframe')) return
    setMobileActionsMessageId((prev) => (prev === messageId ? null : messageId))
  }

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

  const selectedProfileCard: HumanProfileCardUser | null = selectedProfileUserId === resolvedAiProfile.userId
    ? {
      userId: resolvedAiProfile.userId,
      name: resolvedAiProfile.name,
      role: resolvedAiProfile.role,
      badge: resolvedAiProfile.badge,
      handle: resolvedAiProfile.handle,
      statusText: resolvedAiProfile.statusText,
      bio: resolvedAiProfile.bio,
      accentColor: resolvedAiProfile.accentColor,
      profileBadges: resolvedAiProfile.profileBadges,
      favoriteGames: resolvedAiProfile.favoriteGames,
      avatarUrl: resolvedAiProfile.avatarUrl,
      bannerUrl: resolvedAiProfile.bannerUrl,
      online: true,
    }
    : selectedProfileUserId && memberProfiles[selectedProfileUserId]
      ? {
        userId: selectedProfileUserId,
        name: memberProfiles[selectedProfileUserId].display_name ?? memberNames?.[selectedProfileUserId] ?? 'Unknown',
        role: memberProfiles[selectedProfileUserId].role,
        badge: selectedProfileUserId === thread.owner_id ? 'Owner' : undefined,
        handle: memberProfiles[selectedProfileUserId].profile_handle,
        statusText: memberProfiles[selectedProfileUserId].profile_status,
        bio: memberProfiles[selectedProfileUserId].profile_bio,
        accentColor: memberProfiles[selectedProfileUserId].profile_accent_color,
        profileBadges: memberProfiles[selectedProfileUserId].profile_badges,
        favoriteGames: memberProfiles[selectedProfileUserId].favorite_games,
        avatarUrl: avatarUrls[selectedProfileUserId] ?? null,
        bannerUrl: bannerUrls[selectedProfileUserId] ?? null,
      }
      : null

  return (
    <div className={styles.container}>
      {/* Thread header */}
      <div className={styles.header}>
        <div className={styles.headerInfo}>
          <div className={styles.titleBlock}>
            {isRenaming ? (
              <div className={styles.renameRow}>
                <input
                  className={styles.renameInput}
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      void handleRenameSubmit()
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault()
                      handleRenameCancel()
                    }
                  }}
                  autoFocus
                  maxLength={120}
                />
                <button
                  type="button"
                  className={styles.headerBtn}
                  onClick={() => void handleRenameSubmit()}
                  disabled={savingTitle}
                >
                  {savingTitle ? 'Saving...' : 'Save'}
                </button>
                <button
                  type="button"
                  className={styles.headerBtnMuted}
                  onClick={handleRenameCancel}
                  disabled={savingTitle}
                >
                  Cancel
                </button>
                {renameError && <span className={styles.renameErrorText}>{renameError}</span>}
              </div>
            ) : (
              <div className={styles.titleRow}>
                <h2 className={styles.threadTitle}>{title}</h2>
                {(thread.owner_id === profile.userId || profile.role === 'admin') && (
                  <button
                    type="button"
                    className={styles.headerBtnMuted}
                    onClick={() => setIsRenaming(true)}
                  >
                    Rename
                  </button>
                )}
              </div>
            )}
            <div className={styles.threadMetaRow}>
              <span className={styles.threadModel}>
                {models.find((m) => m.id === thread.model)?.label ?? thread.model}
              </span>
              <button
                type="button"
                className={`${styles.privacyChip} ${isShared ? styles.privacyShared : styles.privacyPrivate}`}
                onClick={() => void handleTogglePrivacy()}
                disabled={(thread.owner_id !== profile.userId && profile.role !== 'admin') || savingPrivacy}
                title={
                  thread.owner_id === profile.userId || profile.role === 'admin'
                    ? isShared
                      ? 'Click to make this chat private'
                      : 'Click to share with members'
                    : undefined
                }
              >
                {savingPrivacy ? 'Saving...' : isShared ? 'Shared' : 'Private'}
              </button>
              {threadOwnerName && (
                <span className={styles.threadOwner}>By {threadOwnerName}</span>
              )}
              <span className={styles.threadOwner}>
                Created {new Date(thread.created_at).toLocaleDateString('en-AU', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                })}
              </span>
              <span className={styles.threadOwner}>
                {messages.length} messages
              </span>
              <button
                type="button"
                className={`${styles.threadMetaFilterBtn} ${likedOnly ? styles.threadMetaFilterBtnActive : ''}`}
                onClick={() => setLikedOnly((v) => !v)}
                title={likedOnly ? 'Show all messages' : 'Show only liked messages'}
              >
                {likedOnly ? 'Liked only' : 'Liked'}
              </button>
              {thread.pinned_at && !thread.archived_at && <span className={styles.threadOwner}>Pinned</span>}
              {thread.archived_at && <span className={styles.threadOwner}>Archived</span>}
            </div>
          </div>
        </div>
        <div className={styles.headerActions}>
          {(thread.owner_id === profile.userId || profile.role === 'admin') && (
            <button
              type="button"
              className={styles.archiveBtn}
              onClick={() => void handleTogglePinThread()}
              disabled={pinning}
              title={thread.pinned_at ? 'Remove from pinned chats' : 'Pin chat to top of list'}
            >
              {pinning ? '...' : thread.pinned_at ? 'Unpin' : 'Pin'}
            </button>
          )}
          {(thread.owner_id === profile.userId || profile.role === 'admin') && (
            <button
              type="button"
              className={styles.archiveBtn}
              onClick={() => {
                setArchiveError('')
                setShowArchiveModal(true)
              }}
              disabled={archiving}
              title={thread.archived_at ? 'Restore thread to main chats' : 'Archive thread'}
            >
              {archiving ? '...' : thread.archived_at ? 'Unarchive' : 'Archive'}
            </button>
          )}
          <button
            className={styles.deleteBtn}
            onClick={() => {
              setDeleteError('')
              setShowDeleteModal(true)
            }}
            title="Delete thread"
          >
            🗑
          </button>
        </div>
      </div>

      {/* Messages (Discord-style) */}
      <div
        className={styles.messages}
        ref={messagesRef}
        onScroll={handleMessagesScroll}
        onClick={() => setMobileActionsMessageId(null)}
      >
        {messages.length === 0 && !streaming && (
          <div className={styles.emptyState}>
            <p className={styles.emptyIcon}>💬</p>
            <p className={styles.emptyText}>Start a conversation</p>
          </div>
        )}

        {hiddenMessageCount > 0 && (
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

        {visibleMessages.map((msg) => {
          const reactionGroups = getReactionGroups(msg.id)
          const likedByAnyone = reactionGroups.some((r) => r.emoji === LIKE_EMOJI && r.count > 0)
          const likedByMe = reactionGroups.some((r) => r.emoji === LIKE_EMOJI && r.reactedByMe)
          const sunoEmbedUrl = msg.role === 'user' ? extractSunoEmbedUrl(msg.content) : null
          const youTubeEmbedUrl = msg.role === 'user' ? extractYouTubeEmbedUrl(msg.content) : null
          const xEmbedUrl = msg.role === 'user' ? extractXEmbedUrl(msg.content) : null
          const steamEmbedUrl = msg.role === 'user' ? extractSteamEmbedUrl(msg.content) : null
          const previewUrls = msg.role === 'user' ? extractSupportedPreviewUrls(msg.content) : []
          return (
          <div
            key={msg.id}
            id={`chat-msg-${msg.id}`}
            className={`${styles.messageRow} ${mobileActionsMessageId === msg.id ? styles.messageRowMobileActionsOpen : ''} ${likedByAnyone ? styles.messageRowLiked : ''} ${jumpHighlightMessageId === msg.id ? styles.messageRowJumpTarget : ''}`}
            onClick={(e) => handleMessageRowTap(e, msg.id)}
          >
            {renderAvatar(msg)}
            <div className={styles.messageBody}>
              <div className={styles.messageMeta}>
                <button
                  type="button"
                  className={msg.role === 'assistant' ? styles.senderAi : styles.senderUser}
                  onClick={(e) => {
                    e.stopPropagation()
                    if (msg.role === 'assistant') {
                      setSelectedProfileUserId(resolvedAiProfile.userId)
                    } else {
                      setSelectedProfileUserId(msg.sender_id || profile.userId)
                    }
                  }}
                >
                  {getSenderName(msg)}
                </button>
                <span className={styles.timestamp}>{formatTimestamp(msg.created_at)}</span>
                {(profile.role === 'admin' || msg.sender_id === profile.userId) && (
                  <button
                    type="button"
                    className={styles.deleteMsgBtn}
                    onClick={() => void handleDeleteMessage(msg.id)}
                  >
                    delete
                  </button>
                )}
              </div>
              <div className={styles.messageContent}>
                {msg.reply_to_message_id && (
                  <button
                    type="button"
                    className={styles.replyPreview}
                    onClick={() => setReplyingToMessageId(msg.reply_to_message_id)}
                    title="Reply to this message"
                  >
                    <span className={styles.replyPreviewLabel}>Replying to</span>
                    <span className={styles.replyPreviewText}>{getMessageSnippet(getReplyPreview(msg.reply_to_message_id))}</span>
                  </button>
                )}
                {msg.role === 'user' ? (
                  sunoEmbedUrl ? (
                    <div className={styles.audioEmbedWrap}>
                      <div className={styles.audioEmbedFrame}>
                        <iframe
                          src={sunoEmbedUrl}
                          title="Suno track preview"
                          loading="lazy"
                          allow="autoplay; clipboard-write; encrypted-media"
                        />
                      </div>
                      <a
                        href={msg.content.trim()}
                        target="_blank"
                        rel="noreferrer"
                        className={styles.videoEmbedLink}
                        onClick={(e) => e.stopPropagation()}
                      >
                        Open on Suno
                      </a>
                    </div>
                  ) : youTubeEmbedUrl ? (
                    <div className={styles.videoEmbedWrap}>
                      <div className={styles.videoEmbedFrame}>
                        <iframe
                          src={youTubeEmbedUrl}
                          title="YouTube video preview"
                          loading="lazy"
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                          allowFullScreen
                        />
                      </div>
                      <a
                        href={msg.content.trim()}
                        target="_blank"
                        rel="noreferrer"
                        className={styles.videoEmbedLink}
                        onClick={(e) => e.stopPropagation()}
                      >
                        Open on YouTube
                      </a>
                    </div>
                  ) : xEmbedUrl ? (
                    <div className={styles.videoEmbedWrap}>
                      <div className={`${styles.videoEmbedFrame} ${styles.tweetEmbedFrame}`}>
                        <iframe
                          src={xEmbedUrl}
                          title="X post preview"
                          loading="lazy"
                          allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share"
                        />
                      </div>
                      <a
                        href={msg.content.trim()}
                        target="_blank"
                        rel="noreferrer"
                        className={styles.videoEmbedLink}
                        onClick={(e) => e.stopPropagation()}
                      >
                        Open on X
                      </a>
                    </div>
                  ) : steamEmbedUrl ? (
                    <div className={styles.videoEmbedWrap}>
                      <div className={`${styles.videoEmbedFrame} ${styles.steamEmbedFrame}`}>
                        <iframe
                          src={steamEmbedUrl}
                          title="Steam game preview"
                          loading="lazy"
                          allow="autoplay; clipboard-write; encrypted-media"
                        />
                      </div>
                      <a
                        href={msg.content.trim()}
                        target="_blank"
                        rel="noreferrer"
                        className={styles.videoEmbedLink}
                        onClick={(e) => e.stopPropagation()}
                      >
                        Open on Steam
                      </a>
                    </div>
                  ) : previewUrls.length > 0 ? (
                    <>
                      {renderTextWithLinks(msg.content)}
                      <MessageLinkPreviewCards urls={previewUrls} />
                    </>
                  ) : (
                    renderTextWithLinks(msg.content)
                  )
                ) : (
                  <div
                    className={styles.markdown}
                    dangerouslySetInnerHTML={{ __html: simpleMarkdown(msg.content) }}
                  />
                )}
              </div>
              {msg.image_storage_path && (imageUrls[msg.id] || localImagePreviewsByPath[msg.image_storage_path]) && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={imageUrls[msg.id] || localImagePreviewsByPath[msg.image_storage_path]}
                  alt="Chat upload"
                  className={styles.messageImage}
                  loading="lazy"
                  decoding="async"
                  onClick={() => {
                    const src = imageUrls[msg.id] || localImagePreviewsByPath[msg.image_storage_path!]
                    if (src) setFullscreenImage({ src, alt: 'Chat upload' })
                  }}
                  onLoad={() => {
                    if (nearBottomRef.current || Date.now() <= postSendAutoAnchorUntilRef.current) {
                      forceBottom()
                    }
                  }}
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
                  disabled={streaming}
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

        {streaming && streamingText && (
          <div className={styles.messageRow}>
            <div className={`${styles.avatar} ${styles.avatarAi}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/ai.png" alt="" className={styles.avatarImg} />
            </div>
            <div className={styles.messageBody}>
              <div className={styles.messageMeta}>
                <span className={styles.senderAi}>{aiDisplayName}</span>
                <span className={styles.timestamp}>Now</span>
              </div>
              <div className={styles.messageContent}>
                <div
                  className={styles.markdown}
                  dangerouslySetInnerHTML={{ __html: simpleMarkdown(streamingText) }}
                />
                <span className={styles.cursor}>▊</span>
              </div>
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <form onSubmit={handleSubmit} className={styles.inputForm}>
        {replyingToMessageId && (
          <div className={styles.replyComposerBar}>
            <div className={styles.replyComposerText}>
              <span className={styles.replyComposerLabel}>Replying to</span>
              <span className={styles.replyComposerSnippet}>
                {getMessageSnippet(getReplyPreview(replyingToMessageId))}
              </span>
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
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={attachment.previewUrl} alt="Upload preview" className={styles.attachmentThumb} loading="lazy" decoding="async" />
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
                  ? `${attachments[0]?.fileName || 'Image attached'} ready`
                  : `${attachments.length} images ready`}
              </span>
              <span className={styles.attachmentPreviewHint}>
                Step 2: Tap <strong>Send</strong> to ask AI about {attachments.length === 1 ? 'this image' : 'these images'}.
              </span>
            </div>
          </div>
        )}
        {uploadError && <p className={styles.uploadError}>{uploadError}</p>}
        <EmojiPickerButton onSelect={insertEmoji} disabled={streaming} title="Add emoji to AI chat" />
        <button
          type="button"
          className={styles.attachBtn}
          onClick={() => fileInputRef.current?.click()}
          disabled={uploadingImage || streaming}
          title="Upload image"
        >
          {uploadingImage ? '...' : '📎'}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          multiple
          onChange={(e) => void handleFilePick(e)}
          style={{ display: 'none' }}
          disabled={uploadingImage || streaming}
        />
        <textarea
          ref={inputRef}
          className={styles.textarea}
          placeholder={inputPlaceholder}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          rows={1}
          disabled={streaming}
        />
        <button
          type="submit"
          className={styles.sendButton}
          disabled={(!input.trim() && attachments.length === 0) || streaming}
        >
          {streaming ? '...' : '↑'}
        </button>
      </form>

      {/* Delete confirmation modal */}
      {showDeleteModal && (
        <div className={styles.modalOverlay} onClick={() => !deleting && setShowDeleteModal(false)}>
          <div className={styles.modalCard} onClick={(e) => e.stopPropagation()}>
            <h3 className={styles.modalTitle}>Delete Conversation</h3>
            <p className={styles.modalText}>
              Are you sure you want to delete <strong>{title}</strong>? This action cannot be undone.
            </p>
            {deleteError && <p className={styles.modalError}>{deleteError}</p>}
            <div className={styles.modalActions}>
              <button
                className={styles.modalCancelBtn}
                onClick={() => setShowDeleteModal(false)}
                disabled={deleting}
              >
                Cancel
              </button>
              <button
                className={styles.modalDeleteBtn}
                onClick={handleDeleteThread}
                disabled={deleting}
              >
                {deleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showForwardModal && (
        <div className={styles.modalOverlay} onClick={() => !forwarding && setShowForwardModal(false)}>
          <div className={styles.modalCard} onClick={(e) => e.stopPropagation()}>
            <h3 className={styles.modalTitle}>Forward Message</h3>
            <p className={styles.modalText}>Choose where to forward this message.</p>
            <div className={styles.forwardField}>
              <label className={styles.forwardLabel}>Destination Type</label>
              <select
                className={styles.forwardSelect}
                value={forwardTargetType}
                onChange={(e) => {
                  const next = e.target.value as 'human' | 'ai'
                  setForwardTargetType(next)
                  if (next === 'human') {
                    setForwardTargetId(availableHumanChannels[0]?.id || '')
                  } else {
                    setForwardTargetId(forwardableAiThreads[0]?.id || '')
                  }
                }}
                disabled={forwarding}
              >
                {hasHumanForwardTargets && <option value="human">Human Chat Channel</option>}
                {hasAiForwardTargets && <option value="ai">AI Chat</option>}
              </select>
            </div>
            <div className={styles.forwardField}>
              <label className={styles.forwardLabel}>Destination</label>
              <select
                className={styles.forwardSelect}
                value={forwardTargetId}
                onChange={(e) => setForwardTargetId(e.target.value)}
                disabled={forwarding}
              >
                {(forwardTargetType === 'human' ? availableHumanChannels : forwardableAiThreads).map((target) => (
                  <option key={target.id} value={target.id}>
                    {forwardTargetType === 'human' ? `# ${(target as { id: string; name: string }).name}` : (target as { id: string; title: string }).title}
                  </option>
                ))}
              </select>
            </div>
            {forwardError && <p className={styles.modalError}>{forwardError}</p>}
            <div className={styles.modalActions}>
              <button
                className={styles.modalCancelBtn}
                onClick={() => setShowForwardModal(false)}
                disabled={forwarding}
              >
                Cancel
              </button>
              <button
                className={styles.modalDeleteBtn}
                onClick={() => void handleForwardSubmit()}
                disabled={forwarding || !forwardTargetId}
              >
                {forwarding ? 'Forwarding...' : 'Forward'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showArchiveModal && (
        <div className={styles.modalOverlay} onClick={() => !archiving && setShowArchiveModal(false)}>
          <div className={styles.modalCard} onClick={(e) => e.stopPropagation()}>
            <h3 className={styles.modalTitle}>{thread.archived_at ? 'Restore AI Chat' : 'Archive AI Chat'}</h3>
            <p className={styles.modalText}>
              {thread.archived_at
                ? `"${title}" will return to Active Chats and show in your main AI chat list again.`
                : `"${title}" will move to Archived Chats. Messages stay intact and you can restore it anytime.`}
            </p>
            {archiveError && <p className={styles.modalError}>{archiveError}</p>}
            <div className={styles.modalActions}>
              <button
                className={styles.modalCancelBtn}
                onClick={() => setShowArchiveModal(false)}
                disabled={archiving}
              >
                Cancel
              </button>
              <button
                className={thread.archived_at ? styles.modalCancelBtn : styles.modalDeleteBtn}
                onClick={() => void handleArchiveThread()}
                disabled={archiving}
              >
                {archiving ? (thread.archived_at ? 'Restoring...' : 'Archiving...') : (thread.archived_at ? 'Restore Chat' : 'Archive Chat')}
              </button>
            </div>
          </div>
        </div>
      )}

      <HumanProfileModal user={selectedProfileCard} onClose={() => setSelectedProfileUserId(null)} />

      {fullscreenImage && (
        <div className={styles.fullscreenOverlay} onClick={() => setFullscreenImage(null)}>
          <div className={styles.fullscreenToolbar} onClick={(e) => e.stopPropagation()}>
            <button type="button" className={styles.fullscreenToolBtn} onClick={() => void handleFullscreenDownload()}>
              Download
            </button>
            <button
              type="button"
              className={styles.fullscreenToolBtn}
              onClick={() => window.open(fullscreenImage.src, '_blank', 'noopener,noreferrer')}
            >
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
          <div className={styles.fullscreenContent} onClick={(e) => e.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={fullscreenImage.src} alt={fullscreenImage.alt} className={styles.fullscreenImage} />
          </div>
        </div>
      )}
    </div>
  )
}

function MessageLinkPreviewCards({ urls }: { urls: string[] }) {
  const [previews, setPreviews] = useState<LinkPreview[]>([])

  useEffect(() => {
    let cancelled = false

    async function load() {
      const nextRows: LinkPreview[] = []
      const toFetch: string[] = []

      for (const url of urls) {
        if (linkPreviewCache.has(url)) {
          const cached = linkPreviewCache.get(url)
          if (cached) nextRows.push(cached)
        } else {
          toFetch.push(url)
        }
      }

      if (toFetch.length > 0) {
        const fetched = await Promise.all(
          toFetch.map(async (url) => {
            try {
              const params = new URLSearchParams({ url })
              const res = await fetch(`/api/link-preview?${params.toString()}`, {
                method: 'GET',
                cache: 'no-store',
              })
              if (!res.ok) {
                linkPreviewCache.set(url, null)
                return null
              }
              const row = (await res.json()) as LinkPreview
              if (!row?.title && !row?.description && !row?.image) {
                linkPreviewCache.set(url, null)
                return null
              }
              linkPreviewCache.set(url, row)
              return row
            } catch {
              linkPreviewCache.set(url, null)
              return null
            }
          })
        )
        for (const row of fetched) {
          if (row) nextRows.push(row)
        }
      }

      if (!cancelled) {
        setPreviews(nextRows)
      }
    }

    if (urls.length > 0) {
      void load()
    } else {
      setPreviews([])
    }

    return () => {
      cancelled = true
    }
  }, [urls])

  if (previews.length === 0) return null

  return (
    <div className={styles.linkPreviewList}>
      {previews.map((preview) => (
        <a
          key={preview.url}
          href={preview.url}
          target="_blank"
          rel="noreferrer"
          className={styles.linkPreviewCard}
        >
          {preview.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview.image} alt="" className={styles.linkPreviewImage} />
          ) : null}
          <div className={styles.linkPreviewText}>
            <div className={styles.linkPreviewSite}>{preview.siteName || 'Link preview'}</div>
            <div className={styles.linkPreviewTitle}>{preview.title || preview.url}</div>
            {preview.description ? <div className={styles.linkPreviewDescription}>{preview.description}</div> : null}
          </div>
        </a>
      ))}
    </div>
  )
}

function getAiDisplayName(modelId: string): string {
  const value = modelId.toLowerCase()
  if (value.includes('claude')) return 'Claude AI'
  if (value.includes('grok') && value.includes('vision')) return 'Grok Vision AI'
  if (value.includes('grok')) return 'Grok AI'
  if (value.includes('gpt') || value.includes('openai') || value.includes('o1') || value.includes('o3')) {
    return 'ChatGPT AI'
  }
  return 'AI'
}

/**
 * Very simple markdown-to-HTML for assistant messages.
 * Handles: bold, italic, inline code, code blocks, line breaks.
 */
function simpleMarkdown(text: string): string {
  return text
    // Code blocks: ```...```
    .replace(/```(\w*)\n([\s\S]*?)```/g, '<pre><code>$2</code></pre>')
    // Inline code: `...`
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    // Bold: **...**
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    // Italic: *...*
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    // Line breaks
    .replace(/\n/g, '<br />')
}
