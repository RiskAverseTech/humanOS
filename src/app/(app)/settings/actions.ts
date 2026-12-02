'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { normalizeNavOrder } from '@/lib/navigation/nav-order'

type ProfileRow = {
  id: string
  user_id: string
  display_name: string
  role: string
  avatar_url: string | null
  profile_handle: string | null
  profile_status: string | null
  profile_bio: string | null
  profile_banner_url: string | null
  profile_accent_color: string | null
  profile_badges: string[] | null
  favorite_games: string[] | null
  created_at: string
}

type ProfileCardUpdates = {
  display_name?: string
  avatar_url?: string | null
  profile_handle?: string | null
  profile_status?: string | null
  profile_bio?: string | null
  profile_banner_url?: string | null
  profile_accent_color?: string | null
  profile_badges?: string[] | null
  favorite_games?: string[] | null
}

export type AppBillingSettingsRow = {
  id: boolean
  platform_name: string
  child_all_chat_models: boolean
  child_media_generation: boolean
  billing_openai_gpt4o_input_per_mtok: number
  billing_openai_gpt4o_output_per_mtok: number
  billing_anthropic_sonnet_input_per_mtok: number
  billing_anthropic_sonnet_output_per_mtok: number
  billing_gpt_image_15_per_image: number
  billing_gpt_image_1_per_image: number
  billing_dalle3_per_image: number
  billing_fallback_image_per_image: number
  updated_at: string
  updated_by: string | null
}

function normalizeOptionalText(value: string | null | undefined, maxLength: number) {
  if (value === undefined) return undefined
  const trimmed = (value ?? '').trim().slice(0, maxLength)
  return trimmed || null
}

function normalizeStringList(value: string[] | null | undefined, maxItems: number, maxItemLength: number) {
  if (value === undefined) return undefined
  if (!value) return []
  const seen = new Set<string>()
  const next: string[] = []
  for (const raw of value) {
    const item = raw.trim().slice(0, maxItemLength)
    const key = item.toLowerCase()
    if (!item || seen.has(key)) continue
    seen.add(key)
    next.push(item)
    if (next.length >= maxItems) break
  }
  return next
}

function normalizeAccentColor(value: string | null | undefined) {
  if (value === undefined) return undefined
  const trimmed = (value ?? '').trim()
  return /^#[0-9A-Fa-f]{6}$/.test(trimmed) ? trimmed : null
}

function normalizeProfileUpdates<T extends ProfileCardUpdates & {
  theme_preference?: 'light' | 'dark' | 'rose'
  timezone_preference?: string
  notifications_enabled?: boolean
  notification_categories?: Array<'notes' | 'vault' | 'todos' | 'human_chat' | 'ai_chat' | 'images'>
  nav_order?: string[]
}>(updates: T): T {
  return {
    ...updates,
    display_name: normalizeOptionalText(updates.display_name, 60) ?? updates.display_name,
    profile_handle: normalizeOptionalText(updates.profile_handle, 32),
    profile_status: normalizeOptionalText(updates.profile_status, 80),
    profile_bio: normalizeOptionalText(updates.profile_bio, 280),
    profile_banner_url: normalizeOptionalText(updates.profile_banner_url, 240),
    profile_accent_color: normalizeAccentColor(updates.profile_accent_color),
    profile_badges: normalizeStringList(updates.profile_badges, 12, 32),
    favorite_games: normalizeStringList(updates.favorite_games, 12, 40),
  }
}

/** Update shared platform name (any authenticated member) */
export async function updatePlatformName(platformName: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }

  const normalized = platformName.trim().slice(0, 40)
  if (!normalized) return { success: false, error: 'Platform name is required' }

  const admin = createAdminClient()
  const { error } = await admin
    .from('app_settings')
    .update({
      platform_name: normalized,
      updated_at: new Date().toISOString(),
      updated_by: user.id,
    })
    .eq('id', true)

  if (error) return { success: false, error: error.message }

  revalidatePath('/settings')
  revalidatePath('/dashboard')
  revalidatePath('/notes')
  revalidatePath('/vault')
  revalidatePath('/todos')
  revalidatePath('/chat')
  revalidatePath('/channels')
  revalidatePath('/images')
  return { success: true }
}

/** Update the current user's profile */
export async function updateProfile(updates: {
  display_name?: string
  avatar_url?: string | null
  profile_handle?: string | null
  profile_status?: string | null
  profile_bio?: string | null
  profile_banner_url?: string | null
  profile_accent_color?: string | null
  profile_badges?: string[] | null
  favorite_games?: string[] | null
  theme_preference?: 'light' | 'dark' | 'rose'
  timezone_preference?: string
  notifications_enabled?: boolean
  notification_categories?: Array<'notes' | 'vault' | 'todos' | 'human_chat' | 'ai_chat' | 'images'>
  nav_order?: string[]
  custom_bg_enabled?: boolean
  custom_bg_color?: string
}) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }

  const payload = normalizeProfileUpdates(updates)
  if (payload.custom_bg_color !== undefined && !/^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/.test(payload.custom_bg_color)) {
    return { success: false, error: 'Background colour must be a hex colour like #f3f7ff' }
  }
  if (payload.nav_order) {
    payload.nav_order = normalizeNavOrder(payload.nav_order)
  }

  let { error } = await supabase
    .from('profiles')
    .update(payload)
    .eq('user_id', user.id)

  if (error?.message?.includes('timezone_preference') && 'timezone_preference' in updates) {
    const fallbackUpdates = { ...payload }
    delete fallbackUpdates.timezone_preference
    const retry = await supabase
      .from('profiles')
      .update(fallbackUpdates)
      .eq('user_id', user.id)
    error = retry.error
  }

  if (error) {
    return { success: false, error: error.message }
  }

  revalidatePath('/settings')
  revalidatePath('/dashboard')
  revalidatePath('/channels')
  return { success: true }
}

