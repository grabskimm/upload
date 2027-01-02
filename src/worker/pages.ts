import { Hono, type Context } from 'hono'
import type { PageConfig } from '../shared/api'
import type { SignInProblem } from './auth'
import { isAdmin, limits, type AppEnv, type User } from './env'
import { escapeHtml, PAGE_HEADERS } from './http'
import { currentUser } from './session'

const PROBLEMS: Record<SignInProblem, string> = {
  cancelled: 'Sign-in was cancelled. You can try again whenever you like.',
  failed: 'Google sign-in didn’t work that time. Please try again.',
  'not-allowed': 'This Google account isn’t on the list for this site.',
}

/** Fills the {{PLACEHOLDERS}} in a built page. Every value is escaped. */
async function renderPage(c: Context<AppEnv>, file: string, values: Record<string, string>): Promise<Response> {
  const page = await c.env.ASSETS.fetch(new URL(file, c.req.url))
  if (!page.ok) throw new Error(`${file} is missing from the build`)
  const html = (await page.text()).replace(/\{\{([A-Z]+)\}\}/g, (_, name: string) => escapeHtml(values[name] ?? ''))
  return new Response(html, { headers: PAGE_HEADERS })
}

function renderApp(c: Context<AppEnv>, user: User): Promise<Response> {
  const { maxFilesPerBatch, maxFileBytes } = limits(c.env)
  const config: PageConfig = {
    ownerName: c.env.OWNER_NAME.trim(),
    email: user.email,
    isAdmin: isAdmin(c.env, user.email),
    maxFilesPerBatch,
    maxFileBytes,
  }
  return renderPage(c, '/app.html', { OWNER: config.ownerName, CONFIG: JSON.stringify(config) })
}

export const pages = new Hono<AppEnv>()
  .get('/', async (c) => {
    if (await currentUser(c)) return c.redirect('/app')

    const problem = c.req.query('problem') ?? ''
    const owner = c.env.OWNER_NAME.trim()
    return renderPage(c, '/landing.html', {
      OWNER: owner,
      INITIAL: ([...owner][0] ?? '').toUpperCase(),
      PROBLEM: Object.hasOwn(PROBLEMS, problem) ? PROBLEMS[problem as SignInProblem] : '',
    })
  })

  .get('/app', async (c) => {
    const user = await currentUser(c)
    return user ? renderApp(c, user) : c.redirect('/')
  })

  // The same page. The browser shows the admin view at this address.
  .get('/admin', async (c) => {
    const user = await currentUser(c)
    if (!user) return c.redirect('/')
    return isAdmin(c.env, user.email) ? renderApp(c, user) : c.redirect('/app')
  })

  .get('/landing.html', (c) => c.redirect('/'))
  .get('/app.html', (c) => c.redirect('/app'))
