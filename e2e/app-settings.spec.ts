import { readFileSync } from 'node:fs'
import { expect } from '@playwright/test'
import { clearApp, gotoApp, makeLibrary, test } from './app-helpers'

/** Phase 1 step 6 (design.md §12): reading defaults, page cache, backup and restore. */
test('settings: reading defaults, cache, backup round trip', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/spike')
  await clearApp(page)
  await makeLibrary(page)
  await gotoApp(page, '/')
  await page.getByTestId('empty-home').getByRole('button', { name: 'Add a library…' }).click()
  await expect(page).toHaveURL(/\/libraries\//)
  await expect(page.getByTestId('library-summary')).toContainText('3 comics', { timeout: 60_000 })
  const libraryUrl = page.url()

  // A reading default set here is what the reader opens with.
  await page.getByRole('link', { name: 'Settings' }).click()
  await page.getByRole('switch', { name: 'Two pages side by side' }).click()
  // Single-key shortcuts off (WCAG 2.1.4): letters do nothing in the reader, arrows still turn.
  await page.getByRole('switch', { name: 'Single-key shortcuts' }).click()
  await expect(page.getByTestId('cache-info')).toContainText(/comics?/)
  await gotoApp(page, libraryUrl)
  await page.getByTestId('cover-card').filter({ hasText: 'Conan the Barbarian #1' }).click()
  const position = page.getByTestId('position')
  await expect(position).toHaveText('Page 1 of 11', { timeout: 20_000 })
  await page.keyboard.press('+')
  await page.keyboard.press('l')
  await expect(page.getByTestId('zoom-percent')).toHaveText('100%')
  await expect(position).toHaveText('Page 1 of 11')
  await page.keyboard.press('ArrowRight')
  await expect(position).toHaveText('Pages 2–3 of 11')
  await page.waitForTimeout(600)

  // Save a backup at page 2.
  await gotoApp(page, '/settings')
  const download = page.waitForEvent('download')
  await page.getByTestId('export').click()
  const file = await (await download).path()
  await expect(page.getByTestId('settings-message')).toContainText('Backup saved')

  // Finish the comic, then restore: progress goes back to page 2.
  await gotoApp(page, libraryUrl)
  await page.getByTestId('cover-card').filter({ hasText: 'Conan the Barbarian #1' }).click()
  await expect(position).toHaveText(/Pages? 2/, { timeout: 20_000 })
  await page.keyboard.press('End')
  await page.waitForTimeout(600)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('cover-card').filter({ hasText: 'Conan the Barbarian #1' })).toContainText('Finished')

  await gotoApp(page, '/settings')
  await page.getByTestId('restore-file').setInputFiles(file)
  await page.getByTestId('confirm-restore').click()
  await expect(page.getByTestId('settings-message')).toContainText('Backup restored')
  await expect(page.getByRole('switch', { name: 'Two pages side by side' })).toBeChecked()
  await gotoApp(page, libraryUrl)
  await expect(page.getByTestId('cover-card').filter({ hasText: 'Conan the Barbarian #1' })).toContainText('Page 2 of 11', { timeout: 20_000 })

  // Reading the CB7 unpacks it into the page cache; Clear empties it.
  await page.getByTestId('cover-card').filter({ hasText: 'Conan the Barbarian #2' }).click()
  await expect(position).toHaveText(/Page 1 of 11/, { timeout: 20_000 })
  await page.waitForTimeout(1500)
  await gotoApp(page, '/settings')
  await expect(page.getByTestId('cache-info')).toContainText('in 1 comic')
  await page.getByRole('button', { name: 'Clear the cache' }).click()
  await expect(page.getByTestId('cache-info')).toContainText('in 0 comics')
})

/** Phase 5 step 3: a progress file carries your place to another computer, and merges. */
test('progress file: save it, lose progress, load it back; junk changes nothing', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/spike')
  await clearApp(page)
  await makeLibrary(page)
  await gotoApp(page, '/')
  await page.getByTestId('empty-home').getByRole('button', { name: 'Add a library…' }).click()
  await expect(page.getByTestId('library-summary')).toContainText('3 comics', { timeout: 60_000 })
  const card = (name: RegExp) => page.getByTestId('cover-card').filter({ hasText: name })

  // Read Conan #1 to page 4.
  await card(/Conan the Barbarian #1/).click()
  await expect(page.getByTestId('position')).toHaveText('Page 1 of 11', { timeout: 20_000 })
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('position')).toHaveText('Page 4 of 11')
  await page.getByRole('link', { name: 'Back to the library' }).click()
  await expect(card(/Conan the Barbarian #1/)).toContainText('Page 4 of 11')

  // Save the progress file.
  await page.getByRole('link', { name: 'Settings' }).click()
  const download = page.waitForEvent('download')
  await page.getByTestId('progress-save').click()
  const file = await (await download).path()
  expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ pulpframe: 'progress', version: 1 })

  // Mark it as unread here. That's a choice, dated now: the older file doesn't undo it (red/blue audit 2).
  await page.goBack()
  await card(/Conan the Barbarian #1/).click({ button: 'right' })
  await page.getByRole('menu').getByRole('menuitem', { name: 'Mark as read' }).click()
  await card(/Conan the Barbarian #1/).click({ button: 'right' })
  await page.getByRole('menu').getByRole('menuitem', { name: 'Mark as unread' }).click()
  await expect(card(/Conan the Barbarian #1/)).toContainText('Unread')
  await page.getByRole('link', { name: 'Settings' }).click()
  await page.getByTestId('progress-file').setInputFiles(file)
  await expect(page.getByTestId('settings-message')).toContainText('0 comics brought up to date, 1 already up to date')
  await page.goBack()
  await expect(card(/Conan the Barbarian #1/)).toContainText('Unread')

  // The same place, read later on another computer: its file brings it back.
  const later = JSON.parse(readFileSync(file, 'utf8')) as { progress: { updatedAt: string }[] }
  for (const e of later.progress) e.updatedAt = new Date().toISOString()
  await page.getByRole('link', { name: 'Settings' }).click()
  await page.getByTestId('progress-file').setInputFiles({ name: 'later.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(later)) })
  await expect(page.getByTestId('settings-message')).toContainText('Progress loaded: 1 comic brought up to date')
  await page.goBack()
  await expect(card(/Conan the Barbarian #1/)).toContainText('Page 4 of 11')

  // Something that isn't a progress file changes nothing.
  await page.getByRole('link', { name: 'Settings' }).click()
  await page.getByTestId('progress-file').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"pulpframe":"backup"}') })
  await expect(page.getByTestId('settings-message')).toContainText('couldn’t be loaded, and nothing was changed')
})
