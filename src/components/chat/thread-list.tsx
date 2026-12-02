'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useProfile } from '@/components/providers/profile-provider'
import { unarchiveThread, type ThreadRow } from '@/app/(app)/chat/actions'
import styles from './thread-list.module.css'

type ThreadListProps = {
  threads: ThreadRow[]
  archivedMode?: boolean
  hideEmpty?: boolean
  ownerNames: Record<string, string>
  latestMessageAtByThreadId?: Record<string, string>
}

const READ_KEY = 'humanos_ai_thread_reads_v1'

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

export function ThreadList({
  threads,
  archivedMode = false,
  hideEmpty = false,
  ownerNames,
  latestMessageAtByThreadId = {},
}: ThreadListProps) {
  const pathname = usePathname()
  const router = useRouter()
  const profile = useProfile()
  const [readState, setReadState] = useState<{ map: Record<string, string>; ready: boolean }>({
    map: {},
    ready: false,
  })
  const [unarchivingId, setUnarchivingId] = useState<string | null>(null)

  useEffect(() => {
    const nextMap = parseStoredReadMap(window.localStorage.getItem(READ_KEY))
    setReadState({ map: nextMap, ready: true })
  }, [])

  const activeThreadId = useMemo(() => {
    const match = pathname.match(/^\/chat\/([0-9a-f-]{36})$/i)
    return match?.[1] ?? null
  }, [pathname])

  useEffect(() => {
    if (!activeThreadId) return
    const latest = latestMessageAtByThreadId[activeThreadId] ?? threads.find((t) => t.id === activeThreadId)?.created_at
    if (!latest) return

    setReadState((prevState) => {
      const prev = prevState.map
      const markAt = new Date(Math.max(new Date(latest).getTime(), Date.now())).toISOString()
      const current = prev[activeThreadId]
      if (current && new Date(current).getTime() >= new Date(markAt).getTime()) return prevState
      const next = { ...prev, [activeThreadId]: markAt }
      try {
        window.localStorage.setItem(READ_KEY, JSON.stringify(next))
        window.dispatchEvent(new Event('humanos-chat-read-updated'))
      } catch {
        // ignore localStorage issues
      }
      return { map: next, ready: prevState.ready || true }
    })
  }, [activeThreadId, latestMessageAtByThreadId, threads])

  useEffect(() => {
    function syncReadMap() {
      setReadState((prev) => ({
        map: parseStoredReadMap(window.localStorage.getItem(READ_KEY)),
        ready: prev.ready || true,
      }))
    }
    window.addEventListener('storage', syncReadMap)
    window.addEventListener('humanos-chat-read-updated', syncReadMap)
    return () => {
      window.removeEventListener('storage', syncReadMap)
      window.removeEventListener('humanos-chat-read-updated', syncReadMap)
    }
  }, [])

  function prefetchThread(href: string) {
    try {
      router.prefetch(href)
    } catch {
      // ignore prefetch issues
    }
  }

  return (
    <div className={styles.list}>
      {threads.length === 0 ? (
        hideEmpty ? null : (
        <p className={styles.empty}>{archivedMode ? 'No archived chats yet' : 'No conversations yet'}</p>
        )
      ) : (
        threads.map((thread) => {
          const isActive = activeThreadId === thread.id
          const latestAt = latestMessageAtByThreadId[thread.id]
          const readAt = readState.map[thread.id]
          const isUnread = readState.ready && !!latestAt && !archivedMode && !isActive && (!readAt || new Date(latestAt).getTime() > new Date(readAt).getTime())
          return (
            <div key={thread.id} className={styles.rowWrap}>
              <Link
                href={`/chat/${thread.id}`}
                className={`${styles.item} ${isActive ? styles.active : ''} ${isUnread ? styles.unread : ''}`}
                onClick={() => {
                  try {
                    const current = parseStoredReadMap(window.localStorage.getItem(READ_KEY))
                    const markAt = latestAt
                      ? new Date(Math.max(new Date(latestAt).getTime(), Date.now())).toISOString()
                      : new Date().toISOString()
                    current[thread.id] = markAt
                    window.localStorage.setItem(READ_KEY, JSON.stringify(current))
                    window.dispatchEvent(new Event('humanos-chat-read-updated'))
                    setReadState((prev) => ({ map: current, ready: prev.ready || true }))
                  } catch {
                    // ignore localStorage issues
                  }
                }}
                onMouseEnter={() => prefetchThread(`/chat/${thread.id}`)}
                onTouchStart={() => prefetchThread(`/chat/${thread.id}`)}
              >
                <span className={styles.icon}>💬</span>
                <div className={styles.info}>
                  <span className={styles.title}>{thread.title}</span>
                  <span className={styles.meta}>
                    {ownerNames[thread.owner_id] ?? 'Unknown'} •{' '}
                    {new Date(thread.created_at).toLocaleDateString('en-AU', {
                      day: 'numeric',
                      month: 'short',
                    })}
                  </span>
                </div>
                {isUnread && <span className={styles.unreadDot} aria-label="Unread messages" title="Unread messages" />}
                {thread.is_shared && <span className={styles.shared}>Shared</span>}
              </Link>
              {archivedMode && (thread.owner_id === profile.userId || profile.role === 'admin') && (
                <button
                  type="button"
                  className={styles.archiveActionBtn}
                  disabled={unarchivingId === thread.id}
                  onClick={async () => {
                    setUnarchivingId(thread.id)
                    await unarchiveThread(thread.id)
                    setUnarchivingId(null)
                    window.location.reload()
                  }}
                >
                  {unarchivingId === thread.id ? '...' : 'Restore'}
                </button>
              )}
            </div>
          )
        })
      )}
    </div>
  )
}
