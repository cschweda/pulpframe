/**
 * Fallback for PDF pages that aren't a single JPEG: pdf.js 6. Parsing runs in
 * pdf.js's worker and painting in its renderer worker (OffscreenCanvas), so
 * the main thread only coordinates. The file is read lazily in ranges through
 * File.slice, never loaded whole.
 *
 * pdf.js needs its wasm decoders (JPEG 2000, JBIG2), CMaps and standard fonts
 * served as static files; `assetsBase` is where the app serves them.
 */
import type { RangeFile } from '@pulpframe/core'
import { GlobalWorkerOptions, PDFDataRangeTransport, getDocument, type PDFDocumentProxy } from 'pdfjs-dist'
import rendererSrc from 'pdfjs-dist/build/pdf.renderer.min.mjs?url'
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = workerSrc
GlobalWorkerOptions.rendererSrc = rendererSrc

class FileRangeTransport extends PDFDataRangeTransport {
  constructor(private file: Blob | RangeFile) {
    super(file.size, new Uint8Array(0))
  }

  override requestDataRange(begin: number, end: number) {
    void this.file.slice(begin, end).arrayBuffer().then(b => this.onDataRange(begin, new Uint8Array(b)))
  }
}

export interface RenderResult {
  ms: number
  width: number
  height: number
}

/** The most pixels one PDF page is drawn at (pdf.js's viewer uses the same). */
const MAX_CANVAS_PIXELS = 16_777_216
const RENDER_TIMEOUT_MS = 30_000

export class PdfRenderer {
  private doc: Promise<PDFDocumentProxy>
  private task: ReturnType<typeof getDocument>

  constructor(file: Blob | RangeFile, assetsBase: string, workerRendering = true) {
    this.task = getDocument({
      disableWorkerRendering: !workerRendering,
      range: new FileRangeTransport(file),
      disableAutoFetch: true,
      disableStream: true,
      cMapUrl: `${assetsBase}cmaps/`,
      standardFontDataUrl: `${assetsBase}standard_fonts/`,
      wasmUrl: `${assetsBase}wasm/`,
      // Limits on what a hostile PDF can make pdf.js allocate (red/blue audit, P5).
      maxImageSize: 100_000_000,
      canvasMaxAreaInBytes: MAX_CANVAS_PIXELS * 4,
    })
    this.doc = this.task.promise
  }

  /**
   * Draw page `index` (from 0) into a fresh canvas, `cssWidth` CSS pixels wide
   * at the screen's pixel density. The canvas can only be drawn once (it is
   * handed to the renderer worker); use a new one for each render.
   */
  async render(index: number, canvas: HTMLCanvasElement, cssWidth: number): Promise<RenderResult> {
    const t0 = performance.now()
    const doc = await this.doc
    const page = await doc.getPage(index + 1)
    const base = page.getViewport({ scale: 1 })
    let scale = (cssWidth * (globalThis.devicePixelRatio || 1)) / base.width
    // A canvas the size of the page as drawn, but never over MAX_CANVAS_PIXELS: a page
    // 1 pt wide would otherwise ask for a canvas no browser can make (red/blue audit, P5).
    scale = Math.min(scale, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, base.width * base.height)))
    const viewport = page.getViewport({ scale })
    canvas.width = Math.max(1, Math.floor(viewport.width))
    canvas.height = Math.max(1, Math.floor(viewport.height))
    const task = page.render({ canvas, viewport })
    // A page that takes this long (millions of drawing operations) is given up on.
    const timer = setTimeout(() => task.cancel(), RENDER_TIMEOUT_MS)
    try {
      await task.promise
    } finally {
      clearTimeout(timer)
      page.cleanup()
    }
    return { ms: performance.now() - t0, width: canvas.width, height: canvas.height }
  }

  async destroy() {
    await this.task.destroy()
  }
}
