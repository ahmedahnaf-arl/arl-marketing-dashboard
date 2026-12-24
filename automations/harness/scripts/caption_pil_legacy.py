#!/usr/bin/env python3
import argparse
from PIL import Image, ImageDraw, ImageFont

ap = argparse.ArgumentParser()
ap.add_argument('--text', required=True)
ap.add_argument('--out', required=True)
ap.add_argument('--w', type=int, default=1080)
ap.add_argument('--max-h', type=int, default=2**14)
ap.add_argument('--font-size', type=int, default=64)
ap.add_argument('--font-path', default='/System/Library/Fonts/KohinoorBangla.ttc')
ap.add_argument('--color', default='white')
a = ap.parse_args()

fs = a.font_size
try:
    font = ImageFont.truetype(a.font_path, fs, index=0)
except Exception:
    font = ImageFont.truetype(a.font_path, fs)

chars_per_line = max(6, int(a.w / fs * 1.02))
lines = []
cur = ''
for ch in a.text:
    if ch == '\n':
        lines.append(cur)
        cur = ''
        continue
    cur += ch
    if len(cur) >= chars_per_line:
        lines.append(cur)
        cur = ''
if cur:
    lines.append(cur)
lines = lines or ['']

FH = fs * 1.34 + fs * 0.42
H = min(a.max_h, int(FH * len(lines) + fs))
img = Image.new('RGBA', (a.w, H), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
y = fs * 0.35
for line in lines:
    bbox = d.textbbox((0, 0), line, font=font)
    w = bbox[2] - bbox[0]
    x = (a.w - w) // 2 - bbox[0]
    d.text((x - 5, y - 5), line, font=font, fill=(0, 0, 0, 255))
    d.text((x + 2, y + 2), line, font=font, fill=(0, 0, 0, 200))
    d.text((x + 5, y + 5), line, font=font, fill=(0, 0, 0, 255))
    d.text((x, y), line, font=font, fill=a.color, stroke_width=1, stroke_fill=(0, 0, 0))
    y += FH
img.save(a.out)
