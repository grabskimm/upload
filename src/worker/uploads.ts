import { Hono, type Context } from 'hono'
import { MAX_POSTER_BYTES, PART_SIZE, partCount, partLength } from '../shared/api'
import type { AppEnv, Env, User } from './env'
import { ApiError } from './errors'
import { previewKey } from './names'

interface PendingFile {
  id: string
  r2_key: string
  original_name: string
  size: number
  content_type: string
  last_modified: number | null
  taken_at: string | null
  upload_id: string | null
  status: 'pending' | 'complete'
}

const notFound = () => new ApiError(404, 'not-found', 'This upload no longer exists.')

async function findFile(env: Env, user: User, id: string): Promise<PendingFile> {
  const file = await env.UPLOAD_DB.prepare(
    `SELECT id, r2_key, original_name, size, content_type, last_modified, taken_at, upload_id, status
     FROM files WHERE id = ? AND user_id = ?`,
  )
    .bind(id, user.id)
    .first<PendingFile>()
  if (!file) throw notFound()
  return file
}

/** Details that stay with the object, so they are visible when browsing the bucket. */
function objectOptions(file: PendingFile) {
  const customMetadata: Record<string, string> = { originalName: encodeURIComponent(file.original_name) }
  if (file.last_modified !== null && Math.abs(file.last_modified) <= 8.64e15) {
    customMetadata.lastModified = new Date(file.last_modified).toISOString()
  }
  if (file.taken_at) customMetadata.takenAt = file.taken_at
  return { httpMetadata: { contentType: file.content_type }, customMetadata }
}

/** Returns the request body unread, so files stream through the Worker without being held in memory. */
function streamBody(c: Context<AppEnv>, expectedLength: number): ReadableStream | Uint8Array<ArrayBuffer> {
  if (c.req.header('Content-Length') !== String(expectedLength)) {
    throw new ApiError(400, 'wrong-length', 'The file changed while it was being sent.')
  }
  if (expectedLength === 0) return new Uint8Array()
  if (!c.req.raw.body) throw new ApiError(400, 'wrong-length', 'The file was empty.')
  return c.req.raw.body
}

async function markComplete(env: Env, file: PendingFile): Promise<void> {
  await env.UPLOAD_DB.batch([
    env.UPLOAD_DB.prepare(
      "UPDATE files SET status = 'complete', completed_at = ?, upload_id = NULL WHERE id = ? AND status = 'pending'",
    ).bind(Date.now(), file.id),
    env.UPLOAD_DB.prepare('DELETE FROM upload_parts WHERE file_id = ?').bind(file.id),
  ])
}

/** Several parts can arrive first at the same time. They must all end up in one R2 upload. */
async function uploadIdFor(env: Env, file: PendingFile): Promise<string> {
  if (file.upload_id) return file.upload_id

  const upload = await env.UPLOAD.createMultipartUpload(file.r2_key, objectOptions(file))
  const { meta } = await env.UPLOAD_DB.prepare(
    "UPDATE files SET upload_id = ? WHERE id = ? AND status = 'pending' AND upload_id IS NULL",
  )
    .bind(upload.uploadId, file.id)
    .run()
  if (meta.changes > 0) return upload.uploadId

  await upload.abort()
  const winner = await env.UPLOAD_DB.prepare('SELECT upload_id FROM files WHERE id = ?')
    .bind(file.id)
    .first<string>('upload_id')
  if (!winner) throw notFound()
  return winner
}

/** R2's error code for a multipart upload that expired or was removed. */
const isMissingUpload = (error: unknown) => error instanceof Error && error.message.includes('(10024)')

async function forgetParts(env: Env, file: PendingFile, uploadId: string): Promise<void> {
  await env.UPLOAD_DB.batch([
    env.UPLOAD_DB.prepare(
      'DELETE FROM upload_parts WHERE file_id = ?1 AND EXISTS (SELECT 1 FROM files WHERE id = ?1 AND upload_id = ?2)',
    ).bind(file.id, uploadId),
    env.UPLOAD_DB.prepare('UPDATE files SET upload_id = NULL WHERE id = ? AND upload_id = ?').bind(file.id, uploadId),
  ])
}

