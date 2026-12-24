#!/usr/bin/env python3
"""
Local dashboard for the Social Media Mention + Competitor monitor.
Pure Python stdlib (no pip install). Runs on http://localhost:8787

- Shows mentions of your products + competitor content + own-page performance.
- Config page: edit product/location/competitors, and load the Knowledge Base
  either by SYNCING a GitHub repo (uses local `git`) or UPLOADING a .zip.
- The Claude Code engine writes results.json and reads config.json + knowledgebase/.
  This server only shows data + stores inputs. No LLM here.
"""
import csv
import io
import json
import os
import shutil
import subprocess
import tempfile
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

BASE = os.path.dirname(os.path.abspath(__file__))
CONFIG = os.path.join(BASE, "config.json")
RESULTS = os.path.join(BASE, "results.json")
RUNFLAG = os.path.join(BASE, "run_request.json")
KB = os.path.join(BASE, "knowledgebase")
PORT = 8787


def read_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def write_json(path, data):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def build_csv(r):
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["Section", "Name", "Title / Comment", "Metric", "Sentiment / Note / Suggestion", "URL"])
    w.writerow(["Report generated", r.get("generated_at", ""), "", "", "", ""])
    for m in r.get("mentions", []):
        w.writerow(["Mention", m.get("source", ""), m.get("title", ""), m.get("metric", ""),
                    (m.get("sentiment", "") + " " + m.get("note", "")).strip(), m.get("url", "")])
    f = r.get("feedback", {})
    for p in f.get("positive", []):
        w.writerow(["Feedback - Positive", p.get("name", ""), p.get("msg", ""), "", "positive", ""])
    for a in f.get("actionable", []):
        w.writerow(["Feedback - Needs attention", a.get("issue", ""), a.get("msg", ""), "", a.get("suggestion", ""), ""])
    for l in f.get("leads", []):
        w.writerow(["Feedback - Lead", "", l.get("msg", ""), "", "", ""])
    for c in r.get("competitors", []):
        items = c.get("items", [])
        if not items:
            w.writerow(["Competitor - " + c.get("name", ""), "", "", "", c.get("note", ""), ""])
        for it in items:
            w.writerow(["Competitor - " + c.get("name", ""), it.get("platform", ""), it.get("title", ""),
                        it.get("metric", ""), c.get("note", ""), it.get("url", "")])
    for o in r.get("own_pages", []):
        w.writerow(["Our Page", o.get("page", ""), o.get("title", ""), o.get("metric", ""), o.get("note", ""), o.get("url", "")])
    return out.getvalue()


def kb_files():
    out = []
    if os.path.isdir(KB):
        for root, dirs, files in os.walk(KB):
            dirs[:] = [d for d in dirs if d != ".git"]
            for fn in files:
                p = os.path.join(root, fn)
                rel = os.path.relpath(p, KB).replace("\\", "/")
                try:
                    out.append({"path": rel, "size": os.path.getsize(p)})
                except OSError:
                    pass
    return sorted(out, key=lambda x: x["path"])


def reset_kb():
    if os.path.isdir(KB):
        shutil.rmtree(KB, ignore_errors=True)
    os.makedirs(KB, exist_ok=True)


def copy_tree(src, dst):
    for root, dirs, files in os.walk(src):
        dirs[:] = [d for d in dirs if d != ".git"]
        for fn in files:
            s = os.path.join(root, fn)
            rel = os.path.relpath(s, src)
            d = os.path.join(dst, rel)
            os.makedirs(os.path.dirname(d), exist_ok=True)
            shutil.copy2(s, d)


