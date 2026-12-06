/** Red/blue audit A9 and A7: a worker that dies or hangs fails its requests and is replaced. */
import { describe, expect, it } from 'vitest'
import { ComicReader } from './client'

class FakeWorker {
  static made: FakeWorker[] = []
  onmessage: ((ev: MessageEvent) => void) | null = null
  onerror: ((ev: ErrorEvent) => void) | null = null
  onmessageerror: (() => void) | null = null
  posted: Array<{ op: string, reqId: number }> = []
  terminated = false
  constructor() { FakeWorker.made.push(this) }
  postMessage(m: { op: string, reqId: number }) { this.posted.push(m) }
  terminate() { this.terminated = true }
  reply(reqId: number, result: unknown) { this.onmessage?.({ data: { reqId, ok: true, result } } as MessageEvent) }
}

const reader = (inspectTimeout = 60_000) => {
  FakeWorker.made = []
  return new ComicReader({ createWorker: () => new FakeWorker() as unknown as Worker, inspectTimeout })
}

describe('ComicReader worker recovery', () => {
  it('fails what was waiting when the worker dies, and works again after', async () => {
    const r = reader()
    const waiting = r.inspect(new File(['x'], 'a.cbz'))
    const w1 = FakeWorker.made[0]!
    w1.onerror?.({ preventDefault() {} } as ErrorEvent)
    await expect(waiting).rejects.toThrow(/stopped/)
    expect(w1.terminated).toBe(true)
    const w2 = FakeWorker.made[1]!
    const next = r.cacheInfo()
    w2.reply(w2.posted.at(-1)!.reqId, { bytes: 0, limit: 1, comics: 0 })
    await expect(next).resolves.toEqual({ bytes: 0, limit: 1, comics: 0 })
  })

  it('skips a file the worker spends too long on', async () => {
    const r = reader(30)
    void r.setCacheLimit(5).catch(() => {}) // never answered; remembered for the new worker
    const slow = r.inspect(new File(['x'], 'a.cbz'))
    await expect(slow).rejects.toThrow(/took over/)
    expect(FakeWorker.made[0]!.terminated).toBe(true)
    expect(FakeWorker.made[1]!.posted.map(p => p.op)).toContain('setCacheLimit')
  })
})
