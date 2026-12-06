/** Red/blue audit A6: a tiny 7z that lists far too many files is refused while it's listed. */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { libarchiveWasm } from 'libarchive-wasm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MAX_ENTRIES, listEntries } from './limits'
import { MemoryArchive } from './memory-archive'

const has7z = (() => { try { execFileSync('7zz', ['i'], { stdio: 'ignore' }); return true } catch { return false } })()

describe.skipIf(!has7z)('archive limits', () => {
  let dir = ''
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'pf-many-'))
    const pages = join(dir, 'p')
    mkdirSync(pages)
    for (let i = 0; i <= MAX_ENTRIES; i++) writeFileSync(join(pages, `p${String(i).padStart(6, '0')}.jpg`), '')
    execFileSync('7zz', ['a', join(dir, 'many.cb7'), join(pages, '*')], { stdio: 'ignore' })
  }, 120_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('refuses an archive of too many files', async () => {
    const file = readFileSync(join(dir, 'many.cb7'))
    expect(file.length).toBeLessThan(1 << 20)
    const arc = new MemoryArchive(await libarchiveWasm(), file)
    expect(() => listEntries(arc)).toThrow(/over 20000 files/)
    arc.close()
  })
})
