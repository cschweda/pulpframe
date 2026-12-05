/**
 * Panel detection (design.md §7.2), written for scanned newsprint and
 * magazines: yellowed or white paper, thin gutters, slight skew, balloons and
 * art across gutters, two-page spreads, splashes, letters and ad pages.
 * Pure function on RGBA pixels, so it runs the same in a worker and in Node.
 *
 * 1. Shrink the page (about 1000 px on the long side).
 * 2. Sample this page's own paper colour from its margins, not white.
 * 3. Paper mask: pixels close to the paper colour, smoothed to drop specks.
 * 4. Gutters reach in from the page edge: flood the paper from the margin.
 * 5. Gutter cuts: split the page along gutters, rows first (top to bottom),
 *    then panels within a row (left to right), and again inside each piece.
 *    The pieces are the panels, already in reading order, and never overlap.
 *    A gutter is a level band (scans skew 2% at most) that is mostly paper,
 *    open to the margin, not crossed by any panel border (a straight ink line
 *    running on beyond it), and leaves real artwork, not a sliver of
 *    captions, on each side. Balloons and art may cross it.
 * 6. Pages no straight gutter crosses (slanted, interlocking Golden Age
 *    layouts): panels grown from cores the gutters fence off are only a
 *    guess, so the page is read by its balloons instead: stops around groups
 *    of balloons in reading order, never cutting one off (or whole, with too
 *    few). Marked uncertain (fix by hand).
 * 7. Each panel's view: its border box grown to take in the balloons and
 *    captions that belong to it but cross its border or float beside it.
 * 8. Two-page spreads are split at the middle first, left page read first.
 * 9. Low confidence (splashes, covers, text pages) means "show the whole page".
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
  /** Panels were there but couldn't be found reliably (worth fixing by hand). */
  uncertain: boolean
  /** No clear gutters: `panels` are stops around groups of balloons, not panels. */
  byBalloons: boolean
  /** Why it decided what it did, for the debug view. */
  reason: string
  /** Sampled paper colour. */
  paper: [number, number, number]
  /** Two-page spread split down the middle. */
  spread: boolean
  /**
   * What to show for each panel, parallel to `panels`: the panel grown to take
   * in its balloons and captions that cross its border or float beside it.
   * `panels` is the border box (what labels and scoring compare).
   */
  views: Box[]
  /** Candidate boxes before the confidence check (for the debug view). */
  candidates: Box[]
  version: string
  debug?: { width: number, height: number, paper: Uint8Array, gutter: Uint8Array, leaky: Uint8Array }
}

export const DETECTOR_VERSION = 'gutter-cut-4'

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

