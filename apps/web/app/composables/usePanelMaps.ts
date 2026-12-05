/**
 * Panel maps for the reader (design.md §7.2: detect once, cache, correct).
 * A page's map is the saved one when it was edited or made by the current
 * detector; otherwise the page is detected in the worker and the result saved.
 * Pages ahead of the reader are detected in the background, one at a time.
 */
import { DETECTOR_VERSION } from '@pulpframe/panels'
import { PanelDetector, type PanelResult } from '@pulpframe/panels/client'
import { type PanelBox, type PanelMap, deletePanelMap, loadPanelMap, savePanelMap } from '@pulpframe/store'

export interface PageMap {
  panels: PanelBox[]
  /** What to show for each panel: the panel with its balloons and captions. */
  views: PanelBox[]
  wholePage: boolean
  uncertain: boolean
  byBalloons: boolean
  edited: boolean
}

export interface PageRefForMap {
  fingerprint: string
  pageIndex: number
  pageName: string
  blob: () => Promise<Blob | null>
}

let detector: PanelDetector | null = null
const maps = new Map<string, Promise<PageMap | null>>()
const queue: PageRefForMap[] = []
let working = false

const keyOf = (p: { fingerprint: string, pageIndex: number }) => `${p.fingerprint}:${p.pageIndex}`

function fromSaved(m: PanelMap): PageMap {
  return { panels: m.panels, views: m.views, wholePage: m.wholePage || !m.panels.length, uncertain: m.uncertain, byBalloons: m.byBalloons, edited: m.source === 'edited' }
}

function fromDetection(d: PanelResult): PageMap {
  return { panels: d.panels, views: d.views?.length === d.panels.length ? d.views : d.panels, wholePage: d.wholePage || !d.panels.length, uncertain: d.uncertain, byBalloons: d.byBalloons, edited: false }
}

export function usePanelMaps() {
  const cat = useCatalog()

  function getDetector() {
    return (detector ??= new PanelDetector())
  }

  /** Run the detector on a page image (also for the editor's starting boxes). */
  function detect(blob: Blob): Promise<PanelResult> {
    return getDetector().detect(blob)
  }

  async function compute(p: PageRefForMap): Promise<PageMap | null> {
    const store = cat.store()
    const saved = store ? await loadPanelMap(store, p.fingerprint, p.pageIndex, p.pageName).catch(() => null) : null
    if (saved && (saved.source === 'edited' || saved.detectorVersion === DETECTOR_VERSION)) return fromSaved(saved)
    const blob = await p.blob()
    if (!blob) return null // a PDF page drawn by pdf.js: read whole
    const d = await detect(blob)
    const map = fromDetection(d)
    if (store) {
      await savePanelMap(store, {
        fingerprint: p.fingerprint, pageIndex: p.pageIndex, pageName: p.pageName, wholePage: map.wholePage,
        panels: map.panels, views: map.views, source: 'auto', detectorVersion: d.version, uncertain: d.uncertain, byBalloons: d.byBalloons,
      }).catch(() => {})
    }
    return map
  }

  /** A page's map: from memory, the database, or the detector. */
  function forPage(p: PageRefForMap): Promise<PageMap | null> {
    const k = keyOf(p)
    let m = maps.get(k)
    if (!m) {
      m = compute(p).catch(() => null)
      maps.set(k, m)
    }
    return m
  }

  /** Detect these pages in the background, in order, replacing what was queued before. */
  function ahead(pages: PageRefForMap[]) {
    queue.length = 0
    queue.push(...pages.filter(p => !maps.has(keyOf(p))))
    void pump()
  }

  async function pump() {
    if (working) return
    working = true
    try {
      while (queue.length) {
        const p = queue.shift()!
        if (maps.has(keyOf(p))) continue
        await forPage(p)
        // Let the reader's own requests and the page itself go first.
        await new Promise<void>(r => (window.requestIdleCallback ?? setTimeout)(() => r(), { timeout: 500 } as never))
      }
    } finally {
      working = false
    }
  }

  /** Save the reader's own panels for a page; the reader uses them from now on. */
  async function saveEdit(p: Omit<PageRefForMap, 'blob'>, wholePage: boolean, panels: PanelBox[]): Promise<PageMap> {
    const store = cat.store()
    if (!store) throw new Error('The local database isn\'t open in this tab')
    await savePanelMap(store, { ...p, wholePage: wholePage || !panels.length, panels: wholePage ? [] : panels, source: 'edited', detectorVersion: DETECTOR_VERSION })
    const map: PageMap = { panels: wholePage ? [] : panels, views: wholePage ? [] : panels, wholePage: wholePage || !panels.length, uncertain: false, byBalloons: false, edited: true }
    maps.set(keyOf(p), Promise.resolve(map))
    return map
  }

  /** Drop the reader's panels for a page: the detector's are used again. */
  async function revert(p: PageRefForMap): Promise<PageMap | null> {
    const store = cat.store()
    if (!store) throw new Error('The local database isn\'t open in this tab')
    await deletePanelMap(store, p.fingerprint, p.pageIndex)
    maps.delete(keyOf(p))
    return forPage(p)
  }

  /** Forget what's in memory (after maps are imported or a backup restored). */
  function forget() {
    maps.clear()
    queue.length = 0
  }

  return { forPage, ahead, detect, saveEdit, revert, forget }
}
