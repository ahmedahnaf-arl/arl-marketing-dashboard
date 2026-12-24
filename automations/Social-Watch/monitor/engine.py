#!/usr/bin/env python3
"""
Hourly engine for the Mention & Competitor Monitor.
Pure Python stdlib. No LLM / no paid API. Run by Windows Task Scheduler every hour.

Each run:
  - Facebook: pulls user comments + post engagement from the active page (never-expiring token)
  - Classifies comments (rule-based: positive / complaint / lead / spam)
  - YouTube: competitor channels' top videos via YouTube Data API
  - Own-page top posts by engagement
  - Writes results.json (the dashboard reads it live)
  - Detects NEW user comments vs seen.json and emails them (if SMTP configured)
  - Logs to engine.log

Web "mentions of us" are NOT refreshed here (needs Claude's web search); they are preserved
from the last Claude-assisted run. Run the monitor with Claude to refresh web mentions.
"""
import json, os, re, ssl, smtplib, datetime, sys, urllib.request, urllib.parse, urllib.error
from email.mime.text import MIMEText

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

BASE = os.path.dirname(os.path.abspath(__file__))
CONFIG = os.path.join(BASE, "config.json")
RESULTS = os.path.join(BASE, "results.json")
SEEN = os.path.join(BASE, "seen.json")
LOG = os.path.join(BASE, "engine.log")
GV = "v21.0"


def log(msg):
    line = f"[{datetime.datetime.now():%Y-%m-%d %H:%M:%S}] {msg}"
    try:
        print(line)
    except Exception:
        pass
    try:
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:
        pass


