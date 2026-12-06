import { expect, type Page } from '@playwright/test'
import { clearApp, gotoApp, makeLibrary, test } from './app-helpers'

/**
 * Phase 5 step 4: sync. Two browser contexts are two computers (each has its
 * own storage): one turns sync on, the other enters its code, and progress
 * crosses over through the sync service (apps/sync, started by the config).
 */
async function computerWithLibrary(page: Page) {
  await page.goto('/spike')
  await clearApp(page)
  await makeLibrary(page)
  await gotoApp(page, '/')
  await page.getByTestId('empty-home').getByRole('button', { name: 'Add a library…' }).click()
  await expect(page.getByTestId('library-summary')).toContainText('3 comics', { timeout: 60_000 })
}
const card = (page: Page, name: RegExp) => page.getByTestId('cover-card').filter({ hasText: name })

test('sync: two computers, one code, progress moves both ways; the status light shows the service', async ({ page, browser, baseURL }) => {
  test.setTimeout(180_000)
  await computerWithLibrary(page)

  // The status light: the service is up.
  await expect(page.getByTestId('server-status')).toHaveAttribute('data-status', 'ok', { timeout: 20_000 })

  // Computer one reads Conan #1 to page 4, then turns sync on.
  await card(page, /Conan the Barbarian #1/).click()
  await expect(page.getByTestId('position')).toHaveText('Page 1 of 11', { timeout: 20_000 })
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('position')).toHaveText('Page 4 of 11')
  await page.getByRole('link', { name: 'Back to the library' }).click()
  await page.getByRole('link', { name: 'Settings' }).click()
  await page.getByTestId('sync-on').click()
  await expect(page.getByTestId('settings-message')).toContainText('Sync is on')
  const code = (await page.getByTestId('sync-code').textContent())!.trim()
  expect(code).toMatch(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/)

  // Computer two: its own storage, the same comics, no progress. It enters the code.
  const other = await browser.newContext({ baseURL })
  const two = await other.newPage()
  try {
    await computerWithLibrary(two)
    await expect(card(two, /Conan the Barbarian #1/)).toContainText('Unread')
    await two.getByRole('link', { name: 'Settings' }).click()
    await two.getByTestId('sync-code-input').fill(code.toLowerCase().replace(/-/g, ' '))
    await two.getByTestId('sync-join').click()
    await expect(two.getByTestId('settings-message')).toContainText('1 comic brought up to date')
    await two.goBack()
    await expect(card(two, /Conan the Barbarian #1/)).toContainText('Page 4 of 11')

    // Computer two finishes Conan #2; computer one gets it on its next sync.
    await card(two, /Conan the Barbarian #2/).click({ button: 'right' })
    await two.getByRole('menu').getByRole('menuitem', { name: 'Mark as read' }).click()
    await two.getByRole('link', { name: 'Settings' }).click()
    await two.getByTestId('sync-now').click()
    await expect(two.getByTestId('settings-message')).toContainText('Synced')
  } finally {
    await other.close()
  }
  await page.getByTestId('sync-now').click()
  await expect(page.getByTestId('settings-message')).toContainText('1 comic brought up to date')
  await page.goBack()
  await expect(card(page, /Conan the Barbarian #2/).getByTestId('read-badge')).toBeVisible()

  // The status page says sync is on here.
  await page.getByTestId('server-status').click()
  await expect(page.getByTestId('status-verdict')).toHaveText('Online')
  await expect(page.getByTestId('status-sync')).toContainText('On')

  // Deleting the synced progress: gone from the service, and off here; progress here stays.
  await page.getByRole('link', { name: 'Settings' }).click()
  await page.getByTestId('sync-forget').click()
  await page.getByTestId('confirm-forget').click()
  await expect(page.getByTestId('settings-message')).toContainText('deleted from the sync service')
  await expect(page.getByTestId('sync-on')).toBeVisible()
  await page.getByTestId('sync-code-input').fill(code)
  await page.getByTestId('sync-join').click()
  await expect(page.getByTestId('settings-message')).toContainText('Nothing was stored under that code')
})

test('sync: a mistyped code is refused, and nothing changes', async ({ page }) => {
  await page.goto('/spike')
  await clearApp(page)
  await gotoApp(page, '/settings')
  await page.getByTestId('sync-code-input').fill('ABCD-1234')
  await page.getByTestId('sync-join').click()
  await expect(page.getByTestId('settings-message')).toContainText('That isn’t a sync code: a sync code has 32 letters and digits')
  await expect(page.getByTestId('sync-on')).toBeVisible()
})
