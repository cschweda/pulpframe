/**
 * The progress file (Phase 5 step 3): your reading progress and reading
 * directions as a small JSON file, to carry between computers with no server.
 *
 * Unlike a backup, loading one **merges**: for each comic (by fingerprint) the
 * newer entry wins, and nothing else changes. "Finished" is never undone by an
 * older or newer entry that isn't finished, as in the reader. The file is
 * checked field by field, as anything loaded from outside is (red/blue audit).
 */
import type { Store } from './store'

export interface ProgressEntry { fingerprint: string, page: number, finished: boolean, updatedAt: string }
export interface DirectionEntry { fingerprint: string, rtl: boolean, updatedAt: string }
export interface ProgressFile {
  pulpframe: 'progress'
  version: 1
  exportedAt: string
  progress: ProgressEntry[]
  directions: DirectionEntry[]
}
export interface MergeResult { updated: number, unchanged: number, skipped: number }

/** The largest progress file read (a 100,000-comic library is about 15 MB). */
export const MAX_PROGRESS_FILE = 32 << 20
const MAX_ENTRIES = 1_000_000
const FINGERPRINT = /^[\w.:-]{1,200}$/
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/

export async function exportProgress(store: Store, now = new Date()): Promise<ProgressFile> {
  const progress = await store.query<{ fingerprint: string, page_index: number, finished: number, updated_at: string }>(
    `SELECT fingerprint, page_index, finished, updated_at FROM progress ORDER BY fingerprint`)
  const directions = await store.query<{ fingerprint: string, rtl: number, updated_at: string }>(
    `SELECT fingerprint, rtl, updated_at FROM comic_pref ORDER BY fingerprint`)
  return {
    pulpframe: 'progress',
    version: 1,
    exportedAt: now.toISOString(),
    progress: progress.map(p => ({ fingerprint: p.fingerprint, page: p.page_index, finished: p.finished === 1, updatedAt: p.updated_at })),
    directions: directions.map(d => ({ fingerprint: d.fingerprint, rtl: d.rtl === 1, updatedAt: d.updated_at })),
  }
}

/**
 * A progress file read from text, checked. Throws, saying why, if it isn't one;
 * entries that don't make sense are dropped and counted in `skipped`.
 */
export function parseProgressFile(text: string, now = new Date()): ProgressFile & { skipped: number } {
  if (text.length > MAX_PROGRESS_FILE) throw new Error('it’s too big to be a progress file')
  let json: unknown
  try { json = JSON.parse(text) } catch { throw new Error('it isn’t a progress file (not JSON)') }
  const f = json as Partial<ProgressFile> | null
  if (!f || typeof f !== 'object' || f.pulpframe !== 'progress') throw new Error('it isn’t a PulpFrame progress file')
  if (f.version !== 1) throw new Error(`it’s from a newer PulpFrame (version ${String(f.version)})`)
  const progress = Array.isArray(f.progress) ? f.progress : []
  const directions = Array.isArray(f.directions) ? f.directions : []
  if (progress.length + directions.length > MAX_ENTRIES) throw new Error('it lists too many comics')
  // A date far in the future would win every merge for ever.
  const latest = now.getTime() + 24 * 3600_000
  const when = (s: unknown) => typeof s === 'string' && ISO.test(s) && Date.parse(s) <= latest
  const fp = (s: unknown) => typeof s === 'string' && FINGERPRINT.test(s)
  let skipped = 0
  const ok = <T>(list: unknown[], test: (e: Record<string, unknown>) => boolean): T[] => list.filter((e) => {
    const good = !!e && typeof e === 'object' && test(e as Record<string, unknown>)
    if (!good) skipped++
    return good
  }) as T[]
  return {
    pulpframe: 'progress',
    version: 1,
    exportedAt: when(f.exportedAt) ? f.exportedAt! : now.toISOString(),
    progress: ok<ProgressEntry>(progress, e => fp(e.fingerprint) && Number.isInteger(e.page) && (e.page as number) >= 0 && (e.page as number) < 100_000 && typeof e.finished === 'boolean' && when(e.updatedAt)),
    directions: ok<DirectionEntry>(directions, e => fp(e.fingerprint) && typeof e.rtl === 'boolean' && when(e.updatedAt)),
    skipped,
  }
}

/** Merge a checked progress file: the newer entry wins, comic by comic, in one transaction. */
export async function mergeProgress(store: Store, file: ProgressFile & { skipped?: number }): Promise<MergeResult> {
  return store.transaction(async (tx) => {
    const have = new Map((await tx.query<{ fingerprint: string, updated_at: string, finished: number }>(
      `SELECT fingerprint, updated_at, finished FROM progress`)).map(r => [r.fingerprint, r]))
    const haveDir = new Map((await tx.query<{ fingerprint: string, updated_at: string }>(
      `SELECT fingerprint, updated_at FROM comic_pref`)).map(r => [r.fingerprint, r.updated_at]))
    let updated = 0
    let unchanged = 0
    const rows: unknown[][] = []
    for (const p of file.progress) {
      const h = have.get(p.fingerprint)
      const newer = !h || p.updatedAt > h.updated_at
      const finishes = p.finished && h?.finished !== 1
      if (!newer && !finishes) { unchanged++; continue }
      updated++
      rows.push(newer
        ? [p.fingerprint, p.page, p.finished ? 1 : 0, p.updatedAt]
        // Older, but finished where this copy isn't: keep the place here, mark it finished.
        : [p.fingerprint, null, 1, h!.updated_at])
    }
    if (rows.length) {
      await tx.execMany(`INSERT INTO progress (fingerprint, page_index, panel_index, mode, finished, updated_at) VALUES (?, coalesce(?, 0), NULL, 'page', ?, ?)
        ON CONFLICT (fingerprint) DO UPDATE SET page_index = coalesce(?2, progress.page_index), panel_index = NULL, mode = 'page',
          finished = MAX(progress.finished, excluded.finished), updated_at = excluded.updated_at`, rows)
    }
    const dirRows: unknown[][] = []
    for (const d of file.directions) {
      const h = haveDir.get(d.fingerprint)
      if (h && d.updatedAt <= h) { unchanged++; continue }
      updated++
      dirRows.push([d.fingerprint, d.rtl ? 1 : 0, d.updatedAt])
    }
    if (dirRows.length) {
      await tx.execMany(`INSERT INTO comic_pref (fingerprint, rtl, updated_at) VALUES (?, ?, ?)
        ON CONFLICT (fingerprint) DO UPDATE SET rtl = excluded.rtl, updated_at = excluded.updated_at`, dirRows)
    }
    return { updated, unchanged, skipped: file.skipped ?? 0 }
  })
}
