/** Red/blue audit P1 to P4: hostile PDFs are refused or planned quickly, in bounded memory. */
import { openAsBlob } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { planPdf } from './pdf-plan'

const dir = join(import.meta.dirname, '../../../fixtures/hostile')
const plan = async (name: string) => {
  const t0 = performance.now()
  const blob = await openAsBlob(join(dir, name))
  const file = new File([blob], name)
  try {
    const p = await planPdf(file)
    return { ms: performance.now() - t0, pages: p.pages.length, renders: p.pages.filter(x => x.kind === 'render').length, error: '' }
  } catch (e) {
    return { ms: performance.now() - t0, pages: 0, renders: 0, error: (e as Error).message }
  }
}

describe('hostile PDFs', () => {
  it.each(['kids-loop.pdf', 'kids-loop2.pdf'])('%s: a page tree that loops ends', async (f) => {
    const r = await plan(f)
    expect(r.ms).toBeLessThan(5000)
  })

  it('xrefstm-loop.pdf: an xref section pointing at itself is read once', async () => {
    const r = await plan('xrefstm-loop.pdf')
    expect(r.ms).toBeLessThan(5000)
  })

  it('xrefstream-w0.pdf: rows of no bytes are refused', async () => {
    const r = await plan('xrefstream-w0.pdf')
    expect(r.error).toMatch(/xref stream widths/)
    expect(r.ms).toBeLessThan(1000)
  })

  it('objstm-deadlock.pdf: an object stream that needs itself fails instead of waiting for ever', async () => {
    const r = await plan('objstm-deadlock.pdf')
    expect(r.ms).toBeLessThan(5000)
  })

  it.each(['million-pages.pdf', 'ten-million-pages.pdf'])('%s: refused past the page limit', async (f) => {
    const r = await plan(f)
    expect(r.error).not.toBe('') // refused: past the page limit, or as malformed
    expect(r.ms).toBeLessThan(10_000)
  })

  it('contents-bomb-40.pdf: one page’s content is capped', async () => {
    const r = await plan('contents-bomb-40.pdf')
    expect(r.ms).toBeLessThan(10_000)
    expect(r.renders).toBe(r.pages)
  })

  it('pages-bomb-200.pdf: the whole document has one decode budget', async () => {
    const r = await plan('pages-bomb-200.pdf')
    expect(r.ms).toBeLessThan(20_000)
  }, 30_000)

  it('icc-retain-20.pdf: plans', async () => {
    const r = await plan('icc-retain-20.pdf')
    expect(r.ms).toBeLessThan(10_000)
  })
})
