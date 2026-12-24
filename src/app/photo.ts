import { createReader } from 'exifreader/core'
import { heic, jpeg } from 'exifreader/formats'
import { gps } from 'exifreader/groups'
import { DateTimeOriginal, Make, Model, OffsetTimeOriginal } from 'exifreader/tags/exif'
import type { PhotoDetails } from '../shared/api'

const reader = createReader({
  formats: [jpeg, heic],
  groups: [gps],
  tags: [DateTimeOriginal, OffsetTimeOriginal, Make, Model],
})

const NO_DETAILS: PhotoDetails = { takenAt: null, latitude: null, longitude: null, camera: null }

/** Phones write the details near the start of a photo, so the whole photo is never loaded for them. */
const FIRST_READ = 256 * 1024
const SECOND_READ = 1024 * 1024

async function readTags(file: Blob) {
  const read = (length: number) => reader.load(file.slice(0, length), { includeOffsets: true })
  const tags = await read(FIRST_READ)
  if (tags.metadataRange?.complete || file.size <= FIRST_READ) return tags
  return read(Math.max(tags.metadataRange?.end ?? 0, SECOND_READ))
}

function text(tag: { description: string } | undefined): string {
  const value = tag?.description.trim() ?? ''
  return value === '<faulty value>' ? '' : value
}

function takenAtFrom(date: string, offset: string): string | null {
  const match = /^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)/.exec(date)
  if (!match || match[1] === '0000') return null
  const [, year, month, day, time] = match
  return `${year}-${month}-${day}T${time}${/^[+-]\d\d:\d\d$/.test(offset) ? offset : ''}`
}

function cameraFrom(make: string, model: string): string | null {
  const name = model.toLowerCase().startsWith(make.toLowerCase()) ? model : `${make} ${model}`
  return name.trim() || null
}

/** Reads the date, location and camera of a photo. The file itself is never changed. */
export async function readPhotoDetails(file: File): Promise<PhotoDetails> {
  if (!/^image\/(jpeg|heic|heif)$/.test(file.type) && !/\.(jpe?g|hei[cf])$/i.test(file.name)) return NO_DETAILS
  try {
    const { exif, gps: position } = await readTags(file)
    const latitude = position?.Latitude ?? null
    const longitude = position?.Longitude ?? null
    // Some phones write 0, 0 instead of leaving an unknown location out.
    const hasLocation = Number.isFinite(latitude) && Number.isFinite(longitude) && Boolean(latitude || longitude)
    return {
      takenAt: takenAtFrom(text(exif?.DateTimeOriginal), text(exif?.OffsetTimeOriginal)),
      latitude: hasLocation ? latitude : null,
      longitude: hasLocation ? longitude : null,
      camera: cameraFrom(text(exif?.Make), text(exif?.Model)),
    }
  } catch {
    return NO_DETAILS
  }
}

const EDGE = 64 * 1024

/** Recognises a file without reading all of it, so that it is not sent twice and can be continued. */
export async function fingerprint(file: Blob): Promise<string> {
  const edges = new Blob([`${file.size}:`, file.slice(0, EDGE), file.slice(Math.max(EDGE, file.size - EDGE))])
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await edges.arrayBuffer()))
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')
}
