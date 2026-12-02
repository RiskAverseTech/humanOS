import { notFound } from 'next/navigation'
import { getProfileNamesByUserIds } from '@/lib/supabase/profile'
import { getNote, getNoteRelations } from '../actions'
import { NoteEditorView } from '../note-editor-view'

type Props = {
  params: Promise<{ id: string }>
}

export default async function NoteEditorPage({ params }: Props) {
  const { id } = await params
  const [note, relations] = await Promise.all([getNote(id), getNoteRelations(id)])

  if (!note) {
    notFound()
  }

  const ownerIds = Array.from(new Set([...relations.linked.map((n) => n.owner_id), ...relations.backlinks.map((n) => n.owner_id)]))
  const ownerNames = await getProfileNamesByUserIds(ownerIds)

  return <NoteEditorView note={note} linkedNotes={relations.linked} backlinks={relations.backlinks} relationOwnerNames={ownerNames} />
}
