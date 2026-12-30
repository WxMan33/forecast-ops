#!/usr/bin/env node
/* Model Blend location switch (simulated network; no request reaches a provider). After the planner moves from CVG to
   Denver, nothing of CVG's forecast may stay on the page under Denver's name while Denver loads: the daily table, the
   chart, the Decision briefing (and its print) and the verification records all clear on a point change, and come back
   only with Denver's own data. A refresh at the same point keeps what is shown. CVG -> Denver -> CVG, with Denver's answer
   held, ends on CVG. Both profiles: commercial (NWS and our point files) and personal (Open-Meteo, simulated).
   Usage: node tools/blend-location-switch-check.js */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const sim = require('../tests/fixtures/source-sim.js'), PS = require('../assets/point-sources.js');
const root = path.resolve(__dirname, '..'), NOW = Date.parse('2026-11-11T20:30:00Z'), CORS = { 'Access-Control-Allow-Origin': '*' };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
const server = http.createServer((req, res) => { const file = path.resolve(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, '').replace(/(^|\/)$/, '$1index.html'));   // the site root is Home
  if (!file.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (e, d) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }); res.end(d); }); });
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };

/* point files moved in time so their run is ageH old at NOW */
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));
const FILES = { nbm: read('docs/beta/points-sample/nbm-sites.json'), gefs: read('docs/beta/points-sample/gefs-sites.json'), ifs: read('tests/fixtures/points-ecmwf/ifs-sites.json') };
function at(m, ageH) { const f = JSON.parse(JSON.stringify(FILES[m])), d = Math.floor((NOW - ageH * 3600e3) / 3600e3) * 3600e3 - Date.parse(f.cycle), mv = (t) => new Date(Date.parse(t) + d).toISOString().slice(0, 16) + 'Z';
  f.cycle = new Date(Date.parse(f.cycle) + d).toISOString().slice(0, 19) + 'Z'; f.generatedAt = new Date(Date.parse(f.cycle) + 3600e3).toISOString().slice(0, 19) + 'Z'; f.times = f.times.map(mv);
  f.points.forEach((p) => Object.values(p.members).forEach((b) => Object.values(b.intervals || {}).forEach((a) => a.forEach((x) => { x.s = mv(x.s); x.e = mv(x.e); }))));
  delete f.sample; return f; }
/* a synthetic RRFS point feed at CVG (schema 1, as feeds/rrfs-cvg.json) */
const RRFS_AT = { lat: 39.04456, lon: -84.67229 };
function rrfsFeed(ageH = 3) { const init = Math.floor((NOW - ageH * 3600e3) / 3600e3) * 3600e3, n = 61, row = (f) => Array.from({ length: n }, (_, i) => f(i));
  const hourly = (d) => ({ temperature_2m: row((i) => 4 + d + Math.sin(i / 4)), precipitation: row(() => 0), snowfall: row(() => 0) }), grid = { lat: RRFS_AT.lat, lon: RRFS_AT.lon, distance: 1, elevation: 270 };
  const members = { deterministic: { hourly: hourly(0), grid } }; for (let m = 1; m <= 5; m++) members[`member0${m}`] = { hourly: hourly(m - 3), grid };
  return { schema: 1, method: 'synthetic', generatedAt: new Date(init + 100 * 60e3).toISOString(), cycle: new Date(init).toISOString(), point: { name: 'CVG', ...RRFS_AT },
    units: { temperature_2m: '°C', precipitation: 'mm', snowfall: 'cm' }, members }; }

const CVG = { name: 'CVG Airport', ...RRFS_AT }, DEN = { name: 'Denver (DEN)', lat: 39.8561, lon: -104.6737 };
/* every request for the Denver point (NWS points/gridpoints, Open-Meteo by latitude) waits while held */
const DEN_URL = /points\/39\.856|gridpoints\/BOU|latitude=39\.856/;

