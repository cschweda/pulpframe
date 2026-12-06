<script setup lang="ts">
import { type ComicFile, toBlob } from '@pulpframe/core'
/**
 * The full-page reader (design.md §7.1): original page bytes in <img>
 * (pdf.js only for PDF pages that aren't a single image), fit modes, single
 * pages or spreads with wide pages alone, keyboard / click / wheel turning,
 * the next pages preloaded, a page overview, and progress saved by fingerprint.
 */
import { orderPages, type PageRef } from '@pulpframe/archive'
import type { LibraryRef } from '@pulpframe/sources'
import type { Box } from '@pulpframe/panels'
import { exportPanelMaps, listPanelMaps } from '@pulpframe/store'
import type { PageMap, PageRefForMap } from '~/composables/usePanelMaps'

definePageMeta({ layout: 'reader' })

interface IssueRow { id: number, library_id: string, rel_path: string, file_name: string, format: string, series: string | null, number: string | null, title: string | null, year: number | null, fingerprint: string | null, page_count: number | null }

const route = useRoute()
const cat = useCatalog()
const settings = useSettings()
const pm = usePanelMaps()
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

// --- Frame view (design.md §7.2) ---
const framed = computed(() => settings.reader.value.view === 'panels')
/** The panel on screen, or -1 for the whole page. */
const panel = ref(-1)
/** The current page's panel map (null while it loads, or for a page read whole). */
const map = shallowRef<PageMap | null>(null)
/** The current page's own size, for frame view. */
const frameDims = ref<{ w: number, h: number } | null>(null)
const panelStage = ref<{ zoomIn(): void, zoomOut(): void, reset(): void, moved: boolean }>()
const panelCount = computed(() => map.value && !map.value.wholePage ? map.value.panels.length : 0)

// --- Loading ---

async function load() {
  const s = cat.store()
  if (!s || issue.value) return
  const rows = await s.query<IssueRow>(`SELECT id, library_id, rel_path, file_name, format, series, number, title, year, fingerprint, page_count FROM issue WHERE id = ?`, [issueId.value])
  if (!rows[0]) { state.value = 'missing'; return }
  issue.value = rows[0]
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
    const resumePanel = saved[0] && !saved[0].finished && saved[0].mode === 'panel' ? saved[0].panel_index ?? -1 : -1
    state.value = 'ready'
    await goTo(resume, false, resumePanel)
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
  // Frame view reads one page at a time.
  if (framed.value || settings.reader.value.spread === 'single' || i === 0 || i >= n.value - 1) return [i]
  if (settings.reader.value.wideAlone && (await isWide(i) || await isWide(i + 1))) return [i]
  return [i, i + 1]
}

