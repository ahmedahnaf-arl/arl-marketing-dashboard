#!/usr/bin/env python3
"""fbpost.py — post a video file to the Facebook Page whose credentials are in env.

Environment (injected by Marketing OS when an account is selected):
  FB_PAGE_ID      page id
  FB_PAGE_TOKEN   page access token
  FB_API_VERSION  e.g. v21.0 (default)

Usage:
  fbpost.py --file /path/meme.mp4 [--description "text"]
      → {"ok":true,"post_id":"...","permalink":"..."} or {"ok":false,"error":"..."} (exit 1)

  fbpost.py --delete POST_ID      # delete a test post again

  fbpost.py --comment POST_ID --message "CTA text"
      # post a comment on an existing post as the Page (author)
"""
import argparse
import json
import os
import subprocess
import sys
import tempfile


def env_or(key, default=''):
    return os.environ.get(key, default)


def main():
    ap = argparse.ArgumentParser(add_help=True)
    ap.add_argument('--file')
    ap.add_argument('--description', default='')
    ap.add_argument('--delete')
    ap.add_argument('--comment', metavar='POST_ID',
                    help='post a comment on an existing post as the Page (author)')
    ap.add_argument('--message', default='', help='comment text (used with --comment)')
    a = ap.parse_args()

    page_id = env_or('FB_PAGE_ID')
    token = env_or('FB_PAGE_TOKEN')
    if not page_id or not token:
        print(json.dumps({'ok': False, 'error': 'no Facebook credentials in env — select an account in the app (FB_PAGE_ID/FB_PAGE_TOKEN missing)'}))
        sys.exit(1)
    version = env_or('FB_API_VERSION') or 'v21.0'

    if a.comment:
        if not a.message or not a.message.strip():
            print(json.dumps({'ok': False, 'error': 'comment requires --message'}))
            sys.exit(1)
        url = f'https://graph.facebook.com/{version}/{a.comment}/comments'
        # UTF-8 file for the message (same argv codepage issue as captions).
        msg_fd, msg_path = tempfile.mkstemp(suffix='.txt')
        with os.fdopen(msg_fd, 'wb') as fh:
            fh.write(a.message[:2200].encode('utf-8'))
        cmd = ['curl', '-sS', '-X', 'POST', url,
               '-F', f'access_token={token}',
               '-F', f'message=<{msg_path}']
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        try:
            os.remove(msg_path)
        except Exception:
            pass
        try:
            j = json.loads(r.stdout or '{}')
        except Exception:
            print(json.dumps({'ok': False, 'error': ('comment: ' + (r.stderr or r.stdout or '')).strip()[:400]}))
            sys.exit(1)
        if j.get('id'):
            print(json.dumps({'ok': True, 'comment_id': j['id'], 'post_id': a.comment}))
            sys.exit(0)
        err = j.get('error') or {}
        print(json.dumps({'ok': False, 'error': str(err.get('message') or j)[:400]}))
        sys.exit(1)

    if a.delete:
        url = f'https://graph.facebook.com/{version}/{a.delete}?access_token={token}'
        r = subprocess.run(['curl', '-sS', '-X', 'DELETE', url], capture_output=True, text=True, timeout=120)
        try:
            j = json.loads(r.stdout or '{}')
        except Exception:
            print(json.dumps({'ok': False, 'error': ('delete: ' + (r.stderr or r.stdout or '')).strip()[:300]}))
            sys.exit(1)
        if j.get('success') is True or j.get('deleted') is True:
            print(json.dumps({'ok': True, 'deleted': a.delete}))
            sys.exit(0)
        print(json.dumps({'ok': False, 'error': 'delete: ' + str(j.get('error', j))[:300]}))
        sys.exit(1)

    if not a.file or not os.path.isfile(a.file):
        print(json.dumps({'ok': False, 'error': 'file not found: ' + str(a.file)}))
        sys.exit(1)

    is_image = os.path.splitext(a.file)[1].lower() in ('.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp')
    endpoint = f'/photos' if is_image else f'/videos'
    # Caption/description field differs by media type: photos use 'caption',
    # videos use 'description'.
    cap_field = 'caption' if is_image else 'description'
    url = f'https://graph.facebook.com/{version}/{page_id}{endpoint}'
    # The curl builds on this machine lack the Unicode feature, so a non-ASCII
    # caption passed as an argv value gets flattened to '?' by the ANSI
    # codepage. Hand curl the text as a UTF-8 file instead (-F name=<file).
    desc_fd, desc_path = tempfile.mkstemp(suffix='.txt')
    with os.fdopen(desc_fd, 'wb') as fh:
        fh.write((a.description or '')[:2200].encode('utf-8'))
    cmd = ['curl', '-sS', '-X', 'POST', url,
           '-F', f'access_token={token}',
           '-F', f'{cap_field}=<{desc_path}',
           '-F', f'source=@{a.file}']
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=900)
    finally:
        try:
            os.unlink(desc_path)
        except OSError:
            pass
    try:
        j = json.loads(r.stdout or '{}')
    except Exception:
        print(json.dumps({'ok': False, 'error': ('graph reply not JSON: ' + (r.stderr or r.stdout or '')).strip()[:400]}))
        sys.exit(1)
    if j.get('id') or j.get('post_id'):
        post_id = j.get('post_id') or j.get('id')
        permalink = j.get('permalink_url') or f'https://www.facebook.com/{post_id}'
        print(json.dumps({
            'ok': True,
            'post_id': post_id,
            'permalink': permalink,
            'page_id': page_id,
        }))
        sys.exit(0)
    err = j.get('error') or {}
    print(json.dumps({'ok': False, 'error': str(err.get('message') or j)[:400]}))
    sys.exit(1)


if __name__ == '__main__':
    main()
