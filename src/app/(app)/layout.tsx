import { redirect } from 'next/navigation'
import { getProfile } from '@/lib/supabase/profile'
import { createClient } from '@/lib/supabase/server'
import { ProfileProvider, type ProfileContext } from '@/components/providers/profile-provider'
import { Sidebar } from '@/components/nav/sidebar'
import styles from './app-layout.module.css'

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const profile = await getProfile()
  const supabase = await createClient()

  if (!profile) {
    redirect('/login')
  }

  const { data: appSettings } = await supabase
    .from('app_settings')
    .select('platform_name, child_all_chat_models, child_media_generation')
    .eq('id', true)
    .maybeSingle()

  const profileContext: ProfileContext = {
    id: profile.id,
    userId: profile.user_id,
    displayName: profile.display_name,
    role: profile.role,
    avatarUrl: profile.avatar_url,
    platformName: appSettings?.platform_name || 'HumanOS',
    navOrder: profile.nav_order,
    themePreference: profile.theme_preference,
    timezonePreference: profile.timezone_preference,
    customBackgroundEnabled: profile.custom_bg_enabled ?? false,
    customBackgroundColor: profile.custom_bg_color ?? '#f3f7ff',
    childAllChatModels: appSettings?.child_all_chat_models ?? false,
    childMediaGeneration: appSettings?.child_media_generation ?? false,
  }

  return (
    <ProfileProvider profile={profileContext}>
      <div className={styles.layout} data-theme={profile.theme_preference}>
        <Sidebar />
        <main className={styles.main}>
          {children}
        </main>
      </div>
    </ProfileProvider>
  )
}
