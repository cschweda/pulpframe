/**
 * The detector on synthetic pages (synthetic.ts): exact boxes, so a
 * reproducible score in CI. Part of `pnpm score:panels`.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { detectPanels } from './detect'
import { scorePage, summarize } from './score'
import { type SyntheticKind, syntheticPage } from './synthetic'

const SET: [number, SyntheticKind][] = [
  ...Array.from({ length: 40 }, (_, i) => [i + 1, 'grid'] as [number, SyntheticKind]),
  ...Array.from({ length: 5 }, (_, i) => [100 + i, 'splash'] as [number, SyntheticKind]),
  ...Array.from({ length: 5 }, (_, i) => [200 + i, 'text'] as [number, SyntheticKind]),
]

// A stress test, harder than real pages (random pale shapes and balloons that
// break panel borders); the ≥80% target is measured on hand-labelled pages.
// This floor only catches regressions.
const GRID_FLOOR = 85

describe('panel detector on synthetic pages', () => {
  it(`scores at least ${GRID_FLOOR}% of the grid pages correct`, { timeout: 300_000 }, () => {
    const scores = SET.map(([seed, kind]) => {
      const { image, label } = syntheticPage(seed, kind)
      const det = detectPanels(image)
      if (process.env.DUMP?.split(',').includes(String(seed))) {
        // For scripts/draw-panels.py: the page as a PPM plus the detection.
        const dir = join(import.meta.dirname, '../../../test-results/panels/synthetic')
        mkdirSync(dir, { recursive: true })
        const rgb = Buffer.alloc(image.width * image.height * 3)
        for (let i = 0; i < image.width * image.height; i++) for (let k = 0; k < 3; k++) rgb[i * 3 + k] = image.data[i * 4 + k]!
        writeFileSync(join(dir, `${label.image}.ppm`), Buffer.concat([Buffer.from(`P6 ${image.width} ${image.height} 255\n`), rgb]))
        writeFileSync(join(dir, `${label.image}.json`), JSON.stringify({ ...det, label }))
      }
      return scorePage(label, det)
    })
    const s = summarize(scores)
    console.log(`\nsynthetic: ${s.correct}/${s.pages} pages correct (${s.percent}%); grid pages ${s.gridCorrect}/${s.gridPages} (${s.gridPercent}%)`)
    for (const w of scores.filter(x => !x.correct).slice(0, 10)) console.log(`  ✗ ${w.image}: ${w.problem} (found ${w.detected}, expected ${w.expected}, mean IoU ${w.meanIou.toFixed(2)})`)
    const root = join(import.meta.dirname, '../../..')
    mkdirSync(join(root, 'test-results'), { recursive: true })
    writeFileSync(join(root, 'test-results/panel-score-synthetic.json'), JSON.stringify({ summary: s, scores }, null, 2))
    expect(s.gridPercent).toBeGreaterThanOrEqual(GRID_FLOOR)
  })
})
