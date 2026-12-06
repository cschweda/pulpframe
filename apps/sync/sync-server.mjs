/**
 * PulpFrame's sync service (Phase 5 step 4; design.md §14, decision 1).
 *
 * What it holds: one encrypted blob per sync code, under an anonymous ID. The
 * app derives both the ID and the encryption key from the code on the user's
 * own computer; this service never sees the code, the key, or anything it
 * could read. A blob is a user's reading progress, sealed (see
 * packages/store/src/sync.ts); here it is only bytes.
 *
 *   GET    /sync/health          the status light: ok or degraded, no user data
 *   GET    /sync/v1/blob/:id     the blob, with its ETag; 404 if there is none
 *   PUT    /sync/v1/blob/:id     replace it: If-Match "<etag>" (or If-None-Match: * for a new one);
 *                                412, with the current ETag, if another computer saved first
 *   DELETE /sync/v1/blob/:id     forget it
 *
 * Abuse limits, since anyone can write: a request rate per address and per
 * network, a small number of new IDs per address and network per hour, a size
 * cap per blob, a share of the storage per network, a cap on uploads held in
 * memory at once, and caps on the number of blobs and their total size, with
 * room kept back so a full service still takes saves from existing IDs. Blobs
 * nobody has saved for 400 days are removed. Nothing about a request is logged
 * but its outcome counts; the limits' state is kept in state.json so a restart
 * doesn't forgive anyone. state.json holds no addresses, not even networks:
 * each network is written as a keyed hash, whose key lives outside the data
 * folder, so a copy of the data alone can't say where anyone synced from.
 *
 * No dependencies: Node's http, fs and crypto.
 */
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, open, readdir, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { basename, dirname, join } from 'node:path'

export const VERSION = '0.2.0'
/** A sealed blob starts with these bytes (packages/store/src/sync.ts). */
const MAGIC = Buffer.from('PFS1')
const MIN_BLOB = MAGIC.length + 12 + 16
const ID = /^[0-9a-f]{64}$/
const DAY = 24 * 3600_000

export const DEFAULTS = {
  maxBlob: 4 << 20, // a sealed, compressed progress file; 100,000 comics is about 2 MB
  maxBlobs: 50_000,
  maxTotal: 4 * 1024 ** 3,
  requestsPerMinute: 120, // per address
  requestsPerMinuteNetwork: 600, // per network (an IPv4 /24, an IPv6 /48): its many /64s don't multiply the rate
  newIdsPerHour: 10, // per address (an IPv6 address counts by its /64 network)
  newIdsPerHourNetwork: 30, // per network: an IPv4 /24, an IPv6 /48 (one home or office allocation)
  newIdsPerHourTotal: 3000, // from everyone together: a backstop, logged when reached, not the limit normally met
  maxAddresses: 100_000, // addresses the rate limits remember at once
  maxBytesPerNetwork: 64 << 20, // what the blobs first saved from one network may hold together
  maxBlobsPerNetwork: 500,
  newIdRoom: 0.9, // new IDs only while the service is under this share of maxBlobs and maxTotal; existing IDs may use the rest
  maxInflight: 64 << 20, // upload bytes held in memory at once, from everyone
  expireDays: 400,
  minFreeBytes: 1024 ** 3, // below this the health check says degraded, and new blobs are refused
  // The desktop app's web views (Tauri), the only other origins allowed.
  corsOrigins: ['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost'],
}

/**
 * The service, not yet listening. `data` is the folder blobs live in.
 * `trustProxy`: take the client's address from X-Real-IP (set by Nginx) when the
 * request comes from this machine. `keyFile`: the key for the networks'
 * hashes, made on first start; by default next to the data folder, not in it.
 */
