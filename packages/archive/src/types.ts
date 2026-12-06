import type { RangeFile } from '@pulpframe/core'
import type { CollectionItem } from './collection'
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
  /** Set when the comic came from inside a collection ZIP. */
  nested?: {
    /** The collection and the path inside it. */
    collection: string
    path: string
    /** slice: stored uncompressed, read in place. unpacked: unpacked to disk now. reused: unpacked earlier. images: a folder of pages. */
    how: 'slice' | 'unpacked' | 'reused' | 'images'
    ms: number
    /** The comic's bytes, so the page can hand them to pdf.js. */
    source: Blob | RangeFile
  }
}

/** A ZIP of comics: browse its items and open one with ComicReader.openItem. */
export interface OpenedCollection {
  id: string
  kind: 'collection'
  name: string
  items: CollectionItem[]
  misnamed: boolean
  timings: { sniffMs: number, listMs: number }
}

export type Opened = OpenedComic | OpenedCollection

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
