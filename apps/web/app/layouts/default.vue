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
  'aria-keyshortcuts': 'Shift+F10',
  badge: l.count ? String(l.count) : undefined,
})))
const footer = computed<NavigationMenuItem[]>(() => [
  { label: 'Settings', icon: 'i-lucide-settings', to: '/settings' },
  { label: 'Help', icon: 'i-lucide-circle-help', to: '/help' },
  { label: 'Status', icon: 'i-lucide-activity', to: '/status' },
  { label: 'Privacy', icon: 'i-lucide-shield-check', to: '/privacy' },
  { label: 'Phase 0 spike', icon: 'i-lucide-flask-conical', to: '/spike' },
])

// The library menu: right-click a library in the sidebar, or Shift+F10 or the Menu key on it.
const libraryMenu = useLibraryMenu()
const menuFor = ref('')
const libraryMenuItems = computed(() => menuFor.value ? libraryMenu.items(menuFor.value) : [])
function libraryAt(e: Event): string {
  const a = (e.target as HTMLElement | null)?.closest?.('a[href^="/libraries/"]')
  return a ? decodeURIComponent(a.getAttribute('href')!.slice('/libraries/'.length)) : ''
}
function onLibraryContextMenu(e: MouseEvent) {
  menuFor.value = libraryAt(e)
  // Not on a library: leave the browser's own menu alone.
  if (!menuFor.value) e.stopPropagation()
}
function onLibraryKeydown(e: KeyboardEvent) {
  if (!(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return
  const a = (e.target as HTMLElement).closest?.('a[href^="/libraries/"]') as HTMLElement | null
  if (!a) return
  e.preventDefault()
  const r = a.getBoundingClientRect()
  a.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.bottom }))
}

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
          <UContextMenu :items="libraryMenuItems">
            <div>
              <div @contextmenu.capture="onLibraryContextMenu" @keydown="onLibraryKeydown">
                <UNavigationMenu :collapsed="collapsed" :items="libraryItems" orientation="vertical" data-testid="library-nav" />
              </div>
            </div>
          </UContextMenu>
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
