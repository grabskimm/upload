import { randomBytes } from 'node:crypto'
import { expect } from '@playwright/test'
import { photoWithLocation } from '../test/fixtures/photo'
import { shortVideo } from '../test/fixtures/video'
import { emailOf } from './people'
import { chooseFiles, download, progress, sentFiles, signIn, test, type TestFile } from './helpers'

const MB = 1024 * 1024
const photo: TestFile = { name: 'IMG_0001.JPG', mimeType: 'image/jpeg', buffer: Buffer.from(photoWithLocation) }
const textFile = (name: string): TestFile => ({ name, mimeType: 'text/plain', buffer: Buffer.from(`This is ${name}`) })

test('a photo keeps its date, location and every byte', async ({ page }) => {
  await signIn(page, 'photos')
  await expect(sentFiles(page)).toContainText('Files you send from')

  await chooseFiles(page, [photo], 'photos')
  await expect(progress(page)).toContainText('1 file sent')
  await expect(progress(page)).toContainText('1 photo with date and location')

  await sentFiles(page).getByRole('button', { name: photo.name }).click()
  const viewer = page.getByRole('dialog', { name: photo.name })
  await expect(viewer).toContainText('1 May 2024, 10:20')
  await expect(viewer).toContainText('Example Phone 1')
  await expect(viewer.getByRole('link', { name: '31.7767, 35.2345' })).toHaveAttribute('href', /query=31\.776700,35\.234500$/)
  const image = viewer.getByRole('img', { name: photo.name })
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0)

  const file = await download(page)
  expect(file.name).toBe(photo.name)
  expect(file.bytes.equals(photo.buffer)).toBe(true)
})

test('a video shows a still picture and its length', async ({ page }) => {
  await signIn(page, 'video')
  await chooseFiles(page, [{ name: 'clip.webm', mimeType: 'video/webm', buffer: Buffer.from(shortVideo) }], 'photos')
  await expect(progress(page)).toContainText('1 file sent')

  const tile = sentFiles(page).getByRole('button', { name: 'clip.webm' })
  await expect(tile).toContainText('0:03')
  await expect.poll(() => tile.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(160)

  await tile.click()
  const video = page.getByRole('dialog', { name: 'clip.webm' }).locator('video')
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.readyState)).toBeGreaterThan(0)
})

test('other files can be sent, found again later, and signed out from', async ({ page }) => {
  await signIn(page, 'files')
  const files = [textFile('Notes for שבת.txt'), textFile('list.csv')]
  await chooseFiles(page, files)
  await expect(progress(page)).toContainText('2 files sent')

  await page.reload()
  await expect(sentFiles(page)).toContainText('2 files')
  await sentFiles(page).getByRole('button', { name: files[0]!.name }).click()
  const file = await download(page)
  // Playwright's WebKit saves spaces as underscores. The Worker tests check the exact header.
  expect([files[0]!.name, files[0]!.name.replaceAll(' ', '_')]).toContain(file.name)
  expect(file.bytes.equals(files[0]!.buffer)).toBe(true)

  await page.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL('/')
  await page.goto('/app')
  await expect(page).toHaveURL('/')
})

test('files can be sent to a folder and found there', async ({ page }) => {
  await signIn(page, 'folders')
  await chooseFiles(page, [textFile('loose.txt')])
  await expect(progress(page)).toContainText('1 file sent')

  await page.getByRole('button', { name: 'New folder' }).click()
  await page.getByRole('button', { name: 'Create' }).click()
  await expect(page.getByRole('alert')).toHaveText('Please type a name for the folder.')
  await page.getByLabel('Folder name').fill('Wedding / 2026')
  await page.keyboard.press('Enter')
  const choice = page.getByLabel('Send to folder')
  await expect(choice).toHaveValue('Wedding _ 2026')
  await expect(sentFiles(page)).toContainText('Files you send now go into this folder')

  await chooseFiles(page, [textFile('invitation.txt'), textFile('list.txt')])
  await expect(sentFiles(page)).toContainText('2 files')
  await expect(sentFiles(page).getByRole('button', { name: 'loose.txt' })).toBeHidden()

  // The folder stays open after a reload, so an interrupted upload goes on in the same place.
  await page.reload()
  await expect(choice).toHaveValue('Wedding _ 2026')
  await expect(sentFiles(page).getByRole('button', { name: 'list.txt' })).toBeVisible()

  await sentFiles(page).getByRole('button', { name: 'Sent', exact: true }).click()
  await expect(choice).toHaveValue('')
  await expect(sentFiles(page)).toContainText('3 files')
  await expect(sentFiles(page).getByRole('button', { name: 'loose.txt' })).toBeVisible()
  await expect(sentFiles(page).getByRole('button', { name: 'list.txt' })).toBeHidden()
  await sentFiles(page).getByRole('button', { name: 'Wedding _ 2026 2 files' }).click()
  await expect(sentFiles(page).getByRole('button', { name: 'invitation.txt' })).toBeVisible()

  // A name that differs only in capitals opens the folder that is there.
  await choice.selectOption('No folder')
  await page.getByRole('button', { name: 'New folder' }).click()
  await page.getByLabel('Folder name').fill('wedding _ 2026')
  await page.getByRole('button', { name: 'Create' }).click()
  await expect(choice).toHaveValue('Wedding _ 2026')
})

