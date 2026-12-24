import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { MAX_POSTER_BYTES, PART_SIZE, type ManifestEntry } from '../../src/shared/api'
import { photoWithLocation } from '../fixtures/photo'
import { createBatch, createUser, entry, expectError, listFiles, pattern, request, sendFile, type TestUser } from './helpers'

describe('privacy', () => {
  it('needs a session for every API route', async () => {
    for (const [method, path] of [
      ['GET', '/api/files'],
      ['GET', '/api/files/x/preview'],
      ['PUT', '/api/files/x/poster'],
      ['GET', '/api/files/x/view'],
      ['GET', '/api/files/x/download'],
      ['POST', '/api/batches'],
      ['PUT', '/api/files/x/content'],
      ['PUT', '/api/files/x/parts/1'],
      ['POST', '/api/files/x/complete'],
    ]) {
      await expectError(await request(path!, { method: method! }), 401, 'signed-out')
    }
  })

  it('refuses an expired session', async () => {
    const user = await createUser('jane@gmail.com', Date.now() - 1)
    await expectError(await user.request('/api/files'), 401, 'signed-out')
  })

  it('refuses changes that come from another site', async () => {
    const user = await createUser()
    for (const origin of ['https://evil.example', 'null', '']) {
      const response = await user.request('/api/batches', { method: 'POST', body: '{}', headers: { Origin: origin } })
      await expectError(response, 403, 'bad-origin')
    }
  })

  it('hides one person’s files from another', async () => {
    const jane = await createUser('jane@gmail.com')
    const omar = await createUser('omar@gmail.com')
    const file = entry()
    const sent = await sendFile(jane, pattern(3), file)
    const [pending] = await createBatch(jane, [entry()])

    expect((await listFiles(omar)).files).toEqual([])
    for (const action of ['preview', 'view', 'download']) {
      await expectError(await omar.request(`/api/files/${sent}/${action}`), 404, 'not-found')
    }
    const put = await omar.request(`/api/files/${pending!.id}/content`, { method: 'PUT', body: pattern(3) })
    await expectError(put, 404, 'not-found')
    const part = await omar.request(`/api/files/${pending!.id}/parts/1`, { method: 'PUT', body: pattern(3) })
    await expectError(part, 404, 'not-found')
    const complete = await omar.request(`/api/files/${pending!.id}/complete`, { method: 'POST' })
    await expectError(complete, 404, 'not-found')

    // Omar sending the same photo must not reveal that Jane sent it, or land in Jane's folder.
    const [own] = await createBatch(omar, [file])
    expect(own!.status).toBe('ready')
    expect(own!.id).not.toBe(sent)
  })

  it('keeps every object inside the sender’s folder, whatever the file is called', async () => {
    const user = await createUser('jane@gmail.com')
    for (const name of ['../../omar@gmail.com/x.jpg', '/etc/passwd', '..\\..\\x', '....', '\u202egpj.exe', 'a\u0000b.jpg']) {
      await sendFile(user, pattern(3), { name })
    }
    const { objects } = await env.UPLOAD.list()
    expect(objects).toHaveLength(6)
    for (const { key } of objects) {
      expect(key).toMatch(/^jane@gmail\.com\/\d{4}-\d\d-\d\d\/[0-9a-f]{8}-[^/]+$/)
      expect(key).not.toContain('/.')
      for (const character of ['\u0000', '\u202e', '\\']) expect(key).not.toContain(character)
    }
  })
})

