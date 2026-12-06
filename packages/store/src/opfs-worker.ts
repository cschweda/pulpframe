/// <reference lib="webworker" />
/**
 * The database worker: SQLite-WASM with the `opfs-sahpool` VFS (design.md §14
 * decision 3). Only one tab may run it at a time: the pool holds OPFS sync
 * access handles, which are exclusive. OpfsStore only starts this worker in
 * the tab that holds the Web Lock (tab-lock.ts).
 */
import sqlite3InitModule, { type Database, type SAHPoolUtil, type Sqlite3Static } from '@sqlite.org/sqlite-wasm'
import { prepareBackup } from './backup-check'
import { migrate } from './migrations'

declare const self: DedicatedWorkerGlobalScope

export const DB_FILE = '/pulpframe.sqlite3'
const VFS = { name: 'pulpframe-sahpool', directory: '/pulpframe-db' }

export type DbRequest =
  | { op: 'open' }
  | { op: 'exec', sql: string, params?: unknown[] }
  | { op: 'execMany', sql: string, rows: unknown[][] }
  | { op: 'query', sql: string, params?: unknown[] }
  | { op: 'export' }
  | { op: 'import', bytes: Uint8Array }
  | { op: 'close' }

export interface OpenInfo {
  initMs: number
  sqliteVersion: string
  schemaVersion: number
  migrated: number[]
  attempts: number
}

let sqlite3: Sqlite3Static | null = null
let pool: SAHPoolUtil | null = null
let db: Database | null = null

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

async function open(): Promise<OpenInfo> {
  const t0 = performance.now()
  sqlite3 ??= await sqlite3InitModule()
  let attempts = 0
  // The previous owner (another tab) may still be letting go of the handles.
  for (;;) {
    attempts++
    try {
      pool = pool?.isPaused()
        ? await pool.unpauseVfs()
        : pool ?? await sqlite3.installOpfsSAHPoolVfs({
          ...VFS,
          // Without this, a failed start (handles still held elsewhere) deletes the pool: the user's data.
          preserveOnInitFailure: true,
          forceReinitIfPreviouslyFailed: attempts > 1,
        } as Parameters<Sqlite3Static['installOpfsSAHPoolVfs']>[0])
      break
    } catch (e) {
      if (attempts >= 10) throw new Error(`Could not open the database: ${(e as Error).message}`)
      await sleep(100 * attempts)
    }
  }
  db = new pool.OpfsSAHPoolDb(DB_FILE)
  db.exec('PRAGMA foreign_keys = ON')
  const migrated = migrate(db)
  return {
    initMs: performance.now() - t0,
    sqliteVersion: sqlite3.version.libVersion,
    schemaVersion: Number(db.selectValue('PRAGMA user_version')),
    migrated,
    attempts,
  }
}

function need(): Database {
  if (!db) throw new Error('The database is not open')
  return db
}

async function handle(req: DbRequest): Promise<unknown> {
  switch (req.op) {
    case 'open': return open()
    case 'exec':
      need().exec({ sql: req.sql, bind: req.params as never })
      return
    case 'execMany': {
      const stmt = need().prepare(req.sql)
      try {
        for (const row of req.rows) {
          stmt.bind(row as never).stepReset()
          stmt.clearBindings()
        }
      } finally {
        stmt.finalize()
      }
      return
    }
    case 'query': return need().selectObjects(req.sql, req.params as never)
    case 'export': {
      // A consistent file: nothing is mid-transaction between requests (OpfsStore serialises them).
      const bytes = pool!.exportFile(DB_FILE)
      return bytes
    }
    case 'import': {
      // Checked and brought up to date as a copy first: a refused backup changes nothing (backup-check.ts).
      let clean: Uint8Array
      try {
        clean = prepareBackup(sqlite3!, req.bytes)
      } catch (e) {
        throw new Error(`it isn’t a backup PulpFrame can use: ${(e as Error).message}`)
      }
      const old = pool!.exportFile(DB_FILE)
      need().close()
      db = null
      try {
        await pool!.importDb(DB_FILE, clean)
        return await open()
      } catch (e) {
        // Put the old database back.
        ;(db as Database | null)?.close()
        db = null
        await pool!.importDb(DB_FILE, old)
        await open()
        throw new Error((e as Error).message)
      }
    }
    case 'close':
      db?.close()
      db = null
      // Release the OPFS handles so another tab can open the database.
      if (pool && !pool.isPaused()) pool.pauseVfs()
      return
  }
}

self.onmessage = async (ev: MessageEvent<DbRequest & { reqId: number }>) => {
  const { reqId, ...req } = ev.data
  try {
    const result = await handle(req)
    const transfer = result instanceof Uint8Array ? [result.buffer as ArrayBuffer] : []
    self.postMessage({ reqId, ok: true, result }, transfer)
  } catch (e) {
    self.postMessage({ reqId, ok: false, error: (e as Error).message ?? String(e) })
  }
}
