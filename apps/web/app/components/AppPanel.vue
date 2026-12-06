<script setup lang="ts">
/**
 * Every app page: a navbar with the title and actions, the app-wide notices
 * (another tab owns the database, libraries to reconnect, a scan running),
 * then the page's body.
 */
defineProps<{ title: string }>()
const cat = useCatalog()

const toReconnect = computed(() => cat.libraries.value.filter(l => l.access !== 'granted' && l.ref.kind === 'fsa'))
/** The desktop app: libraries whose folder isn't there (an unplugged drive, a moved folder). */
const missing = computed(() => cat.libraries.value.filter(l => l.access !== 'granted' && l.ref.kind === 'native'))
/** Firefox and Safari: libraries whose folder hasn't been picked on this visit. */
const toPick = computed(() => cat.libraries.value.filter(l => l.access !== 'granted' && l.ref.kind === 'session'))
const scanText = computed(() => {
  const s = cat.scanning.value
  if (!s) return ''
  const p = s.progress
  if (p.phase === 'walking') return `Scanning ${s.name}: ${p.found} comics found…`
  if (p.phase === 'checking') return `Scanning ${s.name}: checking ${p.done} of ${p.total} changed files…`
  if (p.phase === 'reading') return `Scanning ${s.name}: reading ${p.done} of ${p.total} comics…`
  return `Scanning ${s.name}: saving…`
})
const scanPercent = computed(() => {
  const p = cat.scanning.value?.progress
  return p && p.total ? Math.round(p.done / p.total * 100) : null
})
</script>

<template>
  <UDashboardPanel :id="`panel-${title}`">
    <template #header>
      <UDashboardNavbar :title="title">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <slot name="actions" />
          <ServerStatus />
        </template>
      </UDashboardNavbar>
      <div v-if="cat.db.value === 'elsewhere'" class="flex flex-wrap items-center gap-3 border-b border-default bg-elevated px-4 py-3" data-testid="elsewhere">
        <UIcon name="i-lucide-copy" class="size-5" />
        <p class="flex-1">PulpFrame is open in another tab. Your library can only be used in one tab at a time.</p>
        <UButton @click="cat.takeOver()">Use here</UButton>
      </div>
      <div v-else-if="cat.db.value === 'unsupported'" class="border-b border-default bg-elevated px-4 py-3">
        This browser can't keep PulpFrame's local database. Use a current version of Chrome, Edge, Firefox or Safari.
      </div>
      <div v-else-if="cat.db.value === 'error'" class="border-b border-default bg-elevated px-4 py-3" role="alert">
        The local database couldn't be opened: {{ cat.dbError.value }}
      </div>
      <div v-if="toReconnect.length" class="flex flex-wrap items-center gap-3 border-b border-default bg-elevated px-4 py-3" data-testid="reconnect-banner">
        <UIcon name="i-lucide-folder-lock" class="size-5" />
        <p class="flex-1">
          The browser needs your OK to read {{ toReconnect.length === 1 ? `“${toReconnect[0]!.ref.name}”` : `${toReconnect.length} libraries` }} again.
        </p>
        <UButton @click="cat.reconnect()">Reconnect libraries</UButton>
      </div>
      <div v-if="missing.length" class="flex flex-wrap items-center gap-3 border-b border-default bg-elevated px-4 py-3" data-testid="missing-banner">
        <UIcon name="i-lucide-folder-x" class="size-5" />
        <p class="flex-1">
          {{ missing.length === 1 ? `The folder for “${missing[0]!.ref.name}” isn’t there` : `${missing.length} libraries’ folders aren’t there` }}<template v-if="missing.length === 1 && cat.folderPaths.value.get(missing[0]!.ref.id)"> ({{ cat.folderPaths.value.get(missing[0]!.ref.id) }})</template>.
          If it’s on a drive, plug the drive in. Your progress is kept.
        </p>
        <UButton @click="cat.reconnect()">Look again</UButton>
      </div>
      <div v-if="toPick.length" class="flex flex-wrap items-center gap-3 border-b border-default bg-elevated px-4 py-3" data-testid="pick-again-banner">
        <UIcon name="i-lucide-folder-lock" class="size-5" />
        <p class="flex-1">
          This browser forgets folders between visits. Pick {{ toPick.length === 1 ? 'the folder' : 'each folder' }} again to read {{ toPick.length === 1 ? 'it' : 'them' }}; your progress is kept.
        </p>
        <UButton v-for="l in toPick" :key="l.ref.id" @click="cat.pickAgain(l.ref)">Pick “{{ l.ref.name }}” again</UButton>
      </div>
      <AppUpdate />
      <div v-if="cat.scanning.value" class="border-b border-default px-4 py-2" data-testid="scan-status">
        <p class="text-sm">{{ scanText }}</p>
        <UProgress class="mt-1" size="sm" :model-value="scanPercent" :max="100" :aria-label="scanText" />
      </div>
    </template>

    <template #body>
      <main id="main" tabindex="-1" class="focus:outline-none">
        <slot />
      </main>
    </template>
    <template #footer>
      <AppStatusBar />
    </template>
  </UDashboardPanel>
</template>
