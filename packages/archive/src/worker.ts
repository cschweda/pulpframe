/// <reference lib="webworker" />
/**
 * The archive worker: every read and decompression happens here, never on the
 * main thread. CBZ pages are read on demand (random access); RAR and 7z pages
 * are listed at once, then extracted in one background pass into the page cache.
 */
import { libarchiveWasm, type LibarchiveWasm } from 'libarchive-wasm'
import wasmUrl from 'libarchive-wasm/dist/libarchive.wasm?url'
import { MemoryArchive } from './memory-archive'
import { PageCache, cacheKey, clearPageCache } from './page-cache'
import { findComicInfo, orderPages, pageType } from './pages'
import type { PageResult, Request, WorkerMessage } from './protocol'
import { kindFromExtension, sameFamily, sniffFile } from './sniff'
import type { OpenedComic, PageRef } from './types'
import { ZipArchive } from './zip-archive'

declare const self: DedicatedWorkerGlobalScope

interface Waiter { resolve: () => void }

interface ZipComic { kind: 'zip', zip: ZipArchive, pages: PageRef[] }
interface LibComic {
  kind: 'lib'
  pages: PageRef[]
  cache: PageCache
  /** Index → done. */
  extracted: Set<number>
  waiters: Map<number, Waiter[]>
  error: string | null
  cancelled: boolean
}

const comics = new Map<string, ZipComic | LibComic>()
let lib: Promise<LibarchiveWasm> | null = null
const getLib = () => (lib ??= libarchiveWasm({ locateFile: () => wasmUrl }))

const post = (m: WorkerMessage) => self.postMessage(m)

/** Let queued messages (page requests) run during a long extraction. */
const yieldToMessages = () => new Promise<void>(r => {
  const ch = new MessageChannel()
  ch.port1.onmessage = () => r()
  ch.port2.postMessage(null)
})

async function open(file: File): Promise<OpenedComic> {
  const t0 = performance.now()
  const kind = await sniffFile(file)
  const sniffMs = performance.now() - t0
  if (!kind) throw new Error(`“${file.name}” isn't a ZIP, RAR, 7z or PDF file`)
  if (kind === 'pdf') throw new Error('PDF comics are handled by the PDF reader (goal 3)')
  const expected = kindFromExtension(file.name)
  const misnamed = !!expected && !sameFamily(kind, expected)
  const id = crypto.randomUUID()

  if (kind === 'zip') {
    const zip = new ZipArchive(file)
    const list = await zip.list()
    const pages = toPages(list)
    if (!pages.length) throw new Error('No pages (images) found in this archive')
    comics.set(id, { kind: 'zip', zip, pages })
    return {
      id, kind, pages, misnamed, comicInfoPath: findComicInfo(list.map(e => e.path)),
      strategy: 'random-access', fromCache: false,
      timings: { sniffMs, listMs: performance.now() - t0 - sniffMs },
    }
  }

  // RAR / 7z: a complete earlier extraction makes this instant.
  const cache = new PageCache(await cacheKey(file))
  const done = await cache.completed()
  if (done) {
    const pages = done.pages.map((p, index) => ({ index, ...p }))
    comics.set(id, {
      kind: 'lib', pages, cache, extracted: new Set(pages.map(p => p.index)),
      waiters: new Map(), error: null, cancelled: false,
    })
    return {
      id, kind, pages, misnamed, comicInfoPath: null, strategy: 'extract-once', fromCache: true,
      timings: { sniffMs, listMs: performance.now() - t0 - sniffMs },
    }
  }

  const libarchive = await getLib()
  const arc = new MemoryArchive(libarchive, new Uint8Array(await file.arrayBuffer()))
  const all: Array<{ path: string, size: number }> = []
  for (const e of arc.entries()) all.push({ path: e.path, size: e.size })
  const pages = toPages(all)
  if (!pages.length) { arc.close(); throw new Error('No pages (images) found in this archive') }
  const comic: LibComic = {
    kind: 'lib', pages, cache, extracted: new Set(), waiters: new Map(), error: null, cancelled: false,
  }
  comics.set(id, comic)
  const listMs = performance.now() - t0 - sniffMs
  void extractAll(id, comic, arc)
  return {
    id, kind, pages, misnamed, comicInfoPath: findComicInfo(all.map(e => e.path)),
    strategy: 'extract-once', fromCache: false, timings: { sniffMs, listMs },
  }
}

function toPages(list: Array<{ path: string, size: number }>): PageRef[] {
  return orderPages(list).map((e, index) => ({ index, path: e.path, size: e.size, type: pageType(e.path)! }))
}

/** One pass in archive order; each page is cached and its waiters woken. */
async function extractAll(id: string, comic: LibComic, arc: MemoryArchive) {
  const t0 = performance.now()
  const heap = () => arc.heapBytes
  const byPath = new Map(comic.pages.map(p => [p.path, p]))
  await comic.cache.begin()
  let lastYield = performance.now()
  try {
    for (const e of arc.entries()) {
      if (comic.cancelled) return
      const page = byPath.get(e.path)
      if (!page) continue
      await comic.cache.put(page.index, e.read(), page.type)
      comic.extracted.add(page.index)
      for (const w of comic.waiters.get(page.index) ?? []) w.resolve()
      comic.waiters.delete(page.index)
      if (performance.now() - lastYield > 30) {
        post({ type: 'progress', id, done: comic.extracted.size, total: comic.pages.length, ms: performance.now() - t0, finished: false, heapBytes: heap() })
        await yieldToMessages()
        lastYield = performance.now()
      }
    }
    await comic.cache.finish({ version: 1, pages: comic.pages.map(({ path, size, type }) => ({ path, size, type })), complete: true })
  } catch (e) {
    comic.error = (e as Error).message
  } finally {
    arc.close() // free the archive's copy in WebAssembly memory
    if (comic.extracted.size < comic.pages.length && !comic.error && !comic.cancelled) {
      comic.error = 'Some pages could not be found in the archive'
    }
    for (const list of comic.waiters.values()) for (const w of list) w.resolve()
    comic.waiters.clear()
    if (!comic.cancelled) {
      post({ type: 'progress', id, done: comic.extracted.size, total: comic.pages.length, ms: performance.now() - t0, finished: true, heapBytes: heap() })
    }
  }
}

async function page(id: string, index: number): Promise<PageResult> {
  const t0 = performance.now()
  const comic = comics.get(id)
  if (!comic) throw new Error('This comic is not open')
  const p = comic.pages[index]
  if (!p) throw new Error(`No page ${index + 1}`)
  if (comic.kind === 'zip') {
    const blob = await comic.zip.read(p.path, p.type)
    return { blob, ms: performance.now() - t0, from: 'zip', waited: false }
  }
  let waited = false
  if (!comic.extracted.has(index)) {
    if (comic.error) throw new Error(comic.error)
    waited = true
    await new Promise<void>((resolve) => {
      const list = comic.waiters.get(index) ?? []
      list.push({ resolve })
      comic.waiters.set(index, list)
    })
    if (!comic.extracted.has(index)) throw new Error(comic.error ?? 'Page could not be extracted')
  }
  const got = await comic.cache.get(index, p.type)
  if (!got) throw new Error('Cached page is missing')
  return { blob: got.blob, ms: performance.now() - t0, from: got.from, waited }
}

async function close(id: string) {
  const comic = comics.get(id)
  comics.delete(id)
  if (!comic) return
  if (comic.kind === 'zip') await comic.zip.close()
  else comic.cancelled = true
}

self.onmessage = async (ev: MessageEvent<Request & { reqId: number }>) => {
  const { reqId, ...req } = ev.data
  try {
    let result: unknown
    switch (req.op) {
      case 'open': result = await open(req.file); break
      case 'page': result = await page(req.id, req.index); break
      case 'close': result = await close(req.id); break
      case 'clearCache': result = await clearPageCache(); break
    }
    post({ type: 'reply', reqId, ok: true, result })
  } catch (e) {
    post({ type: 'reply', reqId, ok: false, error: (e as Error).message ?? String(e) })
  }
}
