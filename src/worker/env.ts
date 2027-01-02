export interface Env {
  UPLOAD: R2Bucket
  UPLOAD_DB: D1Database
  IMAGES: ImagesBinding
  ASSETS: Fetcher

  OWNER_NAME: string
  MAX_FILES_PER_BATCH: string
  MAX_FILE_BYTES: string
  MAX_FILES_PER_USER: string
  USER_QUOTA_BYTES: string
  /** Optional. A secret, so that the addresses are not in the repository. */
  ALLOWED_EMAILS?: string
  /** Optional. Who can see everyone's files. A secret, for the same reason. */
  ADMIN_EMAILS?: string

  GOOGLE_CLIENT_ID: string
  GOOGLE_CLIENT_SECRET: string
}

export interface User {
  id: string
  email: string
  name: string
  folder: string
}

export interface AppEnv {
  Bindings: Env
  Variables: { user: User }
}

export function limits(env: Env) {
  return {
    maxFilesPerBatch: Number(env.MAX_FILES_PER_BATCH),
    maxFileBytes: Number(env.MAX_FILE_BYTES),
    maxFilesPerUser: Number(env.MAX_FILES_PER_USER),
    userQuotaBytes: Number(env.USER_QUOTA_BYTES),
  }
}

const addresses = (list: string | undefined) =>
  (list ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)

/** True for nobody when ADMIN_EMAILS is empty or not set. */
export const isAdmin = (env: Env, email: string): boolean =>
  addresses(env.ADMIN_EMAILS).includes(email.toLowerCase())

/** True for everyone when ALLOWED_EMAILS is empty or not set. Admins can always sign in. */
export function isAllowed(env: Env, email: string): boolean {
  const allowed = addresses(env.ALLOWED_EMAILS)
  return allowed.length === 0 || allowed.includes(email.toLowerCase()) || isAdmin(env, email)
}
