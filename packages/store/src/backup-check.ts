/**
 * Checking a backup before it replaces anything (red/blue audit, D1 to D3, D7).
 *
 * The backup is opened as a copy in memory. It must be a PulpFrame catalog
 * whose tables, indexes and triggers are exactly the ones PulpFrame makes at
 * its version: no extra triggers or views, which would run inside the app from
 * then on. The copy is then brought up to date; a backup whose migrations
 * would fail, or whose records don't fit together, is refused. Only the
 * migrated copy, as bytes, goes on to replace the database. The same checks
 * run in the desktop app (db.rs, `check_backup`).
 */
import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm'
import { MIGRATIONS, type Migration, migrate } from './migrations'

type Row = [string, string, string, string | null]

function schema(db: Database): string {
  const rows = db.selectArrays(`SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name`) as Row[]
  return JSON.stringify(rows)
}

function fromBytes(sqlite3: Sqlite3Static, bytes: Uint8Array): Database {
  const db = new sqlite3.oo1.DB(':memory:')
  const p = sqlite3.wasm.allocFromTypedArray(bytes)
  const rc = sqlite3.capi.sqlite3_deserialize(db.pointer!, 'main', p, bytes.byteLength, bytes.byteLength,
    sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE)
  if (rc) {
    db.close()
    throw new Error('the file can’t be opened')
  }
  return db
}

/** The backup, checked and brought up to date, as bytes ready to import. Throws, saying why, if it's refused. */
export function prepareBackup(sqlite3: Sqlite3Static, bytes: Uint8Array, migrations: Migration[] = MIGRATIONS): Uint8Array {
  if (new TextDecoder().decode(bytes.subarray(0, 15)) !== 'SQLite format 3') throw new Error('it isn’t a database file')
  const latest = migrations.at(-1)?.version ?? 0
  const db = fromBytes(sqlite3, bytes)
  try {
    // No other database can be reached from it.
    sqlite3.capi.sqlite3_limit(db.pointer!, sqlite3.capi.SQLITE_LIMIT_ATTACHED, 0)
    const ok = String(db.selectValue('PRAGMA quick_check'))
    if (ok !== 'ok') throw new Error(`the file is damaged (${ok})`)
    const v = Number(db.selectValue('PRAGMA user_version'))
    if (v > latest) throw new Error(`it’s from a newer PulpFrame (schema ${v}; this one knows ${latest})`)
    if (v < 1) throw new Error('it has no PulpFrame catalog')
    const expected = new sqlite3.oo1.DB(':memory:')
    try {
      migrate(expected, migrations.filter(m => m.version <= v))
      if (schema(db) !== schema(expected)) throw new Error('its tables aren’t the ones PulpFrame makes')
    } finally {
      expected.close()
    }
    db.exec('PRAGMA foreign_keys = ON')
    try {
      migrate(db, migrations)
    } catch (e) {
      throw new Error(`it can’t be brought up to date (${(e as Error).message})`)
    }
    if (Number(db.selectValue('SELECT count(*) FROM pragma_foreign_key_check'))) throw new Error('its records don’t fit together')
    return sqlite3.capi.sqlite3_js_db_export(db)
  } finally {
    db.close()
  }
}
