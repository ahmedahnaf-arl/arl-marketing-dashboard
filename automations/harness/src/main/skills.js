'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

// Flat skill roots: <dir>/<skill>/SKILL.md
const ROOTS = [
  { label: 'harness', dir: path.join(__dirname, '..', '..', 'skills') },
  { label: '.claude', dir: path.join(os.homedir(), '.claude', 'skills') },
  { label: '.agents', dir: path.join(os.homedir(), '.agents', 'skills') },
  { label: 'opencode', dir: path.join(os.homedir(), '.config', 'opencode', 'skills') },
]

// Claude Code plugin installs are nested:
//   ~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/skills/<skill>/SKILL.md
// Without this, plugin-only skills (e.g. `brag`) are invisible to the picker.
const PLUGIN_CACHE = path.join(os.homedir(), '.claude', 'plugins', 'cache')

let cache = null
let cacheSig = ''

const byVersion = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true })

function pluginSkillDirs() {
  const out = []
  let markets = []
  try {
    markets = fs.readdirSync(PLUGIN_CACHE, { withFileTypes: true }).filter((e) => e.isDirectory())
  } catch { return out }

  for (const mk of markets) {
    const mkDir = path.join(PLUGIN_CACHE, mk.name)
    let plugins = []
    try {
      plugins = fs.readdirSync(mkDir, { withFileTypes: true }).filter((e) => e.isDirectory())
    } catch { continue }

    for (const pl of plugins) {
      const plDir = path.join(mkDir, pl.name)
      let versions = []
      try {
        versions = fs.readdirSync(plDir, { withFileTypes: true })
          .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
          .map((e) => e.name)
          .sort(byVersion)
      } catch { continue }

      // Newest cached version wins; older ones stay available on disk only.
      const latest = versions[versions.length - 1]
      if (!latest) continue

      const skillsDir = path.join(plDir, latest, 'skills')
      let entries = []
      try {
        entries = fs.readdirSync(skillsDir, { withFileTypes: true }).filter((e) => e.isDirectory())
      } catch { continue }

      for (const ent of entries) {
        const dir = path.join(skillsDir, ent.name)
        if (fs.existsSync(path.join(dir, 'SKILL.md'))) out.push(dir)
      }
    }
  }
  return out
}

function signature() {
  const flat = ROOTS.map(({ dir }) => {
    try {
      return fs.readdirSync(dir).sort().map((n) => {
        const p = path.join(dir, n, 'SKILL.md')
        try { return n + ':' + fs.statSync(p).mtimeMs } catch { return n + ':0' }
      }).join('|')
    } catch { return '' }
  }).join('#')
  const plugins = pluginSkillDirs().map((dir) => {
    try { return dir + ':' + fs.statSync(path.join(dir, 'SKILL.md')).mtimeMs } catch { return dir + ':0' }
  }).join('|')
  return flat + '#' + plugins
}

function truncate(s, n) {
  const t = String(s || '').replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n - 1) + '…' : t
}

function parseFrontmatter(raw) {
  const fm = {}
  const m = String(raw).match(/^---\r?\n([\s\S]*?)\r?\n---/)
  const block = m ? m[1] : ''
  let key = null
  for (const line of block.split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/)
    if (kv) {
      key = kv[1]
      const v = kv[2].trim().replace(/^["']|["']$/g, '')
      if (v) fm[key] = v
    } else if (key && line.trim()) {
      fm[key] = (fm[key] || '') + ' ' + line.trim()
    }
  }
  return fm
}

function addSkill(byName, dir, dirName, source) {
  if (!dirName || byName.has(dirName)) return
  const skillPath = path.join(dir, 'SKILL.md')
  if (!fs.existsSync(skillPath)) return
  let raw = ''
  try { raw = fs.readFileSync(skillPath, 'utf8') } catch { return }
  const fm = parseFrontmatter(raw)
  byName.set(dirName, {
    name: dirName,
    title: fm.name || dirName,
    description: truncate(fm.description || raw.replace(/^---[\s\S]*?---\s*/, '').slice(0, 260), 260),
    path: skillPath,
    source,
  })
}

function list() {
  const sig = signature()
  if (cache && sig === cacheSig) return cache
  cacheSig = sig
  const byName = new Map()

  for (const { label, dir } of ROOTS) {
    let entries = []
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { continue }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue
      addSkill(byName, path.join(dir, ent.name), ent.name, label)
    }
  }

  for (const dir of pluginSkillDirs()) {
    addSkill(byName, dir, path.basename(dir), 'plugin')
  }

  cache = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
  return cache
}

function get(name) {
  const hit = list().find((s) => s.name === name)
  if (!hit) return null
  let content = ''
  try { content = fs.readFileSync(hit.path, 'utf8') } catch { return null }
  return { ...hit, content }
}

module.exports = { list, get }
