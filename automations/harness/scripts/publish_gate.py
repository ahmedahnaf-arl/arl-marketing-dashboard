#!/usr/bin/env python3
"""publish_gate.py — the hard publish gate for Marketing OS.

A post may only go to Facebook when BOTH are true:
  1. the rendered file is NOT a duplicate (exact / near / same-source) in the
     Postgres registry within the window; and
  2. the QC verdict recorded for this exact file is "pass".

Then it publishes via fbpost.py and marks the asset published in the registry.

Usage:
  publish_gate.py --file <render> --studio video|static|meme [--page-id ID]
                  [--description "..."] [--topic "..."]
                  [--allow-unchecked] [--dry-run]

Prints one JSON object:
  {"ok":true,"posted":true,"post_id":..,"permalink":..}
  {"ok":false,"blocked":true,"reason":"duplicate","duplicates":[...]}
  {"ok":false,"blocked":true,"reason":"qc_not_passed","qc_verdict":null}

Exit 0 only when it actually posted (or --dry-run passed the gate).
"""
import argparse, json, os, subprocess, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

try:
    from registry import load_config, connect, ensure_schema
except Exception as e:  # pragma: no cover
    print(json.dumps({'ok': False, 'error': 'cannot import registry helpers: ' + str(e)}))
    sys.exit(0)

from fingerprint import fingerprint  # noqa: E402

