import { describe, expect, it } from 'vitest'
import { type PickedFile, SessionSource } from './session-source'

function memory() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
}

const f = (path: string, size = 10, mtime = 1000): PickedFile =>
  ({ path, file: new File([new Uint8Array(size)], path.split('/').at(-1)!, { lastModified: mtime }) })

const folder = [
  f('comics/Weird Tales 1934.pdf'),
  f('comics/Conan/Conan 001.cbz', 20),
  f('comics/Conan/._Conan 001.cbz'),
  f('comics/Conan/notes.txt'),
  f('comics/Scans/Issue 1/001.jpg', 5, 1),
  f('comics/Scans/Issue 1/002.jpg', 5, 2),
  f('comics/.hidden/x.cbz'),
]

async function all<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = []
  for await (const x of it) out.push(x)
  return out
}

describe('SessionSource', () => {
  it('adds the picked folder and walks it like a folder on disk', async () => {
    const s = new SessionSource(async () => folder, memory())
    const ref = (await s.pickLibrary())!
    expect(ref).toMatchObject({ name: 'comics', kind: 'session' })
    expect(await s.access(ref)).toBe('granted')
    const entries = await all(s.walk(ref))
    expect(entries.map(e => [e.relPath, e.format])).toEqual([
      ['Weird Tales 1934.pdf', 'pdf'],
      ['Conan/Conan 001.cbz', 'cbz'],
      ['Scans/Issue 1', 'images'],
    ])
    expect(entries[2]).toMatchObject({ size: 10, mtime: 2, imageCount: 2 })
    expect((await s.open(ref, 'Conan/Conan 001.cbz')).size).toBe(20)
    expect((await s.openImages(ref, 'Scans/Issue 1')).map(x => x.name).sort()).toEqual(['001.jpg', '002.jpg'])
  })

  it('remembers libraries but needs the folder picked again after a reload', async () => {
    const storage = memory()
    const ref = (await new SessionSource(async () => folder, storage).pickLibrary())!
    let picks = 0
    const later = new SessionSource(async () => { picks++; return folder }, storage)
    expect(await later.list()).toEqual([ref])
    expect(await later.access(ref)).toBe('prompt')
    await expect(later.open(ref, 'Weird Tales 1934.pdf')).rejects.toThrow('Pick the folder')
    expect(await later.reconnect([ref, { ...ref, id: 'other' }])).toEqual([ref.id])
    expect(picks).toBe(1)
    expect(await later.access(ref)).toBe('granted')
  })

  it('picking a folder with the same name reconnects the waiting library', async () => {
    const storage = memory()
    const ref = (await new SessionSource(async () => folder, storage).pickLibrary())!
    const later = new SessionSource(async () => folder, storage)
    expect(await later.pickLibrary()).toEqual(ref)
    expect(await later.list()).toHaveLength(1)
    // Once connected, the same name again is a second library.
    expect((await later.pickLibrary())!.id).not.toBe(ref.id)
  })

  it('cancelling adds nothing; rename and remove', async () => {
    const storage = memory()
    expect(await new SessionSource(async () => null, storage).pickLibrary()).toBeNull()
    const s = new SessionSource(async () => folder, storage)
    const ref = (await s.pickLibrary('My comics'))!
    expect(ref.name).toBe('My comics')
    expect((await s.rename(ref, 'Pulps')).name).toBe('Pulps')
    await s.remove(ref)
    expect(await s.list()).toEqual([])
  })
})
