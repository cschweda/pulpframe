import { describe, expect, it } from 'vitest'
import { findComicInfo, isPagePath, orderPages, pageType } from './pages'

describe('isPagePath', () => {
  it('keeps images and drops junk', () => {
    expect(isPagePath('Issue 1/page 01.jpg')).toBe(true)
    expect(isPagePath('P01.PNG')).toBe(true)
    expect(isPagePath('folder\\page.webp')).toBe(true)
    expect(isPagePath('__MACOSX/Issue 1/._page 01.jpg')).toBe(false)
    expect(isPagePath('Issue 1/._page 01.jpg')).toBe(false)
    expect(isPagePath('.thumbs/cover.jpg')).toBe(false)
    expect(isPagePath('Savage Sword_066-68BC.sfv')).toBe(false)
    expect(isPagePath('ComicInfo.xml')).toBe(false)
    expect(isPagePath('page.jxl')).toBe(false)
    expect(isPagePath('Thumbs.db')).toBe(false)
  })

  it('gives MIME types', () => {
    expect(pageType('a.JPEG')).toBe('image/jpeg')
    expect(pageType('a.avif')).toBe('image/avif')
    expect(pageType('a.txt')).toBeNull()
  })
})

describe('orderPages', () => {
  it('sorts naturally on the full path and filters non-pages', () => {
    const paths = ['p10.jpg', 'p2.jpg', 'p1.jpg', 'notes.txt', '._p3.jpg', 'Extras/z.jpg', 'P3.jpg']
    expect(orderPages(paths.map(path => ({ path }))).map(e => e.path))
      .toEqual(['Extras/z.jpg', 'p1.jpg', 'p2.jpg', 'P3.jpg', 'p10.jpg'])
  })
})

describe('findComicInfo', () => {
  it('finds ComicInfo.xml in any case, shallowest first', () => {
    expect(findComicInfo(['a/ComicInfo.xml', 'comicinfo.XML', 'p1.jpg'])).toBe('comicinfo.XML')
    expect(findComicInfo(['__MACOSX/ComicInfo.xml'])).toBeNull()
    expect(findComicInfo(['p1.jpg'])).toBeNull()
  })
})
