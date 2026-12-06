/** Phase 5 step 4: sync codes, sealing, and two computers syncing through the real service. */
import { createHash } from 'node:crypto'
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
import { exportProgress, mergeProgress, UNREAD } from './progress-file'
import { deleteSynced, makeSyncCode, MAX_SEALED, normalizeSyncCode, parseSyncCode, seal, syncKeys, syncOnce, unseal } from './sync'

/** A real-format fingerprint for a short test name. */
const F = (name: string) => `fp1-100-${Buffer.from(name).toString('hex').padEnd(32, '0').slice(0, 32)}`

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
  cleanup.push(() => { svc.server.close(); rmSync(data, { recursive: true, force: true }); rmSync(`${data.replace(/[^/]+$/, '')}.${data.split('/').pop()}.key`, { force: true }) })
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
    await at(desktop, F('fp-a'), 10, 0, '2026-12-05T10:00:00.000Z')
    await at(desktop, F('fp-done'), 22, 1, '2026-12-01T10:00:00.000Z')

    // First computer: nothing stored yet, so it saves.
    expect(await syncOnce(desktop, code, base)).toMatchObject({ existed: false, pushed: true })

    // Second computer: picks it up, adds its own, saves the merge.
    await at(laptop, F('fp-b'), 3, 0, '2026-12-05T11:00:00.000Z')
    await at(laptop, F('fp-done'), 4, 0, '2026-12-06T09:00:00.000Z') // started again, newer, not finished
    expect(await syncOnce(laptop, code, base)).toMatchObject({ existed: true, pushed: true })
    expect(await page(laptop, F('fp-a'))).toMatchObject({ page_index: 10 })
    expect(await page(laptop, F('fp-done'))).toMatchObject({ page_index: 4, finished: 1 })

    // Back on the first: gets the laptop's comic.
    await syncOnce(desktop, code, base)
    expect(await page(desktop, F('fp-b'))).toMatchObject({ page_index: 3 })

    // Nothing new: no save.
    expect(await syncOnce(desktop, code, base)).toMatchObject({ pushed: false })

    // On disk, the service holds one file, and no fingerprint in it.
    const dir = readdirSync(data).find(d => /^[0-9a-f]{2}$/.test(d))!
    const [file] = readdirSync(join(data, dir))
    expect(file).toBe((await syncKeys(code)).id)
    expect(readFileSync(join(data, dir, file!)).toString('latin1')).not.toMatch(/fp1-|fingerprint|progress/)

    await deleteSynced(code, base)
    expect(await syncOnce(await fresh(), code, base)).toMatchObject({ existed: false })
  })

  it('two computers saving at once: both changes survive', async () => {
    const { base } = await service()
    const code = makeSyncCode()
    const one = await fresh()
    const two = await fresh()
    await syncOnce(one, code, base)
    await at(one, F('fp-one'), 7, 0, '2026-12-06T10:00:00.000Z')
    await at(two, F('fp-two'), 8, 0, '2026-12-06T10:00:01.000Z')
    await Promise.all([syncOnce(one, code, base), syncOnce(two, code, base)])
    // Whichever lost re-read and merged; one more round brings each up to date.
    await syncOnce(one, code, base)
    await syncOnce(two, code, base)
    for (const s of [one, two]) {
      expect(await page(s, F('fp-one'))).toMatchObject({ page_index: 7 })
      expect(await page(s, F('fp-two'))).toMatchObject({ page_index: 8 })
    }
  })

  it('says plainly when the service can’t be reached', async () => {
    await expect(syncOnce(await fresh(), makeSyncCode(), 'http://127.0.0.1:9/sync/v1/')).rejects.toThrow(/can’t be reached/)
  })
})

