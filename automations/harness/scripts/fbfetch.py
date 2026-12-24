#!/usr/bin/env python3
"""fbfetch.py — fetch a public Facebook page / Ad Library / post as rendered text.

Facebook blocks plain HTTP clients ("Facebook is not available on this browser"),
so this renders the URL in headless Chrome (real browser engine) and returns the
visible text. Use it for competitor Facebook research.

Usage:
  fbfetch.py --url "https://www.facebook.com/ads/library/?..." [--wait 8] [--max 12000]
      -> {"ok":true,"url":...,"title":...,"text":"..."}  (text trimmed)
      -> {"ok":false,"error":"..."}  (exit 1)

  # Ad Library search for a competitor (convenience):
  fbfetch.py --adlib "Hubstaff" [--country ALL] [--active active|all]
  fbfetch.py --page "Hubstaff"           # try the public page
"""
import argparse
import html
import json
import os
import re
import subprocess
import sys
import tempfile

try:
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
except Exception:
    pass


def find_chrome():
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


def render(url, wait):
    chrome = find_chrome()
    if not chrome:
        return None, 'chrome not found (set CHROME_BIN)'
    tmp = tempfile.mkdtemp()
    profile = os.path.join(tmp, 'prof')
    args = [
        chrome, '--headless=new', '--disable-gpu', '--no-sandbox',
        '--disable-dev-shm-usage', '--hide-scrollbars',
        '--user-data-dir=' + profile,
        '--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
        '(KHTML, like Gecko) Chrome/126.0 Safari/537.36',
        '--virtual-time-budget=' + str(int(wait * 1000)),
        '--dump-dom', url,
    ]
    try:
        r = subprocess.run(args, capture_output=True, text=True, timeout=wait + 90)
    except Exception as e:
        return None, 'chrome failed: ' + str(e)[:200]
    return (r.stdout or ''), None


def dom_to_text(dom):
    t = re.sub(r'<script[\s\S]*?</script>', ' ', dom, flags=re.I)
    t = re.sub(r'<style[\s\S]*?</style>', ' ', t, flags=re.I)
    t = re.sub(r'<[^>]+>', ' ', t)
    t = html.unescape(t)
    t = re.sub(r'[ \t\r\f\v]+', ' ', t)
    t = re.sub(r'\n\s*\n+', '\n', t)
    return t.strip()


MEDIA_EXT = re.compile(r'\.(mp4|webm|m3u8|mov|m4v|jpg|jpeg|png|webp|gif)(?:[?#]|$)', re.I)


def extract_media(dom, limit=40):
    """Pull creative media URLs (video/image) out of the rendered DOM."""
    urls, seen = [], set()

    def add(u):
        u = (u or '').replace('\\/', '/').replace('&amp;', '&').strip()
        if not u.startswith('http') or u in seen:
            return
        low = u.lower()
        # skip bundles / stylesheets / tracking
        if ('rsrc.php' in low or 'static.xx.fbcdn.net' in low or '.js' in low or '.css' in low
                or '/rsrc' in low or 'pixel' in low):
            return
        seen.add(u)
        urls.append(u)

    for m in re.finditer(r'(?:src|poster|content)=["\'](https?://[^"\']+)["\']', dom, flags=re.I):
        u = m.group(1)
        if MEDIA_EXT.search(u) or 'scontent' in u or 'fbcdn' in u:
            add(u)
    for key in ('video_url', 'playable_url', 'playable_url_quality_hd', 'browser_native_hd_url',
                'browser_native_sd_url', 'preview_image_url', 'videoPreviewImage'):
        for m in re.finditer(r'"' + key + r'":"(https?:[^"]+)"', dom):
            add(m.group(1))
    for m in re.finditer(r'https://[^"\'\s<>]*(?:fbcdn|scontent)[^"\'\s<>]*', dom):
        add(m.group(0))
    return urls[:limit]


def media_kind(u):
    if re.search(r'\.(mp4|webm|m3u8|mov|m4v)(?:[?#]|$)', u, re.I):
        return 'video'
    if re.search(r'\.(jpg|jpeg|png|webp|gif)(?:[?#]|$)', u, re.I):
        return 'image'
    return 'other'


def main():
    ap = argparse.ArgumentParser(add_help=True)
    ap.add_argument('--url')
    ap.add_argument('--adlib', help='competitor keyword → Facebook Ad Library search')
    ap.add_argument('--page', help='competitor page name → public page URL')
    ap.add_argument('--country', default='ALL')
    ap.add_argument('--active', default='active')
    ap.add_argument('--wait', type=int, default=16)
    ap.add_argument('--max', type=int, default=12000)
    ap.add_argument('--media', action='store_true', help='also return creative media URLs')
    a = ap.parse_args()

    url = a.url
    if not url and a.adlib:
        from urllib.parse import quote
        url = ('https://www.facebook.com/ads/library/?active_status=' + a.active +
               '&ad_type=all&country=' + a.country + '&q=' + quote(a.adlib) +
               '&search_type=keyword_unordered')
    if not url and a.page:
        from urllib.parse import quote
        url = 'https://www.facebook.com/' + quote(a.page)
    if not url:
        print(json.dumps({'ok': False, 'error': 'provide --url, --adlib or --page'}))
        sys.exit(1)

    dom, err = render(url, a.wait)
    if err:
        print(json.dumps({'ok': False, 'error': err, 'url': url}))
        sys.exit(1)
    text = dom_to_text(dom)
    title = ''
    m = re.search(r'<title[^>]*>([\s\S]*?)</title>', dom, flags=re.I)
    if m:
        title = html.unescape(m.group(1)).strip()[:200]
    if not text:
        print(json.dumps({'ok': False, 'error': 'empty page (login wall or blocked)', 'url': url, 'title': title}))
        sys.exit(1)
    out = {'ok': True, 'url': url, 'title': title, 'text': text[:a.max]}
    if a.media:
        media = extract_media(dom)
        out['media'] = [{'url': u, 'kind': media_kind(u)} for u in media]
    print(json.dumps(out, ensure_ascii=False))


if __name__ == '__main__':
    main()
