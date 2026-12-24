import type { D1Migration } from 'cloudflare:test'
import type { Env } from '../../src/worker/env'

declare global {
  namespace Cloudflare {
    interface Env extends AppBindings {
      TEST_MIGRATIONS: D1Migration[]
    }
    interface GlobalProps {
      mainModule: typeof import('../../src/worker/index')
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface AppBindings extends Env {}
}
