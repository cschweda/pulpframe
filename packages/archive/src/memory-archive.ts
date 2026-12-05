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

export interface MemoryEntry {
  path: string
  size: number
  /** Read this entry's bytes. Only valid until the generator moves on. */
  read(): Uint8Array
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
          read: () => {
            if (done) throw new Error('Entry already read')
            done = true
            return readData(lib, a, size)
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

function readData(lib: LibarchiveWasm, a: number, size: number): Uint8Array {
  const m = lib.module
  // Known size: one read. Unknown (0): read in chunks until libarchive says done.
  const chunk = size > 0 ? size : 1 << 20
  const buf = m._malloc(chunk)
  try {
    const parts: Uint8Array[] = []
    let total = 0
    for (;;) {
      const n = lib.read_data(a, buf, chunk)
      if (n <= 0) break
      parts.push(m.HEAPU8.slice(buf, buf + n))
      total += n
      if (size > 0 && total >= size) break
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
