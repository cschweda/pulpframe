<script setup lang="ts">
/**
 * Fix panels (design.md §7.2 "Correct"): draw, move, resize, delete and
 * reorder the boxes of one page, or mark it "show whole page". Every action
 * also works from the keyboard. Saved boxes are shown exactly as drawn.
 */
import { type Box, defaultReadingOrder, normalizeBox } from '@pulpframe/panels'

const props = defineProps<{
  src: string
  alt: string
  /** The boxes to start from: the page's panels, or the detector's guesses. */
  start: Box[]
  startWhole: boolean
  /** The page already has the reader's own panels. */
  edited: boolean
  save: (wholePage: boolean, panels: Box[]) => Promise<void>
  /** Drop the reader's panels; resolves to the detector's boxes to start again from. */
  revert: () => Promise<Box[]>
  /** Save the whole comic's panel maps as a JSON file. */
  exportComic?: () => Promise<number>
}>()
const emit = defineEmits<{ close: [] }>()

const draft = ref<Box[]>(props.start.map(b => ({ ...b })))
const whole = ref(props.startWhole)
const selected = ref(-1)
const message = ref('')
const busy = ref(false)
const layer = ref<HTMLElement>()
const MIN_BOX = 0.02

watch(() => props.src, () => {
  draft.value = props.start.map(b => ({ ...b }))
  whole.value = props.startWhole
  selected.value = -1
  message.value = ''
})

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
function layerPoint(e: { clientX: number, clientY: number }) {
  const r = layer.value!.getBoundingClientRect()
  return { x: clamp01((e.clientX - r.left) / r.width), y: clamp01((e.clientY - r.top) / r.height) }
}

let edit: { kind: 'draw' | 'move' | 'corner', i: number, corner?: string, start: { x: number, y: number }, orig: Box } | null = null
function onDown(e: PointerEvent) {
  if (e.button !== 0 || whole.value) return
  const t = e.target as HTMLElement
  if (t.closest('button')) return
  const pt = layerPoint(e)
  const corner = t.dataset.corner
  const boxEl = t.closest<HTMLElement>('[data-box]')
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
  layer.value!.setPointerCapture(e.pointerId)
  e.preventDefault()
}
function onMove(e: PointerEvent) {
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
function onUp() {
  if (!edit) return
  const b = draft.value[edit.i]!
  if (edit.kind === 'draw' && (b.w < MIN_BOX || b.h < MIN_BOX)) { draft.value.splice(edit.i, 1); selected.value = -1 }
  else if (edit.kind === 'draw') message.value = `Panel ${edit.i + 1} added.`
  edit = null
}

function remove(i: number) {
  draft.value.splice(i, 1)
  selected.value = Math.min(selected.value, draft.value.length - 1)
  message.value = `Panel ${i + 1} removed.`
}
function moveInOrder(i: number, by: number) {
  const j = i + by
  if (j < 0 || j >= draft.value.length) return
  const [b] = draft.value.splice(i, 1)
  draft.value.splice(j, 0, b!)
  selected.value = j
  message.value = `Panel moved to position ${j + 1}.`
}
function sort() {
  draft.value = defaultReadingOrder(draft.value)
  selected.value = -1
  message.value = 'Panels sorted into reading order: rows top to bottom, left to right.'
}
/** A panel can be added from the keyboard too: a box in the middle, then moved and sized with the arrows. */
function addBox() {
  draft.value.push({ x: 0.3, y: 0.3, w: 0.4, h: 0.4 })
  selected.value = draft.value.length - 1
  message.value = `Panel ${draft.value.length} added in the middle of the page. Move it with the arrow keys, size it with Alt and the arrows.`
}
/** Move a box, or with `resize` change its size, by a fraction of the page. */
function nudge(i: number, dx: number, dy: number, resize = false) {
  const b = draft.value[i]
  if (!b) return
  draft.value[i] = normalizeBox(resize
    ? { ...b, w: Math.max(MIN_BOX, Math.min(b.w + dx, 1 - b.x)), h: Math.max(MIN_BOX, Math.min(b.h + dy, 1 - b.y)) }
    : { ...b, x: clamp01(Math.min(b.x + dx, 1 - b.w)), y: clamp01(Math.min(b.y + dy, 1 - b.h)) })
}
/** The click alternative to dragging (WCAG 2.5.7): buttons for the picked panel. */
const STEP = 0.02
const moves = [
  { label: 'left', icon: 'i-lucide-arrow-left', d: [-STEP, 0] },
  { label: 'up', icon: 'i-lucide-arrow-up', d: [0, -STEP] },
  { label: 'down', icon: 'i-lucide-arrow-down', d: [0, STEP] },
  { label: 'right', icon: 'i-lucide-arrow-right', d: [STEP, 0] },
] as const
const sizes = [
  { label: 'Narrower', icon: 'i-lucide-chevrons-right-left', d: [-STEP, 0] },
  { label: 'Wider', icon: 'i-lucide-chevrons-left-right', d: [STEP, 0] },
  { label: 'Shorter', icon: 'i-lucide-chevrons-down-up', d: [0, -STEP] },
  { label: 'Taller', icon: 'i-lucide-chevrons-up-down', d: [0, STEP] },
] as const
function onKey(e: KeyboardEvent) {
  e.stopPropagation() // the reader's own keys don't apply while editing
  if (e.key === 'Escape') { e.preventDefault(); emit('close'); return }
  const i = selected.value
  if (i < 0 || !draft.value[i] || (e.target as HTMLElement).closest('input')) return
  const step = e.shiftKey ? 0.02 : 0.004
  const d = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, number[]>)[e.key]
  if (d) {
    e.preventDefault()
    nudge(i, d[0]!, d[1]!, e.altKey)
  }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(i) }
}

