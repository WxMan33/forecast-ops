#!/usr/bin/env node
/* Official hazards on Model Blend and Severe (heads-up#76 7925575941), in a browser, offline. Every weather answer is
   SYNTHETIC: model data from tests/fixtures/source-sim.js, official products from tests/fixtures/official-hazards-sim.js
   (given to the page through window.__OFFICIAL_HAZARDS_FIXTURE). No request reaches a provider.
   Clock: Wed Nov 11 2026, 8:30 AM EST. Checks:
   - Blend at Cincinnati: the strip names the SPC Day 1 Marginal (original category, issuer, valid period, source link) and the
     Wind Advisory (10 PM Wed to 4 AM Thu); Wed and Thu rows carry a badge, other days none; only the advisory's hours are
     tinted, never the outlook's (no claimed storm arrival).
   - Changed location (Cincinnati to Columbus): nothing of Cincinnati remains, at once and after loading; Columbus shows the
     Marginal only as nearby (distance and direction), with a dashed "Nearby" badge.
   - Quiet: the strip says so, no badges, no tinted hours.
   - Severe: the official SPC block sits above the experimental sections; Day 1 Marginal at Cincinnati; with a failed Day 1
     and expired Day 4-8 files: "Not confirmed", "Not current" and "Not refreshed recently", never quiet.
   - Phone width: no sideways scroll; no page errors anywhere.
   Usage: node tools/official-hazards-check.js [screenshot-dir] */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium, devices } = require('playwright');
const sim = require('../tests/fixtures/source-sim.js'), oh = require('../tests/fixtures/official-hazards-sim.js');
const root = path.resolve(__dirname, '..'), shots = process.argv[2] || null;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const f = path.resolve(root, rel || 'index.html');
  if (!f.startsWith(root + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res); });
const CORS = { 'Access-Control-Allow-Origin': '*' };
const CVG = { name: sim.VENUES.cvg.name, lat: sim.VENUES.cvg.lat, lon: sim.VENUES.cvg.lon }, CMH = { name: sim.VENUES.cmh.name, lat: sim.VENUES.cmh.lat, lon: sim.VENUES.cmh.lon };
let failed = 0, browser, base;
const check = (ok, name, detail = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || !detail ? '' : ' — ' + detail)); if (!ok) failed++; };
const fixture = (scenario) => ({ tz: 'America/New_York', now: oh.NOW, data: [{ ...CVG, data: oh.SCENARIOS[scenario]('cvg') }, { ...CMH, data: oh.SCENARIOS[scenario]('cmh') }] });

