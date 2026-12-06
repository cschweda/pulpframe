/**
 * Library scanning (design.md §5, §6). Walk the library, then compare with
 * the catalog: files whose path, size and modification time are unchanged
 * aren't touched; the rest are fingerprinted, and only comics that are new,
 * or whose bytes changed at the same path, are opened. Matching follows §5:
 * fingerprint first (renamed or moved), then path plus pages (re-tagged:
 * progress and panel maps move to the new fingerprint), else new.
 *
 * Everything that touches files is passed in, so this runs the same in the
 * browser (FsaSource + the archive worker) and in tests.
 */
import { relinkFingerprint, type Store } from '@pulpframe/store'
import { type CatalogFile, fingerprint, matchRescan, pageNamesKey } from './fingerprint'
import type { ComicFile } from './range-file'
import { issueMetadata, parseComicInfo } from './metadata'

/** A comic file (or folder of images) found by the walk. */
export interface ScanEntry {
  relPath: string
  name: string
  format: string
  size: number
  mtime: number
}

export interface Inspected {
  pageNames: string[]
  comicInfo: string | null
  cover: Blob | null
  /** A ZIP of comics, not a comic: skipped by the scan. */
  collection?: boolean
}

export interface ScanLibrary { id: string, name: string, kind: string }

export interface ScanProgress {
  phase: 'walking' | 'checking' | 'reading' | 'saving'
  /** Comics found by the walk so far. */
  found: number
  /** Of the comics that needed work, how many are done. */
  done: number
  total: number
  current?: string
}

export interface ScanResult {
  found: number
  unchanged: number
  added: number
  /** Same comic, new path. */
  moved: number
  /** Same path and pages, new bytes (tagged): its progress and panel maps were moved over. */
  relinked: number
  /** Same path, different comic. */
  replaced: number
  removed: number
  failed: { relPath: string, error: string }[]
  ms: number
}

export interface ScanDeps {
  store: Store
  entries: AsyncIterable<ScanEntry>
  /** The comic's bytes: one file, or a folder's images. */
  open: (entry: ScanEntry) => Promise<ComicFile | ComicFile[]>
  inspect: (file: ComicFile | ComicFile[], entry: ScanEntry) => Promise<Inspected>
  fingerprint?: (file: ComicFile | ComicFile[]) => Promise<string>
  onProgress?: (p: ScanProgress) => void
  /** How many comics are read at once. */
  concurrency?: number
  now?: () => string
}

interface Row { id: number, rel_path: string, size: number, mtime: number, fingerprint: string | null, pages_key: string | null }

/** A folder of images: its page names and sizes, plus the first image's fingerprint. */
export async function fingerprintFiles(files: ComicFile[]): Promise<string> {
  const sorted = [...files].sort((a, b) => (a.name < b.name ? -1 : 1))
  const list = sorted.map(f => `${f.name}\t${f.size}`).join('\n')
  const first = sorted[0] ? await fingerprint(sorted[0]) : ''
  const data = new TextEncoder().encode(`${list}\n${first}`)
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('')
  return `fpd-${sorted.reduce((n, f) => n + f.size, 0)}-${hash}`
}

const defaultFingerprint = (f: ComicFile | ComicFile[]) => Array.isArray(f) ? fingerprintFiles(f) : fingerprint(f)

/** Run `fn` over `items`, `n` at a time. */
async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>) {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]!)
  }))
}

