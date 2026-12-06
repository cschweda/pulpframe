/**
 * The desktop app (design.md §11 `NativeSource`, Phase 4): folders picked
 * with the system dialog and remembered by path, so there is nothing to
 * reconnect. The app's Rust side lists the files; comics are read in byte
 * ranges over its `pulpfile:` protocol (RangeFile), never whole.
 *
 * The Tauri calls are passed in (`NativeApi`), so this package doesn't depend
 * on Tauri and can be tested with a fake.
 */
import { RangeFile } from '@pulpframe/core'
import {
  type AccessState, type FileEntry, type LibraryRef, type LibrarySource, type ListedFile, type WalkProgress,
  comicsInDir, isImageName,
} from './library-source'

export interface NativeApi {
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>
  /** A Tauri Channel delivering messages to `onMessage`, to pass as a command argument. */
  channel<T>(onMessage: (m: T) => void): unknown
  /** Where library files are fetched from: `<fileBase><library id>/<path>`. */
  fileBase: string
}

interface NativeLibrary { id: string, name: string, path: string, addedAt: string, present?: boolean }
interface WalkFile { path: string, size: number, mtime: number }
interface WalkDir { dir: string, files: WalkFile[], done?: boolean }

const MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', jxl: 'image/jxl',
  pdf: 'application/pdf', xml: 'text/xml',
}

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const typeOf = (name: string) => MIME[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] ?? ''

export class NativeSource implements LibrarySource {
  readonly kind = 'native' as const

  constructor(private readonly api: NativeApi) {}

  private toRef(l: NativeLibrary): LibraryRef {
    return { id: l.id, name: l.name, kind: 'native', addedAt: l.addedAt }
  }

  async list(): Promise<LibraryRef[]> {
    return (await this.api.invoke<NativeLibrary[]>('libraries_list')).map(l => this.toRef(l))
  }

  /** The folder on disk for each library (shown in the app, so the reader knows where it is). */
  async paths(): Promise<Map<string, string>> {
    return new Map((await this.api.invoke<NativeLibrary[]>('libraries_list')).map(l => [l.id, l.path]))
  }

  async pickLibrary(name?: string): Promise<LibraryRef | null> {
    const lib = await this.api.invoke<NativeLibrary | null>('library_pick', { name: name ?? null })
    return lib ? this.toRef(lib) : null
  }

  /** Granted while the folder is there; denied when it isn't (an unplugged drive). */
  async access(ref: LibraryRef): Promise<AccessState> {
    const lib = (await this.api.invoke<NativeLibrary[]>('libraries_list')).find(l => l.id === ref.id)
    return lib?.present ? 'granted' : 'denied'
  }

  /** Nothing to ask for: the libraries whose folders are back. */
  async reconnect(refs: LibraryRef[]): Promise<string[]> {
    const present = new Set((await this.api.invoke<NativeLibrary[]>('libraries_list')).filter(l => l.present).map(l => l.id))
    return refs.filter(r => present.has(r.id)).map(r => r.id)
  }

  /** Rust walks the folder breadth first and sends one message per folder; comics are yielded as they arrive. */
  async* walk(ref: LibraryRef, onProgress?: (p: WalkProgress) => void): AsyncIterable<FileEntry> {
    const queue: WalkDir[] = []
    let wake: (() => void) | null = null
    let failed: Error | null = null
    let finished = false
    const notify = () => { wake?.(); wake = null }
    const channel = this.api.channel<WalkDir>((m) => { queue.push(m); notify() })
    // The command's reply can arrive before its last messages: the walk ends on the `done` message.
    this.api.invoke('library_walk', { id: ref.id, onDir: channel }).catch((e: unknown) => {
      failed = new Error(typeof e === 'string' ? e : (e as Error).message)
      notify()
    })
    const progress: WalkProgress = { filesSeen: 0, comicsFound: 0, currentDir: '' }
    while (!finished) {
      if (!queue.length) {
        if (failed) throw failed
        await new Promise<void>((r) => { wake = r })
        continue
      }
      const m = queue.shift()!
      if (m.done) { finished = true; break }
      progress.currentDir = m.dir || '/'
      const files: ListedFile[] = m.files.map(f => ({ rel: f.path, name: nameOf(f.path), size: f.size, mtime: f.mtime }))
      yield* comicsInDir(m.dir, files, progress)
      onProgress?.({ ...progress })
    }
  }

  private file(ref: LibraryRef, rel: string, size: number, mtime: number): RangeFile {
    const url = this.api.fileBase + encodeURIComponent(ref.id) + '/' + rel.split('/').map(encodeURIComponent).join('/')
    const name = nameOf(rel)
    return new RangeFile(url, name, size, mtime, typeOf(name))
  }

  async open(ref: LibraryRef, relPath: string): Promise<RangeFile> {
    const s = await this.api.invoke<{ size: number, mtime: number }>('file_stat', { id: ref.id, rel: relPath })
    return this.file(ref, relPath, s.size, s.mtime)
  }

  async openImages(ref: LibraryRef, relPath: string): Promise<RangeFile[]> {
    const files = await this.api.invoke<WalkFile[]>('dir_list', { id: ref.id, rel: relPath })
    return files
      .filter((f) => { const n = nameOf(f.path); return isImageName(n) || n.toLowerCase() === 'comicinfo.xml' })
      .map(f => this.file(ref, f.path, f.size, f.mtime))
  }

  async rename(ref: LibraryRef, name: string): Promise<LibraryRef> {
    return this.toRef(await this.api.invoke<NativeLibrary>('library_rename', { id: ref.id, name }))
  }

  async remove(ref: LibraryRef): Promise<void> {
    await this.api.invoke('library_remove', { id: ref.id })
  }

  /** The app asks the reader itself, in a system dialog, before it deletes anything. */
  async deleteFile(ref: LibraryRef, relPath: string): Promise<boolean> {
    return this.api.invoke<boolean>('file_delete', { id: ref.id, rel: relPath })
  }
}