/** Where the spread before the one at `i` starts. */
async function prevStart(i: number): Promise<number> {
  if (i <= 0) return 0
  if (framed.value || settings.reader.value.spread === 'single') return i - 1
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
/**
 * Show the page (or spread) at `i`. In frame view, `startPanel` is where the
 * page opens: a panel, -1 for the whole page, 'first' or 'last'.
 */
async function goTo(i: number, announceIt = true, startPanel: number | 'first' | 'last' = -1) {
  if (!n.value) return
  const target = Math.max(0, Math.min(n.value - 1, i))
  const mine = ++turn
  opening = target
  const show = await spreadAt(target)
  if (mine !== turn) return // a later turn won
  await Promise.all(show.map(j => framed.value ? pageDims(j) : pageUrl(j)))
  if (mine !== turn) return
  opening = null
  at.value = target
  shown.value = show
  stage.value?.scrollTo({ top: 0, left: 0 })
  if (framed.value) {
    frameDims.value = await pageDims(target)
    map.value = null
    panel.value = -1
    void loadMap(target, startPanel, announceIt)
  } else if (announceIt) {
    cat.announce(show.length === 2 ? `Pages ${show[0]! + 1} and ${show[1]! + 1} of ${n.value}` : `Page ${target + 1} of ${n.value}`)
  }
  saveProgress()
  preload()
}

function mapRef(i: number): PageRefForMap | null {
  const fp = issue.value?.fingerprint
  const p = pages.value[i]
  return fp && p ? { fingerprint: fp, pageIndex: i, pageName: p.path, blob: () => pageBlob(i) } : null
}

async function loadMap(i: number, startPanel: number | 'first' | 'last', announceIt: boolean) {
  const ref = mapRef(i)
  const m = ref ? await pm.forPage(ref) : null
  if (at.value !== i || !framed.value) return
  map.value = m
  const k = m && !m.wholePage ? m.panels.length : 0
  panel.value = !k ? -1 : startPanel === 'first' ? 0 : startPanel === 'last' ? k - 1 : Math.min(startPanel, k - 1)
  if (announceIt) sayPanel()
  saveProgress()
  // Detect ahead of the reader (§7.2): the next pages first, then the rest.
  const rest: PageRefForMap[] = []
  for (let j = i + 1; j < n.value; j++) { const r = mapRef(j); if (r) rest.push(r) }
  pm.ahead(rest)
}

function sayPanel() {
  const k = panelCount.value
  cat.announce(panel.value < 0
    ? `Page ${at.value + 1} of ${n.value}${k ? `, ${k} panels` : ''}`
    : `Panel ${panel.value + 1} of ${k}, page ${at.value + 1}`)
}

async function next() {
  if (framed.value && panel.value < panelCount.value - 1) {
    panel.value++
    sayPanel()
    saveProgress()
    return
  }
  const last = opening ?? shown.value.at(-1) ?? at.value
  if (last < n.value - 1) await goTo(last + 1, true, framed.value && !settings.reader.value.wholeFirst ? 'first' : -1)
}
async function prev() {
  if (framed.value && panel.value >= 0) {
    panel.value--
    sayPanel()
    saveProgress()
    return
  }
  const from = opening ?? at.value
  if (from > 0) await goTo(await prevStart(from), true, framed.value ? 'last' : -1)
}
// --- Fix panels (design.md §7.2 "Correct") ---

const editing = ref<{ page: number, start: Box[], whole: boolean } | null>(null)
const editedNow = ref(false)

/** Boxes to start editing from: the page's panels, or the detector's guesses when it wasn't sure. */
async function startBoxes(m: PageMap | null, i: number): Promise<Box[]> {
  if (m && !m.wholePage && (m.edited || (!m.byBalloons && !m.uncertain))) return m.views
  const blob = await pageBlob(i)
  return blob ? (await pm.detect(blob)).candidates : []
}

async function openEditor() {
  const i = at.value
  const ref = mapRef(i)
  if (!ref || !urls.get(i)) { cat.announce('This page can\'t have panels: it is drawn by the PDF reader, or the comic has no fingerprint yet.'); return }
  const m = await pm.forPage(ref)
  editedNow.value = !!m?.edited
  editing.value = { page: i, start: await startBoxes(m, i), whole: !!m?.edited && m.wholePage }
}

async function saveEdit(wholePage: boolean, panels: Box[]) {
  const e = editing.value!
  const ref = mapRef(e.page)!
  const m = await pm.saveEdit(ref, wholePage, panels)
  editedNow.value = true
  if (at.value === e.page) { map.value = m; panel.value = -1 }
}

async function revertEdit(): Promise<Box[]> {
  const e = editing.value!
  const ref = mapRef(e.page)!
  const m = await pm.revert(ref)
  editedNow.value = false
  if (at.value === e.page) { map.value = m; panel.value = -1 }
  return startBoxes(m, e.page)
}

async function exportComicMaps(): Promise<number> {
  const s = cat.store()
  const fp = issue.value?.fingerprint
  if (!s || !fp) throw new Error('The local database isn\'t open')
  await cat.download(new Blob([await exportPanelMaps(s, fp)], { type: 'application/json' }), `${name.value.replace(/[\\/:*?"<>|]/g, '')} panels.json`)
  return (await listPanelMaps(s, fp)).length
}

function closeEditor() {
  editing.value = null
  if (framed.value) sayPanel()
}

/** A double-click on a panel. */
function onPanelPicked() {
  sayPanel()
  saveProgress()
}
const atEnd = computed(() => (shown.value.at(-1) ?? 0) >= n.value - 1)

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
function saveProgress() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(async () => {
    const fp = issue.value?.fingerprint
    const s = cat.store()
    if (!fp || !s) return
    await s.exec(`INSERT INTO progress (fingerprint, page_index, panel_index, mode, finished, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (fingerprint) DO UPDATE SET page_index = excluded.page_index, panel_index = excluded.panel_index, mode = excluded.mode,
        finished = MAX(progress.finished, excluded.finished), updated_at = excluded.updated_at`,
    [fp, at.value, framed.value && panel.value >= 0 ? panel.value : null, framed.value ? 'panel' : 'page', atEnd.value ? 1 : 0, new Date().toISOString()])
  }, 400)
}

