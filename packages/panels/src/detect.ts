/**
 * Panel detection (design.md §7.2), written for scanned newsprint: yellowed,
 * off-white gutters, slight skew, two-page spreads, letters and ad pages.
 * Pure function on RGBA pixels, so it runs the same in a worker and in Node.
 *
 * 1. Shrink the page (about 1000 px on the long side).
 * 2. Sample this page's own paper colour from its margins, not white.
 * 3. Paper mask: pixels close to the paper colour, smoothed to drop specks.
 * 4. Gutters: flood the paper mask from the page edge. Slanted gutters are no
 *    harder than straight ones, since nothing assumes a grid.
 * 5. Panels: connected areas that aren't gutter. Small bits (balloon tails,
 *    page numbers) are dropped; boxes inside boxes are merged.
 * 6. Split areas that a balloon or a touching border joined, along lines
 *    that are almost all paper (recursive cuts).
 * 7. Two-page spreads are split at the middle first, left page read first.
 * 8. Low confidence (text pages, ads, splashes) means "show the whole page".
 */
import { type Box, defaultReadingOrder } from './labels'

export interface RGBAImage {
  width: number
  height: number
  data: Uint8ClampedArray | Uint8Array
}

export interface Detection {
  /** Panels in reading order, as fractions of the page. Empty when wholePage. */
  panels: Box[]
  wholePage: boolean
  /** 0–1: how much the result looks like a panel layout. */
  confidence: number
  /** Why it decided what it did, for the debug view. */
  reason: string
  /** Sampled paper colour. */
  paper: [number, number, number]
  /** Two-page spread split down the middle. */
  spread: boolean
  /** Candidate boxes before the confidence check (for the debug view). */
  candidates: Box[]
  version: string
  debug?: { width: number, height: number, paper: Uint8Array, gutter: Uint8Array, leaky: Uint8Array }
}

export const DETECTOR_VERSION = 'gutter-flood-8'

/** Bridges narrower than 2x this fraction of the page's long side are cut (balloons across gutters). */
const BRIDGE = 0.012
/** Ink lines thinner than 2x this fraction of the long side are see-through for the leaky flood. */
const THIN_LINE = 0.003

export interface DetectOptions {
  /** Long side of the working image in pixels. */
  workSize?: number
  /** Areas smaller than this fraction of the page are not panels. */
  minPanelArea?: number
  /** Return the working masks (for the debug view and tests). */
  debug?: boolean
}

interface Work {
  w: number
  h: number
  rgb: Uint8Array // 3 per pixel
}

/** Box-filter downscale to about `size` px on the long side. */
function shrink(img: RGBAImage, size: number): { work: Work, scale: number } {
  const scale = Math.min(1, size / Math.max(img.width, img.height))
  const w = Math.max(1, Math.round(img.width * scale))
  const h = Math.max(1, Math.round(img.height * scale))
  const rgb = new Uint8Array(w * h * 3)
  const sx = img.width / w
  const sy = img.height / h
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * sy)
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy))
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * sx)
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx))
      let r = 0, g = 0, b = 0, n = 0
      // Sample at most a 4x4 grid inside the source cell: fast and smooth enough.
      const stepY = Math.max(1, Math.floor((y1 - y0) / 4))
      const stepX = Math.max(1, Math.floor((x1 - x0) / 4))
      for (let yy = y0; yy < y1; yy += stepY) {
        for (let xx = x0; xx < x1; xx += stepX) {
          const i = (yy * img.width + xx) * 4
          r += img.data[i]!; g += img.data[i + 1]!; b += img.data[i + 2]!; n++
        }
      }
      const o = (y * w + x) * 3
      rgb[o] = r / n; rgb[o + 1] = g / n; rgb[o + 2] = b / n
    }
  }
  return { work: { w, h, rgb }, scale }
}

const lum = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b

/**
 * The paper colour: the most common light colour in a band around the page
 * edge, plus how much it varies (for the threshold).
 */