interface Ctx { mask: Uint8Array, gutter?: Uint8Array, w: number, h: number, minGap: number, minSide: number }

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
  // Every slant up to scanner skew (2%), in 1 px steps; steeper ones coarsely.
  const fine = Math.ceil(across * 0.02)
  const slants: number[] = []
  for (let d = -fine; d <= fine; d++) slants.push(d)
  const dStep = Math.max(1, Math.round(maxD / 12))
  for (let d = fine + dStep; d <= maxD; d += dStep) slants.push(d, -d)
  const step = Math.max(1, Math.floor(across / 200))
  let best: { k: number, d: number, score: number } | null = null
  for (const d of slants) {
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
        // Neither side may be a sliver (a caption box on a panel's border, a strip of
        // narration): no panel is thinner than 8% of the page.
        const thin = Math.round(0.08 * (horizontal ? c.h : w))
        const near = mid + Math.min(0, d), far = len - mid - Math.max(0, d)
        if (width >= c.minGap && Math.min(near, far) >= Math.max(c.minSide, thin) && bordered(c, p, horizontal, runStart, k - 1, d, across, len)) {
          // Wide, clean, and level: scans are skewed by 2% at most, so a steeper cut
          // wins only where no level gutter exists (deliberately slanted layouts).
          const slope = Math.abs(d) / across
          const score = width + 4 * runSum / width - (slope > 0.02 ? 1000 * slope : 20 * slope)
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
  if (c.gutter) return openToMargin(c, p, horizontal, k0, k1, d, across, len)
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

/**
 * A gutter is open to the page margin: the flood from the page edge reaches
 * most of the paper in the band. White sky inside a panel is fenced off by
 * the panel's border, so the flood never gets there.
 */
function openToMargin(c: Ctx, p: Piece, horizontal: boolean, k0: number, k1: number, d: number, across: number, len: number): boolean {
  const { mask, w } = c
  const gutter = c.gutter!
  const { r, member } = p
  const step = Math.max(1, Math.floor(across / 200))
  let paper = 0, open = 0
  for (let k = k0; k <= k1; k++) {
    for (let t = 0; t < across; t += step) {
      const off = k + Math.round(d * t / across)
      if (off < 0 || off >= len) continue
      const x = horizontal ? r.x0 + t : r.x0 + off
      const y = horizontal ? r.y0 + off : r.y0 + t
      const i = y * w + x
      if (!member[i] || !mask[i]) continue
      paper++
      open += gutter[i]!
    }
  }
  if (!(paper > 0 && open / paper >= 0.6)) return false
  // No panel border crosses the band near its ends. A line across a white
  // sky inside one panel runs into that panel's side borders: ink straight
  // across the band, from one side of it to the other. (Balloons crossing a
  // real gutter do the same, but away from its ends.)
  // The outer edge of a scan (shadow, the paper's own edge) is not a border.
  const edge = Math.round(Math.max(w, c.h) * 0.015)
  const crossedAt = (t: number) => {
    if (t < 0 || t >= across) return false
    let miss = 0
    for (let k = k0 - 2; k <= k1 + 2; k++) {
      const off = k + Math.round(d * t / across)
      if (off < 0 || off >= len) return false
      const x = horizontal ? r.x0 + t : r.x0 + off
      const y = horizontal ? r.y0 + off : r.y0 + t
      const i = y * w + x
      if (!member[i]) return false
      if (mask[i] && ++miss > 1) return false
    }
    return true
  }
  // No panel border crosses the band anywhere: a thin line of ink straight
  // across it that runs on for 6% of the page beyond one side and 3% beyond
  // the other (the cut may sit near the panels' ends). A balloon
  // or caption across a gutter ends soon after it; a border runs the height of
  // its panel.
  const pageLen = horizontal ? c.h : w
  const longRun = Math.round(pageLen * 0.06)
  const maxThick = Math.max(3, Math.round(pageLen * 0.012))
  const inkAt2 = (q: number, kk: number) => {
    const off = kk + Math.round(d * q / across)
    if (q < 0 || q >= across || off < 0 || off >= len) return false
    const x = horizontal ? r.x0 + q : r.x0 + off
    const y = horizontal ? r.y0 + off : r.y0 + q
    return !mask[y * w + x]
  }
  // How far a straight line of ink runs on from the band (0 if it isn't a
  // border: a border has paper close by on one side, the same side all along).
  const runFrom = (t: number, k: number, dir: 1 | -1) => {
    let tt = t, n = 0
    const path: number[] = []
    for (let kk = k + dir; n < longRun; kk += dir, n++) {
      if (inkAt2(tt, kk)) { /* straight on */ }
      else if (inkAt2(tt - 1, kk)) tt--
      else if (inkAt2(tt + 1, kk)) tt++
      else break
      // Borders are straight: they drift no more than scanner skew allows.
      if (Math.abs(tt - t) > 2 + n * 0.03) break
      path.push(tt)
    }
    if (n < 4) return n
    const side = (m: number) => {
      const kk = k + dir * (m + 1), q = path[m]!
      let lo = 0, hi = 0
      while (lo <= maxThick && inkAt2(q - lo - 1, kk)) lo++
      while (hi <= maxThick && inkAt2(q + hi + 1, kk)) hi++
      return (lo <= maxThick ? 1 : 0) | (hi <= maxThick ? 2 : 0) // 1: paper before, 2: after
    }
    const sides = [1, 2, 3, 4].map(f => side(Math.floor((n - 1) * f / 5)))
    const before = sides.filter(v => v & 1).length, after = sides.filter(v => v & 2).length
    return before === 4 || after === 4 ? n : 0
  }
  for (let t = 0; t < across; t++) {
    if (!crossedAt(t)) continue
    const a = runFrom(t, k0 - 2, -1), b = runFrom(t, k1 + 2, 1)
    if (Math.max(a, b) >= longRun && Math.min(a, b) >= longRun / 2) return false
    t += 3
  }
  return true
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
  // A thin side (under 15% of the page across the cut) is a strip of captions
  // or balloons unless it holds real artwork.
  const len = horizontal ? r.y1 - r.y0 + 1 : r.x1 - r.x0 + 1
  const thick = [k + Math.min(0, d), len - k - Math.max(0, d)]
  const page = horizontal ? c.h : c.w
  return [0, 1].every(s => ink[s]! >= minPx && ink[s]! / Math.max(1, n[s]!) >= (thick[s]! < 0.15 * page ? 0.35 : 0.2))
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

/**
 * Gutter-first: the page's content area is cut recursively along gutters
 * (bands of paper with a panel border on each side), rows before columns, so
 * the leaves are panels already in reading order (top row first, left to
 * right within it) and can never overlap.
 */
function detectAreaByCuts(mask: Uint8Array, gutter: Uint8Array, w: number, h: number, area: Rect, minArea: number): Rect[] {
  const pageArea = rectArea(area)
  // Solid: not gutter, minus specks and page numbers.
  const solid = new Uint8Array(w * h)
  const { labels, list } = regions(gutter, w, h)
  const big = new Set(list.filter(r => r.area >= pageArea * 0.002).map(r => r.label))
  let cx0 = area.x1, cy0 = area.y1, cx1 = area.x0, cy1 = area.y0
  for (let y = area.y0; y <= area.y1; y++) {
    for (let x = area.x0; x <= area.x1; x++) {
      const i = y * w + x
      if (!big.has(labels[i]!)) continue
      solid[i] = 1
      if (x < cx0) cx0 = x
      if (x > cx1) cx1 = x
      if (y < cy0) cy0 = y
      if (y > cy1) cy1 = y
    }
  }
  if (cx1 < cx0) return []
  const r: Rect = { x0: cx0, y0: cy0, x1: cx1, y1: cy1 }
  const member = new Uint8Array(w * h)
  for (let y = r.y0; y <= r.y1; y++) member.fill(1, y * w + r.x0, y * w + r.x1 + 1)
  const c: Ctx = {
    mask, gutter, w, h,
    minGap: Math.max(2, Math.round(Math.max(w, h) * 0.0025)),
    minSide: Math.max(8, Math.round(Math.min(r.x1 - r.x0, r.y1 - r.y0) * 0.08)),
  }
  const out: Rect[] = []
  for (const p of cut(c, { r, member })) {
    // The leaf's panel: the solid pixels in it.
    let x0 = p.r.x1, y0 = p.r.y1, x1 = p.r.x0, y1 = p.r.y0
    for (let y = p.r.y0; y <= p.r.y1; y++) for (let x = p.r.x0; x <= p.r.x1; x++) {
      const i = y * w + x
      if (!p.member[i] || !solid[i]) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
    if (x1 < x0) continue
    const b = { x0, y0, x1, y1 }
    if (rectArea(b) >= minArea * pageArea) out.push(snapToBorder(c, b))
  }
  return out
}

/**
 * Share of the page's content area (inside its outer margin) that is gutter
 * reached from the edge: a real panel layout has gutters running into it; a
 * splash has only its outer margin.
 */
function innerGutterShare(gutter: Uint8Array, w: number, h: number, area: Rect): number {
  // Content rectangle: rows and columns that aren't almost all gutter.
  const rowFull = (y: number) => { let g = 0; for (let x = area.x0; x <= area.x1; x++) g += gutter[y * w + x]!; return g > 0.97 * (area.x1 - area.x0 + 1) }
  const colFull = (x: number) => { let g = 0; for (let y = area.y0; y <= area.y1; y++) g += gutter[y * w + x]!; return g > 0.97 * (area.y1 - area.y0 + 1) }
  let y0 = area.y0, y1 = area.y1, x0 = area.x0, x1 = area.x1
  while (y0 < y1 && rowFull(y0)) y0++
  while (y1 > y0 && rowFull(y1)) y1--
  while (x0 < x1 && colFull(x0)) x0++
  while (x1 > x0 && colFull(x1)) x1--
  // Leave out a band along the content edge, where the margin's ragged edge is.
  const m = Math.round(Math.min(x1 - x0, y1 - y0) * 0.04)
  let g = 0, n = 0
  for (let y = y0 + m; y <= y1 - m; y += 2) for (let x = x0 + m; x <= x1 - m; x += 2) { n++; g += gutter[y * w + x]! }
  return n ? g / n : 0
}

/**
 * The view of each panel: its box grown to include whatever belongs to it
 * outside its border. Ink connected to the panel (a balloon breaking out over
 * the gutter, a caption box on the border) goes with it; ink on its own in a
 * gutter or margin (caption text, a balloon between panels) goes with the
 * nearest panel, the one below it on a tie (captions sit above their panel).
 * Nothing reaches more than 12% of the page beyond the border.
 */
/**
 * Balloons and caption boxes: paper enclosed by an outline, which the flood
 * from the margin never reaches. Returned with `pad` added for the outline,
 * plus the label image so callers can count pixels.
 */
function findBalloons(mask: Uint8Array, gutter: Uint8Array, w: number, h: number): { labels: Int32Array, list: Region[], padded: Rect[] } {
  const notHole = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) notHole[i] = mask[i] && !gutter[i] ? 0 : 1
  const { labels, list: holes } = regions(notHole, w, h)
  const pageArea = w * h
  const sized = holes.filter(r => r.area >= pageArea * 0.0006 && r.area <= pageArea * 0.06 && r.x0 > 0 && r.y0 > 0 && r.x1 < w - 1 && r.y1 < h - 1)
  // A balloon holds lettering: small separate ink marks with paper of the
  // same hole beside them. White areas in the art (sky, a shirt) hold none.
  const sizedLabels = new Set(sized.map(r => r.label))
  const letters = new Map<number, number>()
  const { list: marks } = regions(mask, w, h) // ink components
  const tall = Math.max(w, h)
  for (const m of marks) {
    const mh = m.y1 - m.y0 + 1, mw = m.x1 - m.x0 + 1
    if (mh < tall * 0.004 || mh > tall * 0.03 || mw > tall * 0.04 || m.area < 4) continue
    const cy = (m.y0 + m.y1) >> 1
    const left = m.x0 > 0 ? labels[cy * w + m.x0 - 1]! : 0
    const right = m.x1 < w - 1 ? labels[cy * w + m.x1 + 1]! : 0
    const hole = sizedLabels.has(left) ? left : sizedLabels.has(right) ? right : 0
    if (hole) letters.set(hole, (letters.get(hole) ?? 0) + 1)
  }
  const list = sized.filter(r => (letters.get(r.label) ?? 0) >= 4)
  const pad = Math.max(2, Math.round(Math.max(w, h) * 0.004)) // the outline around the paper
  const padded = list.map(r => ({ x0: Math.max(0, r.x0 - pad), y0: Math.max(0, r.y0 - pad), x1: Math.min(w - 1, r.x1 + pad), y1: Math.min(h - 1, r.y1 + pad) }))
  return { labels, list, padded }
}

const intersects = (a: Rect, b: Rect) => a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1
const contains = (a: Rect, b: Rect) => a.x0 <= b.x0 && a.y0 <= b.y0 && a.x1 >= b.x1 && a.y1 >= b.y1
const union = (a: Rect, b: Rect): Rect => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) })

