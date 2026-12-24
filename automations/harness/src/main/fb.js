'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { loadKey, encrypt, decrypt, mask } = require('./creds')
const { nowIso } = require('./util')

function createFbAccounts({ db, emit, dataDir, recordAsset }) {
  const key = loadKey(dataDir)

  function save({ id, projectId, pageName, pageId, token, apiVersion }) {
    const updated = nowIso()
    if (id) {
      const existing = db.prepare(`SELECT * FROM facebook_accounts WHERE id = ?`).get(id)
      if (!existing) throw new Error('account not found')
      if (!pageId) throw new Error('page id is required')
      const enc = token ? encrypt(key, token) : existing.token_enc
      db.prepare(`UPDATE facebook_accounts SET project_id=?, page_name=?, page_id=?, token_enc=?, api_version=?, updated_at=?, status='unverified' WHERE id=?`)
        .run(projectId != null ? projectId : existing.project_id, pageName != null ? pageName : existing.page_name, pageId, enc, apiVersion || existing.api_version, updated, id)
    } else {
      if (!token || !pageId) throw new Error('page id and token are required')
      const enc = encrypt(key, token)
      const r = db.prepare(`INSERT INTO facebook_accounts (project_id, page_name, page_id, token_enc, api_version, status, updated_at) VALUES (?,?,?,?,?,'unverified',?)`)
        .run(projectId || null, pageName || '', pageId, enc, apiVersion || 'v21.0', updated)
      id = r.lastInsertRowid
    }
    emit('fb:changed', {})
    return list().find((r) => r.id === id)
  }

  const SELECT_ACCOUNT = `
      SELECT f.id, f.project_id, p.name AS project_name, f.page_name, f.page_id,
             substr(f.token_enc, 1, 0) AS _none, f.api_version, f.status, f.verified_name, f.verified_at, f.updated_at
      FROM facebook_accounts f LEFT JOIN projects p ON p.id = f.project_id
  `

  function rows(whereSql, params) {
    return db.prepare(SELECT_ACCOUNT + whereSql + ` ORDER BY f.id DESC`).all(...(params || [])).map((r) => {
      const { _none, ...rest } = r
      return rest
    })
  }

  function list() {
    return rows('')
  }

  function forProject(projectId) {
    return rows('WHERE f.project_id = ?', [Number(projectId)])
  }

  async function verify(id) {
    const row = db.prepare(`SELECT * FROM facebook_accounts WHERE id = ?`).get(id)
    if (!row) return { ok: false, error: 'account not found' }
    const token = decrypt(key, row.token_enc)
    const version = row.api_version || 'v21.0'
    let res
    try {
      res = await fetch(`https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(row.page_id)}?fields=id,name&access_token=${encodeURIComponent(token)}`, {
        headers: { 'User-Agent': 'VideoHarness/0.1' },
      })
    } catch (e) {
      db.prepare(`UPDATE facebook_accounts SET status='error', verified_at=? WHERE id=?`).run(nowIso(), id)
      return { ok: false, error: `network: ${e.message}` }
    }
    const body = await res.json()
    if (!res.ok || body.error) {
      db.prepare(`UPDATE facebook_accounts SET status='error', verified_at=? WHERE id=?`).run(nowIso(), id)
      return { ok: false, error: `Graph API: ${body.error ? body.error.message : 'HTTP ' + res.status}` }
    }
    const nameOk = String(body.id) === String(row.page_id).trim()
    db.prepare(`UPDATE facebook_accounts SET status=?, verified_name=?, verified_at=? WHERE id=?`)
      .run(nameOk ? 'verified' : 'mismatch', body.name || '', nowIso(), id)
    emit('fb:changed', {})
    return { ok: nameOk, name: body.name, id: body.id, error: nameOk ? null : 'token resolves to a different Page id' }
  }

  function remove(id) {
    db.prepare(`DELETE FROM facebook_accounts WHERE id = ?`).run(id)
    emit('fb:changed', {})
    return true
  }

  function tokenFor(id) {
    const row = db.prepare(`SELECT * FROM facebook_accounts WHERE id = ?`).get(id)
    if (!row) return null
    return { pageId: row.page_id, token: decrypt(key, row.token_enc), apiVersion: row.api_version || 'v21.0' }
  }

  async function publishFile({ accountId, filePath, description, meta }) {
    const account = tokenFor(accountId)
    if (!account) throw new Error('facebook account not found (save + verify in Publish tab first)')
    if (!fs.existsSync(filePath)) throw new Error('file missing')
    const fd = new FormData()
    fd.append('access_token', account.token)
    fd.append('description', String(description || 'meme').slice(0, 2200))
    fd.append('source', new Blob([fs.readFileSync(filePath)]), path.basename(filePath))
    const res = await fetch(`https://graph.facebook.com/${account.apiVersion}/${account.pageId}/videos`, { method: 'POST', body: fd })
    const j = await res.json()
    if (!res.ok || j.error) throw new Error(String((j.error && j.error.message) || 'Graph HTTP ' + res.status).slice(0, 240))
    emit('activities', { kind: 'publish', message: `Published ${path.basename(filePath)} → post ${j.id}` })
    if (recordAsset) {
      try {
        await recordAsset({
          pageId: account.pageId,
          studio: (meta && meta.studio) || 'video',
          topic: meta && meta.topic, title: meta && meta.title,
          caption: String(description || ''), cta: meta && meta.cta,
          contentType: meta && meta.contentType, style: meta && meta.style,
          filePath, status: 'published', postId: j.id,
          permalink: j.permalink_url || '', postedAt: nowIso(),
          runId: meta && meta.runId, meta: meta && meta.meta,
        })
      } catch (e) { emit('activities', { kind: 'registry', message: 'registry record failed: ' + e.message }) }
    }
    return { post_id: j.id, permalink: j.permalink_url || '' }
  }

  return { save, list, forProject, verify, remove, tokenFor, publishFile }
}

module.exports = { createFbAccounts, mask }
