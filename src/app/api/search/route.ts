import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { buildRateLimitHeaders, checkRateLimit, getClientIp } from '@/lib/security/rate-limit'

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

const MAX_QUERY_LENGTH = 120
const PER_SECTION_LIMIT = 8

function normalizeQuery(value: string | null) {
  return (value ?? '').replace(/[,()]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY_LENGTH)
}

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`)
}

function makeSnippet(text: string | null | undefined, query: string, fallback = '') {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim()
  if (!clean) return fallback
  const lower = clean.toLowerCase()
  const needle = query.toLowerCase()
  const index = lower.indexOf(needle)
  if (index < 0) return clean.length > 180 ? `${clean.slice(0, 180)}...` : clean
  const start = Math.max(0, index - 70)
  const end = Math.min(clean.length, index + needle.length + 110)
  return `${start > 0 ? '...' : ''}${clean.slice(start, end)}${end < clean.length ? '...' : ''}`
}

function sortResults(results: SearchResult[]) {
  return results.sort((a, b) => {
    const aTime = a.date ? new Date(a.date).getTime() : 0
    const bTime = b.date ? new Date(b.date).getTime() : 0
    return bTime - aTime
  })
}

export async function GET(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rl = checkRateLimit({
    key: `global-search:${user.id}:${getClientIp(request)}`,
    limit: 45,
    windowMs: 60_000,
  })
  if (!rl.ok) {
    return NextResponse.json({ error: 'Too many searches. Please slow down.' }, { status: 429, headers: buildRateLimitHeaders(rl) })
  }

  const url = new URL(request.url)
  const q = normalizeQuery(url.searchParams.get('q'))
  if (q.length < 2) {
    return NextResponse.json({ query: q, results: [] }, { headers: buildRateLimitHeaders(rl) })
  }

  const like = `%${escapeLike(q)}%`
  const results: SearchResult[] = []

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle()
  const isAdmin = profile?.role === 'admin'

  const [
    humanMessages,
    humanChannels,
    aiMessages,
    aiThreads,
    notes,
    documents,
    todoCards,
    todoItems,
    generatedImages,
    memes,
    archiveMessages,
    archiveChannels,
  ] = await Promise.all([
    supabase
      .from('human_chat_messages')
      .select('id, channel_id, content, image_storage_path, created_at')
      .or(`content.ilike.${like}`)
      .order('created_at', { ascending: false })
      .limit(PER_SECTION_LIMIT),
    supabase
      .from('human_chat_channels')
      .select('id, name')
      .order('updated_at', { ascending: false })
      .limit(250),
    supabase
      .from('chat_messages')
      .select('id, thread_id, role, content, image_storage_path, created_at')
      .or(`content.ilike.${like}`)
      .order('created_at', { ascending: false })
      .limit(PER_SECTION_LIMIT),
    supabase
      .from('chat_threads')
      .select('id, title')
      .order('created_at', { ascending: false })
      .limit(250),
    supabase
      .from('notes')
      .select('id, title, content, folder_path, tags, updated_at')
      .or(`title.ilike.${like},content.ilike.${like},folder_path.ilike.${like}`)
      .order('updated_at', { ascending: false })
      .limit(PER_SECTION_LIMIT),
    supabase
      .from('documents')
      .select('id, file_name, folder_path, tags, mime_type, created_at')
      .or(`file_name.ilike.${like},folder_path.ilike.${like},mime_type.ilike.${like}`)
      .order('created_at', { ascending: false })
      .limit(PER_SECTION_LIMIT),
    supabase
      .from('todo_cards')
      .select('id, title, updated_at')
      .or(`title.ilike.${like}`)
      .order('updated_at', { ascending: false })
      .limit(PER_SECTION_LIMIT),
    supabase
      .from('todo_items')
      .select('id, card_id, text, is_done, created_at')
      .or(`text.ilike.${like}`)
      .order('created_at', { ascending: false })
      .limit(PER_SECTION_LIMIT),
    supabase
      .from('generated_images')
      .select('id, prompt, model, created_at')
      .or(`prompt.ilike.${like},model.ilike.${like}`)
      .order('created_at', { ascending: false })
      .limit(PER_SECTION_LIMIT),
    supabase
      .from('meme_images')
      .select('id, note, original_filename, created_at')
      .or(`note.ilike.${like},original_filename.ilike.${like}`)
      .order('created_at', { ascending: false })
      .limit(PER_SECTION_LIMIT),
    isAdmin
      ? supabase
          .from('archive_messages')
          .select('id, channel_id, author_name, content, message_created_at')
          .or(`content.ilike.${like},author_name.ilike.${like}`)
          .order('message_created_at', { ascending: false })
          .limit(PER_SECTION_LIMIT)
      : Promise.resolve({ data: [], error: null }),
    isAdmin
      ? supabase
          .from('archive_channels')
          .select('id, name')
          .limit(250)
      : Promise.resolve({ data: [], error: null }),
  ])

  const channelNameById = new Map((humanChannels.data ?? []).map((row) => [row.id, row.name]))
  const threadTitleById = new Map((aiThreads.data ?? []).map((row) => [row.id, row.title]))
  const todoTitleById = new Map((todoCards.data ?? []).map((row) => [row.id, row.title]))
  const archiveChannelNameById = new Map(((archiveChannels.data ?? []) as Array<{ id: string; name: string }>).map((row) => [row.id, row.name]))

  for (const row of (humanChannels.data ?? []).filter((channel) => channel.name.toLowerCase().includes(q.toLowerCase())).slice(0, 3)) {
    results.push({
      id: `human-channel-${row.id}`,
      type: 'human_chat',
      section: 'Human Chat',
      title: `#${row.name}`,
      snippet: 'Human chat channel',
      href: `/channels/${row.id}`,
      date: null,
      meta: 'Channel',
    })
  }

  for (const row of humanMessages.data ?? []) {
    const channelName = channelNameById.get(row.channel_id) ?? 'Human Chat'
    results.push({
      id: `human-${row.id}`,
      type: 'human_chat',
      section: 'Human Chat',
      title: `#${channelName}`,
      snippet: makeSnippet(row.content, q, row.image_storage_path ? 'Image message' : 'Message'),
      href: `/channels/${row.channel_id}?m=${row.id}`,
      date: row.created_at,
      meta: row.image_storage_path ? 'Image message' : null,
    })
  }

  for (const row of (aiThreads.data ?? []).filter((thread) => thread.title.toLowerCase().includes(q.toLowerCase())).slice(0, 3)) {
    results.push({
      id: `ai-thread-${row.id}`,
      type: 'ai_chat',
      section: 'AI Chat',
      title: row.title || 'AI Chat',
      snippet: 'AI chat thread',
      href: `/chat/${row.id}`,
      date: null,
      meta: 'Thread',
    })
  }

  for (const row of aiMessages.data ?? []) {
    const threadTitle = threadTitleById.get(row.thread_id) ?? 'AI Chat'
    results.push({
      id: `ai-${row.id}`,
      type: 'ai_chat',
      section: 'AI Chat',
      title: threadTitle,
      snippet: makeSnippet(row.content, q, row.image_storage_path ? 'Image message' : 'Message'),
      href: `/chat/${row.thread_id}?m=${row.id}`,
      date: row.created_at,
      meta: row.role === 'assistant' ? 'Assistant' : 'User',
    })
  }

  for (const row of notes.data ?? []) {
    const tags = Array.isArray(row.tags) && row.tags.length > 0 ? `Tags: ${row.tags.join(', ')}` : null
    results.push({
      id: `note-${row.id}`,
      type: 'note',
      section: 'Notes',
      title: row.title || 'Untitled note',
      snippet: makeSnippet(row.content, q, row.folder_path ?? tags ?? 'Note'),
      href: `/notes/${row.id}`,
      date: row.updated_at,
      meta: row.folder_path ?? tags,
    })
  }

  for (const row of documents.data ?? []) {
    const tags = Array.isArray(row.tags) && row.tags.length > 0 ? `Tags: ${row.tags.join(', ')}` : null
    const params = new URLSearchParams()
    params.set('q', row.file_name)
    results.push({
      id: `vault-${row.id}`,
      type: 'vault',
      section: 'Vault',
      title: row.file_name,
      snippet: row.folder_path || tags || row.mime_type || 'Document',
      href: `/vault?${params.toString()}`,
      date: row.created_at ?? null,
      meta: row.folder_path || row.mime_type,
    })
  }

  for (const row of todoCards.data ?? []) {
    results.push({
      id: `todo-card-${row.id}`,
      type: 'todo',
      section: 'To Dos',
      title: row.title || 'To Do List',
      snippet: 'To-do list',
      href: '/todos',
      date: row.updated_at,
    })
  }

  for (const row of todoItems.data ?? []) {
    results.push({
      id: `todo-item-${row.id}`,
      type: 'todo',
      section: 'To Dos',
      title: todoTitleById.get(row.card_id) ?? 'To Do Item',
      snippet: makeSnippet(row.text, q),
      href: '/todos',
      date: row.created_at,
      meta: row.is_done ? 'Done' : 'Open',
    })
  }

  for (const row of generatedImages.data ?? []) {
    results.push({
      id: `image-${row.id}`,
      type: 'media',
      section: 'Media',
      title: row.prompt.slice(0, 80) || 'Generated image',
      snippet: makeSnippet(row.prompt, q, row.model),
      href: '/images',
      date: row.created_at,
      meta: row.model,
    })
  }

  for (const row of memes.data ?? []) {
    const title = row.note || row.original_filename || 'Meme'
    results.push({
      id: `meme-${row.id}`,
      type: 'media',
      section: 'Media',
      title,
      snippet: makeSnippet(row.note || row.original_filename, q, 'Meme'),
      href: '/images?tab=memes',
      date: row.created_at,
      meta: 'Meme',
    })
  }

  for (const row of (archiveMessages.data ?? []) as Array<{
    id: string
    channel_id: string
    author_name: string
    content: string
    message_created_at: string
  }>) {
    results.push({
      id: `archive-${row.id}`,
      type: 'archive',
      section: 'Archives',
      title: `#${archiveChannelNameById.get(row.channel_id) ?? 'Archive'}`,
      snippet: makeSnippet(row.content, q, row.author_name),
      href: `/archives/${row.channel_id}`,
      date: row.message_created_at,
      meta: row.author_name,
    })
  }

  return NextResponse.json(
    {
      query: q,
      results: sortResults(results).slice(0, 50),
      total: results.length,
    },
    { headers: buildRateLimitHeaders(rl) }
  )
}
