import { describe, expect, it } from 'vitest'
import { defaultReadingOrder, iou, labelFileName, normalizeBox, parseLabel, serializeLabel, type PageLabel } from './labels'

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h })

describe('normalizeBox', () => {
  it('flips negative sizes from dragging up or left', () => {
    expect(normalizeBox(box(0.5, 0.5, -0.2, -0.1))).toEqual(box(0.3, 0.4, 0.2, 0.1))
  })
  it('clamps boxes into the page', () => {
    const b = normalizeBox(box(0.9, -0.1, 0.5, 0.3))
    expect(b.x).toBe(0.9)
    expect(b.y).toBe(0)
    expect(b.w).toBeCloseTo(0.1)
  })
})

describe('iou', () => {
  it('is 1 for identical boxes and 0 for disjoint ones', () => {
    expect(iou(box(0, 0, 0.5, 0.5), box(0, 0, 0.5, 0.5))).toBe(1)
    expect(iou(box(0, 0, 0.2, 0.2), box(0.5, 0.5, 0.2, 0.2))).toBe(0)
  })
  it('is 1/3 for two boxes overlapping by half', () => {
    expect(iou(box(0, 0, 0.2, 0.2), box(0.1, 0, 0.2, 0.2))).toBeCloseTo(1 / 3)
  })
})

describe('defaultReadingOrder', () => {
  it('reads a 2×2 grid row by row, left to right', () => {
    const a = box(0.05, 0.05, 0.4, 0.4)
    const b = box(0.55, 0.05, 0.4, 0.4)
    const c = box(0.05, 0.55, 0.4, 0.4)
    const d = box(0.55, 0.55, 0.4, 0.4)
    expect(defaultReadingOrder([d, c, b, a])).toEqual([a, b, c, d])
  })
  it('keeps a slightly skewed row together', () => {
    const left = box(0.05, 0.10, 0.4, 0.3)
    const right = box(0.55, 0.06, 0.4, 0.3) // 4% higher: scan skew
    const below = box(0.05, 0.5, 0.9, 0.4)
    expect(defaultReadingOrder([below, right, left])).toEqual([left, right, below])
  })
  it('puts a tall panel beside two short ones in the first row', () => {
    const tall = box(0.05, 0.05, 0.4, 0.9)
    const topRight = box(0.55, 0.05, 0.4, 0.4)
    const bottomRight = box(0.55, 0.55, 0.4, 0.4)
    expect(defaultReadingOrder([bottomRight, topRight, tall])[0]).toBe(tall)
  })
})

describe('label files', () => {
  const label: PageLabel = {
    version: 1, image: 'page 012.jpg', width: 1988, height: 3056, kind: 'story',
    wholePage: false, panels: [box(0.123456, 0.1, 0.5, 0.25)], updatedAt: '2026-12-04T00:00:00.000Z',
  }
  it('round-trips through JSON with rounded coordinates', () => {
    const back = parseLabel(serializeLabel(label))
    expect(back.panels[0]!.x).toBe(0.1235)
    expect(back.image).toBe('page 012.jpg')
  })
  it('rejects coordinates outside 0–1', () => {
    expect(() => parseLabel(JSON.stringify({ ...label, panels: [box(0, 0, 2, 1)] }))).toThrow(/0 to 1/)
  })
  it('names the label after the image', () => {
    expect(labelFileName('page 012.jpg')).toBe('page 012.json')
  })
})
