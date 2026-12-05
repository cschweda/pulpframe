<script setup lang="ts">
definePageMeta({ layout: 'spike' })
import type { OpenedComic } from '@pulpframe/archive'
import { ComicReader, canShowJpegXl } from '@pulpframe/archive/client'

useHead({ title: 'Full color · PulpFrame spike' })

interface Expectation {
  id: string
  about: string
  honoured: number[]
  ignored: number[]
  css: { honoured: string, ignored: string }
  p3?: { honoured: number[], ignored: number[] }
  tolerance?: number
  optional?: boolean
  path?: 'jpeg' | 'render'
}
interface Expected { files: Record<string, Expectation>, pdf: Expectation[] }

interface Tile {
  key: string
  name: string
  exp: Expectation
  /** Object URL of the page's original bytes, shown with <img>. */
  url: string | null
  /** PDF pages pdf.js has to draw. */
  render: boolean
  state: 'loading' | 'done' | 'unsupported' | 'error'
  note: string
}
interface Group { label: string, file: string, how: string, tiles: Tile[] }

const SOURCES = [
  { file: 'Color test.cbz', label: 'CBZ', how: 'zip.js, random access' },
  { file: 'Color test.cb7', label: 'CB7', how: 'libarchive, extracted to the page cache' },
  { file: 'Color test.pdf', label: 'PDF', how: 'JPEG pages from their own bytes; one page drawn by pdf.js' },
]
const DRAW_SIZE = 96

const groups = ref<Group[]>([])
const loading = ref(false)
const status = ref('')
const wideGamut = ref<boolean | null>(null)
const jxl = ref<boolean | null>(null)
const urls: string[] = []
const canvases = new Map<string, HTMLCanvasElement>()
let reader: ComicReader | null = null
const opened: OpenedComic[] = []

onMounted(async () => {
  wideGamut.value = matchMedia('(color-gamut: p3)').matches
  jxl.value = await canShowJpegXl()
})

onBeforeUnmount(() => {
  for (const u of urls) URL.revokeObjectURL(u)
  reader?.terminate()
})

async function load() {
  loading.value = true
  status.value = 'Loading the test files…'
  try {
    reader ??= new ComicReader()
    const expected = await (await fetch('/color-test/expected.json')).json() as Expected
    const out: Group[] = []
    for (const s of SOURCES) {
      const res = await fetch(`/color-test/${encodeURIComponent(s.file)}`)
      if (!res.ok) continue // the CB7 needs 7zz to build
      const file = new File([await res.blob()], s.file, { lastModified: 0 })
      const c = await reader.open(file)
      if (c.kind === 'collection') continue
      opened.push(c)
      const tiles = c.pages.map((p, i): Tile => {
        const exp = c.kind === 'pdf' ? expected.pdf[i]! : expected.files[p.path]!
        return { key: `${s.label}-${exp.id}`, name: c.kind === 'pdf' ? `Page ${i + 1}` : p.path, exp, url: null, render: !!p.render, state: 'loading', note: '' }
      })
      out.push({ label: s.label, file: s.file, how: s.how, tiles })
      groups.value = [...out]
      for (let i = 0; i < tiles.length; i++) await fill(c, i, out.at(-1)!.tiles[i]!)
    }
    status.value = `Showing ${out.reduce((n, g) => n + g.tiles.length, 0)} test pages from ${out.length} files.`
  } catch (e) {
    status.value = `Could not load the test files: ${(e as Error).message}`
  } finally {
    loading.value = false
  }
}

async function fill(c: OpenedComic, i: number, tile: Tile) {
  const t = reactive(tile)
  try {
    if (t.render) {
      await nextTick()
      const host = document.querySelector<HTMLElement>(`[data-canvas-host="${t.key}"]`)
      const canvas = document.createElement('canvas')
      canvas.style.width = `${DRAW_SIZE}px`
      canvas.setAttribute('role', 'img')
      canvas.setAttribute('aria-label', `${t.name}, drawn by pdf.js`)
      canvas.dataset.testid = 'sample'
      await reader!.renderPdfPage(c.id, i, canvas, DRAW_SIZE)
      host?.replaceChildren(canvas)
      canvases.set(t.key, canvas)
      t.note = 'Drawn by pdf.js'
      t.state = 'done'
      return
    }
    const r = await reader!.page(c.id, i)
    const url = URL.createObjectURL(r.blob)
    urls.push(url)
    const img = new Image()
    img.src = url
    try {
      await img.decode()
    } catch {
      t.state = c.pages[i]!.type === 'image/jxl' && !await canShowJpegXl() ? 'unsupported' : 'error'
      t.note = t.state === 'unsupported' ? 'This browser can\'t show JPEG XL' : 'Could not be decoded'
      return
    }
    t.url = url
    t.note = r.from === 'pdf-jpeg' ? 'The JPEG\'s own bytes' : `Original bytes (${r.from})`
    t.state = 'done'
  } catch (e) {
    t.state = 'error'
    t.note = (e as Error).message
  }
}
</script>

