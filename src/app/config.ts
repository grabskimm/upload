import type { PageConfig } from '../shared/api'

export const config = JSON.parse(
  document.querySelector<HTMLMetaElement>('meta[name="upload-config"]')!.content,
) as PageConfig
