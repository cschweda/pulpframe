/**
 * One tab owns the database (design.md §12): the `opfs-sahpool` VFS holds
 * exclusive OPFS handles, so a second tab must not open it. The owner holds a
 * Web Lock for as long as it runs the database.
 *
 * - Another tab finds the lock taken and waits; it takes over by itself when
 *   the owner closes, or at once with "Use here" (`takeOver`), which steals
 *   the lock.
 * - A tab whose lock is stolen closes its database (`onLost`) and then says
 *   so on a BroadcastChannel, so the new owner knows the files are free.
 */

const LOCK = 'pulpframe-db'
const CHANNEL = 'pulpframe-db'

export type Ownership = 'owner' | 'elsewhere'

export interface TabLockEvents {
  /** This tab now owns the database: open it. */
  onAcquired(): Promise<void>
  /** Another tab took over: close the database and release its files. */
  onLost(): Promise<void>
  /** State changed, for the UI. */
  onChange(state: Ownership): void
}

export class TabLock {
  private channel = new BroadcastChannel(CHANNEL)
  private waiting: AbortController | null = null
  private release: (() => void) | null = null
  private released = new Set<() => void>()
  state: Ownership | null = null

  constructor(private events: TabLockEvents) {
    this.channel.onmessage = (ev: MessageEvent<string>) => {
      if (ev.data === 'released') for (const r of this.released) r()
    }
  }

  /** Become the owner if no tab is; otherwise wait in line. Resolves to the state reached first. */
  async start(): Promise<Ownership> {
    if (!('locks' in navigator)) throw new Error('This browser has no Web Locks')
    const got = await this.request({ ifAvailable: true })
    if (got) return 'owner'
    this.set('elsewhere')
    this.waitInLine()
    return 'elsewhere'
  }

  /** "Use here": take the database from the other tab. */
  async takeOver(): Promise<void> {
    this.waiting?.abort()
    this.waiting = null
    // Listen before stealing, so the old owner's "released" can't be missed.
    const freed = this.nextRelease(3000)
    await this.request({ steal: true }, freed)
  }

  /** Give the database up (closing the tab does this too). */
  stop() {
    this.waiting?.abort()
    this.release?.()
    this.channel.close()
  }

  private set(state: Ownership) {
    this.state = state
    this.events.onChange(state)
  }

  /** Queue for the lock; acquired when the owner closes or releases it. */
  private waitInLine() {
    this.waiting = new AbortController()
    void this.request({ signal: this.waiting.signal }).catch(() => {})
  }

  /** Resolves when another tab reports it has let go, or after `ms`. */
  private nextRelease(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => { this.released.delete(done); clearTimeout(t); resolve() }
      const t = setTimeout(done, ms)
      this.released.add(done)
    })
  }

  /**
   * Ask for the lock. Resolves to true once held (after `before`), false if
   * `ifAvailable` and it isn't. While held, the lock stays until stolen or released.
   */
  private request(options: LockOptions, before?: Promise<void>): Promise<boolean> {
    return new Promise<boolean>((resolve, reject) => {
      navigator.locks.request(LOCK, options, async (lock) => {
        if (!lock) { resolve(false); return }
        await before
        try {
          await this.events.onAcquired()
        } catch (e) {
          reject(e)
          return
        }
        this.set('owner')
        resolve(true)
        await new Promise<void>((r) => { this.release = r })
      }).catch(async (e: DOMException) => {
        if (e.name !== 'AbortError' || this.state !== 'owner') { reject(e); return }
        // Stolen: another tab pressed "Use here".
        this.release = null
        await this.events.onLost().catch(() => {})
        this.channel.postMessage('released')
        this.set('elsewhere')
        this.waitInLine()
      })
    })
  }
}
