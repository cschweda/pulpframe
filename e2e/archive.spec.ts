import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { watchErrors } from './helpers'

/**
 * Goal 2: opens real comics through a file input (a disk-backed File, like the
 * one FsaSource.open returns) and reads them in the archive worker.
 * BENCH=1 times every test comic, the author's own (local-comics/issues/) and
 * the 300 MB pair (scripts/build-bench-archives.sh), and writes
 * test-results/archive-bench.json.
 */

const root = join(import.meta.dirname, '..')
const comics = join(root, 'fixtures/comics')
const tmp = join(root, 'test-results/archive-tmp')

interface Metrics {
  run: number
  file: string
  sizeMB: number
  kind: string
  misnamed: boolean
  pages: number
  strategy: string
  fromCache: boolean
  listMs: number
  firstPageMs: number | null
  extractMs: number | null
  heapMB: number | null
  cacheFallback: string | null
  readAll: { pages: number, totalMs: number, avgMs: number, maxMs: number, rendered: number, renderAvgMs: number | null, renderMaxMs: number | null, longTasks: number, longTaskMs: number } | null
  pdf: { jpegPages: number, renderPages: number, reasons: Record<string, number> } | null
  error: string | null
}

async function metrics(page: Page): Promise<Metrics> {
  return JSON.parse(await page.getByTestId('metrics').textContent() ?? '{}') as Metrics
}

/** Open a file and wait for page 1; then read every page and wait for extraction to finish. */
async function openAndRead(page: Page, path: string, timeout = 120_000): Promise<Metrics> {
  const input = page.getByTestId('comic-file')
  await expect(input).toBeEnabled({ timeout })
  const before = await page.getByTestId('metrics').count() ? (await metrics(page)).run : 0
  await input.setInputFiles(path)
  // This run's numbers, not the previous file's.
  const current = async () => { const m = await metrics(page); return m.run > before ? m : null }
  await expect.poll(async () => { const m = await current(); return m && (m.firstPageMs ?? m.error) }, { timeout }).not.toBeNull()
  if ((await metrics(page)).error) return metrics(page)
  await page.getByRole('button', { name: 'Read every page' }).click()
  await expect.poll(async () => { const x = await metrics(page); return x.readAll ?? x.error }, { timeout }).not.toBeNull()
  await expect.poll(async () => { const x = await metrics(page); return x.extractMs ?? x.error }, { timeout }).not.toBeNull()
  return metrics(page)
}

const need = (...files: string[]) => files.every(f => existsSync(join(comics, f)))

