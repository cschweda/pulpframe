/// <reference lib="webworker" />
/**
 * The archive worker: every read and decompression happens here, never on the
 * main thread. CBZ pages are read on demand (random access); RAR and 7z pages
 * are listed at once, then extracted in one background pass into the page cache.
 */
import { type ComicFile, MAX_COMICINFO, RangeFile, isRangeFile, reviveFile, toBlob } from '@pulpframe/core'
import { libarchiveWasm, type LibarchiveWasm } from 'libarchive-wasm'
import wasmUrl from 'libarchive-wasm/dist/libarchive.wasm?url'
import { findCollection, pagesInFolder, type CollectionItem } from './collection'
import { MemoryArchive } from './memory-archive'
import { MAX_COMIC_BYTES, MAX_PAGES, listEntries } from './limits'
import { MAX_NESTED_BYTES, clearUnpacked, unpacked, unpackedInfo } from './nested-store'
import { PageCache, cacheKey, clearPageCache, hashKey, evictPageCache, pageCacheEntries } from './page-cache'
import { JPEG_HEAD_BYTES, withIcc } from './jpeg-icc'
import { planPdf } from './pdf-plan'
import { findComicInfo, orderPages, pageType } from './pages'
import type { CacheInfo, InspectResult, PageResult, Request, WorkerMessage } from './protocol'
import { kindFromExtension, sameFamily, sniffFile } from './sniff'
import type { Opened, OpenedComic, PageRef } from './types'
import { ZipArchive } from './zip-archive'

declare const self: DedicatedWorkerGlobalScope

interface Waiter { resolve: () => void }

/** `shared`: a folder of pages inside a collection, read through the collection's own reader. */
interface ZipComic { kind: 'zip', zip: ZipArchive, pages: PageRef[], shared?: boolean }
interface Collection {
  kind: 'collection'
  zip: ZipArchive
  name: string
  /** Name, size and date of the collection, so comics unpacked from it can be reused. */
  key: string
  items: CollectionItem[]
  entries: Array<{ path: string, size: number }>
}
interface PdfComic { kind: 'pdf', file: ComicFile, pages: PageRef[], slices: Map<number, { offset: number, length: number, icc?: Uint8Array }> }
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

const comics = new Map<string, ZipComic | LibComic | PdfComic | Collection>()
/** The page cache's size limit (design.md §14 #4: about 2 GB by default; set from the app's settings). */
let cacheLimit = 2 * 1024 ** 3

async function cacheInfo(): Promise<CacheInfo> {
  const entries = await pageCacheEntries()
  const nested = await unpackedInfo()
  return { bytes: entries.reduce((n, e) => n + e.bytes, 0) + nested.bytes, comics: entries.length + nested.comics, limit: cacheLimit }
}
let lib: Promise<LibarchiveWasm> | null = null
const getLib = () => (lib ??= libarchiveWasm({ locateFile: () => wasmUrl }))

const post = (m: WorkerMessage) => self.postMessage(m)

/** Let queued messages (page requests) run during a long extraction. */
const yieldToMessages = () => new Promise<void>(r => {
  const ch = new MessageChannel()
  ch.port1.onmessage = () => r()
  ch.port2.postMessage(null)
})

