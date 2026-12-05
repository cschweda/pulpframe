/**
 * Main-thread handle on the archive worker. The only part of
 * @pulpframe/archive the UI imports; nothing here decompresses anything.
 */
import type { PageResult, Request, Responses, WorkerMessage } from './protocol'
import type { ExtractProgress, OpenedComic } from './types'

export type { PageResult } from './protocol'

export class ComicReader {
  private worker: Worker
  private nextId = 1
  private pending = new Map<number, { resolve: (v: unknown) => void, reject: (e: Error) => void }>()
  private listeners = new Set<(p: ExtractProgress) => void>()

  constructor() {
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'archive' })
    this.worker.onmessage = (ev: MessageEvent<WorkerMessage>) => {
      const m = ev.data
      if (m.type === 'progress') { for (const l of this.listeners) l(m); return }
      const p = this.pending.get(m.reqId)
      if (!p) return
      this.pending.delete(m.reqId)
      if (m.ok) p.resolve(m.result)
      else p.reject(new Error(m.error))
    }
  }

  private call<K extends Request['op']>(req: Extract<Request, { op: K }>): Promise<Responses[K]> {
    const reqId = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(reqId, { resolve: resolve as (v: unknown) => void, reject })
      this.worker.postMessage({ ...req, reqId })
    })
  }

  open(file: File): Promise<OpenedComic> { return this.call({ op: 'open', file }) }
  page(id: string, index: number): Promise<PageResult> { return this.call({ op: 'page', id, index }) }
  close(id: string): Promise<void> { return this.call({ op: 'close', id }) }
  clearCache(): Promise<void> { return this.call({ op: 'clearCache' }) }

  onProgress(fn: (p: ExtractProgress) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  terminate() { this.worker.terminate() }
}
