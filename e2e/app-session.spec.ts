import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { clearApp, gotoApp, makeFolder, makeSessionLibrary, test } from './app-helpers'

/**
 * Phase 3 step 1: Firefox and Safari pick a folder for this visit only
 * (<input webkitdirectory>). Runs in every browser project; in Chromium the
 * kept-folder picker is hidden so the same path is tested there too.
 */
test('read a folder picked for this visit, then pick it again after a reload', async ({ page }) => {
  test.setTimeout(120_000)
  const folder = makeFolder('Session comics')
  try {
    page.on('pageerror', e => console.log('pageerror:', e.message))
    await page.goto('/spike')
    await clearApp(page)
    await makeSessionLibrary(page, folder)
    await gotoApp(page, '/', { pickAgain: false })

    await expect(page.getByTestId('empty-home')).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('empty-home').getByRole('button', { name: 'Add a library…' }).click()
    await expect(page).toHaveURL(/\/libraries\/session-/)
    await expect(page.getByTestId('library-summary')).toContainText('3 comics', { timeout: 60_000 })
    await expect(page.getByTestId('library-nav')).toContainText('Session comics')

    // Read a page and leave a place to resume from.
    await page.getByTestId('cover-card').filter({ hasText: 'Conan the Barbarian #1' }).click()
    await expect(page.getByTestId('position')).toHaveText(/Page 1 of \d+/, { timeout: 30_000 })
    await expect(page.getByTestId('page-image')).toHaveAttribute('src', /^blob:/)
    await page.keyboard.press('ArrowRight')
    await expect(page.getByTestId('position')).toHaveText(/Page 2 of/)
    await page.waitForTimeout(600) // progress is saved 400 ms after the last turn

    // After a reload the folder is gone, but the library, its comics and the place are kept.
    await gotoApp(page, page.url(), { pickAgain: false })
    const again = page.getByRole('button', { name: 'Pick “Session comics” again' })
    await again.click({ timeout: 20_000 })
    await expect(page.getByTestId('position')).toHaveText(/Page 2 of \d+/, { timeout: 30_000 })

    await gotoApp(page, '/all', { pickAgain: false })
    await expect(page.getByTestId('pick-again-banner')).toBeVisible({ timeout: 20_000 })
    await again.click()
    await expect(page.getByTestId('pick-again-banner')).toHaveCount(0)
    await expect(page.getByTestId('count')).toHaveText('3 comics')
    // The rescan after picking again finds nothing new.
    await expect(page.getByTestId('announce')).toContainText(/Session comics: 3 comics(?!, \d+ new)/, { timeout: 30_000 })
  } finally {
    rmSync(join(folder, '..'), { recursive: true, force: true })
  }
})
