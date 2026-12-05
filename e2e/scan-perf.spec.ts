import { expect, test } from '@playwright/test'

/**
 * Scan-speed check against design.md targets (250 issues in under a minute;
 * 10k issues later). Run with: PERF=1 pnpm test:e2e scan-perf
 * Uses OPFS, which is faster than a real disk through the folder picker, so
 * treat the numbers as a floor; the real number comes from a picked folder.
 */
test.skip(!process.env.PERF, 'Set PERF=1 to run')
test.setTimeout(600_000)

for (const [series, perSeries] of [[25, 10], [500, 20]] as const) {
  test(`scan ${series * perSeries} comics in ${series} folders`, async ({ page }) => {
    await page.goto('/library')
    const dir = `perf-${series * perSeries}`
    await page.evaluate(async ({ dir, series, perSeries }) => {
      const root = await navigator.storage.getDirectory()
      await root.removeEntry(dir, { recursive: true }).catch(() => {})
      const lib = await root.getDirectoryHandle(dir, { create: true })
      for (let s = 0; s < series; s++) {
        const d = await lib.getDirectoryHandle(`Series ${s}`, { create: true })
        for (let i = 0; i < perSeries; i++) {
          const w = await (await d.getFileHandle(`Series ${s} ${String(i).padStart(3, '0')}.cbz`, { create: true })).createWritable()
          await w.write(new Uint8Array(16))
          await w.close()
        }
      }
    }, { dir, series, perSeries })
    await page.addInitScript((dir) => {
      window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(dir)
    }, dir)
    await page.reload()
    await page.getByRole('button', { name: 'Add library…' }).click()
    const summary = page.getByTestId('scan-summary')
    await expect(summary).toContainText(`${series * perSeries} comics`, { timeout: 300_000 })
    console.log(`[perf] ${await summary.textContent()}`)
  })
}
