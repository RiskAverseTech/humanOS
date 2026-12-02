import { notFound } from 'next/navigation'
import { getProfile, getProfileNamesByUserIds, getProfileAvatarsByUserIds, getProfileSummariesByUserIds } from '@/lib/supabase/profile'
import { getAiProfileCard } from '@/lib/ai/profile-cards'
import { getThread, getThreads, getMessages, getChatMessageReactions, getLatestMessageAtByThreadIds } from '../actions'
import { ChatLayout } from '../chat-layout'
import { ChatMessages } from '@/components/chat/chat-messages'
import { HumanChatMembersPanel } from '@/app/(app)/channels/members-panel'
import { getHumanChannels } from '@/app/(app)/channels/actions'

type Props = {
  params: Promise<{ id: string }>
}

export default async function ChatThreadPage({ params }: Props) {
  const { id } = await params
  const [thread, threads, archivedThreads, messages, currentProfile, humanChannels] = await Promise.all([
    getThread(id),
    getThreads(),
    getThreads({ archived: true }),
    getMessages(id),
    getProfile(),
    getHumanChannels(),
  ])

  if (!thread) {
    notFound()
  }

  const latestMessageAtByThreadId = await getLatestMessageAtByThreadIds(threads.map((t) => t.id))

  // Collect all user IDs: thread owners + message senders
  const allUserIds = Array.from(new Set([
    thread.owner_id,
    ...threads.map((t) => t.owner_id),
    ...archivedThreads.map((t) => t.owner_id),
    ...messages.filter((m) => m.sender_id).map((m) => m.sender_id!),
    ...(currentProfile?.user_id ? [currentProfile.user_id] : []),
  ]))

  const [threadOwnerNames, memberAvatars, memberProfiles] = await Promise.all([
    getProfileNamesByUserIds(allUserIds),
    getProfileAvatarsByUserIds(allUserIds),
    getProfileSummariesByUserIds(allUserIds),
  ])
  const aiProfile = getAiProfileCard(thread.model)

  const humanParticipantIds = Array.from(
    new Set([
      ...(messages.map((m) => m.sender_id).filter(Boolean) as string[]),
      ...(currentProfile?.user_id ? [currentProfile.user_id] : []),
    ])
  )

  const humanParticipants = humanParticipantIds
    .map((userId) => ({
      userId,
      name: memberProfiles[userId]?.display_name ?? threadOwnerNames[userId] ?? 'Unknown',
      role: memberProfiles[userId]?.role ?? null,
      avatarUrl: memberProfiles[userId]?.avatar_url ?? memberAvatars[userId] ?? null,
      bannerUrl: memberProfiles[userId]?.profile_banner_url ?? null,
      handle: memberProfiles[userId]?.profile_handle ?? null,
      statusText: memberProfiles[userId]?.profile_status ?? null,
      bio: memberProfiles[userId]?.profile_bio ?? null,
      accentColor: memberProfiles[userId]?.profile_accent_color ?? null,
      profileBadges: memberProfiles[userId]?.profile_badges ?? null,
      favoriteGames: memberProfiles[userId]?.favorite_games ?? null,
      badge: userId === thread.owner_id ? 'Owner' : undefined,
    }))

  const aiParticipants = [
    ...humanParticipants,
    {
      userId: aiProfile.userId,
      name: aiProfile.name,
      role: aiProfile.role,
      avatarUrl: aiProfile.avatarUrl,
      bannerUrl: aiProfile.bannerUrl,
      handle: aiProfile.handle,
      statusText: aiProfile.statusText,
      bio: aiProfile.bio,
      accentColor: aiProfile.accentColor,
      profileBadges: aiProfile.profileBadges,
      favoriteGames: aiProfile.favoriteGames,
      badge: 'AI',
    },
  ].sort((a, b) => {
    const rank = (badge?: string) => (badge === 'Owner' ? 0 : badge === 'AI' ? 1 : 2)
    const diff = rank(a.badge) - rank(b.badge)
    return diff !== 0 ? diff : a.name.localeCompare(b.name)
  })

  const reactions = await getChatMessageReactions(messages.map((m) => m.id))
  const reactionsByMessageId = reactions.reduce<Record<string, Array<{ emoji: string; userId: string }>>>((acc, row) => {
    if (!acc[row.message_id]) acc[row.message_id] = []
    acc[row.message_id].push({ emoji: row.emoji, userId: row.user_id })
    return acc
  }, {})

  return (
    <ChatLayout
      threads={threads}
      archivedThreads={archivedThreads}
      threadOwnerNames={threadOwnerNames}
      latestMessageAtByThreadId={latestMessageAtByThreadId}
      rightSidebar={<HumanChatMembersPanel members={aiParticipants} />}
    >
      <ChatMessages
        thread={thread}
        initialMessages={messages}
        threadOwnerName={threadOwnerNames[thread.owner_id]}
        memberNames={threadOwnerNames}
        memberAvatars={memberAvatars}
        memberProfiles={memberProfiles}
        aiProfile={aiProfile}
        reactionsByMessageId={reactionsByMessageId}
        availableAiThreads={threads.map((t) => ({ id: t.id, title: t.title }))}
        availableHumanChannels={humanChannels.map((c) => ({ id: c.id, name: c.name }))}
      />
    </ChatLayout>
  )
}
