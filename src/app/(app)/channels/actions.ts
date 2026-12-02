'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logActivityEvent } from '@/lib/activity/events'

export type HumanChannelRow = {
  id: string
  owner_id: string
  name: string
  archived_at?: string | null
  pinned_at?: string | null
  weather_bot_enabled?: boolean
  weather_zip?: string | null
  time_bot_enabled?: boolean
  time_bot_controls_visible?: boolean
  time_bot_favorites?: string[] | null
  time_bot_stopwatch_started_at?: string | null
  created_at: string
  updated_at: string
}

export type HumanMessageRow = {
  id: string
  channel_id: string
  author_id: string | null
  bot_name?: string | null
  content: string | null
  image_storage_path: string | null
  image_mime_type: string | null
  reply_to_message_id: string | null
  created_at: string
  edited_at?: string | null
}

export type HumanMessageReactionRow = {
  id: string
  message_id: string
  user_id: string
  emoji: string
  created_at: string
}

export type HumanGeneratedImagePickerItem = {
  id: string
  prompt: string
  storage_path: string
  preview_url: string | null
  created_at: string
}

export type HumanChannelAccessMember = {
  user_id: string
  display_name: string
  role: 'admin' | 'partner' | 'child'
}

type ProfileRole = 'admin' | 'partner' | 'child' | null
const WEATHER_BOT_NAME = 'Weather Bot'
const WEATHER_PAYLOAD_PREFIX = '__WEATHERBOT_V1__:'
const TIME_BOT_NAME = 'Time Bot'
const GROCERY_BOT_NAME = 'Grocery Bot'
const TIME_BOT_TIMER_PREFIX = '__TIMEBOT_TIMER_V1__:'
const TIME_BOT_STOPWATCH_PREFIX = '__TIMEBOT_STOPWATCH_V1__:'
const BOT_HELP_PREFIX = '__BOTHELP_V1__:'
const RESERVED_STRUCTURED_PREFIXES = [
  WEATHER_PAYLOAD_PREFIX,
  TIME_BOT_TIMER_PREFIX,
  TIME_BOT_STOPWATCH_PREFIX,
  BOT_HELP_PREFIX,
]

function isFiniteNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value)
}

function isIsoDate(value: unknown) {
  if (typeof value !== 'string') return false
  const ts = Date.parse(value)
  return Number.isFinite(ts)
}

function parseStructuredPayload(content: string, prefix: string) {
  try {
    const parsed = JSON.parse(content.slice(prefix.length)) as Record<string, unknown>
    return parsed
  } catch {
    return null
  }
}

function validateWeatherPayload(content: string) {
  if (!content.startsWith(WEATHER_PAYLOAD_PREFIX)) return true
  const payload = parseStructuredPayload(content, WEATHER_PAYLOAD_PREFIX)
  if (!payload) return false
  if (payload.kind !== 'weather_report') return false
  if (typeof payload.zip !== 'string' || typeof payload.location !== 'string') return false
  if (!isIsoDate(payload.updatedAt)) return false
  if (payload.sunrise !== null && payload.sunrise !== undefined && !isIsoDate(payload.sunrise)) return false
  if (payload.sunset !== null && payload.sunset !== undefined && !isIsoDate(payload.sunset)) return false
  return true
}

function validateTimerPayload(content: string) {
  if (!content.startsWith(TIME_BOT_TIMER_PREFIX)) return true
  const payload = parseStructuredPayload(content, TIME_BOT_TIMER_PREFIX)
  if (!payload) return false
  if (!isIsoDate(payload.dueAt)) return false
  if (!isFiniteNumber(payload.durationMs)) return false
  const duration = payload.durationMs as number
  if (duration <= 0 || duration > 24 * 60 * 60 * 1000) return false
  return true
}

function validateStopwatchPayload(content: string) {
  if (!content.startsWith(TIME_BOT_STOPWATCH_PREFIX)) return true
  const payload = parseStructuredPayload(content, TIME_BOT_STOPWATCH_PREFIX)
  if (!payload) return false
  if (payload.mode !== 'start' && payload.mode !== 'stop' && payload.mode !== 'reset') return false
  if (!isFiniteNumber(payload.elapsedMs)) return false
  if (payload.startedAt !== null && payload.startedAt !== undefined && !isIsoDate(payload.startedAt)) return false
  if (payload.stoppedAt !== null && payload.stoppedAt !== undefined && !isIsoDate(payload.stoppedAt)) return false
  return true
}

function validateBotHelpPayload(content: string) {
  if (!content.startsWith(BOT_HELP_PREFIX)) return true
  const payload = parseStructuredPayload(content, BOT_HELP_PREFIX)
  if (!payload) return false
  if (typeof payload.channelName !== 'string') return false
  if (!isIsoDate(payload.generatedAt)) return false
  if (!Array.isArray(payload.sections)) return false
  return true
}

function validateStructuredContent(content: string | null | undefined) {
  if (!content) return true
  return (
    validateWeatherPayload(content) &&
    validateTimerPayload(content) &&
    validateStopwatchPayload(content) &&
    validateBotHelpPayload(content)
  )
}

function fallbackStructuredContent(content: string | null | undefined, botName: string | null | undefined) {
  const fallback = botName ? `${botName}: Message` : 'System message'
  if (!content) return fallback
  if (!RESERVED_STRUCTURED_PREFIXES.some((prefix) => content.startsWith(prefix))) return content
  return `${fallback} (recovered malformed payload)`
}

function sanitizeUserMessageContent(content: string | null) {
  if (!content) return content
  if (RESERVED_STRUCTURED_PREFIXES.some((prefix) => content.startsWith(prefix))) {
    return `[text] ${content}`
  }
  return content
}

function parseZip(value: string | null | undefined): string | null {
  if (!value) return null
  const m = value.trim().match(/^(\d{5})$/)
  return m ? m[1] : null
}

function parseForecastCommand(content: string | null): { zip: string | null; days: number | null } | null {
  if (!content) return null
  const trimmed = content.trim()
  if (!/^\/forecast\b/i.test(trimmed)) return null
  const parts = trimmed.split(/\s+/).slice(1)
  if (parts.length === 0) return { zip: null, days: null }
  if (parts.length === 1) {
    if (/^\d{5}$/.test(parts[0])) return { zip: parts[0], days: null }
    if (/^\d{1,2}$/.test(parts[0])) return { zip: null, days: Number.parseInt(parts[0], 10) }
    return null
  }
  if (parts.length >= 2) {
    const zip = /^\d{5}$/.test(parts[0]) ? parts[0] : null
    const days = /^\d{1,2}$/.test(parts[1]) ? Number.parseInt(parts[1], 10) : null
    if (!zip && !days) return null
    return { zip, days }
  }
  return null
}

function parseTimerDurationMs(raw: string | null): number | null {
  if (!raw) return null
  const match = raw.trim().match(/^(\d+)\s*(s|m|h)$/i)
  if (!match) return null
  const amount = Number.parseInt(match[1], 10)
  if (!Number.isFinite(amount) || amount <= 0) return null
  const unit = match[2].toLowerCase()
  const factor = unit === 'h' ? 60 * 60 * 1000 : unit === 'm' ? 60 * 1000 : 1000
  const ms = amount * factor
  return ms > 24 * 60 * 60 * 1000 ? null : ms
}

