import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { PART_SIZE } from '../../src/shared/api'
import { createBatch, createUser, entry, expectError, listFiles, pattern, postBatch, sendFile } from './helpers'

const EIGHT_DAYS = 8 * 24 * 60 * 60 * 1000
const age = () => env.UPLOAD_DB.prepare('UPDATE files SET created_at = created_at - ?').bind(EIGHT_DAYS).run()
const rows = () => env.UPLOAD_DB.prepare('SELECT COUNT(*) AS n FROM files').first<number>('n')
const keys = async () => (await env.UPLOAD.list()).objects.map((object) => object.key)

describe('space that the quota has to cover', () => {
  it('limits how many files one person has, also when they are empty', async () => {
    const user = await createUser()
    const other = await createUser('omar@gmail.com')
    const limit = Number(env.MAX_FILES_PER_USER)
    await env.UPLOAD_DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?2)
       INSERT INTO files (id, user_id, r2_key, original_name, size, content_type, fingerprint, created_at)
       SELECT 'x' || i, ?1, 'x' || i, 'x', 0, 'text/plain', '', ?3 FROM n`,
    )
      .bind(user.id, limit - 1, Date.now())
      .run()

    await expectError(await postBatch(user, [entry({ size: 0 }), entry({ size: 0 })]), 413, 'quota')
    await createBatch(user, [entry({ size: 0 })])
    await expectError(await postBatch(user, [entry({ size: 0 })]), 413, 'quota')
    await createBatch(other, [entry({ size: 0 })])
  })

  it('removes the still picture of an upload that was never finished', async () => {
    const user = await createUser()
    const [video] = await createBatch(user, [entry({ type: 'video/mp4' })])
    const poster = await user.request(`/api/files/${video!.id}/poster?duration=1`, { method: 'PUT', body: pattern(9) })
    expect(poster.status).toBe(204)

    await age()
    await createBatch(user, [entry()])
    expect(await keys()).toEqual([])
    expect(await rows()).toBe(1)
  })

  it('drops the parts of a large file that was never finished', async () => {
    const user = await createUser()
    const [file] = await createBatch(user, [entry({ size: PART_SIZE + 1 })])
    await user.request(`/api/files/${file!.id}/parts/2`, { method: 'PUT', body: pattern(1) })
    const stored = await env.UPLOAD_DB.prepare('SELECT r2_key, upload_id FROM files').first<Record<string, string>>()

    await age()
    await createBatch(user, [entry()])
    const upload = env.UPLOAD.resumeMultipartUpload(stored!.r2_key!, stored!.upload_id!)
    await expect(upload.uploadPart(2, pattern(1))).rejects.toThrow()
    expect(await env.UPLOAD_DB.prepare('SELECT COUNT(*) AS n FROM upload_parts').first('n')).toBe(0)
  })

  it('keeps counting a file that is stored, when the request ended before the database knew', async () => {
    const user = await createUser()
    const id = await sendFile(user, pattern(3))
    await env.UPLOAD_DB.prepare("UPDATE files SET status = 'pending', completed_at = NULL").run()

    await age()
    await createBatch(user, [entry()])
    expect((await listFiles(user)).files.map((file) => file.id)).toEqual([id])
    expect(await keys()).toHaveLength(1)
  })
})
