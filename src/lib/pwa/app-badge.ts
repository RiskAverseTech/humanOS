const APP_BADGE_ENABLED_KEY = 'humanos_app_badge_enabled_v1'
const APP_BADGE_UNREAD_KEY = 'humanos_app_badge_unread_v1'

type BadgeNavigator = Navigator & {
  setAppBadge?: (contents?: number) => Promise<void>
  clearAppBadge?: () => Promise<void>
}

function badgeNavigator(): BadgeNavigator | null {
  if (typeof navigator === 'undefined') return null
  return navigator as BadgeNavigator
}

export function supportsAppBadge(): boolean {
  const target = badgeNavigator()
  return typeof target?.setAppBadge === 'function' && typeof target.clearAppBadge === 'function'
}

export function isAppBadgeEnabled(): boolean {
  if (typeof window === 'undefined') return true
  try {
    return window.localStorage.getItem(APP_BADGE_ENABLED_KEY) !== 'false'
  } catch {
    return true
  }
}

export function setAppBadgeEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(APP_BADGE_ENABLED_KEY, String(enabled))
  } catch {
    // The preference is optional when local storage is unavailable.
  }
}

function storeUnreadState(hasUnread: boolean): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(APP_BADGE_UNREAD_KEY, String(hasUnread))
  } catch {
    // The badge can still be updated for the current session.
  }
}

function readUnreadState(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(APP_BADGE_UNREAD_KEY) === 'true'
  } catch {
    return false
  }
}

export async function clearAppBadge(): Promise<void> {
  const target = badgeNavigator()
  if (typeof target?.clearAppBadge !== 'function') return
  try {
    await target.clearAppBadge()
  } catch {
    // Browsers can reject badge changes when permission is unavailable.
  }
}

export async function syncAppBadge(hasUnread: boolean): Promise<void> {
  storeUnreadState(hasUnread)

  if (!isAppBadgeEnabled()) {
    await clearAppBadge()
    return
  }

  const target = badgeNavigator()
  if (!target) return

  try {
    if (hasUnread && typeof target.setAppBadge === 'function') {
      await target.setAppBadge()
    } else if (!hasUnread && typeof target.clearAppBadge === 'function') {
      await target.clearAppBadge()
    }
  } catch {
    // iOS requires notification permission before displaying app badges.
  }
}

export async function resyncAppBadge(): Promise<void> {
  await syncAppBadge(readUnreadState())
}