async function resolveLocationTime(locationQuery: string) {
  const query = locationQuery.trim()
  if (!query) return null
  const geoRes = await fetch(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=1&language=en&format=json`,
    { cache: 'no-store' }
  )
  if (!geoRes.ok) return null
  const geoJson = await geoRes.json() as {
    results?: Array<{
      name?: string
      admin1?: string
      country?: string
      timezone?: string
    }>
  }
  const result = geoJson.results?.[0]
  if (!result?.timezone) return null
  const now = new Date()
  const timeText = new Intl.DateTimeFormat('en-US', {
    timeZone: result.timezone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
    timeZoneName: 'short',
  }).format(now)
  const locationLabel = [result.name, result.admin1, result.country].filter(Boolean).join(', ')
  return {
    locationLabel: locationLabel || query,
    timezone: result.timezone,
    timeText,
  }
}

function weatherCodeToLabel(code: number | null | undefined): string {
  switch (code) {
    case 0: return 'Clear sky'
    case 1: return 'Mostly clear'
    case 2: return 'Partly cloudy'
    case 3: return 'Overcast'
    case 45:
    case 48: return 'Fog'
    case 51:
    case 53:
    case 55: return 'Drizzle'
    case 56:
    case 57: return 'Freezing drizzle'
    case 61:
    case 63:
    case 65: return 'Rain'
    case 66:
    case 67: return 'Freezing rain'
    case 71:
    case 73:
    case 75:
    case 77: return 'Snow'
    case 80:
    case 81:
    case 82: return 'Rain showers'
    case 85:
    case 86: return 'Snow showers'
    case 95: return 'Thunderstorm'
    case 96:
    case 99: return 'Thunderstorm with hail'
    default: return 'Unknown conditions'
  }
}

async function buildWeatherSummary(zip: string) {
  const geoRes = await fetch(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(zip)}&count=1&country=US&language=en&format=json`,
    { cache: 'no-store' }
  )
  if (!geoRes.ok) return `I couldn't resolve ZIP \`${zip}\` right now. Try again in a moment.`
  const geoJson = await geoRes.json() as {
    results?: Array<{ latitude: number; longitude: number; name?: string; admin1?: string }>
  }
  const location = geoJson.results?.[0]
  if (!location) return `I couldn't find ZIP \`${zip}\`. Use a 5-digit US ZIP like \`/setzip 28277\`.`

  const wxRes = await fetch(
    `https://api.open-meteo.com/v1/forecast?latitude=${location.latitude}&longitude=${location.longitude}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,precipitation,pressure_msl&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=auto`,
    { cache: 'no-store' }
  )
  if (!wxRes.ok) return `I couldn't fetch weather for \`${zip}\` right now. Try again in a moment.`
  const wxJson = await wxRes.json() as {
    current?: {
      temperature_2m?: number
      apparent_temperature?: number
      relative_humidity_2m?: number
      wind_speed_10m?: number
      wind_direction_10m?: number
      precipitation?: number
      pressure_msl?: number
      weather_code?: number
    }
    daily?: {
      time?: string[]
      temperature_2m_max?: number[]
      temperature_2m_min?: number[]
      precipitation_probability_max?: number[]
      weather_code?: number[]
      sunrise?: string[]
      sunset?: string[]
    }
  }
  const current = wxJson.current
  if (!current) return `Weather data for \`${zip}\` is temporarily unavailable.`
  const todayCode = wxJson.daily?.weather_code?.[0] ?? current.weather_code ?? null
  const todayHigh = wxJson.daily?.temperature_2m_max?.[0]
  const todayLow = wxJson.daily?.temperature_2m_min?.[0]
  const rainChance = wxJson.daily?.precipitation_probability_max?.[0]
  const city = [location.name, location.admin1].filter(Boolean).join(', ')

  const payload = {
    version: 1,
    kind: 'weather_report',
    zip,
    location: city || zip,
    nowTempF: current.temperature_2m ?? null,
    feelsLikeF: current.apparent_temperature ?? current.temperature_2m ?? null,
    nowCondition: weatherCodeToLabel(current.weather_code),
    windMph: current.wind_speed_10m ?? null,
    windDirDeg: current.wind_direction_10m ?? null,
    humidityPct: current.relative_humidity_2m ?? null,
    precipMmNow: current.precipitation ?? null,
    pressureMslHpa: current.pressure_msl ?? null,
    todayHighF: todayHigh ?? null,
    todayLowF: todayLow ?? null,
    rainChancePct: rainChance ?? null,
    todayCondition: weatherCodeToLabel(todayCode),
    sunrise: wxJson.daily?.sunrise?.[0] ?? null,
    sunset: wxJson.daily?.sunset?.[0] ?? null,
    updatedAt: new Date().toISOString(),
  }
  return `${WEATHER_PAYLOAD_PREFIX}${JSON.stringify(payload)}`
}

async function buildForecastSummary(zip: string, days: number) {
  const clampedDays = Math.max(1, Math.min(10, days))
  const geoRes = await fetch(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(zip)}&count=1&country=US&language=en&format=json`,
    { cache: 'no-store' }
  )
  if (!geoRes.ok) return `I couldn't resolve ZIP \`${zip}\` right now. Try again in a moment.`
  const geoJson = await geoRes.json() as {
    results?: Array<{ latitude: number; longitude: number; name?: string; admin1?: string }>
  }
  const location = geoJson.results?.[0]
  if (!location) return `I couldn't find ZIP \`${zip}\`. Use a 5-digit US ZIP like \`/setzip 28277\`.`

  const wxRes = await fetch(
    `https://api.open-meteo.com/v1/forecast?latitude=${location.latitude}&longitude=${location.longitude}&forecast_days=${clampedDays}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=auto`,
    { cache: 'no-store' }
  )
  if (!wxRes.ok) return `I couldn't fetch forecast for \`${zip}\` right now. Try again in a moment.`
  const wxJson = await wxRes.json() as {
    daily?: {
      time?: string[]
      weather_code?: number[]
      temperature_2m_max?: number[]
      temperature_2m_min?: number[]
      precipitation_probability_max?: number[]
      sunrise?: string[]
      sunset?: string[]
    }
  }

  const daysData = wxJson.daily?.time ?? []
  if (daysData.length === 0) return `Forecast for \`${zip}\` is temporarily unavailable.`
  const rows: string[] = []
  for (let i = 0; i < Math.min(clampedDays, daysData.length); i += 1) {
    const dayLabel = new Date(daysData[i]).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })
    const hi = wxJson.daily?.temperature_2m_max?.[i]
    const lo = wxJson.daily?.temperature_2m_min?.[i]
    const rain = wxJson.daily?.precipitation_probability_max?.[i]
    const code = wxJson.daily?.weather_code?.[i]
    const sunrise = wxJson.daily?.sunrise?.[i]
    const sunset = wxJson.daily?.sunset?.[i]
    rows.push(
      `• **${dayLabel}**: ${hi !== undefined ? Math.round(hi) : '--'}° / ${lo !== undefined ? Math.round(lo) : '--'}° • ${weatherCodeToLabel(code)} • Rain ${rain ?? 0}%` +
        `${sunrise ? ` • Sunrise ${new Date(sunrise).toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit' })}` : ''}` +
        `${sunset ? ` • Sunset ${new Date(sunset).toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit' })}` : ''}`
    )
  }

  const city = [location.name, location.admin1].filter(Boolean).join(', ')
  return [
    `📅 **${WEATHER_BOT_NAME} Forecast** (${city || zip})`,
    `ZIP: \`${zip}\` • Next **${Math.min(clampedDays, daysData.length)}** day(s)`,
    ...rows,
    'Commands: `/forecast 7`, `/forecast 10001 5`, `/weather`',
  ].join('\n')
}

type GroceryApiProduct = {
  product_name?: string
  brands?: string
  ingredients_n?: number
  nova_group?: number
  nutriscore_grade?: string
  ingredients_text?: string
  url?: string
  countries_tags?: string[]
}

type GrocerySortMode =
  | 'relevance'
  | 'nutriscore_asc'
  | 'nutriscore_desc'
  | 'ingredients_asc'
  | 'ingredients_desc'
  | 'nova_asc'
  | 'nova_desc'

type GroceryQueryOptions = {
  term: string
  limit: number
  sort: GrocerySortMode
}

const GROCERY_DEFAULT_LIMIT = 5
const GROCERY_MAX_LIMIT = 10

function clampGroceryLimit(limit: number) {
  return Math.min(GROCERY_MAX_LIMIT, Math.max(1, limit))
}

function nutriScoreRank(grade: string | null) {
  const g = (grade ?? '').toLowerCase()
  if (g === 'a') return 1
  if (g === 'b') return 2
  if (g === 'c') return 3
  if (g === 'd') return 4
  if (g === 'e') return 5
  return 999
}

function parseGroceryQuery(rawQuery: string): GroceryQueryOptions {
  const q = rawQuery.trim()
  const topByFor = q.match(/^top\s+(\d{1,2})\s+(?:by\s+)?(nutriscore|ingredients|nova)\s+for\s+(.+)$/i)
  if (topByFor) {
    const metric = topByFor[2].toLowerCase()
    const sort: GrocerySortMode = metric === 'nutriscore'
      ? 'nutriscore_asc'
      : metric === 'ingredients'
        ? 'ingredients_asc'
        : 'nova_asc'
    return { term: topByFor[3].trim(), limit: clampGroceryLimit(Number(topByFor[1])), sort }
  }
  const topBy = q.match(/^top\s+(\d{1,2})\s+(?:by\s+)?(nutriscore|ingredients|nova)\s+(.+)$/i)
  if (topBy) {
    const metric = topBy[2].toLowerCase()
    const sort: GrocerySortMode = metric === 'nutriscore'
      ? 'nutriscore_asc'
      : metric === 'ingredients'
        ? 'ingredients_asc'
        : 'nova_asc'
    return { term: topBy[3].trim(), limit: clampGroceryLimit(Number(topBy[1])), sort }
  }
  const bestNutri = q.match(/^(?:best|top)\s+(\d{1,2})\s+nutriscore(?:\s+for)?\s+(.+)$/i)
  if (bestNutri) {
    return { term: bestNutri[2].trim(), limit: clampGroceryLimit(Number(bestNutri[1])), sort: 'nutriscore_asc' }
  }
  const worstNutri = q.match(/^worst\s+(\d{1,2})\s+nutriscore(?:\s+for)?\s+(.+)$/i)
  if (worstNutri) {
    return { term: worstNutri[2].trim(), limit: clampGroceryLimit(Number(worstNutri[1])), sort: 'nutriscore_desc' }
  }
  return { term: q, limit: GROCERY_DEFAULT_LIMIT, sort: 'relevance' }
}

function sortLabel(sort: GrocerySortMode) {
  switch (sort) {
    case 'nutriscore_asc': return 'best Nutri-Score first'
    case 'nutriscore_desc': return 'worst Nutri-Score first'
    case 'ingredients_asc': return 'fewest ingredients first'
    case 'ingredients_desc': return 'most ingredients first'
    case 'nova_asc': return 'lowest NOVA first'
    case 'nova_desc': return 'highest NOVA first'
    default: return 'relevance'
  }
}

function ingredientComplexityLabel(ingredientsN: number | null) {
  if (ingredientsN === null) return 'Unknown ingredients'
  if (ingredientsN <= 5) return 'Very simple'
  if (ingredientsN <= 10) return 'Simple'
  if (ingredientsN <= 18) return 'Moderate'
  return 'Highly processed likely'
}

