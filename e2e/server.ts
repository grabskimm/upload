/**
 * Starts the built app in Cloudflare's local runtime, with an empty local database and bucket.
 * Google can't be used in a test, so sessions are written straight to the local database.
 * The app itself has no way to skip the sign-in.
 */
import { execFileSync, spawn } from 'node:child_process'
import { rmSync } from 'node:fs'
import { sha256 } from '../src/worker/encoding.ts'
import { TEST_SETTINGS } from '../test/fixtures/settings.ts'
import { DEVICES, emailOf, PEOPLE, sessionOf } from './people.ts'

const STATE = '.wrangler/e2e'
const wrangler = 'node_modules/wrangler/bin/wrangler.js'
const database = ['UPLOAD_DB', '--local', '--persist-to', STATE]

const statements: string[] = []
for (const device of DEVICES) {
  for (const person of PEOPLE) {
    const email = emailOf(device, person)
    const hash = await sha256(sessionOf(device, person))
    statements.push(
      `INSERT INTO users (id, google_sub, email, name, folder, created_at) VALUES ('${email}', '${email}', '${email}', 'Test', '${email}', 0);`,
      `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('${hash}', '${email}', ${Date.now() + 86_400_000});`,
    )
  }
}

process.env.WRANGLER_HIDE_BANNER = 'true'
rmSync(STATE, { recursive: true, force: true })
execFileSync(process.execPath, [wrangler, 'd1', 'migrations', 'apply', ...database], { stdio: 'inherit' })
execFileSync(process.execPath, [wrangler, 'd1', 'execute', ...database, '--command', statements.join('\n')], {
  stdio: 'inherit',
})

const server = spawn(
  process.execPath,
  [
    wrangler,
    'dev',
    ...['--port', process.argv[2] ?? '8788'],
    ...['--local-protocol', 'https'],
    ...['--infer-origin-from-routes', 'false'],
    ...['--persist-to', STATE],
    ...Object.entries(TEST_SETTINGS).flatMap(([name, value]) => ['--var', `${name}:${value}`]),
    ...['--show-interactive-dev-session', 'false'],
    ...['--log-level', 'warn'],
  ],
  { stdio: 'inherit' },
)
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => server.kill(signal))
server.on('exit', (code) => process.exit(code ?? 0))
