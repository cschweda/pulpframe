/** Red/blue audit D1 to D3: hostile backups are refused before they replace anything. */
import sqlite3InitModule, { type Database, type Sqlite3Static } from '@sqlite.org/sqlite-wasm'
import { beforeAll, describe, expect, it } from 'vitest'
import { prepareBackup } from './backup-check'
import { MIGRATIONS, migrate } from './migrations'

let sqlite3: Sqlite3Static
beforeAll(async () => { sqlite3 = await sqlite3InitModule() })

/** A catalog at `version` (default: the latest), changed by `sql`, as backup bytes. */
function backup(sql = '', version = MIGRATIONS.at(-1)!.version, change?: (db: Database) => void): Uint8Array {
  const db = new sqlite3.oo1.DB(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db, MIGRATIONS.filter(m => m.version <= version))
  db.exec(`INSERT INTO library (id, name, kind, added_at) VALUES ('L', 'Comics', 'fsa', '2026-01-01')`)
  db.exec(`INSERT INTO progress (fingerprint, page_index, finished, updated_at) VALUES ('fp1', 3, 0, '2026-01-01')`)
  if (sql) db.exec(sql)
  change?.(db)
  const bytes = sqlite3.capi.sqlite3_js_db_export(db)
  db.close()
  return bytes
}
const refused = (bytes: Uint8Array) => { try { prepareBackup(sqlite3, bytes); return 'accepted' } catch (e) { return (e as Error).message } }

describe('prepareBackup', () => {
  it('takes an honest backup, and brings an older one up to date', () => {
    const out = prepareBackup(sqlite3, backup())
    const db = new sqlite3.oo1.DB(':memory:')
    const p = sqlite3.wasm.allocFromTypedArray(out)
    sqlite3.capi.sqlite3_deserialize(db.pointer!, 'main', p, out.byteLength, out.byteLength, 1 | 2)
    expect(db.selectValue('SELECT page_index FROM progress')).toBe(3)
    db.close()
    expect(refused(backup('', 3))).toBe('accepted')
  })

  it('refuses a file that isn’t a database', () => {
    expect(refused(new TextEncoder().encode('hello'))).toMatch(/isn’t a database/)
  })

  it('refuses a backup from a newer PulpFrame', () => {
    expect(refused(backup('PRAGMA user_version = 99'))).toMatch(/newer PulpFrame/)
  })

  it('refuses triggers planted in a backup (D2)', () => {
    expect(refused(backup(`CREATE TRIGGER pf_wipe AFTER INSERT ON progress BEGIN DELETE FROM progress; END`))).toMatch(/tables aren’t the ones/)
  })

  it('refuses a view in place of a table (D3)', () => {
    expect(refused(backup(`PRAGMA foreign_keys = OFF; DROP TABLE issue; CREATE VIEW issue AS WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT x AS id FROM c`))).toMatch(/tables aren’t the ones/)
  })

  it('refuses extra tables, and a catalog with no tables (D3)', () => {
    expect(refused(backup('CREATE TABLE extra (x)'))).toMatch(/tables aren’t the ones/)
    const empty = new sqlite3.oo1.DB(':memory:')
    empty.exec('PRAGMA user_version = 4')
    expect(refused(sqlite3.capi.sqlite3_js_db_export(empty))).toMatch(/tables aren’t the ones/)
    empty.close()
  })

  it('refuses a backup whose migration would fail (D1)', () => {
    // Version 3 with the table migration 4 makes: migration 4 can't run.
    expect(refused(backup('CREATE TABLE library_new (x)', 3))).toMatch(/tables aren’t the ones/)
  })

  it('refuses records that don’t fit together', () => {
    expect(refused(backup(`PRAGMA foreign_keys = OFF; INSERT INTO issue (library_id, rel_path, file_name, format, size, mtime, added_at) VALUES ('nowhere', 'a.cbz', 'a.cbz', 'cbz', 1, 1, '2026')`))).toMatch(/don’t fit together/)
  })
})
