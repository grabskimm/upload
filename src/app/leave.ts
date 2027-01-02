import { forgetFolder } from './folders'
import { signOut } from './transport'

export async function leave(): Promise<void> {
  await signOut().catch(() => undefined)
  forgetFolder()
  window.location.assign('/')
}