test.describe('archive reading', () => {
  test.skip(!need('Pepper and Carrot 01 (CC-BY, David Revoy).cbz'), 'run pnpm fixtures first')

  test.beforeEach(async ({ page }) => {
    await page.goto('/archive')
    await page.getByRole('button', { name: 'Clear page cache' }).click()
  })

  test('reads CBZ, CBR and solid 7z; caches extracted pages', async ({ page }) => {
    const errors = watchErrors(page)

    const cbz = await openAndRead(page, join(comics, 'Pepper and Carrot 01 (CC-BY, David Revoy).cbz'))
    expect(cbz).toMatchObject({ kind: 'zip', pages: 5, strategy: 'random-access', misnamed: false, error: null })
    await expect(page.getByTestId('page-image')).toBeVisible()

    const cbr = await openAndRead(page, join(comics, 'Pirates Comics 002 (Hillman, 1950).cbr'))
    expect(cbr).toMatchObject({ kind: 'rar4', pages: 52, strategy: 'extract-once', fromCache: false, error: null })
    expect(cbr.readAll?.pages).toBe(52)

    const cb7 = await openAndRead(page, join(comics, 'Pirates Comics 001 (Hillman, 1950) SOLID.cb7'))
    expect(cb7).toMatchObject({ kind: '7z', pages: 52, error: null })

    // Opening the CBR again comes straight from the page cache.
    const again = await openAndRead(page, join(comics, 'Pirates Comics 002 (Hillman, 1950).cbr'))
    expect(again).toMatchObject({ fromCache: true, pages: 52, error: null })

    // Keyboard paging.
    await page.locator('body').press('ArrowRight')
    await expect(page.getByTestId('page-number')).toHaveText('Page 2 of 52')

    expect(errors).toEqual([])
  })

  test('trusts bytes over extensions', async ({ page }) => {
    mkdirSync(tmp, { recursive: true })
    const misnamed = join(tmp, 'Pepper misnamed.cbr')
    copyFileSync(join(comics, 'Pepper and Carrot 01 (CC-BY, David Revoy).cbz'), misnamed)
    const m = await openAndRead(page, misnamed)
    expect(m).toMatchObject({ kind: 'zip', misnamed: true, pages: 5, error: null })

    const junk = join(tmp, 'not a comic.cbz')
    writeFileSync(junk, '<html>this is a web page someone saved with the wrong name</html>')
    const j = await openAndRead(page, junk)
    expect(j.error).toMatch(/isn't a ZIP, RAR, 7z or PDF/)
    await expect(page.getByRole('alert')).toBeVisible()
  })
})

test.describe('PDF pages', () => {
  const pdfDir = join(comics, 'pdf')
  test.skip(!existsSync(join(pdfDir, 'Mixed pages.pdf')), 'run python3 -I scripts/build-pdf-fixtures.py first')

  test('shows single-JPEG pages from their own bytes and draws the rest with pdf.js', async ({ page }) => {
    const errors = watchErrors(page)
    await page.goto('/archive')

    const jpeg = await openAndRead(page, join(pdfDir, 'Superworld Comics 001 (JPEG pages, object streams).pdf'))
    expect(jpeg).toMatchObject({ kind: 'pdf', pages: 68, pdf: { jpegPages: 68, renderPages: 0 }, error: null })
    await expect(page.getByTestId('page-image')).toBeVisible()

    const mixed = await openAndRead(page, join(pdfDir, 'Mixed pages.pdf'))
    expect(mixed).toMatchObject({ kind: 'pdf', pages: 6, pdf: { jpegPages: 2, renderPages: 4 }, error: null })
    expect(mixed.readAll?.rendered).toBe(4)
    await page.locator('body').press('ArrowRight')
    await expect(page.getByTestId('page-canvas')).toBeVisible()
    await expect(page.getByTestId('page-image')).toBeHidden()

    expect(errors).toEqual([])
  })

  test('draws Internet Archive pages (JPEG 2000 + JBIG2 layers)', async ({ page }) => {
    const ia = join(comics, 'Superworld Comics 001 (Komos, 1940).pdf')
    test.skip(!existsSync(ia), 'run pnpm fixtures first')
    const errors = watchErrors(page)
    await page.goto('/archive')
    await page.getByTestId('comic-file').setInputFiles(ia)
    await expect(page.getByTestId('page-canvas')).toBeVisible({ timeout: 60_000 })
    const m = await metrics(page)
    expect(m).toMatchObject({ kind: 'pdf', pages: 68, pdf: { jpegPages: 0, renderPages: 68 } })
    await page.getByTestId('page-canvas').screenshot({ path: 'test-results/pdf-ia-page1.png' })
    expect(errors).toEqual([])
  })
})

test.describe('archive benchmark', () => {
  test.skip(!process.env.BENCH, 'set BENCH=1 to run')
  test.setTimeout(30 * 60_000)

  test('times every test comic', async ({ page }) => {
    const files = [
      ...readdirSync(comics).filter(f => /\.(cbz|cbr|cb7|pdf)$/i.test(f)).map(f => join(comics, f)),
      ...(existsSync(join(comics, 'pdf')) ? readdirSync(join(comics, 'pdf')).filter(f => f.endsWith('.pdf')).map(f => join(comics, 'pdf', f)) : []),
      ...(existsSync(join(comics, 'bench')) ? readdirSync(join(comics, 'bench')).map(f => join(comics, 'bench', f)) : []),
      ...(existsSync(join(root, 'local-comics/issues'))
        ? (readdirSync(join(root, 'local-comics/issues'), { recursive: true }) as string[]).filter(f => /\.(cbz|cbr|cb7|pdf)$/i.test(f)).sort().map(f => join(root, 'local-comics/issues', f))
        : []),
    ]
    await page.goto('/archive')
    await page.getByRole('button', { name: 'Clear page cache' }).click()
    const rows: Array<Metrics & { pass: 'first' | 'cached' }> = []
    for (const f of files) {
      rows.push({ ...await openAndRead(page, f, 10 * 60_000), pass: 'first' })
      if (/\.(cbr|cb7)$/i.test(f)) rows.push({ ...await openAndRead(page, f, 10 * 60_000), pass: 'cached' })
    }
    mkdirSync(join(root, 'test-results'), { recursive: true })
    writeFileSync(join(root, 'test-results/archive-bench.json'), JSON.stringify(rows, null, 2))
    console.table(rows.map(r => ({
      file: r.file.slice(0, 44), pass: r.pass, MB: r.sizeMB, kind: r.kind, pages: r.pages, listMs: r.listMs,
      firstPageMs: r.firstPageMs, extractS: r.extractMs === null ? null : r.extractMs / 1000,
      heapMB: r.heapMB, cacheFallback: r.cacheFallback?.split(':')[0] ?? null, everyPageS: r.readAll ? r.readAll.totalMs / 1000 : null, maxPageMs: r.readAll?.maxMs,
      pdfJpeg: r.pdf?.jpegPages, drawn: r.readAll?.rendered || undefined, drawAvgMs: r.readAll?.renderAvgMs ?? undefined,
      longTasks: r.readAll?.rendered ? r.readAll.longTasks : undefined, error: r.error,
    })))
    for (const r of rows) expect(r.error, r.file).toBeNull()

    // pdf.js painting: renderer worker (above) vs main thread, on the Internet Archive scan.
    const ia = join(comics, 'Superworld Comics 001 (Komos, 1940).pdf')
    if (existsSync(ia)) {
      await page.goto('/archive?pdf-main-thread')
      const main = await openAndRead(page, ia, 10 * 60_000)
      const worker = rows.find(r => r.file === 'Superworld Comics 001 (Komos, 1940).pdf')
      const cmp = { worker: worker?.readAll, mainThread: main.readAll }
      writeFileSync(join(root, 'test-results/pdf-render-compare.json'), JSON.stringify(cmp, null, 2))
      console.log('pdf.js painting, worker vs main thread:', JSON.stringify(cmp))
    }
  })
})
