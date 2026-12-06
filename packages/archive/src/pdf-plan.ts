/**
 * The PDF fast path (design.md §8): find pages that are nothing but one JPEG
 * drawn over the whole page, and point at that JPEG's bytes in the file, so
 * the page can be shown from its original bytes with no rendering.
 *
 * A small, lazy PDF reader: it reads the cross-reference data, the page tree,
 * each page's content stream and image dictionary, never the images. It
 * understands classic xref tables, xref streams, object streams, incremental
 * updates and FlateDecode (with PNG predictors). Anything it doesn't
 * understand makes a page fall back to rendering with pdf.js, never an error.
 */
import { MAX_PAGES } from './limits'
import type { RangeFile } from '@pulpframe/core'

type PdfValue = number | boolean | null | string | PdfName | PdfRef | PdfValue[] | PdfDict
export class PdfName { constructor(readonly name: string) {} }
export class PdfRef { constructor(readonly num: number, readonly gen: number) {} }
export type PdfDict = Map<string, PdfValue>

interface StreamObj { dict: PdfDict, dataOffset: number }
type XrefEntry = { type: 1, offset: number } | { type: 2, stream: number, index: number }

export interface PdfPagePlan {
  index: number
  /** jpeg: show bytes [offset, offset+length) as-is. render: draw with pdf.js. */
  kind: 'jpeg' | 'render'
  /** Why a page needs rendering (for the spike's numbers). */
  reason?: string
  offset?: number
  length?: number
  width?: number
  height?: number
  /** The ICC profile the PDF assigns this JPEG; it must be added to the JPEG to show it right. */
  icc?: Uint8Array
}

export interface PdfPlan {
  pages: PdfPagePlan[]
  /** Bytes read from the file to make the plan. */
  bytesRead: number
}

const MAX_OBJECT_BYTES = 4 << 20
const MAX_DECODED_BYTES = 64 << 20
const MAX_ICC_BYTES = 4 << 20
/** All the streams one document may decode while it's planned (red/blue audit, P2). */
const MAX_DOC_DECODED_BYTES = 256 << 20
/** One page's content streams, together. */
const MAX_CONTENT_BYTES = 16 << 20
/** How deep a page tree may go, and how many of its nodes are visited (red/blue audit, P1, P4). */
const MAX_TREE_DEPTH = 64
const MAX_TREE_NODES = MAX_PAGES * 4
/** Stop caching profiles past this; real PDFs share one or two small ones. */
const MAX_ICC_CACHE_BYTES = 16 << 20

// ---------- byte access ----------

class Source {
  bytesRead = 0
  private cache = new Map<number, Uint8Array>()
  private static BLOCK = 64 << 10
  constructor(readonly blob: Blob | RangeFile) {}
  get size() { return this.blob.size }

  /** Bytes [start, start+len), read in cached 64 KB blocks. */
  async read(start: number, len: number): Promise<Uint8Array> {
    const end = Math.min(this.size, start + len)
    if (start >= end) return new Uint8Array(0)
    const B = Source.BLOCK
    const first = Math.floor(start / B)
    const last = Math.floor((end - 1) / B)
    const out = new Uint8Array(end - start)
    for (let b = first; b <= last; b++) {
      let block = this.cache.get(b)
      if (!block) {
        block = new Uint8Array(await this.blob.slice(b * B, Math.min(this.size, (b + 1) * B)).arrayBuffer())
        this.bytesRead += block.length
        if (this.cache.size > 256) this.cache.clear()
        this.cache.set(b, block)
      }
      const from = Math.max(start, b * B)
      const to = Math.min(end, (b + 1) * B)
      out.set(block.subarray(from - b * B, to - b * B), from - start)
    }
    return out
  }
}

// ---------- lexer / parser ----------

const isWhite = (c: number) => c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32
const isDelim = (c: number) => c === 40 || c === 41 || c === 60 || c === 62 || c === 91 || c === 93 || c === 123 || c === 125 || c === 47 || c === 37
const isRegular = (c: number) => !isWhite(c) && !isDelim(c)

export class Lexer {
  constructor(readonly b: Uint8Array, public pos = 0) {}

