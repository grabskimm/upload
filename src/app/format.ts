import { MAX_PREVIEW_INPUT, type SentFile } from '../shared/api'

const number = new Intl.NumberFormat('en')
const oneDecimal = new Intl.NumberFormat('en', { maximumFractionDigits: 1 })

export const count = (value: number, noun: string) => `${number.format(value)} ${noun}${value === 1 ? '' : 's'}`

export function fileSize(bytes: number): string {
  if (bytes < 1000) return count(bytes, 'byte')
  for (const [unit, size] of [
    ['GB', 1024 ** 3],
    ['MB', 1024 ** 2],
  ] as const) {
    if (bytes >= size) return `${oneDecimal.format(bytes / size)} ${unit}`
  }
  return `${number.format(Math.ceil(bytes / 1024))} KB`
}

const dateAndTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export const sentTime = (time: number) => dateAndTime.format(time)

/** Shows the clock time where the photo was taken, not the time where it is viewed. */
export const takenTime = (takenAt: string) => dateAndTime.format(new Date(takenAt.slice(0, 19)))

/** The length of a video, such as 0:42 or 1:05:09. */
export function clock(seconds: number): string {
  const twoDigits = (value: number) => String(value).padStart(2, '0')
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  const start = hours > 0 ? `${hours}:${twoDigits(minutes)}` : minutes
  return `${start}:${twoDigits(seconds % 60)}`
}

/** The short label on a tile, such as PDF. */
export function extension(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 && name.length - dot <= 6 ? name.slice(dot + 1).toUpperCase() : 'FILE'
}

export type Kind = 'photo' | 'video' | 'audio' | 'pdf' | 'other'

export function kindOf({ type }: Pick<SentFile, 'type'>): Kind {
  if (type === 'image/svg+xml') return 'other'
  if (type.startsWith('image/')) return 'photo'
  if (type.startsWith('video/')) return 'video'
  if (type.startsWith('audio/')) return 'audio'
  return type === 'application/pdf' ? 'pdf' : 'other'
}

/** The server makes previews of photos. A video has one if its sender's browser could make it. */
export const mayHavePreview = (file: SentFile) =>
  kindOf(file) === 'photo' ? file.size <= MAX_PREVIEW_INPUT : file.duration !== null

export const previewAddress = ({ id }: SentFile) => `/api/files/${id}/preview`