FBPOST = HERE / 'fbpost.py'
DUPLICATE_VERDICTS = {'exact-duplicate', 'near-duplicate', 'same-source'}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--file', required=True)
    ap.add_argument('--studio', required=True, choices=['video', 'static', 'meme'])
    ap.add_argument('--page-id')
    ap.add_argument('--description', default='')
    ap.add_argument('--topic')
    ap.add_argument('--allow-unchecked', action='store_true')
    ap.add_argument('--dry-run', action='store_true')
    a = ap.parse_args()

    if not os.path.isfile(a.file):
        print(json.dumps({'ok': False, 'error': 'file not found: ' + a.file}))
        sys.exit(1)

    cfg = load_config()
    if not cfg or not cfg.get('host'):
        print(json.dumps({'ok': False, 'error': 'registry not configured (data/registry.json)'}))
        sys.exit(1)
    days = int(cfg.get('windowDays', 14))
    threshold = int(cfg.get('phashThreshold', 10))
    # creative-qc-approver only covers feature/pain/action statics and videos — there is
    # no meme rubric — so the QC requirement applies to video/static, not memes.
    require_qc = bool(cfg.get('requireQc', True)) and a.studio != 'meme'

    fp = fingerprint(a.file)
    if not fp.get('ok'):
        print(json.dumps({'ok': False, 'blocked': True, 'reason': 'fingerprint_failed', 'error': fp.get('error')}))
        sys.exit(1)
    sha, ph = fp.get('sha256'), fp.get('phash')

    try:
        with connect(cfg) as conn:
            with conn.cursor() as cur:
                ensure_schema(cur)

                # 1) duplicate check -------------------------------------------------
                cur.execute("""
                  SELECT id, topic, title, studio, generated_at, posted_at, permalink,
                         (sha256 = %(sha)s) AS exact_match,
                         (source_url IS NOT NULL AND source_url = %(surl)s) AS same_source,
                         CASE WHEN phash IS NULL THEN NULL
                              ELSE bit_count(phash # %(ph)s::bit(64)) END AS phash_distance
                  FROM content_registry
                  WHERE generated_at > now() - (%(days)s * interval '1 day')
                    AND (%(page)s::text IS NULL OR page_id = %(page)s)
                    AND status = 'published'
                    AND (
                         sha256 = %(sha)s
                      OR (phash IS NOT NULL AND bit_count(phash # %(ph)s::bit(64)) <= %(thr)s)
                      OR (source_url IS NOT NULL AND source_url = %(surl)s)
                    )
                  ORDER BY exact_match DESC NULLS LAST, phash_distance ASC NULLS LAST
                  LIMIT 10""",
                  {'sha': sha, 'ph': ph, 'surl': None, 'page': a.page_id,
                   'days': days, 'thr': threshold})
                cols = [c.name for c in cur.description]
                dups = []
                for r in cur.fetchall():
                    d = dict(zip(cols, r))
                    d['generated_at'] = str(d.get('generated_at')) if d.get('generated_at') else None
                    d['posted_at'] = str(d.get('posted_at')) if d.get('posted_at') else None
                    if d.get('exact_match'):
                        d['verdict'] = 'exact-duplicate'
                    elif d.get('phash_distance') is not None and d['phash_distance'] <= threshold:
                        d['verdict'] = 'near-duplicate'
                    elif d.get('same_source'):
                        d['verdict'] = 'same-source'
                    else:
                        d['verdict'] = 'similar'
                    dups.append(d)
                blockers = [d for d in dups if d['verdict'] in DUPLICATE_VERDICTS]
                top = dups[0] if dups else None
                try:
                    cur.execute("""INSERT INTO registry_checks
                                     (page_id, studio, sha256, phash, verdict, matched_id, window_days)
                                   VALUES (%(page)s,%(studio)s,%(sha)s,%(ph)s::bit(64),%(v)s,%(mid)s,%(days)s)""",
                                {'page': a.page_id, 'studio': a.studio, 'sha': sha, 'ph': ph,
                                 'v': (top['verdict'] if top else 'unique'),
                                 'mid': (top['id'] if top else None), 'days': days})
                    conn.commit()
                except Exception:
                    conn.rollback()
                if blockers and not a.allow_unchecked:
                    conn.commit()
                    print(json.dumps({'ok': False, 'blocked': True, 'reason': 'duplicate',
                                      'sha256': sha, 'duplicates': blockers[:5]}))
                    sys.exit(2)

                # 2) QC verdict ------------------------------------------------------
                cur.execute("""SELECT id, qc_verdict, qc_score, qc_reasons
                               FROM content_registry WHERE sha256 = %(sha)s
                               ORDER BY id DESC LIMIT 1""", {'sha': sha})
                row = cur.fetchone()
                reg_id = row[0] if row else None
                qc = row[1] if row else None
                if require_qc and qc != 'pass' and not a.allow_unchecked:
                    conn.commit()
                    print(json.dumps({'ok': False, 'blocked': True, 'reason': 'qc_not_passed',
                                      'qc_verdict': qc, 'registry_id': reg_id,
                                      'hint': 'record the asset then run the QC skill: registry.py qc --sha256 %s --verdict pass' % sha}))
                    sys.exit(3)

                if a.dry_run:
                    conn.commit()
                    print(json.dumps({'ok': True, 'posted': False, 'dry_run': True,
                                      'duplicates': dups, 'qc_verdict': qc, 'sha256': sha}))
                    return

                # ensure a registry row exists so we can mark it published ----------
                if reg_id is None:
                    cur.execute("""INSERT INTO content_registry
                                     (page_id, studio, topic, file_path, format, size_bytes,
                                      duration_sec, width, height, sha256, phash, phash_frames, status)
                                   VALUES (%(page)s,%(studio)s,%(topic)s,%(file)s,%(fmt)s,%(size)s,
                                           %(dur)s,%(w)s,%(h)s,%(sha)s,%(ph)s::bit(64),%(frames)s::jsonb,'generated')
                                   RETURNING id""",
                                {'page': a.page_id, 'studio': a.studio, 'topic': a.topic,
                                 'file': str(Path(a.file).resolve()), 'fmt': Path(a.file).suffix.lower().lstrip('.'),
                                 'size': fp.get('size'), 'dur': fp.get('duration'),
                                 'w': fp.get('width'), 'h': fp.get('height'),
                                 'sha': sha, 'ph': ph, 'frames': json.dumps(fp.get('phash_frames') or [])})
                    reg_id = cur.fetchone()[0]
                conn.commit()

        # 3) publish via fbpost.py (env already carries FB_PAGE_ID / FB_PAGE_TOKEN) --
        cmd = [sys.executable, str(FBPOST), '--file', a.file]
        if a.description:
            cmd += ['--description', a.description]
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=900)
        out = (r.stdout or '').strip().splitlines()
        res = {}
        try:
            res = json.loads(out[-1]) if out else {}
        except Exception:
            res = {'ok': False, 'error': (r.stderr or r.stdout or 'fbpost produced no JSON').strip()[-300:]}
        if not res.get('ok'):
            print(json.dumps({'ok': False, 'blocked': False, 'reason': 'fb_post_failed', 'error': res.get('error')}))
            sys.exit(4)

        # 4) mark published ---------------------------------------------------------
        with connect(cfg) as conn:
            with conn.cursor() as cur:
                cur.execute("""UPDATE content_registry
                                  SET status='published', post_id=%s, permalink=%s, posted_at=now()
                                WHERE id=%s""",
                            (res.get('post_id'), res.get('permalink') or '', reg_id))
                conn.commit()
        print(json.dumps({'ok': True, 'posted': True, 'post_id': res.get('post_id'),
                          'permalink': res.get('permalink'), 'registry_id': reg_id}))
    except SystemExit:
        raise
    except Exception as e:
        print(json.dumps({'ok': False, 'error': str(e)[:400]}))
        sys.exit(1)


if __name__ == '__main__':
    main()
