'use client'

import { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useProfile } from '@/components/providers/profile-provider'
import { createClient as createBrowserSupabaseClient } from '@/lib/supabase/client'
import { NAV_ORDER_CHANGED_EVENT, normalizeNavOrder, readNavOrder } from '@/lib/navigation/nav-order'
import { syncAppBadge } from '@/lib/pwa/app-badge'
import { hasPermission } from '@/lib/rbac/roles'
import styles from './sidebar.module.css'

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Home', icon: '🏠' },
  { href: '/search', label: 'Search', icon: '⌕' },
  { href: '/notes', label: 'Notes', icon: '📝' },
  { href: '/vault', label: 'Vault', icon: '📁' },
  { href: '/todos', label: 'To Dos', icon: '📌' },
  { href: '/channels', label: 'Human Chat', icon: '🗨️' },
  { href: '/chat', label: 'AI Chat', icon: '💬' },
  { href: '/images', label: 'Media', icon: '🎨', permission: 'canGenerateImages' as const },
  { href: '/archives', label: 'Archives', icon: '🗃️', adminOnly: true },
]
const AI_READ_KEY = 'humanos_ai_thread_reads_v1'
const HUMAN_READ_KEY = 'humanos_human_channel_reads_v1'
const CATEGORY_READ_KEY = 'humanos_nav_category_reads_v1'
const CHAT_READ_UPDATED_EVENT = 'humanos-chat-read-updated'
const OPEN_MAIN_NAV_EVENT = 'humanos-open-main-nav'
const CHIME_COOLDOWN_MS = 1500

let hasUserInteractedForAudio = false
let lastNotificationChimeAt = 0

function playNotificationChime() {
  try {
    const nowMs = Date.now()
    if (!hasUserInteractedForAudio) return
    if (nowMs - lastNotificationChimeAt < CHIME_COOLDOWN_MS) return
    lastNotificationChimeAt = nowMs

    const audio = new window.AudioContext()
    const gain = audio.createGain()
    gain.connect(audio.destination)
    gain.gain.value = 0.0001
    const now = audio.currentTime

    const oscA = audio.createOscillator()
    oscA.type = 'sine'
    oscA.frequency.setValueAtTime(880, now)
    oscA.connect(gain)
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(0.16, now + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2)
    oscA.start(now)
    oscA.stop(now + 0.22)

    const oscB = audio.createOscillator()
    oscB.type = 'sine'
    oscB.frequency.setValueAtTime(1174, now + 0.08)
    oscB.connect(gain)
    oscB.start(now + 0.08)
    oscB.stop(now + 0.22)

    window.setTimeout(() => {
      void audio.close().catch(() => {})
    }, 500)
  } catch {
    // ignore audio failures
  }
}

function parseStoredStringMap(raw: string | null): Record<string, string> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const next: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') {
        next[key] = value
      }
    }
    return next
  } catch {
    return {}
  }
}

function stripTabUnreadPrefix(title: string): string {
  return title
    .replace(/^(?:●\s*)+/, '')
    .replace(/^(?:\(\d+\)\s*)+/, '')
    .trim()
}