function processingSignal(ingredientsN: number | null, nova: number | null, nutriGrade: string | null) {
  let score = 0
  if (ingredientsN !== null) {
    if (ingredientsN <= 5) score += 2
    else if (ingredientsN <= 10) score += 1
    else if (ingredientsN >= 19) score -= 2
    else if (ingredientsN >= 13) score -= 1
  }
  if (nova !== null) {
    if (nova <= 2) score += 2
    else if (nova === 3) score -= 1
    else if (nova >= 4) score -= 2
  }
  const g = (nutriGrade || '').toLowerCase()
  if (g === 'a' || g === 'b') score += 1
  else if (g === 'd' || g === 'e') score -= 1

  if (score >= 3) return { label: 'Great option', emoji: '✅' }
  if (score >= 1) return { label: 'Good option', emoji: '👍' }
  if (score >= -1) return { label: 'Mixed signals', emoji: '⚠️' }
  return { label: 'Limit/avoid often', emoji: '🚫' }
}

async function buildGrocerySummary(query: string) {
  const normalized = query.trim()
  if (!normalized) {
    return `🛒 **${GROCERY_BOT_NAME}**\nUse \`/grocery <product>\` (example: \`/grocery granola bar\`).\nTip: fewer ingredients usually means less processed.`
  }
  if (/^help$/i.test(normalized)) {
    return `🛒 **${GROCERY_BOT_NAME} Help**
• \`/grocery <product>\` → search products and processing signals
• \`/grocery top 5 nutriscore for cottage cheese\` → rank by best Nutri-Score
• \`/grocery top 5 ingredients for granola bar\` → shortest ingredient lists first
• \`/grocery help\` → show this help

Signals shown:
• Ingredient count (fewer is usually better)
• NOVA group (1–2 less processed, 4 ultra-processed)
• Nutri-Score (A best → E worst)`
  }

  const parsed = parseGroceryQuery(normalized)
  if (!parsed.term) {
    return `🛒 Add a product after the command. Example: \`/grocery top 5 nutriscore for cottage cheese\`.`
  }

  const res = await fetch(
    `https://us.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(parsed.term)}&search_simple=1&action=process&json=1&page_size=40&fields=product_name,brands,ingredients_n,nova_group,nutriscore_grade,ingredients_text,url,countries_tags`,
    { cache: 'no-store' }
  )
  if (!res.ok) {
    return `🛒 I couldn't reach grocery data right now. Try again in a moment.`
  }

  const json = (await res.json()) as { products?: GroceryApiProduct[] }
  const filtered = (json.products ?? [])
    .filter((p) => {
      const tags = p.countries_tags ?? []
      if (tags.length === 0) return true
      return tags.some((tag) => tag.includes('united-states'))
    })
    .filter((p) => (p.product_name || '').trim().length > 0)

  const products = [...filtered]
  if (parsed.sort === 'nutriscore_asc') {
    products.sort((a, b) => nutriScoreRank(a.nutriscore_grade ?? null) - nutriScoreRank(b.nutriscore_grade ?? null))
  } else if (parsed.sort === 'nutriscore_desc') {
    products.sort((a, b) => nutriScoreRank(b.nutriscore_grade ?? null) - nutriScoreRank(a.nutriscore_grade ?? null))
  } else if (parsed.sort === 'ingredients_asc') {
    products.sort((a, b) => {
      const av = Number.isFinite(a.ingredients_n) ? Number(a.ingredients_n) : 999
      const bv = Number.isFinite(b.ingredients_n) ? Number(b.ingredients_n) : 999
      return av - bv
    })
  } else if (parsed.sort === 'ingredients_desc') {
    products.sort((a, b) => {
      const av = Number.isFinite(a.ingredients_n) ? Number(a.ingredients_n) : -1
      const bv = Number.isFinite(b.ingredients_n) ? Number(b.ingredients_n) : -1
      return bv - av
    })
  } else if (parsed.sort === 'nova_asc') {
    products.sort((a, b) => {
      const av = Number.isFinite(a.nova_group) ? Number(a.nova_group) : 999
      const bv = Number.isFinite(b.nova_group) ? Number(b.nova_group) : 999
      return av - bv
    })
  } else if (parsed.sort === 'nova_desc') {
    products.sort((a, b) => {
      const av = Number.isFinite(a.nova_group) ? Number(a.nova_group) : -1
      const bv = Number.isFinite(b.nova_group) ? Number(b.nova_group) : -1
      return bv - av
    })
  }

  const limited = products.slice(0, parsed.limit)

  if (limited.length === 0) {
    return `🛒 No products found for **${parsed.term}**. Try a broader query (example: \`/grocery yogurt\`).`
  }

  const lines = limited.map((p, idx) => {
    const name = p.product_name?.trim() || `Result ${idx + 1}`
    const brand = p.brands?.split(',')[0]?.trim() || 'Unknown brand'
    const ingredientsN = Number.isFinite(p.ingredients_n) ? Number(p.ingredients_n) : null
    const nova = Number.isFinite(p.nova_group) ? Number(p.nova_group) : null
    const nutri = (p.nutriscore_grade || '').toUpperCase() || '--'
    const signal = processingSignal(ingredientsN, nova, nutri === '--' ? null : nutri)
    const ingredientsPreview = p.ingredients_text?.slice(0, 120).trim()
    return [
      `${idx + 1}. **${name}** (${brand})`,
      `   ${signal.emoji} ${signal.label} • Ingredients: ${ingredientsN ?? '--'} (${ingredientComplexityLabel(ingredientsN)}) • NOVA: ${nova ?? '--'} • Nutri-Score: ${nutri}`,
      ingredientsPreview ? `   Ingredients preview: ${ingredientsPreview}${p.ingredients_text && p.ingredients_text.length > 120 ? '…' : ''}` : '',
    ].filter(Boolean).join('\n')
  })

  return [
    `🛒 **${GROCERY_BOT_NAME}** U.S. results for **${parsed.term}**`,
    `Sort: **${sortLabel(parsed.sort)}** • Showing **${limited.length}** of ${filtered.length} matched products`,
    ...lines,
    '',
    'Rule of thumb: choose items with shorter ingredient lists and lower NOVA when possible.',
    'Commands: `/grocery <product>`, `/grocery top 5 nutriscore for <product>`, `/grocery help`',
    'Data source: OpenFoodFacts U.S. catalog (availability can vary by store/region).',
  ].join('\n')
}

async function postWeatherBotMessage(channelId: string, content: string) {
  const safeContent = validateStructuredContent(content)
    ? content
    : fallbackStructuredContent(content, WEATHER_BOT_NAME)
  const admin = createAdminClient()
  await admin.from('human_chat_messages').insert({
    channel_id: channelId,
    author_id: null,
    bot_name: WEATHER_BOT_NAME,
    content: safeContent,
  })
  await admin
    .from('human_chat_channels')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', channelId)
}

async function postTimeBotMessage(channelId: string, content: string) {
  const safeContent = validateStructuredContent(content)
    ? content
    : fallbackStructuredContent(content, TIME_BOT_NAME)
  const admin = createAdminClient()
  await admin.from('human_chat_messages').insert({
    channel_id: channelId,
    author_id: null,
    bot_name: TIME_BOT_NAME,
    content: safeContent,
  })
  await admin
    .from('human_chat_channels')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', channelId)
}

async function postGroceryBotMessage(channelId: string, content: string) {
  const safeContent = validateStructuredContent(content)
    ? content
    : fallbackStructuredContent(content, GROCERY_BOT_NAME)
  const admin = createAdminClient()
  await admin.from('human_chat_messages').insert({
    channel_id: channelId,
    author_id: null,
    bot_name: GROCERY_BOT_NAME,
    content: safeContent,
  })
  await admin
    .from('human_chat_channels')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', channelId)
}

async function getCurrentHumanChatActor() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { supabase, user: null as null, role: null as ProfileRole, isAdmin: false }
  const { data: me } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle()
  const role = (me?.role ?? null) as ProfileRole
  return { supabase, user, role, isAdmin: role === 'admin' }
}

async function getHumanChannelAccessRows(channelIds: string[]) {
  const ids = Array.from(new Set(channelIds.filter(Boolean)))
  if (ids.length === 0) return [] as Array<{ channel_id: string; user_id: string }>
  const admin = createAdminClient()
  const { data, error } = await admin
    .from('human_chat_channel_members')
    .select('channel_id, user_id')
    .in('channel_id', ids)
  if (error) {
    console.error('Error fetching human channel access rows:', error)
    return []
  }
  return (data ?? []) as Array<{ channel_id: string; user_id: string }>
}

function filterVisibleHumanChannels(
  channels: HumanChannelRow[],
  userId: string,
  isAdmin: boolean,
  accessRows: Array<{ channel_id: string; user_id: string }>
) {
  if (isAdmin) return channels
  const allowedByChannel = new Map<string, Set<string>>()
  for (const row of accessRows) {
    if (!allowedByChannel.has(row.channel_id)) allowedByChannel.set(row.channel_id, new Set())
    allowedByChannel.get(row.channel_id)!.add(row.user_id)
  }
  return channels.filter((channel) => {
    if (channel.owner_id === userId) return true
    const allowed = allowedByChannel.get(channel.id)
    if (!allowed) return true // no allowlist set => visible to all members
    return allowed.has(userId)
  })
}

