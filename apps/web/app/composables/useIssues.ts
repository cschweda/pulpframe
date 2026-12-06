/** Reading issues and their covers from the catalog. */
import type { Store } from '@pulpframe/store'

export interface IssueCard {
  id: number
  library_id: string
  rel_path: string
  file_name: string
  format: string
  series: string | null
  number: string | null
  title: string | null
  year: number | null
  page_count: number | null
  fingerprint: string | null
  added_at: string | null
  /** From progress (by fingerprint): the page reached, and whether it's finished. */
  page_index: number | null
  finished: number | null
}

const COLUMNS = `i.id, i.library_id, i.rel_path, i.file_name, i.format, i.series, i.number, i.title, i.year, i.page_count, i.fingerprint, i.added_at,
  p.page_index, p.finished`

/** Issues with their progress. `where` and `order` are SQL over `i` (issue) and `p` (progress). */
export function queryIssues(store: Store, where = '1', params: unknown[] = [], order = 'i.series COLLATE NOCASE, i.volume, CAST(i.number AS REAL), i.number, i.file_name COLLATE NOCASE', limit?: number): Promise<IssueCard[]> {
  return store.query<IssueCard>(`SELECT ${COLUMNS} FROM issue i LEFT JOIN progress p ON p.fingerprint = i.fingerprint
    WHERE ${where} ORDER BY ${order}${limit ? ` LIMIT ${Math.floor(limit)}` : ''}`, params)
}

/** The order of issues within a series. */
const SERIES_ORDER = 'i.volume, CAST(i.number AS REAL), i.number, i.year, i.file_name COLLATE NOCASE, i.id'

/**
 * The issue after this one in its series (Phase 5): by volume, number, year,
 * then file name, across all libraries. Null without a series or at its end.
 * Another copy of the same comic (same fingerprint) is skipped.
 */
export async function nextInSeries(store: Store, issue: { id: number, series: string | null, fingerprint: string | null }): Promise<IssueCard | null> {
  if (!issue.series) return null
  const all = await queryIssues(store, 'i.series = ? COLLATE NOCASE', [issue.series], SERIES_ORDER)
  const at = all.findIndex(i => i.id === issue.id)
  if (at === -1) return null
  return all.slice(at + 1).find(i => !issue.fingerprint || i.fingerprint !== issue.fingerprint) ?? null
}

/**
 * "Up next" on Home: for the series you've finished an issue of most recently,
 * the next issue if you haven't started it. One per series, newest first.
 */
export async function upNext(store: Store, limit = 12): Promise<IssueCard[]> {
  const finished = await queryIssues(store, 'p.finished = 1 AND i.series IS NOT NULL', [], 'p.updated_at DESC', 60)
  const out: IssueCard[] = []
  const series = new Set<string>()
  for (const f of finished) {
    const key = f.series!.toLowerCase()
    if (series.has(key)) continue
    series.add(key)
    const next = await nextInSeries(store, f)
    if (next && !next.finished && !next.page_index && !out.some(o => o.id === next.id)) out.push(next)
    if (out.length >= limit) break
  }
  return out
}

/** "Conan the Barbarian #12 (1971)", or the title, or the file name. */
export function issueName(i: Pick<IssueCard, 'series' | 'number' | 'title' | 'year' | 'file_name'>): string {
  if (i.series) return `${i.series}${i.number !== null ? ` #${i.number}` : ''}${i.year ? ` (${i.year})` : ''}`
  return i.title ?? i.file_name
}

/** How far along: "Unread", "Page 5 of 32", "Finished". */
export function issueProgress(i: Pick<IssueCard, 'page_index' | 'finished' | 'page_count'>): string {
  if (i.finished) return 'Finished'
  if (i.page_index === null || i.page_index === 0) return 'Unread'
  return `Page ${i.page_index + 1}${i.page_count ? ` of ${i.page_count}` : ''}`
}

// Covers: object URLs for the stored thumbnails, made once per issue and fingerprint.
const covers = new Map<string, Promise<string | null>>()
export function coverUrl(store: Store, id: number, fingerprint: string | null): Promise<string | null> {
  const key = `${id}:${fingerprint}`
  let hit = covers.get(key)
  if (!hit) {
    hit = store.query<{ cover_thumb: Uint8Array | null }>(`SELECT cover_thumb FROM issue WHERE id = ?`, [id]).then((rows) => {
      const bytes = rows[0]?.cover_thumb
      return bytes ? URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' })) : null
    }).catch(() => null)
    covers.set(key, hit)
  }
  return hit
}
