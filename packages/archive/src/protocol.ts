import type { ComicFile } from '@pulpframe/core'
import type { ExtractProgress, Opened } from './types'

export type Request =
  | { op: 'open', file: ComicFile }
  | { op: 'openItem', id: string, path: string }
  | { op: 'page', id: string, index: number }
  | { op: 'close', id: string }
  | { op: 'clearCache' }
  | { op: 'inspect', file: ComicFile | ComicFile[], thumbWidth: number }
  | { op: 'cacheInfo' }
  | { op: 'setCacheLimit', bytes: number }

export interface PageResult {
  blob: Blob
  ms: number
  from: 'zip' | 'cache' | 'memory' | 'pdf-jpeg'
  /** Waited for the background extraction to reach this page. */
  waited: boolean
}

/**
 * What a library scan needs from a comic, without opening it for reading
 * (nothing is cached): page names, ComicInfo.xml and a cover thumbnail.
 */
export interface InspectResult {
  kind: 'zip' | 'rar' | '7z' | 'pdf' | 'images' | 'collection'
  /** Page paths in reading order (natural sort). */
  pageNames: string[]
  comicInfo: string | null
  /** JPEG thumbnail of the first page; null when it couldn't be made (a drawn PDF page). */
  cover: Blob | null
  ms: number
}

export interface CacheInfo { bytes: number, comics: number, limit: number }

export type Responses = {
  inspect: InspectResult
  cacheInfo: CacheInfo
  setCacheLimit: CacheInfo
  open: Opened
  openItem: Opened
  page: PageResult
  close: void
  clearCache: void
}

export type WorkerMessage =
  | { type: 'reply', reqId: number, ok: true, result: unknown }
  | { type: 'reply', reqId: number, ok: false, error: string }
  | ({ type: 'progress' } & ExtractProgress)
