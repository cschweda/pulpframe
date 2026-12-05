/// <reference lib="webworker" />
/**
 * Panel detection off the main thread (design.md §7.2). The page is decoded
 * here (createImageBitmap) and drawn on an sRGB OffscreenCanvas, so the detector sees the same colours on every screen.
 */
import { type Detection, detectPanels } from './detect'

declare const self: DedicatedWorkerGlobalScope

export interface DetectRequest { id: number, image: Blob, debug?: boolean }
export type DetectReply =
  | { id: number, ok: true, result: Detection & { decodeMs: number, detectMs: number, width: number, height: number } }
  | { id: number, ok: false, error: string }

/**
 * Pixels handed to the detector: full size up to this long side. The detector
 * shrinks them itself, exactly as in Node (pnpm score:panels); letting the
 * browser downscale changed the results.
 */
const MAX_SIDE = 3000

self.onmessage = async (ev: MessageEvent<DetectRequest>) => {
  const { id, image, debug } = ev.data
  try {
    const t0 = performance.now()
    const bitmap = await createImageBitmap(image)
    const { width, height } = bitmap
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height))
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale))
    const canvas = new OffscreenCanvas(w, h)
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })!
    ctx.drawImage(bitmap, 0, 0, w, h)
    bitmap.close()
    const data = ctx.getImageData(0, 0, w, h, { colorSpace: 'srgb' })
    const t1 = performance.now()
    const det = detectPanels({ width: w, height: h, data: data.data }, { debug })
    const t2 = performance.now()
    const transfer = det.debug ? [det.debug.paper.buffer, det.debug.gutter.buffer, det.debug.leaky.buffer] as ArrayBuffer[] : []
    self.postMessage({ id, ok: true, result: { ...det, decodeMs: t1 - t0, detectMs: t2 - t1, width, height } } satisfies DetectReply, transfer)
  } catch (e) {
    self.postMessage({ id, ok: false, error: (e as Error).message } satisfies DetectReply)
  }
}
