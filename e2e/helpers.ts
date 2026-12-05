import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { Page } from '@playwright/test'

/**
 * Playwright can't drive Chrome's native folder dialog, so tests replace
 * showDirectoryPicker() with folders in the origin-private file system (OPFS).
 * Those are real FileSystemDirectoryHandles: reading, writing, storing them in
 * IndexedDB and permission checks all behave as with a picked folder.
 *
 * `folders` maps a picker id (the `id` option the app passes) to the OPFS
 * folder name to return; `files` maps an OPFS folder name to local files to copy in.
 */
export async function useOpfsFolders(
  page: Page,
  folders: Record<string, string>,
  files: Record<string, string[]> = {},
) {
  const payload = Object.fromEntries(Object.entries(files).map(([dir, paths]) => [
    dir, paths.map(p => ({ name: basename(p), b64: readFileSync(p).toString('base64') })),
  ]))
  await page.evaluate(async ({ payload }) => {
    const root = await navigator.storage.getDirectory()
    for (const [dir, list] of Object.entries(payload)) {
      const d = await root.getDirectoryHandle(dir, { create: true })
      for (const f of list) {
        const w = await (await d.getFileHandle(f.name, { create: true })).createWritable()
        await w.write(Uint8Array.from(atob(f.b64), c => c.charCodeAt(0)))
        await w.close()
      }
    }
  }, { payload })
  await page.addInitScript((folders) => {
    window.showDirectoryPicker = async (opts?: { id?: string }) => {
      const root = await navigator.storage.getDirectory()
      return root.getDirectoryHandle(folders[opts?.id ?? ''] ?? 'picked', { create: true })
    }
  }, folders)
}

export async function readOpfsText(page: Page, dir: string, name: string): Promise<string | null> {
  return page.evaluate(async ({ dir, name }) => {
    try {
      const root = await navigator.storage.getDirectory()
      const f = await (await root.getDirectoryHandle(dir)).getFileHandle(name)
      return await (await f.getFile()).text()
    } catch { return null }
  }, { dir, name })
}

/** Collect console errors and page crashes so a test can assert there were none. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', e => errors.push(String(e)))
  return errors
}
