<script setup lang="ts">
import { type OpenedComic } from '@pulpframe/archive'
import { ComicReader } from '@pulpframe/archive/client'
import { fingerprint } from '@pulpframe/core'
import { type Box, type PageLabel, type PageScore, defaultReadingOrder, labelFileName, normalizeBox, parseLabel, scorePage, summarize } from '@pulpframe/panels'
import { PanelDetector, type PanelResult } from '@pulpframe/panels/client'
import { OpfsStore, TabLock, deletePanelMap, loadPanelMap, savePanelMap, type Ownership } from '@pulpframe/store'

useHead({ title: 'Panel detection · PulpFrame spike' })

/** Where a page's saved panels live: the comic's fingerprint (an image's own, for loose images) and the page. */
interface PageKey { fingerprint: string, pageIndex: number, pageName: string }
interface Page { name: string, load: () => Promise<Blob | null>, key: (blob: Blob) => Promise<PageKey> }
/**
 * `det` is what the reader uses: the detector's result, or the reader's own
 * correction laid over it. `detected` is always the detector's.
 */
interface Shown { name: string, url: string, det: PanelResult, detected: PanelResult, edited: boolean, key: PageKey, label: PageLabel | null, score: PageScore | null }

const config = useRuntimeConfig().public as { panelPages: string[], panelLabels: string[] }
const demoPages = config.panelPages
const labelled = new Set(config.panelLabels)

const pages = ref<Page[]>([])
const source = ref('')
const index = ref(0)
const shown = ref<Shown | null>(null)
const busy = ref(false)
const error = ref('')
const mode = ref<'guided' | 'debug' | 'edit'>('guided')
const matte = ref<'black' | 'white'>('black')
const panel = ref(-1) // -1: the whole page
const announce = ref('')
const all = ref<{ summary: ReturnType<typeof summarize>, rows: (PageScore & { ms: number })[] } | null>(null)

let detector: PanelDetector | null = null
let store: OpfsStore | null = null
let lock: TabLock | null = null
const storeState = ref<Ownership | 'starting'>('starting')
let reader: ComicReader | null = null
let comic: OpenedComic | null = null
const cache = new Map<string, Shown>()

onMounted(async () => {
  detector = new PanelDetector()
  // Saved corrections live in the local database; one tab owns it at a time.
  lock = new TabLock({
    onAcquired: async () => { store = (await OpfsStore.open()).store },
    onLost: async () => { await store?.close(); store = null },
    onChange: (st) => { storeState.value = st },
  })
  const locked = lock.start().catch(() => { storeState.value = 'elsewhere' as Ownership })
  // Wait briefly for the database, so saved corrections apply to the first page.
  await Promise.race([locked, new Promise(r => setTimeout(r, 1500))])
  if (demoPages.length) {
    // ?page=N&panel=M (1-based) opens a test page at a panel; ?view=debug or ?view=edit opens that view.
    const q = useRoute().query
    if (q.view === 'debug' || q.view === 'edit') mode.value = q.view
    useDemo(Number(q.page ?? 1) - 1, Number(q.panel ?? 0) - 1)
  }
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  detector?.terminate()
  reader?.terminate()
  window.removeEventListener('keydown', onKey)
  for (const s of cache.values()) URL.revokeObjectURL(s.url)
  lock?.stop()
  void store?.close()
})

async function labelFor(name: string): Promise<PageLabel | null> {
  const file = labelFileName(name)
  if (!labelled.has(file)) return null
  try { return parseLabel(await (await fetch(`/panel-labels/${encodeURIComponent(file)}`)).text()) } catch { return null }
}

function setPages(list: Page[], what: string, startPage = 0, startPanel = -1) {
  for (const s of cache.values()) URL.revokeObjectURL(s.url)
  cache.clear()
  pages.value = list
  source.value = what
  all.value = null
  void show(Math.min(Math.max(0, startPage), list.length - 1)).then(() => {
    const n = shown.value?.det.panels.length ?? 0
    if (startPanel >= 0 && startPanel < n) { panel.value = startPanel; say() }
  })
}

function useDemo(startPage = 0, startPanel = -1) {
  setPages(demoPages.map(name => ({ name, load: async () => (await fetch(`/panel-test/${encodeURIComponent(name)}`)).blob(), key: imageKey(name) })), 'Public-domain test pages', startPage, startPanel)
}

