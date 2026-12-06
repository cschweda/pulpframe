import type { LibarchiveWasm } from 'libarchive-wasm'

/**
 * RAR, RAR5 and 7z through libarchive (WebAssembly). libarchive-wasm reads
 * from memory only, so the whole archive is copied into the WebAssembly heap,
 * once; each pass then opens its own libarchive handle over those bytes.
 *
 * The heap is capped at 2 GB, so archives over ~1.9 GB cannot be opened.
 * Every pass is sequential: reaching entry N decompresses (solid) or seeks
 * past (non-solid) everything before it. Hence one full pass, extract-once.
 */

const REGULAR_FILE = 0o100000
const READ_CHUNK = 8 << 20

/**
 * Largest page we'll unpack. Real pages are a few MB (a 600 dpi TIFF-sized PNG
 * is ~100 MB); anything bigger is a damaged archive or a decompression bomb.
 */
export const MAX_PAGE_BYTES = 256 << 20

export interface MemoryEntry {
  path: string
  size: number
  /** Read this entry's bytes (at most `limit`). Only valid until the generator moves on. */
  read(limit?: number): Uint8Array
}

export class MemoryArchive {
  private ptr: number
  readonly length: number

  constructor(private lib: LibarchiveWasm, data: Uint8Array) {
    this.length = data.length
    this.ptr = lib.module._malloc(data.length)
    if (!this.ptr) throw new Error(`Not enough memory to open a ${Math.round(data.length / 1048576)} MB archive`)
    lib.module.HEAPU8.set(data, this.ptr)
  }

  /** One sequential pass. Entries not read are skipped. */
  *entries(): Generator<MemoryEntry> {
    const { lib } = this
    if (!this.ptr) throw new Error('Archive is closed')
    const a = lib.read_new_memory(this.ptr, this.length)
    try {
      for (;;) {
        const e = lib.read_next_entry(a)
        if (!e) {
          const err = lib.error_string(a)
          if (err) throw new Error(err)
          return
        }
        if (lib.entry_filetype(e) !== REGULAR_FILE) continue
        const size = lib.entry_size(e)
        let done = false
        yield {
          path: lib.entry_pathname(e),
          size,
          read: (limit = MAX_PAGE_BYTES) => {
            if (done) throw new Error('Entry already read')
            done = true
            return readData(lib, a, size, limit)
          },
        }
      }
    } finally {
      lib.read_free(a)
    }
  }

  get heapBytes(): number {
    return this.lib.module.HEAPU8.length
  }

  close() {
    if (this.ptr) this.lib.module._free(this.ptr)
    this.ptr = 0
  }
}

function readData(lib: LibarchiveWasm, a: number, size: number, limit: number): Uint8Array {
  const m = lib.module
  // Never trust the declared size: it can be wrong or hostile, and JavaScript only
  // sees its low 32 bits (4 GiB + 1 reads as 1). Read in fixed chunks, never sized
  // from it (red/blue audit, A1), and stop once an entry is bigger than any real page.
  if (size > limit) throw new Error(`A file in the archive claims to be ${Math.round(size / 1048576)} MB; the limit is ${Math.round(limit / 1048576)} MB`)
  const chunk = READ_CHUNK
  const buf = m._malloc(chunk)
  if (!buf) throw new Error('Out of memory while reading a page')
  try {
    const parts: Uint8Array[] = []
    let total = 0
    for (;;) {
      const n = lib.read_data(a, buf, chunk)
      if (n <= 0) break
      total += n
      if (total > limit) throw new Error(`A file in the archive is over ${Math.round(limit / 1048576)} MB uncompressed; the archive may be damaged or malicious`)
      parts.push(m.HEAPU8.slice(buf, buf + n))
    }
    if (parts.length === 1) return parts[0]!
    const out = new Uint8Array(total)
    let off = 0
    for (const p of parts) { out.set(p, off); off += p.length }
    return out
  } finally {
    m._free(buf)
  }
}
