/**
 * Issue metadata (design.md §5): from ComicInfo.xml when the file has one,
 * otherwise guessed from the file and folder names. Never written back.
 */

export interface NameMetadata {
  series: string | null
  /** As printed, without leading zeros: "12", "0", "12.1". */
  number: string | null
  volume: number | null
  year: number | null
  title: string | null
}

export interface ComicInfo {
  series?: string
  number?: string
  volume?: number
  year?: number
  title?: string
  publisher?: string
  summary?: string
  writer?: string
  penciller?: string
  pageCount?: number
  /** Manga = YesAndRightToLeft. */
  rtl?: boolean
}

export type IssueMetadata = NameMetadata & Pick<ComicInfo, 'publisher' | 'summary' | 'writer' | 'penciller'> & { rtl: boolean }

const ARCHIVE_EXT = /\.(cbz|cbr|cb7|cbt|zip|rar|7z|pdf)$/i
const isYear = (n: number) => n >= 1900 && n <= 2099
const normNumber = (s: string) => s.replace(/^0+(?=\d)/, '')

function clean(s: string): string {
  return s.replace(/\s+/g, ' ').replace(/^[\s\-–#:,]+|[\s\-–#:,]+$/g, '').trim()
}

/** Series, number, volume, year and title from a file name (and its folder, for bare numbers). */
export function parseFileName(fileName: string, relPath?: string): NameMetadata {
  // Disk names are short; a longer one (from a manifest) is cut, so the regexes below stay quick.
  fileName = fileName.slice(0, 512)
  relPath = relPath?.slice(-2048)
  let s = fileName.replace(ARCHIVE_EXT, '')
  let year: number | null = null
  // (1971), (Hillman 1950), [Fiction House], (c2c), (Scanner-Group): years are kept, the rest dropped.
  s = s.replace(/[([]([^)\]]*)[)\]]/g, (_, inner: string) => {
    const y = inner.match(/\b(19\d\d|20\d\d)\b/)
    if (y && year === null) year = Number(y[1])
    return ' '
  })
  s = s.replace(/_/g, ' ')
  // Dots as word separators only when there are no spaces (Conan.the.Barbarian.025).
  // A dot between digits stays when it's a decimal issue number (12.1), not "025.1973".
  if (!s.trim().includes(' ') && /\w\.\w/.test(s)) s = s.replace(/\.(?!\d{1,2}(?:\.|$))/g, ' ')
  let title: string | null = null
  const dash = s.split(/\s+[-–]\s+/)
  if (dash.length > 1 && /\d/.test(dash[0]!)) {
    s = dash[0]!
    title = clean(dash.slice(1).join(' - ')) || null
  }
  let volume: number | null = null
  s = s.replace(/\bv(?:ol(?:ume)?)?\.?\s*(\d{1,4})\b/i, (_, v: string) => { volume = Number(v); return ' ' })
  // A trailing year after an issue number: "Conan the Barbarian 025 1973".
  s = s.replace(/(\d)\s+(19\d\d|20\d\d)\s*$/, (_, d: string, y: string) => { if (year === null) year = Number(y); return d })
  let number: string | null = null
  const m = s.match(/(?:#\s*|\b(?:ep|episode|issue|no\.?)\s*|\s|^)(\d+(?:\.\d+)?)\s*$/i)
  if (m) {
    const bare = !/^\s*#/.test(m[0]) && !/^\s*(ep|episode|issue|no)/i.test(m[0])
    // "Weird Tales 1934": a bare trailing 1900–2099 with no year yet is the year, not issue #1934.
    if (bare && year === null && /^\d{4}$/.test(m[1]!) && isYear(Number(m[1])) && s.slice(0, m.index).trim()) year = Number(m[1])
    else number = normNumber(m[1]!)
    s = s.slice(0, m.index)
  }
  let series = clean(s.replace(/\b(issue|ep|episode|no\.?)\s*$/i, '')) || null
  if (!series && relPath) {
    const parts = relPath.split('/')
    const folder = parts.at(-2)
    if (folder) series = clean(folder.replace(/[([][^)\]]*[)\]]/g, ' ').replace(/_/g, ' ')) || null
  }
  if (series && number === null && year === null && /^\d{4}$/.test(series) && isYear(Number(series))) series = null
  return { series, number, volume, year, title }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' }
function decode(s: string): string {
  const cdata = s.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/)
  if (cdata) return cdata[1]!
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1))
      // Not a character (too big, or half a surrogate pair): the replacement character (red/blue audit, A8).
      return n > 0x10FFFF || (n >= 0xD800 && n <= 0xDFFF) ? '\uFFFD' : String.fromCodePoint(n)
    }
    return ENTITIES[e] ?? all
  })
}

/** The largest ComicInfo.xml read; real ones, page list included, are a few KB. */
export const MAX_COMICINFO = 1 << 20
/** The longest field kept (a summary is the long one). */
const MAX_FIELD = 16_384

/**
 * The catalog's fields from a ComicInfo.xml (a flat file: no XML parser needed, and it runs in workers and Node).
 * One linear pass per field, so a hostile file can't make it slow (red/blue audit, D4 and A2).
 */
export function parseComicInfo(xml: string): ComicInfo {
  if (xml.length > MAX_COMICINFO || !/<ComicInfo[\s>]/.test(xml)) return {}
  const field = (tag: string): string | undefined => {
    const open = xml.indexOf(`<${tag}>`)
    if (open === -1) return undefined
    const start = open + tag.length + 2
    const end = xml.indexOf(`</${tag}>`, start)
    if (end === -1 || end - start > MAX_FIELD) return undefined
    const v = decode(xml.slice(start, end)).trim()
    return v || undefined
  }
  const int = (tag: string, ok: (n: number) => boolean = () => true): number | undefined => {
    const v = field(tag)
    const n = v && /^\d+$/.test(v) ? Number(v) : Number.NaN
    return Number.isFinite(n) && ok(n) ? n : undefined
  }
  const out: ComicInfo = {}
  const set = <K extends keyof ComicInfo>(k: K, v: ComicInfo[K] | undefined) => { if (v !== undefined) out[k] = v }
  set('series', field('Series'))
  const num = field('Number')
  set('number', num && (/^\d/.test(num) ? normNumber(num) : num))
  set('volume', int('Volume'))
  set('year', int('Year', n => n >= 1800 && n <= 2999))
  set('title', field('Title'))
  set('publisher', field('Publisher'))
  set('summary', field('Summary'))
  set('writer', field('Writer'))
  set('penciller', field('Penciller'))
  set('pageCount', int('PageCount'))
  const manga = field('Manga')
  if (manga) out.rtl = manga === 'YesAndRightToLeft'
  return out
}

/** What the catalog stores: ComicInfo field by field, then the file name. */
export function issueMetadata(fileName: string, relPath: string, comicInfoXml?: string | null): IssueMetadata {
  const n = parseFileName(fileName, relPath)
  const c = comicInfoXml ? parseComicInfo(comicInfoXml) : {}
  return {
    series: c.series ?? n.series,
    number: c.number ?? n.number,
    volume: c.volume ?? n.volume,
    year: c.year ?? n.year,
    title: c.title ?? n.title,
    publisher: c.publisher,
    summary: c.summary,
    writer: c.writer,
    penciller: c.penciller,
    rtl: c.rtl ?? false,
  }
}
