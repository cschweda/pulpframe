import { describe, expect, it } from 'vitest'
import { panelAt } from './navigate'

// Two panels side by side with a gutter, and one below.
const A = { x: 0.05, y: 0.05, w: 0.42, h: 0.4 }
const B = { x: 0.53, y: 0.05, w: 0.42, h: 0.4 }
const C = { x: 0.05, y: 0.5, w: 0.9, h: 0.45 }
const grid = { panels: [A, B, C], views: [A, B, C], byBalloons: false }

describe('panelAt (double-click in panel view)', () => {
  it('picks the panel under the pointer', () => {
    expect(panelAt(grid, 0.7, 0.2, -1)).toBe(1)
    expect(panelAt(grid, 0.7, 0.2, 0)).toBe(1) // from panel 1, the neighbour
  })

  it('from a panel, a double-click in a gutter or just beside a panel picks the nearest one', () => {
    expect(panelAt(grid, 0.51, 0.2, 0)).toBe(1) // gutter, nearer B
    expect(panelAt(grid, 0.5, 0.47, 1)).not.toBe(-1) // gutter crossing, not the whole page
    expect(panelAt(grid, 0.5, 0.985, 0)).toBe(2) // margin under C
  })

  it('from the whole page, only a near miss counts; far away stays whole', () => {
    expect(panelAt(grid, 0.51, 0.2, -1)).toBe(1)
    expect(panelAt({ panels: [A], views: [A], byBalloons: false }, 0.9, 0.9, -1)).toBe(-1)
  })

  it('a balloon poking out of the current panel over a neighbour: the neighbour', () => {
    const viewA = { ...A, w: 0.6 } // A's view reaches into B
    expect(panelAt({ ...grid, views: [viewA, B, C] }, 0.55, 0.2, 0)).toBe(1)
    // Inside A itself: stays on A.
    expect(panelAt({ ...grid, views: [viewA, B, C] }, 0.3, 0.2, 0)).toBe(0)
  })

  it('balloon-read pages: overlapping stops; the lit stop wins, the dimmed area goes to another', () => {
    const s1 = { x: 0, y: 0, w: 0.6, h: 0.4 }
    const s2 = { x: 0.4, y: 0, w: 0.6, h: 0.4 }
    const page = { panels: [s1, s2], views: [s1, s2], byBalloons: true }
    expect(panelAt(page, 0.5, 0.2, 0)).toBe(0) // overlap, already lit
    expect(panelAt(page, 0.8, 0.2, 0)).toBe(1)
  })
})
