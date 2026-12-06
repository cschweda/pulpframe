/// <reference path="./fsa.d.ts" />
import { handleStore } from './handle-store'
import {
  formatFromName, isIgnored, isImageName,
  type AccessState, type FileEntry, type LibraryRef, type LibrarySource, type WalkProgress,
} from './library-source'

/** Desktop Chrome/Edge: folders picked with showDirectoryPicker(), read-only. */

interface StoredLibrary {
  ref: LibraryRef
  handle: FileSystemDirectoryHandle
}

const PREFIX = 'library:'

export class FsaSource implements LibrarySource {
  readonly kind = 'fsa' as const

  async list(): Promise<LibraryRef[]> {
    const all = await handleStore.getAll<StoredLibrary>(PREFIX)
    return all.map(s => s.ref).sort((a, b) => a.addedAt.localeCompare(b.addedAt))
  }

  async pickLibrary(name?: string): Promise<LibraryRef | null> {
    let handle: FileSystemDirectoryHandle
    try {
      handle = await window.showDirectoryPicker!({ id: 'library', mode: 'read' })
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return null
      throw e
    }
    // Picking the same folder twice returns the existing library.
    for (const s of await handleStore.getAll<StoredLibrary>(PREFIX)) {
      if (await s.handle.isSameEntry(handle)) return s.ref
    }
    const ref: LibraryRef = {
      id: crypto.randomUUID(),
      name: name?.trim() || handle.name,
      kind: 'fsa',
      addedAt: new Date().toISOString(),
    }
    await handleStore.set(PREFIX + ref.id, { ref, handle } satisfies StoredLibrary)
    return ref
  }

  async access(ref: LibraryRef): Promise<AccessState> {
    const handle = await this.handle(ref)
    return handle.queryPermission({ mode: 'read' })
  }

  async reconnect(refs: LibraryRef[]): Promise<string[]> {
    const granted: string[] = []
    // Sequential on purpose: Chrome shows one permission prompt at a time.
    for (const ref of refs) {
      const handle = await this.handle(ref)
      if (await handle.queryPermission({ mode: 'read' }) === 'granted'
        || await handle.requestPermission({ mode: 'read' }) === 'granted') {
        granted.push(ref.id)
      }
    }
    return granted
  }

  async* walk(ref: LibraryRef, onProgress?: (p: WalkProgress) => void): AsyncIterable<FileEntry> {
    const root = await this.handle(ref)
    const progress: WalkProgress = { filesSeen: 0, comicsFound: 0, currentDir: '' }
    let lastReport = 0
    const report = (force = false) => {
      const now = performance.now()
      if (onProgress && (force || now - lastReport > 100)) { lastReport = now; onProgress({ ...progress }) }
    }

    // Breadth-first, iterative (no recursion depth limit on deep trees).
    const queue: Array<{ dir: FileSystemDirectoryHandle, path: string }> = [{ dir: root, path: '' }]
    while (queue.length) {
      const { dir, path } = queue.shift()!
      progress.currentDir = path || '/'
      const subdirs: Array<{ dir: FileSystemDirectoryHandle, path: string }> = []
      const images: File[] = []
      for await (const entry of dir.values()) {
        if (isIgnored(entry.name)) continue
        const rel = path ? `${path}/${entry.name}` : entry.name
        if (entry.kind === 'directory') {
          subdirs.push({ dir: entry, path: rel })
          continue
        }
        progress.filesSeen++
        const format = formatFromName(entry.name)
        if (format) {
          const file = await entry.getFile()
          progress.comicsFound++
          yield { relPath: rel, name: entry.name, format, size: file.size, mtime: file.lastModified }
        } else if (isImageName(entry.name)) {
          images.push(await entry.getFile())
        }
        report()
      }
      // A folder holding images directly is one comic (design.md: "folders of images").
      if (images.length >= 2 && path) {
        progress.comicsFound++
        yield {
          relPath: path,
          name: path.split('/').at(-1)!,
          format: 'images',
          size: images.reduce((n, f) => n + f.size, 0),
          mtime: Math.max(...images.map(f => f.lastModified)),
          imageCount: images.length,
        }
      }
      subdirs.sort((a, b) => a.path.localeCompare(b.path))
      queue.push(...subdirs)
    }
    report(true)
  }

  async open(ref: LibraryRef, relPath: string): Promise<File> {
    let dir = await this.handle(ref)
    const parts = relPath.split('/')
    const fileName = parts.pop()!
    for (const part of parts) dir = await dir.getDirectoryHandle(part)
    return (await dir.getFileHandle(fileName)).getFile()
  }

  async openImages(ref: LibraryRef, relPath: string): Promise<File[]> {
    let dir = await this.handle(ref)
    for (const part of relPath.split('/').filter(Boolean)) dir = await dir.getDirectoryHandle(part)
    const files: File[] = []
    for await (const entry of dir.values()) {
      if (entry.kind === 'file' && !isIgnored(entry.name) && (isImageName(entry.name) || entry.name.toLowerCase() === 'comicinfo.xml')) {
        files.push(await (entry as FileSystemFileHandle).getFile())
      }
    }
    return files
  }

  /** Asks the browser for permission to change the folder (from the click that confirmed it), then deletes the file. */
  async deleteFile(ref: LibraryRef, relPath: string): Promise<boolean> {
    const root = await this.handle(ref)
    if (await root.queryPermission({ mode: 'readwrite' }) !== 'granted'
      && await root.requestPermission({ mode: 'readwrite' }) !== 'granted') return false
    const parts = relPath.split('/')
    const fileName = parts.pop()!
    let dir = root
    for (const part of parts) dir = await dir.getDirectoryHandle(part)
    await dir.getFileHandle(fileName) // a file, not a folder of the same name
    await dir.removeEntry(fileName)
    return true
  }

  async rename(ref: LibraryRef, name: string): Promise<LibraryRef> {
    const stored = await handleStore.get<StoredLibrary>(PREFIX + ref.id)
    if (!stored) throw new Error(`Library "${ref.name}" is not stored in this browser`)
    const renamed = { ...stored.ref, name: name.trim() || stored.ref.name }
    await handleStore.set(PREFIX + ref.id, { ...stored, ref: renamed } satisfies StoredLibrary)
    return renamed
  }

  async remove(ref: LibraryRef): Promise<void> {
    await handleStore.delete(PREFIX + ref.id)
  }

  private async handle(ref: LibraryRef): Promise<FileSystemDirectoryHandle> {
    const stored = await handleStore.get<StoredLibrary>(PREFIX + ref.id)
    if (!stored) throw new Error(`Library "${ref.name}" is not stored in this browser`)
    return stored.handle
  }
}
