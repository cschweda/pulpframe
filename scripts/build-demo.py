#!/usr/bin/env python3
"""
Build the demo library (Phase 1 step 7) in fixtures/demo/ from the downloaded
public-domain and CC-BY test comics (scripts/fetch-fixtures.sh), and write its
manifest.json. The dev server serves it at /demo/; later the droplet does.

Only public-domain or CC material goes in: see fixtures/comics/SOURCES.md.
Files are hard-linked when possible (no extra disk space). Not committed.
"""
import json, os, shutil, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'fixtures' / 'comics'
OUT = ROOT / 'fixtures' / 'demo'

# (source file, path in the demo library)
COMICS = [
    ('Pirates Comics 001 (Hillman, 1950).cbz', 'Pirates Comics/Pirates Comics 001 (1950).cbz'),
    ('Pirates Comics 002 (Hillman, 1950).cbr', 'Pirates Comics/Pirates Comics 002 (1950).cbr'),
    ('Jumbo Comics 105 (Fiction House, 1947).cbr', 'Jumbo Comics/Jumbo Comics 105 (1947).cbr'),
    ('Pepper and Carrot 01 (CC-BY, David Revoy).cbz', 'Pepper and Carrot/Pepper and Carrot 01 - The Potion of Flight.cbz'),
]

CREDITS = [
    'Pepper&Carrot episode 1, "The Potion of Flight", by David Revoy (www.peppercarrot.com), CC-BY 4.0. Unmodified page images packaged as a CBZ.',
    'Pirates Comics 1 and 2 (Hillman, 1950) and Jumbo Comics 105 (Fiction House, 1947): public domain, scans from the Internet Archive.',
]

def main():
    missing = [s for s, _ in COMICS if not (SRC / s).exists()]
    if missing:
        sys.exit('Missing (run scripts/fetch-fixtures.sh first):\n  ' + '\n  '.join(missing))
    if OUT.exists():
        shutil.rmtree(OUT)
    comics = []
    for src, rel in COMICS:
        dest = OUT / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        try:
            os.link(SRC / src, dest)
        except OSError:
            shutil.copy2(SRC / src, dest)
        st = dest.stat()
        comics.append({'path': rel, 'size': st.st_size, 'mtime': int(st.st_mtime * 1000)})
    manifest = {'name': 'PulpFrame demo', 'credits': CREDITS, 'comics': comics}
    (OUT / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    total = sum(c['size'] for c in comics)
    print(f'{len(comics)} comics, {total / 1e6:.0f} MB in {OUT.relative_to(ROOT)}')

if __name__ == '__main__':
    main()
