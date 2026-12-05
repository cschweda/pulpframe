"""Turn rough panel boxes (percent of the page, read off a gridded image by
eye) into label files, snapping each edge to the panel border: the strongest
line of ink within ±3% of the estimate. Uses only the image; never the detector.

Usage: uv run --with pillow python3 -I scripts/snap-draft-labels.py <drafts.json> <pages dir> <labels dir>
drafts.json: {"image.jpg": {"kind": "story", "layout": "grid", "wholePage": false,
               "panels": [[x0, y0, x1, y1, "t"?], ...]  (percent, reading order;
               optional edges kept as drawn: t, b, l, r)}, ...}
"""
import json, os, sys
from datetime import datetime, timezone
from PIL import Image

drafts, pages, labels = sys.argv[1], sys.argv[2], sys.argv[3]
NOTE = 'Draft by Claude: boxes read by eye off a 5% grid, edges snapped to the panel border. Please check.'

def lum(p): return 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]

for image, d in json.load(open(drafts)).items():
    im = Image.open(os.path.join(pages, image)).convert('RGB')
    W, H = im.size
    px = im.load()
    # Paper brightness: median of a band around the edge.
    edge = [lum(px[x, y]) for x in range(0, W, 7) for y in list(range(0, H // 30, 3)) + list(range(H - H // 30, H, 3))]
    paper = sorted(edge)[len(edge) // 2]
    dark = lambda x, y: lum(px[min(W - 1, max(0, x)), min(H - 1, max(0, y))]) < paper - 80

    def coverage(horizontal, k, a, b):
        a, b = int(a + (b - a) * 0.1), int(b - (b - a) * 0.1)
        n = hit = 0
        for t in range(a, b, 2):
            n += 1
            if any(dark(t, k + o) if horizontal else dark(k + o, t) for o in (-1, 0, 1)): hit += 1
        return hit / max(1, n)

    def snap(horizontal, k, a, b, outward):
        r = snap1(horizontal, k, a, b, outward, 0.012, 0.8)
        # Second pass for a rough estimate: wider, but only a line along 90% of the edge (a border, not artwork).
        return r if r[1] else snap1(horizontal, k, a, b, outward, 0.04, 0.9)

    def snap1(horizontal, k, a, b, outward, reach, need):
        span = H if horizontal else W
        win = int(span * reach)
        best, bestc = k, 0
        for kk in range(max(0, k - win), min(span - 1, k + win)):
            c = coverage(horizontal, kk, a, b)
            if c > bestc: best, bestc = kk, c
        if bestc < need: return k, False
        steps = 0
        while steps < 4 and 0 < best < span - 1 and coverage(horizontal, best + outward, a, b) >= need: best += outward; steps += 1
        return best, True

    panels, unsnapped = [], 0
    for box in d.get('panels', []):
        x0, y0, x1, y1 = box[:4]
        keep = box[4] if len(box) > 4 else ''  # edges to keep as drawn, e.g. "t" when a balloon breaks the top border
        X0, X1, Y0, Y1 = round(x0 * W / 100), round(x1 * W / 100), round(y0 * H / 100), round(y1 * H / 100)
        fixed = lambda k: (k, True)
        (nY0, a) = fixed(Y0) if 't' in keep else snap(True, Y0, X0, X1, -1)
        (nY1, b) = fixed(Y1) if 'b' in keep else snap(True, Y1, X0, X1, 1)
        (nX0, c) = fixed(X0) if 'l' in keep else snap(False, X0, nY0, nY1, -1)
        (nX1, e) = fixed(X1) if 'r' in keep else snap(False, X1, nY0, nY1, 1)
        unsnapped += [a, b, c, e].count(False)
        r = lambda v: round(v, 4)
        panels.append({'x': r(nX0 / W), 'y': r(nY0 / H), 'w': r((nX1 - nX0 + 1) / W), 'h': r((nY1 - nY0 + 1) / H)})
    label = {
        'version': 1, 'image': image, 'width': W, 'height': H,
        'kind': d.get('kind', 'story'), 'wholePage': d.get('wholePage', False),
        **({'layout': d['layout']} if d.get('layout') else {}),
        'panels': panels, 'note': NOTE + (f' {unsnapped} edge(s) had no clear border.' if unsnapped else ''),
        'updatedAt': datetime.now(timezone.utc).isoformat(timespec='seconds'),
    }
    with open(os.path.join(labels, os.path.splitext(image)[0] + '.json'), 'w') as f:
        f.write(json.dumps(label, indent=2) + '\n')
    print(f'{image}: {len(panels)} panels, {unsnapped} edges unsnapped')
