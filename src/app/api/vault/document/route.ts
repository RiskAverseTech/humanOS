import { NextRequest, NextResponse } from 'next/server'
import * as mammoth from 'mammoth'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { buildRateLimitHeaders, checkRateLimit, getClientIp } from '@/lib/security/rate-limit'

export const runtime = 'nodejs'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_TEXT_PREVIEW_BYTES = 512 * 1024
const MAX_DOCX_BYTES = 15 * 1024 * 1024

/**
 * Structured previews for vault documents: plain text and DOCX.
 *
 * Always answers with JSON, never with a renderable document, so nothing a
 * member uploads can run as a page on this origin. The client puts text in a
 * <pre> and DOCX markup in an <iframe sandbox="">. Images, PDFs and downloads
 * keep using short-lived signed URLs from getDocumentUrl().
 *
 * Authorization is the same as everywhere else in the vault: the document is
 * looked up by id with the caller's session, so row-level security decides.
 */
export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get('id') ?? ''
  const preview = request.nextUrl.searchParams.get('preview')

  if (!UUID.test(id)) return NextResponse.json({ error: 'Invalid document id' }, { status: 400 })
  if (preview !== 'text' && preview !== 'docx') {
    return NextResponse.json({ error: 'preview must be "text" or "docx"' }, { status: 400 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const rl = checkRateLimit({
    key: `vault-preview:${user.id}:${getClientIp(request)}`,
    limit: 60,
    windowMs: 60_000,
  })
  if (!rl.ok) {
    return NextResponse.json({ error: 'Too many requests. Please slow down.' }, { status: 429, headers: buildRateLimitHeaders(rl) })
  }

  const { data: doc, error: docError } = await supabase
    .from('documents')
    .select('id, file_name, storage_path, size')
    .eq('id', id)
    .maybeSingle()
  if (docError || !doc) return NextResponse.json({ error: 'Document not found' }, { status: 404 })

  if (preview === 'docx' && (doc.size ?? 0) > MAX_DOCX_BYTES) {
    return NextResponse.json({ error: 'Document is too large to preview. Download it instead.' }, { status: 413 })
  }

  const admin = createAdminClient()
  const { data: file, error: fileError } = await admin.storage.from('documents').download(doc.storage_path)
  if (fileError || !file) return NextResponse.json({ error: 'File download failed' }, { status: 404 })

  const headers = {
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  }

  if (preview === 'text') {
    const truncated = file.size > MAX_TEXT_PREVIEW_BYTES
    const text = await file.slice(0, MAX_TEXT_PREVIEW_BYTES).text()
    return NextResponse.json({ kind: 'text', text, truncated }, { headers })
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer())
    const result = await mammoth.convertToHtml({ buffer })
    return NextResponse.json({ kind: 'docx', html: result.value || '' }, { headers })
  } catch (error) {
    console.error('vault_docx_preview_failed', error)
    return NextResponse.json({ error: 'DOCX preview failed' }, { status: 500 })
  }
}
