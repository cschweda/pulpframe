import { MAX_PAGE_BYTES } from './memory-archive'
import { BlobReader, BlobWriter, Reader, ZipReader, configure, type Entry, type FileEntry } from '@zip.js/zip.js'
import { type RangeFile, isRangeFile } from '@pulpframe/core'

// Our own worker already keeps this off the main thread; zip.js's workers would
// add a second hop. Native DecompressionStream does the inflating.
configure({ useWebWorkers: false })

/**
 * CBZ through zip.js. Only the central directory and the requested entry are
 * read (BlobReader slices the File), so a page costs the same whatever the
 * archive's size and no extraction cache is needed.
 */
/** zip.js reading a desktop file (RangeFile) one range at a time. */
class RangeReader extends Reader<RangeFile> {
  constructor(private file: RangeFile) {
    super(file)
    this.size = file.size
  }

  override async readUint8Array(offset: number, length: number): Promise<Uint8Array> {
    return this.file.slice(offset, offset + length).bytes()
  }
}

export class ZipArchive {
  private reader: ZipReader<unknown>
  private byPath = new Map<string, FileEntry>()

  constructor(readonly file: Blob | RangeFile) {
    this.reader = new ZipReader(isRangeFile(file) ? new RangeReader(file) : new BlobReader(file))
  }

  /** Modification time of an entry (ms), for cache keys of comics inside a collection. */
  mtime(path: string): number {
    return this.byPath.get(path)?.lastModDate?.getTime() ?? 0
  }

  /**
   * A comic stored uncompressed inside this ZIP, as a slice of the ZIP itself:
   * nothing is copied and random access still works. Null when the entry is
   * compressed (use `extract`).
   */
  async slice(path: string): Promise<Blob | RangeFile | null> {
    const e = this.entry(path)
    if (e.compressionMethod !== 0 || e.compressedSize !== e.uncompressedSize) return null
    // The data starts after the local header, whose name and extra lengths can differ from the central directory's.
    const h = new DataView(await this.file.slice(e.offset, e.offset + 30).arrayBuffer())
    if (h.byteLength < 30 || h.getUint32(0, true) !== 0x04034b50) throw new Error(`"${path}": damaged ZIP entry`)
    const start = e.offset + 30 + h.getUint16(26, true) + h.getUint16(28, true)
    const end = start + e.compressedSize
    if (end > this.file.size) throw new Error(`"${path}" runs past the end of the ZIP`)
    return this.file.slice(start, end)
  }

  /**
   * Unpack a compressed entry into `writable`, refusing more than `max` bytes
   * whatever the entry declares (zip.js doesn't check). Returns the bytes written.
   */
  async extract(path: string, writable: WritableStream<Uint8Array>, max: number): Promise<number> {
    const e = this.entry(path)
    if (e.uncompressedSize > max) throw new Error(`"${path}" is ${Math.round(e.uncompressedSize / 1048576)} MB; the limit is ${Math.round(max / 1048576)} MB`)
    let written = 0
    const declared = e.uncompressedSize
    const guard = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, ctl) {
        written += chunk.length
        if (written > declared) throw new Error(`"${path}" unpacks to more than it declares`)
        ctl.enqueue(chunk)
      },
    })
    // Both sides at once: a failure on either rejects straight away.
    await Promise.all([e.getData(guard.writable), guard.readable.pipeTo(writable)])
    if (written !== declared) throw new Error(`"${path}" unpacked to ${written} bytes, not ${declared}`)
    return written
  }

  /** Declared (uncompressed) size of an entry. */
  size(path: string): number {
    return this.entry(path).uncompressedSize
  }

  private entry(path: string): FileEntry {
    const e = this.byPath.get(path)
    if (!e) throw new Error(`No "${path}" in this archive`)
    if (e.encrypted) throw new Error('This archive is password-protected')
    return e
  }

  async list(): Promise<Array<{ path: string, size: number }>> {
    const entries: Entry[] = await this.reader.getEntries()
    const out: Array<{ path: string, size: number }> = []
    for (const e of entries) {
      if (e.directory) continue
      this.byPath.set(e.filename, e)
      out.push({ path: e.filename, size: e.uncompressedSize })
    }
    return out
  }

  async read(path: string, type = 'application/octet-stream'): Promise<Blob> {
    const e = this.byPath.get(path)
    if (!e) throw new Error(`No "${path}" in this archive`)
    if (e.encrypted) throw new Error('This archive is password-protected')
    // zip.js doesn't check declared sizes before inflating (see its getData docs).
    if (e.uncompressedSize > MAX_PAGE_BYTES) throw new Error(`A page claims to be ${Math.round(e.uncompressedSize / 1048576)} MB; the limit is ${MAX_PAGE_BYTES / 1048576} MB`)
    return e.getData(new BlobWriter(type))
  }

  async close() {
    await this.reader.close()
  }
}
