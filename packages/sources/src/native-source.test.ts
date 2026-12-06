import { describe, expect, it } from 'vitest'
import { NativeSource, type NativeApi } from './native-source'
import type { FileEntry } from './library-source'

function fakeApi(): NativeApi & { calls: Array<[string, unknown]> } {
  const calls: Array<[string, unknown]> = []
  return {
    calls,
    fileBase: 'pulpfile://localhost/',
    channel: <T>(fn: (m: T) => void) => ({ fn }),
    async invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
      calls.push([cmd, args])
      switch (cmd) {
        case 'libraries_list': return [{ id: 'n1', name: 'Comics', path: '/c', addedAt: 'x', present: true }, { id: 'n2', name: 'USB', path: '/u', addedAt: 'y', present: false }] as T
        case 'library_walk': {
          const send = (args!.onDir as { fn: (m: unknown) => void }).fn
          // Replies before the last messages arrive, as Tauri may.
          setTimeout(() => {
            send({ dir: '', files: [{ path: 'a.cbz', size: 10, mtime: 1 }, { path: 'notes.txt', size: 1, mtime: 1 }], done: false })
            send({ dir: 'Folder', files: [{ path: 'Folder/1.jpg', size: 5, mtime: 2 }, { path: 'Folder/2.jpg', size: 6, mtime: 3 }], done: false })
            send({ dir: '', files: [], done: true })
          }, 5)
          return null as T
        }
        case 'file_stat': return { size: 1234, mtime: 99 } as T
        case 'dir_list': return [{ path: 'Folder/2.jpg', size: 6, mtime: 3 }, { path: 'Folder/ComicInfo.xml', size: 2, mtime: 3 }, { path: 'Folder/x.txt', size: 1, mtime: 3 }] as T
        default: return null as T
      }
    },
  }
}

describe('NativeSource', () => {
  const ref = { id: 'n1', name: 'Comics', kind: 'native' as const, addedAt: 'x' }

  it('lists libraries, and a missing folder is denied', async () => {
    const s = new NativeSource(fakeApi())
    expect((await s.list()).map(r => r.kind)).toEqual(['native', 'native'])
    expect(await s.access(ref)).toBe('granted')
    expect(await s.access({ ...ref, id: 'n2' })).toBe('denied')
    expect(await s.reconnect([ref, { ...ref, id: 'n2' }])).toEqual(['n1'])
  })

  it('walks folder by folder until the done message', async () => {
    const s = new NativeSource(fakeApi())
    const out: FileEntry[] = []
    for await (const e of s.walk(ref)) out.push(e)
    expect(out.map(e => [e.relPath, e.format])).toEqual([['a.cbz', 'cbz'], ['Folder', 'images']])
    expect(out[1]).toMatchObject({ size: 11, mtime: 3, imageCount: 2 })
  })

  it('opens files as lazy ranges with safe URLs', async () => {
    const s = new NativeSource(fakeApi())
    const f = await s.open(ref, 'Sub dir/Issue #1?.cbz')
    expect(f.url).toBe('pulpfile://localhost/n1/Sub%20dir/Issue%20%231%3F.cbz')
    expect([f.name, f.size, f.lastModified]).toEqual(['Issue #1?.cbz', 1234, 99])
    const imgs = await s.openImages(ref, 'Folder')
    expect(imgs.map(i => [i.name, i.type])).toEqual([['2.jpg', 'image/jpeg'], ['ComicInfo.xml', 'text/xml']])
  })
})
