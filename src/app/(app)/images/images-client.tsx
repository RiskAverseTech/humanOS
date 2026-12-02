'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient as createBrowserSupabaseClient } from '@/lib/supabase/client'
import { useProfile } from '@/components/providers/profile-provider'
import {
  createMemeImage,
  deleteGeneratedImage,
  deleteMemeImage,
  getImageUrl,
  getImageUrls,
  type GeneratedImageRow,
  type HumanChatImageRow,
  type MemeImageRow,
} from './actions'
import styles from './images-client.module.css'

type ImagesClientProps = {
  images: GeneratedImageRow[]
  memes: MemeImageRow[]
  humanChatImages: HumanChatImageRow[]
  ownerNames: Record<string, string>
  initialTab?: GalleryTab
}

type GalleryTab = 'generated' | 'videos' | 'memes' | 'human-chat'

type SelectedGalleryImage = {
  tab: GalleryTab
  id: string
}

function makeMemePath(userId: string, fileName: string): string {
  const ext = (fileName.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png'
  const stem = fileName
    .replace(/\.[^/.]+$/, '')
    .replace(/[^a-z0-9-_]/gi, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
  const suffix = stem ? `-${stem}` : ''
  const randomPart = Math.random().toString(36).slice(2)
  return `${userId}/memes/${Date.now()}-${randomPart}${suffix}.${ext}`
}

function isOpenAiImageModel(model: 'gpt-image-2' | 'gpt-image-1.5' | 'grok-imagine-image' | 'grok-imagine-image-pro' | 'grok-imagine-video') {
  return model === 'gpt-image-2' || model === 'gpt-image-1.5'
}

export function ImagesClient({ images, memes, humanChatImages, ownerNames, initialTab = 'generated' }: ImagesClientProps) {
  const router = useRouter()
  const profile = useProfile()

  const [generatedMedia, setGeneratedMedia] = useState<GeneratedImageRow[]>(images)
  const [tab, setTab] = useState<GalleryTab>(initialTab)

  const [mode, setMode] = useState<'generate' | 'edit'>('generate')
  const [prompt, setPrompt] = useState('')
  const [size, setSize] = useState<'1024x1024' | '1024x1536' | '1536x1024'>('1024x1024')
  const [imageModel, setImageModel] = useState<
    'gpt-image-2' | 'gpt-image-1.5' | 'grok-imagine-image' | 'grok-imagine-image-pro' | 'grok-imagine-video'
  >('gpt-image-2')
  const [videoDuration, setVideoDuration] = useState<5 | 8 | 10 | 15>(8)
  const [videoResolution, setVideoResolution] = useState<'480p' | '720p'>('720p')
  const [videoSourceMode, setVideoSourceMode] = useState<'none' | 'upload' | 'library'>('none')
  const [videoSourceStoragePath, setVideoSourceStoragePath] = useState<string>('')
  const [videoSourceUploadFile, setVideoSourceUploadFile] = useState<File | null>(null)
  const [videoSourceUploadPreviewUrl, setVideoSourceUploadPreviewUrl] = useState<string | null>(null)
  const videoSourceUploadInputRef = useRef<HTMLInputElement>(null)
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState('')

  const [selected, setSelected] = useState<SelectedGalleryImage | null>(null)
  const [selectedUrl, setSelectedUrl] = useState<string | null>(null)
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({})

  const [editSource, setEditSource] = useState<GeneratedImageRow | null>(null)
  const [editUploadFile, setEditUploadFile] = useState<File | null>(null)
  const [editUploadPreviewUrl, setEditUploadPreviewUrl] = useState<string | null>(null)
  const editUploadInputRef = useRef<HTMLInputElement>(null)

  const [memeFile, setMemeFile] = useState<File | null>(null)
  const [memePreviewUrl, setMemePreviewUrl] = useState<string | null>(null)
  const [memeNote, setMemeNote] = useState('')
  const [memeUploading, setMemeUploading] = useState(false)
  const memeFileInputRef = useRef<HTMLInputElement>(null)

  const lightboxTouchStartXRef = useRef<number | null>(null)
  const isVideoModelSelected = imageModel === 'grok-imagine-video'

  useEffect(() => {
    setGeneratedMedia(images)
  }, [images])

  function isGeneratedVideo(image: GeneratedImageRow | null | undefined) {
    if (!image) return false
    if (image.model === 'grok-imagine-video') return true
    return image.storage_path.toLowerCase().endsWith('.mp4')
  }

  const generatedImagesOnly = useMemo(() => generatedMedia.filter((image) => !isGeneratedVideo(image)), [generatedMedia])
  const generatedVideosOnly = useMemo(() => generatedMedia.filter((image) => isGeneratedVideo(image)), [generatedMedia])
  const videoSourceOptions = useMemo(() => {
    const fromGenerated = generatedImagesOnly.map((image) => ({
      id: `g-${image.id}`,
      storagePath: image.storage_path,
      label: `AI: ${image.prompt.slice(0, 80)}`,
      thumbId: image.id,
    }))
    const fromMemes = memes.map((meme) => ({
      id: `m-${meme.id}`,
      storagePath: meme.storage_path,
      label: `Meme: ${(meme.note || meme.original_filename || 'Untitled').slice(0, 80)}`,
      thumbId: meme.id,
    }))
    const fromHumanChat = humanChatImages.map((image) => ({
      id: `h-${image.id}`,
      storagePath: image.image_storage_path,
      label: `Human #${image.channel_name}: ${(image.content || 'Image').slice(0, 60)}`,
      thumbId: image.id,
    }))
    return [...fromGenerated, ...fromMemes, ...fromHumanChat]
  }, [generatedImagesOnly, memes, humanChatImages])
  const selectedVideoSourceOption = useMemo(
    () => videoSourceOptions.find((item) => item.storagePath === videoSourceStoragePath) ?? null,
    [videoSourceOptions, videoSourceStoragePath]
  )
  const selectedVideoSourcePreviewUrl = selectedVideoSourceOption ? imageUrls[selectedVideoSourceOption.thumbId] : null

  useEffect(() => {
    if (!isVideoModelSelected) return
    if (mode === 'edit') {
      setMode('generate')
      setEditSource(null)
      setEditUploadFile(null)
      setEditUploadPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev)
        return null
      })
    }
  }, [isVideoModelSelected, mode])

  useEffect(() => {
    return () => {
      if (videoSourceUploadPreviewUrl) URL.revokeObjectURL(videoSourceUploadPreviewUrl)
    }
  }, [videoSourceUploadPreviewUrl])

  useEffect(() => {
    if (tab !== 'videos') return
    if (imageModel !== 'grok-imagine-video') {
      setImageModel('grok-imagine-video')
    }
    if (mode !== 'generate') {
      setMode('generate')
    }
  }, [tab, imageModel, mode])

  const generatedById = useMemo(() => {
    const map = new Map<string, GeneratedImageRow>()
    for (const image of generatedMedia) map.set(image.id, image)
    return map
  }, [generatedMedia])

  const memesById = useMemo(() => {
    const map = new Map<string, MemeImageRow>()
    for (const meme of memes) map.set(meme.id, meme)
    return map
  }, [memes])

  const humanChatImagesById = useMemo(() => {
    const map = new Map<string, HumanChatImageRow>()
    for (const image of humanChatImages) map.set(image.id, image)
    return map
  }, [humanChatImages])

  const selectedGenerated =
    selected?.tab === 'generated' || selected?.tab === 'videos' ? generatedById.get(selected.id) ?? null : null
  const selectedMeme = selected?.tab === 'memes' ? memesById.get(selected.id) ?? null : null
  const selectedHumanChatImage = selected?.tab === 'human-chat' ? humanChatImagesById.get(selected.id) ?? null : null

  const selectedCollection =
    selected?.tab === 'memes'
      ? memes
      : selected?.tab === 'human-chat'
        ? humanChatImages
        : selected?.tab === 'videos'
          ? generatedVideosOnly
          : generatedImagesOnly

  // Load signed URLs for generated-image thumbnails.
  useEffect(() => {
    let active = true

    async function loadBatch(batch: GeneratedImageRow[]) {
      if (batch.length === 0) return
      const byStoragePath = await getImageUrls(batch.map((img) => img.storage_path))
      if (!active) return
      setImageUrls((prev) => {
        const next = { ...prev }
        for (const img of batch) {
          const url = byStoragePath[img.storage_path]
          if (url) next[img.id] = url
        }
        return next
      })
    }

    async function loadUrls() {
      const firstBatch = generatedMedia.slice(0, 24)
      const remainder = generatedMedia.slice(24)
      await loadBatch(firstBatch)

      for (let i = 0; i < remainder.length; i += 24) {
        const chunk = remainder.slice(i, i + 24)
        window.setTimeout(() => {
          void loadBatch(chunk)
        }, 40 * (i / 24 + 1))
      }
    }

    void loadUrls()
    return () => {
      active = false
    }
  }, [generatedMedia])

  // Load signed URLs for meme thumbnails.
  useEffect(() => {
    let active = true

    async function loadBatch(batch: MemeImageRow[]) {
      if (batch.length === 0) return
      const byStoragePath = await getImageUrls(batch.map((img) => img.storage_path))
      if (!active) return
      setImageUrls((prev) => {
        const next = { ...prev }
        for (const img of batch) {
          const url = byStoragePath[img.storage_path]
          if (url) next[img.id] = url
        }
        return next
      })
    }

    async function loadUrls() {
      const firstBatch = memes.slice(0, 24)
      const remainder = memes.slice(24)
      await loadBatch(firstBatch)

      for (let i = 0; i < remainder.length; i += 24) {
        const chunk = remainder.slice(i, i + 24)
        window.setTimeout(() => {
          void loadBatch(chunk)
        }, 40 * (i / 24 + 1))
      }
    }

    void loadUrls()
    return () => {
      active = false
    }
  }, [memes])

  // Load signed URLs for human-chat image thumbnails.
  useEffect(() => {
    let active = true

    async function loadBatch(batch: HumanChatImageRow[]) {
      if (batch.length === 0) return
      const byStoragePath = await getImageUrls(batch.map((img) => img.image_storage_path))
      if (!active) return
      setImageUrls((prev) => {
        const next = { ...prev }
        for (const img of batch) {
          const url = byStoragePath[img.image_storage_path]
          if (url) next[img.id] = url
        }
        return next
      })
    }

    async function loadUrls() {
      const firstBatch = humanChatImages.slice(0, 24)
      const remainder = humanChatImages.slice(24)
      await loadBatch(firstBatch)

      for (let i = 0; i < remainder.length; i += 24) {
        const chunk = remainder.slice(i, i + 24)
        window.setTimeout(() => {
          void loadBatch(chunk)
        }, 40 * (i / 24 + 1))
      }
    }

    void loadUrls()
    return () => {
      active = false
    }
  }, [humanChatImages])

  function clearMemeComposer() {
    setMemeFile(null)
    setMemeNote('')
    setMemePreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return null
    })
  }

  function setMemeFromFile(file: File) {
    if (!file.type.startsWith('image/')) {
      setError('Please upload an image file for memes.')
      return
    }
    if (file.size > 25 * 1024 * 1024) {
      setError('Meme image must be 25MB or smaller.')
      return
    }

    setError('')
    setMemeFile(file)
    setMemePreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return URL.createObjectURL(file)
    })
  }

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault()
    if (!prompt.trim() || generating) return
    if (mode === 'edit' && isVideoModelSelected) {
      setError('Video generation only supports Generate mode.')
      return
    }
    if (mode === 'edit' && !editSource && !editUploadFile) {
      setError('Choose an existing image or upload one to edit first.')
      return
    }

    setGenerating(true)
    setError('')

    try {
      const res = await (async () => {
        if (isVideoModelSelected && videoSourceMode === 'upload' && videoSourceUploadFile) {
          const formData = new FormData()
          formData.append('mode', 'generate')
          formData.append('prompt', prompt.trim())
          formData.append('size', size)
          formData.append('model', imageModel)
          formData.append('videoDuration', String(videoDuration))
          formData.append('videoResolution', videoResolution)
          formData.append('videoSourceImage', videoSourceUploadFile, videoSourceUploadFile.name || 'video-source.png')
          return fetch('/api/images', {
            method: 'POST',
            body: formData,
          })
        }

        if (mode === 'edit' && editUploadFile) {
          const formData = new FormData()
          formData.append('mode', 'edit')
          formData.append('prompt', prompt.trim())
          formData.append('size', size)
          formData.append('model', imageModel)
          formData.append('videoDuration', String(videoDuration))
          formData.append('videoResolution', videoResolution)
          formData.append('image', editUploadFile, editUploadFile.name || 'edit-source.png')
          return fetch('/api/images', {
            method: 'POST',
            body: formData,
          })
        }

        return fetch('/api/images', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode,
            prompt: prompt.trim(),
            size,
            model: imageModel,
            videoDuration,
            videoResolution,
            videoSourceStoragePath: isVideoModelSelected && videoSourceMode === 'library' ? videoSourceStoragePath : undefined,
            sourceStoragePath: editSource?.storage_path,
          }),
        })
      })()

      const data = await res.json()

      if (!res.ok || data?.error) {
        setError(data.error || 'Generation failed')
        return
      }

      const createdImage: GeneratedImageRow | null =
        typeof data?.id === 'string' && typeof data?.storagePath === 'string'
          ? {
              id: data.id,
              owner_id: profile.userId,
              prompt: prompt.trim(),
              storage_path: data.storagePath,
              model: imageModel,
              created_at: new Date().toISOString(),
            }
          : null

      setPrompt('')
      if (mode === 'edit') {
        setMode('generate')
        setEditSource(null)
        setEditUploadFile(null)
        setEditUploadPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev)
          return null
        })
      }
      if (createdImage) {
        setGeneratedMedia((prev) => [createdImage, ...prev.filter((image) => image.id !== createdImage.id)])
        const signedUrl = await getImageUrl(createdImage.storage_path)
        if (signedUrl) {
          setImageUrls((prev) => ({ ...prev, [createdImage.id]: signedUrl }))
        }
      } else {
        router.refresh()
      }
    } catch {
      setError('Something went wrong. Please try again.')
    } finally {
      setGenerating(false)
    }
  }

  async function uploadMeme() {
    if (!memeFile || memeUploading) return

    setMemeUploading(true)
    setError('')
    try {
      const supabase = createBrowserSupabaseClient()
      const storagePath = makeMemePath(profile.userId, memeFile.name)
      const { error: uploadError } = await supabase.storage
        .from('chat-uploads')
        .upload(storagePath, memeFile, { cacheControl: '3600', upsert: false, contentType: memeFile.type })

      if (uploadError) throw new Error(uploadError.message)

      const storageRef = `chat-uploads::${storagePath}`
      const result = await createMemeImage({
        storagePath: storageRef,
        note: memeNote,
        mimeType: memeFile.type,
        originalFilename: memeFile.name,
      })

      if (!result.success) {
        throw new Error(result.error)
      }

      clearMemeComposer()
      router.refresh()
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : 'Could not upload meme image.')
    } finally {
      setMemeUploading(false)
    }
  }

  async function handleViewImage(targetTab: GalleryTab, id: string, storagePath: string) {
    setSelected({ tab: targetTab, id })
    const url = imageUrls[id] || (await getImageUrl(storagePath))
    setSelectedUrl(url)
  }

  async function openImageByIndex(index: number) {
    const next = selectedCollection[index]
    if (!next || !selected) return
    setSelected({ tab: selected.tab, id: next.id })
    const storagePath = 'image_storage_path' in next ? next.image_storage_path : next.storage_path
    const url = imageUrls[next.id] || (await getImageUrl(storagePath))
    setSelectedUrl(url)
  }

  async function navigateSelected(delta: number) {
    if (!selected || selectedCollection.length <= 1) return
    const currentIndex = selectedCollection.findIndex((img) => img.id === selected.id)
    if (currentIndex < 0) return
    const nextIndex = (currentIndex + delta + selectedCollection.length) % selectedCollection.length
    await openImageByIndex(nextIndex)
  }

  async function handleDeleteGenerated(image: GeneratedImageRow) {
    if (!confirm('Delete this image?')) return
    await deleteGeneratedImage(image.id, image.storage_path)
    setSelected(null)
    router.refresh()
  }

  async function handleDeleteMeme(image: MemeImageRow) {
    if (!confirm('Delete this meme?')) return
    await deleteMemeImage(image.id, image.storage_path)
    setSelected(null)
    router.refresh()
  }

  function handleStartEdit(image: GeneratedImageRow) {
    setEditSource(image)
    if (editUploadPreviewUrl) URL.revokeObjectURL(editUploadPreviewUrl)
    setEditUploadFile(null)
    setEditUploadPreviewUrl(null)
    setMode('edit')
    setPrompt(image.prompt)
    setSelected(null)
    setSelectedUrl(null)
    setError('')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function handleCancelEditMode() {
    setMode('generate')
    setEditSource(null)
    if (editUploadPreviewUrl) URL.revokeObjectURL(editUploadPreviewUrl)
    setEditUploadFile(null)
    setEditUploadPreviewUrl(null)
    setError('')
  }

  function handleEditUploadChange(e: React.ChangeEvent<HTMLInputElement>) {
    const inputEl = e.currentTarget
    const file = inputEl.files?.[0]
    inputEl.value = ''
    if (!file) return

    if (!file.type.startsWith('image/')) {
      setError('Please upload an image file to edit.')
      return
    }

    if (file.size > 10 * 1024 * 1024) {
      setError('Edit source image must be 10MB or smaller.')
      return
    }

    if (editUploadPreviewUrl) URL.revokeObjectURL(editUploadPreviewUrl)
    setEditUploadFile(file)
    setEditUploadPreviewUrl(URL.createObjectURL(file))
    setEditSource(null)
    setMode('edit')
    setError('')
  }

  function handleMemeInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const inputEl = e.currentTarget
    const file = inputEl.files?.[0]
    inputEl.value = ''
    if (!file) return
    setMemeFromFile(file)
  }

  function handleMemePaste(e: React.ClipboardEvent<HTMLDivElement>) {
    const item = Array.from(e.clipboardData.items).find((entry) => entry.type.startsWith('image/'))
    const file = item?.getAsFile()
    if (!file) return
    e.preventDefault()
    setMemeFromFile(file)
  }

  function handleVideoSourceUploadChange(e: React.ChangeEvent<HTMLInputElement>) {
    const inputEl = e.currentTarget
    const file = inputEl.files?.[0]
    inputEl.value = ''
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setError('Video source must be an image file.')
      return
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('Video source image must be 10MB or smaller.')
      return
    }
    setError('')
    setVideoSourceMode('upload')
    setVideoSourceStoragePath('')
    setVideoSourceUploadFile(file)
    setVideoSourceUploadPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return URL.createObjectURL(file)
    })
  }

  useEffect(() => {
    return () => {
      if (editUploadPreviewUrl) URL.revokeObjectURL(editUploadPreviewUrl)
      if (memePreviewUrl) URL.revokeObjectURL(memePreviewUrl)
    }
  }, [editUploadPreviewUrl, memePreviewUrl])

  useEffect(() => {
    if (!selected) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        void navigateSelected(-1)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        void navigateSelected(1)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selected, selectedCollection, imageUrls])

  return (
    <div className={styles.container}>
      <h1 className={styles.title}>Media Center</h1>
      <p className={styles.subtitle}>AI images, memes, and human chat visuals in one place.</p>

      <div className={styles.sectionTabs}>
        <button
          type="button"
          className={`${styles.sectionTab} ${tab === 'generated' ? styles.sectionTabActive : ''}`}
          onClick={() => setTab('generated')}
        >
          AI Images
        </button>
        <button
          type="button"
          className={`${styles.sectionTab} ${tab === 'videos' ? styles.sectionTabActive : ''}`}
          onClick={() => setTab('videos')}
        >
          Videos
        </button>
        <button
          type="button"
          className={`${styles.sectionTab} ${tab === 'memes' ? styles.sectionTabActive : ''}`}
          onClick={() => setTab('memes')}
        >
          Memes
        </button>
        <button
          type="button"
          className={`${styles.sectionTab} ${tab === 'human-chat' ? styles.sectionTabActive : ''}`}
          onClick={() => setTab('human-chat')}
        >
          Human Chat
        </button>
      </div>

      {tab === 'generated' ? (
        <>
          <form onSubmit={handleGenerate} className={styles.form}>
            <div className={styles.modeTabs}>
              <button
                type="button"
                className={`${styles.modeTab} ${mode === 'generate' ? styles.modeTabActive : ''}`}
                onClick={() => setMode('generate')}
                disabled={generating}
              >
                Generate
              </button>
              <button
                type="button"
                className={`${styles.modeTab} ${mode === 'edit' ? styles.modeTabActive : ''}`}
                onClick={() => {
                  if (isVideoModelSelected) {
                    setError('Video generation only supports Generate mode.')
                    return
                  }
                  setMode('edit')
                  if (!isOpenAiImageModel(imageModel)) setImageModel('gpt-image-2')
                }}
                disabled={generating}
              >
                Edit Existing
              </button>
            </div>

            <div className={styles.formMeta}>
              <span className={styles.modelBadge}>Model</span>
              <select
                className={styles.sizeSelect}
                value={imageModel}
                onChange={(e) => setImageModel(e.target.value as typeof imageModel)}
                disabled={generating}
                aria-label="Image model"
              >
                <option value="gpt-image-2">GPT Image 2 (Default)</option>
                <option value="gpt-image-1.5">GPT Image 1.5 (Quality)</option>
                <option value="grok-imagine-image">Grok Imagine (Fast)</option>
                <option value="grok-imagine-image-pro">Grok Imagine Pro (Higher Quality)</option>
                <option value="grok-imagine-video">Grok Imagine Video</option>
              </select>
              {mode === 'edit' && (
                <span className={styles.editHint}>
                  {editSource
                    ? `Editing: ${editSource.prompt}`
                    : editUploadFile
                      ? `Editing uploaded image: ${editUploadFile.name}`
                      : 'Pick an image from the gallery or upload one to edit. (Edit mode uses GPT Image)'}
                </span>
              )}
            </div>

            {isVideoModelSelected && (
              <div className={styles.formMeta}>
                <span className={styles.modelBadge}>Video</span>
                <select
                  className={styles.sizeSelect}
                  value={videoDuration}
                  onChange={(e) => setVideoDuration(Number.parseInt(e.target.value, 10) as typeof videoDuration)}
                  disabled={generating}
                  aria-label="Video duration"
                >
                  <option value={5}>5s</option>
                  <option value={8}>8s</option>
                  <option value={10}>10s</option>
                  <option value={15}>15s</option>
                </select>
                <select
                  className={styles.sizeSelect}
                  value={videoResolution}
                  onChange={(e) => setVideoResolution(e.target.value as typeof videoResolution)}
                  disabled={generating}
                  aria-label="Video resolution"
                >
                  <option value="480p">480p</option>
                  <option value="720p">720p</option>
                </select>
              </div>
            )}

            {mode === 'edit' && !isVideoModelSelected && (
              <div className={styles.editToolsRow}>
                <button
                  type="button"
                  className={styles.uploadEditBtn}
                  onClick={() => editUploadInputRef.current?.click()}
                  disabled={generating}
                >
                  Upload image to edit
                </button>
                <input
                  ref={editUploadInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className={styles.hiddenFileInput}
                  onChange={handleEditUploadChange}
                  disabled={generating}
                />
              </div>
            )}

            {mode === 'edit' && !isVideoModelSelected && (editSource || editUploadFile) && (
              <div className={styles.editSourceCard}>
                <div className={styles.editSourceThumb}>
                  {editUploadPreviewUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={editUploadPreviewUrl}
                      alt="Uploaded edit source"
                      className={styles.editSourceThumbImage}
                      loading="lazy"
                      decoding="async"
                    />
                  ) : editSource && imageUrls[editSource.id] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={imageUrls[editSource.id]}
                      alt={editSource.prompt}
                      className={styles.editSourceThumbImage}
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <span>🎨</span>
                  )}
                </div>
                <div className={styles.editSourceInfo}>
                  <span className={styles.editSourceLabel}>Source image</span>
                  <span className={styles.editSourcePrompt}>{editUploadFile ? editUploadFile.name : editSource?.prompt}</span>
                </div>
                <button
                  type="button"
                  className={styles.clearEditBtn}
                  onClick={handleCancelEditMode}
                  disabled={generating}
                >
                  Clear
                </button>
              </div>
            )}

            <div className={styles.inputRow}>
              <input
                type="text"
                className={styles.promptInput}
                placeholder={
                  mode === 'edit'
                    ? 'Describe how to edit the selected image...'
                    : 'Describe the image you want to create...'
                }
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                disabled={generating}
              />
              <select
                className={styles.sizeSelect}
                value={size}
                onChange={(e) => setSize(e.target.value as typeof size)}
                disabled={generating}
              >
                <option value="1024x1024">Square</option>
                <option value="1024x1536">Portrait</option>
                <option value="1536x1024">Landscape</option>
              </select>
              <button type="submit" className={styles.generateButton} disabled={!prompt.trim() || generating}>
                {generating ? (mode === 'edit' ? 'Editing...' : 'Generating...') : mode === 'edit' ? 'Apply Edit' : 'Generate'}
              </button>
            </div>
          </form>

          {generatedImagesOnly.length === 0 ? (
            <div className={styles.empty}>
              <span className={styles.emptyIcon}>🎨</span>
              <p>No images generated yet. Try creating one above!</p>
            </div>
          ) : (
            <div className={styles.gallery}>
              {generatedImagesOnly.map((image) => (
                <div
                  key={image.id}
                  className={styles.card}
                  onClick={() => handleViewImage('generated', image.id, image.storage_path)}
                >
                  {imageUrls[image.id] ? (
                    isGeneratedVideo(image) ? (
                      <video
                        src={imageUrls[image.id]}
                        className={styles.thumbnail}
                        muted
                        playsInline
                        preload="metadata"
                      />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={imageUrls[image.id]}
                        alt={image.prompt}
                        className={styles.thumbnail}
                        loading="lazy"
                        decoding="async"
                      />
                    )
                  ) : (
                    <div className={styles.placeholder}>🎨</div>
                  )}
                  <p className={styles.cardPrompt}>{image.prompt}</p>
                  <p className={styles.cardMeta}>By {ownerNames[image.owner_id] ?? 'Unknown'}</p>
                </div>
              ))}
            </div>
          )}
        </>
      ) : tab === 'videos' ? (
        <>
          <form onSubmit={handleGenerate} className={styles.form}>
            <div className={styles.formMeta}>
              <span className={styles.modelBadge}>Video Model</span>
              <select
                className={styles.sizeSelect}
                value={imageModel}
                onChange={(e) => setImageModel(e.target.value as typeof imageModel)}
                disabled={generating}
                aria-label="Video model"
              >
                <option value="grok-imagine-video">Grok Imagine Video</option>
              </select>
              <span className={styles.editHint}>Generate videos directly in this tab.</span>
            </div>

            <div className={styles.formMeta}>
              <span className={styles.modelBadge}>Video</span>
              <select
                className={styles.sizeSelect}
                value={videoDuration}
                onChange={(e) => setVideoDuration(Number.parseInt(e.target.value, 10) as typeof videoDuration)}
                disabled={generating}
                aria-label="Video duration"
              >
                <option value={5}>5s</option>
                <option value={8}>8s</option>
                <option value={10}>10s</option>
                <option value={15}>15s</option>
              </select>
              <select
                className={styles.sizeSelect}
                value={videoResolution}
                onChange={(e) => setVideoResolution(e.target.value as typeof videoResolution)}
                disabled={generating}
                aria-label="Video resolution"
              >
                <option value="480p">480p</option>
                <option value="720p">720p</option>
              </select>
            </div>

            <div className={styles.formMeta}>
              <span className={styles.modelBadge}>Start Frame</span>
              <select
                className={styles.sizeSelect}
                value={videoSourceMode}
                onChange={(e) => {
                  const mode = e.target.value as typeof videoSourceMode
                  setVideoSourceMode(mode)
                  if (mode !== 'upload') {
                    setVideoSourceUploadFile(null)
                    setVideoSourceUploadPreviewUrl((prev) => {
                      if (prev) URL.revokeObjectURL(prev)
                      return null
                    })
                  }
                  if (mode !== 'library') setVideoSourceStoragePath('')
                }}
                disabled={generating}
                aria-label="Video source mode"
              >
                <option value="none">No starting image</option>
                <option value="upload">Upload from computer</option>
                <option value="library">Pick from Media library</option>
              </select>
              <span className={styles.editHint}>Optional: anchor motion from an existing image.</span>
            </div>

            {videoSourceMode === 'upload' && (
              <>
                <div className={styles.editToolsRow}>
                  <button
                    type="button"
                    className={styles.uploadEditBtn}
                    onClick={() => videoSourceUploadInputRef.current?.click()}
                    disabled={generating}
                  >
                    Choose starting image
                  </button>
                  <input
                    ref={videoSourceUploadInputRef}
                    type="file"
                    accept="image/*"
                    className={styles.hiddenFileInput}
                    onChange={handleVideoSourceUploadChange}
                    disabled={generating}
                  />
                </div>
                {videoSourceUploadPreviewUrl && (
                  <div className={styles.editSourceCard}>
                    <div className={styles.editSourceThumb}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={videoSourceUploadPreviewUrl}
                        alt="Video source upload preview"
                        className={styles.editSourceThumbImage}
                        loading="lazy"
                        decoding="async"
                      />
                    </div>
                    <div className={styles.editSourceInfo}>
                      <span className={styles.editSourceLabel}>Uploaded start image</span>
                      <span className={styles.editSourcePrompt}>{videoSourceUploadFile?.name}</span>
                    </div>
                  </div>
                )}
              </>
            )}

            {videoSourceMode === 'library' && (
              <>
                <div className={styles.formMeta}>
                  <span className={styles.modelBadge}>Library</span>
                  <span className={styles.editHint}>
                    Pick an image below to use as the starting frame.
                  </span>
                </div>
                <div className={styles.sourcePickerGrid} role="listbox" aria-label="Video source image picker">
                  {videoSourceOptions.map((item) => {
                    const selected = item.storagePath === videoSourceStoragePath
                    const thumbUrl = imageUrls[item.thumbId]
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`${styles.sourcePickerCard} ${selected ? styles.sourcePickerActive : ''}`}
                        onClick={() => {
                          setVideoSourceStoragePath(item.storagePath)
                          setVideoSourceUploadFile(null)
                          setVideoSourceUploadPreviewUrl((prev) => {
                            if (prev) URL.revokeObjectURL(prev)
                            return null
                          })
                        }}
                        disabled={generating}
                        role="option"
                        aria-selected={selected}
                        title={item.label}
                      >
                        {thumbUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={thumbUrl} alt={item.label} className={styles.sourcePickerThumb} loading="lazy" decoding="async" />
                        ) : (
                          <div className={styles.sourcePickerPlaceholder}>🖼️</div>
                        )}
                        <span className={styles.sourcePickerLabel}>{item.label}</span>
                      </button>
                    )
                  })}
                </div>
                {selectedVideoSourceOption && (
                  <div className={styles.editSourceCard}>
                    <div className={styles.editSourceThumb}>
                      {selectedVideoSourcePreviewUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={selectedVideoSourcePreviewUrl}
                          alt="Selected library image"
                          className={styles.editSourceThumbImage}
                          loading="lazy"
                          decoding="async"
                        />
                      ) : (
                        <span>🖼️</span>
                      )}
                    </div>
                    <div className={styles.editSourceInfo}>
                      <span className={styles.editSourceLabel}>Selected start image</span>
                      <span className={styles.editSourcePrompt}>{selectedVideoSourceOption.label}</span>
                    </div>
                  </div>
                )}
              </>
            )}

            <div className={styles.inputRow}>
              <input
                type="text"
                className={styles.promptInput}
                placeholder="Describe the video you want to generate..."
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                disabled={generating}
              />
              <select
                className={styles.sizeSelect}
                value={size}
                onChange={(e) => setSize(e.target.value as typeof size)}
                disabled={generating}
              >
                <option value="1024x1024">Square</option>
                <option value="1024x1536">Portrait</option>
                <option value="1536x1024">Landscape</option>
              </select>
              <button type="submit" className={styles.generateButton} disabled={!prompt.trim() || generating}>
                {generating ? 'Generating...' : 'Generate Video'}
              </button>
            </div>
          </form>

          {generatedVideosOnly.length === 0 ? (
            <div className={styles.empty}>
              <span className={styles.emptyIcon}>🎬</span>
              <p>No videos generated yet. Use the controls above to create one.</p>
            </div>
          ) : (
            <div className={styles.gallery}>
              {generatedVideosOnly.map((video) => (
                <div
                  key={video.id}
                  className={styles.card}
                  onClick={() => handleViewImage('videos', video.id, video.storage_path)}
                >
                  {imageUrls[video.id] ? (
                    <video src={imageUrls[video.id]} className={styles.thumbnail} muted playsInline preload="metadata" />
                  ) : (
                    <div className={styles.placeholder}>🎬</div>
                  )}
                  <p className={styles.cardPrompt}>{video.prompt}</p>
                  <p className={styles.cardMeta}>By {ownerNames[video.owner_id] ?? 'Unknown'}</p>
                </div>
              ))}
            </div>
          )}
        </>
      ) : tab === 'memes' ? (
        <>
          <div className={styles.memeComposer} onPaste={handleMemePaste}>
            <div className={styles.memeComposerHeader}>
              <h2 className={styles.memeTitle}>Upload Meme</h2>
              <p className={styles.memeHint}>Paste an image or upload one from your device. PNG, JPG, WEBP, GIF and other image formats are supported.</p>
            </div>

            <div className={styles.memeUploadRow}>
              <button
                type="button"
                className={styles.uploadEditBtn}
                onClick={() => memeFileInputRef.current?.click()}
                disabled={memeUploading}
              >
                Choose image
              </button>
              <input
                ref={memeFileInputRef}
                type="file"
                accept="image/*"
                className={styles.hiddenFileInput}
                onChange={handleMemeInputChange}
                disabled={memeUploading}
              />
              <span className={styles.memeHint}>{memeFile ? memeFile.name : 'Tip: click here and paste (Ctrl/Cmd+V) to add quickly.'}</span>
            </div>

            <textarea
              className={styles.memeNoteInput}
              value={memeNote}
              onChange={(e) => setMemeNote(e.target.value)}
              placeholder="Add a note (optional)"
              maxLength={500}
              disabled={memeUploading}
            />

            {memePreviewUrl && (
              <div className={styles.memePreviewCard}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={memePreviewUrl} alt="Meme preview" className={styles.memePreviewImage} />
              </div>
            )}

            <div className={styles.memeActionRow}>
              <button
                type="button"
                className={styles.generateButton}
                disabled={!memeFile || memeUploading}
                onClick={() => void uploadMeme()}
              >
                {memeUploading ? 'Uploading...' : 'Upload Meme'}
              </button>
              {(memeFile || memeNote) && (
                <button type="button" className={styles.clearEditBtn} onClick={clearMemeComposer} disabled={memeUploading}>
                  Clear
                </button>
              )}
            </div>
          </div>

          {memes.length === 0 ? (
            <div className={styles.empty}>
              <span className={styles.emptyIcon}>🖼️</span>
              <p>No memes uploaded yet.</p>
            </div>
          ) : (
            <div className={styles.gallery}>
              {memes.map((meme) => (
                <div key={meme.id} className={styles.card} onClick={() => handleViewImage('memes', meme.id, meme.storage_path)}>
                  {imageUrls[meme.id] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={imageUrls[meme.id]}
                      alt={meme.note || 'Uploaded meme'}
                      className={styles.thumbnail}
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <div className={styles.placeholder}>🖼️</div>
                  )}
                  <p className={styles.cardPrompt}>{meme.note || meme.original_filename || 'Untitled meme'}</p>
                  <p className={styles.cardMeta}>
                    By {ownerNames[meme.owner_id] ?? 'Unknown'} ·{' '}
                    {new Date(meme.created_at).toLocaleString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                    })}
                  </p>
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          {humanChatImages.length === 0 ? (
            <div className={styles.empty}>
              <span className={styles.emptyIcon}>🗨️</span>
              <p>No human chat images yet.</p>
            </div>
          ) : (
            <div className={styles.gallery}>
              {humanChatImages.map((image) => (
                <div key={image.id} className={styles.card} onClick={() => handleViewImage('human-chat', image.id, image.image_storage_path)}>
                  {imageUrls[image.id] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={imageUrls[image.id]}
                      alt={image.content || `Image in ${image.channel_name}`}
                      className={styles.thumbnail}
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <div className={styles.placeholder}>🗨️</div>
                  )}
                  <p className={styles.cardPrompt}>{image.content || `Image posted in #${image.channel_name}`}</p>
                  <p className={styles.cardMeta}>
                    By {image.author_id ? ownerNames[image.author_id] ?? 'Unknown' : 'Unknown'} · #{image.channel_name}
                  </p>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {error && <p className={styles.error}>{error}</p>}

      {selected && (selectedGenerated || selectedMeme || selectedHumanChatImage) && (
        <div className={styles.overlay} onClick={() => setSelected(null)}>
          <div className={styles.lightbox} onClick={(e) => e.stopPropagation()}>
            <div className={styles.lightboxHeader}>
              <p className={styles.lightboxPrompt}>
                {selectedGenerated?.prompt || selectedMeme?.note || selectedMeme?.original_filename || selectedHumanChatImage?.content || `Image from #${selectedHumanChatImage?.channel_name ?? 'channel'}`}
              </p>
              <div className={styles.lightboxActions}>
                {selectedGenerated && (
                  <button
                    type="button"
                    className={styles.copyBtn}
                    onClick={() => {
                      void navigator.clipboard.writeText(selectedGenerated.prompt).catch(() => {})
                    }}
                  >
                    Copy Prompt
                  </button>
                )}
                {selectedMeme && (
                  <button
                    type="button"
                    className={styles.copyBtn}
                    onClick={() => {
                      const text = selectedMeme.note || selectedMeme.original_filename || ''
                      if (!text) return
                      void navigator.clipboard.writeText(text).catch(() => {})
                    }}
                  >
                    Copy Note
                  </button>
                )}
                {selectedHumanChatImage && (
                  <button
                    type="button"
                    className={styles.copyBtn}
                    onClick={() => {
                      const text = selectedHumanChatImage.content || `Image from #${selectedHumanChatImage.channel_name}`
                      void navigator.clipboard.writeText(text).catch(() => {})
                    }}
                  >
                    Copy Caption
                  </button>
                )}
                {selectedUrl && (
                  <a
                    href={selectedUrl}
                    download
                    target="_blank"
                    rel="noopener noreferrer"
                    className={styles.downloadBtn}
                  >
                    Download
                  </a>
                )}
                {selectedGenerated && selectedGenerated.owner_id === profile.userId && (
                  <button className={styles.deleteBtn} onClick={() => void handleDeleteGenerated(selectedGenerated)}>
                    Delete
                  </button>
                )}
                {selectedMeme && selectedMeme.owner_id === profile.userId && (
                  <button className={styles.deleteBtn} onClick={() => void handleDeleteMeme(selectedMeme)}>
                    Delete
                  </button>
                )}
                {selectedGenerated && !isGeneratedVideo(selectedGenerated) && (
                  <button className={styles.editBtn} onClick={() => handleStartEdit(selectedGenerated)}>
                    Edit this image
                  </button>
                )}
                {selectedHumanChatImage && (
                  <a
                    href={`/channels/${selectedHumanChatImage.channel_id}?m=${selectedHumanChatImage.id}`}
                    className={styles.editBtn}
                  >
                    Open Message
                  </a>
                )}
                <button className={styles.closeBtn} onClick={() => setSelected(null)}>
                  &times;
                </button>
              </div>
            </div>
            <div
              className={styles.lightboxImageWrap}
              onTouchStart={(e) => {
                lightboxTouchStartXRef.current = e.changedTouches[0]?.clientX ?? null
              }}
              onTouchEnd={(e) => {
                const startX = lightboxTouchStartXRef.current
                const endX = e.changedTouches[0]?.clientX ?? null
                lightboxTouchStartXRef.current = null
                if (startX == null || endX == null) return
                const dx = endX - startX
                if (Math.abs(dx) < 40) return
                void navigateSelected(dx < 0 ? 1 : -1)
              }}
            >
              {selectedCollection.length > 1 && (
                <>
                  <button
                    type="button"
                    className={`${styles.lightboxNavBtn} ${styles.lightboxNavPrev}`}
                    onClick={() => void navigateSelected(-1)}
                    aria-label="Previous image"
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    className={`${styles.lightboxNavBtn} ${styles.lightboxNavNext}`}
                    onClick={() => void navigateSelected(1)}
                    aria-label="Next image"
                  >
                    ›
                  </button>
                </>
              )}
              {selectedUrl ? (
                selectedGenerated && isGeneratedVideo(selectedGenerated) ? (
                  <video src={selectedUrl} className={styles.lightboxImage} controls playsInline preload="metadata" />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={selectedUrl}
                    alt={selectedGenerated?.prompt || selectedMeme?.note || selectedMeme?.original_filename || selectedHumanChatImage?.content || 'Image'}
                    className={styles.lightboxImage}
                  />
                )
              ) : (
                <p className={styles.loading}>Loading...</p>
              )}
            </div>
            <div className={styles.lightboxMeta}>
              {selectedGenerated && <span>{selectedGenerated.model}</span>}
              {selectedMeme && <span>Meme Upload</span>}
              {selectedHumanChatImage && <span>Human Chat #{selectedHumanChatImage.channel_name}</span>}
              <span>
                By{' '}
                {ownerNames[
                  (selectedGenerated?.owner_id || selectedMeme?.owner_id || selectedHumanChatImage?.author_id || '') as string
                ] ?? 'Unknown'}
              </span>
              <span>
                {new Date(selectedGenerated?.created_at || selectedMeme?.created_at || selectedHumanChatImage?.created_at || '').toLocaleDateString('en-AU', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                })}
              </span>
              {selectedCollection.length > 1 && (
                <span>
                  {selectedCollection.findIndex((img) => img.id === selected.id) + 1} / {selectedCollection.length}
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
