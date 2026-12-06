import { expect } from '@playwright/test'
import { clearApp, gotoApp, makeLibrary, test } from './app-helpers'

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

/** The mouse wheel always zooms in page view, at the pointer; it never turns the page. Drag moves a zoomed page. */
test('page view: the wheel zooms and never turns; drag moves; 0 and turning go back to the fit', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto('/spike')
  await clearApp(page)
  await makeLibrary(page)
  await gotoApp(page, '/')
  await page.getByTestId('empty-home').getByRole('button', { name: 'Add a library…' }).click()
  await expect(page.getByTestId('library-summary')).toContainText('3 comics', { timeout: 60_000 })
  await page.getByTestId('cover-card').filter({ hasText: 'Conan the Barbarian #1' }).click()
  const position = page.getByTestId('position')
  await expect(position).toHaveText('Page 1 of 11', { timeout: 20_000 })
  const img = page.getByTestId('page-image')
  await expect(img).toHaveJSProperty('complete', true)
  const fitWidth = (await img.boundingBox())!.width

  // Wheel down and up: zoom, never a page turn.
  const stage = page.getByTestId('stage')
  const box = (await stage.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, -300)
  await expect.poll(async () => (await img.boundingBox())!.width).toBeGreaterThan(fitWidth * 1.3)
  await page.mouse.wheel(0, 600)
  await page.mouse.wheel(0, 600)
  await expect.poll(async () => (await img.boundingBox())!.width).toBeLessThan(fitWidth)
  await expect(position).toHaveText('Page 1 of 11')

  // 0 goes back to the fit size.
  await page.getByTestId('page-zoom-in').click()
  await expect(page.getByTestId('page-zoom-reset')).toHaveCount(1)
  await page.keyboard.press('0')
  await expect(page.getByTestId('page-zoom-reset')).toHaveCount(0)
  await expect.poll(async () => (await img.boundingBox())!.width).toBeCloseTo(fitWidth, 0)

  // Zoomed in (on Fit width, as the test pages are small), a drag moves the page and doesn't turn it.
  await page.getByRole('combobox', { name: 'Fit' }).click()
  await page.getByRole('option', { name: 'Fit width' }).click()
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, -400)
  const scrolled = () => stage.evaluate(el => el.scrollLeft + el.scrollTop)
  await expect.poll(() => stage.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true)
  const before = await scrolled()
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.7)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.4, { steps: 5 })
  await page.mouse.up()
  expect(await scrolled()).toBeGreaterThan(before)
  await expect(position).toHaveText('Page 1 of 11')

  // A click still turns, and the next page is at the fit size again.
  await page.keyboard.press('ArrowRight')
  await expect(position).toHaveText('Page 2 of 11')
  await expect(page.getByTestId('page-zoom-reset')).toHaveCount(0)

  // A page nobody has moved yet zooms with its top in view, wherever the pointer is.
  await expect(img).toHaveJSProperty('complete', true)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.9)
  await page.mouse.wheel(0, -600)
  await page.mouse.wheel(0, -600)
  await expect.poll(() => stage.evaluate(el => el.scrollHeight > el.clientHeight * 2)).toBe(true)
  expect(await stage.evaluate(el => el.scrollTop)).toBe(0)

  // Once it's been moved, zooming stays where the page is.
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.8)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5, { steps: 5 })
  await page.mouse.up()
  const top = await stage.evaluate(el => el.scrollTop)
  expect(top).toBeGreaterThan(0)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.9)
  await page.mouse.wheel(0, -300)
  await expect.poll(() => stage.evaluate(el => el.scrollTop)).toBeGreaterThan(top)
  await expect(position).toHaveText('Page 2 of 11')
})

