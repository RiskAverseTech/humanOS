'use client'

import { useState } from 'react'
import styles from './notes-help-modal.module.css'

export function NotesHelpModal() {
  const [open, setOpen] = useState(false)

  return (
    <>
      <button type="button" className={styles.helpButton} onClick={() => setOpen(true)}>
        Info / FAQ
      </button>

      {open && (
        <div className={styles.overlay} onClick={() => setOpen(false)}>
          <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
            <div className={styles.header}>
              <h2 className={styles.title}>Notes Guide</h2>
              <button type="button" className={styles.closeButton} onClick={() => setOpen(false)} aria-label="Close">
                ×
              </button>
            </div>

            <div className={styles.content}>
              <section>
                <h3>What is this?</h3>
                <p>
                  This notes system now supports Obsidian-style linking and metadata so your notes can connect like a
                  knowledge graph.
                </p>
              </section>

              <section>
                <h3>How do I link notes?</h3>
                <p>
                  Type <code>[[Note Title]]</code> in a note body. On a note page, you can see:
                </p>
                <ul>
                  <li><strong>Linked Notes</strong>: notes this note points to</li>
                  <li><strong>Backlinks</strong>: notes that point to this note</li>
                </ul>
              </section>

              <section>
                <h3>What metadata can I set?</h3>
                <p>Each note supports:</p>
                <ul>
                  <li><strong>Topic</strong></li>
                  <li><strong>Status</strong></li>
                  <li><strong>People</strong> (comma-separated)</li>
                  <li><strong>Date</strong></li>
                  <li><strong>Tags</strong> (normal tags)</li>
                </ul>
              </section>

              <section>
                <h3>How do filters work?</h3>
                <p>
                  Use the left sidebar to filter by topic/status/people and use the date fields in the notes list search
                  bar for date range filtering.
                </p>
              </section>

              <section>
                <h3>Will this break old notes?</h3>
                <p>No. Existing notes stay intact. New metadata is stored safely alongside existing tags.</p>
              </section>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