function samplePaper({ w, h, rgb }: Work): { paper: [number, number, number], tolerance: number } {
  const band = Math.max(2, Math.round(Math.min(w, h) * 0.06))
  const hist = new Map<number, number>()
  const px: number[] = []
  const add = (x: number, y: number) => {
    const o = (y * w + x) * 3
    const r = rgb[o]!, g = rgb[o + 1]!, b = rgb[o + 2]!
    if (lum(r, g, b) < 110) return // ink and scan edges aren't paper
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)
    hist.set(key, (hist.get(key) ?? 0) + 1)
    px.push(o)
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x < band || y < band || x >= w - band || y >= h - band) add(x, y)
    }
  }
  if (!hist.size) return { paper: [255, 255, 255], tolerance: 40 }
  let best = 0, bestN = -1
  for (const [k, n] of hist) if (n > bestN) { best = k; bestN = n }
  const centre = [((best >> 10) & 31) * 8 + 4, ((best >> 5) & 31) * 8 + 4, (best & 31) * 8 + 4]
  // Refine: mean and spread of the pixels near the mode.
  let sr = 0, sg = 0, sb = 0, n = 0
  const near: number[] = []
  for (const o of px) {
    const d = Math.max(Math.abs(rgb[o]! - centre[0]!), Math.abs(rgb[o + 1]! - centre[1]!), Math.abs(rgb[o + 2]! - centre[2]!))
    if (d <= 24) { sr += rgb[o]!; sg += rgb[o + 1]!; sb += rgb[o + 2]!; n++; near.push(d) }
  }
  const paper: [number, number, number] = n ? [sr / n, sg / n, sb / n] : centre as [number, number, number]
  near.sort((a, b) => a - b)
  const spread = near[Math.floor(near.length * 0.9)] ?? 10
  return { paper, tolerance: Math.min(70, Math.max(26, spread * 2 + 14)) }
}

/** 1 where the pixel looks like paper (or lighter than it). */
function paperMask({ w, h, rgb }: Work, paper: [number, number, number], tol: number): Uint8Array {
  const m = new Uint8Array(w * h)
  const pl = lum(...paper)
  for (let i = 0, o = 0; i < w * h; i++, o += 3) {
    const r = rgb[o]!, g = rgb[o + 1]!, b = rgb[o + 2]!
    const d = Math.max(Math.abs(r - paper[0]), Math.abs(g - paper[1]), Math.abs(b - paper[2]))
    // Lighter than the paper and not strongly coloured counts too (bleached spots, white-out).
    const sat = Math.max(r, g, b) - Math.min(r, g, b)
    m[i] = d < tol || (lum(r, g, b) > pl && sat < 40) ? 1 : 0
  }
  // 3x3 majority filter: removes halftone specks and pinholes.
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0
      for (let dy = -1; dy <= 1; dy++) {
        const yy = Math.min(h - 1, Math.max(0, y + dy))
        for (let dx = -1; dx <= 1; dx++) s += m[yy * w + Math.min(w - 1, Math.max(0, x + dx))]!
      }
      out[y * w + x] = s >= 5 ? 1 : 0
    }
  }
  return out
}

/** Flood the paper mask from every paper pixel on the page edge: the gutter network. */
function floodGutters(mask: Uint8Array, w: number, h: number): Uint8Array {
  const g = new Uint8Array(w * h)
  const stack = new Int32Array(w * h)
  let sp = 0
  const seed = (i: number) => { if (mask[i] && !g[i]) { g[i] = 1; stack[sp++] = i } }
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x) }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1) }
  while (sp) {
    const i = stack[--sp]!
    const x = i % w
    if (x > 0) seed(i - 1)
    if (x < w - 1) seed(i + 1)
    if (i >= w) seed(i - w)
    if (i < w * (h - 1)) seed(i + w)
  }
  return g
}

