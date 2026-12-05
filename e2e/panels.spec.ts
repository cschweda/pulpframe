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
  await page.goto('/panels')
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
