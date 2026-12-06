/**
 * OpfsStore: the web Store (design.md §11). The database lives in a worker
 * (opfs-worker.ts); this is the main-thread side. The queue is QueuedStore's.
 */
import type { DbRequest, OpenInfo } from './opfs-worker'
import { QueuedStore } from './queued-store'

type Reply = { reqId: number, ok: true, result: unknown } | { reqId: number, ok: false, error: string }

export class OpfsStore extends QueuedStore {
  private worker: Worker
  private nextId = 1
  private pending = new Map<number, { resolve: (v: unknown) => void, reject: (e: Error) => void }>()

  private constructor() {
    super()
    this.worker = new Worker(new URL('./opfs-worker.ts', import.meta.url), { type: 'module', name: 'database' })
    this.worker.onmessage = (ev: MessageEvent<Reply>) => {
      const m = ev.data
      const p = this.pending.get(m.reqId)
      if (!p) return
      this.pending.delete(m.reqId)
      if (m.ok) p.resolve(m.result)
      else p.reject(new Error(m.error))
    }
  }

  /** Start the database worker and bring the schema up to date. Only in the tab that owns the database (TabLock). */
  static async open(): Promise<{ store: OpfsStore, info: OpenInfo }> {
    const store = new OpfsStore()
    try {
      const info = await store.call<OpenInfo>({ op: 'open' })
      return { store, info }
    } catch (e) {
      store.worker.terminate()
      throw e
    }
  }

  protected call<T>(req: DbRequest): Promise<T> {
    const reqId = this.nextId++
    // The backup's bytes move to the worker rather than being copied.
    const transfer = req.op === 'import' ? [req.bytes.buffer as ArrayBuffer] : []
    return new Promise<T>((resolve, reject) => {
      this.pending.set(reqId, { resolve: resolve as (v: unknown) => void, reject })
      this.worker.postMessage({ ...req, reqId }, transfer)
    })
  }

  /** Close the database and release its files (so another tab can take over), then stop the worker. */
  async close(): Promise<void> {
    await this.enqueue(() => this.call({ op: 'close' })).catch(() => {})
    this.worker.terminate()
    for (const p of this.pending.values()) p.reject(new Error('The database was closed'))
    this.pending.clear()
  }
}
