<script setup lang="ts">
definePageMeta({ layout: 'spike' })
import {
  defaultReadingOrder, labelFileName, normalizeBox, parseLabel, serializeLabel,
  PAGE_KINDS, type Box, type PageKind, type PageLabel, type PageLayout,
} from '@pulpframe/panels'
import { ensurePermission, handleStore, naturalCompare, supportsFolderPicker } from '@pulpframe/sources'

useHead({ title: 'Label panels · PulpFrame spike' })

const IMAGE_RE = /\.(jpe?g|png|webp|gif|avif|jxl)$/i
const MIN_SIZE = 0.01 // boxes smaller than 1% of the page in either direction are dropped
const KEY_PAGES = 'label:pages'
const KEY_LABELS = 'label:labels'

const supported = ref(true)
const pagesDir = shallowRef<FileSystemDirectoryHandle>()
const labelsDir = shallowRef<FileSystemDirectoryHandle>()
const needsReconnect = ref(false)
const images = shallowRef<FileSystemFileHandle[]>([])
const labelled = ref(new Set<string>())
const index = ref(0)
const imageUrl = ref<string>()
const label = ref<PageLabel>()
const selected = ref<number | null>(null)
const status = ref('')
const announce = ref('')
const overlay = ref<HTMLDivElement>()

const current = computed(() => images.value[index.value])
const doneCount = computed(() => images.value.filter(h => labelled.value.has(labelFileName(h.name))).length)

// ---------- folders ----------

onMounted(async () => {
  supported.value = supportsFolderPicker()
  if (!supported.value) return
  const [p, l] = await Promise.all([handleStore.get(KEY_PAGES), handleStore.get(KEY_LABELS)])
  if (!p || !l) return
  pagesDir.value = p
  labelsDir.value = l
  const ok = await ensurePermission(p, 'read', false) && await ensurePermission(l, 'readwrite', false)
  if (ok) await loadFolders()
  else needsReconnect.value = true
})

async function reconnect() {
  if (!pagesDir.value || !labelsDir.value) return
  const ok = await ensurePermission(pagesDir.value, 'read', true)
    && await ensurePermission(labelsDir.value, 'readwrite', true)
  if (!ok) { status.value = 'Permission was not granted.'; return }
  needsReconnect.value = false
  await loadFolders()
}

async function pickPages() {
  try {
    const h = await window.showDirectoryPicker!({ id: 'label-pages', mode: 'read' })
    pagesDir.value = h
    await handleStore.set(KEY_PAGES, h)
    if (labelsDir.value) await loadFolders()
  } catch (e) { if ((e as DOMException).name !== 'AbortError') throw e }
}

async function pickLabels() {
  try {
    const h = await window.showDirectoryPicker!({ id: 'label-labels', mode: 'readwrite' })
    labelsDir.value = h
    await handleStore.set(KEY_LABELS, h)
    if (pagesDir.value) await loadFolders()
  } catch (e) { if ((e as DOMException).name !== 'AbortError') throw e }
}

async function loadFolders() {
  if (!pagesDir.value || !labelsDir.value) return
  const imgs: FileSystemFileHandle[] = []
  for await (const h of pagesDir.value.values()) {
    if (h.kind === 'file' && IMAGE_RE.test(h.name)) imgs.push(h)
  }
  imgs.sort((a, b) => naturalCompare(a.name, b.name))
  const done = new Set<string>()
  for await (const h of labelsDir.value.values()) {
    if (h.kind === 'file' && h.name.endsWith('.json')) done.add(h.name)
  }
  images.value = imgs
  labelled.value = done
  // Resume at the first page without a label.
  const firstTodo = imgs.findIndex(h => !done.has(labelFileName(h.name)))
  await openPage(firstTodo === -1 ? 0 : firstTodo)
}

// ---------- pages ----------

async function openPage(i: number) {
  if (i < 0 || i >= images.value.length) return
  await flushSave()
  index.value = i
  selected.value = null
  const handle = images.value[i]!
  const file = await handle.getFile()
  if (imageUrl.value) URL.revokeObjectURL(imageUrl.value)
  imageUrl.value = URL.createObjectURL(file) // original bytes, no canvas (design.md §8)
  label.value = await readLabel(handle.name)
  announce.value = `Page ${i + 1} of ${images.value.length}: ${handle.name}. ${label.value.panels.length} panels.`
}

