import { existsSync, openAsBlob, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { iccSegments, withIcc } from './jpeg-icc'
import { planPdf } from './pdf-plan'

const color = join(import.meta.dirname, '../../../fixtures/color')
const have = existsSync(join(color, 'expected.json'))
const read = (name: string) => new Uint8Array(readFileSync(join(color, name)))

/** Every APP2 ICC chunk in a JPEG, joined in sequence order (as a decoder would). */
function extractIcc(jpeg: Uint8Array): Uint8Array | null {
  const chunks: Array<[number, Uint8Array]> = []
  let pos = 2
  while (pos + 4 <= jpeg.length && jpeg[pos] === 0xff && jpeg[pos + 1] !== 0xda) {
    const len = (jpeg[pos + 2]! << 8) | jpeg[pos + 3]!
    const body = jpeg.subarray(pos + 4, pos + 2 + len)
    if (jpeg[pos + 1] === 0xe2 && new TextDecoder().decode(body.subarray(0, 11)) === 'ICC_PROFILE') {
      chunks.push([body[12]!, body.subarray(14)])
    }
    pos += 2 + len
  }
  if (!chunks.length) return null
  chunks.sort((a, b) => a[0] - b[0])
  const out = new Uint8Array(chunks.reduce((n, [, c]) => n + c.length, 0))
  let o = 0
  for (const [, c] of chunks) { out.set(c, o); o += c.length }
  return out
}

function apply(jpeg: Uint8Array, icc: Uint8Array): Uint8Array {
  const r = withIcc(jpeg, icc)!
  const rest = jpeg.subarray(r.restFrom)
  const out = new Uint8Array(r.parts.reduce((n, p) => n + p.length, 0) + rest.length)
  let o = 0
  for (const p of [...r.parts, rest]) { out.set(p, o); o += p.length }
  return out
}

describe.skipIf(!have)('adding a PDF\'s ICC profile to a JPEG', () => {
  it('adds the profile and keeps the image data byte for byte', () => {
    const jpeg = read('pages/01 untagged.jpg')
    const icc = extractIcc(read('pages/02 swapped profile.jpg'))!
    expect(extractIcc(jpeg)).toBeNull()
    const out = apply(jpeg, icc)
    expect(extractIcc(out)).toEqual(icc)
    const r = withIcc(jpeg, icc)!
    expect(out.subarray(out.length - (jpeg.length - r.restFrom))).toEqual(jpeg.subarray(r.restFrom))
    // JFIF's APP0 stays first.
    expect([out[2], out[3]]).toEqual([0xff, 0xe0])
  })

  it('replaces a profile the JPEG already has (the PDF\'s colour space wins)', () => {
    const swapped = read('pages/02 swapped profile.jpg')
    const p3 = extractIcc(read('pages/06 Display P3.jpg'))!
    expect(extractIcc(apply(swapped, p3))).toEqual(p3)
  })

  it('splits a large profile into numbered chunks', () => {
    const big = new Uint8Array(150_000).map((_, i) => i % 251)
    const segs = iccSegments(big)
    expect(segs).toHaveLength(3)
    expect(segs.map(s => [s[16], s[17]])).toEqual([[1, 3], [2, 3], [3, 3]])
    expect(extractIcc(apply(read('pages/01 untagged.jpg'), big))).toEqual(big)
  })

  it('refuses what isn\'t a JPEG header it can walk', () => {
    expect(withIcc(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), new Uint8Array(10))).toBeNull()
    expect(withIcc(read('pages/01 untagged.jpg').subarray(0, 40), new Uint8Array(10))).toBeNull()
  })

  it('plans the colour-test PDF and picks up its profiles', async () => {
    const plan = await planPdf(await openAsBlob(join(color, 'Color test.pdf')))
    expect(plan.pages.map(p => p.kind)).toEqual(['jpeg', 'jpeg', 'jpeg', 'render'])
    expect(plan.pages[0]!.icc).toBeUndefined()
    expect(plan.pages[1]!.icc).toEqual(extractIcc(read('pages/02 swapped profile.jpg')))
    expect(plan.pages[2]!.icc).toEqual(extractIcc(read('pages/06 Display P3.jpg')))
  })
})
