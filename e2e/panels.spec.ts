/**
 * Goal 7b–d in the browser: the detector in its worker scored against the
 * labelled public-domain pages, and the guided view (CSS transform from panel
 * to panel, instant with reduced motion). Needs scripts/extract-label-pages.sh.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

const havePages = existsSync(join(import.meta.dirname, '../fixtures/pages/pirates-001-p008.jpg'))
test.skip(!havePages, 'run scripts/extract-label-pages.sh first')

test('the detector in the browser scores the labelled pages', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/panels')
  await page.getByRole('button', { name: 'Debug view' }).click()
  await page.getByRole('button', { name: 'Score all labelled pages' }).click()
  const result = page.getByTestId('score-all')
  await expect(result).toBeVisible({ timeout: 100_000 })
  const text = (await result.textContent())!.replace(/\s+/g, ' ').trim()
  console.log('browser score:', text)
  mkdirSync(join(import.meta.dirname, '../test-results'), { recursive: true })
  writeFileSync(join(import.meta.dirname, '../test-results/panel-score-browser.txt'), text + '\n')
  const grid = text.match(/grid pages (\d+) of (\d+)/)!
  expect(Number(grid[1]) / Number(grid[2])).toBeGreaterThanOrEqual(0.8)
})

test('guided view moves from panel to panel with a CSS transform', async ({ page }) => {
  // Pirates p008 (page 19): a six-panel grid.
  await page.goto('/panels?page=19')
  const layer = page.getByTestId('page-layer')
  const position = page.getByTestId('position')
  await expect(layer).toBeVisible({ timeout: 30_000 })
  // Find a page with panels: whole page first, then its panels.
  for (let i = 0; i < 6; i++) {
    await expect(position).toContainText('Whole page')
    if (/\d+ panels/.test((await page.getByTestId('announce').textContent())!)) break
    await page.keyboard.press('ArrowRight')
  }
  await expect(page.getByTestId('announce')).toContainText(/\d+ panels/)
  const whole = await layer.evaluate(el => el.style.transform)
  expect(whole).toContain('scale(1)')
  await page.keyboard.press('ArrowRight')
  await expect(position).toContainText(/Panel 1 of \d+/)
  await expect(page.getByTestId('announce')).toContainText(/Panel 1 of \d+/)
  const zoomed = await layer.evaluate(el => el.style.transform)
  expect(zoomed).not.toBe(whole)
  // Panel 2 is somewhere else on the page.
  await page.keyboard.press('ArrowRight')
  await expect(position).toContainText(/Panel 2 of \d+/)
  expect(await layer.evaluate(el => el.style.transform)).not.toBe(zoomed)
  await page.keyboard.press('ArrowLeft')
  // The image is the original page, never a canvas.
  await expect(layer.locator('img')).toHaveAttribute('src', /^blob:/)
  expect(await layer.evaluate(el => getComputedStyle(el).transitionDuration)).not.toBe('0s')
  await page.getByRole('button', { name: /Previous/ }).click()
  await expect(position).toContainText('Whole page')
})

test('reduced motion: panels change instantly', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/panels')
  await expect(page.getByTestId('page-layer')).toBeVisible({ timeout: 30_000 })
  expect(await page.getByTestId('page-layer').evaluate(el => getComputedStyle(el).transitionDuration)).toBe('0s')
})

test('mouse: wheel zooms, drag moves the page, double-click zooms to a panel', async ({ page }) => {
  // Pirates p048 (page 27 of the test set): seven panels. Reduced motion, so
  // positions can be measured without waiting for animations.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/panels?page=27')
  const layer = page.getByTestId('page-layer')
  const stage = page.getByTestId('stage')
  await expect(page.getByTestId('announce')).toContainText(/\d+ panels/, { timeout: 30_000 })
  const read = async () => {
    const t = await layer.evaluate(el => el.style.transform)
    const m = t.match(/translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/)!
    return { tx: Number(m[1]), ty: Number(m[2]), scale: Number(m[3]) }
  }
  const box = (await stage.boundingBox())!
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2

  const before = await read()
  await page.mouse.move(cx, cy)
  await page.mouse.wheel(0, -400)
  await expect.poll(async () => (await read()).scale).toBeGreaterThan(before.scale * 1.3)

  const zoomed = await read()
  await page.mouse.move(cx, cy)
  await page.mouse.down()
  await page.mouse.move(cx - 120, cy - 80, { steps: 5 })
  await page.mouse.up()
  const moved = await read()
  expect(moved.scale).toBeCloseTo(zoomed.scale)
  expect(moved.tx).toBeCloseTo(zoomed.tx - 120, 0)
  expect(moved.ty).toBeCloseTo(zoomed.ty - 80, 0)
  await expect(page.getByRole('button', { name: /Back to the panel/ })).toBeVisible()
  // Moved by hand: the whole page is lit, nothing dimmed.
  await expect(layer.locator('.matte')).toHaveCount(0)

  // Back to the whole page, then double-click the top-right panel (panel 2).
  await page.keyboard.press('0')
  const whole = await read()
  const ar = await layer.evaluate(el => el.getBoundingClientRect().width / el.getBoundingClientRect().height)
  expect(ar).toBeGreaterThan(0.5)
  const pageBox = (await layer.boundingBox())!
  await page.mouse.dblclick(pageBox.x + pageBox.width * 0.75, pageBox.y + pageBox.height * 0.18)
  await expect(page.getByTestId('position')).toContainText('Panel 2 of')
  expect((await read()).scale).toBeGreaterThan(whole.scale * 1.5)

  // Zoomed into panel 2: double-clicking the dimmed panel beside it (panel 1,
  // top left) goes there, not back to the whole page.
  const zoomedPage = (await layer.boundingBox())!
  const st = (await stage.boundingBox())!
  const tx = Math.max(st.x + 8, zoomedPage.x + zoomedPage.width * 0.3)
  const ty = zoomedPage.y + zoomedPage.height * 0.18
  expect(ty).toBeGreaterThan(st.y)
  expect(ty).toBeLessThan(st.y + st.height)
  await page.mouse.dblclick(tx, ty)
  await expect(page.getByTestId('position')).toContainText('Panel 1 of')
})

test('the guided view shows each panel with its balloons and captions', async ({ page }) => {
  await page.goto('/panels?page=27&view=debug')
  await expect(page.getByTestId('det-box').first()).toBeVisible({ timeout: 30_000 })
  const n = await page.getByTestId('det-box').count()
  expect(await page.getByTestId('view-box').count()).toBe(n)
  // Every view contains its panel.
  for (let i = 0; i < n; i++) {
    const d = (await page.getByTestId('det-box').nth(i).boundingBox())!
    const v = (await page.getByTestId('view-box').nth(i).boundingBox())!
    expect(v.x).toBeLessThanOrEqual(d.x + 1)
    expect(v.y).toBeLessThanOrEqual(d.y + 1)
    expect(v.x + v.width).toBeGreaterThanOrEqual(d.x + d.width - 1)
    expect(v.y + v.height).toBeGreaterThanOrEqual(d.y + d.height - 1)
  }
})

test('a page with no clear gutters is read by its balloons; panels fixed by hand are saved and used', async ({ page }) => {
  // Jumbo p009 (page 3): curved, interlocking panels the detector can't find reliably.
  await page.goto('/panels?page=3')
  await expect(page.getByTestId('uncertain')).toContainText('read by its speech balloons', { timeout: 30_000 })
  await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('position')).toContainText(/Panel 1 of \d+/)

  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Fix panels' }).click()
  const layer = page.getByTestId('edit-layer')
  await expect(layer).toBeVisible()
  // Start clean, then draw two panels side by side (in view: the page is taller than the window).
  while (await page.getByTestId('edit-box').count()) await page.getByRole('button', { name: /^Remove panel 1$/ }).first().click()
  await expect.poll(async () => (await layer.boundingBox())!.height).toBeGreaterThan(300)
  await page.evaluate(() => window.scrollTo(0, 0))
  const b = (await layer.boundingBox())!
  const drawBox = async (x0: number, y0: number, x1: number, y1: number) => {
    await page.mouse.move(b.x + b.width * x0, b.y + b.height * y0)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width * x1, b.y + b.height * y1, { steps: 4 })
    await page.mouse.up()
  }
  await drawBox(0.05, 0.05, 0.45, 0.3)
  await drawBox(0.55, 0.05, 0.95, 0.3)
  await expect(page.getByTestId('edit-box')).toHaveCount(2)
  await page.getByTestId('save-panels').click()
  await expect(page.getByTestId('edit-message')).toContainText('Saved')

  // After a reload the reader uses them: no notice, two panels, zoom works.
  await page.reload()
  await expect(page.getByTestId('position')).toContainText('your panels', { timeout: 30_000 })
  await expect(page.getByTestId('uncertain')).toHaveCount(0)
  await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('position')).toContainText('Panel 1 of 2')

  // And back to the detector.
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Fix panels' }).click()
  await page.getByRole('button', { name: "Use the detector's panels" }).click()
  await expect(page.getByTestId('edit-message')).toContainText('detector')
  await page.reload()
  await expect(page.getByTestId('uncertain')).toBeVisible({ timeout: 30_000 })
})