test('an admin finds everyone’s folders, and others don’t', async ({ page }) => {
  await signIn(page, 'sender')
  await expect(page.getByRole('link', { name: 'All files' })).toBeHidden()
  await page.goto('/admin')
  await expect(page).toHaveURL('/app')
  await chooseFiles(page, [textFile('loose.txt')])
  await expect(progress(page)).toContainText('1 file sent')
  await page.getByRole('button', { name: 'New folder' }).click()
  await page.getByLabel('Folder name').fill('Wedding')
  await page.keyboard.press('Enter')
  await chooseFiles(page, [textFile('invitation.txt')])
  await expect(sentFiles(page).getByRole('button', { name: 'invitation.txt' })).toBeVisible()

  await signIn(page, 'admin')
  await page.getByRole('link', { name: 'All files' }).click()
  const sender = page.getByRole('region', { name: emailOf(test.info().project.name, 'sender') })
  await expect(sender).toContainText('2 files')
  await expect(sender.getByRole('button', { name: 'No folder 1 file' })).toBeVisible()
  await sender.getByRole('button', { name: 'Wedding 1 file' }).click()
  await sentFiles(page).getByRole('button', { name: 'invitation.txt' }).click()
  expect((await download(page)).bytes.toString()).toBe('This is invitation.txt')
  await page.getByRole('button', { name: 'Close' }).click()
  await expect(sentFiles(page).getByRole('button', { name: 'loose.txt' })).toBeHidden()

  await page.getByRole('button', { name: 'Everyone' }).click()
  await expect(sender).toBeVisible()
})

test('files that were already sent are skipped, unless they are wanted twice', async ({ page }) => {
  await signIn(page, 'again')
  await chooseFiles(page, [textFile('one.txt')])
  await expect(progress(page)).toContainText('1 file sent')

  const again: TestFile[] = [textFile('one.txt'), textFile('two.txt')]
  await page.getByTestId('files').evaluate((input: HTMLInputElement) => (input.value = ''))
  await chooseFiles(page, again)
  await expect(progress(page)).toContainText('1 file sent')
  await expect(progress(page)).toContainText('1 file was already sent')
  await expect(sentFiles(page)).toContainText('2 files')

  await page.getByText('1 file was already sent').click()
  await page.getByRole('button', { name: 'Send again anyway' }).click()
  await expect(sentFiles(page)).toContainText('3 files')
})

test('500 files can be sent at once, and one more is refused', async ({ page }) => {
  test.slow()
  await signIn(page, 'limit')
  const files = Array.from({ length: 501 }, (_, index) => textFile(`${index + 1}.txt`))
  await chooseFiles(page, files)
  await expect(page.getByRole('alert')).toHaveText('You chose 501 files. Please choose up to 500 at a time.')
  await expect(progress(page)).toBeHidden()

  await chooseFiles(page, files.slice(0, 500))
  await expect(progress(page)).toContainText('500 files sent', { timeout: 120_000 })
  await expect(sentFiles(page)).toContainText('500 files')

  await page.reload()
  const tiles = sentFiles(page).getByRole('listitem')
  await expect(tiles).not.toHaveCount(0)
  expect(await tiles.count()).toBeLessThan(200)
  await expect(async () => {
    await tiles.last().scrollIntoViewIfNeeded()
    expect(await tiles.count()).toBe(500)
  }).toPass()
})

test.describe('problems on the way', () => {
  test.use({ allowedErrors: /Failed to load resource|due to access control checks/ })

  test('a large file survives a lost connection and a closed page', async ({ page }) => {
    test.slow()
    await signIn(page, 'resume')
    const video: TestFile = { name: 'long.mp4', mimeType: 'video/mp4', buffer: randomBytes(28 * MB) }

    // Part 2 loses its connection once. Part 4 loses it every time, until the page is closed.
    let hasFailed = false
    await page.route('**/parts/2', (route) => {
      if (hasFailed) return route.continue()
      hasFailed = true
      return route.abort('connectionreset')
    })
    await page.route('**/parts/4', (route) => route.abort('connectionreset'))
    await chooseFiles(page, [video], 'photos')
    await expect(progress(page)).toContainText('85%', { timeout: 60_000 })
    expect(hasFailed).toBe(true)

    const newPage = await page.context().newPage()
    await page.close()
    await newPage.goto('/app')

    const parts: string[] = []
    newPage.on('request', (request) => {
      const part = /\/parts\/(\d+)$/.exec(request.url())
      if (part) parts.push(part[1]!)
    })
    await chooseFiles(newPage, [video], 'photos')
    await expect(progress(newPage)).toContainText('1 file sent', { timeout: 60_000 })
    expect(parts).toEqual(['4'])

    await sentFiles(newPage).getByRole('button', { name: video.name }).click()
    const file = await download(newPage)
    expect(file.bytes.equals(video.buffer)).toBe(true)
  })

  test('someone whose sign-in ended is told how to go on', async ({ page }) => {
    await signIn(page, 'signed-out')
    await page.context().clearCookies()
    await chooseFiles(page, [textFile('late.txt')])
    await expect(progress(page)).toContainText('You’ve been signed out')
    await expect(progress(page).getByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/auth/login')
    await expect(page.getByRole('button', { name: 'Photos and videos' })).toBeDisabled()
    await expect(page).toHaveURL('/app')
  })
})
