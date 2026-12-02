'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { logActivityEvent } from '@/lib/activity/events'
import {
  buildTagsWithMetadata,
  extractMetadataFromTags,
  extractWikiLinksFromHtml,
  isReservedTag,
  normalizeLinkToken,
} from './metadata'

export type NoteRow = {
  id: string
  owner_id: string
  title: string
  content: string | null
  is_shared: boolean
  tags: string[]
  folder_path: string | null
  created_at: string
  updated_at: string
}

export type NoteFilters = {
  folder?: string | null
  tag?: string | null
  search?: string | null
  topic?: string | null
  status?: string | null
  person?: string | null
  dateFrom?: string | null
  dateTo?: string | null
}

export type NoteRelationRow = {
  id: string
  title: string
  owner_id: string
  updated_at: string
}

/** Fetch all notes the current user can see (own + shared) */
export async function getNotes(options?: NoteFilters) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return []

  let query = supabase
    .from('notes')
    .select('id, owner_id, title, content, is_shared, tags, folder_path, created_at, updated_at')
    .order('updated_at', { ascending: false })

  if (options?.folder) {
    query = query.eq('folder_path', options.folder)
  }

  if (options?.tag) {
    query = query.contains('tags', [options.tag])
  }

  if (options?.topic) {
    query = query.contains('tags', [`topic:${options.topic}`])
  }

  if (options?.status) {
    query = query.contains('tags', [`status:${options.status}`])
  }

  if (options?.person) {
    query = query.contains('tags', [`person:${options.person}`])
  }

  if (options?.search) {
    query = query.textSearch('search_vector', options.search, {
      type: 'websearch',
    })
  }

  const { data, error } = await query

  if (error) {
    console.error('Error fetching notes:', error)
    return []
  }

  let notes = (data ?? []) as NoteRow[]
  if (options?.dateFrom || options?.dateTo) {
    const min = options.dateFrom ? new Date(`${options.dateFrom}T00:00:00`) : null
    const max = options.dateTo ? new Date(`${options.dateTo}T23:59:59`) : null
    notes = notes.filter((note) => {
      const metadata = extractMetadataFromTags(note.tags)
      if (!metadata.date) return false
      const value = new Date(`${metadata.date}T12:00:00`)
      if (Number.isNaN(value.getTime())) return false
      if (min && value < min) return false
      if (max && value > max) return false
      return true
    })
  }

  return notes
}

/** Get a single note by ID */
export async function getNote(id: string): Promise<NoteRow | null> {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('notes')
    .select('id, owner_id, title, content, is_shared, tags, folder_path, created_at, updated_at')
    .eq('id', id)
    .single()

  if (error) return null
  return data as NoteRow
}

/** Create a new note, return its ID */
export async function createNote(input: {
  title?: string
  content?: string
  folder_path?: string | null
  is_shared?: boolean
  tags?: string[]
  topic?: string
  status?: string
  people?: string[]
  date?: string
}): Promise<string | null> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null

  const tagsWithMetadata = buildTagsWithMetadata({
    visibleTags: input.tags ?? [],
    topic: input.topic,
    status: input.status,
    people: input.people,
    date: input.date,
  })

  const { data, error } = await supabase
    .from('notes')
    .insert({
      owner_id: user.id,
      title: input.title ?? 'Untitled',
      content: input.content ?? '',
      folder_path: input.folder_path ?? null,
      is_shared: input.is_shared ?? true,
      tags: tagsWithMetadata,
    })
    .select('id')
    .single()

  if (error) {
    console.error('Error creating note:', error)
    return null
  }

  revalidatePath('/notes')
  void logActivityEvent({
    actorUserId: user.id,
    category: 'notes',
    entityType: 'note',
    entityId: data!.id,
    action: 'created',
    title: input.title ?? 'Untitled',
    href: `/notes/${data!.id}`,
  })
  return data!.id
}

