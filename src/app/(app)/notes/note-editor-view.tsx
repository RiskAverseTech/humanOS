'use client'

import Link from 'next/link'
import { useState, useCallback, useRef, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { TiptapEditor } from '@/components/editor/tiptap-editor'
import { useProfile } from '@/components/providers/profile-provider'
import { updateNote, deleteNote, createNote, type NoteRelationRow, type NoteRow } from './actions'
import { extractMetadataFromTags, isReservedTag } from './metadata'
import styles from './note-editor-view.module.css'

type NoteEditorViewProps = {
  note?: NoteRow | null
  isNew?: boolean
  initialFolder?: string
  linkedNotes?: NoteRelationRow[]
  backlinks?: NoteRelationRow[]
  relationOwnerNames?: Record<string, string>
}

export function NoteEditorView({
  note,
  isNew,
  initialFolder,
  linkedNotes = [],
  backlinks = [],
  relationOwnerNames = {},
}: NoteEditorViewProps) {
  const router = useRouter()
  const profile = useProfile()
  const [title, setTitle] = useState(note?.title ?? '')
  const [content, setContent] = useState(note?.content ?? '')
  const [isShared, setIsShared] = useState(note?.is_shared ?? true)

  const initialMetadata = extractMetadataFromTags(note?.tags ?? [])
  const [tags, setTags] = useState((note?.tags ?? []).filter((tag) => !isReservedTag(tag)).join(', '))
  const [topic, setTopic] = useState(initialMetadata.topic)
  const [status, setStatus] = useState(initialMetadata.status)
  const [people, setPeople] = useState(initialMetadata.people.join(', '))
  const [eventDate, setEventDate] = useState(initialMetadata.date)

  const [folderPath, setFolderPath] = useState(note?.folder_path ?? initialFolder ?? '')
  const [saving, setSaving] = useState(false)
  const [lastSaved, setLastSaved] = useState<Date | null>(null)
  const [noteId, setNoteId] = useState(note?.id ?? null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    setTitle(note?.title ?? '')
    setContent(note?.content ?? '')
    setIsShared(note?.is_shared ?? true)
    const metadata = extractMetadataFromTags(note?.tags ?? [])
    setTags((note?.tags ?? []).filter((tag) => !isReservedTag(tag)).join(', '))
    setTopic(metadata.topic)
    setStatus(metadata.status)
    setPeople(metadata.people.join(', '))
    setEventDate(metadata.date)
    setFolderPath(note?.folder_path ?? initialFolder ?? '')
    setNoteId(note?.id ?? null)
  }, [note?.id, note?.title, note?.content, note?.is_shared, note?.folder_path, note?.tags, initialFolder])

  const autoSave = useCallback(
    async (updatedContent: string) => {
      if (!noteId) return

      if (saveTimer.current) clearTimeout(saveTimer.current)
      saveTimer.current = setTimeout(async () => {
        setSaving(true)
        await updateNote(noteId, { content: updatedContent }, { logEvent: false })
        setLastSaved(new Date())
        setSaving(false)
      }, 1500)
    },
    [noteId]
  )

  function handleContentUpdate(html: string) {
    setContent(html)
    autoSave(html)
  }

  async function handleSave() {
    setSaving(true)

    const parsedTags = tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)

    const parsedPeople = people
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)

    if (isNew && !noteId) {
      const newId = await createNote({
        title: title || 'Untitled',
        content,
        folder_path: folderPath || null,
        is_shared: isShared,
        tags: parsedTags,
        topic,
        status,
        people: parsedPeople,
        date: eventDate,
      })

      if (newId) {
        setNoteId(newId)
        setLastSaved(new Date())
        router.replace(`/notes/${newId}`)
      }
    } else if (noteId) {
      await updateNote(noteId, {
        title: title || 'Untitled',
        content,
        folder_path: folderPath || null,
        is_shared: isShared,
        tags: parsedTags,
        topic,
        status,
        people: parsedPeople,
        date: eventDate,
      })
      setLastSaved(new Date())
    }

    setSaving(false)
  }

  async function handleDelete() {
    if (!noteId) return
    if (!confirm('Delete this note? This cannot be undone.')) return

    await deleteNote(noteId)
    router.push('/notes')
  }

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault()
        void handleSave()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handleSave])

  return (
    <div className={styles.container}>
      <div className={styles.titleBar}>
        <button className={styles.backButton} onClick={() => router.push('/notes')}>
          &larr; Notes
        </button>
        <div className={styles.titleActions}>
          <span className={styles.saveStatus}>{saving ? 'Saving...' : lastSaved ? `Saved ${lastSaved.toLocaleTimeString()}` : ''}</span>
          <button className={styles.saveButton} onClick={() => void handleSave()} disabled={saving}>
            {isNew && !noteId ? 'Create' : 'Save'}
          </button>
          {noteId && (!note || note.owner_id === profile.userId) && (
            <button className={styles.deleteButton} onClick={() => void handleDelete()}>
              Delete
            </button>
          )}
        </div>
      </div>

      <input
        type="text"
        className={styles.titleInput}
        placeholder="Note title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => void handleSave()}
      />

      <div className={styles.metaBar}>
        <div className={styles.metaField}>
          <label className={styles.metaLabel}>Folder</label>
          <input type="text" className={styles.metaInput} placeholder="e.g. Projects" value={folderPath} onChange={(e) => setFolderPath(e.target.value)} />
        </div>
        <div className={styles.metaField}>
          <label className={styles.metaLabel}>Tags</label>
          <input type="text" className={styles.metaInput} placeholder="comma-separated" value={tags} onChange={(e) => setTags(e.target.value)} />
        </div>
        <div className={styles.metaField}>
          <label className={styles.metaLabel}>Topic</label>
          <input type="text" className={styles.metaInput} placeholder="e.g. School" value={topic} onChange={(e) => setTopic(e.target.value)} />
        </div>
        <div className={styles.metaField}>
          <label className={styles.metaLabel}>Status</label>
          <input type="text" className={styles.metaInput} placeholder="e.g. Active" value={status} onChange={(e) => setStatus(e.target.value)} />
        </div>
        <div className={styles.metaField}>
          <label className={styles.metaLabel}>People</label>
          <input type="text" className={styles.metaInput} placeholder="comma-separated" value={people} onChange={(e) => setPeople(e.target.value)} />
        </div>
        <div className={styles.metaField}>
          <label className={styles.metaLabel}>Date</label>
          <input type="date" className={styles.metaInput} value={eventDate} onChange={(e) => setEventDate(e.target.value)} />
        </div>
        <div className={styles.metaField}>
          <label className={styles.sharedToggle}>
            <input type="checkbox" checked={isShared} onChange={(e) => setIsShared(e.target.checked)} />
            <span>Share with members</span>
          </label>
        </div>
      </div>

      <p className={styles.wikiHint}>Link notes with <code>[[Note Title]]</code> in the editor.</p>

      <TiptapEditor content={content} onUpdate={handleContentUpdate} />

      {!isNew && noteId && (
        <div className={styles.relationsWrap}>
          <section className={styles.relationCard}>
            <h3 className={styles.relationTitle}>Linked Notes</h3>
            {linkedNotes.length === 0 ? (
              <p className={styles.relationEmpty}>No linked notes yet.</p>
            ) : (
              <ul className={styles.relationList}>
                {linkedNotes.map((item) => (
                  <li key={item.id}>
                    <Link href={`/notes/${item.id}`} className={styles.relationLink}>
                      {item.title}
                    </Link>
                    <span className={styles.relationMeta}>By {relationOwnerNames[item.owner_id] ?? 'Unknown'}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className={styles.relationCard}>
            <h3 className={styles.relationTitle}>Backlinks</h3>
            {backlinks.length === 0 ? (
              <p className={styles.relationEmpty}>No backlinks yet.</p>
            ) : (
              <ul className={styles.relationList}>
                {backlinks.map((item) => (
                  <li key={item.id}>
                    <Link href={`/notes/${item.id}`} className={styles.relationLink}>
                      {item.title}
                    </Link>
                    <span className={styles.relationMeta}>By {relationOwnerNames[item.owner_id] ?? 'Unknown'}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
