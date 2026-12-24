import { env } from 'cloudflare:workers'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveUser, verifyIdToken } from '../../src/worker/auth'
import { isAllowed } from '../../src/worker/env'
import app from '../../src/worker/index'
import { createUser, ORIGIN, request } from './helpers'

const { publicKey, privateKey } = await generateKeyPair('RS256')
const jwks = { keys: [{ ...(await exportJWK(publicKey)), kid: 'key-1', alg: 'RS256', use: 'sig' }] }

const idToken = (claims: JWTPayload = {}, expires: string | number = '5m') =>
  new SignJWT({
    email: 'Jane@Gmail.com',
    email_verified: true,
    name: 'Jane',
    nonce: 'nonce-1',
    ...claims,
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'key-1' })
    .setIssuer(claims.iss ?? 'https://accounts.google.com')
    .setAudience((claims.aud as string) ?? 'test-client')
    .setSubject(claims.sub ?? 'google-1')
    .setIssuedAt(typeof expires === 'number' ? expires - 60 : undefined)
    .setExpirationTime(expires)
    .sign(privateKey)

describe('the ID token', () => {
  const keys = createLocalJWKSet(jwks)
  const verify = async (token: Promise<string>) =>
    verifyIdToken(await token, { clientId: 'test-client', nonce: 'nonce-1' }, keys)

  it('is accepted from Google', async () => {
    expect(await verify(idToken())).toEqual({ sub: 'google-1', email: 'jane@gmail.com', name: 'Jane' })
  })

  it.each([
    ['another app', { aud: 'other-client' }],
    ['another sign-in attempt', { nonce: 'nonce-2' }],
    ['another issuer', { iss: 'https://evil.example' }],
    ['an account with an unverified email', { email_verified: false }],
    ['an account without an email', { email: undefined }],
  ])('is refused from %s', async (_, claims) => {
    await expect(verify(idToken(claims))).rejects.toThrow()
  })

  it('is refused after it expires', async () => {
    await expect(verify(idToken({}, Math.floor(Date.now() / 1000) - 60))).rejects.toThrow()
  })

  it('is refused when someone else signed it', async () => {
    const other = await generateKeyPair('RS256')
    const forged = new SignJWT({ email: 'jane@gmail.com', email_verified: true, nonce: 'nonce-1' })
      .setProtectedHeader({ alg: 'RS256', kid: 'key-1' })
      .setIssuer('https://accounts.google.com')
      .setAudience('test-client')
      .setSubject('google-1')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(other.privateKey)
    await expect(verify(forged)).rejects.toThrow()
  })
})

