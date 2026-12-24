'use strict'

const cheerio = require('cheerio')

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36 VideoHarness/0.1'

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/xml,text/xml;q=0.9,*/*;q=0.8' },
    redirect: 'follow',
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
  return res.text()
}

function looksLikeRss(text) {
  const head = text.slice(0, 4000)
  return /<rss|<feed|<rdf:rdf/i.test(head)
}

function textOf($, el) {
  return $(el).text().replace(/\u00a0/g, ' ').replace(/\s{2,}/g, ' ').trim()
}

function htmlToMd($, root) {
  const out = []
  const skip = 'script,style,noscript,template,iframe,nav,form,button,svg,aside,dialog'
  $(root)
    .find(skip)
    .remove()
  const walk = (el, depth) => {
    if (depth > 6) return
    $(el)
      .children()
      .each((_, child) => {
        const tag = child.tagName ? child.tagName.toLowerCase() : ''
        const text = textOf($, child)
        if (['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].includes(tag)) {
          if (text) out.push(`${'#'.repeat(+tag[1])} ${text}`)
        } else if (tag === 'li') {
          if (text) out.push(`- ${text}`)
          walk(child, depth + 1)
        } else if (tag === 'br') {
          out.push('')
        } else if (tag === 'p') {
          if (text) out.push(text)
        } else if (tag === 'pre' || tag === 'code') {
          if (text) out.push(`\`\`\`\n${text}\n\`\`\``)
        } else if (tag === 'blockquote') {
          if (text) out.push(`> ${text}`)
        } else if (tag === 'table') {
          out.push('| ' + $(child).text().replace(/\s+/g, ' ').slice(0, 300))
        } else if (tag === 'div' || tag === 'section' || tag === 'article' || tag === 'main' || tag === 'ul' || tag === 'ol' || tag === 'menu') {
          walk(child, depth + 1)
        } else if (text && !['span', 'strong', 'em', 'b', 'i', 'a', 'label', 'button', 'a', 'td', 'th', 'tr'].includes(tag)) {
          out.push(text)
        }
      })
  }
  walk(root, 0)
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

async function extractPage(url, html) {
  const $ = cheerio.load(html)
  const title = ($('meta[property="og:title"]').attr('content') || $('h1').first().text().trim() || $('title').text().trim()).replace(/\s{2,}/g, ' ').slice(0, 200)
  const desc = ($('meta[name="description"]').attr('content') || '').trim().slice(0, 400)
  let contentHtml = $('article').first()
  if (!contentHtml.length) contentHtml = $('main').first()
  if (!contentHtml.length) contentHtml = $('body')
  const contentMd = htmlToMd($, contentHtml.length ? contentHtml[0] : $('body')[0])
  return {
    title: title || url,
    excerpt: desc || contentMd.slice(0, 260),
    contentMd: contentMd.slice(0, 40000),
  }
}

async function fetchSource(url) {
  const text = await fetchText(url)
  const isRss = looksLikeRss(text)
  if (isRss) {
    require('./rss').parseRss(text)
  }
  return { isRss, text }
}

module.exports = { fetchText, looksLikeRss, extractPage, fetchSource, UA }
