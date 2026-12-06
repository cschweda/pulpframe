/**
 * The §5 schema, run for real in SQLite-WASM under Node (in memory; OPFS is
 * browser-only and covered by e2e/store.spec.ts).
 */
import sqlite3InitModule from '@sqlite.org/sqlite-wasm'
import { describe, expect, it } from 'vitest'
import { MIGRATIONS, migrate } from './migrations'

const fresh = async () => {
  const sqlite3 = await sqlite3InitModule()
  const db = new sqlite3.oo1.DB(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  return db
}

describe('schema migrations', () => {
  it('creates the design.md §5 tables once', async () => {
    const db = await fresh()
    expect(migrate(db)).toEqual(MIGRATIONS.map(m => m.version))
    expect(db.selectValue('PRAGMA user_version')).toBe(MIGRATIONS.at(-1)!.version)
    const tables = db.selectValues(`SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name`)
    expect(tables).toEqual(['comic_pref', 'fingerprint_alias', 'hidden_comic', 'issue', 'library', 'panel_map', 'progress', 'settings'])
    expect(migrate(db)).toEqual([]) // already up to date
  })

  it('round-trips a record and enforces the constraints', async () => {
    const db = await fresh()
    migrate(db)
    db.exec({ sql: `INSERT INTO library (id, name, kind, added_at) VALUES (?, ?, 'fsa', ?)`, bind: ['lib1', 'Comics', '2026-12-05T00:00:00Z'] })
    db.exec({ sql: `INSERT INTO issue (library_id, rel_path, file_name, size, mtime, format, fingerprint) VALUES ('lib1', 'a/b.cbz', 'b.cbz', 10, 1, 'cbz', 'fp1')` })
    expect(db.selectObjects('SELECT name, kind, watch FROM library')).toEqual([{ name: 'Comics', kind: 'fsa', watch: 0 }])
    expect(() => db.exec(`INSERT INTO library (id, name, kind, added_at) VALUES ('x', 'y', 'ftp', 'z')`)).toThrow(/CHECK/)
    expect(() => db.exec(`INSERT INTO issue (library_id, rel_path, file_name, size, mtime, format) VALUES ('nope', 'c', 'c', 1, 1, 'cbz')`)).toThrow(/FOREIGN KEY/)
    expect(() => db.exec(`INSERT INTO issue (library_id, rel_path, file_name, size, mtime, format) VALUES ('lib1', 'd', 'd', 'big', 1, 'cbz')`)).toThrow(/cannot store TEXT value in INTEGER/)
    db.exec(`DELETE FROM library WHERE id = 'lib1'`)
    expect(db.selectValue('SELECT count(*) FROM issue')).toBe(0) // cascades
  })

  it('rebuilds the library table for http libraries without losing issues', async () => {
    const db = await fresh()
    migrate(db, MIGRATIONS.filter(m => m.version <= 3))
    db.exec(`INSERT INTO library (id, name, kind, added_at, last_scanned_at) VALUES ('lib1', 'Comics', 'fsa', 't0', 't1')`)
    db.exec(`INSERT INTO issue (library_id, rel_path, file_name, size, mtime, format, fingerprint) VALUES ('lib1', 'a.cbz', 'a.cbz', 10, 1, 'cbz', 'fp1')`)
    expect(() => db.exec(`INSERT INTO library (id, name, kind, added_at) VALUES ('d', 'Demo', 'http', 't')`)).toThrow(/CHECK/)
    migrate(db)
    expect(db.selectValue('SELECT count(*) FROM issue')).toBe(1) // not cascaded away
    expect(db.selectObjects('SELECT id, name, kind, added_at, last_scanned_at FROM library')).toEqual([{ id: 'lib1', name: 'Comics', kind: 'fsa', added_at: 't0', last_scanned_at: 't1' }])
    db.exec(`INSERT INTO library (id, name, kind, added_at) VALUES ('d', 'Demo', 'http', 't')`)
    expect(() => db.exec(`INSERT INTO library (id, name, kind, added_at) VALUES ('x', 'y', 'ftp', 'z')`)).toThrow(/CHECK/)
    expect(db.selectValue('PRAGMA foreign_keys')).toBe(1) // back on
    db.exec(`DELETE FROM library WHERE id = 'lib1'`)
    expect(db.selectValue('SELECT count(*) FROM issue')).toBe(0) // the foreign key still cascades
  })

  it('rolls a failed migration back and refuses a newer database', async () => {
    const db = await fresh()
    const last = MIGRATIONS.at(-1)!.version
    const broken = [...MIGRATIONS, { version: last + 1, name: 'broken', sql: 'CREATE TABLE ok (x); CREATE TABLE nope (' }]
    expect(() => migrate(db, broken)).toThrow(new RegExp(`Migration ${last + 1} \\(broken\\) failed`))
    expect(db.selectValue('PRAGMA user_version')).toBe(last)
    expect(db.selectValue(`SELECT count(*) FROM sqlite_schema WHERE name = 'ok'`)).toBe(0)
    db.exec('PRAGMA user_version = 99')
    expect(() => migrate(db)).toThrow(/newer PulpFrame/)
  })
})
