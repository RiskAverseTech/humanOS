import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { buildRateLimitHeaders, checkRateLimit, getClientIp } from '@/lib/security/rate-limit'
import { safeFetchText, UnsafeUrlError } from '@/lib/security/safe-fetch'

/**
 * Link previews, shared by two routes:
 *
 *  - /api/archives/link-preview: only the hosts in ALLOWED_HOST_SUFFIXES,
 *    for imported archives where the links were written by strangers;
 *  - /api/link-preview: any public host, for links members post in live chat.
 *
 * Every outbound request goes through safeFetchText(), which refuses private
 * addresses (including after redirects and DNS rebinding) and bounds size and
 * time. In allowlist mode each redirect hop must stay on the allowlist too.
 */
export type LinkPreviewMode = 'allowlist' | 'public'

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36'
const BOT_UA = 'HumanOSLinkPreview/2.0'

type PreviewPayload = {
  url: string
  title: string | null
  description: string | null
  image: string | null
  siteName: string | null
}

const ALLOWED_HOST_SUFFIXES = [
  'x.com',
  'twitter.com',
  'youtube.com',
  'youtube-nocookie.com',
  'youtu.be',
  'amazon.com',
  'amzn.to',
  'instagram.com',
  'facebook.com',
  'threads.net',
  'tiktok.com',
  'linkedin.com',
  'steampowered.com',
  'steamcommunity.com',
  'chatgpt.com',
  'chat.openai.com',
  'grok.com',
  'x.ai',
]

function isAllowedHost(hostname: string) {
  const host = hostname.toLowerCase()
  return ALLOWED_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))
}

/** Preview images are shown to every reader, so only absolute https URLs are passed through. */
function toAbsoluteHttpsUrl(raw: string | null, base: URL) {
  if (!raw) return null
  try {
    const url = new URL(raw, base)
    return url.protocol === 'https:' ? url.toString() : null
  } catch {
    return null
  }
}

function decodeHtml(text: string) {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim()
}

function extractMeta(html: string, key: string) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const patternA = new RegExp(`<meta[^>]+property=["']${escaped}["'][^>]+content=["']([^"']+)["'][^>]*>`, 'i')
  const patternB = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${escaped}["'][^>]*>`, 'i')
  const patternC = new RegExp(`<meta[^>]+name=["']${escaped}["'][^>]+content=["']([^"']+)["'][^>]*>`, 'i')
  const patternD = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+name=["']${escaped}["'][^>]*>`, 'i')
  const match = html.match(patternA) || html.match(patternB) || html.match(patternC) || html.match(patternD)
  return match?.[1] ? decodeHtml(match[1]) : null
}

function extractTitle(html: string) {
  const ogTitle = extractMeta(html, 'og:title')
  if (ogTitle) return ogTitle
  const twTitle = extractMeta(html, 'twitter:title')
  if (twTitle) return twTitle
  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i)
  return titleMatch?.[1] ? decodeHtml(titleMatch[1]) : null
}

function stripTags(text: string) {
  return decodeHtml(
    text
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  )
}

function extractById(html: string, id: string) {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`<[^>]+id=["']${escaped}["'][^>]*>([\\s\\S]*?)<\\/[^>]+>`, 'i')
  const match = html.match(pattern)
  return match?.[1] ? stripTags(match[1]) : null
}

function extractAttrById(html: string, id: string, attr: string) {
  const escapedId = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const escapedAttr = attr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const patternA = new RegExp(`<[^>]+id=["']${escapedId}["'][^>]+${escapedAttr}=["']([^"']+)["'][^>]*>`, 'i')
  const patternB = new RegExp(`<[^>]+${escapedAttr}=["']([^"']+)["'][^>]+id=["']${escapedId}["'][^>]*>`, 'i')
  const match = html.match(patternA) || html.match(patternB)
  return match?.[1] ? decodeHtml(match[1]) : null
}

