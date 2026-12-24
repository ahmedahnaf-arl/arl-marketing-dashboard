'use strict'

// Marketing OS — RAG embeddings.
//
// Provider-pluggable text embeddings used for (a) semantic duplicate detection
// and (b) topic-aware retrieval of past posts. Configured under `rag` in
// data/registry.json. When disabled (or no key), every caller degrades to the
// non-RAG behaviour.
//
// Providers:
//   openai  -> POST /v1/embeddings                (text-embedding-3-small, 1536)
//   gemini  -> generativelanguage ...:embedContent (text-embedding-004, 768)
//   mock    -> deterministic local hashing vector  (no network, no key — for tests)

const fs = require('node:fs')
const path = require('node:path')

const DEFAULTS = {
  enabled: false,
  provider: 'openai',
  model: 'text-embedding-3-small',
  apiKey: '',
  apiKeyEnv: 'OPENAI_API_KEY',
  dims: 1536,
  semanticThreshold: 0.9,
}

let _cache = { at: 0, cfg: null, sig: '' }

function readRagConfig(rootDir) {
  let cfg = null
  try {
    const file = path.join(rootDir, 'data', 'registry.json')
    const stat = fs.statSync(file)
    if (_cache.cfg && _cache.sig === String(stat.mtimeMs)) return _cache.cfg
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    cfg = { ...DEFAULTS, ...(raw.rag || {}) }
    _cache = { at: Date.now(), cfg, sig: String(stat.mtimeMs) }
  } catch {
    cfg = { ...DEFAULTS }
  }
  return cfg
}

function apiKeyFor(cfg) {
  if (cfg.apiKey) return String(cfg.apiKey)
  if (cfg.apiKeyEnv && process.env[cfg.apiKeyEnv]) return process.env[cfg.apiKeyEnv]
  return ''
}

function ragStatus(rootDir) {
  const cfg = readRagConfig(rootDir)
  const hasKey = cfg.provider === 'mock' ? true : Boolean(apiKeyFor(cfg))
  return {
    enabled: Boolean(cfg.enabled) && hasKey,
    configured: Boolean(cfg.enabled),
    provider: cfg.provider,
    model: cfg.model,
    dims: Number(cfg.dims) || 1536,
    semanticThreshold: Number(cfg.semanticThreshold) || 0.9,
    hasKey,
  }
}

function normalize(vec) {
  const norm = Math.sqrt(vec.reduce((a, x) => a + x * x, 0)) || 1
  return vec.map((x) => x / norm)
}

// Deterministic bag-of-words hashing — no network, no key. Lexical (not truly
// semantic) but enough to exercise the whole pipeline and give rough similarity.
function mockEmbed(text, dims) {
  const v = new Array(dims).fill(0)
  const toks = String(text || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  for (const t of toks) {
    let h = 2166136261
    for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619) }
    v[Math.abs(h) % dims] += 1
  }
  return normalize(v)
}

async function openaiEmbed(text, cfg) {
  const key = apiKeyFor(cfg)
  const res = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({ model: cfg.model, input: String(text).slice(0, 8000), dimensions: Number(cfg.dims) || 1536 }),
  })
  const j = await res.json().catch(() => ({}))
  if (!res.ok || j.error) throw new Error(String((j.error && j.error.message) || ('HTTP ' + res.status)))
  const emb = j.data && j.data[0] && j.data[0].embedding
  if (!Array.isArray(emb)) throw new Error('no embedding in response')
  return emb
}

async function geminiEmbed(text, cfg) {
  const key = apiKeyFor(cfg)
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:embedContent?key=${encodeURIComponent(key)}`
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: { parts: [{ text: String(text).slice(0, 8000) }] } }),
  })
  const j = await res.json().catch(() => ({}))
  if (!res.ok || j.error) throw new Error(String((j.error && j.error.message) || ('HTTP ' + res.status)))
  const emb = j.embedding && j.embedding.values
  if (!Array.isArray(emb)) throw new Error('no embedding in response')
  return emb
}

// Returns { ok, vector, error }. Never throws.
async function embedText(rootDir, text) {
  const cfg = readRagConfig(rootDir)
  const status = ragStatus(rootDir)
  if (!status.enabled) return { ok: false, error: 'rag disabled' }
  if (!text || !String(text).trim()) return { ok: false, error: 'empty text' }
  try {
    let vector
    if (cfg.provider === 'mock') vector = mockEmbed(text, Number(cfg.dims) || 384)
    else if (cfg.provider === 'gemini') vector = await geminiEmbed(text, cfg)
    else vector = await openaiEmbed(text, cfg)
    return { ok: true, vector, model: cfg.model, dims: vector.length }
  } catch (e) {
    return { ok: false, error: String(e.message || e).slice(0, 200) }
  }
}

function toVectorLiteral(vec) {
  return '[' + vec.map((x) => Number(x).toFixed(6)).join(',') + ']'
}

// Cosine similarity between two numeric arrays (0 if not comparable).
function cosine(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length) return 0
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
  const d = Math.sqrt(na) * Math.sqrt(nb)
  return d ? dot / d : 0
}

module.exports = { readRagConfig, ragStatus, embedText, toVectorLiteral, cosine, DEFAULTS }
