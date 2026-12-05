import { expect, test } from '@playwright/test'
import { clearApp, gotoApp, makeLibrary } from './app-helpers'

/** Phase 3 step 2: once visited, the app opens and reads local comics with no network. */
test('works offline: open the app, add a library, scan it and read', async ({ page, context }) => {
  await page.goto('/')
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  // The first visit installs the worker; the next load is the one it serves.
  await page.reload()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  await clearApp(page)
  await makeLibrary(page) // reads the test comics over the network, before going offline

  await context.setOffline(true)
  await gotoApp(page, '/')
  await expect(page.getByTestId('empty-home')).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('empty-home').getByRole('button', { name: 'Add a library…' }).click()
  await expect(page).toHaveURL(/\/libraries\//)
  await expect(page.getByTestId('library-summary')).toContainText('3 comics', { timeout: 60_000 })

  // An app route with no file of its own (the reader) loads offline too.
  const libraryUrl = page.url()
  await gotoApp(page, libraryUrl)
  await page.getByTestId('cover-card').filter({ hasText: 'Conan the Barbarian #1' }).click()
  await expect(page.getByTestId('position')).toHaveText(/Page 1 of \d+/, { timeout: 30_000 })
  await expect(page.getByTestId('page-image')).toHaveAttribute('src', /^blob:/)
  await gotoApp(page, page.url())
  await expect(page.getByTestId('position')).toHaveText(/Page 1 of \d+/, { timeout: 30_000 })

  await gotoApp(page, '/settings')
  await expect(page.getByTestId('offline-state')).toContainText('works without a network connection')
})

test('the web app manifest and icons are served', async ({ request }) => {
  const manifest = await (await request.get('/manifest.webmanifest')).json()
  expect(manifest).toMatchObject({ name: 'PulpFrame', display: 'standalone', start_url: '/' })
  for (const icon of manifest.icons) expect((await request.get(icon.src)).ok()).toBe(true)
})
