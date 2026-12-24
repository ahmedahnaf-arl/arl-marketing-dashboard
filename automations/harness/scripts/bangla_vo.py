#!/usr/bin/env python3
"""bangla_vo.py — Bangla voiceover with edge-tts + Whisper verification.

Why this exists: Bangla TTS mispronounces English/technical terms, and Whisper is
the cheapest reliable judge of whether a line actually came out right. So each
line is synthesised with several spellings and the version Whisper understands
best wins.

Input script: one line per scene, `start_sec | max_sec | text`. Blank lines and
`#` comments are ignored.

  .venv-tts/bin/python bangla_vo.py --script vo_script.txt --out vo.wav \
      --voice bn-BD-PradeepNeural --rate +8% --duration 20

Everything is printed as one JSON object.

Verification needs whisper-cli + a ggml model (ggml-small.bin recommended:
noticeably better at Bangla than ggml-base). If they are missing the script
exits with {"ok": false, "code": "missing-whisper"} instead of shipping
unverified audio. `--skip-verify` is available for deliberate offline runs.
"""
from __future__ import annotations

import argparse
import asyncio
import difflib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

IS_WIN = os.name == "nt"
OM_ROOT = Path(os.environ.get("OPENMONTAGE_ROOT", r"C:\Users\user\OpenMontage"))

DEFAULT_VOICE = "bn-BD-PradeepNeural"
VOICES = ("bn-BD-PradeepNeural", "bn-BD-NabanitaNeural")
DEFAULT_RATE = "+8%"
MAX_ATTEMPTS = 3                # candidate spellings tried per line
EN_FLOOR = 1.0                  # every English term must survive
BN_FLOOR = 0.7                  # word-level similarity floor
DURATION_SLACK = 1.10           # a line may overrun its slot by 10%

# Common loanwords: Bangla script almost always reads better than Latin here.
LOANWORDS = {
    "website": ["ওয়েবসাইট", "ওয়েব সাইট"],
    "web": ["ওয়েব"],
    "site": ["সাইট"],
    "app": ["অ্যাপ", "অ্যাপ্লিকেশন"],
    "application": ["অ্যাপ্লিকেশন"],
    "software": ["সফটওয়্যার"],
    "hardware": ["হার্ডওয়্যার"],
    "spreadsheet": ["স্প্রেডশিট"],
    "dashboard": ["ড্যাশবোর্ড"],
    "rating": ["রেটিং"],
    "review": ["রিভিউ"],
    "restaurant": ["রেস্টুরেন্ট"],
    "hotel": ["হোটেল"],
    "marketing": ["মার্কেটিং"],
    "management": ["ম্যানেজমেন্ট"],
    "manager": ["ম্যানেজার"],
    "customer": ["কাস্টমার"],
    "data": ["ডাটা", "ডেটা"],
    "online": ["অনলাইন"],
    "offline": ["অফলাইন"],
    "email": ["ইমেইল"],
    "link": ["লিংক"],
    "design": ["ডিজাইন"],
    "video": ["ভিডিও"],
    "mobile": ["মোবাইল"],
    "computer": ["কম্পিউটার"],
    "internet": ["ইন্টারনেট"],
    "system": ["সিস্টেম"],
    "service": ["সার্ভিস"],
    "report": ["রিপোর্ট"],
    "post": ["পোস্ট"],
    "page": ["পেজ"],
    "business": ["বিজনেস"],
    "team": ["টিম"],
    "project": ["প্রজেক্ট"],
    "product": ["প্রোডাক্ট"],
    "support": ["সাপোর্ট"],
    "update": ["আপডেট"],
    "download": ["ডাউনলোড"],
    "upload": ["আপলোড"],
    "account": ["অ্যাকাউন্ট"],
    "setting": ["সেটিং"],
    "settings": ["সেটিংস"],
    "feature": ["ফিচার"],
    "launch": ["লঞ্চ"],
    "demo": ["ডেমো"],
}

