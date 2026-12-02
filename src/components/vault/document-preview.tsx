'use client'

import { useState, useEffect, useRef } from 'react'
import { getDocumentUrl, type DocumentRow } from '@/app/(app)/vault/actions'
import styles from './document-preview.module.css'

type DocumentPreviewProps = {
  document: DocumentRow
  ownerName?: string
  onClose: () => void
  onPrev?: () => void
  onNext?: () => void
  positionLabel?: string
}

export function DocumentPreview({ document, ownerName, onClose, onPrev, onNext, positionLabel }: DocumentPreviewProps) {
  const [url, setUrl] = useState<string | null>(null)
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null)
  const [textPreview, setTextPreview] = useState<string | null>(null)
  const [docxPreview, setDocxPreview] = useState<string | null>(null)
  const [previewNote, setPreviewNote] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const touchStartXRef = useRef<number | null>(null)

  const lowerFileName = document.file_name.toLowerCase()
  const isImage = document.mime_type.startsWith('image/')
  const isPdf = document.mime_type === 'application/pdf'
  const isDocx =
    document.mime_type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    lowerFileName.endsWith('.docx')
  const isPlainText =
    !isDocx &&
    (document.mime_type.startsWith('text/') ||
      lowerFileName.endsWith('.txt') ||
      lowerFileName.endsWith('.md') ||
      lowerFileName.endsWith('.csv'))

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoading(true)
      setUrl(null)
      setDownloadUrl(null)
      setTextPreview(null)
      setDocxPreview(null)
      setPreviewNote(null)

      // Documents are named by id; the server decides whether this member may see them.
      const [viewUrl, attachmentUrl] = await Promise.all([
        isImage || isPdf ? getDocumentUrl(document.id) : Promise.resolve(null),
        getDocumentUrl(document.id, { download: true }),
      ])
      if (cancelled) return
      setUrl(viewUrl)
      setDownloadUrl(attachmentUrl)

      if (isPlainText || isDocx) {
        try {
          const res = await fetch(
            `/api/vault/document?id=${encodeURIComponent(document.id)}&preview=${isDocx ? 'docx' : 'text'}`,
            { cache: 'no-store' }
          )
          const body = (await res.json().catch(() => null)) as
            | { kind?: string; text?: string; html?: string; truncated?: boolean; error?: string }
            | null
          if (cancelled) return
          if (res.ok && body?.kind === 'text') {
            setTextPreview(body.text ?? '')
            if (body.truncated) setPreviewNote('Preview shows the beginning of the file. Download it to read the rest.')
          } else if (res.ok && body?.kind === 'docx') {
            setDocxPreview(wrapDocxHtml(body.html ?? ''))
          } else {
            setPreviewNote(body?.error || 'Preview unavailable.')
          }
        } catch {
          if (!cancelled) setPreviewNote('Preview unavailable.')
        }
      }
      if (!cancelled) setLoading(false)
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [document.id, isDocx, isImage, isPdf, isPlainText])

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'ArrowLeft' && onPrev) {
        e.preventDefault()
        onPrev()
      }
      if (e.key === 'ArrowRight' && onNext) {
        e.preventDefault()
        onNext()
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onPrev, onNext, onClose])

  const swipeHandlers = {
    onTouchStart: (e: React.TouchEvent) => {
      touchStartXRef.current = e.changedTouches[0]?.clientX ?? null
    },
    onTouchEnd: (e: React.TouchEvent) => {
      const startX = touchStartXRef.current
      const endX = e.changedTouches[0]?.clientX ?? null
      touchStartXRef.current = null
      if (startX == null || endX == null) return
      const dx = endX - startX
      if (Math.abs(dx) < 40) return
      if (dx < 0) onNext?.()
      else onPrev?.()
    },
  }

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.panel} onClick={(e) => e.stopPropagation()}>
        <div className={styles.header}>
          <div className={styles.headerInfo}>
            <h2 className={styles.fileName}>{document.file_name}</h2>
            <span className={styles.meta}>
              {formatFileSize(document.size)} · {document.mime_type}{ownerName ? ` · By ${ownerName}` : ''}
            </span>
          </div>
          <div className={styles.headerActions}>
            {positionLabel && <span className={styles.positionLabel}>{positionLabel}</span>}
            {downloadUrl && (
              <a
                href={downloadUrl}
                download={document.file_name}
                className={styles.downloadButton}
                target="_blank"
                rel="noopener noreferrer"
              >
                Download
              </a>
            )}
            <button className={styles.closeButton} onClick={onClose}>
              &times;
            </button>
          </div>
        </div>

        <div className={styles.previewArea}>
          {(onPrev || onNext) && (
            <>
              {onPrev && (
                <button
                  type="button"
                  className={`${styles.navButton} ${styles.navButtonPrev}`}
                  onClick={onPrev}
                  aria-label="Previous file"
                >
                  ‹
                </button>
              )}
              {onNext && (
                <button
                  type="button"
                  className={`${styles.navButton} ${styles.navButtonNext}`}
                  onClick={onNext}
                  aria-label="Next file"
                >
                  ›
                </button>
              )}
            </>
          )}
          {loading ? (
            <p className={styles.loadingText}>Loading preview...</p>
          ) : textPreview !== null ? (
            <div className={styles.previewTextWrap} {...swipeHandlers}>
              {previewNote && <p className={styles.previewNote}>{previewNote}</p>}
              <pre className={styles.previewText}>{textPreview}</pre>
            </div>
          ) : docxPreview !== null ? (
            /* sandbox="" gives the converted markup no scripts, no forms and no same-origin access */
            <iframe
              srcDoc={docxPreview}
              className={styles.previewPdf}
              title={document.file_name}
              sandbox=""
              {...swipeHandlers}
            />
          ) : (isPlainText || isDocx) ? (
            <div className={styles.noPreview}>
              <span className={styles.noPreviewIcon}>{getFileIcon(document.mime_type)}</span>
              <p>{previewNote || 'Preview unavailable.'}</p>
              {downloadUrl && (
                <a href={downloadUrl} download={document.file_name} className={styles.downloadLink} target="_blank" rel="noopener noreferrer">
                  Download to view
                </a>
              )}
            </div>
          ) : !url && (isImage || isPdf) ? (
            <p className={styles.loadingText}>Failed to load preview</p>
          ) : isImage && url ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={url}
              alt={document.file_name}
              className={styles.previewImage}
              onTouchStart={(e) => {
                touchStartXRef.current = e.changedTouches[0]?.clientX ?? null
              }}
              onTouchEnd={(e) => {
                const startX = touchStartXRef.current
                const endX = e.changedTouches[0]?.clientX ?? null
                touchStartXRef.current = null
                if (startX == null || endX == null) return
                const dx = endX - startX
                if (Math.abs(dx) < 40) return
                if (dx < 0) onNext?.()
                else onPrev?.()
              }}
            />
          ) : isPdf && url ? (
            <iframe
              src={url}
              className={styles.previewPdf}
              title={document.file_name}
              onTouchStart={(e) => {
                touchStartXRef.current = e.changedTouches[0]?.clientX ?? null
              }}
              onTouchEnd={(e) => {
                const startX = touchStartXRef.current
                const endX = e.changedTouches[0]?.clientX ?? null
                touchStartXRef.current = null
                if (startX == null || endX == null) return
                const dx = endX - startX
                if (Math.abs(dx) < 40) return
                if (dx < 0) onNext?.()
                else onPrev?.()
              }}
            />
          ) : (
            <div className={styles.noPreview}>
              <span className={styles.noPreviewIcon}>{getFileIcon(document.mime_type)}</span>
              <p>No preview available for this file type.</p>
              {downloadUrl && (
                <a
                  href={downloadUrl}
                  download={document.file_name}
                  className={styles.downloadLink}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Download to view
                </a>
              )}
            </div>
          )}
        </div>

        {document.tags.length > 0 && (
          <div className={styles.tags}>
            {document.tags.map((tag) => (
              <span key={tag} className={styles.tag}>{tag}</span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

/** Wrap mammoth's HTML fragment in a minimal page for the sandboxed preview frame. */
function wrapDocxHtml(fragment: string): string {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; padding: 24px; font-family: ui-sans-serif, system-ui, sans-serif; line-height: 1.6; }
  img { max-width: 100%; height: auto; }
  table { border-collapse: collapse; width: 100%; }
  td, th { border: 1px solid rgba(128,128,128,0.4); padding: 8px; }
</style></head><body>${fragment || '<p>No preview content found.</p>'}</body></html>`
}

export function getFileIcon(mimeType: string): string {
  if (mimeType.startsWith('image/')) return '🖼️'
  if (mimeType === 'application/pdf') return '📕'
  if (mimeType.includes('spreadsheet') || mimeType.includes('excel')) return '📊'
  if (mimeType.includes('presentation') || mimeType.includes('powerpoint')) return '📽️'
  if (mimeType.includes('document') || mimeType.includes('word')) return '📄'
  if (mimeType.includes('zip') || mimeType.includes('archive')) return '📦'
  if (mimeType.startsWith('video/')) return '🎬'
  if (mimeType.startsWith('audio/')) return '🎵'
  if (mimeType.startsWith('text/')) return '📝'
  return '📎'
}

export function formatFileSize(bytes: number): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`
}
