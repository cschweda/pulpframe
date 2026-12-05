import { expect, test } from '@playwright/test'
import { clearApp, gotoApp, makeLibrary } from './app-helpers'

/** Phase 1 reader (design.md §7.1): turning pages, spreads, progress, resume; CBZ, CB7 and PDF. */
test('read a comic: keys, clicks, spreads, overview, progress and resume', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/spike')
  await clearApp(page)
  await makeLibrary(page)
  await gotoApp(page, '/')
  await page.getByTestId('empty-home').getByRole('button', { name: 'Add a library…' }).click()
  await expect(page).toHaveURL(/\/libraries\//)
  await expect(page.getByTestId('library-summary')).toContainText('3 comics', { timeout: 60_000 })

  // Open Conan #1 (the 11-page colour-test CBZ).
  await page.getByTestId('cover-card').filter({ hasText: 'Conan the Barbarian #1' }).click()
  await expect(page.getByTestId('reader-title')).toHaveText('Conan the Barbarian #1 (1970)')
  const position = page.getByTestId('position')
  await expect(position).toHaveText('Page 1 of 11', { timeout: 20_000 })
  await expect(page.getByTestId('page-image')).toHaveAttribute('src', /^blob:/)
  await expect(page.getByTestId('page-image')).toHaveAttribute('alt', 'Page 1 of 11')

  // Keys.
  await page.keyboard.press('ArrowRight')
  await expect(position).toHaveText('Page 2 of 11')
  await page.keyboard.press('End')
  await expect(position).toHaveText('Page 11 of 11')
  await page.keyboard.press('Home')
  await expect(position).toHaveText('Page 1 of 11')
  await expect(page.getByTestId('announce')).toContainText('Page 1 of 11')

  // Click zones: right two thirds forward, left third back.
  const stage = page.getByTestId('stage')
  const box = (await stage.boundingBox())!
  await stage.click({ position: { x: box.width * 0.8, y: box.height / 2 } })
  await stage.click({ position: { x: box.width * 0.8, y: box.height / 2 } })
  await expect(position).toHaveText('Page 3 of 11')
  await stage.click({ position: { x: box.width * 0.1, y: box.height / 2 } })
  await expect(position).toHaveText('Page 2 of 11')

  // Two pages side by side; the cover stays alone.
  await page.getByRole('switch', { name: 'Two pages' }).click()
  await expect(position).toHaveText('Pages 2–3 of 11')
  await expect(page.getByTestId('page-image')).toHaveCount(2)
  await page.keyboard.press('ArrowRight')
  await expect(position).toHaveText('Pages 4–5 of 11')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await expect(position).toHaveText('Page 1 of 11')
  await page.getByRole('switch', { name: 'Two pages' }).click()

  // The page overview jumps to a page.
  await page.getByRole('button', { name: 'Pages' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Page 7' }).click()
  await expect(position).toHaveText('Page 7 of 11')

  // Progress is saved: the library shows it, and the comic resumes there.
  await page.waitForTimeout(600)
  await page.getByRole('link', { name: 'Back to the library' }).click()
  await expect(page.getByTestId('cover-card').filter({ hasText: 'Conan the Barbarian #1' })).toContainText('Page 7 of 11')
  await page.getByTestId('cover-card').filter({ hasText: 'Conan the Barbarian #1' }).click()
  await expect(position).toHaveText('Page 7 of 11', { timeout: 20_000 })
  // Reaching the end marks it finished.
  await page.keyboard.press('End')
  await page.waitForTimeout(600)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('cover-card').filter({ hasText: 'Conan the Barbarian #1' })).toContainText('Finished')

  // CB7 and PDF open too.
  await page.getByTestId('cover-card').filter({ hasText: 'Conan the Barbarian #2' }).click()
  await expect(position).toHaveText('Page 1 of 11', { timeout: 20_000 })
  await expect(page.getByTestId('page-image')).toHaveAttribute('src', /^blob:/)
  await page.keyboard.press('Escape')
  await page.getByTestId('cover-card').filter({ hasText: 'Weird Tales' }).click()
  await expect(position).toHaveText(/Page 1 of \d+/, { timeout: 20_000 })
})
