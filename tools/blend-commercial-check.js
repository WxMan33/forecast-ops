#!/usr/bin/env node
/* Model Blend on the commercial profile (preview, ?data=commercial): the page reads the NWS forecast and our own point
   files (assets/point-sources.js) and makes no Open-Meteo request of any kind; every other host is blocked and counted.
   The source line names each source used (with its run) and each one left out with the reason; nothing is silently
   replaced. Cases: a point at CVG airport (NOAA NBM and GEFS sample files, the ECMWF IFS fixture, a synthetic RRFS feed;
   GFS, ECMWF ENS and AIFS not published), a downtown point with no site within 3 km (NWS only), and the personal profile
   as a control that proves the counter sees Open-Meteo requests. NWS weather is synthetic (tests/fixtures/source-sim.js);
   the IFS fixture is a real ECMWF open-data run (Dec 27 12Z, CC BY 4.0) moved in time.
   Usage: node tools/blend-commercial-check.js */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const sim = require('../tests/fixtures/source-sim.js'), PS = require('../assets/point-sources.js');
const root = path.resolve(__dirname, '..'), NOW = Date.parse('2026-11-11T20:30:00Z'), CORS = { 'Access-Control-Allow-Origin': '*' };
/* the commercial allowlist: NWS and our own files, plus the official-hazard panels' public US-government sources (SPC, NWS map
   services, NWPS water, RCC-ACIS climate) and EPA AirNow's own ArcGIS layers */
const ALLOWED = [/^api\.weather\.gov$/, /^wxman33\.github\.io$/, /^raw\.githubusercontent\.com$/, /^www\.spc\.noaa\.gov$/, /^mapservices\.weather\.noaa\.gov$/,
  /^api\.water\.noaa\.gov$/, /^data\.rcc-acis\.org$/,
  /^tiles\.openfreemap\.org$/];   // base-map tiles for the Threat Map embedded on Home (free for commercial use, OpenStreetMap data, ODbL)
const AIRNOW = (u) => u.hostname === 'services.arcgis.com' && u.pathname.startsWith('/cJ9YHowT8TU7DUyn/');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
const server = http.createServer((req, res) => { const file = path.resolve(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, '').replace(/(^|\/)$/, '$1index.html'));   // the site root is Home
  if (!file.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (e, d) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }); res.end(d); }); });
/* every word a reader can see, with each fold opened; the source line's own "no Open-Meteo" is the one allowed mention */
const meteoWords = (p) => p.evaluate(() => { document.querySelectorAll('details').forEach((d) => { d.open = true; });
  return (document.body.innerText.replace(/\bno Open-Meteo/gi, '').match(/[^.\n]*Open-Meteo[^.\n]*/gi) || []).map((x) => x.trim()); });
/* the footer credit as a reader sees it */
const footCredit = (p) => p.evaluate(() => (document.querySelector('.foot-attribution') || {}).innerText || '');
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };

/* point files moved in time so their run is ageH old at NOW */
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));
const FILES = { nbm: read('docs/beta/points-sample/nbm-sites.json'), gefs: read('docs/beta/points-sample/gefs-sites.json'), ifs: read('tests/fixtures/points-ecmwf/ifs-sites.json') };
function at(m, ageH) { const f = JSON.parse(JSON.stringify(FILES[m])), d = Math.floor((NOW - ageH * 3600e3) / 3600e3) * 3600e3 - Date.parse(f.cycle), mv = (t) => new Date(Date.parse(t) + d).toISOString().slice(0, 16) + 'Z';
  f.cycle = new Date(Date.parse(f.cycle) + d).toISOString().slice(0, 19) + 'Z'; f.generatedAt = new Date(Date.parse(f.cycle) + 3600e3).toISOString().slice(0, 19) + 'Z'; f.times = f.times.map(mv);
  f.points.forEach((p) => Object.values(p.members).forEach((b) => Object.values(b.intervals || {}).forEach((a) => a.forEach((x) => { x.s = mv(x.s); x.e = mv(x.e); }))));
  delete f.sample; return f; }
/* a SYNTHETIC NBM run out to 11 days (labelled; not a forecast): the 4 h old sample with 6-hourly steps added past its
   7-day end, as NBM's own file runs, so the axis has a file reaching past the NWS grid */
function longNbm() { const f = at('nbm', 4), last = Date.parse(f.times[f.times.length - 1]), end = Date.parse(f.cycle) + 264 * 3600e3, add = [];
  for (let m = last + 6 * 3600e3; m <= end; m += 6 * 3600e3) add.push(new Date(m).toISOString().slice(0, 16) + 'Z');
  f.points.forEach((p) => Object.values(p.members).forEach((b) => Object.keys(b.hourly).forEach((k) => { const a = b.hourly[k]; b.hourly[k] = a.concat(add.map(() => a[a.length - 1])); })));
  f.times = f.times.concat(add); f.synthetic = 'NBM run extended to 11 days for tools/blend-commercial-check.js'; return f; }
