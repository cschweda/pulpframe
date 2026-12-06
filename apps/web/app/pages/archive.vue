<script setup lang="ts">
definePageMeta({ layout: 'spike' })
import { browse, type CollectionItem, type ExtractProgress, type Opened, type OpenedCollection, type OpenedComic } from '@pulpframe/archive'
import { ComicReader, canShowJpegXl } from '@pulpframe/archive/client'

useHead({ title: 'Archive reading · PulpFrame spike' })

interface Metrics {
  /** Increases with every file opened (lets tests tell runs apart). */
  run: number
  file: string
  sizeMB: number
  kind: string
  misnamed: boolean
  pages: number
  strategy: string
  fromCache: boolean
  sniffMs: number
  listMs: number
  /** File chosen → page 1 decoded and on screen. */
  firstPageMs: number | null
  extractMs: number | null
  heapMB: number | null
  cacheFallback: string | null
  readAll: {
    pages: number
    totalMs: number
    avgMs: number
    maxMs: number
    /** PDF pages drawn with pdf.js, and main-thread long tasks (>50 ms) while drawing them. */
    rendered: number
    renderAvgMs: number | null
    renderMaxMs: number | null
    longTasks: number
    longTaskMs: number
  } | null
  /** PDF only: pages shown from their own JPEG vs drawn by pdf.js, and why. */
  pdf: { jpegPages: number, renderPages: number, reasons: Record<string, number> } | null
  /** Inside a collection: how the comic was got out of the ZIP, and how long it took. */
  nested: { how: string, ms: number } | null
  error: string | null
}

let reader: ComicReader | null = null
const comic = shallowRef<OpenedComic | null>(null)
const metrics = ref<Metrics | null>(null)
const progress = ref<ExtractProgress | null>(null)
const index = ref(0)
const src = ref<string | null>(null)
const canvasHost = ref<HTMLDivElement | null>(null)
const showing = ref<'img' | 'canvas' | 'notice'>('img')
/** Shown instead of a page the browser can't decode. */
const notice = ref('')
const RENDER_WIDTH = 900
const pageInfo = ref('')
const busy = ref(false)
const message = ref('')
let t0 = 0
let firstShown = false
let run = 0

/** Collections being browsed: the ZIP picked, then any ZIP of comics opened inside it. */
const stack = shallowRef<OpenedCollection[]>([])
const folder = ref('')
const query = ref('')
const current = computed(() => stack.value.at(-1) ?? null)
const listing = computed(() => current.value ? browse(current.value.items, folder.value, query.value) : null)
const crumbs = computed(() => folder.value ? folder.value.split('/').map((name, i, all) => ({ name, path: all.slice(0, i + 1).join('/') })) : [])

onMounted(() => {
  // ?pdf-main-thread compares pdf.js painting on the main thread with its renderer worker.
  reader = new ComicReader(new URLSearchParams(location.search).has('pdf-main-thread') ? { pdfWorkerRendering: false } : {})
  reader.onProgress((p) => {
    if (p.id !== comic.value?.id) return
    progress.value = p
    if (p.finished && metrics.value) {
      metrics.value.extractMs = Math.round(p.ms)
      metrics.value.heapMB = round(p.heapBytes / 1048576)
      metrics.value.cacheFallback = p.cacheFallback
    }
  })
})
onBeforeUnmount(() => {
  reader?.terminate()
  if (src.value) URL.revokeObjectURL(src.value)
})

const round = (n: number) => Math.round(n * 10) / 10

async function onFile(ev: Event) {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = '' // so choosing the same file again still fires "change"
  if (!file || !reader) return
  await closeComic()
  for (const c of [...stack.value].reverse()) await reader.close(c.id)
  stack.value = []
  await openWith(() => reader!.open(file), file.name, file.size)
}

