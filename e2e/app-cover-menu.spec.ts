import { expect } from '@playwright/test'
import { clearApp, gotoApp, makeLibrary, test } from './app-helpers'

/** The cover menu: right-click (or Shift+F10) a cover to mark it, remove it from PulpFrame, or delete its file. */

test('cover menu: mark read, remove from PulpFrame and bring back, delete the file', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Deleting needs a folder the app can write to (Chrome, Edge)')
  test.setTimeout(90_000)
  await page.goto('/spike')
  await clearApp(page)
  await makeLibrary(page)
  await gotoApp(page, '/')
  await page.getByTestId('empty-home').getByRole('button', { name: 'Add a library…' }).click()
  await expect(page.getByTestId('library-summary')).toContainText('3 comics', { timeout: 60_000 })
  const grid = page.getByRole('grid', { name: 'Comics in app-e2e-library' })
  const card = (name: RegExp) => grid.getByTestId('cover-card').filter({ hasText: name })
  const menu = page.getByRole('menu')

  // Right-click, mark as read.
  await card(/Conan the Barbarian #1/).click({ button: 'right' })
  await expect(menu).toContainText('Conan the Barbarian #1 (1970)')
  await menu.getByRole('menuitem', { name: 'Mark as read' }).click()
  await expect(card(/Conan the Barbarian #1/)).toContainText('Finished')
  // A read comic carries a check in its corner; an unread one doesn't.
  await expect(card(/Conan the Barbarian #1/).getByTestId('read-badge')).toBeVisible()
  await expect(card(/Weird Tales/).getByTestId('read-badge')).toHaveCount(0)
  // And Mark as unread takes it away.
  await card(/Conan the Barbarian #1/).click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Mark as unread' }).click()
  await expect(card(/Conan the Barbarian #1/).getByTestId('read-badge')).toHaveCount(0)
  await card(/Conan the Barbarian #1/).click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Mark as read' }).click()
  await expect(card(/Conan the Barbarian #1/).getByTestId('read-badge')).toBeVisible()

  // From the keyboard: Shift+F10 on a focused cover opens the same menu. Remove from PulpFrame.
  await card(/Weird Tales/).focus()
  await page.keyboard.press('Shift+F10')
  await menu.getByRole('menuitem', { name: /Remove from PulpFrame/ }).click()
  await expect(page.getByTestId('library-summary')).toContainText('2 comics')
  await expect(page.getByTestId('library-summary')).toContainText('1 removed from PulpFrame')
  await expect(page.getByTestId('announce')).toContainText('The file is untouched')

  // A rescan leaves it out; the file is still there.
  await page.getByRole('button', { name: 'Rescan' }).click()
  await expect(page.getByTestId('announce')).toContainText('app-e2e-library: 2 comics', { timeout: 30_000 })
  await expect(page.getByTestId('library-summary')).toContainText('2 comics')

  // Show it again.
  await page.getByTestId('show-hidden').click()
  await expect(page.getByTestId('library-summary')).toHaveText(/^\s*3 comics/, { timeout: 30_000 })

  // Delete file: a warning first; Cancel keeps it.
  await card(/Conan the Barbarian #2/).click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Delete file…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Delete this comic’s file?' })
  await expect(dialog).toContainText('can’t be undone')
  await expect(dialog.getByTestId('delete-path')).toHaveText('Conan the Barbarian/Conan the Barbarian 002 (1971).cb7')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByTestId('library-summary')).toContainText('3 comics')

  // Delete for real: gone from the catalog and from the folder.
  await card(/Conan the Barbarian #2/).click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Delete file…' }).click()
  await dialog.getByTestId('delete-confirm').click()
  await expect(dialog).toBeHidden()
  await expect(page.getByTestId('library-summary')).toContainText('2 comics')
  const names = await page.evaluate(async () => {
    const lib = await (await navigator.storage.getDirectory()).getDirectoryHandle('app-e2e-library')
    const out: string[] = []
    for await (const k of (await lib.getDirectoryHandle('Conan the Barbarian')).keys()) out.push(k)
    return out
  })
  expect(names).toEqual(['Conan the Barbarian 001 (1970).cbz'])
})
