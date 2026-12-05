/** Panel maps: saving, edited beats detected, lookup by page name (design.md §5, §7). */
import sqlite3InitModule, { type Database } from '@sqlite.org/sqlite-wasm'
import { describe, expect, it } from 'vitest'
import { migrate } from './migrations'
import { deletePanelMap, exportPanelMaps, importPanelMaps, listPanelMaps, loadPanelMap, savePanelMap } from './panel-maps'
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

  it('keeps the detector flags, and reads older rows without them', async () => {
    const s = await fresh()
    await savePanelMap(s, { fingerprint: FP, pageIndex: 0, pageName: 'a.jpg', wholePage: false, panels: [A], source: 'auto', uncertain: true, byBalloons: true })
    expect(await loadPanelMap(s, FP, 0, 'a.jpg')).toMatchObject({ uncertain: true, byBalloons: true })
    await s.exec(`UPDATE panel_map SET panels_json = ? WHERE page_index = 0`, [JSON.stringify({ version: 1, wholePage: false, panels: [A] })])
    expect(await loadPanelMap(s, FP, 0, 'a.jpg')).toMatchObject({ uncertain: false, byBalloons: false, views: [A] })
  })

  it('exports maps as JSON and imports them: edits win, existing edits only when asked', async () => {
    const src = await fresh()
    await savePanelMap(src, { fingerprint: FP, pageIndex: 0, pageName: 'a.jpg', wholePage: false, panels: [A, B], source: 'edited' })
    await savePanelMap(src, { fingerprint: FP, pageIndex: 1, pageName: 'b.jpg', wholePage: true, panels: [], source: 'edited' })
    await savePanelMap(src, { fingerprint: FP, pageIndex: 2, pageName: 'c.jpg', wholePage: false, panels: [A], source: 'auto', detectorVersion: 'v1' })
    await savePanelMap(src, { fingerprint: 'other', pageIndex: 0, pageName: 'x.jpg', wholePage: false, panels: [B], source: 'edited' })
    expect(await listPanelMaps(src, FP)).toHaveLength(3)
    const json = await exportPanelMaps(src, FP)
    const parsed = JSON.parse(json)
    expect(parsed).toMatchObject({ format: 'pulpframe-panel-maps', version: 1 })
    expect(parsed.maps).toHaveLength(3)
    expect(JSON.parse(await exportPanelMaps(src)).maps).toHaveLength(4)

    const dst = await fresh()
    // Here already: a detected map for page 0 (an edit replaces it), an edit for page 1 (kept unless asked).
    await savePanelMap(dst, { fingerprint: FP, pageIndex: 0, pageName: 'a.jpg', wholePage: false, panels: [B], source: 'auto' })
    await savePanelMap(dst, { fingerprint: FP, pageIndex: 1, pageName: 'b.jpg', wholePage: false, panels: [B], source: 'edited' })
    expect(await importPanelMaps(dst, json)).toEqual({ added: 1, replaced: 1, kept: 1 })
    expect((await loadPanelMap(dst, FP, 0, 'a.jpg'))!.panels).toEqual([A, B])
    expect((await loadPanelMap(dst, FP, 1, 'b.jpg'))!.wholePage).toBe(false)
    expect((await loadPanelMap(dst, FP, 2, 'c.jpg'))!.source).toBe('auto')
    expect(await importPanelMaps(dst, json, { replaceEdited: true })).toEqual({ added: 0, replaced: 2, kept: 1 })
    expect((await loadPanelMap(dst, FP, 1, 'b.jpg'))!.wholePage).toBe(true)
  })

  it('refuses a file that is not panel maps', async () => {
    const s = await fresh()
    await expect(importPanelMaps(s, '{"hello":1}')).rejects.toThrow(/isn't a PulpFrame panel-map file/)
    await expect(importPanelMaps(s, 'not json')).rejects.toThrow(/isn't a PulpFrame panel-map file/)
  })
})
