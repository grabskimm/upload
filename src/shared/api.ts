/** Files up to this size go in one request. Larger files go in parts of exactly this size. */
export const PART_SIZE = 8 * 1024 * 1024

/** The largest image Cloudflare Images accepts from a Worker. Larger photos have no preview. */
export const MAX_PREVIEW_INPUT = 20 * 1000 * 1000

/** The largest still picture of a video that the browser may send. */
export const MAX_POSTER_BYTES = 500_000

export const partCount = (size: number) => Math.max(1, Math.ceil(size / PART_SIZE))

export const partLength = (size: number, part: number) =>
  Math.min(PART_SIZE, size - (part - 1) * PART_SIZE)

/** Values the Worker writes into the upload page. */
export interface PageConfig {
  ownerName: string
  email: string
  isAdmin: boolean
  maxFilesPerBatch: number
  maxFileBytes: number
}

export interface PhotoDetails {
  /** Local time where the photo was taken, with a UTC offset only if the photo has one. */
  takenAt: string | null
  latitude: number | null
  longitude: number | null
  camera: string | null
}

export interface ManifestEntry extends PhotoDetails {
  name: string
  size: number
  type: string
  lastModified: number | null
  fingerprint: string
  /** The sender's folder for this file, or empty for none. */
  folder: string
  /** Send the file even if the same one was already sent. */
  force?: boolean
}

export interface BatchEntry {
  id: string
  status: 'ready' | 'already-sent'
  /** Parts that are already stored from an earlier, interrupted upload. */
  storedParts: number[]
}

export interface BatchResponse {
  files: BatchEntry[]
}

export interface SentFile extends PhotoDetails {
  id: string
  name: string
  size: number
  type: string
  sentAt: number
  /** Whole seconds, for videos that have a still picture. */
  duration: number | null
}

export interface Folder {
  name: string
  count: number
}

/** The files directly in one folder, or the files without a folder. */
export interface FilesResponse {
  files: SentFile[]
  nextCursor: string | null
  /** Sent with the first page only. */
  totals: { count: number; bytes: number } | null
  /** Every folder that has files. Sent with the first page only. */
  folders: Folder[] | null
}

/** Someone who sent files. Their files without a folder are in a folder with an empty name. */
export interface Person {
  id: string
  email: string
  folders: Folder[]
}

/** Only for admins. */
export interface PeopleResponse {
  people: Person[]
}

export type ErrorCode =
  | 'signed-out'
  | 'bad-origin'
  | 'bad-request'
  | 'too-many-files'
  | 'file-too-large'
  | 'quota'
  | 'not-found'
  | 'wrong-length'
  | 'missing-parts'
  | 'restart'
  | 'server-error'

export interface ErrorResponse {
  error: ErrorCode
  message: string
}
