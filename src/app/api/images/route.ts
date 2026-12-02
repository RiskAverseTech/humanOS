import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logActivityEvent } from '@/lib/activity/events'
import { buildRateLimitHeaders, checkRateLimit, getClientIp } from '@/lib/security/rate-limit'

const DEFAULT_IMAGE_MODEL = 'gpt-image-2'
const LEGACY_OPENAI_IMAGE_MODEL = 'gpt-image-1.5'
const GROK_IMAGE_MODEL = 'grok-imagine-image'
const GROK_IMAGE_PRO_MODEL = 'grok-imagine-image-pro'
const GROK_VIDEO_MODEL = 'grok-imagine-video'
type ImageModel =
  | typeof DEFAULT_IMAGE_MODEL
  | typeof LEGACY_OPENAI_IMAGE_MODEL
  | typeof GROK_IMAGE_MODEL
  | typeof GROK_IMAGE_PRO_MODEL
  | typeof GROK_VIDEO_MODEL
type ImageSize = '1024x1024' | '1024x1536' | '1536x1024'
type VideoDurationSec = 5 | 8 | 10 | 15
type VideoResolution = '480p' | '720p'

function parseStorageRef(storageRef: string): { bucket: 'generated-images' | 'chat-uploads'; path: string } {
  const idx = storageRef.indexOf('::')
  if (idx <= 0) return { bucket: 'generated-images', path: storageRef }
  const bucket = storageRef.slice(0, idx)
  const path = storageRef.slice(idx + 2)
  if ((bucket === 'generated-images' || bucket === 'chat-uploads') && path) {
    return { bucket, path }
  }
  return { bucket: 'generated-images', path: storageRef }
}

function toStorageRef(bucket: 'generated-images' | 'chat-uploads', path: string) {
  return bucket === 'generated-images' ? path : `${bucket}::${path}`
}

function isOpenAIImageModel(model: ImageModel) {
  return model === DEFAULT_IMAGE_MODEL || model === LEGACY_OPENAI_IMAGE_MODEL
}

/**
 * POST /api/images
 * Generate or edit an image via OpenAI Images API.
 *
 * Body:
 * {
 *   prompt: string
 *   mode?: 'generate' | 'edit'
 *   size?: '1024x1024' | '1024x1536' | '1536x1024'
 *   sourceStoragePath?: string // required for edit mode
 * }
 *
 * Returns: { id, url, storagePath }
 */
