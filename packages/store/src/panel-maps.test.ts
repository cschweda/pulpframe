/** Panel maps: saving, edited beats detected, lookup by page name (design.md §5, §7). */
import sqlite3InitModule, { type Database } from '@sqlite.org/sqlite-wasm'
import { describe, expect, it } from 'vitest'
import { migrate } from './migrations'
import { deletePanelMap, loadPanelMap, savePanelMap } from './panel-maps'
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

const FP = 'fp1-100-0123456789abcdef0123456789abcdef'
const A = { x: 0.1, y: 0.1, w: 0.4, h: 0.3 }
const B = { x: 0.5, y: 0.1, w: 0.4, h: 0.3 }

describe('panel maps', () => {
  it('saves and loads a page, rounding to 4 decimals', async () => {
    const s = await fresh()
    await savePanelMap(s, { fingerprint: FP, pageIndex: 3, pageName: 'p04.jpg', wholePage: false, panels: [{ ...A, x: 0.123456 }, B], source: 'auto', detectorVersion: 'v1' })
    const m = (await loadPanelMap(s, FP, 3, 'p04.jpg'))!
    expect(m.panels).toEqual([{ ...A, x: 0.1235 }, B])
    expect(m.views).toEqual(m.panels)
    expect(m.source).toBe('auto')
    expect(m.detectorVersion).toBe('v1')
  })

  it('never lets a detected map replace an edited one', async () => {
    const s = await fresh()
    await savePanelMap(s, { fingerprint: FP, pageIndex: 0, pageName: 'a.jpg', wholePage: false, panels: [A], source: 'edited' })
    await savePanelMap(s, { fingerprint: FP, pageIndex: 0, pageName: 'a.jpg', wholePage: false, panels: [A, B], source: 'auto', detectorVersion: 'v2' })
    const m = (await loadPanelMap(s, FP, 0, 'a.jpg'))!
    expect(m.source).toBe('edited')
    expect(m.panels).toHaveLength(1)
    // An edit replaces a detection, and a newer edit replaces an older one.
    await savePanelMap(s, { fingerprint: FP, pageIndex: 0, pageName: 'a.jpg', wholePage: true, panels: [], source: 'edited' })
    expect((await loadPanelMap(s, FP, 0, 'a.jpg'))!.wholePage).toBe(true)
  })

  it('finds a page by name when its index has shifted, and forgets on delete', async () => {
    const s = await fresh()
    await savePanelMap(s, { fingerprint: FP, pageIndex: 5, pageName: 'p06.jpg', wholePage: false, panels: [B], source: 'edited' })
    expect((await loadPanelMap(s, FP, 4, 'p06.jpg'))!.panels).toEqual([B])
    expect(await loadPanelMap(s, FP, 4, 'other.jpg')).toBeNull()
    await deletePanelMap(s, FP, 5)
    expect(await loadPanelMap(s, FP, 5, 'p06.jpg')).toBeNull()
  })
})
