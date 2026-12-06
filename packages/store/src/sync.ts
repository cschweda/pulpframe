/**
 * Sync (Phase 5 step 4; design.md §14, decision 1): reading progress between
 * computers through the opt-in sync service (apps/sync), with no account.
 *
 * - **The sync code** is 160 random bits, written as 32 letters and digits in
 *   groups of four. It's the only thing a second computer needs.
 * - **Two values come from the code**, on the user's own computer (HKDF-SHA-256):
 *   an anonymous ID the service files the data under, and an AES-256-GCM key.
 *   The service sees the ID and ciphertext only; it can't read progress, and
 *   can't tell whose it is.
 * - **What's sealed** is the progress file (progress-file.ts), compressed,
 *   then encrypted, with the ID bound in as associated data.
 * - **A sync** reads what's stored, merges it here (the newer entry wins,
 *   finished stays finished), and saves the merged result back, using the
 *   service's ETags so two computers saving at once can't lose either's work.
 */
import { MAX_PROGRESS_FILE, exportProgress, mergeProgress, parseProgressFile, type MergeResult, type ProgressFile } from './progress-file'
import type { Store } from './store'

// Crockford's base32: no I, L, O or U, so a code read aloud or retyped survives.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const CODE_BYTES = 20
const MAGIC = new TextEncoder().encode('PFS1')
const SALT = new TextEncoder().encode('pulpframe-sync-v1')
/** The service's cap on a sealed blob (apps/sync); anything bigger isn't opened. */
export const MAX_SEALED = 4 << 20
/** How long one request to the service may take, answer included. */
const TIMEOUT_MS = 30_000

export interface SyncKeys { id: string, key: CryptoKey }

/** A new sync code: 32 characters in groups of four, e.g. `7K2M-…`. */
export function makeSyncCode(): string {
  return formatCode(crypto.getRandomValues(new Uint8Array(CODE_BYTES)))
}

function formatCode(bytes: Uint8Array): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const b of bytes) {
    value = (value << 8) | b
    bits += 8
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  return out.match(/.{4}/g)!.join('-')
}

/**
 * A sync code as typed, checked and read back to its bytes. Spaces, dashes and
 * case don't matter; O is read as 0 and I or L as 1. Throws, saying why, if
 * it can't be a code.
 */
export function parseSyncCode(text: string): Uint8Array {
  if (text.length > 1000) throw new Error('that’s far too long to be a sync code')
  // Look-alike forms (full-width letters, ligatures) become plain ones; invisible characters go.
  const plain = text.normalize('NFKC').replace(/[\s\p{Cf}-]/gu, '')
  const odd = /[^\x21-\x7E]/u.exec(plain)
  if (odd) throw new Error(`“${odd[0]}” can’t be in a sync code: it uses only the letters A to Z and the digits 0 to 9`)
  const clean = plain.toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1')
  if (clean.length !== 32) throw new Error(`a sync code has 32 letters and digits; this has ${clean.length}`)
  const bytes = new Uint8Array(CODE_BYTES)
  let bits = 0
  let value = 0
  let i = 0
  for (const ch of clean) {
    const v = ALPHABET.indexOf(ch)
    if (v < 0) throw new Error(`“${ch}” can’t be in a sync code`)
    value = ((value << 5) | v) & 0xFFFF
    bits += 5
    if (bits >= 8) {
      bytes[i++] = (value >>> (bits - 8)) & 0xFF
      bits -= 8
    }
  }
  return bytes
}

/** A typed code in its standard form (grouped, upper case), or an error. */
export function normalizeSyncCode(text: string): string {
  return formatCode(parseSyncCode(text))
}

export async function syncKeys(code: string): Promise<SyncKeys> {
  const ikm = await crypto.subtle.importKey('raw', parseSyncCode(code) as BufferSource, 'HKDF', false, ['deriveBits', 'deriveKey'])
  const hkdf = (info: string) => ({ name: 'HKDF', hash: 'SHA-256', salt: SALT, info: new TextEncoder().encode(info) })
  const idBits = new Uint8Array(await crypto.subtle.deriveBits(hkdf('id'), ikm, 256))
  const key = await crypto.subtle.deriveKey(hkdf('key'), ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  return { id: [...idBits].map(b => b.toString(16).padStart(2, '0')).join(''), key }
}

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([data as BlobPart]).stream().pipeThrough(stream)).arrayBuffer())
}

