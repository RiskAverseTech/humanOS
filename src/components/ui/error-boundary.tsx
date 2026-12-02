'use client'

import { useEffect, useRef } from 'react'
import styles from './error-boundary.module.css'

type ErrorDisplayProps = {
  error: Error & { digest?: string }
  reset: () => void
  title?: string
  reportContext?: string
}

export function ErrorDisplay({
  error,
  reset,
  title = 'Something went wrong',
  reportContext,
}: ErrorDisplayProps) {
  const reportedRef = useRef(false)

  useEffect(() => {
    if (!reportContext || reportedRef.current) return
    reportedRef.current = true

    const payload = {
      context: reportContext,
      message: error?.message ?? null,
      digest: error?.digest ?? null,
      stack: typeof error?.stack === 'string' ? error.stack : null,
      url: typeof window !== 'undefined' ? window.location.href : null,
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : null,
      viewport:
        typeof window !== 'undefined'
          ? { width: window.innerWidth, height: window.innerHeight }
          : null,
    }

    void fetch('/api/client-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {
      // Ignore reporting failures; the fallback UI still needs to work.
    })
  }, [error, reportContext])

  function handleRetry() {
    try {
      reset()
    } catch {
      // ignore and fall through to full reload
    }
    window.setTimeout(() => {
      window.location.reload()
    }, 150)
  }

  return (
    <div className={styles.container}>
      <span className={styles.icon}>😕</span>
      <h2 className={styles.title}>{title}</h2>
      <p className={styles.message}>
        An unexpected error occurred. You can try again or head back to the dashboard.
      </p>
      <div className={styles.actions}>
        <button className={styles.retryBtn} onClick={handleRetry}>
          Try again
        </button>
        <a href="/dashboard" className={styles.homeLink}>
          Back to Home
        </a>
      </div>
      {process.env.NODE_ENV === 'development' && error.message && (
        <pre className={styles.details}>{error.message}</pre>
      )}
    </div>
  )
}