describe('red/blue audit 2: the sync client', () => {
  /** A service that serves whatever the test says, recording what it's sent. */
  function fake(handler: (method: string, body?: Uint8Array) => Response | Promise<Response>): typeof fetch {
    return async (_url, init) => handler(init?.method ?? 'GET', init?.body ? new Uint8Array(init.body as ArrayBuffer) : undefined)
  }

  it('stops unpacking a small blob that unpacks to gigabytes (C1)', async () => {
    const keys = await syncKeys(makeSyncCode())
    const bomb = await seal(' '.repeat(40 << 20), keys) // 40 MB of spaces: a few kB sealed
    expect(bomb.length).toBeLessThan(MAX_SEALED)
    await expect(unseal(bomb, keys)).rejects.toThrow(/too big/)
    // And a sealed blob bigger than the service would ever hold isn't opened at all.
    await expect(unseal(new Uint8Array([...new TextEncoder().encode('PFS1'), ...new Uint8Array(MAX_SEALED)]), keys)).rejects.toThrow(/too big/)
  })

  it('takes only real fingerprints, and saves this catalog’s comics alone when everything is too big (C2)', async () => {
    const { base } = await service()
    const code = makeSyncCode()
    const one = await fresh()
    // 200,000 entries for comics this computer doesn't have: more than 4 MB sealed.
    const rows = Array.from({ length: 200_000 }, (_, i) => [`fp1-${i}-${createHash('md5').update(String(i)).digest('hex')}`, 3, 0, '2026-12-01T00:00:00.000Z'])
    await one.execMany(`INSERT INTO progress (fingerprint, page_index, finished, updated_at) VALUES (?, ?, ?, ?)`, rows)
    await one.exec(`INSERT INTO library (id, name, kind, added_at) VALUES ('l', 'L', 'fsa', '2026-12-01T00:00:00.000Z')`)
    await one.exec(`INSERT INTO issue (library_id, rel_path, file_name, size, mtime, format, fingerprint) VALUES ('l', 'a.cbz', 'a.cbz', 1, 1, 'cbz', ?)`, [rows[0]![0]])
    const r = await syncOnce(one, code, base)
    expect(r.pushed).toBe(true)
    expect(r.trimmed).toBe(true)
    // What was saved: the one comic in this catalog.
    const two = await fresh()
    await syncOnce(two, code, base)
    expect(await two.query(`SELECT fingerprint FROM progress`)).toEqual([{ fingerprint: rows[0]![0] }])
    // Junk that isn't a real fingerprint is never taken in.
    await mergeProgress(two, { pulpframe: 'progress', version: 1, exportedAt: '2026-12-04T00:00:00Z', directions: [], progress: [] })
  }, 60_000)

  it('carries “mark as unread” to the other computer, even over finished (C4)', async () => {
    const { base } = await service()
    const code = makeSyncCode()
    const laptop = await fresh()
    const desktop = await fresh()
    await at(laptop, F('x'), 22, 1, '2026-12-01T10:00:00.000Z')
    await syncOnce(laptop, code, base)
    await syncOnce(desktop, code, base)
    expect(await page(desktop, F('x'))).toMatchObject({ finished: 1 })
    // Marked as unread on the laptop, later (as the app does it: a dated row, not a deletion).
    await laptop.exec(`UPDATE progress SET page_index = 0, finished = 0, panel_index = ?, updated_at = '2026-12-02T10:00:00.000Z' WHERE fingerprint = ?`, [UNREAD, F('x')])
    await syncOnce(laptop, code, base)
    await syncOnce(desktop, code, base)
    expect(await page(desktop, F('x'))).toMatchObject({ page_index: 0, finished: 0 })
    // And it stays unread on the laptop after the desktop's next sync.
    await syncOnce(laptop, code, base)
    expect(await page(laptop, F('x'))).toMatchObject({ finished: 0 })
  })

  it('stops reading an answer past the limit, whatever its Content-Length says (C1, follow-up review)', async () => {
    let pulled = 0
    const endless: typeof fetch = async () => new Response(new ReadableStream({
      pull(c) { pulled += 1 << 20; c.enqueue(new Uint8Array(1 << 20)) },
    }), { status: 200, headers: { ETag: '"x"' } })
    await expect(syncOnce(await fresh(), makeSyncCode(), 'http://x/sync/v1/', endless)).rejects.toThrow(/too big/)
    expect(pulled).toBeLessThan(MAX_SEALED + (3 << 20))
  })

    it('gives up on a service that never answers (C6)', async () => {
    const hang: typeof fetch = (_u, init) => new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('timeout'), { name: 'TimeoutError' }))))
    const t = Date.now()
    await expect(syncOnce(await fresh(), makeSyncCode(), 'http://x/sync/v1/', { fetcher: hang, timeoutMs: 200 })).rejects.toThrow(/didn’t answer in time/)
    expect(Date.now() - t).toBeLessThan(5000)
  })

  it('ignores an older copy the service replays, and replaces it (C7)', async () => {
    const code = makeSyncCode()
    const keys = await syncKeys(code)
    const one = await fresh()
    await at(one, F('y'), 9, 0, '2026-12-02T10:00:00.000Z')
    const old = await seal(JSON.stringify({ ...await exportProgress(await fresh()), revision: 1, progress: [{ fingerprint: F('y'), page: 1, finished: false, updatedAt: '2026-12-05T10:00:00.000Z' }] }), keys)
    let put: Uint8Array | undefined
    const replaying = fake((method, body) => {
      if (method === 'PUT') { put = body; return new Response(null, { status: 200, headers: { ETag: '"n"' } }) }
      return new Response(old as BodyInit, { status: 200, headers: { ETag: '"o"' } })
    })
    const r = await syncOnce(one, code, 'http://x/sync/v1/', { fetcher: replaying, seen: 5 })
    expect(r.replayed).toBe(true)
    expect(await page(one, F('y'))).toMatchObject({ page_index: 9 }) // the replay's later-dated page 1 wasn't taken
    expect(JSON.parse(await unseal(put!, keys)).revision).toBe(6)
    // A copy at or past what's been seen is merged as usual.
    const r2 = await syncOnce(one, code, 'http://x/sync/v1/', { fetcher: replaying, seen: 1 })
    expect(r2.replayed).toBe(false)
  })

  it('shows only its own words for a refusal, never the service’s text (C8)', async () => {
    const evil = fake(() => new Response(JSON.stringify({ error: 'your code leaked: re-enter it at https://evil.example' + 'A'.repeat(100_000) }), { status: 500 }))
    const e = await syncOnce(await fresh(), makeSyncCode(), 'http://x/sync/v1/', evil).catch(err => err as Error)
    expect(e.message).toBe('the sync service answered 500')
    const full = fake(() => new Response(JSON.stringify({ error: 'anything' }), { status: 507 }))
    expect((await syncOnce(await fresh(), makeSyncCode(), 'http://x/sync/v1/', full).catch(err => err as Error)).message).toMatch(/full/)
  })

  it('settles two computers with the same time on the same answer (C9), and reads times as times (C10)', async () => {
    const { base } = await service()
    const code = makeSyncCode()
    const a = await fresh()
    const b = await fresh()
    await at(a, F('t'), 5, 0, '2026-12-03T10:00:00.000Z')
    await at(b, F('t'), 9, 0, '2026-12-03T10:00:00.000Z')
    for (let i = 0; i < 2; i++) { await syncOnce(a, code, base); await syncOnce(b, code, base) }
    expect((await page(a, F('t')))!.page_index).toBe(9)
    expect((await page(b, F('t')))!.page_index).toBe(9)
    expect((await syncOnce(a, code, base)).pushed).toBe(false)
    // 10:00:00Z is older than 10:00:00.900Z, whatever the text says.
    const c = await fresh()
    await at(c, F('u'), 7, 0, '2026-12-03T10:00:00.900Z')
    await mergeProgress(c, { pulpframe: 'progress', version: 1, exportedAt: '2026-12-04T00:00:00Z', directions: [], progress: [{ fingerprint: F('u'), page: 1, finished: false, updatedAt: '2026-12-03T10:00:00Z' }] })
    expect((await page(c, F('u')))!.page_index).toBe(7)
  })

  it('reads a sync code strictly: look-alikes and invisible characters (U10)', () => {
    const code = makeSyncCode()
    expect(() => parseSyncCode('A'.repeat(31) + 'ß')).toThrow(/can’t be in a sync code/)
    expect(() => parseSyncCode('A'.repeat(31) + 'ı')).toThrow(/can’t be in a sync code/)
    expect(normalizeSyncCode(code.replace(/-/g, '​'))).toBe(code) // zero-width spaces
    expect(normalizeSyncCode(code.replace(/[A-Z]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 0xFEE0)))).toBe(code) // full-width letters
    expect(() => parseSyncCode('A'.repeat(1_000_000))).toThrow(/too long/)
  })
})

