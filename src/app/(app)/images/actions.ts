'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { logActivityEvent } from '@/lib/activity/events'
import { getArchivedHumanChannels, getHumanChannels } from '@/app/(app)/channels/actions'

export type GeneratedImageRow = {
  id: string
  owner_id: string
  prompt: string
  storage_path: string
  model: string
  created_at: string
}

export type MemeImageRow = {
  id: string
  owner_id: string
  storage_path: string
  note: string | null
  mime_type: string | null
  original_filename: string | null
  created_at: string
}

export type HumanChatImageRow = {
  id: string
  channel_id: string
  channel_name: string
  author_id: string | null
  content: string | null
  image_storage_path: string
  image_mime_type: string | null
  created_at: string
}

function parseStorageRef(storageRef: string): { bucket: 'generated-images' | 'chat-uploads'; path: string } {
  const idx = storageRef.indexOf('::')
  if (idx <= 0) return { bucket: 'generated-images', path: storageRef }
  const bucket = storageRef.slice(0, idx)
  const path = storageRef.slice(idx + 2)
  if ((bucket === 'generated-images' || bucket === 'chat-uploads') && path) {
    return { bucket, path }
  }
  return { bucket: 'generated-images', path: storageRef }
}

/** Fetch all generated images (gallery view — all members can see) */
export async function getGeneratedImages(): Promise<GeneratedImageRow[]> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return []

  const { data, error } = await supabase
    .from('generated_images')
    .select('*')
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Error fetching images:', error)
    return []
  }

  return (data ?? []) as GeneratedImageRow[]
}

/** Fetch all uploaded memes (gallery view — all members can see) */
export async function getMemeImages(): Promise<MemeImageRow[]> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return []

  const { data, error } = await supabase
    .from('meme_images')
    .select('*')
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Error fetching memes:', error)
    return []
  }

  return (data ?? []) as MemeImageRow[]
}

/** Fetch all human-chat images for channels visible to the current user */
export async function getHumanChatImages(): Promise<HumanChatImageRow[]> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return []

  const [activeChannels, archivedChannels] = await Promise.all([getHumanChannels(), getArchivedHumanChannels()])
  const channelRows = [...activeChannels, ...archivedChannels]
  if (channelRows.length === 0) return []

  const channelNameById = new Map(channelRows.map((channel) => [channel.id, channel.name]))
  const channelIds = Array.from(channelNameById.keys())
  const { data, error } = await supabase
    .from('human_chat_messages')
    .select('id, channel_id, author_id, content, image_storage_path, image_mime_type, created_at')
    .in('channel_id', channelIds)
    .not('image_storage_path', 'is', null)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Error fetching human chat images:', error)
    return []
  }

  return ((data ?? []) as Array<{
    id: string
    channel_id: string
    author_id: string | null
    content: string | null
    image_storage_path: string | null
    image_mime_type: string | null
    created_at: string
  }>)
    .filter((row) => !!row.image_storage_path && channelNameById.has(row.channel_id))
    .map((row) => ({
      id: row.id,
      channel_id: row.channel_id,
      channel_name: channelNameById.get(row.channel_id) ?? 'Unknown channel',
      author_id: row.author_id,
      content: row.content,
      // Human chat messages historically store raw chat-uploads paths (no bucket prefix).
      image_storage_path: (row.image_storage_path as string).includes('::')
        ? (row.image_storage_path as string)
        : `chat-uploads::${row.image_storage_path as string}`,
      image_mime_type: row.image_mime_type,
      created_at: row.created_at,
    }))
}

/** Get a signed URL for a generated image */
export async function getImageUrl(storagePath: string): Promise<string | null> {
  const supabase = await createClient()
  const { bucket, path } = parseStorageRef(storagePath)

  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, 3600)

  if (error) {
    console.error('Error creating signed URL:', error)
    return null
  }

  return data.signedUrl
}

/** Get signed URLs for multiple generated images in one call */
export async function getImageUrls(storagePaths: string[]): Promise<Record<string, string>> {
  const supabase = await createClient()
  const uniquePaths = Array.from(new Set(storagePaths.filter(Boolean)))
  if (uniquePaths.length === 0) return {}

  const entries = await Promise.all(
    uniquePaths.map(async (storagePath) => {
      const { bucket, path } = parseStorageRef(storagePath)
      const { data, error } = await supabase.storage
        .from(bucket)
        .createSignedUrl(path, 3600)
      if (error || !data?.signedUrl) return [storagePath, null] as const
      return [storagePath, data.signedUrl] as const
    })
  )

  const result: Record<string, string> = {}
  for (const [path, url] of entries) {
    if (url) result[path] = url
  }
  return result
}

export async function createMemeImage(input: {
  storagePath: string
  note?: string
  mimeType?: string
  originalFilename?: string
}): Promise<{ success: true } | { success: false; error: string }> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }

  const note = input.note?.trim() || null
  const { error } = await supabase.from('meme_images').insert({
    owner_id: user.id,
    storage_path: input.storagePath,
    note,
    mime_type: input.mimeType || null,
    original_filename: input.originalFilename || null,
  })

  if (error) {
    console.error('Error creating meme image:', error)
    return { success: false, error: error.message }
  }

  revalidatePath('/images')
  void logActivityEvent({
    actorUserId: user.id,
    category: 'images',
    entityType: 'image',
    entityId: input.storagePath,
    action: 'created',
    title: note || 'Uploaded meme',
    href: '/images',
  })
  return { success: true }
}

/** Delete a generated image */
export async function deleteGeneratedImage(id: string, storagePath: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }
  const { data: existing } = await supabase
    .from('generated_images')
    .select('owner_id, prompt')
    .eq('id', id)
    .maybeSingle()

  if (!existing) return { success: false, error: 'Image not found' }
  if (existing.owner_id !== user.id) {
    return { success: false, error: 'Only the creator can delete this image' }
  }

  const { bucket, path } = parseStorageRef(storagePath)
  await supabase.storage.from(bucket).remove([path])

  const { error } = await supabase
    .from('generated_images')
    .delete()
    .eq('id', id)

  if (error) {
    console.error('Error deleting image:', error)
    return { success: false, error: error.message }
  }

  revalidatePath('/images')
  if (user) {
    void logActivityEvent({
      actorUserId: user.id,
      category: 'images',
      entityType: 'image',
      entityId: id,
      action: 'deleted',
      title: existing?.prompt || 'Deleted image',
      href: '/images',
    })
  }
  return { success: true }
}

/** Delete a meme image */
export async function deleteMemeImage(id: string, storagePath: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }

  const { data: existing } = await supabase
    .from('meme_images')
    .select('owner_id, note')
    .eq('id', id)
    .maybeSingle()

  if (!existing) return { success: false, error: 'Meme not found' }
  if (existing.owner_id !== user.id) {
    return { success: false, error: 'Only the uploader can delete this meme' }
  }

  const { bucket, path } = parseStorageRef(storagePath)
  await supabase.storage.from(bucket).remove([path])

  const { error } = await supabase
    .from('meme_images')
    .delete()
    .eq('id', id)

  if (error) {
    console.error('Error deleting meme image:', error)
    return { success: false, error: error.message }
  }

  revalidatePath('/images')
  void logActivityEvent({
    actorUserId: user.id,
    category: 'images',
    entityType: 'image',
    entityId: id,
    action: 'deleted',
    title: existing.note || 'Deleted meme',
    href: '/images',
  })
  return { success: true }
}