/* a synthetic RRFS point feed at CVG (schema 1, as feeds/rrfs-cvg.json) */
const RRFS_AT = { lat: 39.04456, lon: -84.67229 };
function rrfsFeed(ageH = 3) { const init = Math.floor((NOW - ageH * 3600e3) / 3600e3) * 3600e3, n = 61, row = (f) => Array.from({ length: n }, (_, i) => f(i));
  const hourly = (d) => ({ temperature_2m: row((i) => 4 + d + Math.sin(i / 4)), precipitation: row(() => 0), snowfall: row(() => 0) }), grid = { lat: RRFS_AT.lat, lon: RRFS_AT.lon, distance: 1, elevation: 270 };
  const members = { deterministic: { hourly: hourly(0), grid } }; for (let m = 1; m <= 5; m++) members[`member0${m}`] = { hourly: hourly(m - 3), grid };
  return { schema: 1, method: 'synthetic', generatedAt: new Date(init + 100 * 60e3).toISOString(), cycle: new Date(init).toISOString(), point: { name: 'CVG', ...RRFS_AT },
    units: { temperature_2m: '°C', precipitation: 'mm', snowfall: 'cm' }, members }; }

/* a SYNTHETIC hrrr-sites file (labelled; not a forecast): CVG, DEN and the three airports around CVG, as
   tools/points/points.json lists them for HRRR, with fog at Lunken (LUK) from 4 to 8 AM Eastern the next morning */
function hrrrFile() { const H = 3600e3, init = Math.floor((NOW - 2.5 * H) / (6 * H)) * 6 * H, n = 49, t = Array.from({ length: n }, (_, i) => new Date(init + i * H).toISOString().slice(0, 16) + 'Z');
  const fog = (i) => { const m = init + i * H; return m >= Date.parse('2026-11-12T09:00Z') && m <= Date.parse('2026-11-12T13:00Z'); };
  const S = [['cvg', 39.04456, -84.67229], ['den', 39.8561, -104.6737], ['luk', 39.10583, -84.41583], ['hao', 39.36121, -84.52061], ['mwo', 39.531, -84.3953]];
  return { schema: 2, method: 'synthetic', note: 'SYNTHETIC test file, not a forecast', model: 'hrrr', cycle: new Date(init).toISOString().slice(0, 19) + 'Z', generatedAt: new Date(init + 2.3 * H).toISOString().slice(0, 19) + 'Z',
    license: 'public-domain', attribution: 'NOAA/NCEP HRRR (synthetic test values)', times: t, units: { visibility: 'm', temperature_2m: '°C', dew_point_2m: '°C', precipitation: 'mm', snowfall: 'cm' },
    points: S.map(([id, lat, lon]) => ({ id, name: id.toUpperCase(), lat, lon, grid: { index: 1, lat, lon, dist_km: 1 }, members: { deterministic: { hourly: {
      visibility: t.map((_, i) => (id === 'luk' && fog(i) ? 800 : 16000)), temperature_2m: t.map(() => 2), dew_point_2m: t.map(() => 1.5), precipitation: t.map(() => 0), snowfall: t.map(() => 0) } } } })) }; }

/* SYNTHETIC GEFS and ENS files with the Broadcast PoP ring (labelled; not a forecast): the CVG site and its eight 80-km
   ring points, 3 h precipitation windows, 40% of ENS and 20% of GEFS members wet from 10 AM to 1 PM Eastern on Nov 12 */
const BP = require('../assets/broadcast-pop.js');
function ringFile(model, n, wetShare) { const H = 3600e3, cycle = Date.parse('2026-11-11T12:00Z'), iso = (m) => new Date(m).toISOString().slice(0, 16) + 'Z', s0 = Date.parse('2026-11-12T15:00Z');
  const dirs = ['sw', 's', 'se', 'w', 'e', 'nw', 'n', 'ne'], g = BP.grid(RRFS_AT), pts = g.map((p, i) => (i === 4 ? { id: 'cvg', ...RRFS_AT } : { id: 'cvg-r' + dirs[i < 4 ? i : i - 1], ...p }));
  const keys = Array.from({ length: n }, (_, i) => (model === 'gefs' && i === 0 ? 'control' : `member${String(model === 'gefs' ? i : i + 1).padStart(2, '0')}`));
  return { schema: 2, method: 'synthetic', note: 'SYNTHETIC test file, not a forecast', model, cycle: iso(cycle).replace('Z', ':00Z'), generatedAt: iso(cycle + 5 * H).replace('Z', ':00Z'), license: model === 'ens' ? 'CC-BY-4.0' : 'public-domain', attribution: model === 'ens' ? '© ECMWF, ECMWF open data (CC BY 4.0), source www.ecmwf.int (synthetic test values)' : 'NOAA GEFS (synthetic test values)',
    units: { precipitation: 'mm', temperature_2m: '°C' }, times: Array.from({ length: 57 }, (_, i) => iso(cycle + i * 3 * H)),
    points: pts.map((p) => ({ ...p, name: p.id, members: Object.fromEntries(keys.map((k, m) => [k, { hourly: { precipitation: Array(57).fill(null), ...(p.id === 'cvg' ? { temperature_2m: Array(57).fill(5) } : {}) }, intervals: { precipitation:
      Array.from({ length: 56 }, (_, i) => cycle + i * 3 * H).map((s) => ({ s: iso(s), e: iso(s + 3 * H), v: s === s0 && m < Math.round(n * wetShare) ? 1 : 0 })) } }])) })) }; }