async function open(browser, base, profile) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'America/New_York' });
  const st = { held: null, release: null, errors: [] };
  st.hold = (re = DEN_URL) => { st.re = re; st.held = new Promise((r) => { st.release = r; }); };
  st.free = () => { const r = st.release; st.held = null; st.release = null; if (r) r(); };
  await ctx.route('**/*', async (r) => {
    const u = new URL(r.request().url()), pm = /\/feeds\/points\/([a-z]+)-sites\.json$/.exec(u.pathname);
    if (pm) { const age = { nbm: 4, gefs: 8, ifs: 10 }[pm[1]]; return age ? r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(at(pm[1], age)) }) : r.fulfill({ status: 404, headers: CORS, body: '' }); }
    if (/\/feeds\/rrfs-cvg\.json$/.test(u.pathname)) return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(rrfsFeed()) });
    if (u.origin === base) return r.continue();
    if (u.hostname === 'api.weather.gov' || /(^|\.)open-meteo\.com$/.test(u.hostname)) {
      if (st.held && st.re.test(u.href)) await st.held;
      const a = await sim.answer(u.href, {}, NOW, []).catch(() => null);
      return a && !a.hang ? r.fulfill({ status: a.status, headers: CORS, contentType: 'application/json', body: a.body }).catch(() => {}) : r.fulfill({ status: 404, headers: CORS, body: '' }).catch(() => {}); }
    return r.fulfill({ status: 404, headers: CORS, body: '' });
  });
  await ctx.addInitScript(() => { localStorage.setItem('fo_analytics_optout', '1'); localStorage.setItem('beta_analytics_optout', '1'); });
  const p = await ctx.newPage(); p.on('pageerror', (e) => st.errors.push(e.message));
  await p.clock.install({ time: new Date(NOW - 60000) }); await p.clock.pauseAt(new Date(NOW));
  await p.goto(`${base}/blend.html?data=${profile}&lat=${CVG.lat}&lon=${CVG.lon}&name=${encodeURIComponent(CVG.name)}`);
  return { ctx, p, st };
}
const tick = async (p, ms = 500) => { await p.clock.runFor(ms); await new Promise((r) => setTimeout(r, 40)); };
async function settle(p) { for (let i = 0; i < 160 && await p.evaluate(() => /FETCHING/.test(document.getElementById('dataChip').textContent)); i++) await tick(p, 250); await tick(p, 1500); }
/* what a reader sees: the site name, the daily table, the chart, the briefing heading and day rows, and the records kept */
const view = (p) => p.evaluate(() => { const bv = document.getElementById('briefingView'), rows = [...document.querySelectorAll('#daily tbody tr')];
  return { chip: document.getElementById('dataChip').textContent, site: (document.getElementById('siteName') || {}).textContent || '',
    table: rows.map((r) => r.innerText.replace(/\s+/g, ' ')).join(' | '), forecastRows: rows.filter((r) => /\d+°/.test(r.innerText)).length,
    chart: !!(window.Chart && document.getElementById('chart') && window.Chart.getChart && window.Chart.getChart(document.getElementById('chart'))),
    brief: bv ? (bv.querySelector('h2') || {}).textContent || '' : '', briefDays: bv ? bv.querySelectorAll('#briefDay option').length : 0,
    records: [...new Set(JSON.parse(localStorage.getItem('ops_verify') || '[]').map((r) => r.location && `${r.location.name}@${r.location.lat}`))] }; });

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port, browser = await chromium.launch();
  try {
    for (const profile of ['commercial', 'personal']) {
      const L = (s) => `${profile}: ${s}`;
      { const { ctx, p, st } = await open(browser, base, profile);
        await settle(p); const a = await view(p);
        check(a.forecastRows > 0 && a.brief === CVG.name, L(`CVG loads (${a.forecastRows} forecast rows, briefing "${a.brief}")`));
        /* a refresh at the same point keeps the forecast on screen while it reloads */
        /* (the page may answer a same-point refresh from its forecast cache, so watch the table for any blank moment) */
        await p.evaluate(() => { window.__blank = 0; new MutationObserver(() => { if (/No forecast loaded yet/.test(document.getElementById('daily').textContent)) window.__blank++; }).observe(document.getElementById('daily'), { childList: true, subtree: true });
          document.getElementById('runBtn').click(); }); await settle(p);
        const r = await view(p), blank = await p.evaluate(() => window.__blank);
        check(!blank && r.forecastRows === a.forecastRows && r.brief === CVG.name, L(`refresh at the same point never blanks the forecast (${blank} blank moments, ${r.forecastRows} rows)`));
        /* move to Denver with Denver's answers held */
        st.hold(); await p.evaluate((d) => Ops.setLocation(d), DEN); await tick(p);
        const b = await view(p);
        check(/DENVER/i.test(b.site) && b.forecastRows === 0 && !b.table.includes(a.table.split(' | ')[0]), L(`while Denver loads, no CVG forecast row stays under Denver's name (${b.forecastRows} rows: ${b.table.slice(0, 60)})`));
        check(!b.chart, L('while Denver loads, the chart is cleared'));
        check(b.brief !== DEN.name && b.briefDays === 0, L(`while Denver loads, the Decision briefing shows no forecast under Denver's name (heading "${b.brief}", ${b.briefDays} days)`));
        /* planner actions while loading redraw the page: still nothing of CVG */
        await p.evaluate(() => { const t = [...document.querySelectorAll('#presetTabs .tab')].find((x) => x.getAttribute('aria-selected') !== 'true'); t && t.click(); }); await tick(p);
        const c = await view(p);
        check(c.forecastRows === 0 && c.brief !== DEN.name && c.briefDays === 0, L(`a preset change while Denver loads draws no CVG forecast (${c.forecastRows} rows, briefing "${c.brief}")`));
        check(c.records.every((x) => !x.startsWith(DEN.name)), L(`no verification record is made under Denver's name from CVG's data (${c.records.join(', ')})`));
        st.free(); await settle(p); const d = await view(p);
        check(d.forecastRows > 0 && d.brief === DEN.name && /DENVER/i.test(d.site), L(`Denver's own forecast arrives (${d.forecastRows} rows, briefing "${d.brief}")`));
        check(!st.errors.length, L(`no page errors ${st.errors.join(' | ')}`));
        await ctx.close(); }
      /* CVG -> Denver (held) -> CVG: the last point wins and Denver's late answer never lands */
      { const { ctx, p, st } = await open(browser, base, profile);
        await settle(p); st.hold();
        await p.evaluate((d) => Ops.setLocation(d), DEN); await tick(p);
        await p.evaluate((d) => Ops.setLocation(d), CVG); await settle(p);
        const e = await view(p); check(e.forecastRows > 0 && e.brief === CVG.name && !/DENVER/i.test(e.site), L(`CVG -> Denver -> CVG ends on CVG (briefing "${e.brief}")`));
        st.free(); await tick(p, 3000); const f = await view(p);
        check(f.brief === CVG.name && f.table === e.table, L(`Denver's late answer doesn't replace CVG (briefing "${f.brief}")`));
        check(!st.errors.length, L(`no page errors ${st.errors.join(' | ')}`));
        await ctx.close(); }
    }
  } finally { await browser.close(); server.close(); }
  console.log(failed ? `${failed} FAILED` : 'all location-switch checks pass'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