export async function POST(request: Request) {
  try {
    const supabase = await createClient()
    const admin = createAdminClient()

    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const rl = checkRateLimit({
      key: `images-post:${user.id}:${getClientIp(request)}`,
      limit: 40,
      windowMs: 60_000,
    })
    if (!rl.ok) {
      return NextResponse.json(
        { error: 'Too many image requests. Please wait a moment and try again.' },
        { status: 429, headers: buildRateLimitHeaders(rl) }
      )
    }

    // Check role
    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('user_id', user.id)
      .single()

    if (!profile) {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 })
    }

    // Image and video generation for the child role is an administrator setting, off by default.
    if (profile.role === 'child') {
      const { data: settings } = await supabase
        .from('app_settings')
        .select('child_media_generation')
        .eq('id', true)
        .maybeSingle()
      if (!settings?.child_media_generation) {
        return NextResponse.json(
          { error: 'Image and video generation is turned off for this account. An administrator can turn it on in Settings.' },
          { status: 403 }
        )
      }
    }

    let prompt = ''
    let mode: 'generate' | 'edit' = 'generate'
    let size: ImageSize = '1024x1024'
    let model: ImageModel = DEFAULT_IMAGE_MODEL
    let videoDuration: VideoDurationSec = 8
    let videoResolution: VideoResolution = '720p'
    let videoSourceStoragePath: string | undefined
    let videoSourceUploadFile: File | null = null
    let sourceStoragePath: string | undefined
    let sourceUploadFile: File | null = null

    const contentType = request.headers.get('content-type') ?? ''
    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData()
      prompt = String(form.get('prompt') ?? '')
      const modeValue = String(form.get('mode') ?? 'generate')
      const sizeValue = String(form.get('size') ?? '1024x1024')
      const modelValue = String(form.get('model') ?? DEFAULT_IMAGE_MODEL)
      const videoDurationValue = String(form.get('videoDuration') ?? '8')
      const videoResolutionValue = String(form.get('videoResolution') ?? '720p')
      videoSourceStoragePath = form.get('videoSourceStoragePath') ? String(form.get('videoSourceStoragePath')) : undefined
      const videoSourcePart = form.get('videoSourceImage')
      videoSourceUploadFile = videoSourcePart instanceof File ? videoSourcePart : null
      sourceStoragePath = form.get('sourceStoragePath') ? String(form.get('sourceStoragePath')) : undefined
      const filePart = form.get('image')
      sourceUploadFile = filePart instanceof File ? filePart : null
      mode = modeValue === 'edit' ? 'edit' : 'generate'
      if (sizeValue === '1024x1024' || sizeValue === '1024x1536' || sizeValue === '1536x1024') {
        size = sizeValue
      }
      if (
        modelValue === DEFAULT_IMAGE_MODEL ||
        modelValue === LEGACY_OPENAI_IMAGE_MODEL ||
        modelValue === GROK_IMAGE_MODEL ||
        modelValue === GROK_IMAGE_PRO_MODEL ||
        modelValue === GROK_VIDEO_MODEL
      ) {
        model = modelValue
      }
      if (videoDurationValue === '5' || videoDurationValue === '8' || videoDurationValue === '10' || videoDurationValue === '15') {
        videoDuration = Number.parseInt(videoDurationValue, 10) as VideoDurationSec
      }
      if (videoResolutionValue === '480p' || videoResolutionValue === '720p') {
        videoResolution = videoResolutionValue
      }
    } else {
      const body = await request.json()
      const parsed = body as {
        prompt: string
        mode?: 'generate' | 'edit'
        size?: ImageSize
        model?: ImageModel
        videoDuration?: VideoDurationSec
        videoResolution?: VideoResolution
        videoSourceStoragePath?: string
        sourceStoragePath?: string
      }
      prompt = parsed.prompt
      mode = parsed.mode ?? 'generate'
      size = parsed.size ?? '1024x1024'
      model = parsed.model ?? DEFAULT_IMAGE_MODEL
      videoDuration = parsed.videoDuration ?? 8
      videoResolution = parsed.videoResolution ?? '720p'
      videoSourceStoragePath = parsed.videoSourceStoragePath
      sourceStoragePath = parsed.sourceStoragePath
    }

    if (!prompt || prompt.trim().length === 0) {
      return NextResponse.json({ error: 'Prompt is required' }, { status: 400 })
    }

    if (!['generate', 'edit'].includes(mode)) {
      return NextResponse.json({ error: 'Invalid mode' }, { status: 400 })
    }

    if (mode === 'edit' && !sourceStoragePath && !sourceUploadFile) {
      return NextResponse.json({ error: 'Select or upload an image to edit first.' }, { status: 400 })
    }

    if (mode === 'edit' && !isOpenAIImageModel(model)) {
      return NextResponse.json(
        { error: 'Only GPT Image supports edit mode right now. Use GPT Image for edit mode.' },
        { status: 400 }
      )
    }

    if (isOpenAIImageModel(model) && !process.env.OPENAI_API_KEY) {
      return NextResponse.json(
        { error: 'Image generation is not configured. Add OPENAI_API_KEY to environment.' },
        { status: 503 }
      )
    }

    if (model === GROK_IMAGE_MODEL && !process.env.XAI_API_KEY) {
      return NextResponse.json(
        { error: 'Grok Imagine is not configured. Add XAI_API_KEY to environment.' },
        { status: 503 }
      )
    }

    let generatedBlob: Blob
    let generatedContentType = 'image/png'
    let generatedExt = 'png'
    let revisedPrompt: string | undefined

    if (model === GROK_VIDEO_MODEL) {
      if (mode !== 'generate') {
        return NextResponse.json({ error: 'Video generation only supports Generate mode.' }, { status: 400 })
      }
      const videoSourceImageUrl = await resolveVideoSourceImageUrl({
        supabase,
        videoSourceStoragePath,
        videoSourceUploadFile,
      })
      const videoResponse = await callGrokVideoGenerate({
        apiKey: process.env.XAI_API_KEY!,
        prompt: prompt.trim(),
        size,
        duration: videoDuration,
        resolution: videoResolution,
        imageUrl: videoSourceImageUrl,
      })
      if (!videoResponse.ok) {
        const err = await videoResponse.json().catch(() => ({}))
        const rawMessage =
          (err as { error?: { message?: string } })?.error?.message ||
          (err as { error?: string })?.error ||
          'Grok video generation failed'
        const message = mapImageApiError(videoResponse.status, rawMessage, 'xai', model)
        return NextResponse.json({ error: message }, { status: videoResponse.status, headers: buildRateLimitHeaders(rl) })
      }

      const result = (await videoResponse.json()) as {
        request_id?: string
        status?: string
        url?: string
        video?: { url?: string }
        data?: Array<{ url?: string }>
      }
      const videoUrl = await resolveGrokVideoUrl(process.env.XAI_API_KEY!, result)
      if (!videoUrl) {
        return NextResponse.json(
          {
            error:
              'Video generation is still processing on Grok. Please retry in a few seconds (shorter duration/480p usually returns faster).',
          },
          { status: 504 }
        )
      }
      generatedBlob = await fetchRemoteAssetAsBlob(videoUrl)
      generatedContentType = 'video/mp4'
      generatedExt = 'mp4'
    } else {
      const imageApiResponse =
        model === GROK_IMAGE_MODEL || model === GROK_IMAGE_PRO_MODEL
          ? await callGrokImageGenerate({
              apiKey: process.env.XAI_API_KEY!,
              prompt: prompt.trim(),
              size,
              model,
            })
          : mode === 'edit'
        ? sourceUploadFile
          ? await callOpenAIImageEditWithUpload({
              apiKey: process.env.OPENAI_API_KEY!,
              model,
              prompt: prompt.trim(),
              size,
              imageFile: sourceUploadFile,
            })
          : await callOpenAIImageEdit({
              apiKey: process.env.OPENAI_API_KEY!,
              model,
              prompt: prompt.trim(),
              size,
              sourceStoragePath: sourceStoragePath!,
              supabase,
            })
        : await callOpenAIImageGenerate({
            apiKey: process.env.OPENAI_API_KEY!,
            model,
            prompt: prompt.trim(),
            size,
          })

      if (!imageApiResponse.ok) {
        const err = await imageApiResponse.json().catch(() => ({}))
        const rawMessage =
          (err as { error?: { message?: string } })?.error?.message ||
          (err as { error?: string })?.error ||
          (mode === 'edit' ? 'Image edit failed' : 'Image generation failed')
        const message = mapImageApiError(
          imageApiResponse.status,
          rawMessage,
          model === GROK_IMAGE_MODEL || model === GROK_IMAGE_PRO_MODEL ? 'xai' : 'openai',
          model
        )
        return NextResponse.json({ error: message }, { status: imageApiResponse.status, headers: buildRateLimitHeaders(rl) })
      }

      const result = (await imageApiResponse.json()) as {
        data?: Array<{ url?: string; b64_json?: string; revised_prompt?: string }>
      }
      const first = result.data?.[0]
      if (!first) {
        return NextResponse.json({ error: 'No image returned' }, { status: 500 })
      }
      generatedBlob = await openAIImageResponseToBlob(first)
      revisedPrompt = first.revised_prompt
    }

    const fileName = `${Date.now()}-${Math.random().toString(36).slice(2)}.${generatedExt}`
    const storagePath = `${user.id}/${fileName}`
    const targetBucket: 'generated-images' | 'chat-uploads' = generatedExt === 'mp4' ? 'chat-uploads' : 'generated-images'
    const storageRef = toStorageRef(targetBucket, storagePath)

    const { error: uploadError } = await admin.storage
      .from(targetBucket)
      .upload(storagePath, generatedBlob, {
        contentType: generatedContentType,
        cacheControl: '3600',
      })

    if (uploadError) {
      console.error('Storage upload error:', uploadError)
      return NextResponse.json(
        {
          error:
            generatedExt === 'mp4'
              ? 'Video generated but failed to save to Media storage. Please retry.'
              : 'Image generated but failed to save to Media storage. Please retry.',
        },
        { status: 500 }
      )
    }

    // Save record to database
    const { data: record, error: insertError } = await admin
      .from('generated_images')
      .insert({
        owner_id: user.id,
        prompt,
        storage_path: storageRef,
        model,
      })
      .select('id')
      .single()

    if (insertError || !record?.id) {
      console.error('Generated media insert error:', insertError)
      return NextResponse.json(
        { error: 'Media saved but metadata insert failed. Please retry.' },
        { status: 500 }
      )
    }

    void logActivityEvent({
      actorUserId: user.id,
      category: 'images',
      entityType: 'image',
      entityId: record.id,
      action: mode === 'edit' ? 'updated' : 'created',
      title: prompt.trim().slice(0, 120),
      href: '/images',
    })

    return NextResponse.json({
      id: record.id,
      storagePath: storageRef,
      revisedPrompt,
    }, {
      headers: buildRateLimitHeaders(rl),
    })
  } catch (error) {
    console.error('Image generation error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

async function callOpenAIImageGenerate(input: {
  apiKey: string
  model: typeof DEFAULT_IMAGE_MODEL | typeof LEGACY_OPENAI_IMAGE_MODEL
  prompt: string
  size: ImageSize
}) {
  return fetch('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${input.apiKey}`,
    },
    body: JSON.stringify({
      model: input.model,
      prompt: input.prompt,
      n: 1,
      size: input.size,
    }),
  })
}

