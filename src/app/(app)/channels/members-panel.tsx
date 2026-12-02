'use client'

import { useEffect, useState } from 'react'
import { createClient as createBrowserSupabaseClient } from '@/lib/supabase/client'
import { useProfile } from '@/components/providers/profile-provider'
import { HumanProfileModal, type HumanProfileCardUser } from './profile-card'
import styles from './members-panel.module.css'

type Member = {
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
}

export function HumanChatMembersPanel({
  members,
}: {
  members: Member[]
}) {
  const profile = useProfile()
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({})
  const [signedBannerUrls, setSignedBannerUrls] = useState<Record<string, string>>({})
  const [onlineMap, setOnlineMap] = useState<Record<string, boolean>>({})
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    async function load() {
      const supabase = createBrowserSupabaseClient()
      const next: Record<string, string> = {}
      const nextBanners: Record<string, string> = {}
      for (const member of members) {
        const raw = member.avatarUrl
        if (raw) {
          if (/^https?:\/\//i.test(raw) || raw.startsWith('/')) {
            next[member.userId] = raw
          } else {
            const { data } = await supabase.storage.from('avatars').createSignedUrl(raw, 3600)
            if (data?.signedUrl) next[member.userId] = data.signedUrl
          }
        }
        const banner = member.bannerUrl
        if (banner) {
          if (/^https?:\/\//i.test(banner) || banner.startsWith('/')) {
            nextBanners[member.userId] = banner
          } else {
            const { data } = await supabase.storage.from('avatars').createSignedUrl(banner, 3600)
            if (data?.signedUrl) nextBanners[member.userId] = data.signedUrl
          }
        }
      }
      if (active) {
        setSignedUrls(next)
        setSignedBannerUrls(nextBanners)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [members])

  useEffect(() => {
    let cancelled = false
    const memberUserIds = members
      .map((m) => m.userId)
      .filter((id) => /^[0-9a-f-]{36}$/i.test(id))
    if (memberUserIds.length === 0) return

    async function heartbeat() {
      try {
        await fetch('/api/presence', { method: 'POST' })
      } catch {
        // ignore
      }
    }

    async function loadPresence() {
      try {
        const q = encodeURIComponent(memberUserIds.join(','))
        const res = await fetch(`/api/presence?userIds=${q}`, { cache: 'no-store' })
        if (!res.ok) return
        const data = await res.json() as { statuses: Record<string, { online: boolean }> }
        if (cancelled) return
        const next: Record<string, boolean> = {}
        for (const id of memberUserIds) next[id] = !!data.statuses?.[id]?.online
        next[profile.userId] = true
        setOnlineMap(next)
      } catch {
        // ignore
      }
    }

    void heartbeat()
    void loadPresence()
    const heartbeatInterval = window.setInterval(() => { void heartbeat() }, 30000)
    const pollInterval = window.setInterval(() => { void loadPresence() }, 15000)
    return () => {
      cancelled = true
      window.clearInterval(heartbeatInterval)
      window.clearInterval(pollInterval)
    }
  }, [members, profile.userId])

  const onlineCount = members.filter((m) => !!onlineMap[m.userId]).length
  const selectedMember = members.find((member) => member.userId === selectedUserId)
  const selectedProfile: HumanProfileCardUser | null = selectedMember ? {
    userId: selectedMember.userId,
    name: selectedMember.name,
    role: selectedMember.role,
    badge: selectedMember.badge,
    handle: selectedMember.handle,
    statusText: selectedMember.statusText,
    bio: selectedMember.bio,
    accentColor: selectedMember.accentColor,
    profileBadges: selectedMember.profileBadges,
    favoriteGames: selectedMember.favoriteGames,
    avatarUrl: signedUrls[selectedMember.userId] ?? null,
    bannerUrl: signedBannerUrls[selectedMember.userId] ?? null,
    online: selectedMember.badge === 'AI' || selectedMember.badge === 'Bot' ? undefined : !!onlineMap[selectedMember.userId],
  } : null

  return (
    <div className={styles.panel}>
      <div className={styles.header}>
        <h3 className={styles.title}>In This Chat</h3>
        <p className={styles.subtitle}>
          {members.length} member{members.length === 1 ? '' : 's'} • {onlineCount} online
        </p>
      </div>

      <div className={styles.list}>
        {members.map((member) => (
          <div key={member.userId} className={styles.item}>
            <button
              type="button"
              className={styles.avatar}
              onClick={() => member.badge === 'Bot' ? undefined : setSelectedUserId(member.userId)}
              aria-label={`Open ${member.name} profile`}
            >
              {signedUrls[member.userId] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={signedUrls[member.userId]} alt="" className={styles.avatarImg} />
              ) : member.badge === 'Bot' ? (
                member.name.toLowerCase().includes('time') ? '🕒' : '🌤️'
              ) : (
                member.name.charAt(0).toUpperCase()
              )}
            </button>
            <div className={styles.avatarPopover} role="tooltip" aria-hidden="true">
              <div className={styles.avatarPopoverPreview}>
                {signedUrls[member.userId] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={signedUrls[member.userId]} alt="" className={styles.avatarPopoverImg} />
                ) : (
                  <span className={styles.avatarPopoverInitial}>{member.name.charAt(0).toUpperCase()}</span>
                )}
              </div>
              <div className={styles.avatarPopoverMeta}>
                <span className={styles.avatarPopoverName}>{member.name}</span>
                {member.badge !== 'AI' && member.badge !== 'Bot' && (
                  <span className={`${styles.avatarPopoverStatus} ${onlineMap[member.userId] ? styles.avatarPopoverStatusOnline : ''}`}>
                    {onlineMap[member.userId] ? 'Online' : 'Offline'}
                  </span>
                )}
                {member.badge && <span className={styles.avatarPopoverBadge}>{member.badge}</span>}
                {member.details?.length ? (
                  <div className={styles.avatarPopoverDetails}>
                    {member.details.map((line) => (
                      <span key={`${member.userId}-${line}`}>{line}</span>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
            <div className={styles.nameWrap}>
              <button
                type="button"
                className={styles.name}
                onClick={() => member.badge === 'Bot' ? undefined : setSelectedUserId(member.userId)}
              >
                {member.name}
              </button>
              {member.badge !== 'AI' && member.badge !== 'Bot' && (
                <span
                  className={`${styles.status} ${onlineMap[member.userId] ? styles.statusOnline : ''}`}
                  title={onlineMap[member.userId] ? 'Online now' : 'Offline'}
                >
                  {onlineMap[member.userId] ? 'Online' : 'Offline'}
                </span>
              )}
            </div>
            {member.badge && <span className={styles.badge}>{member.badge}</span>}
            {member.badge === 'Bot' && member.name.toLowerCase().includes('time') && member.details?.length ? (
              <div className={styles.inlineDetails}>
                {member.details.map((line) => {
                  const isCommand = line.toLowerCase().startsWith('commands:')
                  return (
                    <span
                      key={`${member.userId}-inline-${line}`}
                      className={isCommand ? styles.inlineDetailsCommand : styles.inlineDetailsClock}
                    >
                      {line}
                    </span>
                  )
                })}
              </div>
            ) : null}
          </div>
        ))}
      </div>
      <HumanProfileModal user={selectedProfile} onClose={() => setSelectedUserId(null)} />
    </div>
  )
}
