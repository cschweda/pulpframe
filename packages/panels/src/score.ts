/**
 * Scoring against hand labels (design.md §10, "Phase 0 measurement"): a page
 * is correct when every true panel is matched by a detected box with
 * IoU >= 0.85, there are no extra boxes, and the reading order matches.
 * Non-story pages (and whole-page labels) are correct when the detector falls
 * back to the whole page.
 */
import { type Box, type PageLabel, iou } from './labels'

export const IOU_THRESHOLD = 0.85

export interface PageScore {
  image: string
  correct: boolean
  /** Counted toward the "standard-grid" target. */
  grid: boolean
  expected: number
  detected: number
  matched: number
  /** Mean IoU of the matched panels (1 for a correct whole-page fallback). */
  meanIou: number
  problem: string | null
}

export function scorePage(label: PageLabel, detected: { panels: Box[], wholePage: boolean }): PageScore {
  const base = { image: label.image, grid: label.layout === 'grid', expected: label.panels.length, detected: detected.panels.length }
  const wantWhole = label.wholePage || label.kind !== 'story'
  if (wantWhole) {
    return detected.wholePage
      ? { ...base, correct: true, matched: 0, meanIou: 1, problem: null }
      : { ...base, correct: false, matched: 0, meanIou: 0, problem: `should be whole page, found ${detected.panels.length} panels` }
  }
  if (detected.wholePage) return { ...base, correct: false, matched: 0, meanIou: 0, problem: 'fell back to whole page' }

  // Greedy one-to-one matching by IoU, best pairs first.
  const pairs: [number, number, number][] = []
  label.panels.forEach((t, i) => detected.panels.forEach((d, j) => { const v = iou(t, d); if (v > 0) pairs.push([v, i, j]) }))
  pairs.sort((a, b) => b[0] - a[0])
  const truthTo = new Map<number, number>(), usedD = new Set<number>()
  const ious: number[] = []
  for (const [v, i, j] of pairs) {
    if (v < IOU_THRESHOLD || truthTo.has(i) || usedD.has(j)) continue
    truthTo.set(i, j); usedD.add(j); ious.push(v)
  }
  const matched = truthTo.size
  const meanIou = ious.length ? ious.reduce((s, v) => s + v, 0) / ious.length : 0
  let problem: string | null = null
  if (matched < label.panels.length) problem = `${label.panels.length - matched} of ${label.panels.length} panels not found`
  else if (detected.panels.length > matched) problem = `${detected.panels.length - matched} extra box(es)`
  else {
    const order = label.panels.map((_, i) => truthTo.get(i)!)
    if (order.some((j, k) => k > 0 && j < order[k - 1]!)) problem = 'reading order differs'
  }
  return { ...base, correct: problem === null, matched, meanIou, problem }
}

export interface Summary {
  pages: number
  correct: number
  percent: number
  gridPages: number
  gridCorrect: number
  gridPercent: number | null
}

export function summarize(scores: PageScore[]): Summary {
  const grid = scores.filter(s => s.grid)
  const pct = (a: number, b: number) => Math.round(a / b * 1000) / 10
  return {
    pages: scores.length,
    correct: scores.filter(s => s.correct).length,
    percent: scores.length ? pct(scores.filter(s => s.correct).length, scores.length) : 0,
    gridPages: grid.length,
    gridCorrect: grid.filter(s => s.correct).length,
    gridPercent: grid.length ? pct(grid.filter(s => s.correct).length, grid.length) : null,
  }
}
