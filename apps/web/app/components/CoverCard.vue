<script setup lang="ts">
const props = defineProps<{ issue: IssueCard, tabindex?: number }>()
const cat = useCatalog()
const img = ref<string | null>(null)
const el = ref<HTMLElement>()
let io: IntersectionObserver | null = null

// Load the cover when the card comes near the screen.
onMounted(() => {
  io = new IntersectionObserver(async (entries) => {
    if (!entries.some(e => e.isIntersecting)) return
    io?.disconnect()
    const s = cat.store()
    if (s) img.value = await coverUrl(s, props.issue.id, props.issue.fingerprint)
  }, { rootMargin: '400px' })
  if (el.value) io.observe(el.value)
})
onBeforeUnmount(() => io?.disconnect())

const name = computed(() => issueName(props.issue))
const progress = computed(() => issueProgress(props.issue))
const percent = computed(() => {
  const i = props.issue
  if (i.finished) return 100
  return i.page_index && i.page_count ? Math.round((i.page_index + 1) / i.page_count * 100) : 0
})
</script>

<template>
  <div ref="el">
  <NuxtLink
    :to="`/read/${issue.id}`" :tabindex="tabindex"
    class="group block rounded-md p-1.5 outline-offset-2 hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary"
    data-testid="cover-card"
  >
    <div class="relative aspect-[2/3] overflow-hidden rounded bg-elevated shadow-sm">
      <img v-if="img" :src="img" alt="" class="size-full object-cover" draggable="false">
      <div v-else class="grid size-full place-items-center p-2 text-center text-xs text-toned" aria-hidden="true">{{ issue.format.toUpperCase() }}</div>
      <div v-if="percent" class="absolute inset-x-0 bottom-0 h-1 bg-black/40" aria-hidden="true">
        <div class="h-full bg-primary" :style="{ width: `${percent}%` }" />
      </div>
    </div>
    <div class="mt-1.5 h-[4.25rem] overflow-hidden">
      <p class="line-clamp-2 text-sm font-medium leading-snug">{{ name }}</p>
      <p class="text-xs text-muted">
        {{ progress }}
        <span v-if="issue.title && issue.series" class="block truncate">{{ issue.title }}</span>
      </p>
    </div>
  </NuxtLink>
  </div>
</template>
