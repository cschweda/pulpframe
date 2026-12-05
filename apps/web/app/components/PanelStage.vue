<script setup lang="ts">
/**
 * Frame-by-frame view of one page (design.md §7.2). The page is the original
 * image in one <img>; moving between panels is a CSS transform, and a matte
 * dims everything outside the current panel. Drag moves the page, the wheel
 * zooms, a double-click goes to the panel under the pointer.
 */
import { type Box, panelAt } from '@pulpframe/panels'

export type Matte = 'black' | 'white' | 'blur'

const props = defineProps<{
  src: string
  alt: string
  /** The image's own size, for its aspect ratio. */
  width: number
  height: number
  panels: Box[]
  views: Box[]
  byBalloons: boolean
  matte: Matte
}>()
/** The panel shown, or -1 for the whole page. */
const panel = defineModel<number>('panel', { required: true })
const emit = defineEmits<{ tap: [x: number, width: number] }>()

const stage = ref<HTMLElement>()
const size = ref({ w: 800, h: 600 })
let ro: ResizeObserver | null = null
onMounted(() => {
  ro = new ResizeObserver(([e]) => { size.value = { w: e!.contentRect.width, h: e!.contentRect.height } })
  ro.observe(stage.value!)
})
onBeforeUnmount(() => ro?.disconnect())

/** Where the page sits when the reader moved it by hand; null follows the panels. */
const free = ref<{ scale: number, tx: number, ty: number } | null>(null)
const dragging = ref(false)
watch(() => [panel.value, props.src], () => { free.value = null })

const viewOf = (i: number): Box | undefined => props.views[i] ?? props.panels[i]

const view = computed(() => {
  const { w: W, h: H } = size.value
  const ar = props.width / props.height
  // The page fitted to the stage: "scale 1".
  const dw = Math.min(W, H * ar), dh = dw / ar
  const box = panel.value >= 0 ? viewOf(panel.value) : undefined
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

const MIN_SCALE = 0.5, MAX_SCALE = 12
function point(e: { clientX: number, clientY: number }) {
  const r = stage.value!.getBoundingClientRect()
  return { x: e.clientX - r.left, y: e.clientY - r.top }
}
function zoomAt(x: number, y: number, factor: number) {
  const v = view.value
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale * factor))
  const f = scale / v.scale
  free.value = { scale, tx: x - (x - v.tx) * f, ty: y - (y - v.ty) * f }
}
function onWheel(e: WheelEvent) {
  e.preventDefault()
  const { x, y } = point(e)
  const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY // line deltas from mouse wheels
  zoomAt(x, y, Math.exp(-dy * 0.0015))
}

let drag: { id: number, x: number, y: number, tx: number, ty: number, scale: number } | null = null
function onPointerDown(e: PointerEvent) {
  if (e.button !== 0) return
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
  const moved = dragging.value
  drag = null
  dragging.value = false
  if (!moved) emit('tap', point(e).x, size.value.w)
}
function onDoubleClick(e: MouseEvent) {
  const v = view.value
  const { x, y } = point(e)
  const px = (x - v.tx) / v.scale / v.dw, py = (y - v.ty) / v.scale / v.dh
  free.value = null
  panel.value = panelAt({ panels: props.panels, views: props.views, byBalloons: props.byBalloons }, px, py, panel.value)
}

const pct = (b: Box) => ({ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` })
/** The four pieces around the panel, for the blurred matte. */
const around = computed(() => {
  const b = view.value.box
  if (!b) return []
  return [
    { left: '0', top: '0', width: '100%', height: `${b.y * 100}%` },
    { left: '0', top: `${(b.y + b.h) * 100}%`, width: '100%', height: `${(1 - b.y - b.h) * 100}%` },
    { left: '0', top: `${b.y * 100}%`, width: `${b.x * 100}%`, height: `${b.h * 100}%` },
    { left: `${(b.x + b.w) * 100}%`, top: `${b.y * 100}%`, width: `${(1 - b.x - b.w) * 100}%`, height: `${b.h * 100}%` },
  ]
})

defineExpose({
  zoomIn: () => zoomAt(size.value.w / 2, size.value.h / 2, 1.25),
  zoomOut: () => zoomAt(size.value.w / 2, size.value.h / 2, 0.8),
  reset: () => { free.value = null },
  moved: computed(() => !!free.value),
})
</script>

<template>
  <div
    ref="stage" class="relative size-full touch-none overflow-hidden select-none"
    :class="[matte === 'white' ? 'bg-white' : 'bg-black', dragging ? 'cursor-grabbing' : 'cursor-grab']" data-testid="panel-stage"
    @wheel="onWheel" @pointerdown="onPointerDown" @pointermove="onPointerMove"
    @pointerup="onPointerUp" @pointercancel="onPointerUp" @dblclick="onDoubleClick"
  >
    <div
      class="page absolute top-0 left-0 origin-top-left" :class="{ 'by-hand': free }"
      :style="{ width: `${view.dw}px`, height: `${view.dh}px`, transform: view.transform }" data-testid="page-layer"
    >
      <img :src="src" :alt="alt" class="block size-full select-none" draggable="false" data-testid="page-image">
      <template v-if="view.box && !free">
        <div v-if="matte !== 'blur'" class="matte pointer-events-none absolute" :class="matte === 'black' ? 'matte-black' : 'matte-white'" :style="pct(view.box)" data-testid="matte" />
        <div v-for="(r, k) in around" v-else :key="k" class="matte matte-blur pointer-events-none absolute" :style="r" data-testid="matte" />
      </template>
    </div>
  </div>
</template>

<style scoped>
.page {
  transition: transform 450ms cubic-bezier(0.4, 0, 0.2, 1);
}
.matte {
  transition: left 450ms, top 450ms, width 450ms, height 450ms;
}
.page.by-hand {
  transition: none;
}
.matte-black { box-shadow: 0 0 0 200vmax rgb(0 0 0 / 0.88); }
.matte-white { box-shadow: 0 0 0 200vmax rgb(255 255 255 / 0.9); }
.matte-blur { backdrop-filter: blur(6px) brightness(0.45); }
@media (prefers-reduced-motion: reduce) {
  .page, .matte { transition: none; }
}
</style>
