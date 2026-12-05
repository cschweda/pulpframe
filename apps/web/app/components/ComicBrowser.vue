<script setup lang="ts">
/** Search, filter and group a list of comics (design.md §6 "Organizing"), shown as a virtual cover grid. */
import type { Section } from './VirtualCoverGrid.vue'

const props = defineProps<{ issues: IssueCard[], label: string, libraryNames?: Map<string, string> }>()

type Group = 'none' | 'series' | 'folder'
type Filter = 'all' | 'unread' | 'reading' | 'finished'
const route = useRoute()
const router = useRouter()

// Kept in the URL, so Back and reload return to the same view.
const search = ref(String(route.query.q ?? ''))
const group = ref<Group>((['none', 'series', 'folder'].includes(String(route.query.group)) ? route.query.group : 'series') as Group)
const filter = ref<Filter>((['all', 'unread', 'reading', 'finished'].includes(String(route.query.show)) ? route.query.show : 'all') as Filter)
watch([search, group, filter], () => {
  void router.replace({ query: { ...route.query, q: search.value || undefined, group: group.value === 'series' ? undefined : group.value, show: filter.value === 'all' ? undefined : filter.value } })
})

const groupItems = [
  { label: 'By series', value: 'series' },
  { label: 'By folder', value: 'folder' },
  { label: 'No groups', value: 'none' },
]
const filterItems = [
  { label: 'All', value: 'all' },
  { label: 'Unread', value: 'unread' },
  { label: 'In progress', value: 'reading' },
  { label: 'Finished', value: 'finished' },
]

const stateOf = (i: IssueCard): Filter => i.finished ? 'finished' : i.page_index ? 'reading' : 'unread'

/** Each comic's searchable text, made once per list rather than on every keystroke. */
const hays = computed(() => props.issues.map(i => `${i.series ?? ''} ${i.number ?? ''} ${i.title ?? ''} ${i.year ?? ''} ${i.file_name}`.toLowerCase()))

const shown = computed(() => {
  const words = search.value.toLowerCase().split(/\s+/).filter(Boolean)
  const hay = hays.value
  return props.issues.filter((i, n) => {
    if (filter.value !== 'all' && stateOf(i) !== filter.value) return false
    return !words.length || words.every(w => hay[n]!.includes(w))
  })
})

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

const sections = computed<Section[]>(() => {
  if (group.value === 'none') return [{ key: 'all', title: null, items: shown.value }]
  const groups = new Map<string, IssueCard[]>()
  for (const i of shown.value) {
    let k: string
    if (group.value === 'series') {
      k = i.series ?? 'Other comics'
    } else {
      const dir = i.rel_path.includes('/') ? i.rel_path.slice(0, i.rel_path.lastIndexOf('/')) : ''
      const lib = props.libraryNames?.get(i.library_id)
      k = lib ? (dir ? `${lib} / ${dir}` : lib) : (dir || 'Top folder')
    }
    const list = groups.get(k)
    if (list) list.push(i)
    else groups.set(k, [i])
  }
  return [...groups].sort(([a], [b]) => collator.compare(a, b))
    .map(([title, items]) => ({ key: title, title: `${title} (${items.length})`, items }))
})

const summary = computed(() => {
  const n = shown.value.length
  const total = props.issues.length
  return n === total ? `${total} comics` : `${n} of ${total} comics`
})
</script>

<template>
  <div>
    <div class="mb-4 flex flex-wrap items-center gap-2">
      <UInput v-model="search" icon="i-lucide-search" placeholder="Search title, series or number" aria-label="Search comics" class="w-72" type="search" data-testid="search" />
      <USelect v-model="filter" :items="filterItems" value-key="value" aria-label="Show" class="w-36" data-testid="filter" />
      <USelect v-model="group" :items="groupItems" value-key="value" aria-label="Group" class="w-36" data-testid="group" />
      <p class="ml-auto text-sm text-muted" role="status" data-testid="count">{{ summary }}</p>
    </div>
    <p v-if="issues.length && !shown.length" class="py-12 text-center text-muted">No comics match.</p>
    <VirtualCoverGrid :sections="sections" :label="label" />
  </div>
</template>
