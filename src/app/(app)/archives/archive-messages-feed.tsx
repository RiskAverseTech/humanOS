'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import styles from './archives.module.css'

type Attachment = {
  id: string
  kind: string
  file_name: string | null
  remote_url: string | null
  mime_type: string | null
}

type ArchiveMessage = {
  id: string
  author_name: string
  content: string
  message_created_at: string
  attachments: Attachment[]
}

type LinkPreview = {
  url: string
  title: string | null
  description: string | null
  image: string | null
  siteName: string | null
}

type ArchiveMessagesFeedProps = {
  channelId: string
  order: 'asc' | 'desc'
  initialMessages: ArchiveMessage[]
  pageSize: number
  totalMessages: number
}

const URL_REGEX = /(https?:\/\/[^\s]+)/g
const EXACT_URL_REGEX = /^https?:\/\/[^\s]+$/
const URL_SUFFIX_TRIM_REGEX = /[),.!?]+$/
const linkPreviewCache = new Map<string, LinkPreview | null>()

function normalizeUrl(raw: string) {
  return raw.trim().replace(URL_SUFFIX_TRIM_REGEX, '')
}

function extractUrls(content: string) {
  const parts = content.split(URL_REGEX)
  const urls: string[] = []
  for (const part of parts) {
    if (EXACT_URL_REGEX.test(part)) {
      const normalized = normalizeUrl(part)
      if (normalized) urls.push(normalized)
    }
  }
  return Array.from(new Set(urls))
}

function renderMessageContent(content: string) {
  const parts = content.split(URL_REGEX)

  return parts.map((part, index) => {
    if (EXACT_URL_REGEX.test(part)) {
      const href = normalizeUrl(part)
      return (
        <a key={`${part}-${index}`} href={href} target="_blank" rel="noreferrer" className={styles.channelLink}>
          {href}
        </a>
      )
    }
    return <span key={`text-${index}`}>{part}</span>
  })
}

