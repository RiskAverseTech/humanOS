import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getAnthropicClient, getOpenAIClient, getXAIClient } from '@/lib/ai/client'
import { getSystemPrompt, getModelById, getDefaultModelId, getAvailableModels, type ChildPolicy } from '@/lib/ai/prompts'
import type { UserRole } from '@/lib/supabase/types'
import { logActivityEvent } from '@/lib/activity/events'
import { buildRateLimitHeaders, checkRateLimit, getClientIp } from '@/lib/security/rate-limit'

// Node.js runtime: the edge runtime is deprecated in Next.js 16. Streaming works the same here.
export const runtime = 'nodejs'
export const maxDuration = 300

const NO_REPLY_PREFIXES = ['/note ', '/silent ', '/human ', '/aside '] as const
const HIDDEN_FROM_AI_PREFIXES = ['/aside '] as const
const CHILD_GREETING_INACTIVITY_MS = 45 * 60 * 1000
const GROK_CHAT_IMAGE_MODEL = 'grok-imagine-image'
const GROK_TEXT_FALLBACK_MODEL = 'grok-4-1-fast-non-reasoning'

function canonicalSpeakerName(displayName: string, role: UserRole): string {
  void role
  return displayName.trim() || 'Member'
}

function canonicalDisplayName(displayName: string | null | undefined): string {
  const raw = (displayName ?? '').trim()
  if (!raw) return 'Member'
  return raw
}

