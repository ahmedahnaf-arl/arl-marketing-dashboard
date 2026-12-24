#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
iBOS page - daily spotlight rotation.

One static per day on the iBOS Facebook page (account 19):
  Managerium -> PeopleDesk -> TrackForce -> Digital -> repeat.

Each post carries its own contentType block, so ONLY iBOS runs get the
special instructions. Other product pages keep the existing static
prompt/template untouched.

The script maintains a rolling queue in the app's SQLite settings table.
Run it daily (14:00 Asia/Dhaka) before the 15:00 generation slot.
"""
import json
import os
import sqlite3
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB = ROOT / "data" / "harness.db"
TZ = timezone(timedelta(hours=6))  # Asia/Dhaka
DAYS = 45  # keep the full static queue under the app's 50-entry cap
GEN_H, GEN_M = 15, 0
POST_AT = "18:00"
ACCOUNT_ID = 19  # iBOS page
PREFIX = "ibos-daily-"
# Fixed anchor so the daily refill never shifts the cycle.
ANCHOR = date(2026, 10, 19)  # Digital (one-off post generated on this date)
ANCHOR_INDEX = 3             # Digital is index 3 in TOPICS
# The 19 Oct Digital post is generated manually; the queue starts the next day.
START = date(2026, 10, 20)

CTA = "Book a Demo\nBook a demo: https://ibos.io/contact-us/#website-demo"

TOPICS = [
    {
        "name": "Managerium",
        "kind": "product",
        "kb": ["managerium/product-identity-and-purpose", "managerium/capability-model-and-module-map"],
        "fact": "Managerium is iBOS's ERP for accounts, purchase, sales, inventory, production and business reporting.",
        "angle": "one connected ERP instead of disconnected accounts, purchase, sales, stock and reporting tools",
    },
    {
        "name": "PeopleDesk",
        "kind": "product",
        "kb": ["peopledesk/business-purpose", "peopledesk/modules-and-features"],
        "fact": "PeopleDesk manages the full working life of an employee, from hiring and attendance through leave, payroll and final settlement.",
        "angle": "employee records, attendance, leave and payroll in one place instead of spreadsheets and chat threads",
    },
    {
        "name": "TrackForce",
        "kind": "product",
        "kb": ["trackforce/identity-and-business-purpose", "trackforce/capability-model-1"],
        "fact": "TrackForce monitors and analyses workforce activity, time, projects and productivity for on-site and remote teams.",
        "angle": "workforce activity, hours, projects and productivity in one view instead of scattered reports",
    },
    {
        "name": "Digital",
        "kind": "digital",
        "kb": [],
        "fact": "iBOS Full-Stack Digital Services cover SEO, web design and development, graphics, motion and video, PPC, social media, UI/UX, content, email and ecommerce implementation.",
        "angle": "one connected digital growth system instead of disconnected SEO, website, creative, video and paid media vendors",
    },
]


def kb_paths(p):
    return ", ".join(f"data/kb/knowledge-units/{x}.md" for x in p["kb"])


def digital_block(p):
    return f"""--- iBOS DAILY DIGITAL SPOTLIGHT - FULL-STACK DIGITAL SERVICES ---
This is an iBOS digital services spotlight on the iBOS page, NOT a product ad.

- Place the real iBOS logo top-right, but make it SMALLER than the previous digital post: target 16-18% of canvas width (about 170-190 px at 1080 px), with clear space. Do not add a product logo.
- Make the piece feel interactive and premium, not a flat checklist:
  - Use a LIGHT premium field (white / ice-blue gradient, subtle grid, soft shadows), not a dark background.
  - Hero: a 3D device stack (laptop in the screen area + phone in the foreground) showing a live campaign/growth dashboard. No person is needed if the device stack is strong; if a person is used, prefer iBOS Female from assets/iBOS/Characters and keep her unaltered.
  - Use 3D depth, glass cards, soft glow, floating social/analytics chips, thin connectors and motion lines. The four service labels must float around the hero visual, not sit as a plain vertical list.
  - Add ONE clear interaction cue only: a cursor clicking a chart point, or a phone tap. Do not add several.
  - Palette: Midnight Blue and Digital Blue with white; small Orange accent. Premium lighting, no noisy background.