function MessageLinkPreviews({ urls }: { urls: string[] }) {
  const [previews, setPreviews] = useState<LinkPreview[]>([])

  useEffect(() => {
    let cancelled = false
    async function load() {
      const previewRows: LinkPreview[] = []
      const toFetch: string[] = []

      for (const url of urls.slice(0, 3)) {
        if (linkPreviewCache.has(url)) {
          const cached = linkPreviewCache.get(url)
          if (cached) previewRows.push(cached)
        } else {
          toFetch.push(url)
        }
      }

      if (toFetch.length > 0) {
        const results = await Promise.all(
          toFetch.map(async (url) => {
            try {
              const params = new URLSearchParams({ url })
              const res = await fetch(`/api/archives/link-preview?${params.toString()}`, {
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
        for (const row of results) {
          if (row) previewRows.push(row)
        }
      }

      if (!cancelled) {
        setPreviews(previewRows)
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
    <div className={styles.previewList}>
      {previews.map((preview) => (
        <a
          key={preview.url}
          href={preview.url}
          target="_blank"
          rel="noreferrer"
          className={styles.previewCard}
        >
          {preview.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview.image} alt="" className={styles.previewLinkImage} />
          ) : null}
          <div className={styles.previewText}>
            <div className={styles.previewSite}>{preview.siteName || 'Link preview'}</div>
            <div className={styles.previewTitle}>{preview.title || preview.url}</div>
            {preview.description ? <div className={styles.previewDescription}>{preview.description}</div> : null}
          </div>
        </a>
      ))}
    </div>
  )
}

export function ArchiveMessagesFeed({ channelId, order, initialMessages, pageSize, totalMessages }: ArchiveMessagesFeedProps) {
  const [messages, setMessages] = useState<ArchiveMessage[]>(initialMessages)
  const [offset, setOffset] = useState(initialMessages.length)
  const [searchInput, setSearchInput] = useState('')
  const [appliedQuery, setAppliedQuery] = useState('')
  const [totalAvailable, setTotalAvailable] = useState(totalMessages)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sentinelRef = useRef<HTMLDivElement | null>(null)

  const hasMore = offset < totalAvailable

  useEffect(() => {
    setMessages(initialMessages)
    setOffset(initialMessages.length)
    setSearchInput('')
    setAppliedQuery('')
    setTotalAvailable(totalMessages)
    setError(null)
  }, [initialMessages, totalMessages])

  const fetchChunk = useCallback(async (nextOffset: number, replace: boolean, query: string) => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({
        order,
        offset: String(nextOffset),
        limit: String(pageSize),
      })
      if (query) params.set('q', query)
      const response = await fetch(`/api/archives/channels/${encodeURIComponent(channelId)}/messages?${params.toString()}`, {
        method: 'GET',
        cache: 'no-store',
      })
      if (!response.ok) {
        throw new Error(`Failed to load more messages (${response.status})`)
      }

      const payload = (await response.json()) as { messages: ArchiveMessage[]; total?: number }
      const next = Array.isArray(payload.messages) ? payload.messages : []
      setMessages((prev) => (replace ? next : [...prev, ...next]))
      setOffset(replace ? next.length : nextOffset + next.length)
      setTotalAvailable(typeof payload.total === 'number' ? payload.total : (replace ? next.length : totalAvailable))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load more messages')
    } finally {
      setLoading(false)
    }
  }, [channelId, order, pageSize, totalAvailable])

  const loadMore = useCallback(async () => {
    if (loading || !hasMore) return
    await fetchChunk(offset, false, appliedQuery)
  }, [appliedQuery, fetchChunk, hasMore, loading, offset])

  async function runSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (loading) return
    const nextQuery = searchInput.trim()
    setAppliedQuery(nextQuery)
    await fetchChunk(0, true, nextQuery)
  }

  function clearSearch() {
    if (loading) return
    setSearchInput('')
    setAppliedQuery('')
    setMessages(initialMessages)
    setOffset(initialMessages.length)
    setTotalAvailable(totalMessages)
    setError(null)
  }

  useEffect(() => {
    const node = sentinelRef.current
    if (!node || !hasMore) return

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (entry?.isIntersecting) {
          void loadMore()
        }
      },
      { rootMargin: '300px 0px' }
    )

    observer.observe(node)
    return () => observer.disconnect()
  }, [hasMore, loadMore])

  const progressText = useMemo(() => {
    if (appliedQuery) return `${messages.length} of ${totalAvailable} matching messages`
    return `${messages.length} of ${totalAvailable} loaded`
  }, [appliedQuery, messages.length, totalAvailable])

  if (messages.length === 0) {
    return (
      <>
        <form className={styles.searchForm} onSubmit={(event) => void runSearch(event)}>
          <input
            className={styles.input}
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Search messages (multiple words allowed)"
          />
          <button type="submit" className={styles.orderToggleBtn} disabled={loading}>
            Search
          </button>
          {appliedQuery ? (
            <button type="button" className={styles.orderToggleBtn} onClick={clearSearch} disabled={loading}>
              Clear
            </button>
          ) : null}
        </form>
        <p className={styles.empty}>
          {appliedQuery ? 'No messages found for that search.' : 'No messages imported for this channel yet.'}
        </p>
      </>
    )
  }

  return (
    <>
      <form className={styles.searchForm} onSubmit={(event) => void runSearch(event)}>
        <input
          className={styles.input}
          type="search"
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          placeholder="Search messages (multiple words allowed)"
        />
        <button type="submit" className={styles.orderToggleBtn} disabled={loading}>
          Search
        </button>
        {appliedQuery ? (
          <button type="button" className={styles.orderToggleBtn} onClick={clearSearch} disabled={loading}>
            Clear
          </button>
        ) : null}
      </form>
      <p className={styles.itemMeta}>{progressText}</p>
      <div className={styles.timeline}>
        {messages.map((msg) => (
          <article key={msg.id} className={styles.message}>
            <div className={styles.messageHeader}>
              <strong>{msg.author_name}</strong>
              <span>{new Date(msg.message_created_at).toLocaleString('en-US')}</span>
            </div>
            {msg.content ? (
              <>
                <p className={styles.messageBody}>{renderMessageContent(msg.content)}</p>
                <MessageLinkPreviews urls={extractUrls(msg.content)} />
              </>
            ) : <p className={styles.messageBodyMuted}>[No text]</p>}
            {msg.attachments.length > 0 && (
              <ul className={styles.attachmentList}>
                {msg.attachments.map((attachment) => (
                  <li key={attachment.id}>
                    {attachment.kind.toUpperCase()} • {attachment.file_name || 'attachment'}
                    {attachment.remote_url ? (
                      <>
                        {' '}•{' '}
                        <Link href={attachment.remote_url} target="_blank" rel="noreferrer" className={styles.channelLink}>
                          original URL
                        </Link>
                      </>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </article>
        ))}
      </div>

      {error && <p className={styles.errorText}>{error}</p>}
      {loading && <p className={styles.itemMeta}>Loading more messages...</p>}
      {!loading && hasMore && (
        <button type="button" className={styles.orderToggleBtn} onClick={() => void loadMore()}>
          Load More
        </button>
      )}
      <div ref={sentinelRef} className={styles.feedSentinel} aria-hidden="true" />
    </>
  )
}
