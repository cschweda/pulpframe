/**
 * Goal 4: SQLite-WASM in OPFS behind the Store interface, one owning tab.
 * Each Playwright test gets a fresh browser context, so a fresh database.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const ready = (page: Page) => expect(page.getByTestId('db-info')).toBeVisible({ timeout: 30_000 })
const rows = (page: Page) => page.getByTestId('libraries').locator('tbody tr')

async function save(page: Page, name: string) {
  await page.getByTestId('library-name').fill(name)
  await page.getByRole('button', { name: /Save a library/ }).click()
  await expect(rows(page).filter({ hasText: name })).toHaveCount(1)
}

test.describe('local database', () => {
  test('saves a record that survives a reload', async ({ page }) => {
    await page.goto('/store')
    await ready(page)
    await expect(page.getByTestId('db-info')).toContainText(/version \d+ \(just migrated: 1, 2(, \d+)*\)/)
    await save(page, 'Conan shelf')
    await expect(rows(page).filter({ hasText: 'Conan shelf' })).toContainText('page 13')
    await page.reload()
    await ready(page)
    await expect(page.getByTestId('db-info')).not.toContainText('just migrated')
    await expect(rows(page).filter({ hasText: 'Conan shelf' })).toContainText('page 13')
    // Constraints hold through the Store: deleting the library removes its issue too.
    await page.getByRole('button', { name: 'Delete Conan shelf' }).click()
    await expect(page.getByText('No libraries saved yet.')).toBeVisible()
  })

  test('one tab at a time: "Use here", and taking over when the owner closes', async ({ context }) => {
    const first = await context.newPage()
    await first.goto('/store')
    await ready(first)
    await save(first, 'From the first tab')

    const second = await context.newPage()
    await second.goto('/store')
    const banner = second.getByTestId('other-tab')
    await expect(banner).toContainText('PulpFrame is open in another tab')
    await expect(second.getByTestId('db-info')).toHaveCount(0)

    // "Use here" moves the database to the second tab, data and all.
    await banner.getByRole('button', { name: 'Use here' }).click()
    await ready(second)
    await expect(rows(second).filter({ hasText: 'From the first tab' })).toHaveCount(1)
    await expect(first.getByTestId('other-tab')).toBeVisible()
    await save(second, 'From the second tab')

    // And back again.
    await first.getByTestId('other-tab').getByRole('button', { name: 'Use here' }).click()
    await ready(first)
    await expect(rows(first)).toHaveCount(2)
    await expect(second.getByTestId('other-tab')).toBeVisible()

    // Closing the owner hands the database to the waiting tab without a click.
    await first.close()
    await ready(second)
    await expect(rows(second)).toHaveCount(2)
  })

  test('exports a backup and restores it', async ({ page }) => {
    await page.goto('/store')
    await ready(page)
    await save(page, 'Backed up')
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export backup' }).click()
    const file = await (await download).path()
    expect(readFileSync(file).subarray(0, 16).toString('latin1')).toBe('SQLite format 3\0')

    await page.getByRole('button', { name: 'Delete Backed up' }).click()
    await expect(page.getByText('No libraries saved yet.')).toBeVisible()
    await page.getByTestId('import-backup').setInputFiles(file)
    await expect(rows(page).filter({ hasText: 'Backed up' })).toHaveCount(1)

    // Something that isn't a database is refused, and the data stays.
    await page.getByTestId('import-backup').setInputFiles({ name: 'nope.sqlite3', mimeType: 'application/octet-stream', buffer: Buffer.from('not a database at all, just text that is long enough') })
    await expect(page.getByRole('alert')).toContainText('isn’t a backup PulpFrame can use')
    await expect(rows(page).filter({ hasText: 'Backed up' })).toHaveCount(1)

    // Red/blue audit D1: a backup from a "newer" PulpFrame (user_version 99, at byte 60 of the
    // header) used to replace the database and then fail, for good. Now it's refused first.
    const newer = Buffer.from(readFileSync(file))
    newer.writeUInt32BE(99, 60)
    await page.getByTestId('import-backup').setInputFiles({ name: 'newer.sqlite3', mimeType: 'application/octet-stream', buffer: newer })
    await expect(page.getByRole('alert')).toContainText('newer PulpFrame')
    await expect(rows(page).filter({ hasText: 'Backed up' })).toHaveCount(1)
    await page.reload()
    await ready(page)
    await expect(rows(page).filter({ hasText: 'Backed up' })).toHaveCount(1)
  })

  test('speed: 10,000 issues', async ({ page }) => {
    test.setTimeout(120_000)
    await page.goto('/store')
    await ready(page)
    await page.getByRole('button', { name: /Insert 10,000 issues/ }).click()
    await expect(page.getByTestId('bench')).toBeVisible({ timeout: 100_000 })
    const bench = JSON.parse((await page.getByTestId('bench').textContent())!)
    const persisted = (await page.getByTestId('persisted').textContent())!.trim()
    const openedIn = (await page.getByTestId('db-info').textContent())!.match(/Opened in(\d+) ms/)?.[1]
    console.log('database benchmark', bench, '\nopened in', openedIn, 'ms; persisted:', persisted)
    mkdirSync(join(import.meta.dirname, '../test-results'), { recursive: true })
    writeFileSync(join(import.meta.dirname, '../test-results/store-bench.json'), JSON.stringify({ ...bench, openMs: Number(openedIn), persisted }, null, 2))
    expect(bench.rows).toBe(10_000)
    expect(bench.batchMs).toBeLessThan(5000)
    expect(bench.lookupAvgMs).toBeLessThan(20)
  })
})
