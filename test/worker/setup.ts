import { applyD1Migrations } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { beforeEach } from 'vitest'

await applyD1Migrations(env.UPLOAD_DB, env.TEST_MIGRATIONS)

beforeEach(async () => {
  await env.UPLOAD_DB.batch(
    ['upload_parts', 'files', 'sessions', 'users'].map((table) => env.UPLOAD_DB.prepare(`DELETE FROM ${table}`)),
  )
  const { objects } = await env.UPLOAD.list()
  await env.UPLOAD.delete(objects.map((object) => object.key))
})
