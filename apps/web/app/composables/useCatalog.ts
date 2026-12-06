/**
 * The app's catalog: the local database (one owning tab, design.md §12),
 * the libraries (FsaSource, §6), the shared archive reader, and scanning.
 * One instance for the whole app. In the desktop app (Phase 4) the database
 * is TauriStore and folders are NativeSource; nothing else changes.
 */
import { ComicReader } from '@pulpframe/archive/client'
import { type ScanProgress, type ScanResult, scanLibrary } from '@pulpframe/core'
import { type AccessState, FsaSource, HttpSource, type LibraryRef, type LibrarySource, NativeSource, SessionSource, pickFolderWithInput, supportsFolderPicker } from '@pulpframe/sources'
import { MAX_PROGRESS_FILE, type MergeResult, OpfsStore, type Ownership, type QueuedStore, TabLock, TauriStore, UNREAD, exportProgress, mergeProgress, parseProgressFile } from '@pulpframe/store'

export interface LibraryView {
  ref: LibraryRef
  access: AccessState
  count: number
  lastScannedAt: string | null
}

export interface ScanState {
  libraryId: string
  name: string
  progress: ScanProgress
}

const db = ref<Ownership | 'starting' | 'unsupported' | 'error'>('starting')
const dbError = ref('')
const libraries = ref<LibraryView[]>([])
const scanning = ref<ScanState | null>(null)
const lastScan = ref<{ libraryId: string, name: string, result: ScanResult } | null>(null)
/** Bumped whenever the catalog changes, so views reload. */
const version = ref(0)
/** Short messages for the polite live region. */
const announcement = ref('')

let store: QueuedStore | null = null
let lock: TabLock | null = null
let reader: ComicReader | null = null
const fsa = new FsaSource()
let session: SessionSource | null = null
let http: HttpSource | null = null
/** The desktop app's folders (Phase 4), set when it starts. */
let native: NativeSource | null = null
/** The desktop app: each library's folder on disk, to show where it is. */
const folderPaths = ref(new Map<string, string>())
/** Firefox and Safari: folders picked for this visit only (design.md §6). */
function sessionSource(): SessionSource {
  return (session ??= new SessionSource(pickFolderWithInput, localStorage))
}
/** How folders are picked: kept (Chrome, Edge), for this visit (Firefox, Safari), or on disk (the desktop app). */
const folderMode = (): 'kept' | 'session' | 'desktop' => isDesktop() ? 'desktop' : supportsFolderPicker() ? 'kept' : 'session'
function folderSource(): LibrarySource {
  const mode = folderMode()
  return mode === 'desktop' ? native! : mode === 'kept' ? fsa : sessionSource()
}
/** The read-only libraries served over HTTP (the demo). */
function httpSource(): HttpSource {
  // In the desktop app the demo is the sample comic, from the app's own files.
  const url = useRuntimeConfig().public.demoUrl as string
  return (http ??= new HttpSource(new URL(url, location.href).href, localStorage))
}
/** The source that reads a library: folders on disk, or files over HTTP. */
function sourceFor(ref: LibraryRef): LibrarySource {
  return ref.kind === 'http' ? httpSource() : ref.kind === 'session' ? sessionSource() : ref.kind === 'native' ? native! : fsa
}
let started: Promise<void> | null = null

function announce(text: string) {
  announcement.value = ''
  // A fresh string each time, so screen readers repeat a message that hasn't changed.
  setTimeout(() => { announcement.value = text }, 30)
}

async function refreshLibraries() {
  const refs = native
    ? [...await native.list(), ...await httpSource().list()]
    : [...supportsFolderPicker() ? await fsa.list() : [], ...await sessionSource().list(), ...await httpSource().list()]
  if (native) folderPaths.value = await native.paths()
  const counts = store ? await store.query<{ library_id: string, n: number, last: string | null }>(`
    SELECT l.id AS library_id, count(i.id) AS n, l.last_scanned_at AS last FROM library l LEFT JOIN issue i ON i.library_id = l.id GROUP BY l.id`) : []
  const byId = new Map(counts.map(c => [c.library_id, c]))
  libraries.value = await Promise.all(refs.map(async ref => ({
    ref,
    access: await sourceFor(ref).access(ref).catch(() => 'denied' as const),
    count: byId.get(ref.id)?.n ?? 0,
    lastScannedAt: byId.get(ref.id)?.last ?? null,
  })))
}

