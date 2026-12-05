import { existsSync, readFileSync } from 'node:fs'
import { expect } from '@playwright/test'
import { clearApp, gotoApp, test } from './app-helpers'

/** Phase 2 frame view in the reader (design.md §7.2), on the demo's Pepper&Carrot (page 3: three panels). */
test('frame view: panel by panel, whole page first, double-click, resume', async ({ page, browserName }) => {
  test.skip(!existsSync('fixtures/demo/manifest.json'), 'run scripts/build-demo.py first')
  test.setTimeout(180_000)
  // Headless Firefox under load stops ticking CSS transitions, leaving the page
  // drawn mid-move where the test aims its double-click. Reduced motion has no
  // transitions (and tests that path); Chromium and WebKit keep the animation.
  if (browserName === 'firefox') await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/spike')
  await clearApp(page)
  await gotoApp(page, '/')
  await page.getByTestId('try-demo').click()
  await expect(page.getByTestId('library-summary')).toContainText('4 comics', { timeout: 150_000 })
  await page.getByTestId('cover-card').filter({ hasText: 'Pepper and Carrot' }).click()
  const position = page.getByTestId('position')
  const panelPos = page.getByTestId('panel-position')
  await expect(position).toHaveText(/Page 1 of \d+/, { timeout: 30_000 })
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(position).toHaveText(/Page 3 of/)

  // V switches to frame view on the same page, shown whole first.
  await page.keyboard.press('v')
  await expect(page.getByTestId('panel-stage')).toBeVisible()
  await expect(panelPos).toHaveText('3 panels', { timeout: 30_000 })
  await page.keyboard.press('ArrowRight')
  await expect(panelPos).toHaveText('Panel 1 of 3')
  await expect(page.getByTestId('announce')).toContainText('Panel 1 of 3, page 3')
  await expect(page.getByTestId('matte')).toHaveCount(1)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(panelPos).toHaveText('Panel 3 of 3')
  // Past the last panel: the next page, whole.
  await page.keyboard.press('ArrowRight')
  await expect(position).toHaveText(/Page 4 of/)
  // Back from a whole page: the previous page's last panel.
  await page.keyboard.press('ArrowLeft')
  await expect(position).toHaveText(/Page 3 of/)
  await expect(panelPos).toHaveText('Panel 3 of 3')

  // Double-click the top panel goes to it; a single click on the right goes forward.
  const stage = page.getByTestId('panel-stage')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await expect(panelPos).toHaveText('3 panels')
  const layer = (await page.getByTestId('page-layer').boundingBox())!
  await page.mouse.dblclick(layer.x + layer.width / 2, layer.y + layer.height * 0.2)
  await expect(panelPos).toHaveText('Panel 1 of 3')
  const box = (await stage.boundingBox())!
  await stage.click({ position: { x: box.width * 0.8, y: box.height / 2 } })
  await expect(panelPos).toHaveText('Panel 2 of 3')

  // The blurred matte, and the place is kept: back to the library, open again.
  await page.getByRole('combobox', { name: 'Matte' }).click()
  await page.getByRole('option', { name: 'Blurred' }).click()
  await expect(page.getByTestId('matte')).toHaveCount(4)
  await page.waitForTimeout(600)
  await page.keyboard.press('Escape')
  await page.getByTestId('cover-card').filter({ hasText: 'Pepper and Carrot' }).click()
  await expect(position).toHaveText(/Page 3 of/, { timeout: 30_000 })
  await expect(panelPos).toHaveText('Panel 2 of 3', { timeout: 30_000 })

  // Zoom buttons (no keyboard or wheel needed), and back to the panel.
  const zoom = page.getByRole('group', { name: 'Zoom' })
  await zoom.getByRole('button', { name: 'Zoom in (+)' }).click()
  await zoom.getByRole('button', { name: 'Back to the panel (0)' }).click()
  await expect(zoom.getByRole('button', { name: 'Back to the panel (0)' })).toHaveCount(0)
  await expect(panelPos).toHaveText('Panel 2 of 3')
})

test('fix panels in the reader: remove one, save, revert', async ({ page }) => {
  test.skip(!existsSync('fixtures/demo/manifest.json'), 'run scripts/build-demo.py first')
  test.setTimeout(180_000)
  await page.goto('/spike')
  await clearApp(page)
  await gotoApp(page, '/')
  await page.getByTestId('try-demo').click()
  await expect(page.getByTestId('library-summary')).toContainText('4 comics', { timeout: 150_000 })
  await page.getByTestId('cover-card').filter({ hasText: 'Pepper and Carrot' }).click()
  const position = page.getByTestId('position')
  const panelPos = page.getByTestId('panel-position')
  await expect(position).toHaveText(/Page 1 of \d+/, { timeout: 30_000 })
  await page.keyboard.press('ArrowRight')
  await expect(position).toHaveText(/Page 2 of/)
  await page.keyboard.press('ArrowRight')
  await expect(position).toHaveText(/Page 3 of/)
  await page.keyboard.press('v')
  await expect(panelPos).toHaveText('3 panels', { timeout: 30_000 })

  // E opens the editor on this page with its three panels.
  await page.keyboard.press('e')
  const editor = page.getByRole('region', { name: 'Fix panels' })
  await expect(editor.getByTestId('edit-box')).toHaveCount(3)
  // Dragging has a click alternative (WCAG 2.5.7): buttons move and size the picked panel.
  await editor.getByRole('button', { name: 'Panel 1', exact: true }).click()
  const box1 = editor.getByTestId('edit-box').first()
  const before = await box1.boundingBox()
  await editor.getByRole('group', { name: 'Move or size panel 1' }).getByRole('button', { name: 'Narrower' }).click()
  await editor.getByRole('group', { name: 'Move or size panel 1' }).getByRole('button', { name: 'Move right' }).click()
  const after = await box1.boundingBox()
  expect(after!.width).toBeLessThan(before!.width)
  expect(after!.x).toBeGreaterThan(before!.x)

  // From the keyboard: pick panel 3, Delete, Save.
  await editor.getByRole('button', { name: 'Panel 3', exact: true }).click()
  await page.keyboard.press('Delete')
  await expect(editor.getByTestId('edit-box')).toHaveCount(2)
  await editor.getByTestId('save-panels').click()
  await expect(editor.getByTestId('edit-message')).toContainText('Saved')
  // This comic's maps as a file: page 3 is the edited one.
  const dl = page.waitForEvent('download')
  await editor.getByTestId('export-comic-maps').click()
  const file = JSON.parse(readFileSync(await (await dl).path(), 'utf8'))
  expect(file.format).toBe('pulpframe-panel-maps')
  expect(file.maps.find((m: { pageIndex: number }) => m.pageIndex === 2)).toMatchObject({ source: 'edited', panels: [{}, {}] })
  await page.keyboard.press('Escape')
  await expect(panelPos).toHaveText('2 panels')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(panelPos).toHaveText('Panel 2 of 2')

  // Kept after a reload (progress is saved 400 ms after the last move); then back to the detector's panels.
  await page.waitForTimeout(600)
  await gotoApp(page, page.url())
  await expect(panelPos).toHaveText('Panel 2 of 2', { timeout: 30_000 })
  await page.getByTestId('fix-panels').click()
  await expect(editor.getByTestId('edit-box')).toHaveCount(2)
  await editor.getByRole('button', { name: 'Use the detector\'s panels' }).click()
  await expect(editor.getByTestId('edit-box')).toHaveCount(3)
  await editor.getByRole('button', { name: 'Done' }).click()
  await expect(panelPos).toHaveText('3 panels')
})
