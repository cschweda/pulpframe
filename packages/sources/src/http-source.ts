/**
 * A read-only library served over HTTP: the demo library (phase 1 step 7),
 * served by the dev server now and by the droplet later. The folder holds the
 * comic files and a manifest.json listing them, so nothing has to list a
 * directory over HTTP:
 *
 *   { "name": "PulpFrame demo", "credits": ["…"], "comics": [{ "path": "a/b.cbz", "size": 123, "mtime": 1700000000000 }] }
 */
import { type FileEntry, type LibraryRef, type LibrarySource, type WalkProgress, formatFromName } from './library-source'

export interface HttpManifest {
  name: string
  /** Shown with the library: licences and attributions (CC-BY needs them). */
  credits?: string[]
  comics: Array<{ path: string, size: number, mtime: number }>
}

/** Where the libraries are remembered (localStorage in the app). */
export interface KeyValue { getItem(key: string): string | null, setItem(key: string, value: string): void }

interface Saved extends LibraryRef { url: string }

const KEY = 'pulpframe-http-libraries'

export class HttpSource implements LibrarySource {
  readonly kind = 'http' as const
  private manifests = new Map<string, Promise<HttpManifest>>()

  constructor(
    /** The folder to add when pickLibrary is called (ends with "/"). */
    private readonly defaultUrl: string,
    private readonly storage: KeyValue,
    private readonly fetcher: typeof fetch = (...a) => fetch(...a),
  ) {}

  private saved(): Saved[] {
    try { return JSON.parse(this.storage.getItem(KEY) ?? '[]') as Saved[] } catch { return [] }
  }

  private save(list: Saved[]) {
    this.storage.setItem(KEY, JSON.stringify(list))
  }

  private urlOf(ref: LibraryRef): string {
    const s = this.saved().find(l => l.id === ref.id)
    if (!s) throw new Error(`${ref.name} isn't an http library here`)
    return s.url
  }

  async list(): Promise<LibraryRef[]> {
    return this.saved().map(({ url: _, ...ref }) => ref)
  }

  /** Add the library at `url` (by default the demo). Adding one twice returns the first. */
  async pickLibrary(name?: string, url = this.defaultUrl): Promise<LibraryRef | null> {
    const base = url.endsWith('/') ? url : `${url}/`
    const existing = this.saved().find(l => l.url === base)
    if (existing) return this.strip(existing)
    const manifest = await this.manifest(base)
    const ref: Saved = { id: `http-${crypto.randomUUID()}`, name: name ?? manifest.name, kind: 'http', addedAt: new Date().toISOString(), url: base }
    this.save([...this.saved(), ref])
    return this.strip(ref)
  }

  private strip({ url: _, ...ref }: Saved): LibraryRef {
    return ref
  }

  async access(): Promise<'granted'> {
    return 'granted'
  }

  async reconnect(refs: LibraryRef[]): Promise<string[]> {
    return refs.map(r => r.id)
  }

  /** The library's credits, from its manifest. */
  async credits(ref: LibraryRef): Promise<string[]> {
    return (await this.manifest(this.urlOf(ref))).credits ?? []
  }

  private manifest(base: string): Promise<HttpManifest> {
    let m = this.manifests.get(base)
    if (!m) {
      m = (async () => {
        const res = await this.fetcher(`${base}manifest.json`, { cache: 'no-cache' })
        if (!res.ok) throw new Error(`No library at ${base} (${res.status})`)
        return checkManifest(await res.json(), base)
      })()
      m.catch(() => this.manifests.delete(base))
      this.manifests.set(base, m)
    }
    return m
  }

  async *walk(ref: LibraryRef, onProgress?: (p: WalkProgress) => void): AsyncIterable<FileEntry> {
    const base = this.urlOf(ref)
    this.manifests.delete(base) // a rescan reads the manifest again
    const m = await this.manifest(base)
    let found = 0
    for (const c of m.comics) {
      const name = c.path.slice(c.path.lastIndexOf('/') + 1)
      const format = formatFromName(name)
      if (!format) continue
      found++
      onProgress?.({ filesSeen: found, comicsFound: found, currentDir: c.path.includes('/') ? c.path.slice(0, c.path.lastIndexOf('/')) : '' })
      yield { relPath: c.path, name, format, size: c.size, mtime: c.mtime }
    }
  }

  async open(ref: LibraryRef, relPath: string): Promise<File> {
    const base = this.urlOf(ref)
    const entry = (await this.manifest(base)).comics.find(c => c.path === relPath)
    if (!entry) throw new Error(`${relPath} isn't in this library`)
    const url = base + relPath.split('/').map(encodeURIComponent).join('/')
    const res = await this.fetcher(url)
    if (!res.ok) throw new Error(`Couldn't download ${relPath} (${res.status})`)
    const blob = await res.blob()
    return new File([blob], relPath.slice(relPath.lastIndexOf('/') + 1), { lastModified: entry?.mtime ?? 0, type: blob.type })
  }

  async openImages(): Promise<File[]> {
    throw new Error('Image folders aren\'t supported in http libraries')
  }

  async rename(ref: LibraryRef, name: string): Promise<LibraryRef> {
    const list = this.saved().map(l => l.id === ref.id ? { ...l, name: name.trim() || l.name } : l)
    this.save(list)
    return this.strip(list.find(l => l.id === ref.id)!)
  }

  async remove(ref: LibraryRef): Promise<void> {
    this.save(this.saved().filter(l => l.id !== ref.id))
  }
}

/** The most comics one manifest may list. */
const MAX_MANIFEST_COMICS = 100_000

/** A path inside the library: plain names joined by "/", no "..", ".", empty or over-long parts. */
export function isSafeLibraryPath(path: unknown): path is string {
  if (typeof path !== 'string' || !path || path.length > 1024) return false
  return path.split('/').every(p => p !== '' && p !== '.' && p !== '..' && p.length <= 255 && !/[\\\u0000-\u001f]/.test(p))
}

/**
 * A manifest checked field by field (red/blue audit, D5): a tampered one can't
 * point outside the library's folder, break the scan with wrong types, or list
 * millions of comics. Comics with a bad entry are left out.
 */
export function checkManifest(json: unknown, base = ''): HttpManifest {
  const m = json as Partial<HttpManifest> | null
  if (!m || typeof m !== 'object' || !Array.isArray(m.comics)) throw new Error(`${base}manifest.json has no comics list`)
  if (m.comics.length > MAX_MANIFEST_COMICS) throw new Error(`${base}manifest.json lists over ${MAX_MANIFEST_COMICS} comics`)
  const num = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0
  return {
    name: typeof m.name === 'string' ? m.name.slice(0, 200) : 'Library',
    comics: m.comics.filter(c => c && isSafeLibraryPath(c.path) && num(c.size) && num(c.mtime)),
    ...(Array.isArray(m.credits) ? { credits: m.credits.filter((c): c is string => typeof c === 'string').slice(0, 100).map(c => c.slice(0, 1000)) } : {}),
  }
}