async function readLabel(image: string): Promise<PageLabel> {
  const blank: PageLabel = {
    version: 1, image, width: 0, height: 0, kind: 'story', wholePage: false, panels: [], updatedAt: '',
  }
  try {
    const fh = await labelsDir.value!.getFileHandle(labelFileName(image))
    return parseLabel(await (await fh.getFile()).text())
  } catch (e) {
    if ((e as DOMException).name === 'NotFoundError') return blank
    status.value = `Couldn't read the existing label: ${(e as Error).message}`
    return blank
  }
}

function onImageLoad(e: Event) {
  const img = e.target as HTMLImageElement
  if (label.value) {
    label.value.width = img.naturalWidth
    label.value.height = img.naturalHeight
  }
}

// ---------- saving ----------

let saveTimer: ReturnType<typeof setTimeout> | undefined
let pending: PageLabel | undefined

function changed() {
  if (!label.value) return
  label.value.updatedAt = new Date().toISOString()
  pending = structuredClone(toRaw(label.value))
  clearTimeout(saveTimer)
  saveTimer = setTimeout(flushSave, 400)
}

async function flushSave() {
  clearTimeout(saveTimer)
  const l = pending
  pending = undefined
  if (!l || !labelsDir.value) return
  const name = labelFileName(l.image)
  const fh = await labelsDir.value.getFileHandle(name, { create: true })
  const w = await fh.createWritable()
  await w.write(serializeLabel(l))
  await w.close()
  labelled.value = new Set(labelled.value).add(name)
  status.value = `Saved ${name}`
}

onBeforeUnmount(() => { void flushSave() })

// ---------- editing ----------

type Drag =
  | { mode: 'draw', start: { x: number, y: number } }
  | { mode: 'move', i: number, dx: number, dy: number }
  | { mode: 'resize', i: number, corner: 'nw' | 'ne' | 'sw' | 'se', anchor: { x: number, y: number } }

let drag: Drag | null = null

function point(e: PointerEvent) {
  const r = overlay.value!.getBoundingClientRect()
  return {
    x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
    y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
  }
}

function onPointerDown(e: PointerEvent) {
  if (!label.value || label.value.wholePage || e.button !== 0) return
  const target = e.target as HTMLElement
  const p = point(e)
  const i = target.dataset.box ? Number(target.dataset.box) : null
  const corner = target.dataset.corner as 'nw' | 'ne' | 'sw' | 'se' | undefined
  if (i !== null && corner) {
    const b = label.value.panels[i]!
    const anchor = {
      x: corner.includes('w') ? b.x + b.w : b.x,
      y: corner.includes('n') ? b.y + b.h : b.y,
    }
    drag = { mode: 'resize', i, corner, anchor }
    selected.value = i
  } else if (i !== null) {
    const b = label.value.panels[i]!
    drag = { mode: 'move', i, dx: p.x - b.x, dy: p.y - b.y }
    selected.value = i
  } else {
    label.value.panels.push({ x: p.x, y: p.y, w: 0, h: 0 })
    selected.value = label.value.panels.length - 1
    drag = { mode: 'draw', start: p }
  }
  overlay.value!.setPointerCapture(e.pointerId)
  e.preventDefault()
}

function onPointerMove(e: PointerEvent) {
  if (!drag || !label.value || selected.value === null) return
  const p = point(e)
  const panels = label.value.panels
  const i = selected.value
  if (drag.mode === 'draw') {
    panels[i] = { x: drag.start.x, y: drag.start.y, w: p.x - drag.start.x, h: p.y - drag.start.y }
  } else if (drag.mode === 'move') {
    const b = panels[i]!
    panels[i] = {
      ...b,
      x: Math.min(1 - b.w, Math.max(0, p.x - drag.dx)),
      y: Math.min(1 - b.h, Math.max(0, p.y - drag.dy)),
    }
  } else {
    panels[i] = { x: drag.anchor.x, y: drag.anchor.y, w: p.x - drag.anchor.x, h: p.y - drag.anchor.y }
  }
}