/** Gunzip, stopping as soon as the output passes `limit` (a small blob can unpack to gigabytes). */
async function gunzip(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > limit) { await reader.cancel(); throw new Error('what’s stored is too big to be PulpFrame sync data') }
    parts.push(value)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}

/** Text, compressed and encrypted: `PFS1`, a 12-byte nonce, then AES-GCM's output. */
export async function seal(text: string, keys: SyncKeys): Promise<Uint8Array> {
  const plain = await pipe(new TextEncoder().encode(text), new CompressionStream('gzip'))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(keys.id) }, keys.key, plain as BufferSource))
  const out = new Uint8Array(MAGIC.length + iv.length + ct.length)
  out.set(MAGIC, 0)
  out.set(iv, MAGIC.length)
  out.set(ct, MAGIC.length + iv.length)
  return out
}

/** What `seal` made, opened. Throws if it isn't one, or wasn't sealed with this code. */
export async function unseal(bytes: Uint8Array, keys: SyncKeys): Promise<string> {
  if (bytes.length < MAGIC.length + 12 + 16 || MAGIC.some((b, i) => bytes[i] !== b)) throw new Error('what’s stored isn’t PulpFrame sync data')
  if (bytes.length > MAX_SEALED) throw new Error('what’s stored is too big to be PulpFrame sync data')
  const iv = bytes.subarray(MAGIC.length, MAGIC.length + 12)
  let plain: ArrayBuffer
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource, additionalData: new TextEncoder().encode(keys.id) }, keys.key, bytes.subarray(MAGIC.length + 12) as BufferSource)
  } catch {
    throw new Error('what’s stored can’t be opened with this sync code')
  }
  return new TextDecoder().decode(await gunzip(new Uint8Array(plain), MAX_PROGRESS_FILE))
}

export interface SyncResult extends MergeResult {
  /** Whether this computer's progress was saved to the service (false: it already had all of it). */
  pushed: boolean
  /** Whether anything was stored under this code before this sync. */
  existed: boolean
  /** The revision now stored under the code: pass it back as `seen` next time. */
  revision: number
  /** The service sent a copy older than one already seen (a replay); it was ignored and replaced. */
  replayed: boolean
  /** Everything together was too big to save, so only comics in this catalog were saved. */
  trimmed: boolean
}

export interface SyncOptions {
  /** The highest revision this computer has seen under the code: an older copy isn't merged. */
  seen?: number
  fetcher?: typeof fetch
  /** How long one request may take, answer included (default 30 s). */
  timeoutMs?: number
}

export class SyncError extends Error {
  constructor(message: string, readonly status?: number) { super(message) }
}

/** The comparable part of a progress file: everything but when it was made. */
function sameProgress(a: ProgressFile, b: ProgressFile): boolean {
  const key = (f: ProgressFile) => JSON.stringify([f.progress, f.directions])
  return key(a) === key(b)
}

/**
 * One sync with the service at `base` (e.g. `/sync/v1/` or
 * `https://pulpframe.com/sync/v1/`): read, merge here, save back.
 *
 * Each save carries a revision one past the copy it replaces, so a copy older
 * than one already seen (a service replaying an old blob) is ignored and
 * replaced rather than merged (red/blue audit 2).
 */
