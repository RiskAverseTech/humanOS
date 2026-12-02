'use client'

import Link from 'next/link'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import styles from './search.module.css'

type SearchResult = {
  id: string
  type: 'human_chat' | 'ai_chat' | 'note' | 'vault' | 'todo' | 'media' | 'archive'
  section: string
  title: string
  snippet: string
  href: string
  date: string | null
  meta?: string | null
}

const SECTION_ORDER = ['All', 'Human Chat', 'AI Chat', 'Notes', 'Vault', 'To Dos', 'Media', 'Archives'] as const

const SECTION_ICON: Record<string, string> = {
  'Human Chat': '🗨️',
  'AI Chat': '💬',
  Notes: '📝',
  Vault: '📁',
  'To Dos': '📌',
  Media: '🎨',
  Archives: '🗃️',
}

function formatDate(value: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('en-AU', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function SearchClient({ initialQuery }: { initialQuery: string }) {
  const [query, setQuery] = useState(initialQuery)
  const [submittedQuery, setSubmittedQuery] = useState(initialQuery.trim())
  const [results, setResults] = useState<SearchResult[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [section, setSection] = useState<(typeof SECTION_ORDER)[number]>('All')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    const q = submittedQuery.trim()
    if (q.length < 2) {
      setResults([])
      setError('')
      setLoading(false)
      return
    }

    const controller = new AbortController()
    setLoading(true)
    setError('')
    const params = new URLSearchParams({ q })
    window.history.replaceState(null, '', `/search?${params.toString()}`)

    const timer = window.setTimeout(() => {
      fetch(`/api/search?${params.toString()}`, {
        cache: 'no-store',
        signal: controller.signal,
      })
        .then(async (res) => {
          if (!res.ok) {
            const body = await res.json().catch(() => ({})) as { error?: string }
            throw new Error(body.error || 'Search failed')
          }
          return res.json() as Promise<{ results?: SearchResult[] }>
        })
        .then((data) => {
          setResults(data.results ?? [])
        })
        .catch((err) => {
          if (controller.signal.aborted) return
          setError(err instanceof Error ? err.message : 'Search failed')
          setResults([])
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false)
        })
    }, 120)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [submittedQuery])

  const counts = useMemo(() => {
    const next = new Map<string, number>()
    next.set('All', results.length)
    for (const result of results) {
      next.set(result.section, (next.get(result.section) ?? 0) + 1)
    }
    return next
  }, [results])

  const visibleResults = useMemo(() => {
    if (section === 'All') return results
    return results.filter((result) => result.section === section)
  }, [results, section])

  function submitSearch(e?: FormEvent) {
    e?.preventDefault()
    setSubmittedQuery(query.trim())
  }

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <p className={styles.eyebrow}>Global Search</p>
        <h1 className={styles.title}>Find anything in HumanOS</h1>
        <p className={styles.subtitle}>
          Search chats, notes, files, to-dos, media, and archives from one place.
        </p>
      </header>

      <form className={styles.searchBar} onSubmit={submitSearch}>
        <span className={styles.searchIcon}>⌕</span>
        <input
          ref={inputRef}
          className={styles.searchInput}
          value={query}
          onChange={(e) => {
            const value = e.target.value
            setQuery(value)
            window.clearTimeout(Number(inputRef.current?.dataset.timer || 0))
            const timer = window.setTimeout(() => setSubmittedQuery(value.trim()), 280)
            if (inputRef.current) inputRef.current.dataset.timer = String(timer)
          }}
          placeholder="Search human chat, AI chats, notes, files, archives..."
          aria-label="Search HumanOS"
        />
        <button type="submit" className={styles.searchButton}>Search</button>
      </form>

      {submittedQuery.length >= 2 && (
        <div className={styles.filters} aria-label="Search result filters">
          {SECTION_ORDER.filter((name) => name === 'All' || (counts.get(name) ?? 0) > 0).map((name) => (
            <button
              key={name}
              type="button"
              className={`${styles.filterChip} ${section === name ? styles.filterChipActive : ''}`}
              onClick={() => setSection(name)}
            >
              <span>{name}</span>
              <strong>{counts.get(name) ?? 0}</strong>
            </button>
          ))}
        </div>
      )}

      <section className={styles.resultsPanel}>
        {submittedQuery.length < 2 ? (
          <div className={styles.emptyState}>
            <span className={styles.emptyIcon}>⌕</span>
            <p>Type at least two characters to search across HumanOS.</p>
          </div>
        ) : loading ? (
          <div className={styles.emptyState}>
            <span className={styles.spinner} />
            <p>Searching...</p>
          </div>
        ) : error ? (
          <div className={styles.emptyState}>
            <span className={styles.emptyIcon}>!</span>
            <p>{error}</p>
          </div>
        ) : visibleResults.length === 0 ? (
          <div className={styles.emptyState}>
            <span className={styles.emptyIcon}>0</span>
            <p>No results for “{submittedQuery}”.</p>
          </div>
        ) : (
          <div className={styles.resultsList}>
            {visibleResults.map((result) => (
              <Link key={result.id} href={result.href} className={styles.resultCard}>
                <div className={styles.resultIcon}>{SECTION_ICON[result.section] ?? '⌕'}</div>
                <div className={styles.resultBody}>
                  <div className={styles.resultTopline}>
                    <span className={styles.resultSection}>{result.section}</span>
                    {result.meta && <span className={styles.resultMeta}>{result.meta}</span>}
                    {result.date && <time className={styles.resultDate}>{formatDate(result.date)}</time>}
                  </div>
                  <h2 className={styles.resultTitle}>{result.title}</h2>
                  <p className={styles.resultSnippet}>{result.snippet}</p>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
