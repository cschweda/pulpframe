/**
 * Give a JPEG the ICC profile its PDF assigns it (design.md §8).
 *
 * A PDF can tag an embedded JPEG with /ColorSpace [/ICCBased …]: the profile
 * lives in the PDF, not in the JPEG. Shown on its own, the JPEG would lose it
 * and its colours would be wrong. The fix keeps the image data untouched and
 * only adds APP2 "ICC_PROFILE" segments after the start marker, which is how a
 * JPEG normally carries its profile. Any profile already in the JPEG is
 * dropped, because in a PDF the PDF's colour space wins.
 *
 * Only the header (up to the start of scan) is copied; the image data stays a
 * slice of the original file.
 */

const ICC_SIG = [0x49, 0x43, 0x43, 0x5f, 0x50, 0x52, 0x4f, 0x46, 0x49, 0x4c, 0x45, 0x00] // "ICC_PROFILE\0"
const MAX_CHUNK = 65535 - 2 - ICC_SIG.length - 2 // segment length field, signature, sequence + count
/** How much of the JPEG to read to find the start of scan. */
export const JPEG_HEAD_BYTES = 256 << 10

function isIccSegment(head: Uint8Array, start: number, end: number): boolean {
  if (head[start + 1] !== 0xe2 || end - start < 4 + ICC_SIG.length) return false
  return ICC_SIG.every((b, i) => head[start + 4 + i] === b)
}

/** APP2 segments carrying `icc`, split into chunks as the ICC spec requires. */
export function iccSegments(icc: Uint8Array): Uint8Array[] {
  const count = Math.ceil(icc.length / MAX_CHUNK)
  if (count > 255) throw new Error('ICC profile too large for a JPEG')
  const out: Uint8Array[] = []
  for (let i = 0; i < count; i++) {
    const chunk = icc.subarray(i * MAX_CHUNK, (i + 1) * MAX_CHUNK)
    const len = 2 + ICC_SIG.length + 2 + chunk.length
    const seg = new Uint8Array(2 + len)
    seg.set([0xff, 0xe2, len >> 8, len & 0xff])
    seg.set(ICC_SIG, 4)
    seg.set([i + 1, count], 4 + ICC_SIG.length)
    seg.set(chunk, 4 + ICC_SIG.length + 2)
    out.push(seg)
  }
  return out
}

/**
 * Header parts for a JPEG carrying `icc`, plus where in the original the
 * untouched remainder starts. `head` is the start of the JPEG (at least up to
 * the start-of-scan marker; JPEG_HEAD_BYTES is plenty for real files).
 * Returns null if the header can't be walked, so the caller can fall back.
 */
export function withIcc(head: Uint8Array, icc: Uint8Array): { parts: Uint8Array[], restFrom: number } | null {
  if (head[0] !== 0xff || head[1] !== 0xd8) return null
  const segments: Array<[number, number]> = []
  let pos = 2
  for (;;) {
    if (pos + 4 > head.length) return null
    if (head[pos] !== 0xff) return null
    const marker = head[pos + 1]!
    if (marker === 0xff) { pos++; continue } // fill byte
    if (marker === 0xda) break // start of scan: the rest is image data
    if (marker === 0xd9) return null // end of image before any scan
    const len = (head[pos + 2]! << 8) | head[pos + 3]!
    if (len < 2 || pos + 2 + len > head.length) return null
    segments.push([pos, pos + 2 + len])
    pos += 2 + len
  }
  const kept = segments.filter(([s, e]) => !isIccSegment(head, s, e))
  // After a leading JFIF APP0, which must come first; otherwise straight after SOI.
  const afterApp0 = kept.length && head[kept[0]![0] + 1] === 0xe0 ? 1 : 0
  const parts: Uint8Array[] = [head.subarray(0, 2)]
  kept.slice(0, afterApp0).forEach(([s, e]) => parts.push(head.subarray(s, e)))
  parts.push(...iccSegments(icc))
  kept.slice(afterApp0).forEach(([s, e]) => parts.push(head.subarray(s, e)))
  return { parts, restFrom: pos }
}
