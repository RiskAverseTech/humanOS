import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Status of one import job, by the id the browser chose for it. Read with the
 *  caller's session: import jobs are admin-only under row-level security. */
export async function GET(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const jobId = (new URL(request.url).searchParams.get('jobId') || '').trim()
  if (!UUID.test(jobId)) return NextResponse.json({ error: 'jobId is required' }, { status: 400 })

  const { data: job, error } = await supabase
    .from('archive_import_jobs')
    .select('id, status, dry_run, summary, error_text, source_id, created_at, started_at, finished_at')
    .eq('id', jobId)
    .maybeSingle()

  if (error) {
    console.error('archive_import_status_failed', error)
    return NextResponse.json({ error: 'Could not load import status.' }, { status: 500 })
  }
  return NextResponse.json({ job: job ?? null }, { headers: { 'Cache-Control': 'no-store' } })
}
