'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

function loadKey(dataDir) {
  const f = path.join(dataDir, 'secrets.key')
  if (fs.existsSync(f)) return fs.readFileSync(f)
  fs.mkdirSync(dataDir, { recursive: true })
  const key = crypto.randomBytes(32)
  fs.writeFileSync(f, key, { mode: 0o600 })
  return key
}

function encrypt(key, plain) {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', key, iv)
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()])
  const tag = c.getAuthTag()
  return Buffer.concat([iv, tag, enc]).toString('base64')
}

function decrypt(key, b64) {
  const buf = Buffer.from(String(b64), 'base64')
  const iv = buf.subarray(0, 12)
  const tag = buf.subarray(12, 28)
  const enc = buf.subarray(28)
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv)
  d.setAuthTag(tag)
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8')
}

function mask(token) {
  const t = String(token || '')
  if (!t) return ''
  return '••••••••' + t.slice(-4)
}

module.exports = { loadKey, encrypt, decrypt, mask }
