'use server'

import { CLAUDE_CHAT_MODEL_ID } from '@/lib/ai/prompts'
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logActivityEvent } from '@/lib/activity/events'

export type ThreadRow = {
  id: string
  owner_id: string
  archived_at?: string | null
  pinned_at?: string | null
  is_shared: boolean
  is_generating: boolean
  generation_started_at: string | null
  title: string
  model: string
  created_at: string
}

export async function getLatestMessageAtByThreadIds(threadIds: string[]): Promise<Record<string, string>> {
  const ids = Array.from(new Set(threadIds.filter(Boolean)))
  if (ids.length === 0) return {}

  const supabase = await createClient()
  const { data, error } = await supabase
    .from('chat_messages')
    .select('thread_id, created_at')
    .in('thread_id', ids)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Error fetching latest thread message timestamps:', error)
    return {}
  }

  const latest: Record<string, string> = {}
  for (const row of data ?? []) {
    if (!latest[row.thread_id]) latest[row.thread_id] = row.created_at
  }
  return latest
}

export type MessageRow = {
  id: string
  thread_id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  image_storage_path: string | null
  image_mime_type: string | null
  sender_id: string | null
  reply_to_message_id: string | null
  created_at: string
}

export type MessageReactionRow = {
  id: string
  message_id: string
  user_id: string
  emoji: string
  created_at: string
}

/** Fetch all chat threads the user can see */
export async function getThreads(options?: { archived?: boolean }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return []

  let query = supabase.from('chat_threads').select('*').order('created_at', { ascending: false })
  query = options?.archived ? query.not('archived_at', 'is', null) : query.is('archived_at', null)
  const { data, error } = await query

  if (error) {
    console.error('Error fetching threads:', error)
    return []
  }

  return (data ?? []) as ThreadRow[]
}

/** Get a single thread */
export async function getThread(id: string): Promise<ThreadRow | null> {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('chat_threads')
    .select('*')
    .eq('id', id)
    .single()

  if (error) return null
  return data as ThreadRow
}

/** Get messages for a thread */
export async function getMessages(threadId: string): Promise<MessageRow[]> {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('chat_messages')
    .select('*')
    .eq('thread_id', threadId)
    .order('created_at', { ascending: true })

  if (error) {
    console.error('Error fetching messages:', error)
    return []
  }

  return (data ?? []) as MessageRow[]
}

export async function getChatMessageReactions(messageIds: string[]): Promise<MessageReactionRow[]> {
  const ids = Array.from(new Set(messageIds.filter(Boolean)))
  if (ids.length === 0) return []
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('chat_message_reactions')
    .select('*')
    .in('message_id', ids)
    .order('created_at', { ascending: true })

  if (error) {
    console.error('Error fetching chat message reactions:', error)
    return []
  }

  return (data ?? []) as MessageReactionRow[]
}

/** Create a new thread */
export async function createThread(input?: {
  title?: string
  model?: string
  is_shared?: boolean
}): Promise<string | null> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null

  const { data, error } = await supabase
    .from('chat_threads')
    .insert({
      owner_id: user.id,
      title: input?.title ?? 'New Chat',
      model: input?.model ?? CLAUDE_CHAT_MODEL_ID,
      is_shared: input?.is_shared ?? true,
    })
    .select('id')
    .single()

  if (error) {
    console.error('Error creating thread:', error)
    return null
  }

  revalidatePath('/chat')
  revalidatePath('/chat/[id]', 'page')
  void logActivityEvent({
    actorUserId: user.id,
    category: 'ai_chat',
    entityType: 'ai_chat_thread',
    entityId: data!.id,
    action: 'created',
    title: input?.title ?? 'New Chat',
    href: `/chat/${data!.id}`,
  })
  return data!.id
}

/** Update a thread (title, model, shared) */
export async function updateThread(
  id: string,
  updates: {
    title?: string
    model?: string
    is_shared?: boolean
  }
) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }

  const { data: me } = await supabase.from('profiles').select('role').eq('user_id', user.id).maybeSingle()
  const isAdmin = me?.role === 'admin'

  const { data: thread } = await supabase
    .from('chat_threads')
    .select('owner_id')
    .eq('id', id)
    .maybeSingle()
  if (!thread) return { success: false, error: 'Chat not found' }

  // Only owner/admin can rename or change privacy. Model changes can remain owner/admin too for consistency.
  if (!isAdmin && thread.owner_id !== user.id) {
    return { success: false, error: 'Only the chat owner or admin can update this chat' }
  }

  const admin = createAdminClient()
  let query = admin.from('chat_threads').update(updates).eq('id', id)
  if (!isAdmin) query = query.eq('owner_id', user.id)
  const { error } = await query

  if (error) {
    console.error('Error updating thread:', error)
    return { success: false, error: error.message }
  }

  revalidatePath('/chat')
  revalidatePath('/chat/[id]', 'page')
  if (user) {
    void logActivityEvent({
      actorUserId: user.id,
      category: 'ai_chat',
      entityType: 'ai_chat_thread',
      entityId: id,
      action: 'updated',
      title: updates.title ?? (updates.is_shared !== undefined ? 'AI chat visibility updated' : 'AI chat updated'),
      href: `/chat/${id}`,
    })
  }
  return { success: true }
}

/** Delete a thread and its messages */
export async function deleteThread(id: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  const { data: thread } = await supabase.from('chat_threads').select('title').eq('id', id).maybeSingle()

  const { error } = await supabase
    .from('chat_threads')
    .delete()
    .eq('id', id)

  if (error) {
    console.error('Error deleting thread:', error)
    return { success: false, error: error.message }
  }

  revalidatePath('/chat')
  revalidatePath('/chat/[id]', 'page')
  if (user) {
    void logActivityEvent({
      actorUserId: user.id,
      category: 'ai_chat',
      entityType: 'ai_chat_thread',
      entityId: id,
      action: 'deleted',
      title: thread?.title || 'Deleted AI chat',
      href: '/chat',
    })
  }
  return { success: true }
}

export async function archiveThread(id: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }
  const { data: me } = await supabase.from('profiles').select('role').eq('user_id', user.id).maybeSingle()
  const isAdmin = me?.role === 'admin'

  const { data: thread } = await supabase
    .from('chat_threads')
    .select('owner_id, title')
    .eq('id', id)
    .maybeSingle()
  if (!thread) return { success: false, error: 'Chat not found' }
  if (!isAdmin && thread.owner_id !== user.id) return { success: false, error: 'Only the chat owner or admin can archive this chat' }

  const admin = createAdminClient()
  let query = admin.from('chat_threads').update({ archived_at: new Date().toISOString() }).eq('id', id)
  if (!isAdmin) query = query.eq('owner_id', user.id)
  const { error } = await query
  if (error) return { success: false, error: error.message }
  revalidatePath('/chat')
  revalidatePath('/chat/[id]', 'page')
  revalidatePath(`/chat/${id}`)
  void logActivityEvent({
    actorUserId: user.id,
    category: 'ai_chat',
    entityType: 'ai_chat_thread',
    entityId: id,
    action: 'deleted',
    title: `Archived ${thread.title || 'AI chat'}`,
    href: '/chat',
  })
  return { success: true }
}

export async function unarchiveThread(id: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }
  const { data: me } = await supabase.from('profiles').select('role').eq('user_id', user.id).maybeSingle()
  const isAdmin = me?.role === 'admin'

  const { data: thread } = await supabase
    .from('chat_threads')
    .select('owner_id, title')
    .eq('id', id)
    .maybeSingle()
  if (!thread) return { success: false, error: 'Chat not found' }
  if (!isAdmin && thread.owner_id !== user.id) return { success: false, error: 'Only the chat owner or admin can unarchive this chat' }

  const admin = createAdminClient()
  let query = admin.from('chat_threads').update({ archived_at: null }).eq('id', id)
  if (!isAdmin) query = query.eq('owner_id', user.id)
  const { error } = await query
  if (error) return { success: false, error: error.message }
  revalidatePath('/chat')
  revalidatePath('/chat/[id]', 'page')
  revalidatePath(`/chat/${id}`)
  return { success: true }
}

