'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { DATA_DIR } = require('./util')

const KB_URL = 'https://github.com/ibosbd/ibos-kb.git'
const KB_DIR = path.join(DATA_DIR, 'kb')
const KB_TMP = path.join(DATA_DIR, 'kb.tmp')
const KB_TOKEN_FILE = path.join(DATA_DIR, 'kb.token')

function kbToken() {
  const env = String(process.env.KB_GIT_TOKEN || process.env.GITHUB_TOKEN || '').trim()
  if (env) return env
  try {
    if (fs.existsSync(KB_TOKEN_FILE)) return fs.readFileSync(KB_TOKEN_FILE, 'utf8').trim()
  } catch {}
  return ''
}

function authUrl(url) {
  const token = kbToken()
  if (!token) return url
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:') return url
    u.username = 'x-access-token'
    u.password = token
    return u.toString()
  } catch {
    return url
  }
}

function hasContent(dir) {
  try { return fs.existsSync(dir) && fs.readdirSync(dir).some((n) => n !== '.git') } catch { return false }
}

function kbDir() {
  return hasContent(KB_DIR) ? KB_DIR : null
}

function kbBlock() {
  const dir = kbDir()
  if (!dir) return ''
  return `\n\n--- KNOWLEDGE BASE (local repo: ibos-kb) ---
A local knowledge base is available at: ${dir}
- Read it as authoritative reference material for the brand, products and messaging (docs, guidelines, product facts, FAQs).
- Use it ALONGSIDE the brand Asset folder. When both cover the same thing, prefer the most specific, brand-official source.
- Do NOT upload or post any KB files; they are reference material only.`
}

function runGit(args, cwd, log) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn('git', args, {
        cwd: cwd || undefined,
        windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
      })
    } catch (e) { resolve({ ok: false, error: e.message }); return }
    let err = ''
    let out = ''
    const timer = setTimeout(() => { try { child.kill() } catch {} }, 120000)
    if (timer.unref) timer.unref()
    child.stdout && child.stdout.on('data', (d) => { out += String(d) })
    child.stderr && child.stderr.on('data', (d) => { err += String(d) })
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, error: e.message }) })
    child.on('close', (code) => { clearTimeout(timer); resolve({ ok: code === 0, code, out: out.trim(), error: err.trim() }) })
  })
}

function createKb({ log = () => {} } = {}) {
  let refreshing = false

  async function refresh() {
    if (refreshing) return { ok: false, error: 'already refreshing' }
    refreshing = true
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true })
      if (fs.existsSync(path.join(KB_DIR, '.git'))) {
        const origin = await runGit(['remote', 'get-url', 'origin'], KB_DIR, log)
        if (origin.ok && origin.out === KB_URL) {
          const r = await runGit(['pull', '--ff-only', authUrl(KB_URL), 'main'], KB_DIR, log)
          if (r.ok) log('[kb] pulled latest')
          else log('[kb] pull failed: ' + (r.error || r.code))
          return r
        }
        log('[kb] remote changed, re-cloning from ' + KB_URL)
      }
      // Clone into a temp dir first; only replace the live KB on success so a
      // failed/misconfigured git never destroys an existing checkout.
      try { fs.rmSync(KB_TMP, { recursive: true, force: true }) } catch {}
      const r = await runGit(['clone', '--depth', '1', authUrl(KB_URL), KB_TMP], DATA_DIR, log)
      if (!r.ok) {
        log('[kb] clone failed: ' + (r.error || r.code))
        try { fs.rmSync(KB_TMP, { recursive: true, force: true }) } catch {}
        return r
      }
      // Keep the token out of .git/config; pulls pass it explicitly.
      await runGit(['remote', 'set-url', 'origin', KB_URL], KB_TMP, log)
      try {
        fs.rmSync(KB_DIR, { recursive: true, force: true })
        fs.renameSync(KB_TMP, KB_DIR)
        log('[kb] cloned → ' + KB_DIR)
      } catch (e) {
        log('[kb] install failed: ' + e.message)
        return { ok: false, error: e.message }
      }
      return r
    } finally {
      refreshing = false
    }
  }

  return { refresh, dir: kbDir, KB_DIR, KB_URL }
}

module.exports = { createKb, KB_DIR, KB_URL, kbDir, kbBlock }
