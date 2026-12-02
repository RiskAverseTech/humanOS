import { notFound } from 'next/navigation'
import { HumanChatRoom } from '../room-loader'
import { getProfile, getProfileNamesByUserIds, getProfileAvatarsByUserIds, getProfileSummariesByUserIds } from '@/lib/supabase/profile'
import { HumanChatMembersPanel } from '../members-panel'
import { HumanChatShell } from '../shell'
import { getHumanChannel, getHumanChannelAccessConfig, getHumanChannels, getArchivedHumanChannels, getHumanMessages, getHumanMessageReactions } from '../actions'
import { getThreads } from '@/app/(app)/chat/actions'

type Props = {
  params: Promise<{ id: string }>
}

export default async function HumanChatChannelPage({ params }: Props) {
  const { id } = await params
  const [channel, channels, archivedChannels, messages, currentProfile, aiThreads] = await Promise.all([
    getHumanChannel(id, { includeArchived: true }),
    getHumanChannels(),
    getArchivedHumanChannels(),
    getHumanMessages(id),
    getProfile(),
    getThreads(),
  ])

  if (!channel) notFound()

  const accessConfig = await getHumanChannelAccessConfig(id)

  const allUserIds = [
    channel?.owner_id,
    ...channels.map((c) => c.owner_id),
    ...archivedChannels.map((c) => c.owner_id),
    ...messages.map((m) => m.author_id),
  ].filter(Boolean) as string[]

  const [ownerNames, ownerAvatars, ownerProfiles] = await Promise.all([
    getProfileNamesByUserIds(allUserIds),
    getProfileAvatarsByUserIds(allUserIds),
    getProfileSummariesByUserIds(allUserIds),
  ])

  const participantIds = Array.from(new Set([channel.owner_id, ...messages.map((m) => m.author_id)]))
  if (currentProfile?.user_id && !participantIds.includes(currentProfile.user_id)) {
    participantIds.push(currentProfile.user_id)
  }
  const participants: Array<{
    userId: string
    name: string
    role?: string | null
    avatarUrl: string | null
    bannerUrl?: string | null
    handle?: string | null
    statusText?: string | null
    bio?: string | null
    accentColor?: string | null
    profileBadges?: string[] | null
    favoriteGames?: string[] | null
    badge?: string
    details?: string[]
  }> = participantIds
    .filter((userId): userId is string => Boolean(userId))
    .map((userId) => {
      const profileSummary = ownerProfiles[userId]
      return {
        userId,
        name: profileSummary?.display_name ?? ownerNames[userId] ?? 'Unknown',
        role: profileSummary?.role ?? null,
        avatarUrl: profileSummary?.avatar_url ?? ownerAvatars[userId] ?? null,
        bannerUrl: profileSummary?.profile_banner_url ?? null,
        handle: profileSummary?.profile_handle ?? null,
        statusText: profileSummary?.profile_status ?? null,
        bio: profileSummary?.profile_bio ?? null,
        accentColor: profileSummary?.profile_accent_color ?? null,
        profileBadges: profileSummary?.profile_badges ?? null,
        favoriteGames: profileSummary?.favorite_games ?? null,
        badge: userId === channel.owner_id ? 'Owner' : undefined,
      }
    })
    .sort((a, b) => {
      if (a.badge === 'Owner' && b.badge !== 'Owner') return -1
      if (a.badge !== 'Owner' && b.badge === 'Owner') return 1
      return a.name.localeCompare(b.name)
    })
  if (channel.weather_bot_enabled) {
    const weatherDetails = await getWeatherBotHoverDetails(channel.weather_zip)
    participants.push({
      userId: `bot:weather:${channel.id}`,
      name: 'Weather Bot',
      avatarUrl: null,
      badge: 'Bot',
      details: weatherDetails,
    })
  }
  if (channel.time_bot_enabled) {
    const timeDetails = await getTimeBotHoverDetails((channel.time_bot_favorites ?? []) as string[])
    participants.push({
      userId: `bot:time:${channel.id}`,
      name: 'Time Bot',
      avatarUrl: null,
      badge: 'Bot',
      details: timeDetails,
    })
  }

  const reactions = await getHumanMessageReactions(messages.map((m) => m.id))
  const reactionsByMessageId = reactions.reduce<Record<string, Array<{ emoji: string; userId: string }>>>((acc, row) => {
    if (!acc[row.message_id]) acc[row.message_id] = []
    acc[row.message_id].push({ emoji: row.emoji, userId: row.user_id })
    return acc
  }, {})

  return (
    <HumanChatShell
      channels={channels}
      archivedChannels={archivedChannels}
      rightSidebar={<HumanChatMembersPanel members={participants} />}
    >
      <HumanChatRoom
        channel={channel}
        messages={messages}
        ownerNames={ownerNames}
        ownerAvatars={ownerAvatars}
        ownerProfiles={ownerProfiles}
        reactionsByMessageId={reactionsByMessageId}
        accessConfig={accessConfig}
        availableHumanChannels={channels.map((c) => ({ id: c.id, name: c.name }))}
        availableAiThreads={aiThreads.map((t) => ({ id: t.id, title: t.title }))}
      />
    </HumanChatShell>
  )
}

