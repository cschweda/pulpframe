import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Page, expect } from '@playwright/test'
import { clearApp, gotoApp, makeLibrary, test } from './app-helpers'

/**
 * Phase 3 step 4 (WCAG 2.2 AA audit): every screen of the app with real data,
 * in light and dark, saved as standalone pages (the app's CSS inlined) for
 * axecap and contrastcap, which audit a URL in their own browser and so can't
 * reach a library added here. Run with A11Y_SNAPSHOTS=<folder>.
 */
const dir = process.env.A11Y_SNAPSHOTS

async function snap(page: Page, name: string) {
  await page.waitForTimeout(400) // transitions settle
  const html = await page.evaluate(() => {
    const css = [...document.styleSheets].map((s) => {
      try { return [...s.cssRules].map(r => r.cssText).join('\n') } catch { return '' }
    }).join('\n')
    // Object URLs don't outlive the page: each image becomes a grey box of its rendered size.
    const live = [...document.querySelectorAll<HTMLImageElement>('img[src^="blob:"]')].map(i => i.getBoundingClientRect())
    const doc = document.documentElement.cloneNode(true) as HTMLElement
    doc.querySelectorAll('script, link[rel="stylesheet"], style, link[rel="modulepreload"]').forEach(e => e.remove())
    const style = document.createElement('style')
    style.textContent = css
    doc.querySelector('head')!.append(style)
    doc.querySelectorAll<HTMLImageElement>('img[src^="blob:"]').forEach((img, k) => {
      const { width: w, height: h } = live[k]!
      img.setAttribute('src', `data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="${Math.round(w)}" height="${Math.round(h)}"%3E%3Crect width="100%25" height="100%25" fill="%23777"/%3E%3C/svg%3E`)
    })
    return `<!DOCTYPE html>${doc.outerHTML}`
  })
  writeFileSync(join(dir!, `${name}.html`), html)
}

for (const scheme of ['light', 'dark'] as const) {
  test(`snapshots of every screen (${scheme})`, async ({ page }) => {
    test.skip(!dir, 'set A11Y_SNAPSHOTS to a folder')
    test.skip(test.info().project.name !== 'chromium', 'Chromium only')
    test.skip(!existsSync('fixtures/demo/manifest.json'), 'run scripts/build-demo.py first')
    test.setTimeout(300_000)
    mkdirSync(dir!, { recursive: true })
    await page.emulateMedia({ colorScheme: scheme })
    const s = (name: string) => snap(page, `${scheme}-${name}`)

    await page.goto('/spike')
    await clearApp(page)
    await makeLibrary(page)
    await gotoApp(page, '/')
    await expect(page.getByTestId('empty-home')).toBeVisible({ timeout: 20_000 })
    await s('home-empty')

    await page.getByTestId('try-demo').click()
    await expect(page.getByTestId('library-summary')).toContainText('4 comics', { timeout: 150_000 })
    await s('library-demo')

    await page.getByRole('navigation', { name: 'Libraries' }).getByRole('button', { name: 'Add a library…' }).click()
    await expect(page.getByTestId('library-summary')).toContainText('3 comics', { timeout: 60_000 })
    await expect(page.getByTestId('scan-failures')).toBeVisible()
    await s('library')
    await page.getByRole('button', { name: 'Rename' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await s('library-rename')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: /^Remove/ }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await s('library-remove')
    await page.keyboard.press('Escape')

    await gotoApp(page, '/all')
    await expect(page.getByTestId('count')).toHaveText('7 comics')
    await s('all')
    await page.getByRole('searchbox', { name: 'Search comics' }).fill('nothing matches this')
    await s('all-no-match')

    // Reader: page view, spread, frame view, the editor.
    await gotoApp(page, '/all')
    await page.getByTestId('cover-card').filter({ hasText: 'Pepper and Carrot' }).click()
    const position = page.getByTestId('position')
    await expect(position).toHaveText(/Page 1 of \d+/, { timeout: 30_000 })
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await expect(position).toHaveText(/Page 3 of/)
    await s('reader-page')
    await page.keyboard.press('v')
    await expect(page.getByTestId('panel-position')).toHaveText('3 panels', { timeout: 30_000 })
    await page.keyboard.press('ArrowRight')
    await expect(page.getByTestId('panel-position')).toHaveText('Panel 1 of 3')
    await s('reader-frames')
    await page.keyboard.press('e')
    await expect(page.getByRole('region', { name: 'Fix panels' }).getByTestId('edit-box')).toHaveCount(3)
    await s('reader-editor')
    await page.keyboard.press('Escape')

    await gotoApp(page, '/')
    await expect(page.getByRole('list', { name: 'Continue reading' })).toBeVisible({ timeout: 20_000 })
    await s('home')

    await gotoApp(page, '/help')
    await expect(page.getByRole('table', { name: 'In the reader' })).toBeVisible()
    await s('help')

    await gotoApp(page, '/settings')
    await expect(page.getByTestId('map-count')).toContainText(/\d/)
    await s('settings')

    // Firefox and Safari: the folder to pick again.
    await page.evaluate(() => localStorage.setItem('pulpframe-session-libraries', JSON.stringify([{ id: 'session-x', name: 'Comics', kind: 'session', addedAt: new Date().toISOString() }])))
    await gotoApp(page, '/')
    await expect(page.getByTestId('pick-again-banner')).toBeVisible({ timeout: 20_000 })
    await s('home-pick-again')
  })
}
