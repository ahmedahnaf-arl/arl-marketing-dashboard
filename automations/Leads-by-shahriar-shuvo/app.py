"""
Flask dashboard + API for "Leads by Shahriar Shuvo".

Leads are scraped from Google Maps and saved to a SQLite database (db.py) so the
list persists and grows. A search runs in a background thread; each lead is
written to the DB the moment it's found (so a crash just resumes via de-dup).
A lightweight scheduler thread runs saved daily searches while the app is open.
"""

import io
import csv
import time
import uuid
import threading
from datetime import datetime
from flask import Flask, request, jsonify, render_template, Response, send_file

import db
from scraper import scrape_google_maps

app = Flask(__name__)
db.init_db()

JOBS = {}
JOBS_LOCK = threading.Lock()
# Only one Playwright scrape at a time (manual search or scheduler).
SCRAPE_LOCK = threading.Lock()


def _split_queries(data):
    if isinstance(data.get("queries"), list):
        qs = data["queries"]
    else:
        qs = (data.get("query") or "").splitlines()
    return [q.strip() for q in qs if q and q.strip()]


def _run_searches(job_id, queries, max_results, headless, scrape_emails, slow_mode):
    counts = {"new": 0, "updated": 0}

    def save(lead, q):
        kind, _ = db.upsert_lead(lead, source_query=q)
        counts[kind] += 1
        with JOBS_LOCK:
            JOBS[job_id]["new"] = counts["new"]
            JOBS[job_id]["updated"] = counts["updated"]
            JOBS[job_id]["leads"].append(lead)

    try:
        with SCRAPE_LOCK:
            for qi, q in enumerate(queries, start=1):
                def progress(message, results, _q=q, _qi=qi):
                    with JOBS_LOCK:
                        JOBS[job_id]["message"] = (
                            f"[{_qi}/{len(queries)}] {_q} — {message}")
                scrape_google_maps(
                    q, progress=progress, max_results=max_results,
                    headless=headless, scrape_emails=scrape_emails,
                    slow_mode=slow_mode, on_lead=lambda lead, _q=q: save(lead, _q),
                )
        with JOBS_LOCK:
            JOBS[job_id].update(
                status="done",
                message=f"Done. {counts['new']} new, {counts['updated']} updated.")
    except Exception as e:
        with JOBS_LOCK:
            JOBS[job_id].update(status="error", error=str(e),
                                message=f"Error: {e}")


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/search", methods=["POST"])
def search():
    data = request.get_json(force=True)
    queries = _split_queries(data)
    if not queries:
        return jsonify(error="Please enter at least one search keyword."), 400
    max_results = int(data.get("max_results") or 60)
    headless = bool(data.get("headless", False))
    scrape_emails = bool(data.get("scrape_emails", True))
    slow_mode = bool(data.get("slow_mode", False))

    job_id = uuid.uuid4().hex
    with JOBS_LOCK:
        JOBS[job_id] = {"status": "running", "message": "Starting...",
                        "new": 0, "updated": 0, "leads": [], "error": None}
    threading.Thread(
        target=_run_searches,
        args=(job_id, queries, max_results, headless, scrape_emails, slow_mode),
        daemon=True,
    ).start()
    return jsonify(job_id=job_id, queries=queries)


@app.route("/status/<job_id>")
def status(job_id):
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if not job:
            return jsonify(error="Unknown job"), 404
        return jsonify(status=job["status"], message=job["message"],
                       error=job["error"], new=job["new"], updated=job["updated"])


def _filters_from_args(a):
    return dict(
        status=a.get("status") or None,
        has_email=a.get("has_email") in ("1", "true", "True"),
        has_whatsapp=a.get("has_whatsapp") in ("1", "true", "True"),
        source_query=a.get("source_query") or None,
        search=a.get("search") or None,
    )


@app.route("/leads")
def leads():
    rows = db.list_leads(**_filters_from_args(request.args))
    return jsonify(leads=rows, stats=db.stats())


@app.route("/leads/<int:lead_id>", methods=["POST"])
def update_lead(lead_id):
    data = request.get_json(force=True)
    db.update_lead(lead_id, status=data.get("status"), notes=data.get("notes"))
    return jsonify(ok=True)


