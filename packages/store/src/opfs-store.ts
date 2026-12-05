/**
 * OpfsStore: the web Store (design.md §11). The database lives in a worker
 * (opfs-worker.ts); this is the main-thread side. Calls are queued so a
 * transaction's statements never interleave with anyone else's.
 */
import type { Store } from './store'
import type { DbRequest, OpenInfo } from './opfs-worker'

type Reply = { reqId: number, ok: true, result: unknown } | { reqId: number, ok: false, error: string }

export class OpfsStore implements Store {
  private worker: Worker
  private nextId = 1
  private pending = new Map<number, { resolve: (v: unknown) => void, reject: (e: Error) => void }>()
  /** Tail of the queue: every public call waits for the one before it. */
  private queue: Promise<unknown> = Promise.resolve()

  private constructor() {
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

  private call<T>(req: DbRequest, transfer: Transferable[] = []): Promise<T> {
    const reqId = this.nextId++
    return new Promise<T>((resolve, reject) => {
      this.pending.set(reqId, { resolve: resolve as (v: unknown) => void, reject })
      this.worker.postMessage({ ...req, reqId }, transfer)
    })
  }

  /** Run `fn` after everything already queued. */
  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn)
    this.queue = run.catch(() => {})
    return run
  }

  /** The Store a transaction uses: straight to the worker, since the transaction holds the queue. */
  private direct(): Store {
    return {
      exec: (sql, params) => this.call({ op: 'exec', sql, params }),
      execMany: (sql, rows) => this.call({ op: 'execMany', sql, rows }),
      query: (sql, params) => this.call({ op: 'query', sql, params }),
      transaction: () => Promise.reject(new Error('Transactions can\'t be nested')),
      exportBackup: () => Promise.reject(new Error('Export outside the transaction')),
    }
  }

  exec(sql: string, params?: unknown[]): Promise<void> {
    return this.enqueue(() => this.call({ op: 'exec', sql, params }))
  }

  execMany(sql: string, rows: unknown[][]): Promise<void> {
    return this.enqueue(() => this.call({ op: 'execMany', sql, rows }))
  }

  query<T>(sql: string, params?: unknown[]): Promise<T[]> {
    return this.enqueue(() => this.call<T[]>({ op: 'query', sql, params }))
  }

  transaction<T>(fn: (tx: Store) => Promise<T>): Promise<T> {
    return this.enqueue(async () => {
      await this.call({ op: 'exec', sql: 'BEGIN IMMEDIATE' })
      try {
        const result = await fn(this.direct())
        await this.call({ op: 'exec', sql: 'COMMIT' })
        return result
      } catch (e) {
        await this.call({ op: 'exec', sql: 'ROLLBACK' }).catch(() => {})
        throw e
      }
    })
  }

  exportBackup(): Promise<Blob> {
    return this.enqueue(async () => {
      const bytes = await this.call<Uint8Array>({ op: 'export' })
      return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/vnd.sqlite3' })
    })
  }

  /** Replace the whole database with a backup (from exportBackup). */
  importBackup(file: Blob): Promise<OpenInfo> {
    return this.enqueue(async () => {
      const bytes = new Uint8Array(await file.arrayBuffer())
      return this.call<OpenInfo>({ op: 'import', bytes }, [bytes.buffer])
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
