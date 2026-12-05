import { describe, expect, it } from 'vitest'
import { kindFromExtension, sameFamily, sniffFormat } from './sniff'

const b = (...n: number[]) => new Uint8Array(n)

describe('sniffFormat', () => {
  it('recognizes each format by its first bytes', () => {
    expect(sniffFormat(b(0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0))).toBe('zip')
    expect(sniffFormat(b(0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0))).toBe('zip')
    expect(sniffFormat(b(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00, 0xcf))).toBe('rar4')
    expect(sniffFormat(b(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00))).toBe('rar5')
    expect(sniffFormat(b(0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4))).toBe('7z')
    expect(sniffFormat(new TextEncoder().encode('%PDF-1.7'))).toBe('pdf')
  })

  it('returns null for anything else, including short input', () => {
    expect(sniffFormat(new TextEncoder().encode('<html>'))).toBeNull()
    expect(sniffFormat(b(0x50, 0x4b))).toBeNull()
    expect(sniffFormat(b())).toBeNull()
    expect(sniffFormat(b(0x50, 0x4b, 0x03, 0x05))).toBeNull()
  })
})

describe('extension checks', () => {
  it('treats RAR4 and RAR5 as the same family', () => {
    expect(kindFromExtension('Sgt Rock 010.CBR')).toBe('rar4')
    expect(sameFamily('rar5', kindFromExtension('x.cbr')!)).toBe(true)
    expect(sameFamily('zip', kindFromExtension('x.cbr')!)).toBe(false)
    expect(kindFromExtension('x.cb7')).toBe('7z')
    expect(kindFromExtension('notes.txt')).toBeNull()
  })
})