/** Phase 5: right to left (manga). Every control turns toward its own edge, and the choice is kept per comic. */
test('right to left: arrows, clicks and buttons mirror; spreads read right to left; remembered', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/spike')
  await clearApp(page)
  await makeLibrary(page)
  await gotoApp(page, '/')
  await page.getByTestId('empty-home').getByRole('button', { name: 'Add a library…' }).click()
  await expect(page.getByTestId('library-summary')).toContainText('3 comics', { timeout: 60_000 })
  await page.getByTestId('cover-card').filter({ hasText: 'Conan the Barbarian #1' }).click()
  const position = page.getByTestId('position')
  await expect(position).toHaveText('Page 1 of 11', { timeout: 20_000 })

  await page.getByTestId('rtl-switch').click()
  await expect(page.getByTestId('rtl-switch')).toHaveAttribute('aria-checked', 'true')
  await page.getByTestId('stage').focus()

  // The left arrow goes on; the right arrow goes back.
  await page.keyboard.press('ArrowLeft')
  await expect(position).toHaveText('Page 2 of 11')
  await page.keyboard.press('ArrowRight')
  await expect(position).toHaveText('Page 1 of 11')
  // Page Down still means on.
  await page.keyboard.press('PageDown')
  await expect(position).toHaveText('Page 2 of 11')

  // Clicks: the right third goes back, the rest on.
  const stage = page.getByTestId('stage')
  const box = (await stage.boundingBox())!
  await stage.click({ position: { x: box.width * 0.2, y: box.height / 2 } })
  await expect(position).toHaveText('Page 3 of 11')
  await stage.click({ position: { x: box.width * 0.9, y: box.height / 2 } })
  await expect(position).toHaveText('Page 2 of 11')

  // The bottom buttons: the left one is Next.
  await expect(page.getByTestId('turn-left')).toHaveAccessibleName('Next page')
  await page.getByTestId('turn-left').click()
  await expect(position).toHaveText('Page 3 of 11')

  // A spread puts the earlier page on the right.
  await page.getByRole('switch', { name: 'Two pages' }).click()
  await expect(page.getByTestId('page-image')).toHaveCount(2)
  const [a, b] = await page.getByTestId('page-image').all()
  const [ba, bb] = [await a!.boundingBox(), await b!.boundingBox()]
  expect(await a!.getAttribute('alt')).toMatch(/^Page (\d+)/)
  expect(ba!.x).toBeGreaterThan(bb!.x)
  await page.getByRole('switch', { name: 'Two pages' }).click()

  // Kept for this comic (in the database); another comic still reads left to right.
  await page.getByRole('link', { name: 'Back to the library' }).click()
  await page.getByTestId('cover-card').filter({ hasText: 'Conan the Barbarian #2' }).click()
  await expect(page.getByTestId('position')).toHaveText(/Page 1 of/, { timeout: 20_000 })
  await expect(page.getByTestId('rtl-switch')).toHaveAttribute('aria-checked', 'false')
  await page.getByRole('link', { name: 'Back to the library' }).click()
  await page.getByTestId('cover-card').filter({ hasText: 'Conan the Barbarian #1' }).click()
  await expect(page.getByTestId('position')).toHaveText(/of 11/, { timeout: 20_000 })
  await expect(page.getByTestId('rtl-switch')).toHaveAttribute('aria-checked', 'true')
})

/** Phase 5: at the last page, the next issue of the series; on Home, Up next. */
test('next issue: offered at the last page, and on Home as Up next', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/spike')
  await clearApp(page)
  await makeLibrary(page)
  await gotoApp(page, '/')
  await page.getByTestId('empty-home').getByRole('button', { name: 'Add a library…' }).click()
  await expect(page.getByTestId('library-summary')).toContainText('3 comics', { timeout: 60_000 })
  await page.getByTestId('cover-card').filter({ hasText: 'Conan the Barbarian #1' }).click()
  await expect(page.getByTestId('position')).toHaveText('Page 1 of 11', { timeout: 20_000 })
  await expect(page.getByTestId('next-issue')).toHaveCount(0)

  await page.getByTestId('stage').focus()
  await page.keyboard.press('End')
  await expect(page.getByTestId('next-issue')).toHaveText('Next: Conan the Barbarian #2 (1971)')
  await expect(page.getByTestId('announce')).toContainText('Next: Conan the Barbarian #2')
  await page.getByTestId('next-issue').click()
  await expect(page.getByTestId('reader-title')).toHaveText('Conan the Barbarian #2 (1971)')
  await expect(page.getByTestId('position')).toHaveText(/^Page 1 of/, { timeout: 20_000 })

  // The last issue of a series offers nothing.
  await page.getByTestId('stage').focus()
  await page.keyboard.press('End')
  await expect(page.getByTestId('position')).toHaveText(/Page (\d+) of \1|Pages/)
  await expect(page.getByTestId('next-issue')).toHaveCount(0)

  // Home: #1 is finished and #2 is now finished too, so nothing is up next. Mark #2 unread from its menu.
  await page.getByRole('link', { name: 'Back to the library' }).click()
  await page.getByTestId('cover-card').filter({ hasText: 'Conan the Barbarian #2' }).click({ button: 'right' })
  await page.getByRole('menu').getByRole('menuitem', { name: 'Mark as unread' }).click()
  await page.getByRole('link', { name: 'Home' }).first().click()
  await expect(page.getByRole('list', { name: 'Up next' }).getByTestId('cover-card')).toHaveText([/Conan the Barbarian #2/])
})
