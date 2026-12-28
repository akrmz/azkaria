"""Compares the app's Arabic with a browser's, line by line (see docs/DECISIONS.md).

Needs build/lines.txt, build/shots/lines*.png (drawn by `shots.exe lines`) and build/shots/ref.png
(the same lines in a browser, 38 pixels each). Prints the lines that differ most.
"""
import numpy as np
from PIL import Image, ImageFilter

Image.MAX_IMAGE_PIXELS = None
lines = open('build/lines.txt', encoding='utf-8').read().split('\n')
ref = Image.open('build/shots/ref.png').convert('L')
ink = lambda im: np.asarray(im.filter(ImageFilter.GaussianBlur(1.2)), dtype=float).__rsub__(255.0)
rows = []
for i, text in enumerate(lines):
    page = Image.open(f'build/shots/lines{i // 20}.png').convert('L')
    y = (i % 20) * 38
    # The band of the letters: pause marks above it are cut by the browser's line box.
    a, b = ink(page.crop((0, y + 8, 1100, y + 36))), ink(ref.crop((0, i * 38 + 8, 1100, i * 38 + 36)))
    # The two engines may sit a pixel apart; take the best small shift.
    best = min(np.abs(a - np.roll(np.roll(b, dx, 1), dy, 0)).sum() for dx in (-1, 0, 1) for dy in (-2, -1, 0, 1, 2))
    rows.append((best / max(1.0, b.sum()), i, text))
rows.sort(reverse=True)
s = np.array([r[0] for r in rows])
print(f'{len(rows)} lines, median difference {np.median(s):.3f}, 95% under {np.percentile(s, 95):.3f}, worst {s[0]:.3f}')
for r in rows[:12]:
    print(f'{r[0]:.3f} {r[1]} {r[2]}')
