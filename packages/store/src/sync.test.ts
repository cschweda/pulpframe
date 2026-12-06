/** Phase 5 step 4: sync codes, sealing, and two computers syncing through the real service. */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sqlite3InitModule, { type Database } from '@sqlite.org/sqlite-wasm'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error plain JavaScript, no types
import { createSyncServer } from '../../../apps/sync/sync-server.mjs'
import { migrate } from './migrations'
import type { Store } from './store'
import { deleteSynced, makeSyncCode, normalizeSyncCode, parseSyncCode, seal, syncKeys, syncOnce, unseal } from './sync'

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
  s.exec(`INSERT INTO progress (fingerprint, page_index, finished, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (fingerprint) DO UPDATE SET page_index = excluded.page_index, finished = excluded.finished, updated_at = excluded.updated_at`, [fp, page, finished, when])
const page = async (s: Store, fp: string) => (await s.query<{ page_index: number, finished: number }>(`SELECT page_index, finished FROM progress WHERE fingerprint = ?`, [fp]))[0]

const cleanup: (() => void)[] = []
afterEach(() => { for (const f of cleanup.splice(0)) f() })
async function service() {
  const data = mkdtempSync(join(tmpdir(), 'pf-sync-'))
  const svc = await createSyncServer({ data })
  await new Promise<void>(r => svc.server.listen(0, '127.0.0.1', r))
  cleanup.push(() => { svc.server.close(); rmSync(data, { recursive: true, force: true }) })
  return { base: `http://127.0.0.1:${(svc.server.address() as AddressInfo).port}/sync/v1/`, data }
}

describe('sync codes', () => {
  it('are 32 characters in groups of four, and survive retyping', () => {
    const code = makeSyncCode()
    expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/)
    expect(normalizeSyncCode(code.toLowerCase().replace(/-/g, ' '))).toBe(code)
    expect(normalizeSyncCode(code.replace(/0/g, 'O').replace(/1/g, 'l'))).toBe(code)
    expect(parseSyncCode(code)).toHaveLength(20)
    expect(() => parseSyncCode('ABCD-EFGH')).toThrow(/32 letters/)
    expect(() => parseSyncCode('U'.repeat(32))).toThrow(/can’t be in a sync code/)
  })

  it('give a stable anonymous ID and a key; sealed data opens only with the same code', async () => {
    const code = makeSyncCode()
    const a = await syncKeys(code)
    expect(a.id).toMatch(/^[0-9a-f]{64}$/)
    expect((await syncKeys(code.toLowerCase())).id).toBe(a.id)
    const sealed = await seal('{"hello":"there"}', a)
    expect(new TextDecoder().decode(sealed)).not.toContain('hello')
    expect(await unseal(sealed, a)).toBe('{"hello":"there"}')
    await expect(unseal(sealed, await syncKeys(makeSyncCode()))).rejects.toThrow(/can’t be opened with this sync code/)
    // The ID is bound in: the same bytes filed under another ID don't open.
    await expect(unseal(sealed, { ...a, id: 'f'.repeat(64) })).rejects.toThrow(/can’t be opened/)
  })
})

describe('syncing two computers', () => {
  it('moves progress both ways, newest wins, finished stays, and the service sees only ciphertext', async () => {
    const { base, data } = await service()
    const code = makeSyncCode()
    const desktop = await fresh()
    const laptop = await fresh()
    await at(desktop, 'fp-a', 10, 0, '2026-12-05T10:00:00.000Z')
    await at(desktop, 'fp-done', 22, 1, '2026-12-01T10:00:00.000Z')

    // First computer: nothing stored yet, so it saves.
    expect(await syncOnce(desktop, code, base)).toMatchObject({ existed: false, pushed: true })

    // Second computer: picks it up, adds its own, saves the merge.
    await at(laptop, 'fp-b', 3, 0, '2026-12-05T11:00:00.000Z')
    await at(laptop, 'fp-done', 4, 0, '2026-12-06T09:00:00.000Z') // started again, newer, not finished
    expect(await syncOnce(laptop, code, base)).toMatchObject({ existed: true, pushed: true })
    expect(await page(laptop, 'fp-a')).toMatchObject({ page_index: 10 })
    expect(await page(laptop, 'fp-done')).toMatchObject({ page_index: 4, finished: 1 })

    // Back on the first: gets the laptop's comic.
    await syncOnce(desktop, code, base)
    expect(await page(desktop, 'fp-b')).toMatchObject({ page_index: 3 })

    // Nothing new: no save.
    expect(await syncOnce(desktop, code, base)).toMatchObject({ pushed: false })

    // On disk, the service holds one file, and no fingerprint in it.
    const dir = readdirSync(data).find(d => /^[0-9a-f]{2}$/.test(d))!
    const [file] = readdirSync(join(data, dir))
    expect(file).toBe((await syncKeys(code)).id)
    expect(readFileSync(join(data, dir, file!)).toString('latin1')).not.toMatch(/fp-a|fingerprint|progress/)

    await deleteSynced(code, base)
    expect(await syncOnce(await fresh(), code, base)).toMatchObject({ existed: false })
  })

  it('two computers saving at once: both changes survive', async () => {
    const { base } = await service()
    const code = makeSyncCode()
    const one = await fresh()
    const two = await fresh()
    await syncOnce(one, code, base)
    await at(one, 'fp-one', 7, 0, '2026-12-06T10:00:00.000Z')
    await at(two, 'fp-two', 8, 0, '2026-12-06T10:00:01.000Z')
    await Promise.all([syncOnce(one, code, base), syncOnce(two, code, base)])
    // Whichever lost re-read and merged; one more round brings each up to date.
    await syncOnce(one, code, base)
    await syncOnce(two, code, base)
    for (const s of [one, two]) {
      expect(await page(s, 'fp-one')).toMatchObject({ page_index: 7 })
      expect(await page(s, 'fp-two')).toMatchObject({ page_index: 8 })
    }
  })

  it('says plainly when the service can’t be reached', async () => {
    await expect(syncOnce(await fresh(), makeSyncCode(), 'http://127.0.0.1:9/sync/v1/')).rejects.toThrow(/can’t be reached/)
  })
})
