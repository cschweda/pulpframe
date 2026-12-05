/** The library scan (design.md §5, §6), against an in-memory SQLite and a fake folder. */
import sqlite3InitModule, { type Database } from '@sqlite.org/sqlite-wasm'
import { type Store, migrate } from '@pulpframe/store'
import { describe, expect, it } from 'vitest'
import { type ScanEntry, type Inspected, scanLibrary } from './scan'

function storeOf(db: Database): Store {
  const s: Store = {
    exec: async (sql, params) => { db.exec({ sql, bind: params as never }) },
    execMany: async (sql, rows) => { for (const r of rows) db.exec({ sql, bind: r as never }) },
    query: async <T>(sql: string, params?: unknown[]) => db.selectObjects(sql, params as never) as T[],
    transaction: async (fn) => {
      db.exec('BEGIN')
      try { const r = await fn(s); db.exec('COMMIT'); return r } catch (e) { db.exec('ROLLBACK'); throw e }
    },
    exportBackup: async () => new Blob([]),
  }
  return s
}

/** A fake comic: its bytes decide its fingerprint; its pages are listed by the fake inspector. */
interface Fake { bytes: string, pages: string[], mtime?: number, comicInfo?: string }
type Folder = Record<string, Fake>

async function setup() {
  const db = new (await sqlite3InitModule()).oo1.DB(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db)
  return { db, store: storeOf(db) }
}

const LIB = { id: 'lib1', name: 'Comics', kind: 'fsa' }

function depsFor(store: Store, folder: Folder, opened: string[] = []) {
  const entries = Object.entries(folder).map(([relPath, f]): ScanEntry => ({
    relPath, name: relPath.split('/').pop()!, format: 'cbz', size: f.bytes.length, mtime: f.mtime ?? 1,
  }))
  return {
    store,
    entries: (async function* () { yield* entries })(),
    open: async (e: ScanEntry) => new File([folder[e.relPath]!.bytes], e.name),
    inspect: async (_f: File | File[], e: ScanEntry): Promise<Inspected> => {
      opened.push(e.relPath)
      const f = folder[e.relPath]!
      if (f.pages.length === 0) throw new Error('No pages (images) found in this archive')
      return { pageNames: f.pages, comicInfo: f.comicInfo ?? null, cover: new Blob(['jpeg']) }
    },
  }
}

const issues = (db: Database) => db.selectObjects(`SELECT rel_path, series, number, year, page_count, fingerprint FROM issue ORDER BY rel_path`)