export async function pinThread(id: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }
  const { data: me } = await supabase.from('profiles').select('role').eq('user_id', user.id).maybeSingle()
  const isAdmin = me?.role === 'admin'

  const { data: thread } = await supabase
    .from('chat_threads')
    .select('owner_id')
    .eq('id', id)
    .maybeSingle()
  if (!thread) return { success: false, error: 'Chat not found' }
  if (!isAdmin && thread.owner_id !== user.id) return { success: false, error: 'Only the chat owner or admin can pin this chat' }

  const admin = createAdminClient()
  let query = admin.from('chat_threads').update({ pinned_at: new Date().toISOString() }).eq('id', id)
  if (!isAdmin) query = query.eq('owner_id', user.id)
  const { error } = await query
  if (error) return { success: false, error: error.message }

  revalidatePath('/chat')
  revalidatePath('/chat/[id]', 'page')
  revalidatePath(`/chat/${id}`)
  return { success: true }
}

export async function unpinThread(id: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }
  const { data: me } = await supabase.from('profiles').select('role').eq('user_id', user.id).maybeSingle()
  const isAdmin = me?.role === 'admin'

  const { data: thread } = await supabase
    .from('chat_threads')
    .select('owner_id')
    .eq('id', id)
    .maybeSingle()
  if (!thread) return { success: false, error: 'Chat not found' }
  if (!isAdmin && thread.owner_id !== user.id) return { success: false, error: 'Only the chat owner or admin can unpin this chat' }

  const admin = createAdminClient()
  let query = admin.from('chat_threads').update({ pinned_at: null }).eq('id', id)
  if (!isAdmin) query = query.eq('owner_id', user.id)
  const { error } = await query
  if (error) return { success: false, error: error.message }

  revalidatePath('/chat')
  revalidatePath('/chat/[id]', 'page')
  revalidatePath(`/chat/${id}`)
  return { success: true }
}

export async function toggleChatMessageReaction(input: {
  threadId: string
  messageId: string
  emoji: string
}) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }

  const emoji = input.emoji.trim()
  if (!emoji) return { success: false, error: 'Emoji is required' }

  const { data: existing, error: existingError } = await supabase
    .from('chat_message_reactions')
    .select('id')
    .eq('message_id', input.messageId)
    .eq('user_id', user.id)
    .eq('emoji', emoji)
    .maybeSingle()

  if (existingError) return { success: false, error: existingError.message }

  if (existing) {
    const { error } = await supabase
      .from('chat_message_reactions')
      .delete()
      .eq('id', existing.id)
      .eq('user_id', user.id)
    if (error) return { success: false, error: error.message }
  } else {
    const { error } = await supabase
      .from('chat_message_reactions')
      .insert({
        message_id: input.messageId,
        user_id: user.id,
        emoji,
      })
    if (error) return { success: false, error: error.message }
  }

  revalidatePath(`/chat/${input.threadId}`)
  return { success: true }
}

export async function deleteChatMessage(input: {
  threadId: string
  messageId: string
}) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }

  const { data: me } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle()
  const isAdmin = me?.role === 'admin'

  const { data: msg, error: msgError } = await supabase
    .from('chat_messages')
    .select('id, thread_id, sender_id, image_storage_path')
    .eq('id', input.messageId)
    .eq('thread_id', input.threadId)
    .maybeSingle()

  if (msgError || !msg) return { success: false, error: 'Message not found' }
  if (!isAdmin && msg.sender_id !== user.id) {
    return { success: false, error: 'Only the message author or admin can delete this message' }
  }

  const admin = createAdminClient()
  let query = admin
    .from('chat_messages')
    .delete()
    .eq('id', input.messageId)
    .eq('thread_id', input.threadId)
  if (!isAdmin) query = query.eq('sender_id', user.id)
  const { error } = await query
  if (error) return { success: false, error: error.message }

  if (msg.image_storage_path) {
    await admin.storage.from('chat-uploads').remove([msg.image_storage_path])
  }

  revalidatePath('/chat')
  revalidatePath('/chat/[id]', 'page')
  revalidatePath(`/chat/${input.threadId}`)
  return { success: true }
}

