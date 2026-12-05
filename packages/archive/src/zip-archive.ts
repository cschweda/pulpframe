import { MAX_PAGE_BYTES } from './memory-archive'
import { BlobReader, BlobWriter, ZipReader, configure, type Entry, type FileEntry } from '@zip.js/zip.js'

// Our own worker already keeps this off the main thread; zip.js's workers would
// add a second hop. Native DecompressionStream does the inflating.
configure({ useWebWorkers: false })

/**
 * CBZ through zip.js. Only the central directory and the requested entry are
 * read (BlobReader slices the File), so a page costs the same whatever the
 * archive's size and no extraction cache is needed.
 */
export class ZipArchive {
  private reader: ZipReader<Blob>
  private byPath = new Map<string, FileEntry>()

  constructor(file: Blob) {
    this.reader = new ZipReader(new BlobReader(file))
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
