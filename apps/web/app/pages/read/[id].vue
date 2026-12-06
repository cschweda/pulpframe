<script setup lang="ts">
import { type ComicFile, toBlob } from '@pulpframe/core'
/**
 * The full-page reader (design.md §7.1): original page bytes in <img>
 * (pdf.js only for PDF pages that aren't a single image), fit modes, single
 * pages or spreads with wide pages alone, keyboard / click turning, wheel zoom,
 * the next pages preloaded, a page overview, and progress saved by fingerprint.
 */
import { orderPages, type PageRef } from '@pulpframe/archive'
import type { LibraryRef } from '@pulpframe/sources'

// A fresh reader for each comic, also when Next goes from one /read/ page to another.
definePageMeta({ layout: 'reader', key: route => route.path })

interface IssueRow { id: number, library_id: string, rel_path: string, file_name: string, format: string, series: string | null, number: string | null, title: string | null, year: number | null, fingerprint: string | null, page_count: number | null }

const route = useRoute()
const cat = useCatalog()
const settings = useSettings()
const issueId = computed(() => Number(route.params.id))

const issue = ref<IssueRow | null>(null)
const lib = ref<LibraryRef | null>(null)
const state = ref<'loading' | 'ready' | 'needs-access' | 'missing' | 'error'>('loading')
const error = ref('')
const name = computed(() => issue.value ? issueName(issue.value) : '')
useHead({ title: () => `${name.value || 'Reading'} · PulpFrame` })

// The open comic: pages of an archive (via the worker) or an image folder's files.
let comicId: string | null = null
const pages = shallowRef<PageRef[]>([])
let folderFiles: ComicFile[] = []
const n = computed(() => pages.value.length)

const at = ref(0)
/** Page indexes on screen now: one, or two in a spread. */
const shown = ref<number[]>([])
const urls = reactive(new Map<number, string>())
const dims = new Map<number, Promise<{ w: number, h: number }>>()
const blobs = new Map<number, Promise<Blob | null>>()

const stage = ref<HTMLElement>()
const pagesOpen = ref(false)

// --- Right to left (manga, Phase 5): the next page is to the left ---
const rtl = ref(false)
const readRtl = computed({
  get: () => rtl.value,
  set: (v: boolean) => {
    rtl.value = v
    const fp = issue.value?.fingerprint
    const s = cat.store()
    if (fp && s) {
      void s.exec(`INSERT INTO comic_pref (fingerprint, rtl, updated_at) VALUES (?, ?, ?)
        ON CONFLICT (fingerprint) DO UPDATE SET rtl = excluded.rtl, updated_at = excluded.updated_at`, [fp, v ? 1 : 0, new Date().toISOString()])
    }
    cat.announce(v ? 'Right to left: the next page is on the left.' : 'Left to right.')
  },
})
/** Turning toward the left or the right edge of the screen. */
const left = () => (rtl.value ? next() : prev())
const right = () => (rtl.value ? prev() : next())

// --- Page view zoom: the wheel always zooms, never turns ---
/** 1 is the fit mode's size. Each page turn and fit change goes back to 1. */
const zoom = ref(1)
/** The shown pages' widths at zoom 1, measured when zooming starts. */
let baseWidths: number[] = []
const ZOOM_MIN = 0.25, ZOOM_MAX = 8
/**
 * Whether the reader has moved this page (dragged it, scrolled it). Until then,
 * zooming keeps the top of the page at the top, where reading starts; after,
 * it zooms where the page is. Each page turn starts untouched again.
 */
