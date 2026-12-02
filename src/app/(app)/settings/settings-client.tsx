'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { Profile } from '@/lib/supabase/profile'
import type { NotificationCategory } from '@/lib/supabase/types'
import { optimizeImageUpload } from '@/lib/media/client-image'
import { NAV_ORDER_OPTIONS, type NavOrderId, normalizeNavOrder, readNavOrder, writeNavOrder } from '@/lib/navigation/nav-order'
import {
  clearAppBadge,
  isAppBadgeEnabled,
  resyncAppBadge,
  setAppBadgeEnabled,
  supportsAppBadge,
} from '@/lib/pwa/app-badge'
import { createClient as createBrowserSupabaseClient } from '@/lib/supabase/client'
import {
  updateProfile,
  updatePlatformName,
  updateChildPolicy,
  updatePassword,
  updateAppBillingSettings,
  updateMemberProfile,
  updateUserRole,
  revokeInvitation,
  type AppBillingSettingsRow,
} from './actions'
import styles from './settings.module.css'

const NOTIFICATION_CATEGORY_OPTIONS: Array<{ id: NotificationCategory; label: string }> = [
  { id: 'notes', label: 'Notes' },
  { id: 'vault', label: 'Documents / Vault' },
  { id: 'todos', label: 'To Dos' },
  { id: 'human_chat', label: 'Human Chat' },
  { id: 'ai_chat', label: 'AI Chat' },
  { id: 'images', label: 'Media' },
]

const TIMEZONE_OPTIONS = [
  { id: 'America/New_York', label: 'Eastern (EST/EDT)' },
  { id: 'America/Chicago', label: 'Central (CST/CDT)' },
  { id: 'America/Denver', label: 'Mountain (MST/MDT)' },
  { id: 'America/Los_Angeles', label: 'Pacific (PST/PDT)' },
  { id: 'America/Phoenix', label: 'Arizona (MST)' },
  { id: 'America/Anchorage', label: 'Alaska (AKST/AKDT)' },
  { id: 'Pacific/Honolulu', label: 'Hawaii (HST)' },
  { id: 'UTC', label: 'UTC' },
] as const

const DEFAULT_CUSTOM_BG_COLOR = '#f3f7ff'
const DEFAULT_PROFILE_ACCENT = '#5865f2'

function parseProfileList(value: string) {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

type SettingsClientProps = {
  profile: Profile
  members: Array<{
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
  }>
  invitations: Array<{
    id: string
    email: string
    role: string
    token: string
    created_at: string
  }>
  billingSettings: AppBillingSettingsRow | null
}

export function SettingsClient({ profile, members, invitations, billingSettings }: SettingsClientProps) {
  const router = useRouter()

  return (
    <div className={styles.container}>
      <h1 className={styles.title}>Settings</h1>

      <ProfileSection profile={profile} />
      <PasswordSection />
      {profile.role === 'admin' && billingSettings && <BillingEstimateSection initialSettings={billingSettings} />}
      {profile.role === 'admin' && billingSettings && <ChildPolicySection initialSettings={billingSettings} />}

      {profile.role === 'admin' && (
        <>
          <HumanMembersSection members={members} currentUserId={profile.user_id} />
          <InviteSection />
          <PendingInvitesSection invitations={invitations} onRefresh={() => router.refresh()} />
        </>
      )}
    </div>
  )
}

function ChildPolicySection({ initialSettings }: { initialSettings: AppBillingSettingsRow }) {
  const router = useRouter()
  const [allChatModels, setAllChatModels] = useState(Boolean(initialSettings.child_all_chat_models))
  const [mediaGeneration, setMediaGeneration] = useState(Boolean(initialSettings.child_media_generation))
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setMessage('')
    const result = await updateChildPolicy({
      child_all_chat_models: allChatModels,
      child_media_generation: mediaGeneration,
    })
    setMessage(result.success ? 'Child account settings updated!' : result.error || 'Failed')
    setSaving(false)
    if (result.success) router.refresh()
  }

  return (
    <section className={styles.section}>
      <h2 className={styles.sectionTitle}>Child Accounts</h2>
      <p className={styles.sectionHint}>
        Members with the Child role get one text model (Claude) and no image or video generation unless you turn
        these on. The limits are enforced on the server. Safety instructions are added to every model for child
        accounts, but no instruction guarantees child-safe output, so review each provider&apos;s moderation before
        widening access.
      </p>
      <form onSubmit={handleSave}>
        <label className={styles.checkboxRow}>
          <input type="checkbox" checked={allChatModels} onChange={(e) => setAllChatModels(e.target.checked)} />
          <span>Let child accounts choose any chat model</span>
        </label>
        <label className={styles.checkboxRow}>
          <input type="checkbox" checked={mediaGeneration} onChange={(e) => setMediaGeneration(e.target.checked)} />
          <span>Let child accounts generate images and video</span>
        </label>
        <div className={styles.field}>
          <button type="submit" className={styles.primaryBtn} disabled={saving}>
            {saving ? 'Saving...' : 'Save'}
          </button>
          {message && (
            <span className={message.includes('updated') ? styles.successText : styles.errorText}>{message}</span>
          )}
        </div>
      </form>
    </section>
  )
}

