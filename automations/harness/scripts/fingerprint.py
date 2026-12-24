#!/usr/bin/env python3
"""fingerprint.py — content fingerprints for the Marketing OS registry.

Computes three things for any asset:
  sha256        exact-file hash           (catches a re-upload of the same file)
  phash         dHash, 64-bit             (catches a slightly-edited asset)
  phash_frames  keyframe dHashes          (video: several frames; image: one)

Usage:
  fingerprint.py --file C:\\path\\asset.mp4 [--frames 6]
  fingerprint.py --file img.png --json

Prints one JSON object:
  {"ok":true,"kind":"video","sha256":"...","phash":"0101..(64)","phash_hex":"..",
   "phash_frames":["0101..",...],"width":1080,"height":1080,"duration":20.0,"size":123}

Video frames are pulled with ffmpeg (found via PATH).
"""
import argparse, hashlib, json, os, shutil, subprocess, sys, tempfile
from pathlib import Path

try:
    from PIL import Image
    import numpy as np
except Exception as e:  # pragma: no cover
    print(json.dumps({'ok': False, 'error': 'missing Pillow/numpy: ' + str(e)}))
    sys.exit(1)

try:
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
except Exception:
    pass

IMAGE_EXT = {'.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif', '.tif', '.tiff'}
VIDEO_EXT = {'.mp4', '.webm', '.mov', '.m4v', '.mkv', '.avi'}


def _find_bin(name):
    env = os.environ.get(name.upper().replace('-', '_') + '_BIN')
    if env and os.path.isfile(env):
        return env
    found = shutil.which(name)
    if found:
        return found
    exe = name + ('.exe' if os.name == 'nt' else '')
    here = Path(__file__).resolve().parent
    for c in [
        Path(sys.executable).parent / exe,
        here.parent / '.venv' / 'Scripts' / exe,
        here.parent / '.venv' / 'bin' / name,
    ]:
        if c.is_file():
            return str(c)
    return name


FFMPEG = _find_bin('ffmpeg')
FFPROBE = _find_bin('ffprobe')


def sha256_of(path, chunk=1 << 20):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(chunk), b''):
            h.update(block)
    return h.hexdigest()


def dhash(img):
    """64-bit difference hash as a string of 64 '0'/'1' chars."""
    g = img.convert('L').resize((9, 8), Image.LANCZOS)
    a = np.asarray(g, dtype=np.int16)
    diff = a[:, 1:] > a[:, :-1]
    return ''.join('1' if b else '0' for b in diff.flatten())


def hex_of(bits):
    return '{:016x}'.format(int(bits, 2)) if bits else None


def probe(path):
    out = {'width': None, 'height': None, 'duration': None}
    try:
        r = subprocess.run(
            [FFPROBE, '-v', 'error', '-select_streams', 'v:0',
             '-show_entries', 'stream=width,height:format=duration',
             '-of', 'json', path],
            capture_output=True, text=True, timeout=60)
        j = json.loads(r.stdout or '{}')
        st = (j.get('streams') or [{}])[0]
        out['width'] = st.get('width')
        out['height'] = st.get('height')
        dur = (j.get('format') or {}).get('duration')
        out['duration'] = float(dur) if dur else None
    except Exception:
        pass
    return out


def video_frames(path, count):
    """Extract `count` evenly-spaced frames; return list of PIL images."""
    meta = probe(path)
    dur = meta.get('duration') or 0
    tmp = tempfile.mkdtemp(prefix='mktos_fp_')
    frames = []
    try:
        if dur > 0:
            times = [dur * (i + 0.5) / count for i in range(count)]
        else:
            times = [0.5 * i for i in range(count)]
        for i, t in enumerate(times):
            out = os.path.join(tmp, f'f{i:02d}.png')
            subprocess.run(
                [FFMPEG, '-v', 'error', '-ss', f'{t:.3f}', '-i', path,
                 '-frames:v', '1', '-y', out],
                capture_output=True, text=True, timeout=120)
            if os.path.isfile(out):
                try:
                    frames.append(Image.open(out).convert('RGB'))
                except Exception:
                    pass
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return frames, meta


def fingerprint(path, frames=6):
    ext = Path(path).suffix.lower()
    kind = 'video' if ext in VIDEO_EXT else ('image' if ext in IMAGE_EXT else 'other')
    size = os.path.getsize(path)
    res = {'ok': True, 'kind': kind, 'size': size,
           'sha256': sha256_of(path), 'width': None, 'height': None, 'duration': None}

    if kind == 'image':
        with Image.open(path) as img:
            res['width'], res['height'] = img.size
            bits = dhash(img)
        res['phash'] = bits
        res['phash_hex'] = hex_of(bits)
        res['phash_frames'] = [bits]
        return res

    if kind == 'video':
        imgs, meta = video_frames(path, frames)
        res['width'], res['height'], res['duration'] = meta['width'], meta['height'], meta['duration']
        hashes = [dhash(im) for im in imgs]
        if not hashes:
            res['ok'] = False
            res['error'] = 'no frames extracted (ffmpeg missing or unreadable video)'
            return res
        res['phash'] = hashes[0]
        res['phash_hex'] = hex_of(hashes[0])
        res['phash_frames'] = hashes
        return res

    res['ok'] = False
    res['error'] = 'unsupported file type: ' + ext
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--file', required=True)
    ap.add_argument('--frames', type=int, default=6)
    ap.add_argument('--json', action='store_true')
    a = ap.parse_args()
    if not os.path.isfile(a.file):
        print(json.dumps({'ok': False, 'error': 'file not found: ' + a.file}))
        sys.exit(1)
    try:
        print(json.dumps(fingerprint(a.file, a.frames)))
    except Exception as e:
        print(json.dumps({'ok': False, 'error': str(e)[:300]}))
        sys.exit(1)


if __name__ == '__main__':
    main()
