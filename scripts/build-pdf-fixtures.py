#!/usr/bin/env python3
"""
Build the PDF test files for goal 3 (design.md §8, the PDF exception) from the
public-domain fixtures. Standard library only; qpdf is optional.

  fixtures/comics/pdf/Superworld Comics 001 (JPEG pages).pdf
      Every page of the Superworld CBZ embedded unchanged, one JPEG per page,
      classic xref table: the "scanned PDF" the fast path is for.
  fixtures/comics/pdf/Superworld Comics 001 (JPEG pages, object streams).pdf
      The same through `qpdf --object-streams=generate`: compressed xref
      stream and object streams, as modern PDF tools write them.
  fixtures/comics/pdf/Mixed pages.pdf
      Six pages that must each be classified a known way (see EXPECTED).

Usage (from the repo root, after scripts/fetch-fixtures.sh):
  python3 -I scripts/build-pdf-fixtures.py
"""
import json, os, shutil, subprocess, sys, zipfile, zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'fixtures/comics/Superworld Comics 001 (Komos, 1940).cbz')
OUT = os.path.join(ROOT, 'fixtures/comics/pdf')

# Expected classification of Mixed pages.pdf, page by page.
EXPECTED = ['jpeg', 'render', 'render', 'render', 'render', 'jpeg']


def jpeg_size(data):
    i = 2
    while i < len(data):
        if data[i] != 0xFF:
            raise ValueError('bad JPEG')
        marker = data[i + 1]
        length = int.from_bytes(data[i + 2:i + 4], 'big')
        if marker in (0xC0, 0xC1, 0xC2):
            h = int.from_bytes(data[i + 5:i + 7], 'big')
            w = int.from_bytes(data[i + 7:i + 9], 'big')
            comps = data[i + 9]
            return w, h, comps
        i += 2 + length
    raise ValueError('no SOF')


class Pdf:
    def __init__(self):
        self.objs = []  # bytes per object, numbered from 1

    def add(self, body):
        self.objs.append(body)
        return len(self.objs)

    def stream(self, dict_body, data):
        return self.add(b'<< ' + dict_body + b' /Length %d >>\nstream\n' % len(data) + data + b'\nendstream')

    def write(self, path, root):
        out = bytearray(b'%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')
        offsets = []
        for n, body in enumerate(self.objs, 1):
            offsets.append(len(out))
            out += b'%d 0 obj\n' % n + body + b'\nendobj\n'
        xref = len(out)
        out += b'xref\n0 %d\n0000000000 65535 f \n' % (len(self.objs) + 1)
        for o in offsets:
            out += b'%010d 00000 n \n' % o
        out += b'trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n' % (len(self.objs) + 1, root, xref)
        with open(path, 'wb') as f:
            f.write(out)


def image_xobject(pdf, data):
    w, h, comps = jpeg_size(data)
    cs = b'/DeviceGray' if comps == 1 else b'/DeviceRGB'
    return pdf.stream(b'/Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace %s /BitsPerComponent 8 /Filter /DCTDecode' % (w, h, cs), data), w, h


def finish(pdf, page_ids, path):
    # Pages object is added last; fix up each page's /Parent placeholder.
    pages_id = len(pdf.objs) + 1
    for pid in page_ids:
        pdf.objs[pid - 1] = pdf.objs[pid - 1].replace(b'/Parent 0 0 R', b'/Parent %d 0 R' % pages_id)
    kids = b' '.join(b'%d 0 R' % p for p in page_ids)
    pdf.add(b'<< /Type /Pages /Kids [ %s ] /Count %d >>' % (kids, len(page_ids)))
    root = pdf.add(b'<< /Type /Catalog /Pages %d 0 R >>' % pages_id)
    pdf.write(path, root)


def page(pdf, w, h, content, resources, extra=b''):
    c = pdf.stream(b'/Filter /FlateDecode', zlib.compress(content))
    return pdf.add(b'<< /Type /Page /Parent 0 0 R /MediaBox [0 0 %s %s] /Resources %s /Contents %d 0 R %s>>' % (
        fmt(w), fmt(h), resources, c, extra))


