/**
 * A comic file on the desktop app's disk (Phase 4), read in byte ranges over
 * the app's `pulpfile:` protocol. It acts like the parts of `File` the
 * readers use: `size`, `name`, `lastModified`, a lazy `slice()`, and
 * `arrayBuffer()`, which fetches only that range. So a scan still reads 128 KB
 * and the ZIP directory, not the whole comic.
 *
 * It isn't a real Blob: browser APIs that take one (createImageBitmap,
 * `new Blob([...])`, an `<img>` URL) need `toBlob()` first. Posted to a worker
 * it arrives as plain data; `reviveFile` turns it back into a RangeFile.
 */
export class RangeFile {
  readonly kind = 'range-file' as const

  constructor(
    /** The whole file's URL. */
    readonly url: string,
    readonly name: string,
    /** Bytes in this view of the file. */
    readonly size: number,
    readonly lastModified: number,
    readonly type = '',
    /** Where this view starts in the file. */
    readonly start = 0,
  ) {}

  /** Same arguments as Blob.slice; no bytes are read. */
  slice(start = 0, end = this.size, type = ''): RangeFile {
    const clamp = (n: number) => Math.min(Math.max(n < 0 ? this.size + n : n, 0), this.size)
    const a = clamp(start)
    const b = Math.max(clamp(end), a)
    return new RangeFile(this.url, this.name, b - a, this.lastModified, type, this.start + a)
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    if (this.size === 0) return new ArrayBuffer(0)
    const res = await fetch(this.url, { headers: { Range: `bytes=${this.start}-${this.start + this.size - 1}` } })
    if (res.status !== 206 && res.status !== 200) throw new Error(`Couldn't read ${this.name} (${res.status}${res.status === 404 ? `: ${await res.text()}` : ''})`)
    const buf = await res.arrayBuffer()
    // A server that ignores ranges sends the whole file.
    const out = res.status === 200 && buf.byteLength !== this.size ? buf.slice(this.start, this.start + this.size) : buf
    if (out.byteLength !== this.size) throw new Error(`${this.name} changed while it was being read`)
    return out
  }

  async bytes(): Promise<Uint8Array<ArrayBuffer>> {
    return new Uint8Array(await this.arrayBuffer())
  }

  async text(): Promise<string> {
    return new TextDecoder().decode(await this.arrayBuffer())
  }

  /** The bytes as a real Blob (read now). */
  async toBlob(type = this.type): Promise<Blob> {
    return new Blob([await this.arrayBuffer()], { type })
  }
}

/** A comic file: picked in the browser (File) or on the desktop app's disk (RangeFile). */
export type ComicFile = File | RangeFile

export function isRangeFile(x: unknown): x is RangeFile {
  return typeof x === 'object' && x !== null && (x as RangeFile).kind === 'range-file' && typeof (x as RangeFile).url === 'string'
}

/** After postMessage a RangeFile is plain data: make it a RangeFile again. Anything else is returned as it is. */
export function reviveFile<T>(x: T): T | RangeFile {
  if (!isRangeFile(x) || x instanceof RangeFile) return x
  const d = x as RangeFile
  return new RangeFile(d.url, d.name, d.size, d.lastModified, d.type, d.start)
}

/** A real Blob, for APIs that need one. A Blob is returned as it is. */
export async function toBlob(x: Blob | RangeFile, type?: string): Promise<Blob> {
  return isRangeFile(x) ? reviveFile(x).toBlob(type) : x
}
