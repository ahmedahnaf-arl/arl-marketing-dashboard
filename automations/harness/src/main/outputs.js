'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { walk, extKind, nowIso, watchTree } = require('./util')

function createOutputs({ db, emit, workspacesDir }) {
  const upsert = db.prepare(`
    INSERT INTO outputs (project_id, rel_path, abs_path, kind, size, mtime, created_at)
    VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(abs_path) DO UPDATE SET size=excluded.size, mtime=excluded.mtime
  `)

  function scanProject(project) {
    fs.mkdirSync(project.workspace_dir, { recursive: true })
    const files = walk(project.workspace_dir)
    const seen = new Set()
    for (const file of files) {
      const abs = path.resolve(file)
      if (extKind(abs) === 'other') continue
      seen.add(abs)
      const stat = fs.statSync(abs)
      upsert.run(project.id, path.relative(project.workspace_dir, abs), abs, extKind(abs), stat.size, Math.floor(stat.mtimeMs), nowIso())
    }
    for (const row of db.prepare(`SELECT id, abs_path FROM outputs WHERE project_id = ?`).all(project.id)) {
      if (!seen.has(row.abs_path)) db.prepare(`DELETE FROM outputs WHERE id = ?`).run(row.id)
    }
  }

  function scanAll(projects) {
    for (const p of projects) scanProject(p)
  }

  const watchers = new Map()
  function watch(project) {
    if (watchers.has(project.id)) return
    watchers.set(project.id, watchTree(project.workspace_dir, () => {
      scanProject(project)
      emit('outputs:changed', { projectId: project.id })
    }))
  }

  return { scanProject, scanAll, watch }
}

module.exports = { createOutputs }