async function canUserAccessHumanChannel(channelId: string, userId: string, isAdmin: boolean, ownerId?: string | null) {
  if (isAdmin) return true
  if (ownerId && ownerId === userId) return true
  const rows = await getHumanChannelAccessRows([channelId])
  if (rows.length === 0) return true // no allowlist => visible to all
  return rows.some((row) => row.channel_id === channelId && row.user_id === userId)
}

export async function getHumanChannels(): Promise<HumanChannelRow[]> {
  const { supabase, user, isAdmin } = await getCurrentHumanChatActor()
  if (!user) return []

  const { data, error } = await supabase
    .from('human_chat_channels')
    .select('*')
    .is('archived_at', null)
    .order('updated_at', { ascending: false })

  if (error) {
    console.error('Error fetching human channels:', error)
    return []
  }

  const channels = (data ?? []) as HumanChannelRow[]
  const accessRows = await getHumanChannelAccessRows(channels.map((c) => c.id))
  return filterVisibleHumanChannels(channels, user.id, isAdmin, accessRows)
}

export async function getArchivedHumanChannels(): Promise<HumanChannelRow[]> {
  const { supabase, user, isAdmin } = await getCurrentHumanChatActor()
  if (!user) return []

  const { data, error } = await supabase
    .from('human_chat_channels')
    .select('*')
    .not('archived_at', 'is', null)
    .order('archived_at', { ascending: false })

  if (error) {
    console.error('Error fetching archived human channels:', error)
    return []
  }
  const channels = (data ?? []) as HumanChannelRow[]
  const accessRows = await getHumanChannelAccessRows(channels.map((c) => c.id))
  return filterVisibleHumanChannels(channels, user.id, isAdmin, accessRows)
}

export async function getHumanChannel(id: string, options?: { includeArchived?: boolean }): Promise<HumanChannelRow | null> {
  const { supabase, user, isAdmin } = await getCurrentHumanChatActor()
  if (!user) return null
  let query = supabase
    .from('human_chat_channels')
    .select('*')
    .eq('id', id)
  if (!options?.includeArchived) query = query.is('archived_at', null)
  const { data, error } = await query.single()

  if (error) return null
  const channel = data as HumanChannelRow
  const allowed = await canUserAccessHumanChannel(channel.id, user.id, isAdmin, channel.owner_id)
  return allowed ? channel : null
}

export async function getHumanMessages(channelId: string, limit = 200): Promise<HumanMessageRow[]> {
  const { supabase, user, isAdmin } = await getCurrentHumanChatActor()
  if (!user) return []
  const channel = await getHumanChannel(channelId, { includeArchived: true })
  if (!channel) return []
  const allowed = await canUserAccessHumanChannel(channelId, user.id, isAdmin, channel.owner_id)
  if (!allowed) return []
  const { data, error } = await supabase
    .from('human_chat_messages')
    .select('*')
    .eq('channel_id', channelId)
    .order('created_at', { ascending: true })
    .limit(limit)

  if (error) {
    console.error('Error fetching human messages:', error)
    return []
  }

  const rows = ((data ?? []) as HumanMessageRow[])
  const repairs: Array<{ id: string; content: string }> = []
  const sanitized = rows.map((row) => {
    if (validateStructuredContent(row.content)) return row
    const recovered = fallbackStructuredContent(row.content, row.bot_name ?? null)
    if (recovered !== row.content) {
      repairs.push({ id: row.id, content: recovered })
      return { ...row, content: recovered }
    }
    return row
  })

  if (repairs.length > 0) {
    const admin = createAdminClient()
    await Promise.all(
      repairs.map(async (repair) => {
        await admin
          .from('human_chat_messages')
          .update({ content: repair.content })
          .eq('id', repair.id)
      })
    )
  }

  return sanitized
}

export async function getHumanMessageReactions(messageIds: string[]): Promise<HumanMessageReactionRow[]> {
  const ids = Array.from(new Set(messageIds.filter(Boolean)))
  if (ids.length === 0) return []
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('human_chat_message_reactions')
    .select('*')
    .in('message_id', ids)
    .order('created_at', { ascending: true })

  if (error) {
    console.error('Error fetching human chat message reactions:', error)
    return []
  }

  return (data ?? []) as HumanMessageReactionRow[]
}

export async function getHumanChannelAccessConfig(channelId: string): Promise<{
  allowedUserIds: string[]
  members: HumanChannelAccessMember[]
} | null> {
  const { supabase, user, isAdmin } = await getCurrentHumanChatActor()
  if (!user || !isAdmin) return null

  const { data: channel } = await supabase
    .from('human_chat_channels')
    .select('id')
    .eq('id', channelId)
    .maybeSingle()
  if (!channel) return null

  const admin = createAdminClient()
  const [{ data: profiles, error: profilesError }, accessRows] = await Promise.all([
    admin
      .from('profiles')
      .select('user_id, display_name, role')
      .order('display_name', { ascending: true }),
    getHumanChannelAccessRows([channelId]),
  ])

  if (profilesError) {
    console.error('Error fetching profiles for channel access:', profilesError)
    return null
  }

  return {
    allowedUserIds: accessRows.filter((r) => r.channel_id === channelId).map((r) => r.user_id),
    members: (profiles ?? []) as HumanChannelAccessMember[],
  }
}

export async function updateHumanChannelAccess(channelId: string, allowedUserIds: string[]) {
  const { supabase, user, isAdmin } = await getCurrentHumanChatActor()
  if (!user) return { success: false, error: 'Not authenticated' }
  if (!isAdmin) return { success: false, error: 'Only admin can manage channel access' }

  const { data: channel } = await supabase
    .from('human_chat_channels')
    .select('id, name')
    .eq('id', channelId)
    .maybeSingle()
  if (!channel) return { success: false, error: 'Channel not found' }

  const admin = createAdminClient()
  const cleanIds = Array.from(new Set(allowedUserIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id))))

  const { error: deleteError } = await admin
    .from('human_chat_channel_members')
    .delete()
    .eq('channel_id', channelId)
  if (deleteError) return { success: false, error: deleteError.message }

  if (cleanIds.length > 0) {
    const { error: insertError } = await admin
      .from('human_chat_channel_members')
      .insert(cleanIds.map((userId) => ({ channel_id: channelId, user_id: userId })))
    if (insertError) return { success: false, error: insertError.message }
  }

  revalidatePath('/channels')
  revalidatePath('/channels/[id]', 'page')
  revalidatePath('/channels/new')
  revalidatePath(`/channels/${channelId}`)
  void logActivityEvent({
    actorUserId: user.id,
    category: 'human_chat',
    entityType: 'human_chat_channel',
    entityId: channelId,
    action: 'updated',
    title: `Updated access for #${channel.name}`,
    href: `/channels/${channelId}`,
  })
  return { success: true }
}

export async function createHumanChannel(input?: {
  name?: string
  weatherBotEnabled?: boolean
  weatherZip?: string | null
  timeBotEnabled?: boolean
  timeBotFavorites?: string[]
}): Promise<string | null> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return null

  const { data, error } = await supabase
    .from('human_chat_channels')
    .insert({
      owner_id: user.id,
      name: input?.name?.trim() || 'general',
      weather_bot_enabled: !!input?.weatherBotEnabled,
      weather_zip: parseZip(input?.weatherZip) ?? null,
      time_bot_enabled: !!input?.timeBotEnabled,
      time_bot_controls_visible: true,
      time_bot_favorites: (input?.timeBotFavorites ?? []).map((x) => x.trim()).filter(Boolean).slice(0, 8),
    })
    .select('id')
    .single()

  if (error) {
    console.error('Error creating human channel:', error)
    return null
  }

  revalidatePath('/channels')
  revalidatePath('/channels/[id]', 'page')
  revalidatePath('/channels/new')
  void logActivityEvent({
    actorUserId: user.id,
    category: 'human_chat',
    entityType: 'human_chat_channel',
    entityId: data.id,
    action: 'created',
    title: input?.name?.trim() || 'general',
    href: `/channels/${data.id}`,
  })
  return data.id
}

export async function updateHumanChannelBots(channelId: string, input: {
  weatherEnabled: boolean
  weatherZip?: string | null
  timeEnabled: boolean
  timeFavorites?: string[]
}) {
  const { supabase, user } = await getCurrentHumanChatActor()
  if (!user) return { success: false, error: 'Not authenticated' }

  const { data: me } = await supabase.from('profiles').select('role').eq('user_id', user.id).maybeSingle()
  const isAdmin = me?.role === 'admin'
  const { data: channel } = await supabase
    .from('human_chat_channels')
    .select('id, owner_id, name, time_bot_controls_visible')
    .eq('id', channelId)
    .maybeSingle()
  if (!channel) return { success: false, error: 'Channel not found' }
  if (!isAdmin && channel.owner_id !== user.id) {
    return { success: false, error: 'Only the channel owner or admin can manage bots in this channel' }
  }

  const cleanZip = parseZip(input.weatherZip)
  const cleanFavorites = (input.timeFavorites ?? [])
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 8)
  const admin = createAdminClient()
  const { error } = await admin
    .from('human_chat_channels')
    .update({
      weather_bot_enabled: input.weatherEnabled,
      weather_zip: cleanZip,
      time_bot_enabled: input.timeEnabled,
      time_bot_controls_visible: input.timeEnabled ? true : channel.time_bot_controls_visible ?? true,
      time_bot_favorites: cleanFavorites,
      updated_at: new Date().toISOString(),
    })
    .eq('id', channelId)
  if (error) return { success: false, error: error.message }

  revalidatePath('/channels')
  revalidatePath('/channels/[id]', 'page')
  revalidatePath(`/channels/${channelId}`)
  void logActivityEvent({
    actorUserId: user.id,
    category: 'human_chat',
    entityType: 'human_chat_channel',
    entityId: channelId,
    action: 'updated',
    title: `Updated bot settings in #${channel.name}`,
    href: `/channels/${channelId}`,
  })
  return { success: true }
}

