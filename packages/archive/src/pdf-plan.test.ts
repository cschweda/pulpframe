/**
 * The PDF fast path against PDFs with known answers (scripts/build-pdf-fixtures.py)
 * and the Internet Archive scan. Skipped until the fixtures exist.
 */
import { existsSync, openAsBlob, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Lexer, PdfName, PdfRef, planPdf } from './pdf-plan'
import { ZipArchive } from './zip-archive'

const comics = join(import.meta.dirname, '../../../fixtures/comics')
const pdfDir = join(comics, 'pdf')
const jpegPdf = join(pdfDir, 'Superworld Comics 001 (JPEG pages).pdf')
const objstmPdf = join(pdfDir, 'Superworld Comics 001 (JPEG pages, object streams).pdf')
const iaPdf = join(comics, 'Superworld Comics 001 (Komos, 1940).pdf')

describe('PDF lexer', () => {
  it('parses objects, references and skips strings', () => {
    const lx = new Lexer(new TextEncoder().encode('<< /Type /Page /Kids [3 0 R 4 0 R] /N 12 /S (a (nested) \\) str) /H <ab12> /F#20x true >>'))
    const d = lx.value() as Map<string, unknown>
    expect((d.get('Type') as PdfName).name).toBe('Page')
    expect((d.get('Kids') as PdfRef[]).map(r => r.num)).toEqual([3, 4])
    expect(d.get('N')).toBe(12)
    expect(d.get('F x')).toBe(true)
  })

  it('stops at operators', () => {
    const lx = new Lexer(new TextEncoder().encode('612 0 0 792 0 0 cm /Im0 Do'))
    const vals = []
    let v
    while ((v = lx.value()) !== undefined) vals.push(v)
    expect(vals).toEqual([612, 0, 0, 792, 0, 0])
    expect(lx.word()).toBe('cm')
  })
})

describe.skipIf(!existsSync(jpegPdf))('PDF fast path', () => {
  it('classifies each case in Mixed pages.pdf', async () => {
    const { expected } = JSON.parse(readFileSync(join(pdfDir, 'Mixed pages.json'), 'utf8')) as { expected: string[] }
    const plan = await planPdf(await openAsBlob(join(pdfDir, 'Mixed pages.pdf')))
    expect(plan.pages.map(p => p.kind)).toEqual(expected)
    expect(plan.pages.map(p => p.reason ?? '')).toEqual([
      '', 'draws more than one image (BT)', 'draws more than one image (rg)', 'rotated page', 'image does not fill the page', '',
    ])
  })

  for (const [label, path] of [['xref table', jpegPdf], ['object streams', objstmPdf]] as const) {
    it.skipIf(!existsSync(path))(`finds every page's original JPEG (${label})`, async () => {
      const file = await openAsBlob(path)
      const plan = await planPdf(file)
      expect(plan.pages).toHaveLength(68)
      expect(plan.pages.every(p => p.kind === 'jpeg')).toBe(true)
      // Reads a sliver of the file, never the images.
      expect(plan.bytesRead).toBeLessThan(file.size / 20)

      const { pages } = JSON.parse(readFileSync(join(pdfDir, 'Superworld Comics 001 (JPEG pages).json'), 'utf8')) as { pages: string[] }
      const zip = new ZipArchive(await openAsBlob(join(comics, 'Superworld Comics 001 (Komos, 1940).cbz')))
      await zip.list()
      for (const i of [0, 33, 67]) {
        const p = plan.pages[i]!
        const fromPdf = new Uint8Array(await file.slice(p.offset!, p.offset! + p.length!).arrayBuffer())
        const fromCbz = new Uint8Array(await (await zip.read(pages[i]!)).arrayBuffer())
        expect(Buffer.compare(fromPdf, fromCbz), `page ${i + 1}`).toBe(0)
      }
      await zip.close()
    })
  }

  it.skipIf(!existsSync(iaPdf))('sends Internet Archive MRC pages (JPEG 2000 + JBIG2 layers) to rendering', async () => {
    const plan = await planPdf(await openAsBlob(iaPdf))
    expect(plan.pages).toHaveLength(68)
    expect(plan.pages.every(p => p.kind === 'render')).toBe(true)
    console.log('IA reasons:', [...new Set(plan.pages.map(p => p.reason))])
  })
})