/** Update an existing note */
export async function updateNote(
  id: string,
  updates: {
    title?: string
    content?: string
    folder_path?: string | null
    is_shared?: boolean
    tags?: string[]
    topic?: string
    status?: string
    people?: string[]
    date?: string
  },
  options?: {
    logEvent?: boolean
  }
) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  const finalUpdates: Record<string, unknown> = { ...updates }
  if (
    Object.prototype.hasOwnProperty.call(updates, 'tags') ||
    Object.prototype.hasOwnProperty.call(updates, 'topic') ||
    Object.prototype.hasOwnProperty.call(updates, 'status') ||
    Object.prototype.hasOwnProperty.call(updates, 'people') ||
    Object.prototype.hasOwnProperty.call(updates, 'date')
  ) {
    const { data: current } = await supabase
      .from('notes')
      .select('tags')
      .eq('id', id)
      .single()

    const currentMetadata = extractMetadataFromTags(current?.tags ?? [])
    finalUpdates.tags = buildTagsWithMetadata({
      visibleTags: updates.tags ?? (current?.tags ?? []).filter((tag) => !isReservedTag(tag)),
      topic: updates.topic ?? currentMetadata.topic,
      status: updates.status ?? currentMetadata.status,
      people: updates.people ?? currentMetadata.people,
      date: updates.date ?? currentMetadata.date,
    })
    delete finalUpdates.topic
    delete finalUpdates.status
    delete finalUpdates.people
    delete finalUpdates.date
  }

  const { error } = await supabase
    .from('notes')
    .update(finalUpdates)
    .eq('id', id)

  if (error) {
    console.error('Error updating note:', error)
    return { success: false, error: error.message }
  }

  revalidatePath('/notes')
  revalidatePath(`/notes/${id}`)
  if (user && options?.logEvent !== false) {
    void logActivityEvent({
      actorUserId: user.id,
      category: 'notes',
      entityType: 'note',
      entityId: id,
      action: 'updated',
      title: updates.title ?? 'Note updated',
      href: `/notes/${id}`,
    })
  }
  return { success: true }
}

/** Delete a note */
export async function deleteNote(id: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }
  const { data: existing } = await supabase.from('notes').select('title').eq('id', id).maybeSingle()

  const { data: noteOwner } = await supabase
    .from('notes')
    .select('owner_id')
    .eq('id', id)
    .maybeSingle()

  if (!noteOwner) {
    return { success: false, error: 'Note not found' }
  }

  if (noteOwner.owner_id !== user.id) {
    return { success: false, error: 'Only the note owner can delete this note' }
  }

  const { error } = await supabase
    .from('notes')
    .delete()
    .eq('id', id)

  if (error) {
    console.error('Error deleting note:', error)
    return { success: false, error: error.message }
  }

  revalidatePath('/notes')
  if (user) {
    void logActivityEvent({
      actorUserId: user.id,
      category: 'notes',
      entityType: 'note',
      entityId: id,
      action: 'deleted',
      title: existing?.title || 'Deleted note',
      href: '/notes',
    })
  }
  return { success: true }
}

/** Rename a virtual folder by moving all notes with that folder_path */
export async function renameNoteFolder(oldFolder: string, newFolder: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }
  const trimmedOld = oldFolder.trim()
  const trimmedNew = newFolder.trim()
  if (!trimmedOld) return { success: false, error: 'Source folder is required' }
  if (!trimmedNew) return { success: false, error: 'New folder name is required' }

  const { error } = await supabase
    .from('notes')
    .update({ folder_path: trimmedNew })
    .eq('owner_id', user.id)
    .eq('folder_path', trimmedOld)

  if (error) {
    console.error('Error renaming note folder:', error)
    return { success: false, error: error.message }
  }

  revalidatePath('/notes')
  return { success: true }
}

/** Delete a virtual folder by clearing folder_path from notes in that folder */
export async function deleteNoteFolder(folder: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }
  const trimmed = folder.trim()
  if (!trimmed) return { success: false, error: 'Folder is required' }

  const { error } = await supabase
    .from('notes')
    .update({ folder_path: null })
    .eq('owner_id', user.id)
    .eq('folder_path', trimmed)

  if (error) {
    console.error('Error deleting note folder:', error)
    return { success: false, error: error.message }
  }

  revalidatePath('/notes')
  return { success: true }
}