export async function updateHumanChannelWeatherBot(channelId: string, input: {
  enabled: boolean
  zip?: string | null
}) {
  const supabase = await createClient()
  const { data: channel } = await supabase
    .from('human_chat_channels')
    .select('time_bot_enabled, time_bot_controls_visible, time_bot_favorites')
    .eq('id', channelId)
    .maybeSingle()
  return updateHumanChannelBots(channelId, {
    weatherEnabled: input.enabled,
    weatherZip: input.zip,
    timeEnabled: !!channel?.time_bot_enabled,
    timeFavorites: (channel?.time_bot_favorites as string[] | null) ?? [],
  })
}

export async function renameHumanChannel(channelId: string, name: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }
  const trimmed = name.trim()
  if (!trimmed) return { success: false, error: 'Name is required' }

  const { data: me } = await supabase.from('profiles').select('role').eq('user_id', user.id).maybeSingle()
  const isAdmin = me?.role === 'admin'

  const { data: channel, error: channelReadError } = await supabase
    .from('human_chat_channels')
    .select('id, owner_id')
    .eq('id', channelId)
    .single()

  if (channelReadError || !channel) return { success: false, error: 'Channel not found' }
  if (!isAdmin && channel.owner_id !== user.id) {
    return { success: false, error: 'Only the channel owner or admin can rename this channel' }
  }

  const admin = createAdminClient()
  let query = admin.from('human_chat_channels').update({ name: trimmed }).eq('id', channelId)
  if (!isAdmin) query = query.eq('owner_id', user.id)
  const { error } = await query

  if (error) return { success: false, error: error.message }
  revalidatePath('/channels')
  revalidatePath('/channels/[id]', 'page')
  revalidatePath('/channels/new')
  revalidatePath(`/channels/${channelId}`)
  if (user) {
    void logActivityEvent({
      actorUserId: user.id,
      category: 'human_chat',
      entityType: 'human_chat_channel',
      entityId: channelId,
      action: 'updated',
      title: trimmed,
      href: `/channels/${channelId}`,
    })
  }
  return { success: true }
}

export async function archiveHumanChannel(channelId: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }
  const { data: me } = await supabase.from('profiles').select('role').eq('user_id', user.id).maybeSingle()
  const isAdmin = me?.role === 'admin'

  const { data: channel, error: readError } = await supabase
    .from('human_chat_channels')
    .select('id, owner_id, name')
    .eq('id', channelId)
    .single()

  if (readError || !channel) {
    return { success: false, error: 'Channel not found' }
  }
  if (!isAdmin && channel.owner_id !== user.id) {
    return { success: false, error: 'Only the channel owner or admin can archive this chat' }
  }

  const admin = createAdminClient()
  let query = admin
    .from('human_chat_channels')
    .update({ archived_at: new Date().toISOString() })
    .eq('id', channelId)
  if (!isAdmin) query = query.eq('owner_id', user.id)
  const { error } = await query
  if (error) return { success: false, error: error.message }

  revalidatePath('/channels')
  revalidatePath('/channels/[id]', 'page')
  revalidatePath('/channels/new')
  revalidatePath(`/channels/${channelId}`)
  void logActivityEvent({
    actorUserId: user.id,
    category: 'human_chat',
    entityType: 'human_chat_channel',
    entityId: channelId,
    action: 'deleted',
    title: `Archived #${channel.name}`,
    href: '/channels',
  })

  return { success: true }
}

export async function pinHumanChannel(channelId: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }
  const { data: me } = await supabase.from('profiles').select('role').eq('user_id', user.id).maybeSingle()
  const isAdmin = me?.role === 'admin'

  const { data: channel, error: readError } = await supabase
    .from('human_chat_channels')
    .select('id, owner_id')
    .eq('id', channelId)
    .single()
  if (readError || !channel) return { success: false, error: 'Channel not found' }
  if (!isAdmin && channel.owner_id !== user.id) return { success: false, error: 'Only the channel owner or admin can pin this chat' }

  const admin = createAdminClient()
  let query = admin.from('human_chat_channels').update({ pinned_at: new Date().toISOString() }).eq('id', channelId)
  if (!isAdmin) query = query.eq('owner_id', user.id)
  const { error } = await query
  if (error) return { success: false, error: error.message }

  revalidatePath('/channels')
  revalidatePath('/channels/[id]', 'page')
  revalidatePath('/channels/new')
  revalidatePath(`/channels/${channelId}`)
  return { success: true }
}

export async function unpinHumanChannel(channelId: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }
  const { data: me } = await supabase.from('profiles').select('role').eq('user_id', user.id).maybeSingle()
  const isAdmin = me?.role === 'admin'

  const { data: channel, error: readError } = await supabase
    .from('human_chat_channels')
    .select('id, owner_id')
    .eq('id', channelId)
    .single()
  if (readError || !channel) return { success: false, error: 'Channel not found' }
  if (!isAdmin && channel.owner_id !== user.id) return { success: false, error: 'Only the channel owner or admin can unpin this chat' }

  const admin = createAdminClient()
  let query = admin.from('human_chat_channels').update({ pinned_at: null }).eq('id', channelId)
  if (!isAdmin) query = query.eq('owner_id', user.id)
  const { error } = await query
  if (error) return { success: false, error: error.message }

  revalidatePath('/channels')
  revalidatePath('/channels/[id]', 'page')
  revalidatePath('/channels/new')
  revalidatePath(`/channels/${channelId}`)
  return { success: true }
}

export async function unarchiveHumanChannel(channelId: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }
  const { data: me } = await supabase.from('profiles').select('role').eq('user_id', user.id).maybeSingle()
  const isAdmin = me?.role === 'admin'

  const { data: channel, error: readError } = await supabase
    .from('human_chat_channels')
    .select('id, owner_id, name')
    .eq('id', channelId)
    .single()
  if (readError || !channel) return { success: false, error: 'Channel not found' }
  if (!isAdmin && channel.owner_id !== user.id) return { success: false, error: 'Only the channel owner or admin can unarchive this chat' }

  const admin = createAdminClient()
  let query = admin.from('human_chat_channels').update({ archived_at: null }).eq('id', channelId)
  if (!isAdmin) query = query.eq('owner_id', user.id)
  const { error } = await query
  if (error) return { success: false, error: error.message }

  revalidatePath('/channels')
  revalidatePath(`/channels/${channelId}`)
  return { success: true }
}

export async function deleteHumanChannel(channelId: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }
  const { data: me } = await supabase.from('profiles').select('role').eq('user_id', user.id).maybeSingle()
  const isAdmin = me?.role === 'admin'

  const { data: channel, error: readError } = await supabase
    .from('human_chat_channels')
    .select('id, owner_id, name')
    .eq('id', channelId)
    .single()
  if (readError || !channel) return { success: false, error: 'Channel not found' }
  if (!isAdmin && channel.owner_id !== user.id) {
    return { success: false, error: 'Only the channel owner or admin can delete this channel' }
  }

  const admin = createAdminClient()
  const { data: messageRows, error: messageReadError } = await admin
    .from('human_chat_messages')
    .select('id')
    .eq('channel_id', channelId)
  if (messageReadError) return { success: false, error: messageReadError.message }

  const messageIds = (messageRows ?? []).map((m) => m.id)
  if (messageIds.length > 0) {
    const { error: reactionDeleteError } = await admin
      .from('human_chat_message_reactions')
      .delete()
      .in('message_id', messageIds)
    if (reactionDeleteError) return { success: false, error: reactionDeleteError.message }

    const { error: messageDeleteError } = await admin
      .from('human_chat_messages')
      .delete()
      .eq('channel_id', channelId)
    if (messageDeleteError) return { success: false, error: messageDeleteError.message }
  }

  const { error: memberDeleteError } = await admin
    .from('human_chat_channel_members')
    .delete()
    .eq('channel_id', channelId)
  if (memberDeleteError) return { success: false, error: memberDeleteError.message }

  let channelDeleteQuery = admin.from('human_chat_channels').delete().eq('id', channelId)
  if (!isAdmin) channelDeleteQuery = channelDeleteQuery.eq('owner_id', user.id)
  const { error: channelDeleteError } = await channelDeleteQuery
  if (channelDeleteError) return { success: false, error: channelDeleteError.message }

  revalidatePath('/channels')
  revalidatePath('/channels/[id]', 'page')
  revalidatePath('/channels/new')
  revalidatePath(`/channels/${channelId}`)
  void logActivityEvent({
    actorUserId: user.id,
    category: 'human_chat',
    entityType: 'human_chat_channel',
    entityId: channelId,
    action: 'deleted',
    title: `Deleted #${channel.name}`,
    href: '/channels',
  })

  return { success: true }
}

