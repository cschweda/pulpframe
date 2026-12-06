/**
 * Schema migrations, shared by every Store (design.md §11: the §5 schema is
 * the single source of truth). Each runs once, in order, tracked by SQLite's
 * `PRAGMA user_version`.
 */

export interface Migration {
  version: number
  name: string
  sql: string
  /**
   * Run with foreign keys off: needed to rebuild a table that others reference
   * (dropping it would otherwise cascade). Keys are checked before the commit.
   */
  foreignKeysOff?: boolean
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'design.md §5 data model',
    // STRICT tables: SQLite checks column types instead of silently storing anything.
    sql: `
CREATE TABLE library (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  handle_ref       TEXT,                 -- key of the directory handle in IndexedDB
  kind             TEXT NOT NULL CHECK (kind IN ('fsa', 'session', 'native')),
  added_at         TEXT NOT NULL,
  last_scanned_at  TEXT,
  watch            INTEGER NOT NULL DEFAULT 0 CHECK (watch IN (0, 1))
) STRICT;

CREATE TABLE issue (
  id               INTEGER PRIMARY KEY,
  library_id       TEXT NOT NULL REFERENCES library(id) ON DELETE CASCADE,
  rel_path         TEXT NOT NULL,
  file_name        TEXT NOT NULL,
  size             INTEGER NOT NULL,
  mtime            INTEGER NOT NULL,
  fingerprint      TEXT,
  format           TEXT NOT NULL,
  page_count       INTEGER,
  series           TEXT,
  number           TEXT,
  title            TEXT,
  year             INTEGER,
  cover_thumb      BLOB,
  comicinfo_json   TEXT,
  rtl              INTEGER NOT NULL DEFAULT 0 CHECK (rtl IN (0, 1)),
  UNIQUE (library_id, rel_path)
) STRICT;
CREATE INDEX issue_fingerprint ON issue(fingerprint);

-- Keyed by fingerprint, not issue id: §5 says progress follows the file
-- through renames and moves, which an issue row (one per path) can't.
CREATE TABLE progress (
  fingerprint      TEXT PRIMARY KEY,
  page_index       INTEGER NOT NULL DEFAULT 0,
  panel_index      INTEGER,
  mode             TEXT NOT NULL DEFAULT 'page' CHECK (mode IN ('page', 'panel')),
  finished         INTEGER NOT NULL DEFAULT 0 CHECK (finished IN (0, 1)),
  updated_at       TEXT NOT NULL
) STRICT;

CREATE TABLE panel_map (
  fingerprint      TEXT NOT NULL,
  page_index       INTEGER NOT NULL,
  page_name        TEXT NOT NULL,
  panels_json      TEXT NOT NULL,
  source           TEXT NOT NULL CHECK (source IN ('auto', 'edited')),
  detector_version TEXT,
  updated_at       TEXT NOT NULL,
  PRIMARY KEY (fingerprint, page_index)
) STRICT;
CREATE INDEX panel_map_page_name ON panel_map(fingerprint, page_name);

CREATE TABLE settings (
  key              TEXT PRIMARY KEY,
  value_json       TEXT NOT NULL
) STRICT;
`,
  },
  {
    version: 2,
    name: 'fingerprint re-linking (design.md §5)',
    sql: `
-- The page list's key (count + names), compared when a known path gets a new fingerprint.
ALTER TABLE issue ADD COLUMN pages_key TEXT;

-- Old fingerprint -> the one its data moved to, so a stale copy of the file
-- (another computer, a backup) still finds its progress.
CREATE TABLE fingerprint_alias (
  old_fingerprint  TEXT PRIMARY KEY,
  fingerprint      TEXT NOT NULL,
  reason           TEXT NOT NULL CHECK (reason IN ('retagged')),
  linked_at        TEXT NOT NULL
) STRICT;
CREATE INDEX fingerprint_alias_target ON fingerprint_alias(fingerprint);
`,
  },
  {
    version: 3,
    name: 'catalog fields for browsing (Phase 1)',
    sql: `
-- When the scan first found the issue: the "Recently added" list.
ALTER TABLE issue ADD COLUMN added_at TEXT;
ALTER TABLE issue ADD COLUMN volume INTEGER;
ALTER TABLE issue ADD COLUMN publisher TEXT;
CREATE INDEX issue_series ON issue(series COLLATE NOCASE, volume, number);
CREATE INDEX issue_added ON issue(added_at);
`,
  },
  {
    version: 4,
    name: 'http libraries (the demo library)',
    foreignKeysOff: true,
    // SQLite can't change a CHECK in place: rebuild the table (sqlite.org/lang_altertable.html, "other kinds of changes").
    sql: `
CREATE TABLE library_new (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  handle_ref       TEXT,
  kind             TEXT NOT NULL CHECK (kind IN ('fsa', 'session', 'native', 'http')),
  added_at         TEXT NOT NULL,
  last_scanned_at  TEXT,
  watch            INTEGER NOT NULL DEFAULT 0 CHECK (watch IN (0, 1))
) STRICT;
INSERT INTO library_new (id, name, handle_ref, kind, added_at, last_scanned_at, watch)
  SELECT id, name, handle_ref, kind, added_at, last_scanned_at, watch FROM library;
DROP TABLE library;
ALTER TABLE library_new RENAME TO library;
`,
  },
  {
    version: 5,
    name: 'comics removed from PulpFrame (the cover menu)',
    // Kept by path, so a rescan doesn't bring them back. Forgotten with their library.
    sql: `
CREATE TABLE hidden_comic (
  library_id       TEXT NOT NULL REFERENCES library(id) ON DELETE CASCADE,
  rel_path         TEXT NOT NULL,
  hidden_at        TEXT NOT NULL,
  PRIMARY KEY (library_id, rel_path)
) STRICT;
`,
  },
  {
    version: 6,
    name: 'reading direction chosen per comic (manga, Phase 5)',
    // By fingerprint, like progress: it follows the file through moves. NULL-free: a row means a choice.
    sql: `
CREATE TABLE comic_pref (
  fingerprint      TEXT PRIMARY KEY,
  rtl              INTEGER NOT NULL CHECK (rtl IN (0, 1)),
  updated_at       TEXT NOT NULL
) STRICT;
`,
  },
]

/** The minimal database surface migrations need (sqlite-wasm's oo1 DB fits). */
export interface MigratableDb {
  exec(sql: string): unknown
  selectValue(sql: string): unknown
}

/** Bring a database up to the latest version. Returns the versions applied. */
export function migrate(db: MigratableDb, migrations = MIGRATIONS): number[] {
  const current = Number(db.selectValue('PRAGMA user_version') ?? 0)
  const latest = migrations.at(-1)?.version ?? 0
  if (current > latest) throw new Error(`This database is from a newer PulpFrame (schema ${current}; this version knows ${latest})`)
  const applied: number[] = []
  for (const m of migrations) {
    if (m.version <= current) continue
    // The pragma does nothing inside a transaction, so it goes around it.
    const keysWereOn = m.foreignKeysOff && Number(db.selectValue('PRAGMA foreign_keys')) === 1
    if (keysWereOn) db.exec('PRAGMA foreign_keys = OFF')
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(m.sql)
      if (m.foreignKeysOff && db.selectValue('PRAGMA foreign_key_check') != null) throw new Error('it would break a foreign key')
      db.exec(`PRAGMA user_version = ${m.version}`)
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw new Error(`Migration ${m.version} (${m.name}) failed: ${(e as Error).message}`)
    } finally {
      if (keysWereOn) db.exec('PRAGMA foreign_keys = ON')
    }
    applied.push(m.version)
  }
  return applied
}
