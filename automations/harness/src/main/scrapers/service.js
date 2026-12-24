'use strict'

const { nowIso } = require('../util')
const { fetchText, looksLikeRss, extractPage, UA } = require('./url')
const { parseRss } = require('./rss')

function createScraper({ db, emit }) {
  const insIdea = db.prepare(`
    INSERT OR IGNORE INTO ideas (type, title, url, guid, excerpt, content_md, tags, status, created_at)
    VALUES (?,?,?,?,?,?,?, 'new', ?)
  `)
  const getByGuid = db.prepare(`SELECT id, title FROM ideas WHERE guid = ?`)

  async function scrapeUrl(url) {
    const res = await fetch(url, { headers: { 'User-Agent': UA } })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const text = await res.text()
    if (looksLikeRss(text)) {
      const items = parseRss(text)
      const inserted = []
      for (const it of items) {
        const out = insIdea.run('rss', it.title, it.link, it.guid || it.link, it.summary, it.content, '', nowIso())
        if (out.changes > 0) inserted.push(getByGuid.get(it.guid || it.link))
      }
      emit('ideas:changed', { reason: 'rss', count: inserted.length })
      emit('activities', { kind: 'scrape', message: `RSS import: ${inserted.length} new idea(s) from ${url}` })
      return { type: 'rss', count: inserted.length, items: inserted }
    }
    const page = await extractPage(url, text)
    const out = insIdea.run('url', page.title, url, url, page.excerpt, page.contentMd, '', nowIso())
    if (out.changes > 0) {
      emit('ideas:changed', { reason: 'url', count: 1 })
      emit('activities', { kind: 'scrape', message: `Scraped: "${page.title}"` })
    }
    return { type: 'url', count: 1, idea: getByGuid.get(url) }
  }

  async function pollSource(rssUrl) {
    return scrapeUrl(rssUrl)
  }

  return { scrapeUrl, pollSource }
}

module.exports = { createScraper }
