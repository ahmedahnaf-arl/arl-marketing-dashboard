#!/usr/bin/env python3
"""caption.py — render a meme caption strip to a transparent PNG.

Bangla (and any Indic/complex) script needs real text shaping. Pillow only shapes
when it is built against libraqm/HarfBuzz, and the stock wheels are not, so the old
PIL path drew unshaped glyph runs — broken conjuncts and floating vowel signs.
So the text is laid out by headless Chrome (CoreText/HarfBuzz) and screenshotted;
the PIL renderer stays as a fallback for hosts without Chrome.

Same CLI as before: --text --out --w --max-h --font-size [--font-path] [--color]
"""
import argparse
import html
import os
import subprocess
import sys
import tempfile

try:
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
except Exception:
    pass

from PIL import Image

ap = argparse.ArgumentParser()
ap.add_argument('--text', required=True)
ap.add_argument('--out', required=True)
ap.add_argument('--w', type=int, default=1080)
ap.add_argument('--max-h', type=int, default=2**14)
ap.add_argument('--font-size', type=int, default=64)
ap.add_argument('--font-path', default=(
    'C:\\Windows\\Fonts\\Nirmala.ttf' if os.name == 'nt'
    else '/System/Library/Fonts/KohinoorBangla.ttc'))
ap.add_argument('--color', default='white')
a = ap.parse_args()


def find_chrome():
    """Cross-platform headless Chrome/Edge for real text shaping."""
    env = os.environ.get('CHROME_BIN')
    if env and os.path.isfile(env):
        return env
    candidates = []
    if os.name == 'nt':
        for root in (os.environ.get('PROGRAMFILES', 'C:\\Program Files'),
                     os.environ.get('PROGRAMFILES(X86)', 'C:\\Program Files (x86)'),
                     os.environ.get('LOCALAPPDATA', '')):
            candidates += [
                os.path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'),
                os.path.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
            ]
    else:
        candidates += [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
            '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
        ]
    for c in candidates:
        if c and os.path.isfile(c):
            return c
    return ''


CHROME = find_chrome()
FAMILY = ("'Kohinoor Bangla','Noto Sans Bengali','Bangla MN','SolaimanLipi',"
          "'Hind Siliguri','Helvetica Neue',Arial,sans-serif")
PAD = 14  # transparent breathing room kept around the trimmed text


def page(text, w, fs):
    body = html.escape(text).replace('\n', '<br>')
    stroke = max(2, round(fs * 0.055))
    return f"""<!doctype html><meta charset="utf-8"><style>
html,body{{margin:0;padding:0;background:transparent;}}
#c{{width:{w}px;box-sizing:border-box;padding:{PAD}px {round(w * 0.045)}px;
   font-family:{FAMILY};font-size:{fs}px;line-height:1.28;font-weight:700;
   color:{a.color};text-align:center;text-wrap:balance;
   word-break:normal;overflow-wrap:break-word;
   paint-order:stroke fill;-webkit-text-stroke:{stroke}px #000;
   text-shadow:0 {round(fs * 0.06)}px {round(fs * 0.1)}px rgba(0,0,0,.85);}}
</style><div id="c">{body}</div>"""


def shoot(text, w, fs, height):
    """Render one pass in Chrome, return an RGBA image cropped to the visible text."""
    tmp = tempfile.mkdtemp()
    src, png = os.path.join(tmp, 'c.html'), os.path.join(tmp, 'c.png')
    with open(src, 'w', encoding='utf-8') as f:
        f.write(page(text, w, fs))
    r = subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--no-sandbox',
                        '--hide-scrollbars', '--force-device-scale-factor=1',
                        '--default-background-color=00000000',
                        f'--window-size={w},{height}', f'--screenshot={png}',
                        'file://' + src], capture_output=True, text=True, timeout=120)
    if not os.path.isfile(png):
        raise RuntimeError('chrome screenshot failed: ' + (r.stderr or '')[-200:])
    img = Image.open(png).convert('RGBA')
    box = img.getbbox()  # trims the fully transparent margins
    if box:
        img = img.crop((0, max(0, box[1] - PAD), w, min(img.height, box[3] + PAD)))
    return img


def render_chrome():
    fs = a.font_size
    img = None
    for _ in range(4):
        img = shoot(a.text, a.w, fs, min(a.max_h * 3 + 400, 4000))
        if img.height <= a.max_h or fs <= 20:
            break
        fs = max(20, int(fs * (a.max_h / img.height) * 0.94))
    if img.height > a.max_h:  # still too tall at the floor font size — hard crop
        img = img.crop((0, 0, a.w, a.max_h))
    canvas = Image.new('RGBA', (a.w, img.height), (0, 0, 0, 0))
    canvas.paste(img, (0, 0), img)
    canvas.save(a.out)


def render_pil():
    """Fallback: no shaping, fine for Latin-only captions."""
    from PIL import ImageDraw, ImageFont
    fs = a.font_size
    try:
        font = ImageFont.truetype(a.font_path, fs, index=0)
    except Exception:
        font = ImageFont.truetype(a.font_path, fs)
    chars_per_line = max(6, int(a.w / fs * 1.02))
    lines, cur = [], ''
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
        x = (a.w - (bbox[2] - bbox[0])) // 2 - bbox[0]
        d.text((x - 5, y - 5), line, font=font, fill=(0, 0, 0, 255))
        d.text((x + 5, y + 5), line, font=font, fill=(0, 0, 0, 255))
        d.text((x, y), line, font=font, fill=a.color, stroke_width=1, stroke_fill=(0, 0, 0))
        y += FH
    img.save(a.out)


if os.path.isfile(CHROME):
    render_chrome()
else:
    print('caption.py: Chrome not found, falling back to unshaped PIL renderer', file=sys.stderr)
    render_pil()
