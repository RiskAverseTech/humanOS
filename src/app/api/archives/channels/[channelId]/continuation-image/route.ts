import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { buildRateLimitHeaders, checkRateLimit, getClientIp } from '@/lib/security/rate-limit'

type RouteContext = {
  params: Promise<{ channelId: string }>
}

function extFromMime(mime: string) {
  if (mime === 'image/jpeg') return 'jpg'
  if (mime === 'image/png') return 'png'
  if (mime === 'image/webp') return 'webp'
  if (mime === 'image/gif') return 'gif'
  return 'bin'
}

async function requireAdmin() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false as const, status: 401, message: 'Unauthorized', supabase }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle()

  if (profile?.role !== 'admin') {
    return { ok: false as const, status: 403, message: 'Forbidden', supabase }
  }

  return { ok: true as const, supabase, user }
}

export async function POST(request: Request, context: RouteContext) {
  const auth = await requireAdmin()
  if (!auth.ok) return NextResponse.json({ error: auth.message }, { status: auth.status })
  const rl = checkRateLimit({
    key: `archives-continuation-image:${auth.user.id}:${getClientIp(request)}`,
    limit: 20,
    windowMs: 60_000,
  })
  if (!rl.ok) {
    return NextResponse.json({ error: 'Too many uploads. Please wait and try again.' }, { status: 429, headers: buildRateLimitHeaders(rl) })
  }

  const { channelId } = await context.params
  const { data: channel } = await auth.supabase
    .from('archive_channels')
    .select('id')
    .eq('id', channelId)
    .maybeSingle()

  if (!channel) return NextResponse.json({ error: 'Archive channel not found' }, { status: 404, headers: buildRateLimitHeaders(rl) })

  const form = await request.formData().catch(() => null)
  if (!form) return NextResponse.json({ error: 'Invalid form payload' }, { status: 400, headers: buildRateLimitHeaders(rl) })

  const file = form.get('image')
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'Image file is required' }, { status: 400, headers: buildRateLimitHeaders(rl) })
  }

  if (!file.type.startsWith('image/')) {
    return NextResponse.json({ error: 'Only image files are allowed' }, { status: 400, headers: buildRateLimitHeaders(rl) })
  }

  const maxBytes = 15 * 1024 * 1024
  if (file.size > maxBytes) {
    return NextResponse.json({ error: 'Image is too large (max 15MB)' }, { status: 400, headers: buildRateLimitHeaders(rl) })
  }

  const ext = extFromMime(file.type)
  const storagePath = `continuation/${channelId}/${auth.user.id}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`

  const { error: uploadError } = await auth.supabase
    .storage
    .from('archive-media')
    .upload(storagePath, file, {
      contentType: file.type,
      cacheControl: '3600',
      upsert: false,
    })

  if (uploadError) {
    console.error('Archive continuation image upload error:', uploadError)
    return NextResponse.json({ error: 'Could not upload image right now.' }, { status: 500, headers: buildRateLimitHeaders(rl) })
  }

  const { data: signed, error: signedError } = await auth.supabase
    .storage
    .from('archive-media')
    .createSignedUrl(storagePath, 3600)

  if (signedError || !signed?.signedUrl) {
    console.error('Archive continuation image signed URL error:', signedError)
    return NextResponse.json({ error: 'Could not create image preview right now.' }, { status: 500, headers: buildRateLimitHeaders(rl) })
  }

  return NextResponse.json({ storagePath, previewUrl: signed.signedUrl }, { headers: buildRateLimitHeaders(rl) })
}