let moved = false
function markMoved() { moved = true }
/** Until when a scroll is the app's own (a zoom, a page turn), not the reader moving the page. */
let ownScrollUntil = 0
function onStageScroll() {
  // The scroll bar, or anything else that scrolls the page (red/blue audit 2).
  if (performance.now() > ownScrollUntil) moved = true
}
function pageEls(): HTMLElement[] {
  return [...stage.value?.querySelectorAll<HTMLElement>('[data-testid=page-image], canvas[role=img]') ?? []]
}
/** Zoom by `factor`, keeping the point (x, y) of the stage, in its own pixels, where it is. */
function zoomPage(factor: number, x?: number, y?: number) {
  const el = stage.value
  if (!el) return
  if (zoom.value === 1) baseWidths = pageEls().map(p => p.getBoundingClientRect().width)
  if (!baseWidths.length) return
  const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom.value * factor))
  const f = next / zoom.value
  if (f === 1) return
  ownScrollUntil = performance.now() + 250
  const px = x ?? el.clientWidth / 2, py = y ?? el.clientHeight / 2
  const cx = el.scrollLeft + px, cy = el.scrollTop + py
  zoom.value = Math.abs(next - 1) < 0.02 ? 1 : next
  void nextTick(() => el.scrollTo({ left: cx * f - px, top: moved ? cy * f - py : 0 }))
}
function resetZoom() {
  ownScrollUntil = performance.now() + 250
  zoom.value = 1
}
/** A zoomed page's size, set in pixels (the fit mode's classes give way). */
function zoomStyle(k: number) {
  const w = baseWidths[k]
  return zoom.value === 1 || !w ? undefined : { width: `${w * zoom.value}px`, height: 'auto' }
}

// --- Loading ---

async function load() {
  const s = cat.store()
  if (!s || issue.value) return
  const rows = await s.query<IssueRow & { rtl: number, pref_rtl: number | null }>(`SELECT i.id, i.library_id, i.rel_path, i.file_name, i.format, i.series, i.number, i.title, i.year, i.fingerprint, i.page_count,
    i.rtl, c.rtl AS pref_rtl FROM issue i LEFT JOIN comic_pref c ON c.fingerprint = i.fingerprint WHERE i.id = ?`, [issueId.value])
  if (!rows[0]) { state.value = 'missing'; return }
  issue.value = rows[0]
  // The reader's own choice for this comic, else its ComicInfo.xml (Manga = YesAndRightToLeft).
  rtl.value = (rows[0].pref_rtl ?? rows[0].rtl) === 1
  await settings.load()
  await openComic()
}

async function openComic() {
  const i = issue.value!
  const view = cat.libraries.value.find(l => l.ref.id === i.library_id)
  if (!view) { state.value = 'missing'; return }
  lib.value = view.ref
  if (view.access !== 'granted') { state.value = 'needs-access'; return }
  state.value = 'loading'
  try {
    if (i.format === 'images') {
      const files = await cat.sourceFor(view.ref).openImages(view.ref, i.rel_path)
      const ordered = orderPages(files.map(f => ({ path: f.name, file: f })))
      folderFiles = ordered.map(p => p.file)
      pages.value = ordered.map((p, index) => ({ index, path: p.path, size: p.file.size, type: p.file.type || 'image/jpeg' }))
    } else {
      const file = await cat.sourceFor(view.ref).open(view.ref, i.rel_path)
      const opened = await cat.reader().open(file)
      if (opened.kind === 'collection') throw new Error('This is a ZIP of comics, not a comic')
      comicId = opened.id
      pages.value = opened.pages
    }
    const saved = i.fingerprint ? await cat.store()!.query<{ page_index: number, panel_index: number | null, mode: string, finished: number }>(`SELECT page_index, panel_index, mode, finished FROM progress WHERE fingerprint = ?`, [i.fingerprint]) : []
    const resume = saved[0] && !saved[0].finished ? Math.min(saved[0].page_index, n.value - 1) : 0
    state.value = 'ready'
    await goTo(resume, false)
    cat.announce(`${name.value}, ${n.value} pages.${resume ? ` Resuming at page ${resume + 1}.` : ''}`)
  } catch (e) {
    state.value = 'error'
    error.value = (e as Error).message
  }
}

watch(() => [cat.db.value, cat.libraries.value.length, issueId.value], () => { void load() }, { immediate: true })

async function reconnect() {
  if (lib.value?.kind === 'session') await cat.pickAgain(lib.value)
  else await cat.reconnect()
  if (cat.libraries.value.find(l => l.ref.id === issue.value?.library_id)?.access === 'granted') await openComic()
}

// --- Pages ---

