---
name: youtube-meme-pipeline
description: Run the single end-to-end meme pipeline inside the Meme Studio assistant — find a fitting short clip on YouTube (yt-dlp), analyse + download it, burn top/bottom captions (Bangla/English) and render a square or reel meme, then upload it to the selected Facebook Page with the harness scripts. Load when the user asks the assistant to "make a meme", search/download a clip and prepare it, or make and post/upload a meme to Facebook without touching the manual tabs.
---

# YouTube Meme Pipeline

You are the operator of one deterministic pipeline. Do NOT improvise raw `yt-dlp` / `ffmpeg`
chains in Bash — every step is one dedicated harness script that prints exactly one JSON line.
This pipeline runs inside the Marketing OS **Meme Studio assistant** (a Claude session with
full Bash). The app injects the chosen Facebook Page credentials into your shell environment
when the user picked an account.

## The pipeline (one run per request)

1. **Understand** — scene/mood → short ENGLISH search keywords; write punchy top + bottom
   caption lines (Bangla by default, each max ~50 chars). Square 1080×1080 unless the user
   says reel/story (then 1080×1920). **Set the duration to the beat, never pad:** a single
   punchline/drop moment → ~5-8s; a short exchange → 8-15s; up to 20s max. The meme is as
   long as it needs to be (2–20s), not a fixed 20s.
2. **Find + analyse** — list candidates and pick the best-fitting clip (title/duration/fit).
3. **Download** the chosen clip.
4. **Prepare the meme** — burn the captions into the clip (ffmpeg) into the renders folder.
5. **Upload to Facebook** — ONLY when the user asked to post/upload/share (or confirmed it)
   AND the env vars `FB_PAGE_ID` / `FB_PAGE_TOKEN` exist. Never upload without that go-ahead;
   if env vars are missing, tell the user to pick an account in the app and send again.

## Exact commands

- Python: `python`
- Scripts: `C:/Project/harness/scripts`
- Workspace: `C:/Project/harness/workspaces/meme-studio`

```
# 2 · candidates (prints one JSON line)
<PY> <SCRIPTS>/ytclip.py --search "<english keywords>" --limit 8 --outdir <WS>/clips
#   → {"ok":true,"candidates":[{"index":1,"title":...,"duration":...,"url":...},...]}

# 3 · download the chosen clip — set --duration to the MEME LENGTH you want (never fixed 20)
<PY> <SCRIPTS>/ytclip.py --url "<exact url of chosen candidate>" --outdir <WS>/clips --duration <N>
#   → {"ok":true,"path":...,"title":...,"source_url":...,"duration":...,"note":"kept <N>s (requested <N>s section)"}

# 4 · prepare the meme — pass the same <N> as --duration; the render keeps exactly that length
#    crop: default is CENTER. If the beat's subject sits off-center (face at the side, heads cut),
#    set --crop top | bottom | left | right, or --crop auto to let ffmpeg focus the moving/high-detail
#    region (usually the face). Never deliver a stretched or pillarboxed frame.
<PY> <SCRIPTS>/memepipeline.py --clip "<downloaded path>" \
     --top "<top text>" --bottom "<bottom text>" --outdir <WS>/renders \
     --width 1080 --height 1080 --duration <N> [--crop center|top|bottom|left|right|auto]
#   → {"ok":true,"path":...,"source_title":...,"output_duration":...}   (output_duration ≈ <N>)

# 5 · upload (only when told to post and FB env is present)
<PY> <SCRIPTS>/fbpost.py --file "<rendered path>" --description "<short caption>"
#   → {"ok":true,"post_id":...,"permalink":...}
```

## Rules

- Read the printed JSON; claim success only when `"ok": true`.
- On `{"ok":false,...}` or a non-zero exit: quote the exact error in one line, retry the same
  script **once** if it looks transient (ytclip auto-retries bot-checks already), otherwise
  stop and ask the user — never swap in ad-hoc commands.
- **MANDATORY — downloading from YouTube is the default behavior.** When a clip is needed you
  MUST download it with ytclip.py before rendering; never fabricate a clip, never reuse an old
  local file as a stand-in, and never skip the download because another skill is attached.
  If a download fails, try ONE other candidate, then report the exact error.
- **NEVER pad the length.** Pass the same `--duration` to ytclip and memepipeline; if the beat
  is 6s the meme is 6s. Do not render 20s for a 5s moment.
- **Frame the subject.** The canvas crop is smart about the frame: choose `--crop auto` when a
  wide shot's subject is off-center or small; `top/bottom/left/right` when the face is pinned
  to an edge; `center` otherwise. No stretched, warped or pillarboxed output is acceptable.
- Uploading requires BOTH the user's go-ahead and the FB env vars. Missing env → tell the
  user to select the account in the app. Exception: when the prompt says **scheduled run:
  pre-approved, upload automatically** (or contains an explicit AUTO-POST RULE), skip the
  go-ahead and upload immediately after render without asking — that is what "pre-approved"
  means.
- Ignore pre-existing workspace files (BRIEF.md, STORYBOARD.md, PUBLISH-LOG.json, footage/,
  final/, pipeline/, NEXT-CLIP.md, SHEET-LEDGER.md, SHOOT-PACK.md). Work only from
  `<WS>/clips` and `<WS>/renders`.
- Report in one short message: the clip used, captions, render path, and (when posted) the
  Facebook permalink.
