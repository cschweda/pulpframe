import type { ArchiveKind } from './sniff'

export interface PageRef {
  /** Position in reading order, from 0. */
  index: number
  /** Path inside the archive. */
  path: string
  /** Uncompressed bytes, when the archive says. */
  size: number
  type: string
  /** PDF pages that aren't a single JPEG: draw with pdf.js (ComicReader.renderPdfPage). */
  render?: boolean
  /** Why a PDF page needs rendering. */
  reason?: string
}

export interface OpenedComic {
  id: string
  kind: ArchiveKind
  pages: PageRef[]
  comicInfoPath: string | null
  /** True when the extension promised a different format (e.g. a ZIP named .cbr). */
  misnamed: boolean
  /** Where pages come from: random access into the file, or extracted once to the cache. */
  strategy: 'random-access' | 'extract-once' | 'pdf'
  fromCache: boolean
  timings: { sniffMs: number, listMs: number }
}

export interface ExtractProgress {
  id: string
  done: number
  total: number
  ms: number
  finished: boolean
  /** Size of the WebAssembly heap. It grows to fit the largest archive opened and never shrinks. */
  heapBytes: number
  /** Why pages are being kept in memory instead of the on-disk cache, if they are. */
  cacheFallback: string | null
}
