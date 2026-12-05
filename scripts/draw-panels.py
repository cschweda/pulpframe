"""Draw detected (and labelled) panels over pages, for checking the detector by eye.

Usage: DETECT_ALL=1 pnpm score:panels, then
  uv run --with pillow python3 -I scripts/draw-panels.py <out dir> [name filter] [--sheet cols width]
Reads test-results/panels/detections.json. Green, numbered: detected panels in
reading order. Grey: candidates rejected by the confidence check. Blue, dashed: each panel's
view (the panel plus its balloons and captions). Magenta,
dashed: the hand label, when there is one.
"""
import json, os, sys
from PIL import Image, ImageDraw

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
out = sys.argv[1]
flt = sys.argv[2] if len(sys.argv) > 2 and not sys.argv[2].startswith('--') else ''
sheet = '--sheet' in sys.argv
os.makedirs(out, exist_ok=True)
dets = json.load(open(os.path.join(root, 'test-results/panels/detections.json')))
dirs = {'public domain': 'fixtures/pages', 'local': 'local-comics/pages'}
tiles = []
for key, d in dets.items():
    if flt and flt not in key: continue
    setname, image = key.split('/', 1)
    im = Image.open(os.path.join(root, dirs[setname], image)).convert('RGB')
    im.thumbnail((900, 900))
    W, H = im.size
    dr = ImageDraw.Draw(im)
    rect = lambda b: [b['x'] * W, b['y'] * H, (b['x'] + b['w']) * W, (b['y'] + b['h']) * H]
    if d['wholePage']:
        for b in d['candidates']: dr.rectangle(rect(b), outline=(120, 120, 120), width=2)
    for b in d.get('views', []):
        r = rect(b)
        for i in range(int(r[0]), int(r[2]), 12): dr.line([i, r[1], min(i + 6, r[2]), r[1]], fill=(0, 90, 255), width=3); dr.line([i, r[3], min(i + 6, r[2]), r[3]], fill=(0, 90, 255), width=3)
        for i in range(int(r[1]), int(r[3]), 12): dr.line([r[0], i, r[0], min(i + 6, r[3])], fill=(0, 90, 255), width=3); dr.line([r[2], i, r[2], min(i + 6, r[3])], fill=(0, 90, 255), width=3)
    for n, b in enumerate(d['panels']):
        dr.rectangle(rect(b), outline=(0, 200, 0), width=4)
        x0, y0, _, _ = rect(b)
        dr.rectangle([x0 + 4, y0 + 4, x0 + 30, y0 + 26], fill=(0, 140, 0)); dr.text((x0 + 9, y0 + 8), str(n + 1), fill='white')
    if d.get('label'):
        for b in d['label']['panels']:
            r = rect(b); dr.rectangle([r[0] + 3, r[1] + 3, r[2] - 3, r[3] - 3], outline=(230, 0, 200), width=2)
    dr.rectangle([0, 0, W, 16], fill='black')
    dr.text((3, 2), f"{image} {'WHOLE PAGE' if d['wholePage'] else ''} {d['reason'][:60]}", fill='white')
    tiles.append(im)
    if not sheet: im.save(os.path.join(out, image))
if sheet:
    i = sys.argv.index('--sheet'); cols, w = int(sys.argv[i + 1]), int(sys.argv[i + 2])
    for t in tiles: t.thumbnail((w, w * 2))
    h = max(t.height for t in tiles); rows = (len(tiles) + cols - 1) // cols
    s = Image.new('RGB', (cols * w, rows * h), 'white')
    for k, t in enumerate(tiles): s.paste(t, ((k % cols) * w, (k // cols) * h))
    s.save(os.path.join(out, 'sheet.jpg'), quality=80)