/**
 * Chamfer (3-4) distance from every pixel to the nearest pixel where
 * `inside` is 0, in units of 1/3 px. Two passes, linear time.
 */
function distanceTo0(inside: Uint8Array, w: number, h: number): Uint32Array {
  const INF = 1 << 30
  const d = new Uint32Array(w * h)
  for (let i = 0; i < w * h; i++) d[i] = inside[i] ? INF : 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (!d[i]) continue
      let v = d[i]!
      if (x > 0) v = Math.min(v, d[i - 1]! + 3)
      if (y > 0) {
        v = Math.min(v, d[i - w]! + 3)
        if (x > 0) v = Math.min(v, d[i - w - 1]! + 4)
        if (x < w - 1) v = Math.min(v, d[i - w + 1]! + 4)
      }
      d[i] = v
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x
      if (!d[i]) continue
      let v = d[i]!
      if (x < w - 1) v = Math.min(v, d[i + 1]! + 3)
      if (y < h - 1) {
        v = Math.min(v, d[i + w]! + 3)
        if (x < w - 1) v = Math.min(v, d[i + w + 1]! + 4)
        if (x > 0) v = Math.min(v, d[i + w - 1]! + 4)
      }
      d[i] = v
    }
  }
  return d
}

/**
 * Morphological opening with a disk of radius r: removes every part of the
 * set narrower than 2r (a balloon or caption bridging a gutter) while a
 * panel keeps its outline, give or take rounded corners.
 */
function open(set: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const t = Math.round(r * 3)
  const inner = distanceTo0(set, w, h)
  const eroded = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) eroded[i] = inner[i]! > t ? 1 : 0
  const notEroded = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) notEroded[i] = eroded[i] ? 0 : 1
  const outer = distanceTo0(notEroded, w, h)
  const out = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) out[i] = set[i] && outer[i]! <= t ? 1 : 0
  return out
}

interface Region { x0: number, y0: number, x1: number, y1: number, area: number, label: number }

/** Connected areas of non-gutter pixels (4-connected). */
function regions(gutter: Uint8Array, w: number, h: number): { labels: Int32Array, list: Region[] } {
  const labels = new Int32Array(w * h)
  const list: Region[] = []
  const stack = new Int32Array(w * h)
  let next = 1
  for (let start = 0; start < w * h; start++) {
    if (gutter[start] || labels[start]) continue
    const r: Region = { x0: w, y0: h, x1: 0, y1: 0, area: 0, label: next }
    let sp = 0
    labels[start] = next
    stack[sp++] = start
    while (sp) {
      const i = stack[--sp]!
      const x = i % w, y = (i - x) / w
      r.area++
      if (x < r.x0) r.x0 = x
      if (x > r.x1) r.x1 = x
      if (y < r.y0) r.y0 = y
      if (y > r.y1) r.y1 = y
      const push = (j: number) => { if (!gutter[j] && !labels[j]) { labels[j] = next; stack[sp++] = j } }
      if (x > 0) push(i - 1)
      if (x < w - 1) push(i + 1)
      if (y > 0) push(i - w)
      if (y < h - 1) push(i + w)
    }
    list.push(r)
    next++
  }
  return { labels, list }
}

interface Rect { x0: number, y0: number, x1: number, y1: number } // inclusive pixels

/** A region as a pixel set: its bounding rectangle plus a membership bitmap (whole-image indexed). */
interface Piece { r: Rect, member: Uint8Array }

const rectArea = (r: Rect) => (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1)
const overlapArea = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + 1) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) + 1)

interface Ctx { mask: Uint8Array, w: number, h: number, minGap: number, minSide: number }

/**
 * The best straight cut through a piece: a band at least `minGap` wide,
 * horizontal-ish (`horizontal`) or vertical-ish, possibly slanted, along which
 * almost every pixel of the piece is paper. A balloon crossing the gutter is
 * tolerated (clear >= 85%). Both sides must keep a real amount of artwork, so
 * a white sky inside a panel is never cut off.
 */
