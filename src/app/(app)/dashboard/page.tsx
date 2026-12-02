import Link from 'next/link'
import { getActivityFeed } from '@/lib/activity/feed'
import { getProfile } from '@/lib/supabase/profile'
import { getNotificationEvents } from '@/lib/activity/events'
import { getSystemPrompt } from '@/lib/ai/prompts'
import { createClient } from '@/lib/supabase/server'
import type { NotificationCategory, UserRole } from '@/lib/supabase/types'
import styles from './dashboard.module.css'

const HOME_CHANGELOG: Array<{ title: string; dateLabel: string; items: string[] }> = [
  {
    dateLabel: 'Latest',
    title: 'Archives UX + Performance Upgrade',
    items: [
      'Archive import now supports direct JSON file upload (paste still available as fallback)',
      'Archive channel viewer supports newest-first toggle, clickable URLs, and keyword search',
      'Large channels now load progressively as you scroll instead of full-page waits',
    ],
  },
  {
    dateLabel: 'Latest',
    title: 'Admin Archive Module (Phase 1)',
    items: [
      'New admin-only Archives section for read-only historical message imports',
      'DiscordChatExporter JSON support with dry-run validation before import',
      'Imported sources/channels are isolated from live chat timelines and surfaced prominently in Archives',
    ],
  },
  {
    dateLabel: 'Latest',
    title: 'Media Center Video Studio',
    items: [
      'New Videos tab in Media Center with dedicated generation controls',
      'Grok Imagine Video supports optional start-frame image guidance',
      'Start frame can come from computer upload or visual Media library picker',
    ],
  },
  {
    dateLabel: 'Latest',
    title: 'Video Playback + Reliability',
    items: [
      'Video cards open in playable modal with native controls',
      'Video generation now handles async xAI completion flow more reliably',
      'Better error surfacing for video save/metadata failures',
    ],
  },
  {
    dateLabel: 'Latest',
    title: 'Weather Bot + Forecasting',
    items: [
      'Weather Bot can be invited into Human channels and appears in In This Chat',
      'Commands: /setzip, /weather, /weather <zip>, /forecast <days>, /forecast <zip> <days>',
      'Weather responses render as structured panels with detailed metrics',
    ],
  },
  {
    dateLabel: 'Latest',
    title: 'Reactions + Message Actions',
    items: [
      'Quick reactions now adapt to each user’s 3 most recently used emojis',
      'Message action row supports like, reply, forward, copy, edit, and emoji picker',
      'Reaction hover shows who reacted and reaction counts',
    ],
  },
  {
    dateLabel: 'Recent',
    title: 'Cross-Chat Forwarding',
    items: [
      'Forward between Human channels and AI chats (both directions)',
      'Forwarding keeps text + image attachment when available',
      'Forwarded messages include jump links to original message context',
    ],
  },
  {
    dateLabel: 'Recent',
    title: 'AI + Image Upgrades',
    items: [
      'Grok Vision supports image-aware chat and in-chat generation via /imagine',
      'Grok Vision generated images are mirrored into Images gallery with source context',
      'Chat images open in fullscreen modal with zoom, open, and download controls',
    ],
  },
  {
    dateLabel: 'Recent',
    title: 'Dashboard + Billing Accuracy',
    items: [
      'Home stat tiles use full-table totals instead of recent-owner slices',
      'AI/Human channel totals account for active + archived channels',
      'AI billing card includes granular model/image estimates and Supabase base cost',
    ],
  },
  {
    dateLabel: 'Recent',
    title: 'Notification System',
    items: [
      'Bell notifications are category-aware and exclude your own updates',
      'Unread dots and category highlights sync across AI/Human sections',
      'Browser tab indicator is wired to unread state changes',
    ],
  },
  {
    dateLabel: 'Recent',
    title: 'Human Chat (Discord-style)',
    items: [
      'Shared channels with owner/admin moderation, pinning, and archiving',
      'Per-channel visibility controls (admin-managed hidden channels)',
      'Replies, edits, hover actions, emoji reactions, GIF posting, and media embeds',
    ],
  },
  {
    dateLabel: 'Recent',
    title: 'AI Chat (Multi-user)',
    items: [
      'Shared AI threads support multi-user participation and role-aware behavior',
      'Model options include Claude, GPT, Grok, and Grok Vision',
      'Commands support human-aside modes plus /imagine for Grok Vision threads',
    ],
  },
  {
    dateLabel: 'Recent',
    title: 'To Dos + Notes + Vault',
    items: [
      'Sticky To Dos with collapsible cards, rename, privacy toggles, and author labels',
      'Notes show author metadata and shared-by-default behavior',
      'Vault uploads show uploader identity with shared-by-default workflow',
    ],
  },
  {
    dateLabel: 'Earlier',
    title: 'Mobile UX Overhaul',
    items: [
      'Pinned top controls and bottom composer in chat views',
      'Slide-in panels for channels/members and cleaner mobile navigation',
      'Reduced layout wiggle with improved bottom anchoring behavior',
    ],
  },
  {
    dateLabel: 'Earlier',
    title: 'Access + Roles',
    items: [
      'Admin can moderate cross-user content and manage channel controls',
      'Child account restrictions enforced for invite/billing/admin capabilities',
      'Shared/private defaults aligned across chats, notes, docs, and to-dos',
    ],
  },
  {
    dateLabel: 'Earlier',
    title: 'Platform Customization',
    items: [
      'Shared platform name can be changed and persists for all members',
      'Per-user sidebar order persists across sessions',
      'Theme options, timezone preference, notification categories, and profile history',
    ],
  },
  {
    dateLabel: 'Earlier',
    title: 'Media + Integrations',
    items: [
      'Image generation and editing workflows across sections',
      'GIF integrations and richer embed behavior (YouTube, Suno)',
      'MP3 upload/playback support directly in Human chat messages',
    ],
  },
]