/** Open a comic file, or a comic inside a collection, and show page 1; a collection is listed instead. */
async function openWith(open: () => Promise<Opened>, name: string, size: number) {
  if (!reader) return
  progress.value = null
  firstShown = false
  t0 = performance.now()
  metrics.value = {
    run: ++run, file: name, sizeMB: round(size / 1048576), kind: '', misnamed: false, pages: 0, strategy: '',
    fromCache: false, sniffMs: 0, listMs: 0, firstPageMs: null, extractMs: null, heapMB: null, cacheFallback: null,
    readAll: null, pdf: null, nested: null, error: null,
  }
  busy.value = true
  try {
    const c = await open()
    if (c.kind === 'collection') {
      stack.value = [...stack.value, c]
      folder.value = ''
      query.value = ''
      metrics.value = null
      message.value = `“${c.name}” holds ${c.items.length} comics. Choose one to read.`
      await nextTick()
      document.getElementById('collection-title')?.focus()
      return
    }
    comic.value = c
    Object.assign(metrics.value, {
      kind: c.kind, misnamed: c.misnamed, pages: c.pages.length, strategy: c.strategy, fromCache: c.fromCache,
      sniffMs: round(c.timings.sniffMs), listMs: round(c.timings.listMs),
      nested: c.nested ? { how: c.nested.how, ms: round(c.nested.ms) } : null,
    })
    if (c.fromCache || c.strategy !== 'extract-once') metrics.value.extractMs = 0
    if (c.kind === 'pdf') {
      const reasons: Record<string, number> = {}
      for (const p of c.pages) if (p.reason) reasons[p.reason] = (reasons[p.reason] ?? 0) + 1
      const renderPages = c.pages.filter(p => p.render).length
      metrics.value.pdf = { jpegPages: c.pages.length - renderPages, renderPages, reasons }
    }
    message.value = `Opened “${name}”: ${c.pages.length} pages.`
    await show(0)
  } catch (e) {
    if (metrics.value) metrics.value.error = (e as Error).message
    message.value = `Could not open “${name}”: ${(e as Error).message}`
  } finally {
    busy.value = false
  }
}

/** Read a comic from the collection being browsed. */
async function openItem(item: CollectionItem) {
  const col = current.value
  if (!col || !reader) return
  await closeComic()
  await openWith(() => reader!.openItem(col.id, item.path), item.path, item.size)
}

async function closeComic() {
  if (comic.value && reader) await reader.close(comic.value.id)
  comic.value = null
  metrics.value = null
}

/** Leave the comic and return to the list it was picked from. */
async function backToCollection() {
  await closeComic()
  message.value = `Back to “${current.value?.name}”.`
  await nextTick()
  document.getElementById('collection-title')?.focus()
}

/** Breadcrumb: go back to collection `i` in the stack, at `path` within it. */
async function goTo(i: number, path: string) {
  await closeComic()
  for (const c of stack.value.slice(i + 1).reverse()) await reader?.close(c.id)
  stack.value = stack.value.slice(0, i + 1)
  folder.value = path
  query.value = ''
}

async function show(i: number) {
  const c = comic.value
  if (!c || !reader || i < 0 || i >= c.pages.length) return
  index.value = i
  if (c.pages[i]!.render) {
    // Not a single JPEG: pdf.js draws it into a fresh canvas, swapped in when done.
    const canvas = document.createElement('canvas')
    const width = Math.min(RENDER_WIDTH, canvasHost.value?.parentElement?.clientWidth || RENDER_WIDTH)
    canvas.style.width = `${width}px`
    canvas.className = 'rounded border border-default'
    canvas.setAttribute('role', 'img')
    canvas.setAttribute('aria-label', `Page ${i + 1} of ${metrics.value?.file ?? 'the comic'}`)
    canvas.dataset.testid = 'page-canvas'
    const r = await reader.renderPdfPage(c.id, i, canvas, width)
    if (comic.value !== c) return
    canvasHost.value?.replaceChildren(canvas)
    showing.value = 'canvas'
    pageInfo.value = `drawn by pdf.js in ${Math.round(r.ms)} ms · ${r.width}×${r.height} · ${c.pages[i]!.reason}`
    markFirst()
    return
  }
  const r = await reader.page(c.id, i)
  if (comic.value !== c) return // another file was opened meanwhile
  const url = URL.createObjectURL(r.blob)
  // Decode before swapping so the old page stays up until the new one is ready.
  const img = new Image()
  img.src = url
  try {
    await img.decode()
  } catch {
    URL.revokeObjectURL(url)
    if (comic.value !== c) return
    const p = c.pages[i]!
    notice.value = p.type === 'image/jxl' && !await canShowJpegXl()
      ? `Page ${i + 1} is a JPEG XL image, which this browser can't show yet. The rest of the comic is fine; this page will show in a browser that supports JPEG XL.`
      : `Page ${i + 1} (${p.path}) couldn't be shown. The image may be damaged.`
    showing.value = 'notice'
    pageInfo.value = ''
    markFirst()
    return
  }
  if (src.value) URL.revokeObjectURL(src.value)
  src.value = url
  showing.value = 'img'
  pageInfo.value = `${round(r.ms)} ms from ${r.from}${r.waited ? ' (waited for extraction)' : ''} · ${img.naturalWidth}×${img.naturalHeight}`
  markFirst()
}