export async function syncOnce(store: Store, code: string, base: string, opts: SyncOptions | typeof fetch = {}): Promise<SyncResult> {
  const { seen = 0, fetcher = (...a: Parameters<typeof fetch>) => fetch(...a), timeoutMs = TIMEOUT_MS } = typeof opts === 'function' ? { fetcher: opts } : opts
  const call = (url: string, init: RequestInit) => request(fetcher, url, init, timeoutMs)
  const keys = await syncKeys(code)
  const url = `${base.replace(/\/?$/, '/')}blob/${keys.id}`
  const result: SyncResult = { updated: 0, unchanged: 0, skipped: 0, pushed: false, existed: false, revision: seen, replayed: false, trimmed: false }
  for (let attempt = 0; attempt < 4; attempt++) {
    const got = await call(url, { cache: 'no-store' })
    let etag: string | null = null
    let remote: (ProgressFile & { skipped: number }) | null = null
    if (got.res.status === 200) {
      etag = got.res.headers.get('etag')
      const bytes = await got.body()
      remote = parseProgressFile(await unseal(bytes, keys))
      result.existed = true
      const rev = remote.revision ?? 0
      if (rev < result.revision) {
        result.replayed = true // older than what's been seen: not merged, and replaced below
      } else {
        result.revision = rev
        const merged = await mergeProgress(store, remote)
        result.updated += merged.updated
        result.unchanged = merged.unchanged
        result.skipped = merged.skipped
      }
    } else if (got.res.status !== 404) {
      throw await failure(got.res)
    }
    const local = await exportProgress(store)
    if (remote && !result.replayed && sameProgress(remote, local)) return result
    const next = result.revision + 1
    let body = await seal(JSON.stringify({ ...local, revision: next }), keys)
    if (body.length > MAX_SEALED) {
      // Too big together (another computer's comics this one has never seen, perhaps): this catalog's only.
      body = await seal(JSON.stringify({ ...await exportProgress(store, new Date(), { onlyKnown: true }), revision: next }), keys)
      result.trimmed = true
    }
    const put = await call(url, {
      method: 'PUT',
      body: body as BodyInit,
      headers: { 'Content-Type': 'application/octet-stream', ...(etag ? { 'If-Match': etag } : { 'If-None-Match': '*' }) },
    })
    if (put.res.ok) return { ...result, pushed: true, revision: next }
    if (put.res.status !== 412) throw await failure(put.res)
    // Another computer saved in between: read theirs, merge, and try again.
  }
  throw new SyncError('another computer kept saving at the same time; try again in a moment')
}

/** Forget everything stored under this code on the service. */
export async function deleteSynced(code: string, base: string, fetcher: typeof fetch = (...a) => fetch(...a)): Promise<void> {
  const { id } = await syncKeys(code)
  const { res } = await request(fetcher, `${base.replace(/\/?$/, '/')}blob/${id}`, { method: 'DELETE' }, TIMEOUT_MS)
  if (!res.ok && res.status !== 404) throw await failure(res)
}

/**
 * A request with a time limit that covers the answer's body too, so a service
 * that never answers (or never finishes) can't leave sync waiting for ever.
 */
async function request(fetcher: typeof fetch, url: string, init: RequestInit, timeoutMs: number): Promise<{ res: Response, body: () => Promise<Uint8Array> }> {
  const signal = AbortSignal.timeout(timeoutMs)
  let res: Response
  try { res = await fetcher(url, { ...init, signal }) } catch (e) {
    throw new SyncError((e as Error)?.name === 'TimeoutError' ? 'the sync service didn’t answer in time' : 'the sync service can’t be reached')
  }
  return {
    res,
    body: async () => {
      const tooBig = () => new SyncError('what’s stored is too big to be PulpFrame sync data')
      if (Number(res.headers.get('content-length')) > MAX_SEALED) throw tooBig()
      // Counted as it arrives: a missing or false Content-Length can't make it read more.
      const chunks: Uint8Array[] = []
      let size = 0
      try {
        const reader = res.body?.getReader()
        while (reader) {
          const { done, value } = await reader.read()
          if (done) break
          size += value.length
          if (size > MAX_SEALED) { await reader.cancel().catch(() => {}); throw tooBig() }
          chunks.push(value)
        }
      } catch (e) {
        if (e instanceof SyncError) throw e
        throw new SyncError(signal.aborted ? 'the sync service didn’t answer in time' : 'the sync service’s answer was cut off')
      }
      const out = new Uint8Array(size)
      let at = 0
      for (const c of chunks) { out.set(c, at); at += c.length }
      return out
    },
  }
}

/** What the service says when it refuses (apps/sync): only these are shown, never other text it sends. */
const KNOWN = new Map<number, string>([
  [400, 'it refused what was sent'],
  [413, 'what’s here is too big to save'],
  [428, 'it refused what was sent'],
  [429, 'too many requests; try again later'],
  [503, 'it’s busy; try again in a moment'],
  [507, 'it’s full, so nothing new can be saved'],
])

async function failure(res: Response): Promise<SyncError> {
  const why = KNOWN.get(res.status)
  return new SyncError(why ? `the sync service says ${why}` : `the sync service answered ${res.status}`, res.status)
}
