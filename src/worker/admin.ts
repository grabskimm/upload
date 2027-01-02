import { Hono } from 'hono'
import type { PeopleResponse, Person } from '../shared/api'
import { isAdmin, type AppEnv } from './env'
import { ApiError } from './errors'
import { listFiles } from './files'

interface FolderRow {
  id: string
  email: string
  folder: string
  count: number
  latest: number
}

export const admin = new Hono<AppEnv>()
  // Looks the same as an address that doesn't exist. `requireUser` has run before this.
  .use(async (c, next) => {
    if (!isAdmin(c.env, c.get('user').email)) throw new ApiError(404, 'not-found', 'There is nothing here.')
    await next()
  })

  /** Everyone who sent files, newest first, with their folders. */
  .get('/people', async (c) => {
    const { results } = await c.env.UPLOAD_DB.prepare(
      `SELECT users.id, users.email, files.folder, COUNT(*) AS count, MAX(files.completed_at) AS latest
       FROM files JOIN users ON users.id = files.user_id
       WHERE files.status = 'complete' GROUP BY users.id, files.folder ORDER BY latest DESC`,
    ).all<FolderRow>()

    const people = new Map<string, Person>()
    for (const { id, email, folder, count } of results) {
      const person = people.get(id) ?? { id, email, folders: [] }
      person.folders.push({ name: folder, count })
      people.set(id, person)
    }
    c.header('Cache-Control', 'no-store')
    return c.json<PeopleResponse>({ people: [...people.values()] })
  })

  .get('/people/:id/files', (c) => listFiles(c, c.req.param('id')))
