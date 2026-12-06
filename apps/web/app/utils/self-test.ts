/**
 * The desktop app's self-test (Phase 4): `PULPFRAME_SELFTEST=<folder>` starts
 * the real app on a folder of test comics (scripts/desktop-self-test.mjs makes
 * one) and runs a library through it: add, scan, read the first page of each
 * comic, open the reader, back up and restore, rescan, add the sample comic. The result is printed
 * by the app, which then quits with its status. There is no WebDriver for the
 * macOS webview, so this is how the desktop app is tested on every system.
 */
import { toBlob } from '@pulpframe/core'
import type { Router } from 'vue-router'
import type { Desktop } from './desktop'

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

async function until<T>(what: string, fn: () => T | Promise<T>, ms = 60_000): Promise<NonNullable<T>> {
  const end = performance.now() + ms
  for (;;) {
    const v = await fn()
    if (v) return v as NonNullable<T>
    if (performance.now() > end) throw new Error(`Timed out: ${what}`)
    await sleep(50)
  }
}

export async function runSelfTest(d: Desktop, router: Router) {
  const log: string[] = []
  const step = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    void d.invoke('self_test_log', { line: name })
    const t0 = performance.now()
    // A step that hangs fails by name instead of stalling the whole test.
    const r = await Promise.race([fn(), sleep(45_000).then(() => { throw new Error(`${name}: timed out`) })])
    log.push(`ok  ${name} (${Math.round(performance.now() - t0)} ms)`)
    return r
  }
  const expect = (ok: boolean, what: string) => { if (!ok) throw new Error(what) }
  try {
    log.push(`PulpFrame ${d.info.version}, ${navigator.userAgent}`)
    const cat = useCatalog()
    await step('database opens', async () => {
      await cat.start()
      await until('the database', () => cat.db.value === 'owner')
      expect(cat.folderMode() === 'desktop', 'not in desktop mode')
    })

    const ref = await step('add the folder as a library', async () => {
      const r = await cat.addLibrary()
      expect(!!r, 'no library added')
      return r!
    })
    const first = await step('scan it', async () => {
      await until('the scan', () => cat.lastScan.value?.libraryId === ref.id && !cat.scanning.value, 120_000)
      const r = cat.lastScan.value!.result
      expect(r.failed.length === 0, `failed: ${JSON.stringify(r.failed)}`)
      expect(r.found === 4 && r.added === 4, `found ${r.found}, added ${r.added} (want 4)`)
      return r
    })
    log.push(`    ${first.found} comics in ${Math.round(first.ms)} ms`)

    const issues = await cat.store()!.query<{ id: number, rel_path: string, format: string, page_count: number, cover: number }>(
      `SELECT id, rel_path, format, page_count, length(cover_thumb) AS cover FROM issue WHERE library_id = ? ORDER BY rel_path`, [ref.id])
    await step('every comic has pages and a cover', async () => {
      for (const i of issues) expect(i.page_count > 0 && i.cover > 0, `${i.rel_path}: ${i.page_count} pages, cover ${i.cover} bytes`)
    })

    const source = cat.sourceFor(ref)
    for (const i of issues) {
      await step(`read page 1 of ${i.rel_path} (${i.format})`, async () => {
        let blob: Blob | null
        if (i.format === 'images') {
          const files = await source.openImages(ref, i.rel_path)
          blob = await toBlob(files.find(f => /\.(jpe?g|png)$/i.test(f.name))!)
        } else {
          const opened = await cat.reader().open(await source.open(ref, i.rel_path))
          if (opened.kind === 'collection') throw new Error('a collection')
          const p0 = opened.pages[0]!
          if (p0.render) {
            const canvas = document.createElement('canvas')
            const r = await cat.reader().renderPdfPage(opened.id, 0, canvas, 400)
            expect(canvas.width > 0, `PDF page drawn ${JSON.stringify(r)}`)
            blob = null
          } else {
            blob = (await cat.reader().page(opened.id, 0)).blob
          }
          await cat.reader().close(opened.id)
        }
        if (blob) {
          const bmp = await createImageBitmap(blob)
          expect(bmp.width > 0, 'the page has no pixels')
          bmp.close()
        }
      })
    }

    await step('the reader shows a page', async () => {
      const cbz = issues.find(i => i.format === 'cbz')!
      await router.push(`/read/${cbz.id}`)
      await until('the reader', () => /Page 1 of \d+/.test(document.querySelector('[data-testid=position]')?.textContent ?? ''))
      const img = await until('the page image', () => {
        const el = document.querySelector<HTMLImageElement>('[data-testid=page-image]')
        return el?.complete && el.naturalWidth > 0 ? el : null
      })
      expect(img.naturalWidth > 0, 'blank page')
      await router.push('/')
    })

    await step('the reader draws a PDF page with pdf.js', async () => {
      const pdf = issues.find(i => i.format === 'pdf')!
      await router.push(`/read/${pdf.id}`)
      await until('the reader', () => /Page 1 of \d+/.test(document.querySelector('[data-testid=position]')?.textContent ?? ''))
      // Page 4 of the colour-test PDF is drawn by pdf.js, not shown from its own JPEG.
      for (let k = 0; k < 3; k++) {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
        await sleep(150)
      }
      void d.invoke('self_test_log', { line: `at ${document.querySelector('[data-testid=position]')?.textContent}` })
      const canvas = await until('a drawn page', () => {
        const c = document.querySelector<HTMLCanvasElement>('canvas[role=img]')
        if (!c || !c.width) return null
        const px = c.getContext('2d')?.getImageData(c.width / 2, c.height / 2, 1, 1).data
        return px && px[3]! > 0 ? c : null
      }, 30_000)
      expect(canvas.width > 0, 'no canvas')
      await router.push('/')
    })

    const backup = await step('back up', async () => {
      const b = await cat.exportBackup()
      const head = new TextDecoder().decode(await b.slice(0, 15).arrayBuffer())
      expect(head === 'SQLite format 3', `not an SQLite file: ${head}`)
      expect(await cat.download(b, 'pulpframe-self-test-backup.sqlite3'), 'not saved')
      return b
    })
    await step('restore the backup', async () => {
      await cat.store()!.exec(`DELETE FROM issue WHERE library_id = ?`, [ref.id])
      await cat.importBackup(backup)
      const n = await cat.store()!.query<{ n: number }>(`SELECT count(*) AS n FROM issue WHERE library_id = ?`, [ref.id])
      expect(n[0]!.n === 4, `${n[0]!.n} comics after restoring`)
    })
    await step('refuse a file that isn’t a backup', async () => {
      const err = await cat.importBackup(new Blob(['not a database, just text that is long enough to look like a file'])).then(() => null, (e: Error) => e)
      expect(!!err && /isn’t a backup PulpFrame can use/.test(err.message), `accepted junk: ${err?.message}`)
      const n = await cat.store()!.query<{ n: number }>(`SELECT count(*) AS n FROM issue`)
      expect(n[0]!.n === 4, 'the catalog changed')
    })
    await step('rescan finds nothing new', async () => {
      const r = await cat.scan(ref)
      expect(!!r && r.unchanged === 4 && r.added === 0, `rescan: ${JSON.stringify(r)}`)
    })
    await step('the demo: the sample comic that comes with the app', async () => {
      const demo = await cat.addDemo()
      await until('the scan', () => cat.lastScan.value?.libraryId === demo.id && !cat.scanning.value, 120_000)
      const r = cat.lastScan.value!.result
      expect(r.added === 1 && r.failed.length === 0, `sample: ${JSON.stringify(r)}`)
      const [i] = await cat.store()!.query<{ page_count: number, title: string | null }>(
        `SELECT page_count, title FROM issue WHERE library_id = ?`, [demo.id])
      expect(i?.page_count === 10 && i.title === 'The Sea Witch', `sample: ${JSON.stringify(i)}`)
    })
    await d.invoke('self_test_report', { ok: true, log: log.join('\n') })
  } catch (e) {
    log.push(`FAIL ${(e as Error).message ?? String(e)}`)
    await d.invoke('self_test_report', { ok: false, log: log.join('\n') })
  }
}
