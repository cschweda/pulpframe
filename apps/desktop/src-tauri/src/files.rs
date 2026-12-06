//! Libraries on disk (design.md §11 `NativeSource`): folders picked with the
//! system dialog and remembered by path, a breadth-first walk, and the
//! `pulpfile:` protocol that serves byte ranges of the files inside them.
//!
//! The protocol is the only way the web code reads a comic, and it only serves
//! files inside a folder that was added as a library.

use std::collections::VecDeque;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use tauri::http::{header, Request, Response, StatusCode};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Runtime, State};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Library {
    pub id: String,
    pub name: String,
    pub path: PathBuf,
    pub added_at: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryView {
    #[serde(flatten)]
    lib: Library,
    /// Whether the folder is there right now (an external drive may be unplugged).
    present: bool,
}

pub struct Libraries {
    file: PathBuf,
    list: Mutex<Vec<Library>>,
}

impl Libraries {
    pub fn load(file: PathBuf) -> Self {
        let list = fs::read(&file)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Self { file, list: Mutex::new(list) }
    }

    fn save(&self, list: &[Library]) -> Result<(), String> {
        if let Some(dir) = self.file.parent() {
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let tmp = self.file.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_vec_pretty(list).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        fs::rename(&tmp, &self.file).map_err(|e| e.to_string())
    }

    fn root(&self, id: &str) -> Result<PathBuf, String> {
        self.list
            .lock()
            .unwrap()
            .iter()
            .find(|l| l.id == id)
            .map(|l| l.path.clone())
            .ok_or_else(|| "No such library".to_string())
    }

    /// The file at `rel` inside library `id`, refusing anything outside its folder.
    pub fn resolve(&self, id: &str, rel: &str) -> Result<PathBuf, String> {
        let root = self.root(id)?;
        resolve_inside(&root, rel)
    }
}

/// `rel` (with "/" separators) inside `root`. No "..", no absolute paths, and
/// after following links the result must still be inside the root.
fn resolve_inside(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let mut path = root.to_path_buf();
    for part in rel.split('/').filter(|p| !p.is_empty()) {
        let c = Path::new(part).components().collect::<Vec<_>>();
        // On Windows, ':' would name a file's alternate data stream, or a device.
        if c.len() != 1 || !matches!(c[0], Component::Normal(_)) || (cfg!(windows) && part.contains(':')) {
            return Err("Bad path".into());
        }
        path.push(part);
    }
    let real_root = root.canonicalize().map_err(|_| "The library's folder isn't there".to_string())?;
    let real = path.canonicalize().map_err(|_| "File not found".to_string())?;
    if !real.starts_with(&real_root) {
        return Err("Outside the library".into());
    }
    Ok(real)
}

/// Open a file found by `resolve_inside`, and make sure it's still that file: a
/// regular file (never a pipe or a device, which could block or never end), and
/// not swapped for a link to somewhere else between the check and the open
/// (red/blue audit, T4 and T7).
pub(crate) fn open_checked(path: &Path) -> Result<File, String> {
    if !fs::metadata(path).map_err(|_| "File not found".to_string())?.is_file() {
        return Err("Not a file".into());
    }
    let mut o = fs::OpenOptions::new();
    o.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.custom_flags(libc::O_NONBLOCK); // a pipe put in its place can't block the open
    }
    let f = o.open(path).map_err(|e| e.to_string())?;
    let opened = f.metadata().map_err(|e| e.to_string())?;
    if !opened.is_file() {
        return Err("Not a file".into());
    }
    // The path still leads to the file that was opened, with no link along the way.
    if path.canonicalize().ok().as_deref() != Some(path) {
        return Err("The file moved while it was opened".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let now = fs::metadata(path).map_err(|e| e.to_string())?;
        if (now.dev(), now.ino()) != (opened.dev(), opened.ino()) {
            return Err("The file moved while it was opened".into());
        }
    }
    Ok(f)
}

/// A file found while listing a folder: a regular file, or a link to one inside
/// the library (a link that leads out isn't listed: red/blue audit, T5).
fn listed_file(entry: &fs::DirEntry, real_root: &Path) -> Option<fs::Metadata> {
    let ft = entry.file_type().ok()?;
    if ft.is_file() {
        return entry.metadata().ok();
    }
    if ft.is_symlink() {
        let target = entry.path().canonicalize().ok()?;
        let m = fs::metadata(&target).ok()?;
        return (m.is_file() && target.starts_with(real_root)).then_some(m);
    }
    None
}

/// Names the scanner never looks at (same as `isIgnored` in library-source.ts).
fn ignored(name: &str) -> bool {
    name.starts_with('.') || name == "__MACOSX" || name == "$RECYCLE.BIN" || name == "System Volume Information"
}

fn mtime_ms(m: &fs::Metadata) -> u64 {
    m.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn now_iso() -> String {
    // RFC 3339 in UTC without a date crate: days from the epoch to a civil date.
    let secs = std::time::SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) as i64;
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.000Z", rem / 3600, rem % 3600 / 60, rem % 60)
}

fn new_id() -> String {
    // Unique enough for a handful of libraries on one computer.
    let n = std::time::SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    format!("native-{n:x}")
}

#[tauri::command]
pub fn libraries_list(libs: State<'_, Libraries>) -> Vec<LibraryView> {
    libs.list
        .lock()
        .unwrap()
        .iter()
        .map(|l| LibraryView { lib: l.clone(), present: l.path.is_dir() })
        .collect()
}

/// Add the folder at `path` (picked with the dialog plugin). Adding a folder twice returns the first.
#[tauri::command]
pub fn library_add(libs: State<'_, Libraries>, path: PathBuf, name: Option<String>) -> Result<Library, String> {
    if !path.is_dir() {
        return Err("That isn't a folder".into());
    }
    let mut list = libs.list.lock().unwrap();
    if let Some(l) = list.iter().find(|l| l.path == path) {
        return Ok(l.clone());
    }
    let folder = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "Comics".into());
    let lib = Library {
        id: new_id(),
        name: name.filter(|n| !n.trim().is_empty()).unwrap_or(folder),
        path,
        added_at: now_iso(),
    };
    let mut next = list.clone();
    next.push(lib.clone());
    libs.save(&next)?;
    *list = next;
    Ok(lib)
}

#[tauri::command]
pub fn library_rename(libs: State<'_, Libraries>, id: String, name: String) -> Result<Library, String> {
    let mut list = libs.list.lock().unwrap();
    let mut next = list.clone();
    let lib = next.iter_mut().find(|l| l.id == id).ok_or("No such library")?;
    if !name.trim().is_empty() {
        lib.name = name.trim().to_string();
    }
    let out = lib.clone();
    libs.save(&next)?;
    *list = next;
    Ok(out)
}

/// Forget a library. Its files are never touched.
#[tauri::command]
pub fn library_remove(libs: State<'_, Libraries>, id: String) -> Result<(), String> {
    let mut list = libs.list.lock().unwrap();
    let next: Vec<Library> = list.iter().filter(|l| l.id != id).cloned().collect();
    libs.save(&next)?;
    *list = next;
    Ok(())
}

#[derive(Serialize, Clone)]
pub struct WalkFile {
    /// Path inside the library, "/" separators.
    path: String,
    size: u64,
    mtime: u64,
}

#[derive(Serialize, Clone)]
pub struct WalkDir {
    dir: String,
    files: Vec<WalkFile>,
    /// The last message: the walk is complete. (The command's reply can arrive before the last messages.)
    done: bool,
}

/// Every file in the library, breadth first, one message per folder. Links to
/// folders aren't followed (they could loop or leave the library).
#[tauri::command]
pub async fn library_walk(libs: State<'_, Libraries>, id: String, on_dir: Channel<WalkDir>) -> Result<(), String> {
    let root = libs.root(&id)?;
    tauri::async_runtime::spawn_blocking(move || walk(&root, |d| on_dir.send(d).map_err(|e| e.to_string())))
        .await
        .map_err(|e| e.to_string())?
}

fn walk(root: &Path, mut send: impl FnMut(WalkDir) -> Result<(), String>) -> Result<(), String> {
    if !root.is_dir() {
        return Err("The library's folder isn't there".into());
    }
    let real_root = root.canonicalize().map_err(|e| e.to_string())?;
    let mut queue = VecDeque::from([String::new()]);
    while let Some(dir) = queue.pop_front() {
        let abs = if dir.is_empty() { root.to_path_buf() } else { root.join(&dir) };
        let Ok(entries) = fs::read_dir(&abs) else { continue };
        let mut files = Vec::new();
        let mut subdirs = Vec::new();
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if ignored(&name) {
                continue;
            }
            let rel = if dir.is_empty() { name.clone() } else { format!("{dir}/{name}") };
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_dir() {
                subdirs.push(rel);
            } else if let Some(m) = listed_file(&e, &real_root) {
                // A link to a file inside the library is read like the file; a link to a folder is skipped.
                files.push(WalkFile { path: rel, size: m.len(), mtime: mtime_ms(&m) });
            }
        }
        subdirs.sort();
        queue.extend(subdirs);
        send(WalkDir { dir, files, done: false })?;
    }
    send(WalkDir { dir: String::new(), files: Vec::new(), done: true })
}

