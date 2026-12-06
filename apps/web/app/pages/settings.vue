<script setup lang="ts">
/** Settings (design.md §12): reading defaults, storage, and backup / restore. */
import type { CacheInfo } from '@pulpframe/archive/client'
import { exportPanelMaps, importPanelMaps } from '@pulpframe/store'

useHead({ title: 'Settings · PulpFrame' })
const cat = useCatalog()
const settings = useSettings()

const fitItems = [
  { label: 'Fit page', value: 'page' },
  { label: 'Fit width', value: 'width' },
  { label: 'Fit height', value: 'height' },
  { label: 'Actual size', value: 'actual' },
]
const bgItems = [
  { label: 'Dark grey', value: 'dark' },
  { label: 'Black', value: 'black' },
  { label: 'Light', value: 'light' },
]
const matteItems = [
  { label: 'Black', value: 'black' },
  { label: 'White', value: 'white' },
  { label: 'Blurred page', value: 'blur' },
]
const limitItems = [0.5, 1, 2, 4, 8, 16].map(gb => ({ label: gb < 1 ? '500 MB' : `${gb} GB`, value: gb }))

const fit = computed({ get: () => settings.reader.value.fit, set: v => void settings.setReader({ fit: v }) })
const twoPages = computed({ get: () => settings.reader.value.spread === 'spread', set: v => void settings.setReader({ spread: v ? 'spread' : 'single' }) })
const wideAlone = computed({ get: () => settings.reader.value.wideAlone, set: v => void settings.setReader({ wideAlone: v }) })
const background = computed({ get: () => settings.reader.value.background, set: v => void settings.setReader({ background: v }) })
const framed = computed({ get: () => settings.reader.value.view === 'panels', set: v => void settings.setReader({ view: v ? 'panels' : 'page' }) })
const matte = computed({ get: () => settings.reader.value.matte, set: v => void settings.setReader({ matte: v }) })
const letterKeys = computed({ get: () => settings.reader.value.letterKeys, set: v => void settings.setReader({ letterKeys: v }) })
const wholeFirst = computed({ get: () => settings.reader.value.wholeFirst, set: v => void settings.setReader({ wholeFirst: v }) })
const limit = computed({
  get: () => settings.storage.value.cacheLimitGb,
  set: (v) => { void settings.setStorage({ cacheLimitGb: v }).then((i) => { cache.value = i }) },
})

// --- Storage ---
const cache = ref<CacheInfo | null>(null)
const usage = ref<{ used: number, quota: number } | null>(null)
const pwa = useNuxtApp().$pwa
/** The desktop app keeps its data in its own folder: no browser storage to ask about, and nothing to install. */
const desktop = isDesktop()
/** Whether a service worker holds the app (it serves this page). */
const offline = ref(false)
onMounted(async () => {
  if (!('serviceWorker' in navigator)) return
  offline.value = !!navigator.serviceWorker.controller
  if (!offline.value) offline.value = !!await Promise.race([navigator.serviceWorker.ready.then(r => r.active), new Promise(r => setTimeout(r, 3000))])
})
const persisted = ref<boolean | null>(null)
const message = ref('')