export function Sidebar() {
  const pathname = usePathname()
  const profile = useProfile()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [avatarSrc, setAvatarSrc] = useState<string | null>(null)
  const [navOrder, setNavOrder] = useState<string[]>([])
  const [unreadCategoryDates, setUnreadCategoryDates] = useState<Partial<Record<NotificationApiItem['category'], string>>>({})
  const [categoryReadDates, setCategoryReadDates] = useState<Partial<Record<NotificationApiItem['category'], string>>>({})
  const [bellUnreadCount, setBellUnreadCount] = useState(0)
  const [chatUnread, setChatUnread] = useState<{ ai: boolean; human: boolean }>({ ai: false, human: false })
  const previousTabUnreadRef = useRef<boolean | null>(null)
  const latestChatSummaryAtRef = useRef<number | null>(null)

  useEffect(() => {
    const markInteracted = () => {
      hasUserInteractedForAudio = true
    }
    window.addEventListener('pointerdown', markInteracted, { passive: true })
    window.addEventListener('keydown', markInteracted)
    window.addEventListener('touchstart', markInteracted, { passive: true })
    return () => {
      window.removeEventListener('pointerdown', markInteracted)
      window.removeEventListener('keydown', markInteracted)
      window.removeEventListener('touchstart', markInteracted)
    }
  }, [])

  // Close sidebar on route change (mobile)
  useEffect(() => {
    setMobileOpen(false)
  }, [pathname])

  // Close on Escape key
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setMobileOpen(false)
    }
    if (mobileOpen) {
      document.addEventListener('keydown', onKeyDown)
      return () => document.removeEventListener('keydown', onKeyDown)
    }
  }, [mobileOpen])

  useEffect(() => {
    const onOpen = () => setMobileOpen(true)
    window.addEventListener(OPEN_MAIN_NAV_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_MAIN_NAV_EVENT, onOpen)
  }, [])

  useEffect(() => {
    function syncNavOrder() {
      setNavOrder(profile.navOrder?.length ? normalizeNavOrder(profile.navOrder) : readNavOrder())
    }
    syncNavOrder()
    window.addEventListener(NAV_ORDER_CHANGED_EVENT, syncNavOrder)
    return () => window.removeEventListener(NAV_ORDER_CHANGED_EVENT, syncNavOrder)
  }, [profile.navOrder])

  useEffect(() => {
    const currentTitle = document.title || profile.platformName || 'HumanOS'
    const baseTitle = stripTabUnreadPrefix(currentTitle) || profile.platformName || 'HumanOS'
    document.title = baseTitle
  }, [bellUnreadCount, chatUnread, unreadCategoryDates, categoryReadDates, profile.platformName, pathname])

  useEffect(() => {
    const hasNonChatUnread = ['notes', 'vault', 'todos', 'images'].some((category) =>
      hasCategoryUnread(category as NotificationApiItem['category'], unreadCategoryDates, categoryReadDates)
    )
    const totalUnread = bellUnreadCount + (chatUnread.ai ? 1 : 0) + (chatUnread.human ? 1 : 0)
    const hasAnyUnread = totalUnread > 0 || hasNonChatUnread

    void syncAppBadge(hasAnyUnread)

    if (previousTabUnreadRef.current === hasAnyUnread) return
    previousTabUnreadRef.current = hasAnyUnread

    const targetBase = hasAnyUnread ? '/favicon-unread.svg' : '/favicon.svg'
    const cacheBust = `v=${hasAnyUnread ? 'u' : 'c'}-${Date.now()}`
    const targetHref = `${targetBase}?${cacheBust}`

    let iconLinks = Array.from(
      document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"], link[rel="shortcut icon"]')
    )
    if (iconLinks.length === 0) {
      const icon = document.createElement('link')
      icon.rel = 'icon'
      icon.type = 'image/svg+xml'
      document.head.appendChild(icon)
      const shortcut = document.createElement('link')
      shortcut.rel = 'shortcut icon'
      shortcut.type = 'image/svg+xml'
      document.head.appendChild(shortcut)
      iconLinks = [icon, shortcut]
    }

    for (const link of iconLinks) {
      link.setAttribute('href', targetHref)
      if (!link.getAttribute('type')) {
        link.setAttribute('type', 'image/svg+xml')
      }
    }
  }, [bellUnreadCount, chatUnread, unreadCategoryDates, categoryReadDates])

  useEffect(() => {
    const raw = window.localStorage.getItem(CATEGORY_READ_KEY)
    setCategoryReadDates(parseStoredStringMap(raw) as Partial<Record<NotificationApiItem['category'], string>>)
  }, [])

  useEffect(() => {
    const categoryForPath = getNonChatCategoryForPath(pathname)
    if (!categoryForPath) return
    const latest = unreadCategoryDates[categoryForPath]
    if (!latest) return
    setCategoryReadDates((prev) => {
      if (prev[categoryForPath] && new Date(prev[categoryForPath]!).getTime() >= new Date(latest).getTime()) {
        return prev
      }
      const next = { ...prev, [categoryForPath]: latest }
      try { window.localStorage.setItem(CATEGORY_READ_KEY, JSON.stringify(next)) } catch {}
      return next
    })
  }, [pathname, unreadCategoryDates])

  useEffect(() => {
    let cancelled = false

    async function loadAvatar() {
      if (!profile.avatarUrl) {
        setAvatarSrc(null)
        return
      }

      if (/^https?:\/\//i.test(profile.avatarUrl)) {
        setAvatarSrc(profile.avatarUrl)
        return
      }

      const supabase = createBrowserSupabaseClient()
      const { data, error } = await supabase.storage
        .from('avatars')
        .createSignedUrl(profile.avatarUrl, 3600)

      if (cancelled) return
      if (error) {
        setAvatarSrc(null)
        return
      }

      setAvatarSrc(data.signedUrl)
    }

    void loadAvatar()
    return () => {
      cancelled = true
    }
  }, [profile.avatarUrl])

  useEffect(() => {
    let cancelled = false

    function readMap(key: string): Record<string, string> {
      return parseStoredStringMap(window.localStorage.getItem(key))
    }

    function maxIsoDate(a?: string, b?: string): string | undefined {
      if (!a) return b
      if (!b) return a
      return new Date(a).getTime() >= new Date(b).getTime() ? a : b
    }

    async function loadChatUnread() {
      try {
        const res = await fetch('/api/chat-unread-summary', { cache: 'no-store' })
        if (!res.ok) return
        const data = (await res.json()) as {
          ai?: Record<string, string>
          human?: Record<string, string>
        }
        if (cancelled) return
        const aiRead = readMap(AI_READ_KEY)
        const humanRead = readMap(HUMAN_READ_KEY)
        const aiPathMatch = pathname.match(/^\/chat\/([0-9a-f-]{36})$/i)
        const humanPathMatch = pathname.match(/^\/channels\/([0-9a-f-]{36})$/i)
        const activeAiThreadId = aiPathMatch?.[1] ?? null
        const activeHumanChannelId = humanPathMatch?.[1] ?? null

        if (activeAiThreadId && data.ai?.[activeAiThreadId]) {
          const merged = maxIsoDate(aiRead[activeAiThreadId], data.ai[activeAiThreadId])
          if (merged) aiRead[activeAiThreadId] = merged
          try { window.localStorage.setItem(AI_READ_KEY, JSON.stringify(aiRead)) } catch {}
        }
        if (activeHumanChannelId && data.human?.[activeHumanChannelId]) {
          const merged = maxIsoDate(humanRead[activeHumanChannelId], data.human[activeHumanChannelId])
          if (merged) humanRead[activeHumanChannelId] = merged
          try { window.localStorage.setItem(HUMAN_READ_KEY, JSON.stringify(humanRead)) } catch {}
        }

        const aiUnread = Object.entries(data.ai ?? {}).some(([id, latest]) => {
          const readAt = aiRead[id]
          return !readAt || new Date(latest).getTime() > new Date(readAt).getTime()
        })
        const humanUnread = Object.entries(data.human ?? {}).some(([id, latest]) => {
          const readAt = humanRead[id]
          return !readAt || new Date(latest).getTime() > new Date(readAt).getTime()
        })

        const newestSummaryTs = Math.max(
          0,
          ...Object.values(data.ai ?? {}).map((value) => new Date(value).getTime()).filter(Number.isFinite),
          ...Object.values(data.human ?? {}).map((value) => new Date(value).getTime()).filter(Number.isFinite)
        )
        const previousSummaryTs = latestChatSummaryAtRef.current
        latestChatSummaryAtRef.current = newestSummaryTs || previousSummaryTs || 0
        if (
          previousSummaryTs !== null &&
          newestSummaryTs > previousSummaryTs
        ) {
          playNotificationChime()
        }

        setChatUnread({ ai: aiUnread, human: humanUnread })
      } catch {
        // ignore
      }
    }

    void loadChatUnread()
    const interval = window.setInterval(() => {
      void loadChatUnread()
    }, 10000)
    const onFocus = () => { void loadChatUnread() }
    const onVisibility = () => { void loadChatUnread() }
    const onStorage = () => { void loadChatUnread() }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('storage', onStorage)
    window.addEventListener(CHAT_READ_UPDATED_EVENT, onStorage)
    return () => {
      cancelled = true
      window.clearInterval(interval)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('storage', onStorage)
      window.removeEventListener(CHAT_READ_UPDATED_EVENT, onStorage)
    }
  }, [pathname])

  const visibleItems = NAV_ITEMS.filter((item) => {
    if (item.adminOnly) return profile.role === 'admin'
    if (item.permission) {
      return hasPermission(profile.role, item.permission)
    }
    return true
  }).sort((a, b) => {
    const ai = navOrder.indexOf(a.href)
    const bi = navOrder.indexOf(b.href)
    const aPos = ai === -1 ? Number.MAX_SAFE_INTEGER : ai
    const bPos = bi === -1 ? Number.MAX_SAFE_INTEGER : bi
    return aPos - bPos
  })

  return (
    <>
      {/* Mobile hamburger button */}
      <button
        className={`${styles.hamburger} ${mobileOpen ? styles.hamburgerHidden : ''}`}
        onClick={() => setMobileOpen(true)}
        aria-label="Open navigation"
        aria-hidden={mobileOpen}
      >
        <span className={styles.hamburgerBar} />
        <span className={styles.hamburgerBar} />
        <span className={styles.hamburgerBar} />
      </button>

      {/* Overlay for mobile */}
      {mobileOpen && (
        <div className={styles.overlay} onClick={() => setMobileOpen(false)} />
      )}

      <aside className={`${styles.sidebar} ${mobileOpen ? styles.sidebarOpen : ''}`}>
        <div className={styles.header}>
          <Link href="/dashboard" className={styles.brand}>
            {profile.platformName || 'HumanOS'}
          </Link>
          <div className={styles.headerActions}>
            <NotificationBell onUnreadCategoriesChange={setUnreadCategoryDates} onUnreadCountChange={setBellUnreadCount} />
            <button
              className={styles.closeBtn}
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation"
            >
              &times;
            </button>
          </div>
        </div>

        <nav className={styles.nav}>
          {visibleItems.map((item) => {
            const isActive = pathname.startsWith(item.href)
            const hasUnread = navItemHasUnread(item.href, unreadCategoryDates, categoryReadDates, chatUnread)
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`${styles.navItem} ${isActive ? styles.navItemActive : ''}`}
              >
                <span className={styles.navIcon}>{item.icon}</span>
                <span className={styles.navLabel}>{item.label}</span>
                {hasUnread && (!isActive || item.href === '/chat' || item.href === '/channels') && (
                  <span className={styles.navUnreadDot} aria-hidden="true" />
                )}
              </Link>
            )
          })}
        </nav>

        <div className={styles.footer}>
          <div className={styles.profile}>
            <div className={styles.avatar}>
              {avatarSrc ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={avatarSrc} alt="" className={styles.avatarImage} />
              ) : (
                profile.displayName.charAt(0).toUpperCase()
              )}
            </div>
            <div className={styles.profileInfo}>
              <span className={styles.profileName}>{profile.displayName}</span>
              <span className={styles.profileRole}>{profile.role}</span>
            </div>
          </div>
          <Link
            href="/settings"
            className={`${styles.footerLink} ${pathname.startsWith('/settings') ? styles.footerLinkActive : ''}`}
          >
            <span className={styles.footerLinkIcon}>⚙️</span>
            <span>Settings</span>
          </Link>
          <SignOutButton />
        </div>
      </aside>
    </>
  )
}