function pageBlob(i: number): Promise<Blob | null> {
  let b = blobs.get(i)
  if (!b) {
    const p = pages.value[i]
    b = !p ? Promise.resolve(null)
      : folderFiles.length ? toBlob(folderFiles[i]!, p.type)
        : p.render ? Promise.resolve(null) // drawn by pdf.js
          : cat.reader().page(comicId!, i).then(r => r.blob)
    b = b.catch(() => null)
    blobs.set(i, b)
  }
  return b
}

async function pageUrl(i: number): Promise<string | null> {
  const have = urls.get(i)
  if (have) return have
  const blob = await pageBlob(i)
  if (!blob) return null
  const u = URL.createObjectURL(blob)
  urls.set(i, u)
  return u
}

/** A page's size, from the image itself (a PDF page drawn by pdf.js counts as portrait). */
function pageDims(i: number): Promise<{ w: number, h: number }> {
  let d = dims.get(i)
  if (!d) {
    d = pageUrl(i).then(async (u) => {
      if (!u) return { w: 2, h: 3 }
      const img = new Image()
      img.src = u
      await img.decode().catch(() => {})
      return { w: img.naturalWidth || 2, h: img.naturalHeight || 3 }
    })
    dims.set(i, d)
  }
  return d
}

const isWide = async (i: number) => { const d = await pageDims(i); return d.w > d.h * 1.1 }

/** The pages to show starting at `i`: in spread mode a pair, except the cover and wide pages. */
async function spreadAt(i: number): Promise<number[]> {
  if (settings.reader.value.spread === 'single' || i === 0 || i >= n.value - 1) return [i]
  if (settings.reader.value.wideAlone && (await isWide(i) || await isWide(i + 1))) return [i]
  return [i, i + 1]
}

/** Where the spread before the one at `i` starts. */
async function prevStart(i: number): Promise<number> {
  if (i <= 0) return 0
  if (settings.reader.value.spread === 'single') return i - 1
  const j = i - 2
  if (j >= 1) {
    const s = await spreadAt(j)
    if (s.length === 2 && s[1] === i - 1) return j
  }
  return i - 1
}

let turn = 0
/** The page a turn in progress is opening: quick presses count from it, not from the page still on screen. */
let opening: number | null = null
/** Show the page (or spread) at `i`, at the fit size. */
async function goTo(i: number, announceIt = true) {
  if (!n.value) return
  const target = Math.max(0, Math.min(n.value - 1, i))
  const mine = ++turn
  opening = target
  const show = await spreadAt(target)
  if (mine !== turn) return // a later turn won
  await Promise.all(show.map(j => pageUrl(j)))
  if (mine !== turn) return
  opening = null
  at.value = target
  shown.value = show
  zoom.value = 1
  moved = false
  ownScrollUntil = performance.now() + 250
  stage.value?.scrollTo({ top: 0, left: 0 })
  if (announceIt) {
    cat.announce(show.length === 2 ? `Pages ${show[0]! + 1} and ${show[1]! + 1} of ${n.value}` : `Page ${target + 1} of ${n.value}`)
  }
  saveProgress()
  preload()
}

async function next() {
  const last = opening ?? shown.value.at(-1) ?? at.value
  if (last < n.value - 1) await goTo(last + 1)
}
async function prev() {
  const from = opening ?? at.value
  if (from > 0) await goTo(await prevStart(from))
}
const atEnd = computed(() => (shown.value.at(-1) ?? 0) >= n.value - 1)

// The next issue of the series, offered at the last page (Phase 5).
const nextIssue = ref<IssueCard | null>(null)
watch(issue, async (i) => {
  const s = cat.store()
  nextIssue.value = i && s ? await nextInSeries(s, i) : null
})
watch(atEnd, (end) => { if (end && nextIssue.value) cat.announce(`Last page. Next: ${issueName(nextIssue.value)}.`) })

/** The next 3 pages, decoded ahead so turning is instant (§7.1); far pages are let go. */
function preload() {
  const last = shown.value.at(-1) ?? at.value
  for (let k = 1; k <= 3; k++) if (last + k < n.value) void pageDims(last + k)
  if (at.value > 0) void pageDims(at.value - 1)
  for (const [i, u] of urls) {
    if (Math.abs(i - at.value) > 8) { URL.revokeObjectURL(u); urls.delete(i); dims.delete(i); blobs.delete(i) }
  }
}

