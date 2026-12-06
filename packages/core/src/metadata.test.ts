import { describe, expect, it } from 'vitest'
import { MAX_COMICINFO, issueMetadata, parseComicInfo, parseFileName } from './metadata'

describe('parseFileName', () => {
  const cases: [string, string | undefined, Partial<ReturnType<typeof parseFileName>>][] = [
    ['Conan the Barbarian 012 (1971).cbz', undefined, { series: 'Conan the Barbarian', number: '12', year: 1971 }],
    ['Sgt. Rock #302 (1977).cbr', undefined, { series: 'Sgt. Rock', number: '302', year: 1977 }],
    ['Savage Sword of Conan v1 069 (1981) (c2c) (Group-DCP).cbr', undefined, { series: 'Savage Sword of Conan', volume: 1, number: '69', year: 1981 }],
    ['Savage Sword of Conan 069.cbz', undefined, { series: 'Savage Sword of Conan', number: '69', year: null }],
    ['Pirates Comics 001 (Hillman 1950).cbz', undefined, { series: 'Pirates Comics', number: '1', year: 1950 }],
    ['Conan the Barbarian #1 - The Coming of Conan.cbz', undefined, { series: 'Conan the Barbarian', number: '1', title: 'The Coming of Conan' }],
    ['Conan_the_Barbarian_024_(1973).cbz', undefined, { series: 'Conan the Barbarian', number: '24', year: 1973 }],
    ['Conan.the.Barbarian.025.1973.cbr', undefined, { series: 'Conan the Barbarian', number: '25', year: 1973 }],
    ['Jumbo Comics 105 [Fiction House] (1947).cbz', undefined, { series: 'Jumbo Comics', number: '105', year: 1947 }],
    ['Batman 000 (1994).cbz', undefined, { series: 'Batman', number: '0', year: 1994 }],
    ['Uncanny X-Men 012.1 (2012).cbz', undefined, { series: 'Uncanny X-Men', number: '12.1', year: 2012 }],
    ['2000 AD 0042 (1977).cbz', undefined, { series: '2000 AD', number: '42', year: 1977 }],
    ['Sgt. Rock Annual 2 (1982).cbr', undefined, { series: 'Sgt. Rock Annual', number: '2', year: 1982 }],
    ['Weird Tales 1934.pdf', undefined, { series: 'Weird Tales', number: null, year: 1934 }],
    ['Detective Comics #1000 (2019).cbz', undefined, { series: 'Detective Comics', number: '1000', year: 2019 }],
    ['Action Comics 1950 (2016).cbz', undefined, { series: 'Action Comics', number: '1950', year: 2016 }],
    // No number at all: a graphic novel or one-shot.
    ['The Hobbit (1989).cbz', undefined, { series: 'The Hobbit', number: null, year: 1989 }],
    // A bare number: the series comes from the folder.
    ['012.cbz', 'Conan the Barbarian (1970)/012.cbz', { series: 'Conan the Barbarian', number: '12', year: null }],
    ['Issue 7.cbz', 'Sgt Rock/Issue 7.cbz', { series: 'Sgt Rock', number: '7' }],
    // An image folder (no extension).
    ['Pepper&Carrot ep01', undefined, { series: 'Pepper&Carrot', number: '1' }],
  ]
  for (const [name, path, want] of cases) {
    it(name, () => expect(parseFileName(name, path)).toMatchObject(want))
  }
})

describe('parseComicInfo', () => {
  it('reads the fields the catalog uses, decoding entities', () => {
    const xml = `<?xml version="1.0"?>
<ComicInfo xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <Title>Tower of the Elephant</Title>
  <Series>Conan the Barbarian</Series>
  <Number>4</Number>
  <Volume>1970</Volume>
  <Year>1971</Year>
  <Publisher>Marvel &amp; Co</Publisher>
  <Summary><![CDATA[Conan & the tower.]]></Summary>
  <Manga>No</Manga>
</ComicInfo>`
    expect(parseComicInfo(xml)).toMatchObject({
      title: 'Tower of the Elephant', series: 'Conan the Barbarian', number: '4', year: 1971, publisher: 'Marvel & Co', summary: 'Conan & the tower.', rtl: false,
    })
  })

  it('manga right to left; bad or empty input gives nothing', () => {
    expect(parseComicInfo('<ComicInfo><Manga>YesAndRightToLeft</Manga></ComicInfo>').rtl).toBe(true)
    expect(parseComicInfo('not xml')).toEqual({})
    expect(parseComicInfo('<ComicInfo><Year>abc</Year><Series> </Series></ComicInfo>')).toEqual({})
  })
})

describe('issueMetadata', () => {
  it('ComicInfo wins field by field over the file name', () => {
    const m = issueMetadata('Conan 004 (1971).cbz', 'Conan 004 (1971).cbz', '<ComicInfo><Series>Conan the Barbarian</Series><Title>Tower of the Elephant</Title></ComicInfo>')
    expect(m).toMatchObject({ series: 'Conan the Barbarian', number: '4', year: 1971, title: 'Tower of the Elephant' })
  })
})

describe('hostile ComicInfo.xml (red/blue audit D4, A2, A8)', () => {
  it('parses a megabyte of unclosed tags quickly', () => {
    const xml = '<ComicInfo>' + '<Series>'.repeat(120_000)
    expect(xml.length).toBeLessThanOrEqual(MAX_COMICINFO)
    const t0 = performance.now()
    expect(parseComicInfo(xml)).toEqual({})
    issueMetadata('a.cbz', 'a.cbz', xml)
    expect(performance.now() - t0).toBeLessThan(500)
  })

  it('ignores a ComicInfo.xml over the limit', () => {
    expect(parseComicInfo(`<ComicInfo><Series>Big</Series>${' '.repeat(MAX_COMICINFO)}</ComicInfo>`)).toEqual({})
  })

  it('turns a character reference that isn’t a character into U+FFFD', () => {
    expect(parseComicInfo('<ComicInfo><Series>A&#x110000;B&#xD800;C&#65;</Series></ComicInfo>').series).toBe('A�B�CA')
  })

  it('cuts a very long file name before parsing it', () => {
    const t0 = performance.now()
    parseFileName(`${'a '.repeat(20_000)}001.cbz`)
    expect(performance.now() - t0).toBeLessThan(200)
  })
})
