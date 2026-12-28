import { describe, expect, it, vi } from 'vitest'
import { PART_SIZE, type BatchEntry, type ManifestEntry } from '../../src/shared/api'
import { RequestError, type PutOptions, type Transport } from '../../src/app/transport'
import { Uploader, type Host, type Snapshot, type UploaderOptions } from '../../src/app/uploader'

/** A stand-in for a file, so that large ones take no memory. */
function fakeFile(name: string, size = 100): File {
  const slice = (start = 0, end = size) => ({ size: end - start }) as Blob
  return { name, size, type: 'image/jpeg', lastModified: 1, slice } as File
}

const offline = () => new RequestError('network', 0, 'The connection was lost.')

function setUp(changes: { answer?: (entry: ManifestEntry, id: string) => BatchEntry; host?: Partial<Host>; makePoster?: UploaderOptions['makePoster'] } = {}) {
  const calls: string[] = []
  const batches: ManifestEntry[][] = []
  let active = 0
  let busiest = 0
  let nextId = 0
  const put = vi.fn<(url: string, body: Blob, options: PutOptions) => Promise<void>>(async () => {})

  const transport: Transport = {
    createBatch: vi.fn(async (files: ManifestEntry[]) => {
      batches.push(files)
      return {
        files: files.map((entry) => {
          const id = `f${++nextId}`
          const ready: BatchEntry = { id, status: 'ready', storedParts: [] }
          return changes.answer?.(entry, id) ?? ready
        }),
      }
    }),
    put: async (url, body, options) => {
      calls.push(url)
      busiest = Math.max(busiest, ++active)
      try {
        await new Promise((resolve) => setTimeout(resolve, 1))
        await put(url, body, options)
      } finally {
        active--
      }
    },
    putPoster: vi.fn(async (id: string) => void calls.push(`poster ${id}`)),
    complete: vi.fn(async (id: string) => void calls.push(`complete ${id}`)),
  }
  const sleep = vi.fn(async () => {})
  const uploader = new Uploader({
    transport,
    maxFileBytes: 100 * PART_SIZE,
    makePoster: changes.makePoster ?? (async () => null),
    host: { isOnline: () => true, isVisible: () => true, whenOnline: async () => {}, sleep, ...changes.host },
    check: async (file) => ({
      fingerprint: file.name,
      takenAt: null,
      camera: file.name.startsWith('IMG') ? 'Phone' : null,
      latitude: file.name.includes('located') ? 1 : null,
      longitude: file.name.includes('located') ? 1 : null,
    }),
  })
  const until = (phase: Snapshot['phase']) =>
    vi.waitFor(() => {
      expect(uploader.getSnapshot().phase).toBe(phase)
      return uploader.getSnapshot()
    })
  return { uploader, transport, put, calls, batches, sleep, until, busiest: () => busiest }
}

const statuses = (snapshot: Snapshot) => snapshot.items.map((item) => item.status)

