'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useProfile } from '@/components/providers/profile-provider'
import { createHumanChannel, unarchiveHumanChannel, type HumanChannelRow } from './actions'
import styles from './shell.module.css'
const CHAT_READ_UPDATED_EVENT = 'humanos-chat-read-updated'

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

export function HumanChatShell({
  channels,
  archivedChannels = [],
  rightSidebar,
  children,
}: {
  channels: HumanChannelRow[]
  archivedChannels?: HumanChannelRow[]
  rightSidebar?: React.ReactNode
  children: React.ReactNode
}) {
  const router = useRouter()
  const profile = useProfile()
  const pathname = usePathname()
  const [creating, setCreating] = useState(false)
  const [mobilePanel, setMobilePanel] = useState<'channels' | 'members' | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const [unarchivingId, setUnarchivingId] = useState<string | null>(null)
  const [readState, setReadState] = useState<{ map: Record<string, string>; ready: boolean }>({
    map: {},
    ready: false,
  })
  const [latestByChannelId, setLatestByChannelId] = useState<Record<string, string>>({})
  const READ_KEY = 'humanos_human_channel_reads_v1'

  function loadReadMapFromStorage() {
    const nextMap = parseStoredReadMap(window.localStorage.getItem(READ_KEY))
    setReadState({ map: nextMap, ready: true })
  }

  useEffect(() => {
    loadReadMapFromStorage()
  }, [])

  useEffect(() => {
    setMobilePanel(null)
  }, [pathname])

  const activeChannelId = useMemo(() => {
    const match = pathname.match(/^\/channels\/([0-9a-f-]{36})$/i)
    return match?.[1] ?? null
  }, [pathname])
  const activeChannelTitle = useMemo(() => {
    const all = [...channels, ...archivedChannels]
    return all.find((c) => c.id === activeChannelId)?.name ?? 'Human Chat'
  }, [activeChannelId, channels, archivedChannels])

  const pinnedActiveChannels = useMemo(
    () => channels.filter((c) => !!c.pinned_at && !c.archived_at),
    [channels]
  )
  const unpinnedActiveChannels = useMemo(
    () => channels.filter((c) => !c.pinned_at && !c.archived_at),
    [channels]
  )

  useEffect(() => {
    if (!activeChannelId) return
    const latest = latestByChannelId[activeChannelId] ?? channels.find((c) => c.id === activeChannelId)?.updated_at
    if (!latest) return
    setReadState((prevState) => {
      const prev = prevState.map
      const current = prev[activeChannelId]
      if (current && new Date(current).getTime() >= new Date(latest).getTime()) return prevState
      const next = { ...prev, [activeChannelId]: latest }
      try {
        window.localStorage.setItem(READ_KEY, JSON.stringify(next))
      } catch {
        // ignore localStorage issues
      }
      return { map: next, ready: prevState.ready || true }
    })
  }, [activeChannelId, channels, latestByChannelId])

  useEffect(() => {
    let cancelled = false

    async function loadUnreadSummary() {
      try {
        const res = await fetch('/api/chat-unread-summary', { cache: 'no-store' })
        if (!res.ok) return
        const data = (await res.json()) as { human?: Record<string, string> }
        if (cancelled) return
        setLatestByChannelId(data.human ?? {})
        loadReadMapFromStorage()
      } catch {
        // ignore
      }
    }

    void loadUnreadSummary()
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadUnreadSummary()
    }, 10000)
    const onFocus = () => { void loadUnreadSummary() }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void loadUnreadSummary()
    }
    const onStorage = () => loadReadMapFromStorage()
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
  }, [])

  async function handleCreate() {
    setCreating(true)
    const id = await createHumanChannel({
      name: channels.length === 0 ? 'general' : 'new-channel',
    })
    setCreating(false)
    if (id) router.push(`/channels/${id}`)
  }

  async function handleUnarchive(channelId: string) {
    if (unarchivingId) return
    setUnarchivingId(channelId)
    await unarchiveHumanChannel(channelId)
    setUnarchivingId(null)
    router.refresh()
  }

  function prefetchChannel(href: string) {
    try {
      router.prefetch(href)
    } catch {
      // ignore prefetch issues
    }
  }

  function renderChannelRow(channel: HumanChannelRow, mobile = false) {
    const href = `/channels/${channel.id}`
    const active = pathname === href
    const readAt = readState.map[channel.id]
    const latest = latestByChannelId[channel.id]
    const isUnread = readState.ready && !!latest && !active && (!readAt || new Date(latest).getTime() > new Date(readAt).getTime())
    const canManage = channel.owner_id === profile.userId || profile.role === 'admin'

    return (
      <div key={`${mobile ? 'mobile-' : ''}${channel.id}`} className={styles.channelRowWrap}>
        <Link
          href={href}
          className={`${styles.channelItem} ${active ? styles.active : ''} ${isUnread ? styles.unread : ''}`}
          onMouseEnter={() => prefetchChannel(href)}
          onTouchStart={() => prefetchChannel(href)}
          onClick={() => mobile && !showArchived ? setMobilePanel(null) : undefined}
        >
          <span className={styles.hash}>#</span>
          <span className={styles.channelName}>{channel.name}</span>
          {isUnread && !showArchived && <span className={styles.unreadDot} aria-label="Unread messages" title="Unread messages" />}
        </Link>
        {showArchived && canManage && (
          <button
            type="button"
            className={styles.archiveActionBtn}
            disabled={unarchivingId === channel.id}
            onClick={() => void handleUnarchive(channel.id)}
          >
            {unarchivingId === channel.id ? '...' : 'Restore'}
          </button>
        )}
      </div>
    )
  }

  return (
    <div
      className={`${styles.container} ${rightSidebar ? styles.containerWithRight : ''}`}
      data-full-width="human-chat"
    >
      <div className={styles.mobileTopBar}>
        <button
          type="button"
          className={styles.mobileTopBtn}
          onClick={() => setMobilePanel('channels')}
          title="Open channels"
          aria-label="Open channels"
        >
          ←
        </button>
        <div className={styles.mobileTopTitle} title={activeChannelTitle}>
          # {activeChannelTitle}
        </div>
        {rightSidebar && (
          <button
            type="button"
            className={styles.mobileTopBtn}
            onClick={() => setMobilePanel('members')}
            title="Open members"
            aria-label="Open members"
          >
            👥
          </button>
        )}
      </div>
      <div className={styles.mobileTopSpacer} aria-hidden="true" />

      {mobilePanel && (
        <>
          <button
            type="button"
            className={styles.mobilePanelBackdrop}
            aria-label="Close panel"
            onClick={() => setMobilePanel(null)}
          />
          <aside className={styles.mobilePanel}>
            <div className={styles.mobilePanelHeader}>
              <strong>{mobilePanel === 'channels' ? (showArchived ? 'Archived Channels' : 'Channels') : 'In This Chat'}</strong>
              <button type="button" className={styles.mobilePanelClose} onClick={() => setMobilePanel(null)}>
                &times;
              </button>
            </div>
            {mobilePanel === 'channels' ? (
              <div className={styles.mobilePanelBody}>
                <div className={styles.sidebarHeader}>
                  <div>
                    <h2 className={styles.sidebarTitle}>Human Chat</h2>
                    <p className={styles.sidebarSubtitle}>Shared channels</p>
                  </div>
                  <button className={styles.newButton} onClick={handleCreate} disabled={creating}>
                    {creating ? '...' : '+'}
                  </button>
                </div>
                <div className={styles.channelList}>
                  {showArchived ? (
                    archivedChannels.map((channel) => renderChannelRow(channel, true))
                  ) : (
                    <>
                      {pinnedActiveChannels.length > 0 && (
                        <>
                          <div className={styles.sectionDivider}>Pinned</div>
                          {pinnedActiveChannels.map((channel) => renderChannelRow(channel, true))}
                        </>
                      )}
                      {unpinnedActiveChannels.length > 0 && pinnedActiveChannels.length > 0 && (
                        <div className={styles.sectionDivider}>Channels</div>
                      )}
                      {unpinnedActiveChannels.map((channel) => renderChannelRow(channel, true))}
                    </>
                  )}
                  {(showArchived
                    ? archivedChannels.length === 0
                    : pinnedActiveChannels.length + unpinnedActiveChannels.length === 0) && (
                    <p className={styles.empty}>{showArchived ? 'No archived channels yet.' : 'No channels yet.'}</p>
                  )}
                </div>
                <div className={styles.archiveFooter}>
                  <button type="button" className={styles.archiveToggleBtn} onClick={() => setShowArchived((v) => !v)}>
                    {showArchived ? 'Back to Active Channels' : `Archived Channels (${archivedChannels.length})`}
                  </button>
                </div>
              </div>
            ) : (
              <div className={styles.mobilePanelBody}>{rightSidebar}</div>
            )}
          </aside>
        </>
      )}

      <aside className={styles.sidebar}>
        <div className={styles.sidebarHeader}>
          <div>
            <h2 className={styles.sidebarTitle}>Human Chat</h2>
            <p className={styles.sidebarSubtitle}>Shared channels</p>
          </div>
          <button className={styles.newButton} onClick={handleCreate} disabled={creating}>
            {creating ? '...' : '+'}
          </button>
        </div>

        <div className={styles.channelList}>
          {showArchived ? (
            archivedChannels.map((channel) => renderChannelRow(channel))
          ) : (
            <>
              {pinnedActiveChannels.length > 0 && (
                <>
                  <div className={styles.sectionDivider}>Pinned</div>
                  {pinnedActiveChannels.map((channel) => renderChannelRow(channel))}
                </>
              )}
              {unpinnedActiveChannels.length > 0 && pinnedActiveChannels.length > 0 && (
                <div className={styles.sectionDivider}>Channels</div>
              )}
              {unpinnedActiveChannels.map((channel) => renderChannelRow(channel))}
            </>
          )}
          {(showArchived
            ? archivedChannels.length === 0
            : pinnedActiveChannels.length + unpinnedActiveChannels.length === 0) && (
            <p className={styles.empty}>{showArchived ? 'No archived channels yet.' : 'No channels yet.'}</p>
          )}
        </div>
        <div className={styles.archiveFooter}>
          <button type="button" className={styles.archiveToggleBtn} onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? 'Back to Active Channels' : `Archived Channels (${archivedChannels.length})`}
          </button>
        </div>
      </aside>

      <div className={styles.main}>{children}</div>
      {rightSidebar && <aside className={styles.rightSidebar}>{rightSidebar}</aside>}
    </div>
  )
}