async function open(page, loc, scenario, { phone = false } = {}) {
  const ctx = await browser.newContext({ ...(phone ? devices['iPhone 13'] : { viewport: { width: 1280, height: 900 } }), timezoneId: 'America/New_York' });
  await ctx.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.origin === base) return r.continue();
    if (/^(api|ensemble-api)\.open-meteo\.com$|^api\.weather\.gov$/.test(u.hostname)) {
      const a = await sim.answer(u.href, {}, oh.NOW, []).catch(() => null);
      if (!a) return r.fulfill({ status: 404, headers: CORS, body: '' }).catch(() => {});
      return r.fulfill({ status: a.status, headers: { ...CORS, ...(a.headers || {}) }, contentType: 'application/json', body: a.body }).catch(() => {});
    }
    return r.fulfill({ status: 503, headers: CORS, body: '' }).catch(() => {});
  });
  const p = await ctx.newPage(), errors = [];
  p.on('pageerror', (e) => errors.push(e.message.split('\n')[0]));
  await p.clock.install({ time: new Date(oh.NOW) });
  await p.addInitScript((fx) => { localStorage.setItem('fo_analytics_optout', '1'); localStorage.setItem('ops_theme', JSON.stringify('light')); window.__OFFICIAL_HAZARDS_FIXTURE = fx; }, fixture(scenario));
  await p.goto(`${base}/${page}?lat=${loc.lat}&lon=${loc.lon}&name=${encodeURIComponent(loc.name)}`);
  return { ctx, p, errors };
}
const ready = (p, sel) => p.waitForFunction((s) => { const e = document.querySelector(s); return e && !e.hidden && e.getAttribute('aria-busy') === 'false'; }, sel, { timeout: 30000 });
const text = (p, sel) => p.evaluate((s) => (document.querySelector(s) || {}).innerText || '', sel);
const badges = (p) => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('#daily tr[data-k]')].map((r) => [r.dataset.k, (r.querySelector('.oh-badge') || {}).textContent || ''])));
const badgeNear = (p, k) => p.evaluate((k) => { const b = document.querySelector(`#daily tr[data-k="${k}"] .oh-badge`); return !!b && b.classList.contains('near'); }, k);
const tinted = (p) => p.evaluate(() => [...document.querySelectorAll('#hgGrid th.oh-hr')].map((th) => +th.dataset.ms));
const hours = (p) => p.evaluate(() => [...document.querySelectorAll('#hgGrid th[data-ms]')].map((th) => +th.dataset.ms));
const shot = async (p, sel, name) => { if (!shots) return; fs.mkdirSync(shots, { recursive: true }); const e = await p.$(sel); if (e) await e.screenshot({ path: path.join(shots, name + '.png') }); };
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch();
  const ADV0 = Date.parse(oh.WIND_ADV.onset), ADV1 = Date.parse(oh.WIND_ADV.ends);

  /* ---- Blend, Cincinnati, active ---- */
  {
    const o = await open('blend.html', CVG, 'active');
    await ready(o.p, '#officialHazards');
    await o.p.waitForSelector('#daily tr[data-k] .oh-badge', { timeout: 60000 }).catch(() => {});
    await o.p.waitForSelector('#hgGrid th[data-ms]', { timeout: 60000 }).catch(() => {});
    await o.p.waitForTimeout(800);
    const s = await text(o.p, '#officialHazards');
    check(/SPC Day 1: Marginal risk \(1 of 5\) at this location/.test(s), 'Blend strip: SPC Day 1 Marginal at this location', s.slice(0, 300));
    check(/Outlook period 7 AM Wed – 7 AM Thu EST/.test(s), 'Blend strip: the outlook keeps its own valid period (Wed to early Thu)');
    check(/NWS Storm Prediction Center/.test(s) && /issued /.test(s), 'Blend strip: issuer and issued time');
    check(/Wind Advisory advisory in effect/.test(s) && /In effect 10 PM Wed – 4 AM Thu EST/.test(s), 'Blend strip: the advisory with its real start and end');
    check(/Warnings, watches and advisories in effect/i.test(s) && /Outlooks at this location/i.test(s), 'Blend strip: warnings kept apart from outlooks');
    const href = await o.p.evaluate(() => [...document.querySelectorAll('#officialHazards a')].map((a) => a.href));
    check(href.includes('https://www.spc.noaa.gov/products/outlook/day1otlk.html'), 'Blend strip: links to the SPC Day 1 outlook');
    const strip = await o.p.evaluate(() => { const a = document.getElementById('officialHazards'), b = [...document.querySelectorAll('.section-title')].find((x) => /Next 24 hours/.test(x.textContent)); return !!(a && b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)); });
    check(strip, 'Blend strip sits above the Next 24 hours summary');
    const b = await badges(o.p);
    check(/Wind Advisory/.test(b['2026-11-11'] || '') && /\+1/.test(b['2026-11-11'] || ''), 'Blend daily: Wed badge leads with the advisory, +1 for the SPC Marginal', JSON.stringify(b));
    check(/Wind Advisory/.test(b['2026-11-12'] || '') && !/\+/.test(b['2026-11-12'] || ''), 'Blend daily: Thu badge is the advisory only (the Wed outlook is not carried into Thu)', JSON.stringify(b));
    check(Object.entries(b).filter(([k]) => k > '2026-11-12').every(([, v]) => !v), 'Blend daily: no badge after Thu', JSON.stringify(b));
    const t = await tinted(o.p), all = await hours(o.p), want = all.filter((ms) => ms >= ADV0 && ms < ADV1);
    check(want.length > 0 && JSON.stringify(t) === JSON.stringify(want), 'Blend hourly: exactly the advisory\'s hours are marked', `tinted ${t.length}, expected ${want.length}`);
    check(!t.some((ms) => ms < ADV0 || ms >= ADV1), 'Blend hourly: no hour marked for the outlook period alone');
    check(!(await overflow(o.p)), 'Blend desktop: no sideways scroll');
    await shot(o.p, '#officialHazards', 'blend-strip-cvg'); await shot(o.p, '#daily', 'blend-daily-cvg');

    /* changed location: Columbus */
    const preset = await o.p.locator('#locPreset option', { hasText: CMH.name }).count();
    if (preset) await o.p.locator('#locPreset').selectOption({ label: CMH.name });
    else await o.p.evaluate((l) => window.Ops.setLocation(l), CMH);
    const now = await text(o.p, '#officialHazards'), nowB = await badges(o.p), nowT = await tinted(o.p);
    check(!/Wind Advisory|Marginal risk \(1 of 5\) at this location/.test(now) && !Object.values(nowB).some((v) => /Wind Advisory|^SPC Marginal/.test(v)) && !nowT.length, 'Changed location: nothing of Cincinnati remains while Columbus loads', now.slice(0, 200));
    await ready(o.p, '#officialHazards'); await o.p.waitForTimeout(1500);
    const c = await text(o.p, '#officialHazards'), cB = await badges(o.p), cT = await tinted(o.p);
    check(!/Wind Advisory/.test(c) && !cT.length, 'Changed location: no Cincinnati advisory and no marked hours at Columbus');
    check(/Nearby outlooks \(1\), not over this location/.test(c), 'Nearby-only polygon: listed under nearby, not at this location', c.slice(0, 300));
    await o.p.locator('#officialHazards details.oh-near summary').click();
    const c2 = await text(o.p, '#officialHazards');
    check(/Nearby: SPC Day 1 Marginal risk \(1 of 5\)/.test(c2) && /\d+ mi [a-z]+ of this location, not over it/.test(c2), 'Nearby-only polygon: distance and direction, "not over it"');
    check(!/Marginal risk \(1 of 5\) at this location/.test(c2), 'Nearby-only polygon: never claimed at the site');
    check(/Nearby SPC Marginal/.test(cB['2026-11-11'] || '') && await badgeNear(o.p, '2026-11-11'), 'Nearby-only polygon: a dashed "Nearby" badge on Wed', JSON.stringify(cB));
    await shot(o.p, '#officialHazards', 'blend-strip-cmh-nearby');
    check(!o.errors.length, 'Blend: no page errors', o.errors.join('; '));
    await o.ctx.close();
  }
  /* ---- Blend, quiet ---- */
  {
    const o = await open('blend.html', CVG, 'quiet');
    await ready(o.p, '#officialHazards'); await o.p.waitForSelector('#daily tr[data-k]', { timeout: 60000 }).catch(() => {}); await o.p.waitForTimeout(800);
    const s = await text(o.p, '#officialHazards');
    check(/No official warnings, watches, advisories or outlooks at this location for the next 7 days/.test(s), 'Quiet day: the strip says so');
    check(!/Not confirmed/.test(s), 'Quiet day: nothing reported as not confirmed');
    check(!Object.values(await badges(o.p)).some(Boolean) && !(await tinted(o.p)).length, 'Quiet day: no badges and no marked hours');
    await shot(o.p, '#officialHazards', 'blend-strip-quiet');
    check(!o.errors.length, 'Blend quiet: no page errors', o.errors.join('; '));
    await o.ctx.close();
  }
  /* ---- Blend, phone ---- */
  {
    const o = await open('blend.html', CVG, 'active', { phone: true });
    await ready(o.p, '#officialHazards'); await o.p.waitForSelector('#daily tr[data-k] .oh-badge', { timeout: 60000 }).catch(() => {}); await o.p.waitForTimeout(800);
    check(!(await overflow(o.p)), 'Blend phone: no sideways scroll');
    await shot(o.p, '#officialHazards', 'blend-strip-phone');
    check(!o.errors.length, 'Blend phone: no page errors', o.errors.join('; '));
    await o.ctx.close();
  }
  /* ---- Severe ---- */
  {
    const o = await open('severe.html', CVG, 'active');
    await ready(o.p, '#officialSpc'); await o.p.waitForTimeout(500);
    const s = await text(o.p, '#officialSpc');
    check(/Official SPC outlook at this location/.test(s), 'Severe: official SPC block');
    const row1 = await o.p.evaluate(() => (document.querySelector('#officialSpc tbody tr') || {}).innerText || '');
    check(/Day 1/i.test(row1) && /Marginal risk \(1 of 5\)/.test(row1) && /Outlook period 7 AM Wed – 7 AM Thu EST/.test(row1), 'Severe: Day 1 Marginal with its valid period', row1);
    check(/experimental and separate/.test(s), 'Severe: says the research probabilities are experimental and separate');
    const order = await o.p.evaluate(() => { const a = document.getElementById('officialSpc'); return ['strip', 'severe-daily', 'severe-research'].every((id) => { const b = document.getElementById(id); return !b || !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING); }); });
    check(order, 'Severe: the official block sits above the experimental sections');
    check(!/Wind Advisory/.test(s), 'Severe: a non-convective advisory is left to Blend');
    check(!(await overflow(o.p)), 'Severe desktop: no sideways scroll');
    await shot(o.p, '#officialSpc', 'severe-spc-cvg');
    check(!o.errors.length, 'Severe: no page errors', o.errors.join('; '));
    await o.ctx.close();
  }
  {
    const o = await open('severe.html', CVG, 'stale', { phone: true });
    await ready(o.p, '#officialSpc'); await o.p.waitForTimeout(500);
    const s = await text(o.p, '#officialSpc'), rows = await o.p.evaluate(() => [...document.querySelectorAll('#officialSpc tbody tr')].map((r) => r.innerText.replace(/\s+/g, ' ')));
    check(/Not confirmed/.test(rows[0] || '') && !/No risk area/.test(rows[0] || ''), 'Unavailable source: Day 1 "Not confirmed", never "no risk"', rows[0]);
    check(/Marginal risk \(1 of 5\)/.test(rows[1] || ''), 'Unavailable source: Day 2 still shows what answered', rows[1]);
    check(rows.some((r) => /Days 4-8/i.test(r) && /Not current/i.test(r)), 'Stale source: expired Day 4-8 files are "Not current"', rows.join(' | '));
    check(!rows.some((r) => /^Day 6/i.test(r)), 'Stale source: the expired Day 6 limit is not shown as current');
    check(/Not refreshed recently: last checked/.test(s), 'Stale answer: says when it was last checked');
    check(!(await overflow(o.p)), 'Severe phone: no sideways scroll');
    await shot(o.p, '#officialSpc', 'severe-spc-stale-phone');
    check(!o.errors.length, 'Severe stale: no page errors', o.errors.join('; '));
    await o.ctx.close();
  }
  await browser.close(); server.close();
  console.log(failed ? failed + ' official hazards check(s) failed' : 'all official hazards checks passed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
