#!/usr/bin/env python3
"""
Build the colour-fidelity test files for goal 6 (design.md §8).

Every file is a flat colour patch, so a single screen pixel says whether the
browser honoured its embedded colour profile. The trick is a "swapped" ICC
profile whose red and blue primaries are exchanged: the pixels are stored as
(40, 80, 200), and only a reader that applies the profile shows the intended
orange (200, 80, 40). Ignore the profile and you get blue. No real-world
profile could make the difference that obvious.

The profiles are written by this script (ICC v2), so the fixtures contain
nothing copied from anyone else and can be committed.

  fixtures/color/pages/*            the loose images
  fixtures/color/Color test.cbz     the same, stored, opened through zip.js
  fixtures/color/Color test.cb7     the same, opened through libarchive
  fixtures/color/Color test.pdf     JPEG pages with the profile in the PDF, not
                                    the JPEG (the PDF fast path must carry it
                                    over), plus one page pdf.js has to draw
  fixtures/color/expected.json      what each page should look like

Usage (from the repo root; needs uv, which fetches Pillow just for this run):
  uv run --with pillow --with pillow-jxl-plugin python3 -I scripts/build-color-fixtures.py
"""
import io, json, os, shutil, struct, subprocess, sys, zipfile, zlib

from PIL import Image

try:
    import pillow_jxl  # noqa: F401  (registers .jxl with Pillow)
    HAVE_JXL = True
except ImportError:
    HAVE_JXL = False

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'fixtures', 'color')
SIZE = 64

# --- colour maths -----------------------------------------------------------

def mat_mul(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)] for i in range(3)]

def mat_vec(m, v):
    return [sum(m[i][k] * v[k] for k in range(3)) for i in range(3)]

