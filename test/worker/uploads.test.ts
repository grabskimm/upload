import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { PART_SIZE } from '../../src/shared/api'
import { photoWithLocation } from '../fixtures/photo'
import { createBatch, createUser, entry, expectError, listFiles, pattern, postBatch, sendFile } from './helpers'

const bytes = async (response: Response) => new Uint8Array(await response.arrayBuffer())

describe('a batch', () => {
  it('accepts 500 files and refuses 501', async () => {
    const user = await createUser()
    const files = Array.from({ length: 501 }, (_, i) => entry({ name: `IMG_${i}.jpg` }))

    await expectError(await postBatch(user, files), 400, 'too-many-files')
    expect(await createBatch(user, files.slice(1))).toHaveLength(500)
  })

  it('refuses a file over the size limit', async () => {
    const user = await createUser()
    const limit = Number(env.MAX_FILE_BYTES)
    await expectError(await postBatch(user, [entry({ size: limit + 1 })]), 413, 'file-too-large')
    await createBatch(user, [entry({ size: limit })])
  })

  it('adds nothing when the files don’t fit in the quota', async () => {
    const user = await createUser()
    const limit = Number(env.MAX_FILE_BYTES)
    const fits = Math.floor(Number(env.USER_QUOTA_BYTES) / limit)
    await createBatch(user, Array.from({ length: fits }, () => entry({ size: limit })))

    await expectError(await postBatch(user, [entry({ size: 1 }), entry({ size: 2 })]), 413, 'quota')
    const count = await env.UPLOAD_DB.prepare('SELECT COUNT(*) AS n FROM files').first<number>('n')
    expect(count).toBe(fits)
  })

  it.each([
    ['no list', undefined],
    ['an empty list', []],
    ['a file that isn’t an object', ['photo.jpg']],
    ['no name', [entry({ name: '' })]],
    ['a negative size', [entry({ size: -1 })]],
    ['a fractional size', [entry({ size: 1.5 })]],
    ['a bad fingerprint', [entry({ fingerprint: 'abc' })]],
  ])('refuses %s', async (_, files) => {
    await expectError(await postBatch(await createUser(), files), 400, 'bad-request')
  })

  it('drops photo details that make no sense, and keeps the file', async () => {
    const user = await createUser()
    await sendFile(user, pattern(3), { latitude: 91, longitude: 4, takenAt: 'yesterday' })
    const [file] = (await listFiles(user)).files
    expect(file).toMatchObject({ latitude: null, longitude: null, takenAt: null })
  })

  it('recognises a file that was already sent, unless it is forced', async () => {
    const user = await createUser()
    const file = entry()
    const id = await sendFile(user, pattern(3), file)

    expect(await createBatch(user, [file])).toEqual([{ id, status: 'already-sent', storedParts: [] }])
    const [forced] = await createBatch(user, [{ ...file, force: true }])
    expect(forced).toMatchObject({ status: 'ready' })
    expect(forced!.id).not.toBe(id)
  })

  it('forgets unfinished uploads after six days', async () => {
    const user = await createUser()
    const file = entry()
    const [old] = await createBatch(user, [file])
    await env.UPLOAD_DB.prepare('UPDATE files SET created_at = ?')
      .bind(Date.now() - 7 * 24 * 60 * 60 * 1000)
      .run()
    const [fresh] = await createBatch(user, [file])
    expect(fresh!.id).not.toBe(old!.id)
  })
})

describe('a small file', () => {
  it('comes back byte for byte, with its photo date and location', async () => {
    const user = await createUser()
    const id = await sendFile(user, photoWithLocation, { name: 'IMG_1234.JPG' })
    const response = await user.request(`/api/files/${id}/download`)
    expect(await bytes(response)).toEqual(photoWithLocation)
  })

  it('is stored in the sender’s folder with its original details', async () => {
    const user = await createUser('jane@gmail.com')
    await sendFile(user, pattern(3), { name: 'שבת 1.jpg', takenAt: '2024-05-01T10:00:00+03:00' })

    const { objects } = await env.UPLOAD.list({ prefix: 'jane@gmail.com/', include: ['customMetadata', 'httpMetadata'] })
    expect(objects).toHaveLength(1)
    expect(objects[0]!.key).toMatch(/^jane@gmail\.com\/\d{4}-\d\d-\d\d\/[0-9a-f]{8}-שבת 1\.jpg$/)
    expect(objects[0]!.httpMetadata).toMatchObject({ contentType: 'image/jpeg' })
    expect(objects[0]!.customMetadata).toEqual({
      originalName: encodeURIComponent('שבת 1.jpg'),
      lastModified: '2023-11-14T22:13:20.000Z',
      takenAt: '2024-05-01T10:00:00+03:00',
    })
  })

  it('can be empty', async () => {
    const user = await createUser()
    const id = await sendFile(user, new Uint8Array(), { name: 'empty.txt', type: 'text/plain' })
    const response = await user.request(`/api/files/${id}/download`)
    expect(response.status).toBe(200)
    expect(await bytes(response)).toHaveLength(0)
  })

  it('is refused if its length changed', async () => {
    const user = await createUser()
    const [file] = await createBatch(user, [entry({ size: 3 })])
    const response = await user.request(`/api/files/${file!.id}/content`, { method: 'PUT', body: pattern(4) })
    await expectError(response, 400, 'wrong-length')
    expect((await listFiles(user)).files).toHaveLength(0)
  })

  it('can be sent twice without harm', async () => {
    const user = await createUser()
    const id = await sendFile(user, pattern(3))
    const again = await user.request(`/api/files/${id}/content`, { method: 'PUT', body: pattern(3) })
    expect(again.status).toBe(204)
    expect((await listFiles(user)).totals).toEqual({ count: 1, bytes: 3 })
  })
})

