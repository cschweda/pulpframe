import { existsSync } from 'node:fs'
import { expect } from '@playwright/test'
import { clearApp, gotoApp, test } from './app-helpers'

/** Phase 1 step 7: the demo library, read over HTTP (fixtures/demo, made by scripts/build-demo.py). */
test('try the demo: scan over HTTP, credits, read a page', async ({ page }) => {
  test.skip(!existsSync('fixtures/demo/manifest.json'), 'run scripts/build-demo.py first')
  test.setTimeout(180_000)
  await page.goto('/spike')
  await clearApp(page)
  await gotoApp(page, '/')
  await page.getByTestId('try-demo').click()
  await expect(page).toHaveURL(/\/libraries\/http-/)
  await expect(page.getByTestId('library-summary')).toContainText('4 comics', { timeout: 150_000 })
  await expect(page.getByTestId('credits')).toContainText('Public Domain Mark')
  await expect(page.getByRole('navigation').getByRole('link', { name: /PulpFrame demo/ })).toBeVisible()

  await page.getByTestId('cover-card').filter({ hasText: 'Pirates Comics #2' }).click()
  await expect(page.getByTestId('position')).toHaveText(/Page 1 of \d+/, { timeout: 30_000 })
  await expect(page.getByTestId('page-image')).toHaveAttribute('src', /^blob:/)

  // The demo is remembered: Try the demo isn't offered again, and a reload keeps it.
  await gotoApp(page, '/')
  await expect(page.getByTestId('try-demo')).toHaveCount(0)
})

/** Without the demo library (a fresh clone), Try the demo adds the sample comic that comes with PulpFrame (samples/). */
test('try the demo: the sample comic, where the demo library isn’t built', async ({ page }) => {
  test.skip(existsSync('fixtures/demo/manifest.json'), 'the demo library is built here (move fixtures/demo aside to run this)')
  test.setTimeout(90_000)
  await page.goto('/spike')
  await clearApp(page)
  await gotoApp(page, '/')
  await expect(page.getByTestId('empty-home')).toContainText('Pirates Comics')
  await page.getByTestId('try-demo').click()
  await expect(page).toHaveURL(/\/libraries\/http-/)
  await expect(page.getByTestId('library-summary')).toContainText('1 comic', { timeout: 60_000 })
  await expect(page.getByTestId('credits')).toContainText('public domain')
  await page.getByTestId('cover-card').first().click()
  await expect(page.getByTestId('position')).toHaveText('Page 1 of 10', { timeout: 30_000 })
  await expect(page.getByTestId('page-image')).toHaveAttribute('src', /^blob:/)
})