#[derive(Serialize)]
pub struct Stat {
    size: u64,
    mtime: u64,
}

#[tauri::command]
pub fn file_stat(libs: State<'_, Libraries>, id: String, rel: String) -> Result<Stat, String> {
    let m = open_checked(&libs.resolve(&id, &rel)?)?.metadata().map_err(|e| e.to_string())?;
    Ok(Stat { size: m.len(), mtime: mtime_ms(&m) })
}

/// The files directly in one folder of the library (an image-folder comic).
#[tauri::command]
pub fn dir_list(libs: State<'_, Libraries>, id: String, rel: String) -> Result<Vec<WalkFile>, String> {
    let abs = libs.resolve(&id, &rel)?;
    let real_root = libs.root(&id)?.canonicalize().map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for e in fs::read_dir(&abs).map_err(|e| e.to_string())?.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if ignored(&name) {
            continue;
        }
        if let Some(m) = listed_file(&e, &real_root) {
            let path = if rel.is_empty() { name } else { format!("{rel}/{name}") };
            out.push(WalkFile { path, size: m.len(), mtime: mtime_ms(&m) });
        }
    }
    Ok(out)
}

/// Where the web code fetches library files: `<base><library id>/<path>`.
pub fn protocol_base() -> &'static str {
    if cfg!(windows) { "http://pulpfile.localhost/" } else { "pulpfile://localhost/" }
}

