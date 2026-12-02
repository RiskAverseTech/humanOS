'use client'

import { useState } from 'react'
import styles from './archives.module.css'

type ModelOption = { id: string; label: string }

type Props = {
  channelId: string
  channelName: string
  models: ModelOption[]
}

type Answer = { question: string; answer: string; usedMessages: number; modelLabel: string }

/** Ask a question about this archived channel. Nothing leaves the server until Ask is pressed. */
export function ArchiveAiPanel({ channelId, channelName, models }: Props) {
  const [question, setQuestion] = useState('')
  const [modelId, setModelId] = useState(models[0]?.id ?? '')
  const [contextWindow, setContextWindow] = useState(80)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [answers, setAnswers] = useState<Answer[]>([])

  if (models.length === 0) return null

  async function ask(event: React.FormEvent) {
    event.preventDefault()
    const trimmed = question.trim()
    if (!trimmed || pending) return
    setPending(true)
    setError(null)
    try {
      const res = await fetch('/api/archives/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channelId, question: trimmed, contextWindow, modelId }),
      })
      const body = (await res.json().catch(() => null)) as
        | { answer?: string; usedMessages?: number; model?: string; error?: string }
        | null
      if (!res.ok || !body?.answer) {
        setError(body?.error || 'Archive AI request failed.')
        return
      }
      const modelLabel = models.find((option) => option.id === body.model)?.label ?? body.model ?? ''
      setAnswers((previous) => [
        { question: trimmed, answer: body.answer ?? '', usedMessages: body.usedMessages ?? 0, modelLabel },
        ...previous,
      ])
      setQuestion('')
    } catch {
      setError('Archive AI request failed.')
    } finally {
      setPending(false)
    }
  }

  return (
    <section className={styles.card}>
      <h2 className={styles.cardTitle}>Ask about #{channelName}</h2>
      <p className={styles.cardSubtitle}>
        Sends the most recent messages of this channel, with your question, to the model you pick. Answers cite line
        numbers from that selection and can be wrong; check them against the messages below.
      </p>
      <form onSubmit={ask} className={styles.importForm}>
        <label className={styles.field}>
          <span>Question</span>
          <textarea
            className={styles.textarea}
            rows={3}
            value={question}
            maxLength={2000}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="What did people decide about the launch date?"
          />
        </label>
        <div className={styles.aiControls}>
          <label className={styles.field}>
            <span>Model</span>
            <select className={styles.input} value={modelId} onChange={(event) => setModelId(event.target.value)}>
              {models.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span>Messages to send</span>
            <select
              className={styles.input}
              value={contextWindow}
              onChange={(event) => setContextWindow(Number(event.target.value))}
            >
              {[40, 80, 160, 400].map((size) => (
                <option key={size} value={size}>
                  Last {size}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className={styles.actions}>
          <button type="submit" className={styles.primaryBtn} disabled={pending || !question.trim()}>
            {pending ? 'Asking...' : 'Ask'}
          </button>
        </div>
      </form>
      {error && <p className={styles.errorText}>{error}</p>}
      {answers.map((entry, index) => (
        <div key={`${index}-${entry.question}`} className={styles.aiAnswer}>
          <div className={styles.aiQuestion}>{entry.question}</div>
          <div className={styles.aiAnswerText}>{entry.answer}</div>
          <div className={styles.itemMeta}>
            {entry.modelLabel} • based on the last {entry.usedMessages} messages
          </div>
        </div>
      ))}
    </section>
  )
}
