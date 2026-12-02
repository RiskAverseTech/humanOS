'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { isSourceAccentColor } from './source-branding'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The caller's own session. Archive tables are admin-only under RLS, so a
 *  non-admin gets nothing back; the role check only makes the error readable. */
async function requireAdminSession() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return null

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle()

  if (profile?.role !== 'admin') return null
  return supabase
}

/** Remove an imported source and everything under it, in one transaction. */
export async function deleteArchiveSourceAction(sourceId: string) {
  const supabase = await requireAdminSession()
  if (!supabase) return { ok: false as const, error: 'Admin access required' }
  if (!UUID.test(sourceId)) return { ok: false as const, error: 'Invalid source' }

  const { data: removed, error } = await supabase.rpc('delete_archive_source', { p_source_id: sourceId })
  if (error) {
    console.error('archive_source_delete_failed', error)
    return { ok: false as const, error: 'Could not delete the source. Nothing was removed.' }
  }
  if (!removed) return { ok: false as const, error: 'Source not found' }

  revalidatePath('/archives')
  return { ok: true as const }
}

/** Set the colour an imported source is marked with. */
export async function updateArchiveSourceAccentAction(sourceId: string, color: string) {
  const supabase = await requireAdminSession()
  if (!supabase) return { ok: false as const, error: 'Admin access required' }
  if (!UUID.test(sourceId)) return { ok: false as const, error: 'Invalid source' }
  if (!isSourceAccentColor(color)) return { ok: false as const, error: 'Invalid colour' }

  const { data: current, error: readError } = await supabase
    .from('archive_sources')
    .select('metadata')
    .eq('id', sourceId)
    .maybeSingle()
  if (readError || !current) return { ok: false as const, error: 'Source not found' }

  const metadata =
    current.metadata && typeof current.metadata === 'object' && !Array.isArray(current.metadata)
      ? (current.metadata as Record<string, unknown>)
      : {}

  const { error } = await supabase
    .from('archive_sources')
    .update({ metadata: { ...metadata, accent_color: color } })
    .eq('id', sourceId)
  if (error) {
    console.error('archive_source_accent_failed', error)
    return { ok: false as const, error: 'Could not save the colour' }
  }

  revalidatePath('/archives')
  return { ok: true as const }
}
