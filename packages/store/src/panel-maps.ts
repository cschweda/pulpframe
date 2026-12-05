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
  /** The detector wasn't sure of the panels (worth fixing by hand). */
  uncertain: boolean
  /** No gutters: the stops are groups of balloons, not panels. */
  byBalloons: boolean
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
export type PanelMapInput = Omit<PanelMap, 'updatedAt' | 'views' | 'detectorVersion' | 'uncertain' | 'byBalloons'>
  & Partial<Pick<PanelMap, 'views' | 'detectorVersion' | 'updatedAt' | 'uncertain' | 'byBalloons'>>

export async function savePanelMap(store: Store, m: PanelMapInput): Promise<void> {
  const json = JSON.stringify({
    version: 1,
    wholePage: m.wholePage,
    panels: m.wholePage ? [] : m.panels.map(round),
    views: m.wholePage ? [] : (m.views ?? m.panels).map(round),
    // Optional: rows saved before Phase 2 don't have them.
    ...(m.uncertain ? { uncertain: true } : {}),
    ...(m.byBalloons ? { byBalloons: true } : {}),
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
  const j = JSON.parse(r.panels_json) as { wholePage?: boolean, panels?: PanelBox[], views?: PanelBox[], uncertain?: boolean, byBalloons?: boolean }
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
    uncertain: !!j.uncertain,
    byBalloons: !!j.byBalloons,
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

/** Every saved map, or one comic's, in page order. */
export async function listPanelMaps(store: Store, fingerprint?: string): Promise<PanelMap[]> {
  const rows = fingerprint
    ? await store.query<Row>(`SELECT * FROM panel_map WHERE fingerprint = ? ORDER BY page_index`, [fingerprint])
    : await store.query<Row>(`SELECT * FROM panel_map ORDER BY fingerprint, page_index`)
  return rows.map(fromRow)
}

/** design.md §10 Phase 2: panel maps as a JSON file, keyed by fingerprint and page name. */
export interface PanelMapFile {
  format: 'pulpframe-panel-maps'
  version: 1
  exportedAt: string
  maps: PanelMap[]
}

export async function exportPanelMaps(store: Store, fingerprint?: string): Promise<string> {
  const file: PanelMapFile = { format: 'pulpframe-panel-maps', version: 1, exportedAt: new Date().toISOString(), maps: await listPanelMaps(store, fingerprint) }
  return JSON.stringify(file, null, 1)
}

const isBox = (b: unknown): b is PanelBox => !!b && typeof b === 'object'
  && ['x', 'y', 'w', 'h'].every(k => typeof (b as Record<string, unknown>)[k] === 'number' && Number.isFinite((b as Record<string, number>)[k]))

/**
 * Bring in maps from a file. An edited map replaces a detected one; it
 * replaces an edited one here only with `replaceEdited`. A detected map only
 * fills a page that has none (this device can detect it again anyway).
 */
export async function importPanelMaps(store: Store, json: string, opts: { replaceEdited?: boolean } = {}): Promise<{ added: number, replaced: number, kept: number }> {
  let file: PanelMapFile
  try {
    file = JSON.parse(json) as PanelMapFile
    if (file?.format !== 'pulpframe-panel-maps' || file.version !== 1 || !Array.isArray(file.maps)) throw new Error()
  } catch {
    throw new Error('This file isn\'t a PulpFrame panel-map file')
  }
  const counts = { added: 0, replaced: 0, kept: 0 }
  await store.transaction(async (tx) => {
    for (const m of file.maps) {
      if (typeof m?.fingerprint !== 'string' || !Number.isInteger(m.pageIndex) || typeof m.pageName !== 'string'
        || !Array.isArray(m.panels) || !m.panels.every(isBox) || (m.source !== 'edited' && m.source !== 'auto')) continue
      const here = (await tx.query<{ source: string }>(`SELECT source FROM panel_map WHERE fingerprint = ? AND page_index = ?`, [m.fingerprint, m.pageIndex]))[0]
      const take = !here || (m.source === 'edited' && (here.source === 'auto' || opts.replaceEdited))
      if (!take) { counts.kept++; continue }
      if (here) await tx.exec(`DELETE FROM panel_map WHERE fingerprint = ? AND page_index = ?`, [m.fingerprint, m.pageIndex])
      await savePanelMap(tx, {
        fingerprint: m.fingerprint, pageIndex: m.pageIndex, pageName: m.pageName, wholePage: !!m.wholePage,
        panels: m.panels, views: Array.isArray(m.views) && m.views.length === m.panels.length && m.views.every(isBox) ? m.views : m.panels,
        source: m.source, detectorVersion: m.detectorVersion ?? null, updatedAt: m.updatedAt, uncertain: !!m.uncertain, byBalloons: !!m.byBalloons,
      })
      if (here) counts.replaced++
      else counts.added++
    }
  })
  return counts
}