function isWhoAmIPrompt(raw: string): boolean {
  const text = raw.trim().toLowerCase()
  return /^(?:who\s+am\s+i(?:\s+\w+)?\??|what(?:'s| is)\s+my\s+name\??)$/.test(text)
}

function isChildLowContextEmote(raw: string): boolean {
  const text = raw.trim()
  if (!text) return false
  if (text.length <= 12 && /^[A-Za-z0-9_\-:;()<>!?.,'"\s]+$/.test(text)) {
    const lowered = text.toLowerCase()
    if (['0_0', 'o_o', 'owo', 'uwu', 'lol', 'ok', 'hi', 'hey', 'hii'].includes(lowered)) return true
    if (/^[!?._\-\s0-9]+$/.test(lowered)) return true
  }
  if (text.length <= 10 && /[^\x00-\x7F]/.test(text)) {
    return true
  }
  return false
}

function normalizeAssistantAddressForSpeaker(params: {
  response: string
  role: UserRole
  speakerName: string
  prompt: string
  previousAssistantContent?: string | null
}): string {
  const { response, role, speakerName, previousAssistantContent } = params
  if (role === 'child') return response
  if (!response.trim()) return response

  let normalized = response

  // If the assistant already greeted this same speaker in the previous turn,
  // remove repeated personalized greetings on consecutive replies.
  const escapedName = speakerName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const greetingPattern = new RegExp(
    `^(?:\\s*)(?:hello|hi|hey|greetings)\\s+${escapedName}[!,.\\s-]*`,
    'i'
  )
  const previousHadSameGreeting = Boolean(
    previousAssistantContent && greetingPattern.test(previousAssistantContent.trim())
  )
  if (previousHadSameGreeting && greetingPattern.test(normalized.trim())) {
    normalized = normalized.replace(greetingPattern, '').trimStart()
  }

  return normalized
}

function modelSupportsImageInput(modelId: string, provider: 'anthropic' | 'openai' | 'xai') {
  if (provider === 'openai') {
    return modelId.includes('gpt-4o')
  }
  if (provider === 'xai') {
    // xAI moved from explicit "vision" model names to multimodal Grok-4.x names.
    return (
      modelId.includes('vision') ||
      modelId.startsWith('grok-4-1-fast-reasoning') ||
      modelId.startsWith('grok-4-1-fast-non-reasoning') ||
      modelId.startsWith('grok-4-fast-reasoning') ||
      modelId.startsWith('grok-4-fast-non-reasoning') ||
      modelId.startsWith('grok-4-0709')
    )
  }
  return false
}

function parseInChatImagePrompt(raw: string, opts?: { allowRefineAfterImage?: boolean }): string | null {
  const trimmed = raw.trim()
  const command = /^\/(?:imagine|image)\s+(.+)$/i.exec(trimmed)
  if (command) {
    const prompt = command[1]?.trim()
    return prompt ? prompt : null
  }

  // Natural-language fallback so users can request images without slash commands.
  const directIntent = /^(?:please\s+)?(?:generate|create|make|draw)\s+(?:an?\s+)?(?:image|picture|photo|art(?:work)?)\b(?:\s+(?:of|for|showing|that shows))?\s*[:,-]?\s*(.+)$/i.exec(trimmed)
  if (directIntent?.[1]) return directIntent[1].trim()

  const questionIntent = /^(?:can|could)\s+you(?:\s+please)?\s+(?:generate|create|make|draw)\s+(?:an?\s+)?(?:image|picture|photo|art(?:work)?)\b(?:\s+(?:of|for|showing|that shows))?\s*[:,-]?\s*(.+)\??$/i.exec(trimmed)
  if (questionIntent?.[1]) return questionIntent[1].trim()

  const letsIntent = /^(?:let'?s|lets)\s+(?:generate|create|make|draw)\s+(?:an?\s+)?(?:image|picture|photo|art(?:work)?)\b(?:\s+(?:of|for|showing|that shows))?\s*[:,-]?\s*(.+)$/i.exec(trimmed)
  if (letsIntent?.[1]) return letsIntent[1].trim()

  if (opts?.allowRefineAfterImage) {
    const refinementIntent = /^(?:i mean|make it|same(?:\s+thing)?(?:\s+but)?|update it|change it|try again|redo|regenerate)\b[\s:,-]*(.+)?$/i.exec(trimmed)
    if (refinementIntent) return trimmed
  }

  return null
}

function parseExplicitImagineCommand(raw: string): { hasCommand: boolean; prompt: string | null } {
  const trimmed = raw.trim()
  const match = /^\/(?:imagine|image)(?:\s*[:\-]\s*|\s+)([\s\S]*)$/i.exec(trimmed)
  if (!match) return { hasCommand: false, prompt: null }
  const prompt = (match[1] || '').trim()
  return { hasCommand: true, prompt: prompt.length > 0 ? prompt : null }
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isXaiModelNotFoundError(error: unknown) {
  const err = error as { status?: number; message?: string; error?: { message?: string } }
  const message = (err?.message || err?.error?.message || '').toLowerCase()
  return err?.status === 404 || (message.includes('does not exist') && message.includes('model'))
}

function extractXaiErrorMessage(error: unknown) {
  const err = error as { message?: string; error?: { message?: string } }
  return err?.message || err?.error?.message || 'Grok request failed'
}

async function xaiImagePayloadToBlob(image: { url?: string; b64_json?: string }): Promise<Blob> {
  if (image.b64_json) {
    const bytes = Uint8Array.from(atob(image.b64_json), (c) => c.charCodeAt(0))
    return new Blob([bytes], { type: 'image/png' })
  }
  if (image.url) {
    const response = await fetch(image.url)
    return response.blob()
  }
  throw new Error('xAI returned no image payload')
}

/**
 * POST /api/chat
 * Streams an AI response for the given thread.
 * Supports both Anthropic (Claude) and OpenAI (GPT) models.
 * Multiple members can chat in the same shared thread concurrently.
 *
 * Body: {
 *   threadId: string
 *   message: string
 *   model?: string
 * }
 *
 * Returns: ReadableStream of text chunks (Server-Sent Events format)
 */
export async function POST(request: Request) {
  try {
    const supabase = await createClient()

    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return new Response('Unauthorized', { status: 401 })
    }

    const rl = checkRateLimit({
      key: `chat-post:${user.id}:${getClientIp(request)}`,
      limit: 90,
      windowMs: 60_000,
    })
    if (!rl.ok) {
      return new Response('Too many requests. Please wait a moment and try again.', {
        status: 429,
        headers: buildRateLimitHeaders(rl),
      })
    }

    // Get user's role for guardrails
    const { data: profile } = await supabase
      .from('profiles')
      .select('role, display_name')
      .eq('user_id', user.id)
      .single()

    if (!profile) {
      return new Response('Profile not found', { status: 404 })
    }

    const role = profile.role as UserRole
    const displayName = (profile.display_name || '').trim()
    const speakerName = canonicalSpeakerName(displayName, role)
    const body = await request.json()
    const { threadId, message, model: requestedModel, replyToMessageId, imageStoragePath, imageMimeType } = body as {
      threadId: string
      message: string
      model?: string
      replyToMessageId?: string | null
      imageStoragePath?: string | null
      imageMimeType?: string | null
    }

    if (!threadId || (!message && !imageStoragePath)) {
      return new Response('threadId and either message or image are required', { status: 400 })
    }

    const rawMessage = (message ?? '').trim()
    const matchedPrefix = NO_REPLY_PREFIXES.find((prefix) => rawMessage.toLowerCase().startsWith(prefix))
    const shouldSkipAssistant = Boolean(matchedPrefix)
    const hideFromAiMemory = Boolean(
      matchedPrefix && HIDDEN_FROM_AI_PREFIXES.includes(matchedPrefix as (typeof HIDDEN_FROM_AI_PREFIXES)[number])
    )
    const normalizedMessage = matchedPrefix ? rawMessage.slice(matchedPrefix.length).trim() : rawMessage

    if (!normalizedMessage && !imageStoragePath) {
      return new Response('Message is empty', { status: 400 })
    }

    // What the child role may use is an administrator setting, read here on the server.
    let childPolicy: ChildPolicy = {}
    if (role === 'child') {
      const { data: settings } = await supabase
        .from('app_settings')
        .select('child_all_chat_models, child_media_generation')
        .eq('id', true)
        .maybeSingle()
      childPolicy = {
        childAllChatModels: settings?.child_all_chat_models ?? false,
        childMediaGeneration: settings?.child_media_generation ?? false,
      }
    }

    // Resolve the model. A request for a model the role may not use falls back to the role's default.
    let modelId = requestedModel || getDefaultModelId(role, childPolicy)
    const requestedDef = getModelById(modelId)
    if (!requestedDef) {
      return new Response(`Unknown model: ${modelId}`, { status: 400 })
    }
    const allowedModelIds = new Set(getAvailableModels(role, childPolicy).map((m) => m.id))
    const modelDef = allowedModelIds.has(requestedDef.id)
      ? requestedDef
      : getModelById(getDefaultModelId(role, childPolicy))
    if (!modelDef) {
      return new Response('No chat model is available for this account.', { status: 503 })
    }
    // Threads can still carry a retired model id; from here on use the one that serves it now.
    modelId = modelDef.id

    if (modelDef.provider === 'anthropic' && !process.env.ANTHROPIC_API_KEY) {
      return new Response(
        'Claude chat is not configured. Add ANTHROPIC_API_KEY or start a GPT-4o chat.',
        { status: 503 }
      )
    }

    if (modelDef.provider === 'openai' && !process.env.OPENAI_API_KEY) {
      return new Response(
        'OpenAI chat is not configured. Add OPENAI_API_KEY or start a Claude chat.',
        { status: 503 }
      )
    }

    if (modelDef.provider === 'xai' && !process.env.XAI_API_KEY) {
      return new Response(
        'Grok chat is not configured. Add XAI_API_KEY or start a Claude / OpenAI chat.',
        { status: 503 }
      )
    }

    if (imageStoragePath && !modelSupportsImageInput(modelId, modelDef.provider)) {
      return new Response(
        modelDef.provider === 'anthropic'
          ? 'This Claude model in HumanOS does not support image analysis yet. Start a GPT-4o or Grok Vision chat to discuss images.'
          : modelDef.provider === 'xai'
            ? 'This Grok model is text-only. Start a Grok Vision chat (or GPT-4o chat) to analyze images.'
            : 'This model does not support image analysis. Start a GPT-4o or Grok Vision chat.',
        { status: 400 }
      )
    }

    // Verify thread access (RLS handles this)
    const { data: thread, error: threadError } = await supabase
      .from('chat_threads')
      .select('id, owner_id, is_shared, title')
      .eq('id', threadId)
      .single()

    if (threadError || !thread) {
      return new Response('Thread not found', { status: 404 })
    }

    // Members may insert only their own user messages (migration 00036), so the assistant's
    // replies are written with the service role. The thread was just read with the member's own
    // session, which is what establishes that they may post in it.
    const assistantWriter = createAdminClient()

    const { data: latestBeforeInsert } = await supabase
      .from('chat_messages')
      .select('created_at')
      .eq('thread_id', threadId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    const latestBeforeInsertAt = latestBeforeInsert?.created_at ?? null
    const { data: latestAssistantBeforeInsert } = await supabase
      .from('chat_messages')
      .select('content, image_storage_path')
      .eq('thread_id', threadId)
      .eq('role', 'assistant')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    const latestAssistantWasGeneratedImage = Boolean(
      latestAssistantBeforeInsert?.image_storage_path &&
      (latestAssistantBeforeInsert?.content || '').toLowerCase().startsWith('generated with grok vision')
    )

    // Save the user's message with sender_id
    const storedUserContent = hideFromAiMemory ? `${matchedPrefix}${normalizedMessage}` : (normalizedMessage || 'Image attachment')
    const insertPayload = {
      thread_id: threadId,
      role: 'user',
      content: storedUserContent,
      image_storage_path: imageStoragePath ?? null,
      image_mime_type: imageMimeType ?? null,
      sender_id: user.id,
      reply_to_message_id: replyToMessageId ?? null,
    }
    let { error: insertError } = await supabase.from('chat_messages').insert(insertPayload)
    if (insertError) {
      const missingImageCols =
        /image_storage_path|image_mime_type/i.test(insertError.message)
      if (missingImageCols) {
        if (imageStoragePath) {
          return new Response(
            'AI image chat needs a database update. Run migration 00022_chat_message_images.sql and try again.',
            { status: 500 }
          )
        }
        const fallbackInsert = await supabase.from('chat_messages').insert({
          thread_id: threadId,
          role: 'user',
          content: storedUserContent,
          sender_id: user.id,
          reply_to_message_id: replyToMessageId ?? null,
        })
        insertError = fallbackInsert.error
      }
    }
    if (insertError) {
      console.error('Could not save chat message:', insertError)
      return new Response('Could not save message right now. Please try again.', { status: 500 })
    }
    void logActivityEvent({
      actorUserId: user.id,
      category: 'ai_chat',
      entityType: 'ai_chat_message',
      entityId: threadId,
      action: 'message_posted',
      title: normalizedMessage.slice(0, 80),
      href: `/chat/${threadId}`,
    })

    if (shouldSkipAssistant) {
      const encoder = new TextEncoder()
      const readable = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ done: true, skipped: true })}\n\n`))
          controller.close()
        },
      })
      return new Response(readable, {
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        },
      })
    }

    if (isWhoAmIPrompt(rawMessage) && !imageStoragePath) {
      const assistantContent = `You're ${speakerName}.`

      const { error: assistantInsertError } = await assistantWriter
        .from('chat_messages')
        .insert({
          thread_id: threadId,
          role: 'assistant',
          content: assistantContent,
        })
      if (assistantInsertError) {
        console.error('Could not persist identity response:', assistantInsertError)
        return new Response('Could not complete request right now. Please try again.', { status: 500 })
      }

      const encoder = new TextEncoder()
      const readable = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ text: assistantContent })}\n\n`))
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ done: true })}\n\n`))
          controller.close()
        },
      })
      return new Response(readable, {
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        },
      })
    }

    const explicitImagine = parseExplicitImagineCommand(rawMessage)
    const hasExplicitImagineCommand = explicitImagine.hasCommand
    const canRunImagineInThisThread =
      modelDef.provider === 'xai' && modelSupportsImageInput(modelId, modelDef.provider)

    if (hasExplicitImagineCommand && !canRunImagineInThisThread) {
      return new Response(
        'Use a Grok Vision chat for /imagine. This chat is text-only.',
        { status: 400 }
      )
    }

    const inChatImagePrompt = hasExplicitImagineCommand
      ? explicitImagine.prompt
      : parseInChatImagePrompt(rawMessage, {
          allowRefineAfterImage: latestAssistantWasGeneratedImage,
        })

    if (hasExplicitImagineCommand && !inChatImagePrompt) {
      return new Response(
        'Please add an image prompt after /imagine. Example: /imagine watercolor landscape at the beach',
        { status: 400 }
      )
    }

    if (inChatImagePrompt && canRunImagineInThisThread && role === 'child' && !childPolicy.childMediaGeneration) {
      return new Response(
        'Image generation is turned off for this account. An administrator can turn it on in Settings.',
        { status: 403 }
      )
    }

    if (inChatImagePrompt && canRunImagineInThisThread) {
      const makeImageRequest = () =>
        fetch('https://api.x.ai/v1/images/generations', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${process.env.XAI_API_KEY!}`,
          },
          body: JSON.stringify({
            model: GROK_CHAT_IMAGE_MODEL,
            prompt: inChatImagePrompt,
            n: 1,
            aspect_ratio: '1:1',
          }),
        })

      let xaiResponse = await makeImageRequest()
      if (!xaiResponse.ok && xaiResponse.status >= 500) {
        await delay(300)
        xaiResponse = await makeImageRequest()
      }
      if (!xaiResponse.ok) {
        const err = await xaiResponse.json().catch(() => ({}))
        const message =
          (err as { error?: { message?: string } })?.error?.message ||
          (err as { error?: string })?.error ||
          'Grok image generation failed'
        return new Response(message, { status: xaiResponse.status })
      }

      const imageResult = (await xaiResponse.json()) as {
        data?: Array<{ url?: string; b64_json?: string }>
      }
      const first = imageResult.data?.[0]
      if (!first) {
        return new Response('No image returned by Grok', { status: 500 })
      }

      const imageBlob = await xaiImagePayloadToBlob(first)
      const storagePath = `${user.id}/${Date.now()}-${Math.random().toString(36).slice(2)}.png`
      const { error: uploadError } = await supabase.storage
        .from('chat-uploads')
        .upload(storagePath, imageBlob, {
          contentType: 'image/png',
          cacheControl: '3600',
          upsert: false,
        })
      if (uploadError) {
        console.error('Could not save generated image:', uploadError)
        return new Response('Could not save generated image right now. Please try again.', { status: 500 })
      }

      const assistantContent = `Generated with Grok Vision: ${inChatImagePrompt}`
      const { error: assistantInsertError } = await assistantWriter
        .from('chat_messages')
        .insert({
          thread_id: threadId,
          role: 'assistant',
          content: assistantContent,
          image_storage_path: storagePath,
          image_mime_type: 'image/png',
          sender_id: null,
          reply_to_message_id: null,
        })
      if (assistantInsertError) {
        console.error('Could not persist generated image message:', assistantInsertError)
        return new Response('Could not complete generated image request right now. Please try again.', { status: 500 })
      }

      const chatTitle = thread.title?.trim() || 'AI chat'
      const galleryPrompt = `[From AI chat: ${chatTitle}] ${inChatImagePrompt}`
      const { error: galleryInsertError } = await supabase
        .from('generated_images')
        .insert({
          owner_id: user.id,
          prompt: galleryPrompt,
          storage_path: `chat-uploads::${storagePath}`,
          model: GROK_CHAT_IMAGE_MODEL,
        })
      if (galleryInsertError) {
        console.error('Could not mirror Grok Vision image into generated_images:', galleryInsertError.message)
      }

      const encoder = new TextEncoder()
      const readable = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ text: assistantContent })}\n\n`))
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ assistantImage: { storagePath, mimeType: 'image/png' } })}\n\n`
            )
          )
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ done: true })}\n\n`))
          controller.close()
        },
      })

      return new Response(readable, {
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        },
      })
    }

    // Fetch conversation history for context
    let history: Array<{
      role: string
      content: string
      sender_id?: string | null
      image_storage_path?: string | null
      image_mime_type?: string | null
    }> = []
    {
      const { data, error } = await supabase
        .from('chat_messages')
        .select('role, content, sender_id, image_storage_path, image_mime_type')
        .eq('thread_id', threadId)
        .order('created_at', { ascending: true })
        .limit(50)
      if (!error) {
        history = (data ?? []) as typeof history
      } else if (/image_storage_path|image_mime_type/i.test(error.message)) {
        const fallback = await supabase
          .from('chat_messages')
          .select('role, content, sender_id')
          .eq('thread_id', threadId)
          .order('created_at', { ascending: true })
          .limit(50)
        history = ((fallback.data ?? []) as Array<{ role: string; content: string; sender_id?: string | null }>)
          .map((row) => ({ ...row, image_storage_path: null, image_mime_type: null }))
      } else {
        console.error('Could not load conversation history:', error)
        return new Response('Could not load conversation right now. Please try again.', { status: 500 })
      }
    }

    const senderIds = Array.from(new Set(
      history
        .map((msg) => msg.sender_id)
        .filter((id): id is string => Boolean(id))
    ))
    const senderNameById: Record<string, string> = {}
    if (senderIds.length > 0) {
      const { data: senderProfiles } = await supabase
        .from('profiles')
        .select('user_id, display_name')
        .in('user_id', senderIds)
      for (const row of senderProfiles ?? []) {
        senderNameById[row.user_id] = canonicalDisplayName(row.display_name)
      }
    }

    const imagePathSet = new Set(
      history
        .map((msg) => msg.image_storage_path)
        .filter((value): value is string => Boolean(value))
    )
    if (imageStoragePath) {
      imagePathSet.add(imageStoragePath)
    }
    const imagePaths = Array.from(imagePathSet)

    const imageUrlByPath: Record<string, string> = {}
    if (imagePaths.length > 0) {
      const signedUrls = await Promise.all(
        imagePaths.map(async (path) => {
          const { data } = await supabase.storage.from('chat-uploads').createSignedUrl(path, 3600)
          return [path, data?.signedUrl ?? null] as const
        })
      )
      for (const [path, url] of signedUrls) {
        if (url) imageUrlByPath[path] = url
      }
    }

    // Read-after-write can be stale on some edge executions.
    // Ensure the current user prompt is present in model context.
    if (!hideFromAiMemory) {
      const latestUser = [...history].reverse().find((msg) => msg.role === 'user')
      const hasCurrentPrompt =
        latestUser?.content === storedUserContent &&
        (latestUser?.image_storage_path ?? null) === (imageStoragePath ?? null)
      if (!hasCurrentPrompt) {
        history.push({
          role: 'user',
          content: storedUserContent,
          image_storage_path: imageStoragePath ?? null,
          image_mime_type: imageMimeType ?? null,
        })
      }
    }

    const messages = history
      .filter((msg) => {
        if (msg.role !== 'user') return true
        const text = msg.content?.trim().toLowerCase() ?? ''
        return !HIDDEN_FROM_AI_PREFIXES.some((prefix) => text.startsWith(prefix))
      })
      .map((msg) => ({
        role: msg.role as 'user' | 'assistant',
        content:
          msg.role === 'user'
            ? `[From ${senderNameById[msg.sender_id ?? ''] ?? (msg.sender_id === user.id ? speakerName : 'Member')}] ${msg.content}`
            : msg.content,
        imageUrl: msg.image_storage_path ? imageUrlByPath[msg.image_storage_path] ?? null : null,
      }))

    // Get system prompt (child guardrails injected server-side)
    let systemPrompt = getSystemPrompt(role)
    systemPrompt += `

IDENTITY RULES:
- Always use SPEAKER CONTEXT as the source of who is currently speaking.
- Never infer the current speaker's identity from another participant's messages.
- If asked "who am I?" (or equivalent), answer with the current speaker from SPEAKER CONTEXT, not another member.
- Do not expose or recite other members' personal profile details unless explicitly asked about them.`

    if (role !== 'child') {
      systemPrompt += `

SPEAKER CONTEXT:
- The current speaker is "${speakerName}".
- Address the current speaker as "${speakerName}" unless they explicitly ask for another name.
- Do not address the current speaker as another participant.
- Do not start every reply with a greeting (e.g., "Hello ${speakerName}!"). Greet once when contextually natural, then continue directly.`
    } else {
      systemPrompt += `

SPEAKER CONTEXT:
- The current speaker's profile name is ${JSON.stringify(speakerName)}.
- Use that name naturally when appropriate.`

      if (isChildLowContextEmote(rawMessage)) {
        systemPrompt += `

CHILD CONVERSATION TONE FOR THIS TURN:
- The user sent a short/emotive message.
- Reply in 1-2 short playful lines max.
- Mirror their tone warmly (light, fun, supportive) and avoid over-analysis.
- Ask at most one simple follow-up question, and only if it feels natural.`
      }
    }
    if (role === 'child') {
      const shouldWelcomeBack = !latestBeforeInsertAt || (
        Date.now() - new Date(latestBeforeInsertAt).getTime() >= CHILD_GREETING_INACTIVITY_MS
      )
      if (shouldWelcomeBack) {
        systemPrompt += `

RE-ENGAGEMENT RULE:
- The current speaker is starting or returning to this specific chat after a while.
- Start your next response with one short welcome-back greeting for the current speaker, then continue normally.
- Keep the greeting fresh and brief (1 sentence), and do not repeat multiple greetings in the same answer.`
      }
    }

    // Build SSE stream based on provider
    const encoder = new TextEncoder()
    let fullResponse = ''

    const readable = new ReadableStream({
      async start(controller) {
        try {
          if (modelDef.provider === 'anthropic') {
            await streamAnthropic(controller, encoder, modelId, systemPrompt, messages, (text) => {
              fullResponse += text
            })
          } else if (modelDef.provider === 'xai') {
            const canFallbackToText =
              modelSupportsImageInput(modelId, modelDef.provider) &&
              !imageStoragePath &&
              !inChatImagePrompt
            await streamXAIWithRetry(
              controller,
              encoder,
              modelId,
              systemPrompt,
              messages,
              (text) => {
                fullResponse += text
              },
              canFallbackToText ? GROK_TEXT_FALLBACK_MODEL : undefined
            )
          } else {
            await streamOpenAICompatible(getOpenAIClient(), controller, encoder, modelId, systemPrompt, messages, (text) => {
              fullResponse += text
            })
          }

          // Signal stream end
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ done: true })}\n\n`))

          // Save the full assistant response
          if (fullResponse.trim().length > 0) {
            fullResponse = normalizeAssistantAddressForSpeaker({
              response: fullResponse,
              role,
              speakerName,
              prompt: rawMessage,
              previousAssistantContent: latestAssistantBeforeInsert?.content ?? null,
            })
            const { error: assistantInsertError } = await assistantWriter.from('chat_messages').insert({
              thread_id: threadId,
              role: 'assistant',
              content: fullResponse,
            })
            if (assistantInsertError) {
              console.error('Could not persist assistant response:', assistantInsertError.message)
            }
          }

          controller.close()
        } catch (error) {
          const errMsg = error instanceof Error ? error.message : 'Stream error'
          console.error('Chat stream error:', errMsg)
          const safeMsg = 'Sorry, something went wrong while generating that response.'
          const { error: persistError } = await assistantWriter.from('chat_messages').insert({
            thread_id: threadId,
            role: 'assistant',
            content: safeMsg,
          })
          if (persistError) {
            console.error('Could not persist stream error response:', persistError.message)
          }
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ error: safeMsg })}\n\n`)
          )
          controller.close()
        }
      },
    })

    return new Response(readable, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      },
    })
  } catch (error) {
    console.error('Chat API error:', error)
    return new Response('Internal server error', { status: 500 })
  }
}

