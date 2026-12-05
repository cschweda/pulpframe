<script setup lang="ts">
definePageMeta({ layout: 'spike' })
import { SAMPLE_COMICINFO, addComicInfo, withoutLastPage, zipPageNames } from '@pulpframe/archive'
import { fingerprint, matchRescan, pageNamesKey, type CatalogFile, type RescanResult } from '@pulpframe/core'
import { OpfsStore, TabLock, relinkFingerprint, resolveFingerprint, type Ownership } from '@pulpframe/store'

useHead({ title: 'Fingerprints · PulpFrame spike' })

interface Picked { name: string, size: number, fingerprint: string, ms: number }
interface Step {
  n: number
  what: string
  path: string
  fingerprint: string
  result: RescanResult['kind'] | '—'
  progress: string
}

const picked = ref<Picked[]>([])
const pickedMs = ref(0)
const steps = ref<Step[]>([])
const running = ref(false)
const error = ref('')
const message = ref('')
const state = ref<Ownership | 'starting'>('starting')
let store: OpfsStore | null = null
let lock: TabLock | null = null

const DEMO_DIR = 'fingerprint-demo'
const LIBRARY = 'fingerprint-demo'

onMounted(async () => {
  lock = new TabLock({
    onAcquired: async () => { store = (await OpfsStore.open()).store },
    onLost: async () => { await store?.close(); store = null },
    onChange: (s) => { state.value = s },
  })
  await lock.start().catch((e) => { error.value = (e as Error).message })
})
onBeforeUnmount(async () => { lock?.stop(); await store?.close() })

async function pick(ev: Event) {
  const files = [...((ev.target as HTMLInputElement).files ?? [])]
  const out: Picked[] = []
  const t0 = performance.now()
  for (const f of files) {
    const t = performance.now()
    const fp = await fingerprint(f)
    out.push({ name: f.name, size: f.size, fingerprint: fp, ms: Math.round((performance.now() - t) * 100) / 100 })
  }
  pickedMs.value = Math.round(performance.now() - t0)
  picked.value = out
  message.value = `Fingerprinted ${out.length} files in ${pickedMs.value} ms.`
}

// --- The demo: a tiny library in OPFS, rescanned after each change ---

async function demoRoot() {
  return (await navigator.storage.getDirectory()).getDirectoryHandle(DEMO_DIR, { create: true })
}
async function dirAt(root: FileSystemDirectoryHandle, path: string[]) {
  let d = root
  for (const p of path) d = await d.getDirectoryHandle(p, { create: true })
  return d
}
async function write(root: FileSystemDirectoryHandle, relPath: string, blob: Blob) {
  const parts = relPath.split('/')
  const w = await (await (await dirAt(root, parts.slice(0, -1))).getFileHandle(parts.at(-1)!, { create: true })).createWritable()
  await w.write(blob)
  await w.close()
}
async function read(root: FileSystemDirectoryHandle, relPath: string): Promise<File> {
  const parts = relPath.split('/')
  return (await (await dirAt(root, parts.slice(0, -1))).getFileHandle(parts.at(-1)!)).getFile()
}
async function remove(root: FileSystemDirectoryHandle, relPath: string) {
  const parts = relPath.split('/')
  await (await dirAt(root, parts.slice(0, -1))).removeEntry(parts.at(-1)!)
}
async function listCbz(dir: FileSystemDirectoryHandle, prefix = ''): Promise<string[]> {
  const out: string[] = []
  for await (const [name, h] of dir as unknown as AsyncIterable<[string, FileSystemHandle]>) {
    if (h.kind === 'directory') out.push(...await listCbz(h as FileSystemDirectoryHandle, `${prefix}${name}/`))
    else if (/\.cbz$/i.test(name)) out.push(prefix + name)
  }
  return out
}