export async function postHumanMessage(input: {
  channelId: string
  content?: string | null
  imageStoragePath?: string | null
  imageMimeType?: string | null
  replyToMessageId?: string | null
}) {
  const { supabase, user, isAdmin } = await getCurrentHumanChatActor()
  if (!user) return { success: false, error: 'Not authenticated' }
  const channel = await getHumanChannel(input.channelId, { includeArchived: true })
  if (!channel) return { success: false, error: 'Channel not found or not accessible' }
  if (channel.archived_at) {
    return { success: false, error: 'This channel is archived. Unarchive it to post new messages.' }
  }
  const allowed = await canUserAccessHumanChannel(input.channelId, user.id, isAdmin, channel.owner_id)
  if (!allowed) return { success: false, error: 'You do not have access to this channel' }

  const content = sanitizeUserMessageContent(input.content?.trim() || null)
  if (!content && !input.imageStoragePath) {
    return { success: false, error: 'Message is empty' }
  }

  const setZipMatch = content?.match(/^\/setzip\s+(\d{5})$/i) ?? null
  const weatherMatch = content?.match(/^\/weather(?:\s+(\d{5}))?$/i) ?? null
  const forecastCommand = parseForecastCommand(content)
  const timeMatch = content?.match(/^\/time(?:\s+(.+))?$/i) ?? null
  const timeFavAddMatch = content?.match(/^\/timefav\s+add\s+(.+)$/i) ?? null
  const timeFavRemoveMatch = content?.match(/^\/timefav\s+remove\s+(.+)$/i) ?? null
  const timeFavListMatch = content?.match(/^\/timefav\s+list$/i) ?? null
  const timeBotToggleMatch = content?.match(/^\/timebot(?:\s+(on|off|status|disable))?$/i) ?? null
  const botHelpMatch = content?.match(/^\/(?:bothelp|bots)$/i) ?? null
  const timerMatch = content?.match(/^\/timer\s+(.+)$/i) ?? null
  const stopwatchMatch = content?.match(/^\/stopwatch(?:\s+(start|stop|reset))?$/i) ?? null
  const groceryMatch = content?.match(/^\/grocery(?:\s+(.+))?$/i) ?? null
  const usesTimeBotCommand = Boolean(
    timeMatch || timeFavAddMatch || timeFavRemoveMatch || timeFavListMatch || timerMatch || stopwatchMatch
  )

  const { error } = await supabase.from('human_chat_messages').insert({
    channel_id: input.channelId,
    author_id: user.id,
    content,
    image_storage_path: input.imageStoragePath ?? null,
    image_mime_type: input.imageMimeType ?? null,
    reply_to_message_id: input.replyToMessageId ?? null,
  })

  if (error) return { success: false, error: error.message }

  await supabase
    .from('human_chat_channels')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', input.channelId)

  revalidatePath('/channels')
  revalidatePath(`/channels/${input.channelId}`)
  void logActivityEvent({
    actorUserId: user.id,
    category: 'human_chat',
    entityType: 'human_chat_message',
    entityId: input.channelId,
    action: 'message_posted',
    title: content ?? (input.imageStoragePath ? 'Shared an image' : 'Message'),
    href: `/channels/${input.channelId}`,
  })

  if (timeBotToggleMatch) {
    const mode = (timeBotToggleMatch[1] || 'status').toLowerCase()
    const admin = createAdminClient()
    if (mode === 'status') {
      const favorites = ((channel.time_bot_favorites ?? []) as string[]).slice(0, 8)
      const statusLine = channel.time_bot_enabled ? 'enabled' : 'disabled'
      const panelLine = channel.time_bot_controls_visible ? 'visible' : 'hidden'
      const favoritesLine = favorites.length > 0 ? favorites.join(', ') : 'none'
      await postTimeBotMessage(
        input.channelId,
        `🕒 Time Bot is **${statusLine}**.\nControls panel is **${panelLine}**.\nFavorites: ${favoritesLine}\nUse \`/timebot on\`, \`/timebot off\`, or \`/timebot disable\`.`
      )
    } else if (mode === 'on') {
      await admin
        .from('human_chat_channels')
        .update({
          time_bot_enabled: true,
          time_bot_controls_visible: true,
          updated_at: new Date().toISOString(),
        })
        .eq('id', input.channelId)
      await postTimeBotMessage(
        input.channelId,
        `🕒 Time Bot enabled for this channel.\nControls panel is now visible above the composer.`
      )
    } else if (mode === 'off') {
      await admin
        .from('human_chat_channels')
        .update({
          time_bot_enabled: true,
          time_bot_controls_visible: false,
          updated_at: new Date().toISOString(),
        })
        .eq('id', input.channelId)
      await postTimeBotMessage(
        input.channelId,
        `🕒 Time Bot controls hidden for this channel.\nClock details in In This Chat stay active.\nUse \`/timebot on\` to show controls again.`
      )
    } else {
      await admin
        .from('human_chat_channels')
        .update({
          time_bot_enabled: false,
          time_bot_controls_visible: false,
          time_bot_stopwatch_started_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', input.channelId)
      await postTimeBotMessage(
        input.channelId,
        `🕒 Time Bot fully disabled for this channel.\nUse \`/timebot on\` anytime to re-enable.`
      )
    }
    revalidatePath(`/channels/${input.channelId}`)
    return { success: true }
  }

  if (botHelpMatch) {
    const sections: Array<{
      bot: string
      status: 'enabled' | 'disabled'
      commands: Array<{ command: string; example: string }>
    }> = []

    sections.push({
      bot: WEATHER_BOT_NAME,
      status: channel.weather_bot_enabled ? 'enabled' : 'disabled',
      commands: [
        { command: '/setzip <zip>', example: '/setzip 28277' },
        { command: '/weather [zip]', example: '/weather 10001' },
        { command: '/forecast [days]', example: '/forecast 7' },
      ],
    })
    sections.push({
      bot: TIME_BOT_NAME,
      status: channel.time_bot_enabled ? 'enabled' : 'disabled',
      commands: [
        { command: '/time [location]', example: '/time Tokyo' },
        { command: '/timefav add <location>', example: '/timefav add Budapest' },
        { command: '/timer <duration>', example: '/timer 5m' },
        { command: '/stopwatch start|stop|reset', example: '/stopwatch stop' },
        { command: '/timebot on|off|status|disable', example: '/timebot off' },
      ],
    })
    sections.push({
      bot: GROCERY_BOT_NAME,
      status: 'enabled',
      commands: [
        { command: '/grocery <product>', example: '/grocery yogurt' },
        { command: '/grocery help', example: '/grocery help' },
      ],
    })

    const activeCount = sections.filter((s) => s.status === 'enabled').length
    await postTimeBotMessage(
      input.channelId,
      `${BOT_HELP_PREFIX}${JSON.stringify({
        channelName: channel.name,
        generatedAt: new Date().toISOString(),
        activeCount,
        sections,
      })}`
    )
    revalidatePath(`/channels/${input.channelId}`)
    return { success: true }
  }

  if (usesTimeBotCommand && !channel.time_bot_enabled) {
    const admin = createAdminClient()
    await admin
      .from('human_chat_channels')
      .update({ time_bot_enabled: true, updated_at: new Date().toISOString() })
      .eq('id', input.channelId)
  }

  if (groceryMatch) {
    const summary = await buildGrocerySummary((groceryMatch[1] ?? '').trim())
    await postGroceryBotMessage(input.channelId, summary)
    revalidatePath(`/channels/${input.channelId}`)
  } else if (setZipMatch) {
    const zip = setZipMatch[1]
    const admin = createAdminClient()
    await admin
      .from('human_chat_channels')
      .update({
        weather_bot_enabled: true,
        weather_zip: zip,
        updated_at: new Date().toISOString(),
      })
      .eq('id', input.channelId)
    await postWeatherBotMessage(
      input.channelId,
      `🌤️ **${WEATHER_BOT_NAME}** is now enabled for this channel.\nHome ZIP is set to \`${zip}\`.\nTry \`/weather\` anytime.`
    )
    revalidatePath(`/channels/${input.channelId}`)
  } else if (weatherMatch) {
    const zip = parseZip(weatherMatch[1]) ?? parseZip(channel.weather_zip)
    if (!channel.weather_bot_enabled && !zip) {
      await postWeatherBotMessage(
        input.channelId,
        `🌤️ **${WEATHER_BOT_NAME}** is not configured yet.\nUse \`/setzip 28277\` first, then run \`/weather\`.`
      )
      revalidatePath(`/channels/${input.channelId}`)
      return { success: true }
    }
    if (!zip) {
      await postWeatherBotMessage(
        input.channelId,
        `🌤️ I need a ZIP code first.\nUse \`/setzip 28277\`, then run \`/weather\`.`
      )
      revalidatePath(`/channels/${input.channelId}`)
      return { success: true }
    }
    const summary = await buildWeatherSummary(zip)
    await postWeatherBotMessage(input.channelId, summary)
    revalidatePath(`/channels/${input.channelId}`)
  } else if (forecastCommand) {
    const rawZip = parseZip(forecastCommand.zip)
    const zip = rawZip ?? parseZip(channel.weather_zip)
    const days = forecastCommand.days !== null ? Math.max(1, Math.min(10, forecastCommand.days)) : 5
    if (!zip) {
      await postWeatherBotMessage(
        input.channelId,
        `📅 I need a ZIP code first.\nUse \`/setzip 28277\`, then run \`/forecast 7\` or \`/forecast 10001 5\`.`
      )
      revalidatePath(`/channels/${input.channelId}`)
      return { success: true }
    }
    const summary = await buildForecastSummary(zip, days)
    await postWeatherBotMessage(input.channelId, summary)
    revalidatePath(`/channels/${input.channelId}`)
  } else if (timeFavAddMatch) {
    const location = timeFavAddMatch[1].trim()
    if (!location) {
      await postTimeBotMessage(input.channelId, `🕒 I need a location. Example: \`/timefav add Tokyo\``)
      revalidatePath(`/channels/${input.channelId}`)
      return { success: true }
    }
    const current = (channel.time_bot_favorites ?? []) as string[]
    const next = Array.from(new Set([...current, location])).slice(0, 8)
    const admin = createAdminClient()
    await admin
      .from('human_chat_channels')
      .update({
        time_bot_enabled: true,
        time_bot_favorites: next,
        updated_at: new Date().toISOString(),
      })
      .eq('id', input.channelId)
    await postTimeBotMessage(
      input.channelId,
      `🕒 Added **${location}** to favorites.\nUse \`/time\` to view favorites or \`/time <location>\` for any city.`
    )
    revalidatePath(`/channels/${input.channelId}`)
  } else if (timeFavRemoveMatch) {
    const target = timeFavRemoveMatch[1].trim()
    const current = (channel.time_bot_favorites ?? []) as string[]
    let next = current
    const index = Number.parseInt(target, 10)
    if (Number.isFinite(index) && index > 0 && index <= current.length) {
      next = current.filter((_, i) => i !== index - 1)
    } else {
      next = current.filter((x) => x.toLowerCase() !== target.toLowerCase())
    }
    const admin = createAdminClient()
    await admin
      .from('human_chat_channels')
      .update({ time_bot_favorites: next, updated_at: new Date().toISOString() })
      .eq('id', input.channelId)
    await postTimeBotMessage(
      input.channelId,
      next.length === current.length
        ? `🕒 I couldn’t find **${target}** in favorites.`
        : `🕒 Removed **${target}** from favorites.`
    )
    revalidatePath(`/channels/${input.channelId}`)
  } else if (timeFavListMatch || (timeMatch && !timeMatch[1])) {
    const favorites = ((channel.time_bot_favorites ?? []) as string[]).slice(0, 8)
    if (favorites.length === 0) {
      await postTimeBotMessage(
        input.channelId,
        `🕒 No favorite locations yet.\nAdd one with \`/timefav add Tokyo\` and check all with \`/time\`.`
      )
      revalidatePath(`/channels/${input.channelId}`)
      return { success: true }
    }
    const lines: string[] = []
    for (const fav of favorites.slice(0, 8)) {
      const resolved = await resolveLocationTime(fav)
      if (!resolved) {
        lines.push(`• ${fav}: unavailable right now`)
      } else {
        lines.push(`• **${resolved.locationLabel}** — ${resolved.timeText}`)
      }
    }
    await postTimeBotMessage(
      input.channelId,
      `🕒 **${TIME_BOT_NAME} Favorites**\n${lines.join('\n')}\nCommands: \`/time <location>\`, \`/timefav add <location>\`, \`/timefav remove <location|index>\``
    )
    revalidatePath(`/channels/${input.channelId}`)
  } else if (timeMatch) {
    const query = timeMatch[1]?.trim()
    if (!query) {
      await postTimeBotMessage(input.channelId, `🕒 Try \`/time Tokyo\` or \`/time New York\`.`)
      revalidatePath(`/channels/${input.channelId}`)
      return { success: true }
    }
    const resolved = await resolveLocationTime(query)
    await postTimeBotMessage(
      input.channelId,
      resolved
        ? `🕒 **${resolved.locationLabel}**\n${resolved.timeText}\nTimezone: \`${resolved.timezone}\``
        : `🕒 I couldn't resolve **${query}**. Try a city + country (for example: \`/time Paris France\`).`
    )
    revalidatePath(`/channels/${input.channelId}`)
  } else if (timerMatch) {
    const ms = parseTimerDurationMs(timerMatch[1])
    if (!ms) {
      await postTimeBotMessage(input.channelId, `🕒 Timer format: \`/timer 30s\`, \`/timer 5m\`, or \`/timer 1h\`.`)
      revalidatePath(`/channels/${input.channelId}`)
      return { success: true }
    }
    const dueAt = new Date(Date.now() + ms).toISOString()
    await postTimeBotMessage(
      input.channelId,
      `${TIME_BOT_TIMER_PREFIX}${JSON.stringify({
        dueAt,
        durationMs: ms,
        startedByUserId: user.id,
      })}`
    )
    revalidatePath(`/channels/${input.channelId}`)
  } else if (stopwatchMatch) {
    const mode = (stopwatchMatch[1] || 'start').toLowerCase()
    const admin = createAdminClient()
    if (mode === 'start') {
      const startedAt = new Date().toISOString()
      await admin
        .from('human_chat_channels')
        .update({
          time_bot_enabled: true,
          time_bot_stopwatch_started_at: startedAt,
          updated_at: new Date().toISOString(),
        })
        .eq('id', input.channelId)
      await postTimeBotMessage(
        input.channelId,
        `${TIME_BOT_STOPWATCH_PREFIX}${JSON.stringify({
          mode: 'start',
          startedAt,
          elapsedMs: 0,
        })}`
      )
    } else if (mode === 'stop') {
      const startedAt = channel.time_bot_stopwatch_started_at
      if (!startedAt) {
        await postTimeBotMessage(input.channelId, `⏱️ Stopwatch is not running. Use \`/stopwatch start\`.`)
      } else {
        const elapsedMs = Math.max(0, Date.now() - new Date(startedAt).getTime())
        await admin
          .from('human_chat_channels')
          .update({ time_bot_stopwatch_started_at: null, updated_at: new Date().toISOString() })
          .eq('id', input.channelId)
        await postTimeBotMessage(
          input.channelId,
          `${TIME_BOT_STOPWATCH_PREFIX}${JSON.stringify({
            mode: 'stop',
            startedAt,
            stoppedAt: new Date().toISOString(),
            elapsedMs,
          })}`
        )
      }
    } else {
      await admin
        .from('human_chat_channels')
        .update({ time_bot_stopwatch_started_at: null, updated_at: new Date().toISOString() })
        .eq('id', input.channelId)
      await postTimeBotMessage(
        input.channelId,
        `${TIME_BOT_STOPWATCH_PREFIX}${JSON.stringify({
          mode: 'reset',
          elapsedMs: 0,
        })}`
      )
    }
    revalidatePath(`/channels/${input.channelId}`)
  }

  return { success: true }
}

export async function deleteHumanMessage(messageId: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }
  const { data: me } = await supabase.from('profiles').select('role').eq('user_id', user.id).maybeSingle()
  const isAdmin = me?.role === 'admin'
  const { data: msg } = await supabase
    .from('human_chat_messages')
    .select('channel_id, image_storage_path, author_id')
    .eq('id', messageId)
    .single()

  if (!msg) return { success: false, error: 'Message not found' }
  const msgChannel = await getHumanChannel(msg.channel_id, { includeArchived: true })
  if (!msgChannel && !isAdmin) return { success: false, error: 'Channel not found or not accessible' }
  if (!isAdmin && msgChannel) {
    const allowed = await canUserAccessHumanChannel(msg.channel_id, user.id, isAdmin, msgChannel.owner_id)
    if (!allowed) return { success: false, error: 'You do not have access to this channel' }
  }
  if (!isAdmin && msg.author_id !== user.id) {
    return { success: false, error: 'Only the message author or admin can delete this message' }
  }

  const admin = createAdminClient()
  let query = admin.from('human_chat_messages').delete().eq('id', messageId)
  if (!isAdmin) query = query.eq('author_id', user.id)
  const { error } = await query

  if (error) return { success: false, error: error.message }

  if (msg?.image_storage_path) {
    await admin.storage.from('chat-uploads').remove([msg.image_storage_path])
  }

  revalidatePath('/channels')
  if (msg?.channel_id) revalidatePath(`/channels/${msg.channel_id}`)
  if (user) {
    void logActivityEvent({
      actorUserId: user.id,
      category: 'human_chat',
      entityType: 'human_chat_message',
      entityId: messageId,
      action: 'deleted',
      title: 'Deleted message',
      href: msg?.channel_id ? `/channels/${msg.channel_id}` : '/channels',
    })
  }
  return { success: true }
}

export async function editHumanMessage(input: {
  messageId: string
  content: string
}) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }
  const { data: me } = await supabase.from('profiles').select('role').eq('user_id', user.id).maybeSingle()
  const isAdmin = me?.role === 'admin'

  const trimmed = input.content.trim()
  if (!trimmed) return { success: false, error: 'Message cannot be empty' }

  const { data: msg } = await supabase
    .from('human_chat_messages')
    .select('id, channel_id, author_id, image_storage_path')
    .eq('id', input.messageId)
    .maybeSingle()

  if (!msg) return { success: false, error: 'Message not found' }
  if (!isAdmin && msg.author_id !== user.id) {
    return { success: false, error: 'Only the message author or admin can edit this message' }
  }

  const msgChannel = await getHumanChannel(msg.channel_id, { includeArchived: true })
  if (!msgChannel && !isAdmin) return { success: false, error: 'Channel not found or not accessible' }
  if (!isAdmin && msgChannel) {
    const allowed = await canUserAccessHumanChannel(msg.channel_id, user.id, isAdmin, msgChannel.owner_id)
    if (!allowed) return { success: false, error: 'You do not have access to this channel' }
  }

  const admin = createAdminClient()
  let query = admin
    .from('human_chat_messages')
    .update({ content: trimmed, edited_at: new Date().toISOString() })
    .eq('id', input.messageId)
  if (!isAdmin) query = query.eq('author_id', user.id)
  const { error } = await query
  if (error) return { success: false, error: error.message }

  await admin
    .from('human_chat_channels')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', msg.channel_id)

  revalidatePath('/channels')
  revalidatePath(`/channels/${msg.channel_id}`)
  void logActivityEvent({
    actorUserId: user.id,
    category: 'human_chat',
    entityType: 'human_chat_message',
    entityId: msg.channel_id,
    action: 'updated',
    title: trimmed,
    href: `/channels/${msg.channel_id}`,
  })
  return { success: true, content: trimmed, editedAt: new Date().toISOString() }
}

