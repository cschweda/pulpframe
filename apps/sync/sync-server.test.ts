import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error plain JavaScript, no types
import { addressKey, createSyncServer, networkKey } from './sync-server.mjs'

const ID = 'a'.repeat(64)
const ID2 = 'b'.repeat(64)
const blob = (fill = 1, size = 64) => Buffer.concat([Buffer.from('PFS1'), Buffer.alloc(size, fill)])

let cleanup: (() => void)[] = []
afterEach(() => { for (const f of cleanup.splice(0)) f() })
/** The networks' hash key, which the service keeps next to its data folder. */
const keyOf = (data: string) => join(dirname(data), `.${basename(data)}.key`)

async function start(opts: Record<string, unknown> = {}) {
  const data = mkdtempSync(join(tmpdir(), 'pf-sync-'))
  const svc = await createSyncServer({ data, ...opts })
  await new Promise<void>(r => svc.server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(svc.server.address() as AddressInfo).port}`
  cleanup.push(() => { svc.server.close(); rmSync(data, { recursive: true, force: true }); rmSync(keyOf(data), { force: true }) })
  const req = (path: string, init: RequestInit = {}) => fetch(base + path, init)
  const put = (id: string, body: Buffer, headers: Record<string, string>) => req(`/sync/v1/blob/${id}`, { method: 'PUT', body, headers })
  const port = (svc.server.address() as AddressInfo).port
  return { svc, data, req, put, port }
}

describe('sync service', () => {
  it('stores, returns and replaces a blob, refusing a stale save', async () => {
    const { req, put } = await start()
    expect((await req(`/sync/v1/blob/${ID}`)).status).toBe(404)

    const first = await put(ID, blob(1), { 'If-None-Match': '*' })
    expect(first.status).toBe(201)
    const tag1 = first.headers.get('etag')!

    const got = await req(`/sync/v1/blob/${ID}`)
    expect(got.status).toBe(200)
    expect(got.headers.get('etag')).toBe(tag1)
    expect(Buffer.from(await got.arrayBuffer())).toEqual(blob(1))

    // A second "new" save under the same ID loses: another computer got there first.
    expect((await put(ID, blob(2), { 'If-None-Match': '*' })).status).toBe(412)

    const second = await put(ID, blob(2), { 'If-Match': tag1 })
    expect(second.status).toBe(200)
    // The first computer, still holding tag1, is told it's behind, with the current tag.
    const stale = await put(ID, blob(3), { 'If-Match': tag1 })
    expect(stale.status).toBe(412)
    expect(stale.headers.get('etag')).toBe(second.headers.get('etag'))

    expect((await req(`/sync/v1/blob/${ID}`, { method: 'DELETE' })).status).toBe(204)
    expect((await req(`/sync/v1/blob/${ID}`)).status).toBe(404)
  })

  it('two computers saving at once: exactly one wins', async () => {
    const { put } = await start()
    const tag = (await put(ID, blob(1), { 'If-None-Match': '*' })).headers.get('etag')!
    const results = await Promise.all([put(ID, blob(2), { 'If-Match': tag }), put(ID, blob(3), { 'If-Match': tag })])
    expect(results.map(r => r.status).sort()).toEqual([200, 412])
  })

  it('refuses what isn’t a sealed blob, a bad ID, a save without a version, and an oversized blob', async () => {
    const { req, put } = await start({ maxBlob: 1024 })
    expect((await put(ID, Buffer.from('hello world, not sealed at all......'), { 'If-None-Match': '*' })).status).toBe(400)
    expect((await put('../../etc/passwd'.padEnd(64, 'x'), blob(), { 'If-None-Match': '*' })).status).toBe(404)
    expect((await put('A'.repeat(64), blob(), { 'If-None-Match': '*' })).status).toBe(400)
    expect((await put(ID, blob(), {})).status).toBe(428)
    expect((await put(ID, blob(1, 4096), { 'If-None-Match': '*' })).status).toBe(413)
    expect((await req('/sync/v1/blob/')).status).toBe(404)
  })

  it('limits requests and new sync codes per address, and caps the total', async () => {
    const limited = await start({ requestsPerMinute: 5 })
    const codes = await Promise.all(Array.from({ length: 7 }, () => limited.req(`/sync/v1/blob/${ID}`)))
    expect(codes.filter(r => r.status === 429).length).toBe(2)

    const fresh = await start({ newIdsPerHour: 2 })
    const ids = ['1', '2', '3'].map(c => c.repeat(64))
    const made = []
    for (const id of ids) made.push((await fresh.put(id, blob(), { 'If-None-Match': '*' })).status)
    expect(made).toEqual([201, 201, 429])

    const full = await start({ maxBlobs: 1, newIdRoom: 1 })
    expect((await full.put(ID, blob(), { 'If-None-Match': '*' })).status).toBe(201)
    expect((await full.put(ID2, blob(), { 'If-None-Match': '*' })).status).toBe(507)
    const health = await (await full.req('/sync/health')).json()
    expect(health.status).toBe('degraded')
    expect(health.degraded).toEqual(['Room for new sync codes: full'])
  })

  it('caps hold when many saves arrive at once (security review)', async () => {
    const { put } = await start({ maxBlobs: 3, newIdRoom: 1, newIdsPerHour: 100, newIdsPerHourNetwork: 100 })
    const ids = Array.from({ length: 12 }, (_, i) => i.toString(16).padStart(64, '0'))
    const results = await Promise.all(ids.map(id => put(id, blob(), { 'If-None-Match': '*' })))
    expect(results.filter(r => r.status === 201)).toHaveLength(3)

    const bytes = await start({ maxTotal: 300, newIdRoom: 1, newIdsPerHour: 100, newIdsPerHourNetwork: 100 })
    const many = await Promise.all(ids.map(id => bytes.put(id, blob(1, 100), { 'If-None-Match': '*' })))
    expect(many.filter(r => r.status === 201)).toHaveLength(2) // 104 bytes each: two fit under 300
  })

  it('limits new sync codes from everyone together, and the health check too (security review)', async () => {
    const all = await start({ newIdsPerHour: 100, newIdsPerHourNetwork: 100, newIdsPerHourTotal: 2 })
    const made = []
    for (const c of ['1', '2', '3']) made.push((await all.put(c.repeat(64), blob(), { 'If-None-Match': '*' })).status)
    expect(made).toEqual([201, 201, 429])

    const h = await start({ requestsPerMinute: 3 })
    const codes = await Promise.all(Array.from({ length: 5 }, () => h.req('/sync/health')))
    expect(codes.map(r => r.status).filter(s => s === 429)).toHaveLength(2)
  })

  it('limits new sync codes per network, so one network can’t use up everyone’s (security review)', async () => {
    const net = await start({ newIdsPerHour: 100, newIdsPerHourNetwork: 2, newIdsPerHourTotal: 1000 })
    const made = []
    for (const c of ['1', '2', '3']) made.push((await net.put(c.repeat(64), blob(), { 'If-None-Match': '*' })).status)
    expect(made).toEqual([201, 201, 429])
    expect(networkKey('203.0.113.9')).toBe('203.0.113.0/24')
    expect(networkKey('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1::/48')
    expect(networkKey('2001:db8:1:ffff::1')).toBe('2001:db8:1::/48')
  })

  it('counts an IPv6 address by its /64 network (security review)', () => {
    expect(addressKey('203.0.113.9')).toBe('203.0.113.9')
    expect(addressKey('::ffff:203.0.113.9')).toBe('203.0.113.9')
    expect(addressKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64')
    expect(addressKey('2001:db8:1:2::1')).toBe('2001:db8:1:2::/64')
    expect(addressKey('2001:0db8:0001:0002:ffff::9')).toBe('2001:db8:1:2::/64')
    expect(addressKey('2001:db8::1')).toBe('2001:db8:0:0::/64')
    expect(addressKey('::1')).toBe('0:0:0:0::/64')
  })

  it('reports its health without any user data', async () => {
    const { req, put } = await start()
    await put(ID, blob(), { 'If-None-Match': '*' })
    const res = await req('/sync/health')
    const text = await res.text()
    expect(res.status).toBe(200)
    expect(text).not.toContain(ID)
    const h = JSON.parse(text)
    expect(h.status).toBe('ok')
    expect(h.systems.map((s: { id: string }) => s.id)).toEqual(['service', 'storage', 'capacity'])
  })

  it('answers the desktop app’s origin only', async () => {
    const { req } = await start()
    const ok = await req(`/sync/v1/blob/${ID}`, { method: 'OPTIONS', headers: { Origin: 'tauri://localhost' } })
    expect(ok.status).toBe(204)
    expect(ok.headers.get('access-control-allow-origin')).toBe('tauri://localhost')
    const evil = await req(`/sync/v1/blob/${ID}`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } })
    expect(evil.status).toBe(403)
    const get = await req('/sync/health', { headers: { Origin: 'https://evil.example' } })
    expect(get.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('removes blobs nobody has saved for a long time, and remembers sizes across restarts', async () => {
    let clock = Date.now()
    const { svc, data, put } = await start({ now: () => clock })
    await put(ID, blob(), { 'If-None-Match': '*' })
    await svc.expire()
    expect(readdirSync(join(data, 'aa'))).toEqual([ID])
    clock += 401 * 24 * 3600_000
    await svc.expire()
    expect(readdirSync(join(data, 'aa'))).toEqual([])

    const again = await createSyncServer({ data, maxBlobs: 1, newIdRoom: 1 })
    await new Promise<void>(r => again.server.listen(0, '127.0.0.1', r))
    cleanup.push(() => again.server.close())
    expect((await again.health()).status).toBe('ok')
  })

  // --- Red/blue audit 2 (the sync service) ---

  /** A PUT whose body is sent only in part and never finished: resolves with the status, or 'no answer'. */
  function halfPut(port: number, id: string, headers: Record<string, string>, ms = 1500): Promise<number | 'no answer'> {
    return new Promise((resolve) => {
      const r = request({ port, method: 'PUT', path: `/sync/v1/blob/${id}`, headers: { 'Content-Length': '4000', ...headers } }, (res) => { resolve(res.statusCode!); res.resume(); r.destroy() })
      r.on('error', () => {})
      r.write(Buffer.alloc(100, 1))
      setTimeout(() => { resolve('no answer'); r.destroy() }, ms)
    })
  }

  it('refuses a save that can’t succeed before reading its body (audit 2, S1)', async () => {
    const { put, port } = await start()
    const tag = (await put(ID, blob(1), { 'If-None-Match': '*' })).headers.get('etag')!
    expect(await halfPut(port, ID, { 'If-Match': '"stale"' })).toBe(412)
    expect(await halfPut(port, ID, { 'If-None-Match': '*' })).toBe(412)
    expect(await halfPut(port, ID2, { 'If-Match': tag })).toBe(412)
  })

  it('caps the upload bytes held in memory at once (audit 2, S1)', async () => {
    const { port } = await start({ maxInflight: 6000 })
    const first = halfPut(port, ID, { 'If-None-Match': '*' }, 1000) // holds 4000 bytes, never finishes
    await new Promise(r => setTimeout(r, 100))
    expect(await halfPut(port, ID2, { 'If-None-Match': '*' })).toBe(503)
    expect(await first).toBe('no answer')
  })

  it('limits requests per network, so an IPv6 /48’s many /64s don’t multiply the rate (audit 2, S1)', async () => {
    const { req } = await start({ requestsPerMinute: 100, requestsPerMinuteNetwork: 5 })
    const codes = []
    for (let i = 1; i <= 7; i++) codes.push((await req(`/sync/v1/blob/${ID}`, { headers: { 'X-Real-IP': `2001:db8:1:${i}::1` } })).status)
    expect(codes.filter(c => c === 429)).toHaveLength(2)
  })

  it('gives each network a share of the storage, kept across a restart (audit 2, S2)', async () => {
    const opts = { maxBytesPerNetwork: 250, newIdsPerHourNetwork: 3 }
    const { svc, data, put } = await start(opts)
    const a = { 'X-Real-IP': '192.0.2.10' }
    const tag = (await put(ID, blob(1), { ...a, 'If-None-Match': '*' })).headers.get('etag')!
    // Growing a blob by updates counts against the network that made it.
    const grown = await put(ID, blob(2, 250), { ...a, 'If-Match': tag })
    expect(grown.status).toBe(507)
    expect((await put(ID2, blob(1), { ...a, 'If-None-Match': '*' })).status).toBe(201)
    // Another network isn't held back.
    expect((await put('c'.repeat(64), blob(1), { 'X-Real-IP': '198.51.100.7', 'If-None-Match': '*' })).status).toBe(201)

    // A restart forgives nothing: the share and the hour's new codes are remembered.
    await svc.flushState()
    svc.server.close()
    const again = await createSyncServer({ data, ...opts })
    await new Promise<void>(r => again.server.listen(0, '127.0.0.1', r))
    cleanup.push(() => again.server.close())
    const base = `http://127.0.0.1:${(again.server.address() as AddressInfo).port}`
    const put2 = (id: string, body: Buffer, headers: Record<string, string>) => fetch(`${base}/sync/v1/blob/${id}`, { method: 'PUT', body, headers })
    expect((await put2('d'.repeat(64), blob(1, 200), { ...a, 'If-None-Match': '*' })).status).toBe(507)
    expect((await put2('d'.repeat(64), blob(1), { ...a, 'If-None-Match': '*' })).status).toBe(201)
    expect((await put2('e'.repeat(64), blob(1), { ...a, 'If-None-Match': '*' })).status).toBe(429)
  })

  it('keeps room back for existing sync codes when the service fills (audit 2, S2)', async () => {
    const { put, req } = await start({ maxBlobs: 10, newIdRoom: 0.5, newIdsPerHour: 100, newIdsPerHourNetwork: 100 })
    const ids = Array.from({ length: 6 }, (_, i) => (i + 1).toString(16).repeat(64))
    const made = []
    for (const id of ids) made.push((await put(id, blob(), { 'If-None-Match': '*' })).status)
    expect(made).toEqual([201, 201, 201, 201, 201, 507])
    const tag = (await req(`/sync/v1/blob/${ids[0]}`)).headers.get('etag')!
    expect((await put(ids[0]!, blob(2, 500), { 'If-Match': tag })).status).toBe(200)
  })

  it('keeps the free-disk floor for saves that grow a blob, too (audit 2, S3)', async () => {
    const { svc, data, put } = await start()
    const tag = (await put(ID, blob(1), { 'If-None-Match': '*' })).headers.get('etag')!
    svc.server.close()
    const tight = await createSyncServer({ data, minFreeBytes: Number.MAX_SAFE_INTEGER })
    await new Promise<void>(r => tight.server.listen(0, '127.0.0.1', r))
    cleanup.push(() => tight.server.close())
    const base = `http://127.0.0.1:${(tight.server.address() as AddressInfo).port}`
    const res = await fetch(`${base}/sync/v1/blob/${ID}`, { method: 'PUT', body: blob(2, 1000), headers: { 'If-Match': tag } })
    expect(res.status).toBe(507)
    // Shrinking (or keeping the size) needs no room.
    expect((await fetch(`${base}/sync/v1/blob/${ID}`, { method: 'PUT', body: blob(3), headers: { 'If-Match': tag } })).status).toBe(200)
  })

  it('never removes a blob saved while the expiry sweep runs (audit 2, S4)', async () => {
    const { svc, data, put, req } = await start({ newIdsPerHour: 100, newIdsPerHourNetwork: 100, maxBytesPerNetwork: 1 << 30 })
    let lost = 0
    for (let i = 0; i < 20; i++) {
      const id = i.toString(16).padStart(2, '0').repeat(32)
      const tag = (await put(id, blob(1), { 'If-None-Match': '*' })).headers.get('etag')!
      const old = new Date(Date.now() - 401 * 24 * 3600_000)
      utimesSync(join(data, id.slice(0, 2), id), old, old)
      // The sweep starts while the save is being written (it checks the file's age, then waits for the lock).
      const saving = put(id, blob(2, 2_000_000), { 'If-Match': tag })
      await new Promise(r => setTimeout(r, 4 + (i % 5) * 2))
      const [saved] = await Promise.all([saving, svc.expire()])
      if (saved.status === 200 && (await req(`/sync/v1/blob/${id}`)).status === 404) lost++
    }
    expect(lost).toBe(0)
  })

  it('clears what a crash left half-written (audit 2, S5)', async () => {
    const data = mkdtempSync(join(tmpdir(), 'pf-sync-'))
    cleanup.push(() => rmSync(data, { recursive: true, force: true }))
    mkdirSync(join(data, 'aa'))
    writeFileSync(join(data, 'aa', `${ID}.1234.tmp`), Buffer.alloc(1000))
    writeFileSync(join(data, '.probe-1234'), 'ok')
    writeFileSync(join(data, 'state.json.1234.tmp'), '{')
    const svc = await createSyncServer({ data })
    cleanup.push(() => { svc.server.close(); rmSync(keyOf(data), { force: true }) })
    expect(readdirSync(join(data, 'aa'))).toEqual([])
    expect(existsSync(join(data, '.probe-1234'))).toBe(false)
    expect(existsSync(join(data, 'state.json.1234.tmp'))).toBe(false)
  })

  it('writes no networks to disk, only their keyed hashes, and hashes an older state.json (audit 2 follow-up)', async () => {
    const data = mkdtempSync(join(tmpdir(), 'pf-sync-'))
    cleanup.push(() => { rmSync(data, { recursive: true, force: true }); rmSync(keyOf(data), { force: true }) })
    // A state.json from 0.2.0's first release, with a real network in it.
    mkdirSync(join(data, 'cc'))
    writeFileSync(join(data, 'cc', 'c'.repeat(64)), blob(1))
    writeFileSync(join(data, 'state.json'), JSON.stringify({ owners: { ['c'.repeat(64)]: '192.0.2.0/24' }, networks: { '192.0.2.0/24': [Date.now()] }, newIdsTotal: [] }))
    const svc = await createSyncServer({ data, maxBytesPerNetwork: 100 })
    await new Promise<void>(r => svc.server.listen(0, '127.0.0.1', r))
    cleanup.push(() => svc.server.close())
    const base = `http://127.0.0.1:${(svc.server.address() as AddressInfo).port}`
    const put = (id: string, ip: string) => fetch(`${base}/sync/v1/blob/${id}`, { method: 'PUT', body: blob(2), headers: { 'X-Real-IP': ip, 'If-None-Match': '*' } })
    expect((await put(ID, '203.0.113.9')).status).toBe(201)
    await svc.flushState()
    const state = readFileSync(join(data, 'state.json'), 'utf8')
    expect(state).not.toMatch(/203\.0\.113|192\.0\.2|\//)
    // The key is outside the data folder, readable by the service alone.
    expect(existsSync(keyOf(data))).toBe(true)
    expect(statSync(keyOf(data)).mode & 0o077).toBe(0)
    // The old blob is still charged to its network: a second one from there goes over its share.
    expect((await put(ID2, '192.0.2.77')).status).toBe(507)
  })

  it('answers 413 to an oversized chunked body, rather than dropping the connection (audit 2, S7)', async () => {
    const { port } = await start({ maxBlob: 1024 })
    const status = await new Promise<number | string>((resolve) => {
      const r = request({ port, method: 'PUT', path: `/sync/v1/blob/${ID}`, headers: { 'If-None-Match': '*', 'Transfer-Encoding': 'chunked' } }, res => resolve(res.statusCode!))
      r.on('error', e => resolve(`error: ${e.message}`))
      for (let i = 0; i < 10; i++) r.write(Buffer.alloc(1024, 1))
      r.end()
    })
    expect(status).toBe(413)
  })

  it('says how long it has been up only roughly (audit 2)', async () => {
    const { req } = await start()
    expect((await (await req('/sync/health')).json()).uptime).toBe('under an hour')
  })
})

