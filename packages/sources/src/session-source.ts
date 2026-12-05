/**
 * Firefox and Safari (design.md §6, §11): a folder picked with
 * <input type="file" webkitdirectory>. The browser hands over the folder's
 * files for this visit only, so after a reload each library asks to be picked
 * again. The libraries themselves are remembered (in localStorage), and the
 * database keeps their comics, progress and panel maps by fingerprint.
 */
import type { KeyValue } from './http-source'
import {
  formatFromName, isIgnored, isImageName,
  type AccessState, type FileEntry, type LibraryRef, type LibrarySource, type WalkProgress,
} from './library-source'

/** A file from a folder pick: `webkitRelativePath` is "Folder/sub/name.cbz". */
export interface PickedFile { file: File, path: string }

/** Shows the folder picker. Resolves null when the user cancels. */
export type FolderPicker = () => Promise<PickedFile[] | null>

const KEY = 'pulpframe-session-libraries'

/** The folder picker every browser has: a hidden webkitdirectory input. Call from a click. */
export function pickFolderWithInput(): Promise<PickedFile[] | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.webkitdirectory = true
    input.multiple = true
    input.style.display = 'none'
    input.setAttribute('data-testid', 'folder-input')
    const done = (files: PickedFile[] | null) => { input.remove(); resolve(files) }
    input.addEventListener('change', () => {
      const files = [...input.files ?? []]
      done(files.length ? files.map(file => ({ file, path: file.webkitRelativePath || file.name })) : null)
    })
    input.addEventListener('cancel', () => done(null))
    document.body.append(input)
    input.click()
  })
}

export class SessionSource implements LibrarySource {
  readonly kind = 'session' as const
  /** Each library's files for this visit, by path inside the library. */
  private files = new Map<string, Map<string, File>>()

  constructor(
    private readonly pick: FolderPicker,
    private readonly storage: KeyValue,
  ) {}

  private saved(): LibraryRef[] {
    try { return JSON.parse(this.storage.getItem(KEY) ?? '[]') as LibraryRef[] } catch { return [] }
  }

  private save(list: LibraryRef[]) {
    this.storage.setItem(KEY, JSON.stringify(list))
  }

  async list(): Promise<LibraryRef[]> {
    return this.saved()
  }

  /**
   * Pick a folder. Picking a folder with the same name as a library that is
   * waiting to be picked again reconnects that library instead of adding one.
   */
  async pickLibrary(name?: string): Promise<LibraryRef | null> {
    const picked = await this.pick()
    if (!picked) return null
    const { folder, files } = split(picked)
    const wanted = name?.trim() || folder
    const known = this.saved().find(l => l.name === wanted && !this.files.has(l.id))
    const ref: LibraryRef = known ?? { id: `session-${crypto.randomUUID()}`, name: wanted, kind: 'session', addedAt: new Date().toISOString() }
    if (!known) this.save([...this.saved(), ref])
    this.files.set(ref.id, files)
    return ref
  }

  async access(ref: LibraryRef): Promise<AccessState> {
    return this.files.has(ref.id) ? 'granted' : 'prompt'
  }

  /**
   * Pick the folder again for the first library (one picker per click is all a
   * browser allows). Returns its id when a folder was picked.
   */
  async reconnect(refs: LibraryRef[]): Promise<string[]> {
    const ref = refs[0]
    if (!ref) return []
    const picked = await this.pick()
    if (!picked) return []
    this.files.set(ref.id, split(picked).files)
    return [ref.id]
  }

  async* walk(ref: LibraryRef, onProgress?: (p: WalkProgress) => void): AsyncIterable<FileEntry> {
    const files = this.need(ref)
    const progress: WalkProgress = { filesSeen: 0, comicsFound: 0, currentDir: '' }
    // Group by folder, so image folders become comics as in FsaSource.
    const byDir = new Map<string, Array<[string, File]>>()
    for (const [rel, file] of files) {
      const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : ''
      let list = byDir.get(dir)
      if (!list) byDir.set(dir, (list = []))
      list.push([rel, file])
    }
    // Shallow folders first, like FsaSource's breadth-first walk.
    const dirs = [...byDir.keys()].sort((a, b) => depth(a) - depth(b) || a.localeCompare(b))
    for (const dir of dirs) {
      progress.currentDir = dir || '/'
      const images: File[] = []
      for (const [rel, file] of byDir.get(dir)!) {
        progress.filesSeen++
        const format = formatFromName(file.name)
        if (format) {
          progress.comicsFound++
          yield { relPath: rel, name: file.name, format, size: file.size, mtime: file.lastModified }
        } else if (isImageName(file.name)) {
          images.push(file)
        }
      }
      if (images.length >= 2 && dir) {
        progress.comicsFound++
        yield {
          relPath: dir, name: dir.split('/').at(-1)!, format: 'images',
          size: images.reduce((n, f) => n + f.size, 0),
          mtime: Math.max(...images.map(f => f.lastModified)),
          imageCount: images.length,
        }
      }
      onProgress?.({ ...progress })
    }
  }

  async open(ref: LibraryRef, relPath: string): Promise<File> {
    const file = this.need(ref).get(relPath)
    if (!file) throw new Error(`${relPath} isn't in the folder picked for ${ref.name}`)
    return file
  }

  async openImages(ref: LibraryRef, relPath: string): Promise<File[]> {
    const prefix = relPath ? `${relPath}/` : ''
    const out: File[] = []
    for (const [rel, file] of this.need(ref)) {
      if (!rel.startsWith(prefix) || rel.slice(prefix.length).includes('/')) continue
      if (isImageName(file.name) || file.name.toLowerCase() === 'comicinfo.xml') out.push(file)
    }
    return out
  }

  async rename(ref: LibraryRef, name: string): Promise<LibraryRef> {
    const list = this.saved().map(l => l.id === ref.id ? { ...l, name: name.trim() || l.name } : l)
    this.save(list)
    return list.find(l => l.id === ref.id) ?? ref
  }

  async remove(ref: LibraryRef): Promise<void> {
    this.files.delete(ref.id)
    this.save(this.saved().filter(l => l.id !== ref.id))
  }

  private need(ref: LibraryRef): Map<string, File> {
    const files = this.files.get(ref.id)
    if (!files) throw new Error(`Pick the folder for ${ref.name} again to read it`)
    return files
  }
}

function depth(dir: string): number {
  return dir ? dir.split('/').length : 0
}

/** The picked folder's name, and its files by path inside it (ignored names left out). */
function split(picked: PickedFile[]): { folder: string, files: Map<string, File> } {
  const files = new Map<string, File>()
  let folder = ''
  for (const { file, path } of picked) {
    const parts = path.split('/')
    if (parts.length > 1) folder ||= parts[0]!
    const inside = parts.length > 1 ? parts.slice(1) : parts
    if (inside.some(isIgnored)) continue
    files.set(inside.join('/'), file)
  }
  return { folder: folder || 'Comics', files }
}
