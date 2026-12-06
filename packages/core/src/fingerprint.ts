/**
 * File fingerprints (design.md §5): the file's size plus a SHA-256 of its
 * first and last 64 KB. Reading 128 KB is cheap whatever the file's size, and
 * the result depends only on the bytes, so it survives renames and moves.
 * Files of 128 KB or less are hashed whole.
 *
 * Form: `fp1-<size>-<32 hex digits>` (the first 128 bits of the hash). The
 * size is in the clear so a reader can tell two fingerprints apart at a glance
 * and so a change of size can never collide with an equal hash.
 */

import type { RangeFile } from './range-file'

export const FINGERPRINT_EDGE = 64 * 1024

const hex = (buf: ArrayBuffer, bytes: number) =>
  [...new Uint8Array(buf, 0, bytes)].map(b => b.toString(16).padStart(2, '0')).join('')

export async function fingerprint(file: Blob | RangeFile): Promise<string> {
  const size = file.size
  const parts: BlobPart[] = []
  const len = new DataView(new ArrayBuffer(8))
  len.setBigUint64(0, BigInt(size), true)
  parts.push(len.buffer)
  if (size <= 2 * FINGERPRINT_EDGE) {
    parts.push(await file.arrayBuffer())
  } else {
    parts.push(await file.slice(0, FINGERPRINT_EDGE).arrayBuffer())
    parts.push(await file.slice(size - FINGERPRINT_EDGE).arrayBuffer())
  }
  const data = await new Blob(parts).arrayBuffer()
  return `fp1-${size}-${hex(await crypto.subtle.digest('SHA-256', data), 16)}`
}

/**
 * A key for a comic's page list (count + names, in reading order). Used by the
 * §5 fallback: a file at a known path whose fingerprint changed but whose
 * pages are the same was rewritten by a tagging tool, not replaced.
 */
export async function pageNamesKey(names: string[]): Promise<string> {
  const data = new TextEncoder().encode(names.join('\n'))
  return `pn1-${names.length}-${hex(await crypto.subtle.digest('SHA-256', data), 8)}`
}

export interface CatalogFile {
  relPath: string
  fingerprint: string
  /** pageNamesKey of the file's pages; null if they couldn't be read. */
  pagesKey: string | null
}

export type RescanResult =
  | { kind: 'unchanged', file: CatalogFile }
  /** Same bytes at a new path (renamed or moved): everything keyed by fingerprint still applies. */
  | { kind: 'moved', file: CatalogFile, from: string }
  /** Same path, new bytes, same pages (re-tagged): move progress and panel maps to the new fingerprint. */
  | { kind: 'relinked', file: CatalogFile, oldFingerprint: string }
  /** Same path, different pages: a different comic. Its old data stays under the old fingerprint. */
  | { kind: 'replaced', file: CatalogFile, oldFingerprint: string }
  | { kind: 'added', file: CatalogFile }
  | { kind: 'removed', file: CatalogFile }

/**
 * Compare what the catalog knew about a library with what a rescan found.
 * Matching order: fingerprint first (survives renames and moves), then path
 * plus pages (survives tagging), else new.
 */
export function matchRescan(known: CatalogFile[], found: CatalogFile[]): RescanResult[] {
  const out: RescanResult[] = []
  const byFingerprint = new Map<string, CatalogFile[]>()
  for (const k of known) byFingerprint.set(k.fingerprint, [...(byFingerprint.get(k.fingerprint) ?? []), k])
  const byPath = new Map(known.map(k => [k.relPath, k]))
  const claimed = new Set<CatalogFile>()
  const pending: CatalogFile[] = []

  // 1. Same bytes: unchanged if at the same path, otherwise moved (copies match one each).
  for (const f of found) {
    const same = byFingerprint.get(f.fingerprint)?.filter(k => !claimed.has(k)) ?? []
    const k = same.find(k => k.relPath === f.relPath) ?? same.find(k => !found.some(g => g.relPath === k.relPath && g.fingerprint === k.fingerprint))
    if (!k) { pending.push(f); continue }
    claimed.add(k)
    out.push(k.relPath === f.relPath ? { kind: 'unchanged', file: f } : { kind: 'moved', file: f, from: k.relPath })
  }
  // 2. Same path, new bytes: re-tagged if the pages match.
  for (const f of pending) {
    const k = byPath.get(f.relPath)
    if (k && !claimed.has(k)) {
      claimed.add(k)
      const samePages = k.pagesKey !== null && k.pagesKey === f.pagesKey
      out.push({ kind: samePages ? 'relinked' : 'replaced', file: f, oldFingerprint: k.fingerprint })
    } else {
      out.push({ kind: 'added', file: f })
    }
  }
  for (const k of known) if (!claimed.has(k)) out.push({ kind: 'removed', file: k })
  return out
}