/** No view's edge runs through a balloon: a view touching one takes all of it (repeated, since growing can touch another). */
function wholeBalloons(views: Rect[], balloons: Rect[]): Rect[] {
  return views.map((v) => {
    let out = { ...v }
    for (let pass = 0; pass < 8; pass++) {
      let grew = false
      for (const b of balloons) {
        if (intersects(out, b) && !contains(out, b)) { out = union(out, b); grew = true }
      }
      if (!grew) break
    }
    return out
  })
}

/**
 * Stops for a page whose panels can't be found (no visible gutters): its
 * balloons in reading order, grouped while a group still fits a screen-sized
 * part of the page, each stop widened to show the art around its balloons.
 */
function balloonStops(balloons: Rect[], area: Rect, w: number, h: number): Rect[] {
  const aw = area.x1 - area.x0 + 1, ah = area.y1 - area.y0 + 1
  const inArea = balloons.filter(b => intersects(b, area))
  if (!inArea.length) return []
  // Units: balloons whose boxes overlap (joined balloons of one speaker) go
  // together. Then units in reading order.
  let units = inArea.map(r => ({ ...r }))
  for (let merged = true; merged;) {
    merged = false
    outer: for (let a = 0; a < units.length; a++) {
      for (let c = a + 1; c < units.length; c++) {
        if (!intersects(units[a]!, units[c]!)) continue
        units[a] = union(units[a]!, units[c]!)
        units.splice(c, 1)
        merged = true
        break outer
      }
    }
  }
  units = defaultReadingOrder(units.map(r => toBox(r, w, h))).map(b => fromBox(b, w, h))
  // Groups fill in reading order while they fit a screen-sized part of the
  // page and their box touches no other unit (or the stop would cut it).
  const maxW = aw * 0.6, maxH = ah * 0.3
  const groupBoxes: Rect[] = []
  const taken = new Set<number>()
  units.forEach((u, i) => {
    const last = groupBoxes.at(-1)
    if (last) {
      const g = union(last, u)
      const fits = g.x1 - g.x0 + 1 <= maxW && g.y1 - g.y0 + 1 <= maxH
      const clear = units.every((o, j) => j === i || taken.has(j) ? !intersects(g, o) || contains(g, o) : !intersects(g, o))
      if (fits && clear) { groupBoxes[groupBoxes.length - 1] = g; taken.add(i); return }
    }
    groupBoxes.push({ ...u })
    taken.add(i)
  })
  const minW = Math.round(aw * 0.5), minH = Math.round(ah * 0.3)
  const widen = (lo: number, hi: number, min: number, a0: number, a1: number): [number, number] => {
    const len = hi - lo + 1
    if (len >= min) return [lo, hi]
    let n0 = Math.round((lo + hi) / 2 - min / 2)
    n0 = Math.max(a0, Math.min(n0, a1 - min + 1))
    return [n0, Math.min(a1, n0 + min - 1)]
  }
  const stops = groupBoxes.map((g) => {
    const [x0, x1] = widen(g.x0, g.x1, minW, area.x0, area.x1)
    const [y0, y1] = widen(g.y0, g.y1, minH, area.y0, area.y1)
    const v = { x0, y0, x1, y1 }
    // Widening for context mustn't cut another stop's balloon: pull the
    // edge back to leave it out whole (never into this stop's own balloons).
    // Repeated: pulling one edge back can cut a balloon that was whole before.
    for (let pass = 0, changed = true; changed && pass < 10; pass++) {
      changed = false
      for (const b of inArea) {
        if (!intersects(v, b) || contains(v, b) || contains(g, b)) continue
      const options: [keyof Rect, number][] = []
      if (b.x1 < g.x0) options.push(['x0', b.x1 + 1])
      if (b.x0 > g.x1) options.push(['x1', b.x0 - 1])
      if (b.y1 < g.y0) options.push(['y0', b.y1 + 1])
      if (b.y0 > g.y1) options.push(['y1', b.y0 - 1])
      const lost = ([k, n]: [keyof Rect, number]) => Math.abs(v[k] - n) * (k[0] === 'x' ? v.y1 - v.y0 : v.x1 - v.x0)
        const best = options.sort((p, q) => lost(p) - lost(q))[0]
        if (best) { v[best[0]] = best[1]; changed = true }
      }
    }
    return v
  })
  // Whatever still touches a balloon (it couldn't be left out) takes all of it.
  return wholeBalloons(stops, inArea)
}

function panelViews(mask: Uint8Array, gutter: Uint8Array, w: number, h: number, boxes: Rect[], found = findBalloons(mask, gutter, w, h)): Rect[] {
  const views = boxes.map(b => ({ ...b }))
  if (!boxes.length) return views
  const grow = (v: Rect, r: Rect) => {
    if (r.x0 < v.x0) v.x0 = r.x0
    if (r.y0 < v.y0) v.y0 = r.y0
    if (r.x1 > v.x1) v.x1 = r.x1
    if (r.y1 > v.y1) v.y1 = r.y1
  }
  // Balloons and caption boxes: paper enclosed by an outline, which the flood
  // from the margin never reaches. Every panel holding part of one shows all
  // of it, outline included, however far it pokes out (boxes of slanted
  // panels overlap, so "outside the panel" can be inside a neighbour's box).
  {
    const { labels: hl, list: balloons } = found
    if (balloons.length) {
      const byLabel = new Map(balloons.map(r => [r.label, r]))
      const share = new Map<number, number[]>()
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const l = hl[y * w + x]!
          if (!byLabel.has(l)) continue
          let a = share.get(l)
          if (!a) share.set(l, a = new Array(boxes.length).fill(0))
          for (let k = 0; k < boxes.length; k++) {
            const b = boxes[k]!
            if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) a[k] = a[k]! + 1
          }
        }
      }
      const paddedOf = new Map(balloons.map((r, i) => [r.label, found.padded[i]!]))
      for (const [l, a] of share) {
        const r = byLabel.get(l)!
        const whole = paddedOf.get(l)!
        // Every panel holding a real part of it shows all of it: a balloon is
        // never cut off, at the cost of a little extra in a neighbour's view.
        for (let k = 0; k < a.length; k++) if (a[k]! >= 0.1 * r.area && a[k]! < r.area) grow(views[k]!, whole)
      }
    }
  }
  const reach = Math.round(Math.max(w, h) * 0.12)
  const { labels, list } = regions(gutter, w, h)
  // Not part of any panel: the scan's edge and specks smaller than a letter.
  const minInk = Math.max(6, Math.round(w * h * 0.00002))
  const ignore = new Set(list.filter(r => r.area < minInk || r.x0 === 0 || r.y0 === 0 || r.x1 === w - 1 || r.y1 === h - 1).map(r => r.label))
  // Which panels each ink component touches inside its border.
  const touches = new Map<number, Set<number>>()
  const inside = (b: Rect, x: number, y: number) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = labels[y * w + x]!
      if (!l) continue
      for (let k = 0; k < boxes.length; k++) {
        if (!inside(boxes[k]!, x, y)) continue
        let t = touches.get(l)
        if (!t) touches.set(l, t = new Set())
        t.add(k)
      }
    }
  }
  const dist = (b: Rect, x: number, y: number) => Math.max(b.x0 - x, 0, x - b.x1) + Math.max(b.y0 - y, 0, y - b.y1)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = labels[y * w + x]!
      if (!l || boxes.some(b => inside(b, x, y))) continue
      const own = touches.get(l)
      if (!own && ignore.has(l)) continue
      let best = -1, bestD = reach + 1
      for (let k = 0; k < boxes.length; k++) {
        if (own && !own.has(k)) continue
        const b = boxes[k]!
        const d = dist(b, x, y)
        // Ties go to the panel below (or to the right): captions lead into it.
        if (d < bestD || (d === bestD && best >= 0 && (b.y0 > boxes[best]!.y0 || b.x0 > boxes[best]!.x0))) { best = k; bestD = d }
      }
      if (best < 0) continue
      const v = views[best]!
      if (x < v.x0) v.x0 = x
      if (x > v.x1) v.x1 = x
      if (y < v.y0) v.y0 = y
      if (y > v.y1) v.y1 = y
    }
  }
  // Last: no view's edge runs through anyone's balloon.
  return wholeBalloons(views, found.padded)
}

