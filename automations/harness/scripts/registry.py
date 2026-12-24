#!/usr/bin/env python3
"""registry.py — Marketing OS content registry CLI (for Claude skills + scripts).

Reads the same config the harness uses: data/registry.json
(override with env MARKETING_OS_REGISTRY as a JSON string).

Subcommands (all print one JSON object):

  schema
  fingerprint  --file PATH
  check        --file PATH [--page-id ID] [--source-url U] [--source-title T] [--days N]
  history      [--page-id ID] [--days N] [--limit N]
  record       --file PATH --studio video|static|meme [--page-id ID] [--page-name N]
               [--topic T] [--title T] [--caption C] [--cta C] [--content-type T]
               [--style S] [--source-url U] [--source-title T] [--source-scene S]
               [--source-actor A] [--run-id R] [--status generated|published]
  qc           (--id N | --sha256 H) --verdict pass|fail [--score X]
               [--reasons TEXT] [--fixes TEXT]
  published    (--id N | --sha256 H) [--post-id P] [--permalink U]

Exit code is 0 even when the registry is unreachable (prints {"ok":false,...})
so a Claude session never hard-fails on the registry.
"""
import argparse, json, os, sys, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

try:
    import psycopg
except Exception as e:  # pragma: no cover
    print(json.dumps({'ok': False, 'error': 'psycopg not installed: ' + str(e)}))
    sys.exit(0)

from fingerprint import fingerprint  # noqa: E402

ROOT = HERE.parent


def load_config():
    raw = os.environ.get('MARKETING_OS_REGISTRY')
    if raw:
        try:
            return json.loads(raw)
        except Exception:
            pass
    f = ROOT / 'data' / 'registry.json'
    if f.is_file():
        try:
            return json.loads(f.read_text(encoding='utf-8'))
        except Exception:
            pass
    return None


def connect(cfg, attempts=3):
    """Connect to the registry, retrying briefly on a slow/unstable handshake."""
    last = None
    for i in range(attempts):
        try:
            return psycopg.connect(
                host=cfg['host'], port=int(cfg.get('port', 5432)),
                dbname=cfg['database'], user=cfg['user'], password=cfg.get('password', ''),
                sslmode='require' if cfg.get('ssl') else 'prefer',
                connect_timeout=8,
            )
        except psycopg.OperationalError as e:
            last = e
            if i < attempts - 1:
                time.sleep(2)
    raise last


