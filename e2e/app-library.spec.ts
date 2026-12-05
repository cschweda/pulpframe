import { expect, test, type Page } from '@playwright/test'

/**
 * Phase 1: add a library, scan it, browse covers, rename and remove it.
 * The library is built in OPFS from the committed colour-test comics (real
 * CBZ, CB7 and PDF files) under comic-style names, plus one broken file,
 * and stands in for the picked folder.
 */
async function makeLibrary(page: Page) {
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    await root.removeEntry('app-e2e-library', { recursive: true }).catch(() => {})
    const lib = await root.getDirectoryHandle('app-e2e-library', { create: true })
    const put = async (dir: FileSystemDirectoryHandle, name: string, data: Blob | Uint8Array) => {
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable()
      await w.write(data as Blob)
      await w.close()
    }
    const get = async (name: string) => (await fetch(`/color-test/${encodeURIComponent(name)}`)).blob()
    const conan = await lib.getDirectoryHandle('Conan the Barbarian', { create: true })
    await put(conan, 'Conan the Barbarian 001 (1970).cbz', await get('Color test.cbz'))
    await put(conan, 'Conan the Barbarian 002 (1971).cb7', await get('Color test.cb7'))
    await put(lib, 'Weird Tales 1934.pdf', await get('Color test.pdf'))
    await put(lib, 'Broken 001.cbz', new Uint8Array([80, 75, 3, 4, 0, 0, 0]))
  })
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('app-e2e-library')
  })
}

async function clearApp(page: Page) {
  // A fresh start: no libraries, empty database.
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) {
      if (name !== 'app-e2e-library') await root.removeEntry(name, { recursive: true }).catch(() => {})
    }
    await new Promise<void>((resolve) => {
      const r = indexedDB.deleteDatabase('pulpframe-handles')
      r.onsuccess = r.onerror = r.onblocked = () => resolve()
    })
  })
}

test('add a library, scan it, browse covers, rename and remove it', async ({ page }) => {
  test.setTimeout(90_000)
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log('browser:', m.text()) })
  page.on('pageerror', e => console.log('pageerror:', e.message))
  await page.goto('/spike')
  await clearApp(page)
  await makeLibrary(page)
  await page.goto('/')

  // Empty home: one clear call to action.
  await expect(page.getByTestId('empty-home')).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('empty-home').getByRole('button', { name: 'Add a library…' }).click()

  // Lands on the library; the scan finishes with three comics and one failure.
  await expect(page).toHaveURL(/\/libraries\//)
  await expect(page.getByTestId('library-summary')).toContainText('3 comics', { timeout: 60_000 })
  await expect(page.getByTestId('scan-failures')).toContainText('Broken 001.cbz')
  const grid = page.getByRole('list', { name: 'Comics in app-e2e-library' })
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
  await page.reload()
  await expect(page.getByRole('list', { name: 'Recently added' }).getByTestId('cover-card')).toHaveCount(3, { timeout: 20_000 })

  // Remove: back to the empty home.
  await page.getByTestId('library-nav').getByRole('link', { name: /War and sword/ }).click()
  await page.getByRole('button', { name: 'Remove' }).click()
  await page.getByRole('button', { name: 'Remove library' }).click()
  await expect(page.getByTestId('empty-home')).toBeVisible()
})
