import { expect, test } from '@playwright/test'
import { clearApp, gotoApp } from './app-helpers'

/**
 * A library is one picked folder with any number of comics in subfolders.
 * This builds one in OPFS (SCALE_COMICS, default 300; 2000+ to measure) with
 * publishers > series > issues, scans it, and checks browsing stays light.
 */
const COUNT = Number(process.env.SCALE_COMICS ?? 300)

test(`a library of ${COUNT} comics in a folder tree`, async ({ page }) => {
  test.setTimeout(30 * 60_000)
  await page.goto('/spike')
  await clearApp(page)
  const built = await page.evaluate(async (count) => {
    const t0 = performance.now()
    const root = await navigator.storage.getDirectory()
    await root.removeEntry('scale-library', { recursive: true }).catch(() => {})
    const lib = await root.getDirectoryHandle('scale-library', { create: true })
    const base = new Uint8Array(await (await fetch('/color-test/Color%20test.cbz')).arrayBuffer())
    // The end-of-central-directory record: its comment makes each copy a different file.
    let eocd = base.length - 22
    while (eocd > 0 && !(base[eocd] === 0x50 && base[eocd + 1] === 0x4b && base[eocd + 2] === 5 && base[eocd + 3] === 6)) eocd--
    const perSeries = 25
    for (let i = 0; i < count; i++) {
      const s = Math.floor(i / perSeries)
      const pub = await lib.getDirectoryHandle(`Publisher ${String(s % 8).padStart(2, '0')}`, { create: true })
      let dir = await pub.getDirectoryHandle(`Series ${String(s).padStart(3, '0')}`, { create: true })
      if (s % 5 === 0) dir = await dir.getDirectoryHandle(`Volume ${1 + (i % 2)}`, { create: true })
      const comment = new TextEncoder().encode(`copy ${i}`)
      const bytes = new Uint8Array(eocd + 22 + comment.length)
      bytes.set(base.subarray(0, eocd + 22))
      bytes[eocd + 20] = comment.length
      bytes[eocd + 21] = 0
      bytes.set(comment, eocd + 22)
      const w = await (await dir.getFileHandle(`Series ${String(s).padStart(3, '0')} ${String(1 + (i % perSeries)).padStart(3, '0')} (19${50 + (s % 40)}).cbz`, { create: true })).createWritable()
      await w.write(bytes)
      await w.close()
    }
    return Math.round(performance.now() - t0)
  }, COUNT)
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('scale-library')
  })

  await gotoApp(page, '/')
  const t0 = Date.now()
  await page.getByTestId('empty-home').getByRole('button', { name: 'Add a library…' }).click()
  await expect(page.getByTestId('library-summary')).toContainText(`${COUNT} comics`, { timeout: 30 * 60_000 })
  const scanMs = Date.now() - t0
  // Wait for the scan to finish (the summary counts rows as they arrive).
  await expect(page.getByRole('button', { name: 'Rescan' })).toBeEnabled({ timeout: 30 * 60_000 })
  const totalMs = Date.now() - t0

  // Browsing: grouped by series, only the rows near the screen are in the page.
  const grid = page.getByRole('grid', { name: 'Comics in scale-library' })
  await expect(page.getByTestId('count')).toHaveText(`${COUNT} comics`)
  const rendered = await grid.getByTestId('cover-card').count()
  expect(rendered).toBeLessThan(Math.min(COUNT, 200))
  // Search across the whole library is instant.
  const s0 = Date.now()
  await page.getByRole('searchbox', { name: 'Search comics' }).fill('series 011')
  // Every comic of series 11, and issue 11 of each other series (it's in their file names).
  await expect(page.getByTestId('count')).toHaveText(new RegExp(`^\\d+ of ${COUNT} comics$`))
  const searchMs = Date.now() - s0

  // A rescan of an unchanged library reads no comic again.
  await page.getByRole('searchbox', { name: 'Search comics' }).fill('')
  const r0 = Date.now()
  await page.getByRole('button', { name: 'Rescan' }).click()
  await expect(page.getByTestId('announce')).toContainText(`scale-library: ${COUNT} comics.`, { timeout: 30 * 60_000 })
  const rescanMs = Date.now() - r0

  console.log(JSON.stringify({ comics: COUNT, buildMs: built, firstScanMs: totalMs, firstCountsMs: scanMs, perComicMs: +(totalMs / COUNT).toFixed(1), rescanMs, searchMs, coversInDom: rendered }))
})
