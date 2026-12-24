'use strict'

const cheerio = require('cheerio')

function itemText($, item, sel) {
  return $(item).find(sel).first().text().replace(/[\s\u00a0]+/g, ' ').trim()
}

function parseRss(xml) {
  const $ = cheerio.load(xml, { xmlMode: true })
  const items = []
  const $items = $('item').length ? $('item') : $('entry')
  $items.each((_, item) => {
    const title = itemText($, item, 'title') || itemText($, item, 'dc\\:title')
    const link =
      $(item).find('link').first().attr('href') ||
      $(item).find('link').first().text().trim() ||
      itemText($, item, 'guid')
    const guid = itemText($, item, 'guid') || link
    const pubDate = itemText($, item, 'pubDate') || itemText($, item, 'updated') || itemText($, item, 'published')
    const summary =
      itemText($, item, 'description') ||
      itemText($, item, 'summary') ||
      itemText($, item, 'content')
    const content = itemText($, item, 'content\\:encoded') || summary
    if (title && link) {
      items.push({ title: String(title).slice(0, 200), link, guid: String(guid).slice(0, 500), pubDate, summary: summary.slice(0, 500), content: content.slice(0, 8000) })
    }
  })
  return items
}

module.exports = { parseRss }
