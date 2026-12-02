import { NextResponse } from 'next/server'
import { buildRateLimitHeaders, checkRateLimit, getClientIp } from '@/lib/security/rate-limit'

type ClientErrorPayload = {
  context?: string
  message?: string
  digest?: string
  stack?: string
  url?: string
  userAgent?: string
  viewport?: { width?: number; height?: number }
}

function clampText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  return trimmed.slice(0, max)
}

export async function POST(request: Request) {
  const clientIp = getClientIp(request)
  const rateLimit = checkRateLimit({
    key: `client-error:${clientIp}`,
    limit: 20,
    windowMs: 60_000,
  })

  if (!rateLimit.ok) {
    return NextResponse.json(
      { ok: false, error: 'Too many reports' },
      { status: 429, headers: buildRateLimitHeaders(rateLimit) }
    )
  }

  let payload: ClientErrorPayload
  try {
    payload = (await request.json()) as ClientErrorPayload
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Invalid payload' },
      { status: 400, headers: buildRateLimitHeaders(rateLimit) }
    )
  }

  const report = {
    context: clampText(payload.context, 80) ?? 'unknown',
    message: clampText(payload.message, 500),
    digest: clampText(payload.digest, 120),
    stack: clampText(payload.stack, 4000),
    url: clampText(payload.url, 500),
    userAgent: clampText(payload.userAgent, 500),
    viewport:
      payload.viewport &&
      typeof payload.viewport === 'object' &&
      !Array.isArray(payload.viewport)
        ? {
            width:
              typeof payload.viewport.width === 'number' && Number.isFinite(payload.viewport.width)
                ? payload.viewport.width
                : null,
            height:
              typeof payload.viewport.height === 'number' && Number.isFinite(payload.viewport.height)
                ? payload.viewport.height
                : null,
          }
        : null,
    clientIp,
    reportedAt: new Date().toISOString(),
  }

  console.error('Client error report:', report)

  return NextResponse.json(
    { ok: true },
    { status: 200, headers: buildRateLimitHeaders(rateLimit) }
  )
}