  skipSpace() {
    const b = this.b
    while (this.pos < b.length) {
      const c = b[this.pos]!
      if (isWhite(c)) this.pos++
      else if (c === 37) { while (this.pos < b.length && b[this.pos] !== 10 && b[this.pos] !== 13) this.pos++ } // % comment
      else break
    }
  }

  /** Next token as a keyword/number string, or a parsed delimiter-led value. */
  word(): string {
    this.skipSpace()
    const start = this.pos
    while (this.pos < this.b.length && isRegular(this.b[this.pos]!)) this.pos++
    return String.fromCharCode(...this.b.subarray(start, this.pos))
  }

  eof() { this.skipSpace(); return this.pos >= this.b.length }

  peek(): number { this.skipSpace(); return this.b[this.pos] ?? -1 }

  /** Parse one object. Returns undefined at a keyword that isn't a value (an operator, `stream`, `endobj`). */
  value(): PdfValue | undefined {
    this.skipSpace()
    const b = this.b
    if (this.pos >= b.length) throw new Error('Unexpected end of data')
    const c = b[this.pos]!
    if (c === 47) { // /Name
      this.pos++
      const start = this.pos
      while (this.pos < b.length && isRegular(b[this.pos]!)) this.pos++
      const raw = String.fromCharCode(...b.subarray(start, this.pos))
      return new PdfName(raw.replace(/#([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))))
    }
    if (c === 60 && b[this.pos + 1] === 60) { // << dict >>
      this.pos += 2
      const d: PdfDict = new Map()
      for (;;) {
        this.skipSpace()
        if (b[this.pos] === 62 && b[this.pos + 1] === 62) { this.pos += 2; return d }
        const k = this.value()
        if (!(k instanceof PdfName)) throw new Error('Bad dictionary key')
        const v = this.value()
        if (v === undefined) throw new Error('Bad dictionary value')
        d.set(k.name, v)
      }
    }
    if (c === 60) { // <hex>
      const end = b.indexOf(62, this.pos)
      if (end < 0) throw new Error('Unterminated hex string')
      this.pos = end + 1
      return ''
    }
    if (c === 40) { // (literal), contents not needed: skip with nesting and escapes
      let depth = 0
      for (; this.pos < b.length; this.pos++) {
        const ch = b[this.pos]
        if (ch === 92) { this.pos++; continue }
        if (ch === 40) depth++
        else if (ch === 41 && --depth === 0) { this.pos++; return '' }
      }
      throw new Error('Unterminated string')
    }
    if (c === 91) { // [array]
      this.pos++
      const arr: PdfValue[] = []
      for (;;) {
        this.skipSpace()
        if (b[this.pos] === 93) { this.pos++; return arr }
        const v = this.value()
        if (v === undefined) throw new Error('Bad array element')
        arr.push(v)
      }
    }
    if (c === 93 || c === 62 || c === 41 || c === 123 || c === 125) throw new Error(`Unexpected "${String.fromCharCode(c)}"`)
    const save = this.pos
    const w = this.word()
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) {
      // `n g R` is a reference.
      if (/^\d+$/.test(w)) {
        const after = this.pos
        const g = this.word()
        if (/^\d+$/.test(g) && this.word() === 'R') return new PdfRef(Number(w), Number(g))
        this.pos = after
      }
      return Number(w)
    }
    if (w === 'true') return true
    if (w === 'false') return false
    if (w === 'null') return null
    this.pos = save
    return undefined
  }
}

// ---------- the document ----------

const name = (v: PdfValue | undefined) => (v instanceof PdfName ? v.name : null)
const num = (v: PdfValue | undefined) => (typeof v === 'number' ? v : null)
const asDict = (v: PdfValue | undefined) => (v instanceof Map ? v : null)

async function inflate(data: Uint8Array, max = MAX_DECODED_BYTES): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate'))
  const reader = stream.getReader()
  const parts: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.length
      if (total > max) {
        await reader.cancel().catch(() => {}) // stop decompressing now, not at the end
        throw new Error('Stream too large')
      }
      parts.push(value)
    }
  } catch (e) {
    // Many PDFs have trailing junk after the deflate data; keep what decoded.
    if (!parts.length || (e as Error).message === 'Stream too large') throw e
  } finally {
    reader.releaseLock()
  }
  const out = new Uint8Array(total)
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}