/** A rescan, as the real one will do it: fingerprint + pages for each file, match, apply. */
async function rescan(root: FileSystemDirectoryHandle): Promise<RescanResult[]> {
  const s = store!
  const found: CatalogFile[] = []
  for (const relPath of await listCbz(root)) {
    const file = await read(root, relPath)
    found.push({ relPath, fingerprint: await fingerprint(file), pagesKey: await pageNamesKey(await zipPageNames(file)) })
  }
  const known = await s.query<CatalogFile>(`SELECT rel_path AS relPath, fingerprint, pages_key AS pagesKey FROM issue WHERE library_id = ?`, [LIBRARY])
  const results = matchRescan(known, found)
  await s.transaction(async (tx) => {
    for (const r of results) {
      const f = r.file
      switch (r.kind) {
        case 'moved':
          await tx.exec(`UPDATE issue SET rel_path = ?, file_name = ? WHERE library_id = ? AND rel_path = ?`, [f.relPath, f.relPath.split('/').pop(), LIBRARY, r.from])
          break
        case 'relinked':
          await relinkFingerprint(tx, r.oldFingerprint, f.fingerprint)
          // falls through: the issue row takes the new fingerprint either way
        case 'replaced':
          await tx.exec(`UPDATE issue SET fingerprint = ?, pages_key = ? WHERE library_id = ? AND rel_path = ?`, [f.fingerprint, f.pagesKey, LIBRARY, f.relPath])
          break
        case 'added':
          await tx.exec(
            `INSERT INTO issue (library_id, rel_path, file_name, size, mtime, format, fingerprint, pages_key) VALUES (?, ?, ?, 0, 0, 'cbz', ?, ?)`,
            [LIBRARY, f.relPath, f.relPath.split('/').pop(), f.fingerprint, f.pagesKey],
          )
          break
        case 'removed':
          await tx.exec(`DELETE FROM issue WHERE library_id = ? AND rel_path = ?`, [LIBRARY, f.relPath])
          break
      }
    }
  })
  return results
}

async function progressFor(fp: string) {
  const rows = await store!.query<{ page_index: number }>(`SELECT page_index FROM progress WHERE fingerprint = ?`, [await resolveFingerprint(store!, fp)])
  return rows[0] ? `page ${rows[0].page_index + 1}` : 'none'
}

async function runDemo(ev?: Event) {
  if (!store) return
  running.value = true
  error.value = ''
  steps.value = []
  const own = (ev?.target as HTMLInputElement | undefined)?.files?.[0]
  try {
    const source = own ?? await (await fetch('/color-test/Color test.cbz')).blob()
    const s = store
    // Start clean.
    await (await navigator.storage.getDirectory()).removeEntry(DEMO_DIR, { recursive: true }).catch(() => {})
    await s.transaction(async (tx) => {
      await tx.exec(`DELETE FROM progress WHERE fingerprint IN (SELECT fingerprint FROM issue WHERE library_id = ?)`, [LIBRARY])
      await tx.exec(`DELETE FROM library WHERE id = ?`, [LIBRARY])
      await tx.exec(`INSERT INTO library (id, name, kind, added_at) VALUES (?, 'Fingerprint demo', 'session', ?)`, [LIBRARY, new Date().toISOString()])
    })
    const root = await demoRoot()
    const step = async (what: string, path: string) => {
      const results = await rescan(root)
      const r = results.find(x => x.file.relPath === path)
      const fp = r?.file.fingerprint ?? '—'
      steps.value.push({ n: steps.value.length + 1, what, path, fingerprint: fp, result: r?.kind ?? '—', progress: r ? await progressFor(fp) : '—' })
      return fp
    }

    // 1. Add it and read to page 3.
    const first = 'Conan/Savage Sword 066.cbz'
    await write(root, first, source)
    const fp1 = await step('Added to the library; read to page 3', first)
    await s.exec(`INSERT INTO progress (fingerprint, page_index, updated_at) VALUES (?, 2, ?)`, [fp1, new Date().toISOString()])
    steps.value.at(-1)!.progress = await progressFor(fp1)

    // 2. Renamed and moved to another folder.
    const moved = 'Conan (1977)/Savage Sword of Conan 066.cbz'
    await write(root, moved, await read(root, first))
    await remove(root, first)
    await step('Renamed and moved to another folder', moved)

    // 3. A tagging tool adds ComicInfo.xml (the file is rewritten in place).
    await write(root, moved, await addComicInfo(await read(root, moved), SAMPLE_COMICINFO))
    await step('Tagged: ComicInfo.xml added', moved)

    // 4. A different comic saved over it (one page fewer).
    await write(root, moved, await withoutLastPage(await read(root, moved)))
    await step('Replaced by a different comic at the same path', moved)

    message.value = 'Demo finished.'
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    running.value = false
  }
}

const describe = (k: Step['result']) => ({
  added: 'new issue',
  unchanged: 'unchanged',
  moved: 'same fingerprint: found at its new path',
  relinked: 'new fingerprint, same pages: progress re-linked',
  replaced: 'new fingerprint, different pages: treated as a new comic',
  removed: 'removed',
  '—': '—',
}[k])
</script>