describe('a large file', () => {
  const large = pattern(PART_SIZE * 2 + 1000)
  const part = (n: number) => large.slice((n - 1) * PART_SIZE, n * PART_SIZE)
  // toEqual takes seconds for 16 MB, and ran into the time limit on Cloudflare's build machine.
  const isSame = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i])

  async function start(user: Awaited<ReturnType<typeof createUser>>) {
    const file = entry({ name: 'video.mp4', type: 'video/mp4', size: large.byteLength })
    const [created] = await createBatch(user, [file])
    const url = `/api/files/${created!.id}`
    return {
      file,
      url,
      put: (n: number, body = part(n)) => user.request(`${url}/parts/${n}`, { method: 'PUT', body }),
      complete: () => user.request(`${url}/complete`, { method: 'POST' }),
      download: async () => bytes(await user.request(`${url}/download`)),
    }
  }

  it('is joined from parts that arrive together, out of order and twice', async () => {
    const upload = await start(await createUser())
    const responses = await Promise.all([upload.put(3), upload.put(1), upload.put(2)])
    expect(responses.map((response) => response.status)).toEqual([204, 204, 204])
    expect((await upload.put(2)).status).toBe(204)
    expect((await upload.complete()).status).toBe(204)
    expect(isSame(await upload.download(), large)).toBe(true)
  })

  it('refuses parts of the wrong length and parts outside the file', async () => {
    const upload = await start(await createUser())
    await expectError(await upload.put(1, pattern(1000)), 400, 'wrong-length')
    await expectError(await upload.put(4, pattern(1000)), 400, 'bad-request')
    await expectError(await upload.put(0, pattern(1000)), 400, 'bad-request')
    await expectError(await upload.put(1.5, pattern(1000)), 400, 'bad-request')
  })

  it('cannot be completed while a part is missing', async () => {
    const user = await createUser()
    const upload = await start(user)
    await upload.put(1)
    await upload.put(3)
    await expectError(await upload.complete(), 409, 'missing-parts')
    expect((await listFiles(user)).files).toHaveLength(0)
  })

  it('continues from the stored parts when the same file is chosen again', async () => {
    const user = await createUser()
    const upload = await start(user)
    await upload.put(1)
    await upload.put(3)

    const [resumed] = await createBatch(user, [upload.file])
    expect(upload.url).toContain(resumed!.id)
    expect(resumed).toMatchObject({ status: 'ready', storedParts: [1, 3] })

    await upload.put(2)
    await upload.complete()
    expect(isSame(await upload.download(), large)).toBe(true)
  })

  it('can be completed twice, even if the first answer was lost before the database was updated', async () => {
    const user = await createUser()
    const upload = await start(user)
    await Promise.all([upload.put(1), upload.put(2), upload.put(3)])

    const row = await env.UPLOAD_DB.prepare('SELECT r2_key, upload_id FROM files').first<{
      r2_key: string
      upload_id: string
    }>()
    const { results: parts } = await env.UPLOAD_DB.prepare(
      'SELECT part_number AS partNumber, etag FROM upload_parts ORDER BY part_number',
    ).all<R2UploadedPart>()
    await env.UPLOAD.resumeMultipartUpload(row!.r2_key, row!.upload_id).complete(parts)

    expect((await upload.complete()).status).toBe(204)
    expect((await upload.complete()).status).toBe(204)
    expect((await listFiles(user)).totals).toEqual({ count: 1, bytes: large.byteLength })
  })

  it('asks the browser to start again when R2 has dropped the upload', async () => {
    const user = await createUser()
    const upload = await start(user)
    await upload.put(1)
    const row = await env.UPLOAD_DB.prepare('SELECT r2_key, upload_id FROM files').first<{
      r2_key: string
      upload_id: string
    }>()
    await env.UPLOAD.resumeMultipartUpload(row!.r2_key, row!.upload_id).abort()

    await expectError(await upload.put(2), 409, 'restart')
    await Promise.all([upload.put(1), upload.put(2), upload.put(3)])
    expect((await upload.complete()).status).toBe(204)
    expect(isSame(await upload.download(), large)).toBe(true)
  })
})
