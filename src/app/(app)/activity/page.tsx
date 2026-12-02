import Link from 'next/link'
import { getProfileNamesByUserIds } from '@/lib/supabase/profile'
import { createClient } from '@/lib/supabase/server'
import styles from '../dashboard/dashboard.module.css'

type ActivityItem = {
  type: 'note' | 'document' | 'chat' | 'image' | 'human_chat' | 'todo'
  title: string
  href: string
  date: string
  icon: string
  ownerName?: string
}

type ActivityPageProps = {
  searchParams?: Promise<{ page?: string }>
}

export default async function ActivityPage({ searchParams }: ActivityPageProps) {
  const resolved = searchParams ? await searchParams : undefined
  const page = Math.max(1, Number.parseInt(resolved?.page ?? '1', 10) || 1)
  const perSourceLimit = page * 50
  const supabase = await createClient()

  const [
    { data: notes },
    { data: docs },
    { data: chats },
    { data: images },
    { data: humanChats },
    { data: todos },
  ] = await Promise.all([
    supabase.from('notes').select('id, title, updated_at, owner_id').order('updated_at', { ascending: false }).limit(perSourceLimit),
    supabase.from('documents').select('id, file_name, created_at, owner_id').order('created_at', { ascending: false }).limit(perSourceLimit),
    supabase.from('chat_threads').select('id, title, created_at, owner_id').order('created_at', { ascending: false }).limit(perSourceLimit),
    supabase.from('generated_images').select('id, prompt, created_at, owner_id').order('created_at', { ascending: false }).limit(perSourceLimit),
    supabase.from('human_chat_channels').select('id, name, updated_at, owner_id').order('updated_at', { ascending: false }).limit(perSourceLimit),
    supabase.from('todo_cards').select('id, title, updated_at, owner_id').order('updated_at', { ascending: false }).limit(perSourceLimit),
  ])

  const ownerNames = await getProfileNamesByUserIds([
    ...(notes ?? []).map((x) => x.owner_id),
    ...(docs ?? []).map((x) => x.owner_id),
    ...(chats ?? []).map((x) => x.owner_id),
    ...(images ?? []).map((x) => x.owner_id),
    ...(humanChats ?? []).map((x) => x.owner_id),
    ...(todos ?? []).map((x) => x.owner_id),
  ])

  const items: ActivityItem[] = []
  for (const x of notes ?? []) items.push({ type: 'note', title: x.title || 'Untitled note', href: `/notes/${x.id}`, date: x.updated_at, icon: '📝', ownerName: ownerNames[x.owner_id] })
  for (const x of docs ?? []) items.push({ type: 'document', title: x.file_name, href: '/vault', date: x.created_at, icon: '📁', ownerName: ownerNames[x.owner_id] })
  for (const x of chats ?? []) items.push({ type: 'chat', title: x.title || 'New Chat', href: `/chat/${x.id}`, date: x.created_at, icon: '💬', ownerName: ownerNames[x.owner_id] })
  for (const x of images ?? []) items.push({ type: 'image', title: x.prompt.slice(0, 60) + (x.prompt.length > 60 ? '...' : ''), href: '/images', date: x.created_at, icon: '🎨', ownerName: ownerNames[x.owner_id] })
  for (const x of humanChats ?? []) items.push({ type: 'human_chat', title: x.name || 'Human Chat', href: `/channels/${x.id}`, date: x.updated_at, icon: '🗨️', ownerName: ownerNames[x.owner_id] })
  for (const x of todos ?? []) items.push({ type: 'todo', title: x.title || 'To Do List', href: '/todos', date: x.updated_at, icon: '📌', ownerName: ownerNames[x.owner_id] })

  items.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
  const canLoadMore = [notes, docs, chats, images, humanChats, todos].some((rows) => (rows?.length ?? 0) >= perSourceLimit)

  return (
    <div className={styles.container}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-3)', marginBottom: 'var(--space-4)' }}>
        <h1 className={styles.greeting} style={{ marginBottom: 0 }}>All Activity</h1>
        <Link href="/dashboard" style={{ color: 'var(--color-primary)', textDecoration: 'none', fontSize: 'var(--text-sm)' }}>
          Back to dashboard
        </Link>
      </div>

      {items.length === 0 ? (
        <p className={styles.emptyText}>No activity yet.</p>
      ) : (
        <>
          <div className={styles.activityList}>
            {items.map((item, i) => (
              <Link key={`${item.type}-${i}`} href={item.href} className={styles.activityItem}>
                <span className={styles.activityIcon}>{item.icon}</span>
                <div className={styles.activityText}>
                  <span className={styles.activityTitle}>{item.title}</span>
                  {item.ownerName && <span className={styles.activityOwner}>By {item.ownerName}</span>}
                </div>
                <span className={styles.activityDate}>
                  {new Date(item.date).toLocaleDateString('en-AU', {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </Link>
            ))}
          </div>
          {canLoadMore && (
            <div style={{ marginTop: 'var(--space-3)', display: 'flex', justifyContent: 'center' }}>
              <Link
                href={`/activity?page=${page + 1}`}
                style={{
                  border: '1px solid var(--color-primary)',
                  borderRadius: 'var(--radius-md)',
                  padding: '10px 14px',
                  textDecoration: 'none',
                  color: 'var(--color-text-inverse)',
                  background: 'var(--color-primary)',
                  fontSize: 'var(--text-sm)',
                  fontWeight: 600,
                }}
              >
                Load more activity
              </Link>
            </div>
          )}
          {!canLoadMore && items.length > 0 && (
            <p
              style={{
                marginTop: 'var(--space-3)',
                textAlign: 'center',
                color: 'var(--color-text-muted)',
                fontSize: 'var(--text-sm)',
              }}
            >
              You&apos;re at the end of currently available activity.
            </p>
          )}
        </>
      )}
    </div>
  )
}