export async function forwardChatMessage(input: {
  sourceThreadId: string
  messageId: string
  destinationType: 'ai' | 'human'
  destinationId: string
}) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }

  const { data: me } = await supabase
    .from('profiles')
    .select('role, display_name')
    .eq('user_id', user.id)
    .maybeSingle()
  const isAdmin = me?.role === 'admin'

  const { data: sourceThread } = await supabase
    .from('chat_threads')
    .select('id, title, owner_id, is_shared, archived_at')
    .eq('id', input.sourceThreadId)
    .maybeSingle()
  if (!sourceThread) return { success: false, error: 'Source chat not found' }
  if (!isAdmin && sourceThread.owner_id !== user.id && !sourceThread.is_shared) {
    return { success: false, error: 'No access to source chat' }
  }

  const { data: sourceMessage } = await supabase
    .from('chat_messages')
    .select('id, thread_id, content, image_storage_path, image_mime_type')
    .eq('id', input.messageId)
    .eq('thread_id', input.sourceThreadId)
    .maybeSingle()
  if (!sourceMessage) return { success: false, error: 'Message not found' }

  const admin = createAdminClient()
  const forwardText = sourceMessage.content?.trim() || null
  const sourceLink = `/chat/${sourceThread.id}?m=${sourceMessage.id}`
  const prefixedText = [
    `[FWD from ${sourceThread.title}]`,
    forwardText || '',
    `Original: ${sourceLink}`,
  ].filter(Boolean).join('\n\n')

  if (input.destinationType === 'ai') {
    const { data: destThread } = await supabase
      .from('chat_threads')
      .select('id, title, owner_id, is_shared, archived_at')
      .eq('id', input.destinationId)
      .maybeSingle()
    if (!destThread) return { success: false, error: 'Destination AI chat not found' }
    if (destThread.archived_at) return { success: false, error: 'Cannot forward to archived AI chat' }
    if (!isAdmin && destThread.owner_id !== user.id && !destThread.is_shared) {
      return { success: false, error: 'No access to destination AI chat' }
    }

    const { error: insertError } = await admin
      .from('chat_messages')
      .insert({
        thread_id: destThread.id,
        role: 'user',
        content: prefixedText,
        image_storage_path: sourceMessage.image_storage_path ?? null,
        image_mime_type: sourceMessage.image_mime_type ?? null,
        sender_id: user.id,
        reply_to_message_id: null,
      })
    if (insertError) return { success: false, error: insertError.message }

    revalidatePath('/chat')
    revalidatePath('/chat/[id]', 'page')
    revalidatePath(`/chat/${destThread.id}`)
    void logActivityEvent({
      actorUserId: user.id,
      category: 'ai_chat',
      entityType: 'ai_chat_message',
      entityId: destThread.id,
      action: 'message_posted',
      title: `Forwarded to ${destThread.title}`,
      href: `/chat/${destThread.id}`,
    })
    return { success: true }
  }

  const { data: destChannel } = await supabase
    .from('human_chat_channels')
    .select('id, name, owner_id, archived_at')
    .eq('id', input.destinationId)
    .maybeSingle()
  if (!destChannel) return { success: false, error: 'Destination human channel not found' }
  if (destChannel.archived_at) return { success: false, error: 'Cannot forward to archived human channel' }

  if (!isAdmin && destChannel.owner_id !== user.id) {
    const { data: memberRow } = await supabase
      .from('human_chat_channel_members')
      .select('user_id')
      .eq('channel_id', destChannel.id)
      .eq('user_id', user.id)
      .maybeSingle()
    const { count: memberCount } = await supabase
      .from('human_chat_channel_members')
      .select('user_id', { count: 'exact', head: true })
      .eq('channel_id', destChannel.id)
    const visibleToAll = (memberCount ?? 0) === 0
    if (!visibleToAll && !memberRow) return { success: false, error: 'No access to destination human channel' }
  }

  const { error: insertError } = await admin
    .from('human_chat_messages')
    .insert({
      channel_id: destChannel.id,
      author_id: user.id,
      content: prefixedText,
      image_storage_path: sourceMessage.image_storage_path ?? null,
      image_mime_type: sourceMessage.image_mime_type ?? null,
      reply_to_message_id: null,
    })
  if (insertError) return { success: false, error: insertError.message }

  await admin
    .from('human_chat_channels')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', destChannel.id)

  revalidatePath('/channels')
  revalidatePath('/channels/[id]', 'page')
  revalidatePath(`/channels/${destChannel.id}`)
  void logActivityEvent({
    actorUserId: user.id,
    category: 'human_chat',
    entityType: 'human_chat_message',
    entityId: destChannel.id,
    action: 'message_posted',
    title: `Forwarded to #${destChannel.name}`,
    href: `/channels/${destChannel.id}`,
  })
  return { success: true }
}