function bestCut(c: Ctx, p: Piece, horizontal: boolean): { k: number, d: number } | null {
  const { mask, w } = c
  const { r, member } = p
  const len = horizontal ? r.y1 - r.y0 + 1 : r.x1 - r.x0 + 1 // where the band can sit
  const across = horizontal ? r.x1 - r.x0 + 1 : r.y1 - r.y0 + 1 // the band's length
  if (len < 2 * c.minSide + c.minGap) return null
  const maxD = Math.round(len * 0.12) // slant: the far end may be 12% of the region higher or lower
  const dStep = Math.max(1, Math.round(maxD / 12))
  const step = Math.max(1, Math.floor(across / 200))
  let best: { k: number, d: number, score: number } | null = null
  for (let d = -maxD; d <= maxD; d += dStep) {
    // clear[k]: is the line from (start, k) to (end, k + d) clear?
    let runStart = -1
    let runSum = 0
    for (let k = 0; k <= len; k++) {
      let ok = false
      let frac = 0
      if (k < len) {
        let inside = 0, paper = 0
        for (let t = 0; t < across; t += step) {
          const off = k + Math.round(d * t / across)
          if (off < 0 || off >= len) continue
          const x = horizontal ? r.x0 + t : r.x0 + off
          const y = horizontal ? r.y0 + off : r.y0 + t
          const i = y * w + x
          if (!member[i]) continue
          inside++
          paper += mask[i]!
        }
        frac = inside ? paper / inside : 1
        ok = inside > 0 && frac >= 0.85
      }
      if (ok) {
        if (runStart < 0) { runStart = k; runSum = 0 }
        runSum += frac
      } else if (runStart >= 0) {
        const width = k - runStart
        const mid = runStart + Math.floor(width / 2)
        if (width >= c.minGap && mid >= c.minSide && len - mid >= c.minSide && bordered(c, p, horizontal, runStart, k - 1, d, across, len)) {
          const score = width + 4 * runSum / width - Math.abs(d) / Math.max(1, maxD) // wide, clean, straight
          if (!best || score > best.score) {
            if (sidesHaveArt(c, p, horizontal, mid, d, across, len)) best = { k: mid, d, score }
          }
        }
        runStart = -1
      }
    }
  }
  return best && { k: best.k, d: best.d }
}

/**
 * A gutter has a panel border along each side: the lines just outside the
 * clear band (1–4 px out) are mostly ink. A clear stretch of a pale panel
 * background has no such edges.
 */
function bordered(c: Ctx, p: Piece, horizontal: boolean, k0: number, k1: number, d: number, across: number, len: number): boolean {
  const { mask, w } = c
  const { r, member } = p
  const step = Math.max(1, Math.floor(across / 200))
  const inkAt = (k: number) => {
    if (k < 0 || k >= len) return 0
    let inside = 0, ink = 0
    for (let t = 0; t < across; t += step) {
      const off = k + Math.round(d * t / across)
      if (off < 0 || off >= len) continue
      const x = horizontal ? r.x0 + t : r.x0 + off
      const y = horizontal ? r.y0 + off : r.y0 + t
      const i = y * w + x
      if (!member[i]) continue
      inside++
      ink += 1 - mask[i]!
    }
    return inside ? ink / inside : 0
  }
  let before = 0, after = 0
  for (let o = 1; o <= 4; o++) { before = Math.max(before, inkAt(k0 - o)); after = Math.max(after, inkAt(k1 + o)) }
  return before >= 0.7 && after >= 0.7
}

/** Which side of the cut line a pixel is on. */
function sideOf(r: Rect, horizontal: boolean, k: number, d: number, x: number, y: number): boolean {
  const across = horizontal ? r.x1 - r.x0 + 1 : r.y1 - r.y0 + 1
  const t = horizontal ? x - r.x0 : y - r.y0
  const off = horizontal ? y - r.y0 : x - r.x0
  return off < k + d * t / across
}

