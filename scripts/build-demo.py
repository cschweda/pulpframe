#!/usr/bin/env python3
"""
Build the demo library ("Try the demo") in fixtures/demo/ from the downloaded
test comics (scripts/fetch-fixtures.sh), and write its manifest.json.

Public domain only: each comic carries the Internet Archive's Public Domain
Mark (re-checked 6 December 2026; see fixtures/comics/SOURCES.md). The dev
server serves the folder at /demo/; on pulpframe.com it's uploaded to the
droplet (docs/deploy.md). Not committed.

The app downloads each demo comic whole, so large scans are shrunk: their
pages halved in size and saved again as JPEG (djpeg/cjpeg, brew install
jpeg-turbo), the way scripts/build-sample.sh makes the sample comic.
Others are hard-linked when possible (no extra disk space).
"""
import json, os, shutil, subprocess, sys, tempfile, zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'fixtures' / 'comics'
OUT = ROOT / 'fixtures' / 'demo'

# (source file, path in the demo library, shrink the pages)
COMICS = [
    ('Pirates Comics 001 (Hillman, 1950).cbz', 'Pirates Comics/Pirates Comics 001 (1950).cbz', False),
    ('Pirates Comics 002 (Hillman, 1950).cbr', 'Pirates Comics/Pirates Comics 002 (1950).cbr', False),
    ('Jumbo Comics 105 (Fiction House, 1947).cbr', 'Jumbo Comics/Jumbo Comics 105 (1947).cbr', False),
    ('Superworld Comics 001 (Komos, 1940).cbz', 'Superworld Comics/Superworld Comics 001 (1940).cbz', True),
]

CREDITS = [
    'Pirates Comics 1 and 2 (Hillman, 1950), Jumbo Comics 105 (Fiction House, 1947) and Superworld Comics 1 (Komos, 1940): public domain (Public Domain Mark 1.0), scans from the Internet Archive.',
    'Superworld Comics 1 is shown at half the scan’s size, to keep the download small.',
]


def shrink(src: Path, dest: Path):
    """Copy a CBZ with each JPEG page halved in size and saved again at quality 70."""
    with tempfile.TemporaryDirectory() as tmp, zipfile.ZipFile(src) as zin, \
            zipfile.ZipFile(dest, 'w', zipfile.ZIP_STORED) as zout:
        for info in sorted(zin.infolist(), key=lambda i: i.filename):
            if info.is_dir():
                continue
            data = zin.read(info)
            if info.filename.lower().endswith(('.jpg', '.jpeg')):
                page = Path(tmp) / 'page.jpg'
                page.write_bytes(data)
                ppm = subprocess.run(['djpeg', '-scale', '1/2', str(page)], check=True, capture_output=True).stdout
                data = subprocess.run(['cjpeg', '-quality', '70', '-optimize', '-progressive'],
                                      input=ppm, check=True, capture_output=True).stdout
            zout.writestr(zipfile.ZipInfo(Path(info.filename).name, date_time=info.date_time), data)


def main():
    missing = [s for s, _, _ in COMICS if not (SRC / s).exists()]
    if missing:
        sys.exit('Missing (run scripts/fetch-fixtures.sh first):\n  ' + '\n  '.join(missing))
    if any(s for _, _, s in COMICS) and not shutil.which('cjpeg'):
        sys.exit('Needs djpeg and cjpeg: brew install jpeg-turbo')
    if OUT.exists():
        shutil.rmtree(OUT)
    comics = []
    for src, rel, small in COMICS:
        dest = OUT / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        if small:
            shrink(SRC / src, dest)
        else:
            try:
                os.link(SRC / src, dest)
            except OSError:
                shutil.copy2(SRC / src, dest)
        st = dest.stat()
        comics.append({'path': rel, 'size': st.st_size, 'mtime': int(st.st_mtime * 1000)})
        print(f'  {rel}: {st.st_size / 1e6:.0f} MB')
    manifest = {'name': 'PulpFrame demo', 'credits': CREDITS, 'comics': comics}
    (OUT / 'manifest.json').write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')
    total = sum(c['size'] for c in comics)
    print(f'{len(comics)} comics, {total / 1e6:.0f} MB in {OUT.relative_to(ROOT)}')


if __name__ == '__main__':
    main()
