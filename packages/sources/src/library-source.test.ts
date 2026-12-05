import { describe, expect, it } from 'vitest'
import { formatFromName, isIgnored, isImageName } from './library-source'
import { naturalCompare } from './handle-store'

describe('formatFromName', () => {
  it.each([
    ['Conan 001.cbz', 'cbz'], ['Conan 001.CBR', 'cbr'], ['issue.cb7', 'cb7'], ['scan.pdf', 'pdf'],
    ['old.zip', 'cbz'], ['old.rar', 'cbr'], ['old.7z', 'cb7'],
  ])('%s → %s', (name, format) => {
    expect(formatFromName(name)).toBe(format)
  })
  it('ignores other files', () => {
    expect(formatFromName('notes.txt')).toBeNull()
    expect(formatFromName('cbz')).toBeNull()
  })
})

describe('isIgnored', () => {
  it('skips macOS resource forks and dot-files', () => {
    expect(isIgnored('._Conan 001.cbr')).toBe(true)
    expect(isIgnored('.DS_Store')).toBe(true)
    expect(isIgnored('__MACOSX')).toBe(true)
    expect(isIgnored('Conan 001.cbr')).toBe(false)
  })
})

describe('isImageName', () => {
  it('recognises page images', () => {
    expect(isImageName('page 01.JPG')).toBe(true)
    expect(isImageName('page.jxl')).toBe(true)
    expect(isImageName('ComicInfo.xml')).toBe(false)
  })
})

describe('naturalCompare', () => {
  it('sorts numbers by value, not character by character', () => {
    expect(['page 10.jpg', 'page 2.jpg', 'page 1.jpg'].sort(naturalCompare))
      .toEqual(['page 1.jpg', 'page 2.jpg', 'page 10.jpg'])
  })
})
