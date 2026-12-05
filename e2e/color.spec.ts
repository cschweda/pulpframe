/**
 * Goal 6: pages keep their colours. Loads the colour-test CBZ, CB7 and PDF
 * (scripts/build-color-fixtures.py) on /color and reads the pixel Chromium
 * actually composited for each page, then compares it with what the page's
 * colour profile says it should be.
 *
 * Playwright starts Chromium with --force-color-profile=srgb, so screenshots
 * are in sRGB. The second block pretends the screen is Display P3, to check
 * that wide-gamut images are shown as created rather than squeezed to sRGB.
 * Results go to test-results/color-<screen>.json.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'
import { chromium, expect, test, type Page } from '@playwright/test'
import { centre } from './png'

const root = join(import.meta.dirname, '..')
const fixtures = join(root, 'fixtures/color')
const have = existsSync(join(fixtures, 'expected.json'))

interface Expectation {
  id: string
  honoured: number[]
  ignored: number[]
  p3?: { honoured: number[], ignored: number[] }
  tolerance?: number
  optional?: boolean
}
interface Row { tile: string, state: string, page: number[] | null, swatch: number[], ignoredSwatch: number[], want: number[], diff: number | null, verdict: string }

const distance = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)))

async function measure(page: Page, screen: 'srgb' | 'p3'): Promise<Row[]> {
  const expected = JSON.parse(readFileSync(join(fixtures, 'expected.json'), 'utf8')) as { files: Record<string, Expectation>, pdf: Expectation[] }
  const all = [...Object.values(expected.files), ...expected.pdf]
  await page.goto('/color')
  await page.getByRole('button', { name: 'Load the test pages' }).click()
  const tiles = page.locator('[data-testid^="tile-"]')
  await expect(page.getByText(/^Showing \d+ test pages/).last()).toBeVisible({ timeout: 60_000 })
  await expect(tiles.locator('[data-state="loading"]')).toHaveCount(0)
  const rows: Row[] = []
  for (const tile of await tiles.all()) {
    const key = (await tile.getAttribute('data-testid'))!.slice(5)
    const exp = all.find(e => key.endsWith(`-${e.id}`))!
    const state = (await tile.getAttribute('data-state'))!
    // The swatches are CSS colours (what the profile says, and what dropping it would give).
    // They go through the same colour pipeline as the page, so they are the reference on any screen.
    const swatch = centre(await tile.getByTestId('swatch-honoured').screenshot())
    const ignoredSwatch = centre(await tile.getByTestId('swatch-ignored').screenshot())
    const px = state === 'done' ? centre(await tile.getByTestId('sample').screenshot()) : null
    const diff = px && distance(px, swatch)
    const tol = exp.tolerance ?? 4
    const verdict = !px ? state
      : diff! <= tol ? (distance(swatch, ignoredSwatch) > tol ? 'honoured' : 'ok')
        : distance(px, ignoredSwatch) <= tol ? 'IGNORED' : 'WRONG'
    rows.push({ tile: key, state, page: px, swatch, ignoredSwatch, want: exp.honoured, diff, verdict })
  }
  mkdirSync(join(root, 'test-results'), { recursive: true })
  writeFileSync(join(root, `test-results/color-${screen}.json`), JSON.stringify(rows, null, 2))
  console.table(rows.map(r => ({ ...r, page: r.page?.join(','), swatch: r.swatch.join(','), ignoredSwatch: r.ignoredSwatch.join(','), want: r.want.join(',') })))
  return rows
}

/** JPEG XL may be unsupported; then the page must say so (checked separately). */
const JXL = /-jxl$/

test.describe('full color (sRGB screen)', () => {
  test.skip(!have, 'run scripts/build-color-fixtures.py first')

  test('every page shows the colours its profile asks for', async ({ page }) => {
    const rows = await measure(page, 'srgb')
    expect(rows.length).toBeGreaterThanOrEqual(25)
    for (const r of rows.filter(r => !JXL.test(r.tile))) {
      expect.soft(r.verdict, `${r.tile}: page ${r.page} vs ${r.swatch}`).toMatch(/^(honoured|ok)$/)
    }
    // On sRGB the swatches must also be the expected numbers: this anchors the method.
    for (const r of rows) expect.soft(distance(r.swatch, r.want), r.tile).toBeLessThanOrEqual(2)
    // JPEG XL: either it shows correctly or the page says the browser can't show it.
    for (const r of rows.filter(r => r.tile.endsWith('-jxl'))) expect(['honoured', 'ok', 'unsupported']).toContain(r.verdict)
  })
})

test.describe('full color (Display P3 screen)', () => {
  test.skip(!have, 'run scripts/build-color-fixtures.py first')
  // Headless Chromium converts to the P3 screen's numbers but composites in the sRGB
  // gamut, so even CSS color(display-p3 0 1 0) is clipped there. What this can check is
  // that every page is converted exactly like the equivalent CSS colour; whether a P3
  // green really looks more vivid needs a real wide-gamut display (see /color).
  test('pages are converted for a P3 screen like CSS colours are', async ({ baseURL }) => {
    // Chromium keeps the last of repeated switches, so this overrides Playwright's sRGB.
    const browser = await chromium.launch({ args: ['--force-color-profile=display-p3-d65'] })
    const page = await browser.newPage({ baseURL })
    const rows = await measure(page, 'p3')
    expect(await page.getByTestId('gamut').textContent()).toContain('Wide gamut')
    for (const r of rows.filter(r => !JXL.test(r.tile) || r.state === 'done')) {
      expect.soft(r.verdict, `${r.tile}: page ${r.page} vs ${r.swatch}`).toMatch(/^(honoured|ok)$/)
    }
    // Proof the screen really is P3: plain sRGB green needs different numbers there.
    for (const r of rows.filter(r => r.tile.endsWith('-srgb-green'))) expect(distance(r.page!, [0, 255, 0])).toBeGreaterThan(50)
    await browser.close()
  })
})

/** A stored (uncompressed) ZIP, enough for a test CBZ. */
function storedZip(files: Array<[string, Uint8Array]>): Buffer {
  const local: Buffer[] = [], central: Buffer[] = []
  let offset = 0
  for (const [name, data] of files) {
    const n = Buffer.from(name), crc = crc32(data)
    const h = Buffer.alloc(30)
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc, 14)
    h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc, 16)
    c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42)
    local.push(h, n, Buffer.from(data)); central.push(c, n)
    offset += 30 + n.length + data.length
  }
  const cd = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, cd, end])
}

test.describe('pages the browser cannot show', () => {
  test.skip(!have, 'run scripts/build-color-fixtures.py first')

  test('get a notice instead of a blank page', async ({ page }) => {
    const good = new Uint8Array(readFileSync(join(fixtures, 'pages/01 untagged.jpg')))
    const damaged = good.slice(0, 200) // a JPEG cut off in its header
    await page.goto('/archive')
    await page.getByTestId('comic-file').setInputFiles({
      name: 'Damaged page.cbz', mimeType: 'application/zip',
      buffer: storedZip([['01.jpg', good], ['02.jpg', damaged], ['03.jpg', good]]),
    })
    await expect(page.getByTestId('page-image')).toBeVisible()
    await page.getByRole('button', { name: 'Next page' }).click()
    await expect(page.getByTestId('page-notice')).toContainText('Page 2 (02.jpg) couldn\'t be shown')
    await expect(page.getByTestId('page-image')).toBeHidden()
    await page.getByRole('button', { name: 'Next page' }).click()
    await expect(page.getByTestId('page-image')).toBeVisible()
    await expect(page.getByTestId('page-notice')).toHaveCount(0)
  })
})
