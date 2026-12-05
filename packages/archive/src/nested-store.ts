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

const ROOT = 'nested'
/** Largest comic unpacked from a collection. */
export const MAX_NESTED_BYTES = 4 * 1024 ** 3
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
    const fh = await d.getFileHandle(key, { create: true })
    const h = await fh.createSyncAccessHandle()
    try {
      h.truncate(0)
      let at = 0
      await fill(new WritableStream<Uint8Array>({
        write(chunk) { at += h.write(chunk, { at }) },
        close() { h.flush() },
      }))
    } finally {
      h.close()
    }
    await d.getFileHandle(`${key}.done`, { create: true })
    return { blob: await fh.getFile(), reused: false }
  } catch (e) {
    if (size > MAX_IN_MEMORY || !/Quota|NotAllowed|Security|NotSupported|InvalidState/i.test((e as Error).name ?? '')) throw e
    const parts: Uint8Array[] = []
    await fill(new WritableStream<Uint8Array>({ write(chunk) { parts.push(chunk) } }))
    return { blob: new Blob(parts as Uint8Array<ArrayBuffer>[]), reused: false }
  }
}

export async function clearUnpacked(): Promise<void> {
  const opfs = await navigator.storage.getDirectory()
  await opfs.removeEntry(ROOT, { recursive: true }).catch(() => {})
}
