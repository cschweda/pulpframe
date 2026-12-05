/** Moving around a page in panel view. */
import type { Detection } from './detect'
import type { Box } from './labels'

/**
 * Which panel a double-click at (px, py) on the page means. Inside a panel:
 * the smallest one there, but not the panel already shown unless the click is
 * in its own lit area (views overlap, above all on pages read by balloons).
 * In a gutter or beside a panel: the nearest one within reach. Otherwise the
 * whole page (-1).
 */
export function panelAt(det: Pick<Detection, 'panels' | 'views' | 'byBalloons'>, px: number, py: number, current: number): number {
  const boxes = det.panels
  const views = det.views?.length === boxes.length ? det.views : boxes
  const inside = (b: Box) => px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h
  const area = (b: Box) => b.w * b.h
  const inCurrent = current >= 0 && inside(views[current]!)
  // A balloon-read page's stops are views, not panel borders.
  const shape = det.byBalloons ? views : boxes
  let hit = -1
  shape.forEach((b, i) => {
    if (!inside(b)) return
    if (i !== current && inCurrent && (det.byBalloons || inside(boxes[current]!))) return // clicked inside the current panel itself
    if (i === current && !inCurrent) return
    if (hit < 0 || area(b) < area(shape[hit]!)) hit = i
  })
  if (hit < 0 && inCurrent) return current
  if (hit >= 0) return hit
  // Nothing under the pointer: the nearest panel, if it's close.
  const reach = current >= 0 ? 0.15 : 0.04
  let bestD = reach
  shape.forEach((b, i) => {
    if (i === current) return
    const d = Math.hypot(Math.max(b.x - px, 0, px - (b.x + b.w)), Math.max(b.y - py, 0, py - (b.y + b.h)))
    if (d <= bestD) { bestD = d; hit = i }
  })
  return hit
}
