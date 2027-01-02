import { Hono } from 'hono'
import { admin } from './admin'
import { auth } from './auth'
import { batches } from './batches'
import type { AppEnv } from './env'
import { ApiError } from './errors'
import { files } from './files'
import { pages } from './pages'
import { requireSameOrigin, requireUser } from './session'
import { uploads } from './uploads'

const app = new Hono<AppEnv>()

app.use(async (c, next) => {
  const url = new URL(c.req.url)
  if (url.protocol === 'http:' && url.hostname !== 'localhost') {
    url.protocol = 'https:'
    return c.redirect(url.href, 301)
  }
  await next()
})
app.use(requireSameOrigin)
app.use('/api/*', requireUser)

app.route('/', pages)
app.route('/auth', auth)
app.route('/api/admin', admin)
app.route('/api/batches', batches)
app.route('/api/files', uploads)
app.route('/api/files', files)

app.notFound(() => new ApiError(404, 'not-found', 'There is nothing here.').toResponse())

app.onError((error) => {
  if (error instanceof ApiError) return error.toResponse()
  console.error(error)
  return new ApiError(500, 'server-error', 'Something went wrong. Please try again.').toResponse()
})

export default app