function markFirst() {
  if (!firstShown && metrics.value) {
    firstShown = true
    metrics.value.firstPageMs = Math.round(performance.now() - t0)
  }
}

/**
 * Fetch every page in order and time each fetch (not decoding). PDF pages that
 * need it are drawn with pdf.js into off-screen canvases, while counting
 * main-thread long tasks to see whether drawing really stays off the main thread.
 */
async function readAll() {
  const c = comic.value
  const m = metrics.value
  if (!c || !reader || !m) return
  busy.value = true
  const times: number[] = []
  const renders: number[] = []
  let longTasks = 0
  let longTaskMs = 0
  const observer = typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes.includes('longtask')
    ? new PerformanceObserver((list) => {
        for (const e of list.getEntries()) { longTasks++; longTaskMs += e.duration }
      })
    : null
  const start = performance.now()
  try {
    for (const p of c.pages) {
      const s = performance.now()
      if (p.render) {
        observer?.observe({ type: 'longtask' })
        const r = await reader.renderPdfPage(c.id, p.index, document.createElement('canvas'), RENDER_WIDTH)
        observer?.disconnect()
        if (comic.value !== c) return
        renders.push(r.ms)
      } else {
        const r = await reader.page(c.id, p.index)
        if (comic.value !== c) return
        if (!r.blob.size) throw new Error(`Page ${p.index + 1} is empty`)
      }
      times.push(performance.now() - s)
    }
    const totalMs = performance.now() - start
    m.readAll = {
      pages: times.length, totalMs: Math.round(totalMs),
      avgMs: round(totalMs / times.length), maxMs: round(Math.max(...times)),
      rendered: renders.length,
      renderAvgMs: renders.length ? round(renders.reduce((a, b) => a + b, 0) / renders.length) : null,
      renderMaxMs: renders.length ? round(Math.max(...renders)) : null,
      longTasks, longTaskMs: Math.round(longTaskMs),
    }
    message.value = `Read all ${times.length} pages in ${(totalMs / 1000).toFixed(2)} s.`
  } catch (e) {
    if (comic.value === c) m.error = (e as Error).message
  } finally {
    busy.value = false
  }
}

async function clearCache() {
  await reader?.clearCache()
  message.value = 'Page cache cleared.'
}

