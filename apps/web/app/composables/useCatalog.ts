/**
 * The app's catalog: the local database (one owning tab, design.md §12),
 * the libraries (FsaSource, §6), the shared archive reader, and scanning.
 * One instance for the whole app.
 */
import { ComicReader } from '@pulpframe/archive/client'
import { type ScanProgress, type ScanResult, scanLibrary } from '@pulpframe/core'
import { type AccessState, FsaSource, HttpSource, type LibraryRef, type LibrarySource, SessionSource, pickFolderWithInput, supportsFolderPicker } from '@pulpframe/sources'
import { OpfsStore, type Ownership, TabLock } from '@pulpframe/store'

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

let store: OpfsStore | null = null
let lock: TabLock | null = null
let reader: ComicReader | null = null
const fsa = new FsaSource()
let session: SessionSource | null = null
let http: HttpSource | null = null
/** Firefox and Safari: folders picked for this visit only (design.md §6). */
function sessionSource(): SessionSource {
  return (session ??= new SessionSource(pickFolderWithInput, localStorage))
}
/** How this browser picks folders: kept (Chrome, Edge) or for this visit (Firefox, Safari). */
const folderMode = (): 'kept' | 'session' => supportsFolderPicker() ? 'kept' : 'session'
function folderSource(): LibrarySource {
  return folderMode() === 'kept' ? fsa : sessionSource()
}
/** The read-only libraries served over HTTP (the demo). */
function httpSource(): HttpSource {
  return (http ??= new HttpSource(new URL(useRuntimeConfig().public.demoUrl as string, location.href).href, localStorage))
}
/** The source that reads a library: folders on disk, or files over HTTP. */
function sourceFor(ref: LibraryRef): LibrarySource {
  return ref.kind === 'http' ? httpSource() : ref.kind === 'session' ? sessionSource() : fsa
}
let started: Promise<void> | null = null

function announce(text: string) {
  announcement.value = ''
  // A fresh string each time, so screen readers repeat a message that hasn't changed.
  setTimeout(() => { announcement.value = text }, 30)
}

async function refreshLibraries() {
  const refs = [...supportsFolderPicker() ? await fsa.list() : [], ...await sessionSource().list(), ...await httpSource().list()]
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
    if (typeof navigator.storage?.getDirectory !== 'function' || !('locks' in navigator) || typeof Worker === 'undefined') { db.value = 'unsupported'; return }
    lock = new TabLock({
      onAcquired: async () => {
        try {
          store = (await OpfsStore.open()).store
        } catch (e) {
          db.value = 'error'
          dbError.value = (e as Error).message
          throw e
        }
        await refreshLibraries()
        version.value++
      },
      onLost: async () => { await store?.close(); store = null },
      onChange: (s) => { db.value = s },
    })
    await lock.start().catch(() => {})
  })()
  return started
}

function getReader(): ComicReader {
  return (reader ??= new ComicReader())
}

function need(): OpfsStore {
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

/** Forget a library. Its files are never touched; progress stays under each comic's fingerprint. */
async function removeLibrary(ref: LibraryRef) {
  await need().exec(`DELETE FROM library WHERE id = ?`, [ref.id])
  await sourceFor(ref).remove(ref)
  await refreshLibraries()
  version.value++
  announce(`${ref.name} removed from PulpFrame. Its files are untouched.`)
}

/** One click for every library that needs permission again (design.md §6). */
async function reconnect() {
  const waiting = libraries.value.filter(l => l.access !== 'granted' && l.ref.kind === 'fsa').map(l => l.ref)
  const granted = await fsa.reconnect(waiting)
  await refreshLibraries()
  version.value++
  announce(granted.length === waiting.length ? 'Libraries reconnected.' : `${granted.length} of ${waiting.length} libraries reconnected.`)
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

/** The whole database as a file (design.md §12): progress, panel corrections, the catalog, settings. */
async function exportBackup(): Promise<Blob> {
  return need().exportBackup()
}

/** Replace the database with a backup. Folder connections stay as they are in this browser. */
async function importBackup(file: Blob) {
  await need().importBackup(file)
  await refreshLibraries()
  version.value++
}

/** Download a file the app made (a backup, panel maps). */
function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}

async function takeOver() {
  await lock?.takeOver()
}

export function useCatalog() {
  return {
    db: readonly(db), dbError: readonly(dbError), libraries: readonly(libraries), scanning: readonly(scanning),
    lastScan: readonly(lastScan), version: readonly(version), announcement: readonly(announcement),
    folderMode, start, scan, addLibrary, addDemo, credits, renameLibrary, removeLibrary, reconnect, pickAgain, takeOver, refreshLibraries, announce, exportBackup, importBackup, download,
    store: () => store,
    sourceFor,
    reader: getReader,
  }
}