def sync_github(repo_url, branch="", subdir="", token=""):
    repo_url = (repo_url or "").strip()
    if not repo_url:
        return False, "No repo URL."
    url = repo_url
    if token and url.startswith("https://github.com/"):
        url = url.replace("https://github.com/", f"https://{token}@github.com/")
    tmp = tempfile.mkdtemp(prefix="kb_clone_")
    try:
        args = ["git", "clone", "--depth", "1"]
        if branch.strip():
            args += ["-b", branch.strip()]
        args += [url, tmp]
        r = subprocess.run(args, capture_output=True, text=True, timeout=180)
        if r.returncode != 0:
            err = (r.stderr or r.stdout or "git clone failed").strip()
            err = err.replace(token, "***") if token else err
            return False, err[-800:]
        src = os.path.join(tmp, subdir.strip().lstrip("/\\")) if subdir.strip() else tmp
        if not os.path.isdir(src):
            return False, f"Subdir not found in repo: {subdir}"
        reset_kb()
        copy_tree(src, KB)
        return True, f"Synced {len(kb_files())} files from GitHub."
    except subprocess.TimeoutExpired:
        return False, "git clone timed out (180s)."
    except Exception as e:
        return False, str(e)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def extract_zip(raw):
    try:
        zf = zipfile.ZipFile(io.BytesIO(raw))
        bad = zf.testzip()
        if bad is not None:
            return False, f"Corrupt entry: {bad}"
        reset_kb()
        for name in zf.namelist():
            if name.endswith("/"):
                continue
            # prevent path traversal
            dest = os.path.normpath(os.path.join(KB, name))
            if not dest.startswith(os.path.normpath(KB) + os.sep) and dest != os.path.normpath(KB):
                continue
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            with zf.open(name) as s, open(dest, "wb") as d:
                shutil.copyfileobj(s, d)
        return True, f"Extracted {len(kb_files())} files from zip."
    except zipfile.BadZipFile:
        return False, "Not a valid .zip file."
    except Exception as e:
        return False, str(e)


