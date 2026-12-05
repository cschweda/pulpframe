/**
 * Reads every downloaded test comic with the real readers (Node, no browser)
 * and checks the page list against bsdtar's. Skipped when the fixtures haven't
 * been fetched (pnpm fixtures). Also reads local-comics/issues/ when present.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, openAsBlob, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { libarchiveWasm } from 'libarchive-wasm'
import { describe, expect, it } from 'vitest'
import { MemoryArchive } from './memory-archive'
import { isPagePath, orderPages } from './pages'
import { sniffFormat } from './sniff'
import { ZipArchive } from './zip-archive'

const root = join(import.meta.dirname, '../../..')
// Public-domain fixtures, plus the author's own comics when present (never committed).
const files = ['fixtures/comics', 'local-comics/issues'].flatMap(d => existsSync(join(root, d))
  ? (readdirSync(join(root, d), { recursive: true }) as string[]).filter(f => /\.(cbz|cbr|cb7)$/i.test(f)).sort().map(f => join(d, f))
  : [])

/** bsdtar's member list, as the reference. */
function reference(path: string): string[] {
  const out = execFileSync('bsdtar', ['-tf', path], { maxBuffer: 1 << 26 }).toString()
  return out.split('\n').filter(p => p && !p.endsWith('/') && isPagePath(p))
}

describe.skipIf(!files.length)('test comics', () => {
  for (const name of files) {
    it(`lists and reads ${name}`, async () => {
      const path = join(root, name)
      const head = readFileSync(path).subarray(0, 8)
      const kind = sniffFormat(head)
      expect(kind).not.toBeNull()
      const expected = orderPages(reference(path).map(p => ({ path: p }))).map(e => e.path)
      expect(expected.length).toBeGreaterThan(0)

      let pages: string[]
      let first: Uint8Array
      let last: Uint8Array
      if (kind === 'zip') {
        const zip = new ZipArchive(await openAsBlob(path))
        pages = orderPages(await zip.list()).map(e => e.path)
        first = new Uint8Array(await (await zip.read(pages[0]!)).arrayBuffer())
        last = new Uint8Array(await (await zip.read(pages.at(-1)!)).arrayBuffer())
        await zip.close()
      } else {
        const lib = await libarchiveWasm()
        const arc = new MemoryArchive(lib, readFileSync(path))
        const got = new Map<string, Uint8Array>()
        for (const e of arc.entries()) if (isPagePath(e.path)) got.set(e.path, e.read())
        arc.close()
        pages = orderPages([...got.keys()].map(p => ({ path: p }))).map(e => e.path)
        first = got.get(pages[0]!)!
        last = got.get(pages.at(-1)!)!
      }
      expect(pages).toEqual(expected)
      // Byte-identical to what bsdtar extracts.
      const esc = (p: string) => p.replace(/[[\]*?]/g, '\\$&')
      const ref = (p: string) => execFileSync('bsdtar', ['-xOf', path, esc(p)], { maxBuffer: 1 << 28 })
      expect(Buffer.compare(Buffer.from(first), ref(pages[0]!))).toBe(0)
      expect(Buffer.compare(Buffer.from(last), ref(pages.at(-1)!))).toBe(0)
    }, 120_000)
  }
})
