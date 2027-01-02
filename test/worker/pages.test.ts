import { env } from 'cloudflare:workers'
import { expect, it } from 'vitest'
import type { PageConfig } from '../../src/shared/api'
import app from '../../src/worker/index'
import { createUser, ORIGIN, request } from './helpers'

/** Stands in for the built pages, which these tests run without. */
const templates: Record<string, string> = {
  '/landing.html': '<h1>{{OWNER}}</h1><b>{{INITIAL}}</b><p>{{PROBLEM}}</p>',
  '/app.html': '<title>{{OWNER}}</title><meta content="{{CONFIG}}">',
}
const withPages = (changes: Partial<typeof env> = {}) => ({
  ...env,
  ASSETS: { fetch: async (url: URL) => new Response(templates[url.pathname]) } as unknown as Fetcher,
  ...changes,
})

const get = (path: string, cookie = '', bindings = withPages()) =>
  app.request(ORIGIN + path, { headers: { Cookie: cookie } }, bindings)

it('shows the owner’s name from the settings, and escapes it', async () => {
  const response = await get('/', '', withPages({ OWNER_NAME: ' élan <b> & "co" $& ' }))
  expect(await response.text()).toBe('<h1>élan &lt;b&gt; &amp; &quot;co&quot; $&amp;</h1><b>É</b><p></p>')
})

it('explains a sign-in problem, and ignores anything it doesn’t know', async () => {
  expect(await (await get('/?problem=cancelled')).text()).toContain('Sign-in was cancelled')
  for (const problem of ['<script>', 'constructor', '__proto__']) {
    expect(await (await get(`/?problem=${problem}`)).text()).toContain('<p></p>')
  }
})

it('sends each visitor to the right page', async () => {
  const user = await createUser()
  expect((await get('/app')).headers.get('Location')).toBe('/')
  expect((await get('/', user.cookie)).headers.get('Location')).toBe('/app')
  expect((await get('/landing.html')).headers.get('Location')).toBe('/')
  expect((await get('/app.html')).headers.get('Location')).toBe('/app')

  const html = await (await get('/app', user.cookie)).text()
  const config = JSON.parse(/content="(.*)"/.exec(html)![1]!.replaceAll('&quot;', '"')) as PageConfig
  expect(config).toEqual({
    ownerName: 'Mendel',
    email: 'jane@gmail.com',
    isAdmin: false,
    maxFilesPerBatch: 500,
    maxFileBytes: 2 * 1024 ** 3,
  })
})

it('opens the admin page for admins only', async () => {
  const admin = await createUser('admin@android.example')
  const jane = await createUser('jane@gmail.com')
  const html = await (await get('/admin', admin.cookie)).text()
  expect(html).toContain('&quot;isAdmin&quot;:true')
  expect((await get('/admin', jane.cookie)).headers.get('Location')).toBe('/app')
  expect((await get('/admin')).headers.get('Location')).toBe('/')
})

it('protects pages from being framed or loading outside code', async () => {
  const { headers } = await get('/')
  expect(headers.get('Content-Security-Policy')).toContain("default-src 'none'; script-src 'self'")
  expect(headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'")
  expect(headers.get('Cache-Control')).toBe('no-store')
})

it('moves visitors to a secure connection', async () => {
  const response = await app.request('http://upload.example.com/app?x=1', {}, env)
  expect(response.status).toBe(301)
  expect(response.headers.get('Location')).toBe('https://upload.example.com/app?x=1')
})

it('answers unknown addresses with 404', async () => {
  expect((await request('/nothing')).status).toBe(404)
  expect((await request('/auth/nothing')).status).toBe(404)
})