type NotificationApiItem = {
  type: 'note' | 'document' | 'chat' | 'image' | 'human_chat' | 'todo'
  category: 'notes' | 'vault' | 'todos' | 'human_chat' | 'ai_chat' | 'images'
  title: string
  href: string
  date: string
  icon: string
  ownerName?: string
  unread: boolean
}

function NotificationBell({
  onUnreadCategoriesChange,
  onUnreadCountChange,
}: {
  onUnreadCategoriesChange?: (categories: Partial<Record<NotificationApiItem['category'], string>>) => void
  onUnreadCountChange?: (count: number) => void
}) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [enabled, setEnabled] = useState(true)
  const [unreadCount, setUnreadCount] = useState(0)
  const [items, setItems] = useState<NotificationApiItem[]>([])
  const requestSeqRef = useRef(0)
  const appliedSeqRef = useRef(0)
  const previousUnreadCountRef = useRef<number | null>(null)

  async function loadNotifications() {
    const requestSeq = requestSeqRef.current + 1
    requestSeqRef.current = requestSeq
    try {
      const res = await fetch('/api/notifications', { cache: 'no-store' })
      if (!res.ok) return
      const data = await res.json() as {
        enabled: boolean
        unreadCount: number
        items: NotificationApiItem[]
      }
      if (requestSeq < appliedSeqRef.current) return
      appliedSeqRef.current = requestSeq
      setEnabled(data.enabled)
      setUnreadCount(data.unreadCount)
      onUnreadCountChange?.(data.unreadCount)
      setItems(data.items ?? [])
      const latestByCategory: Partial<Record<NotificationApiItem['category'], string>> = {}
      for (const item of data.items ?? []) {
        if (!item.unread) continue
        const current = latestByCategory[item.category]
        if (!current || new Date(item.date).getTime() > new Date(current).getTime()) {
          latestByCategory[item.category] = item.date
        }
      }
      onUnreadCategoriesChange?.(latestByCategory)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    const previousUnread = previousUnreadCountRef.current
    previousUnreadCountRef.current = unreadCount
    if (previousUnread === null) return
    if (!enabled) return
    if (open) return
    if (unreadCount <= previousUnread) return
    playNotificationChime()
  }, [enabled, open, unreadCount])

  useEffect(() => {
    void loadNotifications()
    const interval = window.setInterval(() => {
      void loadNotifications()
    }, 10000)
    const onFocus = () => { void loadNotifications() }
    const onVisibility = () => { void loadNotifications() }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  useEffect(() => {
    if (!open || unreadCount === 0) return
    void fetch('/api/notifications', { method: 'POST' })
      .then(() => {
        setUnreadCount(0)
        onUnreadCountChange?.(0)
        setItems((prev) => prev.map((item) => ({ ...item, unread: false })))
        onUnreadCategoriesChange?.({})
      })
      .catch(() => {})
  }, [open, unreadCount, onUnreadCategoriesChange, onUnreadCountChange])

  return (
    <div className={styles.notifyWrap}>
      <button
        type="button"
        className={styles.notifyBtn}
        aria-label={unreadCount > 0 ? `${unreadCount} unread notifications` : 'Notifications'}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={styles.notifyIcon}>{enabled ? '🔔' : '🔕'}</span>
        {enabled && unreadCount > 0 && (
          <span className={styles.notifyBadge}>{unreadCount}</span>
        )}
      </button>

      {open && (
        <>
          <button type="button" className={styles.notifyBackdrop} onClick={() => setOpen(false)} aria-label="Close notifications" />
          <div className={styles.notifyPanel}>
            <div className={styles.notifyPanelHeader}>
              <span className={styles.notifyPanelTitle}>Notifications</span>
              <Link href="/settings" className={styles.notifySettingsLink} onClick={() => setOpen(false)}>
                Settings
              </Link>
            </div>

            {!enabled ? (
              <p className={styles.notifyEmpty}>Notifications are turned off in Settings.</p>
            ) : loading ? (
              <p className={styles.notifyEmpty}>Loading...</p>
            ) : items.length === 0 ? (
              <p className={styles.notifyEmpty}>No recent updates.</p>
            ) : (
              <div className={styles.notifyList}>
                {items.map((item, index) => (
                  <Link
                    key={`${item.type}-${item.date}-${index}`}
                    href={item.href}
                    className={`${styles.notifyItem} ${item.unread ? styles.notifyItemUnread : ''}`}
                    onClick={() => setOpen(false)}
                  >
                    <span className={styles.notifyItemIcon}>{item.icon}</span>
                    <div className={styles.notifyItemText}>
                      <span className={styles.notifyItemTitle}>{item.title}</span>
                      <span className={styles.notifyItemMeta}>
                        {item.ownerName ? `By ${item.ownerName} • ` : ''}
                        {new Date(item.date).toLocaleDateString('en-AU', {
                          day: 'numeric',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}

function navItemHasUnread(
  href: string,
  unreadCategoryDates: Partial<Record<NotificationApiItem['category'], string>>,
  categoryReadDates: Partial<Record<NotificationApiItem['category'], string>>,
  chatUnread: { ai: boolean; human: boolean }
) {
  if (href === '/dashboard') {
    const categories: NotificationApiItem['category'][] = ['notes', 'vault', 'todos', 'images']
    return categories.some((category) => hasCategoryUnread(category, unreadCategoryDates, categoryReadDates))
  }
  if (href === '/channels') return chatUnread.human
  if (href === '/chat') return chatUnread.ai
  const map: Record<string, NotificationApiItem['category']> = {
    '/notes': 'notes',
    '/vault': 'vault',
    '/todos': 'todos',
    '/images': 'images',
  }
  const category = map[href]
  return category ? hasCategoryUnread(category, unreadCategoryDates, categoryReadDates) : false
}

function hasCategoryUnread(
  category: NotificationApiItem['category'],
  unreadCategoryDates: Partial<Record<NotificationApiItem['category'], string>>,
  categoryReadDates: Partial<Record<NotificationApiItem['category'], string>>
) {
  const latest = unreadCategoryDates[category]
  if (!latest) return false
  const readAt = categoryReadDates[category]
  return !readAt || new Date(latest).getTime() > new Date(readAt).getTime()
}

function getNonChatCategoryForPath(pathname: string): NotificationApiItem['category'] | null {
  if (pathname.startsWith('/notes')) return 'notes'
  if (pathname.startsWith('/vault')) return 'vault'
  if (pathname.startsWith('/todos')) return 'todos'
  if (pathname.startsWith('/images')) return 'images'
  return null
}

function SignOutButton() {
  async function handleSignOut() {
    const { createClient } = await import('@/lib/supabase/client')
    const supabase = createClient()
    await supabase.auth.signOut()
    window.location.href = '/login'
  }

  return (
    <button className={styles.signOut} onClick={handleSignOut}>
      Sign out
    </button>
  )
}
