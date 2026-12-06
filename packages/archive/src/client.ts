/**
 * Main-thread handle on the archive worker. The only part of
 * @pulpframe/archive the UI imports; nothing here decompresses anything.
 */
import { PdfRenderer, type RenderResult } from './pdf-render'
import type { CacheInfo, InspectResult, PageResult, Request, Responses, WorkerMessage } from './protocol'
import type { ExtractProgress, Opened } from './types'
import type { ComicFile } from '@pulpframe/core'

export type { CacheInfo, InspectResult, PageResult } from './protocol'
export type { RenderResult } from './pdf-render'

export interface ComicReaderOptions {
  /** Where the app serves pdf.js's wasm/, cmaps/ and standard_fonts/ folders. */
  pdfAssetsBase?: string
  /**
   * Paint PDF pages in pdf.js's renderer worker (the default, except in WebKit).
   * false paints on the main thread.
   */
  pdfWorkerRendering?: boolean
  /** How long a library scan may spend on one file before the worker is restarted (ms). */
  inspectTimeout?: number
  /** For tests: make the worker. */
  createWorker?: () => Worker
}

/** A 64 x 64 lossless JPEG XL image (fixtures/color/pages/11 JPEG XL.jxl). */
const JXL_PROBE = '/wpPQCQIAAEAdABLGIsVAJSIMcaNuwcQAcj5SUAE6c/ZPWh8aR4HHA=='
let jxlSupport: Promise<boolean> | null = null

/**
 * Whether this browser can show JPEG XL pages. Pages that it can't get a
 * notice instead of a blank (design.md §8). Decodes a tiny image once.
 */
export function canShowJpegXl(): Promise<boolean> {
  jxlSupport ??= (async () => {
    try {
      const bytes = Uint8Array.from(atob(JXL_PROBE), c => c.charCodeAt(0))
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jxl' }))
      const ok = bmp.width === 64
      bmp.close()
      return ok
    } catch {
      return false
    }
  })()
  return jxlSupport
}

/**
 * Safari and the desktop app on macOS and Linux (WebKit). There pdf.js's
 * renderer worker draws one page, then hangs the page on the next ones (seen
 * in Playwright's WebKit and in the macOS 27 webview, pdf.js 6.5), so PDF pages are painted on the main
 * thread instead: slower for big pages, but they appear.
 */
export function isWebKit(ua = globalThis.navigator?.userAgent ?? ''): boolean {
  return /AppleWebKit/.test(ua) && !/Chrome|Chromium|Edg\//.test(ua)
}

export class ComicReader {
  private worker: Worker
  private nextId = 1
  private pending = new Map<number, { resolve: (v: unknown) => void, reject: (e: Error) => void }>()
  private listeners = new Set<(p: ExtractProgress) => void>()
  private files = new Map<string, Blob | ComicFile>()
  private pdfs = new Map<string, PdfRenderer>()
  private pdfAssetsBase: string
  private pdfWorkerRendering: boolean
  private inspectTimeout: number
  private createWorker: () => Worker
  private cacheLimit: number | null = null

