import { readFile } from 'node:fs/promises'
import { expect, test as base, type Page } from '@playwright/test'
import { sessionOf, type Person } from './people'

/** Fails a test when the page logs an error, such as something the content policy blocked. */
export const test = base.extend<{ allowedErrors: RegExp | null }>({
  allowedErrors: [null, { option: true }],
  page: async ({ page, allowedErrors }, use) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    await use(page)
    expect(errors.filter((error) => !allowedErrors?.test(error))).toEqual([])
  },
})

export async function signIn(page: Page, person: Person): Promise<void> {
  const { name, use } = test.info().project
  await page.context().addCookies([
    { name: '__Host-session', value: sessionOf(name, person), url: use.baseURL!, secure: true, httpOnly: true },
  ])
  await page.goto('/app')
  await expect(page.getByRole('heading', { name: 'Send to Mendel' })).toBeVisible()
}

export interface TestFile {
  name: string
  mimeType: string
  buffer: Buffer
}

export const chooseFiles = (page: Page, files: TestFile[], input: 'photos' | 'files' = 'files') =>
  page.getByTestId(input).setInputFiles(files)

export const progress = (page: Page) => page.getByRole('region', { name: 'Upload progress' })
export const sentFiles = (page: Page) => page.getByRole('region', { name: 'Sent files' })

export async function download(page: Page): Promise<{ name: string; bytes: Buffer }> {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Download' }).click(),
  ])
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) }
}
