<script setup lang="ts">
definePageMeta({ layout: 'spike' })
import { OpfsStore, TabLock, type OpenInfo, type Ownership } from '@pulpframe/store'

useHead({ title: 'Local database · PulpFrame spike' })

interface LibraryRow { id: string, name: string, added_at: string, issues: number, page: number | null }
interface Bench {
  rows: number
  batchMs: number
  perRowCalls: number
  perRowMs: number
  perCallMs: number
  lookups: number
  lookupAvgMs: number
  countMs: number
  exportMs: number
  exportKB: number
}

const state = ref<Ownership | 'starting' | 'error'>('starting')
const info = ref<OpenInfo | null>(null)
const error = ref('')
const message = ref('')
const libraries = ref<LibraryRow[]>([])
const newName = ref('')
const persisted = ref<boolean | null>(null)
const usageMB = ref<number | null>(null)
const bench = ref<Bench | null>(null)
const busy = ref(false)
let store: OpfsStore | null = null
let lock: TabLock | null = null

onMounted(async () => {
  lock = new TabLock({
    onAcquired: async () => {
      const r = await OpfsStore.open()
      store = r.store
      info.value = r.info
      await refresh()
    },
    onLost: async () => {
      await store?.close()
      store = null
      libraries.value = []
    },
    onChange: (s) => {
      state.value = s
      message.value = s === 'owner' ? 'This tab is using the database.' : 'PulpFrame is open in another tab.'
    },
  })
  try {
    await lock.start()
  } catch (e) {
    state.value = 'error'
    error.value = (e as Error).message
  }
  persisted.value = await navigator.storage.persisted()
})

onBeforeUnmount(async () => {
  lock?.stop()
  await store?.close()
})

