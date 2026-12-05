/**
 * Goal 5: fingerprints survive renames and moves; tagging changes them; the
 * §5 fallback (same path + same pages) re-links. Uses a synthetic CBZ, plus
 * the author's own CBZs in local-comics/ when present (never committed).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BlobReader, BlobWriter, ZipWriter } from '@zip.js/zip.js'
import { FINGERPRINT_EDGE, fingerprint, matchRescan, pageNamesKey, type CatalogFile } from '@pulpframe/core'
import { describe, expect, it } from 'vitest'
import { SAMPLE_COMICINFO, addComicInfo, zipPageNames } from './retag'

/** A CBZ of `pages` stored, incompressible 100 KB pages (deterministic). */
async function syntheticCbz(pages = 8, seed = 1): Promise<Blob> {
  const w = new ZipWriter(new BlobWriter('application/vnd.comicbook+zip'))
  let x = seed
  for (let p = 1; p <= pages; p++) {
    const data = new Uint8Array(100_000)
    for (let i = 0; i < data.length; i++) { x = (x * 1103515245 + 12345) >>> 0; data[i] = x >>> 24 }
    await w.add(`page ${String(p).padStart(2, '0')}.jpg`, new BlobReader(new Blob([data])), { level: 0, lastModDate: new Date(2020, 0, 1) })
  }
  return w.close()
}

const entry = async (relPath: string, blob: Blob): Promise<CatalogFile> => ({
  relPath, fingerprint: await fingerprint(blob), pagesKey: await pageNamesKey(await zipPageNames(blob)),
})

describe('fingerprint', () => {
  it('depends only on the bytes: size + first and last 64 KB', async () => {
    const cbz = await syntheticCbz()
    const fp = await fingerprint(cbz)
    expect(fp).toMatch(/^fp1-\d+-[0-9a-f]{32}$/)
    expect(fp.split('-')[1]).toBe(String(cbz.size))
    // A copy is a copy wherever it lives and whatever it's called.
    expect(await fingerprint(new File([cbz], 'renamed.cbz', { lastModified: 1 }))).toBe(fp)
    // A change in the middle isn't seen (by design: it reads 128 KB, not the file)...
    const bytes = new Uint8Array(await cbz.arrayBuffer())
    const middle = bytes.slice(); middle[Math.floor(bytes.length / 2)]! ^= 0xff
    expect(await fingerprint(new Blob([middle]))).toBe(fp)
    // ...a change in either end is, and so is a change of size.
    const head = bytes.slice(); head[FINGERPRINT_EDGE - 1]! ^= 0xff
    const tail = bytes.slice(); tail[bytes.length - FINGERPRINT_EDGE]! ^= 0xff
    expect(await fingerprint(new Blob([head]))).not.toBe(fp)
    expect(await fingerprint(new Blob([tail]))).not.toBe(fp)
    expect(await fingerprint(new Blob([bytes, new Uint8Array(1)]))).not.toBe(fp)
  })

  it('small files are hashed whole', async () => {
    const a = new Uint8Array(1000)
    const b = a.slice(); b[500] = 1
    expect(await fingerprint(new Blob([a]))).not.toBe(await fingerprint(new Blob([b])))
  })
})

describe('tagging and the §5 re-link fallback', () => {
  it('ComicInfo.xml changes only the end of the file, and the pages stay the same', async () => {
    const cbz = await syntheticCbz()
    const tagged = await addComicInfo(cbz, SAMPLE_COMICINFO)
    expect(await fingerprint(tagged)).not.toBe(await fingerprint(cbz))
    const [a, b] = [new Uint8Array(await cbz.arrayBuffer()), new Uint8Array(await tagged.arrayBuffer())]
    expect(b.subarray(0, FINGERPRINT_EDGE)).toEqual(a.subarray(0, FINGERPRINT_EDGE)) // entries copied in place
    expect(await zipPageNames(tagged)).toEqual(await zipPageNames(cbz))
    // Re-tagging replaces the old ComicInfo.xml rather than adding a second one.
    const twice = await addComicInfo(tagged, SAMPLE_COMICINFO.replace('1977', '1978'))
    expect(await fingerprint(twice)).not.toBe(await fingerprint(tagged))
  })

  it('a rescan tells moves, re-tags, replacements, additions and removals apart', async () => {
    const [a, b, c] = await Promise.all([syntheticCbz(8, 1), syntheticCbz(8, 2), syntheticCbz(6, 3)])
    const known = [
      await entry('Conan/066.cbz', a),
      await entry('Conan/067.cbz', b),
      await entry('Rock/001.cbz', c),
      await entry('Gone/999.cbz', await syntheticCbz(3, 9)),
    ]
    const found = [
      await entry('Conan (1977)/Savage Sword 066.cbz', a), // renamed and moved
      await entry('Conan/067.cbz', await addComicInfo(b, SAMPLE_COMICINFO)), // tagged in place
      await entry('Rock/001.cbz', await syntheticCbz(7, 4)), // a different comic at the same path
      await entry('New/001.cbz', await syntheticCbz(2, 5)),
    ]
    const result = matchRescan(known, found)
    const kinds = Object.fromEntries(result.map(r => [r.file.relPath, r.kind]))
    expect(kinds).toEqual({
      'Conan (1977)/Savage Sword 066.cbz': 'moved',
      'Conan/067.cbz': 'relinked',
      'Rock/001.cbz': 'replaced',
      'New/001.cbz': 'added',
      'Gone/999.cbz': 'removed',
    })
    const relinked = result.find(r => r.kind === 'relinked')!
    expect(relinked.kind === 'relinked' && relinked.oldFingerprint).toBe(known[1]!.fingerprint)
  })

  it('two copies of one comic: one stays, the other is new', async () => {
    const a = await syntheticCbz()
    const result = matchRescan([await entry('A/1.cbz', a)], [await entry('A/1.cbz', a), await entry('B/copy.cbz', a)])
    expect(result.map(r => r.kind).sort()).toEqual(['added', 'unchanged'])
  })
})

// The author's own CBZs, when present: tag a copy of each, check the fallback holds.
const local = join(import.meta.dirname, '../../../local-comics')
const cbzs = existsSync(local)
  ? (readdirSync(local, { recursive: true }) as string[]).filter(f => /\.cbz$/i.test(f)).sort()
  : []

describe.skipIf(!cbzs.length)('the author\'s CBZs', () => {
  it.each(cbzs)('%s: tagging changes the fingerprint, the pages re-link it', async (name) => {
    const file = new Blob([readFileSync(join(local, name))])
    const tagged = await addComicInfo(file, SAMPLE_COMICINFO)
    const before = await entry(name, file)
    const after = await entry(name, tagged)
    expect(after.fingerprint).not.toBe(before.fingerprint)
    expect(after.pagesKey).toBe(before.pagesKey)
    expect(matchRescan([before], [after])[0]!.kind).toBe('relinked')
  }, 60_000)
})
