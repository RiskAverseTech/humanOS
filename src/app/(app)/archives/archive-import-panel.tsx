'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import styles from './archives.module.css'

type ImportSummary = {
  sourceName: string
  spaces: number
  channels: number
  messages: number
  attachments: number
  dryRun: boolean
}

type ImportJob = {
  id: string
  status: 'queued' | 'running' | 'completed' | 'failed'
  dry_run: boolean
  summary: ImportSummary | Record<string, never> | null
  error_text: string | null
  source_id: string | null
}

type ImportResponse = {
  ok?: boolean
  jobId?: string | null
  sourceId?: string | null
  summary?: ImportSummary
  error?: string
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Ask what became of one import job, by the id this browser gave it. */
async function fetchJob(jobId: string): Promise<ImportJob | null> {
  try {
    const res = await fetch(`/api/archives/import-status?jobId=${encodeURIComponent(jobId)}`, { cache: 'no-store' })
    if (!res.ok) return null
    const body = (await res.json()) as { job?: ImportJob | null }
    return body.job ?? null
  } catch {
    return null
  }
}

export function ArchiveImportPanel() {
  const router = useRouter()
  const [isPending, setIsPending] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [summary, setSummary] = useState<ImportSummary | null>(null)

  function showFinished(dryRun: boolean, result: ImportSummary | null) {
    setSummary(result)
    setMessage(dryRun ? 'Dry run completed. No data was written.' : 'Import completed. Source saved and ready to view.')
    router.refresh()
  }

  async function run(formData: FormData) {
    setError(null)
    setMessage(null)
    setSummary(null)
    setIsPending(true)

    // The job id is chosen here so the job can be looked up even if the upload request is cut off.
    const jobId = crypto.randomUUID()
    formData.set('jobId', jobId)
    const dryRun = formData.get('mode') !== 'import'

    try {
      let body: ImportResponse | null = null
      let reachedServer = false
      try {
        const res = await fetch('/api/archives/import', { method: 'POST', body: formData })
        reachedServer = true
        body = (await res.json().catch(() => null)) as ImportResponse | null
      } catch {
        reachedServer = false
      }

      if (body?.ok) {
        showFinished(dryRun, body.summary ?? null)
        return
      }

      // A definite answer from the server that is not about this job (validation, permissions).
      if (reachedServer && body?.error && !body.jobId) {
        setError(body.error)
        return
      }

      // No clear answer: the request failed or timed out. Report what the job record says, and
      // only that. If there is no record of this job, say so instead of assuming it worked.
      setMessage('Checking what happened to this import...')
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const job = await fetchJob(jobId)
        if (job?.status === 'completed') {
          const result = job.summary && 'sourceName' in job.summary ? (job.summary as ImportSummary) : null
          showFinished(job.dry_run, result)
          return
        }
        if (job?.status === 'failed') {
          setMessage(null)
          setError(job.error_text || 'Import failed.')
          router.refresh()
          return
        }
        if (!job && attempt >= 2) break
        await wait(3000)
      }
      setMessage(null)
      setError(
        body?.error ||
          'The import did not finish and left no completed job. Nothing is reported as imported; check Recent Import Jobs and try again.'
      )
      router.refresh()
    } finally {
      setIsPending(false)
    }
  }

  return (
    <section className={styles.card}>
      <h2 className={styles.cardTitle}>Archive Import</h2>
      <p className={styles.cardSubtitle}>
        Phase 1 supports DiscordChatExporter JSON payloads. Upload a .json export (recommended), then dry-run before import.
      </p>
      <form
        className={styles.importForm}
        onSubmit={(event) => {
          event.preventDefault()
          const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
          const formData = new FormData(event.currentTarget)
          formData.set('mode', submitter?.value === 'import' ? 'import' : 'dry_run')
          void run(formData)
        }}
      >
        <input type="hidden" name="provider" value="discord_chat_exporter" />
        <label className={styles.field}>
          <span>Source name</span>
          <input
            className={styles.input}
            name="sourceName"
            placeholder="Example: My Server - General (Jan 2022 to Dec 2024)"
            required
          />
        </label>
        <label className={styles.field}>
          <span>Original filename (optional)</span>
          <input className={styles.input} name="inputFilename" placeholder="general-2022-2024.json" />
        </label>
        <label className={styles.field}>
          <span>Discord export file (.json)</span>
          <input className={styles.input} name="jsonFile" type="file" accept=".json,application/json" />
        </label>
        <label className={styles.field}>
          <span>Or paste JSON (optional fallback)</span>
          <textarea
            className={styles.textarea}
            name="jsonPayload"
            rows={8}
            placeholder='Paste the DiscordChatExporter JSON content here'
          />
        </label>
        <div className={styles.actions}>
          <button type="submit" name="mode" value="dry_run" className={styles.secondaryBtn} disabled={isPending}>
            {isPending ? 'Running...' : 'Dry Run'}
          </button>
          <button type="submit" name="mode" value="import" className={styles.primaryBtn} disabled={isPending}>
            {isPending ? 'Importing...' : 'Import'}
          </button>
        </div>
      </form>
      {error && <p className={styles.errorText}>{error}</p>}
      {message && <p className={styles.okText}>{message}</p>}
      {summary && (
        <div className={styles.summary}>
          <div><strong>Source:</strong> {summary.sourceName}</div>
          <div><strong>Spaces:</strong> {summary.spaces}</div>
          <div><strong>Channels:</strong> {summary.channels}</div>
          <div><strong>Messages:</strong> {summary.messages}</div>
          <div><strong>Attachments:</strong> {summary.attachments}</div>
          <div><strong>Mode:</strong> {summary.dryRun ? 'Dry run' : 'Imported'}</div>
        </div>
      )}
    </section>
  )
}