def mat_inv(m):
    (a, b, c), (d, e, f), (g, h, i) = m
    det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
    return [[(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det],
            [(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det],
            [(d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det]]

def xy_to_xyz(x, y):
    return [x / y, 1.0, (1 - x - y) / y]

D65 = xy_to_xyz(0.3127, 0.3290)
D50 = [0.9642, 1.0, 0.8249]  # the ICC profile connection space white

def rgb_to_xyz(primaries, white):
    """RGB -> XYZ matrix from xy primaries and a white point."""
    cols = [xy_to_xyz(*p) for p in primaries]
    m = [[cols[j][i] for j in range(3)] for i in range(3)]
    s = mat_vec(mat_inv(m), white)
    return [[m[i][j] * s[j] for j in range(3)] for i in range(3)]

BRADFORD = [[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]]

def adapt(src, dst):
    """Bradford chromatic adaptation matrix from white src to white dst."""
    s, d = mat_vec(BRADFORD, src), mat_vec(BRADFORD, dst)
    scale = [[d[i] / s[i] if i == j else 0 for j in range(3)] for i in range(3)]
    return mat_mul(mat_inv(BRADFORD), mat_mul(scale, BRADFORD))

SRGB_XY = [(0.640, 0.330), (0.300, 0.600), (0.150, 0.060)]
P3_XY = [(0.680, 0.320), (0.265, 0.690), (0.150, 0.060)]
SRGB_D65 = rgb_to_xyz(SRGB_XY, D65)
P3_D65 = rgb_to_xyz(P3_XY, D65)
TO_D50 = adapt(D65, D50)
SRGB_D50 = mat_mul(TO_D50, SRGB_D65)
P3_D50 = mat_mul(TO_D50, P3_D65)

def decode(v):  # sRGB transfer curve (Display P3 uses the same one)
    v /= 255
    return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4

def encode(v):
    v = max(0.0, min(1.0, v))
    return round(255 * (12.92 * v if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055))

def convert(rgb, src, dst):
    """Convert 8-bit RGB between two RGB spaces sharing a white (both D65)."""
    lin = mat_vec(mat_mul(mat_inv(dst), src), [decode(c) for c in rgb])
    return [encode(c) for c in lin]

def srgb_to_lab_d50(rgb):
    x, y, z = mat_vec(SRGB_D50, [decode(c) for c in rgb])
    f = lambda t: t ** (1 / 3) if t > 216 / 24389 else (24389 / 27 * t + 16) / 116
    fx, fy, fz = f(x / D50[0]), f(y / D50[1]), f(z / D50[2])
    return 116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)

# --- ICC v2 profiles ---------------------------------------------------------

def s15(v):
    return struct.pack('>i', round(v * 65536))

def xyz_tag(v):
    return b'XYZ \0\0\0\0' + b''.join(s15(c) for c in v)

def desc_tag(text):
    a = text.encode('ascii') + b'\0'
    return b'desc\0\0\0\0' + struct.pack('>I', len(a)) + a + b'\0' * 8 + b'\0' * 3 + b'\0' * 67

def text_tag(text):
    return b'text\0\0\0\0' + text.encode('ascii') + b'\0'

def srgb_curve():
    n = 1024
    return b'curv\0\0\0\0' + struct.pack('>I', n) + b''.join(
        struct.pack('>H', round(65535 * decode(255 * i / (n - 1)))) for i in range(n))

def icc(device_class, space, pcs, tags):
    """Assemble an ICC v2 profile. tags: list of (signature, data); equal data is shared."""
    table, blobs, offsets = [], b'', {}
    data_start = 128 + 4 + 12 * len(tags)
    for sig, data in tags:
        if data not in offsets:
            offsets[data] = data_start + len(blobs)
            blobs += data + b'\0' * (-len(data) % 4)
        table.append(struct.pack('>4sII', sig.encode(), offsets[data], len(data)))
    size = data_start + len(blobs)
    header = struct.pack('>I4sI4s4s4s', size, b'\0' * 4, 0x02100000, device_class.encode(), space.encode(), pcs.encode())
    header += struct.pack('>6H', 2026, 1, 1, 0, 0, 0) + b'acsp' + b'\0' * 4 + b'\0' * 4 + b'\0' * 8 + b'\0' * 8
    header += struct.pack('>I', 0) + b''.join(s15(c) for c in D50) + b'\0' * 4 + b'\0' * 16 + b'\0' * 28
    assert len(header) == 128
    return header + struct.pack('>I', len(tags)) + b''.join(table) + blobs

COPYRIGHT = 'No copyright. Made for the PulpFrame test suite (MIT).'

def rgb_profile(name, m):
    """Matrix/TRC RGB display profile; m is the D50 RGB->XYZ matrix."""
    col = lambda j: [m[i][j] for i in range(3)]
    trc = srgb_curve()
    return icc('mntr', 'RGB ', 'XYZ ', [
        ('desc', desc_tag(name)), ('cprt', text_tag(COPYRIGHT)), ('wtpt', xyz_tag(D50)),
        ('rXYZ', xyz_tag(col(0))), ('gXYZ', xyz_tag(col(1))), ('bXYZ', xyz_tag(col(2))),
        ('rTRC', trc), ('gTRC', trc), ('bTRC', trc),
    ])

def cmyk_profile(name, corner_rgb):
    """CMYK profile with a 2-point lut8 A2B0 to Lab: each CMYK corner maps to corner_rgb(c,m,y,k)."""
    lut = b'mft1\0\0\0\0' + bytes([4, 3, 2, 0])
    lut += b''.join(s15(1.0 if i == j else 0.0) for i in range(3) for j in range(3))
    lut += bytes(range(256)) * 4
    for c in (0, 1):
        for m in (0, 1):
            for y in (0, 1):
                for k in (0, 1):
                    L, a, b = srgb_to_lab_d50(corner_rgb(c, m, y, k))
                    lut += bytes([round(L * 255 / 100), round(a + 128), round(b + 128)])
    lut += bytes(range(256)) * 3
    return icc('prtr', 'CMYK', 'Lab ', [
        ('desc', desc_tag(name)), ('cprt', text_tag(COPYRIGHT)), ('wtpt', xyz_tag(D50)), ('A2B0', lut),
    ])

SWAP = [[row[2], row[1], row[0]] for row in SRGB_D50]  # red and blue primaries exchanged
SWAPPED_ICC = rgb_profile('PulpFrame test: sRGB with red and blue swapped', SWAP)
P3_ICC = rgb_profile('PulpFrame test: Display P3', P3_D50)

def naive_cmyk(c, m, y, k):
    return [round(255 * (1 - c) * (1 - k)), round(255 * (1 - m) * (1 - k)), round(255 * (1 - y) * (1 - k))]

SWAPPED_CMYK_ICC = cmyk_profile('PulpFrame test: CMYK with red and blue swapped', lambda *v: naive_cmyk(*v)[::-1])

# --- the cases ----------------------------------------------------------------

ORANGE = [200, 80, 40]
BLUE = ORANGE[::-1]
P3_ORANGE = convert(ORANGE, SRGB_D65, P3_D65)  # the same colour, stored as Display P3 numbers
GREEN = [0, 255, 0]
P3_GREEN_ON_P3 = GREEN  # P3 green, shown on a P3 screen
SRGB_GREEN_ON_P3 = convert(GREEN, SRGB_D65, P3_D65)  # sRGB green, shown on a P3 screen

def flat(rgb, mode='RGB'):
    return Image.new(mode, (SIZE, SIZE), tuple(rgb))

def jpeg(img, icc=None):
    b = io.BytesIO()
    img.save(b, 'JPEG', quality=100, subsampling=0, **({'icc_profile': icc} if icc else {}))
    return b.getvalue()

def png(img, icc=None):
    b = io.BytesIO()
    img.save(b, 'PNG', **({'icc_profile': icc} if icc else {}))
    return b.getvalue()

def webp(img, icc=None):
    b = io.BytesIO()
    img.save(b, 'WEBP', lossless=True, **({'icc_profile': icc} if icc else {}))
    return b.getvalue()

def avif(img, icc=None):
    b = io.BytesIO()
    img.save(b, 'AVIF', quality=100, subsampling='4:4:4', **({'icc_profile': icc} if icc else {}))
    return b.getvalue()

def jxl(img, icc=None):
    b = io.BytesIO()
    img.save(b, 'JXL', lossless=True, **({'icc_profile': icc} if icc else {}))
    return b.getvalue()

# id, file name, bytes, expectation. "honoured" is what a correct reader shows on
# an sRGB screen and "ignored" what it shows if it drops the profile;
# "p3" is the expectation on a Display P3 screen.
CASES = [
    ('untagged-jpeg', '01 untagged.jpg', jpeg(flat(ORANGE)), {'honoured': ORANGE, 'ignored': ORANGE,
        'about': 'No profile: shown as sRGB.'}),
    ('swapped-jpeg', '02 swapped profile.jpg', jpeg(flat(BLUE), SWAPPED_ICC), {'honoured': ORANGE, 'ignored': BLUE,
        'about': 'JPEG with an ICC profile (APP2).'}),
    ('swapped-png', '03 swapped profile.png', png(flat(BLUE), SWAPPED_ICC), {'honoured': ORANGE, 'ignored': BLUE,
        'about': 'PNG with an ICC profile (iCCP).'}),
    ('swapped-webp', '04 swapped profile.webp', webp(flat(BLUE), SWAPPED_ICC), {'honoured': ORANGE, 'ignored': BLUE,
        'about': 'WebP with an ICC profile (ICCP).'}),
    ('swapped-avif', '05 swapped profile.avif', avif(flat(BLUE), SWAPPED_ICC), {'honoured': ORANGE, 'ignored': BLUE,
        'about': 'AVIF with an ICC profile (colr).', 'tolerance': 6}),
    ('p3-jpeg', '06 Display P3.jpg', jpeg(flat(P3_ORANGE), P3_ICC), {'honoured': ORANGE, 'ignored': P3_ORANGE,
        'about': 'The same orange stored as Display P3: the profile a modern phone or Mac writes.'}),
    ('cmyk-untagged', '07 CMYK untagged.jpg', jpeg(flat([255, 0, 0, 0], 'CMYK')), {'honoured': [0, 255, 255], 'ignored': [0, 255, 255],
        'about': 'Pure cyan, CMYK JPEG, no profile: the browser\'s own CMYK conversion.', 'tolerance': 40}),
    ('cmyk-swapped', '08 CMYK swapped profile.jpg', jpeg(flat([255, 0, 0, 0], 'CMYK'), SWAPPED_CMYK_ICC), {'honoured': [255, 255, 0], 'ignored': [0, 255, 255],
        'about': 'Pure cyan, CMYK JPEG with a profile that turns it yellow.', 'tolerance': 12}),
    # Wide gamut: only telling on a P3 screen. On sRGB both are clipped to the same green.
    ('p3-green', '09 Display P3 green.png', png(flat(GREEN), P3_ICC), {'honoured': GREEN, 'ignored': GREEN,
        'p3': {'honoured': P3_GREEN_ON_P3, 'ignored': SRGB_GREEN_ON_P3},
        'css': {'honoured': 'color(display-p3 0 1 0)', 'ignored': 'rgb(0 255 0)'},
        'about': 'The greenest Display P3 green, beyond sRGB. A P3 screen should show it more saturated than the sRGB green next to it.'}),
    ('srgb-green', '10 sRGB green.png', png(flat(GREEN)), {'honoured': GREEN, 'ignored': GREEN,
        'p3': {'honoured': SRGB_GREEN_ON_P3, 'ignored': GREEN},
        'about': 'Plain sRGB green, untagged: the reference for case 09.'}),
]
if HAVE_JXL:
    # The JPEG XL encoder replaces a custom ICC profile with its own, so this one only tests support.
    CASES.append(('jxl', '11 JPEG XL.jxl', jxl(flat(ORANGE)), {'honoured': ORANGE, 'ignored': ORANGE,
        'about': 'JPEG XL. Not every browser can show it; PulpFrame should say so instead of showing nothing.', 'optional': True}))

# --- the PDF -----------------------------------------------------------------

def pdf(pages):
    """pages: list of (image_dict, image_bytes). Each page is a 64x64 pt page drawn by one image."""
    objs = []
    def add(body):
        objs.append(body)
        return len(objs)
    def stream(d, data):
        return f'<< {d} /Length {len(data)} >>\nstream\n'.encode() + data + b'\nendstream'
    icc_refs = {}
    def icc_obj(profile, n):
        if profile not in icc_refs:
            icc_refs[profile] = add(stream(f'/N {n} /Filter /FlateDecode', zlib.compress(profile)))
        return icc_refs[profile]
    kids = []
    pages_num = 1 + 1  # catalog is 1, page tree is 2
    objs.extend([None, None])
    for cs, filt, data in pages:
        if isinstance(cs, tuple):
            cs = f'[/ICCBased {icc_obj(*cs)} 0 R]'
        img = add(stream(f'/Type /XObject /Subtype /Image /Width {SIZE} /Height {SIZE} /ColorSpace {cs} /BitsPerComponent 8 /Filter /{filt}', data))
        content = add(stream('', f'q {SIZE} 0 0 {SIZE} 0 0 cm /Im0 Do Q'.encode()))
        kids.append(add(f'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {SIZE} {SIZE}] /Resources << /XObject << /Im0 {img} 0 R >> >> /Contents {content} 0 R >>'.encode()))
    objs[0] = b'<< /Type /Catalog /Pages 2 0 R >>'
    objs[1] = f'<< /Type /Pages /Kids [{" ".join(f"{k} 0 R" for k in kids)}] /Count {len(kids)} >>'.encode()
    out = b'%PDF-1.7\n%\xe2\xe3\xcf\xd3\n'
    offsets = []
    for i, body in enumerate(objs, 1):
        offsets.append(len(out))
        out += f'{i} 0 obj\n'.encode() + body + b'\nendobj\n'
    xref = len(out)
    out += f'xref\n0 {len(objs) + 1}\n0000000000 65535 f \n'.encode()
    out += b''.join(f'{o:010d} 00000 n \n'.encode() for o in offsets)
    out += f'trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n'.encode()
    return out

PDF_PAGES = [
    ('pdf-device-rgb', ('/DeviceRGB', 'DCTDecode', jpeg(flat(ORANGE))), {'honoured': ORANGE, 'ignored': ORANGE,
        'about': 'JPEG page, DeviceRGB: shown from its own bytes.', 'path': 'jpeg'}),
    ('pdf-icc-swapped', ((SWAPPED_ICC, 3), 'DCTDecode', jpeg(flat(BLUE))), {'honoured': ORANGE, 'ignored': BLUE,
        'about': 'JPEG page whose ICC profile is in the PDF, not the JPEG.', 'path': 'jpeg'}),
    ('pdf-icc-p3', ((P3_ICC, 3), 'DCTDecode', jpeg(flat(P3_ORANGE))), {'honoured': ORANGE, 'ignored': P3_ORANGE,
        'about': 'JPEG page tagged Display P3 in the PDF.', 'path': 'jpeg'}),
    ('pdf-drawn-swapped', ((SWAPPED_ICC, 3), 'FlateDecode', zlib.compress(bytes(BLUE) * SIZE * SIZE)), {'honoured': ORANGE, 'ignored': BLUE,
        'about': 'Raw pixels with an ICC profile: pdf.js has to draw this page.', 'path': 'render'}),
]

def with_css(exp):
    """CSS colours for the on-screen swatches: what the page should look like, and what it looks like if the profile is dropped."""
    rgb = lambda c: f'rgb({c[0]} {c[1]} {c[2]})'
    return {**exp, 'css': exp.get('css', {'honoured': rgb(exp['honoured']), 'ignored': rgb(exp['ignored'])})}

# --- write -----------------------------------------------------------------------

def main():
    shutil.rmtree(OUT, ignore_errors=True)
    os.makedirs(os.path.join(OUT, 'pages'))
    expected = {'files': {}, 'pdf': []}
    for cid, name, data, exp in CASES:
        with open(os.path.join(OUT, 'pages', name), 'wb') as f:
            f.write(data)
        expected['files'][name] = {'id': cid, **with_css(exp)}
    with zipfile.ZipFile(os.path.join(OUT, 'Color test.cbz'), 'w', zipfile.ZIP_STORED) as z:
        for _, name, data, _ in CASES:
            z.writestr(name, data)
    if shutil.which('7zz'):
        subprocess.run(['7zz', 'a', '-bd', '-bso0', '-ms=on', os.path.join(OUT, 'Color test.cb7'), *[n for _, n, _, _ in CASES]],
                       cwd=os.path.join(OUT, 'pages'), check=True)
    else:
        print('7zz not found: skipping Color test.cb7', file=sys.stderr)
    with open(os.path.join(OUT, 'Color test.pdf'), 'wb') as f:
        f.write(pdf([p for _, p, _ in PDF_PAGES]))
    expected['pdf'] = [{'id': pid, **with_css(exp)} for pid, _, exp in PDF_PAGES]
    expected['notes'] = {
        'orange': ORANGE, 'p3Orange': P3_ORANGE, 'srgbGreenOnP3': SRGB_GREEN_ON_P3,
        'swappedProfile': 'sRGB primaries with red and blue exchanged; stored pixels are BGR.',
    }
    with open(os.path.join(OUT, 'expected.json'), 'w') as f:
        json.dump(expected, f, indent=2)
        f.write('\n')
    with open(os.path.join(OUT, 'README.md'), 'w') as f:
        f.write(__doc__.strip().split('\n\n')[0] + '\n\nGenerated by scripts/build-color-fixtures.py; do not edit by hand.\n'
                'Made by this project, no copyright claimed: free to use like the rest of the repository (MIT).\n')
    print(f'wrote {len(CASES)} images, the CBZ, CB7 and a {len(PDF_PAGES)}-page PDF to {os.path.relpath(OUT, ROOT)}/')

if __name__ == '__main__':
    main()
