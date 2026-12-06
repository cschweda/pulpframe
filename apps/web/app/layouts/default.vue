<script setup lang="ts">
import type { NavigationMenuItem } from '@nuxt/ui'

const cat = useCatalog()
const settings = useSettings()
const sync = useSync()
onMounted(() => { void cat.start(); sync.start() })
// Settings apply app-wide (the page-cache limit) once the database is open.
watch(cat.version, () => { void settings.load() })

const main = computed<NavigationMenuItem[]>(() => [
  { label: 'Home', icon: 'i-lucide-house', to: '/' },
  { label: 'All comics', icon: 'i-lucide-library-big', to: '/all' },
])
const libraryItems = computed<NavigationMenuItem[]>(() => cat.libraries.value.map(l => ({
  label: l.ref.name,
  icon: l.ref.kind === 'http' ? 'i-lucide-globe' : l.access === 'granted' ? 'i-lucide-folder' : 'i-lucide-folder-lock',
  to: `/libraries/${l.ref.id}`,
  badge: l.count ? String(l.count) : undefined,
})))
const footer = computed<NavigationMenuItem[]>(() => [
  { label: 'Settings', icon: 'i-lucide-settings', to: '/settings' },
  { label: 'Help', icon: 'i-lucide-circle-help', to: '/help' },
  { label: 'Status', icon: 'i-lucide-activity', to: '/status' },
  { label: 'Phase 0 spike', icon: 'i-lucide-flask-conical', to: '/spike' },
])

const adding = ref(false)
async function add() {
  adding.value = true
  try {
    const ref = await cat.addLibrary()
    if (ref) await navigateTo(`/libraries/${ref.id}`)
  } finally {
    adding.value = false
  }
}
</script>

<template>
  <UDashboardGroup unit="rem">
    <UDashboardSidebar collapsible resizable :min-size="14" :default-size="16" :max-size="24" :ui="{ footer: 'border-t border-default' }">
      <template #header="{ collapsed }">
        <NuxtLink to="/" class="flex items-center gap-2 font-bold tracking-wide" :aria-label="collapsed ? 'PulpFrame home' : undefined">
          <img src="/icon.svg" alt="" width="24" height="24" class="size-6 shrink-0">
          <span v-if="!collapsed">PulpFrame</span>
        </NuxtLink>
      </template>

      <template #default="{ collapsed }">
        <nav aria-label="Main">
          <UNavigationMenu :collapsed="collapsed" :items="main" orientation="vertical" />
        </nav>
        <nav aria-labelledby="libraries-heading" class="mt-4">
          <h2 v-if="!collapsed" id="libraries-heading" class="mb-1 px-2.5 text-xs font-semibold uppercase tracking-wide text-muted">Libraries</h2>
          <h2 v-else id="libraries-heading" class="sr-only">Libraries</h2>
          <UNavigationMenu :collapsed="collapsed" :items="libraryItems" orientation="vertical" data-testid="library-nav" />
          <UButton
            class="mt-1 justify-start text-muted" color="neutral" variant="ghost" icon="i-lucide-folder-plus" block :square="collapsed"
            :label="collapsed ? undefined : 'Add a library…'" :aria-label="collapsed ? 'Add a library' : undefined"
            :loading="adding" :disabled="cat.db.value !== 'owner'" @click="add"
          />
        </nav>
      </template>

      <template #footer="{ collapsed }">
        <UNavigationMenu :collapsed="collapsed" :items="footer" orientation="vertical" class="w-full" />
      </template>
    </UDashboardSidebar>

    <slot />

    <p class="sr-only" role="status" aria-live="polite" data-testid="announce">{{ cat.announcement.value }}</p>
  </UDashboardGroup>
</template>