function pickImages(ev: Event) {
  const files = [...((ev.target as HTMLInputElement).files ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
  if (files.length) setPages(files.map(f => ({ name: f.name, load: async () => f, key: imageKey(f.name) })), `${files.length} images`)
}

/** A loose image is its own "comic" of one page. */
const imageKey = (name: string) => async (blob: Blob): Promise<PageKey> => ({ fingerprint: await fingerprint(blob), pageIndex: 0, pageName: name })

async function pickComic(ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0]
  if (!file) return
  error.value = ''
  reader ??= new ComicReader()
  if (comic) await reader.close(comic.id)
  try {
    const opened = await reader.open(file)
    if (opened.kind === 'collection') { error.value = 'That is a ZIP of comics; open one comic from it at /archive.'; return }
    comic = opened
    const c = opened
    const fp = fingerprint(file)
    setPages(c.pages.map(p => ({
      name: p.path.split('/').pop()!,
      // Drawn PDF pages have no image bytes; the spike skips them.
      load: async () => p.render ? null : (await reader!.page(c.id, p.index)).blob,
      key: async () => ({ fingerprint: await fp, pageIndex: p.index, pageName: p.path }),
    })), file.name)
  } catch (e) {
    error.value = (e as Error).message
  }
}

async function detectPage(i: number): Promise<Shown | null> {
  const p = pages.value[i]
  if (!p) return null
  const key = `${source.value}/${i}`
  const hit = cache.get(key)
  if (hit) return hit
  const blob = await p.load()
  if (!blob) return null
  const [det, label, pageKey] = await Promise.all([detector!.detect(blob), source.value.startsWith('Public') ? labelFor(p.name) : Promise.resolve(null), p.key(blob)])
  const s: Shown = { name: p.name, url: URL.createObjectURL(blob), det, detected: det, edited: false, key: pageKey, label, score: label ? scorePage(label, det) : null }
  const saved = store ? await loadPanelMap(store, pageKey.fingerprint, pageKey.pageIndex, pageKey.pageName).catch(() => null) : null
  if (saved?.source === 'edited') applyEdit(s, saved.wholePage, saved.panels)
  cache.set(key, s)
  return s
}

/** Lay the reader's own panels over the detector's result. */
function applyEdit(s: Shown, wholePage: boolean, panels: Box[]) {
  s.edited = true
  s.det = {
    ...s.detected,
    wholePage: wholePage || !panels.length,
    panels: wholePage ? [] : panels,
    views: wholePage ? [] : panels, // drawn by hand around the balloons: shown as drawn
    uncertain: false,
    byBalloons: false,
    reason: wholePage ? 'you chose the whole page' : `${panels.length} panels, corrected by you`,
  }
}

async function show(i: number, startAt: 'whole' | 'first' | 'last' = 'whole') {
  if (i < 0 || i >= pages.value.length) return
  busy.value = true
  error.value = ''
  try {
    const s = await detectPage(i)
    index.value = i
    free.value = null
    if (!s) { shown.value = null; error.value = 'This page is drawn by pdf.js; panel view skips it in the spike.'; return }
    shown.value = s
    const n = s.det.panels.length
    panel.value = startAt === 'first' && n ? 0 : startAt === 'last' && n ? n - 1 : -1
    say()
    void detectPage(i + 1) // detect ahead of the reader (§7.2)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

function say() {
  const s = shown.value
  if (!s) return
  const n = s.det.panels.length
  announce.value = panel.value < 0
    ? `Page ${index.value + 1} of ${pages.value.length}${n ? `, ${n} panels` : ', read as a whole page'}`
    : `Panel ${panel.value + 1} of ${n}, page ${index.value + 1}`
}

function next() {
  free.value = null
  const n = shown.value?.det.panels.length ?? 0
  if (panel.value < n - 1) { panel.value++; say() }
  else void show(index.value + 1, 'whole') // the whole next page first, then its panels
}
function prev() {
  free.value = null
  if (panel.value > 0) { panel.value--; say() }
  else if (panel.value === 0) { panel.value = -1; say() }
  else void show(index.value - 1, 'last')
}
function onKey(e: KeyboardEvent) {
  if (mode.value !== 'guided' || (e.target as HTMLElement).closest('input, select, textarea')) return
  if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); next() }
  if (e.key === 'ArrowLeft') { e.preventDefault(); prev() }
  const { w, h } = stageSize.value
  if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomAt(w / 2, h / 2, 1.25) }
  if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomAt(w / 2, h / 2, 0.8) }
  if (e.key === '0') { e.preventDefault(); resetView() }
}

