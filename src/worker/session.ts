import type { Context, MiddlewareHandler } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { isAllowed, type AppEnv, type Env, type User } from './env'
import { randomToken, sha256 } from './encoding'
import { ApiError } from './errors'

export const SESSION_COOKIE = '__Host-session'
const SESSION_SECONDS = 30 * 24 * 60 * 60

export async function startSession(c: Context<AppEnv>, userId: string): Promise<void> {
  const token = randomToken()
  const now = Date.now()
  await c.env.UPLOAD_DB.batch([
    c.env.UPLOAD_DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
    c.env.UPLOAD_DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').bind(
      await sha256(token),
      userId,
      now + SESSION_SECONDS * 1000,
    ),
  ])
  setCookie(c, SESSION_COOKIE, token, {
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'Lax',
    maxAge: SESSION_SECONDS,
  })
}

export async function endSession(c: Context<AppEnv>): Promise<void> {
  const token = getCookie(c, SESSION_COOKIE)
  if (token) {
    await c.env.UPLOAD_DB.prepare('DELETE FROM sessions WHERE token_hash = ?')
      .bind(await sha256(token))
      .run()
  }
  deleteCookie(c, SESSION_COOKIE, { path: '/', secure: true })
}

async function findUser(env: Env, token: string | undefined): Promise<User | null> {
  if (!token) return null
  const user = await env.UPLOAD_DB.prepare(
    `SELECT users.id, users.email, users.name, users.folder
     FROM sessions JOIN users ON users.id = sessions.user_id
     WHERE sessions.token_hash = ? AND sessions.expires_at > ?`,
  )
    .bind(await sha256(token), Date.now())
    .first<User>()
  return user && isAllowed(env, user.email) ? user : null
}

export const currentUser = (c: Context<AppEnv>) => findUser(c.env, getCookie(c, SESSION_COOKIE))

export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = await currentUser(c)
  if (!user) throw new ApiError(401, 'signed-out', 'Please sign in again.')
  c.set('user', user)
  await next()
}

/** Stops other websites from making changes with someone's session. */
export const requireSameOrigin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const isRead = c.req.method === 'GET' || c.req.method === 'HEAD'
  if (!isRead && c.req.header('Origin') !== new URL(c.req.url).origin) {
    throw new ApiError(403, 'bad-origin', 'This request came from another site.')
  }
  await next()
}
