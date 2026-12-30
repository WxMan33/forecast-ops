#!/usr/bin/env node
/* AirNow: requested only where it is shown, and credited wherever it is shown (heads-up#88, ws7's independence audit).
   1. Blend and Severe: the Official hazards panel keeps only NWS, SPC, WPC and NHC items, never air quality, so the pages
      make no AirNow request (ThreatsLive.outlookFor(..., { air: false })). The control on the same page calls outlookFor
      with its default (the Threat Map's) and must see the AirNow requests, so the counter is known to work.
   2. Every page: if its rendered text outside the footer names AirNow or an AQI, the footer credits EPA AirNow. The guard is
      shown to fail on a page given AirNow text and no credit.
   Weather answers are synthetic (tests/fixtures/source-sim.js); AirNow answers are empty; nothing reaches a provider.
   Usage: node tools/airnow-credit-check.js */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const sim = require('../tests/fixtures/source-sim.js');
const root = path.resolve(__dirname, '..');
const NOW = Date.parse('2026-11-11T13:30:00Z');
const CORS = { 'Access-Control-Allow-Origin': '*' };
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => { const f = path.resolve(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, '') || 'index.html');
  if (!f.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); res.end(d); }); });
/* every page a visitor reaches (basemap-preview.html is a development page) */
const PAGES = fs.readdirSync(root).filter((f) => f.endsWith('.html') && f !== 'basemap-preview.html').sort();
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
/* AirNow, as threats-feeds.js and threats-live.js ask it: the ArcGIS AirNow layers, the AirNow files host, or the site's
   own /airnow-area proxy */
const isAirNow = (u) => (u.hostname === 'services.arcgis.com' && /Air(%20| )?Now|AirNow/i.test(u.pathname)) || /(^|\.)airnow(tech)?\.(gov|org)$/.test(u.hostname) || /\/airnow-area\b/.test(u.pathname);

async function open(browser, base, page, { airnow = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'America/New_York' });
  const st = { airnow: [], alerts: [], errors: [] };
  await ctx.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.origin === base) return r.continue();
    if (isAirNow(u)) { st.airnow.push(u.hostname + u.pathname.slice(0, 60)); const a = airnow && airnow(u);
      return r.fulfill({ status: 200, headers: CORS, contentType: a ? a.type : 'application/json', body: a ? a.body : '{"features":[]}' }); }
    if (u.hostname === 'api.weather.gov') {
      /* the alerts lookup by point: NWS answers 400 unless point is "lat,lon" (ws13's gate: a cache-key suffix in the URL
         lost Blend's and Severe's live warnings), so the simulator does too */
      if (u.pathname === '/alerts/active' && u.searchParams.has('point')) { const pt = u.searchParams.get('point'); st.alerts.push(pt);
        if (!/^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(pt)) return r.fulfill({ status: 400, headers: CORS, contentType: 'application/problem+json', body: JSON.stringify({ title: 'Bad Request', detail: 'Invalid point' }) }); }
      const a = await sim.answer(u.href, {}, NOW, []).catch(() => null);
      if (a && !a.hang) return r.fulfill({ status: a.status, headers: { ...CORS, ...(a.headers || {}) }, contentType: 'application/json', body: a.body });
    }
    return r.fulfill({ status: 503, headers: CORS, body: '' });
  });
  await ctx.addInitScript(() => { localStorage.setItem('beta_analytics_optout', '1'); localStorage.setItem('fo_analytics_optout', '1'); localStorage.setItem('ops_cvg_default_v1', 'true');
    window.addEventListener('ops:official-hazards', () => { window.__ohDone = true; }); });
  const p = await ctx.newPage(); p.on('pageerror', (e) => st.errors.push(e.message));
  await p.goto(`${base}/${page}`);
  return { ctx, p, st };
}
/* the guard: rendered text outside the footer that names AirNow or an AQI needs an AirNow credit in that document's footer
   or the page's own. Same-origin frames count (Home embeds the Threat Map in an iframe): each is read as its own document */
const docGap = () => { const foot = document.querySelector('footer.foot'), text = [...document.body.children].filter((e) => e !== foot).map((e) => e.innerText || '').join(' ');
  return { shown: /AirNow|\bAQI\b/.test(text), credited: !!foot && /AirNow/.test(foot.innerText), sample: (text.match(/.{0,40}(AirNow|\bAQI\b).{0,40}/) || [''])[0] }; };
