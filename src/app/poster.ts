import type { Poster } from './transport'

const MAX_SIDE = 480
const GIVE_UP_AFTER_MS = 4000

function until(target: HTMLVideoElement, event: string): Promise<void> {
  return new Promise((resolve, reject) => {
    target.addEventListener(event, () => resolve(), { once: true })
    target.addEventListener('error', () => reject(new Error('This video can’t be played here.')), { once: true })
  })
}

async function capture(video: HTMLVideoElement): Promise<Poster | null> {
  // The listeners come first, because the events can arrive as soon as there is an address.
  const hasDetails = until(video, 'loadedmetadata')
  video.load()
  await hasDetails

  const { duration, videoWidth, videoHeight } = video
  if (!Number.isFinite(duration) || !videoWidth) return null

  // iPhones only load a picture after a jump. The very first frame is often black.
  const hasJumped = until(video, 'seeked')
  video.currentTime = Math.min(1, duration / 2)
  await hasJumped

  const scale = Math.min(1, MAX_SIDE / Math.max(videoWidth, videoHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(videoWidth * scale))
  canvas.height = Math.max(1, Math.round(videoHeight * scale))
  canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
  const image = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8))
  return image && { image, duration: Math.round(duration) }
}

/**
 * Takes a still picture from a video, to show in the list. The phone that recorded a video can always
 * read it, while the server and other browsers often can't. Resolves to null when there is no picture.
 */
export async function makePoster(file: File): Promise<Poster | null> {
  if (!file.type.startsWith('video/')) return null

  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  const address = URL.createObjectURL(file)
  video.src = address

  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), GIVE_UP_AFTER_MS)
  })
  try {
    return await Promise.race([capture(video), timeout])
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(address)
  }
}
