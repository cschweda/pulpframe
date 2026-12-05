/**
 * Synthetic comic pages with exact panel boxes, for a reproducible detector
 * score that needs no copyrighted pages and no hand labels. They imitate the
 * hard parts of old newsprint: off-white and yellowed paper, specks, slight
 * skew, white areas inside panels, and balloons that cross gutters. They are
 * a floor, not a substitute for the hand-labelled real pages (design.md §10).
 */
import type { RGBAImage } from './detect'
import { type Box, type PageLabel, defaultReadingOrder } from './labels'

/** Small deterministic PRNG (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type RGB = [number, number, number]

const PAPERS: RGB[] = [[250, 249, 245], [242, 232, 205], [236, 214, 160], [234, 201, 120], [222, 218, 205]]

interface Rect { x: number, y: number, w: number, h: number }
interface Ellipse { cx: number, cy: number, rx: number, ry: number, color: RGB }

export type SyntheticKind = 'grid' | 'splash' | 'text'

export interface SyntheticPage { image: RGBAImage, label: PageLabel }

/** Rows of panels; each row split into 1–3 panels of varied width. */
function gridLayout(r: () => number, W: number, H: number, margin: number, gutter: number): Rect[] {
  const rows = 2 + Math.floor(r() * 3) // 2–4
  const heights = Array.from({ length: rows }, () => 0.6 + r())
  const total = heights.reduce((a, b) => a + b, 0)
  const usableH = H - 2 * margin - gutter * (rows - 1)
  const out: Rect[] = []
  let y = margin
  for (const hh of heights) {
    const rh = Math.round(usableH * hh / total)
    const cols = 1 + Math.floor(r() * 3)
    const widths = Array.from({ length: cols }, () => 0.6 + r())
    const tw = widths.reduce((a, b) => a + b, 0)
    const usableW = W - 2 * margin - gutter * (cols - 1)
    let x = margin
    for (const ww of widths) {
      const cw = Math.round(usableW * ww / tw)
      out.push({ x, y, w: cw, h: rh })
      x += cw + gutter
    }
    y += rh + gutter
  }
  return out
}

