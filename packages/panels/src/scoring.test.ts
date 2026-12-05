/**
 * The detector scored against the hand-labelled pages (design.md §10).
 * Run: pnpm score:panels   (prints the % correct and the worst pages)
 *
 * Label sets (each a labels folder plus the folder of its page images):
 *   packages/panels/fixtures/labels + fixtures/pages        (public domain, committed labels)
 *   local-comics/labels             + local-comics/pages    (the author's comics, never committed)
 * With DETECT_ALL=1, unlabelled pages are detected too and every result is
 * written to test-results/panels/detections.json (for scripts/draw-panels.py).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import jpeg from 'jpeg-js'
import { describe, expect, it } from 'vitest'
import { detectPanels, type Detection } from './detect'
import { labelFileName, parseLabel, type PageLabel } from './labels'
import { type PageScore, scorePage, summarize } from './score'

const root = join(import.meta.dirname, '../../..')
const SETS = [
  { name: 'public domain', labels: 'packages/panels/fixtures/labels', pages: 'fixtures/pages' },
  { name: 'local', labels: 'local-comics/labels', pages: 'local-comics/pages' },
]

function decode(path: string) {
  return jpeg.decode(readFileSync(path), { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 2048 })
}

interface Item { set: string, image: string, path: string, label: PageLabel | null }

function items(): Item[] {
  const out: Item[] = []
  for (const s of SETS) {
    const pages = join(root, s.pages)
    if (!existsSync(pages)) continue
    for (const image of readdirSync(pages).filter(f => /\.jpe?g$/i.test(f)).sort()) {
      const lp = join(root, s.labels, labelFileName(image))
      const label = existsSync(lp) ? parseLabel(readFileSync(lp, 'utf8')) : null
      if (label || process.env.DETECT_ALL) out.push({ set: s.name, image, path: join(pages, image), label })
    }
  }
  return out
}

const all = items()

describe.skipIf(!all.length)('panel detector against the labelled pages', () => {
  it('scores', { timeout: 600_000 }, () => {
    const scores: (PageScore & { set: string, ms: number })[] = []
    const dump: Record<string, Detection & { ms: number, label: PageLabel | null }> = {}
    for (const it of all) {
      const img = decode(it.path)
      const t = performance.now()
      const det = detectPanels(img, { debug: !!process.env.DEBUG_IMAGE && it.image.includes(process.env.DEBUG_IMAGE) })
      const ms = Math.round(performance.now() - t)
      if (det.debug) {
        // Grey: paper; white: gutter (paper reached from the page edge); black: everything else.
        const { width, height, paper, gutter } = det.debug
        const px = Buffer.alloc(width * height)
        for (let i = 0; i < px.length; i++) px[i] = gutter[i] ? 255 : paper[i] ? 140 : 0
        mkdirSync(join(root, 'test-results/panels'), { recursive: true })
        writeFileSync(join(root, `test-results/panels/${it.image}.pgm`), Buffer.concat([Buffer.from(`P5 ${width} ${height} 255\n`), px]))
        delete det.debug
      }
      dump[`${it.set}/${it.image}`] = { ...det, ms, label: it.label }
      if (it.label) scores.push({ ...scorePage(it.label, det), set: it.set, ms })
    }
    if (process.env.DETECT_ALL) {
      mkdirSync(join(root, 'test-results/panels'), { recursive: true })
      writeFileSync(join(root, 'test-results/panels/detections.json'), JSON.stringify(dump, null, 1))
    }
    if (!scores.length) return
    for (const set of new Set(scores.map(s => s.set))) {
      const sub = scores.filter(s => s.set === set)
      const sum = summarize(sub)
      console.log(`\n${set}: ${sum.correct}/${sum.pages} pages correct (${sum.percent}%); standard-grid pages ${sum.gridCorrect}/${sum.gridPages}${sum.gridPercent === null ? '' : ` (${sum.gridPercent}%)`}`)
      const worst = sub.filter(s => !s.correct).sort((a, b) => a.meanIou - b.meanIou)
      for (const w of worst.slice(0, 10)) console.log(`  ✗ ${w.image}${w.grid ? ' [grid]' : ''}: ${w.problem} (found ${w.detected}, expected ${w.expected}, mean IoU ${w.meanIou.toFixed(2)})`)
      const ms = sub.map(s => s.ms).sort((a, b) => a - b)
      console.log(`  detection time: median ${ms[Math.floor(ms.length / 2)]} ms, max ${ms.at(-1)} ms (Node, full-size JPEG decode not included)`)
    }
    const summary = summarize(scores)
    mkdirSync(join(root, 'test-results'), { recursive: true })
    writeFileSync(join(root, 'test-results/panel-score.json'), JSON.stringify({ summary, scores }, null, 2))
    expect(summary.pages).toBeGreaterThan(0)
  })
})