/** Get all unique folders for the current user's notes */
export async function getNoteFolders(): Promise<string[]> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return []

  const { data } = await supabase
    .from('notes')
    .select('folder_path')
    .eq('owner_id', user.id)
    .not('folder_path', 'is', null)

  if (!data) return []

  const folders = Array.from(new Set(data.map((n) => n.folder_path).filter(Boolean))) as string[]
  return folders.sort()
}

/** Get all unique tags across the user's notes */
export async function getNoteTags(): Promise<string[]> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return []

  const { data } = await supabase
    .from('notes')
    .select('tags')
    .eq('owner_id', user.id)

  if (!data) return []

  const allTags = data.flatMap((n) => n.tags ?? []).filter((tag) => !isReservedTag(tag))
  return Array.from(new Set(allTags)).sort()
}

export async function getNoteTopics(): Promise<string[]> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return []
  const { data } = await supabase.from('notes').select('tags')
  if (!data) return []
  const topics = data
    .flatMap((n) => n.tags ?? [])
    .filter((tag) => tag.toLowerCase().startsWith('topic:'))
    .map((tag) => tag.slice(6).trim())
    .filter(Boolean)
  return Array.from(new Set(topics)).sort()
}

export async function getNoteStatuses(): Promise<string[]> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return []
  const { data } = await supabase.from('notes').select('tags')
  if (!data) return []
  const values = data
    .flatMap((n) => n.tags ?? [])
    .filter((tag) => tag.toLowerCase().startsWith('status:'))
    .map((tag) => tag.slice(7).trim())
    .filter(Boolean)
  return Array.from(new Set(values)).sort()
}

export async function getNotePeople(): Promise<string[]> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return []
  const { data } = await supabase.from('notes').select('tags')
  if (!data) return []
  const values = data
    .flatMap((n) => n.tags ?? [])
    .filter((tag) => tag.toLowerCase().startsWith('person:'))
    .map((tag) => tag.slice(7).trim())
    .filter(Boolean)
  return Array.from(new Set(values)).sort()
}

export async function getNoteRelations(noteId: string): Promise<{ linked: NoteRelationRow[]; backlinks: NoteRelationRow[] }> {
  const supabase = await createClient()
  const note = await getNote(noteId)
  if (!note) return { linked: [], backlinks: [] }

  const { data } = await supabase
    .from('notes')
    .select('id, title, owner_id, content, updated_at')

  const notes = (data ?? []) as Array<NoteRelationRow & { content: string | null }>
  const titleById = new Map(notes.map((n) => [n.id, n.title]))
  const idByNormalizedTitle = new Map<string, string>()
  for (const n of notes) idByNormalizedTitle.set(normalizeLinkToken(n.title), n.id)

  const linkedIds = new Set<string>()
  for (const token of extractWikiLinksFromHtml(note.content)) {
    if (titleById.has(token)) {
      linkedIds.add(token)
      continue
    }
    const byTitle = idByNormalizedTitle.get(normalizeLinkToken(token))
    if (byTitle) linkedIds.add(byTitle)
  }

  const targetTokens = new Set([normalizeLinkToken(note.title), normalizeLinkToken(note.id)])
  const backlinks = notes
    .filter((candidate) => candidate.id !== note.id)
    .filter((candidate) => {
      const links = extractWikiLinksFromHtml(candidate.content)
      return links.some((link) => targetTokens.has(normalizeLinkToken(link)))
    })
    .map((candidate) => ({
      id: candidate.id,
      title: candidate.title,
      owner_id: candidate.owner_id,
      updated_at: candidate.updated_at,
    }))

  const linked = notes
    .filter((candidate) => linkedIds.has(candidate.id) && candidate.id !== note.id)
    .map((candidate) => ({
      id: candidate.id,
      title: candidate.title,
      owner_id: candidate.owner_id,
      updated_at: candidate.updated_at,
    }))

  return { linked, backlinks }
}
