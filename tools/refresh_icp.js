const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const SLUGS = ['pharmacy','essential','ispat','enovar','air','nextjobz','benzol','orca','mediquip','bpl','apdl','mediplex','ibos','cement','readymix','automobile'];
const MMS_KEY = { pharmacy:'pharmacy', essential:'essential', ispat:'ispot', enovar:'enovar', air:'air', nextjobz:'nextjobz', benzol:'benzol', orca:'orca', mediquip:'mediquip', bpl:'bpl', apdl:'apdl', mediplex:'mediplex', ibos:'ibos', cement:'cement', readymix:'readymix', automobile:'tyres' };
const clean = (s) => (s || '').replace(/&middot;/g, '·').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const rank = (s) => /^complete$/i.test(s) ? 4 : /substantially/i.test(s) ? 3 : /partial/i.test(s) ? 2 : /incomplete/i.test(s) ? 1 : 0;

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const out = { asOf: new Date().toISOString().slice(0, 10), source: 'https://icpdashboard.vercel.app/#/overview', cycle: 'FY2026-27 · Cycle 1', sbus: {} };

  for (const slug of SLUGS) {
    await page.goto('https://icpdashboard.vercel.app/#/sbu/' + slug, { waitUntil: 'load', timeout: 30000 });
    try { await page.waitForSelector('.detail-hero', { timeout: 15000 }); } catch (e) {}
    await page.waitForTimeout(450);
    const raw = await page.evaluate(() => {
      const t = (el) => el ? el.innerText.trim() : '';
      const hero = document.querySelector('.detail-hero');
      if (!hero) return { error: 'no hero' };
      const meta = {};
      document.querySelectorAll('.meta-grid .meta-item').forEach(m => { const k = t(m.querySelector('dt')).toLowerCase(); if (k) meta[k] = t(m.querySelector('dd')); });
      const kpis = {};
      document.querySelectorAll('.sbu-kpi').forEach(k => { kpis[t(k.querySelector('span')).toLowerCase()] = t(k.querySelector('b')); });
      const icps = [...document.querySelectorAll('article.icp-card')].map(c => {
        const f = {};
        c.querySelectorAll('.icp-card-grid .modal-field').forEach(x => { const k = t(x.querySelector('dt')).toLowerCase(); if (k) f[k] = t(x.querySelector('dd')); });
        const secs = {};
        c.querySelectorAll('.icp-card-section').forEach(s => { secs[t(s.querySelector('h4')).toLowerCase()] = t(s.querySelector('p')); });
        const badges = [...c.querySelectorAll('.icp-card-head .badge')].map(t);
        const bar = c.querySelector('.icp-card-bar-track i');
        return { code: t(c.querySelector('.icp-card-code')), title: t(c.querySelector('.icp-card-title')), badges, type: badges[0] || '', tier: badges[1] || '', evidence: badges[2] || '', segment: f['segment'] || '', fy27: f['fy27 revenue'] || '', role: f['growth / role'] || '', shareText: t(c.querySelector('.icp-card-bar-value')), sharePct: bar && bar.style.width ? parseFloat(bar.style.width) : null, hero: secs['hero products'] || '', offer: secs['key offer'] || '' };
      });
      return { code: t(hero.querySelector('.monogram')), name: t(hero.querySelector('h1')), legal: t(hero.querySelector('.legal')), tags: [...hero.querySelectorAll('.detail-tags .badge')].map(t), status: t(hero.querySelector('.detail-side-copy strong')), completeness: parseInt(t(hero.querySelector('.ring-value')), 10) || null, completenessLabel: t(hero.querySelector('.ring-label')), summary: t(hero.querySelector('.detail-side-copy span')), kpis, meta, icps };
    });
    if (raw.error) { out.sbus[slug] = { slug, error: raw.error }; continue; }

    const icps = (raw.icps || []).map(x => ({
      code: clean(x.code), title: clean(x.title), type: clean(x.type), tier: clean(x.tier), evidence: clean(x.evidence),
      segment: clean(x.segment), fy27: clean(x.fy27), role: clean(x.role), shareText: clean(x.shareText),
      sharePct: x.sharePct == null ? null : Number(x.sharePct), hero: clean(x.hero), offer: clean(x.offer)
    }));
    const status = clean(raw.status);
    const shareSum = icps.reduce((a, x) => a + (x.sharePct || 0), 0);
    const noShares = icps.filter(x => !x.sharePct).length;
    const evidenceMix = {};
    icps.forEach(x => { evidenceMix[x.evidence] = (evidenceMix[x.evidence] || 0) + 1; });
    const limited = icps.filter(x => /limited/i.test(x.evidence)).length;
    const partialEv = icps.filter(x => /partial/i.test(x.evidence)).length;
    const noData = icps.filter(x => /no data/i.test(x.segment + ' ' + x.fy27)).length;
    const flags = [];
    if (status !== 'Complete') flags.push('wip');
    if (/incomplete/i.test(status)) flags.push('incomplete');
    if (/partial/i.test(status)) flags.push('partial');
    if (icps.length && noShares === icps.length) flags.push('noShares');
    if (noShares > 0 && noShares < icps.length) flags.push('partialShares');
    if (!parseInt(raw.kpis['tier 1 focus'] || '0', 10)) flags.push('noTier1');
    if (limited + partialEv >= Math.ceil(icps.length / 2) && icps.length) flags.push('weakEvidence');
    if (noData) flags.push('noData');
    if (shareSum > 110) flags.push('nonAdditive');
    if (!icps.length) flags.push('zeroIcps');

    out.sbus[slug] = {
      slug, mmsKey: MMS_KEY[slug] || null, code: clean(raw.code), name: clean(raw.name), legal: clean(raw.legal),
      tags: (raw.tags || []).map(clean), status, statusRank: rank(status), completeness: raw.completeness,
      completenessLabel: clean(raw.completenessLabel), summary: clean(raw.summary),
      quality: raw.kpis['quality score'] || null, dataScore: raw.kpis['data score'] || null,
      fy27Target: clean(raw.kpis['fy27 target'] || ''), tier1: parseInt(raw.kpis['tier 1 focus'] || '0', 10) || 0,
      brandCustodian: clean(raw.meta['brand custodian'] || ''), reviewer: clean(raw.meta['sbu head / reviewer'] || ''),
      version: clean(raw.meta['version & document status'] || ''), submitted: clean(raw.meta['submitted / period'] || ''),
      icps, icpsCount: icps.length, shareSum: Math.round(shareSum * 10) / 10, shareCoverage: icps.length ? Math.round((icps.length - noShares) / icps.length * 100) : 0,
      evidenceMix, flags
    };
  }

  const list = Object.values(out.sbus).filter(x => !x.error);
  const all = list.flatMap(x => x.icps);
  out.portfolio = {
    sbus: list.length, icps: all.length, avgCompleteness: Math.round(list.reduce((a, x) => a + (x.completeness || 0), 0) / list.length),
    tier1: list.reduce((a, x) => a + x.tier1, 0),
    complete: list.filter(x => /^complete$/i.test(x.status)).length,
    substantial: list.filter(x => /substantially/i.test(x.status)).length,
    partial: list.filter(x => /partial/i.test(x.status)).length,
    incomplete: list.filter(x => /incomplete/i.test(x.status)).length,
    withShares: list.filter(x => x.shareCoverage > 0).length,
    noShares: list.filter(x => x.shareCoverage === 0).length,
    weakEvidence: list.filter(x => x.flags.includes('weakEvidence')).length,
    noTier1: list.filter(x => x.flags.includes('noTier1')).length
  };
  out.portfolio.needAction = out.portfolio.partial + out.portfolio.incomplete;

  const dest = path.join(__dirname, '..', 'mms', 'icp-data.js');
  fs.writeFileSync(dest, 'window.ICP_DATA = ' + JSON.stringify(out, null, 1) + ';\n', 'utf8');
  console.log(JSON.stringify(out.portfolio));
  console.log('wrote', dest);
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