// Buttons stay enabled while saving: a disabled button would drop the keyboard focus.
async function onSave() {
  if (busy.value) return
  busy.value = true
  try {
    await props.save(whole.value, whole.value ? [] : draft.value.map(normalizeBox))
    message.value = 'Saved. The reader uses your panels for this page from now on.'
  } catch (e) {
    message.value = `Not saved: ${(e as Error).message}`
  } finally {
    busy.value = false
  }
}
async function onRevert() {
  if (busy.value) return
  busy.value = true
  try {
    draft.value = (await props.revert()).map(b => ({ ...b }))
    whole.value = false
    selected.value = -1
    message.value = 'Your panels for this page are gone; the detector\'s are used again.'
  } catch (e) {
    message.value = `Not changed: ${(e as Error).message}`
  } finally {
    busy.value = false
  }
}

async function onExport() {
  try {
    const n = await props.exportComic!()
    message.value = `Saved this comic's panels (${n} pages) as a file.`
  } catch (e) {
    message.value = `Not saved: ${(e as Error).message}`
  }
}

const pct = (b: Box) => ({ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` })
onMounted(() => document.getElementById('panel-editor')?.focus())
</script>

<template>
  <section id="panel-editor" tabindex="-1" aria-label="Fix panels" class="grid h-full gap-4 overflow-auto p-4 outline-none lg:grid-cols-[minmax(0,1fr)_20rem]" @keydown="onKey">
    <div class="flex min-h-0 justify-center">
      <div
        ref="layer" class="relative h-fit touch-none select-none" :class="whole ? 'cursor-not-allowed' : 'cursor-crosshair'" data-testid="edit-layer"
        @pointerdown="onDown" @pointermove="onMove" @pointerup="onUp" @pointercancel="onUp"
      >
        <img :src="src" :alt="alt" class="pointer-events-none block max-h-[calc(100dvh-10rem)] w-auto max-w-full" draggable="false">
        <template v-if="!whole">
          <div
            v-for="(b, i) in draft" :key="i" :data-box="i"
            class="absolute cursor-move border-4" :class="i === selected ? 'border-amber-400 bg-amber-300/10' : 'border-green-500'"
            :style="pct(b)" data-testid="edit-box"
          >
            <span class="absolute top-1 left-1 bg-green-800 px-1.5 text-sm font-bold text-white">{{ i + 1 }}</span>
            <button type="button" class="absolute top-1 right-1 grid size-6 place-items-center rounded bg-black/80 text-sm text-white" :aria-label="`Remove panel ${i + 1}`" @click.stop="remove(i)">×</button>
            <span
              v-for="c in ['tl', 'tr', 'bl', 'br']" :key="c" :data-corner="c" class="absolute size-3 bg-amber-400"
              :class="{ '-top-2 -left-2 cursor-nwse-resize': c === 'tl', '-top-2 -right-2 cursor-nesw-resize': c === 'tr', '-bottom-2 -left-2 cursor-nesw-resize': c === 'bl', '-right-2 -bottom-2 cursor-nwse-resize': c === 'br' }"
            />
          </div>
        </template>
        <div v-else class="pointer-events-none absolute inset-0 grid place-items-center bg-black/40">
          <span class="rounded bg-black/80 px-3 py-1 text-white">Shown as a whole page</span>
        </div>
      </div>
    </div>
    <aside class="space-y-3 text-sm">
      <h2 class="text-base font-semibold">Fix panels</h2>
      <p class="text-white/75">
        Draw a box around each panel, <strong>including its balloons and captions</strong>: frame view shows each box as drawn.
        Drag on the page to add a box, drag a box to move it, drag a corner to resize it.
      </p>
      <p class="sr-only" aria-live="polite">{{ message }}</p>
      <USwitch v-model="whole" label="Show this page whole (no panels)" />
      <div v-if="!whole">
        <p class="mb-1 font-semibold">Panels in reading order</p>
        <ol class="space-y-1" data-testid="edit-list">
          <li v-for="(b, i) in draft" :key="i" class="flex items-center gap-1">
            <UButton size="xs" :variant="i === selected ? 'solid' : 'soft'" :aria-pressed="i === selected" @click="selected = i">Panel {{ i + 1 }}</UButton>
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-arrow-up" :aria-label="`Move panel ${i + 1} earlier`" :disabled="i === 0" @click="moveInOrder(i, -1)" />
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-arrow-down" :aria-label="`Move panel ${i + 1} later`" :disabled="i === draft.length - 1" @click="moveInOrder(i, 1)" />
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-trash-2" :aria-label="`Remove panel ${i + 1}`" @click="remove(i)" />
          </li>
        </ol>
        <p v-if="!draft.length" class="text-white/75">No panels yet.</p>
        <div v-if="selected >= 0 && draft[selected]" role="group" :aria-label="`Move or size panel ${selected + 1}`" class="mt-2 flex flex-wrap items-center gap-1" data-testid="nudge">
          <span class="mr-1 text-xs text-white/75">Panel {{ selected + 1 }}:</span>
          <UButton v-for="m in moves" :key="m.label" size="xs" color="neutral" variant="soft" :icon="m.icon" :aria-label="`Move ${m.label}`" @click="nudge(selected, m.d[0], m.d[1])" />
          <UButton v-for="z in sizes" :key="z.label" size="xs" color="neutral" variant="soft" :icon="z.icon" :aria-label="z.label" @click="nudge(selected, z.d[0], z.d[1], true)" />
        </div>
        <p class="mt-1 text-xs text-white/75">With a panel picked: arrows move it (Shift: further), Alt+arrows resize it, Delete removes it. The buttons above do the same.</p>
        <div class="mt-2 flex flex-wrap gap-2">
          <UButton size="sm" color="neutral" variant="soft" icon="i-lucide-plus" @click="addBox">Add a panel</UButton>
          <UButton size="sm" color="neutral" variant="soft" :disabled="draft.length < 2" @click="sort">Sort into reading order</UButton>
        </div>
      </div>
      <div class="flex flex-wrap gap-2">
        <UButton :aria-busy="busy" data-testid="save-panels" @click="onSave">{{ busy ? 'Saving…' : 'Save' }}</UButton>
        <UButton v-if="edited" color="neutral" variant="soft" :aria-busy="busy" @click="onRevert">Use the detector's panels</UButton>
        <UButton color="neutral" variant="ghost" @click="emit('close')">Done</UButton>
      </div>
      <p v-if="message" class="text-white/75" data-testid="edit-message">{{ message }}</p>
      <UButton v-if="exportComic" size="sm" color="neutral" variant="link" icon="i-lucide-file-json" class="px-0" data-testid="export-comic-maps" @click="onExport">
        Save this comic's panels as a file
      </UButton>
    </aside>
  </section>
</template>
