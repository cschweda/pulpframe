import type { ExtractProgress, Opened } from './types'

export type Request =
  | { op: 'open', file: File }
  | { op: 'openItem', id: string, path: string }
  | { op: 'page', id: string, index: number }
  | { op: 'close', id: string }
  | { op: 'clearCache' }

export interface PageResult {
  blob: Blob
  ms: number
  from: 'zip' | 'cache' | 'memory' | 'pdf-jpeg'
  /** Waited for the background extraction to reach this page. */
  waited: boolean
}

export type Responses = {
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