async function open(browser, base, where, { profile = 'commercial', hrrr = false, ring = false, page = 'blend.html', nbm = null, preset = null, stored = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'America/New_York' });
  const st = { meteo: 0, outside: {}, points: {}, errors: [] };
  await ctx.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    const pm = /\/feeds\/points\/([a-z]+)-sites\.json$/.exec(u.pathname);
    if (pm) { st.points[pm[1]] = (st.points[pm[1]] || 0) + 1; const age = { nbm: 4, gefs: 8, ifs: 10 }[pm[1]];
      if (ring && (pm[1] === 'ens' || pm[1] === 'gefs')) return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(ringFile(pm[1], pm[1] === 'ens' ? 50 : 31, pm[1] === 'ens' ? .4 : .2)) });
      if (pm[1] === 'nbm' && nbm) return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(nbm) });
      if (pm[1] === 'hrrr' && hrrr) return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(hrrrFile()) });
      return age ? r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(at(pm[1], age)) }) : r.fulfill({ status: 404, headers: CORS, body: '' }); }
    if (/\/feeds\/rrfs-cvg\.json$/.test(u.pathname)) return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(rrfsFeed()) });
    if (/\/data\/trends\//.test(u.pathname)) st.trends = (st.trends || 0) + 1;   // the CVG trend archive (built from Open-Meteo runs)
    if (u.origin === base) return r.continue();
    if (/(^|\.)open-meteo\.com$/.test(u.hostname)) { st.meteo++;
      if (profile === 'personal') { const a = await sim.answer(u.href, {}, NOW, []).catch(() => null); if (a && !a.hang) return r.fulfill({ status: a.status, headers: CORS, contentType: 'application/json', body: a.body }); }
      return r.abort(); }
    if (!ALLOWED.some((x) => x.test(u.hostname)) && !AIRNOW(u)) { st.outside[u.hostname] = (st.outside[u.hostname] || 0) + 1; return r.abort(); }
    if (u.hostname === 'api.weather.gov') { const a = await sim.answer(u.href, {}, NOW, []).catch(() => null);
      return a ? r.fulfill({ status: a.status, headers: CORS, contentType: 'application/json', body: a.body }) : r.fulfill({ status: 404, headers: CORS, body: '' }); }
    return r.fulfill({ status: 404, headers: CORS, body: '' });
  });
  await ctx.addInitScript(() => { localStorage.setItem('fo_analytics_optout', '1'); localStorage.setItem('beta_analytics_optout', '1'); });
  /* a returning visitor who chose a preset (the one-time default installers in ops.js and blend.js already ran) */
  if (preset) await ctx.addInitScript(([pr, id]) => { if (localStorage.getItem('ops_blend_preset')) return; localStorage.setItem('ops_near48_default_v1', 'true'); localStorage.setItem('ops_scoped_default_version', JSON.stringify(id));
    localStorage.setItem('ops_blend_cfg_v', '3'); localStorage.setItem('ops_blend_preset', JSON.stringify(pr)); }, [preset, require('../assets/ops-core.js').blend.CUSTOM_DEFAULTS.id]);
  /* a returning visitor's saved settings, written once before the first load (not again on reload) */
  if (stored) await ctx.addInitScript((kv) => { if (localStorage.getItem('__seeded')) return; localStorage.setItem('__seeded', '1');
    for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, JSON.stringify(v)); }, stored);
  const p = await ctx.newPage(); p.on('pageerror', (e) => st.errors.push(e.message));
  await p.clock.install({ time: new Date(NOW - 60000) }); await p.clock.pauseAt(new Date(NOW));
  await p.goto(`${base}/${page === 'index.html' ? '' : page}?${profile ? `data=${profile}&` : ''}lat=${where.lat}&lon=${where.lon}&name=${encodeURIComponent(where.name)}`);
  if (page === 'index.html') {   /* Home: wait for its source line, then read it and the first period card */
    for (let i = 0; i < 120 && !(await p.evaluate(() => (document.getElementById('sumMsg') || {}).textContent || '').catch(() => '')); i++) { await p.clock.runFor(250); await new Promise((r) => setTimeout(r, 40)); }
    await p.clock.runFor(2000);
    const t = await p.evaluate(() => ({ msg: document.getElementById('sumMsg').textContent, card: (document.querySelector('#days .daycard') || {}).innerText || '',
      tiles: [...document.querySelectorAll('[data-status]')].map((e) => e.textContent.trim()).join(' | ') }));
    return { ctx, p, st, t };
  }
  for (let i = 0; i < 120 && !(await p.evaluate(() => /In use: /.test(document.body.textContent) && !/Requesting/.test(document.getElementById('runMsg').textContent)).catch(() => false)); i++) {
    await p.clock.runFor(250); await new Promise((r) => setTimeout(r, 40)); }
  await p.clock.runFor(2000);
  const t = await p.evaluate(() => ({ msg: document.getElementById('runMsg').textContent, body: document.body.textContent.replace(/\s+/g, ' '),
    use: ((document.getElementById('recipeNote') || {}).textContent || '').replace(/\s+/g, ' ').replace(/^.*?In use: /, '').replace(/\. .*$/, '') }));
  return { ctx, p, st, t };
}