function start(): Promise<void> {
  started ??= (async () => {
    if (isDesktop()) return startDesktop()
    if (typeof navigator.storage?.getDirectory !== 'function' || !('locks' in navigator) || typeof Worker === 'undefined') { db.value = 'unsupported'; return }
    lock = new TabLock({
      onAcquired: async () => {
        try {
          store = (await OpfsStore.open()).store
          // Inside the try: a catalog that can't be read is an error to show, not a start that never ends (red/blue audit, D3).
          await refreshLibraries()
        } catch (e) {
          db.value = 'error'
          dbError.value = (e as Error).message
          throw e
        }
        version.value++
      },
      onLost: async () => { await store?.close(); store = null },
      onChange: (s) => { db.value = s },
    })
    await lock.start().catch(() => {})
  })()
  return started
}

/** The desktop app: native SQLite and folders, one window (no tab lock). */
async function startDesktop() {
  try {
    const d = await useDesktop()
    native = new NativeSource(d.native)
    store = (await TauriStore.open(d.invoke)).store
  } catch (e) {
    db.value = 'error'
    dbError.value = (e as Error).message ?? String(e)
    return
  }
  await refreshLibraries()
  db.value = 'owner'
  version.value++
}

function getReader(): ComicReader {
  return (reader ??= new ComicReader())
}

function need(): QueuedStore {
  if (!store) throw new Error('The local database is not open in this tab')
  return store
}