export function syntheticPage(seed: number, kind: SyntheticKind = 'grid'): SyntheticPage {
  const r = rng(seed)
  const W = 1000, H = 1500
  const paper = PAPERS[Math.floor(r() * PAPERS.length)]!
  const margin = 40 + Math.floor(r() * 40)
  const gutter = 12 + Math.floor(r() * 18)
  const border = 2 + Math.floor(r() * 3)
  const skew = (r() - 0.5) * 2 * (Math.PI / 180) // up to ±1°
  const ink: RGB = [20 + r() * 30, 15 + r() * 25, 15 + r() * 25] as RGB

  const panels: Rect[] = kind === 'grid'
    ? gridLayout(r, W, H, margin, gutter)
    : kind === 'splash' ? [{ x: margin, y: margin, w: W - 2 * margin, h: H - 2 * margin }] : []

  // Artwork: each panel gets a fill and blobs (some dark, some paper-white "sky").
  const art = panels.map((p) => {
    const base: RGB = [60 + r() * 180, 60 + r() * 180, 60 + r() * 180] as RGB
    const blobs: Ellipse[] = []
    const n = 3 + Math.floor(r() * 5)
    for (let i = 0; i < n; i++) {
      const sky = r() < 0.2
      blobs.push({
        cx: p.x + r() * p.w, cy: p.y + r() * p.h * (sky ? 0.4 : 1),
        rx: p.w * (0.1 + r() * 0.3), ry: p.h * (0.1 + r() * 0.3),
        color: sky ? [paper[0] + 3, paper[1] + 3, paper[2] + 3] as RGB : r() < 0.4 ? ink : [40 + r() * 200, 40 + r() * 200, 40 + r() * 200] as RGB,
      })
    }
    return { base, blobs }
  })

  // Balloons: white with an ink outline; some sit across a gutter.
  const balloons: Ellipse[] = []
  for (const p of panels) {
    if (r() < 0.6) {
      const across = r() < 0.4
      balloons.push({
        cx: p.x + p.w * (0.2 + r() * 0.6),
        cy: across ? p.y + (r() < 0.5 ? 0 : p.h) : p.y + p.h * (0.15 + r() * 0.2),
        rx: 40 + r() * 50, ry: 25 + r() * 25, color: [253, 253, 250],
      })
    }
  }

  // Text page: lines of "words" in two columns.
  const words: Rect[] = []
  if (kind === 'text') {
    for (let col = 0; col < 2; col++) {
      const cx = margin + col * (W - 2 * margin) / 2
      for (let y = margin; y < H - margin; y += 22) {
        let x = cx + 10
        while (x < cx + (W - 2 * margin) / 2 - 30) {
          const ww = 15 + r() * 50
          words.push({ x, y, w: ww, h: 9 })
          x += ww + 8
        }
      }
    }
  }

  const data = new Uint8ClampedArray(W * H * 4)
  const cos = Math.cos(skew), sin = Math.sin(skew)
  const inE = (e: Ellipse, x: number, y: number) => ((x - e.cx) / e.rx) ** 2 + ((y - e.cy) / e.ry) ** 2
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      // Inverse skew: where on the unrotated page is this pixel?
      const dx = px - W / 2, dy = py - H / 2
      const x = cos * dx + sin * dy + W / 2
      const y = -sin * dx + cos * dy + H / 2
      let c: RGB = paper
      for (let k = 0; k < panels.length; k++) {
        const p = panels[k]!
        if (x < p.x || y < p.y || x >= p.x + p.w || y >= p.y + p.h) continue
        if (x < p.x + border || y < p.y + border || x >= p.x + p.w - border || y >= p.y + p.h - border) { c = ink; break }
        c = art[k]!.base
        for (const b of art[k]!.blobs) if (inE(b, x, y) <= 1) c = b.color
        break
      }
      for (const b of balloons) {
        const v = inE(b, x, y)
        // A 3 px outline, like a hand-inked balloon at this size.
        if (v <= 1) c = v > (1 - 3 / Math.min(b.rx, b.ry)) ** 2 ? ink : b.color
      }
      for (const wd of words) if (x >= wd.x && y >= wd.y && x < wd.x + wd.w && y < wd.y + wd.h) c = ink
      // Newsprint: grain everywhere, an occasional dark speck.
      const grain = (r() - 0.5) * 14
      const speck = r() < 0.0008 ? -150 : 0
      const i = (py * W + px) * 4
      data[i] = c[0] + grain + speck
      data[i + 1] = c[1] + grain + speck
      data[i + 2] = c[2] + grain + speck
      data[i + 3] = 255
    }
  }

  // Labels: the bounding box of each skewed panel, as fractions of the page.
  const toPage = (x: number, y: number) => {
    const dx = x - W / 2, dy = y - H / 2
    return [cos * dx - sin * dy + W / 2, sin * dx + cos * dy + H / 2] as const
  }
  const boxes: Box[] = panels.map((p) => {
    const pts = [toPage(p.x, p.y), toPage(p.x + p.w, p.y), toPage(p.x, p.y + p.h), toPage(p.x + p.w, p.y + p.h)]
    const xs = pts.map(q => q[0]), ys = pts.map(q => q[1])
    const x0 = Math.max(0, Math.min(...xs)), y0 = Math.max(0, Math.min(...ys))
    return { x: x0 / W, y: y0 / H, w: (Math.min(W, Math.max(...xs)) - x0) / W, h: (Math.min(H, Math.max(...ys)) - y0) / H }
  })
  const label: PageLabel = {
    version: 1,
    image: `synthetic-${kind}-${seed}`,
    width: W,
    height: H,
    kind: kind === 'grid' ? 'story' : kind === 'text' ? 'text' : 'story',
    wholePage: kind !== 'grid',
    ...(kind === 'grid' ? { layout: 'grid' as const } : {}),
    panels: kind === 'grid' ? defaultReadingOrder(boxes) : [],
    updatedAt: new Date(0).toISOString(),
  }
  return { image: { width: W, height: H, data }, label }
}
