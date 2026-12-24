export interface Env {
  UPLOAD: R2Bucket
  UPLOAD_DB: D1Database
  IMAGES: ImagesBinding
  ASSETS: Fetcher

  OWNER_NAME: string
  MAX_FILES_PER_BATCH: string
  MAX_FILE_BYTES: string
  USER_QUOTA_BYTES: string
  ALLOWED_EMAILS: string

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
    userQuotaBytes: Number(env.USER_QUOTA_BYTES),
  }
}

/** True for everyone when ALLOWED_EMAILS is empty. */
export function isAllowed(env: Env, email: string): boolean {
  const allowed = env.ALLOWED_EMAILS.split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
  return allowed.length === 0 || allowed.includes(email.toLowerCase())
}
