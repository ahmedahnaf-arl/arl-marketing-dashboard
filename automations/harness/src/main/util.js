'use strict'

const path = require('node:path')
const fs = require('node:fs')
const { spawnSync } = require('node:child_process')

const ROOT = path.join(__dirname, '..', '..')
const DATA_DIR = path.join(ROOT, 'data')
const ASSETS_DIR = path.join(ROOT, 'assets')
const WORKSPACES_DIR = path.join(ROOT, 'workspaces')
const MEMES_DIR = path.join(DATA_DIR, 'memes')

function slugify(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || Date.now().toString(36)
}

const whichCache = {}

// Windows PATH is not always trustworthy: the app may be launched from a terminal
// whose PATH predates the global npm prefix (e.g. %APPDATA%\npm), or PATH may point
// at a shim whose target was removed. So: only accept entries that still exist on
// disk, and fall back to the standard global npm / Node install locations.
const WIN_EXT_ORDER = ['.cmd', '.exe', '.bat', '']

function winFallbackDirs() {
  const dirs = []
  if (process.env.APPDATA) dirs.push(path.join(process.env.APPDATA, 'npm'))
  if (process.env.npm_config_prefix) dirs.push(process.env.npm_config_prefix)
  if (process.env.ProgramFiles) dirs.push(path.join(process.env.ProgramFiles, 'nodejs'))
  if (process.env['ProgramFiles(x86)']) dirs.push(path.join(process.env['ProgramFiles(x86)'], 'nodejs'))
  if (process.env.LOCALAPPDATA) dirs.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'nodejs'))
  return dirs
}

function findInDirs(cmd, dirs) {
  for (const dir of dirs) {
    if (!dir) continue
    for (const ext of WIN_EXT_ORDER) {
      const cand = path.join(dir, cmd + ext)
      try { if (fs.existsSync(cand)) return cand } catch {}
    }
  }
  return ''
}

function which(cmd) {
  if (cmd in whichCache) return whichCache[cmd]
  const isWin = process.platform === 'win32'
  let out = ''
  if (isWin) {
    const r = spawnSync('where.exe', [cmd], { encoding: 'utf8' })
    const lines = (r.stdout || '').trim().split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
    const existing = lines.filter((s) => { try { return fs.existsSync(s) } catch { return false } })
    out = existing.find((s) => /\.(cmd|bat|exe)$/i.test(s)) || existing[0] || ''
    if (!out) out = findInDirs(cmd, winFallbackDirs())
  } else {
    const r = spawnSync('/bin/zsh', ['-lc', 'command -v ' + cmd + ' || which ' + cmd + ' || true'], { encoding: 'utf8' })
    out = ((r.stdout || '').trim().split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0]) || ''
  }
  whichCache[cmd] = out || null
  return whichCache[cmd]
}

const IGNORED = new Set(['node_modules', '.git', '.config', '.claude', '.opencode', '.cache', '.venv', 'venv', '__pycache__', 'build', '.DS_Store'])

function walk(dir, out = [], depth = 0) {
  if (depth > 8 || !fs.existsSync(dir)) return out
  let entries = []
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const e of entries) {
    if (IGNORED.has(e.name)) continue
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out, depth + 1)
    else if (e.isFile()) out.push(p)
  }
  return out
}

function extKind(file) {
  const ext = path.extname(file).toLowerCase()
  if (['.mp4', '.webm', '.mov', '.m4v', '.mkv'].includes(ext)) return 'video'
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif'].includes(ext)) return 'image'
  if (['.md', '.txt', '.json', '.mov?.json'].includes(ext) || ext === '.md' || ext === '.txt' || ext === '.json') return 'doc'
  if (['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac'].includes(ext)) return 'audio'
  return 'other'
}

function nowIso() { return new Date().toISOString() }

function killPidSafe(pid, signal = 'SIGTERM') {
  if (!pid) return false
  try { process.kill(pid, signal); return true } catch { return false }
}

function killTree(pid, signal = 'SIGTERM') {
  if (!pid) return false
  if (process.platform === 'win32') {
    // Windows has no process groups and process.kill only hits the given pid,
    // which for shell:true spawns is just cmd.exe — the real child (claude/node)
    // would survive. taskkill /T kills the whole process tree.
    try {
      const r = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, encoding: 'utf8' })
      if (r && (r.status === 0 || /not found|no running instance/i.test(String(r.stderr || '')))) return true
    } catch {}
    return killPidSafe(pid, signal)
  }
  try {
    process.kill(-pid, signal)
    return true
  } catch {
    return killPidSafe(pid, signal)
  }
}

function isPidAlive(pid) {
  if (!pid) return false
  try { process.kill(pid, 0); return true } catch { return false }
}

function watchTree(dir, cb, intervalMs = 20000) {
  if (!fs.existsSync(dir)) {
    const w = setTimeout(() => { clearTimeout(w); watchTree(dir, cb, intervalMs) }, 1500)
    return () => clearTimeout(w)
  }
  let closed = false
  let cur = null
  let debounce = null
  const fire = () => {
    clearTimeout(debounce)
    debounce = setTimeout(() => { if (!closed) { try { cb() } catch {} } }, 600)
  }
  const rebind = () => {
    if (closed) return
    try { cur && cur.close() } catch {}
    cur = null
    try {
      cur = fs.watch(dir, { recursive: true }, () => fire())
      cur.on('error', () => setTimeout(rebind, 1500))
    } catch {
      cur = null
      const retry = setTimeout(rebind, 1500)
      retry.unref && retry.unref()
    }
  }
  rebind()
  const iv = setInterval(() => {
    if (closed) { clearInterval(iv); return }
    fire()
  }, intervalMs)
  return () => {
    closed = true
    clearInterval(iv)
    clearTimeout(debounce)
    try { cur && cur.close() } catch {}
  }
}

module.exports = { ROOT, DATA_DIR, ASSETS_DIR, WORKSPACES_DIR, MEMES_DIR, slugify, which, walk, extKind, nowIso, watchTree, killPidSafe, killTree, isPidAlive }
