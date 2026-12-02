'use client'

import { useEffect, useMemo, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useProfile } from '@/components/providers/profile-provider'
import { ThreadList } from '@/components/chat/thread-list'
import { getAvailableModels, getDefaultModelId } from '@/lib/ai/prompts'
import { createThread, type ThreadRow } from './actions'
import styles from './chat-layout.module.css'

type ChatLayoutProps = {
  threads: ThreadRow[]
  archivedThreads?: ThreadRow[]
  threadOwnerNames: Record<string, string>
  latestMessageAtByThreadId?: Record<string, string>
  rightSidebar?: React.ReactNode
  children: React.ReactNode
}

export function ChatLayout({
  threads,
  archivedThreads = [],
  threadOwnerNames,
  latestMessageAtByThreadId,
  rightSidebar,
  children,
}: ChatLayoutProps) {
  const router = useRouter()
  const pathname = usePathname()
  const profile = useProfile()
  const models = getAvailableModels(profile.role, profile)
  const [selectedModel, setSelectedModel] = useState(getDefaultModelId(profile.role, profile))
  const [mobilePanel, setMobilePanel] = useState<'threads' | 'members' | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const pinnedThreads = useMemo(() => threads.filter((t) => !!t.pinned_at && !t.archived_at), [threads])
  const regularThreads = useMemo(() => threads.filter((t) => !t.pinned_at && !t.archived_at), [threads])
  const activeThreadTitle = useMemo(() => {
    const match = pathname.match(/^\/chat\/([0-9a-f-]{36})$/i)
    const id = match?.[1]
    if (!id) return 'AI Chat'
    return [...threads, ...archivedThreads].find((t) => t.id === id)?.title ?? 'AI Chat'
  }, [pathname, threads, archivedThreads])

  useEffect(() => {
    setMobilePanel(null)
  }, [pathname])

  async function handleNewChat() {
    const threadId = await createThread({
      model: selectedModel,
    })
    if (threadId) {
      router.push(`/chat/${threadId}`)
    }
  }

  return (
    <div className={`${styles.container} ${rightSidebar ? styles.containerWithRight : ''}`} data-full-width="human-chat">
      <div className={styles.mobileTopBar}>
        <button
          type="button"
          className={styles.mobileTopBtn}
          onClick={() => setMobilePanel('threads')}
          title="Open AI chats"
          aria-label="Open AI chats"
        >
          ←
        </button>
        <div className={styles.mobileTopTitle} title={activeThreadTitle}>
          💬 {activeThreadTitle}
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
            onClick={() => setMobilePanel(null)}
            aria-label="Close panel"
          />
          <aside className={styles.mobilePanel}>
            <div className={styles.mobilePanelHeader}>
              <strong>{mobilePanel === 'threads' ? 'AI Chats' : 'In This Chat'}</strong>
              <button type="button" className={styles.mobilePanelClose} onClick={() => setMobilePanel(null)}>
                &times;
              </button>
            </div>
            <div className={styles.mobilePanelBody}>
              {mobilePanel === 'threads' ? (
                <>
                  <div className={styles.sidebarHeader}>
                    <h2 className={styles.sidebarTitle}>Chats</h2>
                    <button className={styles.newButton} onClick={handleNewChat}>
                      + New
                    </button>
                  </div>
                  <div className={styles.modelPicker}>
                    <label className={styles.modelLabel}>New chat model:</label>
                    <select
                      className={styles.modelSelect}
                      value={selectedModel}
                      onChange={(e) => setSelectedModel(e.target.value)}
                    >
                      {models.map((m) => (
                        <option key={`mobile-${m.id}`} value={m.id}>
                          {m.label} — {m.description}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div onClick={() => !showArchived && setMobilePanel(null)} className={styles.listBody}>
                    {showArchived ? (
                      <ThreadList
                        threads={archivedThreads}
                        archivedMode
                        ownerNames={threadOwnerNames}
                        latestMessageAtByThreadId={latestMessageAtByThreadId}
                      />
                    ) : (
                      <div className={styles.threadSections}>
                        {pinnedThreads.length > 0 && (
                          <>
                            <div className={styles.sectionDivider}>Pinned</div>
                            <ThreadList
                              threads={pinnedThreads}
                              hideEmpty
                              ownerNames={threadOwnerNames}
                              latestMessageAtByThreadId={latestMessageAtByThreadId}
                            />
                          </>
                        )}
                        {regularThreads.length > 0 && pinnedThreads.length > 0 && (
                          <div className={styles.sectionDivider}>Chats</div>
                        )}
                        <ThreadList
                          threads={regularThreads}
                          hideEmpty={pinnedThreads.length > 0}
                          ownerNames={threadOwnerNames}
                          latestMessageAtByThreadId={latestMessageAtByThreadId}
                        />
                      </div>
                    )}
                    <div className={styles.archiveFooter}>
                      <button type="button" className={styles.archiveToggleBtn} onClick={() => setShowArchived((v) => !v)}>
                        {showArchived ? 'Back to Active Chats' : `Archived Chats (${archivedThreads.length})`}
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                rightSidebar
              )}
            </div>
          </aside>
        </>
      )}

      <aside className={styles.sidebar}>
        <div className={styles.sidebarHeader}>
          <h2 className={styles.sidebarTitle}>Chats</h2>
          <button className={styles.newButton} onClick={handleNewChat}>
            + New
          </button>
        </div>

        {/* Model selector */}
        <div className={styles.modelPicker}>
          <label className={styles.modelLabel}>New chat model:</label>
          <select
            className={styles.modelSelect}
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} — {m.description}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.listBody}>
          {showArchived ? (
            <ThreadList
              threads={archivedThreads}
              archivedMode
              ownerNames={threadOwnerNames}
              latestMessageAtByThreadId={latestMessageAtByThreadId}
            />
          ) : (
            <div className={styles.threadSections}>
              {pinnedThreads.length > 0 && (
                <>
                  <div className={styles.sectionDivider}>Pinned</div>
                  <ThreadList
                    threads={pinnedThreads}
                    hideEmpty
                    ownerNames={threadOwnerNames}
                    latestMessageAtByThreadId={latestMessageAtByThreadId}
                  />
                </>
              )}
              {regularThreads.length > 0 && pinnedThreads.length > 0 && (
                <div className={styles.sectionDivider}>Chats</div>
              )}
              <ThreadList
                threads={regularThreads}
                hideEmpty={pinnedThreads.length > 0}
                ownerNames={threadOwnerNames}
                latestMessageAtByThreadId={latestMessageAtByThreadId}
              />
            </div>
          )}
        </div>
        <div className={styles.archiveFooter}>
          <button type="button" className={styles.archiveToggleBtn} onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? 'Back to Active Chats' : `Archived Chats (${archivedThreads.length})`}
          </button>
        </div>
      </aside>

      <div className={styles.main}>
        {children}
      </div>
      {rightSidebar && <aside className={styles.rightSidebar}>{rightSidebar}</aside>}
    </div>
  )
}
