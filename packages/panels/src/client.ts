/** Main-thread handle on the panel-detection worker. */
import type { DetectReply } from './worker'

export type PanelResult = Extract<DetectReply, { ok: true }>['result']

export class PanelDetector {
  private worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'panels' })
  private next = 1
  private pending = new Map<number, { resolve: (r: PanelResult) => void, reject: (e: Error) => void }>()

  constructor() {
    this.worker.onmessage = (ev: MessageEvent<DetectReply>) => {
      const m = ev.data
      const p = this.pending.get(m.id)
      if (!p) return
      this.pending.delete(m.id)
      if (m.ok) p.resolve(m.result)
      else p.reject(new Error(m.error))
    }
  }

  /** Detect the panels of a page image (JPEG, PNG, WebP, …). */
  detect(image: Blob, debug = false): Promise<PanelResult> {
    const id = this.next++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.worker.postMessage({ id, image, debug })
    })
  }

  terminate() {
    this.worker.terminate()
    for (const p of this.pending.values()) p.reject(new Error('Detector stopped'))
    this.pending.clear()
  }
}
