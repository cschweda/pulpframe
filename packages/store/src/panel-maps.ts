/**
 * Panel maps (design.md §5, §7): the panels of each page, saved under the
 * file's fingerprint. A map the reader corrected by hand (`edited`) is never
 * replaced by a detected one (`auto`), whatever the detector version.
 */
import type { Store } from './store'

export interface PanelBox { x: number, y: number, w: number, h: number }

export interface PanelMap {
  fingerprint: string
  pageIndex: number
  /** The page's file name inside the archive: matched first, since indexes can shift (§5). */
  pageName: string
  wholePage: boolean
  /** Panels in reading order, fractions of the page (0–1). */
  panels: PanelBox[]
  /** What to show for each panel (panel plus balloons); edited maps show the panels as drawn. */
  views: PanelBox[]
  source: 'auto' | 'edited'
  detectorVersion: string | null
  updatedAt: string
}

interface Row {
  fingerprint: string
  page_index: number
  page_name: string
  panels_json: string
  source: 'auto' | 'edited'
  detector_version: string | null
  updated_at: string
}

const round = (b: PanelBox): PanelBox => ({ x: +b.x.toFixed(4), y: +b.y.toFixed(4), w: +b.w.toFixed(4), h: +b.h.toFixed(4) })

/** Save a page's panels. A detected map never replaces an edited one. */
export async function savePanelMap(store: Store, m: Omit<PanelMap, 'updatedAt' | 'views' | 'detectorVersion'> & { views?: PanelBox[], detectorVersion?: string | null, updatedAt?: string }): Promise<void> {
  const json = JSON.stringify({
    version: 1,
    wholePage: m.wholePage,
    panels: m.wholePage ? [] : m.panels.map(round),
    views: m.wholePage ? [] : (m.views ?? m.panels).map(round),
  })
  await store.exec(`
    INSERT INTO panel_map (fingerprint, page_index, page_name, panels_json, source, detector_version, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (fingerprint, page_index) DO UPDATE SET
      page_name = excluded.page_name, panels_json = excluded.panels_json, source = excluded.source,
      detector_version = excluded.detector_version, updated_at = excluded.updated_at
    WHERE excluded.source = 'edited' OR panel_map.source = 'auto'`,
  [m.fingerprint, m.pageIndex, m.pageName, json, m.source, m.detectorVersion ?? null, m.updatedAt ?? new Date().toISOString()])
}

function fromRow(r: Row): PanelMap {
  const j = JSON.parse(r.panels_json) as { wholePage?: boolean, panels?: PanelBox[], views?: PanelBox[] }
  const panels = j.panels ?? []
  return {
    fingerprint: r.fingerprint,
    pageIndex: r.page_index,
    pageName: r.page_name,
    wholePage: !!j.wholePage,
    panels,
    views: j.views?.length === panels.length ? j.views : panels,
    source: r.source,
    detectorVersion: r.detector_version,
    updatedAt: r.updated_at,
  }
}

/** The map for one page: by page name first (§5), then by position. */
export async function loadPanelMap(store: Store, fingerprint: string, pageIndex: number, pageName: string): Promise<PanelMap | null> {
  const byName = await store.query<Row>(`SELECT * FROM panel_map WHERE fingerprint = ? AND page_name = ? ORDER BY page_index = ? DESC LIMIT 1`, [fingerprint, pageName, pageIndex])
  if (byName[0]) return fromRow(byName[0])
  const byIndex = await store.query<Row>(`SELECT * FROM panel_map WHERE fingerprint = ? AND page_index = ?`, [fingerprint, pageIndex])
  return byIndex[0] ? fromRow(byIndex[0]) : null
}

/** Forget a page's map (back to detection). */
export async function deletePanelMap(store: Store, fingerprint: string, pageIndex: number): Promise<void> {
  await store.exec(`DELETE FROM panel_map WHERE fingerprint = ? AND page_index = ?`, [fingerprint, pageIndex])
}