async function scan(ref: LibraryRef): Promise<ScanResult | null> {
  if (scanning.value) return null
  const s = need()
  scanning.value = { libraryId: ref.id, name: ref.name, progress: { phase: 'walking', found: 0, done: 0, total: 0 } }
  announce(`Scanning ${ref.name}…`)
  let lastShown = 0
  try {
    const result = await scanLibrary({
      store: s,
      entries: sourceFor(ref).walk(ref),
      open: e => e.format === 'images' ? sourceFor(ref).openImages(ref, e.relPath) : sourceFor(ref).open(ref, e.relPath),
      inspect: async (f) => {
        const r = await getReader().inspect(f)
        return { pageNames: r.pageNames, comicInfo: r.comicInfo, cover: r.cover, collection: r.kind === 'collection' }
      },
      onProgress: (p) => {
        if (scanning.value) scanning.value = { ...scanning.value, progress: p }
        // Covers appear as they're processed (design.md §6): reload the grid now and
        // then. By time, not count: reloading a 10k-comic grid every few comics made
        // big scans slower the further they got.
        const now = performance.now()
        if (p.phase === 'reading' && now - lastShown > 2000) { lastShown = now; version.value++ }
      },
    }, { id: ref.id, name: ref.name, kind: ref.kind })
    lastScan.value = { libraryId: ref.id, name: ref.name, result }
    const changes = result.added + result.replaced + result.relinked
    announce(`${ref.name}: ${result.found - result.failed.length} comics${changes ? `, ${changes} new or changed` : ''}${result.removed ? `, ${result.removed} removed` : ''}${result.failed.length ? `, ${result.failed.length} couldn't be read` : ''}.`)
    return result
  } finally {
    scanning.value = null
    await refreshLibraries()
    version.value++
  }
}

async function addLibrary(name?: string): Promise<LibraryRef | null> {
  need()
  const ref = await folderSource().pickLibrary(name)
  if (!ref) return null
  await refreshLibraries()
  void scan(ref)
  return ref
}

/** Add the demo library (served over HTTP) and scan it. */
async function addDemo(): Promise<LibraryRef> {
  need()
  const ref = (await httpSource().pickLibrary())!
  await refreshLibraries()
  void scan(ref)
  return ref
}

/** Credits for a library (the demo's licences and attributions). */
async function credits(ref: LibraryRef): Promise<string[]> {
  return ref.kind === 'http' ? httpSource().credits(ref).catch(() => []) : []
}

async function renameLibrary(ref: LibraryRef, name: string) {
  const renamed = await sourceFor(ref).rename(ref, name)
  await need().exec(`UPDATE library SET name = ? WHERE id = ?`, [renamed.name, ref.id])
  await refreshLibraries()
  announce(`Renamed to ${renamed.name}.`)
}

/** Put away the last scan's report (its list of files that couldn't be read). */
function dismissLastScan() {
  lastScan.value = null
}

/** Forget a library. Its files are never touched; progress stays under each comic's fingerprint. */
async function removeLibrary(ref: LibraryRef) {
  // Not while it's being scanned: the scan would go on reading every file for a library
  // that's gone (red/blue audit 2). The menu and the page's button are off meanwhile.
  if (scanning.value?.libraryId === ref.id) throw new Error(`${ref.name} is being scanned; remove it when the scan is done`)
  await need().exec(`DELETE FROM library WHERE id = ?`, [ref.id])
  await sourceFor(ref).remove(ref)
  if (lastScan.value?.libraryId === ref.id) lastScan.value = null
  await refreshLibraries()
  version.value++
  announce(`${ref.name} removed from PulpFrame. Its files are untouched.`)
}

/** A comic in a cover grid: enough to name it and find its file. */
export interface ComicRef { id: number, library_id: string, rel_path: string, fingerprint: string | null, name: string }

/**
 * Remove a comic from PulpFrame (the cover menu): it leaves the catalog, and
 * rescans leave it out until its library's hidden comics are shown again. The
 * file stays where it is; its progress stays under its fingerprint.
 */
async function hideComic(c: ComicRef) {
  const s = need()
  await s.transaction(async (tx) => {
    await tx.exec(`INSERT OR IGNORE INTO hidden_comic (library_id, rel_path, hidden_at) VALUES (?, ?, ?)`, [c.library_id, c.rel_path, new Date().toISOString()])
    await tx.exec(`DELETE FROM issue WHERE id = ?`, [c.id])
  })
  await refreshLibraries()
  version.value++
  announce(`${c.name} removed from PulpFrame. The file is untouched.`)
}

/** How many comics in a library were removed from PulpFrame. */
async function hiddenCount(libraryId: string): Promise<number> {
  const r = await need().query<{ n: number }>(`SELECT count(*) AS n FROM hidden_comic WHERE library_id = ?`, [libraryId])
  return r[0]?.n ?? 0
}

/** Bring a library's removed comics back: forget the list, and rescan. */
async function showHidden(ref: LibraryRef) {
  await need().exec(`DELETE FROM hidden_comic WHERE library_id = ?`, [ref.id])
  version.value++
  void scan(ref)
}

/** Whether a comic's file can be deleted here: folders this app can write to, and a file (not a folder of images). */
function canDeleteFile(c: { library_id: string, format: string }): boolean {
  const ref = libraries.value.find(l => l.ref.id === c.library_id)?.ref
  return !!ref && c.format !== 'images' && !!sourceFor(ref).deleteFile && (ref.kind === 'fsa' || ref.kind === 'native')
}

/** Delete a comic's file from the disk, for good, then from the catalog. False when the reader (or the browser) said no. */
async function deleteComicFile(c: ComicRef): Promise<boolean> {
  const ref = libraries.value.find(l => l.ref.id === c.library_id)?.ref
  const source = ref && sourceFor(ref)
  if (!ref || !source?.deleteFile) throw new Error('This library can’t delete files')
  if (!await source.deleteFile(ref, c.rel_path)) return false
  await need().exec(`DELETE FROM issue WHERE id = ?`, [c.id])
  await refreshLibraries()
  version.value++
  announce(`${c.name} deleted.`)
  return true
}

/** Mark a comic read or unread (by its fingerprint, like all progress). */
async function setRead(c: ComicRef, read: boolean) {
  if (!c.fingerprint) return
  const s = need()
  if (read) {
    await s.exec(`INSERT INTO progress (fingerprint, page_index, panel_index, mode, finished, updated_at) VALUES (?, 0, NULL, 'page', 1, ?)
      ON CONFLICT (fingerprint) DO UPDATE SET finished = 1, updated_at = excluded.updated_at`, [c.fingerprint, new Date().toISOString()])
  } else {
    // Kept as a dated "marked unread", not deleted, so sync carries the choice to other computers (red/blue audit 2).
    await s.exec(`INSERT INTO progress (fingerprint, page_index, panel_index, mode, finished, updated_at) VALUES (?, 0, ?, 'page', 0, ?)
      ON CONFLICT (fingerprint) DO UPDATE SET page_index = 0, panel_index = excluded.panel_index, mode = 'page', finished = 0, updated_at = excluded.updated_at`, [c.fingerprint, UNREAD, new Date().toISOString()])
  }
  version.value++
  announce(`${c.name} marked as ${read ? 'read' : 'unread'}.`)
}

/** Something in the catalog changed (progress, say): pages showing covers load again. */
function changed() {
  version.value++
}

/** One click for every library that needs permission again (design.md §6). In the desktop app: look for missing folders again. */
async function reconnect() {
  const kind = native ? 'native' : 'fsa'
  const waiting = libraries.value.filter(l => l.access !== 'granted' && l.ref.kind === kind).map(l => l.ref)
  const granted = await (native ?? fsa).reconnect(waiting)
  await refreshLibraries()
  version.value++
  if (native) announce(granted.length === waiting.length ? 'The folders are back.' : `${waiting.length - granted.length} ${waiting.length - granted.length === 1 ? 'folder is' : 'folders are'} still missing.`)
  else announce(granted.length === waiting.length ? 'Libraries reconnected.' : `${granted.length} of ${waiting.length} libraries reconnected.`)
}

/**
 * Firefox and Safari: pick one library's folder again (one picker per click).
 * The comics are already in the catalog, so the rescan only looks for changes.
 */
async function pickAgain(ref: LibraryRef): Promise<boolean> {
  const ok = (await sessionSource().reconnect([ref])).length > 0
  await refreshLibraries()
  version.value++
  if (ok) {
    announce(`${ref.name} is connected for this visit.`)
    void scan(ref)
  }
  return ok
}

/** The whole database as a file (design.md §12): progress, the catalog, settings. */
async function exportBackup(): Promise<Blob> {
  return need().exportBackup()
}

/** Replace the database with a backup. Folder connections stay as they are in this browser. */
async function importBackup(file: Blob) {
  // This computer's sync setting stays as it is: a backup (perhaps someone else's) mustn't
  // quietly turn sync on with another code and send this computer's progress there (red/blue audit 2).
  const [sync] = await need().query<{ value_json: string }>(`SELECT value_json FROM settings WHERE key = 'sync'`)
  await need().importBackup(file)
  if (sync) await need().exec(`INSERT INTO settings (key, value_json) VALUES ('sync', ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json`, [sync.value_json])
  else await need().exec(`DELETE FROM settings WHERE key = 'sync'`)
  await refreshLibraries()
  version.value++
}

/** Your progress as a small file to take to another computer (Phase 5 step 3). */
async function exportProgressFile(): Promise<Blob> {
  return new Blob([JSON.stringify(await exportProgress(need()), null, 1)], { type: 'application/json' })
}

/** Merge a progress file from another computer: the newer entry wins for each comic. */
async function importProgressFile(file: Blob): Promise<MergeResult> {
  if (file.size > MAX_PROGRESS_FILE) throw new Error('it’s too big to be a progress file')
  const result = await mergeProgress(need(), parseProgressFile(await file.text()))
  version.value++
  return result
}

/** Download a file the app made (a backup). The desktop app asks where to save it. */
async function download(blob: Blob, name: string): Promise<boolean> {
  if (isDesktop()) return (await useDesktop()).save(blob, name)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
  return true
}

async function takeOver() {
  await lock?.takeOver()
}

export function useCatalog() {
  return {
    db: readonly(db), dbError: readonly(dbError), libraries: readonly(libraries), scanning: readonly(scanning),
    lastScan: readonly(lastScan), version: readonly(version), announcement: readonly(announcement),
    folderMode, folderPaths: readonly(folderPaths), start, scan, changed, exportProgressFile, importProgressFile, hideComic, hiddenCount, showHidden, canDeleteFile, deleteComicFile, setRead, addLibrary, addDemo, credits, renameLibrary, removeLibrary, dismissLastScan, reconnect, pickAgain, takeOver, refreshLibraries, announce, exportBackup, importBackup, download,
    store: () => store,
    sourceFor,
    reader: getReader,
  }
}
