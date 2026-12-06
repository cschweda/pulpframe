/// <reference lib="webworker" />
/**
 * Extract-once cache for RAR and 7z pages in OPFS (design.md §8). Each comic
 * gets a folder named by a hash of its fingerprint, name, size and modified time; pages are
 * written with sync access handles (worker only) and read back as disk-backed
 * Files, so a cached page costs no memory until it's shown.
 *
 * Falls back to memory when OPFS isn't available or is full.
 */

import { type ComicFile, fingerprint } from '@pulpframe/core'

const ROOT = 'page-cache'

export interface CacheManifest {
  version: 1
  pages: Array<{ path: string, size: number, type: string }>
  complete: boolean
}

/** A cache folder's name: a hash of `text`. */
export async function hashKey(text: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return [...hash.slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('')
}

/**
 * A comic's cache folder: its content fingerprint (size, first and last 64 KB) as
 * well as its name and time. Name, size and time alone let one file take
 * another's place, so that a comic showed someone else's pages (red/blue audit, A3).
 */
export async function cacheKey(file: ComicFile): Promise<string> {
  return hashKey(`${await fingerprint(file)}\u0000${file.name}\u0000${file.size}\u0000${file.lastModified}`)
}

async function root(): Promise<FileSystemDirectoryHandle> {
  const opfs = await navigator.storage.getDirectory()
  return opfs.getDirectoryHandle(ROOT, { create: true })
}

export class PageCache {
  private memory = new Map<number, Blob>()
  private dir: FileSystemDirectoryHandle | null = null
  /** Set when OPFS failed (quota, unsupported); pages then live in memory. */
  fallbackReason: string | null = null

  constructor(readonly key: string) {}

  /** The manifest of a complete earlier extraction, or null. */
  async completed(): Promise<CacheManifest | null> {
    try {
      const dir = await (await root()).getDirectoryHandle(this.key)
      const f = await (await dir.getFileHandle('manifest.json')).getFile()
      const m = JSON.parse(await f.text()) as CacheManifest
      if (m.version !== 1 || !m.complete) return null
      this.dir = dir
      await touch(dir)
      return m
    } catch {
      return null
    }
  }

  async begin(): Promise<void> {
    try {
      const r = await root()
      await r.removeEntry(this.key, { recursive: true }).catch(() => {})
      this.dir = await r.getDirectoryHandle(this.key, { create: true })
    } catch (e) {
      this.fallbackReason = `${(e as Error).name}: ${(e as Error).message}`
    }
  }

  async put(index: number, bytes: Uint8Array, type: string): Promise<void> {
    if (this.dir && !this.fallbackReason) {
      try {
        const fh = await this.dir.getFileHandle(String(index), { create: true })
        const h = await fh.createSyncAccessHandle()
        try {
          h.truncate(0)
          h.write(bytes, { at: 0 })
          h.flush()
        } finally {
          h.close()
        }
        return
      } catch (e) {
        this.fallbackReason = `${(e as Error).name}: ${(e as Error).message}` // e.g. QuotaExceededError; keep going in memory
      }
    }
    this.memory.set(index, new Blob([bytes as Uint8Array<ArrayBuffer>], { type }))
  }

  async finish(manifest: CacheManifest): Promise<void> {
    if (!this.dir || this.fallbackReason) return
    const fh = await this.dir.getFileHandle('manifest.json', { create: true })
    const h = await fh.createSyncAccessHandle()
    try {
      const bytes = new TextEncoder().encode(JSON.stringify(manifest))
      h.truncate(0)
      h.write(bytes, { at: 0 })
      h.flush()
    } finally {
      h.close()
    }
    await touch(this.dir)
  }

  async get(index: number, type: string): Promise<{ blob: Blob, from: 'cache' | 'memory' } | null> {
    const m = this.memory.get(index)
    if (m) return { blob: m, from: 'memory' }
    if (!this.dir) return null
    try {
      const f = await (await this.dir.getFileHandle(String(index))).getFile()
      // OPFS files have no type; give the page its image type.
      return { blob: f.slice(0, f.size, type), from: 'cache' }
    } catch {
      return null
    }
  }
}

/** Mark a cached comic as just read: its "used" file's time decides what is evicted first. */
async function touch(dir: FileSystemDirectoryHandle) {
  try {
    const h = await (await dir.getFileHandle('used', { create: true })).createSyncAccessHandle()
    try {
      h.truncate(0)
      h.write(new TextEncoder().encode(String(Date.now())), { at: 0 })
      h.flush()
    } finally {
      h.close()
    }
  } catch {}
}

export interface CacheEntry { key: string, bytes: number, usedAt: number }

/** What the page cache holds: one entry per comic, with its size and when it was last read. */
export async function pageCacheEntries(): Promise<CacheEntry[]> {
  const out: CacheEntry[] = []
  let r: FileSystemDirectoryHandle
  try { r = await root() } catch { return out }
  for await (const [key, handle] of (r as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
    if (handle.kind !== 'directory') continue
    let bytes = 0
    let usedAt = 0
    for await (const [name, f] of (handle as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
      if (f.kind !== 'file') continue
      const file = await (f as FileSystemFileHandle).getFile()
      bytes += file.size
      if (name === 'used') usedAt = Number(await file.text()) || file.lastModified
    }
    out.push({ key, bytes, usedAt })
  }
  return out
}

/**
 * Keep the cache under `limit` bytes (design.md §12, §14 #4): the comics read
 * longest ago go first; `keep` (the one being read) never does.
 */
export async function evictPageCache(limit: number, keep?: string): Promise<number> {
  const entries = (await pageCacheEntries()).sort((a, b) => a.usedAt - b.usedAt)
  let total = entries.reduce((n, e) => n + e.bytes, 0)
  let removed = 0
  const r = await root()
  for (const e of entries) {
    if (total <= limit) break
    if (e.key === keep) continue
    await r.removeEntry(e.key, { recursive: true }).catch(() => {})
    total -= e.bytes
    removed++
  }
  return removed
}

export async function clearPageCache(): Promise<void> {
  const opfs = await navigator.storage.getDirectory()
  await opfs.removeEntry(ROOT, { recursive: true }).catch(() => {})
}
