const MAX_NAME_CHARACTERS = 120

/** Path separators, control characters, invisible text-direction characters, and characters Windows refuses. */
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff\ufffd/\\:*?"<>|]+/g

const limitCharacters = (text: string, max: number) => [...text].slice(0, max).join('')

/** Keeps the name readable in the R2 browser, and keeps its extension when it has to be cut. */
export function safeFileName(name: string): string {
  const cleaned = name
    .toWellFormed()
    .normalize('NFC')
    .replace(UNSAFE, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
  if (!cleaned) return 'file'

  const dot = cleaned.lastIndexOf('.')
  const extension = dot > 0 && cleaned.length - dot <= 12 ? cleaned.slice(dot) : ''
  const stem = extension ? cleaned.slice(0, dot) : cleaned
  return limitCharacters(stem, MAX_NAME_CHARACTERS - extension.length) + extension
}

/** The email, made safe for a folder name. Everyday addresses come through unchanged. */
export function folderFor(email: string): string {
  return email.toLowerCase().replace(/[^a-z0-9@._+-]/g, '_')
}

export function objectKey(folder: string, id: string, name: string, now: Date): string {
  return `${folder}/${now.toISOString().slice(0, 10)}/${id.slice(0, 8)}-${safeFileName(name)}`
}

export const previewKey = (id: string) => `_previews/${id}.webp`

const TYPES_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  heic: 'image/heic',
  heif: 'image/heif',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  dng: 'image/x-adobe-dng',
  mp4: 'video/mp4',
  m4v: 'video/x-m4v',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
  pdf: 'application/pdf',
  zip: 'application/zip',
}

/** Browsers leave the type empty for files they don't know, such as HEIC photos on Windows. */
export function contentTypeFor(name: string, type: string): string {
  const given = type.toLowerCase().split(';')[0]!.trim()
  if (/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(given) && given !== 'application/octet-stream') {
    return given
  }
  const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  return TYPES_BY_EXTENSION[extension] ?? 'application/octet-stream'
}