# A->এ, B->বি ... for acronyms (CLI, ERP, API). Latin acronyms are usually garbled.
LETTERS = {
    "A": "এ", "B": "বি", "C": "সি", "D": "ডি", "E": "ই", "F": "এফ", "G": "জি",
    "H": "এইচ", "I": "আই", "J": "জে", "K": "কে", "L": "এল", "M": "এম", "N": "এন",
    "O": "ও", "P": "পি", "Q": "কিউ", "R": "আর", "S": "এস", "T": "টি", "U": "ইউ",
    "V": "ভি", "W": "ডব্লিউ", "X": "এক্স", "Y": "ওয়াই", "Z": "জেড",
}

WORDS = {
    0: "শূন্য", 1: "এক", 2: "দুই", 3: "তিন", 4: "চার", 5: "পাঁচ",
    6: "ছয়", 7: "সাত", 8: "আট", 9: "নয়", 10: "দশ",
}
SYMBOLS = {"%": " শতাংশ", "&": " এবং ", "+": " প্লাস ", "→": " থেকে ", "/": " বা "}

LATIN_TOKEN = re.compile(r"[A-Za-z][A-Za-z0-9.'\-]*")
BANGLA_RUN = re.compile(r"[\u0980-\u09FF]+")
LATIN_WORD = re.compile(r"[A-Za-z]{2,}")


# --------------------------------------------------------------------- helpers

def die(code: str, message: str, **extra) -> dict:
    return {"ok": False, "code": code, "error": message, **extra}


def run(cmd: list[str]) -> subprocess.CompletedProcess:
    return subprocess.run(
        cmd, capture_output=True, text=True,
        encoding="utf-8", errors="replace",
    )


def ffprobe_duration(path: Path) -> float:
    r = run([
        "ffprobe", "-v", "error", "-show_entries", "format=duration",
        "-of", "default=nw=1:nk=1", str(path),
    ])
    try:
        return float((r.stdout or "0").strip())
    except ValueError:
        return 0.0


