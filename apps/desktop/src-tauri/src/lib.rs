//! PulpFrame's desktop app (design.md §10 Phase 4): the web app's SPA in a
//! Tauri window, with native libraries (files.rs) and native SQLite (db.rs).

mod db;
mod files;

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    version: String,
    /// Where library files are fetched from (`pulpfile:`).
    file_base: &'static str,
    /// Set when the app was started to test itself (PULPFRAME_SELFTEST=<folder>).
    self_test: Option<String>,
}

#[tauri::command]
fn app_info(app: AppHandle) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        file_base: files::protocol_base(),
        self_test: std::env::var("PULPFRAME_SELFTEST").ok().filter(|s| !s.is_empty()),
    }
}

/// Pick a folder with the system dialog and add it as a library. None when cancelled.
#[tauri::command]
async fn library_pick(app: AppHandle, name: Option<String>) -> Result<Option<files::Library>, String> {
    let picked = match std::env::var("PULPFRAME_SELFTEST").ok().filter(|s| !s.is_empty()) {
        // The self-test can't click a dialog: it adds the folder it was given.
        Some(folder) => Some(std::path::PathBuf::from(folder)),
        None => app.dialog().file().set_title("Add a library").blocking_pick_folder().and_then(|p| p.into_path().ok()),
    };
    match picked {
        Some(path) => files::library_add(app.state(), path, name).map(Some),
        None => Ok(None),
    }
}

/// Save a file the app made (a backup, panel maps) where the reader chooses. The body is the file.
#[tauri::command]
async fn save_file(app: AppHandle, request: Request<'_>) -> Result<bool, String> {
    let InvokeBody::Raw(bytes) = request.body() else { return Err("Send the file as bytes".into()) };
    let name = request.headers().get("x-file-name").and_then(|h| h.to_str().ok()).map(|s| percent_encoding::percent_decode_str(s).decode_utf8_lossy().into_owned()).unwrap_or_else(|| "pulpframe".into());
    // Only the name is used: a path in it can't steer where the file goes (red/blue audit).
    let name = std::path::Path::new(&name).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "pulpframe".into());
    let target = match std::env::var("PULPFRAME_SELFTEST").ok().filter(|s| !s.is_empty()) {
        Some(_) => Some(std::env::temp_dir().join(&name)),
        None => app.dialog().file().set_file_name(&name).blocking_save_file().and_then(|p| p.into_path().ok()),
    };
    let Some(target) = target else { return Ok(false) };
    std::fs::write(&target, bytes).map_err(|e| e.to_string())?;
    Ok(true)
}

/// Delete a comic's file from a library, for good (the cover menu's "Delete file").
/// The app asks in a system dialog of its own first, so nothing in the page can
/// delete a file without the reader saying so. Only a regular file inside a library.
#[tauri::command]
async fn file_delete(app: AppHandle, id: String, rel: String) -> Result<bool, String> {
    let libs = app.state::<files::Libraries>();
    let path = libs.resolve(&id, &rel)?;
    drop(files::open_checked(&path)?);
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let yes = app
        .dialog()
        .message(format!("“{name}” will be deleted from your disk. This can't be undone.\n\n{}", path.display()))
        .title("Delete this comic’s file?")
        .kind(tauri_plugin_dialog::MessageDialogKind::Warning)
        .buttons(tauri_plugin_dialog::MessageDialogButtons::OkCancelCustom("Delete".into(), "Cancel".into()))
        .blocking_show();
    if !yes {
        return Ok(false);
    }
    std::fs::remove_file(&path).map_err(|e| e.to_string())?;
    Ok(true)
}

/// One line of the self-test's progress, as it happens (a hang still shows how far it got).
#[tauri::command]
fn self_test_log(line: String) {
    eprintln!("self-test: {line}");
}

/// The self-test's result: printed, and the app quits with its status.
#[tauri::command]
fn self_test_report(app: AppHandle, ok: bool, log: String) {
    let report = format!("{log}\nPULPFRAME SELF-TEST {}\n", if ok { "PASSED" } else { "FAILED" });
    print!("{report}");
    // Also to a file: a Windows GUI app's standard output can go nowhere.
    if let Ok(path) = std::env::var("PULPFRAME_SELFTEST_REPORT") {
        let _ = std::fs::write(path, &report);
    }
    app.exit(if ok { 0 } else { 1 });
}

/// Links to the web (help, credits) open in the browser, never inside the app.
fn is_app_url(url: &tauri::Url) -> bool {
    matches!(url.scheme(), "tauri" | "pulpfile" | "about" | "blob")
        || url.host_str().is_some_and(|h| h == "tauri.localhost" || h == "pulpfile.localhost" || (cfg!(debug_assertions) && h == "localhost"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // One window: a second launch brings the first one forward (the web app's one-tab lock, design.md §12).
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .register_asynchronous_uri_scheme_protocol("pulpfile", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || responder.respond(files::serve(&app, &request)));
        })
        .setup(|app| {
            // The self-test gets a fresh data folder of its own, never the reader's.
            let data = match std::env::var("PULPFRAME_SELFTEST").ok().filter(|s| !s.is_empty()) {
                Some(_) => {
                    let d = std::env::temp_dir().join(format!("pulpframe-self-test-data-{}", std::process::id()));
                    let _ = std::fs::remove_dir_all(&d);
                    d
                }
                None => app.path().app_data_dir()?,
            };
            app.manage(files::Libraries::load(data.join("libraries.json")));
            app.manage(db::Db::new(data.join("pulpframe.sqlite3")));
            let handle = app.handle().clone();
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("PulpFrame")
                .inner_size(1280.0, 860.0)
                .min_inner_size(480.0, 400.0)
                .on_navigation(move |url| {
                    if is_app_url(url) {
                        return true;
                    }
                    let _ = handle.opener().open_url(url.as_str(), None::<&str>);
                    false
                })
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            library_pick,
            save_file,
            file_delete,
            self_test_report,
            self_test_log,
            files::libraries_list,
            files::library_rename,
            files::library_remove,
            files::library_walk,
            files::file_stat,
            files::dir_list,
            db::db_open,
            db::db_exec,
            db::db_exec_many,
            db::db_query,
            db::db_export,
            db::db_import,
        ])
        .run(tauri::generate_context!())
        .expect("error while running PulpFrame");
}
