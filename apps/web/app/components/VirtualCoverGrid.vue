<script setup lang="ts">
/**
 * A cover grid for any size of library (design.md §13 decision 2: virtualized
 * from the start). Only the rows near the screen are in the DOM. Optional
 * sections (series, folders) get a heading row. Arrow keys move between
 * covers (one tab stop for the whole grid); Enter opens one.
 */
export interface Section { key: string, title: string | null, items: IssueCard[] }

const props = defineProps<{ sections: Section[], label: string }>()

const root = ref<HTMLElement>()
const width = ref(800)
const scrollTop = ref(0)
const viewport = ref(800)
const offsetTop = ref(0)
let scroller: HTMLElement | Window = window

const GAP_X = 12, GAP_Y = 16, MIN_CARD = 152, TEXT = 76, HEADING = 52

const cols = computed(() => Math.max(1, Math.floor((width.value + GAP_X) / (MIN_CARD + GAP_X))))
const cardW = computed(() => (width.value - GAP_X * (cols.value - 1)) / cols.value)
const rowH = computed(() => Math.round((cardW.value - 12) * 1.5 + 12 + TEXT + GAP_Y))

interface Row { kind: 'heading' | 'cards', n: number, top: number, height: number, title?: string, items?: { issue: IssueCard, index: number }[], key: string }

/** Rows of the whole grid, with their positions; `index` is the cover's place across all sections. */
const layout = computed(() => {
  const rows: Row[] = []
  let top = 0
  let index = 0
  for (const s of props.sections) {
    if (s.title !== null) {
      rows.push({ kind: 'heading', n: rows.length + 1, top, height: HEADING, title: s.title, key: `h:${s.key}` })
      top += HEADING
    }
    for (let i = 0; i < s.items.length; i += cols.value) {
      const items = s.items.slice(i, i + cols.value).map(issue => ({ issue, index: index++ }))
      rows.push({ kind: 'cards', n: rows.length + 1, top, height: rowH.value, items, key: `r:${s.key}:${i}` })
      top += rowH.value
    }
  }
  return { rows, height: top, count: index }
})
const flat = computed(() => props.sections.flatMap(s => s.items))

const visible = computed(() => {
  const from = scrollTop.value - offsetTop.value - viewport.value
  const to = scrollTop.value - offsetTop.value + viewport.value * 2
  return layout.value.rows.filter(r => r.top + r.height >= from && r.top <= to)
})

function measure() {
  if (!root.value) return
  width.value = root.value.clientWidth
  if (scroller instanceof HTMLElement) {
    scrollTop.value = scroller.scrollTop
    viewport.value = scroller.clientHeight
    offsetTop.value = root.value.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
  } else {
    scrollTop.value = window.scrollY
    viewport.value = window.innerHeight
    offsetTop.value = root.value.getBoundingClientRect().top + window.scrollY
  }
}

/** Measure once per frame however many scroll events arrive (measuring forces a layout). */
let pending = 0
function onScroll() {
  if (!pending) pending = requestAnimationFrame(() => { pending = 0; measure() })
}

let ro: ResizeObserver | null = null
onMounted(() => {
  // The nearest scrolling ancestor (the dashboard panel's body).
  let el = root.value?.parentElement ?? null
  while (el && !/(auto|scroll)/.test(getComputedStyle(el).overflowY)) el = el.parentElement
  scroller = el ?? window
  scroller.addEventListener('scroll', onScroll, { passive: true })
  ro = new ResizeObserver(measure)
  ro.observe(root.value!)
  if (scroller instanceof HTMLElement) ro.observe(scroller)
  measure()
})
onBeforeUnmount(() => {
  scroller.removeEventListener('scroll', onScroll)
  cancelAnimationFrame(pending)
  ro?.disconnect()
})

// --- Keyboard: one tab stop, arrows move (a roving tabindex) ---

const active = ref(0)
watch(() => layout.value.count, (n) => { if (active.value >= n) active.value = Math.max(0, n - 1) })

function rowOf(index: number): Row | undefined {
  return layout.value.rows.find(r => r.kind === 'cards' && r.items!.some(c => c.index === index))
}

async function focusIndex(index: number) {
  const n = layout.value.count
  if (!n) return
  active.value = Math.max(0, Math.min(n - 1, index))
  const row = rowOf(active.value)
  if (row) {
    // Bring its row on screen (rendering it), then focus the cover.
    const top = offsetTop.value + row.top
    const bottom = top + row.height
    const view = scroller instanceof HTMLElement ? scroller : document.documentElement
    if (top < view.scrollTop) view.scrollTop = top - 8
    else if (bottom > view.scrollTop + viewport.value) view.scrollTop = bottom - viewport.value + 8
    measure()
  }
  await nextTick()
  root.value?.querySelector<HTMLElement>(`[data-index="${active.value}"] a`)?.focus()
}

function onKey(e: KeyboardEvent) {
  const i = active.value
  const row = rowOf(i)
  const col = row ? row.items!.findIndex(c => c.index === i) : 0
  const rows = layout.value.rows.filter(r => r.kind === 'cards')
  const r = row ? rows.indexOf(row) : 0
  const sameColumn = (target: Row | undefined) => target ? target.items![Math.min(col, target.items!.length - 1)]!.index : i
  let to: number | null = null
  switch (e.key) {
    case 'ArrowRight': to = i + 1; break
    case 'ArrowLeft': to = i - 1; break
    case 'ArrowDown': to = sameColumn(rows[r + 1]); break
    case 'ArrowUp': to = sameColumn(rows[r - 1]); break
    case 'Home': to = e.ctrlKey ? 0 : row!.items![0]!.index; break
    case 'End': to = e.ctrlKey ? layout.value.count - 1 : row!.items!.at(-1)!.index; break
    case 'PageDown': to = sameColumn(rows[Math.min(rows.length - 1, r + Math.max(1, Math.floor(viewport.value / rowH.value)))]); break
    case 'PageUp': to = sameColumn(rows[Math.max(0, r - Math.max(1, Math.floor(viewport.value / rowH.value)))]); break
  }
  if (to === null) return
  e.preventDefault()
  void focusIndex(to)
}
function onFocusIn(e: FocusEvent) {
  const card = (e.target as HTMLElement).closest<HTMLElement>('[data-index]')
  if (card) active.value = Number(card.dataset.index)
}

defineExpose({ count: computed(() => flat.value.length) })
</script>

<template>
  <div
    ref="root" role="grid" :aria-label="label" :aria-rowcount="layout.rows.length"
    class="relative" :style="{ height: `${layout.height}px` }" data-testid="cover-grid"
    @keydown="onKey" @focusin="onFocusIn"
  >
    <template v-for="row in visible" :key="row.key">
      <!-- A section heading is a row of its own: a grid may only hold rows (WCAG 1.3.1). -->
      <div v-if="row.kind === 'heading'" role="row" :aria-rowindex="row.n" class="absolute inset-x-0 flex items-end pb-2" :style="{ top: `${row.top}px`, height: `${row.height}px` }">
        <h2 role="rowheader" class="text-lg font-semibold" data-testid="section-heading">
          {{ row.title }}
        </h2>
      </div>
      <div
        v-else role="row" :aria-rowindex="row.n" class="absolute inset-x-0 grid" :style="{ top: `${row.top}px`, height: `${row.height - GAP_Y}px`, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, columnGap: `${GAP_X}px` }"
      >
        <div v-for="c in row.items" :key="c.issue.id" role="gridcell" :data-index="c.index">
          <CoverCard :issue="c.issue" :tabindex="c.index === active ? 0 : -1" />
        </div>
      </div>
    </template>
  </div>
</template>