async function callOpenAIImageEdit(input: {
  apiKey: string
  model: typeof DEFAULT_IMAGE_MODEL | typeof LEGACY_OPENAI_IMAGE_MODEL
  prompt: string
  size: ImageSize
  sourceStoragePath: string
  supabase: Awaited<ReturnType<typeof createClient>>
}) {
  const { bucket, path } = parseStorageRef(input.sourceStoragePath)
  const { data: sourceBlob, error: downloadError } = await input.supabase.storage
    .from(bucket)
    .download(path)

  if (downloadError || !sourceBlob) {
    throw new Error(downloadError?.message || 'Could not load source image for edit')
  }

  const formData = new FormData()
  formData.append('model', input.model)
  formData.append('prompt', input.prompt)
  formData.append('size', input.size)
  formData.append('image', sourceBlob, 'source.png')

  return fetch('https://api.openai.com/v1/images/edits', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${input.apiKey}`,
    },
    body: formData,
  })
}

async function callOpenAIImageEditWithUpload(input: {
  apiKey: string
  model: typeof DEFAULT_IMAGE_MODEL | typeof LEGACY_OPENAI_IMAGE_MODEL
  prompt: string
  size: ImageSize
  imageFile: File
}) {
  const formData = new FormData()
  formData.append('model', input.model)
  formData.append('prompt', input.prompt)
  formData.append('size', input.size)
  formData.append('image', input.imageFile, input.imageFile.name || 'source.png')

  return fetch('https://api.openai.com/v1/images/edits', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${input.apiKey}`,
    },
    body: formData,
  })
}

