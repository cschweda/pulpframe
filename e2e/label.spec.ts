import { existsSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { readOpfsText, useOpfsFolders, watchErrors } from './helpers'

const pages = ['fixtures/pages/jumbo-105-p009.jpg', 'fixtures/pages/pirates-001-p008.jpg']

test.skip(!pages.every(existsSync), 'Run scripts/fetch-fixtures.sh and scripts/extract-label-pages.sh first')

test('label a page, save it, and resume after reload', async ({ page }) => {
  const errors = watchErrors(page)
  await page.goto('/label')
  await useOpfsFolders(page, { 'label-pages': 'e2e-pages', 'label-labels': 'e2e-labels' }, { 'e2e-pages': pages })
  await page.reload()

  await page.getByRole('button', { name: 'Pick pages folder' }).click()
  await page.getByRole('button', { name: 'Pick labels folder' }).click()
  const img = page.getByRole('img', { name: /Page 1: jumbo-105-p009\.jpg/ })
  await expect(img).toBeVisible()

  // Draw one panel from 10%,10% to 60%,40% of the page.
  const box = (await img.boundingBox())!
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.1)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.4, { steps: 8 })
  await page.mouse.up()
  await expect(page.getByRole('button', { name: /^Panel 1/ })).toBeVisible()

  // Next page saves the label.
  await page.keyboard.press('n')
  await expect(page.getByRole('img', { name: /Page 2: pirates-001-p008\.jpg/ })).toBeVisible()
  const saved = JSON.parse((await readOpfsText(page, 'e2e-labels', 'jumbo-105-p009.json'))!)
  expect(saved.image).toBe('jumbo-105-p009.jpg')
  expect(saved.width).toBeGreaterThan(0)
  expect(saved.panels).toHaveLength(1)
  expect(saved.panels[0].x).toBeCloseTo(0.1, 1)
  expect(saved.panels[0].w).toBeCloseTo(0.5, 1)

  // Mark page 2 as an ad (whole page), then reload: the folders reconnect from
  // IndexedDB without a picker, and the tool resumes at the first unlabelled page.
  await page.getByRole('switch', { name: /whole page/i }).click()
  await expect(page.getByText('WHOLE PAGE', { exact: true })).toBeVisible()
  await page.keyboard.press('p')
  await page.reload()
  await expect(page.getByText('2 labelled')).toBeVisible()
  await expect(page.getByRole('img', { name: /Page 1:/ })).toBeVisible()

  await page.screenshot({ path: 'test-results/label-page.png' })
  expect(errors).toEqual([])
})