PAGE = r"""<!doctype html>
<html lang="bn"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mention & Competitor Monitor</title>
<style>
:root{--bg:#0f1420;--card:#171e2e;--line:#273349;--fg:#e8edf6;--mut:#93a1bd;--accent:#4c8dff;--good:#34c759;--warn:#f6a609;--bad:#ff5a5f}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif}
header{background:linear-gradient(135deg,#1b2740,#0f1420);padding:18px 20px;border-bottom:1px solid var(--line);position:sticky;top:0;z-index:5}
.row{max-width:1000px;margin:0 auto}
h1{font-size:18px;margin:0}
.sub{color:var(--mut);font-size:13px;margin-top:4px}
nav a{color:var(--accent);text-decoration:none;font-size:13px;margin-left:14px;cursor:pointer}
.wrap{max-width:1000px;margin:18px auto;padding:0 16px}
.sec{margin:22px 0}
.sec h2{font-size:14px;letter-spacing:.04em;text-transform:uppercase;color:var(--mut);border-bottom:1px solid var(--line);padding-bottom:6px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:8px 0}
.card a{color:var(--accent);text-decoration:none}.card a:hover{text-decoration:underline}
.pill{display:inline-block;font-size:11px;padding:2px 8px;border-radius:20px;margin-right:6px}
.pos{background:rgba(52,199,89,.15);color:var(--good)}.neu{background:rgba(147,161,189,.15);color:var(--mut)}.neg{background:rgba(255,90,95,.15);color:var(--bad)}
.src{font-weight:600}.metric{color:var(--mut);font-size:12px}.note{color:var(--mut);font-size:12px;margin-top:4px}
.banner{background:rgba(246,166,9,.1);border-left:3px solid var(--warn);padding:10px 12px;border-radius:6px;font-size:13px}
.redban{background:rgba(255,90,95,.08);border-left:3px solid var(--bad);padding:10px 12px;border-radius:6px;font-size:12px;color:var(--mut)}
button{background:var(--accent);color:#fff;border:0;border-radius:8px;padding:9px 16px;font-size:13px;cursor:pointer}
button.ghost{background:transparent;border:1px solid var(--line);color:var(--fg)}
label{display:block;font-size:12px;color:var(--mut);margin:12px 0 4px}
input,textarea{width:100%;background:#0c1220;border:1px solid var(--line);color:var(--fg);border-radius:8px;padding:9px;font-size:13px;font-family:inherit}
textarea{min-height:90px;resize:vertical}
.muted{color:var(--mut);font-size:12px}.empty{color:var(--mut);font-style:italic;padding:10px 0}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.kbfile{font-size:12px;color:var(--mut);padding:2px 0}
.box{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px;margin:10px 0}
.toast{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:var(--good);color:#06230f;padding:10px 18px;border-radius:8px;font-size:13px;display:none;max-width:90%;text-align:center}
@media(max-width:640px){.grid2{grid-template-columns:1fr}}
</style></head>
<body>
<header><div class="row" style="display:flex;justify-content:space-between;align-items:center;gap:10px">
  <div><h1>🔔 Mention &amp; Competitor Monitor</h1><div class="sub" id="sub">loading…</div></div>
  <nav id="nav"></nav>
</div></header>
<div class="wrap" id="app">loading…</div>
<div class="toast" id="toast"></div>
<script>
const view = location.hash === "#config" ? "config" : "dash";
const $ = s => document.querySelector(s);
function esc(s){return (s||"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]))}
function toast(m){const t=$("#toast");t.textContent=m;t.style.display="block";setTimeout(()=>t.style.display="none",3200)}

async function boot(){
  const cfg = await (await fetch("/api/config")).json();
  $("#nav").innerHTML = view==="config"
    ? '<a onclick="location.hash=\'\';location.reload()">← Dashboard</a>'
    : '<a href="/export.csv">⬇ CSV</a> <a style="cursor:pointer" onclick="location.hash=\'config\';location.reload();return false">⚙ Config / KB</a> <a style="cursor:pointer" onclick="runNow(event)">↻ Run now</a>';
  if(view==="config") return renderConfig(cfg);
  const res = await (await fetch("/api/results")).json();
  renderDash(cfg,res);
}

function renderDash(cfg,res){
  $("#sub").textContent = `Products: ${(cfg.products||[]).map(p=>p.name).join(", ")} · ${cfg.location||""} · last run ${(res.generated_at||"").slice(0,16).replace("T"," ")}`;
  let h="";
  h+='<div class="sec"><h2>🌐 Mentions of us</h2>';
  if((res.mentions||[]).length){for(const m of res.mentions){
    const cls=m.sentiment==="positive"?"pos":m.sentiment==="negative"?"neg":"neu";
    h+=`<div class="card"><span class="pill ${cls}">${esc(m.sentiment||"neutral")}</span><span class="src">${esc(m.source)}</span> — <a href="${esc(m.url)}" target="_blank">${esc(m.title)}</a> <span class="metric">· ${esc(m.metric||"")}</span><div class="note">${esc(m.note||"")}</div></div>`;
  }}else h+='<div class="empty">No mentions yet. Click “Run now”.</div>';
  h+='</div>';
  if(res.feedback){const f=res.feedback;
    h+='<div class="sec"><h2>💬 Feedback from your page comments</h2>';
    h+=`<div class="note" style="margin-bottom:6px">${esc(f.source||"")} · ${esc(f.scanned||"")} · spam filtered: ${esc(f.spam_filtered||"")}</div>`;
    if((f.suggestions||[]).length){h+='<div class="banner"><b>Suggested actions:</b><ul style="margin:6px 0 0;padding-left:18px">';for(const s of f.suggestions)h+=`<li>${esc(s)}</li>`;h+='</ul></div>';}
    if((f.actionable||[]).length){h+='<div style="margin-top:8px"><b style="font-size:12px;color:var(--bad)">⚠ Needs attention</b>';for(const a of f.actionable)h+=`<div class="card"><b>${esc(a.issue)}</b><div class="note">“${esc(a.msg)}”</div><div style="font-size:12px;color:var(--accent);margin-top:4px">→ ${esc(a.suggestion)}</div></div>`;h+='</div>';}
    if((f.positive||[]).length){h+='<div style="margin-top:8px"><b style="font-size:12px;color:var(--good)">⭐ Positive</b>';for(const pz of f.positive)h+=`<div class="card"><span class="pill pos">positive</span> ${esc(pz.name?pz.name+": ":"")}${esc(pz.msg)}</div>`;h+='</div>';}
    if((f.leads||[]).length){h+=`<div class="note" style="margin-top:8px">📞 Leads: ${f.leads.map(l=>esc(l.msg)).join(" · ")}</div>`;}
    h+='</div>';
  }
  h+='<div class="sec"><h2>🏁 Competitor top content</h2>';
  if((res.competitors||[]).length){for(const c of res.competitors){
    h+=`<div class="card"><b>${esc(c.name)}</b>`;
    if(c.note) h+=`<div class="note">${esc(c.note)}</div>`;
    for(const it of (c.items||[])){ const fb=it.platform==="Facebook"; h+=`<div style="margin-top:6px"><span class="pill ${fb?'neu':'pos'}" style="font-size:10px">${esc(it.platform)}</span> <a href="${esc(it.url)}" target="_blank">${esc(it.title)}</a> <span class="metric">· ${esc(it.metric||"")}</span></div>`; }
    if(!(c.items||[]).length) h+='<div class="note">no data yet</div>';
    h+='</div>';
  }}else h+=`<div class="empty">${esc(res.competitor_note||"Add competitors to your KB, sync, then Run now.")}</div>`;
  h+='</div>';
  h+='<div class="sec"><h2>📘 Our own page performance</h2>';
  for(const p of (res.own_pages||[])) h+=`<div class="card"><span class="src">${esc(p.page)}</span> — <a href="${esc(p.url)}" target="_blank">${esc(p.title)}</a><div class="note">${esc(p.metric||"")} · ${esc(p.note||"")}</div></div>`;
  if(res.own_insight) h+=`<div class="banner">💡 ${esc(res.own_insight)}</div>`;
  h+='</div>';
  if((res.blocked_sources||[]).length){
    h+='<div class="sec"><h2>🔧 Not active yet (your side)</h2><div class="redban">';
    for(const b of res.blocked_sources) h+=`• ${esc(b)}<br>`;
    h+='</div></div>';
  }
  $("#app").innerHTML=h;
}

async function renderConfig(cfg){
  $("#sub").textContent="Edit inputs + load Knowledge Base — saved locally";
  const comps=(cfg.competitors||[]).map(c=>[c.name,c.youtube,c.facebook,c.website].join(" | ")).join("\n");
  const prods=(cfg.products||[]).map(p=>`### ${p.name} | ${p.type}\n${p.knowledge_base||""}`).join("\n\n");
  const src=cfg.kb_source||{};
  const ig=cfg.integrations||{}; const meta=ig.meta||{}; const pt=meta.page_tokens||{}; const em=ig.email||{};
  $("#app").innerHTML=`
    <div class="sec"><h2>📚 Knowledge base source</h2>
    <div class="box">
      <b style="font-size:13px">Sync from GitHub</b>
      <label>Repo URL (https://github.com/owner/repo)</label><input id="gh_url" value="${esc(src.repo_url||"")}">
      <div class="grid2">
        <div><label>Branch (optional)</label><input id="gh_branch" value="${esc(src.branch||"")}" placeholder="main"></div>
        <div><label>Subfolder (optional)</label><input id="gh_subdir" value="${esc(src.subdir||"")}" placeholder="kb/"></div>
      </div>
      <label>Token (only if repo is private)</label><input id="gh_token" type="password" placeholder="ghp_… (not stored)">
      <div style="margin-top:10px"><button onclick="syncGithub()">⟳ Sync from GitHub</button></div>
    </div>
    <div class="box">
      <b style="font-size:13px">Or upload a .zip</b>
      <label>Choose a .zip of your knowledge base</label><input id="zipfile" type="file" accept=".zip">
      <div style="margin-top:10px"><button class="ghost" onclick="uploadZip()">⬆ Upload ZIP</button></div>
    </div>
    <div class="box"><b style="font-size:13px">Current KB files</b><div id="kblist" class="muted">loading…</div></div>
    <p class="muted">💡 KB-তে competitor-এর নাম + YouTube/Facebook link রাখলে engine সেখান থেকে পড়ে নেবে। Sync/upload-এর পর "Run now"।</p>
    </div>

    <div class="sec"><h2>🔑 Integrations / API keys</h2>
    <div class="box"><b style="font-size:13px">Meta (Facebook / Instagram)</b>
      <label>App ID</label><input id="meta_app_id" value="${esc(meta.app_id||"")}">
      <label>App Secret</label><input id="meta_app_secret" type="password" value="${esc(meta.app_secret||"")}">
      <label>PeopleDesk — Page Access Token</label><input id="meta_tok_pd" type="password" value="${esc((pt.PeopleDesk||{}).access_token||"")}">
      <label>Managerium — Page Access Token</label><input id="meta_tok_mg" type="password" value="${esc((pt.Managerium||{}).access_token||"")}">
    </div>
    <div class="box"><b style="font-size:13px">YouTube</b>
      <label>Data API v3 key (reads any public channel incl. competitors)</label><input id="yt_key" type="password" value="${esc((ig.youtube||{}).data_api_key||"")}">
    </div>
    <div class="box"><b style="font-size:13px">Email alerts (Gmail SMTP)</b>
      <label>Gmail address (sender = receiver)</label><input id="smtp_user" value="${esc(em.smtp_user||"")}">
      <label>Gmail App Password (16-char — Google Account → Security → App passwords; not your normal password)</label><input id="smtp_pass" type="password" value="${esc(em.smtp_app_password||"")}">
    </div>
    <p class="muted">Save চাপলে এগুলো config.json → integrations-এ জমা হবে (gitignored, লোকালে থাকবে)।</p>
    </div>

    <div class="sec"><h2>⚙ Settings</h2>
    <label>Notify email (instant mention alert)</label><input id="email" value="${esc(cfg.notify_email||"")}">
    <label>Location / country to scan</label><input id="loc" value="${esc(cfg.location||"")}">
    <label>Products (one block: "### Name | type" then KB summary lines)</label>
    <textarea id="prods" style="min-height:140px">${esc(prods)}</textarea>
    <label>Competitors (one per line: Name | youtube | facebook | website) — or keep them in the KB</label>
    <textarea id="comps" style="min-height:100px">${esc(comps)}</textarea>
    <div style="margin-top:16px"><button onclick="save()">Save settings</button>
    <button class="ghost" onclick="location.hash='';location.reload()">Back</button></div>
    </div>`;
  loadKb();
}

async function loadKb(){
  const r=await (await fetch("/api/kb")).json();
  const el=$("#kblist"); if(!el) return;
  el.innerHTML = r.files.length ? r.files.map(f=>`<div class="kbfile">• ${esc(f.path)} <span style="opacity:.6">(${f.size}b)</span></div>`).join("") : "<i>no KB files yet</i>";
}
async function syncGithub(){
  toast("Syncing from GitHub…");
  const body={repo_url:$("#gh_url").value,branch:$("#gh_branch").value,subdir:$("#gh_subdir").value,token:$("#gh_token").value};
  const r=await fetch("/api/sync-github",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const j=await r.json(); toast(j.ok?("✓ "+j.message):("✗ "+j.message)); if(j.ok){$("#gh_token").value="";loadKb();}
}
async function uploadZip(){
  const f=$("#zipfile").files[0]; if(!f){toast("Pick a .zip first");return;}
  toast("Uploading zip…");
  const r=await fetch("/api/upload-zip?name="+encodeURIComponent(f.name),{method:"POST",body:f});
  const j=await r.json(); toast(j.ok?("✓ "+j.message):("✗ "+j.message)); if(j.ok) loadKb();
}
async function save(){
  const cfg = await (await fetch("/api/config")).json();
  cfg.notify_email=$("#email").value.trim();
  cfg.location=$("#loc").value.trim();
  cfg.competitors=$("#comps").value.split("\n").filter(l=>l.trim()).map(l=>{
    const [name,youtube,facebook,website]=l.split("|").map(x=>(x||"").trim());
    return {name,youtube:youtube||"",facebook:facebook||"",website:website||""};
  });
  const blocks=$("#prods").value.split(/\n(?=###\s)/).filter(b=>b.trim());
  cfg.products=blocks.map(b=>{
    const lines=b.split("\n"); const head=lines[0].replace(/^###\s*/,"");
    const [name,type]=head.split("|").map(x=>(x||"").trim());
    const old=(cfg.products||[]).find(p=>p.name===name)||{};
    return {...old,name,type:type||old.type||"",knowledge_base:lines.slice(1).join("\n").trim()};
  });
  cfg.integrations=cfg.integrations||{};
  const M=cfg.integrations.meta=cfg.integrations.meta||{};
  M.app_id=$("#meta_app_id").value.trim(); M.app_secret=$("#meta_app_secret").value.trim();
  M.page_tokens=M.page_tokens||{};
  M.page_tokens.PeopleDesk={page_id:"101213892384968",access_token:$("#meta_tok_pd").value.trim()};
  M.page_tokens.Managerium={page_id:"108622568608702",access_token:$("#meta_tok_mg").value.trim()};
  cfg.integrations.youtube=cfg.integrations.youtube||{};
  cfg.integrations.youtube.data_api_key=$("#yt_key").value.trim();
  cfg.integrations.email=cfg.integrations.email||{method:"smtp",smtp_host:"smtp.gmail.com",smtp_port:587};
  cfg.integrations.email.smtp_user=$("#smtp_user").value.trim();
  cfg.integrations.email.smtp_app_password=$("#smtp_pass").value.trim();
  const r=await fetch("/api/config",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(cfg)});
  toast(r.ok?"Saved ✓":"Save failed");
}
async function runNow(e){e&&e.preventDefault();await fetch("/api/run",{method:"POST"});toast("Run requested — next cycle will pick it up");}
boot();
</script>
</body></html>"""