describe('signing in', () => {
  let tokenRequest: URLSearchParams | undefined
  let answer: () => Promise<Response>

  beforeEach(() => {
    tokenRequest = undefined
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.href === 'https://www.googleapis.com/oauth2/v3/certs') return Response.json(jwks)
      if (url.href === 'https://oauth2.googleapis.com/token') {
        tokenRequest = init!.body as URLSearchParams
        return answer()
      }
      throw new Error(`Unexpected request to ${url}`)
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  const cookiesOf = (response: Response) => response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]!)

  async function startSignIn() {
    const response = await request('/auth/login')
    expect(response.status).toBe(302)
    const google = new URL(response.headers.get('Location')!)
    const cookie = cookiesOf(response)[0]!
    const callback = (query: Record<string, string>, cookies = cookie) =>
      request(`/auth/callback?${new URLSearchParams(query)}`, { headers: { Cookie: cookies } })
    return { google, callback, cookie, setCookie: response.headers.getSetCookie()[0]! }
  }

  async function signIn(claims: JWTPayload = {}) {
    const { google, callback } = await startSignIn()
    const token = await idToken({ nonce: google.searchParams.get('nonce')!, ...claims })
    answer = async () => Response.json({ id_token: token })
    return callback({ code: 'code-1', state: google.searchParams.get('state')! })
  }

  it('asks Google only for the account’s name and email', async () => {
    const { google, setCookie } = await startSignIn()
    expect(google.origin + google.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(Object.fromEntries(google.searchParams)).toMatchObject({
      client_id: 'test-client',
      redirect_uri: `${ORIGIN}/auth/callback`,
      response_type: 'code',
      scope: 'openid email profile',
      code_challenge_method: 'S256',
    })
    expect(setCookie).toMatch(/^__Host-sign-in=.*Path=\/; HttpOnly; Secure; SameSite=Lax$/)
  })

  it('opens the upload page and gives the person a folder', async () => {
    const response = await signIn()
    expect(response.status).toBe(302)
    expect(response.headers.get('Location')).toBe('/app')
    expect(Object.fromEntries(tokenRequest!)).toMatchObject({
      grant_type: 'authorization_code',
      code: 'code-1',
      client_secret: 'test-secret',
      redirect_uri: `${ORIGIN}/auth/callback`,
    })

    const session = response.headers.getSetCookie().find((cookie) => cookie.startsWith('__Host-session='))!
    expect(session).toMatch(/Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Lax$/)
    const cookie = session.split(';')[0]!
    expect((await request('/api/files', { headers: { Cookie: cookie } })).status).toBe(200)

    const user = await env.UPLOAD_DB.prepare('SELECT email, folder FROM users').first()
    expect(user).toEqual({ email: 'jane@gmail.com', folder: 'jane@gmail.com' })
    const stored = await env.UPLOAD_DB.prepare('SELECT token_hash FROM sessions').first<string>('token_hash')
    expect(cookie).not.toContain(stored)
  })

  it('keeps the same folder when the person’s email changes', async () => {
    await signIn()
    await signIn({ email: 'jane.new@gmail.com' })
    const { results } = await env.UPLOAD_DB.prepare('SELECT email, folder FROM users').all()
    expect(results).toEqual([{ email: 'jane.new@gmail.com', folder: 'jane@gmail.com' }])
  })

  it('never gives an old folder to another account with the same email', async () => {
    await signIn()
    await signIn({ sub: 'google-2' })
    const { results } = await env.UPLOAD_DB.prepare('SELECT folder FROM users ORDER BY length(folder)').all<{
      folder: string
    }>()
    expect(results).toHaveLength(2)
    expect(results[0]!.folder).toBe('jane@gmail.com')
    expect(results[1]!.folder).toMatch(/^jane@gmail\.com-[\w-]{8}$/)
  })

  it('makes one account when someone signs in twice at once', async () => {
    const profile = { sub: 'google-1', email: 'jane@gmail.com', name: 'Jane' }
    const ids = await Promise.all([saveUser(env, profile), saveUser(env, profile), saveUser(env, profile)])
    expect(new Set(ids).size).toBe(1)
  })

  it('goes back to the start when it can’t be finished', async () => {
    const { google, callback } = await startSignIn()
    const state = google.searchParams.get('state')!
    const nonce = google.searchParams.get('nonce')!
    const location = async (response: Promise<Response>) => (await response).headers.get('Location')

    expect(await location(callback({ error: 'access_denied', state }))).toBe('/?problem=cancelled')
    expect(await location(callback({ error: 'server_error', state }))).toBe('/?problem=failed')
    expect(await location(callback({ code: 'c', state: 'other' }))).toBe('/?problem=failed')
    expect(await location(callback({ code: 'c', state }, ''))).toBe('/?problem=failed')
    expect(await location(callback({ state }))).toBe('/?problem=failed')
    expect(tokenRequest).toBeUndefined()

    answer = async () => Response.json({ error: 'invalid_grant' }, { status: 400 })
    expect(await location(callback({ code: 'c', state }))).toBe('/?problem=failed')
    answer = async () => Response.json({ id_token: await idToken({ nonce: `${nonce}x` }) })
    expect(await location(callback({ code: 'c', state }))).toBe('/?problem=failed')
    expect(await env.UPLOAD_DB.prepare('SELECT COUNT(*) AS n FROM sessions').first('n')).toBe(0)
  })

  it('can be limited to a list of addresses', async () => {
    const limited = { ...env, ALLOWED_EMAILS: 'omar@gmail.com, Jane@Gmail.com' }
    const jane = await createUser('jane@gmail.com')
    const eve = await createUser('eve@gmail.com')
    const status = async (cookie: string) =>
      (await app.request(`${ORIGIN}/api/files`, { headers: { Cookie: cookie } }, limited)).status
    expect(await status(jane.cookie)).toBe(200)
    expect(await status(eve.cookie)).toBe(401)
    expect(isAllowed({ ...env, ALLOWED_EMAILS: undefined }, 'eve@gmail.com')).toBe(true)
  })
})

describe('signing out', () => {
  it('ends the session', async () => {
    const user = await createUser()
    const response = await user.request('/auth/logout', { method: 'POST' })
    expect(response.status).toBe(204)
    expect(response.headers.get('Set-Cookie')).toMatch(/^__Host-session=;.*Max-Age=0/)
    expect((await user.request('/api/files')).status).toBe(401)
  })

  it('can’t be triggered by a link or another site', async () => {
    const user = await createUser()
    expect((await user.request('/auth/logout')).status).toBe(404)
    const other = await user.request('/auth/logout', { method: 'POST', headers: { Origin: 'https://evil.example' } })
    expect(other.status).toBe(403)
  })
})