// --- Guided view: the page stays one <img>; a CSS transform moves between panels ---

const stage = ref<HTMLElement>()
const stageSize = ref({ w: 800, h: 600 })
let ro: ResizeObserver | null = null
watch(stage, (el) => {
  ro?.disconnect()
  if (!el) return
  ro = new ResizeObserver(([e]) => { stageSize.value = { w: e!.contentRect.width, h: e!.contentRect.height } })
  ro.observe(el)
})
onBeforeUnmount(() => ro?.disconnect())

/** Where the page sits when the reader has moved it by hand; null follows the panels. */
const free = ref<{ scale: number, tx: number, ty: number } | null>(null)
const dragging = ref(false)

/** The box to zoom to for a panel: its view (panel plus balloons and captions). */
function viewOf(s: Shown, i: number): Box | undefined {
  return s.det.views?.[i] ?? s.det.panels[i]
}

const view = computed(() => {
  const s = shown.value
  if (!s) return null
  const { w: W, h: H } = stageSize.value
  const ar = s.det.width / s.det.height
  // The page fitted to the stage: this is "scale 1".
  const dw = Math.min(W, H * ar), dh = dw / ar
  const box: Box | undefined = panel.value >= 0 ? viewOf(s, panel.value) : undefined
  let scale = 1, tx = (W - dw) / 2, ty = (H - dh) / 2
  if (box) {
    const pad = 1.03
    const pw = box.w * dw, ph = box.h * dh
    scale = Math.min(W / (pw * pad), H / (ph * pad))
    tx = W / 2 - scale * (box.x * dw + pw / 2)
    ty = H / 2 - scale * (box.y * dh + ph / 2)
  }
  if (free.value) ({ scale, tx, ty } = free.value)
  return { dw, dh, box, scale, tx, ty, transform: `translate(${tx}px, ${ty}px) scale(${scale})` }
})

// Mouse: drag to move the page, wheel to zoom, double-click a panel to go to it.
const MIN_SCALE = 0.5, MAX_SCALE = 12
function stagePoint(e: { clientX: number, clientY: number }) {
  const r = stage.value!.getBoundingClientRect()
  return { x: e.clientX - r.left, y: e.clientY - r.top }
}
function zoomAt(x: number, y: number, factor: number) {
  const v = view.value
  if (!v) return
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale * factor))
  const f = scale / v.scale
  free.value = { scale, tx: x - (x - v.tx) * f, ty: y - (y - v.ty) * f }
}
function onWheel(e: WheelEvent) {
  e.preventDefault()
  const { x, y } = stagePoint(e)
  // Pixel deltas from trackpads, line deltas from mouse wheels.
  const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY
  zoomAt(x, y, Math.exp(-dy * 0.0015))
}
let drag: { id: number, x: number, y: number, tx: number, ty: number, scale: number } | null = null
function onPointerDown(e: PointerEvent) {
  if (e.button !== 0 || !view.value) return
  const v = view.value
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, tx: v.tx, ty: v.ty, scale: v.scale }
}
function onPointerMove(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.id) return
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y
  if (!dragging.value && Math.hypot(dx, dy) < 4) return
  if (!dragging.value) { dragging.value = true; stage.value?.setPointerCapture(e.pointerId) }
  free.value = { scale: drag.scale, tx: drag.tx + dx, ty: drag.ty + dy }
}
function onPointerUp(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.id) return
  drag = null
  dragging.value = false
}
function onDoubleClick(e: MouseEvent) {
  const s = shown.value, v = view.value
  if (!s || !v) return
  const { x, y } = stagePoint(e)
  const px = (x - v.tx) / v.scale / v.dw, py = (y - v.ty) / v.scale / v.dh
  // The smallest panel under the pointer; outside every panel, the whole page.
  let hit = -1
  s.det.panels.forEach((b, i) => {
    if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h && (hit < 0 || b.w * b.h < s.det.panels[hit]!.w * s.det.panels[hit]!.h)) hit = i
  })
  free.value = null
  panel.value = hit
  say()
}
function resetView() {
  free.value = null
}

// --- Fix panels: the reader's own boxes, saved by fingerprint (§7 "Correct") ---

const draft = ref<Box[]>([])
const draftWhole = ref(false)
const selected = ref(-1)
const editMsg = ref('')
const editLayer = ref<HTMLElement>()
const MIN_BOX = 0.02

