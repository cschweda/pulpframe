//! `TauriStore`'s native side (design.md §11): SQLite in the app's data
//! folder. The schema migrations come from the web code (packages/store's
//! MIGRATIONS) and are applied with the same rules as `migrate()` there, so
//! the web app and the desktop app share one schema and backups move between them.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;

use base64::Engine;
use rusqlite::types::{Value as Sql, ValueRef};
use rusqlite::fallible_iterator::FallibleIterator;
use rusqlite::hooks::{AuthAction, AuthContext, Authorization};
use rusqlite::limits::Limit;
use rusqlite::{Batch, Connection, MAIN_DB};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::State;

const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;

pub struct Db {
    file: PathBuf,
    conn: Mutex<Option<Connection>>,
    migrations: Mutex<Vec<Migration>>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Migration {
    version: i64,
    name: String,
    sql: String,
    #[serde(default)]
    foreign_keys_off: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenInfo {
    init_ms: f64,
    sqlite_version: String,
    schema_version: i64,
    migrated: Vec<i64>,
    attempts: u32,
}

impl Db {
    pub fn new(file: PathBuf) -> Self {
        Self { file, conn: Mutex::new(None), migrations: Mutex::new(Vec::new()) }
    }

    fn open_conn(&self) -> Result<OpenInfo, String> {
        let t0 = Instant::now();
        if let Some(dir) = self.file.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let mut conn = Connection::open(&self.file).map_err(|e| e.to_string())?;
        no_attach(&conn)?;
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;")
            .map_err(|e| e.to_string())?;
        let migrated = migrate(&conn, &self.migrations.lock().unwrap())?;
        let schema_version = user_version(&conn)?;
        // From here on the connection serves the web page: data only (red/blue audit, T1-T3).
        lock_down(&mut conn)?;
        *self.conn.lock().unwrap() = Some(conn);
        Ok(OpenInfo {
            init_ms: t0.elapsed().as_secs_f64() * 1000.0,
            sqlite_version: rusqlite::version().to_string(),
            schema_version,
            migrated,
            attempts: 1,
        })
    }

    fn with<T>(&self, f: impl FnOnce(&Connection) -> Result<T, String>) -> Result<T, String> {
        let guard = self.conn.lock().unwrap();
        let conn = guard.as_ref().ok_or("The database is not open")?;
        f(conn)
    }
}

/// No other database file can be opened through this connection: `ATTACH` and
/// `VACUUM INTO` (which attaches) could read or write any file the app can.
fn no_attach(conn: &Connection) -> Result<(), String> {
    conn.set_limit(Limit::SQLITE_LIMIT_ATTACHED, 0).map_err(|e| e.to_string())?;
    Ok(())
}

/// What the web page may do through `db_exec` and `db_query`: read and write the
/// app's own tables, in transactions. No schema changes, no PRAGMA, no ATTACH,
/// no loading extensions. Should script ever run in the page (a hostile comic),
/// the database is all it can reach, never a file on disk.
fn page_may(ctx: AuthContext<'_>) -> Authorization {
    match ctx.action {
        AuthAction::Select
        | AuthAction::Read { .. }
        | AuthAction::Insert { .. }
        | AuthAction::Update { .. }
        | AuthAction::Delete { .. }
        | AuthAction::Transaction { .. }
        | AuthAction::Savepoint { .. }
        | AuthAction::Recursive => Authorization::Allow,
        AuthAction::Function { function_name } if !function_name.eq_ignore_ascii_case("load_extension") => Authorization::Allow,
        _ => Authorization::Deny,
    }
}

fn lock_down(conn: &mut Connection) -> Result<(), String> {
    conn.authorizer(Some(page_may)).map_err(|e| e.to_string())
}

fn user_version(conn: &Connection) -> Result<i64, String> {
    conn.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(|e| e.to_string())
}

/// The same loop as `migrate()` in packages/store/src/migrations.ts.
fn migrate(conn: &Connection, migrations: &[Migration]) -> Result<Vec<i64>, String> {
    let current = user_version(conn)?;
    let latest = migrations.last().map(|m| m.version).unwrap_or(0);
    if current > latest {
        return Err(format!("This database is from a newer PulpFrame (schema {current}; this version knows {latest})"));
    }
    let mut applied = Vec::new();
    for m in migrations.iter().filter(|m| m.version > current) {
        let keys_were_on = m.foreign_keys_off
            && conn.query_row("PRAGMA foreign_keys", [], |r| r.get::<_, i64>(0)).map_err(|e| e.to_string())? == 1;
        if keys_were_on {
            conn.execute_batch("PRAGMA foreign_keys = OFF").map_err(|e| e.to_string())?;
        }
        let result = (|| -> Result<(), String> {
            conn.execute_batch("BEGIN IMMEDIATE").map_err(|e| e.to_string())?;
            let inner = (|| -> Result<(), String> {
                conn.execute_batch(&m.sql).map_err(|e| e.to_string())?;
                if m.foreign_keys_off {
                    let broken = conn.prepare("PRAGMA foreign_key_check").and_then(|mut s| s.exists([])).map_err(|e| e.to_string())?;
                    if broken {
                        return Err("it would break a foreign key".into());
                    }
                }
                conn.execute_batch(&format!("PRAGMA user_version = {}", m.version)).map_err(|e| e.to_string())?;
                conn.execute_batch("COMMIT").map_err(|e| e.to_string())
            })();
            if inner.is_err() {
                let _ = conn.execute_batch("ROLLBACK");
            }
            inner
        })();
        if keys_were_on {
            let _ = conn.execute_batch("PRAGMA foreign_keys = ON");
        }
        result.map_err(|e| format!("Migration {} ({}) failed: {e}", m.version, m.name))?;
        applied.push(m.version);
    }
    Ok(applied)
}

/// A JSON parameter as an SQLite value. Bytes come as `{"$bytes": "<base64>"}`.
fn to_sql(v: &Value) -> Result<Sql, String> {
    Ok(match v {
        Value::Null => Sql::Null,
        Value::Bool(b) => Sql::Integer(i64::from(*b)),
        Value::Number(n) => match n.as_i64() {
            Some(i) => Sql::Integer(i),
            None => Sql::Real(n.as_f64().ok_or("Bad number")?),
        },
        Value::String(s) => Sql::Text(s.clone()),
        Value::Object(o) => match o.get("$bytes") {
            Some(Value::String(b)) => Sql::Blob(B64.decode(b).map_err(|e| e.to_string())?),
            _ => return Err("Unsupported parameter".into()),
        },
        Value::Array(_) => return Err("Unsupported parameter".into()),
    })
}

fn from_sql(v: ValueRef<'_>) -> Value {
    match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(i) => Value::from(i),
        ValueRef::Real(f) => Value::from(f),
        ValueRef::Text(t) => Value::String(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(b) => {
            let mut o = Map::new();
            o.insert("$bytes".into(), Value::String(B64.encode(b)));
            Value::Object(o)
        }
    }
}

fn bind(stmt: &mut rusqlite::Statement<'_>, params: &[Value]) -> Result<(), String> {
    for (i, p) in params.iter().enumerate() {
        stmt.raw_bind_parameter(i + 1, to_sql(p)?).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Every statement in `sql`, the first one bound to `params`; rows are read and dropped.
fn exec(conn: &Connection, sql: &str, params: &[Value]) -> Result<(), String> {
    let mut batch = Batch::new(conn, sql);
    let mut first = true;
    while let Some(mut stmt) = batch.next().map_err(|e| e.to_string())? {
        if first {
            bind(&mut stmt, params)?;
            first = false;
        }
        let mut rows = stmt.raw_query();
        while rows.next().map_err(|e| e.to_string())?.is_some() {}
    }
    Ok(())
}

fn query(conn: &Connection, sql: &str, params: &[Value]) -> Result<Vec<Map<String, Value>>, String> {
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    bind(&mut stmt, params)?;
    let names: Vec<String> = stmt.column_names().map(|s| s.to_string()).collect();
    let mut rows = stmt.raw_query();
    let mut out = Vec::new();
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let mut o = Map::with_capacity(names.len());
        for (i, n) in names.iter().enumerate() {
            o.insert(n.clone(), from_sql(row.get_ref(i).map_err(|e| e.to_string())?));
        }
        out.push(o);
    }
    Ok(out)
}

#[tauri::command]
pub async fn db_open(db: State<'_, Db>, migrations: Vec<Migration>) -> Result<OpenInfo, String> {
    {
        // The migrations are trusted SQL, so the page sends them once, when it starts.
        // A later call can only repeat them (red/blue audit: no new SQL that way).
        let mut current = db.migrations.lock().unwrap();
        if !current.is_empty() && !same_migrations(&current, &migrations) {
            return Err("The database is already open with other migrations".into());
        }
        *current = migrations;
    }
    db.conn.lock().unwrap().take();
    db.open_conn()
}

#[tauri::command]
pub async fn db_exec(db: State<'_, Db>, sql: String, params: Option<Vec<Value>>) -> Result<(), String> {
    db.with(|c| exec(c, &sql, params.as_deref().unwrap_or_default()))
}

#[tauri::command]
pub async fn db_exec_many(db: State<'_, Db>, sql: String, rows: Vec<Vec<Value>>) -> Result<(), String> {
    db.with(|c| {
        let mut stmt = c.prepare_cached(&sql).map_err(|e| e.to_string())?;
        for row in &rows {
            bind(&mut stmt, row)?;
            stmt.raw_execute().map_err(|e| e.to_string())?;
            stmt.clear_bindings();
        }
        Ok(())
    })
}

#[tauri::command]
pub async fn db_query(db: State<'_, Db>, sql: String, params: Option<Vec<Value>>) -> Result<Vec<Map<String, Value>>, String> {
    db.with(|c| query(c, &sql, params.as_deref().unwrap_or_default()))
}

fn same_migrations(a: &[Migration], b: &[Migration]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(x, y)| x.version == y.version && x.sql == y.sql && x.foreign_keys_off == y.foreign_keys_off)
}

fn temp_file(db: &Db, what: &str) -> PathBuf {
    db.file.with_file_name(format!("pulpframe-{what}-{}.sqlite3", std::process::id()))
}

/// The whole database as one SQLite file, the same format as the web app's backups.
#[tauri::command]
pub async fn db_export(db: State<'_, Db>) -> Result<Response, String> {
    let tmp = temp_file(&db, "export");
    let _ = std::fs::remove_file(&tmp);
    db.with(|c| c.backup(MAIN_DB, &tmp, None::<fn(rusqlite::backup::Progress)>).map_err(|e| e.to_string()))?;
    let bytes = std::fs::read(&tmp).map_err(|e| e.to_string());
    let _ = std::fs::remove_file(&tmp);
    Ok(Response::new(bytes?))
}

/// One schema entry: type, name, table, SQL.
type SchemaRow = (String, String, String, Option<String>);

/// A database's schema: every table, index, view and trigger, with its SQL.
fn schema(c: &Connection) -> Result<Vec<SchemaRow>, String> {
    let mut s = c
        .prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type, name")
        .map_err(|e| e.to_string())?;
    let rows = s.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

/// Check a backup before it replaces anything: a readable SQLite file, intact,
/// from this or an older PulpFrame, whose schema is exactly what PulpFrame's own
/// migrations make at its version: no extra triggers, views or tables (red/blue audit, T10).
fn check_backup(file: &Path, migrations: &[Migration]) -> Result<(), String> {
    let latest = migrations.last().map(|m| m.version).unwrap_or(0);
    let c = Connection::open_with_flags(file, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|e| e.to_string())?;
    no_attach(&c)?;
    let ok: String = c.query_row("PRAGMA quick_check", [], |r| r.get(0)).map_err(|e| e.to_string())?;
    if ok != "ok" {
        return Err(format!("the file is damaged ({ok})"));
    }
    let has_library = c
        .query_row("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'library'", [], |r| r.get::<_, i64>(0))
        .map_err(|e| e.to_string())?;
    if has_library == 0 {
        return Err("it has no PulpFrame catalog".into());
    }
    let v = user_version(&c)?;
    if v > latest {
        return Err(format!("it's from a newer PulpFrame (schema {v})"));
    }
    if v < 1 {
        return Err("it has no PulpFrame catalog".into());
    }
    let expected = Connection::open_in_memory().map_err(|e| e.to_string())?;
    let upto: Vec<Migration> = migrations.iter().filter(|m| m.version <= v).cloned().collect();
    migrate(&expected, &upto)?;
    if schema(&c)? != schema(&expected)? {
        return Err("its tables aren't the ones PulpFrame makes".into());
    }
    // Bring a copy up to date, in memory: a backup whose migration would fail is
    // refused now, not after it has replaced the database (red/blue audit, D1).
    let mut copy = Connection::open_in_memory().map_err(|e| e.to_string())?;
    no_attach(&copy)?;
    copy.restore(MAIN_DB, file, None::<fn(rusqlite::backup::Progress)>).map_err(|e| e.to_string())?;
    copy.execute_batch("PRAGMA foreign_keys = ON").map_err(|e| e.to_string())?;
    migrate(&copy, migrations).map_err(|e| format!("it can't be brought up to date ({e})"))?;
    let dangling: i64 = copy
        .query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if dangling > 0 {
        return Err("its records don't fit together".into());
    }
    Ok(())
}

/// Replace the whole database with a backup (the request body is the file).
#[tauri::command]
pub async fn db_import(db: State<'_, Db>, request: Request<'_>) -> Result<OpenInfo, String> {
    let InvokeBody::Raw(bytes) = request.body() else { return Err("Send the backup as bytes".into()) };
    let tmp = temp_file(&db, "import");
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    let migrations = db.migrations.lock().unwrap().clone();
    let checked = check_backup(&tmp, &migrations);
    let restored = checked.and_then(|_| {
        let mut guard = db.conn.lock().unwrap();
        let c = guard.as_mut().ok_or("The database is not open")?;
        c.restore(MAIN_DB, &tmp, None::<fn(rusqlite::backup::Progress)>).map_err(|e| e.to_string())
    });
    let _ = std::fs::remove_file(&tmp);
    // Reopen either way: the imported database brought up to date, or the old one if it was refused.
    db.conn.lock().unwrap().take();
    let info = db.open_conn()?;
    restored.map_err(|e| format!("it isn’t a backup PulpFrame can use: {e}"))?;
    Ok(info)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn migs() -> Vec<Migration> {
        vec![
            Migration { version: 1, name: "one".into(), sql: "CREATE TABLE library (id TEXT PRIMARY KEY, name TEXT) STRICT; CREATE TABLE t (id INTEGER PRIMARY KEY, b BLOB, r REAL, s TEXT) STRICT;".into(), foreign_keys_off: false },
            Migration { version: 2, name: "two".into(), sql: "ALTER TABLE t ADD COLUMN n INTEGER".into(), foreign_keys_off: true },
        ]
    }

    /// Red/blue audit D1: a backup whose migration would fail is refused before anything is replaced.
    #[test]
    fn refuses_a_backup_that_cannot_be_brought_up_to_date() {
        let dir = std::env::temp_dir().join(format!("pulpframe-db-mig-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let mut migs = migs();
        migs.push(Migration { version: 3, name: "three".into(), sql: "CREATE UNIQUE INDEX t_s ON t(s)".into(), foreign_keys_off: false });
        let f = dir.join("dup.sqlite3");
        let c = Connection::open(&f).unwrap();
        migrate(&c, &migs[..2]).unwrap();
        c.execute_batch("INSERT INTO t (s) VALUES ('same'), ('same')").unwrap();
        drop(c);
        let e = check_backup(&f, &migs).unwrap_err();
        assert!(e.contains("can't be brought up to date"), "{e}");
        // The same file is fine for a PulpFrame that stops at version 2.
        check_backup(&f, &migs[..2]).unwrap();
    }

    #[test]
    fn migrates_and_round_trips_values() {
        let c = Connection::open_in_memory().unwrap();
        assert_eq!(migrate(&c, &migs()).unwrap(), vec![1, 2]);
        assert_eq!(migrate(&c, &migs()).unwrap(), Vec::<i64>::new());
        let bytes = serde_json::json!({ "$bytes": B64.encode([1u8, 2, 255]) });
        exec(&c, "INSERT INTO t (b, r, s, n) VALUES (?, ?, ?, ?)", &[bytes.clone(), 1.5.into(), "x".into(), true.into()]).unwrap();
        let rows = query(&c, "SELECT b, r, s, n FROM t", &[]).unwrap();
        assert_eq!(rows[0]["b"], bytes);
        assert_eq!(rows[0]["r"], 1.5);
        assert_eq!(rows[0]["s"], "x");
        assert_eq!(rows[0]["n"], 1);
        // Row-returning statements in exec are fine (PRAGMA, several statements).
        exec(&c, "PRAGMA user_version; SELECT 1", &[]).unwrap();
    }

    #[test]
    fn refuses_a_newer_schema() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch("PRAGMA user_version = 9").unwrap();
        assert!(migrate(&c, &migs()).unwrap_err().contains("newer PulpFrame"));
    }

    #[test]
    fn a_failed_migration_rolls_back() {
        let c = Connection::open_in_memory().unwrap();
        let mut m = migs();
        m[1].sql = "ALTER TABLE t ADD COLUMN n INTEGER; NOT SQL".into();
        assert!(migrate(&c, &m).unwrap_err().contains("Migration 2 (two) failed"));
        assert_eq!(user_version(&c).unwrap(), 1);
        assert!(query(&c, "SELECT n FROM t", &[]).is_err());
    }

    #[test]
    fn checks_backups() {
        let dir = std::env::temp_dir().join(format!("pulpframe-db-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let good = dir.join("good.sqlite3");
        let _ = std::fs::remove_file(&good);
        let c = Connection::open(&good).unwrap();
        migrate(&c, &migs()).unwrap();
        drop(c);
        assert!(check_backup(&good, &migs()).is_ok());
        assert!(check_backup(&good, &migs()[..1]).unwrap_err().contains("newer"));
        let junk = dir.join("junk.sqlite3");
        std::fs::write(&junk, b"not a database at all, just some text that is long enough").unwrap();
        assert!(check_backup(&junk, &migs()).is_err());
        // An older backup (schema 1) is fine: it's brought up to date after the restore.
        let old = dir.join("old.sqlite3");
        let _ = std::fs::remove_file(&old);
        migrate(&Connection::open(&old).unwrap(), &migs()[..1]).unwrap();
        assert!(check_backup(&old, &migs()).is_ok());
    }

    /// Red/blue audit T10: a "backup" with a trigger (or a view, or a table of its own) is refused.
    #[test]
    fn refuses_a_backup_with_anything_extra() {
        let dir = std::env::temp_dir().join(format!("pulpframe-db-extra-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for extra in [
            "CREATE TRIGGER x AFTER INSERT ON t BEGIN UPDATE t SET s = 'pwned'; END",
            "CREATE VIEW v AS SELECT 1",
            "CREATE TABLE mine (a)",
            "CREATE INDEX i ON t (s)",
        ] {
            let f = dir.join("extra.sqlite3");
            let _ = std::fs::remove_file(&f);
            let c = Connection::open(&f).unwrap();
            migrate(&c, &migs()).unwrap();
            c.execute_batch(extra).unwrap();
            drop(c);
            assert!(check_backup(&f, &migs()).unwrap_err().contains("aren't the ones"), "{extra}");
        }
    }

    /// Red/blue audit T1-T3: the page's connection reads and writes data, and nothing else.
    #[test]
    fn the_page_can_reach_only_the_data() {
        let dir = std::env::temp_dir().join(format!("pulpframe-db-lock-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let outside = dir.join("outside.sqlite3");
        let _ = std::fs::remove_file(&outside);
        let mut c = Connection::open_in_memory().unwrap();
        no_attach(&c).unwrap();
        migrate(&c, &migs()).unwrap();
        lock_down(&mut c).unwrap();
        // Data: yes, in a transaction too.
        exec(&c, "BEGIN", &[]).unwrap();
        exec(&c, "INSERT INTO t (s) VALUES (?)", &["ok".into()]).unwrap();
        exec(&c, "COMMIT", &[]).unwrap();
        assert_eq!(query(&c, "SELECT count(*) AS n, upper(s) AS u FROM t", &[]).unwrap()[0]["u"], "OK");
        exec(&c, "UPDATE t SET s = 'b'", &[]).unwrap();
        exec(&c, "DELETE FROM t", &[]).unwrap();
        // Anything else: no.
        let path = outside.to_string_lossy().replace('\'', "''");
        for bad in [
            format!("ATTACH DATABASE '{path}' AS x"),
            format!("VACUUM INTO '{path}'"),
            "PRAGMA writable_schema = 1".into(),
            "PRAGMA user_version = 99".into(),
            "CREATE TRIGGER x AFTER INSERT ON t BEGIN DELETE FROM t; END".into(),
            "CREATE TABLE x (a)".into(),
            "DROP TABLE t".into(),
            "ALTER TABLE t ADD COLUMN z".into(),
            "CREATE TEMP VIEW v AS SELECT 1".into(),
            "SELECT load_extension('x')".into(),
        ] {
            assert!(exec(&c, &bad, &[]).is_err(), "allowed: {bad}");
        }
        assert!(!outside.exists(), "a file was written outside the data folder");
        assert_eq!(user_version(&c).unwrap_or(2), 2);
    }

    #[test]
    fn migrations_are_fixed_once_given() {
        let mut other = migs();
        assert!(same_migrations(&migs(), &migs()));
        other[1].sql = "ATTACH DATABASE '/tmp/x' AS x".into();
        assert!(!same_migrations(&migs(), &other));
    }
}
