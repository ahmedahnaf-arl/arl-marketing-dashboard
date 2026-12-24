'use strict'

// Runs scripts/fingerprint.py with the project's Python (Pillow + ffmpeg)
// and returns the parsed JSON. Fails soft: callers get { ok:false }.

const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')

function findPython(rootDir) {
  const candidates = []
  if (process.env.MARKETING_OS_PYTHON) candidates.push(process.env.MARKETING_OS_PYTHON)
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'registry.json'), 'utf8'))
    if (cfg.python) candidates.push(cfg.python)
  } catch {}
  candidates.push(
    path.join(rootDir, '.venv', 'Scripts', 'python.exe'),
    path.join(rootDir, '.venv', 'bin', 'python'),
    process.platform === 'win32' ? 'python.exe' : 'python3',
    'python',
  )
  for (const c of candidates) {
    try { if (c && fs.existsSync(c)) return c } catch {}
  }
  return process.platform === 'win32' ? 'python' : 'python3'
}

function fingerprintFile(rootDir, file, { frames = 6, timeout = 180000 } = {}) {
  return new Promise((resolve) => {
    const script = path.join(rootDir, 'scripts', 'fingerprint.py')
    if (!fs.existsSync(script)) return resolve({ ok: false, error: 'fingerprint.py missing' })
    if (!fs.existsSync(file)) return resolve({ ok: false, error: 'file not found: ' + file })
    const py = findPython(rootDir)
    const args = [script, '--file', file, '--frames', String(frames)]
    let out = ''
    let err = ''
    let done = false
    let child
    try {
      child = spawn(py, args, { windowsHide: true })
    } catch (e) {
      return resolve({ ok: false, error: 'spawn failed: ' + e.message })
    }
    const timer = setTimeout(() => {
      if (done) return
      done = true
      try { child.kill() } catch {}
      resolve({ ok: false, error: 'fingerprint timeout' })
    }, timeout)
    child.stdout.on('data', (d) => { out += d.toString() })
    child.stderr.on('data', (d) => { err += d.toString() })
    child.on('error', (e) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve({ ok: false, error: 'python error: ' + e.message })
    })
    child.on('close', () => {
      if (done) return
      done = true
      clearTimeout(timer)
      const line = out.trim().split(/\r?\n/).filter(Boolean).pop() || ''
      try { resolve(JSON.parse(line)) } catch { resolve({ ok: false, error: (err || out).trim().slice(-300) || 'no output' }) }
    })
  })
}

module.exports = { fingerprintFile, findPython }
