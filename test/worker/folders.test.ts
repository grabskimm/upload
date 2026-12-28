import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { MAX_FOLDER_CHARACTERS } from '../../src/shared/names'
import { createBatch, createUser, entry, expectError, listFiles, pattern, postBatch, sendFile } from './helpers'

const names = (list: Awaited<ReturnType<typeof listFiles>>) => list.files.map((file) => file.name)
const keys = async () => (await env.UPLOAD.list()).objects.map((object) => object.key)

describe('folders', () => {
  it('keep their files apart, in the list and in the bucket', async () => {
    const user = await createUser('jane@gmail.com')
    await sendFile(user, pattern(1), { name: 'loose.jpg' })
    await sendFile(user, pattern(2), { name: 'a.jpg', folder: 'חתונה 2026' })
    await sendFile(user, pattern(3), { name: 'b.jpg', folder: 'חתונה 2026' })
    await createBatch(user, [entry({ folder: 'Not finished' })])

    const root = await listFiles(user)
    expect(names(root)).toEqual(['loose.jpg'])
    expect(root.totals).toEqual({ count: 1, bytes: 1 })
    expect(root.folders).toEqual([{ name: 'חתונה 2026', count: 2 }])

    const folder = await listFiles(user, undefined, 'חתונה 2026')
    expect(names(folder).sort()).toEqual(['a.jpg', 'b.jpg'])
    expect(folder.totals).toEqual({ count: 2, bytes: 5 })

    const inFolder = (await keys()).filter((key) => key.startsWith('jane@gmail.com/חתונה 2026/'))
    expect(inFolder).toHaveLength(2)
    expect(inFolder[0]).toMatch(/\/\d{4}-\d\d-\d\d\/[0-9a-f]{8}-[ab]\.jpg$/)
  })

  it('are private', async () => {
    await sendFile(await createUser('jane@gmail.com'), pattern(3), { folder: 'Wedding' })
    const omar = await createUser('omar@gmail.com')
    expect((await listFiles(omar)).folders).toEqual([])
    expect((await listFiles(omar, undefined, 'Wedding')).files).toEqual([])
  })

  it('page through their own files only', async () => {
    const user = await createUser()
    const inFolder = await createBatch(user, Array.from({ length: 70 }, () => entry({ folder: 'Wedding' })))
    await createBatch(user, Array.from({ length: 70 }, () => entry()))
    await env.UPLOAD_DB.prepare("UPDATE files SET status = 'complete', completed_at = 1000").run()

    const first = await listFiles(user, undefined, 'Wedding')
    const second = await listFiles(user, first.nextCursor!, 'Wedding')
    expect(second.nextCursor).toBeNull()
    expect(second.folders).toBeNull()
    const seen = [...first.files, ...second.files].map((file) => file.id)
    expect(seen).toHaveLength(70)
    expect(new Set(seen)).toEqual(new Set(inFolder.map((file) => file.id)))
  })

  it('can’t lead outside the sender’s folder', async () => {
    const user = await createUser('jane@gmail.com')
    for (const folder of ['../omar@gmail.com', '/', 'a/../../b', '..', 'x\\y', 'a'.repeat(500)]) {
      await sendFile(user, pattern(3), { folder })
    }
    for (const key of await keys()) {
      expect(key).toMatch(/^jane@gmail\.com\/([^/.][^/]*\/)?\d{4}-\d\d-\d\d\/[^/]+$/)
    }
    const { folders } = await listFiles(user)
    expect(Math.max(...folders!.map(({ name }) => name.length))).toBe(MAX_FOLDER_CHARACTERS)
  })

  it('can each have the same file, and continue only their own unfinished uploads', async () => {
    const user = await createUser()
    const file = entry()
    await sendFile(user, pattern(3), file)
    const [copy] = await createBatch(user, [{ ...file, folder: 'Wedding' }])
    expect(copy!.status).toBe('ready')
    const [other] = await createBatch(user, [{ ...file, folder: 'Work' }])
    expect(other!.id).not.toBe(copy!.id)
    const [again] = await createBatch(user, [{ ...file, folder: 'Wedding' }])
    expect(again!.id).toBe(copy!.id)
  })

  it('are optional, for pages that were opened before there were folders', async () => {
    const user = await createUser()
    // JSON leaves out what is undefined.
    const old = { ...entry(), folder: undefined }
    expect((await postBatch(user, [old])).status).toBe(200)
    await expectError(await postBatch(user, [{ ...old, folder: 5 }]), 400, 'bad-request')
  })
})
