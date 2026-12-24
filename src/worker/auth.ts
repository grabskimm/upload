import { Hono, type Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import { randomToken, sha256 } from './encoding'
import { isAllowed, type AppEnv, type Env } from './env'
import { folderFor } from './names'
import { endSession, startSession } from './session'

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))

/** Holds the values that tie Google's answer to the browser that asked. */
const ATTEMPT_COOKIE = '__Host-sign-in'

export type SignInProblem = 'cancelled' | 'failed' | 'not-allowed'

export interface GoogleProfile {
  sub: string
  email: string
  name: string
}

export async function verifyIdToken(
  idToken: string,
  expected: { clientId: string; nonce: string },
  keys: JWTVerifyGetKey = googleKeys,
): Promise<GoogleProfile> {
  const { payload } = await jwtVerify(idToken, keys, {
    issuer: ['https://accounts.google.com', 'accounts.google.com'],
    audience: expected.clientId,
    algorithms: ['RS256'],
    requiredClaims: ['sub', 'exp', 'iat', 'nonce'],
  })
  if (payload.nonce !== expected.nonce) throw new Error('The ID token has the wrong nonce')
  if (payload.email_verified !== true) throw new Error('The Google account has no verified email')
  if (typeof payload.sub !== 'string' || typeof payload.email !== 'string') {
    throw new Error('The ID token has no account or email')
  }
  return {
    sub: payload.sub,
    email: payload.email.toLowerCase(),
    name: typeof payload.name === 'string' ? payload.name : payload.email,
  }
}

/** Finds the person by their Google account, or adds them and gives them a folder. */
export async function saveUser(env: Env, profile: GoogleProfile): Promise<string> {
  const db = env.UPLOAD_DB
  const refresh = () =>
    db
      .prepare('UPDATE users SET email = ?, name = ? WHERE google_sub = ? RETURNING id')
      .bind(profile.email, profile.name, profile.sub)
      .first<string>('id')

  const existing = await refresh()
  if (existing) return existing

  // A folder is only taken already if an address moved to another Google account.
  const folder = folderFor(profile.email)
  for (const candidate of [folder, `${folder}-${randomToken(6)}`]) {
    const id = crypto.randomUUID()
    const { meta } = await db
      .prepare(
        `INSERT INTO users (id, google_sub, email, name, folder, created_at)
         VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      )
      .bind(id, profile.sub, profile.email, profile.name, candidate, Date.now())
      .run()
    if (meta.changes > 0) return id

    // The same person may have signed in twice at the same moment.
    const added = await refresh()
    if (added) return added
  }
  throw new Error('Could not create a folder for this account')
}

async function exchangeCode(c: Context<AppEnv>, code: string, verifier: string): Promise<string> {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: c.env.GOOGLE_CLIENT_ID,
      client_secret: c.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: callbackUrl(c),
    }),
  })
  const result = await response.json<{ id_token?: string; error?: string }>()
  if (!response.ok || !result.id_token) {
    throw new Error(`Google refused the sign-in code: ${response.status} ${result.error ?? ''}`)
  }
  return result.id_token
}

const callbackUrl = (c: Context<AppEnv>) => `${new URL(c.req.url).origin}/auth/callback`

const backToStart = (c: Context<AppEnv>, problem: SignInProblem) => c.redirect(`/?problem=${problem}`)

export const auth = new Hono<AppEnv>()
  .get('/login', async (c) => {
    const [state, nonce, verifier] = [randomToken(), randomToken(), randomToken()]
    setCookie(c, ATTEMPT_COOKIE, [state, nonce, verifier].join('.'), {
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'Lax',
      maxAge: 600,
    })
    c.header('Cache-Control', 'no-store')
    const query = new URLSearchParams({
      response_type: 'code',
      client_id: c.env.GOOGLE_CLIENT_ID,
      redirect_uri: callbackUrl(c),
      scope: 'openid email profile',
      prompt: 'select_account',
      state,
      nonce,
      code_challenge: await sha256(verifier),
      code_challenge_method: 'S256',
    })
    return c.redirect(`${AUTHORIZE_URL}?${query}`)
  })

  .get('/callback', async (c) => {
    c.header('Cache-Control', 'no-store')
    const [state, nonce, verifier] = (getCookie(c, ATTEMPT_COOKIE) ?? '').split('.')
    deleteCookie(c, ATTEMPT_COOKIE, { path: '/', secure: true })

    if (c.req.query('error')) {
      return backToStart(c, c.req.query('error') === 'access_denied' ? 'cancelled' : 'failed')
    }
    const code = c.req.query('code')
    if (!code || !state || !nonce || !verifier || c.req.query('state') !== state) {
      return backToStart(c, 'failed')
    }

    let profile: GoogleProfile
    try {
      const idToken = await exchangeCode(c, code, verifier)
      profile = await verifyIdToken(idToken, { clientId: c.env.GOOGLE_CLIENT_ID, nonce })
    } catch (error) {
      console.error('Sign-in failed', error)
      return backToStart(c, 'failed')
    }
    if (!isAllowed(c.env, profile.email)) return backToStart(c, 'not-allowed')

    await startSession(c, await saveUser(c.env, profile))
    return c.redirect('/app')
  })

  .post('/logout', async (c) => {
    await endSession(c)
    c.header('Clear-Site-Data', '"cache"')
    return c.body(null, 204)
  })