function onPointerUp() {
  if (!drag || !label.value) return
  drag = null
  const i = selected.value
  if (i === null) return
  const b = normalizeBox(label.value.panels[i]!)
  if (b.w < MIN_SIZE || b.h < MIN_SIZE) {
    label.value.panels.splice(i, 1)
    selected.value = null
  } else {
    label.value.panels[i] = b
  }
  changed()
}

function removePanel(i: number) {
  label.value!.panels.splice(i, 1)
  selected.value = null
  announce.value = `Panel ${i + 1} deleted.`
  changed()
}

function movePanel(i: number, delta: -1 | 1) {
  const panels = label.value!.panels
  const j = i + delta
  if (j < 0 || j >= panels.length) return
  ;[panels[i], panels[j]] = [panels[j]!, panels[i]!]
  selected.value = j
  announce.value = `Panel moved to position ${j + 1}.`
  changed()
}

function autoOrder() {
  if (!label.value) return
  label.value.panels = defaultReadingOrder(label.value.panels)
  selected.value = null
  announce.value = 'Panels sorted into reading order.'
  changed()
}

function setWholePage(v: boolean) {
  label.value!.wholePage = v
  if (v) { label.value!.panels = []; selected.value = null }
  changed()
}

function setKind(v: PageKind) {
  label.value!.kind = v
  if (v === 'ad' || v === 'text') setWholePage(true)
  else changed()
}

function setLayout(v: PageLayout | 'unset') {
  if (v === 'unset') delete label.value!.layout
  else label.value!.layout = v
  changed()
}

function nudge(i: number, dx: number, dy: number, resize: boolean) {
  const b = label.value!.panels[i]!
  label.value!.panels[i] = normalizeBox(resize
    ? { ...b, w: Math.max(MIN_SIZE, b.w + dx), h: Math.max(MIN_SIZE, b.h + dy) }
    : { ...b, x: Math.min(1 - b.w, Math.max(0, b.x + dx)), y: Math.min(1 - b.h, Math.max(0, b.y + dy)) })
  changed()
}

function onKey(e: KeyboardEvent) {
  if (!label.value) return
  const t = e.target as HTMLElement
  if (t.closest('input, textarea, select, [role="listbox"], [role="combobox"]')) return
  const i = selected.value
  const step = e.shiftKey ? 0.02 : 0.005
  const arrows: Record<string, [number, number]> = {
    ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
  }
  if (i !== null && arrows[e.key]) {
    const [dx, dy] = arrows[e.key]!
    nudge(i, dx, dy, e.altKey)
  } else if (i !== null && (e.key === 'Delete' || e.key === 'Backspace')) {
    removePanel(i)
  } else if (e.key === 'Escape') {
    selected.value = null
  } else if (i !== null && e.key === '[') {
    movePanel(i, -1)
  } else if (i !== null && e.key === ']') {
    movePanel(i, 1)
  } else if (e.key === 'o') {
    autoOrder()
  } else if (e.key === 'w') {
    setWholePage(!label.value.wholePage)
  } else if (e.key === 'n' || e.key === 'PageDown') {
    void openPage(index.value + 1)
  } else if (e.key === 'p' || e.key === 'PageUp') {
    void openPage(index.value - 1)
  } else {
    return
  }
  e.preventDefault()
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  if (imageUrl.value) URL.revokeObjectURL(imageUrl.value)
})

const pct = (n: number) => `${(n * 100).toFixed(3)}%`
const boxStyle = (b: Box) => {
  const n = normalizeBox(b)
  return { left: pct(n.x), top: pct(n.y), width: pct(n.w), height: pct(n.h) }
}
const kindItems = PAGE_KINDS.map(k => ({ label: k, value: k }))
const layoutItems = [
  { label: 'Not set', value: 'unset' },
  { label: 'Grid (rectangular rows and columns)', value: 'grid' },
  { label: 'Irregular (slanted, overlapping, borderless)', value: 'irregular' },
]
</script>

