/**
 * Minimal PNG reader for Playwright screenshots (8-bit RGB or RGBA, not
 * interlaced), so pixel checks don't depend on the browser under test.
 */
import { inflateSync } from 'node:zlib'

export interface Pixels { width: number, height: number, channels: number, data: Uint8Array }

export function decodePng(buf: Buffer): Pixels {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('Not a PNG')
  let pos = 8
  let width = 0, height = 0, channels = 0
  const idat: Buffer[] = []
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.toString('latin1', pos + 4, pos + 8)
    const body = buf.subarray(pos + 8, pos + 8 + len)
    if (type === 'IHDR') {
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      const depth = body[8], color = body[9], interlace = body[12]
      if (depth !== 8 || interlace !== 0 || (color !== 2 && color !== 6)) throw new Error(`Unsupported PNG (depth ${depth}, colour ${color})`)
      channels = color === 6 ? 4 : 3
    } else if (type === 'IDAT') {
      idat.push(body)
    } else if (type === 'IEND') {
      break
    }
    pos += 12 + len
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const data = new Uint8Array(height * stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    const out = data.subarray(y * stride, (y + 1) * stride)
    const prev = y ? data.subarray((y - 1) * stride, y * stride) : new Uint8Array(stride)
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[x - channels]! : 0
      const b = prev[x]!
      const c = x >= channels ? prev[x - channels]! : 0
      let v = line[x]!
      if (filter === 1) v += a
      else if (filter === 2) v += b
      else if (filter === 3) v += (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      out[x] = v & 0xff
    }
  }
  return { width, height, channels, data }
}

/** The pixel at the centre of a screenshot, as [r, g, b]. */
export function centre(buf: Buffer): number[] {
  const p = decodePng(buf)
  const i = (Math.floor(p.height / 2) * p.width + Math.floor(p.width / 2)) * p.channels
  return [p.data[i]!, p.data[i + 1]!, p.data[i + 2]!]
}