function BillingEstimateSection({ initialSettings }: { initialSettings: AppBillingSettingsRow }) {
  const [form, setForm] = useState(initialSettings)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')

  function updateField<K extends keyof AppBillingSettingsRow>(key: K, value: number) {
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setMessage('')
    const result = await updateAppBillingSettings({
      billing_openai_gpt4o_input_per_mtok: form.billing_openai_gpt4o_input_per_mtok,
      billing_openai_gpt4o_output_per_mtok: form.billing_openai_gpt4o_output_per_mtok,
      billing_anthropic_sonnet_input_per_mtok: form.billing_anthropic_sonnet_input_per_mtok,
      billing_anthropic_sonnet_output_per_mtok: form.billing_anthropic_sonnet_output_per_mtok,
      billing_gpt_image_15_per_image: form.billing_gpt_image_15_per_image,
      billing_gpt_image_1_per_image: form.billing_gpt_image_1_per_image,
      billing_dalle3_per_image: form.billing_dalle3_per_image,
      billing_fallback_image_per_image: form.billing_fallback_image_per_image,
    })
    setMessage(result.success ? 'Billing estimate settings updated.' : result.error || 'Failed')
    setSaving(false)
  }

  return (
    <section className={styles.section}>
      <h2 className={styles.sectionTitle}>Billing Estimate Settings</h2>
      <form onSubmit={handleSave} className={styles.form}>
        <div className={styles.inlineFields}>
          <BillingField label="GPT-4o Input / MTok" value={form.billing_openai_gpt4o_input_per_mtok} onChange={(v) => updateField('billing_openai_gpt4o_input_per_mtok', v)} />
          <BillingField label="GPT-4o Output / MTok" value={form.billing_openai_gpt4o_output_per_mtok} onChange={(v) => updateField('billing_openai_gpt4o_output_per_mtok', v)} />
        </div>
        <div className={styles.inlineFields}>
          <BillingField label="Claude Sonnet Input / MTok" value={form.billing_anthropic_sonnet_input_per_mtok} onChange={(v) => updateField('billing_anthropic_sonnet_input_per_mtok', v)} />
          <BillingField label="Claude Sonnet Output / MTok" value={form.billing_anthropic_sonnet_output_per_mtok} onChange={(v) => updateField('billing_anthropic_sonnet_output_per_mtok', v)} />
        </div>
        <div className={styles.inlineFields}>
          <BillingField label="GPT Image 1.5 / image" value={form.billing_gpt_image_15_per_image} onChange={(v) => updateField('billing_gpt_image_15_per_image', v)} />
          <BillingField label="GPT Image 1 / image" value={form.billing_gpt_image_1_per_image} onChange={(v) => updateField('billing_gpt_image_1_per_image', v)} />
        </div>
        <div className={styles.inlineFields}>
          <BillingField label="DALL-E 3 / image" value={form.billing_dalle3_per_image} onChange={(v) => updateField('billing_dalle3_per_image', v)} />
          <BillingField label="Fallback / image" value={form.billing_fallback_image_per_image} onChange={(v) => updateField('billing_fallback_image_per_image', v)} />
        </div>
        <div className={styles.actions}>
          <button type="submit" className={styles.primaryBtn} disabled={saving}>
            {saving ? 'Saving...' : 'Save Billing Settings'}
          </button>
          {message && <span className={styles.message}>{message}</span>}
        </div>
      </form>
    </section>
  )
}

function BillingField({
  label,
  value,
  onChange,
}: {
  label: string
  value: number
  onChange: (value: number) => void
}) {
  return (
    <div className={styles.field}>
      <label className={styles.label}>{label}</label>
      <input
        type="number"
        step="0.001"
        min="0"
        className={styles.input}
        value={Number.isFinite(value) ? value : 0}
        onChange={(e) => onChange(Math.max(0, Number(e.target.value)))}
      />
    </div>
  )
}