fn reply(status: StatusCode, body: Vec<u8>, headers: &[(header::HeaderName, String)]) -> Response<Vec<u8>> {
    let mut b = Response::builder()
        .status(status)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range")
        .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "Content-Range, Content-Length")
        .header(header::CACHE_CONTROL, "no-store");
    for (k, v) in headers {
        b = b.header(k, v);
    }
    b.body(body).unwrap()
}

/// `bytes=a-b`, `bytes=a-` or `bytes=-n` against a file of `size` bytes: [start, end).
fn parse_range(h: &str, size: u64) -> Option<(u64, u64)> {
    let spec = h.trim().strip_prefix("bytes=")?;
    if spec.contains(',') {
        return None;
    }
    let (a, b) = spec.split_once('-')?;
    // Digits only: no signs, no spaces inside (u64's parser takes a leading '+').
    if !a.bytes().chain(b.bytes()).all(|c| c.is_ascii_digit()) {
        return None;
    }
    let (start, end) = match (a, b) {
        ("", n) => {
            let n: u64 = n.parse().ok()?;
            (size.saturating_sub(n), size)
        }
        (a, "") => (a.parse().ok()?, size),
        (a, b) => (a.parse().ok()?, b.parse::<u64>().ok()?.saturating_add(1).min(size)),
    };
    (start <= end && start <= size).then_some((start, end))
}

/// The `pulpfile:` protocol: `GET <base><library id>/<path>` with an optional Range header.
pub fn serve<R: Runtime>(app: &AppHandle<R>, req: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    if req.method() == "OPTIONS" {
        return reply(StatusCode::NO_CONTENT, vec![], &[]);
    }
    let path = percent_decode_str(req.uri().path()).decode_utf8_lossy().into_owned();
    let path = path.trim_start_matches('/');
    let Some((id, rel)) = path.split_once('/') else {
        return reply(StatusCode::NOT_FOUND, vec![], &[]);
    };
    let libs = app.state::<Libraries>();
    let file = match libs.resolve(id, rel) {
        Ok(f) => f,
        Err(e) => return reply(StatusCode::NOT_FOUND, e.into_bytes(), &[]),
    };
    let file = match open_checked(&file) {
        Ok(f) => f,
        Err(e) => return reply(StatusCode::NOT_FOUND, e.into_bytes(), &[]),
    };
    match read_range(file, req.headers().get(header::RANGE).and_then(|h| h.to_str().ok())) {
        Ok((status, body, headers)) => reply(status, body, &headers),
        Err(e) => reply(StatusCode::INTERNAL_SERVER_ERROR, e.into_bytes(), &[]),
    }
}