const fromBox = (b: Box, w: number, h: number): Rect => ({ x0: Math.round(b.x * w), y0: Math.round(b.y * h), x1: Math.round((b.x + b.w) * w) - 1, y1: Math.round((b.y + b.h) * h) - 1 })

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

  // Gutter cuts first: their leaves are already in reading order. Where no
  // straight gutter crosses the page (slanted, interlocking Golden Age
  // layouts), fall back to growing panels from their cores, but only where
  // gutters run into the page as a network (2–20% of it). A splash has none,
  // or is line art on open white background that the flood fills.
  let method = 'gutter cuts'
  const found = findBalloons(mask, gutter, w, h)
  const stopsPerArea: Rect[][] = []
  const perArea = areas.map((a) => {
    const cuts = detectAreaByCuts(mask, gutter, w, h, a, minArea / areas.length)
    if (cuts.length >= 2) return cuts
    const grown = detectArea(mask, gutter, leaky, w, h, a, minArea / areas.length)
    const share = innerGutterShare(gutter, w, h, a)
    if (grown.length >= 2 && share >= 0.02 && share <= 0.2) {
      method = 'grown from cores'
      stopsPerArea.push(balloonStops(found.padded, a, w, h))
      return defaultReadingOrder(grown.map(r => toBox(r, w, h))).map(b => fromBox(b, w, h))
    }
    return cuts
  })
  const candidates = perArea.flat().map(r => toBox(r, w, h))
  let panels = perArea.flatMap(rs => rs.map(r => toBox(r, w, h)))
  let views = panelViews(mask, gutter, w, h, perArea.flat(), found).map(r => toBox(r, w, h))

  // Confidence: a panel layout covers most of the page with a handful of
  // boxes of sensible size, and the gutters are a real share of the page.
  const pageArea = w * h
  let gutterPx = 0
  for (let i = 0; i < pageArea; i++) gutterPx += gutter[i]!
  const covered = panels.reduce((s, p) => s + p.w * p.h, 0)
  const perPage = panels.length / areas.length
  const largest = Math.max(0, ...panels.map(p => p.w * p.h * areas.length))
  const reasons: string[] = []
  let confidence = 1
  if (perPage < 2) { confidence = 0; reasons.push(`${panels.length} panel(s): a splash, cover or full-page image`) }
  if (perPage > 14) { confidence *= 0.2; reasons.push(`${panels.length} boxes: looks like text or an ad`) }
  if (covered < 0.45) { confidence *= covered / 0.45; reasons.push(`panels cover ${Math.round(covered * 100)}% of the page`) }
  if (largest > 0.85) { confidence = 0; reasons.push('one box covers almost the whole page') }
  if (gutterPx / pageArea < 0.04) { confidence *= 0.5; reasons.push('almost no gutters found') }
  // Panels grown from cores are a guess (curved, interlocking layouts no
  // straight gutter crosses), so they aren't shown (they stay in
  // `candidates` for the debug view). The page is read balloon by balloon
  // instead, so no dialog is ever cut off; with too few balloons, whole.
  let stops = 0
  if (method === 'grown from cores' && confidence >= 0.5) {
    const all = stopsPerArea.flat()
    if (all.length >= 2 && all.length <= 14) {
      stops = all.length
      panels = all.map(r => toBox(r, w, h))
      views = panels
      reasons.push(`no clear gutters: read by its balloons, ${stops} stops`)
    } else {
      confidence = 0.3
      reasons.push('curved or interlocking layout: panels uncertain')
    }
  }
  const wholePage = confidence < 0.5
  return {
    panels: wholePage ? [] : panels,
    views: wholePage ? [] : views,
    wholePage,
    uncertain: method === 'grown from cores',
    confidence: Math.round(confidence * 100) / 100,
    reason: reasons.join('; ') || `${panels.length} panels (${method})`,
    byBalloons: stops > 0,
    paper: paper.map(Math.round) as [number, number, number],
    spread: fold !== null,
    candidates,
    version: DETECTOR_VERSION,
    ...(opts.debug ? { debug: { width: w, height: h, paper: mask, gutter, leaky } } : {}),
  }
}