export async function scanLibrary(deps: ScanDeps, library: ScanLibrary): Promise<ScanResult> {
  const t0 = performance.now()
  const { store } = deps
  const now = deps.now ?? (() => new Date().toISOString())
  const fp = deps.fingerprint ?? defaultFingerprint
  const progress = (p: ScanProgress) => deps.onProgress?.(p)
  const result: ScanResult = { found: 0, unchanged: 0, added: 0, moved: 0, relinked: 0, replaced: 0, removed: 0, failed: [], ms: 0 }

  await store.exec(`INSERT INTO library (id, name, kind, added_at) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name`, [library.id, library.name, library.kind, now()])
  const rows = await store.query<Row>(`SELECT id, rel_path, size, mtime, fingerprint, pages_key FROM issue WHERE library_id = ?`, [library.id])
  const byPath = new Map(rows.map(r => [r.rel_path, r]))
  // Comics the reader removed from PulpFrame (the cover menu): left out, as if not there.
  const hidden = new Set((await store.query<{ rel_path: string }>(`SELECT rel_path FROM hidden_comic WHERE library_id = ?`, [library.id])).map(h => h.rel_path))

  // 1. Walk. Same path, size and time: unchanged, nothing read.
  const seen: { entry: ScanEntry, row?: Row }[] = []
  const changed: ScanEntry[] = []
  for await (const entry of deps.entries) {
    if (hidden.has(entry.relPath)) continue
    const row = byPath.get(entry.relPath)
    seen.push({ entry, row })
    if (!(row?.fingerprint && row.size === entry.size && row.mtime === entry.mtime)) changed.push(entry)
    result.found = seen.length
    if (seen.length % 25 === 0) progress({ phase: 'walking', found: seen.length, done: 0, total: 0 })
  }

  // 2. Fingerprint what changed (a few KB of each file).
  const fps = new Map<string, string>()
  const files = new Map<string, ComicFile | ComicFile[]>()
  let done = 0
  await pool(changed, deps.concurrency ?? 3, async (entry) => {
    progress({ phase: 'checking', found: result.found, done, total: changed.length, current: entry.relPath })
    try {
      const file = await deps.open(entry)
      files.set(entry.relPath, file)
      fps.set(entry.relPath, await fp(file))
    } catch (e) {
      result.failed.push({ relPath: entry.relPath, error: (e as Error).message })
    }
    done++
  })

  // 3. Match (§5): pages are compared later, only for same-path changes.
  const known: CatalogFile[] = rows.filter(r => r.fingerprint).map(r => ({ relPath: r.rel_path, fingerprint: r.fingerprint!, pagesKey: r.pages_key }))
  const failedPaths = new Set(result.failed.map(f => f.relPath))
  const found: CatalogFile[] = seen.filter(s => !failedPaths.has(s.entry.relPath)).map(({ entry, row }) => ({
    relPath: entry.relPath,
    fingerprint: fps.get(entry.relPath) ?? row!.fingerprint!,
    pagesKey: fps.has(entry.relPath) ? null : row!.pages_key,
  }))
  const entryAt = new Map(seen.map(s => [s.entry.relPath, s.entry]))
  const matches = matchRescan(known, found)
  // A file that failed to read keeps its row (it may be locked or mid-copy).
  // A row at a path that holds a file now isn't "removed": that file moved
  // or was added there, and its own match takes care of the row.
  const removed = matches.filter(m => m.kind === 'removed' && !failedPaths.has(m.file.relPath) && !entryAt.has(m.file.relPath))

  // Rows in a file's place that aren't moved away: updated in place.
  const toRead = matches.filter(m => m.kind === 'added' || m.kind === 'replaced')
  done = 0
  progress({ phase: 'reading', found: result.found, done, total: toRead.length })

  for (const m of matches) {
    const entry = entryAt.get(m.file.relPath)
    if (m.kind === 'unchanged') {
      result.unchanged++
      // Same bytes, new time or size reading (copied back, touched): just refresh.
      if (entry && fps.has(entry.relPath)) await store.exec(`UPDATE issue SET size = ?, mtime = ? WHERE library_id = ? AND rel_path = ?`, [entry.size, entry.mtime, library.id, entry.relPath])
    } else if (m.kind === 'moved') {
      result.moved++
      const from = byPath.get(m.from)!
      await store.transaction(async (tx) => {
        // A different file may sit at the new path already (rare): it's replaced.
        await tx.exec(`DELETE FROM issue WHERE library_id = ? AND rel_path = ? AND id != ?`, [library.id, entry!.relPath, from.id])
        await tx.exec(`UPDATE issue SET rel_path = ?, file_name = ?, size = ?, mtime = ? WHERE id = ?`, [entry!.relPath, entry!.name, entry!.size, entry!.mtime, from.id])
      })
    }
  }

  // 4. Read the new and replaced comics: pages, ComicInfo.xml, cover.
  await pool(toRead, deps.concurrency ?? 3, async (m) => {
    const entry = entryAt.get(m.file.relPath)!
    progress({ phase: 'reading', found: result.found, done, total: toRead.length, current: entry.relPath })
    try {
      const info = await deps.inspect(files.get(entry.relPath)!, entry)
      if (info.collection) throw new Error('A ZIP of comics, not a comic: open it from the reader')
      if (!info.pageNames.length) throw new Error('No pages found')
      const pagesKey = await pageNamesKey(info.pageNames)
      const meta = issueMetadata(entry.name, entry.relPath, info.comicInfo)
      const comicInfo = info.comicInfo ? parseComicInfo(info.comicInfo) : null
      const cover = info.cover ? new Uint8Array(await info.cover.arrayBuffer()) : null
      const old = m.kind === 'replaced' ? m.oldFingerprint : null
      // Only a replaced file updates the row at its path; an added one may sit
      // where a moved file used to be, and that row has moved with it.
      const row = m.kind === 'replaced' ? byPath.get(entry.relPath) : undefined
      const retagged = !!old && !!row?.pages_key && row.pages_key === pagesKey
      const values = [
        entry.name, entry.size, entry.mtime, m.file.fingerprint, entry.format, info.pageNames.length,
        meta.series, meta.number, meta.title, meta.year, meta.volume, meta.publisher ?? null,
        cover, comicInfo ? JSON.stringify(comicInfo) : null, meta.rtl ? 1 : 0, pagesKey,
      ]
      await store.transaction(async (tx) => {
        if (retagged) await relinkFingerprint(tx, old!, m.file.fingerprint, now())
        if (row) {
          await tx.exec(`UPDATE issue SET file_name = ?, size = ?, mtime = ?, fingerprint = ?, format = ?, page_count = ?,
            series = ?, number = ?, title = ?, year = ?, volume = ?, publisher = ?, cover_thumb = ?, comicinfo_json = ?, rtl = ?, pages_key = ?
            WHERE id = ?`, [...values, row.id])
        } else {
          await tx.exec(`INSERT INTO issue (file_name, size, mtime, fingerprint, format, page_count,
            series, number, title, year, volume, publisher, cover_thumb, comicinfo_json, rtl, pages_key, library_id, rel_path, added_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [...values, library.id, entry.relPath, now()])
        }
      })
      if (retagged) result.relinked++
      else if (row) result.replaced++
      else result.added++
    } catch (e) {
      result.failed.push({ relPath: entry.relPath, error: (e as Error).message })
    }
    done++
  })

  // 5. Gone from the folder: dropped from the catalog. Progress and panel
  //    maps stay under the fingerprint, so they come back with the file.
  progress({ phase: 'saving', found: result.found, done, total: toRead.length })
  for (const m of removed) {
    await store.exec(`DELETE FROM issue WHERE library_id = ? AND rel_path = ?`, [library.id, m.file.relPath])
    result.removed++
  }
  await store.exec(`UPDATE library SET last_scanned_at = ? WHERE id = ?`, [now(), library.id])
  result.ms = Math.round(performance.now() - t0)
  return result
}
