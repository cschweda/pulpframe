/** App settings, kept in the database's settings table (design.md §5) as JSON per key. */

export type FitMode = 'page' | 'width' | 'height' | 'actual'
export type SpreadMode = 'single' | 'spread'

export interface ReaderSettings {
  fit: FitMode
  spread: SpreadMode
  /** Show a wide page (a two-page spread scanned as one image) on its own, even in spread mode. */
  wideAlone: boolean
  /** The page background. */
  background: 'dark' | 'black' | 'light'
  /**
   * Letter and number keys as shortcuts (V, E, F, H, L, +, −, 0). Off for
   * speech input, where a spoken word can type them (WCAG 2.1.4). Arrows,
   * Page Up/Down, Home, End, Space and Escape always work.
   */
  letterKeys: boolean
}

export const DEFAULT_READER: ReaderSettings = { fit: 'page', spread: 'single', wideAlone: true, background: 'dark', letterKeys: true }

export interface StorageSettings {
  /** The extracted-page cache's limit, in GB (design.md §14 #4). */
  cacheLimitGb: number
}
export const DEFAULT_STORAGE: StorageSettings = { cacheLimitGb: 2 }

/**
 * Settings as stored, checked key by key: a value that isn't one of the
 * allowed ones (from a hand-made backup, say) falls back to the default
 * (red/blue audit, D6).
 */
export function cleanReader(raw: unknown): ReaderSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const pick = <T>(v: unknown, allowed: readonly T[], d: T): T => (allowed.includes(v as T) ? v as T : d)
  return {
    fit: pick(r.fit, ['page', 'width', 'height', 'actual'] as const, DEFAULT_READER.fit),
    spread: pick(r.spread, ['single', 'spread'] as const, DEFAULT_READER.spread),
    wideAlone: typeof r.wideAlone === 'boolean' ? r.wideAlone : DEFAULT_READER.wideAlone,
    background: pick(r.background, ['dark', 'black', 'light'] as const, DEFAULT_READER.background),
    letterKeys: typeof r.letterKeys === 'boolean' ? r.letterKeys : DEFAULT_READER.letterKeys,
  }
}
export function cleanStorage(raw: unknown): StorageSettings {
  const gb = (raw as { cacheLimitGb?: unknown } | null)?.cacheLimitGb
  return { cacheLimitGb: typeof gb === 'number' && Number.isFinite(gb) && gb >= 0 && gb <= 64 ? gb : DEFAULT_STORAGE.cacheLimitGb }
}

const reader = ref<ReaderSettings>({ ...DEFAULT_READER })
const storage = ref<StorageSettings>({ ...DEFAULT_STORAGE })
let loaded = false

export function useSettings() {
  const cat = useCatalog()

  async function load() {
    const s = cat.store()
    if (!s || loaded) return
    const rows = await s.query<{ key: string, value_json: string }>(`SELECT key, value_json FROM settings WHERE key IN ('reader', 'storage')`)
    for (const r of rows) {
      try {
        if (r.key === 'reader') reader.value = cleanReader(JSON.parse(r.value_json))
        else storage.value = cleanStorage(JSON.parse(r.value_json))
      } catch {}
    }
    loaded = true
    void cat.reader().setCacheLimit(storage.value.cacheLimitGb * 1024 ** 3)
  }

  /** Read settings again (after a backup is restored). */
  async function reload() {
    loaded = false
    reader.value = { ...DEFAULT_READER }
    storage.value = { ...DEFAULT_STORAGE }
    await load()
  }

  async function save(key: string, value: unknown) {
    const s = cat.store()
    if (s) await s.exec(`INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json`, [key, JSON.stringify(value)])
  }

  async function setStorage(patch: Partial<StorageSettings>) {
    storage.value = { ...storage.value, ...patch }
    await save('storage', storage.value)
    return cat.reader().setCacheLimit(storage.value.cacheLimitGb * 1024 ** 3)
  }

  async function setReader(patch: Partial<ReaderSettings>) {
    reader.value = { ...reader.value, ...patch }
    await save('reader', reader.value)
  }

  return { reader: readonly(reader), storage: readonly(storage), load, reload, setReader, setStorage }
}