/** PNG predictors (10–15), the only kind xref streams use in practice. */
function unpredict(data: Uint8Array, parms: PdfDict | null): Uint8Array {
  const predictor = num(parms?.get('Predictor')) ?? 1
  if (predictor < 10) {
    if (predictor !== 1) throw new Error(`Predictor ${predictor} not supported`)
    return data
  }
  const colors = num(parms?.get('Colors')) ?? 1
  const bpc = num(parms?.get('BitsPerComponent')) ?? 8
  const columns = num(parms?.get('Columns')) ?? 1
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8))
  const rowLen = Math.ceil((colors * bpc * columns) / 8)
  const rows = Math.floor(data.length / (rowLen + 1))
  const out = new Uint8Array(rows * rowLen)
  for (let r = 0; r < rows; r++) {
    const filter = data[r * (rowLen + 1)]!
    const src = r * (rowLen + 1) + 1
    const dst = r * rowLen
    for (let i = 0; i < rowLen; i++) {
      const x = data[src + i]!
      const a = i >= bpp ? out[dst + i - bpp]! : 0
      const up = r > 0 ? out[dst - rowLen + i]! : 0
      const ul = r > 0 && i >= bpp ? out[dst - rowLen + i - bpp]! : 0
      let v: number
      switch (filter) {
        case 0: v = x; break
        case 1: v = x + a; break
        case 2: v = x + up; break
        case 3: v = x + ((a + up) >> 1); break
        case 4: { const p = a + up - ul; const pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - ul); v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? up : ul); break }
        default: throw new Error(`PNG filter ${filter}`)
      }
      out[dst + i] = v & 0xff
    }
  }
  return out
}

class PdfDoc {
  private xref = new Map<number, XrefEntry>()
  private objStms = new Map<number, Promise<{ data: Uint8Array, offsets: Map<number, number> }>>()
  /** Decoded ICC profiles by object number: pages usually share one. */
  iccProfiles = new Map<number, Promise<Uint8Array>>()
  iccCachedBytes = 0
  trailer: PdfDict = new Map()
  private xrefSeen = new Set<number>()
  /** Object streams being read now: one whose own /Length is inside it would wait on itself for ever (red/blue audit, P3). */
  private loadingObjStms = new Set<number>()
  /** Bytes decoded so far, across the whole document. */
  decodedBytes = 0

  constructor(readonly src: Source) {}

  async load() {
    const tailLen = Math.min(this.src.size, 2048)
    const tail = await this.src.read(this.src.size - tailLen, tailLen)
    const text = new TextDecoder('latin1').decode(tail)
    const at = text.lastIndexOf('startxref')
    if (at < 0) throw new Error('No startxref')
    let offset: number | null = Number(/startxref\s+(\d+)/.exec(text.slice(at))?.[1])
    const seen = this.xrefSeen
    // Newest section first; an object's first entry wins (incremental updates).
    while (offset !== null && !seen.has(offset)) {
      seen.add(offset)
      offset = await this.readXrefSection(offset)
    }
    if (!this.trailer.get('Root')) throw new Error('No document catalog')
  }

