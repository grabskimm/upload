import { Hono, type Context } from 'hono'
import { MAX_PREVIEW_INPUT, type FilesResponse, type Folder, type SentFile } from '../shared/api'
import { isAdmin, type AppEnv, type Env } from './env'
import { ApiError } from './errors'
import { contentDisposition, parseRange } from './http'
import { previewKey } from './names'

const PAGE_LENGTH = 60

/** Types a browser can show without running anything inside them. Everything else is only downloaded. */
const VIEWABLE = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-m4v',
  'audio/mpeg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/flac',
  'audio/webm',
  'application/pdf',
])

interface StoredFile {
  r2_key: string
  original_name: string
  size: number
  content_type: string
}

/** People can open their own files, and admins can open everyone's. */
async function findSentFile(c: Context<AppEnv>): Promise<StoredFile> {
  const user = c.get('user')
  const file = await c.env.UPLOAD_DB.prepare(
    `SELECT r2_key, original_name, size, content_type
     FROM files WHERE id = ?1 AND (user_id = ?2 OR ?3) AND status = 'complete'`,
  )
    .bind(c.req.param('id'), user.id, isAdmin(c.env, user.email) ? 1 : 0)
    .first<StoredFile>()
  if (!file) throw new ApiError(404, 'not-found', 'This file doesn’t exist.')
  return file
}

async function sendFile(c: Context<AppEnv>, kind: 'attachment' | 'inline'): Promise<Response> {
  const file = await findSentFile(c)
  const headers = new Headers({
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
    'Content-Disposition': contentDisposition(kind === 'inline' && VIEWABLE.has(file.content_type) ? 'inline' : 'attachment', file.original_name),
    'Content-Type': file.content_type,
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
  })
  // Chrome's PDF viewer doesn't work under a content policy.
  if (file.content_type !== 'application/pdf') headers.set('Content-Security-Policy', "default-src 'none'; sandbox")

  const range = parseRange(c.req.header('Range'), file.size)
  if (range === 'invalid') {
    headers.set('Content-Range', `bytes */${file.size}`)
    return new Response(null, { status: 416, headers })
  }

  const object = await c.env.UPLOAD.get(file.r2_key, range ? { range } : undefined)
  if (!object) throw new ApiError(404, 'not-found', 'This file is no longer stored.')
  headers.set('ETag', object.httpEtag)
  headers.set('Content-Length', String(range ? range.length : file.size))
  if (range) headers.set('Content-Range', `bytes ${range.offset}-${range.offset + range.length - 1}/${file.size}`)
  return new Response(object.body, { status: range ? 206 : 200, headers })
}

async function makePreview(env: Env, id: string, file: StoredFile): Promise<ArrayBuffer | null> {
  const isPhoto = file.content_type.startsWith('image/') && file.content_type !== 'image/svg+xml'
  if (!isPhoto || file.size > MAX_PREVIEW_INPUT) return null

  const original = await env.UPLOAD.get(file.r2_key)
  if (!original) return null
  try {
    const result = await env.IMAGES.input(original.body)
      .transform({ width: 800, height: 800, fit: 'scale-down' })
      .output({ format: 'image/webp', quality: 80, anim: false })
    const preview = await new Response(result.image()).arrayBuffer()
    await env.UPLOAD.put(previewKey(id), preview, { httpMetadata: { contentType: 'image/webp' } })
    return preview
  } catch (error) {
    // Unreadable photos and a used-up free allowance both end here. The original is not affected.
    console.warn('No preview for', id, error)
    return null
  }
}

interface ListedRow {
  id: string
  original_name: string
  size: number
  content_type: string
  taken_at: string | null
  latitude: number | null
  longitude: number | null
  camera: string | null
  duration: number | null
  completed_at: number
}

const toSentFile = (row: ListedRow): SentFile => ({
  id: row.id,
  name: row.original_name,
  size: row.size,
  type: row.content_type,
  takenAt: row.taken_at,
  latitude: row.latitude,
  longitude: row.longitude,
  camera: row.camera,
  sentAt: row.completed_at,
  duration: row.duration,
})

/** One page of a person's files. The caller decides whose files may be listed. */
export async function listFiles(c: Context<AppEnv>, userId: string): Promise<Response> {
  const db = c.env.UPLOAD_DB
  const folder = c.req.query('folder') ?? ''
  const cursor = c.req.query('cursor')
  const [, time, id] = /^(\d{1,15})_([0-9a-f-]{36})$/.exec(cursor ?? '') ?? []
  if (cursor && !id) throw new ApiError(400, 'bad-request', 'This page of files doesn’t exist.')

  const list = db
    .prepare(
      `SELECT id, original_name, size, content_type, taken_at, latitude, longitude, camera, duration,
         completed_at
       FROM files
       WHERE user_id = ?1 AND status = 'complete' AND folder = ?5 AND (completed_at, id) < (?2, ?3)
       ORDER BY completed_at DESC, id DESC LIMIT ?4`,
    )
    .bind(userId, time ? Number(time) : Number.MAX_SAFE_INTEGER, id ?? '', PAGE_LENGTH + 1, folder)
  const count = db
    .prepare(
      `SELECT COUNT(*) AS count, COALESCE(SUM(size), 0) AS bytes
       FROM files WHERE user_id = ? AND status = 'complete' AND folder = ?`,
    )
    .bind(userId, folder)
  const folderList = db
    .prepare(
      `SELECT folder AS name, COUNT(*) AS count
       FROM files WHERE user_id = ? AND status = 'complete' AND folder > '' GROUP BY folder`,
    )
    .bind(userId)

  const [rows, totals, folders] = await Promise.all([
    list.all<ListedRow>(),
    cursor ? null : count.first<{ count: number; bytes: number }>(),
    cursor ? null : folderList.all<Folder>(),
  ])
  const page = rows.results.slice(0, PAGE_LENGTH)
  const last = page.at(-1)
  c.header('Cache-Control', 'no-store')
  return c.json<FilesResponse>({
    files: page.map(toSentFile),
    nextCursor: rows.results.length > PAGE_LENGTH && last ? `${last.completed_at}_${last.id}` : null,
    totals,
    folders: folders?.results ?? null,
  })
}

export const files = new Hono<AppEnv>()
  .get('/', (c) => listFiles(c, c.get('user').id))

  .get('/:id/preview', async (c) => {
    const file = await findSentFile(c)
    const id = c.req.param('id')
    const stored = await c.env.UPLOAD.get(previewKey(id))
    const preview = stored ? stored.body : await makePreview(c.env, id, file)
    if (!preview) throw new ApiError(404, 'not-found', 'This file has no preview.')
    return new Response(preview, {
      headers: {
        'Cache-Control': 'private, max-age=604800, immutable',
        'Content-Type': stored?.httpMetadata?.contentType ?? 'image/webp',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })

  .get('/:id/view', (c) => sendFile(c, 'inline'))
  .get('/:id/download', (c) => sendFile(c, 'attachment'))
