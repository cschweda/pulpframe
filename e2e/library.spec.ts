import { expect, test } from '@playwright/test'
import { watchErrors } from './helpers'

/**
 * Builds a small library in OPFS (fake comic files are enough: the scanner only
 * reads names, sizes and dates) and stands it in for the picked folder.
 */
async function makeLibrary(page: import('@playwright/test').Page) {
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    await root.removeEntry('e2e-library', { recursive: true }).catch(() => {})
    const lib = await root.getDirectoryHandle('e2e-library', { create: true })
    const write = async (dir: FileSystemDirectoryHandle, name: string, bytes: number) => {
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable()
      await w.write(new Uint8Array(bytes))
      await w.close()
    }
    const sgt = await lib.getDirectoryHandle('Sgt Rock', { create: true })
    await write(sgt, 'Sgt Rock 010.cbr', 2000)
    await write(sgt, 'Sgt Rock 2.cbz', 1000)
    await write(sgt, '._Sgt Rock 2.cbz', 10) // macOS resource fork: must be skipped
    await write(lib, 'Weird Tales 1934.pdf', 3000)
    await write(lib, 'notes.txt', 5)
    const scans = await lib.getDirectoryHandle('Loose scans', { create: true })
    await write(scans, 'page 1.jpg', 100)
    await write(scans, 'page 2.jpg', 100)
    await write(scans, 'page 10.jpg', 100)
  })
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('e2e-library')
  })
}

test('add a library, scan it, and reconnect after reload', async ({ page }) => {
  const errors = watchErrors(page)
  await page.goto('/library')
  await makeLibrary(page)
  await page.reload()

  await page.getByLabel('Library name (optional)').fill('War comics')
  await page.getByRole('button', { name: 'Add library…' }).click()
  const table = page.getByRole('table', { name: 'Comics in War comics' })
  await expect(table).toBeVisible()
  await expect(page.getByTestId('scan-summary')).toContainText('4 comics')

  const paths = await table.locator('tbody tr td:first-child').allTextContents()
  // Natural order, image folder detected, resource fork and notes.txt skipped.
  expect(paths).toEqual(['Loose scans', 'Sgt Rock/Sgt Rock 2.cbz', 'Sgt Rock/Sgt Rock 010.cbr', 'Weird Tales 1934.pdf'])
  await expect(table.getByText('(3 images)')).toBeVisible()

  // Simulate Chrome dropping the permission between visits: queryPermission says
  // "prompt" until requestPermission is called from the Reconnect button.
  await page.addInitScript(() => {
    let granted = false
    const proto = FileSystemHandle.prototype as any
    proto.queryPermission = async () => granted ? 'granted' : 'prompt'
    proto.requestPermission = async () => { granted = true; return 'granted' }
  })
  await page.reload()
  await expect(page.getByText('needs reconnect')).toBeVisible()
  await expect(table).toBeHidden()
  await page.getByRole('button', { name: 'Reconnect libraries' }).click()
  await expect(page.getByText('connected', { exact: true })).toBeVisible()
  await expect(page.getByTestId('scan-summary')).toContainText('4 comics')

  // Adding the same folder again doesn't create a duplicate library.
  await page.getByRole('button', { name: 'Add library…' }).click()
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(1)

  await page.screenshot({ path: 'test-results/library-page.png' })
  expect(errors).toEqual([])
})
