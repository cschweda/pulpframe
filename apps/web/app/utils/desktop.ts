/**
 * The desktop app (Phase 4): the same SPA in a Tauri window. Everything
 * Tauri-specific the web app uses is here, loaded only on the desktop.
 */
import type { NativeApi } from '@pulpframe/sources'
import type { Invoke } from '@pulpframe/store'

/** Whether this page runs in the desktop app. */
export const isDesktop = (): boolean => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

export interface DesktopInfo {
  version: string
  fileBase: string
  /** The folder the app was started to test itself on (PULPFRAME_SELFTEST). */
  selfTest: string | null
}

export interface Desktop {
  info: DesktopInfo
  invoke: Invoke
  native: NativeApi
  /** Save a file the app made, through the system's save dialog. False when cancelled. */
  save(blob: Blob, name: string): Promise<boolean>
}

let desktop: Promise<Desktop> | null = null

export function useDesktop(): Promise<Desktop> {
  desktop ??= (async () => {
    const core = await import('@tauri-apps/api/core')
    const invoke = core.invoke as Invoke
    const info = await core.invoke<DesktopInfo>('app_info')
    return {
      info,
      invoke,
      native: {
        invoke: (cmd, args) => core.invoke(cmd, args),
        channel: <T>(onMessage: (m: T) => void) => {
          const c = new core.Channel<T>()
          c.onmessage = onMessage
          return c
        },
        fileBase: info.fileBase,
      },
      async save(blob, name) {
        const bytes = new Uint8Array(await blob.arrayBuffer())
        return core.invoke<boolean>('save_file', bytes, { headers: { 'x-file-name': encodeURIComponent(name) } })
      },
    }
  })()
  return desktop
}