def fmt(v):
    return ('%.2f' % v).rstrip('0').rstrip('.').encode()


def full_page_image(pdf, data, extra=b'', content_extra=b''):
    img, w, h = image_xobject(pdf, data)
    pw, ph = w * 72 / 300, h * 72 / 300
    content = b'q %s 0 0 %s 0 0 cm /Im0 Do Q\n' % (fmt(pw), fmt(ph)) + content_extra
    return page(pdf, pw, ph, content, b'<< /XObject << /Im0 %d 0 R >> /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>' % img, extra), img


def main():
    if not os.path.exists(SRC):
        sys.exit('Run scripts/fetch-fixtures.sh first')
    os.makedirs(OUT, exist_ok=True)
    with zipfile.ZipFile(SRC) as z:
        names = sorted((n for n in z.namelist() if n.lower().endswith(('.jpg', '.jpeg')) and not n.startswith('__MACOSX')))
        pages = [(n, z.read(n)) for n in names]

    # 1. One JPEG per page.
    pdf = Pdf()
    ids = [full_page_image(pdf, data)[0] for _, data in pages]
    plain = os.path.join(OUT, 'Superworld Comics 001 (JPEG pages).pdf')
    finish(pdf, ids, plain)
    # Page order, so tests can compare bytes with the CBZ.
    with open(os.path.join(OUT, 'Superworld Comics 001 (JPEG pages).json'), 'w') as f:
        json.dump({'source': os.path.basename(SRC), 'pages': names}, f, indent=1)

    # 2. Object streams + xref stream.
    if shutil.which('qpdf'):
        objstm = os.path.join(OUT, 'Superworld Comics 001 (JPEG pages, object streams).pdf')
        subprocess.run(['qpdf', '--object-streams=generate', plain, objstm], check=True)
    else:
        print('qpdf not found: skipped the object-streams copy (brew install qpdf)')

    # 3. Mixed pages, one of each case.
    a, b = pages[0][1], pages[1][1]
    pdf = Pdf()
    ids = []
    ids.append(full_page_image(pdf, a)[0])                                        # jpeg
    ids.append(full_page_image(pdf, b, content_extra=b'BT /F1 24 Tf 40 40 Td (Added caption) Tj ET\n')[0])  # text on top
    ids.append(page(pdf, 612, 792, b'0.9 0.2 0.1 rg 50 50 512 692 re f BT /F1 48 Tf 100 400 Td (Vector page) Tj ET\n',
                    b'<< /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>'))  # vector
    ids.append(full_page_image(pdf, a, extra=b'/Rotate 90 ')[0])                   # rotated
    img, w, h = image_xobject(pdf, b)                                              # image inset, not full page
    ids.append(page(pdf, 612, 792, b'q 300 0 0 400 156 196 cm /Im0 Do Q\n', b'<< /XObject << /Im0 %d 0 R >> >>' % img))
    # Full page again, through marked content and a clip to the page (as many tools write it).
    img, w, h = image_xobject(pdf, a)
    pw, ph = w * 72 / 300, h * 72 / 300
    ids.append(page(pdf, pw, ph, b'/Artifact BMC q 0 0 %s %s re W n %s 0 0 %s 0 0 cm /Im0 Do Q EMC\n' % (fmt(pw), fmt(ph), fmt(pw), fmt(ph)),
                    b'<< /XObject << /Im0 %d 0 R >> >>' % img))
    finish(pdf, ids, os.path.join(OUT, 'Mixed pages.pdf'))
    with open(os.path.join(OUT, 'Mixed pages.json'), 'w') as f:
        json.dump({'expected': EXPECTED}, f)

    for n in sorted(os.listdir(OUT)):
        print('%8.1f MB  %s' % (os.path.getsize(os.path.join(OUT, n)) / 1048576, n))


main()
