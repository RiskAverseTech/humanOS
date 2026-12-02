import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getNotificationEvents } from '@/lib/activity/events'
import type { NotificationCategory } from '@/lib/supabase/types'
import { buildRateLimitHeaders, checkRateLimit, getClientIp } from '@/lib/security/rate-limit'

export const dynamic = 'force-dynamic'
export const revalidate = 0

type NotificationItem = Awaited<ReturnType<typeof getNotificationEvents>>[number] & {
  category: NotificationCategory
  unread: boolean
}

const DEFAULT_CATEGORIES: NotificationCategory[] = ['notes', 'vault', 'todos', 'human_chat', 'ai_chat', 'images']

export async function GET(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const rl = checkRateLimit({
    key: `notifications-get:${user.id}:${getClientIp(request)}`,
    limit: 120,
    windowMs: 60_000,
  })
  if (!rl.ok) {
    return NextResponse.json({ error: 'Too many requests. Please slow down.' }, { status: 429, headers: buildRateLimitHeaders(rl) })
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('notifications_enabled, notification_categories, notifications_last_seen_at')
    .eq('user_id', user.id)
    .single()

  if (!profile) {
    return NextResponse.json({ error: 'Profile not found' }, { status: 404 })
  }

  const enabled = profile.notifications_enabled ?? true
  const categories = ((profile.notification_categories as NotificationCategory[] | null) ?? DEFAULT_CATEGORIES)
  const lastSeen = profile.notifications_last_seen_at ?? new Date(0).toISOString()

  const rawItems = enabled ? await getNotificationEvents({ categories }) : []
  const filteredItems: NotificationItem[] = rawItems
    .filter((item) => item.ownerId !== user.id)
    .map((item) => {
      const unread = new Date(item.date).getTime() > new Date(lastSeen).getTime()
      return { ...item, unread }
    })

  const unreadCount = enabled ? filteredItems.filter((i) => i.unread).length : 0

  return NextResponse.json({
    enabled,
    categories,
    lastSeen,
    unreadCount,
    items: filteredItems,
  }, {
    headers: {
      'Cache-Control': 'no-store, max-age=0, must-revalidate',
      ...buildRateLimitHeaders(rl),
    },
  })
}

export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const rl = checkRateLimit({
    key: `notifications-post:${user.id}:${getClientIp(request)}`,
    limit: 60,
    windowMs: 60_000,
  })
  if (!rl.ok) {
    return NextResponse.json({ error: 'Too many requests. Please slow down.' }, { status: 429, headers: buildRateLimitHeaders(rl) })
  }

  const now = new Date().toISOString()
  const { error } = await supabase
    .from('profiles')
    .update({ notifications_last_seen_at: now })
    .eq('user_id', user.id)

  if (error) {
    console.error('Notification mark-seen error:', error)
    return NextResponse.json({ error: 'Could not update notifications right now.' }, { status: 400, headers: buildRateLimitHeaders(rl) })
  }

  return NextResponse.json({ success: true, seenAt: now }, {
    headers: {
      'Cache-Control': 'no-store, max-age=0, must-revalidate',
      ...buildRateLimitHeaders(rl),
    },
  })
}