<template>
  <div class="mx-auto max-w-5xl space-y-6 p-6">
    <div>
      <h1 class="text-2xl font-bold">Goal 5 · Fingerprints</h1>
      <p class="max-w-prose text-muted">
        Each file is known by its size plus a hash of its first and last 64 KB, so reading progress and panel
        edits follow it through renames and moves. When a tagging tool rewrites a CBZ, the fingerprint changes;
        a file at the same path with the same pages is re-linked.
      </p>
    </div>

    <p class="sr-only" aria-live="polite">{{ message }}</p>
    <p v-if="error" class="rounded border border-error p-3" role="alert">{{ error }}</p>

    <section class="space-y-3" aria-labelledby="pick">
      <h2 id="pick" class="text-lg font-semibold">Fingerprint your files</h2>
      <label class="flex flex-wrap items-center gap-2 text-sm">
        <span>Choose comic files</span>
        <input type="file" multiple class="rounded border border-default p-1" data-testid="pick-files" @change="pick">
      </label>
      <table v-if="picked.length" class="w-full text-left text-sm" data-testid="picked">
        <caption class="text-left text-muted">{{ picked.length }} files in {{ pickedMs }} ms</caption>
        <thead>
          <tr class="border-b border-default">
            <th scope="col" class="py-1 pr-3">File</th>
            <th scope="col" class="py-1 pr-3">Size</th>
            <th scope="col" class="py-1 pr-3">Fingerprint</th>
            <th scope="col" class="py-1">Time</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="p in picked" :key="p.name" class="border-b border-default/50">
            <td class="py-1 pr-3">{{ p.name }}</td>
            <td class="py-1 pr-3 tabular-nums">{{ (p.size / 1048576).toFixed(1) }} MB</td>
            <td class="py-1 pr-3 font-mono text-xs">{{ p.fingerprint }}</td>
            <td class="py-1 tabular-nums">{{ p.ms }} ms</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section class="space-y-3" aria-labelledby="demo">
      <h2 id="demo" class="text-lg font-semibold">Rename, move, tag, replace</h2>
      <p class="max-w-prose text-sm text-muted">
        Builds a small library in this browser's private storage, changes the file step by step, and rescans after each change.
        Uses the colour test CBZ, or a CBZ of yours.
      </p>
      <div v-if="state === 'elsewhere'" class="flex flex-wrap items-center gap-3 rounded border border-warning bg-warning/10 p-3" data-testid="other-tab">
        <span class="flex-1">PulpFrame is open in another tab.</span>
        <UButton @click="lock?.takeOver()">Use here</UButton>
      </div>
      <div v-else class="flex flex-wrap items-center gap-3">
        <UButton icon="i-lucide-play" :loading="running" :disabled="running || state !== 'owner'" @click="runDemo()">Run the demo</UButton>
        <label class="flex items-center gap-2 text-sm">
          <span>or run it on a CBZ of yours</span>
          <input type="file" accept=".cbz" class="rounded border border-default p-1" :disabled="running || state !== 'owner'" data-testid="demo-file" @change="runDemo">
        </label>
      </div>
      <table v-if="steps.length" class="w-full text-left text-sm" data-testid="steps">
        <caption class="sr-only">Demo steps</caption>
        <thead>
          <tr class="border-b border-default">
            <th scope="col" class="py-1 pr-3">Step</th>
            <th scope="col" class="py-1 pr-3">Path</th>
            <th scope="col" class="py-1 pr-3">Fingerprint</th>
            <th scope="col" class="py-1 pr-3">Rescan</th>
            <th scope="col" class="py-1">Reading progress</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="s in steps" :key="s.n" class="border-b border-default/50 align-top" :data-testid="`step-${s.n}`">
            <td class="py-1 pr-3">{{ s.n }}. {{ s.what }}</td>
            <td class="py-1 pr-3">{{ s.path }}</td>
            <td class="py-1 pr-3 font-mono text-xs">{{ s.fingerprint }}</td>
            <td class="py-1 pr-3" :data-kind="s.result">{{ describe(s.result) }}</td>
            <td class="py-1" data-testid="progress">{{ s.progress }}</td>
          </tr>
        </tbody>
      </table>
    </section>
  </div>
</template>
