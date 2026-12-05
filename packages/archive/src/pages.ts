import { naturalCompare } from '@pulpframe/core'

/**
 * Page image types. JPEG XL counts as a page even though not every browser can
 * show it: the reader says so on that page instead of silently dropping it
 * (design.md §8). See canShowJpegXl in ./client.
 */
const PAGE_TYPES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', jpe: 'image/jpeg',
  png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp',
  jxl: 'image/jxl',
}

const ext = (path: string) => path.slice(path.lastIndexOf('.') + 1).toLowerCase()

/** Image MIME type from a path, or null when it isn't a page image. */
export function pageType(path: string): string | null {
  return PAGE_TYPES[ext(path)] ?? null
}

/**
 * Whether an archive member is a comic page: an image, not hidden, not a macOS
 * resource fork ("._name"), not inside __MACOSX. Backslash separators (old
 * Windows tools) are treated like slashes.
 */
export function isPagePath(path: string): boolean {
  const parts = path.replace(/\\/g, '/').split('/').filter(Boolean)
  if (!parts.length) return false
  if (parts.some(p => p.startsWith('.') || p === '__MACOSX')) return false
  return pageType(path) !== null
}

/** Page members in reading order: natural sort on the full path. */
export function orderPages<T extends { path: string }>(entries: T[]): T[] {
  return entries.filter(e => isPagePath(e.path)).sort((a, b) => naturalCompare(a.path, b.path))
}

/** The ComicInfo.xml member, if any (case-insensitive; the shallowest wins). */
export function findComicInfo(paths: string[]): string | null {
  const hits = paths.filter(p => /(^|[/\\])comicinfo\.xml$/i.test(p) && !p.includes('__MACOSX'))
  hits.sort((a, b) => a.split('/').length - b.split('/').length)
  return hits[0] ?? null
}
