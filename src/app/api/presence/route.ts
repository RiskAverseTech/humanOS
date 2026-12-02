import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

const ACTIVE_WINDOW_MS = 2 * 60 * 1000

export async function GET(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { searchParams } = new URL(request.url)
  const raw = searchParams.get('userIds') ?? ''
  const userIds = Array.from(new Set(
    raw
      .split(',')
      .map((x) => x.trim())
      .filter((x) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x))
  ))

  if (userIds.length === 0) {
    return NextResponse.json({ statuses: {} })
  }

  const { data } = await supabase
    .from('profiles')
    .select('user_id, last_active_at')
    .in('user_id', userIds)

  const now = Date.now()
  const statuses: Record<string, { online: boolean; lastActiveAt: string | null }> = {}
  for (const userId of userIds) {
    statuses[userId] = { online: false, lastActiveAt: null }
  }
  for (const row of data ?? []) {
    const last = row.last_active_at
    const online = !!last && (now - new Date(last).getTime()) <= ACTIVE_WINDOW_MS
    statuses[row.user_id] = { online, lastActiveAt: last ?? null }
  }

  return NextResponse.json({ statuses })
}

export async function POST() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const now = new Date().toISOString()
  await supabase
    .from('profiles')
    .update({ last_active_at: now })
    .eq('user_id', user.id)

  return NextResponse.json({ ok: true, lastActiveAt: now })
}