export async function createSyncServer({ data, trustProxy = true, now = () => Date.now(), keyFile, ...limits } = {}) {
  const opt = { ...DEFAULTS, ...limits }
  await mkdir(data, { recursive: true })

  // --- Networks are known only by a keyed hash (red/blue audit 2, follow-up review).
  const keyPath = keyFile ?? join(dirname(data), `.${basename(data)}.key`)
  let netSecret = await readFile(keyPath).catch(() => null)
  if (!netSecret || netSecret.length < 32) {
    netSecret = randomBytes(32)
    await writeFile(keyPath, netSecret, { mode: 0o600 })
  }
  /** A network's stand-in: what the limits count by, in memory and in state.json. */
  const netId = net => createHmac('sha256', netSecret).update(net).digest('hex').slice(0, 32)
  /** state.json from before this: real networks (they contain a '/') become their hash. */
  const pseudonymous = k => k.includes('/') ? netId(k) : k
  const started = now()
  const counts = { reads: 0, writes: 0, conflicts: 0, deletes: 0, refused: 0 }

  // --- What's stored: sizes by ID, so the caps need no disk walk per request.
  const sizes = new Map()
  let total = 0
  for (const dir of await readdir(data).catch(() => [])) {
    // A health probe's file, or a half-written state.json, left by a crash.
    if (dir.startsWith('.probe-') || dir.endsWith('.tmp')) { await rm(join(data, dir), { force: true }).catch(() => {}); continue }
    if (!/^[0-9a-f]{2}$/.test(dir)) continue
    for (const name of await readdir(join(data, dir)).catch(() => [])) {
      // A half-written save left by a crash (a clean stop leaves none): not counted, so it goes.
      if (name.endsWith('.tmp')) { await rm(join(data, dir, name), { force: true }).catch(() => {}); continue }
      if (!ID.test(name)) continue
      const s = await stat(join(data, dir, name)).catch(() => null)
      if (s) { sizes.set(name, s.size); total += s.size }
    }
  }
  const pathOf = id => join(data, id.slice(0, 2), id)
  const etagOf = buf => `"${createHash('sha256').update(buf).digest('hex').slice(0, 32)}"`
  /** ETags by ID, learnt on reading or saving, so a stale save is refused without reading anything. */
  const etags = new Map()
  async function currentTag(id) {
    if (!sizes.has(id)) return null
    let tag = etags.get(id)
    if (!tag) {
      const buf = await readFile(pathOf(id)).catch(() => null)
      if (!buf) return null
      tag = etagOf(buf)
      etags.set(id, tag)
    }
    return tag
  }

  // --- Each network's share: blobs are charged to the network that first saved them.
  const statePath = join(data, 'state.json')
  const saved = await readFile(statePath, 'utf8').then(JSON.parse).catch(() => ({}))
  const owners = new Map(Object.entries(saved.owners ?? {}).filter(([id, net]) => sizes.has(id) && typeof net === 'string').map(([id, net]) => [id, pseudonymous(net)]))
  const netUse = new Map() // network key -> { bytes, blobs }
  const use = net => netUse.get(net) ?? netUse.set(net, { bytes: 0, blobs: 0 }).get(net)
  for (const [id, net] of owners) { const u = use(net); u.bytes += sizes.get(id); u.blobs++ }

  // --- One write at a time per ID (a single process, so a promise chain is enough).
  const locks = new Map()
  async function locked(id, fn) {
    const prev = locks.get(id) ?? Promise.resolve()
    let release
    const mine = new Promise(r => { release = r })
    const chain = prev.then(() => mine)
    locks.set(id, chain)
    await prev
    try { return await fn() } finally {
      release()
      if (locks.get(id) === chain) locks.delete(id)
    }
  }

  // --- Rate limits: requests per address and per network, in memory; new IDs per
  // address, network and in all, with the network and total counts kept in state.json.
  const buckets = new Map() // address key -> { tokens, at, newIds: [times] }
  const netBuckets = new Map() // network key -> { tokens, at }
  let newIdsTotal = (saved.newIdsTotal ?? []).filter(x => typeof x === 'number') // times of new IDs from everyone, this past hour
  const networks = new Map(Object.entries(saved.networks ?? {}).filter(([, v]) => Array.isArray(v)).map(([n, v]) => [pseudonymous(n), v])) // network key -> times of new IDs from it, this past hour
  let warned = 0
  function take(map, key, rate) {
    let b = map.get(key)
    const t = now()
    if (!b) {
      // Full: forget the one heard from longest ago (Map keeps insertion order; reuse re-inserts).
      if (map.size >= opt.maxAddresses) map.delete(map.keys().next().value)
      b = { tokens: rate, at: t, newIds: [] }
    } else {
      map.delete(key)
    }
    map.set(key, b)
    b.tokens = Math.min(rate, b.tokens + (t - b.at) / 60_000 * rate)
    b.at = t
    return b
  }
  const sweep = setInterval(() => {
    const t = now()
    for (const m of [buckets, netBuckets]) for (const [a, b] of m) if (t - b.at > 3600_000) m.delete(a)
    for (const [n, times] of networks) if (!times.some(x => t - x < 3600_000)) networks.delete(n)
  }, 600_000)
  sweep.unref()

  // state.json: written a moment after a change, atomically, one write at a time.
  let stateTimer = null
  let stateWrite = Promise.resolve()
  function writeState() {
    const t = now()
    const recent = v => v.filter(x => t - x < 3600_000)
    const body = JSON.stringify({
      owners: Object.fromEntries(owners),
      networks: Object.fromEntries([...networks].map(([n, v]) => [n, recent(v)]).filter(([, v]) => v.length)),
      newIdsTotal: recent(newIdsTotal),
    })
    const tmp = `${statePath}.${randomUUID()}.tmp`
    stateWrite = stateWrite.then(() => writeFile(tmp, body).then(() => rename(tmp, statePath)))
      .catch(() => rm(tmp, { force: true }).catch(() => {}))
    return stateWrite
  }
  function saveState() {
    if (stateTimer) return
    stateTimer = setTimeout(() => { stateTimer = null; void writeState() }, 1000)
    stateTimer.unref?.()
  }
  /** Write state.json now (on stopping, and in tests). */
  function flushState() {
    if (stateTimer) { clearTimeout(stateTimer); stateTimer = null }
    return writeState()
  }

  // --- Blobs nobody has saved for opt.expireDays go, once a day.
  async function expire() {
    const cutoff = now() - opt.expireDays * DAY
    for (const id of [...sizes.keys()]) {
      const s = await stat(pathOf(id)).catch(() => null)
      if (!s || s.mtimeMs >= cutoff) continue
      // Checked again inside the lock: a save may have landed since.
      await locked(id, async () => {
        const again = await stat(pathOf(id)).catch(() => null)
        if (again && again.mtimeMs < cutoff) await removeBlob(id)
      })
    }
  }
  const expiry = setInterval(() => { void expire().catch(() => {}) }, DAY)
  expiry.unref()

  async function removeBlob(id) {
    if (!sizes.has(id)) return false
    await rm(pathOf(id), { force: true })
    total -= sizes.get(id)
    const net = owners.get(id)
    if (net) { const u = use(net); u.bytes -= sizes.get(id); u.blobs--; owners.delete(id); saveState() }
    sizes.delete(id)
    etags.delete(id)
    return true
  }

  async function freeBytes() {
    try { const s = await statfs(data); return s.bavail * s.bsize } catch { return null }
  }
  async function writable() {
    const probe = join(data, `.probe-${randomUUID()}`)
    try { await writeFile(probe, 'ok'); await rm(probe, { force: true }); return true } catch { return false }
  }

  // The disk checks behind the health report run at most every 10 seconds.
  let healthCache = null
  async function health() {
    const t = now()
    if (!healthCache || t - healthCache.at > 10_000) healthCache = { at: t, report: computeHealth() }
    const report = await healthCache.report
    return { ...report, uptime: uptimeText(now() - started) }
  }
  async function computeHealth() {
    const [canWrite, free] = await Promise.all([writable(), freeBytes()])
    const roomy = free === null ? null : free >= opt.minFreeBytes
    const underCaps = roomForNew(0)
    const systems = [
      { id: 'service', label: 'Sync service', ok: true, state: 'running' },
      { id: 'storage', label: 'Storage', ok: canWrite && roomy !== false, state: !canWrite ? 'not writable' : roomy === false ? 'low on space' : 'writable' },
      { id: 'capacity', label: 'Room for new sync codes', ok: underCaps, state: underCaps ? 'available' : 'full' },
    ]
    return {
      status: systems.every(s => s.ok !== false) ? 'ok' : 'degraded',
      version: VERSION,
      uptime: uptimeText(now() - started),
      systems,
      degraded: systems.filter(s => s.ok === false).map(s => `${s.label}: ${s.state}`),
    }
  }

  /** Whether a new ID of `bytes` fits in the share kept for new IDs. */
  function roomForNew(bytes) {
    return sizes.size < Math.floor(opt.maxBlobs * opt.newIdRoom) && total + bytes <= opt.maxTotal * opt.newIdRoom
  }

  function send(res, status, body, headers = {}) {
    const isJson = body !== undefined && !Buffer.isBuffer(body)
    const payload = body === undefined ? undefined : isJson ? Buffer.from(JSON.stringify(body)) : body
    res.writeHead(status, {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(payload ? { 'Content-Type': isJson ? 'application/json' : 'application/octet-stream', 'Content-Length': payload.length } : {}),
      ...headers,
    })
    res.end(payload)
  }
  const refuse = (res, status, error, headers) => { counts.refused++; send(res, status, { error }, headers) }

  function readBody(req, limit) {
    return new Promise((resolve, reject) => {
      const declared = Number(req.headers['content-length'])
      if (declared > limit) { reject(Object.assign(new Error('too big'), { status: 413 })); req.resume(); return }
      const parts = []
      let size = 0
      let over = false
      req.on('data', (c) => {
        if (over) return // drained and dropped, so the 413 gets through
        size += c.length
        if (size > limit) { over = true; parts.length = 0; reject(Object.assign(new Error('too big'), { status: 413 })) } else parts.push(c)
      })
      req.on('end', () => resolve(Buffer.concat(parts)))
      req.on('error', reject)
    })
  }

  function clientAddress(req) {
    const remote = req.socket.remoteAddress ?? ''
    const local = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1'
    const real = req.headers['x-real-ip']
    return trustProxy && local && typeof real === 'string' && real ? real : remote
  }

  let inflight = 0

  function save(req, res, id, body, b, ifMatch, ifNone, cors) {
    return locked(id, async () => {
      const exists = sizes.has(id)
      const tag = await currentTag(id)
      if (ifNone === '*' ? exists : ifMatch !== tag) {
        counts.conflicts++
        return send(res, 412, { error: 'another computer saved first' }, { ...cors, ...(tag ? { ETag: tag } : {}) })
      }
      const before = sizes.get(id)
      const grow = body.length - (before ?? 0)
      const free = grow > 0 ? await freeBytes() : null
      // From here to the reservation there's no await: the checks and the
      // counting happen together, so saves arriving at once can't all pass
      // a cap that only one of them fits under.
      const t = now()
      const net = netId(networkKey(clientAddress(req)))
      const owner = exists ? owners.get(id) : net
      if (free !== null && free - grow < opt.minFreeBytes) return refuse(res, 507, 'the sync service is full', cors)
      if (!exists) {
        b.newIds = b.newIds.filter(x => t - x < 3600_000)
        newIdsTotal = newIdsTotal.filter(x => t - x < 3600_000)
        if (b.newIds.length >= opt.newIdsPerHour) return refuse(res, 429, 'too many new sync codes from here; try again later', { ...cors, 'Retry-After': '3600' })
        const netIds = (networks.get(net) ?? []).filter(x => t - x < 3600_000)
        if (netIds.length >= opt.newIdsPerHourNetwork) return refuse(res, 429, 'too many new sync codes from your network; try again later', { ...cors, 'Retry-After': '3600' })
        if (newIdsTotal.length >= opt.newIdsPerHourTotal) {
          if (t - warned > 3600_000) { warned = t; console.warn(`sync: ${opt.newIdsPerHourTotal} new sync codes in an hour; new ones refused until it passes`) }
          return refuse(res, 429, 'too many new sync codes right now; try again later', { ...cors, 'Retry-After': '3600' })
        }
        networks.delete(net)
        if (networks.size >= opt.maxAddresses) networks.delete(networks.keys().next().value)
        networks.set(net, netIds)
        if (!roomForNew(body.length)) return refuse(res, 507, 'the sync service is full', cors)
        if (use(net).blobs >= opt.maxBlobsPerNetwork) return refuse(res, 507, 'your network has used its share of the sync service', cors)
      }
      if (total + grow > opt.maxTotal) return refuse(res, 507, 'the sync service is full', cors)
      if (owner && grow > 0 && use(owner).bytes + grow > opt.maxBytesPerNetwork) return refuse(res, 507, 'your network has used its share of the sync service', cors)
      // Reserve: counted now, given back if the write fails.
      total += grow
      sizes.set(id, body.length)
      if (owner) { const u = use(owner); u.bytes += grow; if (!exists) { u.blobs++; owners.set(id, owner) } }
      if (!exists) { b.newIds.push(t); newIdsTotal.push(t); networks.get(net)?.push(t); saveState() }
      const tmp = `${pathOf(id)}.${randomUUID()}.tmp`
      try {
        await mkdir(join(data, id.slice(0, 2)), { recursive: true })
        const fh = await open(tmp, 'w')
        try { await fh.writeFile(body); await fh.sync() } finally { await fh.close() }
        await rename(tmp, pathOf(id))
      } catch (e) {
        total -= grow
        if (owner) { const u = use(owner); u.bytes -= grow; if (!exists) { u.blobs--; owners.delete(id) } }
        if (before === undefined) sizes.delete(id)
        else sizes.set(id, before)
        await rm(tmp, { force: true }).catch(() => {})
        throw e
      }
      const newTag = etagOf(body)
      etags.set(id, newTag)
      counts.writes++
      return send(res, exists ? 200 : 201, { saved: true }, { ...cors, ETag: newTag })
    })
  }

  async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://sync')
    const origin = req.headers.origin
    const cors = typeof origin === 'string' && opt.corsOrigins.includes(origin)
      ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin', 'Access-Control-Expose-Headers': 'ETag' }
      : {}

    if (req.method === 'OPTIONS') {
      if (!cors['Access-Control-Allow-Origin']) return send(res, 403, { error: 'origin not allowed' })
      return send(res, 204, undefined, {
        ...cors,
        'Access-Control-Allow-Methods': 'GET, PUT, DELETE',
        'Access-Control-Allow-Headers': 'Content-Type, If-Match, If-None-Match',
        'Access-Control-Max-Age': '600',
      })
    }

    const addr = clientAddress(req)
    const b = take(buckets, addressKey(addr), opt.requestsPerMinute)
    const nb = take(netBuckets, netId(networkKey(addr)), opt.requestsPerMinuteNetwork)
    if (b.tokens < 1 || nb.tokens < 1) return refuse(res, 429, 'too many requests; try again in a minute', { ...cors, 'Retry-After': '60', Connection: 'close' })
    b.tokens -= 1
    nb.tokens -= 1

    if (url.pathname === '/sync/health' && req.method === 'GET') return send(res, 200, await health(), cors)

    const m = /^\/sync\/v1\/blob\/([^/]+)$/.exec(url.pathname)
    if (!m) return send(res, 404, { error: 'not found' }, cors)
    const id = m[1]
    if (!ID.test(id)) return refuse(res, 400, 'bad id', cors)

    if (req.method === 'GET') {
      counts.reads++
      const buf = await readFile(pathOf(id)).catch(() => null)
      if (!buf) return send(res, 404, { error: 'nothing saved under this code' }, cors)
      const tag = etagOf(buf)
      if (sizes.has(id)) etags.set(id, tag)
      return send(res, 200, buf, { ...cors, ETag: tag })
    }

    if (req.method === 'PUT') {
      const ifMatch = req.headers['if-match']
      const ifNone = req.headers['if-none-match']
      const close = { ...cors, Connection: 'close' } // refused before the body is read: don't keep reading it
      if (!ifMatch && ifNone !== '*') return refuse(res, 428, 'If-Match or If-None-Match: * is required', close)
      // A save that can't succeed is refused before its body is read (it may be 4 MB).
      const known = sizes.has(id) ? etags.get(id) : null
      if ((ifNone === '*' && sizes.has(id)) || (ifMatch && !sizes.has(id)) || (ifMatch && known && ifMatch !== known)) {
        counts.conflicts++
        return send(res, 412, { error: 'another computer saved first' }, { ...close, ...(known ? { ETag: known } : {}) })
      }
      // Uploads held in memory at once, from everyone, are capped.
      const declared = Number(req.headers['content-length'])
      const hold = Number.isFinite(declared) && declared >= 0 ? Math.min(declared, opt.maxBlob) : opt.maxBlob
      if (inflight + hold > opt.maxInflight) return refuse(res, 503, 'busy; try again in a moment', { ...close, 'Retry-After': '10' })
      inflight += hold
      let body
      try {
        try { body = await readBody(req, opt.maxBlob) } catch (e) { return refuse(res, e.status ?? 400, e.status === 413 ? 'too big' : 'bad request', close) }
        if (body.length < MIN_BLOB || !body.subarray(0, MAGIC.length).equals(MAGIC)) return refuse(res, 400, 'not a sealed PulpFrame blob', cors)
        return await save(req, res, id, body, b, ifMatch, ifNone, cors)
      } finally {
        inflight -= hold
      }
    }

    if (req.method === 'DELETE') {
      return locked(id, async () => {
        counts.deletes++
        await removeBlob(id)
        return send(res, 204, undefined, cors)
      })
    }

    return send(res, 405, { error: 'method not allowed' }, { ...cors, Allow: 'GET, PUT, DELETE' })
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(() => { if (!res.headersSent) send(res, 500, { error: 'internal error' }); else res.destroy() })
  })
  server.requestTimeout = 30_000
  server.headersTimeout = 10_000
  server.on('close', () => { clearInterval(sweep); clearInterval(expiry) })
  return { server, counts, health, expire, flushState }
}

/**
 * The key an address is rate-limited under: an IPv4 address as it is, an IPv6
 * address by its /64 network (one connection usually has a whole /64 to pick from).
 */
export function addressKey(addr) {
  const a = String(addr).replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, '')
  if (!a.includes(':')) return a
  const [head, tail = ''] = a.split('::')
  const h = head ? head.split(':') : []
  const t = tail ? tail.split(':') : []
  const groups = a.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h
  return `${groups.slice(0, 4).map(g => (parseInt(g, 16) || 0).toString(16)).join(':')}::/64`
}

/** The wider network an address belongs to: an IPv4 /24, an IPv6 /48. */
export function networkKey(addr) {
  const k = addressKey(addr)
  if (k.endsWith('::/64')) return `${k.split(':').slice(0, 3).join(':')}::/48`
  return `${k.split('.').slice(0, 3).join('.')}.0/24`
}

/** Roughly: to the hour, so the health check doesn't say to the second when it restarted. */
function uptimeText(ms) {
  const h = Math.floor(ms / 3600_000)
  const d = Math.floor(h / 24)
  return d ? `${d}d ${h % 24}h` : h ? `${h}h` : 'under an hour'
}
