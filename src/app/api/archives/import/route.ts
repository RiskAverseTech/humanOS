import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { runArchiveImport } from '@/modules/archives/importer'
import type { ArchiveProvider } from '@/modules/archives/types'
import { buildRateLimitHeaders, checkRateLimit, getClientIp } from '@/lib/security/rate-limit'

export const runtime = 'nodejs'
export const maxDuration = 300

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Run an archive import (or a dry run). Administrators only.
 *
 * The browser sends a jobId it generated. The import job row is created with
 * that id, so if this request is cut off (a large export can outlast a
 * serverless timeout) the browser can still ask /api/archives/import-status
 * what happened to exactly this job, instead of guessing from the source name.
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await supabase.from('profiles').select('role').eq('user_id', user.id).maybeSingle()
  if (profile?.role !== 'admin') {
    return NextResponse.json({ ok: false, error: 'Admin access required' }, { status: 403 })
  }

  const rl = checkRateLimit({ key: `archive-import:${user.id}:${getClientIp(request)}`, limit: 12, windowMs: 60_000 })
  if (!rl.ok) {
    return NextResponse.json(
      { ok: false, error: 'Too many import requests. Please retry shortly.' },
      { status: 429, headers: buildRateLimitHeaders(rl) }
    )
  }

  let formData: FormData
  try {
    formData = await request.formData()
  } catch {
    return NextResponse.json({ ok: false, error: 'Could not read the upload' }, { status: 400 })
  }

  const provider = (String(formData.get('provider') || '') || 'discord_chat_exporter') as ArchiveProvider
  const sourceName = String(formData.get('sourceName') || '').trim()
  const upload = formData.get('jsonFile')
  const dryRun = String(formData.get('mode') || 'dry_run') !== 'import'
  const jobIdRaw = String(formData.get('jobId') || '').trim()
  let inputFilename = String(formData.get('inputFilename') || '').trim()
  let payload = String(formData.get('jsonPayload') || '').trim()

  if (upload instanceof File && upload.size > 0) {
    inputFilename = inputFilename || upload.name || ''
    payload = (await upload.text()).trim()
  }

  if (!sourceName) return NextResponse.json({ ok: false, error: 'Source name is required' }, { status: 400 })
  if (!payload) return NextResponse.json({ ok: false, error: 'JSON payload is required' }, { status: 400 })
  if (provider !== 'discord_chat_exporter') {
    return NextResponse.json({ ok: false, error: 'Unsupported archive provider' }, { status: 400 })
  }
  if (jobIdRaw && !UUID.test(jobIdRaw)) {
    return NextResponse.json({ ok: false, error: 'Invalid job id' }, { status: 400 })
  }

  try {
    const admin = createAdminClient()
    const { jobId, result, sourceId } = await runArchiveImport(admin, user.id, {
      provider,
      sourceName,
      jsonPayload: payload,
      dryRun,
      inputFilename: inputFilename || null,
      jobId: jobIdRaw || null,
    })
    return NextResponse.json({ ok: true, jobId, sourceId, summary: result.summary })
  } catch (error) {
    // The job row carries the detailed error for the administrator; the response stays generic.
    console.error('archive_import_failed', error)
    return NextResponse.json(
      { ok: false, jobId: jobIdRaw || null, error: 'Import failed. See Recent Import Jobs for the reason.' },
      { status: 500 }
    )
  }
}
