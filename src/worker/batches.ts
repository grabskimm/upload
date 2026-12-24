import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { BatchEntry, BatchResponse, ManifestEntry } from '../shared/api'
import { limits, type AppEnv, type Env, type User } from './env'
import { ApiError } from './errors'
import { contentTypeFor, objectKey } from './names'

/** R2 drops unfinished uploads after 7 days, so stop offering to continue them a day earlier. */
const RESUME_WINDOW_MS = 6 * 24 * 60 * 60 * 1000
const MAX_MANIFEST_BYTES = 1_500_000

const badRequest = (message: string) => new ApiError(400, 'bad-request', message)

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function coordinate(value: unknown, max: number): number | null {
  return typeof value === 'number' && Math.abs(value) <= max ? value : null
}

/** Photo details are only for display, so anything unexpected is dropped, not refused. */
function parseEntry(value: unknown, maxFileBytes: number): ManifestEntry {
  if (!isObject(value)) throw badRequest('Each file must be an object.')
  const { name, size, type, lastModified, fingerprint, takenAt, camera, force } = value

  if (typeof name !== 'string' || !name) throw badRequest('Each file needs a name.')
  if (!Number.isSafeInteger(size) || (size as number) < 0) throw badRequest('Each file needs a size.')
  if ((size as number) > maxFileBytes) throw new ApiError(413, 'file-too-large', `${name} is too large.`)
  if (typeof fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(fingerprint)) {
    throw badRequest('Each file needs a fingerprint.')
  }

  const latitude = coordinate(value.latitude, 90)
  const longitude = coordinate(value.longitude, 180)
  const hasLocation = latitude !== null && longitude !== null
  return {
    name: [...name.toWellFormed()].slice(0, 200).join(''),
    size: size as number,
    type: contentTypeFor(name, typeof type === 'string' ? type.slice(0, 100) : ''),
    lastModified: Number.isSafeInteger(lastModified) ? (lastModified as number) : null,
    fingerprint,
    takenAt:
      typeof takenAt === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d([+-]\d\d:\d\d)?$/.test(takenAt) ? takenAt : null,
    latitude: hasLocation ? latitude : null,
    longitude: hasLocation ? longitude : null,
    camera: typeof camera === 'string' && camera ? camera.toWellFormed().slice(0, 100) : null,
    force: force === true,
  }
}

function parseManifest(body: unknown, env: Env): ManifestEntry[] {
  const { maxFilesPerBatch, maxFileBytes } = limits(env)
  if (!isObject(body) || !Array.isArray(body.files) || body.files.length === 0) {
    throw badRequest('Choose at least one file.')
  }
  if (body.files.length > maxFilesPerBatch) {
    throw new ApiError(400, 'too-many-files', `Choose up to ${maxFilesPerBatch} files at a time.`)
  }
  return body.files.map((entry) => parseEntry(entry, maxFileBytes))
}

interface KnownFile {
  id: string
  fingerprint: string
  size: number
  status: 'pending' | 'complete'
  stored_parts: string
}

function findKnownFiles(env: Env, user: User, entries: ManifestEntry[]): Promise<D1Result<KnownFile>> {
  return env.UPLOAD_DB.prepare(
    `SELECT id, fingerprint, size, status,
       (SELECT json_group_array(part_number) FROM upload_parts WHERE file_id = files.id) AS stored_parts
     FROM files
     WHERE user_id = ?1 AND fingerprint IN (SELECT value FROM json_each(?2))`,
  )
    .bind(user.id, JSON.stringify([...new Set(entries.map((entry) => entry.fingerprint))]))
    .all<KnownFile>()
}

/** Adds every file, or none of them if they don't fit in the person's quota. */
async function addFiles(env: Env, user: User, files: { id: string; entry: ManifestEntry }[]): Promise<void> {
  if (files.length === 0) return
  const now = new Date()
  const rows = files.map(({ id, entry }) => ({ ...entry, id, key: objectKey(user.folder, id, entry.name, now) }))
  const newBytes = files.reduce((total, { entry }) => total + entry.size, 0)

  // One JSON parameter, because D1 allows only 100 parameters in a query.
  const { meta } = await env.UPLOAD_DB.prepare(
    `INSERT INTO files (id, user_id, r2_key, original_name, size, content_type, fingerprint,
       last_modified, taken_at, latitude, longitude, camera, created_at)
     SELECT value ->> 'id', ?2, value ->> 'key', value ->> 'name', value ->> 'size', value ->> 'type',
       value ->> 'fingerprint', value ->> 'lastModified', value ->> 'takenAt', value ->> 'latitude',
       value ->> 'longitude', value ->> 'camera', ?3
     FROM json_each(?1)
     WHERE (SELECT COALESCE(SUM(size), 0) FROM files WHERE user_id = ?2) + ?4 <= ?5`,
  )
    .bind(JSON.stringify(rows), user.id, now.getTime(), newBytes, limits(env).userQuotaBytes)
    .run()
  if (meta.changes === 0) {
    throw new ApiError(413, 'quota', 'These files don’t fit in the space you have left.')
  }
}

export const batches = new Hono<AppEnv>().post(
  '/',
  bodyLimit({
    maxSize: MAX_MANIFEST_BYTES,
    onError: () => {
      throw new ApiError(413, 'bad-request', 'The list of files is too long.')
    },
  }),
  async (c) => {
    const user = c.get('user')
    const body = await c.req.json().catch(() => {
      throw badRequest('The list of files could not be read.')
    })
    const entries = parseManifest(body, c.env)

    await c.env.UPLOAD_DB.prepare("DELETE FROM files WHERE user_id = ? AND status = 'pending' AND created_at < ?")
      .bind(user.id, Date.now() - RESUME_WINDOW_MS)
      .run()

    const known = (await findKnownFiles(c.env, user, entries)).results
    const added: { id: string; entry: ManifestEntry }[] = []
    const files = entries.map((entry): BatchEntry => {
      const isSameFile = (file: KnownFile) => file.fingerprint === entry.fingerprint && file.size === entry.size

      const sent = known.find((file) => file.status === 'complete' && isSameFile(file))
      if (sent && !entry.force) return { id: sent.id, status: 'already-sent', storedParts: [] }

      // Each unfinished upload is continued once, even if the same file was chosen twice.
      const unfinished = known.findIndex((file) => file.status === 'pending' && isSameFile(file))
      if (unfinished >= 0) {
        const [file] = known.splice(unfinished, 1)
        return { id: file!.id, status: 'ready', storedParts: JSON.parse(file!.stored_parts) as number[] }
      }

      const id = crypto.randomUUID()
      added.push({ id, entry })
      return { id, status: 'ready', storedParts: [] }
    })
    await addFiles(c.env, user, added)

    return c.json<BatchResponse>({ files })
  },
)