def load(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def save(path, data):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def http(url, timeout=40):
    try:
        return json.load(urllib.request.urlopen(url, timeout=timeout))
    except urllib.error.HTTPError as e:
        try:
            return {"_err": json.loads(e.read().decode()).get("error", {}).get("message", "")[:200]}
        except Exception:
            return {"_http": e.code}
    except Exception as e:
        return {"_err": str(e)[:200]}


def graph(path, params):
    return http(f"https://graph.facebook.com/{GV}/{path}?" + urllib.parse.urlencode(params))


def yt(ep, params, key):
    params = dict(params); params["key"] = key
    return http("https://www.googleapis.com/youtube/v3/" + ep + "?" + urllib.parse.urlencode(params))


# ---- rule-based comment classification ----
SPAM = ["discount", "registration", "register", "enroll", "vendor exam", "ccna", "rhcsa", "rhce",
        "oracle database", "linux", "admission", "workshop", "atcomputer", "course fee", "exam code",
        "video editor", "cisco", "mikrotik", "%", "offer-"]
LEAD = ["interested", "demo", "price", "pricing", "koto", "কত", "contact", "vacancy", "buy", "kinbo", "কিনবো", "চাই"]
POS = ["best", "great", "nice", "love", "awesome", "excellent", "leading", "smartest", "good job",
       "valo", "ভালো", "দারুণ", "চমৎকার", "👏", "❤", "🔥", "sera", "সেরা", "wow", "helpful"]
NEG = ["kore na", "করে না", "problem", "issue", "bug", "slow", "kharap", "খারাপ", "worst", "complaint",
       " keno", " কেন", "vul", "ভুল", "hoy na", "হয় না", "disappoint", "poor", "crash", "hang", "টাকা"]


def classify(msg):
    m = (msg or "").lower()
    if any(w in m for w in SPAM):
        return "spam"
    if any(w in m for w in NEG):
        return "complaint"
    if any(w in m for w in LEAD):
        return "lead"
    if any(w in m for w in POS):
        return "positive"
    return "neutral"


def collect_fb(cfg):
    meta = cfg.get("integrations", {}).get("meta", {})
    page = meta.get("active_page") or "114939633753132"
    tok = (meta.get("page_tokens", {}).get("PeopleDesk", {}) or {}).get("access_token", "")
    if not tok:
        log("FB: no token"); return None, [], []
    res = graph(page + "/posts", {
        "fields": "message,created_time,permalink_url,shares,reactions.summary(true),comments.summary(true).limit(30){id,message,from,created_time,like_count}",
        "limit": 25, "access_token": tok})
    if "_err" in res or "data" not in res:
        log("FB error: " + str(res)); return None, [], []
    posts = res["data"]
    # own-page performance
    ranked = []
    for p in posts:
        r = (p.get("reactions", {}).get("summary", {}) or {}).get("total_count", 0)
        cc = (p.get("comments", {}).get("summary", {}) or {}).get("total_count", 0)
        sh = (p.get("shares", {}) or {}).get("count", 0)
        ranked.append((r + cc + sh, r, cc, sh, p))
    ranked.sort(key=lambda x: x[0], reverse=True)
    own = []
    for tot, r, cc, sh, p in ranked[:3]:
        own.append({"page": "AKIJ iBOS (Facebook)", "title": (p.get("message") or "(no text)")[:60],
                    "url": p.get("permalink_url", ""),
                    "metric": f"{tot} engagement ({r} reactions, {cc} comments, {sh} shares)", "note": ""})
    # user comments
    comments = []
    for p in posts:
        for cm in (p.get("comments", {}).get("data", []) if isinstance(p.get("comments"), dict) else []):
            frm = cm.get("from", {}) or {}
            if frm.get("id") == page:
                continue
            comments.append({"id": cm.get("id"), "name": frm.get("name", "(hidden)"),
                             "msg": cm.get("message", ""), "time": (cm.get("created_time") or "")[:10],
                             "tag": classify(cm.get("message", ""))})
    return own, comments, posts


def build_feedback(comments):
    pos = [c for c in comments if c["tag"] == "positive"]
    comp = [c for c in comments if c["tag"] == "complaint"]
    leads = [c for c in comments if c["tag"] == "lead"]
    spam = [c for c in comments if c["tag"] == "spam"]
    sug = []
    if comp:
        sug.append(f"⚠️ {len(comp)} complaint-এর reply দাও ও সংশ্লিষ্ট feature/config রিভিউ করো।")
    if pos:
        sug.append(f"⭐ {len(pos)} positive testimonial — G2/review-তে নিয়ে social proof বানাও।")
    if spam:
        sug.append(f"🧹 {len(spam)} spam/ad comment — hide/ban করে comment section পরিষ্কার রাখো।")
    if leads:
        sug.append(f"📞 {len(leads)} lead (\"demo/interested\") — দ্রুত follow up করো।")
    if not sug:
        sug.append("এই run-এ নতুন actionable কিছু নেই।")
    return {
        "source": "AKIJ iBOS Facebook page — যেখানে PeopleDesk/Managerium post হয়",
        "scanned": f"{len(comments)} user comments (auto-run)",
        "spam_filtered": f"~{len(spam)} (course ad / job solicitation)",
        "suggestions": sug,
        "actionable": [{"issue": "User complaint", "msg": c["msg"][:160],
                        "suggestion": "Reply দাও + সংশ্লিষ্ট product config/policy রিভিউ করো।"} for c in comp[:6]],
        "positive": [{"name": c["name"] if c["name"] != "(hidden)" else "", "msg": c["msg"][:160]} for c in pos[:6]],
        "leads": [{"msg": c["msg"][:80]} for c in leads[:8]],
    }


def collect_youtube(cfg):
    key = (cfg.get("integrations", {}).get("youtube", {}) or {}).get("data_api_key", "").strip()
    out = []
    for comp in cfg.get("competitors", []):
        cid = comp.get("youtube_channel_id", "")
        name = comp.get("name")
        if not cid:
            out.append({"name": name, "note": "No YouTube channel set — add in config, or FB-only.", "items": []})
            continue
        if not key:
            out.append({"name": name, "note": "YouTube API key missing.", "items": []})
            continue
        vs = yt("search", {"part": "snippet", "type": "video", "channelId": cid, "order": "viewCount", "maxResults": 10}, key)
        ids = [v["id"]["videoId"] for v in vs.get("items", []) if v.get("id", {}).get("videoId")]
        items = []
        if ids:
            st = yt("videos", {"part": "statistics,snippet", "id": ",".join(ids)}, key)
            for v in st.get("items", []):
                sd = v.get("statistics", {})
                vc = int(sd.get("viewCount", 0))
                items.append({"platform": "YouTube", "title": v["snippet"]["title"][:80],
                              "url": "https://youtu.be/" + v["id"], "_v": vc,
                              "metric": f"{vc:,} views · {sd.get('likeCount','0')} likes · {sd.get('commentCount','0')} comments"})
            items.sort(key=lambda x: x["_v"], reverse=True)
            for x in items:
                x.pop("_v", None)
        out.append({"name": name, "channel": comp.get("name"), "note": "via YouTube Data API", "items": items})
    return out


def send_email(cfg, subject, html):
    em = cfg.get("integrations", {}).get("email", {})
    to = cfg.get("notify_email", "")
    user = em.get("smtp_user", "").strip()
    pwd = em.get("smtp_app_password", "").strip()
    if not (user and pwd and to):
        log("email skipped (SMTP not configured)"); return False
    try:
        msg = MIMEText(html, "html", "utf-8")
        msg["Subject"] = subject; msg["From"] = user; msg["To"] = to
        ctx = ssl.create_default_context()
        with smtplib.SMTP(em.get("smtp_host", "smtp.gmail.com"), int(em.get("smtp_port", 587)), timeout=30) as s:
            s.starttls(context=ctx); s.login(user, pwd); s.sendmail(user, [to], msg.as_string())
        log("email sent to " + to); return True
    except Exception as e:
        log("email FAILED: " + str(e)[:200]); return False


def main():
    log("=== run start ===")
    cfg = load(CONFIG, {})
    results = load(RESULTS, {})
    try:
        own, comments, _ = collect_fb(cfg)
        if own is not None:
            results["own_pages"] = own
            results["feedback"] = build_feedback(comments)
            results["own_insight"] = results.get("own_insight", "")
    except Exception as e:
        log("FB section error: " + str(e)[:200]); comments = []
    try:
        results["competitors"] = collect_youtube(cfg)
    except Exception as e:
        log("YouTube section error: " + str(e)[:200])
    try:
        fb_extra = load(os.path.join(BASE, "competitor_fb.json"), {})
        for comp in results.get("competitors", []):
            ex = fb_extra.get(comp.get("name"))
            if ex:
                comp["items"] = ex.get("items", []) + (comp.get("items") or [])
                if ex.get("note"):
                    comp["note"] = (comp.get("note", "") + " · " + ex["note"]).strip(" ·")
    except Exception as e:
        log("competitor FB merge error: " + str(e)[:200])
    results["generated_at"] = datetime.datetime.now().strftime("%Y-%m-%dT%H:%M:%S")
    save(RESULTS, results)

    # new-comment diff -> email
    seen = load(SEEN, {})
    seen_ids = set(seen.get("comment_ids", []))
    new = [c for c in comments if c.get("id") and c["id"] not in seen_ids and c["tag"] != "spam"]
    seen["comment_ids"] = list(seen_ids | {c["id"] for c in comments if c.get("id")})
    seen["last_run"] = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")
    save(SEEN, seen)
    log(f"comments: {len(comments)} total, {len(new)} new (non-spam)")

    if new:
        rows = "".join(
            f"<tr><td style='padding:6px;border:1px solid #eee'><b>{(c['name'] or 'user')}</b> "
            f"<span style='color:#888'>[{c['tag']}]</span><br>{c['msg'][:300]}</td></tr>" for c in new[:20])
        html = (f"<h3>🔔 {len(new)} new comment(s) on your page</h3>"
                f"<table style='border-collapse:collapse;font-family:Arial;font-size:13px'>{rows}</table>"
                f"<p style='color:#888;font-size:12px'>Mention &amp; Competitor Monitor · {datetime.datetime.now():%Y-%m-%d %H:%M}</p>")
        send_email(cfg, f"🔔 {len(new)} new comment(s) — Mention Monitor", html)
    log("=== run done ===")


if __name__ == "__main__":
    main()