export async function toggleHumanMessageReaction(input: {
  channelId: string
  messageId: string
  emoji: string
}) {
  const { supabase, user, isAdmin } = await getCurrentHumanChatActor()
  if (!user) return { success: false, error: 'Not authenticated' }
  const channel = await getHumanChannel(input.channelId, { includeArchived: true })
  if (!channel) return { success: false, error: 'Channel not found or not accessible' }
  const allowed = await canUserAccessHumanChannel(input.channelId, user.id, isAdmin, channel.owner_id)
  if (!allowed) return { success: false, error: 'You do not have access to this channel' }

  const emoji = input.emoji.trim()
  if (!emoji) return { success: false, error: 'Emoji is required' }

  const { data: existing, error: existingError } = await supabase
    .from('human_chat_message_reactions')
    .select('id')
    .eq('message_id', input.messageId)
    .eq('user_id', user.id)
    .eq('emoji', emoji)
    .maybeSingle()

  if (existingError) return { success: false, error: existingError.message }

  if (existing) {
    const { error } = await supabase
      .from('human_chat_message_reactions')
      .delete()
      .eq('id', existing.id)
      .eq('user_id', user.id)
    if (error) return { success: false, error: error.message }
  } else {
    const { error } = await supabase
      .from('human_chat_message_reactions')
      .insert({
        message_id: input.messageId,
        user_id: user.id,
        emoji,
      })
    if (error) return { success: false, error: error.message }
  }

  revalidatePath(`/channels/${input.channelId}`)
  return { success: true }
}

