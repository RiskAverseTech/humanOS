'use client'

import type React from 'react'
import styles from './profile-card.module.css'

export type HumanProfileCardUser = {
  userId: string
  name: string
  role?: string | null
  badge?: string
  handle?: string | null
  statusText?: string | null
  bio?: string | null
  accentColor?: string | null
  profileBadges?: string[] | null
  favoriteGames?: string[] | null
  avatarUrl?: string | null
  bannerUrl?: string | null
  online?: boolean
}

function cleanList(items?: string[] | null) {
  return (items ?? []).map((item) => item.trim()).filter(Boolean)
}

export function HumanProfileCard({ user }: { user: HumanProfileCardUser }) {
  const accent = user.accentColor && /^#[0-9A-Fa-f]{6}$/.test(user.accentColor)
    ? user.accentColor
    : '#5865f2'
  const badges = cleanList(user.profileBadges)
  const games = cleanList(user.favoriteGames)

  return (
    <article className={styles.card} style={{ '--profile-accent': accent } as React.CSSProperties}>
      <div className={styles.banner}>
        {user.bannerUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={user.bannerUrl} alt="" className={styles.bannerImage} />
        ) : null}
      </div>
      <div className={styles.avatarWrap}>
        <div className={styles.avatar}>
          {user.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={user.avatarUrl} alt="" className={styles.avatarImage} />
          ) : (
            <span>{user.name.charAt(0).toUpperCase()}</span>
          )}
        </div>
        {typeof user.online === 'boolean' && (
          <span className={`${styles.presenceDot} ${user.online ? styles.presenceDotOnline : ''}`} title={user.online ? 'Online' : 'Offline'} />
        )}
      </div>
      <div className={styles.body}>
        <div className={styles.nameRow}>
          <div className={styles.identity}>
            <h3>{user.name}</h3>
            {user.handle && <p>@{user.handle.replace(/^@+/, '')}</p>}
          </div>
          {(user.badge || user.role) && <span className={styles.roleBadge}>{user.badge ?? user.role}</span>}
        </div>

        {user.statusText && <div className={styles.statusText}>{user.statusText}</div>}

        {user.bio && (
          <section className={styles.section}>
            <h4>About</h4>
            <p>{user.bio}</p>
          </section>
        )}

        {badges.length > 0 && (
          <section className={styles.section}>
            <h4>Badges & Interests</h4>
            <div className={styles.chips}>{badges.map((badge) => <span key={badge}>{badge}</span>)}</div>
          </section>
        )}

        {games.length > 0 && (
          <section className={styles.section}>
            <h4>Favorite Games</h4>
            <div className={styles.chips}>{games.map((game) => <span key={game}>{game}</span>)}</div>
          </section>
        )}
      </div>
    </article>
  )
}

export function HumanProfileModal({ user, onClose }: { user: HumanProfileCardUser | null; onClose: () => void }) {
  if (!user) return null

  return (
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-label={`${user.name} profile`}>
      <button type="button" className={styles.backdrop} aria-label="Close profile" onClick={onClose} />
      <div className={styles.modalShell}>
        <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Close profile">
          &times;
        </button>
        <HumanProfileCard user={user} />
      </div>
    </div>
  )
}