// --- Input ---

function onKey(e: KeyboardEvent) {
  if (editing.value && e.key === 'Escape') { e.preventDefault(); closeEditor(); return }
  if (state.value !== 'ready' || editing.value || pagesOpen.value || e.altKey || e.ctrlKey || e.metaKey) return
  if ((e.target as HTMLElement).closest('input, select, textarea, [role="slider"], [role="listbox"]')) return
  // Letter, number and symbol keys only when the reader wants them (WCAG 2.1.4).
  if (e.key.length === 1 && e.key !== ' ' && !settings.reader.value.letterKeys) return
  const scrolls = settings.reader.value.fit === 'width' || settings.reader.value.fit === 'actual'
  switch (e.key) {
    case 'ArrowRight': case 'PageDown': case 'l': e.preventDefault(); void next(); break
    case 'ArrowLeft': case 'PageUp': case 'h': e.preventDefault(); void prev(); break
    case ' ':
      // Space scrolls a tall page first, then turns.
      if (scrolls && stage.value && stage.value.scrollTop + stage.value.clientHeight < stage.value.scrollHeight - 2) return
      e.preventDefault(); void (e.shiftKey ? prev() : next()); break
    case 'Home': e.preventDefault(); void goTo(0); break
    case 'End': e.preventDefault(); void goTo(n.value - 1); break
    case 'f': e.preventDefault(); toggleFullscreen(); break
    case 'v': e.preventDefault(); view.value = !view.value; break
    case 'e': e.preventDefault(); void openEditor(); break
    case '+': case '=': if (framed.value) { e.preventDefault(); panelStage.value?.zoomIn() } break
    case '-': case '_': if (framed.value) { e.preventDefault(); panelStage.value?.zoomOut() } break
    case '0': if (framed.value) { e.preventDefault(); panelStage.value?.reset() } break
    case 'Escape': if (!document.fullscreenElement) void navigateTo(backTo.value); break
  }
}
onMounted(() => window.addEventListener('keydown', onKey))

/**
 * Frame view's click zones: a single click waits a moment, because the first
 * click of a double-click (go to that panel) must not also turn.
 */
let tapTimer: ReturnType<typeof setTimeout> | undefined
function onPanelTap(x: number, width: number) {
  if (tapTimer) { clearTimeout(tapTimer); tapTimer = undefined; return } // the second click of a double-click
  tapTimer = setTimeout(() => {
    tapTimer = undefined
    void (x < width / 3 ? prev() : next())
  }, 260)
}

/** Click zones: the left third goes back, the rest forward. */
function onStageClick(e: MouseEvent) {
  if ((e.target as HTMLElement).closest('button, a')) return
  const r = stage.value!.getBoundingClientRect()
  if (e.clientX - r.left < r.width / 3) void prev()
  else void next()
}