describe('the list', () => {
  it('shows only finished files, with their details', async () => {
    const user = await createUser()
    await createBatch(user, [entry()])
    const id = await sendFile(user, photoWithLocation, {
      name: 'IMG_1.jpg',
      takenAt: '2024-05-01T10:20:30+03:00',
      latitude: 31.7767,
      longitude: 35.2345,
      camera: 'Example Phone 1',
    })
    const list = await listFiles(user)
    expect(list.totals).toEqual({ count: 1, bytes: photoWithLocation.length })
    expect(list.nextCursor).toBeNull()
    expect(list.files).toEqual([
      {
        id,
        name: 'IMG_1.jpg',
        size: photoWithLocation.length,
        type: 'image/jpeg',
        takenAt: '2024-05-01T10:20:30+03:00',
        latitude: 31.7767,
        longitude: 35.2345,
        duration: null,
        camera: 'Example Phone 1',
        sentAt: expect.any(Number),
      },
    ])
  })

  it('pages through many files without repeats or gaps, even when they finished at the same moment', async () => {
    const user = await createUser()
    const created = await createBatch(user, Array.from({ length: 150 }, () => entry()))
    await env.UPLOAD_DB.prepare("UPDATE files SET status = 'complete', completed_at = 1000 + unicode(id) % 3").run()

    const seen: string[] = []
    let cursor: string | null | undefined
    do {
      const page = await listFiles(user, cursor ?? undefined)
      expect(page.totals === null).toBe(Boolean(cursor))
      seen.push(...page.files.map((file) => file.id))
      cursor = page.nextCursor
    } while (cursor)

    expect(seen).toHaveLength(150)
    expect(new Set(seen)).toEqual(new Set(created.map((file) => file.id)))
  })

  it('refuses a cursor it didn’t make', async () => {
    const user = await createUser()
    await expectError(await user.request("/api/files?cursor=1_'; DROP TABLE files"), 400, 'bad-request')
  })
})

describe('viewing and downloading', () => {
  it('sends part of a file for a range request', async () => {
    const user = await createUser()
    const video = pattern(1000)
    const id = await sendFile(user, video, { name: 'clip.mp4', type: 'video/mp4' })
    const get = (range: string) => user.request(`/api/files/${id}/view`, { headers: { Range: range } })

    for (const [range, start, end] of [
      ['bytes=0-1', 0, 1],
      ['bytes=100-', 100, 999],
      ['bytes=990-5000', 990, 999],
      ['bytes=-10', 990, 999],
    ] as const) {
      const response = await get(range)
      expect(response.status).toBe(206)
      expect(response.headers.get('Content-Range')).toBe(`bytes ${start}-${end}/1000`)
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(video.slice(start, end + 1))
    }

    const outside = await get('bytes=1000-')
    expect(outside.status).toBe(416)
    expect(outside.headers.get('Content-Range')).toBe('bytes */1000')

    for (const range of ['bytes=0-1,5-6', 'bytes=5-1', 'lines=1-2']) {
      const whole = await get(range)
      expect(whole.status).toBe(200)
      expect(await whole.arrayBuffer()).toHaveProperty('byteLength', 1000)
    }
  })

  it('names downloads safely in any language', async () => {
    const user = await createUser()
    const id = await sendFile(user, pattern(3), { name: 'שבת "1"\r\nX: y.jpg' })
    const header = (await user.request(`/api/files/${id}/download`)).headers.get('Content-Disposition')
    expect(header).toBe(
      `attachment; filename="___ _1___X: y.jpg"; filename*=UTF-8''%D7%A9%D7%91%D7%AA%20%221%22%0D%0AX%3A%20y.jpg`,
    )
  })

  it.each([
    ['page.html', 'text/html'],
    ['drawing.svg', 'image/svg+xml'],
    ['page.xhtml', 'application/xhtml+xml'],
    ['unknown', ''],
  ])('never opens %s in the browser', async (name, type) => {
    const user = await createUser()
    const id = await sendFile(user, new TextEncoder().encode('<script>alert(1)</script>'), { name, type })
    const response = await user.request(`/api/files/${id}/view`)
    expect(response.headers.get('Content-Disposition')).toMatch(/^attachment/)
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(response.headers.get('Content-Security-Policy')).toContain('sandbox')
  })

  it('opens photos in the browser', async () => {
    const user = await createUser()
    const id = await sendFile(user, photoWithLocation, { name: 'IMG_1.jpg' })
    const response = await user.request(`/api/files/${id}/view`)
    expect(response.headers.get('Content-Type')).toBe('image/jpeg')
    expect(response.headers.get('Content-Disposition')).toMatch(/^inline/)
  })
})

