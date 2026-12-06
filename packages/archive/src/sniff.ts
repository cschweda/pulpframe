/**
 * What a file really is, from its first bytes. Extensions lie: many .cbr files
 * are ZIPs and some .cbz files are RARs, so the reader never trusts the name.
 */
import type { RangeFile } from '@pulpframe/core'

export type ArchiveKind = 'zip' | 'rar4' | 'rar5' | '7z' | 'pdf'

/** How many leading bytes sniffFormat needs. */
export const SNIFF_BYTES = 8

const startsWith = (b: Uint8Array, sig: number[]) => sig.every((v, i) => b[i] === v)

export function sniffFormat(b: Uint8Array): ArchiveKind | null {
  // PK\3\4 (normal), PK\5\6 (empty archive), PK\7\8 (spanned marker)
  if (b[0] === 0x50 && b[1] === 0x4b && [0x03, 0x05, 0x07].includes(b[2]!) && b[3] === b[2]! + 1) return 'zip'
  if (startsWith(b, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00])) return 'rar5'
  if (startsWith(b, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00])) return 'rar4'
  if (startsWith(b, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return '7z'
  if (startsWith(b, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'pdf' // %PDF-
  return null
}

export async function sniffFile(file: Blob | RangeFile): Promise<ArchiveKind | null> {
  return sniffFormat(new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer()))
}

/** The kind a file's extension promises, to report misnamed files. */
export function kindFromExtension(name: string): ArchiveKind | null {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  if (ext === 'cbz' || ext === 'zip') return 'zip'
  if (ext === 'cbr' || ext === 'rar') return 'rar4' // RAR4 or RAR5; compare with sameFamily
  if (ext === 'cb7' || ext === '7z') return '7z'
  if (ext === 'pdf') return 'pdf'
  return null
}

export function sameFamily(a: ArchiveKind, b: ArchiveKind): boolean {
  const family = (k: ArchiveKind) => (k === 'rar5' ? 'rar4' : k)
  return family(a) === family(b)
}