// --- Progress (by fingerprint, so it survives renames and moves: §5) ---

let saveTimer: ReturnType<typeof setTimeout> | undefined
/** Write the place reached now (values taken at the call, so it works while leaving). */
function writeProgress(): Promise<void> {
  const fp = issue.value?.fingerprint
  const s = cat.store()
  if (!fp || !s || state.value !== 'ready') return Promise.resolve()
  return s.exec(`INSERT INTO progress (fingerprint, page_index, panel_index, mode, finished, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (fingerprint) DO UPDATE SET page_index = excluded.page_index, panel_index = excluded.panel_index, mode = excluded.mode,
      finished = MAX(progress.finished, excluded.finished), updated_at = excluded.updated_at`,
  [fp, at.value, null, 'page', atEnd.value ? 1 : 0, new Date().toISOString()])
}
function saveProgress() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => void writeProgress(), 400)
}

// --- Input ---

function onKey(e: KeyboardEvent) {
  if (state.value !== 'ready' || pagesOpen.value || e.altKey || e.ctrlKey || e.metaKey) return
  if ((e.target as HTMLElement).closest('input, select, textarea, [role="slider"], [role="listbox"]')) return
  // Letter, number and symbol keys only when the reader wants them (WCAG 2.1.4).
  if (e.key.length === 1 && e.key !== ' ' && !settings.reader.value.letterKeys) return
  const scrolls = settings.reader.value.fit === 'width' || settings.reader.value.fit === 'actual'
  // Keys that scroll the page move it (a page turn starts the next one untouched).
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === ' ') moved = true
  switch (e.key) {
    // Arrows (and H, L) point the way the page goes; Page Up and Page Down mean back and on.
    case 'ArrowRight': case 'l': e.preventDefault(); void right(); break
    case 'ArrowLeft': case 'h': e.preventDefault(); void left(); break
    case 'PageDown': e.preventDefault(); void next(); break
    case 'PageUp': e.preventDefault(); void prev(); break
    case ' ':
      // Space scrolls a tall page first, then turns.
      if (scrolls && stage.value && stage.value.scrollTop + stage.value.clientHeight < stage.value.scrollHeight - 2) return
      e.preventDefault(); void (e.shiftKey ? prev() : next()); break
    case 'Home': e.preventDefault(); void goTo(0); break
    case 'End': e.preventDefault(); void goTo(n.value - 1); break
    case 'f': e.preventDefault(); toggleFullscreen(); break
    case '+': case '=': e.preventDefault(); zoomPage(1.25); break
    case '-': case '_': e.preventDefault(); zoomPage(0.8); break
    case '0': e.preventDefault(); resetZoom(); break
    case 'Escape': if (!document.fullscreenElement) void navigateTo(backTo.value); break
  }
}
onMounted(() => window.addEventListener('keydown', onKey))

/** Click zones: the third by the edge behind you goes back, the rest forward (mirrored right to left). A drag isn't a click. */
function onStageClick(e: MouseEvent) {
  if (dragged) { dragged = false; return }
  if ((e.target as HTMLElement).closest('button, a')) return
  const r = stage.value!.getBoundingClientRect()
  const x = (e.clientX - r.left) / r.width
  if (rtl.value ? x > 2 / 3 : x < 1 / 3) void prev()
  else void next()
}

/** The wheel (and a trackpad's pinch) zooms at the pointer, as in frame view. It never turns the page. */
function onWheel(e: WheelEvent) {
  e.preventDefault()
  const r = stage.value!.getBoundingClientRect()
  const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY // line deltas from mouse wheels
  zoomPage(Math.exp(-dy * 0.0015), e.clientX - r.left, e.clientY - r.top)
}

