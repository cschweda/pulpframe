/// <reference lib="webworker" />
/**
 * Extract-once cache for RAR and 7z pages in OPFS (design.md §8). Each comic
 * gets a folder named by a hash of name, size and modified time; pages are
 * written with sync access handles (worker only) and read back as disk-backed
 * Files, so a cached page costs no memory until it's shown.
 *
 * Falls back to memory when OPFS isn't available or is full.
 */

const ROOT = 'page-cache'

export interface CacheManifest {
  version: 1
  pages: Array<{ path: string, size: number, type: string }>
  complete: boolean
}

export async function cacheKey(file: File): Promise<string> {
  const id = new TextEncoder().encode(`${file.name}\u0000${file.size}\u0000${file.lastModified}`)
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', id))
  return [...hash.slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('')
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

export async function clearPageCache(): Promise<void> {
  const opfs = await navigator.storage.getDirectory()
  await opfs.removeEntry(ROOT, { recursive: true }).catch(() => {})
}