async function open(file: ComicFile): Promise<Opened> {
  const t0 = performance.now()
  const kind = await sniffFile(file)
  const sniffMs = performance.now() - t0
  if (!kind) throw new Error(`“${file.name}” isn't a ZIP, RAR, 7z or PDF file`)
  const expected = kindFromExtension(file.name)
  const misnamed = !!expected && !sameFamily(kind, expected)
  const id = crypto.randomUUID()

  if (kind === 'pdf') {
    const plan = await planPdf(file)
    if (!plan.pages.length) throw new Error('This PDF has no pages')
    const slices = new Map<number, { offset: number, length: number, icc?: Uint8Array }>()
    const pages: PageRef[] = plan.pages.map((p) => {
      if (p.kind === 'jpeg') {
        slices.set(p.index, { offset: p.offset!, length: p.length!, icc: p.icc })
        return { index: p.index, path: `page ${p.index + 1}`, size: p.length!, type: 'image/jpeg' }
      }
      return { index: p.index, path: `page ${p.index + 1}`, size: 0, type: 'application/pdf', render: true, reason: p.reason }
    })
    comics.set(id, { kind: 'pdf', file, pages, slices })
    return {
      id, kind, pages, misnamed, comicInfoPath: null, strategy: 'pdf', fromCache: false,
      timings: { sniffMs, listMs: performance.now() - t0 - sniffMs },
    }
  }

  if (kind === 'zip') {
    const zip = new ZipArchive(file)
    const list = await zip.list()
    // A ZIP of comics rather than a comic: list them, open one on request.
    const items = findCollection(list)
    if (items) {
      comics.set(id, { kind: 'collection', zip, name: file.name, key: await cacheKey(file), items, entries: list })
      return { id, kind: 'collection', name: file.name, items, misnamed, timings: { sniffMs, listMs: performance.now() - t0 - sniffMs } }
    }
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
  let all: Array<{ path: string, size: number }>
  let pages: PageRef[]
  try {
    all = listEntries(arc)
    pages = toPages(all)
  } catch (e) {
    arc.close()
    throw e
  }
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

/** Open one comic inside a collection: a comic file (any format, even another collection) or a folder of pages. */
async function openItem(id: string, path: string): Promise<Opened> {
  const t0 = performance.now()
  const col = comics.get(id)
  if (col?.kind !== 'collection') throw new Error('This collection is not open')
  const item = col.items.find(i => i.path === path)
  if (!item) throw new Error(`No "${path}" in this collection`)

  if (item.kind === 'images') {
    const pages = pagesInFolder(col.entries, item.path).map((e, index) => ({ index, path: e.path, size: e.size, type: pageType(e.path)! }))
    const cid = crypto.randomUUID()
    comics.set(cid, { kind: 'zip', zip: col.zip, pages, shared: true })
    const ms = performance.now() - t0
    return {
      id: cid, kind: 'zip', pages, misnamed: false, comicInfoPath: null, strategy: 'random-access', fromCache: false,
      timings: { sniffMs: 0, listMs: ms }, nested: { collection: col.name, path, how: 'images', ms, source: col.zip.file },
    }
  }

  // Stored uncompressed (usual for comics, which don't compress): read in place.
  let blob = await col.zip.slice(path)
  let how: 'slice' | 'unpacked' | 'reused' = 'slice'
  if (!blob) {
    const key = await hashKey(`${col.key}\u0000${path}\u0000${col.zip.mtime(path)}`)
    const r = await unpacked(key, col.zip.size(path), w => col.zip.extract(path, w, MAX_NESTED_BYTES))
    blob = r.blob
    how = r.reused ? 'reused' : 'unpacked'
  }
  const ms = performance.now() - t0
  // A File again (no copy), so the comic opens exactly like one picked from disk.
  const file: ComicFile = isRangeFile(blob)
    ? new RangeFile(blob.url, item.name, blob.size, col.zip.mtime(path), '', blob.start)
    : new File([blob], item.name, { lastModified: col.zip.mtime(path) })
  const opened = await open(file)
  if (opened.kind === 'collection') return opened
  return { ...opened, nested: { collection: col.name, path, how, ms, source: file } }
}

function toPages(list: Array<{ path: string, size: number }>): PageRef[] {
  const pages = orderPages(list)
  if (pages.length > MAX_PAGES) throw new Error(`This archive has ${pages.length} pages; the most PulpFrame opens is ${MAX_PAGES}`)
  return pages.map((e, index) => ({ index, path: e.path, size: e.size, type: pageType(e.path)! }))
}


/** One pass in archive order; each page is cached and its waiters woken. */
async function extractAll(id: string, comic: LibComic, arc: MemoryArchive) {
  const t0 = performance.now()
  const heap = () => arc.heapBytes
  const byPath = new Map(comic.pages.map(p => [p.path, p]))
  await comic.cache.begin()
  let lastYield = performance.now()
  let total = 0
  try {
    for (const e of arc.entries()) {
      if (comic.cancelled) return
      const page = byPath.get(e.path)
      if (!page) continue
      const bytes = e.read()
      total += bytes.length
      if (total > MAX_COMIC_BYTES) throw new Error(`This comic unpacks to over ${MAX_COMIC_BYTES / 1024 ** 3} GB; the archive may be damaged or malicious`)
      await comic.cache.put(page.index, bytes, page.type)
      comic.extracted.add(page.index)
      for (const w of comic.waiters.get(page.index) ?? []) w.resolve()
      comic.waiters.delete(page.index)
      if (performance.now() - lastYield > 30) {
        post({ type: 'progress', id, done: comic.extracted.size, total: comic.pages.length, ms: performance.now() - t0, finished: false, heapBytes: heap(), cacheFallback: comic.cache.fallbackReason })
        await yieldToMessages()
        lastYield = performance.now()
      }
    }
    await comic.cache.finish({ version: 1, pages: comic.pages.map(({ path, size, type }) => ({ path, size, type })), complete: true })
    await evictPageCache(cacheLimit, comic.cache.key).catch(() => {})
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
      post({ type: 'progress', id, done: comic.extracted.size, total: comic.pages.length, ms: performance.now() - t0, finished: true, heapBytes: heap(), cacheFallback: comic.cache.fallbackReason })
    }
  }
}

async function page(id: string, index: number): Promise<PageResult> {
  const t0 = performance.now()
  const comic = comics.get(id)
  if (!comic) throw new Error('This comic is not open')
  if (comic.kind === 'collection') throw new Error('A collection has no pages; open one of its comics')
  const p = comic.pages[index]
  if (!p) throw new Error(`No page ${index + 1}`)
  if (comic.kind === 'pdf') {
    const slice = comic.slices.get(index)
    if (!slice) throw new Error(`Page ${index + 1} needs rendering`)
    // The JPEG's own bytes, straight from the file: nothing decoded or copied.
    const end = slice.offset + slice.length
    // A desktop file (RangeFile) is read now; a File slice stays lazy.
    let blob = await toBlob(comic.file.slice(slice.offset, end, 'image/jpeg'), 'image/jpeg')
    if (slice.icc) {
      // Its profile is in the PDF: add it in front, keeping the image data as a file slice.
      const head = new Uint8Array(await comic.file.slice(slice.offset, Math.min(end, slice.offset + JPEG_HEAD_BYTES)).arrayBuffer())
      const fixed = withIcc(head, slice.icc)
      if (!fixed) throw new Error(`Page ${index + 1}: could not read the JPEG header`)
      blob = new Blob([...fixed.parts as Uint8Array<ArrayBuffer>[], await toBlob(comic.file.slice(slice.offset + fixed.restFrom, end))], { type: 'image/jpeg' })
    }
    return { blob, ms: performance.now() - t0, from: 'pdf-jpeg', waited: false }
  }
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

/** A JPEG thumbnail of one page image, `width` pixels wide (canvas only for thumbnails, design.md §8). */
async function thumbnail(page: Blob, width: number): Promise<Blob | null> {
  try {
    const bmp = await createImageBitmap(page)
    const w = Math.min(width, bmp.width)
    const h = Math.max(1, Math.round(bmp.height * w / bmp.width))
    bmp.close()
    const small = await createImageBitmap(page, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' })
    const canvas = new OffscreenCanvas(w, h)
    canvas.getContext('2d')!.drawImage(small, 0, 0)
    small.close()
    return await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 })
  } catch {
    return null // an image format this browser can't decode (JPEG XL in Chrome): no cover
  }
}

/** For a library scan: page names, ComicInfo.xml and a cover, with nothing opened for reading or cached. */
async function inspect(input: ComicFile | ComicFile[], thumbWidth: number): Promise<InspectResult> {
  const t0 = performance.now()
  const done = async (kind: InspectResult['kind'], pageNames: string[], comicInfo: string | null, first: Blob | null): Promise<InspectResult> => {
    if (pageNames.length > MAX_PAGES) throw new Error(`This comic has ${pageNames.length} pages; the most PulpFrame opens is ${MAX_PAGES}`)
    return { kind, pageNames, comicInfo, cover: first ? await thumbnail(first, thumbWidth) : null, ms: performance.now() - t0 }
  }

  if (Array.isArray(input)) {
    // A folder of page images.
    const pages = orderPages(input.map(f => ({ path: f.name, file: f })))
    const info = input.find(f => f.name.toLowerCase() === 'comicinfo.xml')
    return done('images', pages.map(p => p.path), info && info.size <= MAX_COMICINFO ? await info.text() : null, pages[0] ? await toBlob(pages[0].file) : null)
  }
  const file = input
  const kind = await sniffFile(file)
  if (!kind) throw new Error(`“${file.name}” isn't a ZIP, RAR, 7z or PDF file`)
  if (kind === 'pdf') {
    const plan = await planPdf(file)
    if (!plan.pages.length) throw new Error('This PDF has no pages')
    const p0 = plan.pages[0]!
    const first = p0.kind === 'jpeg' ? await toBlob(file.slice(p0.offset!, p0.offset! + p0.length!, 'image/jpeg'), 'image/jpeg') : null
    return done('pdf', plan.pages.map(p => `page ${p.index + 1}`), null, first)
  }
  if (kind === 'zip') {
    const zip = new ZipArchive(file)
    try {
      const list = await zip.list()
      if (findCollection(list)) return done('collection', [], null, null)
      const pages = orderPages(list)
      if (!pages.length) throw new Error('No pages (images) found in this archive')
      const infoPath = findComicInfo(list.map(e => e.path))
      // A ComicInfo.xml too big to be real is left out, not read (red/blue audit, D4 and A2).
      const infoOk = infoPath && (list.find(e => e.path === infoPath)?.size ?? 0) <= MAX_COMICINFO
      const comicInfo = infoOk ? await (await zip.read(infoPath, 'text/xml')).text() : null
      return await done('zip', pages.map(p => p.path), comicInfo, await zip.read(pages[0]!.path, pageType(pages[0]!.path)!))
    } finally {
      await zip.close()
    }
  }
  // RAR / 7z: list, then read just ComicInfo.xml and the first page.
  const arc = new MemoryArchive(await getLib(), new Uint8Array(await file.arrayBuffer()))
  try {
    const all = listEntries(arc)
    const pages = orderPages(all)
    if (!pages.length) throw new Error('No pages (images) found in this archive')
    const infoPath = findComicInfo(all.map(e => e.path))
    const firstPath = pages[0]!.path
    let comicInfo: string | null = null
    let first: Blob | null = null
    for (const e of arc.entries()) {
      if (e.path === infoPath) {
        try { comicInfo = new TextDecoder().decode(e.read(MAX_COMICINFO)) } catch { comicInfo = '' }
      }
      else if (e.path === firstPath) first = new Blob([e.read() as Uint8Array<ArrayBuffer>], { type: pageType(firstPath)! })
      if (first && (comicInfo !== null || !infoPath)) break
    }
    return await done(kind === '7z' ? '7z' : 'rar', pages.map(p => p.path), comicInfo, first)
  } finally {
    arc.close()
  }
}

async function close(id: string) {
  const comic = comics.get(id)
  comics.delete(id)
  if (!comic) return
  if (comic.kind === 'collection' || (comic.kind === 'zip' && !comic.shared)) await comic.zip.close()
  else if (comic.kind === 'lib') comic.cancelled = true
}

self.onmessage = async (ev: MessageEvent<Request & { reqId: number }>) => {
  const { reqId, ...req } = ev.data
  // A desktop file arrives as plain data: make it a RangeFile again.
  if (req.op === 'open') req.file = reviveFile(req.file)
  if (req.op === 'inspect') req.file = Array.isArray(req.file) ? req.file.map(f => reviveFile(f)) : reviveFile(req.file)
  try {
    let result: unknown
    switch (req.op) {
      case 'open': result = await open(req.file); break
      case 'openItem': result = await openItem(req.id, req.path); break
      case 'page': result = await page(req.id, req.index); break
      case 'close': result = await close(req.id); break
      case 'clearCache': result = await Promise.all([clearPageCache(), clearUnpacked()]); break
      case 'inspect': result = await inspect(req.file, req.thumbWidth); break
      case 'cacheInfo': result = await cacheInfo(); break
      case 'setCacheLimit':
        // A sane number of bytes, whatever was asked (red/blue audit, D6).
        cacheLimit = Number.isFinite(req.bytes) ? Math.min(Math.max(0, req.bytes), 64 * 1024 ** 3) : 2 * 1024 ** 3
        await evictPageCache(cacheLimit, [...comics.values()].find(c => c.kind === 'lib')?.cache.key).catch(() => {})
        result = await cacheInfo()
        break
    }
    post({ type: 'reply', reqId, ok: true, result })
  } catch (e) {
    post({ type: 'reply', reqId, ok: false, error: (e as Error).message ?? String(e) })
  }
}