/** Both sides of a cut must hold artwork: at least 20% ink over at least minSide². */
function sidesHaveArt(c: Ctx, p: Piece, horizontal: boolean, k: number, d: number, _across: number, _len: number): boolean {
  const { mask, w } = c
  const { r, member } = p
  const n = [0, 0], ink = [0, 0]
  const step = Math.max(1, Math.floor(Math.sqrt(rectArea(r)) / 150))
  for (let y = r.y0; y <= r.y1; y += step) {
    for (let x = r.x0; x <= r.x1; x += step) {
      const i = y * w + x
      if (!member[i]) continue
      const s = sideOf(r, horizontal, k, d, x, y) ? 0 : 1
      n[s]!++
      if (!mask[i]) ink[s]!++
    }
  }
  const minPx = (c.minSide * c.minSide) / (step * step)
  return [0, 1].every(s => ink[s]! >= minPx && ink[s]! / Math.max(1, n[s]!) >= 0.2)
}

function split(c: Ctx, p: Piece, horizontal: boolean, k: number, d: number): [Piece, Piece] {
  const { w } = c
  const a = new Uint8Array(p.member.length), b = new Uint8Array(p.member.length)
  const ra: Rect = { x0: w, y0: c.h, x1: -1, y1: -1 }, rb: Rect = { ...ra }
  for (let y = p.r.y0; y <= p.r.y1; y++) {
    for (let x = p.r.x0; x <= p.r.x1; x++) {
      const i = y * w + x
      if (!p.member[i]) continue
      const [m, rr] = sideOf(p.r, horizontal, k, d, x, y) ? [a, ra] : [b, rb]
      m[i] = 1
      if (x < rr.x0) rr.x0 = x
      if (x > rr.x1) rr.x1 = x
      if (y < rr.y0) rr.y0 = y
      if (y > rr.y1) rr.y1 = y
    }
  }
  return [{ r: ra, member: a }, { r: rb, member: b }]
}

/** Recursive cuts, in reading order: rows first (top before bottom), then columns (left before right). */
function cut(c: Ctx, p: Piece, depth = 0): Piece[] {
  if (depth > 7 || p.r.x1 < p.r.x0) return [p]
  for (const horizontal of [true, false]) {
    const b = bestCut(c, p, horizontal)
    if (!b) continue
    const [first, second] = split(c, p, horizontal, b.k, b.d)
    return [...cut(c, first, depth + 1), ...cut(c, second, depth + 1)]
  }
  return [p]
}

/** Find the column nearest the middle that's mostly paper: the fold of a spread. */
function findFold(mask: Uint8Array, gutter: Uint8Array, w: number, h: number): number | null {
  let best: number | null = null, bestScore = 0.75
  for (let x = Math.floor(w * 0.42); x <= Math.ceil(w * 0.58); x++) {
    let s = 0
    for (let y = 0; y < h; y++) s += gutter[y * w + x]! || mask[y * w + x]!
    const score = s / h - Math.abs(x - w / 2) / w // prefer the centre
    if (score > bestScore) { bestScore = score; best = x }
  }
  return best
}

/**
 * Pull each edge of a box in to the panel's border when what lies beyond the
 * border is only a narrow protrusion (a balloon breaking out over the
 * gutter). A border is a line of ink across most of the box; the protrusion
 * covers little of it. Slanted panels, whose ink grows gradually, are left alone.
 */