  constructor(options: ComicReaderOptions = {}) {
    this.pdfAssetsBase = options.pdfAssetsBase ?? '/pdfjs/'
    this.pdfWorkerRendering = options.pdfWorkerRendering ?? !isWebKit()
    this.inspectTimeout = options.inspectTimeout ?? 120_000
    this.createWorker = options.createWorker ?? (() => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'archive' }))
    this.worker = this.start()
  }

  private start(): Worker {
    const w = this.createWorker()
    w.onmessage = (ev: MessageEvent<WorkerMessage>) => {
      const m = ev.data
      if (m.type === 'progress') { for (const l of this.listeners) l(m); return }
      const p = this.pending.get(m.reqId)
      if (!p) return
      this.pending.delete(m.reqId)
      if (m.ok) p.resolve(m.result)
      else p.reject(new Error(m.error))
    }
    // A worker that dies (out of memory on a hostile file, say) would leave every request
    // waiting for ever, and the library's scan stuck: fail them, and start afresh (red/blue audit, A9).
    w.onerror = (e) => { e.preventDefault?.(); this.restart(new Error('The archive reader stopped (the file may be damaged or too big); it has been restarted')) }
    w.onmessageerror = () => this.restart(new Error('The archive reader sent something it couldn’t read; it has been restarted'))
    return w
  }

  /** Throw away the worker, fail everything it was doing, and start a new one. Open comics must be opened again. */
  private restart(error: Error) {
    this.worker.terminate()
    const waiting = [...this.pending.values()]
    this.pending.clear()
    this.files.clear()
    this.worker = this.start()
    if (this.cacheLimit !== null) void this.setCacheLimit(this.cacheLimit).catch(() => {})
    for (const p of waiting) p.reject(error)
  }

  private call<K extends Request['op']>(req: Extract<Request, { op: K }>, timeout = 0): Promise<Responses[K]> {
    const reqId = this.nextId++
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const done = <T>(f: (v: T) => void) => (v: T) => { clearTimeout(timer); f(v) }
      this.pending.set(reqId, { resolve: done(resolve as (v: unknown) => void), reject: done(reject) })
      if (timeout) {
        // A file that keeps the worker busy this long is skipped: the worker is restarted (red/blue audit, A7).
        timer = setTimeout(() => {
          if (this.pending.has(reqId)) this.restart(new Error(`Reading this file took over ${Math.round(timeout / 1000)} s, so it was skipped`))
        }, timeout)
      }
      this.worker.postMessage({ ...req, reqId })
    })
  }

  /** Open a comic, or a collection (a ZIP of comics) to browse with `openItem`. */
  async open(file: ComicFile): Promise<Opened> {
    // Generous: listing a big solid 7z means unpacking all of it. Past this, the worker is restarted (red/blue audit, P3).
    const c = await this.call({ op: 'open', file }, 5 * 60_000)
    if (c.kind !== 'collection') this.files.set(c.id, file)
    return c
  }

  /** Open a comic inside an open collection (it may be another collection). */
  async openItem(collectionId: string, path: string): Promise<Opened> {
    const c = await this.call({ op: 'openItem', id: collectionId, path })
    if (c.kind !== 'collection' && c.nested) this.files.set(c.id, c.nested.source)
    return c
  }

  page(id: string, index: number): Promise<PageResult> { return this.call({ op: 'page', id, index }) }

  /** For a library scan: page names, ComicInfo.xml and a cover thumbnail, caching nothing. A folder of images is passed as its files. */
  inspect(file: ComicFile | ComicFile[], thumbWidth = 320): Promise<InspectResult> { return this.call({ op: 'inspect', file, thumbWidth }, this.inspectTimeout) }

  /** Draw a PDF page marked `render` into a fresh canvas (see PdfRenderer.render). */
  renderPdfPage(id: string, index: number, canvas: HTMLCanvasElement, cssWidth: number): Promise<RenderResult> {
    let r = this.pdfs.get(id)
    if (!r) {
      const file = this.files.get(id)
      if (!file) throw new Error('This comic is not open')
      r = new PdfRenderer(file, this.pdfAssetsBase, this.pdfWorkerRendering)
      this.pdfs.set(id, r)
    }
    return r.render(index, canvas, cssWidth)
  }

  async close(id: string): Promise<void> {
    this.files.delete(id)
    const r = this.pdfs.get(id)
    this.pdfs.delete(id)
    await r?.destroy()
    return this.call({ op: 'close', id })
  }
  clearCache(): Promise<void> { return this.call({ op: 'clearCache' }) }
  /** How much the extracted-page cache holds, and its limit. */
  cacheInfo(): Promise<CacheInfo> { return this.call({ op: 'cacheInfo' }) }
  /** Set the cache's size limit; the comics read longest ago are removed to fit. */
  setCacheLimit(bytes: number): Promise<CacheInfo> {
    this.cacheLimit = bytes
    return this.call({ op: 'setCacheLimit', bytes })
  }

  onProgress(fn: (p: ExtractProgress) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  terminate() {
    for (const r of this.pdfs.values()) void r.destroy()
    this.pdfs.clear()
    this.worker.terminate()
  }
}