function normalizeAmazonUrl(url: URL) {
  const host = url.hostname.toLowerCase()
  if (!(host === 'amzn.to' || host.endsWith('.amzn.to') || host === 'amazon.com' || host.endsWith('.amazon.com'))) {
    return url.toString()
  }

  const appLike = url.pathname.match(/\/dp\/([A-Z0-9]{10})(?:[/?]|$)/i)
  if (appLike) {
    return `${url.protocol}//${url.hostname}/dp/${appLike[1]}`
  }

  const productLike = url.pathname.match(/\/gp\/product\/([A-Z0-9]{10})(?:[/?]|$)/i)
  if (productLike) {
    return `${url.protocol}//${url.hostname}/gp/product/${productLike[1]}`
  }

  return `${url.protocol}//${url.hostname}${url.pathname}`
}

function extractAmazonPreview(html: string, parsed: URL): Partial<PreviewPayload> | null {
  const rawTitle =
    extractById(html, 'productTitle') ||
    extractMeta(html, 'title') ||
    extractMeta(html, 'og:title') ||
    extractTitle(html)

  const cleanedTitle = rawTitle
    ?.replace(/\s*:\s*Amazon(?:\.[A-Za-z.]+)?\s*$/i, '')
    .replace(/^\s*Amazon(?:\.[A-Za-z.]+)?\s*:\s*/i, '')
    .trim() || null

  const description =
    extractMeta(html, 'og:description') ||
    extractMeta(html, 'description') ||
    extractById(html, 'feature-bullets') ||
    null

  const image =
    extractAttrById(html, 'landingImage', 'data-old-hires') ||
    extractAttrById(html, 'landingImage', 'src') ||
    extractMeta(html, 'og:image') ||
    extractMeta(html, 'twitter:image') ||
    null

  const hasProductSignal = Boolean(
    cleanedTitle &&
    cleanedTitle.toLowerCase() !== 'amazon' &&
    (/\/dp\/[A-Z0-9]{10}/i.test(parsed.pathname) || /\/gp\/product\/[A-Z0-9]{10}/i.test(parsed.pathname))
  )

  if (!hasProductSignal && !image) return null

  return {
    url: normalizeAmazonUrl(parsed),
    title: cleanedTitle,
    description,
    image,
    siteName: 'Amazon',
  }
}

function isChatGptHost(hostname: string) {
  const host = hostname.toLowerCase()
  return host === 'chatgpt.com' || host.endsWith('.chatgpt.com') || host === 'chat.openai.com' || host.endsWith('.chat.openai.com')
}

function isGenericChatGptPreviewText(value: string) {
  const lower = value.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim()
  return (
    lower === 'chatgpt' ||
    lower === 'openai' ||
    lower === 'shared chat' ||
    lower === 'shared conversation' ||
    lower === 'just a moment' ||
    lower === 'please wait' ||
    lower.includes("see what this chat's about") ||
    lower.includes('open this chat to take a look') ||
    lower.includes('chatgpt helps you get answers') ||
    lower.includes('log in to view this shared chat') ||
    lower.includes('sign up or log in to chat')
  )
}

function cleanChatGptTitle(value: string | null) {
  const cleaned = value
    ?.replace(/\s*[|—-]\s*ChatGPT\s*$/i, '')
    .replace(/^ChatGPT\s*[|—-]\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim() || null

  if (!cleaned) return null
  if (isGenericChatGptPreviewText(cleaned)) return null
  return cleaned
}

function decodeJsonStringLiteral(raw: string) {
  try {
    return JSON.parse(`"${raw}"`) as string
  } catch {
    return raw
      .replace(/\\"/g, '"')
      .replace(/\\n/g, ' ')
      .replace(/\\u003c/g, '<')
      .replace(/\\u003e/g, '>')
      .replace(/\\u0026/g, '&')
  }
}

function cleanPreviewText(value: string | null) {
  const cleaned = stripTags(value ?? '')
    .replace(/\s+/g, ' ')
    .replace(/^ChatGPT said:\s*/i, '')
    .trim()

  if (!cleaned) return null
  if (cleaned.length < 18) return null
  if (isGenericChatGptPreviewText(cleaned)) return null
  if (/^https?:\/\//i.test(cleaned)) return null
  return cleaned.length > 260 ? `${cleaned.slice(0, 257).trim()}...` : cleaned
}

function extractJsonStringValues(html: string, keys: string[]) {
  const values: string[] = []
  for (const key of keys) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const pattern = new RegExp(`"${escaped}"\\s*:\\s*"((?:\\\\.|[^"\\\\]){8,800})"`, 'gi')
    let match: RegExpExecArray | null
    while ((match = pattern.exec(html)) !== null) {
      const value = cleanPreviewText(decodeJsonStringLiteral(match[1]))
      if (value && !values.includes(value)) values.push(value)
      if (values.length >= 8) return values
    }
  }
  return values
}

function extractJsonArrayTextValues(html: string, key: string) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`"${escaped}"\\s*:\\s*\\[\\s*"((?:\\\\.|[^"\\\\]){8,800})"`, 'gi')
  const values: string[] = []
  let match: RegExpExecArray | null
  while ((match = pattern.exec(html)) !== null) {
    const value = cleanPreviewText(decodeJsonStringLiteral(match[1]))
    if (value && !values.includes(value)) values.push(value)
    if (values.length >= 5) break
  }
  return values
}