class H(BaseHTTPRequestHandler):
    def _send(self, code, body, ctype="application/json"):
        data = body if isinstance(body, bytes) else body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _body(self):
        n = int(self.headers.get("Content-Length", 0))
        return self.rfile.read(n) if n else b""

    def do_GET(self):
        p = urlparse(self.path).path
        if p in ("/", "/config", "/index.html"):
            self._send(200, PAGE, "text/html")
        elif p == "/api/config":
            self._send(200, json.dumps(read_json(CONFIG, {}), ensure_ascii=False))
        elif p == "/api/results":
            self._send(200, json.dumps(read_json(RESULTS, {}), ensure_ascii=False))
        elif p == "/api/kb":
            self._send(200, json.dumps({"files": kb_files()}, ensure_ascii=False))
        elif p == "/export.csv":
            import datetime as _dt
            data = ("﻿" + build_csv(read_json(RESULTS, {}))).encode("utf-8")
            fn = "mention-monitor-report-" + _dt.date.today().isoformat() + ".csv"
            self.send_response(200)
            self.send_header("Content-Type", "text/csv; charset=utf-8")
            self.send_header("Content-Disposition", 'attachment; filename="' + fn + '"')
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        else:
            self._send(404, '{"error":"not found"}')

    def do_POST(self):
        p = urlparse(self.path).path
        if p == "/api/config":
            try:
                write_json(CONFIG, json.loads(self._body().decode("utf-8")))
                self._send(200, '{"ok":true}')
            except Exception as e:
                self._send(400, json.dumps({"ok": False, "error": str(e)}))
        elif p == "/api/run":
            write_json(RUNFLAG, {"requested": True})
            self._send(200, '{"ok":true}')
        elif p == "/api/sync-github":
            try:
                b = json.loads(self._body().decode("utf-8"))
            except Exception as e:
                return self._send(400, json.dumps({"ok": False, "message": str(e)}))
            ok, msg = sync_github(b.get("repo_url", ""), b.get("branch", ""), b.get("subdir", ""), b.get("token", ""))
            if ok:
                cfg = read_json(CONFIG, {})
                cfg["kb_source"] = {"type": "github", "repo_url": b.get("repo_url", ""),
                                    "branch": b.get("branch", ""), "subdir": b.get("subdir", "")}
                write_json(CONFIG, cfg)
            self._send(200 if ok else 400, json.dumps({"ok": ok, "message": msg}, ensure_ascii=False))
        elif p == "/api/upload-zip":
            raw = self._body()
            name = parse_qs(urlparse(self.path).query).get("name", ["upload.zip"])[0]
            ok, msg = extract_zip(raw)
            if ok:
                cfg = read_json(CONFIG, {})
                cfg["kb_source"] = {"type": "zip", "filename": name}
                write_json(CONFIG, cfg)
            self._send(200 if ok else 400, json.dumps({"ok": ok, "message": msg}, ensure_ascii=False))
        else:
            self._send(404, '{"error":"not found"}')

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    os.makedirs(KB, exist_ok=True)
    print(f"Mention & Competitor Monitor dashboard -> http://localhost:{PORT}")
    ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
