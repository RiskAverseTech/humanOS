export type OptimizeImageOptions = {
  maxWidth: number
  maxHeight: number
  quality?: number
}

/**
 * Compresses/resizes common photo uploads in-browser before sending to Storage.
 * Keeps GIF/SVG untouched to preserve animation/vector behavior.
 */
export async function optimizeImageUpload(file: File, options: OptimizeImageOptions): Promise<File> {
  if (!file.type.startsWith('image/')) return file
  if (file.type === 'image/gif' || file.type === 'image/svg+xml') return file

  const img = await loadImage(file)
  const { width, height } = fitWithin(img.naturalWidth, img.naturalHeight, options.maxWidth, options.maxHeight)

  // Skip work if the file is already small-ish and dimensions don't need resizing.
  if (width === img.naturalWidth && height === img.naturalHeight && file.size < 900 * 1024) {
    return file
  }

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return file
  ctx.drawImage(img, 0, 0, width, height)

  const preferredType = file.type === 'image/png' ? 'image/webp' : file.type
  const quality = options.quality ?? 0.82
  const blob =
    (await canvasToBlob(canvas, preferredType, quality)) ??
    (preferredType !== 'image/jpeg' ? await canvasToBlob(canvas, 'image/jpeg', quality) : null)

  if (!blob) return file
  if (blob.size >= file.size) return file

  const nextExt = mimeToExt(blob.type) ?? file.name.split('.').pop() ?? 'jpg'
  const baseName = file.name.replace(/\.[^.]+$/, '')
  return new File([blob], `${baseName}.${nextExt}`, {
    type: blob.type,
    lastModified: Date.now(),
  })
}

function fitWithin(width: number, height: number, maxWidth: number, maxHeight: number) {
  const ratio = Math.min(1, maxWidth / width, maxHeight / height)
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality)
  })
}

function loadImage(file: File) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Could not read image'))
    }
    img.src = url
  })
}

function mimeToExt(mime: string): string | null {
  switch (mime) {
    case 'image/jpeg':
      return 'jpg'
    case 'image/png':
      return 'png'
    case 'image/webp':
      return 'webp'
    default:
      return null
  }
}

