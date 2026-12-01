"""Compare each snapdom capture with the engine's live screenshot and draw side-by-side images.

Usage: python3 -I compare.py <capture out dir> <img dir>
Reads <capture out dir>/raw/ (from capture.mjs), writes into <img dir>:
  case-<case>-<engine>.png      live | one capture per build (main | agreed | branch)
  overview-<engine>.png         every table case, one per row
  wrap-browser-vs-capture.png, share-browser-vs-capture.png   one engine per row
  drift-compare.png             label case: live, font embedded, not embedded per build
and prints metrics.json + a markdown table to <capture out dir>.

Metrics, per capture against the live screenshot of the same engine:
  diff%   share of pixels whose largest channel difference is over TOL (captures are composited
          over white first, as the page's background is white); the two images are compared on
          their common area, and pixels outside it count as differing.
  shift   the (dx, dy) within +-SHIFT px that gives the lowest diff%, and that diff%. A capture that
          only differs by a global offset shows a low diff% at a non-zero shift.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

TOL = 40
SHIFT = 3
TABLE_CASES = ['406', '429', '484', '491', '520', 'label']
ENGINES = ['chromium', 'firefox', 'webkit']

out_dir, img_dir = Path(sys.argv[1]), Path(sys.argv[2])
raw = out_dir / 'raw'
img_dir.mkdir(parents=True, exist_ok=True)
manifest = json.loads((raw / 'manifest.json').read_text())
# In the order capture.mjs got them, e.g. main, agreed (min-width:auto), branch.
BUILDS = list(manifest['builds'])


def load(name):
    im = Image.open(raw / name).convert('RGBA')
    white = Image.new('RGBA', im.size, (255, 255, 255, 255))
    return Image.alpha_composite(white, im).convert('RGB')


def diff_pct(a, b, dx=0, dy=0):
    """Percent of differing pixels with b shifted by (dx, dy), over the union of both areas."""
    A = np.asarray(a, dtype=np.int16)
    B = np.asarray(b, dtype=np.int16)
    ax, ay = max(0, -dx), max(0, -dy)  # A's origin; B's is A's plus (dx, dy)
    bx, by = max(0, dx), max(0, dy)
    h = max(ay + A.shape[0], by + B.shape[0])
    w = max(ax + A.shape[1], bx + B.shape[1])
    # place both on a canvas of sentinel values: uncovered pixels never match
    ca = np.full((h, w, 3), -1000, dtype=np.int16)
    cb = np.full((h, w, 3), 1000, dtype=np.int16)
    ca[ay:ay + A.shape[0], ax:ax + A.shape[1]] = A
    cb[by:by + B.shape[0], bx:bx + B.shape[1]] = B
    differ = np.abs(ca - cb).max(axis=2) > TOL
    return 100.0 * differ.sum() / differ.size


def metrics(live, cap):
    d0 = diff_pct(live, cap)
    best = (d0, 0, 0)
    for dy in range(-SHIFT, SHIFT + 1):
        for dx in range(-SHIFT, SHIFT + 1):
            d = diff_pct(live, cap, dx, dy)
            if d < best[0] - 1e-9:
                best = (d, dx, dy)
    return {'diff': round(d0, 2), 'size': list(cap.size), 'liveSize': list(live.size),
            'bestShift': [best[1], best[2]], 'bestDiff': round(best[0], 2)}


try:
    FONT = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 15)
except OSError:
    FONT = ImageFont.load_default()
PAD, HEAD = 12, 26


def row_image(panels, title=None):
    """panels: [(label, image)] side by side on a grey board, each labelled above."""
    h = max(im.size[1] for _, im in panels)
    w = sum(im.size[0] for _, im in panels) + PAD * (len(panels) + 1)
    top = HEAD + (HEAD if title else 0)
    board = Image.new('RGB', (w, h + top + PAD), (226, 226, 226))
    d = ImageDraw.Draw(board)
    if title:
        d.text((PAD, 5), title, fill=(0, 0, 0), font=FONT)
    x = PAD
    for label, im in panels:
        d.text((x, top - HEAD + 5), label, fill=(0, 0, 0), font=FONT)
        board.paste(im, (x, top))
        d.rectangle([x - 1, top - 1, x + im.size[0], top + im.size[1]], outline=(150, 150, 150))
        x += im.size[0] + PAD
    return board


def stack(images):
    w = max(im.size[0] for im in images)
    h = sum(im.size[1] for im in images)
    board = Image.new('RGB', (w, h), (226, 226, 226))
    y = 0
    for im in images:
        board.paste(im, (0, y))
        y += im.size[1]
    return board


def at_1x(im, dpr):
    return im if dpr == 1 else im.resize((round(im.size[0] / dpr), round(im.size[1] / dpr)), Image.LANCZOS)


dpr_of = {(c['case'], c['engine']): c['box']['dpr'] for c in manifest['captures'] if c['build'] == 'live'}
results = {}
rows = {}
for case in TABLE_CASES + ['wrap', 'share']:
    for engine in ENGINES:
        if not (raw / f'{case}-{engine}-live.png').exists():
            continue
        live = load(f'{case}-{engine}-live.png')
        panels = [('live (browser)', live)]
        for build in BUILDS:
            cap = load(f'{case}-{engine}-{build}.png')
            m = metrics(live, cap)
            results[f'{case}/{engine}/{build}'] = m
            panels.append((f'{build}: {m["diff"]:.2f}% differ', cap))
        if case == 'label':
            for build in BUILDS:
                cap = load(f'{case}-{engine}-{build}-embedded.png')
                results[f'{case}/{engine}/{build}-embedded'] = metrics(live, cap)
        dpr = dpr_of[(case, engine)]
        title = f'#{case} {engine}' if case.isdigit() else f'{case} {engine}'
        if dpr != 1:
            title += f' (deviceScaleFactor {dpr}, shown at 1x)'
        rows[(case, engine)] = row_image([(l, at_1x(im, dpr)) for l, im in panels], title)
        if case in TABLE_CASES:
            rows[(case, engine)].save(img_dir / f'case-{case}-{engine}.png')

for engine in ENGINES:
    have = [rows[(c, engine)] for c in TABLE_CASES if (c, engine) in rows]
    if have:
        stack(have).save(img_dir / f'overview-{engine}.png')
for case in ['wrap', 'share']:
    have = [rows[(case, e)] for e in ENGINES if (case, e) in rows]
    if have:
        stack(have).save(img_dir / f'{case}-browser-vs-capture.png')

drift = []
for engine in ENGINES:
    if not (raw / f'label-{engine}-live.png').exists():
        continue
    live = load(f'label-{engine}-live.png')
    drift.append(row_image([
        ('live (browser)', live),
        ('font embedded (default options), branch', load(f'label-{engine}-branch-embedded.png')),
    ] + [(f'not embedded, {b}', load(f'label-{engine}-{b}.png')) for b in BUILDS], f'label case, {engine}'))
if drift:
    stack(drift).save(img_dir / 'drift-compare.png')

(out_dir / 'metrics.json').write_text(json.dumps(
    {'tolerance': TOL, 'shift': SHIFT, 'builds': manifest['builds'], 'engines': manifest['engines'],
     'options': manifest['options'], 'results': results}, indent=2))

lines = ['| Case | ' + ' | '.join(f'{e} {b}' for e in ENGINES for b in BUILDS) + ' |',
         '| --- |' + ' --- |' * (len(BUILDS) * len(ENGINES))]
for case in TABLE_CASES + ['wrap', 'share']:
    cells = []
    for e in ENGINES:
        for b in BUILDS:
            m = results.get(f'{case}/{e}/{b}')
            cells.append('n/a' if not m else f'{m["diff"]:.2f}%' + (
                f' (best {m["bestDiff"]:.2f}% at {m["bestShift"][0]},{m["bestShift"][1]})'
                if m['bestShift'] != [0, 0] else ''))
    lines.append(f'| {case} | ' + ' | '.join(cells) + ' |')
emb = []
for e in ENGINES:
    for b in BUILDS:
        m = results.get(f'label/{e}/{b}-embedded')
        if m:
            emb.append(f'{e} {b} embedded: {m["diff"]:.2f}% (sizes live {m["liveSize"]} capture {m["size"]})')
table = '\n'.join(lines + [''] + emb)
(out_dir / 'table.md').write_text(table + '\n')
print(table)
for k, m in results.items():
    if m['size'] != m['liveSize']:
        print('size differs', k, m['liveSize'], m['size'])