async function callGrokImageGenerate(input: {
  apiKey: string
  prompt: string
  size: ImageSize
  model: typeof GROK_IMAGE_MODEL | typeof GROK_IMAGE_PRO_MODEL
}) {
  return fetch('https://api.x.ai/v1/images/generations', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${input.apiKey}`,
    },
    body: JSON.stringify({
      model: input.model,
      prompt: input.prompt,
      n: 1,
      aspect_ratio: mapSizeToAspectRatio(input.size),
    }),
  })
}

async function callGrokVideoGenerate(input: {
  apiKey: string
  prompt: string
  size: ImageSize
  duration: VideoDurationSec
  resolution: VideoResolution
  imageUrl?: string
}) {
  const payload: Record<string, unknown> = {
    model: GROK_VIDEO_MODEL,
    prompt: input.prompt,
    duration: input.duration,
    resolution: input.resolution,
    aspect_ratio: mapSizeToAspectRatio(input.size),
  }
  if (input.imageUrl) payload.image_url = input.imageUrl

  return fetch('https://api.x.ai/v1/videos/generations', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${input.apiKey}`,
    },
    body: JSON.stringify(payload),
  })
}

async function resolveVideoSourceImageUrl(input: {
  supabase: Awaited<ReturnType<typeof createClient>>
  videoSourceStoragePath?: string
  videoSourceUploadFile: File | null
}) {
  if (input.videoSourceUploadFile) {
    const mime = input.videoSourceUploadFile.type || 'image/png'
    if (!mime.startsWith('image/')) {
      throw new Error('Video source upload must be an image file.')
    }
    const buffer = Buffer.from(await input.videoSourceUploadFile.arrayBuffer())
    const b64 = buffer.toString('base64')
    return `data:${mime};base64,${b64}`
  }

  if (input.videoSourceStoragePath) {
    const { bucket, path } = parseStorageRef(input.videoSourceStoragePath)
    const { data, error } = await input.supabase.storage.from(bucket).createSignedUrl(path, 3600)
    if (error || !data?.signedUrl) {
      throw new Error('Could not access selected source image from library.')
    }
    return data.signedUrl
  }

  return undefined
}