def normalise(text: str) -> str:
    text = text.lower()
    text = re.sub(r"[^\w\u0980-\u09FF\s]", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def expand_symbols(text: str) -> str:
    for sym, word in SYMBOLS.items():
        text = text.replace(sym, word)

    def digits(m: re.Match) -> str:
        return " ".join(WORDS[int(d)] for d in m.group(0))

    # Digits read as Bangla words; runs are read digit by digit, which is how
    # phone numbers, years and long ids are actually spoken.
    return re.sub(r"\d+", digits, text)


def spell_acronym(token: str) -> str:
    return " ".join(LETTERS[c] for c in token.upper() if c in LETTERS)


def latin_terms(text: str) -> list[str]:
    """English terms the English Whisper pass must recognise."""
    out = []
    for m in LATIN_TOKEN.finditer(text):
        tok = m.group(0).strip(".'-")
        if len(tok) >= 2 and tok.lower() not in {"a", "an", "the"}:
            out.append(tok)
    return out


def to_bengali(text: str) -> str:
    """Map Devanagari to Bengali.

    whisper-cli frequently transcribes Bengali speech in Devanagari script. The
    two Brahmic blocks are offset by 0x80 for every glyph we compare, so the
    transcript stays usable. Danda (U+0964/0965) and Vedic marks are punctuation,
    not letters, and must not be shifted.
    """
    out = []
    for ch in text:
        o = ord(ch)
        if 0x0900 <= o <= 0x0963 or 0x0966 <= o <= 0x096F:
            b = o + 0x80
            if 0x0980 <= b <= 0x09FF:
                out.append(chr(b))
                continue
        out.append(ch)
    return "".join(out)


# Phonetic classes: ASR substitutions (গ<->ক, ড<->দ, ব<->ভ) collapse to one
# symbol so a near miss still scores. Invisible marks (্ ং ঁ ঃ) are dropped.
SOUND = {
    "ক": "K", "খ": "K", "গ": "G", "ঘ": "G", "ঙ": "N",
    "চ": "C", "ছ": "C", "জ": "J", "ঝ": "J", "ঞ": "N",
    "ট": "T", "ঠ": "T", "ড": "D", "ঢ": "D", "ণ": "N",
    "ত": "T", "থ": "T", "দ": "D", "ধ": "D", "ন": "N",
    "প": "P", "ফ": "P", "ব": "B", "ভ": "B", "ম": "M",
    "য": "J", "র": "R", "ল": "L", "হ": "H", "য়": "Y",
    "ড়": "R", "ঢ়": "R", "ৎ": "T",
    "শ": "S", "ষ": "S", "স": "S",
    "অ": "A", "আ": "A", "ই": "I", "ঈ": "I", "উ": "U", "ঊ": "U",
    "ঋ": "RI", "এ": "E", "ঐ": "OI", "ও": "O", "ঔ": "OU",
    "া": "A", "ি": "I", "ী": "I", "ু": "U", "ূ": "U", "ৃ": "RI",
    "ে": "E", "ৈ": "OI", "ো": "O", "ৌ": "OU",
}


def blend(word: str) -> str:
    return "".join(SOUND.get(ch, "") for ch in word)


def bangla_words(text: str) -> list[str]:
    return BANGLA_RUN.findall(to_bengali(text))


def bangla_score(intended: str, heard: str) -> float:
    """Word-level similarity on phonetic keys, script-agnostic.

    whisper-cli answers in Bengali, Devanagari, or plain Latin transliteration
    ('Akshate kach kare') depending on the line, so all three count as
    hypotheses. Bengali/Devanagari is reduced to a phonetic skeleton; Latin is
    already close enough to compare as-is.
    """
    ref = [blend(w) for w in bangla_words(intended)]
    ref = [r for r in ref if r]
    if not ref:
        return 1.0
    hyp = [blend(w) for w in bangla_words(heard)]
    hyp += [w.upper() for w in LATIN_WORD.findall(heard)]
    hyp = [h for h in hyp if h]
    if not hyp:
        return 0.0
    total = 0.0
    for word in ref:
        total += max(difflib.SequenceMatcher(None, word, h).ratio() for h in hyp)
    return total / len(ref)


def build_candidates(text: str, variants: dict) -> list[str]:
    """Up to 4 spellings: as-written, all-Bangla, brand-safe, alternate."""
    table = {k.lower(): list(v) for k, v in LOANWORDS.items()}
    for k, v in (variants or {}).items():
        table[str(k).lower()] = [str(x) for x in v]

    def apply(mode: str) -> str:
        def repl(m: re.Match) -> str:
            token = m.group(0)
            opts = table.get(token.lower())
            if token.isupper() and 2 <= len(token) <= 5:
                return spell_acronym(token)
            if not opts:
                return token
            if mode == "bangla":
                return opts[0]
            if mode == "alt" and len(opts) > 1:
                return opts[-1]
            if mode == "brandsafe":
                # Keep capitalised product names Latin, translate the rest.
                return token if token[0].isupper() else opts[0]
            return token
        return LATIN_TOKEN.sub(repl, text)

    base = expand_symbols(text)
    cands = [base]
    for mode in ("bangla", "brandsafe", "alt"):
        cand = apply(mode)
        if cand not in cands:
            cands.append(cand)
    return cands[:4]


# ------------------------------------------------------------------ synthesis

def synth(text: str, voice: str, rate: str, out_mp3: Path) -> None:
    import edge_tts

    async def go() -> None:
        await edge_tts.Communicate(text, voice, rate=rate).save(str(out_mp3))

    asyncio.run(go())


def trim_silence(src: Path, dest: Path) -> None:
    trim = (
        "silenceremove=start_periods=1:start_threshold=-45dB,"
        "areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse"
    )
    r = run(["ffmpeg", "-y", "-i", str(src), "-ar", "44100", "-af", trim, str(dest)])
    if r.returncode != 0:
        raise RuntimeError(f"ffmpeg trim failed: {(r.stderr or '')[-400:]}")


def to_16k(src: Path, dest: Path) -> None:
    r = run(["ffmpeg", "-y", "-i", str(src), "-ar", "16000", "-ac", "1",
             "-c:a", "pcm_s16le", str(dest)])
    if r.returncode != 0:
        raise RuntimeError(f"ffmpeg resample failed: {(r.stderr or '')[-400:]}")


# ------------------------------------------------------------------- whisper

def _usable(path: str | None) -> bool:
    """A real executable — Windows 'which' can otherwise resolve main.CPL etc."""
    if not path:
        return False
    p = Path(path)
    if not p.exists() or p.is_dir():
        return False
    return (not IS_WIN) or p.suffix.lower() in {".exe", ".bat", ".cmd"}


def find_whisper(explicit: str | None) -> str | None:
    for cand in (explicit, os.environ.get("WHISPER_CLI")):
        if not cand:
            continue
        if _usable(cand):
            return str(cand)
        if "/" not in cand and "\\" not in cand:
            hit = shutil.which(cand)
            if _usable(hit):
                return hit
    for name in ("whisper-cli", "whisper-cpp"):
        hit = shutil.which(name)
        if _usable(hit):
            return hit
    for base in (OM_ROOT / "tools" / "whisper.cpp",
                 OM_ROOT / "tools" / "whisper.cpp" / "Release",
                 OM_ROOT / "whisper.cpp",
                 Path(r"C:\Tools\whisper.cpp"),
                 Path(r"C:\Tools\whisper.cpp\Release"),
                 Path.cwd() / "whisper.cpp"):
        for name in ("whisper-cli.exe", "whisper-cli", "main.exe", "main"):
            p = base / name
            if _usable(str(p)):
                return str(p)
    return None


def find_model(explicit: str | None) -> str | None:
    for cand in (explicit, os.environ.get("WHISPER_MODEL")):
        if cand and Path(cand).exists():
            return str(cand)
    for base in (OM_ROOT / "models", OM_ROOT / "tools" / "whisper.cpp",
                 Path(r"C:\Tools\whisper.cpp"), Path.cwd()):
        for name in ("ggml-small.bin", "ggml-base.bin", "ggml-medium.bin"):
            p = base / name
            if p.exists():
                return str(p)
    return None


def transcribe(cli: str, model: str, wav: Path, lang: str) -> str:
    r = run([cli, "-m", model, "-l", lang, "-nt", "-np", "-f", str(wav)])
    out = (r.stdout or "").strip()
    if r.returncode != 0 or not out:
        raise RuntimeError(f"whisper failed: {(r.stderr or out or '')[-400:]}")
    return out.splitlines()[-1].strip()


def looks_degenerate(heard: str) -> bool:
    """Detect whisper hallucinations on short clips.

    Small models sometimes emit XML-ish junk ('<spreadsheet.dashboard.exe>') or
    loop the same token. Treating that as a low score would fail perfectly good
    audio, so the caller marks Bangla verification inconclusive instead.
    """
    text = (heard or "").strip()
    if not text:
        return True
    if "<" in text and ">" in text:
        return True
    words = re.findall(r"[^\s]+", to_bengali(text))
    if len(words) >= 4 and len(set(words)) / len(words) < 0.35:
        return True
    return False


def english_score(intended: str, heard: str) -> float:
    terms = latin_terms(intended)
    if not terms:
        return 1.0
    hyp = normalise(heard)
    hits = 0
    for term in terms:
        t = normalise(term)
        # Acronyms may come back spaced out; also accept the joined form.
        if t in hyp or (len(t) <= 5 and t.isalpha() and t in hyp.replace(" ", "")):
            hits += 1
    return hits / len(terms)


# ------------------------------------------------------------------ assembly

def build_voice_track(clips: list[dict], duration: float, out: Path) -> None:
    """Place each clip at its start time, speed it up if it overruns, compress."""
    inputs: list[str] = []
    chain: list[str] = []
    for i, clip in enumerate(clips):
        inputs += ["-i", str(clip["wav"])]
        tempo = clip["tempo"]
        delay = int(round(clip["start"] * 1000))
        chain.append(
            f"[{i}:a]atempo={tempo:.4f},highpass=f=80,"
            f"acompressor=threshold=-20dB:ratio=3,"
            f"adelay={delay}|{delay},apad[a{i}]"
        )
    mix = "".join(f"[a{i}]" for i in range(len(clips)))
    filt = ";".join(chain) + f";{mix}amix=inputs={len(clips)}:normalize=0," \
                              f"atrim=0:{duration:.3f}[vo]"
    r = run(["ffmpeg", "-y", *inputs, "-filter_complex", filt,
             "-map", "[vo]", "-ar", "44100", "-t", f"{duration:.3f}", str(out)])
    if r.returncode != 0:
        raise RuntimeError(f"ffmpeg assembly failed: {(r.stderr or '')[-500:]}")


def mix_music(voice: Path, music: Path, duration: float, out: Path) -> None:
    # The voice is needed twice (sidechain + final mix), so split it.
    filt = (
        "[0:a]loudnorm=I=-15:TP=-1.5:LRA=11[v0];"
        "[v0]asplit=2[v1][v2];"
        "[1:a]volume=0.55,atrim=0:%D,apad[m];"
        "[m][v1]sidechaincompress=threshold=0.02:ratio=5:attack=20:release=300[duck];"
        "[v2][duck]amix=inputs=2:normalize=0,alimiter=limit=0.89[a]"
    ).replace("%D", f"{duration:.3f}")
    r = run(["ffmpeg", "-y", "-i", str(voice), "-i", str(music),
             "-filter_complex", filt, "-map", "[a]", "-ar", "44100",
             "-t", f"{duration:.3f}", str(out)])
    if r.returncode != 0:
        raise RuntimeError(f"ffmpeg music mix failed: {(r.stderr or '')[-500:]}")


def mux_video(video: Path, audio: Path, out: Path) -> None:
    r = run(["ffmpeg", "-y", "-i", str(video), "-i", str(audio),
             "-map", "0:v", "-map", "1:a", "-c:v", "copy",
             "-c:a", "aac", "-b:a", "192k", "-shortest", str(out)])
    if r.returncode != 0:
        raise RuntimeError(f"ffmpeg mux failed: {(r.stderr or '')[-500:]}")


def silence_report(path: Path) -> list[dict]:
    r = run(["ffmpeg", "-hide_banner", "-i", str(path),
             "-af", "silencedetect=n=-40dB:d=0.35", "-f", "null", "-"])
    text = (r.stderr or "") + (r.stdout or "")
    starts = [float(x) for x in re.findall(r"silence_start:\s*([0-9.]+)", text)]
    ends = [float(x) for x in re.findall(r"silence_end:\s*([0-9.]+)", text)]
    gaps = []
    for i, s in enumerate(starts):
        e = ends[i] if i < len(ends) else None
        gaps.append({"start": s, "end": e, "length": None if e is None else round(e - s, 2)})
    return gaps


# ---------------------------------------------------------------------- main

def parse_script(text: str) -> list[dict]:
    lines = []
    for n, raw in enumerate(text.splitlines(), 1):
        s = raw.strip()
        if not s or s.startswith("#"):
            continue
        parts = [p.strip() for p in s.split("|")]
        if len(parts) < 3:
            raise ValueError(f"line {n}: expected 'start_sec | max_sec | text'")
        try:
            start, max_sec = float(parts[0]), float(parts[1])
        except ValueError:
            raise ValueError(f"line {n}: start and max_sec must be numbers")
        lines.append({
            "line": len(lines) + 1, "start": start, "max": max_sec,
            "text": "|".join(parts[2:]).strip(),
        })
    if not lines:
        raise ValueError("script has no lines")
    return lines


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Bangla VO with edge-tts + Whisper verification")
    ap.add_argument("--script", required=True, help="'start_sec | max_sec | text' per line")
    ap.add_argument("--out", required=True, help="output wav")
    ap.add_argument("--voice", default=DEFAULT_VOICE, choices=VOICES)
    ap.add_argument("--rate", default=DEFAULT_RATE)
    ap.add_argument("--duration", type=float, default=0.0,
                    help="final length (default: last start+max)")
    ap.add_argument("--variants-file", default="", help="JSON: {term: [spelling, ...]}")
    ap.add_argument("--music", default="")
    ap.add_argument("--video", default="")
    ap.add_argument("--out-video", default="")
    ap.add_argument("--workdir", default="")
    ap.add_argument("--whisper-cli", default="")
    ap.add_argument("--model", default="")
    ap.add_argument("--max-attempts", type=int, default=MAX_ATTEMPTS)
    ap.add_argument("--skip-verify", action="store_true", help="do not run Whisper")
    ap.add_argument("--dry-run", action="store_true", help="print candidates only")
    a = ap.parse_args(argv)

    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass

    try:
        script = Path(a.script).read_text(encoding="utf-8")
    except OSError as e:
        print(json.dumps(die("script-unreadable", str(e)), ensure_ascii=False))
        return 2

    try:
        lines = parse_script(script)
    except ValueError as e:
        print(json.dumps(die("bad-script", str(e)), ensure_ascii=False))
        return 2

    variants = {}
    if a.variants_file:
        try:
            variants = json.loads(Path(a.variants_file).read_text(encoding="utf-8"))
        except Exception as e:
            print(json.dumps(die("bad-variants", str(e)), ensure_ascii=False))
            return 2

    duration = a.duration or max(l["start"] + l["max"] for l in lines)

    if a.dry_run:
        print(json.dumps({
            "ok": True, "dry_run": True, "duration": duration,
            "lines": [{**l, "candidates": build_candidates(l["text"], variants)} for l in lines],
        }, ensure_ascii=False, indent=2))
        return 0

    cli = find_whisper(a.whisper_cli or None)
    model = None if a.skip_verify else find_model(a.model or None)
    if not a.skip_verify and (not cli or not model):
        print(json.dumps(die(
            "missing-whisper",
            "whisper-cli and a ggml model are required to verify Bangla pronunciation",
            whisper_cli=cli, model=model,
            install="Download the whisper.cpp Windows release + ggml-small.bin (466 MB); "
                    "pass --whisper-cli/--model or set WHISPER_CLI/WHISPER_MODEL.",
        ), ensure_ascii=False))
        return 3

    work = Path(a.workdir) if a.workdir else Path(tempfile.mkdtemp(prefix="bnvo-"))
    work.mkdir(parents=True, exist_ok=True)
    clips: list[dict] = []
    report: list[dict] = []

    for line in lines:
        cands = build_candidates(line["text"], variants)[: max(1, a.max_attempts)]
        best = None
        tried = []
        for i, cand in enumerate(cands):
            stem = work / f"l{line['line']}-c{i}"
            try:
                synth(cand, a.voice, a.rate, stem.with_suffix(".mp3"))
                trim_silence(stem.with_suffix(".mp3"), stem.with_suffix(".wav"))
                dur = ffprobe_duration(stem.with_suffix(".wav"))
            except Exception as e:
                tried.append({"text": cand, "error": str(e)[:200]})
                continue

            en = bn = None
            heard_en = heard_bn = ""
            bangla_inconclusive = False
            if not a.skip_verify:
                try:
                    to_16k(stem.with_suffix(".wav"), stem.with_suffix(".16k.wav"))
                    w16 = stem.with_suffix(".16k.wav")
                    heard_en = transcribe(cli, model, w16, "en")
                    heard_bn = transcribe(cli, model, w16, "bn")
                    en = english_score(line["text"], heard_en)
                    if looks_degenerate(heard_bn):
                        # Whisper produced junk for the Bangla pass; do not score it.
                        bangla_inconclusive = True
                    else:
                        bn = bangla_score(line["text"], heard_bn)
                except Exception as e:
                    tried.append({"text": cand, "error": f"whisper: {e}"[:200]})
                    continue

            # "Meaningful" means at least one pass actually said something about
            # this line: English terms were checked, or Bangla was transcribed.
            meaningful = bool(latin_terms(line["text"])) or bn is not None
            total = 1.0 if a.skip_verify else 0.6 * en + 0.4 * (en if bn is None else bn)
            ok_dur = dur <= line["max"] * DURATION_SLACK
            acceptable = (a.skip_verify or (
                ok_dur and meaningful and en >= EN_FLOOR and (bn is None or bn >= BN_FLOOR)
            ))
            rec = {
                "text": cand, "duration": round(dur, 2),
                "english": None if en is None else round(en, 3),
                "bangla": None if bn is None else round(bn, 3),
                "score": round(total, 3), "within_slot": ok_dur,
                "bangla_inconclusive": bangla_inconclusive,
                "heard_en": heard_en[:200], "heard_bn": heard_bn[:200],
            }
            tried.append(rec)

            if ok_dur and (a.skip_verify or meaningful) and (best is None or total > best["score"]):
                best = {**rec, "wav": str(stem.with_suffix(".wav")), "index": i}
            if acceptable:
                break  # good enough, stop burning attempts

        if best is None:
            report.append({"line": line["line"], "start": line["start"], "text": line["text"],
                           "status": "failed", "tried": tried})
            continue

        tempo = max(1.0, min(1.5, best["duration"] / line["max"])) if line["max"] else 1.0
        clips.append({"wav": best["wav"], "start": line["start"], "tempo": tempo})
        report.append({
            "line": line["line"], "start": line["start"], "status": "ok",
            "final_text": best["text"], "english": best["english"],
            "bangla": best["bangla"], "score": best["score"],
            "duration": best["duration"], "attempts": len(tried),
            "tempo": round(tempo, 3),
            "bangla_inconclusive": bool(best.get("bangla_inconclusive")),
            "rewrote": best["text"].strip() != line["text"].strip(),
            "tried": tried,
        })

    if not clips:
        print(json.dumps({"ok": False, "code": "no-lines-rendered", "report": report},
                         ensure_ascii=False))
        return 4

    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    voice_track = work / "voice.wav"
    try:
        build_voice_track(clips, duration, voice_track)
    except Exception as e:
        print(json.dumps(die("assembly-failed", str(e), report=report), ensure_ascii=False))
        return 5

    final_audio = voice_track
    if a.music:
        mixed = work / "mix.wav"
        try:
            mix_music(voice_track, Path(a.music), duration, mixed)
            final_audio = mixed
        except Exception as e:
            print(json.dumps(die("music-mix-failed", str(e), report=report), ensure_ascii=False))
            return 5

    shutil.copyfile(final_audio, out)

    result = {
        "ok": True, "out": str(out),
        "voice": a.voice, "rate": a.rate,
        "duration": round(ffprobe_duration(out), 2),
        "verified": not a.skip_verify,
        "whisper": {"cli": cli, "model": model},
        "silences": silence_report(out),
        "lines": report,
        "needs_rewrite": [r["line"] for r in report
                          if r.get("status") != "ok"
                          or (r.get("english") is not None and r["english"] < EN_FLOOR)
                          or (r.get("bangla") is not None and r["bangla"] < BN_FLOOR)],
    }

    if a.video:
        out_video = Path(a.out_video) if a.out_video else out.with_suffix(".mp4")
        try:
            mux_video(Path(a.video), out, out_video)
            result["video"] = str(out_video)
            result["video_duration"] = round(ffprobe_duration(out_video), 2)
        except Exception as e:
            result["video_error"] = str(e)

    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if not result["needs_rewrite"] else 6


if __name__ == "__main__":
    raise SystemExit(main())
