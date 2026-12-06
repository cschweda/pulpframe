import { describe, expect, it } from 'vitest'
import { HttpSource, type HttpManifest, checkManifest } from './http-source'

const manifest: HttpManifest = {
  name: 'PulpFrame demo',
  credits: ['Pepper&Carrot by David Revoy, CC-BY 4.0'],
  comics: [
    { path: 'Pirates/Pirates Comics 001.cbz', size: 3, mtime: 1000 },
    { path: 'Pepper & Carrot 01.cbz', size: 4, mtime: 2000 },
    { path: 'readme.txt', size: 1, mtime: 0 },
  ],
}

function setup() {
  const store = new Map<string, string>()
  const kv = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } }
  const fetched: string[] = []
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = String(input)
    fetched.push(url)
    if (url.endsWith('manifest.json')) return new Response(JSON.stringify(manifest))
    if (url.startsWith('https://demo.test/')) return new Response(new Uint8Array([1, 2, 3]))
    return new Response('', { status: 404 })
  }) as typeof fetch
  return { source: new HttpSource('https://demo.test/', kv, fetcher), fetched, kv }
}

describe('HttpSource', () => {
  it('adds the demo once, named from its manifest, and remembers it', async () => {
    const { source, kv } = setup()
    const ref = (await source.pickLibrary())!
    expect(ref).toMatchObject({ name: 'PulpFrame demo', kind: 'http' })
    expect(await source.pickLibrary()).toEqual(ref)
    const again = new HttpSource('https://demo.test/', kv, async () => new Response('{}'))
    expect(await again.list()).toEqual([ref])
    expect(await source.access()).toBe('granted')
  })

  it('walks the manifest (comics only) and downloads files with encoded paths', async () => {
    const { source, fetched } = setup()
    const ref = (await source.pickLibrary())!
    const entries = []
    for await (const e of source.walk(ref)) entries.push(e)
    expect(entries).toEqual([
      { relPath: 'Pirates/Pirates Comics 001.cbz', name: 'Pirates Comics 001.cbz', format: 'cbz', size: 3, mtime: 1000 },
      { relPath: 'Pepper & Carrot 01.cbz', name: 'Pepper & Carrot 01.cbz', format: 'cbz', size: 4, mtime: 2000 },
    ])
    const f = await source.open(ref, 'Pepper & Carrot 01.cbz')
    expect(f.name).toBe('Pepper & Carrot 01.cbz')
    expect(f.lastModified).toBe(2000)
    expect(f.size).toBe(3)
    expect(fetched.at(-1)).toBe('https://demo.test/Pepper%20%26%20Carrot%2001.cbz')
    expect(await source.credits(ref)).toEqual(manifest.credits)
  })

  it('renames and removes', async () => {
    const { source } = setup()
    const ref = (await source.pickLibrary())!
    expect((await source.rename(ref, 'Demo')).name).toBe('Demo')
    await source.remove(ref)
    expect(await source.list()).toEqual([])
  })

  it('reports a missing library', async () => {
    const { kv } = setup()
    const source = new HttpSource('https://nowhere.test/', kv, async () => new Response('', { status: 404 }))
    await expect(source.pickLibrary()).rejects.toThrow(/No library at https:\/\/nowhere.test\/ \(404\)/)
  })
})

describe('checkManifest (red/blue audit D5)', () => {
  it('drops paths that leave the library, and entries of the wrong type', () => {
    const m = checkManifest({
      name: 1,
      comics: [
        { path: 'ok/Good 001.cbz', size: 10, mtime: 1 },
        { path: '../../../api/secret.cbz', size: 1, mtime: 1 },
        { path: 'a/../../../../etc.cbz', size: 1, mtime: 1 },
        { path: '//evil.example/a.cbz', size: 1, mtime: 1 },
        { path: 'a\\..\\b.cbz', size: 1, mtime: 1 },
        { path: 5, size: 1, mtime: 1 },
        { path: 'x.cbz', size: '1', mtime: 1 },
        { path: 'y.cbz', size: 1, mtime: Number.NaN },
        null,
      ],
      credits: ['CC0', 7],
    })
    expect(m.name).toBe('Library')
    expect(m.comics.map(c => c.path)).toEqual(['ok/Good 001.cbz'])
    expect(m.credits).toEqual(['CC0'])
  })

  it('refuses a manifest with no comics list', () => {
    expect(() => checkManifest({ comics: 'nope' })).toThrow(/no comics list/)
  })
})