function ProfileSection({ profile }: { profile: Profile }) {
  const router = useRouter()
  const [displayName, setDisplayName] = useState(profile.display_name)
  const [profileHandle, setProfileHandle] = useState(profile.profile_handle ?? '')
  const [profileStatus, setProfileStatus] = useState(profile.profile_status ?? '')
  const [profileBio, setProfileBio] = useState(profile.profile_bio ?? '')
  const [profileAccentColor, setProfileAccentColor] = useState(profile.profile_accent_color ?? DEFAULT_PROFILE_ACCENT)
  const [profileBadgesText, setProfileBadgesText] = useState((profile.profile_badges ?? []).join(', '))
  const [favoriteGamesText, setFavoriteGamesText] = useState((profile.favorite_games ?? []).join(', '))
  const [themePreference, setThemePreference] = useState(profile.theme_preference)
  const [timezonePreference, setTimezonePreference] = useState(profile.timezone_preference || 'America/New_York')
  const [customBackgroundEnabled, setCustomBackgroundEnabled] = useState(Boolean(profile.custom_bg_enabled))
  const [customBackgroundColor, setCustomBackgroundColor] = useState(
    normalizeHexColor(profile.custom_bg_color || '') || DEFAULT_CUSTOM_BG_COLOR
  )
  const [notificationsEnabled, setNotificationsEnabled] = useState(profile.notifications_enabled ?? true)
  const [notificationCategories, setNotificationCategories] = useState<NotificationCategory[]>(
    profile.notification_categories?.length
      ? profile.notification_categories
      : NOTIFICATION_CATEGORY_OPTIONS.map((o) => o.id)
  )
  const [appBadgeAvailable, setAppBadgeAvailable] = useState(false)
  const [appBadgePermission, setAppBadgePermission] = useState<NotificationPermission | 'unsupported'>('unsupported')
  const [appBadgeEnabled, setAppBadgeEnabledState] = useState(false)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [platformName, setPlatformName] = useState('HumanOS')
  const [platformNameSaving, setPlatformNameSaving] = useState(false)
  const [platformNameMessage, setPlatformNameMessage] = useState('')
  const [avatarUploading, setAvatarUploading] = useState(false)
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string | null>(null)
  const [avatarMessage, setAvatarMessage] = useState('')
  const [selectedAvatarName, setSelectedAvatarName] = useState<string | null>(null)
  const [avatarChoices, setAvatarChoices] = useState<Array<{ path: string; url: string }>>([])
  const [avatarChoicesLoading, setAvatarChoicesLoading] = useState(false)
  const [bannerUploading, setBannerUploading] = useState(false)
  const [bannerPreviewUrl, setBannerPreviewUrl] = useState<string | null>(null)
  const [bannerMessage, setBannerMessage] = useState('')
  const [selectedBannerName, setSelectedBannerName] = useState<string | null>(null)
  const [navOrder, setNavOrder] = useState<NavOrderId[]>(() => NAV_ORDER_OPTIONS.map((o) => o.id))
  const avatarInputRef = useRef<HTMLInputElement>(null)
  const bannerInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let cancelled = false

    async function loadAvatarPreview() {
      if (!profile.avatar_url) {
        setAvatarPreviewUrl(null)
        return
      }

      if (/^https?:\/\//i.test(profile.avatar_url)) {
        setAvatarPreviewUrl(profile.avatar_url)
        return
      }

      const supabase = createBrowserSupabaseClient()
      const { data, error } = await supabase.storage
        .from('avatars')
        .createSignedUrl(profile.avatar_url, 3600)

      if (cancelled) return

      if (error) {
        setAvatarPreviewUrl(null)
        setAvatarMessage('Saved avatar exists, but preview could not be loaded.')
        return
      }

      setAvatarPreviewUrl(data.signedUrl)
    }

    void loadAvatarPreview()

    return () => {
      cancelled = true
    }
  }, [profile.avatar_url])

  useEffect(() => {
    let cancelled = false

    async function loadBannerPreview() {
      if (!profile.profile_banner_url) {
        setBannerPreviewUrl(null)
        return
      }

      if (/^https?:\/\//i.test(profile.profile_banner_url)) {
        setBannerPreviewUrl(profile.profile_banner_url)
        return
      }

      const supabase = createBrowserSupabaseClient()
      const { data, error } = await supabase.storage
        .from('avatars')
        .createSignedUrl(profile.profile_banner_url, 3600)

      if (cancelled) return

      if (error) {
        setBannerPreviewUrl(null)
        setBannerMessage('Saved banner exists, but preview could not be loaded.')
        return
      }

      setBannerPreviewUrl(data.signedUrl)
    }

    void loadBannerPreview()

    return () => {
      cancelled = true
    }
  }, [profile.profile_banner_url])

  useEffect(() => {
    let cancelled = false

    async function loadAvatarChoices() {
      setAvatarChoicesLoading(true)
      try {
        const supabase = createBrowserSupabaseClient()
        const { data, error } = await supabase.storage
          .from('avatars')
          .list(profile.user_id, {
            limit: 24,
            sortBy: { column: 'name', order: 'desc' },
          })

        if (cancelled) return
        if (error || !data) {
          setAvatarChoices([])
          return
        }

        const paths = data
          .filter((item) => item.name && !item.name.endsWith('/'))
          .map((item) => `${profile.user_id}/${item.name}`)

        const next: Array<{ path: string; url: string }> = []
        for (const path of paths) {
          const { data: signed } = await supabase.storage.from('avatars').createSignedUrl(path, 3600)
          if (signed?.signedUrl) next.push({ path, url: signed.signedUrl })
        }
        if (!cancelled) setAvatarChoices(next)
      } catch {
        if (!cancelled) setAvatarChoices([])
      } finally {
        if (!cancelled) setAvatarChoicesLoading(false)
      }
    }

    void loadAvatarChoices()
    return () => {
      cancelled = true
    }
  }, [profile.user_id, profile.avatar_url])

  useEffect(() => {
    setTimezonePreference(profile.timezone_preference || 'America/New_York')
    setNotificationsEnabled(profile.notifications_enabled ?? true)
    setNotificationCategories(
      profile.notification_categories?.length
        ? profile.notification_categories
        : NOTIFICATION_CATEGORY_OPTIONS.map((o) => o.id)
    )
  }, [profile.notifications_enabled, profile.notification_categories])

  useEffect(() => {
    const available = supportsAppBadge() && 'Notification' in window
    setAppBadgeAvailable(available)
    setAppBadgePermission(available ? Notification.permission : 'unsupported')
    setAppBadgeEnabledState(available && Notification.permission === 'granted' && isAppBadgeEnabled())
  }, [])

  useEffect(() => {
    try {
      setNavOrder(profile.nav_order?.length ? normalizeNavOrder(profile.nav_order) : readNavOrder())
    } catch {
      setNavOrder(profile.nav_order?.length ? normalizeNavOrder(profile.nav_order) : NAV_ORDER_OPTIONS.map((o) => o.id))
    }
  }, [profile.nav_order])

  useEffect(() => {
    let cancelled = false
    async function loadPlatformName() {
      try {
        const supabase = createBrowserSupabaseClient()
        const { data } = await supabase
          .from('app_settings')
          .select('platform_name')
          .eq('id', true)
          .maybeSingle()
        if (!cancelled && data?.platform_name) {
          setPlatformName(data.platform_name)
        }
      } catch {
        // ignore
      }
    }
    void loadPlatformName()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    applyCustomBackgroundPreview(customBackgroundEnabled, customBackgroundColor)
  }, [customBackgroundEnabled, customBackgroundColor])

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setMessage('')

    const result = await updateProfile({
      display_name: displayName,
      profile_handle: profileHandle,
      profile_status: profileStatus,
      profile_bio: profileBio,
      profile_accent_color: profileAccentColor,
      profile_badges: parseProfileList(profileBadgesText),
      favorite_games: parseProfileList(favoriteGamesText),
      theme_preference: themePreference,
      timezone_preference: timezonePreference,
      notifications_enabled: notificationsEnabled,
      notification_categories: notificationCategories,
      nav_order: navOrder,
      custom_bg_enabled: customBackgroundEnabled,
      custom_bg_color: normalizeHexColor(customBackgroundColor) ?? DEFAULT_CUSTOM_BG_COLOR,
    })
    try {
      // The profile is the record now; this only stops the one-time import of an older local value.
      window.localStorage.setItem('humanos_custom_bg_synced', '1')
      writeNavOrder(navOrder)
    } catch {
      // ignore localStorage issues
    }
    setMessage(result.success ? 'Profile updated!' : result.error || 'Failed')
    setSaving(false)
  }

  async function handleSavePlatformName() {
    setPlatformNameSaving(true)
    setPlatformNameMessage('')
    const result = await updatePlatformName(platformName)
    setPlatformNameMessage(result.success ? 'Platform name updated!' : result.error || 'Failed')
    setPlatformNameSaving(false)
    if (result.success) router.refresh()
  }

  function toggleNotificationCategory(category: NotificationCategory) {
    setNotificationCategories((prev) => {
      const exists = prev.includes(category)
      if (exists) {
        const next = prev.filter((c) => c !== category)
        return next.length ? next : prev
      }
      return [...prev, category]
    })
  }

  async function toggleAppBadge() {
    if (!appBadgeAvailable) return

    if (appBadgeEnabled) {
      setAppBadgeEnabled(false)
      setAppBadgeEnabledState(false)
      await clearAppBadge()
      return
    }

    let permission = Notification.permission
    if (permission === 'default') {
      permission = await Notification.requestPermission()
      setAppBadgePermission(permission)
    }
    if (permission !== 'granted') return

    setAppBadgeEnabled(true)
    setAppBadgeEnabledState(true)
    await resyncAppBadge()
  }

  function moveNavItem(id: NavOrderId, direction: -1 | 1) {
    setNavOrder((prev) => {
      const index = prev.indexOf(id)
      if (index === -1) return prev
      const nextIndex = index + direction
      if (nextIndex < 0 || nextIndex >= prev.length) return prev
      const next = [...prev]
      const [item] = next.splice(index, 1)
      next.splice(nextIndex, 0, item)
      writeNavOrder(next)
      return next
    })
  }

  function resetNavOrder() {
    const next = NAV_ORDER_OPTIONS.map((o) => o.id)
    setNavOrder(next)
    writeNavOrder(next)
  }

  async function handleAvatarChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.currentTarget.value = ''
    if (!file) return

    if (!file.type.startsWith('image/')) {
      setAvatarMessage('Please choose an image file.')
      return
    }

    if (file.size > 2 * 1024 * 1024) {
      setAvatarMessage('Avatar must be 2MB or smaller.')
      return
    }

    setAvatarUploading(true)
    setAvatarMessage('')
    setSelectedAvatarName(file.name)

    try {
      const optimized = await optimizeImageUpload(file, {
        maxWidth: 512,
        maxHeight: 512,
        quality: 0.82,
      })
      const supabase = createBrowserSupabaseClient()
      const extension = optimized.name.split('.').pop()?.toLowerCase() || 'png'
      const storagePath = `${profile.user_id}/${Date.now()}.${extension}`

      const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(storagePath, optimized, {
          cacheControl: '3600',
          upsert: true,
        })

      if (uploadError) {
        throw new Error(uploadError.message)
      }

      const result = await updateProfile({ avatar_url: storagePath })
      if (!result.success) {
        throw new Error(result.error || 'Failed to save avatar')
      }

      const { data } = await supabase.storage
        .from('avatars')
        .createSignedUrl(storagePath, 3600)

      setAvatarPreviewUrl(data?.signedUrl ?? null)
      setAvatarMessage('Profile photo updated!')
      router.refresh()
    } catch (error) {
      setAvatarMessage(error instanceof Error ? error.message : 'Failed to upload avatar')
    } finally {
      setAvatarUploading(false)
    }
  }

  async function handleRemoveAvatar() {
    setAvatarUploading(true)
    setAvatarMessage('')

    try {
      const result = await updateProfile({ avatar_url: null })
      if (!result.success) {
        throw new Error(result.error || 'Failed to remove avatar')
      }

      setAvatarPreviewUrl(null)
      setAvatarMessage('Profile photo removed.')
      setSelectedAvatarName(null)
      router.refresh()
    } catch (error) {
      setAvatarMessage(error instanceof Error ? error.message : 'Failed to remove avatar')
    } finally {
      setAvatarUploading(false)
    }
  }

  async function handleSelectPreviousAvatar(path: string) {
    if (avatarUploading) return
    setAvatarUploading(true)
    setAvatarMessage('')
    try {
      const result = await updateProfile({ avatar_url: path })
      if (!result.success) {
        throw new Error(result.error || 'Failed to set profile photo')
      }
      const supabase = createBrowserSupabaseClient()
      const { data } = await supabase.storage.from('avatars').createSignedUrl(path, 3600)
      setAvatarPreviewUrl(data?.signedUrl ?? null)
      setAvatarMessage('Profile photo updated!')
      router.refresh()
    } catch (error) {
      setAvatarMessage(error instanceof Error ? error.message : 'Failed to set profile photo')
    } finally {
      setAvatarUploading(false)
    }
  }

  async function handleBannerChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.currentTarget.value = ''
    if (!file) return

    if (!file.type.startsWith('image/')) {
      setBannerMessage('Please choose an image file.')
      return
    }

    if (file.size > 5 * 1024 * 1024) {
      setBannerMessage('Banner must be 5MB or smaller.')
      return
    }

    setBannerUploading(true)
    setBannerMessage('')
    setSelectedBannerName(file.name)

    try {
      const optimized = await optimizeImageUpload(file, {
        maxWidth: 1600,
        maxHeight: 640,
        quality: 0.84,
      })
      const supabase = createBrowserSupabaseClient()
      const extension = optimized.name.split('.').pop()?.toLowerCase() || 'png'
      const storagePath = `${profile.user_id}/banners/${Date.now()}.${extension}`

      const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(storagePath, optimized, {
          cacheControl: '3600',
          upsert: true,
        })

      if (uploadError) {
        throw new Error(uploadError.message)
      }

      const result = await updateProfile({ profile_banner_url: storagePath })
      if (!result.success) {
        throw new Error(result.error || 'Failed to save banner')
      }

      const { data } = await supabase.storage
        .from('avatars')
        .createSignedUrl(storagePath, 3600)

      setBannerPreviewUrl(data?.signedUrl ?? null)
      setBannerMessage('Profile banner updated!')
      router.refresh()
    } catch (error) {
      setBannerMessage(error instanceof Error ? error.message : 'Failed to upload banner')
    } finally {
      setBannerUploading(false)
    }
  }

  async function handleRemoveBanner() {
    setBannerUploading(true)
    setBannerMessage('')

    try {
      const result = await updateProfile({ profile_banner_url: null })
      if (!result.success) {
        throw new Error(result.error || 'Failed to remove banner')
      }

      setBannerPreviewUrl(null)
      setBannerMessage('Profile banner removed.')
      setSelectedBannerName(null)
      router.refresh()
    } catch (error) {
      setBannerMessage(error instanceof Error ? error.message : 'Failed to remove banner')
    } finally {
      setBannerUploading(false)
    }
  }

  return (
    <section className={styles.section}>
      <h2 className={styles.sectionTitle}>Profile</h2>
      <form onSubmit={handleSave} className={styles.form}>
        <div className={styles.avatarRow}>
          <div className={styles.avatarPreview}>
            {avatarPreviewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={avatarPreviewUrl} alt={`${profile.display_name} avatar`} className={styles.avatarImage} />
            ) : (
              profile.display_name.charAt(0).toUpperCase()
            )}
          </div>
          <div className={styles.avatarControls}>
            <label className={styles.label} htmlFor="avatar-upload">Profile Photo</label>
            <input
              ref={avatarInputRef}
              id="avatar-upload"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className={styles.fileInputHidden}
              onChange={handleAvatarChange}
              disabled={avatarUploading}
            />
            <div className={styles.avatarUploadRow}>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => avatarInputRef.current?.click()}
                disabled={avatarUploading}
              >
                {avatarUploading ? 'Uploading...' : 'Choose Photo'}
              </button>
              <span className={styles.fileHint}>
                {selectedAvatarName ?? 'PNG, JPG, WEBP, GIF up to 2MB'}
              </span>
            </div>
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={handleRemoveAvatar}
                disabled={avatarUploading || !(avatarPreviewUrl || profile.avatar_url)}
              >
                {avatarUploading ? 'Working...' : 'Remove Photo'}
              </button>
              {avatarMessage && (
                <span className={avatarMessage.includes('updated') || avatarMessage.includes('removed')
                  ? styles.successText
                  : styles.errorText}
                >
                  {avatarMessage}
                </span>
              )}
            </div>
            <div className={styles.avatarHistory}>
              <span className={styles.label}>Previous Photos</span>
              {avatarChoicesLoading ? (
                <p className={styles.fileHint}>Loading previous photos...</p>
              ) : avatarChoices.length === 0 ? (
                <p className={styles.fileHint}>Your previous profile photos will appear here.</p>
              ) : (
                <div className={styles.avatarHistoryGrid}>
                  {avatarChoices.map((choice) => {
                    const isCurrent = !!profile.avatar_url && profile.avatar_url === choice.path
                    return (
                      <button
                        key={choice.path}
                        type="button"
                        className={`${styles.avatarHistoryItem} ${isCurrent ? styles.avatarHistoryItemActive : ''}`}
                        onClick={() => void handleSelectPreviousAvatar(choice.path)}
                        disabled={avatarUploading || isCurrent}
                        title={isCurrent ? 'Current profile photo' : 'Set as profile photo'}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={choice.url} alt="" className={styles.avatarHistoryThumb} loading="lazy" decoding="async" />
                        <span className={styles.avatarHistoryLabel}>{isCurrent ? 'Current' : 'Use'}</span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
        <div className={styles.bannerPanel}>
          <div
            className={styles.bannerPreview}
            style={{ backgroundColor: profileAccentColor || DEFAULT_PROFILE_ACCENT }}
          >
            {bannerPreviewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={bannerPreviewUrl} alt="" className={styles.bannerImage} />
            ) : (
              <span>Profile banner preview</span>
            )}
          </div>
          <input
            ref={bannerInputRef}
            id="profile-banner-upload"
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className={styles.fileInputHidden}
            onChange={handleBannerChange}
            disabled={bannerUploading}
          />
          <div className={styles.avatarUploadRow}>
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() => bannerInputRef.current?.click()}
              disabled={bannerUploading}
            >
              {bannerUploading ? 'Uploading...' : 'Choose Banner'}
            </button>
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={handleRemoveBanner}
              disabled={bannerUploading || !(bannerPreviewUrl || profile.profile_banner_url)}
            >
              {bannerUploading ? 'Working...' : 'Remove Banner'}
            </button>
            <span className={styles.fileHint}>{selectedBannerName ?? 'Wide images up to 5MB'}</span>
          </div>
          {bannerMessage && (
            <span className={bannerMessage.includes('updated') || bannerMessage.includes('removed')
              ? styles.successText
              : styles.errorText}
            >
              {bannerMessage}
            </span>
          )}
        </div>
        <div className={styles.field}>
          <label className={styles.label}>Platform Name</label>
          <div className={styles.inlineFields}>
            <input
              type="text"
              className={styles.input}
              value={platformName}
              onChange={(e) => setPlatformName(e.target.value)}
              maxLength={40}
              placeholder="HumanOS"
            />
            <button
              type="button"
              className={styles.secondaryBtn}
              disabled={platformNameSaving || !platformName.trim()}
              onClick={() => void handleSavePlatformName()}
            >
              {platformNameSaving ? 'Saving...' : 'Update Name'}
            </button>
          </div>
          <p className={styles.helperCopy}>Changes the top-left app name for everyone on the platform.</p>
          {platformNameMessage && (
            <span className={platformNameMessage.includes('updated') ? styles.successText : styles.errorText}>
              {platformNameMessage}
            </span>
          )}
        </div>
        <div className={styles.field}>
          <label className={styles.label}>Display Name</label>
          <input
            type="text"
            className={styles.input}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            required
          />
        </div>
        <div className={styles.inlineFields}>
          <div className={styles.field}>
            <label className={styles.label}>Handle</label>
            <input
              type="text"
              className={styles.input}
              value={profileHandle}
              onChange={(e) => setProfileHandle(e.target.value)}
              maxLength={32}
              placeholder="member-handle"
            />
          </div>
          <div className={styles.field}>
            <label className={styles.label}>Accent Color</label>
            <input
              type="color"
              className={styles.colorInput}
              value={profileAccentColor}
              onChange={(e) => setProfileAccentColor(e.target.value)}
            />
          </div>
        </div>
        <div className={styles.field}>
          <label className={styles.label}>Status</label>
          <input
            type="text"
            className={styles.input}
            value={profileStatus}
            onChange={(e) => setProfileStatus(e.target.value)}
            maxLength={80}
            placeholder="Doing homework, gaming, chilling..."
          />
        </div>
        <div className={styles.field}>
          <label className={styles.label}>About Me</label>
          <textarea
            className={styles.textarea}
            value={profileBio}
            onChange={(e) => setProfileBio(e.target.value)}
            maxLength={280}
            placeholder="A short private bio for your HumanOS profile card."
          />
        </div>
        <div className={styles.inlineFields}>
          <div className={styles.field}>
            <label className={styles.label}>Badges / Interests</label>
            <input
              type="text"
              className={styles.input}
              value={profileBadgesText}
              onChange={(e) => setProfileBadgesText(e.target.value)}
              placeholder="Artist, Minecraft, Cat fan"
            />
            <p className={styles.helperCopy}>Comma-separated; private to HumanOS.</p>
          </div>
          <div className={styles.field}>
            <label className={styles.label}>Favorite Games</label>
            <input
              type="text"
              className={styles.input}
              value={favoriteGamesText}
              onChange={(e) => setFavoriteGamesText(e.target.value)}
              placeholder="Roblox, Stardew, Zelda"
            />
            <p className={styles.helperCopy}>Comma-separated; shown on your profile card.</p>
          </div>
        </div>
        <div className={styles.field}>
          <label className={styles.label}>Role</label>
          <input type="text" className={styles.input} value={profile.role} disabled />
        </div>
        <div className={styles.field}>
          <label className={styles.label}>Theme</label>
          <div className={styles.themePicker} role="radiogroup" aria-label="Theme preference">
            <button
              type="button"
              className={`${styles.themeChip} ${themePreference === 'light' ? styles.themeChipActive : ''}`}
              onClick={() => setThemePreference('light')}
              aria-pressed={themePreference === 'light'}
            >
              Light
            </button>
            <button
              type="button"
              className={`${styles.themeChip} ${themePreference === 'dark' ? styles.themeChipActive : ''}`}
              onClick={() => setThemePreference('dark')}
              aria-pressed={themePreference === 'dark'}
            >
              Dark
            </button>
            <button
              type="button"
              className={`${styles.themeChip} ${themePreference === 'rose' ? styles.themeChipActive : ''} ${styles.themeChipRose}`}
              onClick={() => setThemePreference('rose')}
              aria-pressed={themePreference === 'rose'}
            >
              Rose mode
            </button>
          </div>
          <div className={styles.customThemePanel}>
            <label className={styles.checkboxRow}>
              <input
                type="checkbox"
                checked={customBackgroundEnabled}
                onChange={(e) => setCustomBackgroundEnabled(e.target.checked)}
              />
              <span>Use custom background color (this device)</span>
            </label>
            <div className={styles.customBgRow} aria-disabled={!customBackgroundEnabled}>
              <input
                type="color"
                className={styles.colorInput}
                value={customBackgroundColor}
                disabled={!customBackgroundEnabled}
                onChange={(e) => setCustomBackgroundColor(e.target.value)}
              />
              <input
                type="text"
                className={styles.input}
                value={customBackgroundColor}
                readOnly
                disabled={!customBackgroundEnabled}
              />
              <button
                type="button"
                className={styles.secondaryBtn}
                disabled={!customBackgroundEnabled}
                onClick={() => setCustomBackgroundColor(DEFAULT_CUSTOM_BG_COLOR)}
              >
                Reset
              </button>
            </div>
            <p className={styles.helperCopy}>
              Saved in this browser/device only. Use Save Changes to keep it.
            </p>
          </div>
        </div>
        <div className={styles.field}>
          <label className={styles.label}>Navigation Order</label>
          <div className={styles.noticePanel}>
            <p className={styles.helperCopy}>Reorder the left sidebar items for this browser/device.</p>
            <div className={styles.navOrderList}>
              {navOrder.map((id, index) => {
                const item = NAV_ORDER_OPTIONS.find((opt) => opt.id === id)
                if (!item) return null
                return (
                  <div key={id} className={styles.navOrderItem}>
                    <span className={styles.navOrderIndex}>{index + 1}</span>
                    <span className={styles.navOrderLabel}>{item.label}</span>
                    <div className={styles.navOrderActions}>
                      <button
                        type="button"
                        className={styles.smallGhostBtn}
                        onClick={() => moveNavItem(id, -1)}
                        disabled={index === 0}
                        aria-label={`Move ${item.label} up`}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className={styles.smallGhostBtn}
                        onClick={() => moveNavItem(id, 1)}
                        disabled={index === navOrder.length - 1}
                        aria-label={`Move ${item.label} down`}
                      >
                        ↓
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
            <div className={styles.actions}>
              <button type="button" className={styles.secondaryBtn} onClick={resetNavOrder}>
                Reset Order
              </button>
            </div>
          </div>
        </div>
        <div className={styles.field}>
          <label className={styles.label}>Time Zone</label>
          <select
            className={styles.input}
            value={timezonePreference}
            onChange={(e) => setTimezonePreference(e.target.value)}
          >
            {TIMEZONE_OPTIONS.map((tz) => (
              <option key={tz.id} value={tz.id}>
                {tz.label}
              </option>
            ))}
          </select>
          <p className={styles.helperCopy}>
            Used for dashboard activity timestamps. Default is Eastern time.
          </p>
        </div>
        <div className={styles.field}>
          <label className={styles.label}>Notifications</label>
          <div className={styles.noticePanel}>
            <label className={styles.checkboxRow}>
              <input
                type="checkbox"
                checked={notificationsEnabled}
                onChange={(e) => setNotificationsEnabled(e.target.checked)}
              />
              <span>Enable in-app notifications (bell alerts)</span>
            </label>
            <div className={styles.checkboxGroup} aria-disabled={!notificationsEnabled}>
              {NOTIFICATION_CATEGORY_OPTIONS.map((option) => (
                <label key={option.id} className={styles.checkboxRow}>
                  <input
                    type="checkbox"
                    checked={notificationCategories.includes(option.id)}
                    disabled={!notificationsEnabled}
                    onChange={() => toggleNotificationCategory(option.id)}
                  />
                  <span>{option.label}</span>
                </label>
              ))}
            </div>
            {appBadgeAvailable && (
              <>
                <label className={styles.checkboxRow}>
                  <input
                    type="checkbox"
                    checked={appBadgeEnabled}
                    disabled={appBadgePermission === 'denied'}
                    onChange={() => { void toggleAppBadge() }}
                  />
                  <span>Show unread badge on app icon</span>
                </label>
                {appBadgePermission === 'denied' && (
                  <p className={styles.helperCopy}>App icon badges are blocked in this device&apos;s notification settings.</p>
                )}
              </>
            )}
            <p className={styles.helperCopy}>
              Default is all categories on. You can turn off any categories you do not want in the bell.
            </p>
          </div>
        </div>
        <div className={styles.actions}>
          <button type="submit" className={styles.primaryBtn} disabled={saving}>
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
          {message && <span className={styles.message}>{message}</span>}
        </div>
      </form>
    </section>
  )
}

function applyCustomBackgroundPreview(enabled: boolean, color: string) {
  if (typeof window === 'undefined') return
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

  const normalized = normalizeHexColor(color) ?? DEFAULT_CUSTOM_BG_COLOR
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

function normalizeHexColor(value: string): string | null {
  const raw = value.trim()
  if (!/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(raw)) return null
  if (raw.length === 4) {
    return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`.toLowerCase()
  }
  return raw.toLowerCase()
}

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const normalized = normalizeHexColor(hex)
  if (!normalized) return null
  const int = Number.parseInt(normalized.slice(1), 16)
  return { r: (int >> 16) & 255, g: (int >> 8) & 255, b: int & 255 }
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

function PasswordSection() {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (password !== confirm) {
      setMessage('Passwords do not match')
      return
    }
    if (password.length < 6) {
      setMessage('Password must be at least 6 characters')
      return
    }

    setSaving(true)
    setMessage('')
    const result = await updatePassword(password)
    setMessage(result.success ? 'Password updated!' : result.error || 'Failed')
    if (result.success) {
      setPassword('')
      setConfirm('')
    }
    setSaving(false)
  }

  return (
    <section className={styles.section}>
      <h2 className={styles.sectionTitle}>Change Password</h2>
      <form onSubmit={handleSave} className={styles.form}>
        <div className={styles.field}>
          <label className={styles.label}>New Password</label>
          <div className={styles.inlineInputWithButton}>
            <input
              type={showPassword ? 'text' : 'password'}
              className={styles.input}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 6 characters"
              required
              minLength={6}
              autoComplete="new-password"
            />
            <button
              type="button"
              className={styles.inlineActionBtn}
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide new password' : 'Show new password'}
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
        </div>
        <div className={styles.field}>
          <label className={styles.label}>Confirm Password</label>
          <div className={styles.inlineInputWithButton}>
            <input
              type={showConfirm ? 'text' : 'password'}
              className={styles.input}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="Confirm password"
              required
              autoComplete="new-password"
            />
            <button
              type="button"
              className={styles.inlineActionBtn}
              onClick={() => setShowConfirm((v) => !v)}
              aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
            >
              {showConfirm ? 'Hide' : 'Show'}
            </button>
          </div>
        </div>
        <div className={styles.actions}>
          <button type="submit" className={styles.primaryBtn} disabled={saving}>
            {saving ? 'Updating...' : 'Update Password'}
          </button>
          {message && <span className={styles.message}>{message}</span>}
        </div>
      </form>
    </section>
  )
}

function HumanMembersSection({
  members,
  currentUserId,
}: {
  members: SettingsClientProps['members']
  currentUserId: string
}) {
  const router = useRouter()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, {
    display_name: string
    profile_handle: string
    profile_status: string
    profile_bio: string
    profile_accent_color: string
    profile_badges: string
    favorite_games: string
  }>>({})

  async function handleRoleChange(profileId: string, newRole: 'admin' | 'partner' | 'child') {
    await updateUserRole(profileId, newRole)
    router.refresh()
  }

  function beginMemberEdit(member: SettingsClientProps['members'][number]) {
    setEditingId(member.id)
    setDrafts((prev) => ({
      ...prev,
      [member.id]: {
        display_name: member.display_name,
        profile_handle: member.profile_handle ?? '',
        profile_status: member.profile_status ?? '',
        profile_bio: member.profile_bio ?? '',
        profile_accent_color: member.profile_accent_color ?? DEFAULT_PROFILE_ACCENT,
        profile_badges: (member.profile_badges ?? []).join(', '),
        favorite_games: (member.favorite_games ?? []).join(', '),
      },
    }))
  }

  function updateDraft(profileId: string, key: keyof (typeof drafts)[string], value: string) {
    setDrafts((prev) => ({
      ...prev,
      [profileId]: {
        ...prev[profileId],
        [key]: value,
      },
    }))
  }

  async function handleSaveMemberProfile(profileId: string) {
    const draft = drafts[profileId]
    if (!draft) return
    setSavingId(profileId)
    const result = await updateMemberProfile(profileId, {
      display_name: draft.display_name,
      profile_handle: draft.profile_handle,
      profile_status: draft.profile_status,
      profile_bio: draft.profile_bio,
      profile_accent_color: draft.profile_accent_color,
      profile_badges: parseProfileList(draft.profile_badges),
      favorite_games: parseProfileList(draft.favorite_games),
    })
    setSavingId(null)
    if (result.success) {
      setEditingId(null)
      router.refresh()
    }
  }

  return (
    <section className={styles.section}>
      <h2 className={styles.sectionTitle}>Members</h2>
      <div className={styles.memberList}>
        {members.map((member) => (
          <div key={member.id} className={styles.memberCard}>
            <div className={styles.memberAvatar}>
              {member.display_name.charAt(0).toUpperCase()}
            </div>
            <div className={styles.memberInfo}>
              <span className={styles.memberName}>
                {member.display_name}
                {member.user_id === currentUserId && ' (you)'}
              </span>
              <span className={styles.memberRole}>{member.role}</span>
            </div>
            {member.user_id !== currentUserId && (
              <select
                className={styles.roleSelect}
                value={member.role}
                onChange={(e) =>
                  handleRoleChange(member.id, e.target.value as 'admin' | 'partner' | 'child')
                }
              >
                <option value="admin">Admin</option>
                <option value="partner">Partner</option>
                <option value="child">Child</option>
              </select>
            )}
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() => editingId === member.id ? setEditingId(null) : beginMemberEdit(member)}
            >
              {editingId === member.id ? 'Close' : 'Edit Card'}
            </button>
            {editingId === member.id && drafts[member.id] && (
              <div className={styles.memberProfileEditor}>
                <div className={styles.inlineFields}>
                  <div className={styles.field}>
                    <label className={styles.label}>Display Name</label>
                    <input
                      className={styles.input}
                      value={drafts[member.id].display_name}
                      onChange={(e) => updateDraft(member.id, 'display_name', e.target.value)}
                    />
                  </div>
                  <div className={styles.field}>
                    <label className={styles.label}>Handle</label>
                    <input
                      className={styles.input}
                      value={drafts[member.id].profile_handle}
                      maxLength={32}
                      onChange={(e) => updateDraft(member.id, 'profile_handle', e.target.value)}
                    />
                  </div>
                  <div className={styles.field}>
                    <label className={styles.label}>Accent</label>
                    <input
                      type="color"
                      className={styles.colorInput}
                      value={drafts[member.id].profile_accent_color}
                      onChange={(e) => updateDraft(member.id, 'profile_accent_color', e.target.value)}
                    />
                  </div>
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>Status</label>
                  <input
                    className={styles.input}
                    value={drafts[member.id].profile_status}
                    maxLength={80}
                    onChange={(e) => updateDraft(member.id, 'profile_status', e.target.value)}
                  />
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>About</label>
                  <textarea
                    className={styles.textarea}
                    value={drafts[member.id].profile_bio}
                    maxLength={280}
                    onChange={(e) => updateDraft(member.id, 'profile_bio', e.target.value)}
                  />
                </div>
                <div className={styles.inlineFields}>
                  <div className={styles.field}>
                    <label className={styles.label}>Badges / Interests</label>
                    <input
                      className={styles.input}
                      value={drafts[member.id].profile_badges}
                      onChange={(e) => updateDraft(member.id, 'profile_badges', e.target.value)}
                    />
                  </div>
                  <div className={styles.field}>
                    <label className={styles.label}>Favorite Games</label>
                    <input
                      className={styles.input}
                      value={drafts[member.id].favorite_games}
                      onChange={(e) => updateDraft(member.id, 'favorite_games', e.target.value)}
                    />
                  </div>
                </div>
                <div className={styles.actions}>
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    disabled={savingId === member.id}
                    onClick={() => void handleSaveMemberProfile(member.id)}
                  >
                    {savingId === member.id ? 'Saving...' : 'Save Profile Card'}
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}

function InviteSection() {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'partner' | 'child'>('partner')
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState<{ success?: boolean; inviteUrl?: string; error?: string } | null>(null)

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault()
    setSending(true)
    setResult(null)

    try {
      const res = await fetch('/api/invite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, role }),
      })

      const data = await res.json()

      if (!res.ok) {
        setResult({ error: data.error })
      } else {
        setResult({ success: true, inviteUrl: data.inviteUrl })
        setEmail('')
      }
    } catch {
      setResult({ error: 'Failed to send invite' })
    }

    setSending(false)
  }

  return (
    <section className={styles.section}>
      <h2 className={styles.sectionTitle}>Invite Member</h2>
      <form onSubmit={handleInvite} className={styles.form}>
        <div className={styles.inlineFields}>
          <input
            type="email"
            className={styles.input}
            placeholder="Email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <select
            className={styles.roleSelect}
            value={role}
            onChange={(e) => setRole(e.target.value as 'partner' | 'child')}
          >
            <option value="partner">Partner (adult)</option>
            <option value="child">Child</option>
          </select>
          <button type="submit" className={styles.primaryBtn} disabled={sending}>
            {sending ? 'Sending...' : 'Send Invite'}
          </button>
        </div>
      </form>

      {result?.error && <p className={styles.errorText}>{result.error}</p>}
      {result?.success && result.inviteUrl && (
        <div className={styles.inviteResult}>
          <p className={styles.successText}>Invite sent! Share this link if the email doesn&apos;t arrive:</p>
          <code className={styles.inviteUrl}>{result.inviteUrl}</code>
        </div>
      )}
    </section>
  )
}

function PendingInvitesSection({
  invitations,
  onRefresh,
}: {
  invitations: SettingsClientProps['invitations']
  onRefresh: () => void
}) {
  async function handleRevoke(id: string) {
    if (!confirm('Revoke this invitation?')) return
    await revokeInvitation(id)
    onRefresh()
  }

  if (invitations.length === 0) return null

  return (
    <section className={styles.section}>
      <h2 className={styles.sectionTitle}>Pending Invitations</h2>
      <div className={styles.memberList}>
        {invitations.map((inv) => (
          <div key={inv.id} className={styles.memberCard}>
            <div className={styles.memberInfo}>
              <span className={styles.memberName}>{inv.email}</span>
              <span className={styles.memberRole}>{inv.role} · Pending</span>
            </div>
            <button
              className={styles.revokeBtn}
              onClick={() => handleRevoke(inv.id)}
            >
              Revoke
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}