  /** Reads one xref section and returns the previous one's offset. */
  private async readXrefSection(offset: number): Promise<number | null> {
    const head = await this.src.read(offset, 32)
    if (new TextDecoder('latin1').decode(head).startsWith('xref')) {
      // Classic table: read until the trailer dictionary is complete.
      let len = 64 << 10
      for (;;) {
        const buf = await this.src.read(offset, len)
        try {
          const lx = new Lexer(buf, 4)
          for (;;) {
            const w = lx.word()
            if (w === 'trailer') break
            const start = Number(w)
            const count = Number(lx.word())
            if (!Number.isInteger(start) || !Number.isInteger(count)) throw new Error('Bad xref table')
            lx.skipSpace()
            if (lx.pos + count * 20 > buf.length) throw new RangeError('more')
            for (let i = 0; i < count; i++) {
              const line = new TextDecoder('latin1').decode(buf.subarray(lx.pos, lx.pos + 20))
              lx.pos += 20
              const n = start + i
              if (line[17] === 'n' && !this.xref.has(n)) this.xref.set(n, { type: 1, offset: Number(line.slice(0, 10)) })
              else if (!this.xref.has(n)) this.xref.set(n, { type: 1, offset: -1 })
            }
          }
          const trailer = asDict(lx.value())
          if (!trailer) throw new Error('Bad trailer')
          this.mergeTrailer(trailer)
          const stm = num(trailer.get('XRefStm'))
          // Hybrid files. Through the same loop check, or a section pointing at itself never ends (red/blue audit, P1).
          if (stm !== null && !this.xrefSeen.has(stm)) {
            this.xrefSeen.add(stm)
            await this.readXrefSection(stm)
          }
          return num(trailer.get('Prev'))
        } catch (e) {
          if (len >= this.src.size || len > (64 << 20)) throw e
          len *= 4 // table longer than what we read; read more
        }
      }
    }
    // Xref stream.
    const obj = await this.readObjectAt(offset)
    if (!obj || typeof obj !== 'object' || !('dataOffset' in obj)) throw new Error('Bad xref stream')
    const { dict } = obj
    this.mergeTrailer(dict)
    const data = await this.streamData(obj)
    const w = (dict.get('W') as PdfValue[]).map(v => num(v) ?? 0)
    const size = num(dict.get('Size')) ?? 0
    const index = (dict.get('Index') as PdfValue[] | undefined)?.map(v => num(v) ?? 0) ?? [0, size]
    const rowLen = w.reduce((a, b) => a + b, 0)
    // A row of no bytes never runs past the data, so its loop would never end (red/blue audit, P1).
    if (w.length !== 3 || rowLen < 1 || w.some(x => x < 0 || x > 8)) throw new Error('Bad xref stream widths')
    const field = (row: number, f: number) => {
      let off = row * rowLen
      for (let i = 0; i < f; i++) off += w[i]!
      let v = 0
      for (let i = 0; i < w[f]!; i++) v = v * 256 + data[off + i]!
      return v
    }
    let row = 0
    for (let s = 0; s + 1 < index.length; s += 2) {
      for (let i = 0; i < index[s + 1]!; i++, row++) {
        if ((row + 1) * rowLen > data.length) break
        const n = index[s]! + i
        if (this.xref.has(n)) continue
        const type = w[0] ? field(row, 0) : 1
        if (type === 1) this.xref.set(n, { type: 1, offset: field(row, 1) })
        else if (type === 2) this.xref.set(n, { type: 2, stream: field(row, 1), index: field(row, 2) })
        else this.xref.set(n, { type: 1, offset: -1 })
      }
    }
    return num(dict.get('Prev'))
  }

  private mergeTrailer(d: PdfDict) {
    for (const [k, v] of d) if (!this.trailer.has(k)) this.trailer.set(k, v)
  }

  /** Parse `n g obj … endobj` at an offset. Streams come back with their data offset. */
  private async readObjectAt(offset: number): Promise<PdfValue | StreamObj | undefined> {
    let len = 4096
    for (;;) {
      const buf = await this.src.read(offset, len)
      try {
        const lx = new Lexer(buf)
        lx.word(); lx.word()
        if (lx.word() !== 'obj') throw new Error(`No object at ${offset}`)
        const v = lx.value()
        if (v instanceof Map && lx.word() === 'stream') {
          // Data starts after the EOL that follows "stream".
          let p = lx.pos
          if (buf[p] === 13) p++
          if (buf[p] === 10) p++
          return { dict: v, dataOffset: offset + p }
        }
        return v
      } catch (e) {
        if (!(e instanceof Error) || !/end of data|Unterminated/.test(e.message) || len >= MAX_OBJECT_BYTES || offset + len >= this.src.size) throw e
        len *= 4
      }
    }
  }

  async get(ref: PdfValue | undefined): Promise<PdfValue | StreamObj | undefined> {
    if (!(ref instanceof PdfRef)) return ref
    const e = this.xref.get(ref.num)
    if (!e || (e.type === 1 && e.offset < 0)) return null
    if (e.type === 1) return this.readObjectAt(e.offset)
    if (this.loadingObjStms.has(e.stream)) throw new Error('An object stream refers to itself')
    const stm = await this.objStm(e.stream)
    const off = stm.offsets.get(ref.num)
    if (off === undefined) return null
    return new Lexer(stm.data, off).value()
  }

