'use client'

export interface PreparedImage {
  blob: Blob
  url: string
  width: number
  height: number
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Could not load the image'))
    img.src = src
  })
}

function canvasToJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode the image'))), 'image/jpeg', 0.85)
  )
}

/** Draws a source onto a canvas no wider/taller than maxSide and returns it as JPEG. */
async function drawScaled(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  maxSide: number
): Promise<PreparedImage> {
  const scale = Math.min(1, maxSide / Math.max(srcWidth, srcHeight))
  const width = Math.round(srcWidth * scale)
  const height = Math.round(srcHeight * scale)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d')!.drawImage(source, 0, 0, width, height)
  const blob = await canvasToJpeg(canvas)
  return { blob, url: URL.createObjectURL(blob), width, height }
}

/** Downsizes an uploaded file or sample URL to max 1600 px JPEG (keeps uploads under Vercel's body limit). */
export async function prepareImage(source: Blob | string, maxSide = 1600): Promise<PreparedImage> {
  const src = typeof source === 'string' ? source : URL.createObjectURL(source)
  try {
    const img = await loadImage(src)
    return await drawScaled(img, img.naturalWidth, img.naturalHeight, maxSide)
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(src)
  }
}

/** Captures the current frame of a playing video. */
export async function captureVideoFrame(video: HTMLVideoElement, maxSide = 1600): Promise<PreparedImage> {
  if (!video.videoWidth) throw new Error('The camera has no picture yet')
  return drawScaled(video, video.videoWidth, video.videoHeight, maxSide)
}
