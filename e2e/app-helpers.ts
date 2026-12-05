import type { Page } from '@playwright/test'

/**
 * The app tests' library is built in OPFS from the committed colour-test comics (real
 * CBZ, CB7 and PDF files) under comic-style names, plus one broken file,
 * and stands in for the picked folder.
 */
export async function makeLibrary(page: Page) {
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    await root.removeEntry('app-e2e-library', { recursive: true }).catch(() => {})
    const lib = await root.getDirectoryHandle('app-e2e-library', { create: true })
    const put = async (dir: FileSystemDirectoryHandle, name: string, data: Blob | Uint8Array) => {
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable()
      await w.write(data as Blob)
      await w.close()
    }
    const get = async (name: string) => (await fetch(`/color-test/${encodeURIComponent(name)}`)).blob()
    const conan = await lib.getDirectoryHandle('Conan the Barbarian', { create: true })
    await put(conan, 'Conan the Barbarian 001 (1970).cbz', await get('Color test.cbz'))
    await put(conan, 'Conan the Barbarian 002 (1971).cb7', await get('Color test.cb7'))
    await put(lib, 'Weird Tales 1934.pdf', await get('Color test.pdf'))
    await put(lib, 'Broken 001.cbz', new Uint8Array([80, 75, 3, 4, 0, 0, 0]))
  })
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('app-e2e-library')
  })
}

export async function clearApp(page: Page) {
  // A fresh start: no libraries, empty database.
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) {
      if (name !== 'app-e2e-library') await root.removeEntry(name, { recursive: true }).catch(() => {})
    }
    await new Promise<void>((resolve) => {
      const r = indexedDB.deleteDatabase('pulpframe-handles')
      r.onsuccess = r.onerror = r.onblocked = () => resolve()
    })
    localStorage.removeItem('pulpframe-http-libraries')
  })
}

/**
 * Go to an app page and wait for it to start. Under parallel test load the dev
 * server sometimes refuses a script request, leaving the page blank; one reload
 * fixes that (it is the dev server, not the app).
 */
export async function gotoApp(page: Page, url: string) {
  await page.goto(url)
  const shell = page.locator('#main')
  try {
    await shell.waitFor({ timeout: 15_000 })
  } catch {
    await page.reload()
    await shell.waitFor({ timeout: 30_000 })
  }
}
