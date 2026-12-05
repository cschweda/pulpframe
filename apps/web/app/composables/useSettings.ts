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
}

export const DEFAULT_READER: ReaderSettings = { fit: 'page', spread: 'single', wideAlone: true, background: 'dark' }

const reader = ref<ReaderSettings>({ ...DEFAULT_READER })
let loaded = false

export function useSettings() {
  const cat = useCatalog()

  async function load() {
    const s = cat.store()
    if (!s || loaded) return
    const rows = await s.query<{ value_json: string }>(`SELECT value_json FROM settings WHERE key = 'reader'`)
    if (rows[0]) {
      try { reader.value = { ...DEFAULT_READER, ...JSON.parse(rows[0].value_json) as Partial<ReaderSettings> } } catch {}
    }
    loaded = true
  }

  async function setReader(patch: Partial<ReaderSettings>) {
    reader.value = { ...reader.value, ...patch }
    const s = cat.store()
    if (s) await s.exec(`INSERT INTO settings (key, value_json) VALUES ('reader', ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json`, [JSON.stringify(reader.value)])
  }

  return { reader: readonly(reader), load, setReader }
}
