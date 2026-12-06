/**
 * The queue every Store shares (OpfsStore on the web, TauriStore on the
 * desktop): calls run one at a time, in order, so a transaction's statements
 * never interleave with anyone else's. Subclasses only send one request.
 */
import type { Store } from './store'
import type { DbRequest, OpenInfo } from './opfs-worker'

export abstract class QueuedStore implements Store {
  /** Tail of the queue: every public call waits for the one before it. */
  private queue: Promise<unknown> = Promise.resolve()

  /** Send one request to the database. */
  protected abstract call<T>(req: DbRequest): Promise<T>

  /** Run `fn` after everything already queued. */
  protected enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn)
    this.queue = run.catch(() => {})
    return run
  }

  /** The Store a transaction uses: straight to the database, since the transaction holds the queue. */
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
      return this.call<OpenInfo>({ op: 'import', bytes })
    })
  }

  /** Close the database. */
  abstract close(): Promise<void>
}
