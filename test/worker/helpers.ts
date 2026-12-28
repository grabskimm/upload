import { env, exports } from 'cloudflare:workers'
import { expect } from 'vitest'
import type { BatchResponse, ErrorResponse, FilesResponse, ManifestEntry } from '../../src/shared/api'
import { sha256 } from '../../src/worker/encoding'

export const ORIGIN = 'https://upload.example.com'

export interface TestUser {
  id: string
  folder: string
  cookie: string
  request: (path: string, init?: RequestInit) => Promise<Response>
}

export function request(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  if (init.method && init.method !== 'GET' && !headers.has('Origin')) headers.set('Origin', ORIGIN)
  if (init.body instanceof Uint8Array && !headers.has('Content-Length')) {
    headers.set('Content-Length', String(init.body.byteLength))
  }
  return exports.default.fetch(new Request(ORIGIN + path, { redirect: 'manual', ...init, headers }))
}

export async function createUser(email = 'jane@gmail.com', expiresAt = Date.now() + 60_000): Promise<TestUser> {
  const id = crypto.randomUUID()
  const token = crypto.randomUUID()
  await env.UPLOAD_DB.batch([
    env.UPLOAD_DB.prepare(
      'INSERT INTO users (id, google_sub, email, name, folder, created_at) VALUES (?, ?, ?, ?, ?, 0)',
    ).bind(id, `sub-${id}`, email, 'Jane', email),
    env.UPLOAD_DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').bind(
      await sha256(token),
      id,
      expiresAt,
    ),
  ])
  const cookie = `__Host-session=${token}`
  return {
    id,
    folder: email,
    cookie,
    request: (path, init = {}) => {
      const headers = new Headers(init.headers)
      headers.set('Cookie', cookie)
      return request(path, { ...init, headers })
    },
  }
}

let fingerprints = 0
export const entry = (changes: Partial<ManifestEntry> = {}): ManifestEntry => ({
  name: 'photo.jpg',
  size: 3,
  type: 'image/jpeg',
  lastModified: 1_700_000_000_000,
  fingerprint: (++fingerprints).toString(16).padStart(64, '0'),
  takenAt: null,
  latitude: null,
  longitude: null,
  camera: null,
  folder: '',
  ...changes,
})

export const postBatch = (user: TestUser, files: unknown) =>
  user.request('/api/batches', { method: 'POST', body: JSON.stringify({ files }) })

export async function createBatch(user: TestUser, files: ManifestEntry[]) {
  const response = await postBatch(user, files)
  expect(response.status).toBe(200)
  return (await response.json<BatchResponse>()).files
}

/** Sends one small file and returns its id. */
export async function sendFile(
  user: TestUser,
  bytes: Uint8Array<ArrayBuffer>,
  changes: Partial<ManifestEntry> = {},
): Promise<string> {
  const [file] = await createBatch(user, [entry({ size: bytes.byteLength, ...changes })])
  const response = await user.request(`/api/files/${file!.id}/content`, { method: 'PUT', body: bytes })
  expect(response.status).toBe(204)
  return file!.id
}

export async function listFiles(user: TestUser, cursor?: string, folder = '') {
  const response = await user.request(`/api/files?${new URLSearchParams({ folder, ...(cursor && { cursor }) })}`)
  expect(response.status).toBe(200)
  return response.json<FilesResponse>()
}

export async function expectError(response: Response, status: number, code: ErrorResponse['error']) {
  expect(response.status).toBe(status)
  expect((await response.json<ErrorResponse>()).error).toBe(code)
}

export function pattern(length: number, seed = 1): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(length)
  for (let i = 0; i < length; i++) bytes[i] = (i * 31 + seed * 17 + (i >> 8)) & 0xff
  return bytes
}
