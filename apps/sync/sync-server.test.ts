import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error plain JavaScript, no types
import { addressKey, createSyncServer, networkKey } from './sync-server.mjs'

const ID = 'a'.repeat(64)
const ID2 = 'b'.repeat(64)
const blob = (fill = 1, size = 64) => Buffer.concat([Buffer.from('PFS1'), Buffer.alloc(size, fill)])

let cleanup: (() => void)[] = []
afterEach(() => { for (const f of cleanup.splice(0)) f() })

async function start(opts: Record<string, unknown> = {}) {
  const data = mkdtempSync(join(tmpdir(), 'pf-sync-'))
  const svc = await createSyncServer({ data, ...opts })
  await new Promise<void>(r => svc.server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(svc.server.address() as AddressInfo).port}`
  cleanup.push(() => { svc.server.close(); rmSync(data, { recursive: true, force: true }) })
  const req = (path: string, init: RequestInit = {}) => fetch(base + path, init)
  const put = (id: string, body: Buffer, headers: Record<string, string>) => req(`/sync/v1/blob/${id}`, { method: 'PUT', body, headers })
  return { svc, data, req, put }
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

    const full = await start({ maxBlobs: 1 })
    expect((await full.put(ID, blob(), { 'If-None-Match': '*' })).status).toBe(201)
    expect((await full.put(ID2, blob(), { 'If-None-Match': '*' })).status).toBe(507)
    const health = await (await full.req('/sync/health')).json()
    expect(health.status).toBe('degraded')
    expect(health.degraded).toEqual(['Room for new sync codes: full'])
  })

  it('caps hold when many saves arrive at once (security review)', async () => {
    const { put } = await start({ maxBlobs: 3, newIdsPerHour: 100, newIdsPerHourNetwork: 100 })
    const ids = Array.from({ length: 12 }, (_, i) => i.toString(16).padStart(64, '0'))
    const results = await Promise.all(ids.map(id => put(id, blob(), { 'If-None-Match': '*' })))
    expect(results.filter(r => r.status === 201)).toHaveLength(3)

    const bytes = await start({ maxTotal: 300, newIdsPerHour: 100, newIdsPerHourNetwork: 100 })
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

    const again = await createSyncServer({ data, maxBlobs: 1 })
    await new Promise<void>(r => again.server.listen(0, '127.0.0.1', r))
    cleanup.push(() => again.server.close())
    expect((await again.health()).status).toBe('ok')
  })
})