async function useHere() {
  busy.value = true
  try {
    await lock!.takeOver()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

async function refresh() {
  if (!store) return
  libraries.value = await store.query<LibraryRow>(`
    SELECT l.id, l.name, l.added_at, count(i.id) AS issues, max(p.page_index) AS page
    FROM library l
    LEFT JOIN issue i ON i.library_id = l.id
    LEFT JOIN progress p ON p.fingerprint = i.fingerprint
    GROUP BY l.id ORDER BY l.added_at`)
  usageMB.value = Math.round(((await navigator.storage.estimate()).usage ?? 0) / 104857.6) / 10
}

/** The round trip: a library, an issue in it and reading progress, in one transaction. */
async function addRecord() {
  if (!store) return
  const name = newName.value.trim() || 'Test library'
  const id = crypto.randomUUID()
  const fingerprint = `test-${id.slice(0, 8)}`
  const now = new Date().toISOString()
  await store.transaction(async (tx) => {
    await tx.exec(`INSERT INTO library (id, name, kind, added_at) VALUES (?, ?, 'fsa', ?)`, [id, name, now])
    await tx.exec(
      `INSERT INTO issue (library_id, rel_path, file_name, size, mtime, format, fingerprint, series, number)
       VALUES (?, 'Savage Sword of Conan 066.cbz', 'Savage Sword of Conan 066.cbz', 54569268, 0, 'cbz', ?, 'Savage Sword of Conan', '66')`,
      [id, fingerprint],
    )
    await tx.exec(`INSERT INTO progress (fingerprint, page_index, mode, updated_at) VALUES (?, 12, 'page', ?)`, [fingerprint, now])
  })
  newName.value = ''
  await refresh()
  message.value = `Saved “${name}”. Reload the page: it will still be here.`
}

async function remove(row: LibraryRow) {
  await store?.transaction(async (tx) => {
    await tx.exec(`DELETE FROM progress WHERE fingerprint IN (SELECT fingerprint FROM issue WHERE library_id = ?)`, [row.id])
    await tx.exec(`DELETE FROM library WHERE id = ?`, [row.id]) // issues cascade
  })
  await refresh()
  message.value = `Deleted “${row.name}”.`
}

async function keepData() {
  persisted.value = await navigator.storage.persist()
  message.value = persisted.value ? 'The browser will keep this data unless you clear it yourself.' : 'The browser declined for now (Chrome decides by how much you use the site).'
}

/** A library scan's worth of rows, then the lookups reading needs. */
async function runBench() {
  if (!store) return
  busy.value = true
  const s = store
  const lib = crypto.randomUUID()
  const ms = async (fn: () => Promise<unknown>) => { const t = performance.now(); await fn(); return performance.now() - t }
  try {
    await s.exec(`INSERT INTO library (id, name, kind, added_at) VALUES (?, 'Benchmark', 'fsa', ?)`, [lib, new Date().toISOString()])
    const rows = 10_000
    const data = Array.from({ length: rows }, (_, i) => [lib, `Series ${i % 400}/Issue ${i}.cbz`, `Issue ${i}.cbz`, 50_000_000 + i, 1_700_000_000_000 + i, 'cbz', `bench-${i}`, `Series ${i % 400}`, String(i)])
    const insert = `INSERT INTO issue (library_id, rel_path, file_name, size, mtime, format, fingerprint, series, number) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    const batchMs = await ms(() => s.transaction(tx => tx.execMany(insert, data)))
    // The same through one call per row (the §11 interface as written), on a slice.
    const perRowCalls = 1000
    const extra = data.slice(0, perRowCalls).map(r => [lib, `x/${r[1]}`, ...r.slice(2, 6), `x-${r[6]}`, ...r.slice(7)])
    const perRowMs = await ms(() => s.transaction(async (tx) => { for (const r of extra) await tx.exec(insert, r) }))
    const lookups = 200
    let lookupTotal = 0
    for (let i = 0; i < lookups; i++) {
      lookupTotal += await ms(() => s.query(`SELECT id, rel_path FROM issue WHERE fingerprint = ?`, [`bench-${(i * 37) % rows}`]))
    }
    const countMs = await ms(() => s.query(`SELECT series, count(*) AS n FROM issue WHERE library_id = ? GROUP BY series`, [lib]))
    let size = 0
    const exportMs = await ms(async () => { size = (await s.exportBackup()).size })
    bench.value = {
      rows, batchMs: Math.round(batchMs), perRowCalls, perRowMs: Math.round(perRowMs), perCallMs: Math.round(perRowMs / perRowCalls * 100) / 100,
      lookups, lookupAvgMs: Math.round(lookupTotal / lookups * 100) / 100, countMs: Math.round(countMs * 10) / 10,
      exportMs: Math.round(exportMs), exportKB: Math.round(size / 1024),
    }
    message.value = `Inserted ${rows.toLocaleString()} issues in ${(batchMs / 1000).toFixed(2)} s.`
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    await s.exec(`DELETE FROM library WHERE id = ?`, [lib]).catch(() => {})
    await refresh()
    busy.value = false
  }
}

async function exportBackup() {
  if (!store) return
  const blob = await store.exportBackup()
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `pulpframe-backup-${new Date().toISOString().slice(0, 10)}.sqlite3`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
  message.value = `Exported a backup (${Math.round(blob.size / 1024)} KB).`
}

async function importBackup(ev: Event) {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || !store) return
  try {
    info.value = await store.importBackup(file)
    await refresh()
    message.value = `Restored the backup “${file.name}”.`
    error.value = ''
  } catch (e) {
    error.value = (e as Error).message
    await refresh()
  }
}
</script>

<template>
  <div class="mx-auto max-w-5xl space-y-6 p-6">
    <div>
      <h1 class="text-2xl font-bold">Goal 4 · Local database</h1>
      <p class="max-w-prose text-muted">
        SQLite, compiled to WebAssembly, running in a background worker and saved in this browser's private storage
        (OPFS, <code>opfs-sahpool</code>). Only one tab can use it at a time.
      </p>
    </div>

    <p class="sr-only" aria-live="polite">{{ message }}</p>

    <div
      v-if="state === 'elsewhere'" class="flex flex-wrap items-center gap-3 rounded border border-warning bg-warning/10 p-4"
      role="region" aria-label="Database in use elsewhere" data-testid="other-tab"
    >
      <span class="flex-1">PulpFrame is open in another tab. This tab will take over when that one closes.</span>
      <UButton icon="i-lucide-arrow-down-to-line" :loading="busy" @click="useHere">Use here</UButton>
    </div>
    <p v-else-if="state === 'starting'" class="text-muted">Opening the database…</p>
    <p v-if="error" class="rounded border border-error p-3" role="alert">{{ error }}</p>

    <template v-if="state === 'owner'">
      <dl class="grid max-w-prose grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm" data-testid="db-info">
        <dt class="text-muted">SQLite</dt><dd>{{ info?.sqliteVersion }}</dd>
        <dt class="text-muted">Schema</dt><dd>version {{ info?.schemaVersion }}{{ info?.migrated.length ? ` (just migrated: ${info.migrated.join(', ')})` : '' }}</dd>
        <dt class="text-muted">Opened in</dt><dd>{{ Math.round(info?.initMs ?? 0) }} ms{{ (info?.attempts ?? 1) > 1 ? ` (${info?.attempts} attempts)` : '' }}</dd>
        <dt class="text-muted">Storage used</dt><dd>{{ usageMB ?? '…' }} MB (this site, all storage)</dd>
        <dt class="text-muted">Kept by the browser</dt>
        <dd class="flex flex-wrap items-center gap-2" data-testid="persisted">
          {{ persisted === null ? '…' : persisted ? 'Yes: it won\'t be cleared to free space' : 'Not yet: the browser may clear it if space runs low' }}
          <UButton v-if="persisted === false" size="xs" variant="soft" @click="keepData">Ask to keep my data</UButton>
        </dd>
      </dl>

      <section class="space-y-3" aria-labelledby="records">
        <h2 id="records" class="text-lg font-semibold">Round trip</h2>
        <form class="flex flex-wrap items-end gap-3" @submit.prevent="addRecord">
          <UFormField label="Library name">
            <UInput v-model="newName" placeholder="Test library" class="w-64" data-testid="library-name" />
          </UFormField>
          <UButton type="submit" icon="i-lucide-database">Save a library, an issue and its progress</UButton>
        </form>
        <p v-if="!libraries.length" class="text-sm text-muted">No libraries saved yet.</p>
        <table v-else class="w-full max-w-3xl text-left text-sm" data-testid="libraries">
          <caption class="sr-only">Saved libraries</caption>
          <thead>
            <tr class="border-b border-default">
              <th scope="col" class="py-1 pr-3">Library</th>
              <th scope="col" class="py-1 pr-3">Issues</th>
              <th scope="col" class="py-1 pr-3">Reading progress</th>
              <th scope="col" class="py-1 pr-3">Added</th>
              <th scope="col" class="py-1"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="l in libraries" :key="l.id" class="border-b border-default/50">
              <td class="py-1 pr-3">{{ l.name }}</td>
              <td class="py-1 pr-3 tabular-nums">{{ l.issues }}</td>
              <td class="py-1 pr-3">{{ l.page === null ? '—' : `page ${l.page + 1}` }}</td>
              <td class="py-1 pr-3">{{ new Date(l.added_at).toLocaleString() }}</td>
              <td class="py-1"><UButton size="xs" variant="ghost" color="error" icon="i-lucide-trash-2" :aria-label="`Delete ${l.name}`" @click="remove(l)" /></td>
            </tr>
          </tbody>
        </table>
      </section>

      <section class="space-y-3" aria-labelledby="backup">
        <h2 id="backup" class="text-lg font-semibold">Backup</h2>
        <div class="flex flex-wrap items-center gap-3">
          <UButton variant="soft" icon="i-lucide-download" @click="exportBackup">Export backup</UButton>
          <label class="flex items-center gap-2 text-sm">
            <span>Restore a backup</span>
            <input type="file" accept=".sqlite3,.sqlite,.db" class="rounded border border-default p-1" data-testid="import-backup" @change="importBackup">
          </label>
        </div>
      </section>

      <section class="space-y-3" aria-labelledby="speed">
        <h2 id="speed" class="text-lg font-semibold">Speed</h2>
        <UButton variant="soft" icon="i-lucide-gauge" :loading="busy" :disabled="busy" @click="runBench">Insert 10,000 issues and look some up</UButton>
        <pre v-if="bench" class="max-w-prose overflow-auto rounded bg-elevated p-3 text-xs" data-testid="bench">{{ JSON.stringify(bench, null, 2) }}</pre>
      </section>
    </template>
  </div>
</template>
