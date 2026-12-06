/**
 * All file access goes through LibrarySource (design.md §11), so the web app and
 * the later desktop app differ only in which adapter they plug in.
 */

import type { ComicFile } from '@pulpframe/core'

export type SourceKind = 'fsa' | 'session' | 'native' | 'http'

export interface LibraryRef {
  id: string
  name: string
  kind: SourceKind
  addedAt: string
}

export type ComicFormat = 'cbz' | 'cbr' | 'cb7' | 'pdf' | 'images'

export interface FileEntry {
  /** Path inside the library, with "/" separators. For an image folder, the folder's path. */
  relPath: string
  name: string
  format: ComicFormat
  /** Bytes. For an image folder, the sum of its images. */
  size: number
  /** Last-modified time in ms. For an image folder, the newest image. */
  mtime: number
  /** Image folders only: how many images it holds. */
  imageCount?: number
}

export type AccessState = 'granted' | 'prompt' | 'denied'

export interface WalkProgress {
  filesSeen: number
  comicsFound: number
  currentDir: string
}

export interface LibrarySource {
  readonly kind: SourceKind
  /** Libraries added earlier, in the order they were added. */
  list(): Promise<LibraryRef[]>
  /** Show the folder picker. Resolves null when the user cancels. */
  pickLibrary(name?: string): Promise<LibraryRef | null>
  /** Whether the library can be read right now, without prompting. */
  access(ref: LibraryRef): Promise<AccessState>
  /**
   * Ask again for access to several libraries at once (call from one click):
   * the "Reconnect libraries" banner in design.md §6. Returns the ids now granted.
   */
  reconnect(refs: LibraryRef[]): Promise<string[]>
  walk(ref: LibraryRef, onProgress?: (p: WalkProgress) => void): AsyncIterable<FileEntry>
  /** A lazy, sliceable File for one comic file (a RangeFile in the desktop app). */
  open(ref: LibraryRef, relPath: string): Promise<ComicFile>
  /** The page images of an image-folder comic (format 'images'), in no particular order. */
  openImages(ref: LibraryRef, relPath: string): Promise<ComicFile[]>
  rename(ref: LibraryRef, name: string): Promise<LibraryRef>
  remove(ref: LibraryRef): Promise<void>
  /**
   * Delete a comic's file from the disk, for good. Only where the app may write
   * (Chrome and Edge, once allowed; the desktop app, which asks first). Resolves
   * false when the reader says no. Absent: this source can't delete.
   */
  deleteFile?(ref: LibraryRef, relPath: string): Promise<boolean>
}

const ARCHIVE_FORMATS: Record<string, ComicFormat> = {
  cbz: 'cbz', zip: 'cbz',
  cbr: 'cbr', rar: 'cbr',
  cb7: 'cb7', '7z': 'cb7',
  pdf: 'pdf',
}

export const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'jxl'])

function extension(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase()
}

/**
 * Files and folders the scanner never looks at: dot-files, including macOS
 * "._name" resource forks that appear next to every file on FAT/exFAT drives,
 * and common system folders.
 */
export function isIgnored(name: string): boolean {
  return name.startsWith('.') || name === '__MACOSX' || name === '$RECYCLE.BIN' || name === 'System Volume Information'
}

/**
 * Format from the file extension. Extensions lie (many .cbr files are really
 * ZIPs), so the archive reader checks the file's first bytes before opening it.
 */
export function formatFromName(name: string): ComicFormat | null {
  return ARCHIVE_FORMATS[extension(name)] ?? null
}

export function isImageName(name: string): boolean {
  return IMAGE_EXTENSIONS.has(extension(name))
}

/** A file in a folder listing: its path inside the library, name, size and date. */
export interface ListedFile { rel: string, name: string, size: number, mtime: number }

/**
 * The comics in one folder's listing (FsaSource's rules, shared by the
 * sources that get a flat listing): each comic file, and the folder itself
 * when it holds two or more images. Counts into `progress`.
 */
export function* comicsInDir(dir: string, files: ListedFile[], progress: WalkProgress): Generator<FileEntry> {
  const images: ListedFile[] = []
  for (const f of files) {
    progress.filesSeen++
    const format = formatFromName(f.name)
    if (format) {
      progress.comicsFound++
      yield { relPath: f.rel, name: f.name, format, size: f.size, mtime: f.mtime }
    } else if (isImageName(f.name)) {
      images.push(f)
    }
  }
  if (images.length >= 2 && dir) {
    progress.comicsFound++
    yield {
      relPath: dir, name: dir.split('/').at(-1)!, format: 'images',
      size: images.reduce((n, f) => n + f.size, 0),
      mtime: Math.max(...images.map(f => f.mtime)),
      imageCount: images.length,
    }
  }
}
