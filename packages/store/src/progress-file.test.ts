/** Phase 5 step 3: the progress file merges, newest wins, and refuses what it shouldn't take. */
import sqlite3InitModule, { type Database } from '@sqlite.org/sqlite-wasm'
import { describe, expect, it } from 'vitest'
import { migrate } from './migrations'
import { exportProgress, mergeProgress, parseProgressFile } from './progress-file'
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
  migrate(db)
  return storeOf(db)
}
const at = (s: Store, fp: string, page: number, finished: 0 | 1, when: string) =>
  s.exec(`INSERT INTO progress (fingerprint, page_index, finished, updated_at) VALUES (?, ?, ?, ?)`, [fp, page, finished, when])
const row = async (s: Store, fp: string) => (await s.query<{ page_index: number, finished: number, updated_at: string }>(`SELECT page_index, finished, updated_at FROM progress WHERE fingerprint = ?`, [fp]))[0]
const NOW = new Date('2026-12-06T12:00:00.000Z')

describe('progress file', () => {
  it('round-trips, and merging into another computer takes the newer entry for each comic', async () => {
    const laptop = await fresh()
    await at(laptop, 'fp1-a', 20, 0, '2026-12-05T10:00:00.000Z') // read further on the laptop, later
    await at(laptop, 'fp1-b', 3, 0, '2026-12-01T10:00:00.000Z') // older here
    await at(laptop, 'fp1-c', 9, 1, '2026-11-01T10:00:00.000Z') // finished here, long ago
    await at(laptop, 'fp1-new', 5, 0, '2026-12-02T10:00:00.000Z') // only here
    await laptop.exec(`INSERT INTO comic_pref (fingerprint, rtl, updated_at) VALUES ('fp1-m', 1, '2026-12-02T10:00:00.000Z')`)
    const text = JSON.stringify(await exportProgress(laptop, NOW))

    const desktop = await fresh()
    await at(desktop, 'fp1-a', 4, 0, '2026-12-04T10:00:00.000Z')
    await at(desktop, 'fp1-b', 12, 0, '2026-12-03T10:00:00.000Z')
    await at(desktop, 'fp1-c', 2, 0, '2026-12-03T10:00:00.000Z')
    const r = await mergeProgress(desktop, parseProgressFile(text, NOW))
    expect(r).toEqual({ updated: 4, unchanged: 1, skipped: 0 })
    expect(await row(desktop, 'fp1-a')).toMatchObject({ page_index: 20, finished: 0 }) // newer wins
    expect(await row(desktop, 'fp1-b')).toMatchObject({ page_index: 12 }) // desktop's newer place kept
    expect(await row(desktop, 'fp1-c')).toMatchObject({ page_index: 2, finished: 1 }) // finished is never undone
    expect(await row(desktop, 'fp1-new')).toMatchObject({ page_index: 5 })
    expect((await desktop.query(`SELECT rtl FROM comic_pref WHERE fingerprint = 'fp1-m'`))[0]).toEqual({ rtl: 1 })

    // Loading it again changes nothing.
    expect(await mergeProgress(desktop, parseProgressFile(text, NOW))).toMatchObject({ updated: 0 })
  })

  it('refuses what isn’t a progress file', () => {
    expect(() => parseProgressFile('nope', NOW)).toThrow(/not JSON/)
    expect(() => parseProgressFile('{"pulpframe":"backup"}', NOW)).toThrow(/isn’t a PulpFrame progress file/)
    expect(() => parseProgressFile('{"pulpframe":"progress","version":2}', NOW)).toThrow(/newer PulpFrame/)
    expect(() => parseProgressFile(' '.repeat((32 << 20) + 1), NOW)).toThrow(/too big/)
  })

  it('drops entries that don’t make sense, including dates in the future', () => {
    const f = parseProgressFile(JSON.stringify({
      pulpframe: 'progress',
      version: 1,
      progress: [
        { fingerprint: 'fp1-ok', page: 3, finished: false, updatedAt: '2026-12-01T00:00:00.000Z' },
        { fingerprint: 'fp1-future', page: 3, finished: false, updatedAt: '2999-01-01T00:00:00.000Z' },
        { fingerprint: 'fp1 bad; DROP TABLE progress', page: 3, finished: false, updatedAt: '2026-12-01T00:00:00.000Z' },
        { fingerprint: 'fp1-neg', page: -1, finished: false, updatedAt: '2026-12-01T00:00:00.000Z' },
        { fingerprint: 'fp1-str', page: '3', finished: false, updatedAt: '2026-12-01T00:00:00.000Z' },
        { fingerprint: 'fp1-date', page: 3, finished: false, updatedAt: 'yesterday' },
        null,
      ],
      directions: [{ fingerprint: 'fp1-d', rtl: 'yes', updatedAt: '2026-12-01T00:00:00.000Z' }],
    }), NOW)
    expect(f.progress.map(p => p.fingerprint)).toEqual(['fp1-ok'])
    expect(f.directions).toEqual([])
    expect(f.skipped).toBe(7)
  })
})
