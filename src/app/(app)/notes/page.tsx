import Link from 'next/link'
import { getProfileNamesByUserIds } from '@/lib/supabase/profile'
import { getNotes, getNoteFolders, getNotePeople, getNoteStatuses, getNoteTags, getNoteTopics } from './actions'
import { NotesList } from './notes-list'
import { NotesHelpModal } from './notes-help-modal'
import { NotesSidebar } from './notes-sidebar'
import styles from './notes.module.css'

type Props = {
  searchParams: Promise<{
    folder?: string
    tag?: string
    q?: string
    topic?: string
    status?: string
    person?: string
    from?: string
    to?: string
  }>
}

export default async function NotesPage({ searchParams }: Props) {
  const params = await searchParams
  const [notes, folders, tags, topics, statuses, people] = await Promise.all([
    getNotes({
      folder: params.folder || null,
      tag: params.tag || null,
      search: params.q || null,
      topic: params.topic || null,
      status: params.status || null,
      person: params.person || null,
      dateFrom: params.from || null,
      dateTo: params.to || null,
    }),
    getNoteFolders(),
    getNoteTags(),
    getNoteTopics(),
    getNoteStatuses(),
    getNotePeople(),
  ])
  const ownerNames = await getProfileNamesByUserIds(notes.map((note) => note.owner_id))

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <h1 className={styles.title}>Notes</h1>
        <div className={styles.headerActions}>
          <NotesHelpModal />
          <Link href="/notes/new" className={styles.newButton}>
            + New Note
          </Link>
        </div>
      </div>

      <div className={styles.layout}>
        <NotesSidebar
          folders={folders}
          tags={tags}
          topics={topics}
          statuses={statuses}
          people={people}
          activeFolder={params.folder}
          activeTag={params.tag}
          activeTopic={params.topic}
          activeStatus={params.status}
          activePerson={params.person}
        />
        <NotesList
          notes={notes}
          ownerNames={ownerNames}
          searchQuery={params.q}
          filters={{
            folder: params.folder,
            tag: params.tag,
            topic: params.topic,
            status: params.status,
            person: params.person,
            from: params.from,
            to: params.to,
          }}
        />
      </div>
    </div>
  )
}