function startEdit() {
  const s = shown.value
  if (!s) return
  // Start from the current panels; on an uncertain page, from the detector's guesses.
  draft.value = (s.det.panels.length && !s.det.byBalloons ? s.det.views ?? s.det.panels : s.detected.candidates).map(b => ({ ...b }))
  draftWhole.value = s.edited && s.det.wholePage
  selected.value = -1
  editMsg.value = ''
  mode.value = 'edit'
}
watch(mode, (m) => { if (m === 'edit' && shown.value) startEdit() })
// A different page (not the same page with saved panels): start again from its panels.
watch(() => shown.value?.url, () => { if (mode.value === 'edit') startEdit() })

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
function layerPoint(e: { clientX: number, clientY: number }) {
  const r = editLayer.value!.getBoundingClientRect()
  return { x: clamp01((e.clientX - r.left) / r.width), y: clamp01((e.clientY - r.top) / r.height) }
}
let edit: { kind: 'draw' | 'move' | 'corner', i: number, corner?: string, start: { x: number, y: number }, orig: Box } | null = null
function onEditDown(e: PointerEvent) {
  if (e.button !== 0 || draftWhole.value) return
  const t = e.target as HTMLElement
  const pt = layerPoint(e)
  const corner = t.dataset.corner
  const boxEl = t.closest<HTMLElement>('[data-box]')
  if (t.closest('button')) return
  if (corner && boxEl) {
    const i = Number(boxEl.dataset.box)
    edit = { kind: 'corner', i, corner, start: pt, orig: { ...draft.value[i]! } }
  } else if (boxEl) {
    const i = Number(boxEl.dataset.box)
    edit = { kind: 'move', i, start: pt, orig: { ...draft.value[i]! } }
  } else {
    draft.value.push({ x: pt.x, y: pt.y, w: 0, h: 0 })
    edit = { kind: 'draw', i: draft.value.length - 1, start: pt, orig: { x: pt.x, y: pt.y, w: 0, h: 0 } }
  }
  selected.value = edit.i
  editLayer.value!.setPointerCapture(e.pointerId)
  e.preventDefault()
}
function onEditMove(e: PointerEvent) {
  if (!edit) return
  const pt = layerPoint(e)
  const o = edit.orig
  const dx = pt.x - edit.start.x, dy = pt.y - edit.start.y
  let b: Box
  if (edit.kind === 'draw') {
    b = { x: Math.min(pt.x, edit.start.x), y: Math.min(pt.y, edit.start.y), w: Math.abs(dx), h: Math.abs(dy) }
  } else if (edit.kind === 'move') {
    b = { ...o, x: clamp01(Math.min(o.x + dx, 1 - o.w)), y: clamp01(Math.min(o.y + dy, 1 - o.h)) }
  } else {
    let x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h
    if (edit.corner!.includes('l')) x0 = Math.min(x1 - MIN_BOX, o.x + dx)
    if (edit.corner!.includes('r')) x1 = Math.max(x0 + MIN_BOX, o.x + o.w + dx)
    if (edit.corner!.includes('t')) y0 = Math.min(y1 - MIN_BOX, o.y + dy)
    if (edit.corner!.includes('b')) y1 = Math.max(y0 + MIN_BOX, o.y + o.h + dy)
    b = { x: clamp01(x0), y: clamp01(y0), w: clamp01(x1) - clamp01(x0), h: clamp01(y1) - clamp01(y0) }
  }
  draft.value[edit.i] = b
}
function onEditUp() {
  if (!edit) return
  const b = draft.value[edit.i]!
  if (edit.kind === 'draw' && (b.w < MIN_BOX || b.h < MIN_BOX)) { draft.value.splice(edit.i, 1); selected.value = -1 }
  else if (edit.kind === 'draw') editMsg.value = `Panel ${edit.i + 1} added.`
  edit = null
}
function removeBox(i: number) {
  draft.value.splice(i, 1)
  selected.value = Math.min(selected.value, draft.value.length - 1)
  editMsg.value = `Panel ${i + 1} removed.`
}
function moveInOrder(i: number, by: number) {
  const j = i + by
  if (j < 0 || j >= draft.value.length) return
  const [b] = draft.value.splice(i, 1)
  draft.value.splice(j, 0, b!)
  selected.value = j
  editMsg.value = `Panel moved to position ${j + 1}.`
}
function sortDraft() {
  draft.value = defaultReadingOrder(draft.value)
  selected.value = -1
  editMsg.value = 'Panels sorted into reading order: rows top to bottom, left to right.'
}
function onEditKey(e: KeyboardEvent) {
  const i = selected.value
  if (i < 0 || !draft.value[i]) return
  const step = e.shiftKey ? 0.02 : 0.004
  const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]
  if (d) {
    e.preventDefault()
    const b = draft.value[i]!
    draft.value[i] = normalizeBox(e.altKey
      ? { ...b, w: Math.max(MIN_BOX, b.w + d[0]!), h: Math.max(MIN_BOX, b.h + d[1]!) }
      : { ...b, x: clamp01(Math.min(b.x + d[0]!, 1 - b.w)), y: clamp01(Math.min(b.y + d[1]!, 1 - b.h)) })
  }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeBox(i) }
}

