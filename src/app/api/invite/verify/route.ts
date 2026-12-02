import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { buildRateLimitHeaders, checkRateLimit, getClientIp } from '@/lib/security/rate-limit'

/**
 * GET /api/invite/verify?token=<uuid>
 * Public endpoint: verifies an invite token and returns basic info.
 * Uses admin client to bypass RLS (unauthenticated users need this).
 */
export async function GET(request: Request) {
  const ip = getClientIp(request)
  const rl = checkRateLimit({
    key: `invite-verify:${ip}`,
    limit: 20,
    windowMs: 60_000,
  })
  if (!rl.ok) {
    return NextResponse.json(
      { error: 'Too many requests. Please try again shortly.' },
      { status: 429, headers: buildRateLimitHeaders(rl) }
    )
  }

  const { searchParams } = new URL(request.url)
  const token = searchParams.get('token')

  if (!token) {
    return NextResponse.json({ error: 'Token is required' }, { status: 400, headers: buildRateLimitHeaders(rl) })
  }

  const adminClient = createAdminClient()

  const { data, error } = await adminClient
    .from('invitations')
    .select('email, role, accepted_at')
    .eq('token', token)
    .single()

  if (error || !data) {
    return NextResponse.json({ error: 'Invalid invite token' }, { status: 404, headers: buildRateLimitHeaders(rl) })
  }

  if (data.accepted_at) {
    return NextResponse.json({ status: 'accepted' }, { headers: buildRateLimitHeaders(rl) })
  }

  return NextResponse.json({
    status: 'valid',
    email: data.email,
    role: data.role,
  }, {
    headers: buildRateLimitHeaders(rl),
  })
}
