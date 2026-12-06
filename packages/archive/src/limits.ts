/**
 * Limits on what one comic may be (red/blue audit, A4 and A6): far above any
 * real comic, and low enough that a small hostile file can't tie up the app.
 */
import type { MemoryArchive } from './memory-archive'

/** The most pages one comic may have (the biggest omnibus has a few thousand). */
export const MAX_PAGES = 5000
/** The most files one archive may list. */
export const MAX_ENTRIES = 20_000
/** The most one comic may unpack to, in all (red/blue audit, A4). */
export const MAX_COMIC_BYTES = 2 * 1024 ** 3

/** Every file in a RAR or 7z, refusing an archive of millions of tiny files (red/blue audit, A6). */
export function listEntries(arc: MemoryArchive): Array<{ path: string, size: number }> {
  const all: Array<{ path: string, size: number }> = []
  for (const e of arc.entries()) {
    all.push({ path: e.path, size: e.size })
    if (all.length > MAX_ENTRIES) throw new Error(`This archive holds over ${MAX_ENTRIES} files; it isn't a comic PulpFrame can open`)
  }
  return all
}