const canSave = computed(() => storeState.value === 'owner')
async function saveEdit() {
  const s = shown.value
  if (!s) return
  if (!store) { editMsg.value = 'Not saved: the local database isn\'t open yet. Try again in a moment.'; return }
  const panels = draftWhole.value ? [] : draft.value.map(normalizeBox)
  try {
    await savePanelMap(store, { ...s.key, wholePage: draftWhole.value || !panels.length, panels, source: 'edited', detectorVersion: s.detected.version })
  } catch (e) {
    editMsg.value = `Not saved: ${(e as Error).message}`
    return
  }
  applyEdit(s, draftWhole.value, panels)
  editMsg.value = 'Saved. The reader uses your panels for this page from now on.'
}
async function revertEdit() {
  const s = shown.value
  if (!s || !store) return
  try {
    await deletePanelMap(store, s.key.fingerprint, s.key.pageIndex)
  } catch (e) {
    editMsg.value = `Not changed: ${(e as Error).message}`
    return
  }
  s.det = s.detected
  s.edited = false
  startEdit()
  editMsg.value = 'Your panels for this page are gone; the detector\'s are used again.'
}

// --- Debug view ---

const pct = (b: Box) => ({ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` })

async function detectAll() {
  busy.value = true
  const rows: (PageScore & { ms: number })[] = []
  try {
    for (let i = 0; i < pages.value.length; i++) {
      const s = await detectPage(i)
      if (s?.score) rows.push({ ...s.score, ms: Math.round(s.det.decodeMs + s.det.detectMs) })
    }
    all.value = { summary: summarize(rows), rows }
    announce.value = `${all.value.summary.correct} of ${all.value.summary.pages} labelled pages correct`
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="mx-auto max-w-6xl space-y-5 p-6">
    <div>
      <h1 class="text-2xl font-bold">Goal 7 · Panel detection</h1>
      <p class="max-w-prose text-muted">
        Panels found in a background worker from each page's own paper colour and its gutters, then read panel by panel.
        The page is always the original image; moving between panels is a CSS transform.
      </p>
    </div>

    <p class="sr-only" aria-live="polite" data-testid="announce">{{ announce }}</p>

    <div class="flex flex-wrap items-end gap-3">
      <UButton v-if="demoPages.length" variant="soft" icon="i-lucide-images" @click="useDemo()">Test pages ({{ demoPages.length }})</UButton>
      <label class="flex items-center gap-2 text-sm">
        <span>Page images</span>
        <input type="file" multiple accept="image/*" class="rounded border border-default p-1" data-testid="pick-images" @change="pickImages">
      </label>
      <label class="flex items-center gap-2 text-sm">
        <span>A comic</span>
        <input type="file" accept=".cbz,.cbr,.cb7,.zip,.rar,.7z,.pdf" class="rounded border border-default p-1" data-testid="pick-comic" @change="pickComic">
      </label>
    </div>

    <p v-if="error" class="rounded border border-error p-3" role="alert">{{ error }}</p>

    <template v-if="pages.length">
      <div class="flex flex-wrap items-center gap-3">
        <div class="flex rounded border border-default" role="group" aria-label="View">
          <UButton :variant="mode === 'guided' ? 'solid' : 'ghost'" :aria-pressed="mode === 'guided'" @click="mode = 'guided'">Guided view</UButton>
          <UButton :variant="mode === 'debug' ? 'solid' : 'ghost'" :aria-pressed="mode === 'debug'" @click="mode = 'debug'">Debug view</UButton>
          <UButton :variant="mode === 'edit' ? 'solid' : 'ghost'" :aria-pressed="mode === 'edit'" @click="mode = 'edit'">Fix panels</UButton>
        </div>
        <span class="text-sm text-muted">{{ source }} · page {{ index + 1 }} of {{ pages.length }}<template v-if="shown"> · {{ shown.name }}</template></span>
        <UButton v-if="mode === 'debug' && labelled.size && source.startsWith('Public')" size="sm" variant="soft" :loading="busy" @click="detectAll">Score all labelled pages</UButton>
      </div>

      <!-- Guided view -->
      <section v-if="mode === 'guided'" aria-label="Guided view" class="space-y-3">
        <div
          ref="stage" class="stage relative h-[70vh] touch-none overflow-hidden rounded select-none"
          :class="[matte === 'black' ? 'bg-black' : 'bg-white', dragging ? 'cursor-grabbing' : 'cursor-grab']" data-testid="stage"
          @wheel="onWheel" @pointerdown="onPointerDown" @pointermove="onPointerMove"
          @pointerup="onPointerUp" @pointercancel="onPointerUp" @dblclick="onDoubleClick"
        >
          <div
            v-if="shown && view" class="page absolute top-0 left-0 origin-top-left"
            :class="{ 'by-hand': free }"
            :style="{ width: `${view.dw}px`, height: `${view.dh}px`, transform: view.transform }"
            data-testid="page-layer"
          >
            <img :src="shown.url" :alt="`Page ${index + 1}`" class="block size-full select-none" draggable="false">
            <!-- The matte: everything outside the current panel is dimmed. -->
            <div
              v-if="view.box && !free" class="matte pointer-events-none absolute"
              :class="matte === 'black' ? 'matte-black' : 'matte-white'" :style="pct(view.box)"
            />
          </div>
          <p v-if="busy && !shown" class="absolute inset-0 grid place-items-center text-muted">Finding panels…</p>
        </div>
        <div class="flex flex-wrap items-center gap-3">
          <UButton icon="i-lucide-chevron-left" variant="soft" aria-label="Previous (left arrow)" :disabled="busy || (index === 0 && panel < 0)" @click="prev" />
          <UButton icon="i-lucide-chevron-right" aria-label="Next (right arrow or space)" :disabled="busy" @click="next" />
          <span class="text-sm" data-testid="position">
            <template v-if="shown">
              {{ panel < 0 ? 'Whole page' : `Panel ${panel + 1} of ${shown.det.panels.length}` }}
              <template v-if="shown.det.wholePage"> (read as a whole page)</template>
              <template v-if="shown.edited"> · your panels</template>
            </template>
          </span>
          <UButton icon="i-lucide-zoom-out" variant="ghost" aria-label="Zoom out (minus)" @click="zoomAt(stageSize.w / 2, stageSize.h / 2, 0.8)" />
          <UButton icon="i-lucide-zoom-in" variant="ghost" aria-label="Zoom in (plus)" @click="zoomAt(stageSize.w / 2, stageSize.h / 2, 1.25)" />
          <UButton v-if="free" variant="ghost" size="sm" @click="resetView">Back to the panel (0)</UButton>
          <USelect
            v-model="matte" :items="[{ label: 'Black matte', value: 'black' }, { label: 'White matte', value: 'white' }]"
            class="w-40" aria-label="Matte colour"
          />
        </div>
        <p v-if="shown?.det.uncertain && !shown.edited" class="rounded border border-default p-2 text-sm" data-testid="uncertain">
          <template v-if="shown.det.byBalloons">This page has no clear gutters, so it's read by its speech balloons: each stop shows whole balloons and the art around them.</template>
          <template v-else>Panels on this page couldn't be found reliably, so it's shown whole.</template>
          <UButton size="xs" variant="link" class="p-0" @click="mode = 'edit'">Fix panels</UButton> to set them by hand.
        </p>
        <p class="text-sm text-muted">
          Drag to move the page, scroll to zoom, double-click a panel to zoom to it.
          Keys: right arrow or Space for the next panel, left arrow for the previous one, + and − to zoom, 0 to go back to the panel.
        </p>
      </section>

      <!-- Debug view -->
      <!-- Fix panels -->
      <section v-else-if="mode === 'edit'" aria-label="Fix panels" class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div v-if="shown" class="relative self-start">
          <div
            ref="editLayer" class="relative touch-none select-none"
            :class="draftWhole ? 'cursor-not-allowed' : 'cursor-crosshair'" data-testid="edit-layer"
            @pointerdown="onEditDown" @pointermove="onEditMove" @pointerup="onEditUp" @pointercancel="onEditUp"
          >
            <img :src="shown.url" :alt="`Page ${index + 1}`" class="pointer-events-none block w-full" draggable="false">
            <template v-if="!draftWhole">
              <div
                v-for="(b, i) in draft" :key="i" :data-box="i"
                class="absolute cursor-move border-4" :class="i === selected ? 'border-amber-500 bg-amber-400/10' : 'border-green-600'"
                :style="pct(b)" data-testid="edit-box"
              >
                <span class="absolute top-1 left-1 bg-green-700 px-1.5 text-sm font-bold text-white">{{ i + 1 }}</span>
                <button
                  type="button" class="absolute top-1 right-1 rounded bg-black/70 px-1.5 text-sm text-white"
                  :aria-label="`Remove panel ${i + 1}`" @click.stop="removeBox(i)"
                >
                  ×
                </button>
                <span
                  v-for="c in ['tl', 'tr', 'bl', 'br']" :key="c" :data-corner="c"
                  class="absolute size-3 bg-amber-500"
                  :class="{ '-top-2 -left-2 cursor-nwse-resize': c === 'tl', '-top-2 -right-2 cursor-nesw-resize': c === 'tr', '-bottom-2 -left-2 cursor-nesw-resize': c === 'bl', '-right-2 -bottom-2 cursor-nwse-resize': c === 'br' }"
                />
              </div>
            </template>
            <div v-else class="pointer-events-none absolute inset-0 grid place-items-center bg-black/30">
              <span class="rounded bg-black/80 px-3 py-1 text-white">Shown as a whole page</span>
            </div>
          </div>
        </div>
        <aside class="space-y-3 text-sm" @keydown="onEditKey">
          <p class="text-muted">
            Draw a box around each panel, <strong>including its balloons and captions</strong>: the reader shows each box as drawn.
            Drag on the page to add a box, drag a box to move it, drag a corner to resize it.
          </p>
          <p class="sr-only" aria-live="polite">{{ editMsg }}</p>
          <USwitch v-model="draftWhole" label="Show this page whole (no panels)" />
          <div v-if="!draftWhole">
            <p class="mb-1 font-semibold">Panels in reading order</p>
            <ol class="space-y-1" data-testid="edit-list">
              <li v-for="(b, i) in draft" :key="i" class="flex items-center gap-1">
                <UButton size="xs" :variant="i === selected ? 'solid' : 'soft'" :aria-pressed="i === selected" @click="selected = i">
                  Panel {{ i + 1 }}
                </UButton>
                <UButton size="xs" variant="ghost" icon="i-lucide-arrow-up" :aria-label="`Move panel ${i + 1} earlier`" :disabled="i === 0" @click="moveInOrder(i, -1)" />
                <UButton size="xs" variant="ghost" icon="i-lucide-arrow-down" :aria-label="`Move panel ${i + 1} later`" :disabled="i === draft.length - 1" @click="moveInOrder(i, 1)" />
                <UButton size="xs" variant="ghost" icon="i-lucide-trash-2" :aria-label="`Remove panel ${i + 1}`" @click="removeBox(i)" />
              </li>
            </ol>
            <p v-if="!draft.length" class="text-muted">No panels yet.</p>
            <p class="mt-1 text-xs text-muted">With a panel picked: arrows move it (Shift: further), Alt+arrows resize it, Delete removes it.</p>
            <UButton class="mt-2" size="sm" variant="soft" :disabled="draft.length < 2" @click="sortDraft">Sort into reading order</UButton>
          </div>
          <div class="flex flex-wrap gap-2">
            <UButton :disabled="!canSave" data-testid="save-panels" @click="saveEdit">Save</UButton>
            <UButton v-if="shown?.edited" variant="soft" :disabled="!canSave" @click="revertEdit">Use the detector's panels</UButton>
          </div>
          <p v-if="!canSave" class="text-muted">Saving needs the local database, which another PulpFrame tab is using. Close it, or use this tab there.</p>
          <p v-if="editMsg" class="text-muted" data-testid="edit-message">{{ editMsg }}</p>
        </aside>
      </section>

      <section v-else aria-label="Debug view" class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div v-if="shown" class="relative self-start" data-testid="debug-page">
          <img :src="shown.url" :alt="`Page ${index + 1} with detected panels`" class="block w-full">
          <div v-for="(b, i) in shown.det.panels" :key="`d${i}`" class="absolute border-4 border-green-600" :style="pct(b)" data-testid="det-box">
            <span class="absolute top-1 left-1 bg-green-700 px-1.5 text-sm font-bold text-white">{{ i + 1 }}</span>
          </div>
          <div v-for="(b, i) in shown.det.views ?? []" :key="`v${i}`" class="pointer-events-none absolute border-2 border-dashed border-blue-600" :style="pct(b)" data-testid="view-box" />
          <template v-if="shown.det.wholePage">
            <div v-for="(b, i) in shown.det.candidates" :key="`c${i}`" class="absolute border-2 border-dashed border-neutral-500" :style="pct(b)" />
          </template>
          <template v-if="shown.label">
            <div v-for="(b, i) in shown.label.panels" :key="`l${i}`" class="absolute m-1.5 border-2 border-fuchsia-600" :style="pct(b)" />
          </template>
        </div>
        <aside class="space-y-3 text-sm">
          <div class="flex gap-2">
            <UButton icon="i-lucide-chevron-left" variant="soft" aria-label="Previous page" :disabled="busy || index === 0" @click="show(index - 1)" />
            <UButton icon="i-lucide-chevron-right" variant="soft" aria-label="Next page" :disabled="busy || index === pages.length - 1" @click="show(index + 1)" />
          </div>
          <dl v-if="shown" class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1" data-testid="debug-info">
            <dt class="text-muted">Result</dt><dd>{{ shown.det.wholePage ? 'Whole page' : `${shown.det.panels.length} panels` }}</dd>
            <dt class="text-muted">Why</dt><dd>{{ shown.det.reason }}</dd>
            <dt class="text-muted">Confidence</dt><dd>{{ shown.det.confidence }}</dd>
            <dt class="text-muted">Paper</dt>
            <dd class="flex items-center gap-2">
              <span class="inline-block size-4 rounded border border-default" :style="{ background: `rgb(${shown.det.paper.join(',')})` }" />
              rgb({{ shown.det.paper.join(', ') }})
            </dd>
            <dt class="text-muted">Time</dt><dd>{{ Math.round(shown.det.decodeMs) }} ms decode + {{ Math.round(shown.det.detectMs) }} ms detect</dd>
            <dt class="text-muted">Detector</dt><dd>{{ shown.det.version }}</dd>
            <template v-if="shown.score">
              <dt class="text-muted">Against label</dt>
              <dd data-testid="page-score">{{ shown.score.correct ? 'Correct' : `Wrong: ${shown.score.problem}` }}</dd>
            </template>
          </dl>
          <p class="text-xs text-muted">
            <span class="font-semibold text-green-700 dark:text-green-400">Green, numbered:</span> detected panels in reading order.
            <span class="font-semibold text-blue-700 dark:text-blue-400">Blue, dashed:</span> what the guided view shows for each panel (the panel with its balloons and captions).
            <span class="font-semibold text-fuchsia-700 dark:text-fuchsia-400">Magenta:</span> the hand label.
            Dashed grey: candidates rejected when the page falls back to whole-page view.
          </p>
          <div v-if="all" data-testid="score-all">
            <p class="font-semibold">
              {{ all.summary.correct }} of {{ all.summary.pages }} labelled pages correct ({{ all.summary.percent }}%);
              grid pages {{ all.summary.gridCorrect }} of {{ all.summary.gridPages }}<template v-if="all.summary.gridPercent !== null"> ({{ all.summary.gridPercent }}%)</template>
            </p>
            <ul class="mt-1 space-y-0.5">
              <li v-for="r in all.rows.filter(r => !r.correct)" :key="r.image">✗ {{ r.image }}: {{ r.problem }}</li>
            </ul>
          </div>
        </aside>
      </section>
    </template>
  </div>
</template>

<style scoped>
.page {
  transition: transform 450ms cubic-bezier(0.4, 0, 0.2, 1);
}
.matte {
  transition: inset 450ms, width 450ms, height 450ms, left 450ms, top 450ms;
}
.page.by-hand {
  transition: none;
}
.matte-black { box-shadow: 0 0 0 200vmax rgb(0 0 0 / 0.88); }
.matte-white { box-shadow: 0 0 0 200vmax rgb(255 255 255 / 0.9); }
@media (prefers-reduced-motion: reduce) {
  .page, .matte { transition: none; }
}
</style>
