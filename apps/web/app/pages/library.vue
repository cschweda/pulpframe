<script setup lang="ts">
definePageMeta({ layout: 'spike' })
import {
  FsaSource, naturalCompare, supportsFolderPicker,
  type AccessState, type FileEntry, type LibraryRef, type WalkProgress,
} from '@pulpframe/sources'

useHead({ title: 'Folder access · PulpFrame spike' })

interface ScanResult {
  entries: FileEntry[]
  ms: number
  filesSeen: number
}

const source = new FsaSource()
const supported = ref(true)
const libraries = ref<LibraryRef[]>([])
const access = ref<Record<string, AccessState>>({})
const scanning = ref<string | null>(null)
const progress = ref<WalkProgress | null>(null)
const results = ref<Record<string, ScanResult>>({})
const newName = ref('')
const message = ref('')

const needsReconnect = computed(() => libraries.value.filter(l => access.value[l.id] !== 'granted'))

onMounted(async () => {
  supported.value = supportsFolderPicker()
  if (!supported.value) return
  await refresh()
  // Libraries that are still connected scan straight away (design.md §6: rescan on open).
  for (const lib of libraries.value) {
    if (access.value[lib.id] === 'granted') await scan(lib)
  }
})

async function refresh() {
  libraries.value = await source.list()
  const states: Record<string, AccessState> = {}
  for (const lib of libraries.value) states[lib.id] = await source.access(lib)
  access.value = states
}

async function addLibrary() {
  const ref = await source.pickLibrary(newName.value)
  if (!ref) return
  newName.value = ''
  await refresh()
  await scan(ref)
}

async function reconnectAll() {
  const want = needsReconnect.value
  const granted = await source.reconnect(want)
  await refresh()
  message.value = `Reconnected ${granted.length} of ${want.length} ${want.length === 1 ? 'library' : 'libraries'}.`
  for (const lib of want) if (granted.includes(lib.id)) await scan(lib)
}

async function scan(lib: LibraryRef) {
  scanning.value = lib.id
  progress.value = { filesSeen: 0, comicsFound: 0, currentDir: '/' }
  const entries: FileEntry[] = []
  const t0 = performance.now()
  let filesSeen = 0
  try {
    for await (const e of source.walk(lib, p => { progress.value = p; filesSeen = p.filesSeen })) entries.push(e)
  } catch (e) {
    message.value = `Scan of “${lib.name}” failed: ${(e as Error).message}`
    return
  } finally {
    scanning.value = null
  }
  entries.sort((a, b) => naturalCompare(a.relPath, b.relPath))
  const ms = Math.round(performance.now() - t0)
  results.value = { ...results.value, [lib.id]: { entries, ms, filesSeen } }
  message.value = `Scanned “${lib.name}”: ${entries.length} comics in ${(ms / 1000).toFixed(2)} s.`
}

async function remove(lib: LibraryRef) {
  await source.remove(lib)
  const { [lib.id]: _, ...rest } = results.value
  results.value = rest
  await refresh()
  message.value = `Removed “${lib.name}”. Your files were not touched.`
}

const mb = (n: number) => (n / 1048576).toFixed(1)
const date = (ms: number) => new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
const totalSize = (r: ScanResult) => r.entries.reduce((n, e) => n + e.size, 0)
</script>

<template>
  <div class="mx-auto max-w-5xl space-y-6 p-6">
    <div>
      <h1 class="text-2xl font-bold">Goal 1 · Folder access</h1>
      <p class="text-muted">Add folders as libraries. PulpFrame only reads them; it never changes, moves or deletes your files.</p>
    </div>

    <p class="sr-only" aria-live="polite">{{ message }}</p>

    <div v-if="!supported" class="rounded border border-error p-4">
      Picking a folder needs Chrome or Edge on desktop.
    </div>

    <template v-else>
      <div v-if="needsReconnect.length" class="flex flex-wrap items-center gap-3 rounded border border-warning bg-warning/10 p-3" role="region" aria-label="Reconnect libraries">
        <span class="flex-1">
          Your browser needs you to confirm access to
          {{ needsReconnect.length === 1 ? `“${needsReconnect[0]!.name}”` : `${needsReconnect.length} libraries` }} again.
        </span>
        <UButton icon="i-lucide-plug" @click="reconnectAll">Reconnect libraries</UButton>
      </div>

      <form class="flex flex-wrap items-end gap-3" @submit.prevent="addLibrary">
        <UFormField label="Library name (optional)">
          <UInput v-model="newName" placeholder="Defaults to the folder name" class="w-64" />
        </UFormField>
        <UButton type="submit" icon="i-lucide-folder-plus" :disabled="!!scanning">Add library…</UButton>
      </form>

      <p v-if="message" class="text-sm text-muted">{{ message }}</p>

      <p v-if="!libraries.length" class="text-muted">No libraries yet.</p>

      <section v-for="lib in libraries" :key="lib.id" class="rounded border border-default" :aria-labelledby="`lib-${lib.id}`">
        <div class="flex flex-wrap items-center gap-3 border-b border-default p-3">
          <h2 :id="`lib-${lib.id}`" class="flex-1 text-lg font-semibold">
            {{ lib.name }}
            <UBadge
              class="ml-2 align-middle" variant="soft"
              :color="access[lib.id] === 'granted' ? 'success' : 'warning'"
            >{{ access[lib.id] === 'granted' ? 'connected' : 'needs reconnect' }}</UBadge>
          </h2>
          <UButton
            variant="soft" icon="i-lucide-refresh-cw" :loading="scanning === lib.id"
            :disabled="!!scanning || access[lib.id] !== 'granted'" @click="scan(lib)"
          >Rescan</UButton>
          <UButton variant="ghost" color="error" icon="i-lucide-trash-2" :disabled="!!scanning" @click="remove(lib)">Remove</UButton>
        </div>

        <div v-if="scanning === lib.id && progress" class="p-3 text-sm" aria-live="polite">
          Scanning… {{ progress.filesSeen }} files looked at, {{ progress.comicsFound }} comics found
          <span class="text-muted">({{ progress.currentDir }})</span>
        </div>

        <div v-else-if="results[lib.id]" class="p-3">
          <p class="mb-2 text-sm text-muted" data-testid="scan-summary">
            {{ results[lib.id]!.entries.length }} comics · {{ mb(totalSize(results[lib.id]!)) }} MB ·
            {{ results[lib.id]!.filesSeen }} files looked at · scanned in {{ (results[lib.id]!.ms / 1000).toFixed(2) }} s
          </p>
          <div class="max-h-[60vh] overflow-auto">
            <table class="w-full text-left text-sm">
              <caption class="sr-only">Comics in {{ lib.name }}</caption>
              <thead class="sticky top-0 bg-default">
                <tr class="border-b border-default">
                  <th scope="col" class="py-1 pr-3">Path</th>
                  <th scope="col" class="py-1 pr-3">Format</th>
                  <th scope="col" class="py-1 pr-3 text-right">Size (MB)</th>
                  <th scope="col" class="py-1">Modified</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="e in results[lib.id]!.entries" :key="e.relPath" class="border-b border-default/50">
                  <td class="py-1 pr-3 break-all">{{ e.relPath }}</td>
                  <td class="py-1 pr-3 uppercase">{{ e.format }}<span v-if="e.imageCount" class="normal-case text-muted"> ({{ e.imageCount }} images)</span></td>
                  <td class="py-1 pr-3 text-right tabular-nums">{{ mb(e.size) }}</td>
                  <td class="py-1 whitespace-nowrap">{{ date(e.mtime) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>