async function callGrokVideoStatus(input: { apiKey: string; requestId: string }) {
  return fetch(`https://api.x.ai/v1/videos/${input.requestId}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${input.apiKey}`,
    },
  })
}

async function resolveGrokVideoUrl(
  apiKey: string,
  initial: {
    request_id?: string
    status?: string
    url?: string
    video?: { url?: string }
    data?: Array<{ url?: string }>
  }
) {
  const direct = initial.url || initial.video?.url || initial.data?.[0]?.url
  if (direct) return direct

  const requestId = initial.request_id
  if (!requestId) return null

  const maxAttempts = 24 // ~96s total
  for (let i = 0; i < maxAttempts; i += 1) {
    await sleep(4000)
    const pollRes = await callGrokVideoStatus({ apiKey, requestId })
    if (!pollRes.ok) {
      break
    }
    const poll = (await pollRes.json()) as {
      status?: string
      url?: string
      video?: { url?: string }
      response?: { video?: { url?: string } }
      data?: Array<{ url?: string }>
    }
    const pollUrl = poll.url || poll.video?.url || poll.response?.video?.url || poll.data?.[0]?.url
    if (pollUrl) return pollUrl
    const status = (poll.status || '').toLowerCase()
    if (status === 'expired' || status === 'failed' || status === 'error') {
      break
    }
  }
  return null
}

function mapSizeToAspectRatio(size: ImageSize): '1:1' | '2:3' | '3:2' {
  if (size === '1024x1536') return '2:3'
  if (size === '1536x1024') return '3:2'
  return '1:1'
}

function mapImageApiError(status: number, message: string, provider: 'openai' | 'xai', model: ImageModel) {
  const lower = message.toLowerCase()

  if (status === 404) {
    if (lower.includes('model') || lower.includes('does not exist') || lower.includes('not found')) {
      return `Model not available: ${model}. Check your API key access and model name.`
    }
    return provider === 'xai'
      ? 'Grok image endpoint returned 404. Check XAI_API_KEY, model access, or endpoint availability.'
      : 'OpenAI image endpoint returned 404. Check OPENAI_API_KEY and image model availability.'
  }

  if (status === 401 || status === 403) {
    return provider === 'xai'
      ? 'Grok image request unauthorized. Verify XAI_API_KEY and account model permissions.'
      : 'OpenAI image request unauthorized. Verify OPENAI_API_KEY and account permissions.'
  }

  if (status === 429) {
    return provider === 'xai'
      ? 'Grok rate limit hit. Try again in a moment.'
      : 'OpenAI rate limit hit. Try again in a moment.'
  }

  return message
}

async function openAIImageResponseToBlob(image: {
  url?: string
  b64_json?: string
}): Promise<Blob> {
  if (image.b64_json) {
    const buffer = Buffer.from(image.b64_json, 'base64')
    return new Blob([buffer], { type: 'image/png' })
  }

  if (image.url) {
    const imageResponse = await fetch(image.url)
    return imageResponse.blob()
  }

  throw new Error('OpenAI returned no image payload')
}

async function fetchRemoteAssetAsBlob(url: string): Promise<Blob> {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Could not fetch generated asset: ${response.status}`)
  }
  return response.blob()
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
