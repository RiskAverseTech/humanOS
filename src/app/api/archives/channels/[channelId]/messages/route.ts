import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { buildRateLimitHeaders, checkRateLimit, getClientIp } from '@/lib/security/rate-limit'

type RouteContext = {
  params: Promise<{ channelId: string }>
}

export async function GET(request: Request, context: RouteContext) {
  const { channelId } = await context.params
  const url = new URL(request.url)
  const order = url.searchParams.get('order') === 'desc' ? 'desc' : 'asc'
  const queryText = (url.searchParams.get('q') || '').trim()
  const terms = queryText
    .split(/\s+/)
    .map((term) => term.trim())
    .filter(Boolean)
  const rawOffset = Number.parseInt(url.searchParams.get('offset') || '0', 10)
  const rawLimit = Number.parseInt(url.searchParams.get('limit') || '120', 10)
  const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 200) : 120

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const rl = checkRateLimit({
    key: `archives-messages:${user.id}:${getClientIp(request)}`,
    limit: 90,
    windowMs: 60_000,
  })
  if (!rl.ok) {
    return NextResponse.json({ error: 'Too many requests. Please slow down.' }, { status: 429, headers: buildRateLimitHeaders(rl) })
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle()

  if (profile?.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  let messagesQuery = supabase
    .from('archive_messages')
    .select('id, author_name, content, message_created_at', { count: 'exact' })
    .eq('channel_id', channelId)

  for (const term of terms) {
    messagesQuery = messagesQuery.ilike('content', `%${term}%`)
  }

  const { data: messages, error: messagesError, count } = await messagesQuery
    .order('message_created_at', { ascending: order === 'asc' })
    .range(offset, offset + limit - 1)

  if (messagesError) {
    console.error('Archive messages query error:', messagesError)
    return NextResponse.json({ error: 'Could not load archive messages right now.' }, { status: 500, headers: buildRateLimitHeaders(rl) })
  }

  const ids = (messages ?? []).map((msg) => msg.id)
  const { data: attachments, error: attachmentsError } = ids.length
    ? await supabase
        .from('archive_attachments')
        .select('id, message_id, kind, file_name, remote_url, mime_type')
        .in('message_id', ids)
    : { data: [], error: null }

  if (attachmentsError) {
    console.error('Archive attachments query error:', attachmentsError)
    return NextResponse.json({ error: 'Could not load archive attachments right now.' }, { status: 500, headers: buildRateLimitHeaders(rl) })
  }

  const byMessage = new Map<string, Array<{ id: string; kind: string; file_name: string | null; remote_url: string | null; mime_type: string | null }>>()
  for (const row of attachments ?? []) {
    const list = byMessage.get(row.message_id) ?? []
    list.push(row)
    byMessage.set(row.message_id, list)
  }

  const rows = (messages ?? []).map((msg) => ({
    ...msg,
    attachments: byMessage.get(msg.id) ?? [],
  }))

  return NextResponse.json({ messages: rows, total: count ?? rows.length }, { headers: buildRateLimitHeaders(rl) })
}