describe('the uploader', () => {
  it('sends 500 files as one batch, with at most four requests at a time', async () => {
    const { uploader, batches, calls, until, busiest } = setUp()
    uploader.add(Array.from({ length: 500 }, (_, i) => fakeFile(`IMG_${i}.jpg`)), '')
    const done = await until('done')
    expect(done).toMatchObject({ sentFiles: 500, sentBytes: 50_000, totalBytes: 50_000 })
    expect(batches.map((batch) => batch.length)).toEqual([500])
    expect(new Set(calls).size).toBe(500)
    expect(busiest()).toBeLessThanOrEqual(4)
  })

  it('sends a large file in parts and then joins them', async () => {
    const { uploader, put, calls, until, busiest } = setUp()
    uploader.add([fakeFile('video.mp4', PART_SIZE * 9 + 5)], '')
    const done = await until('done')
    expect(done).toMatchObject({ sentFiles: 1, sentBytes: PART_SIZE * 9 + 5 })
    const sizes = Object.fromEntries(put.mock.calls.map(([url, body]) => [url, body.size]))
    expect(Object.keys(sizes)).toHaveLength(10)
    expect(sizes['/api/files/f1/parts/1']).toBe(PART_SIZE)
    expect(sizes['/api/files/f1/parts/10']).toBe(5)
    expect(calls.at(-1)).toBe('complete f1')
    expect(busiest()).toBe(4)
  })

  it('continues an interrupted file with only its missing parts', async () => {
    const { uploader, calls, until } = setUp({
      answer: (_, id) => ({ id, status: 'ready', storedParts: [1, 3] }),
    })
    uploader.add([fakeFile('video.mp4', PART_SIZE * 4)], '')
    await until('done')
    expect(calls).toEqual(['/api/files/f1/parts/2', '/api/files/f1/parts/4', 'complete f1'])
  })

  it('retries after a lost connection, waiting longer each time', async () => {
    const { uploader, put, sleep, until } = setUp()
    put.mockRejectedValueOnce(offline()).mockRejectedValueOnce(offline())
    uploader.add([fakeFile('a.jpg')], '')
    expect((await until('done')).sentFiles).toBe(1)
    const [first, second] = sleep.mock.calls.map((call) => (call as unknown as [number])[0])
    expect(first).toBeLessThanOrEqual(1000)
    expect(second).toBeGreaterThanOrEqual(1000)
  })

  it('gives up on one file without stopping the others, and can try it again', async () => {
    const { uploader, put, until } = setUp()
    let broken = true
    put.mockImplementation(async (url) => {
      if (broken && url.includes('/f2/')) throw offline()
    })
    uploader.add([fakeFile('a.jpg'), fakeFile('b.jpg'), fakeFile('c.jpg')], '')
    const done = await until('done')
    expect(statuses(done)).toEqual(['sent', 'failed', 'sent'])
    expect(done.items[1]!.problem).toBe('The connection was lost.')
    expect(put.mock.calls.filter(([url]) => url.includes('/f2/'))).toHaveLength(6)

    broken = false
    uploader.retryFailed()
    expect(statuses(await until('done'))).toEqual(['sent', 'sent', 'sent'])
  })

  it('keeps trying while the phone is locked', async () => {
    let visible = false
    const { uploader, put, until } = setUp({ host: { isVisible: () => visible } })
    let failures = 0
    put.mockImplementation(async () => {
      if (++failures > 20) visible = true
      if (failures <= 22) throw offline()
    })
    uploader.add([fakeFile('a.jpg')], '')
    expect((await until('done')).sentFiles).toBe(1)
  })

  it('doesn’t repeat a request the server refused', async () => {
    const { uploader, put, until } = setUp()
    put.mockRejectedValue(new RequestError('wrong-length', 400, 'The file changed while it was being sent.'))
    uploader.add([fakeFile('a.jpg')], '')
    expect((await until('done')).items[0]!.problem).toBe('The file changed while it was being sent.')
    expect(put).toHaveBeenCalledTimes(1)
  })

  it('starts a file again when the server lost the upload', async () => {
    const { uploader, put, calls, until } = setUp({
      answer: (_, id) => ({ id, status: 'ready', storedParts: [1] }),
    })
    put.mockRejectedValueOnce(new RequestError('restart', 409, 'This upload expired.'))
    uploader.add([fakeFile('video.mp4', PART_SIZE * 2)], '')
    expect((await until('done')).sentFiles).toBe(1)
    expect(calls).toEqual([
      '/api/files/f1/parts/2',
      '/api/files/f1/parts/1',
      '/api/files/f1/parts/2',
      'complete f1',
    ])
  })

  it('stops everything when the session ends', async () => {
    const { uploader, put, calls, until } = setUp()
    put.mockRejectedValue(new RequestError('signed-out', 401, 'Please sign in again.'))
    uploader.add(Array.from({ length: 50 }, (_, i) => fakeFile(`${i}.jpg`)), '')
    await until('signed-out')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(calls.length).toBeLessThanOrEqual(3)
  })

  it('skips files that were already sent, unless asked to send them anyway', async () => {
    const { uploader, batches, calls, until } = setUp({
      answer: (entry, id) => ({ id, status: entry.force ? 'ready' : 'already-sent', storedParts: [] }),
    })
    uploader.add([fakeFile('a.jpg')], '')
    const done = await until('done')
    expect(statuses(done)).toEqual(['already-sent'])
    expect(done).toMatchObject({ sentFiles: 0, totalBytes: 0 })
    expect(calls).toEqual([])

    uploader.sendAnyway()
    await vi.waitFor(() => expect(statuses(uploader.getSnapshot())).toEqual(['sent']))
    expect(batches[1]![0]!.force).toBe(true)
  })

  it('keeps each file in the folder it was added to, also when it is sent again', async () => {
    const { uploader, batches, until } = setUp({
      answer: (entry, id) => ({ id, status: entry.force ? 'ready' : 'already-sent', storedParts: [] }),
    })
    uploader.add([fakeFile('a.jpg')], 'Wedding')
    uploader.add([fakeFile('b.jpg')], '')
    await until('done')
    uploader.sendAnyway()
    await vi.waitFor(() => expect(statuses(uploader.getSnapshot())).toEqual(['sent', 'sent']))
    expect(batches.map((batch) => batch.map((entry) => entry.folder))).toEqual([['Wedding'], [''], ['Wedding', '']])
  })

  it('leaves out files over the size limit and sends the rest', async () => {
    const { uploader, batches, until } = setUp()
    uploader.add([fakeFile('huge.mov', 101 * PART_SIZE), fakeFile('a.jpg')], '')
    const done = await until('done')
    expect(statuses(done)).toEqual(['failed', 'sent'])
    expect(done.items[0]!.canRetry).toBe(false)
    expect(batches[0]).toHaveLength(1)
  })

  it('shows why a batch was refused', async () => {
    const { uploader, transport, until } = setUp()
    vi.mocked(transport.createBatch).mockRejectedValueOnce(new RequestError('quota', 413, 'No space left.'))
    uploader.add([fakeFile('a.jpg'), fakeFile('b.jpg')], '')
    const done = await until('done')
    expect(done.items.map((item) => item.problem)).toEqual(['No space left.', 'No space left.'])
    uploader.retryFailed()
    await vi.waitFor(() => expect(statuses(uploader.getSnapshot())).toEqual(['sent', 'sent']))
  })

  it('adds a second batch to a running one, and starts a new count after it finishes', async () => {
    const { uploader, until } = setUp()
    uploader.add([fakeFile('a.jpg')], '')
    uploader.add([fakeFile('b.jpg')], '')
    expect((await until('done')).items).toHaveLength(2)
    uploader.add([fakeFile('c.jpg')], '')
    expect(uploader.getSnapshot().items).toHaveLength(1)
    await until('done')
  })

  it('counts camera photos that arrived without a location', async () => {
    const { uploader, until } = setUp()
    uploader.add([fakeFile('IMG_located.jpg'), fakeFile('IMG_2.jpg'), fakeFile('screenshot.png')], '')
    expect(await until('done')).toMatchObject({ cameraPhotos: 2, locatedPhotos: 1 })
  })

  it('sends the still picture of a video first, and the video even if that fails', async () => {
    const poster = { image: new Blob(['x']), duration: 42 }
    const makePoster = async (file: File) => (file.name.endsWith('.mov') ? poster : null)
    const { uploader, transport, calls, until } = setUp({ makePoster })
    uploader.add([fakeFile('a.mov'), fakeFile('b.jpg')], '')
    await until('done')
    expect(calls.filter((call) => call.includes('f1'))).toEqual(['poster f1', '/api/files/f1/content'])
    expect(calls.filter((call) => call.includes('f2'))).toEqual(['/api/files/f2/content'])

    vi.mocked(transport.putPoster).mockRejectedValue(offline())
    uploader.add([fakeFile('c.mov')], '')
    expect(await until('done')).toMatchObject({ sentFiles: 1 })
  })

  it('stops when the page finds out that the person is signed out', async () => {
    const { uploader, until } = setUp()
    uploader.endSession()
    await until('signed-out')
  })
})
