import { describe, expect, it } from 'vitest'
import { MIGRATIONS } from './migrations'
import { TauriStore, decodeRow, encodeParam } from './tauri-store'

function fake(replies: Record<string, unknown> = {}) {
  const calls: Array<[string, unknown]> = []
  const invoke = async <T>(cmd: string, args?: unknown): Promise<T> => {
    calls.push([cmd, args])
    if (cmd === 'db_exec' && (args as { sql: string }).sql === 'FAIL') throw 'no such table: nope'
    return (replies[cmd] ?? null) as T
  }
  return { calls, invoke }
}

describe('TauriStore', () => {
  it('sends the shared migrations when it opens', async () => {
    const f = fake({ db_open: { schemaVersion: MIGRATIONS.at(-1)!.version } })
    const { info } = await TauriStore.open(f.invoke)
    expect(f.calls[0]).toEqual(['db_open', { migrations: MIGRATIONS }])
    expect(info.schemaVersion).toBe(MIGRATIONS.at(-1)!.version)
  })

  it('carries bytes as base64 both ways', async () => {
    expect(encodeParam(new Uint8Array([1, 2, 255]))).toEqual({ $bytes: 'AQL/' })
    expect(encodeParam(undefined)).toBeNull()
    expect(encodeParam(5n)).toBe(5)
    const row = decodeRow({ a: { $bytes: 'AQL/' }, b: 'x', c: null })
    expect(row.a).toEqual(new Uint8Array([1, 2, 255]))
    expect(row.b).toBe('x')
    const f = fake({ db_query: [{ cover_thumb: { $bytes: 'AQL/' } }] })
    const { store } = await TauriStore.open(f.invoke)
    const rows = await store.query<{ cover_thumb: Uint8Array }>('SELECT cover_thumb FROM issue WHERE id = ?', [1])
    expect(rows[0]!.cover_thumb).toEqual(new Uint8Array([1, 2, 255]))
    await store.execMany('INSERT INTO t VALUES (?)', [[new Uint8Array([0])]])
    expect(f.calls.at(-1)).toEqual(['db_exec_many', { sql: 'INSERT INTO t VALUES (?)', rows: [[{ $bytes: 'AA==' }]] }])
  })

  it('runs a transaction as one block, and rolls back when it throws', async () => {
    const f = fake()
    const { store } = await TauriStore.open(f.invoke)
    f.calls.length = 0
    const other = store.exec('UPDATE outside')
    await expect(store.transaction(async (tx) => { await tx.exec('A'); await tx.exec('FAIL') })).rejects.toThrow('no such table')
    await other
    expect(f.calls.map(c => (c[1] as { sql: string }).sql)).toEqual(['UPDATE outside', 'BEGIN IMMEDIATE', 'A', 'FAIL', 'ROLLBACK'])
  })

  it('sends a backup as raw bytes', async () => {
    const f = fake({ db_import: { schemaVersion: 1 }, db_export: new Uint8Array([9, 9]).buffer })
    const { store } = await TauriStore.open(f.invoke)
    await store.importBackup(new Blob([new Uint8Array([1, 2])]))
    expect(f.calls.at(-1)![1]).toEqual(new Uint8Array([1, 2]))
    expect(new Uint8Array(await (await store.exportBackup()).arrayBuffer())).toEqual(new Uint8Array([9, 9]))
  })
})