function snapToBorder(c: Ctx, b: Rect): Rect {
  const { mask, w } = c
  const bw = b.x1 - b.x0 + 1, bh = b.y1 - b.y0 + 1
  // Share of the columns (or rows) with ink within a band `tol` thick starting at k.
  const cover = (horizontal: boolean, k: number, dir: 1 | -1) => {
    const span = horizontal ? bw : bh
    const tol = Math.max(2, Math.round(span * 0.02))
    let hit = 0
    for (let t = 0; t < span; t++) {
      for (let o = 0; o < tol; o++) {
        const kk = k + dir * o
        const x = horizontal ? b.x0 + t : kk
        const y = horizontal ? kk : b.y0 + t
        if (x < b.x0 || x > b.x1 || y < b.y0 || y > b.y1) continue
        if (!mask[y * w + x]) { hit++; break }
      }
    }
    return hit / span
  }
  const snap = (horizontal: boolean, from: number, dir: 1 | -1, limit: number) => {
    let maxBefore = 0
    for (let s = 0; s <= limit; s++) {
      const k = from + dir * s
      const f = cover(horizontal, k, dir)
      if (f >= 0.75) return s > 0 && maxBefore <= 0.45 ? k : from
      maxBefore = Math.max(maxBefore, f)
    }
    return from
  }
  const reach = Math.round(Math.max(c.w, c.h) * 0.05)
  const limY = Math.min(reach, Math.round(bh * 0.4)), limX = Math.min(reach, Math.round(bw * 0.4))
  return {
    y0: snap(true, b.y0, 1, limY),
    y1: snap(true, b.y1, -1, limY),
    x0: snap(false, b.x0, 1, limX),
    x1: snap(false, b.x1, -1, limX),
  }
}

/** Give every pixel of `allowed` to the nearest seed label, walking only through `allowed` (BFS). */
function grow(seeds: Int32Array, allowed: Uint8Array, w: number, h: number): Int32Array {
  const out = seeds.slice()
  const queue = new Int32Array(w * h)
  let head = 0, tail = 0
  for (let i = 0; i < w * h; i++) if (out[i]) queue[tail++] = i
  while (head < tail) {
    const i = queue[head++]!
    const x = i % w
    const l = out[i]!
    const visit = (j: number) => { if (allowed[j] && !out[j]) { out[j] = l; queue[tail++] = j } }
    if (x > 0) visit(i - 1)
    if (x < w - 1) visit(i + 1)
    if (i >= w) visit(i - w)
    if (i < w * (h - 1)) visit(i + w)
  }
  return out
}

/**
 * Two neighbouring pieces of one panel area are two panels only if they meet
 * at a narrow neck (a balloon or caption across a gutter, much shorter than
 * either panel's side). Pieces that meet along most of their side are one
 * panel the leaky flood cut up (a pale panel background): join them again.
 */
function mergeFalseSplits(owner: Int32Array, w: number, h: number) {
  interface Ext { x0: number, y0: number, x1: number, y1: number }
  const ext = new Map<number, Ext>()
  const seams = new Map<string, Ext>()
  const extend = <K>(m: Map<K, Ext>, k: K, x: number, y: number) => {
    const e = m.get(k)
    if (!e) m.set(k, { x0: x, y0: y, x1: x, y1: y })
    else { if (x < e.x0) e.x0 = x; if (x > e.x1) e.x1 = x; if (y < e.y0) e.y0 = y; if (y > e.y1) e.y1 = y }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const a = owner[i]!
      if (!a) continue
      extend(ext, a, x, y)
      for (const j of [x < w - 1 ? i + 1 : -1, y < h - 1 ? i + w : -1]) {
        const b = j >= 0 ? owner[j]! : 0
        if (b && b !== a) extend(seams, a < b ? `${a},${b}` : `${b},${a}`, x, y)
      }
    }
  }
  const parent = new Map<number, number>()
  const find = (x: number): number => { while (parent.has(x) && parent.get(x) !== x) x = parent.get(x)!; return x }
  for (const [key, seam] of seams) {
    const [a, b] = key.split(',').map(Number) as [number, number]
    const ea = ext.get(a)!, eb = ext.get(b)!
    const horizontal = seam.x1 - seam.x0 >= seam.y1 - seam.y0 // panels above and below each other
    const len = horizontal ? seam.x1 - seam.x0 + 1 : seam.y1 - seam.y0 + 1
    const side = horizontal ? Math.min(ea.x1 - ea.x0, eb.x1 - eb.x0) + 1 : Math.min(ea.y1 - ea.y0, eb.y1 - eb.y0) + 1
    if (len > 0.6 * side) parent.set(find(a), find(b))
  }
  if (parent.size) for (let i = 0; i < w * h; i++) if (owner[i]) owner[i] = find(owner[i]!)
}