  /** Resolve, and require a dictionary (stream dicts count). */
  async dict(ref: PdfValue | undefined): Promise<PdfDict | null> {
    const v = await this.get(ref)
    if (v instanceof Map) return v
    if (v && typeof v === 'object' && 'dataOffset' in v) return v.dict
    return null
  }

  private objStm(n: number) {
    let p = this.objStms.get(n)
    if (!p) {
      this.loadingObjStms.add(n)
      p = (async () => {
        const obj = await this.get(new PdfRef(n, 0))
        if (!obj || typeof obj !== 'object' || !('dataOffset' in obj)) throw new Error('Bad object stream')
        const data = await this.streamData(obj)
        const count = num(obj.dict.get('N')) ?? 0
        const first = num(obj.dict.get('First')) ?? 0
        const lx = new Lexer(data)
        const offsets = new Map<number, number>()
        for (let i = 0; i < count; i++) {
          const on = lx.value(), oo = lx.value()
          if (typeof on === 'number' && typeof oo === 'number') offsets.set(on, first + oo)
        }
        return { data, offsets }
      })()
      p.then(() => this.loadingObjStms.delete(n), () => this.loadingObjStms.delete(n))
      this.objStms.set(n, p)
    }
    return p
  }

  async streamLength(s: StreamObj): Promise<number> {
    const len = await this.get(s.dict.get('Length'))
    if (typeof len !== 'number' || len < 0) throw new Error('Bad stream length')
    return len
  }

  /** Decoded stream data: no filter or FlateDecode only. */
  async streamData(s: StreamObj, max = MAX_DECODED_BYTES): Promise<Uint8Array> {
    const len = await this.streamLength(s)
    if (len > max) throw new Error('Stream too large')
    let data = await this.src.read(s.dataOffset, len)
    const filters = filterNames(s.dict.get('Filter'))
    if (filters.length > 1) throw new Error(`Filters ${filters.join(', ')} not supported`)
    if (filters[0] === 'FlateDecode' || filters[0] === 'Fl') {
      data = await inflate(data, max)
      let parms = s.dict.get('DecodeParms')
      if (Array.isArray(parms)) parms = parms[0]
      data = unpredict(data, asDict(await this.get(parms) as PdfValue))
    } else if (filters.length) {
      throw new Error(`Filter ${filters[0]} not supported`)
    }
    this.decodedBytes += data.length
    if (this.decodedBytes > MAX_DOC_DECODED_BYTES) throw new Error('This PDF decodes to too much data')
    return data
  }
}

function filterNames(v: PdfValue | undefined): string[] {
  if (v === undefined || v === null) return []
  if (Array.isArray(v)) return v.map(x => name(x) ?? '?')
  return [name(v) ?? '?']
}

// ---------- pages ----------

interface PageNode { dict: PdfDict, resources: PdfValue | undefined, mediaBox: PdfValue | undefined, rotate: number }

async function collectPages(doc: PdfDoc): Promise<PageNode[]> {
  const catalog = await doc.dict(doc.trailer.get('Root'))
  const out: PageNode[] = []
  const seen = new Set<string>()
  const seenNodes = new Set<PdfDict>()
  let visited = 0
  const walk = async (ref: PdfValue | undefined, inherited: Omit<PageNode, 'dict'>, depth = 0) => {
    if (ref instanceof PdfRef) {
      const key = `${ref.num} ${ref.gen}`
      if (seen.has(key)) return // cycles in broken files
      seen.add(key)
    }
    // Inline nodes aren't references: bound the walk by depth and size, and by node too (red/blue audit, P1, P4).
    if (depth > MAX_TREE_DEPTH) throw new Error('This PDF’s page tree is too deep')
    if (++visited > MAX_TREE_NODES) throw new Error('This PDF’s page tree is too big')
    const node = await doc.dict(ref)
    if (!node || seenNodes.has(node)) return
    seenNodes.add(node)
    const inh = {
      resources: node.get('Resources') ?? inherited.resources,
      mediaBox: node.get('MediaBox') ?? inherited.mediaBox,
      rotate: num(await doc.get(node.get('Rotate')) as PdfValue) ?? inherited.rotate,
    }
    const kids = await doc.get(node.get('Kids'))
    if (name(node.get('Type')) === 'Pages' || Array.isArray(kids)) {
      for (const k of (Array.isArray(kids) ? kids : [])) await walk(k, inh, depth + 1)
    } else {
      out.push({ dict: node, ...inh })
      if (out.length > MAX_PAGES) throw new Error(`This PDF has over ${MAX_PAGES} pages; the most PulpFrame opens is ${MAX_PAGES}`)
    }
  }
  await walk(catalog?.get('Pages'), { resources: undefined, mediaBox: undefined, rotate: 0 })
  return out
}