function extractChatGptPreview(html: string, parsed: URL): Partial<PreviewPayload> {
  const metaTitle =
    cleanChatGptTitle(extractMeta(html, 'og:title')) ||
    cleanChatGptTitle(extractMeta(html, 'twitter:title')) ||
    cleanChatGptTitle(extractTitle(html))

  const titleCandidates = extractJsonStringValues(html, ['title', 'conversationTitle', 'conversation_title', 'name'])
    .map(cleanChatGptTitle)
    .filter((value): value is string => Boolean(value))
  const textCandidates = [
    cleanPreviewText(extractMeta(html, 'og:description')),
    cleanPreviewText(extractMeta(html, 'description')),
    ...extractJsonArrayTextValues(html, 'parts'),
    ...extractJsonStringValues(html, ['text', 'content', 'value', 'message']),
  ].filter((value): value is string => Boolean(value))

  const title = metaTitle || titleCandidates.find((value) => value.length <= 120) || 'Shared ChatGPT conversation'
  const description = textCandidates.find((value) => value !== title) || 'A shared ChatGPT conversation from chatgpt.com.'
  return {
    url: parsed.toString(),
    title,
    description,
    image: null,
    siteName: 'ChatGPT',
  }
}

async function fetchTwitterOEmbed(url: string): Promise<Partial<PreviewPayload> | null> {
  try {
    const endpoint = `https://publish.twitter.com/oembed?url=${encodeURIComponent(url)}&omit_script=1`
    const res = await safeFetchText(endpoint, {
      headers: { 'User-Agent': BOT_UA, Accept: 'application/json' },
      maxBytes: 200_000,
      timeoutMs: 4000,
    })
    if (!res.ok) return null
    const data = JSON.parse(res.text) as { author_name?: string; html?: string; provider_name?: string }
    const text = data.html
      ? data.html
          .replace(/<script[\s\S]*?<\/script>/gi, '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
      : null
    return {
      title: data.author_name ? `Post by ${data.author_name}` : 'X Post',
      description: text || null,
      siteName: data.provider_name || 'X',
    }
  } catch {
    return null
  }
}

export async function handleLinkPreviewRequest(request: Request, mode: LinkPreviewMode) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rl = checkRateLimit({
    key: `link-preview:${mode}:${user.id}:${getClientIp(request)}`,
    limit: 60,
    windowMs: 60_000,
  })
  if (!rl.ok) {
    return NextResponse.json({ error: 'Too many requests. Please slow down.' }, { status: 429, headers: buildRateLimitHeaders(rl) })
  }

  const requestUrl = new URL(request.url)
  const raw = requestUrl.searchParams.get('url') || ''
  if (!raw.trim()) return NextResponse.json({ error: 'Missing url' }, { status: 400 })

  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return NextResponse.json({ error: 'Invalid url' }, { status: 400 })
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return NextResponse.json({ error: 'Only http/https allowed' }, { status: 400 })
  }

  if (mode === 'allowlist' && !isAllowedHost(parsed.hostname)) {
    return NextResponse.json({ error: 'Host not allowed for previews' }, { status: 400 })
  }

  const host = parsed.hostname.toLowerCase()
  const isAmazon = host === 'amazon.com' || host.endsWith('.amazon.com') || host === 'amzn.to' || host.endsWith('.amzn.to')
  const isChatGpt = isChatGptHost(host)
  const oembed = parsed.hostname.endsWith('x.com') || parsed.hostname.endsWith('twitter.com')
    ? await fetchTwitterOEmbed(parsed.toString())
    : null

  try {
    const response = await safeFetchText(parsed.toString(), {
      headers: {
        'User-Agent': isAmazon || isChatGpt ? BROWSER_UA : BOT_UA,
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      maxBytes: 1_000_000,
      timeoutMs: 6000,
      allowUrl:
        mode === 'allowlist'
          ? (hop) => {
              if (!isAllowedHost(hop.hostname)) throw new UnsafeUrlError('Redirected off the allowlist')
            }
          : undefined,
    })

    if (!response.ok) {
      if (isChatGpt) {
        const payload: PreviewPayload = {
          url: parsed.toString(),
          title: 'Shared ChatGPT conversation',
          description: 'A shared ChatGPT conversation from chatgpt.com.',
          image: null,
          siteName: 'ChatGPT',
        }
        return NextResponse.json(payload, { headers: buildRateLimitHeaders(rl) })
      }

      const fallback: PreviewPayload = {
        url: parsed.toString(),
        title: oembed?.title ?? parsed.hostname,
        description: oembed?.description ?? null,
        image: null,
        siteName: oembed?.siteName ?? parsed.hostname.replace(/^www\./, ''),
      }
      return NextResponse.json(fallback, { headers: buildRateLimitHeaders(rl) })
    }

    // Only HTML is parsed; anything else (a PDF, an image, a download) gets the plain fallback card.
    const html = /html|xml/i.test(response.contentType) || !response.contentType ? response.text : ''
    if (isChatGpt) {
      const chatGptPreview = extractChatGptPreview(html, parsed)
      return NextResponse.json(chatGptPreview, { headers: buildRateLimitHeaders(rl) })
    }

    const amazonPreview = isAmazon ? extractAmazonPreview(html, parsed) : null
    if (amazonPreview?.title || amazonPreview?.image || amazonPreview?.description) {
      const payload: PreviewPayload = {
        url: amazonPreview.url ?? normalizeAmazonUrl(parsed),
        title: amazonPreview.title ?? parsed.hostname,
        description: amazonPreview.description ?? null,
        image: amazonPreview.image ?? null,
        siteName: amazonPreview.siteName ?? 'Amazon',
      }
      return NextResponse.json(payload, { headers: buildRateLimitHeaders(rl) })
    }
    const title = extractTitle(html) || oembed?.title || parsed.hostname
    const description = extractMeta(html, 'og:description') || extractMeta(html, 'description') || oembed?.description || null
    const image = toAbsoluteHttpsUrl(
      extractMeta(html, 'og:image') || extractMeta(html, 'og:image:secure_url') || extractMeta(html, 'twitter:image'),
      parsed
    )
    const siteName = extractMeta(html, 'og:site_name') || oembed?.siteName || parsed.hostname.replace(/^www\./, '')

    const payload: PreviewPayload = {
      url: parsed.toString(),
      title,
      description,
      image,
      siteName,
    }

    return NextResponse.json(payload, { headers: buildRateLimitHeaders(rl) })
  } catch (error) {
    if (error instanceof UnsafeUrlError) {
      return NextResponse.json({ error: 'URL is not allowed for previews' }, { status: 400, headers: buildRateLimitHeaders(rl) })
    }
    if (isChatGpt) {
      const payload: PreviewPayload = {
        url: parsed.toString(),
        title: 'Shared ChatGPT conversation',
        description: 'A shared ChatGPT conversation from chatgpt.com.',
        image: null,
        siteName: 'ChatGPT',
      }
      return NextResponse.json(payload, { headers: buildRateLimitHeaders(rl) })
    }

    const payload: PreviewPayload = {
      url: parsed.toString(),
      title: oembed?.title ?? parsed.hostname,
      description: oembed?.description ?? null,
      image: null,
      siteName: oembed?.siteName ?? parsed.hostname.replace(/^www\./, ''),
    }
    return NextResponse.json(payload, { headers: buildRateLimitHeaders(rl) })
  }
}