/** Panels of one page (or one half of a spread), in reading order of their cores. */
function detectArea(mask: Uint8Array, gutter: Uint8Array, leaky: Uint8Array, w: number, h: number, area: Rect, minArea: number): Rect[] {
  const pageArea = rectArea(area)
  // Panel area: not gutter, inside this page. Cores: panel area the leaky flood didn't reach.
  const panelArea = new Uint8Array(w * h)
  const core = new Uint8Array(w * h).fill(1) // 1 = not core (regions() labels the zeros)
  for (let y = area.y0; y <= area.y1; y++) {
    for (let x = area.x0; x <= area.x1; x++) {
      const i = y * w + x
      if (!gutter[i]) { panelArea[i] = 1; if (!leaky[i]) core[i] = 0 }
    }
  }
  // Break what's left of the bridges, then keep cores big enough to be panels.
  const openedCore = open(core.map(v => 1 - v), w, h, Math.max(2, Math.max(w, h) * BRIDGE))
  const { labels, list } = regions(openedCore.map(v => 1 - v), w, h)
  const keep = new Set(list.filter(r => r.area >= minArea * 0.5 * pageArea).map(r => r.label))
  const seeds = new Int32Array(w * h)
  for (let i = 0; i < w * h; i++) if (keep.has(labels[i]!)) seeds[i] = labels[i]!
  const owner = grow(seeds, panelArea, w, h)
  mergeFalseSplits(owner, w, h)

  const c: Ctx = {
    mask, w, h,
    minGap: Math.max(2, Math.round(Math.max(w, h) * 0.004)),
    minSide: Math.max(8, Math.round(Math.min(area.x1 - area.x0, area.y1 - area.y0) * 0.08)),
  }
  const bboxOf = (m: Uint8Array, r: Rect): Rect | null => {
    let x0 = r.x1, y0 = r.y1, x1 = r.x0, y1 = r.y0
    for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) if (m[y * w + x]) {
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
    return x1 >= x0 && y1 >= y0 ? { x0, y0, x1, y1 } : null
  }
  const out: Rect[] = []
  for (const label of new Set(owner)) {
    if (!label) continue
    const reg = { label }
    const member = new Uint8Array(w * h)
    for (let y = area.y0; y <= area.y1; y++) for (let x = area.x0; x <= area.x1; x++) if (owner[y * w + x] === reg.label) member[y * w + x] = 1
    const r = bboxOf(member, area)
    if (!r) continue
    for (const p of cut(c, { r, member })) {
      const b = bboxOf(p.member, p.r)
      if (b && rectArea(b) >= minArea * pageArea) out.push(snapToBorder(c, b))
    }
  }
  // Boxes mostly inside a bigger one (insets, a balloon poking out) join it.
  out.sort((a, b) => rectArea(b) - rectArea(a))
  const kept: Rect[] = []
  for (const r of out) {
    const host = kept.find(k => overlapArea(k, r) > 0.6 * rectArea(r))
    if (host) {
      host.x0 = Math.min(host.x0, r.x0); host.y0 = Math.min(host.y0, r.y0)
      host.x1 = Math.max(host.x1, r.x1); host.y1 = Math.max(host.y1, r.y1)
    } else {
      kept.push({ ...r })
    }
  }
  return kept
}

const toBox = (r: Rect, w: number, h: number): Box => ({ x: r.x0 / w, y: r.y0 / h, w: (r.x1 - r.x0 + 1) / w, h: (r.y1 - r.y0 + 1) / h })