export async function getHumanChatUploadUrl(storagePath: string): Promise<string | null> {
  const supabase = await createClient()
  const { data, error } = await supabase.storage
    .from('chat-uploads')
    .createSignedUrl(storagePath, 3600)

  if (error) {
    console.error('Human chat upload URL error:', error)
    return null
  }
  return data.signedUrl
}

export async function getGeneratedImagesForHumanChatPicker(limit = 24): Promise<HumanGeneratedImagePickerItem[]> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return []

  const { data, error } = await supabase
    .from('generated_images')
    .select('id, prompt, storage_path, created_at')
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error || !data) {
    console.error('Error fetching generated images for picker:', error)
    return []
  }

  const items: HumanGeneratedImagePickerItem[] = []
  for (const row of data) {
    const idx = row.storage_path.indexOf('::')
    const bucket =
      idx > 0 && (row.storage_path.slice(0, idx) === 'generated-images' || row.storage_path.slice(0, idx) === 'chat-uploads')
        ? (row.storage_path.slice(0, idx) as 'generated-images' | 'chat-uploads')
        : 'generated-images'
    const path = idx > 0 ? row.storage_path.slice(idx + 2) : row.storage_path
    const { data: signed } = await supabase.storage
      .from(bucket)
      .createSignedUrl(path, 3600)

    items.push({
      id: row.id,
      prompt: row.prompt,
      storage_path: row.storage_path,
      created_at: row.created_at,
      preview_url: signed?.signedUrl ?? null,
    })
  }

  return items
}

export async function forwardHumanMessage(input: {
  sourceChannelId: string
  messageId: string
  destinationType: 'human' | 'ai'
  destinationId: string
}) {
  const { supabase, user, isAdmin } = await getCurrentHumanChatActor()
  if (!user) return { success: false, error: 'Not authenticated' }

  const sourceChannel = await getHumanChannel(input.sourceChannelId, { includeArchived: true })
  if (!sourceChannel) return { success: false, error: 'Source channel not found or not accessible' }
  const sourceAllowed = await canUserAccessHumanChannel(input.sourceChannelId, user.id, isAdmin, sourceChannel.owner_id)
  if (!sourceAllowed) return { success: false, error: 'No access to source channel' }

  const { data: sourceMessage } = await supabase
    .from('human_chat_messages')
    .select('id, channel_id, content, image_storage_path, image_mime_type')
    .eq('id', input.messageId)
    .eq('channel_id', input.sourceChannelId)
    .maybeSingle()
  if (!sourceMessage) return { success: false, error: 'Message not found' }

  const admin = createAdminClient()
  const sourceText = sourceMessage.content?.trim() || null
  const sourceLink = `/channels/${sourceChannel.id}?m=${sourceMessage.id}`
  const prefixedText = [
    `[FWD from #${sourceChannel.name}]`,
    sourceText || '',
    `Original: ${sourceLink}`,
  ].filter(Boolean).join('\n\n')

  if (input.destinationType === 'human') {
    const destinationChannel = await getHumanChannel(input.destinationId, { includeArchived: true })
    if (!destinationChannel) return { success: false, error: 'Destination channel not found or not accessible' }
    if (destinationChannel.archived_at) return { success: false, error: 'Cannot forward to archived channel' }
    const allowed = await canUserAccessHumanChannel(destinationChannel.id, user.id, isAdmin, destinationChannel.owner_id)
    if (!allowed) return { success: false, error: 'No access to destination channel' }

    const { error: insertError } = await admin
      .from('human_chat_messages')
      .insert({
        channel_id: destinationChannel.id,
        author_id: user.id,
        content: prefixedText,
        image_storage_path: sourceMessage.image_storage_path ?? null,
        image_mime_type: sourceMessage.image_mime_type ?? null,
        reply_to_message_id: null,
      })
    if (insertError) return { success: false, error: insertError.message }

    await admin
      .from('human_chat_channels')
      .update({ updated_at: new Date().toISOString() })
      .eq('id', destinationChannel.id)

    revalidatePath('/channels')
    revalidatePath('/channels/[id]', 'page')
    revalidatePath(`/channels/${destinationChannel.id}`)
    void logActivityEvent({
      actorUserId: user.id,
      category: 'human_chat',
      entityType: 'human_chat_message',
      entityId: destinationChannel.id,
      action: 'message_posted',
      title: `Forwarded to #${destinationChannel.name}`,
      href: `/channels/${destinationChannel.id}`,
    })
    return { success: true }
  }

  const { data: destinationThread } = await supabase
    .from('chat_threads')
    .select('id, title, owner_id, is_shared, archived_at')
    .eq('id', input.destinationId)
    .maybeSingle()
  if (!destinationThread) return { success: false, error: 'Destination AI chat not found' }
  if (destinationThread.archived_at) return { success: false, error: 'Cannot forward to archived AI chat' }
  if (!isAdmin && destinationThread.owner_id !== user.id && !destinationThread.is_shared) {
    return { success: false, error: 'No access to destination AI chat' }
  }

  const { error: insertError } = await admin
    .from('chat_messages')
    .insert({
      thread_id: destinationThread.id,
      role: 'user',
      content: prefixedText,
      image_storage_path: sourceMessage.image_storage_path ?? null,
      image_mime_type: sourceMessage.image_mime_type ?? null,
      sender_id: user.id,
      reply_to_message_id: null,
    })
  if (insertError) return { success: false, error: insertError.message }

  revalidatePath('/chat')
  revalidatePath('/chat/[id]', 'page')
  revalidatePath(`/chat/${destinationThread.id}`)
  void logActivityEvent({
    actorUserId: user.id,
    category: 'ai_chat',
    entityType: 'ai_chat_message',
    entityId: destinationThread.id,
    action: 'message_posted',
    title: `Forwarded to ${destinationThread.title}`,
    href: `/chat/${destinationThread.id}`,
  })
  return { success: true }
}

export async function copyGeneratedImageToHumanChatUpload(imageId: string): Promise<{
  success: boolean
  error?: string
  attachment?: {
    storagePath: string
    mimeType: string
    previewUrl: string
  }
}> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }

  const { data: image, error: imageError } = await supabase
    .from('generated_images')
    .select('id, storage_path')
    .eq('id', imageId)
    .single()

  if (imageError || !image) {
    return { success: false, error: 'Image not found' }
  }

  const { data: blob, error: downloadError } = await supabase.storage
    .from('generated-images')
    .download(image.storage_path)

  if (downloadError || !blob) {
    return { success: false, error: downloadError?.message || 'Could not load generated image' }
  }

  const ext = image.storage_path.split('.').pop() || 'png'
  const storagePath = `${user.id}/${Date.now()}-gallery-${Math.random().toString(36).slice(2)}.${ext}`

  const { error: uploadError } = await supabase.storage
    .from('chat-uploads')
    .upload(storagePath, blob, { cacheControl: '3600', upsert: false, contentType: blob.type || 'image/png' })

  if (uploadError) {
    return { success: false, error: uploadError.message }
  }

  const { data: signed, error: signedError } = await supabase.storage
    .from('chat-uploads')
    .createSignedUrl(storagePath, 3600)

  if (signedError || !signed?.signedUrl) {
    return { success: false, error: signedError?.message || 'Could not preview selected image' }
  }

  return {
    success: true,
    attachment: {
      storagePath,
      mimeType: blob.type || 'image/png',
      previewUrl: signed.signedUrl,
    },
  }
}
