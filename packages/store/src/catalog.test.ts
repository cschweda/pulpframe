/** The §5 re-link, run in SQLite-WASM under Node through a minimal synchronous Store. */
import sqlite3InitModule, { type Database } from '@sqlite.org/sqlite-wasm'
import { describe, expect, it } from 'vitest'
import { relinkFingerprint, resolveFingerprint } from './catalog'
import { migrate } from './migrations'
import type { Store } from './store'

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

async function fresh() {
  const db = new (await sqlite3InitModule()).oo1.DB(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db)
  return { db, store: storeOf(db) }
}

const progress = (s: Store, fp: string, page: number, at: string) =>
  s.exec(`INSERT INTO progress (fingerprint, page_index, updated_at) VALUES (?, ?, ?)`, [fp, page, at])
const panels = (s: Store, fp: string, page: number, source: string, json: string, at: string) =>
  s.exec(`INSERT INTO panel_map (fingerprint, page_index, page_name, panels_json, source, updated_at) VALUES (?, ?, ?, ?, ?, ?)`, [fp, page, `p${page}.jpg`, json, source, at])

describe('relinkFingerprint', () => {
  it('moves progress and panel maps to the new fingerprint and keeps an alias', async () => {
    const { store } = await fresh()
    await progress(store, 'old', 12, '2026-01-01')
    await panels(store, 'old', 0, 'edited', '[1]', '2026-01-01')
    await panels(store, 'old', 1, 'auto', '[2]', '2026-01-01')
    await store.transaction(tx => relinkFingerprint(tx, 'old', 'new', '2026-02-01'))
    expect(await store.query('SELECT fingerprint, page_index FROM progress')).toEqual([{ fingerprint: 'new', page_index: 12 }])
    expect(await store.query('SELECT fingerprint, page_index, source FROM panel_map ORDER BY page_index')).toEqual([
      { fingerprint: 'new', page_index: 0, source: 'edited' },
      { fingerprint: 'new', page_index: 1, source: 'auto' },
    ])
    expect(await resolveFingerprint(store, 'old')).toBe('new')
    expect(await resolveFingerprint(store, 'new')).toBe('new')
  })

  it('newer progress wins; an edited panel map beats a detected one', async () => {
    const { store } = await fresh()
    await progress(store, 'old', 30, '2026-03-01')
    await progress(store, 'new', 2, '2026-02-01') // opened after tagging, before the rescan
    await panels(store, 'old', 0, 'edited', '[\"mine\"]', '2026-01-01')
    await panels(store, 'new', 0, 'auto', '[\"detected\"]', '2026-02-01')
    await panels(store, 'old', 1, 'auto', '[\"old\"]', '2026-01-01')
    await panels(store, 'new', 1, 'edited', '[\"newer edit\"]', '2026-02-01')
    await store.transaction(tx => relinkFingerprint(tx, 'old', 'new'))
    expect(await store.query('SELECT fingerprint, page_index FROM progress')).toEqual([{ fingerprint: 'new', page_index: 30 }])
    expect(await store.query('SELECT page_index, panels_json FROM panel_map ORDER BY page_index')).toEqual([
      { page_index: 0, panels_json: '["mine"]' },
      { page_index: 1, panels_json: '["newer edit"]' },
    ])
  })

  it('tagged twice: both old fingerprints point at the latest', async () => {
    const { store } = await fresh()
    await progress(store, 'a', 5, '2026-01-01')
    await store.transaction(tx => relinkFingerprint(tx, 'a', 'b'))
    await store.transaction(tx => relinkFingerprint(tx, 'b', 'c'))
    expect(await resolveFingerprint(store, 'a')).toBe('c')
    expect(await resolveFingerprint(store, 'b')).toBe('c')
    // And back to an earlier version of the file (tags removed): no alias loop.
    await store.transaction(tx => relinkFingerprint(tx, 'c', 'a'))
    expect(await resolveFingerprint(store, 'a')).toBe('a')
    expect(await resolveFingerprint(store, 'c')).toBe('a')
    expect(await store.query('SELECT fingerprint FROM progress')).toEqual([{ fingerprint: 'a' }])
  })
})
