import { afterEach, describe, expect, it, vi } from 'vitest'
import { RangeFile, isRangeFile, reviveFile, toBlob } from './range-file'
import { fingerprint } from './fingerprint'

const data = Uint8Array.from({ length: 300_000 }, (_, i) => (i * 7) % 251)
const requests: string[] = []

function serve(ignoreRanges = false) {
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    const range = (init?.headers as Record<string, string> | undefined)?.Range
    requests.push(range ?? 'all')
    const m = range && !ignoreRanges ? /bytes=(\d+)-(\d+)/.exec(range) : null
    if (!m) return new Response(data.slice(), { status: 200 })
    return new Response(data.slice(Number(m[1]), Number(m[2]) + 1), { status: 206 })
  })
}

afterEach(() => { vi.unstubAllGlobals(); requests.length = 0 })

describe('RangeFile', () => {
  const file = () => new RangeFile('pulpfile://localhost/l/a.cbz', 'a.cbz', data.length, 5)

  it('reads only the range asked for', async () => {
    serve()
    const part = file().slice(1000, 1010)
    expect(part.size).toBe(10)
    expect(await part.bytes()).toEqual(data.slice(1000, 1010))
    expect(requests).toEqual(['bytes=1000-1009'])
    // Slices of slices, and negative ends as in Blob.slice.
    expect(await file().slice(100).slice(10, 20).bytes()).toEqual(data.slice(110, 120))
    expect(await file().slice(-4).bytes()).toEqual(data.slice(-4))
    expect(file().slice(10, 5).size).toBe(0)
  })

  it('copes with a server that sends the whole file', async () => {
    serve(true)
    expect(await file().slice(5, 9).bytes()).toEqual(data.slice(5, 9))
  })

  it('fingerprints the same as a File with the same bytes, reading 128 KB', async () => {
    serve()
    const same = await fingerprint(new File([data], 'a.cbz'))
    expect(await fingerprint(file())).toBe(same)
    expect(requests).toEqual(['bytes=0-65535', `bytes=${data.length - 65536}-${data.length - 1}`])
  })

  it('survives postMessage as plain data', async () => {
    serve()
    const plain = JSON.parse(JSON.stringify(file().slice(10, 20))) as unknown
    expect(isRangeFile(plain)).toBe(true)
    const back = reviveFile(plain) as RangeFile
    expect(back).toBeInstanceOf(RangeFile)
    expect(await back.bytes()).toEqual(data.slice(10, 20))
    const blob = await toBlob(back, 'image/jpeg')
    expect(blob.type).toBe('image/jpeg')
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(data.slice(10, 20))
  })
})
