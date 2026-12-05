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

  // Browsing, measured in the page: from the change to the next frame painted.
  const typeMs = await page.evaluate(async () => {
    const input = document.querySelector<HTMLInputElement>('[data-testid="search"] input, input[type="search"]')!
    const frame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r)))
    const times: number[] = []
    for (const q of ['s', 'se', 'ser', 'series 0', 'series 01', 'series 011', '']) {
      const t = performance.now()
      input.value = q
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await frame()
      times.push(performance.now() - t)
    }
    return Math.round(Math.max(...times))
  })
  // Scrolling the whole grid: the longest main-thread task while it scrolls.
  const scroll = await page.evaluate(async () => {
    let el: HTMLElement | null = document.querySelector('[role="grid"]')
    while (el && !/(auto|scroll)/.test(getComputedStyle(el).overflowY)) el = el.parentElement
    const longest = { ms: 0 }
    const obs = new PerformanceObserver(l => { for (const e of l.getEntries()) longest.ms = Math.max(longest.ms, e.duration) })
    obs.observe({ type: 'longtask' })
    const frame = () => new Promise(r => requestAnimationFrame(() => r(null)))
    const t = performance.now()
    let frames = 0
    for (let y = 0; y < el!.scrollHeight; y += el!.clientHeight * 3) { el!.scrollTop = y; await frame(); frames++ }
    obs.disconnect()
    return { frames, avgFrameMs: Math.round((performance.now() - t) / frames), longestTaskMs: Math.round(longest.ms) }
  })
  // Opening All comics and the home page (their queries and first render).
  const a0 = Date.now()
  await gotoApp(page, '/all')
  await expect(page.getByTestId('count')).toHaveText(`${COUNT} comics`, { timeout: 60_000 })
  const allMs = Date.now() - a0
  const h0 = Date.now()
  await gotoApp(page, '/')
  await expect(page.getByRole('list', { name: 'Recently added' }).getByTestId('cover-card').first()).toBeVisible({ timeout: 60_000 })
  const homeMs = Date.now() - h0
  // Switching to folders.
  await gotoApp(page, '/all')
  await expect(page.getByTestId('count')).toHaveText(`${COUNT} comics`, { timeout: 60_000 })
  const g0 = Date.now()
  await page.getByRole('combobox', { name: 'Group' }).click()
  await page.getByRole('option', { name: 'By folder' }).click()
  await expect(page.getByTestId('section-heading').first()).toContainText('scale-library / Publisher 00')
  const groupMs = Date.now() - g0

  // Phase 3 targets: browsing reacts within 100 ms; an unchanged rescan takes under 5 s.
  expect(typeMs).toBeLessThan(100)
  expect(scroll.longestTaskMs).toBeLessThan(100)
  expect(rescanMs).toBeLessThan(5000)

  console.log(JSON.stringify({ comics: COUNT, buildMs: built, firstScanMs: totalMs, firstCountsMs: scanMs, perComicMs: +(totalMs / COUNT).toFixed(1), rescanMs, searchMs, typeMs, scroll, allMs, homeMs, groupMs, coversInDom: rendered }))
})