type Ranged = (StatusCode, Vec<u8>, Vec<(header::HeaderName, String)>);

/// The most one response carries (1 GiB): more than any comic the web side can
/// unpack, and a cap on what one request can make the app hold (red/blue audit, T8).
const MAX_BODY: u64 = 1 << 30;

fn read_range(mut f: File, range: Option<&str>) -> Result<Ranged, String> {
    let size = f.metadata().map_err(|e| e.to_string())?.len();
    let Some(r) = range else {
        if size > MAX_BODY {
            return Ok((StatusCode::PAYLOAD_TOO_LARGE, vec![], vec![]));
        }
        let mut body = Vec::new();
        f.by_ref().take(size).read_to_end(&mut body).map_err(|e| e.to_string())?;
        let len = body.len().to_string();
        return Ok((StatusCode::OK, body, vec![(header::CONTENT_LENGTH, len)]));
    };
    let Some((start, end)) = parse_range(r, size) else {
        return Ok((StatusCode::RANGE_NOT_SATISFIABLE, vec![], vec![(header::CONTENT_RANGE, format!("bytes */{size}"))]));
    };
    let end = end.min(start.saturating_add(MAX_BODY));
    let mut body = vec![0; (end - start) as usize];
    f.seek(SeekFrom::Start(start)).map_err(|e| e.to_string())?;
    f.read_exact(&mut body).map_err(|e| e.to_string())?;
    let last = if end > start { end - 1 } else { start };
    Ok((
        StatusCode::PARTIAL_CONTENT,
        body,
        vec![
            (header::CONTENT_RANGE, format!("bytes {start}-{last}/{size}")),
            (header::CONTENT_LENGTH, (end - start).to_string()),
        ],
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges() {
        assert_eq!(parse_range("bytes=0-9", 100), Some((0, 10)));
        assert_eq!(parse_range("bytes=90-", 100), Some((90, 100)));
        assert_eq!(parse_range("bytes=-10", 100), Some((90, 100)));
        assert_eq!(parse_range("bytes=95-200", 100), Some((95, 100)));
        assert_eq!(parse_range("bytes=101-", 100), None);
        assert_eq!(parse_range("bytes=0-1,5-6", 100), None);
        assert_eq!(parse_range("items=0-1", 100), None);
        // Red/blue audit T9: strict syntax.
        assert_eq!(parse_range("bytes=+5-+9", 100), None);
        assert_eq!(parse_range("bytes= 0 - 1 ", 100), None);
        assert_eq!(parse_range("bytes=-", 100), None);
        assert_eq!(parse_range(&format!("bytes=0-{}", u64::MAX), 100), Some((0, 100)));
    }

    /// Red/blue audit T7: a pipe or device in a library is refused, at once, never read.
    #[cfg(unix)]
    #[test]
    fn refuses_pipes_and_devices() {
        let root = tmp("pipe");
        let pipe = root.join("pipe.cbz");
        let _ = fs::remove_file(&pipe);
        let c = std::ffi::CString::new(pipe.to_str().unwrap()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(c.as_ptr(), 0o600) }, 0);
        let t0 = std::time::Instant::now();
        let real = resolve_inside(&root, "pipe.cbz").unwrap();
        assert_eq!(open_checked(&real).unwrap_err(), "Not a file");
        assert!(t0.elapsed().as_secs() < 2);
        assert_eq!(open_checked(Path::new("/dev/zero")).unwrap_err(), "Not a file");
    }

    /// Red/blue audit T4: a folder swapped for a link to outside, after the check and before the open, is caught.
    #[cfg(unix)]
    #[test]
    fn a_swap_after_the_check_is_caught() {
        let base = tmp("swap");
        let (lib, outside) = (base.join("lib"), base.join("outside"));
        let _ = fs::remove_dir_all(&lib);
        let _ = fs::remove_dir_all(&outside);
        fs::create_dir_all(lib.join("sub")).unwrap();
        fs::create_dir_all(&outside).unwrap();
        fs::write(lib.join("sub/x.cbz"), b"inside").unwrap();
        fs::write(outside.join("x.cbz"), b"OUTSIDE-SECRET").unwrap();
        let real = resolve_inside(&lib, "sub/x.cbz").unwrap();
        // The swap: the checked folder becomes a link to the outside one.
        fs::rename(lib.join("sub"), base.join("sub-moved")).unwrap();
        std::os::unix::fs::symlink(&outside, lib.join("sub")).unwrap();
        assert_eq!(open_checked(&real).unwrap_err(), "The file moved while it was opened");
        let _ = fs::remove_dir_all(base.join("sub-moved"));
    }

    /// Red/blue audit T5: a link that leads out of the library isn't listed.
    #[cfg(unix)]
    #[test]
    fn links_out_of_the_library_are_not_listed() {
        let base = tmp("links");
        let (lib, outside) = (base.join("lib"), base.join("outside"));
        let _ = fs::remove_dir_all(&lib);
        fs::create_dir_all(&lib).unwrap();
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("secret.cbz"), vec![0u8; 12345]).unwrap();
        fs::write(lib.join("real.cbz"), b"x").unwrap();
        std::os::unix::fs::symlink(outside.join("secret.cbz"), lib.join("leak.cbz")).unwrap();
        std::os::unix::fs::symlink(lib.join("real.cbz"), lib.join("alias.cbz")).unwrap();
        let mut names = Vec::new();
        walk(&lib, |d| { names.extend(d.files.into_iter().map(|f| f.path)); Ok(()) }).unwrap();
        names.sort();
        assert_eq!(names, vec!["alias.cbz", "real.cbz"]);
    }

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("pulpframe-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn stays_inside_the_library() {
        let root = tmp("inside");
        fs::create_dir_all(root.join("a")).unwrap();
        fs::write(root.join("a/b.cbz"), b"x").unwrap();
        fs::write(root.parent().unwrap().join("pulpframe-secret.txt"), b"s").unwrap();
        assert!(resolve_inside(&root, "a/b.cbz").is_ok());
        assert!(resolve_inside(&root, "../pulpframe-secret.txt").is_err());
        assert!(resolve_inside(&root, "a/../../pulpframe-secret.txt").is_err());
        assert!(resolve_inside(&root, "/etc/passwd").is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.parent().unwrap().join("pulpframe-secret.txt"), root.join("link.cbz")).unwrap();
            assert!(resolve_inside(&root, "link.cbz").is_err());
        }
    }

    #[test]
    fn walks_breadth_first_and_skips_ignored() {
        let root = tmp("walk");
        fs::create_dir_all(root.join("z/deep")).unwrap();
        fs::create_dir_all(root.join("a")).unwrap();
        fs::create_dir_all(root.join("__MACOSX")).unwrap();
        fs::write(root.join("top.cbz"), b"1").unwrap();
        fs::write(root.join("._top.cbz"), b"1").unwrap();
        fs::write(root.join("a/one.cbr"), b"12").unwrap();
        fs::write(root.join("z/deep/p1.jpg"), b"123").unwrap();
        fs::write(root.join("__MACOSX/x.cbz"), b"1").unwrap();
        let mut dirs = Vec::new();
        walk(&root, |d| { dirs.push(d); Ok(()) }).unwrap();
        assert!(dirs.pop().unwrap().done);
        let names: Vec<_> = dirs.iter().map(|d| d.dir.as_str()).collect();
        assert_eq!(names, ["", "a", "z", "z/deep"]);
        assert_eq!(dirs[0].files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["top.cbz"]);
        assert_eq!(dirs[3].files[0].path, "z/deep/p1.jpg");
        assert_eq!(dirs[3].files[0].size, 3);
    }

    #[test]
    fn reads_ranges() {
        let root = tmp("range");
        let f = root.join("f.bin");
        fs::write(&f, (0u8..100).collect::<Vec<_>>()).unwrap();
        let open = || open_checked(&f.canonicalize().unwrap()).unwrap();
        let (s, body, _) = read_range(open(), Some("bytes=10-19")).unwrap();
        assert_eq!(s, StatusCode::PARTIAL_CONTENT);
        assert_eq!(body, (10u8..20).collect::<Vec<_>>());
        let (s, body, _) = read_range(open(), None).unwrap();
        assert_eq!((s, body.len()), (StatusCode::OK, 100));
        let (s, _, _) = read_range(open(), Some("bytes=200-")).unwrap();
        assert_eq!(s, StatusCode::RANGE_NOT_SATISFIABLE);
    }

    #[test]
    fn iso_dates() {
        let s = now_iso();
        assert_eq!(s.len(), 24);
        assert!(s.starts_with("20"));
    }
}