def ensure_schema(cur):
    ddl = ROOT / 'config' / 'registry.schema.sql'
    if ddl.is_file():
        cur.execute(ddl.read_text(encoding='utf-8'))


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest='cmd', required=True)

    sub.add_parser('schema')

    p = sub.add_parser('fingerprint'); p.add_argument('--file', required=True)

    p = sub.add_parser('check')
    p.add_argument('--file'); p.add_argument('--page-id')
    p.add_argument('--source-url'); p.add_argument('--source-title')
    p.add_argument('--days', type=int)

    p = sub.add_parser('history')
    p.add_argument('--page-id'); p.add_argument('--days', type=int); p.add_argument('--limit', type=int, default=100)

    p = sub.add_parser('record')
    p.add_argument('--file', required=True); p.add_argument('--studio', required=True)
    for flag in ['page-id', 'page-name', 'brand', 'topic', 'title', 'prompt', 'caption',
                 'cta', 'content-type', 'style', 'source-url', 'source-title',
                 'source-scene', 'source-actor', 'run-id', 'status']:
        p.add_argument('--' + flag)

    p = sub.add_parser('qc')
    p.add_argument('--id', type=int); p.add_argument('--sha256')
    p.add_argument('--verdict', required=True); p.add_argument('--score', type=float)
    p.add_argument('--reasons'); p.add_argument('--fixes')

    p = sub.add_parser('published')
    p.add_argument('--id', type=int); p.add_argument('--sha256')
    p.add_argument('--post-id'); p.add_argument('--permalink')

    a = ap.parse_args()

    cfg = load_config()
    if not cfg or not cfg.get('host'):
        print(json.dumps({'ok': False, 'error': 'registry not configured (data/registry.json)'}))
        return
    days = a.days if getattr(a, 'days', None) else int(cfg.get('windowDays', 14))
    threshold = int(cfg.get('phashThreshold', 10))

    try:
        with connect(cfg) as conn:
            with conn.cursor() as cur:
                if a.cmd == 'schema':
                    ensure_schema(cur); conn.commit()
                    print(json.dumps({'ok': True, 'schema': 'ensured'})); return

                if a.cmd == 'fingerprint':
                    print(json.dumps(fingerprint(a.file))); return

                if a.cmd == 'check':
                    fp = fingerprint(a.file) if a.file else {'ok': True}
                    if not fp.get('ok') and a.file:
                        print(json.dumps(fp)); return
                    sha, ph = fp.get('sha256'), fp.get('phash')
                    cur.execute("""
                      SELECT id, page_id, page_name, brand, studio, content_type, style,
                             topic, title, caption, cta, source_url, source_title, source_actor,
                             file_path, sha256, phash::text,
                             (sha256 IS NOT NULL AND sha256 = %(sha)s) AS exact_match,
                             (source_url IS NOT NULL AND source_url = %(surl)s) AS same_source,
                             CASE WHEN phash IS NULL OR %(ph)s::text IS NULL THEN NULL
                                  ELSE bit_count(phash # %(ph)s::bit(64)) END AS phash_distance,
                             generated_at, posted_at, permalink, status, qc_verdict
                      FROM content_registry
                      WHERE generated_at > now() - (%(days)s * interval '1 day')
                        AND (%(page)s::text IS NULL OR page_id = %(page)s)
                        AND (
                             (%(sha)s::text IS NOT NULL AND sha256 = %(sha)s)
                          OR (%(ph)s::text IS NOT NULL AND phash IS NOT NULL
                              AND bit_count(phash # %(ph)s::bit(64)) <= %(thr)s)
                          OR (%(surl)s::text IS NOT NULL AND source_url = %(surl)s)
                          OR (%(stitle)s::text IS NOT NULL AND source_title ILIKE '%%' || %(stitle)s || '%%')
                        )
                      ORDER BY exact_match DESC NULLS LAST, same_source DESC NULLS LAST,
                               phash_distance ASC NULLS LAST, generated_at DESC
                      LIMIT 50""",
                      {'sha': sha, 'ph': ph, 'surl': a.source_url,
                       'stitle': a.source_title, 'page': a.page_id,
                       'days': days, 'thr': threshold})
                    cols = [c.name for c in cur.description]
                    rows = []
                    for r in cur.fetchall():
                        d = dict(zip(cols, r))
                        d['generated_at'] = str(d.get('generated_at'))
                        d['posted_at'] = str(d.get('posted_at')) if d.get('posted_at') else None
                        if d.get('exact_match'):
                            d['verdict'] = 'exact-duplicate'
                        elif d.get('phash_distance') is not None and d['phash_distance'] <= threshold:
                            d['verdict'] = 'near-duplicate'
                        elif d.get('same_source'):
                            d['verdict'] = 'same-source'
                        else:
                            d['verdict'] = 'similar'
                        rows.append(d)
                    top = rows[0] if rows else None
                    try:
                        cur.execute("""INSERT INTO registry_checks
                                         (page_id, studio, sha256, phash, verdict, matched_id, window_days)
                                       VALUES (%(page)s, NULL, %(sha)s, %(ph)s::bit(64), %(v)s, %(mid)s, %(days)s)""",
                                    {'page': a.page_id, 'sha': sha, 'ph': ph,
                                     'v': (top.get('verdict') if top else 'unique'),
                                     'mid': (top.get('id') if top else None), 'days': days})
                        conn.commit()
                    except Exception:
                        conn.rollback()
                    print(json.dumps({'ok': True, 'fingerprint': {k: fp.get(k) for k in
                          ('sha256', 'phash_hex', 'kind', 'width', 'height', 'duration', 'size')},
                          'duplicates': rows, 'windowDays': days, 'phashThreshold': threshold}))
                    return

                if a.cmd == 'history':
                    cur.execute("""
                      SELECT id, page_id, page_name, brand, studio, content_type, style,
                             topic, title, caption, cta, source_url, source_title, source_actor,
                             status, qc_verdict, generated_at, posted_at, permalink
                      FROM content_registry
                      WHERE generated_at > now() - (%(days)s * interval '1 day')
                        AND (%(page)s::text IS NULL OR page_id = %(page)s)
                      ORDER BY generated_at DESC LIMIT %(lim)s""",
                      {'days': days, 'page': a.page_id, 'lim': a.limit})
                    cols = [c.name for c in cur.description]
                    rows = []
                    for r in cur.fetchall():
                        d = dict(zip(cols, r))
                        d['generated_at'] = str(d.get('generated_at'))
                        d['posted_at'] = str(d.get('posted_at')) if d.get('posted_at') else None
                        rows.append(d)
                    print(json.dumps({'ok': True, 'history': rows, 'windowDays': days}))
                    return

                if a.cmd == 'record':
                    fp = fingerprint(a.file)
                    if not fp.get('ok'):
                        print(json.dumps(fp)); return
                    cur.execute("""
                      INSERT INTO content_registry
                        (page_id, page_name, brand, studio, content_type, style,
                         topic, title, prompt, caption, cta,
                         source_url, source_title, source_scene, source_actor,
                         file_path, format, size_bytes, duration_sec, width, height,
                         sha256, phash, phash_frames, status, run_id)
                      VALUES
                        (%(page)s,%(pname)s,%(brand)s,%(studio)s,%(ctype)s,%(style)s,
                         %(topic)s,%(title)s,%(prompt)s,%(caption)s,%(cta)s,
                         %(surl)s,%(stitle)s,%(sscene)s,%(sactor)s,
                         %(file)s,%(fmt)s,%(size)s,%(dur)s,%(w)s,%(h)s,
                         %(sha)s,%(ph)s::bit(64),%(frames)s::jsonb,%(status)s,%(run)s)
                      RETURNING id""",
                      {'page': a.page_id, 'pname': a.page_name, 'brand': a.brand,
                       'studio': a.studio, 'ctype': a.content_type, 'style': a.style,
                       'topic': a.topic, 'title': a.title, 'prompt': a.prompt,
                       'caption': a.caption, 'cta': a.cta,
                       'surl': a.source_url, 'stitle': a.source_title,
                       'sscene': a.source_scene, 'sactor': a.source_actor,
                       'file': str(Path(a.file).resolve()), 'fmt': Path(a.file).suffix.lower().lstrip('.'),
                       'size': fp.get('size'), 'dur': fp.get('duration'),
                       'w': fp.get('width'), 'h': fp.get('height'),
                       'sha': fp.get('sha256'), 'ph': fp.get('phash'),
                       'frames': json.dumps(fp.get('phash_frames') or []),
                       'status': a.status or 'generated', 'run': a.run_id})
                    rid = cur.fetchone()[0]
                    conn.commit()
                    print(json.dumps({'ok': True, 'id': rid, 'sha256': fp.get('sha256')}))
                    return

                if a.cmd == 'qc':
                    cur.execute("""
                      UPDATE content_registry
                         SET qc_verdict=%(v)s, qc_score=%(s)s, qc_reasons=%(r)s, qc_fixes=%(f)s
                       WHERE (%(id)s::bigint IS NOT NULL AND id=%(id)s)
                          OR (%(sha)s::text IS NOT NULL AND sha256=%(sha)s)
                      RETURNING id""",
                      {'v': a.verdict, 's': a.score, 'r': a.reasons, 'f': a.fixes,
                       'id': a.id, 'sha': a.sha256})
                    got = cur.fetchall()
                    conn.commit()
                    print(json.dumps({'ok': True, 'updated': [r[0] for r in got]}))
                    return

                if a.cmd == 'published':
                    cur.execute("""
                      UPDATE content_registry
                         SET status='published', post_id=COALESCE(%(pid)s, post_id),
                             permalink=COALESCE(%(pl)s, permalink), posted_at=now()
                       WHERE (%(id)s::bigint IS NOT NULL AND id=%(id)s)
                          OR (%(sha)s::text IS NOT NULL AND sha256=%(sha)s)
                      RETURNING id""",
                      {'pid': a.post_id, 'pl': a.permalink, 'id': a.id, 'sha': a.sha256})
                    got = cur.fetchall()
                    conn.commit()
                    print(json.dumps({'ok': True, 'updated': [r[0] for r in got]}))
                    return
    except Exception as e:
        print(json.dumps({'ok': False, 'error': str(e)[:400]}))


if __name__ == '__main__':
    main()
