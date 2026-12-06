import { expect } from '@playwright/test'
import { clearApp, gotoApp, makeLibrary, test } from './app-helpers'

/** Phase 1: add a library, scan it, browse covers, rename and remove it. */

test('add a library, scan it, browse covers, rename and remove it', async ({ page }) => {
  test.setTimeout(90_000)
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log('browser:', m.text()) })
  page.on('pageerror', e => console.log('pageerror:', e.message))
  await page.goto('/spike')
  await clearApp(page)
  await makeLibrary(page)
  await gotoApp(page, '/')

  // Empty home: one clear call to action.
  await expect(page.getByTestId('empty-home')).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('empty-home').getByRole('button', { name: 'Add a library…' }).click()

  // Lands on the library; the scan finishes with three comics and one failure.
  await expect(page).toHaveURL(/\/libraries\//)
  await expect(page.getByTestId('library-summary')).toContainText('3 comics', { timeout: 60_000 })
  await expect(page.getByTestId('scan-failures')).toContainText('Broken 001.cbz')
  // The list of files that couldn't be read can be put away.
  await page.getByTestId('scan-failures').getByRole('button', { name: 'Close' }).click()
  await expect(page.getByTestId('scan-failures')).toBeHidden()
  const grid = page.getByRole('grid', { name: 'Comics in app-e2e-library' })
  await expect(grid.getByTestId('cover-card')).toHaveText([
    /Conan the Barbarian #1 \(1970\)/,
    /Conan the Barbarian #2 \(1971\)/,
    /Weird Tales \(1934\)/,
  ])
  // Covers come from the scan's thumbnails.
  await expect(grid.locator('img').first()).toHaveAttribute('src', /^blob:/)
  await expect(page.getByTestId('announce')).toContainText('3 comics')
  await expect(page.getByTestId('library-nav')).toContainText('app-e2e-library')

  // A rescan reads nothing again.
  await page.getByRole('button', { name: 'Rescan' }).click()
  await expect(page.getByTestId('announce')).toContainText(/app-e2e-library: 3 comics(?!, \d+ new)/, { timeout: 30_000 })

  // Rename.
  await page.getByRole('button', { name: 'Rename' }).click()
  await page.getByRole('dialog').getByLabel('Name').fill('War and sword')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByTestId('library-nav')).toContainText('War and sword')

  // All comics and Recently added.
  await page.getByRole('link', { name: 'All comics' }).click()
  await expect(page.getByTestId('count')).toHaveText('3 comics')
  await page.getByRole('link', { name: 'Home' }).first().click()
  await expect(page.getByRole('list', { name: 'Recently added' }).getByTestId('cover-card')).toHaveCount(3)

  // Survives a reload (the database is in OPFS).
  await gotoApp(page, page.url())
  await expect(page.getByRole('list', { name: 'Recently added' }).getByTestId('cover-card')).toHaveCount(3, { timeout: 20_000 })

  // The library page's Remove asks first; Cancel keeps the library.
  const navLink = page.getByTestId('library-nav').getByRole('link', { name: /War and sword/ })
  await navLink.click()
  await page.getByTestId('library-remove').click()
  await expect(page.getByRole('dialog')).toContainText('Remove “War and sword”?')
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()

  // The sidebar's library menu, from the keyboard (Shift+F10) and by right-click.
  await navLink.focus()
  await page.keyboard.press('Shift+F10')
  await expect(page.getByRole('menu')).toContainText('Rescan')
  await page.keyboard.press('Escape')
  await page.getByRole('link', { name: 'Home' }).first().click()
  await navLink.click({ button: 'right' })
  await page.getByRole('menuitem', { name: /Rescan/ }).click()
  await expect(page.getByTestId('announce')).toContainText(/War and sword: 3 comics/, { timeout: 30_000 })

  // Remove from the menu: the library goes, its comics with it, back to the empty home.
  await navLink.click({ button: 'right' })
  await page.getByRole('menuitem', { name: /Remove library/ }).click()
  await page.getByTestId('library-remove-confirm').click()
  await expect(page.getByTestId('empty-home')).toBeVisible()
  await expect(page.getByTestId('library-nav')).not.toContainText('War and sword')
})

test('browse: group, search, filter, arrow keys, continue reading', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto('/spike')
  await clearApp(page)
  await makeLibrary(page)
  await gotoApp(page, '/')
  await page.getByTestId('empty-home').getByRole('button', { name: 'Add a library…' }).click()
  await expect(page).toHaveURL(/\/libraries\//)
  await expect(page.getByTestId('library-summary')).toContainText('3 comics', { timeout: 60_000 })
  await page.getByRole('link', { name: 'All comics' }).click()
  await expect(page).toHaveURL(/\/all$/)

  // Grouped by series by default.
  await expect(page.getByTestId('section-heading')).toHaveText(['Conan the Barbarian (2)', 'Weird Tales (1)'])
  const grid = page.getByRole('grid', { name: 'All comics' })

  // Search narrows it; the URL keeps it.
  await page.getByRole('searchbox', { name: 'Search comics' }).fill('conan 2')
  await expect(grid.getByTestId('cover-card')).toHaveText([/Conan the Barbarian #2/])
  await expect(page.getByTestId('count')).toHaveText('1 of 3 comics')
  await expect(page).toHaveURL(/q=conan/)
  await page.getByRole('searchbox', { name: 'Search comics' }).fill('')

  // Group by folder.
  await page.getByTestId('group').click()
  await page.getByRole('option', { name: 'By folder' }).click()
  await expect(page.getByTestId('section-heading')).toHaveText(['app-e2e-library (1)', 'app-e2e-library / Conan the Barbarian (2)'])

  // One tab stop; arrows move between covers.
  await page.getByTestId('group').click()
  await page.getByRole('option', { name: 'No groups' }).click()
  await grid.getByTestId('cover-card').first().focus()
  await page.keyboard.press('ArrowRight')
  await expect(grid.getByTestId('cover-card').nth(1)).toBeFocused()
  await expect(grid.getByTestId('cover-card').nth(0)).toHaveAttribute('tabindex', '-1')
  await page.keyboard.press('End')
  await expect(grid.getByTestId('cover-card').nth(2)).toBeFocused()

  // Read a few pages: Continue reading on Home, and the In progress filter.
  await page.keyboard.press('Home')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('position')).toHaveText('Page 1 of 11', { timeout: 20_000 })
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(600)
  await gotoApp(page, '/')
  await expect(page.getByRole('list', { name: 'Continue reading' }).getByTestId('cover-card')).toHaveText([/Conan the Barbarian #1.*Page 3 of 11/])
  await expect(page.getByTestId('unread-link')).toHaveText('2 unread comics')
  await page.getByTestId('unread-link').click()
  await expect(page.getByRole('grid', { name: 'All comics' }).getByTestId('cover-card')).toHaveCount(2)
})
