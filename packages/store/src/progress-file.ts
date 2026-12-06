/**
 * The progress file (Phase 5 step 3): your reading progress and reading
 * directions as a small JSON file, to carry between computers with no server.
 *
 * Unlike a backup, loading one **merges**: for each comic (by fingerprint) the
 * newer entry wins, and nothing else changes. "Finished" is never undone by an
 * older or newer entry that isn't finished, as in the reader, except by a newer
 * explicit "mark as unread" (`unread: true`). The file is checked field by
 * field, as anything loaded from outside is (red/blue audits).
 *
 * "Marked as unread" is kept as a progress row at page 0, not finished, whose
 * panel_index is UNREAD (-1; panel_index is otherwise unused while frame view
 * is on hold), so the choice is dated and spreads by sync like any other.
 */
import type { Store } from './store'

export interface ProgressEntry { fingerprint: string, page: number, finished: boolean, updatedAt: string, unread?: boolean }
export interface DirectionEntry { fingerprint: string, rtl: boolean, updatedAt: string }
export interface ProgressFile {
  pulpframe: 'progress'
  version: 1
  exportedAt: string
  progress: ProgressEntry[]
  directions: DirectionEntry[]
  /** Sync only: counts up with each save to the sync service, so an older copy can be told apart (red/blue audit 2). */
  revision?: number
}

/** panel_index of a comic explicitly marked as unread (see the top of this file). */
export const UNREAD = -1
export interface MergeResult { updated: number, unchanged: number, skipped: number }

/** The largest progress file read (a 100,000-comic library is about 15 MB). */
export const MAX_PROGRESS_FILE = 32 << 20
const MAX_ENTRIES = 1_000_000
/** A file's (`fp1-`) or a folder of images' (`fpd-`) fingerprint, exactly (packages/core). */
const FINGERPRINT = /^fp(?:1|d)-\d{1,20}-[0-9a-f]{32}$/
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/

/**
 * This computer's progress as a file. `onlyKnown`: only comics in this catalog
 * (sync's fallback when everything together is too big to save).
 */
export async function exportProgress(store: Store, now = new Date(), { onlyKnown = false } = {}): Promise<ProgressFile> {
  const known = onlyKnown ? ' WHERE fingerprint IN (SELECT fingerprint FROM issue WHERE fingerprint IS NOT NULL)' : ''
  const progress = await store.query<{ fingerprint: string, page_index: number, panel_index: number | null, finished: number, updated_at: string }>(
    `SELECT fingerprint, page_index, panel_index, finished, updated_at FROM progress${known} ORDER BY fingerprint`)
  const directions = await store.query<{ fingerprint: string, rtl: number, updated_at: string }>(
    `SELECT fingerprint, rtl, updated_at FROM comic_pref ORDER BY fingerprint`)
  return {
    pulpframe: 'progress',
    version: 1,
    exportedAt: now.toISOString(),
    progress: progress.map(p => ({ fingerprint: p.fingerprint, page: p.page_index, finished: p.finished === 1, updatedAt: p.updated_at, ...(p.panel_index === UNREAD ? { unread: true } : {}) })),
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
  // A date in the future would win every merge until then: dates are read as
  // times (not compared as text) and anything later than now counts as now.
  const when = (s: unknown) => typeof s === 'string' && ISO.test(s) && !Number.isNaN(Date.parse(s))
  const at = (s: string) => new Date(Math.min(Date.parse(s), now.getTime())).toISOString()
  const fp = (s: unknown) => typeof s === 'string' && FINGERPRINT.test(s)
  let skipped = 0
  const ok = <T>(list: unknown[], test: (e: Record<string, unknown>) => boolean): T[] => list.filter((e) => {
    const good = !!e && typeof e === 'object' && test(e as Record<string, unknown>)
    if (!good) skipped++
    return good
  }) as T[]
  const revision = Number.isSafeInteger(f.revision) && f.revision! >= 0 ? f.revision : undefined
  return {
    pulpframe: 'progress',
    version: 1,
    exportedAt: when(f.exportedAt) ? at(f.exportedAt!) : now.toISOString(),
    progress: ok<Record<string, unknown>>(progress, e => fp(e.fingerprint) && Number.isInteger(e.page) && (e.page as number) >= 0 && (e.page as number) < 100_000 && typeof e.finished === 'boolean' && when(e.updatedAt) && (e.unread === undefined || typeof e.unread === 'boolean'))
      .map(e => ({ fingerprint: e.fingerprint as string, page: e.page as number, finished: e.finished as boolean, updatedAt: at(e.updatedAt as string), ...(e.unread === true ? { unread: true } : {}) })),
    directions: ok<Record<string, unknown>>(directions, e => fp(e.fingerprint) && typeof e.rtl === 'boolean' && when(e.updatedAt))
      .map(e => ({ fingerprint: e.fingerprint as string, rtl: e.rtl as boolean, updatedAt: at(e.updatedAt as string) })),
    ...(revision !== undefined ? { revision } : {}),
    skipped,
  }
}

/** Merge a checked progress file: the newer entry wins, comic by comic, in one transaction. */
export async function mergeProgress(store: Store, file: ProgressFile & { skipped?: number }): Promise<MergeResult> {
  return store.transaction(async (tx) => {
    const have = new Map((await tx.query<{ fingerprint: string, updated_at: string, finished: number, page_index: number, panel_index: number | null }>(
      `SELECT fingerprint, updated_at, finished, page_index, panel_index FROM progress`)).map(r => [r.fingerprint, r]))
    const haveDir = new Map((await tx.query<{ fingerprint: string, updated_at: string }>(
      `SELECT fingerprint, updated_at FROM comic_pref`)).map(r => [r.fingerprint, r.updated_at]))
    let updated = 0
    let unchanged = 0
    const rows: unknown[][] = []
    const unreadRows: unknown[][] = []
    for (const p of file.progress) {
      const h = have.get(p.fingerprint)
      const t = Date.parse(p.updatedAt)
      const ht = h ? Date.parse(h.updated_at) : -Infinity
      // Newer wins. On the same time, the same answer on every computer: finished, then the further page.
      const newer = !h || t > ht || (t === ht && !p.unread && (Number(p.finished) - h.finished || p.page - h.page_index) > 0)
      if (p.unread) {
        // An explicit "mark as unread": a newer one undoes finished.
        if (h && (!newer || (h.panel_index === UNREAD && h.page_index === 0 && h.finished === 0))) { unchanged++; continue }
        updated++
        unreadRows.push([p.fingerprint, UNREAD, p.updatedAt])
        continue
      }
      // Finished elsewhere wins over a place here, but not over a newer "mark as unread" here.
      const finishes = p.finished && h?.finished !== 1 && !(h?.panel_index === UNREAD && ht >= t)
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
    if (unreadRows.length) {
      await tx.execMany(`INSERT INTO progress (fingerprint, page_index, panel_index, mode, finished, updated_at) VALUES (?, 0, ?, 'page', 0, ?)
        ON CONFLICT (fingerprint) DO UPDATE SET page_index = 0, panel_index = excluded.panel_index, mode = 'page', finished = 0, updated_at = excluded.updated_at`, unreadRows)
    }
    const dirRows: unknown[][] = []
    for (const d of file.directions) {
      const h = haveDir.get(d.fingerprint)
      if (h && Date.parse(d.updatedAt) <= Date.parse(h)) { unchanged++; continue }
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
