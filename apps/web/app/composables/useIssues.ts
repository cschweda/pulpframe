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