function onKey(e: KeyboardEvent) {
  if (!comic.value || (e.target as HTMLElement).closest('input, button')) return
  if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); void show(index.value + 1) }
  if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); void show(index.value - 1) }
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div class="mx-auto max-w-6xl space-y-6 p-6">
    <div>
      <h1 class="text-2xl font-bold">Goal 2 · Archive reading</h1>
      <p class="text-muted">
        Open a CBZ, CBR, CB7 or PDF. Everything is read in a background worker. CBZ pages are read on demand;
        RAR and 7z pages are extracted once, in the background, into this browser's private storage.
        PDF pages that are a single JPEG are shown from that JPEG's own bytes; other PDF pages are drawn by pdf.js.
        A ZIP of comics opens as a collection: browse its folders or search it, then pick a comic.
      </p>
    </div>

    <p class="sr-only" aria-live="polite">{{ message }}</p>

    <div class="flex flex-wrap items-center gap-3">
      <label class="flex items-center gap-2">
        <span class="font-medium">Comic file</span>
        <input
          type="file" accept=".cbz,.cbr,.cb7,.zip,.rar,.7z,.pdf" data-testid="comic-file"
          class="rounded border border-default p-1 text-sm" :disabled="busy" @change="onFile"
        >
      </label>
      <UButton variant="soft" icon="i-lucide-gauge" :disabled="busy || !comic" @click="readAll">Read every page</UButton>
      <UButton variant="ghost" color="neutral" icon="i-lucide-eraser" :disabled="busy" @click="clearCache">Clear page cache</UButton>
    </div>

    <section v-if="current && !comic && listing" class="space-y-3 rounded border border-default p-4" aria-labelledby="collection-title" data-testid="collection">
      <h2 id="collection-title" tabindex="-1" class="text-lg font-semibold focus:outline-none">
        {{ current.name }}
        <span class="text-sm font-normal text-muted">· a collection of {{ current.items.length }} comics</span>
      </h2>
      <nav aria-label="Where you are in the collection">
        <ol class="flex flex-wrap items-center gap-1 text-sm">
          <template v-for="(c, i) in stack" :key="c.id">
            <li v-if="i" aria-hidden="true" class="text-muted">›</li>
            <li>
              <UButton
                variant="link" size="sm" icon="i-lucide-archive"
                :aria-current="i === stack.length - 1 && !folder ? 'page' : undefined" @click="goTo(i, '')"
              >{{ c.name }}</UButton>
            </li>
          </template>
          <template v-for="(f, i) in crumbs" :key="f.path">
            <li aria-hidden="true" class="text-muted">/</li>
            <li>
              <UButton
                variant="link" size="sm"
                :aria-current="i === crumbs.length - 1 ? 'page' : undefined" @click="goTo(stack.length - 1, f.path)"
              >{{ f.name }}</UButton>
            </li>
          </template>
        </ol>
      </nav>
      <UInput
        v-model="query" icon="i-lucide-search" placeholder="Search every comic in this collection"
        aria-label="Search every comic in this collection" class="w-full max-w-md" data-testid="collection-search"
      />
      <ul class="divide-y divide-default" data-testid="collection-list">
        <li v-for="f in listing.folders" :key="f.path">
          <button type="button" class="flex w-full items-center gap-2 rounded p-2 text-left hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary" @click="folder = f.path">
            <UIcon name="i-lucide-folder" class="shrink-0 text-muted" aria-hidden="true" />
            <span class="flex-1 break-all">{{ f.name }}</span>
            <span class="text-sm text-muted">{{ f.count }} {{ f.count === 1 ? 'comic' : 'comics' }}</span>
          </button>
        </li>
        <li v-for="i in listing.items" :key="i.path">
          <button type="button" class="flex w-full items-center gap-2 rounded p-2 text-left hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary" :disabled="busy" @click="openItem(i)">
            <UIcon :name="i.kind === 'images' ? 'i-lucide-images' : 'i-lucide-book-open'" class="shrink-0 text-muted" aria-hidden="true" />
            <span class="flex-1 break-all">
              {{ i.name }}
              <span v-if="query && i.folder" class="block text-xs text-muted">in {{ i.folder }}</span>
            </span>
            <span class="text-sm whitespace-nowrap text-muted">
              {{ i.kind === 'images' ? `${i.pages} pages · ` : '' }}{{ round(i.size / 1048576) }} MB
            </span>
          </button>
        </li>
        <li v-if="!listing.folders.length && !listing.items.length" class="p-2 text-muted">No comics match “{{ query }}”.</li>
      </ul>
    </section>

    <div v-if="current && comic" class="flex flex-wrap items-center gap-2">
      <UButton icon="i-lucide-arrow-left" variant="soft" @click="backToCollection">Back to {{ current.name }}</UButton>
    </div>

    <div v-if="metrics" class="grid gap-6 md:grid-cols-[1fr_20rem]">
      <div class="space-y-2">
        <div v-if="comic" class="flex items-center gap-2">
          <UButton icon="i-lucide-chevron-left" variant="soft" :disabled="index === 0" aria-label="Previous page" @click="show(index - 1)" />
          <span class="tabular-nums" data-testid="page-number">Page {{ index + 1 }} of {{ comic.pages.length }}</span>
          <UButton icon="i-lucide-chevron-right" variant="soft" :disabled="index >= comic.pages.length - 1" aria-label="Next page" @click="show(index + 1)" />
          <span class="text-sm text-muted">{{ pageInfo }}</span>
        </div>
        <div v-show="showing === 'canvas'" ref="canvasHost" />
        <p v-if="showing === 'notice'" class="max-w-prose rounded border border-warning bg-warning/10 p-4" role="status" data-testid="page-notice">
          {{ notice }}
        </p>
        <img
          v-if="src" v-show="showing === 'img'" :src="src" :alt="`Page ${index + 1} of ${metrics.file}`"
          class="max-h-[80vh] w-auto rounded border border-default" data-testid="page-image"
        >
      </div>

      <aside class="space-y-3 text-sm">
        <p v-if="metrics.error" class="rounded border border-error p-2" role="alert">{{ metrics.error }}</p>
        <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt class="text-muted">File</dt><dd class="break-all">{{ metrics.file }} ({{ metrics.sizeMB }} MB)</dd>
          <dt class="text-muted">Really</dt>
          <dd>
            {{ metrics.kind.toUpperCase() || '…' }}
            <UBadge v-if="metrics.misnamed" color="warning" variant="soft">misnamed</UBadge>
          </dd>
          <template v-if="metrics.nested">
            <dt class="text-muted">From the ZIP</dt>
            <dd data-testid="nested-how">
              {{ { slice: 'read in place (stored)', unpacked: 'unpacked to disk', reused: 'unpacked earlier', images: 'folder of pages' }[metrics.nested.how] }},
              {{ metrics.nested.ms }} ms
            </dd>
          </template>
          <dt class="text-muted">Pages</dt><dd>{{ metrics.pages }}</dd>
          <dt class="text-muted">Strategy</dt><dd>{{ metrics.strategy }}{{ metrics.fromCache ? ' (cached)' : '' }}</dd>
          <dt class="text-muted">Listed in</dt><dd>{{ metrics.listMs }} ms</dd>
          <dt class="text-muted">First page</dt><dd>{{ metrics.firstPageMs ?? '…' }} ms</dd>
          <dt class="text-muted">Extraction</dt>
          <dd>
            <template v-if="metrics.extractMs !== null">{{ metrics.extractMs ? `${(metrics.extractMs / 1000).toFixed(2)} s` : 'not needed' }}</template>
            <template v-else-if="progress">{{ progress.done }} / {{ progress.total }} pages…</template>
            <template v-else>…</template>
          </dd>
          <template v-if="metrics.heapMB">
            <dt class="text-muted">WASM heap</dt><dd>{{ metrics.heapMB }} MB</dd>
          </template>
          <template v-if="metrics.readAll">
            <dt class="text-muted">Every page</dt>
            <dd>{{ (metrics.readAll.totalMs / 1000).toFixed(2) }} s · avg {{ metrics.readAll.avgMs }} ms · max {{ metrics.readAll.maxMs }} ms</dd>
            <template v-if="metrics.readAll.rendered">
              <dt class="text-muted">pdf.js draws</dt>
              <dd>
                avg {{ metrics.readAll.renderAvgMs }} ms · max {{ metrics.readAll.renderMaxMs }} ms ·
                {{ metrics.readAll.longTasks }} long tasks ({{ metrics.readAll.longTaskMs }} ms) on the main thread
              </dd>
            </template>
          </template>
          <template v-if="metrics.pdf">
            <dt class="text-muted">PDF pages</dt>
            <dd>
              {{ metrics.pdf.jpegPages }} original JPEG · {{ metrics.pdf.renderPages }} drawn by pdf.js
              <ul v-if="metrics.pdf.renderPages" class="text-muted">
                <li v-for="(n, why) in metrics.pdf.reasons" :key="why">{{ n }} × {{ why }}</li>
              </ul>
            </dd>
          </template>
        </dl>
        <details>
          <summary class="cursor-pointer text-muted">Raw numbers</summary>
          <pre class="overflow-auto text-xs" data-testid="metrics">{{ JSON.stringify(metrics, null, 2) }}</pre>
        </details>
      </aside>
    </div>
  </div>
</template>
