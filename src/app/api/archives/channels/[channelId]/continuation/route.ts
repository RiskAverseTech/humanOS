import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'
import { buildRateLimitHeaders, checkRateLimit, getClientIp } from '@/lib/security/rate-limit'

type RouteContext = {
  params: Promise<{ channelId: string }>
}

type ArchiveChannelPostRow = {
  id: string
  archive_channel_id: string
  author_id: string | null
  author_name: string
  content: string
  link_url: string | null
  image_url: string | null
  image_storage_path: string | null
  created_at: string
}

type ArchiveChannelPostInsert = {
  id?: string
  archive_channel_id: string
  author_id?: string | null
  author_name?: string
  content?: string
  link_url?: string | null
  image_url?: string | null
  image_storage_path?: string | null
  created_at?: string
}

type ArchiveChannelPostUpdate = Partial<ArchiveChannelPostInsert>

type ExtendedDatabase = Omit<Database, 'public'> & {
  public: Omit<Database['public'], 'Tables'> & {
    Tables: Database['public']['Tables'] & {
      archive_channel_posts: {
        Row: ArchiveChannelPostRow
        Insert: ArchiveChannelPostInsert
        Update: ArchiveChannelPostUpdate
        Relationships: [
          {
            foreignKeyName: 'archive_channel_posts_archive_channel_id_fkey'
            columns: ['archive_channel_id']
            isOneToOne: false
            referencedRelation: 'archive_channels'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'archive_channel_posts_author_id_fkey'
            columns: ['author_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['user_id']
          },
        ]
      }
    }
  }
}

function normalizeUrl(value: string | null | undefined) {
  const raw = (value || '').trim()
  if (!raw) return null
  try {
    const url = new URL(raw)
    if (!['http:', 'https:'].includes(url.protocol)) return null
    return url.toString()
  } catch {
    return null
  }
}

async function requireAdmin() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false as const, status: 401, message: 'Unauthorized', supabase }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, display_name')
    .eq('user_id', user.id)
    .maybeSingle()

  if (profile?.role !== 'admin') {
    return { ok: false as const, status: 403, message: 'Forbidden', supabase }
  }

  return {
    ok: true as const,
    supabase,
    user,
    displayName: (profile?.display_name || 'Admin').trim() || 'Admin',
  }
}

export async function GET(request: Request, context: RouteContext) {
  const auth = await requireAdmin()
  if (!auth.ok) return NextResponse.json({ error: auth.message }, { status: auth.status })
  const rl = checkRateLimit({
    key: `archives-continuation-get:${auth.user.id}:${getClientIp(request)}`,
    limit: 90,
    windowMs: 60_000,
  })
  if (!rl.ok) {
    return NextResponse.json({ error: 'Too many requests. Please slow down.' }, { status: 429, headers: buildRateLimitHeaders(rl) })
  }

  const { channelId } = await context.params
  const db = auth.supabase as unknown as SupabaseClient<ExtendedDatabase>
  const table = db.from('archive_channel_posts')
  const { data, error } = await table
    .select('id, archive_channel_id, author_id, author_name, content, link_url, image_url, image_storage_path, created_at')
    .eq('archive_channel_id', channelId)
    .order('created_at', { ascending: true })
    .limit(1000)

  if (error) {
    console.error('Archive continuation fetch error:', error)
    return NextResponse.json({ error: 'Could not load continuation posts right now.' }, { status: 500, headers: buildRateLimitHeaders(rl) })
  }
  const rows = (data ?? []) as ArchiveChannelPostRow[]
  const posts = await Promise.all(rows.map(async (row) => {
    if (!row.image_storage_path) return row
    const { data: signed } = await auth.supabase
      .storage
      .from('archive-media')
      .createSignedUrl(row.image_storage_path, 3600)
    return {
      ...row,
      image_url: signed?.signedUrl || row.image_url,
    }
  }))
  return NextResponse.json({ posts }, { headers: buildRateLimitHeaders(rl) })
}

export async function POST(request: Request, context: RouteContext) {
  const auth = await requireAdmin()
  if (!auth.ok) return NextResponse.json({ error: auth.message }, { status: auth.status })
  const rl = checkRateLimit({
    key: `archives-continuation-post:${auth.user.id}:${getClientIp(request)}`,
    limit: 30,
    windowMs: 60_000,
  })
  if (!rl.ok) {
    return NextResponse.json({ error: 'Too many posts. Please wait and try again.' }, { status: 429, headers: buildRateLimitHeaders(rl) })
  }

  const { channelId } = await context.params
  const body = (await request.json().catch(() => ({}))) as {
    content?: string
    linkUrl?: string
    imageUrl?: string
    imageStoragePath?: string
  }

  const content = (body.content || '').trim()
  const linkUrl = normalizeUrl(body.linkUrl)
  const imageUrl = normalizeUrl(body.imageUrl)
  const imageStoragePath = (body.imageStoragePath || '').trim() || null

  if (!content && !linkUrl && !imageUrl && !imageStoragePath) {
    return NextResponse.json({ error: 'Add text, a link URL, or an image URL' }, { status: 400, headers: buildRateLimitHeaders(rl) })
  }

  const db = auth.supabase as unknown as SupabaseClient<ExtendedDatabase>
  const table = db.from('archive_channel_posts')
  const { data, error } = await table
    .insert({
      archive_channel_id: channelId,
      author_id: auth.user.id,
      author_name: auth.displayName,
      content,
      link_url: linkUrl,
      image_url: imageUrl,
      image_storage_path: imageStoragePath,
    })
    .select('id, archive_channel_id, author_id, author_name, content, link_url, image_url, image_storage_path, created_at')
    .single()

  if (error) {
    console.error('Archive continuation insert error:', error)
    return NextResponse.json({ error: 'Could not publish post right now.' }, { status: 500, headers: buildRateLimitHeaders(rl) })
  }
  return NextResponse.json({ post: data }, { headers: buildRateLimitHeaders(rl) })
}
