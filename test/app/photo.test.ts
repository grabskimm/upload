import { describe, expect, it, vi } from 'vitest'
import { fingerprint, readPhotoDetails } from '../../src/app/photo'
import { heicWithLocation, photoWithLocation } from '../fixtures/photo'

describe('photo details', () => {
  const details = {
    takenAt: '2024-05-01T10:20:30+03:00',
    latitude: expect.closeTo(31.7767, 4) as number,
    longitude: expect.closeTo(35.2345, 4) as number,
    camera: 'Example Phone 1',
  }

  it.each([
    ['a JPEG', new File([photoWithLocation], 'IMG_1.JPG', { type: 'image/jpeg' })],
    ['a HEIC', new File([heicWithLocation], 'IMG_1.HEIC', { type: 'image/heic' })],
    ['a HEIC without a type, as on Windows', new File([heicWithLocation], 'IMG_1.HEIC')],
  ])('come from %s', async (_, file) => {
    expect(await readPhotoDetails(file)).toEqual(details)
  })

  it('are found behind a large block of other data, without reading the whole photo', async () => {
    const block = new Uint8Array(65_535)
    block.set([0xff, 0xe2, 0xff, 0xfd])
    const start = photoWithLocation.slice(0, 2)
    const rest = photoWithLocation.slice(2)
    const file = new File([start, block, block, block, block, block, rest, new Uint8Array(5_000_000)], 'IMG_1.jpg')
    const slice = vi.spyOn(file, 'slice')
    expect(await readPhotoDetails(file)).toEqual(details)
    for (const [, end] of slice.mock.calls) expect(end).toBeLessThan(2_000_000)
  })

  it('are empty, without an error, for damaged photos and other files', async () => {
    const empty = { takenAt: null, latitude: null, longitude: null, camera: null }
    const files = [
      new File([], 'empty.jpg', { type: 'image/jpeg' }),
      new File(['not a photo'], 'broken.heic', { type: 'image/heic' }),
      new File([photoWithLocation.slice(0, 60)], 'cut.jpg', { type: 'image/jpeg' }),
      new File(['hello'], 'notes.txt', { type: 'text/plain' }),
    ]
    for (const file of files) expect(await readPhotoDetails(file)).toEqual(empty)
  })
})

describe('the fingerprint', () => {
  const file = (size: number, change?: number) => {
    const bytes = new Uint8Array(size)
    if (change !== undefined) bytes[change] = 1
    return new Blob([bytes])
  }

  it('is the same for the same file and has the form the server expects', async () => {
    expect(await fingerprint(file(200_000))).toBe(await fingerprint(file(200_000)))
    expect(await fingerprint(file(0))).toMatch(/^[0-9a-f]{64}$/)
  })

  it('changes with the size, the start and the end', async () => {
    const all = [file(200_000), file(200_001), file(200_000, 0), file(200_000, 199_999), file(10), file(10, 9), file(0)]
    expect(new Set(await Promise.all(all.map(fingerprint))).size).toBe(all.length)
  })
})
