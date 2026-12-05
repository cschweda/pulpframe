import { createHash } from 'node:crypto'
import { existsSync, openAsBlob, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ZipArchive } from './zip-archive'
import { browse, findCollection, isComicFileName, pagesInFolder } from './collection'

const zip = [
  { path: 'Conan/Savage Sword 066.cbz', size: 50 },
  { path: 'Conan/Savage Sword 067.cbr', size: 40 },
  { path: 'Conan/Annuals/Annual 01.cb7', size: 30 },
  { path: 'Pulps/Weird Tales/v24n03.pdf', size: 20 },
  { path: 'Pulps/Weird Tales/v26n02.zip', size: 10 },
  { path: 'Loose/Sgt Rock 02/02.jpg', size: 2 },
  { path: 'Loose/Sgt Rock 02/01.jpg', size: 3 },
  { path: 'Loose/poster.jpg', size: 9 },
  { path: 'readme.txt', size: 1 },
  { path: '__MACOSX/Conan/._Savage Sword 066.cbz', size: 1 },
  { path: '.hidden/old.cbz', size: 1 },
]

describe('collections (ZIPs of comics)', () => {
  it('recognises comic files by name, ignoring macOS and hidden debris', () => {
    expect(isComicFileName('a/b.CBZ')).toBe(true)
    expect(isComicFileName('a/b.pdf')).toBe(true)
    expect(isComicFileName('__MACOSX/._b.cbz')).toBe(false)
    expect(isComicFileName('page.jpg')).toBe(false)
  })

  it('is null for an ordinary comic: images only', () => {
    expect(findCollection([{ path: '01.jpg', size: 1 }, { path: '02.jpg', size: 1 }, { path: 'ComicInfo.xml', size: 1 }])).toBeNull()
  })

  it('lists comic files and folders of images, in natural order', () => {
    const items = findCollection(zip)!
    expect(items.map(i => [i.kind, i.path])).toEqual([
      ['file', 'Conan/Savage Sword 066.cbz'],
      ['file', 'Conan/Savage Sword 067.cbr'],
      ['file', 'Conan/Annuals/Annual 01.cb7'],
      ['images', 'Loose/Sgt Rock 02'],
      ['file', 'Pulps/Weird Tales/v24n03.pdf'],
      ['file', 'Pulps/Weird Tales/v26n02.zip'],
    ])
    const rock = items[3]!
    expect(rock).toMatchObject({ name: 'Sgt Rock 02', folder: 'Loose', pages: 2, size: 5 })
  })

  it('browses one folder at a time', () => {
    const items = findCollection(zip)!
    expect(browse(items, '')).toEqual({
      folders: [{ path: 'Conan', name: 'Conan', count: 3 }, { path: 'Loose', name: 'Loose', count: 1 }, { path: 'Pulps', name: 'Pulps', count: 2 }],
      items: [],
    })
    const conan = browse(items, 'Conan')
    expect(conan.folders).toEqual([{ path: 'Conan/Annuals', name: 'Annuals', count: 1 }])
    expect(conan.items.map(i => i.name)).toEqual(['Savage Sword 066.cbz', 'Savage Sword 067.cbr'])
    expect(browse(items, 'Loose').items.map(i => i.name)).toEqual(['Sgt Rock 02'])
  })

  it('searches every comic by words in its path', () => {
    const items = findCollection(zip)!
    expect(browse(items, 'Conan', 'weird 26').items.map(i => i.path)).toEqual(['Pulps/Weird Tales/v26n02.zip'])
    expect(browse(items, '', 'SAVAGE').items).toHaveLength(2)
  })

  it('gives the pages directly inside a folder', () => {
    expect(pagesInFolder(zip, 'Loose/Sgt Rock 02').map(e => e.path)).toEqual(['Loose/Sgt Rock 02/01.jpg', 'Loose/Sgt Rock 02/02.jpg'])
  })
})

const comics = join(import.meta.dirname, '../../../fixtures/comics')
const collection = join(comics, 'collection/Collection test.zip')
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

describe.skipIf(!existsSync(collection))('reading comics out of a collection ZIP', () => {
  it('lists the test collection', async () => {
    const zip = new ZipArchive(await openAsBlob(collection))
    const items = findCollection(await zip.list())!
    expect(items.map(i => `${i.kind} ${i.path}`)).toEqual([
      'images Pepper and Carrot 01',
      'file Hillman/Pirates Comics 001 (Hillman, 1950).cbz',
      'file Hillman/Pirates Comics 002 (Hillman, 1950).cbr',
      'file More/Inner collection.zip',
      'file Superworld/Mixed pages.pdf',
    ])
  })

  it('reads a stored comic in place, byte for byte, without copying it', async () => {
    const zip = new ZipArchive(await openAsBlob(collection))
    await zip.list()
    const slice = await zip.slice('Hillman/Pirates Comics 001 (Hillman, 1950).cbz')
    expect(slice).not.toBeNull()
    const want = readFileSync(join(comics, 'Pirates Comics 001 (Hillman, 1950).cbz'))
    expect(sha(new Uint8Array(await slice!.arrayBuffer()))).toBe(sha(want))
    expect(await zip.slice('Hillman/Pirates Comics 002 (Hillman, 1950).cbr')).toBeNull() // compressed
  })

  it('unpacks a compressed comic, byte for byte, and refuses one over the limit', async () => {
    const zip = new ZipArchive(await openAsBlob(collection))
    await zip.list()
    const path = 'Hillman/Pirates Comics 002 (Hillman, 1950).cbr'
    const parts: Uint8Array[] = []
    const n = await zip.extract(path, new WritableStream({ write(c) { parts.push(c) } }), 1 << 30)
    const got = new Uint8Array(await new Blob(parts as Uint8Array<ArrayBuffer>[]).arrayBuffer())
    const want = readFileSync(join(comics, 'Pirates Comics 002 (Hillman, 1950).cbr'))
    expect(n).toBe(want.length)
    expect(sha(got)).toBe(sha(want))
    await expect(zip.extract(path, new WritableStream(), 1 << 20)).rejects.toThrow(/the limit is 1 MB/)
  })
})
