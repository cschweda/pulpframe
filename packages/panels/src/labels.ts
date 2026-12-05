/**
 * Panel boxes and the hand-labelled test-set format (design.md §5, §10).
 * Every coordinate is a fraction of the page (0–1), so a label still fits a
 * re-scan of the same page at a different resolution.
 */

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export type PageKind = 'story' | 'cover' | 'ad' | 'text' | 'other'

/**
 * 'grid': rectangular panels in rows and columns (what the ≥80% target in
 * design.md §10 is about); 'irregular': slanted, overlapping or borderless
 * panels.
 */
export type PageLayout = 'grid' | 'irregular'

export interface PageLabel {
  version: 1
  /** Image file name the label belongs to. */
  image: string
  /** Natural pixel size of the image when it was labelled (for reference). */
  width: number
  height: number
  kind: PageKind
  /** True when the page should be read as a whole (splash, ad, letters page). */
  wholePage: boolean
  /** Story pages only; missing in older labels (treated as not grid). */
  layout?: PageLayout
  /** Panels in reading order. Empty when wholePage is true. */
  panels: Box[]
  note?: string
  updatedAt: string
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

/** Clamp a box into the page and give it a positive size. */
export function normalizeBox(b: Box): Box {
  let { x, y, w, h } = b
  if (w < 0) { x += w; w = -w }
  if (h < 0) { y += h; h = -h }
  x = clamp01(x)
  y = clamp01(y)
  w = Math.min(w, 1 - x)
  h = Math.min(h, 1 - y)
  return { x, y, w, h }
}

export function area(b: Box): number {
  return Math.max(0, b.w) * Math.max(0, b.h)
}

/** Intersection over union of two boxes (0 = no overlap, 1 = identical). */
export function iou(a: Box, b: Box): number {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  const inter = ix * iy
  const union = area(a) + area(b) - inter
  return union > 0 ? inter / union : 0
}

/**
 * Western reading order: rows top to bottom, left to right within a row.
 * A box joins the current row when it overlaps the row vertically by more
 * than half of the smaller height, which tolerates slightly skewed scans and
 * panels of different heights side by side.
 */
export function defaultReadingOrder(boxes: readonly Box[]): Box[] {
  const sorted = [...boxes].sort((a, b) => a.y - b.y || a.x - b.x)
  const rows: Box[][] = []
  for (const box of sorted) {
    const row = rows.at(-1)
    if (row && row.some(r => verticalOverlap(r, box) > 0.5 * Math.min(r.h, box.h))) {
      row.push(box)
    } else {
      rows.push([box])
    }
  }
  return rows.flatMap(row => row.sort((a, b) => a.x - b.x))
}

function verticalOverlap(a: Box, b: Box): number {
  return Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
}

export const PAGE_KINDS: readonly PageKind[] = ['story', 'cover', 'ad', 'text', 'other']

/** Parse and check a label file. Throws with a readable message when it's malformed. */
export function parseLabel(json: string): PageLabel {
  const v = JSON.parse(json) as Partial<PageLabel>
  if (v.version !== 1) throw new Error('Unsupported label version')
  if (typeof v.image !== 'string') throw new Error('Label is missing "image"')
  if (!Array.isArray(v.panels)) throw new Error('Label is missing "panels"')
  for (const p of v.panels) {
    for (const k of ['x', 'y', 'w', 'h'] as const) {
      if (typeof p[k] !== 'number' || p[k] < 0 || p[k] > 1) {
        throw new Error(`Panel coordinate "${k}" must be a number from 0 to 1`)
      }
    }
  }
  return {
    version: 1,
    image: v.image,
    width: v.width ?? 0,
    height: v.height ?? 0,
    kind: PAGE_KINDS.includes(v.kind as PageKind) ? v.kind as PageKind : 'story',
    wholePage: Boolean(v.wholePage),
    ...(v.layout === 'grid' || v.layout === 'irregular' ? { layout: v.layout } : {}),
    panels: v.panels,
    note: v.note,
    updatedAt: v.updatedAt ?? new Date(0).toISOString(),
  }
}

/** Stable, diff-friendly JSON: coordinates rounded to 4 decimals (0.01% of the page). */
export function serializeLabel(label: PageLabel): string {
  const r = (n: number) => Math.round(n * 10000) / 10000
  return JSON.stringify({
    ...label,
    panels: label.panels.map(p => ({ x: r(p.x), y: r(p.y), w: r(p.w), h: r(p.h) })),
  }, null, 2) + '\n'
}

/** File name of the label for an image: "page 012.jpg" → "page 012.json". */
export function labelFileName(image: string): string {
  return image.replace(/\.[^.]+$/, '') + '.json'
}
