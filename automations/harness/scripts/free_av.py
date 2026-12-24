#!/usr/bin/env python3
"""free_av.py — FREE, no-API-key VoiceOver + BGM + mix helper for video runs.

Uses:
  * VoiceOver  -> Microsoft Edge neural TTS via `edge-tts` (free, no key, 300+ voices).
  * BGM        -> OpenMontage tools/audio/pixabay_music.py (real royalty-free tracks,
                  Pixabay Content License, free for commercial use, no attribution).
  * Mix        -> ffmpeg: music ducked under the VO (sidechain) + loudness normalised.

Run it with the OpenMontage venv (it has edge-tts + OpenMontage deps):
  C:\\Users\\user\\OpenMontage\\.venv\\Scripts\\python.exe free_av.py <cmd> ...

Commands:
  voice --out vo.wav [--text "..." | --text-file file.txt]
        [--voice en-US-AndrewMultilingualNeural] [--rate +0%] [--pitch +0Hz]
  bgm   --out bgm.wav --duration 20 [--query "calm modern corporate technology"]
        [--min 30] [--max 600] [--pick best|random] [--seed 7]
  mix   --vo vo.wav --music bgm.wav --out final.wav --duration 20 [--music-db -18]
  all   --text-file script.txt --out-dir DIR --duration 20
        [--query "..."] [--voice ...] [--seed N]

Everything is printed as one JSON object.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import random
import re
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

OM_ROOT = Path(os.environ.get("OPENMONTAGE_ROOT", r"C:\Users\user\OpenMontage"))
DEFAULT_VOICE_M = "en-US-AndrewMultilingualNeural"
DEFAULT_VOICE_F = "en-US-AvaMultilingualNeural"

# ElevenLabs voices reachable on this (free-tier) key. IDs taken from /v1/voices.
ELEVEN_VOICES = {
    "roger": "CwhRBWXzGAHq8TQ4Fs17", "sarah": "EXAVITQu4vr4xnSDxMaL",
    "laura": "FGY2WhTYpPnrIDTdsKH5", "charlie": "IKne3meq5aSn9XLyUdCD",
    "george": "JBFqnCBsd6RMkjVDRZzb", "callum": "N2lVS1w4EtoT3dr4eOWO",
    "river": "SAz9YHcvj6GT2YYXdXww", "harry": "SOYHLrjzK2X1ezoPC6cr",
    "liam": "TX3LPaxmHKxFdv7VOQHJ", "alice": "Xb7hH8MSUJpSbSDYk0k2",
    "matilda": "XrExE9yKIg1WjnnlVkGX", "will": "bIHbv24MWmeRgasZH58o",
    "jessica": "cgSgspJ2msm6clMCkdW9", "eric": "cjVigY5qzO86Huf0OWal",
    "bella": "hpp4J3VqNfWAUOO0d1Us", "chris": "iP95p4xoKVk53GoZ742B",
    "brian": "nPczCjzI2devNBz1zQrb", "daniel": "onwK4e9ZLuTAKqWW03F9",
    "lily": "pFZP5JQG7iQjIQuC4Bku", "adam": "pNInz6obpgDQGcFmaJgB",
    "bill": "pqHfZKP75CvOlQylNhV4", "viki": "owHnXhz2H7U5Cv31srDU",
    "meghna": "kJ2WQD6wsranjb1Xm9w6",
    # extras that also answer on this key
    "antoni": "ErXwobaYiN019PkySvjV", "arnold": "VR6AewLTigWG4xSOukaG",
}
DEFAULT_ELEVEN_VOICE = "george"          # warm British male, good for corporate
DEFAULT_ELEVEN_FEMALE = "matilda"


def _load_dotenv():
    """Load OM_ROOT/.env into os.environ (without overwriting real env vars)."""
    p = OM_ROOT / ".env"
    if not p.is_file():
        return
    for line in p.read_text(encoding="utf-8", errors="replace").splitlines():
        m = re.match(r"^\s*([A-Z0-9_]+)\s*=\s*(.*)$", line)
        if m and m.group(2).strip():
            os.environ.setdefault(m.group(1), m.group(2).strip().strip('"').strip("'"))


def _run(cmd: list[str]) -> tuple[int, str]:
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=1800)
    return p.returncode, (p.stdout or "") + (p.stderr or "")


def _ffmpeg() -> str:
    return os.environ.get("FFMPEG_BIN", "ffmpeg")


def _dur(path: Path) -> float:
    p = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "default=noprint_wrappers=1:nokey=1", str(path)],
        capture_output=True, text=True, timeout=60)
    try:
        return round(float(p.stdout.strip()), 3)
    except Exception:
        return 0.0


# ---------------------------------------------------------------- voice ----
def _eleven_tts(text: str, voice: str, out_path: Path, model: str, stability: float,
                similarity: float, style: float, speed: float, key: str) -> tuple[bool, str]:
    """POST to ElevenLabs TTS. Returns (ok, error)."""
    vid = ELEVEN_VOICES.get(voice.lower(), voice)
    payload = {
        "text": text,
        "model_id": model,
        "voice_settings": {"stability": stability, "similarity_boost": similarity,
                           "style": style, "use_speaker_boost": True},
    }
    if speed and abs(speed - 1.0) > 0.01:
        payload["voice_settings"]["speed"] = speed
    req = urllib.request.Request(
        f"https://api.elevenlabs.io/v1/text-to-speech/{vid}",
        data=json.dumps(payload).encode("utf-8"),
        headers={"xi-api-key": key, "Content-Type": "application/json", "Accept": "audio/mpeg"},
        method="POST")
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            out_path.write_bytes(r.read())
        return True, ""
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read().decode("utf-8", "replace")).get("detail", {}).get("message", "")
        except Exception:
            msg = f"HTTP {e.code}"
        return False, f"ElevenLabs {e.code}: {msg}"
    except Exception as e:
        return False, f"ElevenLabs: {type(e).__name__}: {e}"


def cmd_voice(a) -> dict:
    _load_dotenv()
    text = a.text
    if a.text_file:
        text = Path(a.text_file).read_text(encoding="utf-8")
    text = (text or "").strip()
    if not text:
        return {"ok": False, "error": "voice needs --text or --text-file"}

    out = Path(a.out).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.mkstemp(suffix=".mp3")[1])
    engine = (getattr(a, "engine", None) or "auto").lower()
    key = os.environ.get("ELEVENLABS_API_KEY", "")
    voice = a.voice or DEFAULT_ELEVEN_VOICE
    is_eleven_voice = voice.lower() in ELEVEN_VOICES or (len(voice) >= 15 and "-" not in voice and " " not in voice)
    use_eleven = (engine == "elevenlabs") or (engine == "auto" and key and is_eleven_voice)

    info = {}
    used = None
    if use_eleven and key:
        ok, err = _eleven_tts(text, voice, tmp, getattr(a, "model", None) or "eleven_multilingual_v2",
                              float(getattr(a, "stability", 0.5) or 0.5),
                              float(getattr(a, "similarity", 0.75) or 0.75),
                              float(getattr(a, "style", 0.0) or 0.0),
                              float(getattr(a, "speed", 1.0) or 1.0), key)
        if ok:
            used = "elevenlabs"
            info = {"provider": "elevenlabs", "voice": voice,
                    "model": getattr(a, "model", None) or "eleven_multilingual_v2", "free": False}
        else:
            info["elevenlabs_error"] = err  # fall through to edge-tts

    if used is None:
        import edge_tts  # noqa
        edge_voice = voice if "-" in voice and voice[:2].isalpha() and "-" in voice[:6] else DEFAULT_VOICE_M
        rate = a.rate if a.rate is not None else "+0%"
        pitch = a.pitch if a.pitch is not None else "+0Hz"
        try:
            async def go():
                await edge_tts.Communicate(text, edge_voice, rate=rate, pitch=pitch).save(str(tmp))
            asyncio.run(go())
        except Exception as e:
            return {"ok": False, "error": f"edge-tts failed: {e}", **info}
        used = "edge-tts"
        info.update({"provider": "edge-tts", "voice": edge_voice, "rate": rate, "free": True})

    af = "highpass=f=70,loudnorm=I=-16:TP=-1.5:LRA=11"
    rc, log = _run([_ffmpeg(), "-y", "-i", str(tmp), "-af", af, "-ar", "48000", "-ac", "1", str(out)])
    try:
        tmp.unlink()
    except OSError:
        pass
    if rc != 0 or not out.exists():
        return {"ok": False, "error": "ffmpeg VO normalise failed", "log": log[-400:], **info}
    return {"ok": True, "out": str(out), "engine": used, "duration_seconds": _dur(out), **info}


# ------------------------------------------------------------------ sfx ----
def cmd_sfx(a) -> dict:
    """Hook / transition sound effect via ElevenLabs sound-generation (free-tier OK)."""
    _load_dotenv()
    key = os.environ.get("ELEVENLABS_API_KEY", "")
    if not key:
        return {"ok": False, "error": "no ELEVENLABS_API_KEY"}
    out = Path(a.out).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    raw = Path(tempfile.mkstemp(suffix=".mp3")[1])
    payload = {"text": a.text, "duration_seconds": float(a.duration)}
    if a.prompt_influence is not None:
        payload["prompt_influence"] = float(a.prompt_influence)
    req = urllib.request.Request(
        "https://api.elevenlabs.io/v1/sound-generation",
        data=json.dumps(payload).encode("utf-8"),
        headers={"xi-api-key": key, "Content-Type": "application/json", "Accept": "audio/mpeg"},
        method="POST")
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            raw.write_bytes(r.read())
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read().decode("utf-8", "replace")).get("detail", {}).get("message", "")
        except Exception:
            msg = f"HTTP {e.code}"
        return {"ok": False, "error": f"SFX {e.code}: {msg}"}
    except Exception as e:
        return {"ok": False, "error": f"SFX: {type(e).__name__}: {e}"}

    # normalise the hook, keep it punchy
    af = "highpass=f=30,loudnorm=I=-14:TP=-1.0:LRA=9"
    rc, log = _run([_ffmpeg(), "-y", "-i", str(raw), "-af", af, "-ar", "48000", "-ac", "2", str(out)])
    try:
        raw.unlink()
    except OSError:
        pass
    if rc != 0 or not out.exists():
        return {"ok": False, "error": "ffmpeg SFX normalise failed", "log": log[-300:]}
    return {"ok": True, "out": str(out), "text": a.text, "duration_seconds": _dur(out),
            "engine": "elevenlabs-sfx", **({"free": False})}


# ------------------------------------------------------------------ bgm ----
def _lib_dir(arg=None) -> Path:
    if arg:
        return Path(arg)
    env = os.environ.get("MUSIC_LIBRARY_DIR")
    if env:
        return Path(env)
    return OM_ROOT / "music_library"


def _openverse_cc0(query: str, duration: float, out: Path) -> dict | None:
    """Live fallback: search Openverse for a CC0 track and download it."""
    try:
        url = "https://api.openverse.org/v1/audio/?" + urllib.parse.urlencode(
            {"q": query, "license": "cc0", "page_size": 15})
        req = urllib.request.Request(url, headers={"User-Agent": "marketing-os/free_av"})
        with urllib.request.urlopen(req, timeout=30) as r:
            data = json.loads(r.read().decode("utf-8", "replace"))
    except Exception:
        return None
    for it in data.get("results", []):
        u = it.get("url")
        if not u:
            continue
        ext = ".ogg" if u.lower().endswith(".ogg") else ".mp3"
        tmp = out.with_suffix(ext)
        try:
            rq = urllib.request.Request(u, headers={"User-Agent": "marketing-os/free_av"})
            with urllib.request.urlopen(rq, timeout=90) as r, open(tmp, "wb") as f:
                f.write(r.read())
        except Exception:
            continue
        if _dur(tmp) >= 5:
            return {"src": str(tmp), "title": it.get("title"),
                    "artist": it.get("creator"), "license": "CC0 (no attribution)",
                    "source": "Openverse/Freesound"}
    return None


def cmd_bgm(a) -> dict:
    out = Path(a.out).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    dur = float(a.duration)
    query = a.query or "calm modern corporate technology"
    src = None
    meta = {}

    # 1) Local, licence-clean library (reliable, varied, no network) ----------
    lib = _lib_dir(getattr(a, "library", None))
    tracks = []
    man = lib / "manifest.json"
    if man.is_file():
        try:
            tracks = json.loads(man.read_text(encoding="utf-8"))
        except Exception:
            tracks = []
    if not tracks and lib.is_dir():
        tracks = [{"file": p.name, "tags": ["neutral"]}
                  for p in lib.iterdir()
                  if p.suffix.lower() in {".mp3", ".wav", ".ogg", ".m4a", ".flac"}]
    if tracks:
        words = set(re.findall(r"[a-z]+", query.lower()))
        scored = []
        for t in tracks:
            tagtxt = " ".join(t.get("tags", [])).lower()
            scored.append((sum(1 for w in words if w in tagtxt), t))
        top = max(s for s, _ in scored) if scored else 0
        pool = [t for s, t in scored if s == top] or [t for _, t in scored]
        track = random.Random(a.seed).choice(pool)
        cand = lib / track["file"]
        if cand.is_file():
            src = str(cand)
            meta = {"title": track.get("file"), "artist": "",
                    "license": track.get("license", "CC0 (no attribution)"),
                    "source": "local music_library", "tags": track.get("tags", [])}

    # 2) Live Openverse CC0 fallback -----------------------------------------
    if not src:
        ov = _openverse_cc0(query, dur, out)
        if ov:
            src = ov.pop("src")
            meta = ov

    # 3) Pixabay fallback (EXPERIMENTAL, may be rate-limited/403) --------------
    if not src:
        try:
            if str(OM_ROOT) not in sys.path:
                sys.path.insert(0, str(OM_ROOT))
            from tools.audio.pixabay_music import PixabayMusic
            tool = PixabayMusic()
            inputs = {"query": query, "min_duration": a.min, "max_duration": a.max,
                      "output_path": tempfile.mkstemp(suffix=".mp3")[1]}
            tracks2 = tool._search(inputs)
            if tracks2:
                rng = random.Random(a.seed)
                top = sorted(tracks2, key=lambda t: (t.get("rating") or 0,
                                                     t.get("download_count") or 0),
                             reverse=True)[:8]
                track2 = rng.choice(top or tracks2)
                dl = tool._download(track2, inputs)
                src = str(dl)
                meta = {"title": track2.get("title"), "artist": track2.get("artist"),
                        "license": "Pixabay Content License", "source": "Pixabay Music"}
        except Exception as e:
            meta.setdefault("pixabay_error", str(e)[:160])

    if not src:
        return {"ok": False, "error": "no BGM source available (library empty, Openverse + Pixabay failed)",
                "query": query}

    # loop/trim to the video length, fade, normalise
    fade_out_at = max(0.0, dur - 0.7)
    af = (f"loudnorm=I=-20:TP=-1.5:LRA=11,"
          f"afade=t=in:st=0:d=0.5,afade=t=out:st={fade_out_at:.2f}:d=0.7")
    rc, log = _run([_ffmpeg(), "-y", "-stream_loop", "-1", "-i", str(src),
                    "-t", f"{dur:.3f}", "-af", af, "-ar", "48000", "-ac", "2", str(out)])
    if rc != 0 or not out.exists():
        return {"ok": False, "error": "ffmpeg BGM prepare failed", "log": log[-400:]}
    return {"ok": True, "out": str(out), "duration_seconds": _dur(out),
            "query": query, "free": True, **meta}


# ------------------------------------------------------------------ mix ----
def cmd_mix(a) -> dict:
    out = Path(a.out).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    dur = float(a.duration)
    vo_delay_ms = int(float(getattr(a, "vo_delay", 0.0) or 0.0) * 1000)

    inputs = ["-i", str(Path(a.vo).resolve()), "-i", str(Path(a.music).resolve())]
    parts = [
        # VO: pushed past the hook, padded with silence to the full length, ducked source split out
        f"[0:a]adelay={vo_delay_ms}|{vo_delay_ms},apad=whole_dur={dur:.3f},"
        f"atrim=0:{dur:.3f},asplit=2[vo][sc]",
        f"[1:a]volume={a.music_db}dB,atrim=0:{dur:.3f}[bg]",
        # music ducks hard under the VO, then rides back up for the logo/outro
        "[bg][sc]sidechaincompress=threshold=0.06:ratio=12:attack=6:release=300[duck]",
    ]
    mix_in, n = "[vo][duck]", 2
    hook = getattr(a, "hook", None)
    if hook and Path(hook).is_file():
        inputs += ["-i", str(Path(hook).resolve())]
        parts.append(f"[2:a]volume={float(getattr(a, 'hook_db', 0.0) or 0.0)}dB,"
                     f"apad=whole_dur={dur:.3f},atrim=0:{dur:.3f}[hk]")
        mix_in, n = "[vo][duck][hk]", 3
    parts.append(f"{mix_in}amix=inputs={n}:duration=first:normalize=0,"
                 f"loudnorm=I=-14:TP=-1.5:LRA=11,alimiter=limit=0.97[mix]")
    rc, log = _run([_ffmpeg(), "-y", *inputs, "-filter_complex", ";".join(parts),
                    "-map", "[mix]", "-ar", "48000", "-ac", "2", str(out)])
    if rc != 0 or not out.exists():
        return {"ok": False, "error": "ffmpeg mix failed", "log": log[-500:]}
    return {"ok": True, "out": str(out), "duration_seconds": _dur(out),
            "music_db": a.music_db, "vo_delay": round(vo_delay_ms / 1000, 2),
            "hook": bool(hook and Path(hook).is_file())}


def cmd_full(a) -> dict:
    """One-shot: VO (ElevenLabs) + hook SFX + BGM (CC0) + mix, exactly `duration` seconds."""
    d = Path(a.out_dir).resolve()
    d.mkdir(parents=True, exist_ok=True)
    v = cmd_voice(argparse.Namespace(out=str(d / "vo.wav"), text=None, text_file=a.text_file,
                                     voice=a.voice, engine=a.engine, model=a.model,
                                     stability=0.5, similarity=0.75, style=0.0, speed=1.0,
                                     rate="+0%", pitch="+0Hz"))
    if not v.get("ok"):
        return {"ok": False, "stage": "voice", **v}
    b = cmd_bgm(argparse.Namespace(out=str(d / "bgm.wav"), duration=a.duration, query=a.query,
                                   min=30, max=600, pick="random", seed=a.seed, library=a.library))
    if not b.get("ok"):
        return {"ok": False, "stage": "bgm", "voice": v, **b}
    if getattr(a, "no_hook", False) or not (a.hook_text or "").strip():
        h = {"ok": True, "skipped": True}
        hook_path = None
    else:
        h = cmd_sfx(argparse.Namespace(out=str(d / "hook.wav"), text=a.hook_text,
                                       duration=a.hook_duration, prompt_influence=None))
        hook_path = h.get("out") if h.get("ok") else None
    m = cmd_mix(argparse.Namespace(vo=v["out"], music=b["out"], hook=hook_path, hook_db=a.hook_db,
                                   out=str(d / "audio-mix.wav"), duration=a.duration,
                                   music_db=a.music_db, vo_delay=a.vo_delay))
    if not m.get("ok"):
        return {"ok": False, "stage": "mix", "voice": v, "bgm": b, "hook": h, **m}
    return {"ok": True, "voice": v, "bgm": b, "hook": h, "mix": m}


def cmd_all(a) -> dict:
    # `all` == `full` (VO + hook + BGM + mix), kept as an alias.
    return cmd_full(a)


def main():
    ap = argparse.ArgumentParser(description="Free VO + BGM + mix (no API keys)")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("voice"); p.add_argument("--out", required=True)
    p.add_argument("--text"); p.add_argument("--text-file")
    p.add_argument("--voice", default=DEFAULT_ELEVEN_VOICE,
                   help="ElevenLabs name/id (george,adam,daniel,matilda,...) or an edge-tts voice (en-US-...)")
    p.add_argument("--engine", choices=["auto", "elevenlabs", "edge"], default="auto")
    p.add_argument("--model", default="eleven_multilingual_v2")
    p.add_argument("--stability", type=float, default=0.5)
    p.add_argument("--similarity", type=float, default=0.75)
    p.add_argument("--style", type=float, default=0.0)
    p.add_argument("--speed", type=float, default=1.0)
    p.add_argument("--rate", default="+0%"); p.add_argument("--pitch", default="+0Hz")
    p.set_defaults(fn=cmd_voice)

    p = sub.add_parser("bgm"); p.add_argument("--out", required=True)
    p.add_argument("--duration", type=float, required=True)
    p.add_argument("--query", default="calm modern corporate technology")
    p.add_argument("--min", type=float, default=30); p.add_argument("--max", type=float, default=600)
    p.add_argument("--pick", choices=["best", "random"], default="random")
    p.add_argument("--seed", type=int, default=7)
    p.add_argument("--library", help="override local music_library folder")
    p.set_defaults(fn=cmd_bgm)

    p = sub.add_parser("mix"); p.add_argument("--vo", required=True)
    p.add_argument("--music", required=True); p.add_argument("--out", required=True)
    p.add_argument("--duration", type=float, required=True)
    p.add_argument("--music-db", type=float, default=-6)
    p.add_argument("--hook", help="hook/SFX file played at the start")
    p.add_argument("--hook-db", type=float, default=0.0)
    p.add_argument("--vo-delay", type=float, default=0.0, help="seconds before the VO starts")
    p.set_defaults(fn=cmd_mix)

    p = sub.add_parser("sfx"); p.add_argument("--out", required=True)
    p.add_argument("--text", required=True)
    p.add_argument("--duration", type=float, default=1.5)
    p.add_argument("--prompt-influence", type=float, default=None)
    p.set_defaults(fn=cmd_sfx)

    def full_args(p):
        p.add_argument("--text-file", required=True)
        p.add_argument("--out-dir", required=True); p.add_argument("--duration", type=float, required=True)
        p.add_argument("--query", default="calm modern corporate technology")
        p.add_argument("--voice", default=DEFAULT_ELEVEN_VOICE)
        p.add_argument("--engine", choices=["auto", "elevenlabs", "edge"], default="auto")
        p.add_argument("--model", default="eleven_multilingual_v2")
        p.add_argument("--rate", default="+0%"); p.add_argument("--pitch", default="+0Hz")
        p.add_argument("--min", type=float, default=30); p.add_argument("--max", type=float, default=600)
        p.add_argument("--pick", choices=["best", "random"], default="random")
        p.add_argument("--seed", type=int, default=7); p.add_argument("--music-db", type=float, default=-6)
        p.add_argument("--library", help="override local music_library folder")
        p.add_argument("--vo-delay", type=float, default=0.9, help="seconds before VO starts (after the hook)")
        p.add_argument("--hook-text", default="",
                       help="DESCRIPTIVE hook SFX; leave empty (default) for NO hook — just VO + BGM")
        p.add_argument("--hook-duration", type=float, default=1.5)
        p.add_argument("--hook-db", type=float, default=0.0)
        p.add_argument("--no-hook", action="store_true", help="force no hook SFX (default is already no hook)")

    p = sub.add_parser("all"); full_args(p); p.set_defaults(fn=cmd_all)
    p = sub.add_parser("full"); full_args(p); p.set_defaults(fn=cmd_full)

    a = ap.parse_args()
    try:
        res = a.fn(a)
    except Exception as e:
        res = {"ok": False, "error": f"{type(e).__name__}: {e}"}
    print(json.dumps(res, ensure_ascii=False))


if __name__ == "__main__":
    main()
