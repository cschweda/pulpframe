/** Red/blue audit A1: libarchive's sizes are only trusted as a ceiling, never to size the reads. */
import type { LibarchiveWasm } from 'libarchive-wasm'
import { describe, expect, it } from 'vitest'
import { MemoryArchive } from './memory-archive'

/** A stand-in for libarchive: one entry of `bytes` bytes that declares `declared`. */
function fakeLib(bytes: number, declared: number) {
  const heap = new Uint8Array(64 << 20)
  let next = 8
  let left = bytes
  let entries = 1
  const reads: number[] = []
  const lib = {
    module: {
      HEAPU8: heap,
      _malloc: (n: number) => { const p = next; next += n; return p },
      _free: () => {},
    },
    read_new_memory: () => 1,
    read_next_entry: () => (entries-- > 0 ? 1 : 0),
    error_string: () => '',
    entry_filetype: () => 0o100000,
    entry_size: () => declared,
    entry_pathname: () => '001.jpg',
    read_data: (_a: number, _buf: number, n: number) => { reads.push(n); const k = Math.min(n, left); left -= k; return k },
    read_free: () => {},
  }
  return { lib: lib as unknown as LibarchiveWasm, reads }
}

describe('MemoryArchive reads', () => {
  it('reads in fixed chunks when the declared size has wrapped (4 GiB + 1 reads as 1)', () => {
    const { lib, reads } = fakeLib(20 << 20, 1)
    const arc = new MemoryArchive(lib, new Uint8Array(16))
    const t0 = performance.now()
    let got = 0
    for (const e of arc.entries()) got = e.read().length
    expect(got).toBe(20 << 20)
    // Byte-sized reads here once meant hundreds of millions of calls, and a crashed tab.
    expect(reads.length).toBeLessThan(10)
    expect(performance.now() - t0).toBeLessThan(2000)
  })

  it('stops at a limit given for one entry', () => {
    const { lib } = fakeLib(20 << 20, 1)
    const arc = new MemoryArchive(lib, new Uint8Array(16))
    expect(() => { for (const e of arc.entries()) e.read(1 << 20) }).toThrow(/over 1 MB/)
  })
})
