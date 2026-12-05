#!/usr/bin/env python3
"""
Build a "ZIP of comics" from the public-domain fixtures, for the collection
browser: fixtures/comics/collection/Collection test.zip (~60 MB, not committed).

  Hillman/Pirates Comics 001 (Hillman, 1950).cbz     stored: read in place
  Hillman/Pirates Comics 002 (Hillman, 1950).cbr     deflated: unpacked to disk
  Superworld/Mixed pages.pdf                         stored PDF
  Pepper and Carrot 01/*.jpg                         a folder of pages (CC BY)
  More/Inner collection.zip                          deflated ZIP of comics, holding
      Pirates Comics 001 (Hillman, 1950) SOLID.cb7
  readme.txt, __MACOSX/._*                           debris to ignore

Usage (after pnpm fixtures and scripts/build-pdf-fixtures.py):
  python3 -I scripts/build-collection-fixture.py
"""
import io, os, sys, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
COMICS = os.path.join(ROOT, 'fixtures', 'comics')
OUT = os.path.join(COMICS, 'collection', 'Collection test.zip')
STORED, DEFLATED = zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED

def need(*parts):
    p = os.path.join(COMICS, *parts)
    if not os.path.exists(p):
        sys.exit(f'missing {os.path.relpath(p, ROOT)}: run pnpm fixtures and scripts/build-pdf-fixtures.py first')
    return p

def main():
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    inner = io.BytesIO()
    with zipfile.ZipFile(inner, 'w') as z:
        z.write(need('Pirates Comics 001 (Hillman, 1950) SOLID.cb7'), 'Pirates Comics 001 (Hillman, 1950) SOLID.cb7', STORED)
    with zipfile.ZipFile(OUT, 'w') as z:
        z.writestr('readme.txt', 'A collection of public-domain and CC BY comics for the PulpFrame tests.\n', DEFLATED)
        z.write(need('Pirates Comics 001 (Hillman, 1950).cbz'), 'Hillman/Pirates Comics 001 (Hillman, 1950).cbz', STORED)
        z.write(need('Pirates Comics 002 (Hillman, 1950).cbr'), 'Hillman/Pirates Comics 002 (Hillman, 1950).cbr', DEFLATED)
        z.write(need('pdf', 'Mixed pages.pdf'), 'Superworld/Mixed pages.pdf', STORED)
        with zipfile.ZipFile(need('Pepper and Carrot 01 (CC-BY, David Revoy).cbz')) as pc:
            for name in sorted(pc.namelist()):
                if name.lower().endswith(('.jpg', '.jpeg', '.png')):
                    z.writestr(f'Pepper and Carrot 01/{os.path.basename(name)}', pc.read(name), STORED)
        z.writestr('More/Inner collection.zip', inner.getvalue(), DEFLATED)
        z.writestr('__MACOSX/Hillman/._Pirates Comics 001 (Hillman, 1950).cbz', b'\0' * 64, DEFLATED)
    print(f'wrote {os.path.relpath(OUT, ROOT)} ({os.path.getsize(OUT) / 1048576:.1f} MB)')

if __name__ == '__main__':
    main()
