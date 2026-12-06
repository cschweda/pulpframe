<script setup lang="ts">
/** Settings (design.md §12): reading defaults, storage, and backup / restore. */
import type { CacheInfo } from '@pulpframe/archive/client'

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
const limitItems = [0.5, 1, 2, 4, 8, 16].map(gb => ({ label: gb < 1 ? '500 MB' : `${gb} GB`, value: gb }))

const fit = computed({ get: () => settings.reader.value.fit, set: v => void settings.setReader({ fit: v }) })
const twoPages = computed({ get: () => settings.reader.value.spread === 'spread', set: v => void settings.setReader({ spread: v ? 'spread' : 'single' }) })
const wideAlone = computed({ get: () => settings.reader.value.wideAlone, set: v => void settings.setReader({ wideAlone: v }) })
const background = computed({ get: () => settings.reader.value.background, set: v => void settings.setReader({ background: v }) })
const letterKeys = computed({ get: () => settings.reader.value.letterKeys, set: v => void settings.setReader({ letterKeys: v }) })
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

// --- Progress file (Phase 5): merged, not replaced ---
const progressInput = ref<HTMLInputElement>()
async function saveProgressFile() {
  busy.value = true
  try {
    const blob = await cat.exportProgressFile()
    if (!await cat.download(blob, `pulpframe-progress-${new Date().toISOString().slice(0, 10)}.json`)) return
    say(`Progress file saved (${size(blob.size)}). Load it in PulpFrame on your other computer.`)
  } catch (e) {
    say(`The progress file couldn’t be saved: ${(e as Error).message}`)
  } finally {
    busy.value = false
  }
}
async function loadProgressFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0]
  ;(e.target as HTMLInputElement).value = ''
  if (!f) return
  busy.value = true
  try {
    const r = await cat.importProgressFile(f)
    const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`
    say(`Progress loaded: ${n(r.updated, 'comic', 'comics')} brought up to date, ${n(r.unchanged, 'already up to date', 'already up to date')}${r.skipped ? `, ${n(r.skipped, 'entry', 'entries')} that didn’t make sense left out` : ''}.`)
  } catch (err) {
    say(`That file couldn’t be loaded, and nothing was changed: ${(err as Error).message}.`)
  } finally {
    busy.value = false
  }
}

// --- Sync (Phase 5): opt-in, through the sync service ---
const sync = useSync()
const newCode = ref('')
const typedCode = ref('')
const showCode = ref(false)
const confirmForget = ref(false)
async function turnOnSync() {
  busy.value = true
  try {
    newCode.value = await sync.turnOn()
    showCode.value = true
    say('Sync is on. Enter the code on your other computer.')
  } finally {
    busy.value = false
  }
}
async function joinSync() {
  busy.value = true
  try {
    const r = await sync.join(typedCode.value)
    typedCode.value = ''
    if (sync.state.value === 'error') say(`Sync is on, but it failed: ${sync.error.value}.`)
    else if (r && !r.existed) say('Sync is on. Nothing was stored under that code yet; check it matches the other computer’s, letter for letter.')
    else say(`Sync is on: ${r?.updated ?? 0} ${r?.updated === 1 ? 'comic' : 'comics'} brought up to date from your other computer.`)
  } catch (e) {
    say(`That isn’t a sync code: ${(e as Error).message}.`)
  } finally {
    busy.value = false
  }
}
async function syncNow() {
  const r = await sync.syncNow()
  if (sync.state.value === 'error') say(`Sync failed: ${sync.error.value}.`)
  else if (!r) say(sync.code.value ? 'Sync didn’t run; try again in a moment.' : 'Sync is off on this computer.')
  else say(r?.updated ? `Synced: ${r.updated} ${r.updated === 1 ? 'comic' : 'comics'} brought up to date.` : 'Synced. Everything was already up to date.')
}
async function turnOffSync() {
  await sync.turnOff()
  showCode.value = false
  say('Sync is off on this computer. What’s stored stays, for your other computers.')
}
async function forgetSync() {
  confirmForget.value = false
  try {
    await sync.forget()
    showCode.value = false
    say('Your synced progress is deleted from the sync service, and sync is off here. Your progress on this computer is untouched.')
  } catch (e) {
    say(`It couldn’t be deleted: ${(e as Error).message}.`)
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
    say(cat.folderMode() === 'desktop'
      ? 'Backup restored. Your reading progress is back for every comic in your libraries here.'
      : 'Backup restored. Libraries whose folders this browser hasn’t been given yet ask to reconnect.')
  } catch (e) {
    say(`That file couldn’t be restored, and nothing was changed: ${(e as Error).message}.`)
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
          description="F for full screen, + and − to zoom, 0 for the fit size. Turn off if you use speech input. The arrow keys, Page Up and Down, Space and Escape always work."
        />
      </section>

      <section aria-labelledby="storage-heading" class="space-y-4">
        <h2 id="storage-heading" class="text-lg font-semibold">Storage</h2>
        <p v-if="desktop" class="text-sm text-muted" data-testid="usage">
          Your catalog and progress are kept in PulpFrame’s own data folder on this computer. Your comic files stay where they are.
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

      <section aria-labelledby="backup-heading" class="space-y-4">
        <h2 id="backup-heading" class="text-lg font-semibold">Backup</h2>
        <p class="text-sm text-muted">
          One file with your reading progress, libraries and settings. Comic files aren’t included.
        </p>
        <div class="flex flex-wrap gap-3">
          <UButton icon="i-lucide-download" :loading="busy" :disabled="!cat.store()" data-testid="export" @click="exportBackup">Save a backup</UButton>
          <UButton color="neutral" variant="outline" icon="i-lucide-upload" :disabled="busy || !cat.store()" @click="fileInput?.click()">Restore a backup…</UButton>
          <input ref="fileInput" type="file" accept=".sqlite3,.sqlite,.db,application/vnd.sqlite3,application/x-sqlite3" class="hidden" data-testid="restore-file" @change="pickBackup">
        </div>
      </section>

      <section aria-labelledby="progress-heading" class="space-y-4">
        <h2 id="progress-heading" class="text-lg font-semibold">Your progress on another computer</h2>
        <p class="text-sm text-muted">
          A small file with where you are in each comic, what you’ve finished, and which comics read right to left.
          Loading it <strong>adds to</strong> what’s here: for each comic, the more recent place wins. Nothing else changes.
        </p>
        <div class="flex flex-wrap gap-3">
          <UButton icon="i-lucide-download" :loading="busy" :disabled="!cat.store()" data-testid="progress-save" @click="saveProgressFile">Save progress file</UButton>
          <UButton color="neutral" variant="outline" icon="i-lucide-upload" :disabled="busy || !cat.store()" @click="progressInput?.click()">Load progress file…</UButton>
          <input ref="progressInput" type="file" accept=".json,application/json" class="hidden" data-testid="progress-file" @change="loadProgressFile">
        </div>
      </section>

      <section aria-labelledby="sync-heading" class="space-y-4">
        <h2 id="sync-heading" class="text-lg font-semibold">Sync between computers</h2>
        <p class="text-sm text-muted">
          Keeps your place in each comic the same on all your computers, through PulpFrame’s sync service. There’s no account: a <strong>sync code</strong> links your computers.
          Your progress is encrypted on this computer with a key made from the code, so the service stores only data it can’t read. Comic files are never sent.
        </p>
        <template v-if="sync.state.value === 'off'">
          <div class="flex flex-wrap gap-3">
            <UButton icon="i-lucide-refresh-cw" :loading="busy" :disabled="!cat.store() || cat.db.value !== 'owner'" data-testid="sync-on" @click="turnOnSync">Turn on sync</UButton>
          </div>
          <form class="flex flex-wrap items-end gap-3" @submit.prevent="joinSync">
            <UFormField label="Or enter the code from your other computer" class="min-w-80 flex-1">
              <UInput v-model="typedCode" autocomplete="off" spellcheck="false" class="w-full font-mono" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" data-testid="sync-code-input" />
            </UFormField>
            <UButton type="submit" color="neutral" variant="outline" :disabled="!typedCode.trim() || busy || cat.db.value !== 'owner'" data-testid="sync-join">Use this code</UButton>
          </form>
        </template>
        <template v-else>
          <p class="text-sm break-words" data-testid="sync-state">
            <template v-if="sync.state.value === 'syncing'">Syncing…</template>
            <template v-else-if="sync.state.value === 'error'">Sync is on, but the last sync failed: {{ sync.error.value }}.</template>
            <template v-else>Sync is on.<template v-if="sync.lastSync.value"> Last synced at {{ sync.lastSync.value.toLocaleTimeString() }}.</template></template>
          </p>
          <div v-if="showCode" class="rounded-md border border-default p-3">
            <p class="text-sm">Your sync code. Enter it on your other computer, and keep it somewhere safe: anyone with it can see and change your synced progress.</p>
            <p class="mt-2 select-all font-mono text-base tracking-wide" data-testid="sync-code">{{ sync.code.value }}</p>
          </div>
          <div class="flex flex-wrap gap-3">
            <UButton icon="i-lucide-refresh-cw" :loading="sync.state.value === 'syncing'" data-testid="sync-now" @click="syncNow">Sync now</UButton>
            <UButton color="neutral" variant="outline" :icon="showCode ? 'i-lucide-eye-off' : 'i-lucide-eye'" data-testid="sync-show-code" @click="showCode = !showCode">{{ showCode ? 'Hide the code' : 'Show the code' }}</UButton>
            <UButton color="neutral" variant="outline" icon="i-lucide-power" data-testid="sync-off" @click="turnOffSync">Turn off on this computer</UButton>
            <UButton color="error" variant="outline" icon="i-lucide-trash-2" data-testid="sync-forget" @click="confirmForget = true">Delete synced progress…</UButton>
          </div>
          <p class="text-sm text-muted">A backup includes the sync code. Keep backups as private as the code. Restoring a backup never changes sync on this computer.</p>
        </template>
      </section>

      <p v-if="message" class="text-sm break-words" data-testid="settings-message">{{ message }}</p>
    </div>

    <UModal v-model:open="confirmForget" title="Delete synced progress?" description="What’s stored under your sync code is deleted from the sync service, and sync turns off here. Your progress on this computer stays. Your other computers keep theirs, but stop syncing.">
      <template #footer>
        <UButton color="neutral" variant="ghost" @click="confirmForget = false">Cancel</UButton>
        <UButton color="error" data-testid="confirm-forget" @click="forgetSync">Delete</UButton>
      </template>
    </UModal>

    <UModal :open="!!restoring" title="Restore this backup?" description="Everything PulpFrame has now (progress, libraries, settings) is replaced by the backup. Your comic files aren’t touched." @update:open="v => { if (!v) restoring = null }">
      <template #footer>
        <UButton color="neutral" variant="ghost" @click="restoring = null">Cancel</UButton>
        <UButton color="error" data-testid="confirm-restore" @click="restore">Replace and restore</UButton>
      </template>
    </UModal>
  </AppPanel>
</template>