- Headline: "Turn Digital Efforts Into Business Growth" or a close variant, with one key word emphasised. Keep on-image copy to headline + 4 service labels + CTA + URL. The longer line ("iBOS connects SEO, modern websites, creative, video and media buying into one digital growth system") belongs in the caption.
- Service labels: SEO That Gets Found, Websites Built to Convert, Creative That Builds Trust, Video That Tells the Story.
- Use only verified service names from assets/iBOS/_masterdoc.txt section 19 (Full-Stack Digital Services): SEO, Graphics Design, Motion & Video Editing, Web Design & Development, PPC, Social Media Marketing, UI/UX Design, Content & Copywriting, Email Marketing, Ecommerce implementation. No invented numbers, clients, metrics or performance claims.
- CTA: Book a Demo. Footer: www.ibos.io and phone +1 224 496 2356.
- Output 1080x1080 square, matching the uploaded Digital references.
- Do NOT use the corporate ownership layout, the "Implemented by..." headline, a house-of-brands panel, or a product logo row."""


def block(p):
    if p.get("kind") == "digital":
        return digital_block(p)
    return f"""--- iBOS DAILY PRODUCT SPOTLIGHT - FEATURED PRODUCT: {p['name']} ---
This is a product spotlight on the iBOS page, NOT an iBOS corporate post.

- Place the real iBOS logo top-left and the real {p['name']} logo top-right. This overrides the base prompt's "logo top-right" rule for this run. Use only the official logo files in assets/iBOS/Products/{p['name']}/; never invent, redraw, recolour, stretch or crop either logo.
- Use the SAME proven product-ad composition that works on the {p['name']} product page: one clear product-benefit headline, the real product UI/dashboard or product visual, one model if relevant, one CTA, and the official URL www.ibos.io.
- Headline and body must be about {p['name']} and its customer benefit: {p['angle']}.
- Product fact to anchor the copy: {p['fact']}
- Read the verified product material in the local KB before writing: {kb_paths(p)}. Use only facts stated there. Do not invent numbers, client names or claims.
- Do NOT use the iBOS corporate ownership layout, the "Implemented by..." headline, the house-of-brands panel, or a multi-product logo row. This is a single-product ad with an iBOS endorsement.
- Choose a fresh angle for this run. Do not repeat a recent iBOS or {p['name']} post. Keep the iBOS frame (logo, URL, CTA) and the product's own brand accents.
- CTA: Book a Demo."""


def main():
    if not DB.exists():
        print(f"db not found: {DB}", file=sys.stderr)
        return 1

    con = sqlite3.connect(str(DB), timeout=15)
    con.row_factory = sqlite3.Row
    try:
        row = con.execute("SELECT value FROM settings WHERE key='static_sched_queue'").fetchone()
        queue = json.loads(row["value"]) if row and row["value"] else []
        if not isinstance(queue, list):
            queue = []

        # iBOS statics are owned by this rotation. Remove old weekly/manual
        # iBOS static entries so they cannot double-post.
        queue = [
            e for e in queue
            if not (
                isinstance(e, dict)
                and (int(e.get("accountId") or 0) == ACCOUNT_ID or str(e.get("id") or "").startswith(PREFIX))
            )
        ]

        # The app's putQueue() caps the static queue at 50 entries. Keep room
        # for the other product pages instead of letting it drop iBOS days.
        slots = max(0, 50 - len(queue))
        now = datetime.now(TZ)
        added = []
        for i in range(min(DAYS, slots)):
            day = (now + timedelta(days=i)).date()
            if day < START:
                continue
            at_dt = datetime(day.year, day.month, day.day, GEN_H, GEN_M, tzinfo=TZ)
            if at_dt <= now:
                continue
            p = TOPICS[((day - ANCHOR).days + ANCHOR_INDEX) % len(TOPICS)]
            at_ms = int(at_dt.timestamp() * 1000)
            added.append({
                "id": PREFIX + day.strftime("%Y%m%d"),
                "at": at_dt.strftime("%Y-%m-%dT%H:%M"),
                "atMs": at_ms,
                "accountId": ACCOUNT_ID,
                "commentCta": CTA,
                "contentType": block(p),
                "ctypeId": "usp",
                "style": "",
                "postMode": "later",
                "postAt": POST_AT,
            })

        queue.extend(added)
        queue.sort(key=lambda e: e.get("atMs") or 0)
        payload = json.dumps(queue, ensure_ascii=False)

        con.execute(
            "INSERT INTO settings (key, value) VALUES ('static_sched_queue', ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (payload,),
        )
        con.commit()

        print(f"iBOS daily rotation: {len(added)} entries queued, {len(queue)} total static queue entries")
        for e in added[:8]:
            print(f"  {e['at']}  account={e['accountId']}  {e['contentType'].splitlines()[0]}")
        if len(added) > 6:
            print("  ...")
        return 0
    finally:
        con.close()


if __name__ == "__main__":
    raise SystemExit(main())