const ALLOWED_OPS = new Set(['q', 'Q', 'cm', 'Do', 're', 'W', 'W*', 'n', 'BMC', 'BDC', 'EMC', 'MP', 'DP', 'ri', 'i', 'w', 'J', 'j', 'M', 'd'])
type Matrix = [number, number, number, number, number, number]
const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
]

/** One `Do` and nothing that paints: returns the XObject name and its matrix. */
function singleImageDraw(content: Uint8Array): { xobject: string, ctm: Matrix } | string {
  const lx = new Lexer(content)
  const stack: Matrix[] = []
  let ctm: Matrix = [1, 0, 0, 1, 0, 0]
  let operands: PdfValue[] = []
  let found: { xobject: string, ctm: Matrix } | null = null
  while (!lx.eof()) {
    const v = lx.value()
    if (v !== undefined) { operands.push(v); continue }
    const op = lx.word()
    if (!op) return 'unreadable content'
    if (!ALLOWED_OPS.has(op)) return `draws more than one image (${op})`
    if (op === 'q') stack.push(ctm)
    else if (op === 'Q') ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0]
    else if (op === 'cm') {
      if (operands.length !== 6 || operands.some(o => typeof o !== 'number')) return 'bad cm'
      ctm = mul(operands as Matrix, ctm)
    } else if (op === 'Do') {
      if (found) return 'draws more than one image'
      const n = name(operands[0])
      if (!n) return 'bad Do'
      found = { xobject: n, ctm }
    }
    operands = []
  }
  return found ?? 'no image'
}

