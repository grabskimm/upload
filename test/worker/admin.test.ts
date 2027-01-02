import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import type { FilesResponse, PeopleResponse } from '../../src/shared/api'
import { isAdmin, isAllowed } from '../../src/worker/env'
import app from '../../src/worker/index'
import { createBatch, createUser, entry, expectError, ORIGIN, pattern, request, sendFile } from './helpers'

const ADMIN = 'admin@android.example'

describe('admins', () => {
  it('see the folders of everyone who sent files', async () => {
    const jane = await createUser('jane@gmail.com')
    const omar = await createUser('omar@gmail.com')
    await sendFile(jane, pattern(1))
    await sendFile(jane, pattern(2), { folder: 'Wedding' })
    await sendFile(jane, pattern(3), { folder: 'Wedding' })
    await sendFile(omar, pattern(4), { folder: 'Work' })
    await createBatch(await createUser('eve@gmail.com'), [entry({ folder: 'Not finished' })])

    const admin = await createUser(ADMIN)
    const { people } = await (await admin.request('/api/admin/people')).json<PeopleResponse>()
    expect(people).toHaveLength(2)
    const foldersOf = (id: string) => people.find((person) => person.id === id)!.folders
    expect(foldersOf(jane.id)).toHaveLength(2)
    expect(foldersOf(jane.id)).toEqual(
      expect.arrayContaining([
        { name: '', count: 1 },
        { name: 'Wedding', count: 2 },
      ]),
    )
    expect(foldersOf(omar.id)).toEqual([{ name: 'Work', count: 1 }])
  })

  it('can list and download the files in them, but not change them', async () => {
    const jane = await createUser('jane@gmail.com')
    const id = await sendFile(jane, pattern(5), { name: 'a.pdf', type: 'application/pdf', folder: 'Wedding' })
    const [pending] = await createBatch(jane, [entry()])
    const admin = await createUser(ADMIN)

    const response = await admin.request(`/api/admin/people/${jane.id}/files?folder=Wedding`)
    expect((await response.json<FilesResponse>()).files.map((file) => file.id)).toEqual([id])
    for (const action of ['view', 'download']) {
      const file = await admin.request(`/api/files/${id}/${action}`)
      expect(new Uint8Array(await file.arrayBuffer())).toEqual(pattern(5))
    }

    const put = await admin.request(`/api/files/${pending!.id}/content`, { method: 'PUT', body: pattern(3) })
    await expectError(put, 404, 'not-found')
  })

  it('are the only ones who can', async () => {
    const jane = await createUser('jane@gmail.com')
    const id = await sendFile(jane, pattern(3))
    const omar = await createUser('omar@gmail.com')
    for (const path of ['/api/admin/people', `/api/admin/people/${jane.id}/files`]) {
      await expectError(await omar.request(path), 404, 'not-found')
      await expectError(await request(path), 401, 'signed-out')
    }

    // Someone who is taken off the list loses access at once.
    const admin = await createUser(ADMIN)
    const without = { ...env, ADMIN_EMAILS: undefined }
    for (const path of ['/api/admin/people', `/api/files/${id}/download`]) {
      const ask = (bindings: typeof env) => app.request(ORIGIN + path, { headers: { Cookie: admin.cookie } }, bindings)
      expect((await ask(env)).status).toBe(200)
      await expectError(await ask(without), 404, 'not-found')
    }
  })

  it('are nobody without the setting, and can sign in whatever the other list says', () => {
    for (const ADMIN_EMAILS of [undefined, '', ' , ']) {
      for (const email of ['', 'jane@gmail.com']) expect(isAdmin({ ...env, ADMIN_EMAILS }, email)).toBe(false)
    }
    const limited = { ...env, ADMIN_EMAILS: ' Jane@Gmail.com', ALLOWED_EMAILS: 'omar@gmail.com' }
    expect(isAdmin(limited, 'jane@gmail.com')).toBe(true)
    expect(isAllowed(limited, 'jane@gmail.com')).toBe(true)
    expect(isAdmin(limited, 'omar@gmail.com')).toBe(false)
  })
})