export default async function DashboardPage() {
  const profile = await getProfile()
  const timezone = profile?.timezone_preference || 'America/New_York'
  const supabase = await createClient()
  const { data: billingSettings } = await supabase
    .from('app_settings')
    .select('*')
    .eq('id', true)
    .maybeSingle()

  const userId = profile?.user_id

  // Fetch recent activity (own items only) + billing data (all items) in parallel
  const [
    { count: notesCount },
    { count: docsCount },
    { count: aiChannelsCount },
    { data: mediaRows },
    { count: humanChannelsCount },
    { count: todoCount },
    { data: allThreads },
    { data: allMessages },
    { data: allGeneratedImages },
    { count: totalAiMessagesCount },
    { count: totalHumanMessagesCount },
  ] = await Promise.all([
    supabase
      .from('notes')
      .select('id', { count: 'exact', head: true }),
    supabase
      .from('documents')
      .select('id', { count: 'exact', head: true }),
    supabase
      .from('chat_threads')
      .select('id', { count: 'exact', head: true }),
    supabase
      .from('generated_images')
      .select('id, model, storage_path'),
    supabase
      .from('human_chat_channels')
      .select('id', { count: 'exact', head: true }),
    supabase
      .from('todo_cards')
      .select('id', { count: 'exact', head: true }),
    supabase
      .from('chat_threads')
      .select('id, owner_id, model'),
    supabase
      .from('chat_messages')
      .select('thread_id, role, content, created_at')
      .order('created_at', { ascending: true }),
    supabase
      .from('generated_images')
      .select('model'),
    supabase
      .from('chat_messages')
      .select('id', { count: 'exact', head: true }),
    supabase
      .from('human_chat_messages')
      .select('id', { count: 'exact', head: true }),
  ])
  const totalServerMessages = (totalAiMessagesCount ?? 0) + (totalHumanMessagesCount ?? 0)
  const videosCount =
    mediaRows?.filter((row) => row.model === 'grok-imagine-video' || row.storage_path?.toLowerCase().endsWith('.mp4')).length ?? 0
  const imagesCount = (mediaRows?.length ?? 0) - videosCount

  const threadOwnerIds = Array.from(new Set((allThreads ?? []).map((t) => t.owner_id)))
  const { data: threadOwnerProfiles } = threadOwnerIds.length
    ? await supabase
        .from('profiles')
        .select('user_id, role')
        .in('user_id', threadOwnerIds)
    : { data: [] as Array<{ user_id: string; role: UserRole }> }

  const billing = estimateHumanOSCosts({
    threads: (allThreads ?? []) as Array<{ id: string; owner_id: string; model: string }>,
    messages: (allMessages ?? []) as Array<{
      thread_id: string
      role: 'user' | 'assistant' | 'system'
      content: string
      created_at: string
    }>,
    threadOwnerRoles: Object.fromEntries(
      (threadOwnerProfiles ?? []).map((p) => [p.user_id, p.role as UserRole])
    ),
    generatedImages: (allGeneratedImages ?? []) as Array<{ model: string | null }>,
    pricing: billingSettings,
  })
  const supabaseMonthlyUsd = 25
  const vercelMonthlyUsd = 20
  const totalWithPlatformUsd = Math.ceil((billing.totalRoundedUsd + supabaseMonthlyUsd + vercelMonthlyUsd) * 100) / 100

  const defaultCategories: NotificationCategory[] = ['notes', 'vault', 'todos', 'human_chat', 'ai_chat', 'images']
  const notificationCategories = (profile?.notification_categories?.length
    ? profile.notification_categories
    : defaultCategories) as NotificationCategory[]

  const recentActivityItems = await getNotificationEvents({ categories: notificationCategories, limit: 30 })
  const ownRecentActivity = recentActivityItems.filter((item) => item.ownerId === userId).slice(0, 10)
  const fallbackRecentActivity = ownRecentActivity.length > 0
    ? []
    : await getActivityFeed({ maxItems: 40 }).then((items) => items.filter((item) => item.ownerId === userId).slice(0, 10))
  const recentActivity = ownRecentActivity.length > 0 ? ownRecentActivity : fallbackRecentActivity

  return (
    <div className={styles.container}>
      <h1 className={styles.greeting}>
        Welcome back, {profile?.display_name ?? 'there'}
      </h1>

      {/* Quick action cards */}
      <div className={styles.grid}>
        <QuickCard icon="📝" title="New Note" href="/notes/new" />
        <QuickCard icon="💬" title="New Chat" href="/chat" />
        <QuickCard icon="📁" title="Upload File" href="/vault" />
        <QuickCard icon="🎬" title="Video Library" href="/images?tab=videos" />
        {profile?.role !== 'child' && (
          <QuickCard icon="🎨" title="Generate Image" href="/images" />
        )}
        {profile?.role === 'admin' && (
          <QuickCard icon="🗃️" title="Archives" href="/archives" />
        )}
      </div>

      {/* Stats */}
      <div className={styles.stats}>
        <StatCard label="Notes" count={notesCount ?? 0} icon="📝" />
        <StatCard label="Documents" count={docsCount ?? 0} icon="📁" />
        <StatCard label="AI Channels" count={aiChannelsCount ?? 0} icon="🤖" />
        <StatCard label="Human Channels" count={humanChannelsCount ?? 0} icon="💬" />
        <StatCard label="To Dos" count={todoCount ?? 0} icon="📌" />
        <StatCard label="Images" count={imagesCount ?? 0} icon="🎨" />
        <StatCard label="Videos" count={videosCount ?? 0} icon="🎬" />
        <StatCard label="Server Messages" count={totalServerMessages} icon="📊" />
      </div>

      <section className={styles.billCard} aria-label="AI cost estimate">
        <div className={styles.billHeader}>
          <div>
            <h2 className={styles.billTitle}>AI Bill</h2>
            <p className={styles.billSubtitle}>Estimated platform spend (chat + image APIs + Supabase + Vercel)</p>
          </div>
          <div className={styles.billTotal}>
            ${totalWithPlatformUsd.toFixed(2)}
          </div>
        </div>
        <div className={styles.billGrid}>
          <div className={styles.billItem}>
            <span className={styles.billLabel}>Chat estimate</span>
            <span className={styles.billValue}>${billing.chatUsd.toFixed(2)}</span>
          </div>
          <div className={styles.billItem}>
            <span className={styles.billLabel}>Image estimate</span>
            <span className={styles.billValue}>${billing.imageUsd.toFixed(2)}</span>
          </div>
          <div className={styles.billItem}>
            <span className={styles.billLabel}>Supabase base (monthly)</span>
            <span className={styles.billValue}>${supabaseMonthlyUsd.toFixed(2)}</span>
          </div>
          <div className={styles.billItem}>
            <span className={styles.billLabel}>Vercel Pro (monthly)</span>
            <span className={styles.billValue}>${vercelMonthlyUsd.toFixed(2)}</span>
          </div>
          <div className={styles.billItem}>
            <span className={styles.billLabel}>AI + platform total</span>
            <span className={styles.billValue}>${totalWithPlatformUsd.toFixed(2)}</span>
          </div>
          <div className={styles.billItem}>
            <span className={styles.billLabel}>Chats billed (approx)</span>
            <span className={styles.billValue}>{billing.chatTurns}</span>
          </div>
          <div className={styles.billItem}>
            <span className={styles.billLabel}>Images billed (count)</span>
            <span className={styles.billValue}>{billing.imageCount}</span>
          </div>
        </div>
        <p className={styles.billFootnote}>
          Rounded up. Chat cost is estimated from saved message text (approx tokens, conversation replay included).
          Image cost uses per-image estimates because size/quality usage is not stored. Supabase base assumes $25/mo billing cycle.
          Vercel Pro assumes $20/mo.
        </p>
      </section>

      {/* Recent activity */}
      <div className={styles.activitySection}>
        <Link href="/activity" className={styles.sectionTitleLink}>
          <h2 className={styles.sectionTitle}>Your Recent Activity</h2>
        </Link>
        {recentActivity.length === 0 ? (
          <p className={styles.emptyText}>No activity yet. Start by creating a note or chat!</p>
        ) : (
          <div className={styles.activityList}>
            {recentActivity.map((item, i) => (
              <Link key={`${item.type}-${i}`} href={item.href} className={styles.activityItem}>
                <span className={styles.activityIcon}>{item.icon}</span>
                <div className={styles.activityText}>
                  <span className={styles.activityTitle}>{item.title}</span>
                  {item.ownerName && <span className={styles.activityOwner}>By {item.ownerName}</span>}
                </div>
                <span className={styles.activityDate}>
                  {formatActivityDate(item.date, timezone)}
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>

      <section className={styles.changelogSection} aria-label="Recent updates">
        <div className={styles.changelogHeader}>
          <h2 className={styles.sectionTitle}>What&apos;s New</h2>
          <span className={styles.changelogSubtle}>Quick version updates</span>
        </div>
        <div className={styles.changelogList}>
          {HOME_CHANGELOG.map((entry) => (
            <article key={`${entry.dateLabel}-${entry.title}`} className={styles.changelogCard}>
              <div className={styles.changelogTop}>
                <span className={styles.changelogBadge}>{entry.dateLabel}</span>
                <h3 className={styles.changelogTitle}>{entry.title}</h3>
              </div>
              <ul className={styles.changelogItems}>
                {entry.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>
    </div>
  )
}

function formatActivityDate(dateIso: string, timeZone: string): string {
  const date = new Date(dateIso)
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone,
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(date)
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(date)
  }
}

type BillingInput = {
  threads: Array<{ id: string; owner_id: string; model: string }>
  messages: Array<{ thread_id: string; role: 'user' | 'assistant' | 'system'; content: string; created_at: string }>
  threadOwnerRoles: Record<string, UserRole>
  generatedImages: Array<{ model: string | null }>
  pricing: AppBillingSettingsRow | null
}

type AppBillingSettingsRow = {
  billing_openai_gpt4o_input_per_mtok: number
  billing_openai_gpt4o_output_per_mtok: number
  billing_anthropic_sonnet_input_per_mtok: number
  billing_anthropic_sonnet_output_per_mtok: number
  billing_gpt_image_15_per_image: number
  billing_gpt_image_1_per_image: number
  billing_dalle3_per_image: number
  billing_fallback_image_per_image: number
}

function estimateHumanOSCosts(input: BillingInput) {
  const pricingRow = input.pricing
  const CHAT_PRICES_PER_MTOK: Record<string, { input: number; output: number }> = {
    'gpt-4o': {
      input: pricingRow?.billing_openai_gpt4o_input_per_mtok ?? 2.5,
      output: pricingRow?.billing_openai_gpt4o_output_per_mtok ?? 10,
    },
    'claude-sonnet': {
      input: pricingRow?.billing_anthropic_sonnet_input_per_mtok ?? 2,
      output: pricingRow?.billing_anthropic_sonnet_output_per_mtok ?? 10,
    },
    // xAI Grok defaults (approx, based on current xAI dashboard pricing for fast non-reasoning)
    'grok-4-1-fast-non-reasoning': {
      input: 0.2,
      output: 0.5,
    },
    'grok-4-fast-non-reasoning': {
      input: 0.2,
      output: 0.5,
    },
    'grok-4-1-fast-reasoning': {
      input: 0.2,
      output: 0.5,
    },
    'grok-4-fast-reasoning': {
      input: 0.2,
      output: 0.5,
    },
    // Higher-cost Grok tiers
    'grok-4-0709': {
      input: 3,
      output: 15,
    },
    'grok-3': {
      input: 3,
      output: 15,
    },
    'grok-3-mini': {
      input: 0.3,
      output: 0.5,
    },
  }

  // Image rows do not store exact size/quality, so these are conservative per-image estimates.
  const IMAGE_ESTIMATE_PER_IMAGE: Record<string, number> = {
    'gpt-image-1': pricingRow?.billing_gpt_image_1_per_image ?? 0.04,
    'gpt-image-1.5': pricingRow?.billing_gpt_image_15_per_image ?? 0.042,
    'dall-e-3': pricingRow?.billing_dalle3_per_image ?? 0.08,
    // xAI image models (per-image estimates from current xAI pricing page/dashboard)
    'grok-imagine-image': 0.033,
    'grok-imagine-image-pro': 0.033,
    'grok-2-image-1212': 0.07,
  }

  function resolveChatPricing(modelId: string) {
    const exact = CHAT_PRICES_PER_MTOK[modelId]
    if (exact) return exact

    // Legacy alias support and future-proofing for provider families.
    if (modelId === 'grok-2-latest') return CHAT_PRICES_PER_MTOK['grok-4-1-fast-non-reasoning']
    if (modelId.startsWith('gpt-4o')) return CHAT_PRICES_PER_MTOK['gpt-4o']
    if (modelId.startsWith('claude-sonnet')) return CHAT_PRICES_PER_MTOK['claude-sonnet']
    if (modelId.startsWith('grok-4-1-fast') || modelId.startsWith('grok-4-fast')) {
      return CHAT_PRICES_PER_MTOK['grok-4-1-fast-non-reasoning']
    }
    if (modelId.startsWith('grok-3-mini')) return CHAT_PRICES_PER_MTOK['grok-3-mini']
    if (modelId.startsWith('grok-3')) return CHAT_PRICES_PER_MTOK['grok-3']
    if (modelId.startsWith('grok-')) return CHAT_PRICES_PER_MTOK['grok-4-1-fast-non-reasoning']
    return null
  }

  function resolveImageEstimate(modelId: string | null) {
    const model = modelId ?? 'unknown'
    const exact = IMAGE_ESTIMATE_PER_IMAGE[model]
    if (typeof exact === 'number') return exact
    if (model.startsWith('grok-imagine-image')) return IMAGE_ESTIMATE_PER_IMAGE['grok-imagine-image']
    if (model.startsWith('gpt-image-1.5')) return IMAGE_ESTIMATE_PER_IMAGE['gpt-image-1.5']
    if (model.startsWith('gpt-image-1')) return IMAGE_ESTIMATE_PER_IMAGE['gpt-image-1']
    return pricingRow?.billing_fallback_image_per_image ?? 0.05
  }

  const messagesByThread = new Map<string, BillingInput['messages']>()
  for (const message of input.messages) {
    if (!messagesByThread.has(message.thread_id)) {
      messagesByThread.set(message.thread_id, [])
    }
    messagesByThread.get(message.thread_id)!.push(message)
  }

  let chatUsd = 0
  let chatTurns = 0

  for (const thread of input.threads) {
    const pricing = resolveChatPricing(thread.model)
    if (!pricing) continue

    const threadMessages = (messagesByThread.get(thread.id) ?? []).slice().sort(
      (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
    )
    const ownerRole = input.threadOwnerRoles[thread.owner_id] ?? 'partner'
    const systemPromptTokens = approxTokens(getSystemPrompt(ownerRole))

    let historyTokens = 0

    for (const msg of threadMessages) {
      const tokens = approxTokens(msg.content)

      if (msg.role === 'assistant') {
        const inputTokens = systemPromptTokens + historyTokens
        const outputTokens = tokens
        chatUsd += (inputTokens / 1_000_000) * pricing.input
        chatUsd += (outputTokens / 1_000_000) * pricing.output
        chatTurns += 1
        historyTokens += tokens
        continue
      }

      historyTokens += tokens
    }
  }

  let imageUsd = 0
  for (const image of input.generatedImages) {
    imageUsd += resolveImageEstimate(image.model)
  }

  const total = chatUsd + imageUsd
  const totalRoundedUsd = Math.ceil(total * 100) / 100

  return {
    chatUsd,
    imageUsd,
    imageCount: input.generatedImages.length,
    chatTurns,
    totalRoundedUsd,
  }
}

function approxTokens(text: string | null | undefined): number {
  if (!text) return 0
  // Rough heuristic for English text; real usage may vary.
  return Math.ceil(text.length / 4)
}

function QuickCard({ icon, title, href }: { icon: string; title: string; href: string }) {
  return (
    <Link href={href} className={styles.card}>
      <span className={styles.cardIcon}>{icon}</span>
      <span className={styles.cardTitle}>{title}</span>
    </Link>
  )
}

function StatCard({ label, count, icon }: { label: string; count: number; icon: string }) {
  return (
    <div className={styles.stat}>
      <span className={styles.statIcon}>{icon}</span>
      <span className={styles.statCount}>{count}</span>
      <span className={styles.statLabel}>{label}</span>
    </div>
  )
}
