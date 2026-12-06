/**
 * TauriStore: the desktop Store (design.md §11, Phase 4). Native SQLite in
 * the app's data folder, run by the app's Rust side (apps/desktop db.rs).
 * Same SQL and the same migrations as OpfsStore: MIGRATIONS is sent to Rust,
 * which applies it with migrate()'s rules. Backups are the same SQLite file,
 * so they move between the web app and the desktop app.
 *
 * Over Tauri's IPC, values are JSON: bytes (BLOB columns) travel as
 * `{ "$bytes": "<base64>" }` both ways.
 */
import { MIGRATIONS, type Migration } from './migrations'
import type { DbRequest, OpenInfo } from './opfs-worker'
import { QueuedStore } from './queued-store'

/** Tauri's `invoke`. Bytes as the argument are sent as the raw request body. */
export type Invoke = <T>(cmd: string, args?: Record<string, unknown> | Uint8Array) => Promise<T>

const toBase64 = (b: Uint8Array): string => {
  const native = (b as Uint8Array & { toBase64?: () => string }).toBase64
  if (native) return native.call(b)
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}

const fromBase64 = (s: string): Uint8Array => {
  const native = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array }).fromBase64
  if (native) return native(s)
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** A parameter as JSON: bytes become `{ $bytes }`, bigints numbers. */
export function encodeParam(v: unknown): unknown {
  if (v instanceof Uint8Array) return { $bytes: toBase64(v) }
  if (v instanceof ArrayBuffer) return { $bytes: toBase64(new Uint8Array(v)) }
  if (typeof v === 'bigint') return Number(v)
  if (v === undefined) return null
  return v
}

/** A row from JSON: `{ $bytes }` back to a Uint8Array, as SQLite-WASM returns BLOBs. */
export function decodeRow(row: Record<string, unknown>): Record<string, unknown> {
  for (const k in row) {
    const v = row[k]
    if (v && typeof v === 'object' && typeof (v as { $bytes?: unknown }).$bytes === 'string') row[k] = fromBase64((v as { $bytes: string }).$bytes)
  }
  return row
}

export class TauriStore extends QueuedStore {
  private constructor(private readonly invoke: Invoke) {
    super()
  }

  /** Open the database and bring the schema up to date. */
  static async open(invoke: Invoke, migrations: Migration[] = MIGRATIONS): Promise<{ store: TauriStore, info: OpenInfo }> {
    const store = new TauriStore(invoke)
    const info = await invoke<OpenInfo>('db_open', { migrations })
    return { store, info }
  }

  protected async call<T>(req: DbRequest): Promise<T> {
    try {
      switch (req.op) {
        case 'exec': return await this.invoke<T>('db_exec', { sql: req.sql, params: (req.params ?? []).map(encodeParam) })
        case 'execMany': return await this.invoke<T>('db_exec_many', { sql: req.sql, rows: req.rows.map(r => r.map(encodeParam)) })
        case 'query': return (await this.invoke<Record<string, unknown>[]>('db_query', { sql: req.sql, params: (req.params ?? []).map(encodeParam) })).map(decodeRow) as T
        case 'export': return new Uint8Array(await this.invoke<ArrayBuffer>('db_export')) as T
        case 'import': return await this.invoke<T>('db_import', req.bytes)
        case 'open': return await this.invoke<T>('db_open', { migrations: MIGRATIONS })
        case 'close': return undefined as T
      }
    } catch (e) {
      // Tauri rejects with the Rust error's string.
      throw e instanceof Error ? e : new Error(String(e))
    }
  }

  async close(): Promise<void> {}
}
