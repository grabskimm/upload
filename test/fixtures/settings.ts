/** The tests use these instead of the values in wrangler.toml, so that a fork can change its own. */
export const TEST_SETTINGS = {
  OWNER_NAME: 'Mendel',
  MAX_FILES_PER_BATCH: '500',
  MAX_FILE_BYTES: String(2 * 1024 ** 3),
  MAX_FILES_PER_USER: '2000',
  USER_QUOTA_BYTES: String(100 * 1024 ** 3),
  ALLOWED_EMAILS: '',
  ADMIN_EMAILS: 'admin@android.example, Admin@iPhone.example',
  GOOGLE_CLIENT_ID: 'test-client',
  GOOGLE_CLIENT_SECRET: 'test-secret',
}