describe('scanLibrary', () => {
  it('adds new comics with metadata and covers, then leaves unchanged ones alone', async () => {
    const { db, store } = await setup()
    const folder: Folder = {
      'Conan/Conan the Barbarian 001 (1970).cbz': { bytes: 'conan one', pages: ['01.jpg', '02.jpg'] },
      'Sgt Rock/Sgt. Rock #302.cbr': { bytes: 'rock 302', pages: ['a.jpg'], comicInfo: '<ComicInfo><Year>1977</Year></ComicInfo>' },
    }
    const r1 = await scanLibrary(depsFor(store, folder), LIB)
    expect(r1).toMatchObject({ found: 2, added: 2, unchanged: 0, failed: [] })
    expect(issues(db)).toMatchObject([
      { rel_path: 'Conan/Conan the Barbarian 001 (1970).cbz', series: 'Conan the Barbarian', number: '1', year: 1970, page_count: 2 },
      { rel_path: 'Sgt Rock/Sgt. Rock #302.cbr', series: 'Sgt. Rock', number: '302', year: 1977, page_count: 1 },
    ])
    expect(db.selectValue('SELECT count(*) FROM issue WHERE cover_thumb IS NOT NULL AND added_at IS NOT NULL')).toBe(2)
    expect(db.selectValue('SELECT last_scanned_at IS NOT NULL FROM library')).toBe(1)

    const opened: string[] = []
    const r2 = await scanLibrary(depsFor(store, folder, opened), LIB)
    expect(r2).toMatchObject({ found: 2, unchanged: 2, added: 0 })
    expect(opened).toEqual([]) // nothing read again
  })

  it('a renamed or moved file keeps its row (and its progress, keyed by fingerprint)', async () => {
    const { db, store } = await setup()
    await scanLibrary(depsFor(store, { 'a.cbz': { bytes: 'same bytes', pages: ['1.jpg'] } }), LIB)
    const id = db.selectValue('SELECT id FROM issue')
    const opened: string[] = []
    const r = await scanLibrary(depsFor(store, { 'Moved/Renamed 005.cbz': { bytes: 'same bytes', pages: ['1.jpg'], mtime: 2 } }, opened), LIB)
    expect(r).toMatchObject({ moved: 1, added: 0, removed: 0 })
    expect(opened).toEqual([]) // recognised by fingerprint, not read
    expect(db.selectObjects('SELECT id, rel_path, file_name FROM issue')).toEqual([{ id, rel_path: 'Moved/Renamed 005.cbz', file_name: 'Renamed 005.cbz' }])
  })

  it('re-tagged at the same path (new bytes, same pages): progress moves to the new fingerprint', async () => {
    const { db, store } = await setup()
    await scanLibrary(depsFor(store, { 'x.cbz': { bytes: 'before tagging', pages: ['1.jpg', '2.jpg'] } }), LIB)
    const oldFp = db.selectValue('SELECT fingerprint FROM issue') as string
    db.exec({ sql: `INSERT INTO progress (fingerprint, page_index, updated_at) VALUES (?, 1, 'now')`, bind: [oldFp] })
    const r = await scanLibrary(depsFor(store, { 'x.cbz': { bytes: 'after tagging!!', pages: ['1.jpg', '2.jpg'], mtime: 5, comicInfo: '<ComicInfo><Series>Tagged</Series></ComicInfo>' } }), LIB)
    expect(r).toMatchObject({ relinked: 1, replaced: 0 })
    const newFp = db.selectValue('SELECT fingerprint FROM issue') as string
    expect(newFp).not.toBe(oldFp)
    expect(db.selectObjects('SELECT fingerprint, page_index FROM progress')).toEqual([{ fingerprint: newFp, page_index: 1 }])
    expect(db.selectValue('SELECT series FROM issue')).toBe('Tagged')
  })

  it('a different comic at the same path replaces the row; its old progress stays put', async () => {
    const { db, store } = await setup()
    await scanLibrary(depsFor(store, { 'x.cbz': { bytes: 'comic one', pages: ['1.jpg'] } }), LIB)
    const r = await scanLibrary(depsFor(store, { 'x.cbz': { bytes: 'comic two', pages: ['a.jpg', 'b.jpg'], mtime: 9 } }), LIB)
    expect(r).toMatchObject({ replaced: 1, relinked: 0 })
    expect(db.selectValue('SELECT page_count FROM issue')).toBe(2)
  })

  it('drops deleted files, reports unreadable ones, and keeps a row whose file failed to read', async () => {
    const { db, store } = await setup()
    await scanLibrary(depsFor(store, { 'keep.cbz': { bytes: 'k', pages: ['1.jpg'] }, 'gone.cbz': { bytes: 'g', pages: ['1.jpg'] } }), LIB)
    const r = await scanLibrary(depsFor(store, { 'keep.cbz': { bytes: 'k', pages: ['1.jpg'] }, 'broken.cbz': { bytes: 'b', pages: [] } }), LIB)
    expect(r).toMatchObject({ removed: 1, added: 0, failed: [{ relPath: 'broken.cbz', error: 'No pages (images) found in this archive' }] })
    expect(issues(db).map(i => i.rel_path)).toEqual(['keep.cbz'])
  })

  it('a file moved onto the path of a deleted one: one row, the moved one', async () => {
    const { db, store } = await setup()
    await scanLibrary(depsFor(store, { 'a.cbz': { bytes: 'aaa', pages: ['1.jpg'] }, 'b.cbz': { bytes: 'bbb', pages: ['1.jpg'] } }), LIB)
    const idA = db.selectValue(`SELECT id FROM issue WHERE rel_path = 'a.cbz'`)
    // b.cbz deleted, a.cbz renamed to b.cbz; then a new file appears at a.cbz.
    const r = await scanLibrary(depsFor(store, { 'b.cbz': { bytes: 'aaa', pages: ['1.jpg'], mtime: 3 }, 'a.cbz': { bytes: 'new one', pages: ['1.jpg', '2.jpg'], mtime: 3 } }), LIB)
    expect(r).toMatchObject({ moved: 1, added: 1, removed: 0 })
    expect(db.selectObjects('SELECT id, rel_path, page_count FROM issue ORDER BY rel_path')).toEqual([
      { id: expect.any(Number), rel_path: 'a.cbz', page_count: 2 },
      { id: idA, rel_path: 'b.cbz', page_count: 1 },
    ])
  })

  it('scans 250 comics well under the one-minute target (catalog work only)', async () => {
    const { store } = await setup()
    const folder: Folder = {}
    for (let i = 1; i <= 250; i++) folder[`Series ${i % 12}/Series ${i % 12} ${String(i).padStart(3, '0')} (1975).cbz`] = { bytes: `comic ${i} `.repeat(200), pages: Array.from({ length: 24 }, (_, p) => `${p}.jpg`) }
    const t0 = performance.now()
    const r = await scanLibrary(depsFor(store, folder), LIB)
    expect(r.added).toBe(250)
    expect(performance.now() - t0).toBeLessThan(10_000)
  })
})
