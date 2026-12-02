import { createClient } from './server'
import type { NotificationCategory, UserRole, ThemePreference } from './types'

export type Profile = {
  id: string
  user_id: string
  display_name: string
  role: UserRole
  avatar_url: string | null
  profile_handle: string | null
  profile_status: string | null
  profile_bio: string | null
  profile_banner_url: string | null
  profile_accent_color: string | null
  profile_badges: string[] | null
  favorite_games: string[] | null
  theme_preference: ThemePreference
  timezone_preference: string
  notifications_enabled: boolean
  notification_categories: NotificationCategory[]
  notifications_last_seen_at: string
  nav_order: string[] | null
  custom_bg_enabled: boolean
  custom_bg_color: string
  created_at: string
}

export type ProfileSummary = Pick<
  Profile,
  | 'user_id'
  | 'display_name'
  | 'role'
  | 'avatar_url'
  | 'profile_handle'
  | 'profile_status'
  | 'profile_bio'
  | 'profile_banner_url'
  | 'profile_accent_color'
  | 'profile_badges'
  | 'favorite_games'
>

function coerceProfileSummary(row: Partial<Profile> & { user_id: string; display_name: string; role?: UserRole }): ProfileSummary {
  return {
    user_id: row.user_id,
    display_name: row.display_name,
    role: row.role ?? 'partner',
    avatar_url: row.avatar_url ?? null,
    profile_handle: row.profile_handle ?? null,
    profile_status: row.profile_status ?? null,
    profile_bio: row.profile_bio ?? null,
    profile_banner_url: row.profile_banner_url ?? null,
    profile_accent_color: row.profile_accent_color ?? null,
    profile_badges: Array.isArray(row.profile_badges) ? row.profile_badges : null,
    favorite_games: Array.isArray(row.favorite_games) ? row.favorite_games : null,
  }
}

/**
 * Get the current user's profile from a Server Component.
 * Returns null if not authenticated or profile not found.
 */
export async function getProfile(): Promise<Profile | null> {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) return null

  const { data: profile } = await supabase
    .from('profiles')
    .select('*')
    .eq('user_id', user.id)
    .single()

  return profile as Profile | null
}

/**
 * Get the current authenticated user or throw.
 * Use in server components/actions that require auth.
 */
export async function requireProfile(): Promise<Profile> {
  const profile = await getProfile()
  if (!profile) {
    throw new Error('Authentication required')
  }
  return profile
}

/**
 * Fetch display names for a set of user IDs (used to label shared content).
 */
export async function getProfileNamesByUserIds(userIds: string[]): Promise<Record<string, string>> {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)))
  if (uniqueIds.length === 0) return {}

  const supabase = await createClient()
  const { data } = await supabase
    .from('profiles')
    .select('user_id, display_name')
    .in('user_id', uniqueIds)

  const map: Record<string, string> = {}
  for (const row of data ?? []) {
    map[row.user_id] = row.display_name
  }
  return map
}

/**
 * Fetch avatar URLs for a set of user IDs.
 * Returns raw avatar_url values (may be storage paths or full URLs).
 */
export async function getProfileAvatarsByUserIds(userIds: string[]): Promise<Record<string, string | null>> {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)))
  if (uniqueIds.length === 0) return {}

  const supabase = await createClient()
  const { data } = await supabase
    .from('profiles')
    .select('user_id, avatar_url')
    .in('user_id', uniqueIds)

  const map: Record<string, string | null> = {}
  for (const row of data ?? []) {
    map[row.user_id] = row.avatar_url
  }
  return map
}

/**
 * Fetch private profile-card data for a set of community users.
 * Uses select('*') so older databases still render before the additive profile-card migration is applied.
 */
export async function getProfileSummariesByUserIds(userIds: string[]): Promise<Record<string, ProfileSummary>> {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)))
  if (uniqueIds.length === 0) return {}

  const supabase = await createClient()
  const { data } = await supabase
    .from('profiles')
    .select('*')
    .in('user_id', uniqueIds)

  const map: Record<string, ProfileSummary> = {}
  for (const row of data ?? []) {
    map[row.user_id] = coerceProfileSummary(row as Partial<Profile> & { user_id: string; display_name: string; role?: UserRole })
  }
  return map
}
