#!/usr/bin/env python3
import argparse, json, os, re, shutil, subprocess, sys, time, tempfile
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
except Exception:
    pass


def _find_bin(name):
    """Locate a CLI (yt-dlp/ffmpeg/ffprobe): PATH first, then known venv locations."""
    env = os.environ.get(name.upper().replace('-', '_') + '_BIN')
    if env and os.path.isfile(env):
        return env
    found = shutil.which(name)
    if found:
        return found
    exe = name + ('.exe' if os.name == 'nt' else '')
    here = Path(__file__).resolve().parent
    candidates = [
        Path(sys.executable).parent / exe,
        here.parent / '.venv' / 'Scripts' / exe,
        here.parent / '.venv' / 'bin' / name,
    ]
    for c in candidates:
        try:
            if c and Path(c).is_file():
                return str(c)
        except Exception:
            pass
    return name


YTDLP = _find_bin('yt-dlp')
FFMPEG = _find_bin('ffmpeg')
FFPROBE = _find_bin('ffprobe')

ap = argparse.ArgumentParser()
ap.add_argument('--prompt', default='')
ap.add_argument('--clip', default='')
ap.add_argument('--top', default='')
ap.add_argument('--bottom', default='')
ap.add_argument('--outdir', required=True)
ap.add_argument('--width', type=int, default=1080)
ap.add_argument('--height', type=int, default=1080)
ap.add_argument('--font-size', type=int, default=72)
ap.add_argument('--limit', type=int, default=6)
ap.add_argument('--duration', type=int, default=20,
                help='final meme length in seconds (default 20; set to the beat length, 2-30)')
ap.add_argument('--crop', default='center',
                choices=['center', 'top', 'bottom', 'left', 'right', 'auto'],
                help='crop position: center (default) / top / bottom / left / right / auto (focus the high-detail region, usually the face)')
ap.add_argument('--still', action='store_true',
                help='render ONE square still image (PNG) instead of a video')
ap.add_argument('--at', type=float, default=1.0,
                help='frame timestamp in seconds for --still (default 1.0)')
ap.add_argument('--captionpy', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), 'caption.py'))
a = ap.parse_args()

OUT = Path(a.outdir)
OUT.mkdir(parents=True, exist_ok=True)


def sh(cmdlist, **kw):
    r = subprocess.run(cmdlist, capture_output=True, text=True, encoding='utf-8', errors='replace', **kw)
    return r


def search(prompt, limit):
    r = sh([YTDLP, '--dump-json', '--flat-playlist', '--no-playlist', f'ytsearch{limit}:{prompt}'])
    if r.returncode != 0:
        raise RuntimeError('yt-dlp search failed: ' + (r.stderr or '')[:200])
    items = []
    for line in r.stdout.splitlines():
        try:
            d = json.loads(line)
            url = d.get('webpage_url') or d.get('url')
            if url:
                items.append({'title': d.get('title', url), 'url': url, 'duration': d.get('duration')})
        except Exception:
            pass
    items.sort(key=lambda x: (x.get('duration') is None, x.get('duration') or 10 ** 6))
    return items


def caption(png, text, w, maxh, fs):
    py = sh([sys.executable, a.captionpy, '--text', text, '--out', str(png),
             '--w', str(w), '--max-h', str(maxh), '--font-size', str(fs)])
    if py.returncode != 0:
        raise RuntimeError('caption error: ' + (py.stderr or '')[:160])


def crop_auto_region(video):
    r = sh([FFMPEG, '-ss', '0', '-t', '4', '-i', video,
            '-vf', 'select=not(mod(n,12)),cropdetect=limit=0.02:round=2', '-f', 'null', '-'], timeout=90)
    det = None
    for line in (r.stderr or '').splitlines():
        m = re.search(r'crop=(\d+):(\d+):(\d+):(\d+)', line)
        if m:
            det = tuple(int(x) for x in m.groups())
    if det and det[0] >= 64 and det[1] >= 64:
        return det
    return None


