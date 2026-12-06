/**
 * Sync (Phase 5 step 4): this computer's side. Off until the user turns it on
 * in Settings; until then the app never contacts the sync service.
 *
 * When on, it syncs when the app opens, a few seconds after the catalog
 * changes (leaving the reader, marking a comic read), every five minutes while
 * the app is in view, and when the network comes back. The code is kept in
 * the database's settings table, so a backup carries it too.
 */
import { SyncError, deleteSynced, makeSyncCode, normalizeSyncCode, syncOnce, type SyncResult } from '@pulpframe/store'

/** Where the service is: this site's /sync/, or pulpframe.com's from the desktop app. */
export function syncBase(): string {
  const configured = useRuntimeConfig().public.syncUrl as string
  return configured || (isDesktop() ? 'https://pulpframe.com/sync/' : '/sync/')
}

/** The settings row: the code, and the highest revision seen under it (sync.ts: an older copy isn't merged). */
interface SyncSetting { code: string, seen?: number }

const code = ref<string | null>(null)
const state = ref<'off' | 'idle' | 'syncing' | 'error'>('off')
const lastSync = ref<Date | null>(null)
const lastResult = ref<SyncResult | null>(null)
const error = ref('')
let seen = 0
let started = false
let running: Promise<SyncResult | null> | null = null
/**
 * Counts up whenever the code changes (on, off, joined, deleted): a sync that
 * started under an older one ends without touching anything (red/blue audit 2).
 */
let generation = 0
let again = false
let debounce: ReturnType<typeof setTimeout> | undefined
let timer: ReturnType<typeof setInterval> | undefined

export function useSync() {
  const cat = useCatalog()

  async function load() {
    const s = cat.store()
    if (!s) return
    const [row] = await s.query<{ value_json: string }>(`SELECT value_json FROM settings WHERE key = 'sync'`)
    let saved: string | null = null
    let parsed: SyncSetting | null = null
    try {
      parsed = row ? JSON.parse(row.value_json) as SyncSetting : null
      saved = parsed ? normalizeSyncCode(parsed.code) : null
    } catch {}
    if (saved !== code.value) generation++
    code.value = saved
    seen = saved && Number.isSafeInteger(parsed?.seen) ? parsed!.seen! : 0
    state.value = saved ? (state.value === 'off' ? 'idle' : state.value) : 'off'
  }

  async function writeSetting(value: string | null) {
    const s = cat.store()
    if (!s) throw new Error('PulpFrame’s database isn’t open in this tab')
    if (value) await s.exec(`INSERT INTO settings (key, value_json) VALUES ('sync', ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json`, [JSON.stringify({ code: value, seen } satisfies SyncSetting)])
    else await s.exec(`DELETE FROM settings WHERE key = 'sync'`)
  }

  async function saveCode(value: string | null) {
    generation++
    again = false
    seen = 0
    await writeSetting(value)
    code.value = value
    state.value = value ? 'idle' : 'off'
    lastSync.value = null
    lastResult.value = null
    error.value = ''
  }

  /** Sync now; a sync already running is followed by one more, not run twice at once. */
  async function syncNow(): Promise<SyncResult | null> {
    if (running) { again = true; return running }
    const s = cat.store()
    if (!s || !code.value || cat.db.value !== 'owner') return null
    const mine = generation
    const current = () => mine === generation
    running = (async () => {
      state.value = 'syncing'
      try {
        // A fetch that gives up once the code has changed, so nothing is saved under a code that's gone.
        const fetcher: typeof fetch = (input, init) => current() ? fetch(input, init) : Promise.reject(new SyncError('sync was turned off'))
        const r = await syncOnce(s, code.value!, `${syncBase()}v1/`, { seen, fetcher })
        if (!current()) return null
        if (r.revision > seen) { seen = r.revision; await writeSetting(code.value) }
        lastSync.value = new Date()
        lastResult.value = r
        error.value = ''
        state.value = 'idle'
        if (r.updated) cat.changed()
        return r
      } catch (e) {
        if (!current()) return null
        error.value = e instanceof SyncError ? e.message : `sync failed: ${(e as Error).message}`
        state.value = 'error'
        return null
      } finally {
        running = null
        if (again) { again = false; void syncNow() }
      }
    })()
    return running
  }

  /** Sync once the app is open, and keep syncing (see the top of this file). Called once, by the layout. */
  function start() {
    if (started || !import.meta.client) return
    started = true
    watch(cat.db, async (d) => {
      if (d !== 'owner') return
      await load()
      if (code.value) void syncNow()
    }, { immediate: true })
    // A catalog change (progress saved on leaving the reader, a comic marked read): sync a little later.
    watch(cat.version, () => {
      if (!code.value) return
      clearTimeout(debounce)
      debounce = setTimeout(() => { void syncNow() }, 5000)
    })
    timer = setInterval(() => { if (code.value && document.visibilityState === 'visible') void syncNow() }, 5 * 60_000)
    window.addEventListener('online', () => { if (code.value) void syncNow() })
  }

  /** Turn sync on with a new code: this computer's progress is saved under it (in the background: the code shows at once). */
  async function turnOn(): Promise<string> {
    const fresh = makeSyncCode()
    await saveCode(fresh)
    void syncNow()
    return fresh
  }

  /** Wait for a sync that's running to end (it ends quickly once the code has changed). */
  async function settle() {
    while (running) await running.catch(() => null)
  }

  /** Turn sync on with a code from another computer. Says whether anything was stored under it. */
  async function join(typed: string): Promise<SyncResult | null> {
    const value = normalizeSyncCode(typed)
    await saveCode(value)
    return syncNow()
  }

  /** Stop syncing on this computer. What's stored stays, for the other computers. */
  async function turnOff() {
    await saveCode(null)
    await settle()
  }

  /** Delete what's stored under the code from the service, and stop syncing here. */
  async function forget() {
    const gone = code.value
    if (!gone) return
    // Stop syncing first, and let a sync that's running end, so it can't save again after the delete.
    await saveCode(null)
    await settle()
    try {
      await deleteSynced(gone, `${syncBase()}v1/`)
    } catch (e) {
      // Not deleted: sync stays on, as it was.
      await saveCode(gone)
      throw e
    }
  }

  return {
    code: readonly(code), state: readonly(state), lastSync: readonly(lastSync), lastResult: readonly(lastResult), error: readonly(error),
    start, load, syncNow, turnOn, join, turnOff, forget,
    stop: () => clearInterval(timer),
  }
}
