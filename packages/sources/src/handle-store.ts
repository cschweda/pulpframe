/// <reference path="./fsa.d.ts" />
/**
 * Folder handles can't go in SQLite, so they live in IndexedDB (design.md §5).
 * A tiny key/value store, with no dependency.
 */

const DB_NAME = 'pulpframe-handles'
const STORE = 'handles'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const req = fn(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(req.result as T)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

export const handleStore = {
  get: (key: string) => run<FileSystemDirectoryHandle | undefined>('readonly', s => s.get(key)),
  set: (key: string, handle: FileSystemDirectoryHandle) => run<IDBValidKey>('readwrite', s => s.put(handle, key)),
  delete: (key: string) => run<undefined>('readwrite', s => s.delete(key)),
}

/** True when the File System Access folder picker is available (Chrome, Edge, Opera). */
export function supportsFolderPicker(): boolean {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function'
}

/**
 * Check, and optionally ask for, permission on a stored handle.
 * `request` must only be true inside a user gesture (a click), or Chrome rejects it.
 */
export async function ensurePermission(
  handle: FileSystemHandle,
  mode: FsaPermissionMode,
  request: boolean,
): Promise<boolean> {
  if (await handle.queryPermission({ mode }) === 'granted') return true
  if (!request) return false
  return await handle.requestPermission({ mode }) === 'granted'
}

/** Natural sort ("page 2" before "page 10"), the order used for pages everywhere. */
export const naturalCompare = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare
