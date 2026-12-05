/**
 * Helpers for the fingerprint tests and demo (Phase 0 goal 5).
 */
import { BlobReader, BlobWriter, ZipReader, ZipWriter } from '@zip.js/zip.js'
import { isPagePath, orderPages } from './pages'

/** The page names of a CBZ, in reading order (what the §5 re-link fallback compares). */
export async function zipPageNames(file: Blob): Promise<string[]> {
  const reader = new ZipReader(new BlobReader(file))
  try {
    const entries = await reader.getEntries()
    return orderPages(entries.filter(e => !e.directory && isPagePath(e.filename)).map(e => ({ path: e.filename }))).map(e => e.path)
  } finally {
    await reader.close()
  }
}

/**
 * Do what a tagging tool such as ComicTagger does to a CBZ: copy every entry
 * as-is except an old ComicInfo.xml, add the new one at the end and write a
 * new central directory.
 */
export async function addComicInfo(file: Blob, xml: string): Promise<Blob> {
  const writer = new ZipWriter(new BlobWriter('application/vnd.comicbook+zip'))
  await writer.appendZip(new BlobReader(file), {
    filter: entry => entry.filename.toLowerCase() !== 'comicinfo.xml',
  })
  await writer.add('ComicInfo.xml', new BlobReader(new Blob([xml])), { level: 6 })
  return writer.close()
}

export const SAMPLE_COMICINFO = `<?xml version="1.0" encoding="utf-8"?>
<ComicInfo xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">
  <Series>Test Series</Series>
  <Number>1</Number>
  <Year>1977</Year>
  <Notes>Tagged by the PulpFrame fingerprint test</Notes>
</ComicInfo>
`

/** A different comic for the demo: the same CBZ with its last page left out. */
export async function withoutLastPage(file: Blob): Promise<Blob> {
  const last = (await zipPageNames(file)).at(-1)
  const writer = new ZipWriter(new BlobWriter('application/vnd.comicbook+zip'))
  await writer.appendZip(new BlobReader(file), { filter: entry => entry.filename !== last })
  return writer.close()
}
