/**
 * A ZIP of comics opens as a collection: browse folders, search, open a comic
 * inside it (stored, compressed, PDF, a folder of pages, a ZIP inside the
 * ZIP), go back. Uses fixtures/comics/collection/Collection test.zip
 * (scripts/build-collection-fixture.py).
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const zip = join(import.meta.dirname, '../fixtures/comics/collection/Collection test.zip')

const list = (page: Page) => page.getByTestId('collection-list')
const open = async (page: Page, name: string | RegExp) => {
  await list(page).getByRole('button', { name }).click()
  await expect(page.getByTestId('page-image').or(page.getByTestId('page-canvas'))).toBeVisible({ timeout: 60_000 })
}
const back = (page: Page) => page.getByRole('button', { name: /^Back to / }).click()

test.describe('collections', () => {
  test.skip(!existsSync(zip), 'run scripts/build-collection-fixture.py first')
  test.setTimeout(120_000)

  test('browse, search and read comics inside a ZIP of comics', async ({ page }) => {
    await page.goto('/archive')
    await page.getByRole('button', { name: 'Clear page cache' }).click()
    await page.getByTestId('comic-file').setInputFiles(zip)

    // The top level: folders, plus the folder of pages at the root. Debris is ignored.
    const col = page.getByTestId('collection')
    await expect(col.getByRole('heading')).toContainText('Collection test.zip')
    await expect(col.getByRole('heading')).toContainText('5 comics')
    await expect(list(page).getByRole('button')).toHaveText([/Hillman\s*2 comics/, /More\s*1 comic/, /Superworld\s*1 comic/, /Pepper and Carrot 01/])
    await expect(list(page)).not.toContainText('MACOSX')

    // A compressed CBR: unpacked to disk once.
    await list(page).getByRole('button', { name: /Hillman/ }).click()
    await open(page, /Pirates Comics 002/)
    await expect(page.getByTestId('nested-how')).toContainText('unpacked to disk')
    await back(page)

    // A stored CBZ: read in place.
    await open(page, /Pirates Comics 001/)
    await expect(page.getByTestId('nested-how')).toContainText('read in place')
    await page.getByRole('button', { name: 'Next page' }).click()
    await expect(page.getByTestId('page-number')).toHaveText('Page 2 of 52')
    await back(page)

    // Search finds comics in any folder.
    await page.getByTestId('collection-search').fill('mixed')
    await expect(list(page).getByRole('button')).toHaveCount(1)
    await expect(list(page)).toContainText('in Superworld')
    await open(page, /Mixed pages\.pdf/)
    await expect(page.getByTestId('page-number')).toHaveText('Page 1 of 6')
    await back(page)
    await page.getByTestId('collection-search').fill('')

    // Back to the top with the breadcrumb, then a folder of pages.
    await page.getByRole('navigation', { name: 'Where you are in the collection' }).getByRole('button', { name: 'Collection test.zip' }).click()
    await open(page, /Pepper and Carrot 01/)
    await expect(page.getByTestId('nested-how')).toContainText('folder of pages')
    await expect(page.getByTestId('page-number')).toHaveText('Page 1 of 5')
    await back(page)

    // A ZIP of comics inside the ZIP: browse into it and read a solid 7z there.
    await list(page).getByRole('button', { name: /More/ }).click()
    await list(page).getByRole('button', { name: /Inner collection\.zip/ }).click()
    await expect(col.getByRole('heading')).toContainText('Inner collection.zip')
    const crumbs = page.getByRole('navigation', { name: 'Where you are in the collection' })
    await expect(crumbs).toContainText('Collection test.zip')
    await expect(crumbs).toContainText('Inner collection.zip')
    await open(page, /SOLID\.cb7/)
    await expect(page.getByTestId('nested-how')).toContainText('read in place')
    await back(page)

    // Out of the inner ZIP, and the CBR again: reused from disk this time.
    await crumbs.getByRole('button', { name: 'Collection test.zip' }).click()
    await expect(col.getByRole('heading')).toContainText('Collection test.zip')
    await list(page).getByRole('button', { name: /Hillman/ }).click()
    await open(page, /Pirates Comics 002/)
    await expect(page.getByTestId('nested-how')).toContainText('unpacked earlier')
  })
})
