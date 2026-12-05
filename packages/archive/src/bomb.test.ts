/** A page that unpacks to 300 MB (zeros) must be refused, not allocated. */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, openAsBlob, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { libarchiveWasm } from 'libarchive-wasm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MAX_PAGE_BYTES, MemoryArchive } from './memory-archive'
import { ZipArchive } from './zip-archive'

const has7z = (() => { try { execFileSync('7zz', ['i'], { stdio: 'ignore' }); return true } catch { return false } })()
let dir = ''

describe.skipIf(!has7z)('decompression bombs', () => {
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'pf-bomb-'))
    writeFileSync(join(dir, 'page.jpg'), new Uint8Array(MAX_PAGE_BYTES + (44 << 20)))
    execFileSync('7zz', ['a', '-tzip', join(dir, 'bomb.cbz'), join(dir, 'page.jpg')], { stdio: 'ignore' })
    execFileSync('7zz', ['a', join(dir, 'bomb.cb7'), join(dir, 'page.jpg')], { stdio: 'ignore' })
    rmSync(join(dir, 'page.jpg'))
  }, 60_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('refuses an oversized page in a ZIP', async () => {
    const zip = new ZipArchive(await openAsBlob(join(dir, 'bomb.cbz')))
    await zip.list()
    await expect(zip.read('page.jpg')).rejects.toThrow(/limit is 256 MB/)
  })

  it('refuses an oversized page in a 7z', async () => {
    const arc = new MemoryArchive(await libarchiveWasm(), readFileSync(join(dir, 'bomb.cb7')))
    expect(readFileSync(join(dir, 'bomb.cb7')).length).toBeLessThan(1 << 20)
    expect(() => { for (const e of arc.entries()) e.read() }).toThrow(/limit is 256 MB|over 256 MB/)
    arc.close()
  })
})