/** Drag moves a page bigger than the screen. */
let pan: { id: number, x: number, y: number, left: number, top: number } | null = null
let dragged = false
function onStagePointerDown(e: PointerEvent) {
  if (e.button !== 0 || e.pointerType === 'touch') return
  const el = stage.value!
  if (el.scrollWidth <= el.clientWidth + 2 && el.scrollHeight <= el.clientHeight + 2) return
  pan = { id: e.pointerId, x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop }
  dragged = false
}
function onStagePointerMove(e: PointerEvent) {
  if (!pan || e.pointerId !== pan.id) return
  const dx = e.clientX - pan.x, dy = e.clientY - pan.y
  if (!dragged && Math.hypot(dx, dy) < 4) return
  dragged = true
  moved = true
  stage.value!.scrollTo({ left: pan.left - dx, top: pan.top - dy })
}
function onStagePointerUp(e: PointerEvent) {
  if (pan && e.pointerId === pan.id) pan = null
}

const fullscreen = ref(false)
function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen()
  else void document.documentElement.requestFullscreen().catch(() => {})
}
const onFs = () => { fullscreen.value = !!document.fullscreenElement }
onMounted(() => document.addEventListener('fullscreenchange', onFs))

watch(() => settings.reader.value.fit, resetZoom)
watch([() => settings.reader.value.spread, () => settings.reader.value.wideAlone], () => { if (state.value === 'ready') void goTo(at.value, false) })
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  document.removeEventListener('fullscreenchange', onFs)
  clearTimeout(saveTimer)
  // Now, not after a delay, and then tell the pages showing covers: they were drawn before this landed.
  void writeProgress().then(() => cat.changed())
  for (const u of urls.values()) URL.revokeObjectURL(u)
  if (comicId) void cat.reader().close(comicId)
})

// --- PDF pages drawn by pdf.js ---

async function drawPdf(el: unknown, i: number) {
  if (!(el instanceof HTMLCanvasElement) || !comicId || el.dataset.page === String(i)) return
  el.dataset.page = String(i)
  const width = Math.min(stage.value?.clientWidth ?? 1200, 2000) / shown.value.length
  await cat.reader().renderPdfPage(comicId, i, el, width).catch(() => {})
}

// --- Display ---

const fitItems = [
  { label: 'Fit page', value: 'page' },
  { label: 'Fit width', value: 'width' },
  { label: 'Fit height', value: 'height' },
  { label: 'Actual size', value: 'actual' },
]
const fit = computed({
  get: () => settings.reader.value.fit,
  set: (v: FitMode) => { void settings.setReader({ fit: v }) },
})
const spread = computed({
  get: () => settings.reader.value.spread === 'spread',
  set: (v: boolean) => { void settings.setReader({ spread: v ? 'spread' : 'single' }) },
})

const innerClass = computed(() => {
  if (zoom.value !== 1) return 'min-h-full min-w-full w-max items-center justify-center'
  switch (settings.reader.value.fit) {
    case 'page': return 'h-full w-full items-center justify-center'
    case 'height': return 'h-full min-w-full w-max items-center justify-center'
    case 'width': return 'w-full items-start justify-center'
    default: return 'min-h-full min-w-full w-max items-start justify-center'
  }
})
const imgClass = computed(() => {
  if (zoom.value !== 1) return 'max-w-none max-h-none'
  const two = shown.value.length === 2
  switch (settings.reader.value.fit) {
    case 'page': return two ? 'max-h-full max-w-[50%] object-contain' : 'max-h-full max-w-full object-contain'
    case 'height': return 'h-full w-auto max-w-none'
    case 'width': return two ? 'h-auto w-1/2' : 'h-auto w-full'
    default: return 'max-w-none'
  }
})
const background = computed(() => ({ dark: 'bg-neutral-900', black: 'bg-black', light: 'bg-neutral-200' })[settings.reader.value.background])

const position = computed(() => {
  if (!n.value) return ''
  const s = shown.value
  return s.length === 2 ? `Pages ${s[0]! + 1}–${s[1]! + 1} of ${n.value}` : `Page ${at.value + 1} of ${n.value}`
})
const slider = computed({
  get: () => at.value + 1,
  set: (v: number) => { void goTo(v - 1) },
})
const backTo = computed(() => issue.value ? `/libraries/${issue.value.library_id}` : '/')

// --- Page overview: thumbnails made on demand from the page images ---