export function detectPanels(img: RGBAImage, opts: DetectOptions = {}): Detection {
  const { work } = shrink(img, opts.workSize ?? 1000)
  const { w, h } = work
  const { paper, tolerance } = samplePaper(work)
  const mask = paperMask(work, paper, tolerance)
  const gutter = floodGutters(mask, w, h)
  // The leaky flood passes through thin ink lines (balloon outlines), so it
  // swallows balloons that sit across gutters.
  const ink = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) ink[i] = mask[i] ? 0 : 1
  const thickInk = open(ink, w, h, Math.max(1, Math.max(w, h) * THIN_LINE))
  const leaky = floodGutters(thickInk.map(v => 1 - v), w, h)
  const minArea = opts.minPanelArea ?? 0.012

  const spreadLike = w / h > 1.2
  const fold = spreadLike ? findFold(mask, gutter, w, h) : null
  const areas: Rect[] = fold !== null
    ? [{ x0: 0, y0: 0, x1: fold - 1, y1: h - 1 }, { x0: fold + 1, y0: 0, x1: w - 1, y1: h - 1 }]
    : [{ x0: 0, y0: 0, x1: w - 1, y1: h - 1 }]

  const perArea = areas.map(a => detectArea(mask, gutter, leaky, w, h, a, minArea / areas.length))
  const candidates = perArea.flat().map(r => toBox(r, w, h))
  const panels = perArea.flatMap(rs => defaultReadingOrder(rs.map(r => toBox(r, w, h))))

  // Confidence: a panel layout covers most of the page with a handful of
  // boxes of sensible size, and the gutters are a real share of the page.
  const pageArea = w * h
  let gutterPx = 0
  for (let i = 0; i < pageArea; i++) gutterPx += gutter[i]!
  const covered = panels.reduce((s, p) => s + p.w * p.h, 0)
  const perPage = panels.length / areas.length
  const largest = Math.max(0, ...panels.map(p => p.w * p.h * areas.length))
  // Artwork fills a panel with ink and colour; a column of text is mostly paper.
  const inkShare = panels.map((p) => {
    let n = 0, ink = 0
    const x0 = Math.floor(p.x * w), x1 = Math.ceil((p.x + p.w) * w), y0 = Math.floor(p.y * h), y1 = Math.ceil((p.y + p.h) * h)
    for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) { n++; ink += 1 - mask[y * w + x]! }
    return n ? ink / n : 0
  }).sort((a, b) => a - b)
  const medianInk = inkShare[Math.floor(inkShare.length / 2)] ?? 0
  const reasons: string[] = []
  let confidence = 1
  if (perPage < 2) { confidence = 0; reasons.push(`${panels.length} panel(s): a splash, cover or full-page image`) }
  if (perPage > 14) { confidence *= 0.2; reasons.push(`${panels.length} boxes: looks like text or an ad`) }
  if (covered < 0.45) { confidence *= covered / 0.45; reasons.push(`panels cover ${Math.round(covered * 100)}% of the page`) }
  if (largest > 0.85) { confidence = 0; reasons.push('one box covers almost the whole page') }
  if (panels.length && medianInk < 0.35) { confidence *= medianInk / 0.7; reasons.push(`boxes are ${Math.round(medianInk * 100)}% ink: text, not artwork`) }
  if (gutterPx / pageArea < 0.04) { confidence *= 0.5; reasons.push('almost no gutters found') }
  const wholePage = confidence < 0.5
  return {
    panels: wholePage ? [] : panels,
    wholePage,
    confidence: Math.round(confidence * 100) / 100,
    reason: reasons.join('; ') || `${panels.length} panels`,
    paper: paper.map(Math.round) as [number, number, number],
    spread: fold !== null,
    candidates,
    version: DETECTOR_VERSION,
    ...(opts.debug ? { debug: { width: w, height: h, paper: mask, gutter, leaky } } : {}),
  }
}