async function gap(p) {
  const top = await p.evaluate(docGap), out = { ...top, frames: [] };
  for (const f of p.frames()) { if (f === p.mainFrame() || !f.url().startsWith(new URL(p.url()).origin)) continue;
    const g = await f.evaluate(docGap).catch(() => null); if (g) out.frames.push({ url: f.url().replace(/^.*\//, ''), ...g }); }
  const frameGap = out.frames.some((g) => g.shown && !g.credited && !top.credited);
  return { ...out, shown: top.shown || out.frames.some((g) => g.shown), gap: (top.shown && !top.credited) || frameGap,
    credited: top.credited || out.frames.every((g) => !g.shown || g.credited), sample: top.sample || (out.frames.find((g) => g.shown) || {}).sample || '' };
}
/* bring every lazy part (Home's embedded Threat Map) into view, then let it load */
async function settle(p) { await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); } });
  await p.waitForTimeout(3000); }

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  try {
    /* 1. Blend and Severe: the panel loads, no AirNow request; the control on the same page does ask AirNow */
    for (const page of ['blend.html', 'severe.html']) {
      const { ctx, p, st } = await open(browser, base, page);
      let done = false; for (let i = 0; i < 80 && !done; i++) { done = await p.evaluate(() => !!window.__ohDone || /not|unavailable|could/i.test(((document.getElementById('ohStatus') || document.getElementById('officialSpc') || {}).textContent) || '')); if (!done) await p.waitForTimeout(250); }
      await p.waitForTimeout(1500);
      check(done, `${page}: the Official hazards panel loaded or reported (${done})`);
      check(st.airnow.length === 0, `${page}: no AirNow request (${st.airnow.join(', ') || 'none'})`);
      check(st.alerts.length > 0 && st.alerts.every((x) => /^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(x)), `${page}: the NWS alerts lookup asks for the plain point "lat,lon", so live warnings still load (${[...new Set(st.alerts)].join(' ; ') || 'no alerts request'})`);
      const n = await p.evaluate(async () => { await window.ThreatsLive.outlookFor(39.0446, -84.6723); return true; }).catch((e) => e.message);
      await p.waitForTimeout(500);
      check(n === true && st.airnow.length >= 2, `${page}: control: outlookFor with its default (the Threat Map's) asks AirNow, so the counter sees it (${st.airnow.length})`);
      check(!st.errors.length, `${page}: no page errors (${st.errors.join(' | ')})`);
      await ctx.close();
    }
    /* 2. the guard on every page */
    for (const page of PAGES) {
      const { ctx, p } = await open(browser, base, page); await settle(p);
      const g = await gap(p);
      check(!g.gap, `${page}${g.frames.length ? ` (+ frame ${g.frames.map((f) => f.url).join(', ')})` : ''}: AirNow ${g.shown ? `shown ("${g.sample.trim()}") and ${g.credited ? 'credited in the footer' : 'NOT credited'}` : 'not shown'}`);
      await ctx.close();
    }
    /* 2a. Home embeds the Threat Map (embed=1 drops the frame's footer): Home's footer carries the Threat Map's own credit,
       word for word, so the two can't drift apart */
    { const credit = /<body[^>]*data-credit="([^"]*)"/.exec(fs.readFileSync(path.join(root, 'threats.html'), 'utf8'))[1].replace(/^Data: /, '');
      const { ctx, p } = await open(browser, base, 'index.html'); await p.waitForTimeout(1500);
      const foot = await p.evaluate(() => (document.querySelector('footer.foot .foot-extra') || {}).textContent || '');
      check(foot === 'Weather threats card: ' + credit && /EPA AirNow/.test(foot), `index.html: the footer credits the embedded Threat Map's sources as threats.html does ("${foot}")`);
      await ctx.close(); }
    /* 2c. AirNow data itself, not just a source name (ws7's note, heads-up#84 8227982683): a SYNTHETIC "Unhealthy" AirNow
       forecast for today (not a real forecast) for CVG's reporting area. Home's embedded Threat Map shows it in its 7-day
       panel; the guard sees that text in the frame and finds Home's footer credit; with the credit taken away it fails */
    { const day = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: '2-digit', month: '2-digit', day: '2-digit' }).format(new Date()); // MM/DD/YY
      const dat = `${day}|${day}||EST|1|F|Y|Cincinnati|OH|39.1000|-84.5100|PM2.5|160|Unhealthy|No||Synthetic test agency (not a forecast)`;
      const airnow = (u) => /AirNow_National_Air_Quality_Index/.test(decodeURIComponent(u.pathname)) ? { type: 'application/json', body: JSON.stringify({ features: [{ attributes: { RAName: 'Cincinnati', RACode: 'OH001' } }] }) }
        : u.hostname === 'files.airnowtech.org' ? { type: 'text/plain', body: dat + '\n' } : null;
      const { ctx, p } = await open(browser, base, 'index.html', { airnow }); await settle(p);
      const frame = () => p.frames().find((f) => /threats\.html/.test(f.url()));
      let seen = ''; for (let i = 0; i < 60 && !seen; i++) { const f = frame(); seen = f ? await f.evaluate(() => ((document.body.innerText || '').match(/Air quality: Unhealthy[^\n]*/) || [''])[0]).catch(() => '') : ''; if (!seen) await p.waitForTimeout(250); }
      const g1 = await gap(p);
      await p.evaluate(() => { const x = document.querySelector('footer.foot .foot-extra'); if (x) x.remove(); });
      const g2 = await gap(p);
      /* the guard's own pattern (docGap) matches the data line by itself, not only the panel's static source list */
      check(/AQI 160/.test(seen) && /AirNow|\bAQI\b/.test(seen) && !g1.gap && g1.credited, `index.html: a synthetic Unhealthy AirNow forecast shows in the embedded Threat Map ("${seen}") and Home's footer credits it`);
      check(g2.gap, `index.html: with Home's AirNow credit taken away, the guard catches the AirNow data in the frame (${g2.gap})`);
      await ctx.close(); }
    /* 2b. the guard fails when it should: Blend given AirNow text and no credit, then with the credit */
    { const { ctx, p } = await open(browser, base, 'blend.html'); await p.waitForTimeout(1500);
      await p.evaluate(() => { const d = document.createElement('p'); d.textContent = 'Air quality: Unhealthy (AQI 160), AirNow forecast'; document.querySelector('.main').append(d); });
      const g1 = await gap(p);
      await p.evaluate(() => { document.querySelector('footer.foot .foot-attribution').append(' · Air quality: EPA AirNow'); });
      const g2 = await gap(p);
      check(g1.gap && !g2.gap, `guard: AirNow text without a credit is caught (${g1.gap}), and passes once the footer credits AirNow (${!g2.gap})`);
      await ctx.close(); }
  } finally { await browser.close(); server.close(); }
  console.log(failed ? `${failed} AirNow check(s) failed` : 'ok - AirNow requested only where shown, and credited where shown');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