const thumbs = reactive(new Map<number, string>())
async function thumb(el: unknown, i: number) {
  if (!(el instanceof HTMLElement) || thumbs.has(i) || el.dataset.observed) return
  el.dataset.observed = '1'
  const io = new IntersectionObserver(async (entries) => {
    if (!entries.some(e => e.isIntersecting)) return
    io.disconnect()
    const blob = await pageBlob(i)
    if (!blob) return
    try {
      const bmp = await createImageBitmap(blob, { resizeWidth: 180, resizeQuality: 'medium' })
      const c = document.createElement('canvas')
      c.width = bmp.width
      c.height = bmp.height
      c.getContext('2d')!.drawImage(bmp, 0, 0)
      bmp.close()
      c.toBlob(b => { if (b) thumbs.set(i, URL.createObjectURL(b)) }, 'image/jpeg', 0.75)
    } catch {}
  }, { rootMargin: '200px' })
  io.observe(el)
}
onBeforeUnmount(() => { for (const u of thumbs.values()) URL.revokeObjectURL(u) })
function pick(i: number) {
  pagesOpen.value = false
  void goTo(i)
}
</script>

<template>
  <div class="dark flex h-full flex-col bg-neutral-950 text-white">
    <header class="flex items-center gap-2 border-b border-white/10 bg-neutral-950 px-2 py-1.5">
      <UButton :to="backTo" icon="i-lucide-arrow-left" color="neutral" variant="ghost" class="text-white" aria-label="Back to the library" />
      <h1 class="min-w-0 flex-1 truncate font-semibold" data-testid="reader-title">{{ name }}</h1>
      <template v-if="state === 'ready'">
        <USelect v-model="fit" :items="fitItems" value-key="value" size="sm" class="w-32" aria-label="Fit" />
        <USwitch v-model="spread" label="Two pages" size="sm" class="text-sm" />
        <USwitch v-model="readRtl" label="Right to left" size="sm" class="text-sm" data-testid="rtl-switch" />
        <UButton icon="i-lucide-layout-grid" color="neutral" variant="ghost" class="text-white" @click="pagesOpen = true">Pages</UButton>
        <UButton :icon="fullscreen ? 'i-lucide-minimize' : 'i-lucide-maximize'" color="neutral" variant="ghost" class="text-white" :aria-label="fullscreen ? 'Leave full screen (F)' : 'Full screen (F)'" @click="toggleFullscreen" />
      </template>
      <UButton to="/help#reading" icon="i-lucide-circle-help" color="neutral" variant="ghost" class="text-white" aria-label="Help" />
    </header>

    <main id="main" class="relative min-h-0 flex-1">
      <div v-if="state === 'loading'" class="grid h-full place-items-center text-white/70">Opening…</div>
      <div v-else-if="state === 'missing'" class="grid h-full place-items-center p-6 text-center">
        <p>This comic isn't in your libraries any more. <NuxtLink to="/" class="underline">Back home</NuxtLink></p>
      </div>
      <div v-else-if="state === 'needs-access'" class="grid h-full place-items-center p-6 text-center">
        <div>
          <p v-if="lib?.kind === 'session'">This browser forgets folders between visits. Pick “{{ lib?.name }}” again to read this comic; your place is kept.</p>
          <p v-else-if="lib?.kind === 'native'">The folder for “{{ lib?.name }}” isn’t there. If it’s on a drive, plug the drive in; your place is kept.</p>
          <p v-else>The browser needs your OK to read “{{ lib?.name }}” again.</p>
          <UButton class="mt-3" @click="reconnect">{{ lib?.kind === 'session' ? `Pick “${lib.name}” again` : lib?.kind === 'native' ? 'Look again' : 'Reconnect libraries' }}</UButton>
        </div>
      </div>
      <div v-else-if="state === 'error'" class="grid h-full place-items-center p-6 text-center" role="alert">
        <p>This comic couldn't be opened: {{ error }}</p>
      </div>
      <div
        v-else ref="stage" class="h-full overflow-auto" :class="[background, zoom !== 1 && 'cursor-grab']" data-testid="stage"
        @click="onStageClick" @wheel="onWheel" @touchmove.passive="markMoved" @scroll.passive="onStageScroll"
        @pointerdown="onStagePointerDown" @pointermove="onStagePointerMove" @pointerup="onStagePointerUp" @pointercancel="onStagePointerUp"
      >
        <div class="flex" :class="[innerClass, rtl && 'flex-row-reverse']">
          <template v-for="(i, k) in shown" :key="i">
            <img
              v-if="urls.get(i)" :src="urls.get(i)" :alt="`Page ${i + 1} of ${n}`" :class="imgClass" :style="zoomStyle(k)"
              class="block select-none" draggable="false" data-testid="page-image"
            >
            <canvas v-else-if="pages[i]?.render" :ref="(el: unknown) => drawPdf(el, i)" :class="imgClass" :style="zoomStyle(k)" :aria-label="`Page ${i + 1} of ${n}`" role="img" />
            <div v-else class="grid aspect-[2/3] h-full place-items-center text-white/60">Page {{ i + 1 }} couldn't be read</div>
          </template>
        </div>
      </div>
    </main>

    <footer v-if="state === 'ready'" class="flex items-center gap-3 border-t border-white/10 bg-neutral-950 px-3 py-2">
      <!-- The arrow by each edge turns toward that edge: in a manga, the next page is to the left. -->
      <UButton
        icon="i-lucide-chevron-left" color="neutral" variant="ghost" class="text-white" :aria-label="rtl ? 'Next page' : 'Previous page'"
        :disabled="rtl ? atEnd : at === 0" data-testid="turn-left" @click="left"
      />
      <USlider v-model="slider" :min="1" :max="Math.max(1, n)" :inverted="rtl" class="flex-1" aria-label="Page" />
      <UButton
        icon="i-lucide-chevron-right" color="neutral" variant="ghost" class="text-white" :aria-label="rtl ? 'Previous page' : 'Next page'"
        :disabled="rtl ? at === 0 : atEnd" data-testid="turn-right" @click="right"
      />
      <!-- Zoom without the keyboard or a wheel (WCAG 2.5.7). 100% is the fit size. -->
      <div class="flex items-center" role="group" aria-label="Zoom">
        <UButton icon="i-lucide-zoom-out" color="neutral" variant="ghost" class="text-white" aria-label="Zoom out (−)" data-testid="page-zoom-out" @click="zoomPage(0.8)" />
        <UButton icon="i-lucide-zoom-in" color="neutral" variant="ghost" class="text-white" aria-label="Zoom in (+)" data-testid="page-zoom-in" @click="zoomPage(1.25)" />
        <UButton v-if="zoom !== 1" icon="i-lucide-scan" color="neutral" variant="ghost" class="text-white" aria-label="Back to the fit size (0)" data-testid="page-zoom-reset" @click="resetZoom()" />
        <span class="w-12 text-right text-sm tabular-nums" data-testid="zoom-percent">{{ Math.round(zoom * 100) }}%</span>
      </div>
      <span class="w-36 text-right text-sm tabular-nums" data-testid="position">{{ position }}</span>
      <UButton
        v-if="atEnd && nextIssue" :to="`/read/${nextIssue.id}`" icon="i-lucide-book-open" color="primary" size="sm"
        class="max-w-56" :ui="{ label: 'truncate' }" data-testid="next-issue"
      >
        Next: {{ issueName(nextIssue) }}
      </UButton>
    </footer>

    <UModal v-model:open="pagesOpen" title="Pages" :ui="{ content: 'max-w-5xl' }">
      <template #body>
        <ul class="grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-3" aria-label="Pages" :dir="rtl ? 'rtl' : undefined">
          <li v-for="(p, i) in pages" :key="i">
            <button
              :ref="(el: unknown) => thumb(el, i)" type="button"
              class="block w-full rounded p-1 text-left hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary"
              :class="shown.includes(i) ? 'ring-2 ring-primary' : ''" :aria-current="shown.includes(i) ? 'page' : undefined"
              @click="pick(i)"
            >
              <div class="grid aspect-[2/3] place-items-center overflow-hidden rounded bg-elevated">
                <img v-if="thumbs.get(i)" :src="thumbs.get(i)" alt="" class="size-full object-contain">
              </div>
              <span class="mt-1 block text-center text-xs">Page {{ i + 1 }}</span>
            </button>
          </li>
        </ul>
      </template>
    </UModal>
  </div>
</template>