def paint(video, top, bottom, out):
    W, H, fs = a.width, a.height, a.font_size
    tmp = tempfile.mkdtemp()
    captions = []
    for name, text in (('t', top), ('b', bottom)):
        png = os.path.join(tmp, f'{name}.png')
        if text.strip():
            caption(png, text, W, round(H * 0.30), fs)
            captions.append((name, png))
    inputs = (['-ss', str(max(0.0, a.at)), '-i', video] if a.still else ['-i', video])
    # canvas crop: always scale into the frame (no stretch / pillarbox), then crop to W:H
    if a.crop == 'auto':
        det = crop_auto_region(video)
        if det:
            cw, ch, cx, cy = det
            fc = [f'crop={cw}:{ch}:{cx}:{cy},scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H}[bg]']
        else:
            fc = [f'scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H}[bg]']
    else:
        fx = {'left': -1, 'center': 0, 'right': 1}[a.crop] if a.crop in ('left', 'center', 'right') else 0
        fy = {'top': -1, 'center': 0, 'bottom': 1}[a.crop] if a.crop in ('top', 'center', 'bottom') else 0
        fc = [f'scale={W}:{H}:force_original_aspect_ratio=increase,'
              f'crop={W}:{H}:(iw-{W})*{round((fx + 1) / 2, 3)}:(ih-{H})*{round((fy + 1) / 2, 3)}[bg]']
    label = 'bg'
    for i, (name, png) in enumerate(captions, start=1):
        inputs += ['-loop', '1', '-i', png]
        p = sh([FFPROBE, '-v', 'error', '-show_entries', 'stream=height', '-of', 'csv=p=0', png])
        ch = int((p.stdout or '0').strip() or 120)
        y = round(H * 0.045) if name == 't' else H - ch - round(H * 0.045)
        fc.append(f'[{label}][{i}:v]overlay=x=0:y={y}[o{i}]')
        label = f'o{i}'
    if a.still:
        cmd = [FFMPEG, '-y'] + inputs + ['-filter_complex', ';'.join(fc), '-map', f'[{label}]',
               '-frames:v', '1', '-update', '1', str(out)]
    else:
        cmd = [FFMPEG, '-y'] + inputs + ['-filter_complex', ';'.join(fc), '-map', f'[{label}]', '-map', '0:a?',
               '-t', str(max(3, min(30, a.duration))), '-c:v', 'libx264', '-preset', 'fast', '-pix_fmt', 'yuv420p',
               '-c:a', 'aac', '-movflags', '+faststart', str(out)]
    r = sh(cmd)
    if r.returncode != 0:
        raise RuntimeError('ffmpeg failed: ' + (r.stderr or '').splitlines()[-3:] and ' '.join((r.stderr or '').splitlines()[-3:])[:240])


def probe(file):
    r = sh([FFPROBE, '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file])
    try:
        return float(r.stdout.strip())
    except Exception:
        return None


if a.clip:
    src = Path(a.clip)
    if not src.is_file():
        print(json.dumps({'ok': False, 'error': 'clip file not found: ' + str(src)}))
        sys.exit(1)
    dur = probe(str(src))
    if dur is None or dur < 2:
        print(json.dumps({'ok': False, 'error': 'clip not a playable 2s+ video: ' + str(src)}))
        sys.exit(1)
    chosen = {'title': src.stem, 'url': '', 'src': str(src), 'duration': dur}
else:
    candidates = search(a.prompt, a.limit)
    if not candidates:
        print(json.dumps({'ok': False, 'error': 'no results'}))
        sys.exit(1)

    chosen = None
    tmp1 = tempfile.mkdtemp()
    for cand in candidates[:4]:
        slug = re.sub(r'[^A-Za-z0-9]+', '-', cand['title'])[:40] or 'clip'
        out_raw = os.path.join(tmp1, f'{slug}.%(ext)s')
        r = sh([YTDLP, '--no-playlist', '-f', 'bv*[height<=720]+ba/b[height<=720]',
                '--merge-output-format', 'mp4', '--download-sections', f'*0-{max(3, min(30, a.duration))}',
                '--force-keyframes-at-cuts', '-o', out_raw, '--newline', cand['url']],
               timeout=420)
        if r.returncode != 0:
            continue
        files = [f for f in Path(tmp1).glob(f'{slug}.*') if f.suffix.lower() in ('.mp4', '.webm', '.mkv')]
        if not files:
            continue
        dur = probe(str(files[0]))
        if dur is None or dur < 2 or dur > 60:
            os.remove(files[0])
            continue
        chosen = {'title': cand['title'], 'url': cand['url'], 'src': str(files[0]), 'duration': dur}
        break

    if not chosen:
        print(json.dumps({'ok': False, 'error': 'could not download a usable clip (all too long or failed)'}))
        sys.exit(1)

ts = time.strftime('%Y%m%d-%H%M%S')
prefix = 'static-meme' if a.still else 'meme'
ext = 'png' if a.still else 'mp4'
outfile = OUT / f'{prefix}-{ts}.{ext}'
paint(chosen['src'], a.top, a.bottom, outfile)
dur = None if a.still else probe(str(outfile))
meta = {
    'ok': True,
    'kind': 'static' if a.still else 'video',
    'path': str(outfile),
    'source_title': chosen['title'],
    'source_url': chosen['url'],
    'source_duration': round(chosen['duration'], 2),
    'caption_top': a.top,
    'caption_bottom': a.bottom,
    'output_duration': dur,
    'width': a.width,
    'height': a.height,
}
(OUT / f'{prefix}-{ts}.meta.json').write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(meta, ensure_ascii=False))