<template>
  <div class="mx-auto max-w-6xl space-y-6 p-6">
    <div class="space-y-2">
      <h1 class="text-2xl font-bold">Goal 6 · Full color</h1>
      <p class="max-w-prose text-muted">
        Pages are shown from their original bytes in an <code>&lt;img&gt;</code>; nothing is redrawn or recompressed.
        Each test page below is a flat colour with an embedded colour profile. Most use a deliberately odd profile that
        swaps red and blue: the stored pixels are blue, and only a browser that applies the profile shows orange.
      </p>
      <p class="max-w-prose text-muted">
        Compare each page with the swatch beside it. <strong>Should look like</strong> is what the profile says;
        <strong>if the profile were ignored</strong> is what you'd see without it.
      </p>
    </div>

    <dl class="grid max-w-prose grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
      <dt class="text-muted">Your screen</dt>
      <dd data-testid="gamut">
        <template v-if="wideGamut === null">…</template>
        <template v-else-if="wideGamut">Wide gamut (Display P3 or more): case 09 should look more vivid than case 10.</template>
        <template v-else>sRGB: cases 09 and 10 will look the same here, which is correct.</template>
      </dd>
      <dt class="text-muted">JPEG XL</dt>
      <dd data-testid="jxl">{{ jxl === null ? '…' : jxl ? 'Supported in this browser' : 'Not supported in this browser' }}</dd>
    </dl>

    <UButton icon="i-lucide-palette" :loading="loading" :disabled="loading" @click="load">
      {{ groups.length ? 'Load again' : 'Load the test pages' }}
    </UButton>
    <p class="sr-only" aria-live="polite">{{ status }}</p>
    <p v-if="status && !loading" class="text-sm text-muted">{{ status }}</p>

    <section v-for="g in groups" :key="g.file" :aria-labelledby="`g-${g.label}`" class="space-y-3">
      <h2 :id="`g-${g.label}`" class="text-lg font-semibold">
        {{ g.file }} <span class="text-sm font-normal text-muted">· {{ g.how }}</span>
      </h2>
      <ul class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <li
          v-for="t in g.tiles" :key="t.key" class="flex gap-3 rounded border border-default p-3"
          :data-testid="`tile-${t.key}`" :data-state="t.state"
        >
          <div class="flex shrink-0 gap-1">
            <figure class="space-y-1 text-center">
              <div class="size-24">
                <div v-if="t.render" :data-canvas-host="t.key" />
                <img v-else-if="t.url" :src="t.url" :alt="`${t.name}: test page`" width="96" height="96" class="size-24" data-testid="sample">
                <div v-else-if="t.state === 'loading'" class="grid size-24 place-items-center text-xs text-muted">Loading…</div>
                <div v-else class="grid size-24 place-items-center border border-dashed border-warning p-1 text-xs">{{ t.note }}</div>
              </div>
              <figcaption class="text-xs text-muted">Page</figcaption>
            </figure>
            <figure class="space-y-1 text-center">
              <div class="size-24" :style="{ background: t.exp.css.honoured }" data-testid="swatch-honoured" />
              <figcaption class="text-xs text-muted">Should look like</figcaption>
            </figure>
            <figure class="space-y-1 text-center">
              <div class="mx-auto mt-6 size-12" :style="{ background: t.exp.css.ignored }" data-testid="swatch-ignored" />
              <figcaption class="mt-6 w-24 text-xs text-muted">If the profile were ignored</figcaption>
            </figure>
          </div>
          <div class="min-w-0 space-y-1 text-sm">
            <p class="font-medium break-words">{{ t.name }}</p>
            <p class="text-muted">{{ t.exp.about }}</p>
            <p v-if="t.note" class="text-xs text-muted">{{ t.note }}</p>
          </div>
        </li>
      </ul>
    </section>
  </div>
</template>
