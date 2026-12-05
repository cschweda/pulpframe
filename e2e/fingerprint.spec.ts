/**
 * Goal 5 in the browser: the rename/move/tag/replace demo against the real
 * OPFS database, and fingerprint timings on the author's comics when present.
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

test('progress follows a file through a rename, a move and tagging, but not a replacement', async ({ page }) => {
  await page.goto('/fingerprint')
  await page.getByRole('button', { name: 'Run the demo' }).click()
  const step = (n: number) => page.getByTestId(`step-${n}`)
  await expect(step(4)).toBeVisible({ timeout: 30_000 })
  const kind = (n: number) => step(n).locator('[data-kind]').getAttribute('data-kind')
  const fp = async (n: number) => (await step(n).locator('td').nth(2).textContent())!.trim()

  expect(await kind(1)).toBe('added')
  await expect(step(1).getByTestId('progress')).toHaveText('page 3')
  expect(await kind(2)).toBe('moved')
  expect(await fp(2)).toBe(await fp(1))
  await expect(step(2).getByTestId('progress')).toHaveText('page 3')
  expect(await kind(3)).toBe('relinked')
  expect(await fp(3)).not.toBe(await fp(2))
  await expect(step(3).getByTestId('progress')).toHaveText('page 3')
  expect(await kind(4)).toBe('replaced')
  await expect(step(4).getByTestId('progress')).toHaveText('none')
})

const local = join(import.meta.dirname, '../local-comics')
const comics = existsSync(local)
  ? (readdirSync(local, { recursive: true }) as string[]).filter(f => /\.(cbz|cbr|cb7|pdf)$/i.test(f)).sort().map(f => join(local, f))
  : []

test('fingerprint timings on the author\'s comics', async ({ page }) => {
  test.skip(!comics.length, 'no local-comics')
  test.setTimeout(300_000)
  await page.goto('/fingerprint')
  await page.getByTestId('pick-files').setInputFiles(comics)
  const table = page.getByTestId('picked')
  await expect(table.locator('tbody tr')).toHaveCount(comics.length, { timeout: 240_000 })
  const rows = await table.locator('tbody tr').evaluateAll(trs => trs.map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent!.trim())))
  const ms = rows.map(r => Number.parseFloat(r[3]!)).sort((a, b) => a - b)
  const fps = new Set(rows.map(r => r[2]))
  const summary = {
    files: rows.length,
    distinctFingerprints: fps.size,
    totalMB: Math.round(rows.reduce((n, r) => n + Number.parseFloat(r[1]!), 0)),
    medianMs: ms[Math.floor(ms.length / 2)],
    maxMs: ms.at(-1),
    caption: await table.locator('caption').textContent(),
  }
  console.log('fingerprints', summary)
  mkdirSync(join(import.meta.dirname, '../test-results'), { recursive: true })
  writeFileSync(join(import.meta.dirname, '../test-results/fingerprint-bench.json'), JSON.stringify(summary, null, 2))
  expect(fps.size).toBe(rows.length)
})