const restart = () => new ApiError(409, 'restart', 'This upload expired and has to start again.')

export const uploads = new Hono<AppEnv>()
  /** A still picture of a video, taken in the browser. Sent before the video, so the list can show it at once. */
  .put('/:id/poster', async (c) => {
    const file = await findFile(c.env, c.get('user'), c.req.param('id'))
    const duration = Number(c.req.query('duration') || NaN)
    const length = Number(c.req.header('Content-Length') || NaN)
    if (!file.content_type.startsWith('video/') || !Number.isInteger(duration) || duration < 0) {
      throw new ApiError(400, 'bad-request', 'Only videos have a still picture.')
    }
    if (!(length > 0 && length <= MAX_POSTER_BYTES)) {
      throw new ApiError(400, 'wrong-length', 'The still picture has the wrong size.')
    }
    await c.env.UPLOAD.put(previewKey(file.id), streamBody(c, length), { httpMetadata: { contentType: 'image/jpeg' } })
    await c.env.UPLOAD_DB.prepare('UPDATE files SET duration = ? WHERE id = ?').bind(duration, file.id).run()
    return c.body(null, 204)
  })

  /** A file of up to PART_SIZE, in one request. */
  .put('/:id/content', async (c) => {
    const file = await findFile(c.env, c.get('user'), c.req.param('id'))
    if (file.status === 'complete') return c.body(null, 204)
    if (file.size > PART_SIZE) throw new ApiError(400, 'bad-request', 'Send this file in parts.')

    await c.env.UPLOAD.put(file.r2_key, streamBody(c, file.size), objectOptions(file))
    await markComplete(c.env, file)
    return c.body(null, 204)
  })

  /** One part of a larger file. Sending the same part again replaces it. */
  .put('/:id/parts/:part', async (c) => {
    const file = await findFile(c.env, c.get('user'), c.req.param('id'))
    if (file.status === 'complete') return c.body(null, 204)

    const part = Number(c.req.param('part'))
    if (file.size <= PART_SIZE || !Number.isInteger(part) || part < 1 || part > partCount(file.size)) {
      throw new ApiError(400, 'bad-request', 'This part is not in the file.')
    }
    const body = streamBody(c, partLength(file.size, part))

    const uploadId = await uploadIdFor(c.env, file)
    try {
      const stored = await c.env.UPLOAD.resumeMultipartUpload(file.r2_key, uploadId).uploadPart(part, body)
      await c.env.UPLOAD_DB.prepare('INSERT OR REPLACE INTO upload_parts (file_id, part_number, etag) VALUES (?, ?, ?)')
        .bind(file.id, part, stored.etag)
        .run()
    } catch (error) {
      if (!isMissingUpload(error)) throw error
      await forgetParts(c.env, file, uploadId)
      throw restart()
    }
    return c.body(null, 204)
  })

  /** Joins the parts. Safe to call again if the answer got lost. */
  .post('/:id/complete', async (c) => {
    const file = await findFile(c.env, c.get('user'), c.req.param('id'))
    if (file.status === 'complete') return c.body(null, 204)

    const { results: parts } = await c.env.UPLOAD_DB.prepare(
      'SELECT part_number AS partNumber, etag FROM upload_parts WHERE file_id = ? ORDER BY part_number',
    )
      .bind(file.id)
      .all<R2UploadedPart>()
    if (!file.upload_id || parts.length !== partCount(file.size)) {
      throw new ApiError(409, 'missing-parts', 'Some of this file has not arrived yet.')
    }

    let object: R2Object | null
    try {
      object = await c.env.UPLOAD.resumeMultipartUpload(file.r2_key, file.upload_id).complete(parts)
    } catch (error) {
      // R2 may have joined the parts in an earlier request that failed before the database was updated.
      object = await c.env.UPLOAD.head(file.r2_key)
      if (!object) {
        if (!isMissingUpload(error)) throw error
        await forgetParts(c.env, file, file.upload_id)
        throw restart()
      }
    }
    if (object.size !== file.size) throw new Error(`Stored ${object.size} bytes for ${file.id}, expected ${file.size}`)

    await markComplete(c.env, file)
    return c.body(null, 204)
  })