function size(bytes: number) {
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`
  if (bytes < 1024 ** 3) return `${Math.round(bytes / 1024 ** 2)} MB`
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}

async function refresh() {
  if (!cat.store()) return
  await settings.load()
  cache.value = await cat.reader().cacheInfo()
  const e = await navigator.storage?.estimate?.()
  usage.value = e ? { used: e.usage ?? 0, quota: e.quota ?? 0 } : null
  persisted.value = await navigator.storage?.persisted?.() ?? null
}
watch(cat.version, refresh, { immediate: true })

async function clearCache() {
  await cat.reader().clearCache()
  await refresh()
  say('The page cache is empty. RAR and 7z comics are unpacked again the next time they are read.')
}

async function keepData() {
  persisted.value = await navigator.storage.persist()
  say(persisted.value
    ? 'The browser will keep PulpFrame’s data unless you clear it yourself.'
    : 'The browser declined for now. Browsers decide by how much you use the site; try again later.')
}

function say(text: string) {
  message.value = text
  cat.announce(text)
}

// --- Panel maps as JSON (design.md §10, Phase 2) ---
const mapsInput = ref<HTMLInputElement>()
const replaceEdited = ref(false)
const mapCount = ref<{ all: number, edited: number } | null>(null)
async function countMaps() {
  const s = cat.store()
  if (!s) return
  const r = await s.query<{ all: number, edited: number }>(`SELECT count(*) AS "all", sum(source = 'edited') AS edited FROM panel_map`)
  mapCount.value = { all: r[0]?.all ?? 0, edited: r[0]?.edited ?? 0 }
}
watch(cat.version, countMaps, { immediate: true })

async function exportMaps() {
  const s = cat.store()
  if (!s) return
  if (!await cat.download(new Blob([await exportPanelMaps(s)], { type: 'application/json' }), `pulpframe-panel-maps-${new Date().toISOString().slice(0, 10)}.json`)) return
  say(`Saved ${mapCount.value?.all ?? 0} page maps.`)
}
async function importMaps(e: Event) {
  const input = e.target as HTMLInputElement
  const f = input.files?.[0]
  input.value = ''
  const s = cat.store()
  if (!f) return
  if (!s) { say('Not imported: the local database isn\'t open in this tab yet.'); return }
  try {
    const r = await importPanelMaps(s, await f.text(), { replaceEdited: replaceEdited.value })
    usePanelMaps().forget()
    await countMaps()
    say(`Panel maps imported: ${r.added} added, ${r.replaced} replaced, ${r.kept} kept as they were.`)
  } catch (err) {
    say(`Not imported: ${(err as Error).message}`)
  }
}

// --- Backup ---
const fileInput = ref<HTMLInputElement>()
const restoring = ref<File | null>(null)
const busy = ref(false)

async function exportBackup() {
  busy.value = true
  try {
    const blob = await cat.exportBackup()
    if (!await cat.download(blob, `pulpframe-backup-${new Date().toISOString().slice(0, 10)}.sqlite3`)) return
    say(`Backup saved (${size(blob.size)}).`)
  } catch (e) {
    say(`The backup failed: ${(e as Error).message}`)
  } finally {
    busy.value = false
  }
}

function pickBackup(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (f) restoring.value = f
  ;(e.target as HTMLInputElement).value = ''
}

async function restore() {
  const f = restoring.value
  restoring.value = null
  if (!f) return
  busy.value = true
  try {
    await cat.importBackup(f)
    await settings.reload()
    usePanelMaps().forget()
    say(cat.folderMode() === 'desktop'
      ? 'Backup restored. Your reading progress and panel corrections are back for every comic in your libraries here.'
      : 'Backup restored. Libraries whose folders this browser hasn’t been given yet ask to reconnect.')
  } catch (e) {
    say(`That file couldn’t be restored: ${(e as Error).message}`)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <AppPanel title="Settings">
    <h1 class="sr-only">Settings</h1>
    <div class="max-w-2xl space-y-10">
      <section aria-labelledby="reading-heading" class="space-y-4">
        <h2 id="reading-heading" class="text-lg font-semibold">Reading</h2>
        <UFormField label="Page size" description="How a page fits the screen when a comic opens.">
          <USelect v-model="fit" :items="fitItems" value-key="value" class="w-48" data-testid="set-fit" />
        </UFormField>
        <USwitch v-model="twoPages" label="Two pages side by side" description="The cover and wide pages are always shown alone." />
        <USwitch v-model="wideAlone" label="Show wide pages alone" description="A two-page spread scanned as one image gets the whole screen." />
        <UFormField label="Background">
          <USelect v-model="background" :items="bgItems" value-key="value" class="w-48" />
        </UFormField>
        <USwitch
          v-model="letterKeys" label="Single-key shortcuts" data-testid="set-letter-keys"
          description="V for frame view, E to fix panels, F for full screen, + and − to zoom. Turn off if you use speech input. The arrow keys, Page Up and Down, Space and Escape always work."
        />
      </section>

      <section aria-labelledby="frames-heading" class="space-y-4">
        <h2 id="frames-heading" class="text-lg font-semibold">Frame view</h2>
        <USwitch v-model="framed" label="Read panel by panel" description="Comics open in frame view. V switches while reading." data-testid="set-framed" />
        <UFormField label="Around the panel" description="What covers the rest of the page.">
          <USelect v-model="matte" :items="matteItems" value-key="value" class="w-48" aria-label="Around the panel" />
        </UFormField>
        <USwitch v-model="wholeFirst" label="Show each new page whole first" description="Then its first panel. Off: go straight to the first panel." />
      </section>

      <section aria-labelledby="storage-heading" class="space-y-4">
        <h2 id="storage-heading" class="text-lg font-semibold">Storage</h2>
        <p v-if="desktop" class="text-sm text-muted" data-testid="usage">
          Your catalog, progress and panel corrections are kept in PulpFrame’s own data folder on this computer. Your comic files stay where they are.
        </p>
        <p v-else-if="usage" class="text-sm text-muted" data-testid="usage">
          PulpFrame uses {{ size(usage.used) }} of this browser’s storage. Your comic files stay where they are and aren’t counted.
        </p>
        <UFormField label="Page cache limit" description="RAR and 7z comics are unpacked once and kept here; the ones read longest ago go first.">
          <div class="flex flex-wrap items-center gap-3">
            <USelect v-model="limit" :items="limitItems" value-key="value" class="w-32" aria-label="Page cache limit" data-testid="cache-limit" />
            <span v-if="cache" class="text-sm text-muted" data-testid="cache-info">{{ size(cache.bytes) }} in {{ cache.comics }} {{ cache.comics === 1 ? 'comic' : 'comics' }}</span>
            <UButton color="neutral" variant="outline" icon="i-lucide-eraser" :disabled="!cache?.comics" @click="clearCache">Clear the cache</UButton>
          </div>
        </UFormField>
        <div v-if="!desktop" class="flex flex-wrap items-center gap-3">
          <UButton v-if="!persisted" color="neutral" variant="outline" icon="i-lucide-shield-check" data-testid="persist" @click="keepData">Keep my data</UButton>
          <p class="text-sm text-muted">
            <template v-if="persisted">The browser has agreed to keep PulpFrame’s data.</template>
            <template v-else>Ask the browser not to delete PulpFrame’s data when space runs low.</template>
          </p>
        </div>
      </section>

      <section v-if="!desktop" aria-labelledby="offline-heading" class="space-y-4">
        <h2 id="offline-heading" class="text-lg font-semibold">Offline</h2>
        <p class="text-sm text-muted" data-testid="offline-state">
          <template v-if="offline">PulpFrame works without a network connection in this browser. Your comics are read from your own disk; the demo library needs the network.</template>
          <template v-else>PulpFrame keeps a copy of itself in this browser after the first visit, so it opens without a network connection.</template>
        </p>
        <UButton v-if="pwa?.showInstallPrompt && !pwa?.isPWAInstalled" icon="i-lucide-download" data-testid="install" @click="pwa.install()">
          Install PulpFrame as an app
        </UButton>
      </section>

      <section aria-labelledby="maps-heading" class="space-y-4">
        <h2 id="maps-heading" class="text-lg font-semibold">Panel maps</h2>
        <p class="text-sm text-muted" data-testid="map-count">
          <template v-if="mapCount">{{ mapCount.all }} pages have panels saved, {{ mapCount.edited }} of them corrected by you.</template>
          Move them to another browser, or share corrections, as a JSON file. Pages are matched by each comic's fingerprint, so file names and folders don't matter.
        </p>
        <div class="flex flex-wrap items-center gap-3">
          <UButton color="neutral" variant="outline" icon="i-lucide-download" :disabled="!mapCount?.all" data-testid="export-maps" @click="exportMaps">Save panel maps</UButton>
          <UButton color="neutral" variant="outline" icon="i-lucide-upload" :disabled="!cat.store()" @click="mapsInput?.click()">Import panel maps…</UButton>
          <input ref="mapsInput" type="file" accept=".json,application/json" class="hidden" data-testid="import-maps-file" @change="importMaps">
        </div>
        <UCheckbox v-model="replaceEdited" label="Let imported corrections replace mine" description="Off: a page you corrected here keeps your panels." />
      </section>

      <section aria-labelledby="backup-heading" class="space-y-4">
        <h2 id="backup-heading" class="text-lg font-semibold">Backup</h2>
        <p class="text-sm text-muted">
          One file with your reading progress, panel corrections, libraries and settings. Comic files aren’t included.
        </p>
        <div class="flex flex-wrap gap-3">
          <UButton icon="i-lucide-download" :loading="busy" :disabled="!cat.store()" data-testid="export" @click="exportBackup">Save a backup</UButton>
          <UButton color="neutral" variant="outline" icon="i-lucide-upload" :disabled="busy || !cat.store()" @click="fileInput?.click()">Restore a backup…</UButton>
          <input ref="fileInput" type="file" accept=".sqlite3,.sqlite,.db,application/vnd.sqlite3,application/x-sqlite3" class="hidden" data-testid="restore-file" @change="pickBackup">
        </div>
      </section>

      <p v-if="message" class="text-sm" data-testid="settings-message">{{ message }}</p>
    </div>

    <UModal :open="!!restoring" title="Restore this backup?" description="Everything PulpFrame has now (progress, panel corrections, libraries, settings) is replaced by the backup. Your comic files aren’t touched." @update:open="v => { if (!v) restoring = null }">
      <template #footer>
        <UButton color="neutral" variant="ghost" @click="restoring = null">Cancel</UButton>
        <UButton color="error" data-testid="confirm-restore" @click="restore">Replace and restore</UButton>
      </template>
    </UModal>
  </AppPanel>
</template>