/** Get all members (admin only) */
export async function getHumanMembers(): Promise<ProfileRow[]> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return []

  // Verify admin
  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .single()

  if (!profile || profile.role !== 'admin') return []

  const adminClient = createAdminClient()
  const { data } = await adminClient
    .from('profiles')
    .select('*')
    .order('created_at', { ascending: true })

  return (data ?? []) as ProfileRow[]
}

/** Get pending invitations (admin only) */
export async function getPendingInvitations() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return []

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .single()

  if (!profile || profile.role !== 'admin') return []

  const adminClient = createAdminClient()
  const { data } = await adminClient
    .from('invitations')
    .select('*')
    .is('accepted_at', null)
    .order('created_at', { ascending: false })

  return data ?? []
}

/** Update another user's role (admin only) */
export async function updateUserRole(profileId: string, role: 'admin' | 'partner' | 'child') {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }

  // Verify admin
  const { data: myProfile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .single()

  if (!myProfile || myProfile.role !== 'admin') {
    return { success: false, error: 'Admin only' }
  }

  const adminClient = createAdminClient()
  const { error } = await adminClient
    .from('profiles')
    .update({ role })
    .eq('id', profileId)

  if (error) {
    return { success: false, error: error.message }
  }

  revalidatePath('/settings')
  return { success: true }
}

/** Update another user's profile card fields (admin only) */
export async function updateMemberProfile(profileId: string, updates: ProfileCardUpdates) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }

  const { data: myProfile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .single()

  if (!myProfile || myProfile.role !== 'admin') {
    return { success: false, error: 'Admin only' }
  }

  const adminClient = createAdminClient()
  const { error } = await adminClient
    .from('profiles')
    .update(normalizeProfileUpdates(updates))
    .eq('id', profileId)

  if (error) {
    return { success: false, error: error.message }
  }

  revalidatePath('/settings')
  revalidatePath('/channels')
  return { success: true }
}

/** Revoke a pending invitation (admin only) */
export async function revokeInvitation(invitationId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }

  // Deleted with the caller's own session: row-level security lets only an
  // administrator delete an invitation, so no separate role check can be skipped.
  const { data: removed, error } = await supabase
    .from('invitations')
    .delete()
    .eq('id', invitationId)
    .select('id')
  if (!error && (removed ?? []).length === 0) {
    return { success: false, error: 'Admin only' }
  }

  if (error) {
    return { success: false, error: error.message }
  }

  revalidatePath('/settings')
  return { success: true }
}

/** Update user password */
export async function updatePassword(newPassword: string) {
  const supabase = await createClient()

  const { error } = await supabase.auth.updateUser({
    password: newPassword,
  })

  if (error) {
    return { success: false, error: error.message }
  }

  return { success: true }
}

/** Get billing estimate settings (visible to authenticated users) */
export async function getAppBillingSettings(): Promise<AppBillingSettingsRow | null> {
  const supabase = await createClient()
  const { data } = await supabase
    .from('app_settings')
    .select('*')
    .eq('id', true)
    .single()

  return (data as AppBillingSettingsRow | null) ?? null
}

/** Update billing estimate settings (admin only) */
export async function updateAppBillingSettings(
  updates: Partial<
    Pick<
      AppBillingSettingsRow,
      | 'billing_openai_gpt4o_input_per_mtok'
      | 'billing_openai_gpt4o_output_per_mtok'
      | 'billing_anthropic_sonnet_input_per_mtok'
      | 'billing_anthropic_sonnet_output_per_mtok'
      | 'billing_gpt_image_15_per_image'
      | 'billing_gpt_image_1_per_image'
      | 'billing_dalle3_per_image'
      | 'billing_fallback_image_per_image'
    >
  >
) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }

  const { data: myProfile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .single()

  if (!myProfile || myProfile.role !== 'admin') {
    return { success: false, error: 'Admin only' }
  }

  const payload = {
    ...updates,
    updated_by: user.id,
    updated_at: new Date().toISOString(),
  }

  const { error } = await supabase
    .from('app_settings')
    .update(payload)
    .eq('id', true)

  if (error) return { success: false, error: error.message }

  revalidatePath('/settings')
  revalidatePath('/dashboard')
  return { success: true }
}

/** What the child role may use (admin only). Both switches are off by default. */
export async function updateChildPolicy(policy: { child_all_chat_models: boolean; child_media_generation: boolean }) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }

  const { data: myProfile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .single()
  if (!myProfile || myProfile.role !== 'admin') {
    return { success: false, error: 'Admin only' }
  }

  // The caller's own session: row-level security allows only administrators to update app_settings.
  const { error } = await supabase
    .from('app_settings')
    .update({
      child_all_chat_models: policy.child_all_chat_models === true,
      child_media_generation: policy.child_media_generation === true,
      updated_by: user.id,
      updated_at: new Date().toISOString(),
    })
    .eq('id', true)
  if (error) return { success: false, error: error.message }

  revalidatePath('/settings')
  revalidatePath('/chat')
  revalidatePath('/images')
  return { success: true }
}