/** The wheel turns pages when the page fits the screen; otherwise it scrolls, and turns at the ends. */
let wheelAt = 0
function onWheel(e: WheelEvent) {
  const el = stage.value!
  const fits = el.scrollHeight <= el.clientHeight + 2 && el.scrollWidth <= el.clientWidth + 2
  const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2
  const atTop = el.scrollTop <= 0
  if (!fits && !(e.deltaY > 0 && atBottom) && !(e.deltaY < 0 && atTop)) return
  e.preventDefault()
  const now = performance.now()
  if (now - wheelAt < 350 || Math.abs(e.deltaY) < 4) return
  wheelAt = now
  void (e.deltaY > 0 ? next() : prev())
}

const fullscreen = ref(false)
function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen()
  else void document.documentElement.requestFullscreen().catch(() => {})
}
const onFs = () => { fullscreen.value = !!document.fullscreenElement }
onMounted(() => document.addEventListener('fullscreenchange', onFs))

watch([() => settings.reader.value.spread, () => settings.reader.value.wideAlone], () => { if (state.value === 'ready') void goTo(at.value, false) })
// Switching between page and frame view keeps the page.
watch(framed, (f) => {
  if (state.value !== 'ready') return
  panel.value = -1
  map.value = null
  void goTo(at.value, false).then(() => cat.announce(f ? 'Frame view: panel by panel' : 'Page view'))
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  document.removeEventListener('fullscreenchange', onFs)
  clearTimeout(saveTimer)
  clearTimeout(tapTimer)
  saveProgress()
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
const view = computed({
  get: () => settings.reader.value.view === 'panels',
  set: (v: boolean) => { void settings.setReader({ view: v ? 'panels' : 'page' }) },
})
const matte = computed({
  get: () => settings.reader.value.matte,
  set: (v: 'black' | 'white' | 'blur') => { void settings.setReader({ matte: v }) },
})
const matteItems = [
  { label: 'Black matte', value: 'black' },
  { label: 'White matte', value: 'white' },
  { label: 'Blurred', value: 'blur' },
]
const spread = computed({
  get: () => settings.reader.value.spread === 'spread',
  set: (v: boolean) => { void settings.setReader({ spread: v ? 'spread' : 'single' }) },
})

const innerClass = computed(() => {
  switch (settings.reader.value.fit) {
    case 'page': return 'h-full w-full items-center justify-center'
    case 'height': return 'h-full min-w-full w-max items-center justify-center'
    case 'width': return 'w-full items-start justify-center'
    default: return 'min-h-full min-w-full w-max items-start justify-center'
  }
})
const imgClass = computed(() => {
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
const panelPosition = computed(() => {
  if (!framed.value || !map.value) return ''
  if (!panelCount.value) return 'Whole page'
  return panel.value < 0 ? `${panelCount.value} panels` : `Panel ${panel.value + 1} of ${panelCount.value}`
})
/** Why frame view shows this page the way it does, when it isn't plain panels. */
const frameNote = computed(() => {
  const m = map.value
  if (!framed.value || !m || m.edited) return ''
  if (m.byBalloons) return 'No clear gutters: read by its speech balloons.'
  if (m.uncertain) return 'Panels unclear: shown whole.'
  return ''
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
        <USwitch v-model="view" label="Panels" size="sm" class="text-sm" data-testid="panels-switch" />
        <template v-if="framed">
          <USelect v-model="matte" :items="matteItems" value-key="value" size="sm" class="w-36" aria-label="Matte" />
        </template>
        <template v-else>
          <USelect v-model="fit" :items="fitItems" value-key="value" size="sm" class="w-32" aria-label="Fit" />
          <USwitch v-model="spread" label="Two pages" size="sm" class="text-sm" />
        </template>
        <UButton icon="i-lucide-square-dashed" color="neutral" variant="ghost" class="text-white" aria-keyshortcuts="e" :disabled="!!editing" data-testid="fix-panels" @click="openEditor">Fix panels</UButton>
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
      <PanelEditor
        v-else-if="editing && urls.get(editing.page)"
        :src="urls.get(editing.page)!" :alt="`Page ${editing.page + 1} of ${n}`" :start="editing.start" :start-whole="editing.whole"
        :edited="editedNow" :save="saveEdit" :revert="revertEdit" :export-comic="exportComicMaps" @close="closeEditor"
      />
      <PanelStage
        v-else-if="framed && urls.get(at) && frameDims"
        ref="panelStage" v-model:panel="panel" :src="urls.get(at)!" :alt="`Page ${at + 1} of ${n}`"
        :width="frameDims.w" :height="frameDims.h" :panels="map?.wholePage ? [] : map?.panels ?? []" :views="map?.wholePage ? [] : map?.views ?? []"
        :by-balloons="!!map?.byBalloons" :matte="matte" @tap="onPanelTap" @update:panel="onPanelPicked"
      />
      <div
        v-else ref="stage" class="h-full overflow-auto" :class="background" data-testid="stage"
        @click="onStageClick" @wheel="onWheel"
      >
        <div class="flex" :class="innerClass">
          <template v-for="i in shown" :key="i">
            <img
              v-if="urls.get(i)" :src="urls.get(i)" :alt="`Page ${i + 1} of ${n}`" :class="imgClass"
              class="block select-none" draggable="false" data-testid="page-image"
            >
            <canvas v-else-if="pages[i]?.render" :ref="(el: unknown) => drawPdf(el, i)" :class="imgClass" :aria-label="`Page ${i + 1} of ${n}`" role="img" />
            <div v-else class="grid aspect-[2/3] h-full place-items-center text-white/60">Page {{ i + 1 }} couldn't be read</div>
          </template>
        </div>
      </div>
    </main>

    <footer v-if="state === 'ready'" class="flex items-center gap-3 border-t border-white/10 bg-neutral-950 px-3 py-2">
      <UButton icon="i-lucide-chevron-left" color="neutral" variant="ghost" class="text-white" aria-label="Previous page" :disabled="at === 0" @click="prev" />
      <USlider v-model="slider" :min="1" :max="Math.max(1, n)" class="flex-1" aria-label="Page" />
      <UButton icon="i-lucide-chevron-right" color="neutral" variant="ghost" class="text-white" aria-label="Next page" :disabled="atEnd" @click="next" />
      <!-- Zoom without the keyboard or a wheel (WCAG 2.5.7): double-click a panel to go to it. -->
      <div v-if="framed && panelStage" class="flex items-center" role="group" aria-label="Zoom">
        <UButton icon="i-lucide-zoom-out" color="neutral" variant="ghost" class="text-white" aria-label="Zoom out (−)" @click="panelStage.zoomOut()" />
        <UButton icon="i-lucide-zoom-in" color="neutral" variant="ghost" class="text-white" aria-label="Zoom in (+)" @click="panelStage.zoomIn()" />
        <UButton v-if="panelStage.moved" icon="i-lucide-scan" color="neutral" variant="ghost" class="text-white" aria-label="Back to the panel (0)" @click="panelStage.reset()" />
      </div>
      <span v-if="frameNote" class="hidden text-xs text-white/70 md:inline" data-testid="frame-note">{{ frameNote }}</span>
      <span v-if="panelPosition" class="text-right text-sm tabular-nums" data-testid="panel-position">{{ panelPosition }}</span>
      <span class="w-36 text-right text-sm tabular-nums" data-testid="position">{{ position }}</span>
    </footer>

    <UModal v-model:open="pagesOpen" title="Pages" :ui="{ content: 'max-w-5xl' }">
      <template #body>
        <ul class="grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-3" aria-label="Pages">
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
