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
  await page.keyboard.press('v')
  await page.keyboard.press('l')
  await expect(page.getByTestId('panel-position')).toHaveCount(0)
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

test('panel maps: import a file, keep my corrections unless asked, export', async ({ page }) => {
  await page.goto('/spike')
  await clearApp(page)
  await gotoApp(page, '/settings')
  const map = (panels: number[][], source: string) => ({
    fingerprint: 'fpd-test', pageIndex: 0, pageName: 'p01.jpg', wholePage: false, source, detectorVersion: null, updatedAt: '2026-12-05T00:00:00Z',
    panels: panels.map(([x, y, w, h]) => ({ x, y, w, h })), views: panels.map(([x, y, w, h]) => ({ x, y, w, h })), uncertain: false, byBalloons: false,
  })
  const file = (maps: unknown[]) => ({ name: 'maps.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'pulpframe-panel-maps', version: 1, exportedAt: 'x', maps })) })
  const input = page.getByTestId('import-maps-file')
  const message = page.getByTestId('settings-message')
  await expect(page.getByTestId('map-count')).toContainText('0 pages have panels saved') // the database is open

  await input.setInputFiles(file([map([[0, 0, 1, 0.5], [0, 0.5, 1, 0.5]], 'edited')]))
  await expect(message).toHaveText('Panel maps imported: 1 added, 0 replaced, 0 kept as they were.')
  await expect(page.getByTestId('map-count')).toContainText('1 pages have panels saved, 1 of them corrected by you.')
  // Another correction for the same page: mine is kept unless I say otherwise.
  const other = file([map([[0, 0, 1, 1]], 'edited')])
  await input.setInputFiles(other)
  await expect(message).toHaveText('Panel maps imported: 0 added, 0 replaced, 1 kept as they were.')
  await page.getByRole('checkbox', { name: 'Let imported corrections replace mine' }).click()
  await input.setInputFiles(other)
  await expect(message).toHaveText('Panel maps imported: 0 added, 1 replaced, 0 kept as they were.')
  await input.setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"nope":1}') })
  await expect(message).toContainText('Not imported: This file isn\'t a PulpFrame panel-map file')

  const dl = page.waitForEvent('download')
  await page.getByTestId('export-maps').click()
  const out = JSON.parse(readFileSync(await (await dl).path(), 'utf8'))
  expect(out.maps).toHaveLength(1)
  expect(out.maps[0]).toMatchObject({ fingerprint: 'fpd-test', source: 'edited', panels: [{ x: 0, y: 0, w: 1, h: 1 }] })
})
