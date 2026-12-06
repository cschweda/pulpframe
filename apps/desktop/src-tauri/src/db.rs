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
        let conn = Connection::open(&self.file).map_err(|e| e.to_string())?;
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;")
            .map_err(|e| e.to_string())?;
        let migrated = migrate(&conn, &self.migrations.lock().unwrap())?;
        let schema_version = user_version(&conn)?;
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
    *db.migrations.lock().unwrap() = migrations;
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

/// Check a backup before it replaces anything: a readable SQLite file, intact, from this or an older PulpFrame.
fn check_backup(file: &Path, latest: i64) -> Result<(), String> {
    let c = Connection::open_with_flags(file, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|e| e.to_string())?;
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
    Ok(())
}

/// Replace the whole database with a backup (the request body is the file).
#[tauri::command]
pub async fn db_import(db: State<'_, Db>, request: Request<'_>) -> Result<OpenInfo, String> {
    let InvokeBody::Raw(bytes) = request.body() else { return Err("Send the backup as bytes".into()) };
    let tmp = temp_file(&db, "import");
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    let latest = db.migrations.lock().unwrap().last().map(|m| m.version).unwrap_or(0);
    let checked = check_backup(&tmp, latest);
    let restored = checked.and_then(|_| {
        let mut guard = db.conn.lock().unwrap();
        let c = guard.as_mut().ok_or("The database is not open")?;
        c.restore(MAIN_DB, &tmp, None::<fn(rusqlite::backup::Progress)>).map_err(|e| e.to_string())
    });
    let _ = std::fs::remove_file(&tmp);
    // Reopen either way: the imported database brought up to date, or the old one if it was refused.
    db.conn.lock().unwrap().take();
    let info = db.open_conn()?;
    restored.map_err(|e| format!("Not a PulpFrame backup: {e}"))?;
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
        assert!(check_backup(&good, 2).is_ok());
        assert!(check_backup(&good, 1).unwrap_err().contains("newer"));
        let junk = dir.join("junk.sqlite3");
        std::fs::write(&junk, b"not a database at all, just some text that is long enough").unwrap();
        assert!(check_backup(&junk, 2).is_err());
    }
}
