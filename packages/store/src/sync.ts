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
import { exportProgress, mergeProgress, parseProgressFile, type MergeResult, type ProgressFile } from './progress-file'
import type { Store } from './store'

// Crockford's base32: no I, L, O or U, so a code read aloud or retyped survives.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const CODE_BYTES = 20
const MAGIC = new TextEncoder().encode('PFS1')
const SALT = new TextEncoder().encode('pulpframe-sync-v1')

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
  const clean = text.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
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
  const iv = bytes.subarray(MAGIC.length, MAGIC.length + 12)
  let plain: ArrayBuffer
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource, additionalData: new TextEncoder().encode(keys.id) }, keys.key, bytes.subarray(MAGIC.length + 12) as BufferSource)
  } catch {
    throw new Error('what’s stored can’t be opened with this sync code')
  }
  return new TextDecoder().decode(await pipe(new Uint8Array(plain), new DecompressionStream('gzip')))
}

export interface SyncResult extends MergeResult {
  /** Whether this computer's progress was saved to the service (false: it already had all of it). */
  pushed: boolean
  /** Whether anything was stored under this code before this sync. */
  existed: boolean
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
 */
export async function syncOnce(store: Store, code: string, base: string, fetcher: typeof fetch = (...a) => fetch(...a)): Promise<SyncResult> {
  const keys = await syncKeys(code)
  const url = `${base.replace(/\/?$/, '/')}blob/${keys.id}`
  const result: SyncResult = { updated: 0, unchanged: 0, skipped: 0, pushed: false, existed: false }
  for (let attempt = 0; attempt < 4; attempt++) {
    const got = await call(() => fetcher(url, { cache: 'no-store' }))
    let etag: string | null = null
    let remote: (ProgressFile & { skipped: number }) | null = null
    if (got.status === 200) {
      etag = got.headers.get('etag')
      remote = parseProgressFile(await unseal(new Uint8Array(await got.arrayBuffer()), keys))
      const merged = await mergeProgress(store, remote)
      result.updated += merged.updated
      result.unchanged = merged.unchanged
      result.skipped = merged.skipped
      result.existed = true
    } else if (got.status !== 404) {
      throw await failure(got)
    }
    const local = await exportProgress(store)
    if (remote && sameProgress(remote, local)) return result
    const body = await seal(JSON.stringify(local), keys)
    const put = await call(() => fetcher(url, {
      method: 'PUT',
      body: body as BodyInit,
      headers: { 'Content-Type': 'application/octet-stream', ...(etag ? { 'If-Match': etag } : { 'If-None-Match': '*' }) },
    }))
    if (put.ok) return { ...result, pushed: true }
    if (put.status !== 412) throw await failure(put)
    // Another computer saved in between: read theirs, merge, and try again.
  }
  throw new SyncError('another computer kept saving at the same time; try again in a moment')
}

/** Forget everything stored under this code on the service. */
export async function deleteSynced(code: string, base: string, fetcher: typeof fetch = (...a) => fetch(...a)): Promise<void> {
  const { id } = await syncKeys(code)
  const res = await call(() => fetcher(`${base.replace(/\/?$/, '/')}blob/${id}`, { method: 'DELETE' }))
  if (!res.ok && res.status !== 404) throw await failure(res)
}

async function call(f: () => Promise<Response>): Promise<Response> {
  try { return await f() } catch { throw new SyncError('the sync service can’t be reached') }
}

async function failure(res: Response): Promise<SyncError> {
  let why = ''
  try { why = ((await res.json()) as { error?: string }).error ?? '' } catch {}
  return new SyncError(why ? `the sync service said: ${why}` : `the sync service answered ${res.status}`, res.status)
}
