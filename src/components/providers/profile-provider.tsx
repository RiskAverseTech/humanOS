'use client'

import { createContext, useContext, useEffect, type ReactNode } from 'react'
import type { UserRole, ThemePreference } from '@/lib/supabase/types'
import { updateProfile } from '@/app/(app)/settings/actions'

export type ProfileContext = {
  id: string
  userId: string
  displayName: string
  role: UserRole
  avatarUrl: string | null
  platformName?: string
  navOrder?: string[] | null
  themePreference: ThemePreference
  timezonePreference?: string
  customBackgroundEnabled?: boolean
  customBackgroundColor?: string
  /** Administrator settings for the child role; mirrored here for the UI, enforced on the server. */
  childAllChatModels?: boolean
  childMediaGeneration?: boolean
}

const Context = createContext<ProfileContext | null>(null)

export function ProfileProvider({
  profile,
  children,
}: {
  profile: ProfileContext
  children: ReactNode
}) {
  useEffect(() => {
    document.documentElement.dataset.theme = profile.themePreference
    document.body.dataset.theme = profile.themePreference
    applyProfileBackground(profile.customBackgroundEnabled ?? false, profile.customBackgroundColor ?? '#f3f7ff')
  }, [profile.themePreference, profile.customBackgroundEnabled, profile.customBackgroundColor])

  return <Context.Provider value={profile}>{children}</Context.Provider>
}

export function useProfile(): ProfileContext {
  const context = useContext(Context)
  if (!context) {
    throw new Error('useProfile must be used within a ProfileProvider')
  }
  return context
}

/**
 * The background colour lives on the member's profile, so it follows them
 * across devices. Before migration 00034 it lived in this browser's local
 * storage; the first time a browser loads after the upgrade, a colour found
 * there is copied up to the profile once, and local storage is ignored from
 * then on.
 */
function applyProfileBackground(profileEnabled: boolean, profileColor: string) {
  let enabled = profileEnabled
  let color = profileColor
  try {
    if (window.localStorage.getItem('humanos_custom_bg_synced') !== '1') {
      window.localStorage.setItem('humanos_custom_bg_synced', '1')
      const legacyEnabled = window.localStorage.getItem('humanos_custom_bg_enabled') === 'true'
      const legacyColor = normalizeHex(window.localStorage.getItem('humanos_custom_bg_color') || '')
      if (!profileEnabled && legacyEnabled && legacyColor) {
        enabled = true
        color = legacyColor
        void updateProfile({ custom_bg_enabled: true, custom_bg_color: legacyColor })
      }
    }
  } catch {
    // ignore localStorage access issues
  }
  applyCustomBackground(enabled, color)
}

function applyCustomBackground(enabled: boolean, color: string) {
  const root = document.documentElement
  const body = document.body
  if (!enabled) {
    delete root.dataset.customBg
    delete body.dataset.customBg
    root.style.removeProperty('--user-custom-bg')
    root.style.removeProperty('--user-custom-bg-secondary')
    root.style.removeProperty('--user-custom-surface')
    root.style.removeProperty('--user-custom-surface-hover')
    root.style.removeProperty('--user-custom-border')
    return
  }

  const normalized = normalizeHex(color) ?? '#f3f7ff'
  const rgb = hexToRgb(normalized)
  if (!rgb) return

  root.dataset.customBg = 'on'
  body.dataset.customBg = 'on'
  root.style.setProperty('--user-custom-bg', normalized)
  root.style.setProperty('--user-custom-bg-secondary', mixRgb(rgb, { r: 255, g: 255, b: 255 }, 0.14))
  root.style.setProperty('--user-custom-surface', mixRgb(rgb, { r: 255, g: 255, b: 255 }, 0.32))
  root.style.setProperty('--user-custom-surface-hover', mixRgb(rgb, { r: 255, g: 255, b: 255 }, 0.22))
  root.style.setProperty('--user-custom-border', mixRgb(rgb, { r: 255, g: 255, b: 255 }, 0.46))
}

function normalizeHex(value: string): string | null {
  const raw = value.trim()
  if (!/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(raw)) return null
  if (raw.length === 4) {
    return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`.toLowerCase()
  }
  return raw.toLowerCase()
}

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const normalized = normalizeHex(hex)
  if (!normalized) return null
  const int = Number.parseInt(normalized.slice(1), 16)
  return {
    r: (int >> 16) & 255,
    g: (int >> 8) & 255,
    b: int & 255,
  }
}

function mixRgb(
  base: { r: number; g: number; b: number },
  target: { r: number; g: number; b: number },
  targetWeight: number
): string {
  const w = Math.max(0, Math.min(1, targetWeight))
  const r = Math.round(base.r * (1 - w) + target.r * w)
  const g = Math.round(base.g * (1 - w) + target.g * w)
  const b = Math.round(base.b * (1 - w) + target.b * w)
  return `rgb(${r}, ${g}, ${b})`
}
