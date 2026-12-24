"""
SQLite storage for leads + scheduled searches.

Leads persist across runs so the collected list keeps growing. De-duplication
is by a `dedup_key` (website domain -> phone -> name+address), so the same
business found in two searches is merged instead of duplicated. A lead's
status and notes are never overwritten by a re-scrape.
"""

import os
import re
import json
import sqlite3
import threading
from datetime import datetime

DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "leads.db")
_LOCK = threading.Lock()

# Columns that come from scraping (status/notes are user-owned, handled apart).
SCRAPE_FIELDS = (
    "name", "category", "phone", "phone_intl", "whatsapp", "email", "emails",
    "contact_name", "contact_title", "website", "facebook", "instagram",
    "linkedin", "address", "rating", "reviews", "hours",
)


def _conn():
    c = sqlite3.connect(DB_PATH)
    c.row_factory = sqlite3.Row
    return c


def init_db():
    with _LOCK, _conn() as c:
        c.execute("""
            CREATE TABLE IF NOT EXISTS leads (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                dedup_key TEXT UNIQUE,
                name TEXT, category TEXT,
                phone TEXT, phone_intl TEXT, whatsapp TEXT,
                email TEXT, emails TEXT,
                contact_name TEXT, contact_title TEXT,
                website TEXT, facebook TEXT, instagram TEXT, linkedin TEXT,
                address TEXT, rating TEXT, reviews TEXT, hours TEXT,
                status TEXT DEFAULT 'New', notes TEXT DEFAULT '',
                source_query TEXT,
                created_at TEXT, updated_at TEXT
            )
        """)
        c.execute("""
            CREATE TABLE IF NOT EXISTS schedules (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                queries TEXT, time_hhmm TEXT, max_results INTEGER DEFAULT 40,
                scrape_emails INTEGER DEFAULT 1,
                enabled INTEGER DEFAULT 1, last_run TEXT, created_at TEXT
            )
        """)


def _dedup_key(lead):
    web = (lead.get("website") or "").strip().lower()
    if web:
        m = re.sub(r"^https?://(www\.)?", "", web).split("/")[0]
        if m:
            return "web:" + m
    if lead.get("phone_intl"):
        return "tel:" + lead["phone_intl"]
    name = (lead.get("name") or "").strip().lower()
    addr = (lead.get("address") or "").strip().lower()[:40]
    return "na:" + name + "|" + addr


def _row_to_dict(row):
    d = dict(row)
    try:
        d["emails"] = json.loads(d.get("emails") or "[]")
    except Exception:
        d["emails"] = []
    return d


def upsert_lead(lead, source_query=""):
    """Insert a new lead or merge into an existing one. Returns ('new'|'updated', id)."""
    key = _dedup_key(lead)
    now = datetime.now().isoformat(timespec="seconds")
    emails_json = json.dumps(lead.get("emails") or [], ensure_ascii=False)
    with _LOCK, _conn() as c:
        cur = c.execute("SELECT * FROM leads WHERE dedup_key=?", (key,))
        existing = cur.fetchone()
        if existing is None:
            c.execute(f"""
                INSERT INTO leads (dedup_key, {", ".join(SCRAPE_FIELDS)},
                    status, notes, source_query, created_at, updated_at)
                VALUES (?, {", ".join("?" for _ in SCRAPE_FIELDS)}, 'New', '', ?, ?, ?)
            """, [key] + [
                emails_json if f == "emails" else (lead.get(f) or "")
                for f in SCRAPE_FIELDS
            ] + [source_query, now, now])
            return "new", c.execute("SELECT last_insert_rowid()").fetchone()[0]

        # merge: keep a non-empty old value, but let new non-empty fill blanks
        updates = {}
        for f in SCRAPE_FIELDS:
            new_v = emails_json if f == "emails" else (lead.get(f) or "")
            old_v = existing[f] or ""
            if f == "emails":
                # prefer the longer email list
                try:
                    if len(json.loads(new_v)) > len(json.loads(old_v or "[]")):
                        updates[f] = new_v
                except Exception:
                    pass
            elif new_v and not old_v:
                updates[f] = new_v
        updates["updated_at"] = now
        sets = ", ".join(f"{k}=?" for k in updates)
        c.execute(f"UPDATE leads SET {sets} WHERE id=?",
                  list(updates.values()) + [existing["id"]])
        return "updated", existing["id"]


def list_leads(status=None, has_email=False, has_whatsapp=False,
               source_query=None, search=None, limit=5000):
    where, params = [], []
    if status and status != "All":
        where.append("status=?"); params.append(status)
    if has_email:
        where.append("email != ''")
    if has_whatsapp:
        where.append("whatsapp != ''")
    if source_query:
        where.append("source_query LIKE ?"); params.append(f"%{source_query}%")
    if search:
        where.append("(name LIKE ? OR address LIKE ? OR email LIKE ? OR contact_name LIKE ?)")
        params += [f"%{search}%"] * 4
    sql = "SELECT * FROM leads"
    if where:
        sql += " WHERE " + " AND ".join(where)
    sql += " ORDER BY updated_at DESC LIMIT ?"
    params.append(limit)
    with _LOCK, _conn() as c:
        return [_row_to_dict(r) for r in c.execute(sql, params).fetchall()]


def update_lead(lead_id, status=None, notes=None):
    fields, params = [], []
    if status is not None:
        fields.append("status=?"); params.append(status)
    if notes is not None:
        fields.append("notes=?"); params.append(notes)
    if not fields:
        return
    fields.append("updated_at=?"); params.append(datetime.now().isoformat(timespec="seconds"))
    params.append(lead_id)
    with _LOCK, _conn() as c:
        c.execute(f"UPDATE leads SET {', '.join(fields)} WHERE id=?", params)


def delete_lead(lead_id):
    with _LOCK, _conn() as c:
        c.execute("DELETE FROM leads WHERE id=?", (lead_id,))


def stats():
    with _LOCK, _conn() as c:
        row = c.execute("""
            SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN whatsapp != '' THEN 1 ELSE 0 END) AS wa,
                SUM(CASE WHEN email != '' THEN 1 ELSE 0 END) AS email,
                SUM(CASE WHEN contact_name != '' THEN 1 ELSE 0 END) AS contact
            FROM leads
        """).fetchone()
        by_status = {r["status"]: r["n"] for r in c.execute(
            "SELECT status, COUNT(*) AS n FROM leads GROUP BY status").fetchall()}
    return {"total": row["total"] or 0, "wa": row["wa"] or 0,
            "email": row["email"] or 0, "contact": row["contact"] or 0,
            "by_status": by_status}


# --- schedules -------------------------------------------------------------

def add_schedule(queries, time_hhmm, max_results=40, scrape_emails=True):
    now = datetime.now().isoformat(timespec="seconds")
    with _LOCK, _conn() as c:
        c.execute("""INSERT INTO schedules
            (queries, time_hhmm, max_results, scrape_emails, enabled, last_run, created_at)
            VALUES (?, ?, ?, ?, 1, '', ?)""",
            (queries, time_hhmm, max_results, 1 if scrape_emails else 0, now))


def list_schedules():
    with _LOCK, _conn() as c:
        return [dict(r) for r in c.execute(
            "SELECT * FROM schedules ORDER BY time_hhmm").fetchall()]


def delete_schedule(sched_id):
    with _LOCK, _conn() as c:
        c.execute("DELETE FROM schedules WHERE id=?", (sched_id,))


def mark_schedule_run(sched_id, when):
    with _LOCK, _conn() as c:
        c.execute("UPDATE schedules SET last_run=? WHERE id=?", (when, sched_id))