@app.route("/leads/<int:lead_id>/delete", methods=["POST"])
def delete_lead(lead_id):
    db.delete_lead(lead_id)
    return jsonify(ok=True)


EXPORT_COLS = [
    ("name", "Name"), ("contact_name", "Contact Person"), ("contact_title", "Title"),
    ("phone", "Phone"), ("phone_intl", "Phone (intl)"), ("whatsapp", "WhatsApp"),
    ("email", "Email"), ("emails", "All Emails"), ("website", "Website"),
    ("facebook", "Facebook"), ("instagram", "Instagram"), ("linkedin", "LinkedIn"),
    ("rating", "Rating"), ("reviews", "Reviews"), ("category", "Category"),
    ("address", "Address"), ("status", "Status"), ("notes", "Notes"),
    ("source_query", "Search"),
]


def _export_rows():
    rows = db.list_leads(**_filters_from_args(request.args), limit=100000)
    out = []
    for r in rows:
        row = {}
        for key, _ in EXPORT_COLS:
            v = r.get(key, "")
            if key == "emails":
                v = " | ".join(r.get("emails") or [])
            row[key] = v
        out.append(row)
    return rows, out


@app.route("/export.csv")
def export_csv():
    _, out = _export_rows()
    buf = io.StringIO()
    buf.write("﻿")  # BOM for Excel/Bengali
    w = csv.writer(buf)
    w.writerow([label for _, label in EXPORT_COLS])
    for row in out:
        w.writerow([row[key] for key, _ in EXPORT_COLS])
    return Response(buf.getvalue(), mimetype="text/csv",
                    headers={"Content-Disposition": "attachment; filename=leads.csv"})


@app.route("/export.xlsx")
def export_xlsx():
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill
    _, out = _export_rows()
    wb = Workbook()
    ws = wb.active
    ws.title = "Leads"
    ws.append([label for _, label in EXPORT_COLS])
    head_fill = PatternFill("solid", fgColor="6366F1")
    for cell in ws[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = head_fill
    for row in out:
        ws.append([row[key] for key, _ in EXPORT_COLS])
    ws.freeze_panes = "A2"
    bio = io.BytesIO()
    wb.save(bio)
    bio.seek(0)
    return send_file(
        bio, as_attachment=True, download_name="leads.xlsx",
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


# --- schedules -------------------------------------------------------------

@app.route("/schedules", methods=["GET"])
def get_schedules():
    return jsonify(schedules=db.list_schedules())


@app.route("/schedules", methods=["POST"])
def add_schedule():
    data = request.get_json(force=True)
    queries = "\n".join(_split_queries(data))
    time_hhmm = (data.get("time_hhmm") or "").strip()
    if not queries or not time_hhmm:
        return jsonify(error="Keyword ar time dao."), 400
    db.add_schedule(queries, time_hhmm, int(data.get("max_results") or 40),
                    bool(data.get("scrape_emails", True)))
    return jsonify(ok=True)


@app.route("/schedules/<int:sched_id>/delete", methods=["POST"])
def remove_schedule(sched_id):
    db.delete_schedule(sched_id)
    return jsonify(ok=True)


def _scheduler_loop():
    """While the app runs, fire saved searches at their HH:MM (once per day)."""
    while True:
        try:
            now = datetime.now()
            hhmm, today = now.strftime("%H:%M"), now.strftime("%Y-%m-%d")
            for s in db.list_schedules():
                if not s.get("enabled"):
                    continue
                if s["time_hhmm"] == hhmm and not (s.get("last_run") or "").startswith(today):
                    db.mark_schedule_run(s["id"], now.isoformat(timespec="seconds"))
                    qs = [q for q in (s["queries"] or "").splitlines() if q.strip()]
                    job_id = uuid.uuid4().hex
                    with JOBS_LOCK:
                        JOBS[job_id] = {"status": "running", "message": "Scheduled run",
                                        "new": 0, "updated": 0, "leads": [], "error": None}
                    threading.Thread(
                        target=_run_searches,
                        args=(job_id, qs, s["max_results"], True,
                              bool(s["scrape_emails"]), True),
                        daemon=True,
                    ).start()
        except Exception:
            pass
        time.sleep(30)


threading.Thread(target=_scheduler_loop, daemon=True).start()


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False, threaded=True)
