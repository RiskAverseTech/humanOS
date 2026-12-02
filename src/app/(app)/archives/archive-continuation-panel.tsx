'use client'

import { FormEvent, useEffect, useState } from 'react'
import styles from './archives.module.css'

type ContinuationPost = {
  id: string
  archive_channel_id: string
  author_id: string | null
  author_name: string
  content: string
  link_url: string | null
  image_url: string | null
  image_storage_path: string | null
  created_at: string
}

type LinkPreview = {
  url: string
  title: string | null
  description: string | null
  image: string | null
  siteName: string | null
}

const URL_REGEX = /(https?:\/\/[^\s]+)/g
const EXACT_URL_REGEX = /^https?:\/\/[^\s]+$/
const URL_SUFFIX_TRIM_REGEX = /[),.!?]+$/
const previewCache = new Map<string, LinkPreview | null>()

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

function LinkPreviewCards({ urls }: { urls: string[] }) {
  const [rows, setRows] = useState<LinkPreview[]>([])

  useEffect(() => {
    let cancelled = false
    async function load() {
      const found: LinkPreview[] = []
      const needs: string[] = []

      for (const url of urls.slice(0, 3)) {
        if (previewCache.has(url)) {
          const cached = previewCache.get(url)
          if (cached) found.push(cached)
        } else {
          needs.push(url)
        }
      }

      if (needs.length > 0) {
        const fetched = await Promise.all(
          needs.map(async (url) => {
            try {
              const params = new URLSearchParams({ url })
              const res = await fetch(`/api/archives/link-preview?${params.toString()}`, {
                method: 'GET',
                cache: 'no-store',
              })
              if (!res.ok) {
                previewCache.set(url, null)
                return null
              }
              const row = (await res.json()) as LinkPreview
              if (!row?.title && !row?.description && !row?.image) {
                previewCache.set(url, null)
                return null
              }
              previewCache.set(url, row)
              return row
            } catch {
              previewCache.set(url, null)
              return null
            }
          })
        )

        for (const row of fetched) {
          if (row) found.push(row)
        }
      }

      if (!cancelled) setRows(found)
    }

    if (urls.length > 0) {
      void load()
    } else {
      setRows([])
    }

    return () => {
      cancelled = true
    }
  }, [urls])

  if (rows.length === 0) return null

  return (
    <div className={styles.previewList}>
      {rows.map((preview) => (
        <a key={preview.url} href={preview.url} target="_blank" rel="noreferrer" className={styles.previewCard}>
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

export function ArchiveContinuationPanel({ channelId }: { channelId: string }) {
  const [enabled, setEnabled] = useState(false)
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [content, setContent] = useState('')
  const [linkUrl, setLinkUrl] = useState('')
  const [imageUrl, setImageUrl] = useState('')
  const [imageStoragePath, setImageStoragePath] = useState<string | null>(null)
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null)
  const [uploadingImage, setUploadingImage] = useState(false)
  const [posts, setPosts] = useState<ContinuationPost[]>([])

  async function loadPosts() {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/archives/channels/${encodeURIComponent(channelId)}/continuation`, {
        method: 'GET',
        cache: 'no-store',
      })
      const payload = (await res.json().catch(() => ({}))) as { posts?: ContinuationPost[]; error?: string }
      if (!res.ok) throw new Error(payload.error || `Failed to load (${res.status})`)
      setPosts(Array.isArray(payload.posts) ? payload.posts : [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load HumanOS continuation posts')
    } finally {
      setLoading(false)
    }
  }

  async function toggleEnabled() {
    const next = !enabled
    setEnabled(next)
    if (next && posts.length === 0) {
      await loadPosts()
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const res = await fetch(`/api/archives/channels/${encodeURIComponent(channelId)}/continuation`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content, linkUrl, imageUrl, imageStoragePath }),
      })
      const payload = (await res.json().catch(() => ({}))) as { post?: ContinuationPost; error?: string }
      if (!res.ok || !payload.post) throw new Error(payload.error || `Failed to post (${res.status})`)
      setPosts((prev) => [...prev, payload.post!])
      setContent('')
      setLinkUrl('')
      setImageUrl('')
      setImageStoragePath(null)
      setImagePreviewUrl(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish post')
    } finally {
      setSubmitting(false)
    }
  }

  async function uploadImageFile(file: File) {
    setUploadingImage(true)
    setError(null)
    try {
      const form = new FormData()
      form.set('image', file)
      const res = await fetch(`/api/archives/channels/${encodeURIComponent(channelId)}/continuation-image`, {
        method: 'POST',
        body: form,
      })
      const payload = (await res.json().catch(() => ({}))) as { storagePath?: string; previewUrl?: string; error?: string }
      if (!res.ok || !payload.storagePath || !payload.previewUrl) {
        throw new Error(payload.error || `Upload failed (${res.status})`)
      }
      setImageStoragePath(payload.storagePath)
      setImagePreviewUrl(payload.previewUrl)
      setImageUrl('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not upload image')
    } finally {
      setUploadingImage(false)
    }
  }

  return (
    <section className={styles.card}>
      <h2 className={styles.cardTitle}>Continue In HumanOS</h2>
      <p className={styles.cardSubtitle}>
        Keep this archive as history and optionally continue posting new HumanOS updates below.
      </p>

      <div className={styles.actions}>
        <button type="button" className={styles.primaryBtn} onClick={() => void toggleEnabled()}>
          {enabled ? 'Hide Composer' : 'Continue Writing In HumanOS'}
        </button>
        {enabled ? (
          <button type="button" className={styles.secondaryBtn} onClick={() => void loadPosts()} disabled={loading}>
            {loading ? 'Refreshing...' : 'Refresh Posts'}
          </button>
        ) : null}
      </div>

      {enabled ? (
        <form className={styles.importForm} onSubmit={(event) => void onSubmit(event)}>
          <label className={styles.field}>
            <span>Post text (optional)</span>
            <textarea
              className={styles.textarea}
              rows={4}
              value={content}
              onChange={(event) => setContent(event.target.value)}
              onPaste={(event) => {
                const items = Array.from(event.clipboardData?.items || [])
                const imageItem = items.find((item) => item.type.startsWith('image/'))
                const file = imageItem?.getAsFile() || null
                if (file) {
                  event.preventDefault()
                  void uploadImageFile(file)
                }
              }}
              placeholder="Write your new HumanOS continuation post"
            />
          </label>
          <label className={styles.field}>
            <span>Link URL (optional)</span>
            <input
              className={styles.input}
              value={linkUrl}
              onChange={(event) => setLinkUrl(event.target.value)}
              placeholder="https://x.com/... or any supported social link"
            />
          </label>
          <label className={styles.field}>
            <span>Image URL (optional)</span>
            <input
              className={styles.input}
              value={imageUrl}
              onChange={(event) => setImageUrl(event.target.value)}
              disabled={!!imageStoragePath}
              placeholder="https://.../image.jpg"
            />
          </label>
          <label className={styles.field}>
            <span>Paste image into text box, or upload image file</span>
            <input
              className={styles.input}
              type="file"
              accept="image/*"
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void uploadImageFile(file)
              }}
            />
          </label>
          {uploadingImage ? <p className={styles.itemMeta}>Uploading image...</p> : null}
          {imagePreviewUrl ? (
            <div className={styles.previewList}>
              <a href={imagePreviewUrl} target="_blank" rel="noreferrer" className={styles.previewCard}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={imagePreviewUrl} alt="Upload preview" className={styles.previewImage} />
                <div className={styles.previewText}>
                  <div className={styles.previewSite}>Uploaded image</div>
                  <div className={styles.previewTitle}>Ready to post</div>
                </div>
              </a>
            </div>
          ) : null}
          <div className={styles.actions}>
            <button type="submit" className={styles.primaryBtn} disabled={submitting}>
              {submitting ? 'Posting...' : 'Post To HumanOS'}
            </button>
            {(imageStoragePath || imagePreviewUrl) ? (
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => {
                  setImageStoragePath(null)
                  setImagePreviewUrl(null)
                }}
              >
                Remove Uploaded Image
              </button>
            ) : null}
          </div>
        </form>
      ) : null}

      {error ? <p className={styles.errorText}>{error}</p> : null}

      <div className={styles.timeline}>
        {posts.length === 0 ? (
          <p className={styles.empty}>No continuation posts yet.</p>
        ) : posts.map((post) => {
          const urls = Array.from(new Set([...(post.link_url ? [post.link_url] : []), ...extractUrls(post.content)]))
          return (
            <article key={post.id} className={styles.message}>
              <div className={styles.messageHeader}>
                <strong>{post.author_name}</strong>
                <span>{new Date(post.created_at).toLocaleString('en-US')}</span>
              </div>
              {post.content ? <p className={styles.messageBody}>{renderMessageContent(post.content)}</p> : null}
              {post.image_url ? (
                <a href={post.image_url} target="_blank" rel="noreferrer" className={styles.previewCard}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={post.image_url} alt="Shared" className={styles.previewImage} />
                </a>
              ) : null}
              <LinkPreviewCards urls={urls} />
            </article>
          )
        })}
      </div>
    </section>
  )
}
