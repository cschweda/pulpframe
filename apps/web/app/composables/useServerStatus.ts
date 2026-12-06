/**
 * The sync service's health, shared by the status light (ServerStatus.vue) and
 * the status page. One poll for the whole app, however many lights are shown.
 */
export interface HealthSystem { id: string, label: string, ok: boolean | null, state: string }
export interface Health { status: 'ok' | 'degraded', version: string, uptime: string, systems: HealthSystem[], degraded: string[] }

const OK_MS = 60_000
const RETRY_MS = 3_000
const FAST_RETRIES = 5
const TIMEOUT_MS = 5_000

const status = ref<'unknown' | 'ok' | 'degraded' | 'down'>('unknown')
const health = ref<Health | null>(null)
const checkedAt = ref<Date | null>(null)
let watchers = 0
let timer: ReturnType<typeof setTimeout> | undefined
let failures = 0
let probing = false

async function probe() {
  if (probing) return
  probing = true
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    let res: Response
    try {
      res = await fetch(`${syncBase()}health`, { cache: 'no-store', signal: ctrl.signal })
    } catch {
      return down()
    }
    if (!res.ok) return res.status >= 500 ? down() : unknown()
    const h = checkHealth(await res.json().catch(() => null))
    if (h) {
      health.value = h
      status.value = h.status
      failures = 0
    } else {
      unknown()
    }
  } finally {
    clearTimeout(t)
    checkedAt.value = new Date()
    probing = false
  }
}
/**
 * The health check's answer, checked field by field: only short strings, at
 * most 20 systems, so a broken or hostile answer can't break or stretch the
 * page (red/blue audit 2). Null if it isn't a health report.
 */
export function checkHealth(j: unknown): Health | null {
  if (!j || typeof j !== 'object') return null
  const h = j as Record<string, unknown>
  if ((h.status !== 'ok' && h.status !== 'degraded') || !Array.isArray(h.systems)) return null
  const text = (v: unknown) => typeof v === 'string' ? (v.length > 80 ? `${v.slice(0, 80)}…` : v) : ''
  const systems = h.systems.slice(0, 20).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && typeof (x as Record<string, unknown>).label === 'string')
    .map((x, i) => ({ id: `${i}-${text(x.id)}`, label: text(x.label), ok: typeof x.ok === 'boolean' ? x.ok : null, state: text(x.state) }))
  const degraded = Array.isArray(h.degraded) ? h.degraded.slice(0, 20).filter(d => typeof d === 'string').map(text) : []
  return { status: h.status, version: text(h.version), uptime: text(h.uptime), systems, degraded }
}

function down() {
  status.value = 'down'
  health.value = null
  failures++
}
function unknown() {
  status.value = 'unknown'
  health.value = null
}

function schedule() {
  clearTimeout(timer)
  if (!watchers) return
  const fast = status.value !== 'ok' && status.value !== 'degraded' && failures > 0 && failures <= FAST_RETRIES
  timer = setTimeout(async () => {
    if (document.visibilityState === 'visible') await probe()
    schedule()
  }, fast ? RETRY_MS : OK_MS)
}

export function useServerStatus() {
  return {
    status: readonly(status), health: readonly(health), checkedAt: readonly(checkedAt),
    /** Start polling (the first caller starts it; the last unwatch stops it). */
    watch() {
      if (!import.meta.client) return
      watchers++
      if (watchers === 1) void probe().then(schedule)
    },
    unwatch() {
      watchers = Math.max(0, watchers - 1)
      if (!watchers) clearTimeout(timer)
    },
    /** Check now (the status page's button). */
    refresh: () => probe().then(schedule),
  }
}