describe('previews', () => {
  it('are stored outside the sender’s folder and leave the original alone', async () => {
    const user = await createUser()
    const id = await sendFile(user, photoWithLocation, { name: 'IMG_1.jpg' })
    for (let i = 0; i < 2; i++) {
      const response = await user.request(`/api/files/${id}/preview`)
      expect(response.status).toBe(200)
      expect(response.headers.get('Content-Type')).toBe('image/webp')
      const head = new Uint8Array(await response.arrayBuffer()).slice(8, 12)
      expect(new TextDecoder().decode(head)).toBe('WEBP')
    }
    expect(await env.UPLOAD.head(`_previews/${id}`)).not.toBeNull()
    const original = await user.request(`/api/files/${id}/download`)
    expect(new Uint8Array(await original.arrayBuffer())).toEqual(photoWithLocation)
  })

  it('are missing, without an error, for damaged photos and other files', async () => {
    const user = await createUser()
    const damaged = await sendFile(user, pattern(100), { name: 'damaged.jpg' })
    const text = await sendFile(user, pattern(100), { name: 'notes.txt', type: 'text/plain' })
    const drawing = await sendFile(user, pattern(100), { name: 'drawing.svg', type: 'image/svg+xml' })
    for (const id of [damaged, text, drawing]) {
      await expectError(await user.request(`/api/files/${id}/preview`), 404, 'not-found')
    }
    expect((await user.request(`/api/files/${damaged}/download`)).status).toBe(200)
  })
})

describe('still pictures of videos', () => {
  const picture = pattern(2000)
  const start = async (user: TestUser, changes: Partial<ManifestEntry> = {}) => {
    const [file] = await createBatch(user, [entry({ name: 'IMG_1.mov', type: 'video/quicktime', ...changes })])
    return file!.id
  }
  const sendPoster = (user: TestUser, id: string, body: Uint8Array<ArrayBuffer>, duration = '42') =>
    user.request(`/api/files/${id}/poster?duration=${duration}`, { method: 'PUT', body })

  it('are shown in the list with the length of the video', async () => {
    const user = await createUser()
    const id = await start(user)
    expect((await sendPoster(user, id, picture)).status).toBe(204)
    await user.request(`/api/files/${id}/content`, { method: 'PUT', body: pattern(3) })

    expect((await listFiles(user)).files).toMatchObject([{ id, duration: 42 }])
    const response = await user.request(`/api/files/${id}/preview`)
    expect(response.headers.get('Content-Type')).toBe('image/jpeg')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(picture)
  })

  it('are refused for other files, for other people, and when they are too large', async () => {
    const user = await createUser()
    const id = await start(user)
    await expectError(await sendPoster(user, id, picture, 'long'), 400, 'bad-request')
    await expectError(await sendPoster(user, id, pattern(MAX_POSTER_BYTES + 1)), 400, 'wrong-length')
    await expectError(await sendPoster(await createUser('omar@gmail.com'), id, picture), 404, 'not-found')
    const photo = await start(user, { name: 'IMG_2.jpg', type: 'image/jpeg' })
    await expectError(await sendPoster(user, photo, picture), 400, 'bad-request')
    expect((await env.UPLOAD.list()).objects).toEqual([])
  })
})

it('splits files into parts that R2 accepts', () => {
  expect(PART_SIZE).toBeGreaterThanOrEqual(5 * 1024 * 1024)
  expect(Number(env.MAX_FILE_BYTES) / PART_SIZE).toBeLessThanOrEqual(10_000)
})