(async () => {
  /* the module on its own: a missing file is named, never filled from elsewhere */
  { const B = { ms: [NOW], models: {} }, P = require('../assets/ops-point.js');
    const got = PS.assemble(B, { files: PS.SOURCES.map(() => ({ error: true, httpStatus: 404 })), RF: null, where: { lat: 39.1, lon: -84.5 }, params: {}, P, now: NOW });
    check(got.used.length === 0 && got.missing.length === PS.SOURCES.length + 2 && got.missing.some((m) => m.id === 'rrfs_ens') && got.missing.every((m) => m.why) && Object.keys(B.models).length === 0,
      `module: every source unpublished -> nothing used, each named with a reason (${got.missing.map((m) => m.why).join('; ')})`);
    check(PS.SOURCES.every((s) => require('../assets/ops-core.js').config.blend.models.concat(require('../assets/ops-core.js').config.blend.extra).some((m) => m.id === s.id)),
      'module: every point source takes a slot the Model Blend already has (no new weight)'); }

  /* 3- and 6-hourly files count toward daily highs and lows (#84 8196405068, Option A): the real IFS run (3-hourly, 6-hourly
     after f144) at CVG gives a high and low on every whole local day it covers, days 3-7 included, from its own samples
     plus linear hours between them; precipitation is never filled */
  { const P = require('../assets/ops-point.js'), C = require('../assets/ops-core.js'), f = FILES.ifs, cyc = Date.parse(f.cycle), tz = 'America/New_York', H = 3600e3;
    const ms = []; for (let m = cyc; m <= Date.parse(f.times.at(-1)); m += H) ms.push(m);
    const B = { ms, times: ms.map((m) => C.time.toLocal(m, tz)), tz, models: {} }, k = PS.SOURCES.findIndex((s) => s.file === 'ifs');
    const got = PS.assemble(B, { files: PS.SOURCES.map((_, j) => (j === k ? f : null)), where: RRFS_AT, params: C.config.blend.params, P, now: Date.parse(f.generatedAt) }), md = B.models.ecmwf_ifs025;
    const days = C.time.dayGroups(B.times).filter((d) => d.idx.length === 24 && B.ms[d.idx[0]] === C.time.toUtc(d.k + 'T00:00', tz));
    const hl = days.map((d) => ({ k: d.k, hi: C.blend.sourceValue(md, 'temperature_2m', 'max', d.idx, B), lo: C.blend.sourceValue(md, 'temperature_2m', 'min', d.idx, B) }));
    const d37 = hl.slice(1, 6);
    check(md && d37.length === 5 && d37.every((x) => x.hi && x.lo && x.lo.v <= x.hi.v), `IFS 3/6-hourly: a high and low on days 3-7 at CVG (${hl.map((x) => `${x.k.slice(5)} ${x.hi ? x.hi.v.toFixed(0) : '-'}/${x.lo ? x.lo.v.toFixed(0) : '-'}`).join(', ')})`);
    const src = new Set(f.times.map(Date.parse)), T = md.h.temperature_2m;
    check(T.every((v, i) => v == null || src.has(B.ms[i]) || md.interpolated.temperature_2m.includes(B.ms[i])) && md.h.precipitation.every((v, i) => v == null || src.has(B.ms[i])),
      'IFS 3/6-hourly: every hour off the run\'s steps is a flagged temperature fill; no precipitation is filled');
    check(got.used[0].interpolated && /between 3- and 6-hourly model steps, temperature, dew point and wind are interpolated; precipitation is not/.test(PS.summary(got, true)), 'IFS 3/6-hourly: the source line says which fields are interpolated'); }

  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port, browser = await chromium.launch();
  try {
    { const { ctx, p, st, t } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' });
      check(st.meteo === 0, `CVG airport: no Open-Meteo request (${st.meteo})`);
      { const w = await meteoWords(p); check(!w.length, `CVG airport: no Open-Meteo credit or wording anywhere on the page, folds open (${w.join(' | ')})`); }
      { const f = await footCredit(p); check(/National Weather Service/.test(f) && /NOAA model data/.test(f) && /ECMWF open data, © ECMWF, CC BY 4\.0/.test(f),
        `CVG airport: the footer credits the NWS, NOAA and, with the IFS file in use, ECMWF (${f})`); }
      check(await p.evaluate(() => !!document.querySelector('#modelTrendCard .trend-archive-off') && /not shown on the public page/.test(document.querySelector('#modelTrendCard').textContent)),
        'CVG airport: the model run archive says it is not shown on the public page');
      check(!st.trends, `CVG airport: the trend archive, built from Open-Meteo runs, is not loaded (${st.trends || 0} requests)`);
      check(!Object.keys(st.outside).length, `CVG airport: no request outside NWS and our own files (${JSON.stringify(st.outside)})`);
      check(/^Commercial profile \(preview\): NWS, NOAA and ECMWF open data only, no Open-Meteo/.test(t.msg), `CVG airport: the source line says the profile (${t.msg.slice(0, 90)})`);
      check(/used: NWS forecast grid, NBM \S+ \S+Z, GEFS \S+ \S+Z \(31 members\), ECMWF IFS \S+ \S+Z, RRFS \S+ \S+Z, RRFS ensemble \S+ \S+Z \(5 members\)/.test(t.msg), `CVG airport: NWS, NBM, GEFS (31), ECMWF IFS and RRFS (+5) used, each with its run (${(t.msg.match(/used: [^·]*/) || ['?'])[0]})`);
      check(/not used: GFS \(not published yet\), ECMWF ENS \(not published yet\), ECMWF AIFS \(not published yet\)/.test(t.msg), `CVG airport: unpublished GFS, ECMWF ENS and AIFS are named, not replaced (${(t.msg.match(/not used: [^·]*/) || ['?'])[0]})`);
      check(['NWS point forecast', 'NBM', 'GEFS', 'ECMWF IFS', 'RRFS 3 km', 'RRFS ensemble (5 members)'].every((n) => t.use.includes(n + ' ×')) && !/ECMWF AIFS|ECMWF ENS|GFS ×|HRRR/.test(t.use),
        `CVG airport: the recipe uses exactly the sources present (In use: ${t.use})`);
      { const rn = await p.evaluate(() => document.getElementById('recipeNote').textContent.replace(/\s+/g, ' '));
        /* a new visitor lands on Custom: the weighted models with no data on this profile are named, not dropped silently */
        check(/Not in the commercial blend here yet, so left out and the rest renormalised: [^.]*ECMWF ENS[^.]*ICON[^.]*\./.test(rn) && !/left out[^.]*(NBM|GEFS|ECMWF IFS|NWS point)/.test(rn),
          `CVG airport, Custom: weighted models without data here are named as left out (${(rn.match(/Not in the commercial[^.]*\./) || ['none'])[0]})`); }
      { const q = await p.evaluate(() => [...document.querySelectorAll('[data-qpf-range]')].map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
        /* GEFS and IFS give precipitation in 3- or 6-hourly windows; a day whose windows cross midnight shows its range (#84, ws0),
           never a prorated number, and never NaN */
        check(q.length > 0 && q.every((x) => /^(counting the 3\/6-h window models: )?\d+\.\d\d(–\d+\.\d\d)?"†?$/.test(x)) && !q.some((x) => /NaN/.test(x)), `CVG airport: days with 3/6-hourly model windows show a precipitation range, labelled where a number sits beside it (${q.slice(0, 6).join(' | ') || 'none'})`); }
      check(['nbm', 'gfs', 'gefs', 'ifs', 'ens', 'aifs', 'hrrr'].every((m) => st.points[m] === 1), `CVG airport: each point file asked once (${JSON.stringify(st.points)})`);
      check(!st.errors.length, `CVG airport: no page errors ${st.errors.join(' | ')}`);
      await ctx.close(); }
    { const { ctx, p, st, t } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' }, { preset: 'preferred' });
      /* Brad's first-48 h temperature weights on the commercial preferred preset (#84 8196485041), each model with data named with
         its weight, the rest named as left out (renormalised); no "no extra temperature multiplier" claim */
      { const rn = await p.evaluate(() => document.getElementById('recipeNote').textContent.replace(/\s+/g, ' '));
        check(/First 48 h, 2 m temperature \(Brad's weights\): NWS point forecast ×4\.75, NBM ×3, RRFS 3 km ×2\.5, RRFS ensemble \(5 members\) ×1\.5, ECMWF IFS ×1, GEFS ×0\.75\./.test(rn)
          && /Not in the commercial blend here yet, so left out and the rest renormalised: ECMWF ENS, HRRR \(48 h\), ECMWF AIFS, ICON, GEM, UKMO, Météo-France, GFS\./.test(rn)
          && /Other variables, and temperature after 48 h, use the weights above\./.test(rn) && !/No extra temperature multiplier/.test(rn), `CVG airport: the recipe names Brad's first-48 h temperature weights and what is left out (${(rn.match(/First 48 h[^]*?above\./) || [rn.slice(0, 200)])[0]})`); }
      check(/^NWS point forecast ×3, GEFS ×0\.75, RRFS ensemble \(5 members\) ×1\.25, ECMWF IFS ×1\.25, NBM ×2, RRFS 3 km ×1\.5$/.test(t.use), `preferred: "In use" lists the preset's own weights, not the first-48 h temperature ones (${t.use})`);
      check(st.meteo === 0 && !st.errors.length, `preferred: no Open-Meteo request, no page errors ${st.errors.join(' | ')}`);
      await ctx.close(); }
    /* v3 -> v4 (Brad's first-48 h temperature weights, #84): a visitor still on v3's untouched first-48 h temperature default gets
       v4's; one who edited it keeps the edit; near, far, the preset and the scope stay as they were in both cases */
    { const OC = require('../assets/ops-core.js'), B = OC.blend, SRC = [...OC.config.blend.extra, ...OC.config.blend.models], def = B.defaultProfiles(SRC);
      const v3 = () => ({ near: def.near, far: def.far, nearTemp: Object.fromEntries(SRC.map((m) => { const w = B.CUSTOM_DEFAULTS_V3.nearTemp[m.id] || 0; return [m.id, { on: w > 0, w: w || m.w || 0 }]; })) });
      const edited = v3(); edited.nearTemp.gfs_hrrr = { on: true, w: 1.75 };
      for (const [name, prof] of [['untouched v3', v3()], ['edited v3', edited]]) {
        const { ctx, p, st } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' }, { stored: { ops_near48_default_v1: true, ops_scoped_default_version: B.CUSTOM_DEFAULTS_V3.id,
          ops_blend_cfg_v: 3, ops_blend_preset: 'custom', ops_blend_weight_scope: 'near', ops_blend_period_weights_v1: prof } });
        const got = await p.evaluate(() => Object.fromEntries(['ops_scoped_default_version', 'ops_blend_preset', 'ops_blend_weight_scope', 'ops_blend_period_weights_v1'].map((k) => [k, JSON.parse(localStorage.getItem(k))])));
        const want = name === 'untouched v3' ? B.scopeWeights(def.nearTemp) : B.scopeWeights(prof.nearTemp), have = B.scopeWeights(got.ops_blend_period_weights_v1.nearTemp);
        check(got.ops_scoped_default_version === B.CUSTOM_DEFAULTS.id && JSON.stringify(have) === JSON.stringify(want)
          && JSON.stringify(got.ops_blend_period_weights_v1.near) === JSON.stringify(prof.near) && JSON.stringify(got.ops_blend_period_weights_v1.far) === JSON.stringify(prof.far)
          && got.ops_blend_preset === 'custom' && got.ops_blend_weight_scope === 'near' && !st.errors.length,
          `${name}: first-48 h temperature weights ${name === 'untouched v3' ? 'become v4 (NWS ×4.75)' : 'keep the edit (HRRR ×1.75)'}; near, far, preset and scope unchanged (${JSON.stringify(have)}; ${got.ops_scoped_default_version}; ${got.ops_blend_preset}/${got.ops_blend_weight_scope}) ${st.errors.join(' | ')}`);
        await ctx.close(); } }
    { const { ctx, st, t } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' }, { hrrr: true });
      check(st.meteo === 0 && !Object.keys(st.outside).length, `CVG airport + HRRR file: still no Open-Meteo or outside request (${st.meteo})`);
      check(!/HRRR visibility \(/.test(t.msg) && /ECMWF IFS 9 km visibility \(not in ECMWF open data\)/.test(t.msg), `CVG airport + HRRR file: HRRR visibility used; IFS visibility named (${(t.msg.match(/not used: [^·]*/) || ['?'])[0]})`);
      check(/AM fog nearby/.test(t.body) && /LUK/.test(t.body), 'CVG airport + HRRR file: the day row shows fog nearby at LUK (synthetic fog, 4-8 AM)');
      /* HRRR in the commercial blend (#84, ws0): its Blend slot (gfs_hrrr, "HRRR (48 h)"), counted once; the file is asked once
         for both the blend and the airport visibility cue */
      check(/HRRR \(48 h\) ×[\d.]+/.test(t.use) && (t.use.match(/HRRR/g) || []).length === 1, `CVG airport + HRRR file: HRRR is in the blend once, in its own slot (In use: ${t.use})`);
      check(/used: [^·]*HRRR \S+ \S+Z/.test(t.msg), `CVG airport + HRRR file: the source line names the HRRR run (${(t.msg.match(/used: [^·]*/) || ['none'])[0]})`);
      check(st.points.hrrr === 1, `CVG airport + HRRR file: the HRRR file is asked once (${st.points.hrrr})`);
      check(!st.errors.length, `CVG airport + HRRR file: no page errors ${st.errors.join(' | ')}`);
      await ctx.close(); }
    { const { ctx, p, st, t } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' }, { ring: true });
      const cell = await p.evaluate(() => [...document.querySelectorAll('td[title*="egional"]')].map((td) => td.title + ' | ' + td.textContent.replace(/\s+/g, ' ')));
      check(st.meteo === 0, `ring files: no Open-Meteo request (${st.meteo})`);
      check(!/Broadcast PoP/.test(t.msg), `ring files: both Broadcast PoP systems used (${(t.msg.match(/not used: [^·]*/) || ['none'])[0]})`);
      check(cell.some((c) => /windows ending this day \(\w{3} 10 PM to \w{3} 10 PM\); 9 points; Euro ENS \+ GEFS/.test(c) && /10 PM–10 PM/.test(c.split(' | ')[1])), `ring files: a day shows the chance with its span, 9 points, both systems (${cell[1] || cell[0] || 'no cell'})`);
      const wetDay = cell.map((c) => c.split(' | ')[1]).find((x) => /^[1-9]\d?%AM/.test(x));
      check(!!wetDay && /10 PM–10 PM$/.test(wetDay), `ring files: Nov 12 shows the members' chance with AM timing and its span (${wetDay || cell.map((c) => c.split(' | ')[1]).join(' / ')})`);
      check(!st.errors.length, `ring files: no page errors ${st.errors.join(' | ')}`);
      await ctx.close(); }
    { const { ctx, p, st, t } = await open(browser, base, sim.VENUES.cvg);
      check(st.meteo === 0, `downtown: no Open-Meteo request (${st.meteo})`);
      { const f = await footCredit(p); check(/NOAA model data/.test(f) && !/ECMWF/.test(f), `downtown: no ECMWF file in use, so no ECMWF credit (${f})`); }
      check(/used: NWS forecast grid ·/.test(t.msg) && /NBM \(no site within 3 km\)/.test(t.msg) && /ECMWF IFS \(no site within 3 km\)/.test(t.msg) && /RRFS \(only at CVG\), RRFS ensemble \(only at CVG\)/.test(t.msg),
        `downtown: only the NWS forecast, each point source named as out of range (${t.msg.slice(0, 160)}…)`);
      check(/^NWS point forecast ×[\d.]+$/.test(t.use), `downtown: the recipe is the NWS forecast alone (In use: ${t.use})`);
      check(/^Not covered: no point site near this location, so this is the NWS forecast only · Commercial profile/.test(t.msg), `downtown: the status line says "Not covered" first (${t.msg.slice(0, 90)}…)`);
      check(!st.errors.length, `downtown: no page errors ${st.errors.join(' | ')}`);
      await ctx.close(); }
    { const { ctx, p, st, t } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' }, { profile: 'personal' });
      check(st.meteo > 0 && !/Commercial profile/.test(t.msg), `control, personal profile: Open-Meteo is requested as before (${st.meteo}), no commercial line`);
      const a = await p.evaluate(() => ({ search: location.search, links: [...document.querySelectorAll('a[href]')].map((x) => x.href).filter((h) => /[?&]data=/.test(h) && h.split('#')[0] !== location.href.split('#')[0]) })); // in-page jumps (#timingCard) are this page
      check(/[?&]data=personal(&|$)/.test(a.search), `personal profile: the page's own address keeps data=personal, so a reload stays on it (${a.search})`);
      check(!a.links.length, `personal profile: no link on the page carries the profile, so it is never handed on (${a.links.join(' ') || 'none'})`);
      await ctx.close(); }
    /* Home (Brad's Dec 29 line, item 3): the site root opens on the commercial profile; point files at CVG, "Not covered"
       downtown, thunder and ensemble snow odds "not available"; Brad's opt-in keeps Open-Meteo */
    { const { ctx, p, st, t } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' }, { profile: '', page: 'index.html' });
      { const w = await meteoWords(p); check(!w.length, `Home, CVG: no Open-Meteo credit or wording anywhere on the page, folds open (${w.join(' | ')})`); }
      { const f = await footCredit(p); check(/ECMWF open data, © ECMWF, CC BY 4\.0/.test(f), `Home, CVG: the footer credits ECMWF while its file is in use (${f})`); }
      check(st.meteo === 0 && !Object.keys(st.outside).length && !st.errors.length, `Home, CVG, no data=: no Open-Meteo or outside request, no errors (${st.meteo}; ${Object.keys(st.outside).join(', ') || 'none'}; ${st.errors.join(' | ')})`);
      check(/^Commercial profile \(preview\)/.test(t.msg) && /used: NWS forecast grid, NBM /.test(t.msg), `Home, CVG: the source line names the NWS grid and our point files (${t.msg.slice(0, 110)}…)`);
      check(/Thunder\s+not available/.test(t.card) && /Snow \(ens\.\)\s+not available/.test(t.card) && /Thunder signal not available/.test(t.tiles) && /Snow odds not available/.test(t.tiles),
        `Home, CVG: thunder and ensemble snow odds say "not available" (${t.card.replace(/\s+/g, ' ').slice(0, 160)})`);
      await ctx.close(); }
    { const { ctx, p, st, t } = await open(browser, base, { lat: 39.1031, lon: -84.512, name: 'Downtown Cincinnati' }, { profile: '', page: 'index.html' });
      { const f = await footCredit(p); check(/NOAA model data/.test(f) && !/ECMWF/.test(f), `Home, downtown: no ECMWF file in use, so no ECMWF credit (${f})`); }
      check(st.meteo === 0 && /^Not covered: no point site near this location, so this is the NWS forecast only · /.test(t.msg), `Home, downtown: "Not covered" first, no Open-Meteo request (${st.meteo}; ${t.msg.slice(0, 90)}…)`);
      await ctx.close(); }
    { const { ctx, p, st } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' }, { profile: 'personal', page: 'index.html' });
      check(st.meteo > 0, `Home, personal profile: Open-Meteo is requested as before (${st.meteo})`);
      check((await meteoWords(p)).some((x) => /Weather data by Open-Meteo/.test(x)), 'Home, personal profile: the Open-Meteo credit is kept'); await ctx.close(); }
    /* Brad's #261 preview (heads-up#84 8195963580): a 14-day pick stopped at the NWS grid's ~7-day end. The axis now runs
       to the furthest fresh point file, capped at the pick, and says honestly which sources the late days rest on */
    { const NB = longNbm(), nbEnd = Date.parse(NB.times[NB.times.length - 1]);
      const { ctx, p } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' }, { nbm: NB });
      const w7 = await p.evaluate(() => document.getElementById('dailyWindow').textContent), cap = new Date(Math.floor(NOW / 3600e3) * 3600e3 + 7 * 86400e3 - 3600e3).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/New_York' });
      check(w7.includes(`Forecast through ${cap};`), `horizon: at 7 days the axis stops at the pick (${cap}), even with NBM running further (${w7})`);
      await p.selectOption('#days', '14'); await p.click('#runBtn');
      for (let i = 0; i < 80 && !(await p.evaluate(() => !/Requesting/.test(document.getElementById('runMsg').textContent)).catch(() => false)); i++) { await p.clock.runFor(250); await new Promise((r) => setTimeout(r, 40)); }
      await p.clock.runFor(2000);
      const a = await p.evaluate(() => ({ w: document.getElementById('dailyWindow').textContent,
        rows: [...document.querySelectorAll('#daily tbody tr[data-k]')].map((r) => r.dataset.k) }));
      const lastDay = new Date(nbEnd).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
      check(a.rows.length > 8 && a.rows[a.rows.length - 1] === lastDay, `horizon: 14 days runs to the NBM file's own end, ${lastDay}, not the grid's 7 (${a.rows.length} days, last ${a.rows[a.rows.length - 1]})`);
      /* the sim's NWS grid ends Tue Nov 17; the GEFS sample and IFS fixture end Wed Nov 18; the long NBM runs to Sun Nov 22 */
      check(a.w.endsWith(' Forecast through Sun, Nov 22; after Tue, Nov 17 only NBM, GEFS and ECMWF IFS; after Wed, Nov 18 only NBM.'), `horizon: the line says how far it runs and which sources each late stage rests on (${a.w})`);
      const PSm = require('../assets/point-sources.js'), d0 = Date.parse('2026-11-17T23:00Z');
      check(PSm.horizon([{ name: 'NBM', end: d0 - 3600e3 }], d0, d0 + 86400e3) === null, 'horizon: no line when no file runs past the NWS grid');
      await ctx.close(); }
    /* no profile in the address: Model Blend opens on the commercial profile (assets/ops-data.js) */
    { const { ctx, st, t } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' }, { profile: '' });
      check(st.meteo === 0 && /Commercial profile/.test(t.msg), `default, no data= in the address: the commercial profile, no Open-Meteo request (${st.meteo})`);
      await ctx.close(); }
    /* Brad's #261 preview (heads-up#84 8195963580): he couldn't find Home. Every page's first tab is labelled HOME, goes to
       index.html and keeps the location */
    for (const page of ['blend.html', 'winter.html']) { const { ctx, p } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' }, { page });
      const home = await p.evaluate(() => { const a = document.querySelector('nav a[href*="index.html"]'); return a ? { text: a.textContent.trim(), href: a.getAttribute('href'), first: a === document.querySelector('nav a') } : null; });
      check(home && home.text === 'HOME' && home.first && /index\.html\?lat=39\.04/.test(home.href), `${page}: the first tab reads HOME and goes to index.html at this location (${JSON.stringify(home)})`);
      await ctx.close(); }
  } finally { await browser.close(); server.close(); }
  console.log(failed ? `${failed} check(s) failed` : 'all Model Blend commercial-profile checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
