import { expect } from '@playwright/test'
import { test } from './helpers'

test('the landing page says who gets the files and leads to Google', async ({ page, request, baseURL }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Send files to Mendel' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Continue with Google' })).toHaveAttribute('href', '/auth/login')

  const response = await request.get('/auth/login', { maxRedirects: 0 })
  expect(response.status()).toBe(302)
  const google = new URL(response.headers().location!)
  expect(google.origin).toBe('https://accounts.google.com')
  expect(google.searchParams.get('client_id')).toBe('test-client')
  expect(google.searchParams.get('redirect_uri')).toBe(`${baseURL}/auth/callback`)
})

test('the upload page is only for people who signed in', async ({ page }) => {
  await page.goto('/app')
  await expect(page).toHaveURL('/')
  expect((await page.request.get('/api/files')).status()).toBe(401)
})
