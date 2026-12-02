import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const [{ data: aiThreads }, { data: humanChannels }] = await Promise.all([
    supabase.from('chat_threads').select('id').is('archived_at', null),
    supabase.from('human_chat_channels').select('id').is('archived_at', null),
  ])

  const threadIds = (aiThreads ?? []).map((t) => t.id)
  const { data: aiMessages } = threadIds.length
    ? await supabase
        .from('chat_messages')
        .select('thread_id, created_at, sender_id')
        .in('thread_id', threadIds)
        .eq('role', 'user')
        .neq('sender_id', user.id)
        .order('created_at', { ascending: false })
    : { data: [] as Array<{ thread_id: string; created_at: string; sender_id: string | null }> }

  const latestAiByThreadId: Record<string, string> = {}
  for (const msg of aiMessages ?? []) {
    if (!latestAiByThreadId[msg.thread_id] || new Date(msg.created_at).getTime() > new Date(latestAiByThreadId[msg.thread_id]).getTime()) {
      latestAiByThreadId[msg.thread_id] = msg.created_at
    }
  }

  const humanChannelIds = (humanChannels ?? []).map((c) => c.id)
  const { data: humanMessages } = humanChannelIds.length
    ? await supabase
        .from('human_chat_messages')
        .select('channel_id, created_at, author_id')
        .in('channel_id', humanChannelIds)
        .order('created_at', { ascending: false })
    : { data: [] as Array<{ channel_id: string; created_at: string; author_id: string | null }> }

  const latestHumanByChannelId: Record<string, string> = {}
  for (const msg of humanMessages ?? []) {
    if (msg.author_id === user.id) continue
    if (
      !latestHumanByChannelId[msg.channel_id] ||
      new Date(msg.created_at).getTime() > new Date(latestHumanByChannelId[msg.channel_id]).getTime()
    ) {
      latestHumanByChannelId[msg.channel_id] = msg.created_at
    }
  }

  return NextResponse.json(
    {
      ai: latestAiByThreadId,
      human: latestHumanByChannelId,
    },
    {
      headers: {
        'Cache-Control': 'no-store, max-age=0, must-revalidate',
      },
    }
  )
}
