/// <reference lib="webworker" />
/**
 * Where a compressed comic inside a collection ZIP is unpacked so it can be
 * opened like any file: an OPFS file, written once and reused next time (the
 * key includes the collection's name, size and date). It's disk-backed, so a
 * 300 MB comic costs no memory. Falls back to memory, for smaller comics,
 * when OPFS isn't available.
 *
 * Stored (uncompressed) comics never come here: they're read as a slice of
 * the collection itself.
 */

import { SNIFF_BYTES, sniffFormat } from './sniff'

const ROOT = 'nested'
/** Largest comic unpacked from a collection (RAR and 7z can't open over ~1.9 GB anyway). */
export const MAX_NESTED_BYTES = 1024 ** 3
/** Unpacked comics kept for reopening; older ones are removed (red/blue audit, A5). */
const KEEP = 3
/** Largest comic kept in memory when OPFS fails. */
const MAX_IN_MEMORY = 512 << 20

async function dir(): Promise<FileSystemDirectoryHandle> {
  return (await navigator.storage.getDirectory()).getDirectoryHandle(ROOT, { create: true })
}

/**
 * The unpacked comic for `key`, unpacking it with `fill` the first time.
 * `fill` writes exactly `size` bytes into the stream (ZipArchive.extract).
 */
export async function unpacked(key: string, size: number, fill: (w: WritableStream<Uint8Array>) => Promise<number>): Promise<{ blob: Blob, reused: boolean }> {
  try {
    const d = await dir()
    // A finished unpack leaves a marker; without it the file may be half-written.
    const done = await d.getFileHandle(`${key}.done`).then(() => true, () => false)
    if (done) {
      const f = await (await d.getFileHandle(key)).getFile()
      if (f.size === size) return { blob: f, reused: true }
    }
    await d.removeEntry(`${key}.done`).catch(() => {})
    await trim(d, KEEP - 1)
    const fh = await d.getFileHandle(key, { create: true })
    const h = await fh.createSyncAccessHandle()
    try {
      h.truncate(0)
      let at = 0
      await fill(new WritableStream<Uint8Array>({
        write(chunk) {
          // It must start like a comic: something else is never unpacked in full (red/blue audit, A5).
          if (at === 0 && chunk.length >= SNIFF_BYTES && !sniffFormat(chunk)) throw new Error('This item isn’t a comic file')
          at += h.write(chunk, { at })
        },
        close() { h.flush() },
      }))
    } catch (e) {
      h.close()
      await d.removeEntry(key).catch(() => {}) // no half-written file left behind
      throw e
    }
    h.close()
    await d.getFileHandle(`${key}.done`, { create: true })
    return { blob: await fh.getFile(), reused: false }
  } catch (e) {
    if (size > MAX_IN_MEMORY || !/Quota|NotAllowed|Security|NotSupported|InvalidState/i.test((e as Error).name ?? '')) throw e
    const parts: Uint8Array[] = []
    await fill(new WritableStream<Uint8Array>({ write(chunk) { parts.push(chunk) } }))
    return { blob: new Blob(parts as Uint8Array<ArrayBuffer>[]), reused: false }
  }
}

const entriesOf = (d: FileSystemDirectoryHandle) => (d as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()

/** Remove all but the `keep` most recently unpacked comics. */
async function trim(d: FileSystemDirectoryHandle, keep: number) {
  const files: { name: string, at: number }[] = []
  for await (const [name, h] of entriesOf(d)) {
    if (h.kind === 'file' && !name.endsWith('.done')) files.push({ name, at: (await (h as FileSystemFileHandle).getFile()).lastModified })
  }
  files.sort((a, b) => b.at - a.at)
  for (const f of files.slice(Math.max(0, keep))) {
    await d.removeEntry(`${f.name}.done`).catch(() => {})
    await d.removeEntry(f.name).catch(() => {})
  }
}

/** What the unpacked comics take, counted with the page cache in Settings. */
export async function unpackedInfo(): Promise<{ bytes: number, comics: number }> {
  let bytes = 0
  let comics = 0
  try {
    for await (const [name, h] of entriesOf(await dir())) {
      if (h.kind === 'file' && !name.endsWith('.done')) { bytes += (await (h as FileSystemFileHandle).getFile()).size; comics++ }
    }
  } catch { /* no OPFS */ }
  return { bytes, comics }
}

export async function clearUnpacked(): Promise<void> {
  const opfs = await navigator.storage.getDirectory()
  await opfs.removeEntry(ROOT, { recursive: true }).catch(() => {})
}