async function getTimeBotHoverDetails(favorites: string[]): Promise<string[]> {
  const picks = favorites.map((x) => x.trim()).filter(Boolean).slice(0, 3)
  if (picks.length === 0) {
    return [
      'Add with /timefav add Tokyo',
    ]
  }
  const lines: string[] = []
  for (const place of picks) {
    try {
      const geoRes = await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(place)}&count=1&language=en&format=json`,
        { cache: 'no-store' }
      )
      if (!geoRes.ok) continue
      const geoJson = await geoRes.json() as {
        results?: Array<{ name?: string; admin1?: string; country?: string; timezone?: string }>
      }
      const result = geoJson.results?.[0]
      if (!result?.timezone) continue
      const now = new Intl.DateTimeFormat('en-US', {
        timeZone: result.timezone,
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
        timeZoneName: 'short',
      }).format(new Date())
      lines.push(`${[result.name, result.country].filter(Boolean).join(', ')} • ${now}`)
    } catch {
      // Skip unavailable entries in the sidebar details
    }
  }

  if (lines.length === 0) {
    return [
      'No favorite clocks available right now',
    ]
  }
  return lines
}

async function getWeatherBotHoverDetails(zip: string | null | undefined): Promise<string[]> {
  const cleanZip = (zip ?? '').trim()
  if (!/^\d{5}$/.test(cleanZip)) {
    return [
      'Home ZIP not set',
      'Set it with /setzip 28277',
      'Use /weather or /forecast 7',
    ]
  }

  try {
    const geoRes = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cleanZip)}&count=1&country=US&language=en&format=json`,
      { cache: 'no-store' }
    )
    if (!geoRes.ok) {
      return [
        `Home ZIP: ${cleanZip}`,
        'Live weather unavailable right now',
        'Try /weather in chat',
      ]
    }
    const geoJson = await geoRes.json() as {
      results?: Array<{ latitude: number; longitude: number; name?: string; admin1?: string }>
    }
    const location = geoJson.results?.[0]
    if (!location) {
      return [
        `Home ZIP: ${cleanZip}`,
        'Could not resolve ZIP',
        'Set again with /setzip 28277',
      ]
    }

    const wxRes = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${location.latitude}&longitude=${location.longitude}&current=temperature_2m,weather_code&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=auto`,
      { cache: 'no-store' }
    )
    if (!wxRes.ok) {
      return [
        `Home ZIP: ${cleanZip}`,
        `${location.name ?? ''} ${location.admin1 ?? ''}`.trim(),
        'Live weather unavailable right now',
      ]
    }
    const wxJson = await wxRes.json() as { current?: { temperature_2m?: number; weather_code?: number } }
    const condition = weatherCodeToLabel(wxJson.current?.weather_code)
    const temp = wxJson.current?.temperature_2m
    return [
      `Home ZIP: ${cleanZip}`,
      [location.name, location.admin1].filter(Boolean).join(', '),
      temp !== undefined ? `Now: ${Math.round(temp)}°F • ${condition}` : `Now: ${condition}`,
      'Commands: /weather, /forecast 7, /forecast 10001 5',
    ]
  } catch {
    return [
      `Home ZIP: ${cleanZip}`,
      'Live weather unavailable right now',
      'Try /weather in chat',
    ]
  }
}

function weatherCodeToLabel(code: number | null | undefined): string {
  switch (code) {
    case 0: return 'Clear'
    case 1: return 'Mostly clear'
    case 2: return 'Partly cloudy'
    case 3: return 'Overcast'
    case 45:
    case 48: return 'Fog'
    case 51:
    case 53:
    case 55: return 'Drizzle'
    case 61:
    case 63:
    case 65: return 'Rain'
    case 71:
    case 73:
    case 75: return 'Snow'
    case 80:
    case 81:
    case 82: return 'Showers'
    case 95:
    case 96:
    case 99: return 'Thunderstorms'
    default: return 'Unknown conditions'
  }
}