async function planPage(doc: PdfDoc, page: PageNode, index: number): Promise<PdfPagePlan> {
  const render = (reason: string): PdfPagePlan => ({ index, kind: 'render', reason })
  try {
    if (page.rotate % 360 !== 0) return render('rotated page')
    const box = (await doc.get(page.mediaBox)) as PdfValue
    if (!Array.isArray(box) || box.length !== 4 || box.some(v => typeof v !== 'number')) return render('no page size')
    const [x0, y0, x1, y1] = box as [number, number, number, number]
    const cropRef = page.dict.get('CropBox')
    if (cropRef) {
      const crop = await doc.get(cropRef) as PdfValue
      if (Array.isArray(crop) && crop.some((v, i) => Math.abs((v as number) - (box[i] as number)) > 1)) return render('cropped page')
    }

    // Content: one stream or an array of them, concatenated.
    const contents = await doc.get(page.dict.get('Contents'))
    const refs = Array.isArray(contents) ? contents : [page.dict.get('Contents')]
    const parts: Uint8Array[] = []
    let contentBytes = 0
    if (refs.length > 64) return render('too many content streams')
    for (const r of refs) {
      const s = await doc.get(r as PdfValue)
      if (!s || typeof s !== 'object' || !('dataOffset' in s)) return render('no content stream')
      const part = await doc.streamData(s, MAX_CONTENT_BYTES)
      contentBytes += part.length
      // A page of one image has a few bytes of content; pdf.js draws anything bigger.
      if (contentBytes > MAX_CONTENT_BYTES) return render('content too large')
      parts.push(part)
    }
    const content = new Uint8Array(parts.reduce((n, p) => n + p.length + 1, 0))
    let o = 0
    for (const p of parts) { content.set(p, o); o += p.length + 1; content[o - 1] = 10 }
    const draw = singleImageDraw(content)
    if (typeof draw === 'string') return render(draw)

    const resources = await doc.dict(page.resources as PdfValue)
    const xobjects = await doc.dict(resources?.get('XObject'))
    const img = await doc.get(xobjects?.get(draw.xobject))
    if (!img || typeof img !== 'object' || !('dataOffset' in img)) return render('image not found')
    const d = img.dict
    if (name(d.get('Subtype')) !== 'Image') return render('form, not image')
    const filters = filterNames(d.get('Filter'))
    if (filters.length !== 1 || filters[0] !== 'DCTDecode') return render(`image is ${filters.join('+') || 'raw pixels'}, not JPEG`)
    if (d.get('SMask') || d.get('Mask') || d.get('ImageMask') === true) return render('masked image')
    if (d.get('Decode')) return render('Decode array')
    const cs = await doc.get(d.get('ColorSpace'))
    const csName = name(cs as PdfValue) ?? (Array.isArray(cs) ? name(cs[0]) : null)
    let icc: Uint8Array | undefined
    if (csName === 'ICCBased' && Array.isArray(cs)) {
      // The profile is in the PDF, not the JPEG: carry it over, or the colours are wrong.
      const ref = cs[1]
      const stream = await doc.get(ref)
      if (!stream || typeof stream !== 'object' || !('dataOffset' in stream)) return render('ICC profile not found')
      const n = await doc.get(stream.dict.get('N'))
      if (n !== 1 && n !== 3) return render(`ICC profile with ${String(n)} components`)
      const key = ref instanceof PdfRef ? ref.num : -1
      // Decompression stops at the limit, so a hostile profile can't balloon.
      let p = doc.iccProfiles.get(key)
      if (!p) {
        p = doc.streamData(stream, MAX_ICC_BYTES)
        if (key >= 0 && doc.iccCachedBytes < MAX_ICC_CACHE_BYTES) doc.iccProfiles.set(key, p)
        p.then(b => { doc.iccCachedBytes += b.length }, () => {})
      }
      try {
        icc = await p
      } catch {
        return render('ICC profile too large or unreadable')
      }
      if (icc.length > MAX_ICC_BYTES) return render('ICC profile too large')
    } else if (csName !== 'DeviceRGB' && csName !== 'DeviceGray') {
      // CalRGB/CalGray and the rest can't be expressed in a JPEG simply; let pdf.js draw them.
      return render(`color space ${csName ?? '?'}`)
    }

    // Must cover the page, upright, within 1%.
    const [a, b, c, dd, e, f] = draw.ctm
    const pw = x1 - x0, ph = y1 - y0
    const tol = (v: number, want: number, size: number) => Math.abs(v - want) <= size * 0.01 + 0.5
    if (Math.abs(b) > 0.01 || Math.abs(c) > 0.01 || a <= 0 || dd <= 0) return render('image rotated or flipped')
    if (!tol(a, pw, pw) || !tol(dd, ph, ph) || !tol(e, x0, pw) || !tol(f, y0, ph)) return render('image does not fill the page')

    const offset = img.dataOffset
    const length = await doc.streamLength(img)
    const head = await doc.src.read(offset, 2)
    if (head[0] !== 0xff || head[1] !== 0xd8) return render('not JPEG data')
    return { index, kind: 'jpeg', offset, length, width: num(d.get('Width')) ?? undefined, height: num(d.get('Height')) ?? undefined, icc }
  } catch (e) {
    return render(`could not read: ${(e as Error).message}`)
  }
}

/** Classify every page. Throws only if the file isn't a readable PDF at all. */
export async function planPdf(file: Blob | RangeFile): Promise<PdfPlan> {
  const src = new Source(file)
  const doc = new PdfDoc(src)
  await doc.load()
  if (doc.trailer.get('Encrypt')) {
    const pages = await collectPages(doc).catch(() => [])
    return { pages: pages.map((_, index) => ({ index, kind: 'render', reason: 'encrypted' })), bytesRead: src.bytesRead }
  }
  const nodes = await collectPages(doc)
  const pages: PdfPagePlan[] = []
  for (let i = 0; i < nodes.length; i++) pages.push(await planPage(doc, nodes[i]!, i))
  return { pages, bytesRead: src.bytesRead }
}
