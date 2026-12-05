import { naturalCompare } from '@pulpframe/core'
import { isPagePath } from './pages'

/**
 * A ZIP of comics ("collection"), as opposed to a comic: it holds comic files
 * (CBZ, CBR, CB7, ZIP, RAR, 7z, PDF), possibly in folders, possibly another
 * collection. Folders of page images inside it count as comics too, like
 * folders on disk (design.md §5). The reader lists the items and opens one on
 * request; nothing is unpacked up front.
 */

export interface CollectionItem {
  /** Path inside the ZIP: the file, or the folder for an images comic. */
  path: string
  /** File or folder name, for display. */
  name: string
  /** The folder it sits in ('' at the top), for browsing. */
  folder: string
  /** A comic file, or a folder of page images. */
  kind: 'file' | 'images'
  /** Bytes (uncompressed); for images, all of them together. */
  size: number
  /** Number of page images, for an images item. */
  pages?: number
}

const COMIC_FILE = /\.(cbz|cbr|cb7|zip|rar|7z|pdf)$/i

const parts = (path: string) => path.replace(/\\/g, '/').split('/').filter(Boolean)
const hidden = (path: string) => parts(path).some(p => p.startsWith('.') || p === '__MACOSX')

/** Whether a member's name says it's a comic file. */
export function isComicFileName(path: string): boolean {
  return COMIC_FILE.test(path) && !hidden(path)
}

/**
 * The comics inside a ZIP, or null when it isn't a collection (no comic files
 * inside: it's a comic itself, and its images are its pages).
 */
export function findCollection(entries: Array<{ path: string, size: number }>): CollectionItem[] | null {
  const files = entries.filter(e => isComicFileName(e.path))
  if (!files.length) return null
  const items: CollectionItem[] = files.map((e) => {
    const p = parts(e.path)
    return { path: e.path, name: p.at(-1)!, folder: p.slice(0, -1).join('/'), kind: 'file', size: e.size }
  })
  // Folders holding page images directly are comics as well.
  const folders = new Map<string, { size: number, pages: number }>()
  for (const e of entries) {
    if (!isPagePath(e.path)) continue
    const dir = parts(e.path).slice(0, -1).join('/')
    const f = folders.get(dir) ?? { size: 0, pages: 0 }
    f.size += e.size
    f.pages++
    folders.set(dir, f)
  }
  for (const [dir, f] of folders) {
    if (f.pages < 2) continue // a lone cover or poster isn't a comic
    const p = dir.split('/').filter(Boolean)
    items.push({ path: dir, name: p.at(-1) ?? 'Loose pages', folder: p.slice(0, -1).join('/'), kind: 'images', size: f.size, pages: f.pages })
  }
  return items.sort((a, b) => naturalCompare(a.folder, b.folder) || naturalCompare(a.name, b.name))
}

/** The page images directly inside one folder of a collection, in reading order. */
export function pagesInFolder<T extends { path: string }>(entries: T[], folder: string): T[] {
  return entries
    .filter(e => isPagePath(e.path) && parts(e.path).slice(0, -1).join('/') === folder)
    .sort((a, b) => naturalCompare(a.path, b.path))
}

/**
 * What a folder shows while browsing: its subfolders (that lead to comics) and
 * the comics directly in it. `query` searches every comic's path instead.
 */
export function browse(items: CollectionItem[], folder: string, query = ''): { folders: Array<{ path: string, name: string, count: number }>, items: CollectionItem[] } {
  const q = query.trim().toLowerCase()
  if (q) {
    const words = q.split(/\s+/)
    return { folders: [], items: items.filter(i => words.every(w => i.path.toLowerCase().includes(w))) }
  }
  const prefix = folder ? `${folder}/` : ''
  const sub = new Map<string, number>()
  for (const i of items) {
    // An images comic's own path is a folder too; it's listed as a comic, not a subfolder.
    if (i.folder !== folder && (i.folder + '/').startsWith(prefix)) {
      const name = i.folder.slice(prefix.length).split('/')[0]!
      sub.set(name, (sub.get(name) ?? 0) + 1)
    }
  }
  return {
    folders: [...sub].map(([name, count]) => ({ path: prefix + name, name, count })).sort((a, b) => naturalCompare(a.name, b.name)),
    items: items.filter(i => i.folder === folder),
  }
}
