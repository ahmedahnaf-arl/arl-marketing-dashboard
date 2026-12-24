#!/usr/bin/env python3
"""ytclip.py — deterministic YouTube clip search + download for Marketing OS.

Usage:
  ytclip.py --search "keywords" [--limit 8]
      Prints one JSON line: {"ok":true,"candidates":[{"index":1,"title":...,"duration":...,"url":...}]}

  ytclip.py --search "keywords" --pick 2 --outdir /path            # pick by 1-based index
  ytclip.py --url "https://www.youtube.com/watch?v=..." --outdir /path

      Downloads the first 20 s section (720p max) to outdir and prints:
      {"ok":true,"path":...,"title":...,"source_url":...,"duration":20.0,"size":611068}
      On failure prints {"ok":false,"error":"..."} and exits 1.

One automatic retry with a different YouTube player client is attempted when a
download is rejected (bot-check / HTTP 403).
"""
import argparse, json, os, re, shutil, subprocess, sys, time
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
except Exception:
    pass

UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36 VideoHarness/0.1'
FORMAT = 'bv*[height<=720]+ba/b[height<=720]'
SECTION = '*0-20'


def _find_bin(name, extra_candidates=()):
    """Locate a CLI (yt-dlp/ffmpeg/ffprobe): PATH first, then known venv locations."""
    env = os.environ.get(name.upper().replace('-', '_') + '_BIN')
    if env and os.path.isfile(env):
        return env
    found = shutil.which(name)
    if found:
        return found
    exe = name + ('.exe' if os.name == 'nt' else '')
    here = Path(__file__).resolve().parent
    candidates = list(extra_candidates) + [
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
    return name  # fall back to bare name (may still resolve at runtime)


YTDLP = _find_bin('yt-dlp')
FFPROBE = _find_bin('ffprobe')


def sh(cmdlist, **kw):
    return subprocess.run(cmdlist, capture_output=True, text=True, encoding='utf-8', errors='replace', **kw)


def search(prompt, limit):
    r = sh([YTDLP, '--dump-json', '--flat-playlist', '--no-playlist', f'ytsearch{limit}:{prompt}'])
    if r.returncode != 0:
        raise RuntimeError('yt-dlp search failed: ' + (r.stderr or '').strip()[-300:])
    items = []
    for line in r.stdout.splitlines():
        try:
            d = json.loads(line)
            url = d.get('webpage_url') or d.get('url')
            if url:
                items.append({'title': d.get('title', url), 'duration': d.get('duration'), 'url': url})
        except Exception:
            pass
    return items


def probe(file):
    r = sh([FFPROBE, '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file])
    try:
        v = float(r.stdout.strip())
        return v if v > 0 else None
    except Exception:
        return None


def download(url, out_stem, dur):
    tmpl = out_stem + '.%(ext)s'
    section = f'*0-{max(3, min(30, dur))}'
    base = ['--no-playlist', '-f', FORMAT, '--merge-output-format', 'mp4',
            '--download-sections', section, '--force-keyframes-at-cuts',
            '--newline', '-o', tmpl]
    last = None
    for extra in ([], ['--extractor-args', 'youtube:player_client=tv']):
        r = sh([YTDLP] + base + extra + [url], timeout=420)
        last = r
        files = [f for f in Path(out_stem).parent.glob(Path(out_stem).name + '.*')
                 if f.suffix.lower() in ('.mp4', '.webm', '.mkv')]
        if r.returncode == 0 and files:
            return str(files[0]), None
    err = (last.stderr or '').strip()
    tail = '\n'.join(err.splitlines()[-6:]) if err else 'yt-dlp failed (unknown reason)'
    return None, tail[:400]


def main():
    ap = argparse.ArgumentParser(add_help=True)
    ap.add_argument('--search')
    ap.add_argument('--limit', type=int, default=8)
    ap.add_argument('--pick', type=int)
    ap.add_argument('--url')
    ap.add_argument('--outdir', required=True)
    ap.add_argument('--duration', type=int, default=20,
                    help='length in seconds to keep (default 20; set it to the meme-length you want, 3-30)')
    a = ap.parse_args()

    if not a.search and not a.url:
        print(json.dumps({'ok': False, 'error': 'provide --search or --url'}))
        sys.exit(1)

    # --- search only ---
    if a.search and not a.pick:
        try:
            items = search(a.search, min(20, max(1, a.limit)))
        except Exception as e:
            print(json.dumps({'ok': False, 'error': str(e)}))
            sys.exit(1)
        print(json.dumps({'ok': True, 'candidates': [
            {'index': i + 1, 'title': c['title'], 'duration': c.get('duration'), 'url': c['url']}
            for i, c in enumerate(items[: a.limit])]}, ensure_ascii=False))
        sys.exit(0)

    # --- download ---
    url = a.url
    title = 'clip'
    if a.search and a.pick:
        try:
            items = search(a.search, min(20, max(1, a.pick + 4)))
        except Exception as e:
            print(json.dumps({'ok': False, 'error': str(e)}))
            sys.exit(1)
        if not items or a.pick < 1 or a.pick > len(items):
            print(json.dumps({'ok': False, 'error': f'pick index {a.pick} out of {len(items)} candidates'}))
            sys.exit(1)
        chosen = items[a.pick - 1]
        url, title = chosen['url'], chosen['title']
    if not url:
        print(json.dumps({'ok': False, 'error': 'no url to download'}))
        sys.exit(1)

    try:
        Path(a.outdir).mkdir(parents=True, exist_ok=True)
    except Exception as e:
        print(json.dumps({'ok': False, 'error': 'outdir: ' + str(e)}))
        sys.exit(1)

    slug = re.sub(r'[^A-Za-z0-9]+', '-', title).strip('-')[:42] or 'clip'
    out_stem = os.path.join(a.outdir, f'{slug}-{time.strftime("%Y%m%d-%H%M%S")}')
    file, err = download(url, out_stem, a.duration)
    if not file:
        print(json.dumps({'ok': False, 'error': err, 'url': url}))
        sys.exit(1)

    dur = probe(file)
    if dur is None or dur < 2 or dur > 60:
        try:
            os.remove(file)
        except Exception:
            pass
        print(json.dumps({'ok': False, 'error': f'download invalid (duration {dur}) — likely an ad or error page', 'url': url}))
        sys.exit(1)

    print(json.dumps({
        'ok': True,
        'path': file,
        'title': title,
        'source_url': url,
        'duration': round(dur, 2),
        'size': os.path.getsize(file),
        'note': f'kept {dur:.1f}s (requested {a.duration}s section)',
    }, ensure_ascii=False))


if __name__ == '__main__':
    main()
