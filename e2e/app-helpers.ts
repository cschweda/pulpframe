import { cpSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Page, test as base } from '@playwright/test'

/**
 * The app tests' library is built in OPFS from the committed colour-test comics (real
 * CBZ, CB7 and PDF files) under comic-style names, plus one broken file,
 * and stands in for the picked folder.
 */
export async function makeLibrary(page: Page) {
  if ((test.info().project.use.defaultBrowserType ?? 'chromium') !== 'chromium') return makeSessionLibrary(page)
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

/** The same library as a folder on disk. */
export function makeFolder(name = 'app-e2e-library'): string {
  const root = join(mkdtempSync(join(tmpdir(), 'pulpframe-e2e-')), name)
  mkdirSync(join(root, 'Conan the Barbarian'), { recursive: true })
  cpSync('fixtures/color/Color test.cbz', join(root, 'Conan the Barbarian', 'Conan the Barbarian 001 (1970).cbz'))
  cpSync('fixtures/color/Color test.cb7', join(root, 'Conan the Barbarian', 'Conan the Barbarian 002 (1971).cb7'))
  cpSync('fixtures/color/Color test.pdf', join(root, 'Weird Tales 1934.pdf'))
  writeFileSync(join(root, 'Broken 001.cbz'), new Uint8Array([80, 75, 3, 4, 0, 0, 0]))
  writeFileSync(join(root, '._Weird Tales 1934.pdf'), 'resource fork')
  return root
}

const sessionFolders = new WeakMap<Page, string>()

/**
 * Firefox and WebKit: the library is picked with the folder input (SessionSource).
 * The input's click() calls back here instead of opening the native picker,
 * and the folder is set on the input. Playwright's Firefox reports a cancel for
 * a folder given to its file chooser, so the input is set directly.
 */
export async function makeSessionLibrary(page: Page, folder = makeFolder()) {
  sessionFolders.set(page, folder)
  await page.exposeBinding('__pickFolder', async () => {
    await page.getByTestId('folder-input').setInputFiles(folder)
  })
  await page.addInitScript(() => {
    delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker
    const click = HTMLInputElement.prototype.click
    HTMLInputElement.prototype.click = function () {
      if (this.webkitdirectory) void (window as unknown as { __pickFolder(): Promise<void> }).__pickFolder()
      else click.call(this)
    }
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
    localStorage.removeItem('pulpframe-session-libraries')
  })
}

/**
 * Go to an app page and wait for it to start. Under parallel test load the dev
 * server sometimes refuses a script request, leaving the page blank; one reload
 * fixes that (it is the dev server, not the app).
 */
export async function gotoApp(page: Page, url: string, { pickAgain: again = true } = {}) {
  await page.goto(url)
  const shell = page.locator('#main')
  try {
    await shell.waitFor({ timeout: 15_000 })
  } catch {
    await page.reload()
    await shell.waitFor({ timeout: 30_000 })
  }
  // Firefox and WebKit forget the folder on reload: pick it again, as a reader would.
  if (again && sessionFolders.has(page)) await pickAgain(page)
}

/** Click every "Pick … again" button there is once the libraries have loaded. */
export async function pickAgain(page: Page) {
  const again = page.getByRole('button', { name: /^Pick “.*” again$/ })
  await again.first().waitFor({ timeout: 5_000 }).catch(() => {})
  while (await again.count()) {
    await again.first().click()
    await page.waitForTimeout(200)
  }
}

/**
 * Tests that run in WebKit too. Playwright's WebKit contexts are ephemeral, and
 * WebKit (like Safari's private windows) has no OPFS there, so WebKit gets a
 * persistent context in a throwaway folder. On macOS every persistent WebKit
 * context shares one OPFS whatever its folder, so WebKit tests take turns.
 */
export const test = base.extend({
  context: async ({ browser, browserName, playwright, baseURL }, use) => {
    if (browserName !== 'webkit') {
      const ctx = await browser.newContext({ baseURL })
      await use(ctx)
      await ctx.close()
      return
    }
    const release = await lockWebkit()
    const dir = mkdtempSync(join(tmpdir(), 'pulpframe-webkit-'))
    try {
      const ctx = await playwright.webkit.launchPersistentContext(dir, { baseURL, viewport: { width: 1280, height: 720 } })
      await use(ctx)
      await ctx.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
      release()
    }
  },
})

/** A lock shared by the test workers: a folder only one of them can create. Stale after 10 minutes. */
async function lockWebkit(): Promise<() => void> {
  const lock = join(tmpdir(), 'pulpframe-webkit-opfs.lock')
  for (;;) {
    try {
      mkdirSync(lock)
      return () => rmSync(lock, { recursive: true, force: true })
    } catch {
      try { if (Date.now() - statSync(lock).mtimeMs > 600_000) rmSync(lock, { recursive: true, force: true }) } catch {}
      await new Promise(r => setTimeout(r, 250))
    }
  }
}
