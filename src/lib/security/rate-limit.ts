type RateLimitConfig = {
  key: string
  limit: number
  windowMs: number
}

type Bucket = {
  count: number
  resetAt: number
}

const store = new Map<string, Bucket>()

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim()
    if (first) return first
  }
  const realIp = request.headers.get('x-real-ip')?.trim()
  if (realIp) return realIp
  return 'unknown'
}

export function checkRateLimit(config: RateLimitConfig): {
  ok: boolean
  remaining: number
  resetAt: number
} {
  const now = Date.now()
  const existing = store.get(config.key)

  if (!existing || existing.resetAt <= now) {
    const resetAt = now + config.windowMs
    store.set(config.key, { count: 1, resetAt })
    return { ok: true, remaining: Math.max(0, config.limit - 1), resetAt }
  }

  const nextCount = existing.count + 1
  existing.count = nextCount
  store.set(config.key, existing)

  if (nextCount > config.limit) {
    return { ok: false, remaining: 0, resetAt: existing.resetAt }
  }

  return { ok: true, remaining: Math.max(0, config.limit - nextCount), resetAt: existing.resetAt }
}

export function buildRateLimitHeaders(result: { remaining: number; resetAt: number }): HeadersInit {
  return {
    'X-RateLimit-Remaining': String(result.remaining),
    'X-RateLimit-Reset': String(Math.ceil(result.resetAt / 1000)),
  }
}