<template>
  <div class="flex h-[calc(100vh-3rem)] flex-col">
    <h1 class="sr-only">Label panels</h1>
    <p class="sr-only" aria-live="polite">{{ announce }}</p>

    <div v-if="!supported" class="m-6 max-w-xl rounded border border-error p-4">
      This tool needs the folder picker in Chrome or Edge on desktop.
    </div>

    <div v-else-if="!images.length" class="m-6 max-w-2xl space-y-4">
      <p>
        Pick the folder of page images to label, and the folder the labels are saved to.
        Use <code>packages/panels/fixtures/labels/</code> for public-domain pages and
        <code>local-comics/labels/</code> for your own. This tool only ever writes to the labels folder.
      </p>
      <div v-if="needsReconnect" class="flex items-center gap-3 rounded border border-warning p-3">
        <span>The browser needs you to confirm access to the folders again.</span>
        <UButton @click="reconnect">Reconnect folders</UButton>
      </div>
      <div class="flex flex-wrap gap-3">
        <UButton :variant="pagesDir ? 'soft' : 'solid'" icon="i-lucide-folder-open" @click="pickPages">
          {{ pagesDir ? `Pages: ${pagesDir.name}` : 'Pick pages folder' }}
        </UButton>
        <UButton :variant="labelsDir ? 'soft' : 'solid'" icon="i-lucide-folder-pen" @click="pickLabels">
          {{ labelsDir ? `Labels: ${labelsDir.name}` : 'Pick labels folder' }}
        </UButton>
      </div>
      <p v-if="pagesDir && labelsDir && !needsReconnect" class="text-muted">No images found in “{{ pagesDir.name }}”.</p>
      <p v-if="status" class="text-sm text-muted">{{ status }}</p>
    </div>

    <div v-else-if="label" class="flex min-h-0 flex-1">
      <!-- page -->
      <div class="flex min-w-0 flex-1 items-start justify-center overflow-auto bg-elevated p-3">
        <div class="relative inline-block select-none">
          <img
            :src="imageUrl" :alt="`Page ${index + 1}: ${current?.name}`" draggable="false"
            class="block h-auto max-h-[calc(100vh-4.5rem)] w-auto max-w-full"
            @load="onImageLoad"
          >
          <div
            ref="overlay" class="absolute inset-0 touch-none"
            :class="label.wholePage ? 'cursor-not-allowed bg-black/30' : 'cursor-crosshair'"
            @pointerdown="onPointerDown" @pointermove="onPointerMove"
            @pointerup="onPointerUp" @pointercancel="onPointerUp"
          >
            <div
              v-for="(b, i) in label.panels" :key="i" :data-box="i"
              class="absolute cursor-move border-2"
              :class="selected === i ? 'border-yellow-400 bg-yellow-300/15' : 'border-cyan-400 bg-cyan-300/10'"
              :style="boxStyle(b)"
            >
              <span
                class="pointer-events-none absolute -left-0.5 -top-0.5 bg-black px-1.5 text-sm font-bold"
                :class="selected === i ? 'text-yellow-300' : 'text-cyan-300'"
              >{{ i + 1 }}</span>
              <template v-if="selected === i">
                <span
                  v-for="c in (['nw', 'ne', 'sw', 'se'] as const)" :key="c" :data-box="i" :data-corner="c"
                  class="absolute size-3.5 border-2 border-black bg-yellow-300"
                  :class="{
                    '-left-2 -top-2 cursor-nwse-resize': c === 'nw', '-right-2 -top-2 cursor-nesw-resize': c === 'ne',
                    '-bottom-2 -left-2 cursor-nesw-resize': c === 'sw', '-bottom-2 -right-2 cursor-nwse-resize': c === 'se',
                  }"
                />
              </template>
            </div>
            <div v-if="label.wholePage" class="pointer-events-none absolute inset-x-0 top-4 text-center">
              <span class="bg-black px-3 py-1 font-bold text-yellow-300">WHOLE PAGE</span>
            </div>
          </div>
        </div>
      </div>

      <!-- sidebar -->
      <aside class="flex w-80 shrink-0 flex-col gap-4 overflow-y-auto border-l border-default p-4" aria-label="Page label">
        <div>
          <div class="flex items-center justify-between gap-2">
            <UButton icon="i-lucide-chevron-left" variant="ghost" aria-label="Previous page (P)" :disabled="index === 0" @click="openPage(index - 1)" />
            <div class="min-w-0 text-center">
              <div class="truncate font-semibold" :title="current?.name">{{ current?.name }}</div>
              <div class="text-sm text-muted">Page {{ index + 1 }} / {{ images.length }} · {{ doneCount }} labelled</div>
            </div>
            <UButton icon="i-lucide-chevron-right" variant="ghost" aria-label="Next page (N)" :disabled="index === images.length - 1" @click="openPage(index + 1)" />
          </div>
        </div>

        <UFormField label="Page kind">
          <USelect :model-value="label.kind" :items="kindItems" class="w-full" @update:model-value="setKind($event as PageKind)" />
        </UFormField>
        <UFormField v-if="label.kind === 'story' && !label.wholePage" label="Layout" help="The ≥80% target counts grid pages.">
          <USelect :model-value="label.layout ?? 'unset'" :items="layoutItems" class="w-full" @update:model-value="setLayout($event as PageLayout | 'unset')" />
        </UFormField>
        <USwitch :model-value="label.wholePage" label="Read as whole page (W)" @update:model-value="setWholePage" />

        <div v-if="!label.wholePage">
          <div class="mb-2 flex items-center justify-between">
            <h2 class="font-semibold">Panels in reading order</h2>
            <UButton size="xs" variant="soft" :disabled="label.panels.length < 2" @click="autoOrder">Auto-order (O)</UButton>
          </div>
          <p v-if="!label.panels.length" class="text-sm text-muted">Drag on the page to draw a panel.</p>
          <ol class="space-y-1">
            <li
              v-for="(b, i) in label.panels" :key="i"
              class="flex items-center gap-1 rounded px-1"
              :class="selected === i ? 'bg-accented' : ''"
            >
              <button
                type="button" class="flex-1 rounded px-1 py-0.5 text-left text-sm"
                :aria-pressed="selected === i"
                @click="selected = selected === i ? null : i"
              >
                Panel {{ i + 1 }} <span class="text-muted">{{ Math.round(b.w * 100) }}×{{ Math.round(b.h * 100) }}%</span>
              </button>
              <UButton size="xs" variant="ghost" icon="i-lucide-arrow-up" :aria-label="`Move panel ${i + 1} earlier`" :disabled="i === 0" @click="movePanel(i, -1)" />
              <UButton size="xs" variant="ghost" icon="i-lucide-arrow-down" :aria-label="`Move panel ${i + 1} later`" :disabled="i === label.panels.length - 1" @click="movePanel(i, 1)" />
              <UButton size="xs" variant="ghost" color="error" icon="i-lucide-trash-2" :aria-label="`Delete panel ${i + 1}`" @click="removePanel(i)" />
            </li>
          </ol>
        </div>

        <UFormField label="Note (optional)">
          <UInput v-model="label.note" class="w-full" placeholder="e.g. skewed scan, art in gutter" @update:model-value="changed" />
        </UFormField>

        <details class="text-sm text-muted">
          <summary class="cursor-pointer">Keyboard shortcuts</summary>
          <ul class="mt-2 space-y-0.5">
            <li><kbd>N</kbd> / <kbd>P</kbd>: next / previous page</li>
            <li>Arrows: move selected panel (<kbd>Shift</kbd> = bigger steps)</li>
            <li><kbd>Alt</kbd> + arrows: resize selected panel</li>
            <li><kbd>[</kbd> / <kbd>]</kbd>: move panel earlier / later</li>
            <li><kbd>Delete</kbd>: delete selected panel · <kbd>Esc</kbd>: deselect</li>
            <li><kbd>O</kbd>: auto-order · <kbd>W</kbd>: whole page</li>
          </ul>
        </details>

        <p class="mt-auto text-xs text-muted" aria-live="polite">{{ status }}</p>
      </aside>
    </div>
  </div>
</template>