/** Stream from Anthropic (Claude) */
async function streamAnthropic(
  controller: ReadableStreamDefaultController,
  encoder: TextEncoder,
  model: string,
  systemPrompt: string,
  messages: Array<{ role: 'user' | 'assistant'; content: string; imageUrl?: string | null }>,
  onText: (text: string) => void
) {
  const anthropic = getAnthropicClient()

  const anthropicMessages = messages.map((msg) => {
    if (msg.role === 'user' && msg.imageUrl) {
      const text = msg.content?.trim() ? msg.content : 'Please analyze this image.'
      return {
        role: msg.role,
        content: `${text}\n\n[Image attached: ${msg.imageUrl}]`,
      } as const
    }
    return { role: msg.role, content: msg.content } as const
  })

  // The model thinks before answering and that counts against max_tokens, so leave room for both.
  const stream = anthropic.messages.stream({
    model,
    max_tokens: 16000,
    system: systemPrompt,
    messages: anthropicMessages,
  })

  let sentText = false
  for await (const event of stream) {
    if (
      event.type === 'content_block_delta' &&
      event.delta.type === 'text_delta'
    ) {
      const text = event.delta.text
      sentText = true
      onText(text)
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ text })}\n\n`))
    }
  }

  // A declined request ends normally with stop_reason "refusal" and may carry no text at all.
  const finalMessage = await stream.finalMessage()
  if (finalMessage.stop_reason === 'refusal' && !sentText) {
    const text = "I can't help with that request."
    onText(text)
    controller.enqueue(encoder.encode(`data: ${JSON.stringify({ text })}\n\n`))
  }
}

/** Stream from OpenAI (GPT) */
async function streamOpenAICompatible(
  openai: ReturnType<typeof getOpenAIClient>,
  controller: ReadableStreamDefaultController,
  encoder: TextEncoder,
  model: string,
  systemPrompt: string,
  messages: Array<{ role: 'user' | 'assistant'; content: string; imageUrl?: string | null }>,
  onText: (text: string) => void
) {
  const openAIMessages = messages.map((msg) => {
    if (msg.role === 'user' && msg.imageUrl) {
      return {
        role: 'user' as const,
        content: [
          { type: 'text' as const, text: msg.content?.trim() ? msg.content : 'Please analyze this image.' },
          { type: 'image_url' as const, image_url: { url: msg.imageUrl } },
        ],
      }
    }
    return { role: msg.role, content: msg.content }
  })

  const stream = await openai.chat.completions.create({
    model,
    max_tokens: 4096,
    stream: true,
    messages: [
      { role: 'system', content: systemPrompt },
      ...openAIMessages,
    ],
  })

  for await (const chunk of stream) {
    const text = chunk.choices[0]?.delta?.content
    if (text) {
      onText(text)
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ text })}\n\n`))
    }
  }
}

async function streamXAIWithRetry(
  controller: ReadableStreamDefaultController,
  encoder: TextEncoder,
  model: string,
  systemPrompt: string,
  messages: Array<{ role: 'user' | 'assistant'; content: string; imageUrl?: string | null }>,
  onText: (text: string) => void,
  fallbackModel?: string
) {
  const xai = getXAIClient()
  try {
    await streamOpenAICompatible(xai, controller, encoder, model, systemPrompt, messages, onText)
  } catch (error) {
    if (!isXaiModelNotFoundError(error)) throw error

    await delay(450)
    try {
      await streamOpenAICompatible(xai, controller, encoder, model, systemPrompt, messages, onText)
      return
    } catch (retryError) {
      if (fallbackModel && fallbackModel !== model) {
        await streamOpenAICompatible(xai, controller, encoder, fallbackModel, systemPrompt, messages, onText)
        return
      }
      const message = extractXaiErrorMessage(retryError)
      throw new Error(
        `Grok temporary model lookup failure (${model}). ` +
          `Retry once; if it repeats, verify model access for this xAI key. Details: ${message}`
      )
    }
  }
}
