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
/* ECMWF's full terms (OpsData.ECMWF_TERMS) in the footer's Details, shown with the short line */
const ecTerms = (p) => p.evaluate(() => { const d = document.querySelector('.foot details.foot-terms'); return !!d && !d.hidden && /^ECMWF terms/.test(d.textContent) && /does not accept any liability whatsoever/.test(d.textContent) && d.textContent.includes(window.OpsData.ECMWF_TERMS); });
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
/* NBM PoP (SYNTHETIC values, labelled): the 4 h old NBM sample with the collector's nbm_pop field added, 35 % in every
   1 h window to f048 and a 90 % 6 h window after it, which must never reach an hourly figure */
function popNbm() { const f = at('nbm', 4), c = Date.parse(f.cycle); f.units = { ...f.units, nbm_pop: '%' };
  /* 35% to f048, with one 55% at f040 (day 2, before NBM's hourly chances end), so day 2's partial cell must be the max of its covered hours */
  f.points.forEach((p) => Object.values(p.members).forEach((b) => { b.hourly.nbm_pop = f.times.map((t) => (Date.parse(t) - c === 40 * 3600e3 ? 55 : Date.parse(t) - c <= 48 * 3600e3 ? 35 : null));
    b.intervals = { ...(b.intervals || {}), nbm_pop: [{ s: new Date(c + 48 * 3600e3).toISOString().slice(0, 16) + 'Z', e: new Date(c + 54 * 3600e3).toISOString().slice(0, 16) + 'Z', v: 90 }] }; }));
  f.synthetic = 'NBM PoP values are synthetic (tools/blend-commercial-check.js)'; return f; }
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
function ringFile(model, n, wetShare, { cover = 56, wet = [] } = {}) { const H = 3600e3, cycle = Date.parse('2026-11-11T12:00Z'), iso = (m) => new Date(m).toISOString().slice(0, 16) + 'Z', s0 = Date.parse('2026-11-12T15:00Z');
  const dirs = ['sw', 's', 'se', 'w', 'e', 'nw', 'n', 'ne'], g = BP.grid(RRFS_AT), pts = g.map((p, i) => (i === 4 ? { id: 'cvg', ...RRFS_AT } : { id: 'cvg-r' + dirs[i < 4 ? i : i - 1], ...p }));
  const keys = Array.from({ length: n }, (_, i) => (model === 'gefs' && i === 0 ? 'control' : `member${String(model === 'gefs' ? i : i + 1).padStart(2, '0')}`));
  return { schema: 2, method: 'synthetic', note: 'SYNTHETIC test file, not a forecast', model, cycle: iso(cycle).replace('Z', ':00Z'), generatedAt: iso(cycle + 5 * H).replace('Z', ':00Z'), license: model === 'ens' ? 'CC-BY-4.0' : 'public-domain', attribution: model === 'ens' ? '© ECMWF, ECMWF open data (CC BY 4.0), source www.ecmwf.int (synthetic test values)' : 'NOAA GEFS (synthetic test values)',
    units: { precipitation: 'mm', temperature_2m: '°C' }, times: Array.from({ length: 57 }, (_, i) => iso(cycle + i * 3 * H)),
    points: pts.map((p) => ({ ...p, name: p.id, members: Object.fromEntries(keys.map((k, m) => [k, { hourly: { precipitation: Array(57).fill(null), ...(p.id === 'cvg' ? { temperature_2m: Array(57).fill(5) } : {}) }, intervals: { precipitation:
      Array.from({ length: cover }, (_, i) => cycle + i * 3 * H).map((s) => ({ s: iso(s), e: iso(s + 3 * H), v: (s === s0 || wet.includes(iso(s))) && m < Math.round(n * wetShare) ? 1 : 0 })) } }])) })) }; }

/* nws: 'grid' answers the NWS forecast grid with 503 (the points lookup and text forecast still answer); 'all' answers every
   api.weather.gov request with 503. saved: a saved location (with its own zone) instead of one in the address (link: and the
   address too, as pages link to each other with ?lat=&lon=). Service
   workers are blocked, so no cached answer hides the outage. */
async function open(browser, base, where, { profile = 'commercial', hrrr = false, ring = false, page = 'blend.html', nbm = null, aifs = null, nws = null, saved = null, link = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'America/New_York', serviceWorkers: 'block' });
  const st = { meteo: 0, outside: {}, points: {}, errors: [] };
  await ctx.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    const pm = /\/feeds\/points\/([a-z]+)-sites\.json$/.exec(u.pathname);
    if (pm) { st.points[pm[1]] = (st.points[pm[1]] || 0) + 1; const age = { nbm: 4, gefs: 8, ifs: 10 }[pm[1]];
      if (ring && (pm[1] === 'ens' || pm[1] === 'gefs')) return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(ringFile(pm[1], pm[1] === 'ens' ? 50 : 31, pm[1] === 'ens' ? .4 : .2,
        ring === 'gefs-short' ? (pm[1] === 'gefs' ? { cover: 24 } : { wet: ['2026-11-16T06:00Z', '2026-11-17T00:00Z'] }) : {})) });
      if (pm[1] === 'nbm' && nbm) return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(nbm) });
      /* aifs: age in hours of an AIFS file (the IFS fixture relabelled, SYNTHETIC as an AIFS run); without it AIFS is a 404 */
      if (pm[1] === 'aifs' && aifs != null) return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ ...at('ifs', aifs), model: 'aifs', synthetic: 'IFS fixture relabelled as AIFS for tools/blend-commercial-check.js' }) });
      if (pm[1] === 'hrrr' && hrrr) return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(hrrrFile()) });
      return age ? r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(at(pm[1], age)) }) : r.fulfill({ status: 404, headers: CORS, body: '' }); }
    if (/\/feeds\/rrfs-cvg\.json$/.test(u.pathname)) return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(rrfsFeed()) });
    if (/\/data\/trends\//.test(u.pathname)) st.trends = (st.trends || 0) + 1;   // the CVG trend archive (built from Open-Meteo runs)
    if (u.origin === base) return r.continue();
    if (/(^|\.)open-meteo\.com$/.test(u.hostname)) { st.meteo++;
      if (profile === 'personal') { const a = await sim.answer(u.href, {}, NOW, []).catch(() => null); if (a && !a.hang) return r.fulfill({ status: a.status, headers: CORS, contentType: 'application/json', body: a.body }); }
      return r.abort(); }
    if (!ALLOWED.some((x) => x.test(u.hostname)) && !AIRNOW(u)) { st.outside[u.hostname] = (st.outside[u.hostname] || 0) + 1; return r.abort(); }
    if (u.hostname === 'api.weather.gov' && (nws === 'all' || (nws === 'grid' && /^\/gridpoints\/[^/]+\/[^/]+$/.test(u.pathname)))) { st.nws503 = (st.nws503 || 0) + 1;
      return r.fulfill({ status: 503, headers: CORS, contentType: 'application/problem+json', body: JSON.stringify({ status: 503, title: 'Service Unavailable' }) }); }
    if (u.hostname === 'api.weather.gov') { const a = await sim.answer(u.href, {}, NOW, []).catch(() => null);
      return a ? r.fulfill({ status: a.status, headers: CORS, contentType: 'application/json', body: a.body }) : r.fulfill({ status: 404, headers: CORS, body: '' }); }
    return r.fulfill({ status: 404, headers: CORS, body: '' });
  });
  /* CI's Chromium 130 (an older ICU) writes a weekday and an hour asked for in one call as "Thu, 5 PM" (ws4, 8263437747); emulated
     here on every browser, so a Blend text that joins them fails these checks wherever they run */
  await ctx.addInitScript(() => { const old = (o) => o && o.weekday && o.hour && !o.month, comma = (s) => s.replace(/^(\w{3}),? /, '$1, ');
    const F = Intl.DateTimeFormat;
    Intl.DateTimeFormat = function (l, o) { const d = new F(l, o); if (old(o)) { const f = d.format; Object.defineProperty(d, 'format', { value: (x) => comma(f(x)) }); } return d; };
    Intl.DateTimeFormat.prototype = F.prototype; Intl.DateTimeFormat.supportedLocalesOf = F.supportedLocalesOf;
    const ls = Date.prototype.toLocaleString; Date.prototype.toLocaleString = function (l, o) { const s = ls.call(this, l, o); return old(o) ? comma(s) : s; }; });
  await ctx.addInitScript(() => { localStorage.setItem('fo_analytics_optout', '1'); localStorage.setItem('beta_analytics_optout', '1'); });
  if (saved) await ctx.addInitScript((l) => { if (!sessionStorage.getItem('saved_set')) { localStorage.setItem('ops_cvg_default_v1', 'true'); localStorage.setItem('ops_loc', JSON.stringify(l)); sessionStorage.setItem('saved_set', '1'); } }, saved);
  const p = await ctx.newPage(); p.on('pageerror', (e) => st.errors.push(e.message));
  await p.clock.install({ time: new Date(NOW - 60000) }); await p.clock.pauseAt(new Date(NOW));
  await p.goto(`${base}/${page === 'index.html' ? '' : page}?${profile ? `data=${profile}` : ''}${saved && !link ? '' : `${profile ? '&' : ''}lat=${where.lat}&lon=${where.lon}&name=${encodeURIComponent(where.name)}`}`);
  if (page === 'index.html') {   /* Home: wait for its source line, then read it and the first period card */
    for (let i = 0; i < 120 && !(await p.evaluate(() => (document.getElementById('sumMsg') || {}).textContent || '').catch(() => '')); i++) { await p.clock.runFor(250); await new Promise((r) => setTimeout(r, 40)); }
    await p.clock.runFor(2000);
    const t = await p.evaluate(() => ({ msg: document.getElementById('sumMsg').textContent, card: (document.querySelector('#days .daycard') || {}).innerText || '',
      tiles: [...document.querySelectorAll('[data-status]')].map((e) => e.textContent.trim()).join(' | ') }));
    return { ctx, p, st, t };
  }
  for (let i = 0; i < 120 && !(await p.evaluate(() => (/In use: /.test(document.body.textContent) || /msg err/.test(document.getElementById('runMsg').className)) && !/Requesting/.test(document.getElementById('runMsg').textContent)).catch(() => false)); i++) {
    await p.clock.runFor(250); await new Promise((r) => setTimeout(r, 40)); }
  await p.clock.runFor(2000);
  const t = await p.evaluate(() => ({ msg: document.getElementById('runMsg').textContent, body: document.body.textContent.replace(/\s+/g, ' '),
    chip: ((document.getElementById('dataChip') || {}).textContent || '').trim(), rows: document.querySelectorAll('#daily tbody tr[data-k]').length,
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
  /* NBM PoP: its 1 h windows become NBM's hourly precipitation probability, credited as NBM PoP; its 6 h window never does */
  { const P = require('../assets/ops-point.js'), f = popNbm(), ms = f.times.map((t) => Date.parse(t)).filter((m, i, a) => i === 0 || m - a[i - 1] === 3600e3);
    const B = { ms, models: {} }, got = PS.assemble(B, { files: PS.SOURCES.map((s) => (s.file === 'nbm' ? f : null)), RF: null, where: RRFS_AT, params: {}, P, now: NOW });
    const pp = ((B.models.ncep_nbm_conus || { h: {} }).h.precipitation_probability || []).filter((v) => v != null);
    check(pp.length > 0 && pp.every((v) => v === 35 || v === 55) && !pp.includes(90), `module: NBM PoP fills NBM's hourly precipitation probability, never the 6 h window (${[...new Set(pp)].join(',') || 'none'})`);
    check(got.used.some((u) => u.id === 'ncep_nbm_conus' && u.pop === 'NBM PoP') && /max hourly PoP is NBM PoP/.test(PS.summary(got, true)), `module: the source line names NBM PoP (${PS.summary(got, true).slice(-90)})`);
    const B2 = { ms, models: {} }, g2 = PS.assemble(B2, { files: PS.SOURCES.map((s) => (s.file === 'nbm' ? at('nbm', 4) : null)), RF: null, where: RRFS_AT, params: {}, P, now: NOW });
    check(!g2.used.some((u) => u.pop) && !/NBM PoP/.test(PS.summary(g2, true)), 'module: a file without nbm_pop credits no NBM PoP'); }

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
    check(got.used[0].interpolated && /between 3- and 6-hourly model steps, temperature, apparent temperature, dew point, wind and pressure are interpolated; precipitation is not/.test(PS.summary(got, true)), 'IFS 3/6-hourly: the source line says which fields are interpolated'); }

  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port, browser = await chromium.launch();
  try {
    { const { ctx, p, st, t } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' });
      check(st.meteo === 0, `CVG airport: no Open-Meteo request (${st.meteo})`);
      { const w = await meteoWords(p); check(!w.length, `CVG airport: no Open-Meteo credit or wording anywhere on the page, folds open (${w.join(' | ')})`); }
      { const f = await footCredit(p); check(/National Weather Service/.test(f) && /NOAA model data/.test(f) && /Based on data and products of ECMWF \(CC BY 4\.0, modified\)/.test(f) && await ecTerms(p),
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
      { const q = await p.evaluate(() => [...document.querySelectorAll('[data-qpf-range]')].map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
        /* GEFS and IFS give precipitation in 3- or 6-hourly windows; a day whose windows cross midnight shows its range (#84, ws0),
           never a prorated number, and never NaN */
        check(q.length > 0 && q.every((x) => /^(counting the 3\/6-h window models: )?\d+\.\d\d(–\d+\.\d\d)?"†?$/.test(x)) && !q.some((x) => /NaN/.test(x)), `CVG airport: days with 3/6-hourly model windows show a precipitation range, labelled where a number sits beside it (${q.slice(0, 6).join(' | ') || 'none'})`);
        /* dense table (Brad, #84 8256215539): no explanatory prose inside a cell; each † range is also in the day's details */
        const d = await p.evaluate(() => ({ n: document.querySelectorAll('#daily [data-qpf-range]').length, prose: [...document.querySelectorAll('#daily tbody tr[data-k] td')].map((td) => td.textContent).filter((x) => /counting the|window models/.test(x)),
          tips: [...document.querySelectorAll('#daily tbody tr[data-k] [data-qpf-range]')].every((x) => /3- or 6-hourly windows/.test(x.title)),
          det: [...document.querySelectorAll('#daily tbody tr[data-k]')].filter((tr) => tr.querySelector('[data-qpf-range]') && /†/.test(tr.textContent))
            .every((tr) => /window models: \d/.test((document.querySelector(`#daily tr.detrow[data-for="${tr.dataset.k}"]`) || {}).textContent || '')) }));
        check(d.n > 0 && !d.prose.length && d.tips && d.det, `CVG airport: no method prose in the cells; each range keeps its tooltip, and the day's details name the window-model range (${d.n} ranges; ${d.prose[0] || 'no prose'}; tips ${d.tips}; details ${d.det})`); }
      check(['nbm', 'gfs', 'gefs', 'ifs', 'ens', 'aifs'].every((m) => st.points[m] === 1), `CVG airport: each point file asked once (${JSON.stringify(st.points)})`);
      check(!st.errors.length, `CVG airport: no page errors ${st.errors.join(' | ')}`);
      await ctx.close(); }
    /* ECMWF files land from the 00/12Z runs only, so a 20 h-old AIFS run is the latest one and is used (it was refused at 14 h for
       hours each day, heads-up#84 8207122260); a 30 h-old one is past 24 h and is named, not used */
    for (const [age, used] of [[20, true], [30, false]]) { const { ctx, t } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' }, { aifs: age });
      const u = (t.msg.match(/used: [^·]*/) || ['?'])[0], n = (t.msg.match(/not used: [^·]*/) || ['?'])[0];
      check(used ? /ECMWF AIFS \S+ \S+Z/.test(u) && /ECMWF AIFS ×/.test(t.use) : /ECMWF AIFS \(older than allowed\)/.test(n) && !/ECMWF AIFS/.test(t.use),
        `CVG airport, ECMWF AIFS ${age} h old: ${used ? 'used, with its run' : 'named as older than allowed, not used'} (${used ? u : n})`);
      await ctx.close(); }
    { const { ctx, st, t } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' }, { hrrr: true });
      check(st.meteo === 0 && !Object.keys(st.outside).length, `CVG airport + HRRR file: still no Open-Meteo or outside request (${st.meteo})`);
      check(!/HRRR visibility \(/.test(t.msg) && /ECMWF IFS 9 km visibility \(not in ECMWF open data\)/.test(t.msg), `CVG airport + HRRR file: HRRR visibility used; IFS visibility named (${(t.msg.match(/not used: [^·]*/) || ['?'])[0]})`);
      check(/AM fog nearby/.test(t.body) && /LUK/.test(t.body), 'CVG airport + HRRR file: the day row shows fog nearby at LUK (synthetic fog, 4-8 AM)');
      check(!/HRRR/.test(t.use), `CVG airport + HRRR file: HRRR is still not in the blend (In use: ${t.use})`);
      check(!st.errors.length, `CVG airport + HRRR file: no page errors ${st.errors.join(' | ')}`);
      await ctx.close(); }
    /* NBM PoP on the page: the day table's max hourly column is headed NBM PoP and shows NBM's hourly chance (35 %), never its 6 h window (90 %) */
    { const { ctx, p, st, t } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' }, { nbm: popNbm() });
      const col = await p.evaluate(() => { const th = [...document.querySelectorAll('#daily thead th')], i = th.findIndex((h) => /Max hourly/.test(h.textContent));
        return { head: i < 0 ? '' : th[i].textContent.replace(/\s+/g, ' ').trim(), cells: [...document.querySelectorAll('#daily tbody tr')].map((r) => (r.children[i] || {}).textContent || '') }; });
      check(/NBM PoP/.test(col.head) && col.cells[0] === '35%' && !col.cells.includes('90%'), `NBM PoP: the column says NBM PoP and day 1 shows 35% (${col.head}: ${col.cells.join(' / ')})`);
      /* P12.1: day 2 runs past NBM's last hourly chance (f048, read from the file): the highest over its covered hours (a hand count
         from the file), marked "to <hour>", titled with where the chances end; never the 6 h window's 90%. Failed on a2c96922 ("—"). */
      { const NB = popNbm(), c0 = Date.parse(NB.cycle), hrs = NB.times.map((x, i) => [Date.parse(x), NB.points[0].members.deterministic.hourly.nbm_pop[i]]).filter(([, v]) => v != null);
        const end = Math.max(...hrs.map(([m]) => m)), d2s = Date.parse('2026-11-13T05:00Z'), want = Math.max(...hrs.filter(([m]) => m >= d2s && m <= end).map(([, v]) => v));
        const at = (o) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', ...o }).format(new Date(end)), endTxt = `${at({ weekday: 'short' })} ${at({ hour: 'numeric' })}`.replace(/\s+/g, ' ');
        const d2 = await p.evaluate(() => { const th = [...document.querySelectorAll('#daily thead th')], i = th.findIndex((h) => /Max hourly/.test(h.textContent)), tr = document.querySelector('#daily tbody tr[data-k="2026-11-13"]');
          const s = tr && tr.children[i] && tr.children[i].querySelector('[data-pop-partial]'), dt = [...document.querySelectorAll('#daily tr.detrow[data-for="2026-11-13"] dt')].find((x) => /Max hourly/.test(x.textContent));
          return { text: tr ? tr.children[i].textContent.replace(/\s+/g, ' ').trim() : '', title: s ? s.title.replace(/\s+/g, ' ') : '', txt: dt && dt.nextElementSibling ? dt.nextElementSibling.textContent.replace(/\s+/g, ' ') : '',
            d3: (document.querySelector('#daily tbody tr[data-k="2026-11-14"]') || { children: [] }).children[i]?.textContent.trim() }; });
        const hr = endTxt.replace(/^\w+,? /, '');
        check(want === 55 && end - c0 === 48 * 3600e3 && d2.text === `${want}% to ${hr}` && d2.title === `NBM hourly chances end ${endTxt} EST; the highest over the hours before that`,
          `NBM PoP: day 2, where the hourly chances end, shows the highest over its covered hours (${want}%) marked "to ${hr}", titled with the end (${d2.text} | ${d2.title})`);
        check(d2.txt.includes(`${want}% (to ${hr}: NBM hourly chances end ${endTxt} EST`) && d2.d3 === '—', `NBM PoP: the day's text copy carries the same note; the next day (no hourly chance) stays — (${d2.txt} | ${d2.d3})`); }
      check(/max hourly PoP is NBM PoP/.test(t.msg) && st.meteo === 0, `NBM PoP: the source line names it; still no Open-Meteo (${t.msg.slice(-80)})`);
      { const lab = await p.evaluate(() => ({ tab: [...document.querySelectorAll('#tabs .tab')].map((b) => b.textContent.trim()).find((x) => /precip chance/i.test(x)) || '',
          tile: [...document.querySelectorAll('#tiles .tile')].map((e) => e.innerText.replace(/\s+/g, ' ')).find((x) => /24 h precip/i.test(x)) || '' }));
        check(/^precip chance \(nbm\)$/i.test(lab.tab) && /max hourly NBM PoP 35%/.test(lab.tile), `NBM PoP: the chart tab and the 24 h tile say NBM (${lab.tab} | ${lab.tile})`); }
      check(!st.errors.length, `NBM PoP: no page errors ${st.errors.join(' | ')}`);
      await ctx.close(); }
    { const { ctx, p, st, t } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' }, { ring: true });
      const cell = await p.evaluate(() => [...document.querySelectorAll('td[title*="egional"]')].map((td) => td.title + ' | ' + td.textContent.replace(/\s+/g, ' ')));
      check(st.meteo === 0, `ring files: no Open-Meteo request (${st.meteo})`);
      check(!/Broadcast PoP/.test(t.msg), `ring files: both Broadcast PoP systems used (${(t.msg.match(/not used: [^·]*/) || ['none'])[0]})`);
      check(cell.some((c) => /windows ending this day \(\w{3} 10 PM to \w{3} 10 PM\); 9 points; Euro ENS \+ GEFS/.test(c)), `ring files: a day's tooltip gives the span, 9 points, both systems (${cell[1] || cell[0] || 'no cell'})`);
      /* dense table (Brad, #84 8256215539): the cell is the chance and one short timing line; the span sits in the tooltip and the day's details */
      const wetDay = cell.map((c) => c.split(' | ')[1]).find((x) => /^[1-9]\d?%AM/.test(x));
      check(!!wetDay && /^[1-9]\d?%AM$/.test(wetDay), `ring files: Nov 12 shows the members' chance and its AM timing, nothing more in the cell (${wetDay || cell.map((c) => c.split(' | ')[1]).join(' / ')})`);
      const dense = await p.evaluate(() => { const rows = [...document.querySelectorAll('#daily tbody tr[data-k]')], k = rows[0].dataset.k, btn = rows[0].querySelector('.detbtn');
        const vis = !!btn && getComputedStyle(btn).display !== 'none'; if (btn) btn.click();
        const det = document.querySelector(`#daily tr.detrow[data-for="${k}"]`);
        return { hs: rows.map((r) => Math.round(r.getBoundingClientRect().height)), vis, det: det && !det.hidden ? det.textContent.replace(/\s+/g, ' ') : '',
          hi: rows.map((r) => r.children[2].textContent.replace(/\s+/g, ' ').trim()) }; });
      check(Math.max(...dense.hs) <= 40, `ring files, 1280 px: every day row is at most 40 px tall, so many days fit (${dense.hs.join(', ')})`);
      check(dense.hi.every((x) => /^\d+°( \d+–\d+)?$/.test(x)) && dense.hi.filter((x) => / \d+–\d+$/.test(x)).length >= 5, `ring files: the high keeps its spread beside it, on the same line (${dense.hi.slice(0, 3).join(' | ')})`);
      check(dense.vis && /Broadcast PoP\s*\d+% · AM · 10 PM–10 PM/.test(dense.det), `ring files, 1280 px: the day's details open from its row and keep the Broadcast PoP span (${dense.det.slice(0, 160) || 'no details'})`);
      /* Forecast tools (Brad, #84 8256429475): no row of their own above the hazards; in the Run card under Fetch models, the main
         column starting level with the Location card; in the briefing, at the top of the main column; one group, moved, never copied */
      const tl = () => p.evaluate(() => { const t = document.getElementById('forecastTools'), main = document.querySelector('.main');
        if (!t) return { missing: 'no #forecastTools group', n: document.querySelectorAll('#viewMode').length };
        const first = [...main.children].find((e) => e.offsetParent !== null && !e.classList.contains('sr-only') && e.getBoundingClientRect().height > 2);
        return { n: document.querySelectorAll('#viewMode').length, inRun: t.parentElement.id === 'runCard' && t.previousElementSibling === document.querySelector('#runCard .row'),
          afterControls: t.parentElement.classList.contains('side') && t.previousElementSibling === document.getElementById('forecastControls'), inMain: t.parentElement === main,
          shown: t.offsetParent !== null, controlsOpen: document.getElementById('forecastControls').open, first: first ? first.id || first.className : '',
          dy: first ? Math.round(first.getBoundingClientRect().top - document.getElementById('locCard').getBoundingClientRect().top) : null,
          labels: [...t.querySelectorAll('a,button')].map((e) => e.textContent.trim()).join(' | ') }; });
      { const a = await tl(); check(a.n === 1 && a.inRun && a.shown && a.first !== 'forecast-toolbar' && Math.abs(a.dy) <= 2 && a.labels === 'Model changes | Timing | Decision briefing',
          `ring files, 1280 px: Forecast tools sit in the Run card under Fetch models, and the main column starts level with the Location card (${JSON.stringify(a)})`);
        await p.focus('#viewMode'); await p.keyboard.press('Enter'); await p.clock.runFor(500);
        const b = await tl(); check(b.inMain && b.shown && /Meteorologist view/.test(b.labels), `ring files, 1280 px: in the briefing (opened by keyboard) the tools move to the top of the main column and stay visible (${JSON.stringify(b)})`);
        await p.focus('#viewMode'); await p.keyboard.press('Enter'); await p.clock.runFor(500);
        const c = await tl(); check(c.inRun && c.n === 1, `ring files, 1280 px: back from the briefing, the tools return to the Run card (${JSON.stringify(c)})`);
        /* ws13's QA of train A: with "Location & forecast controls" folded on desktop (its summary is hidden above 900 px, so folded
           only by a script or a resize; a toggle event either way) the tools are never hidden inside it (Decision briefing included) */
        await p.evaluate(() => { document.getElementById('forecastControls').open = false; }); await p.clock.runFor(500);
        const d = await tl(), vm = await p.isVisible('#viewMode');
        check(!d.controlsOpen && d.afterControls && d.shown && vm && d.n === 1, `ring files, 1280 px: with the controls folded, the tools sit just under them and Decision briefing stays visible (${JSON.stringify(d)}; #viewMode visible ${vm})`);
        await p.evaluate(() => { document.getElementById('forecastControls').open = true; }); await p.clock.runFor(500);
        const e = await tl(); check(e.controlsOpen && e.inRun && e.shown && e.n === 1, `ring files, 1280 px: unfolded again, the tools return to the Run card (${JSON.stringify(e)})`); }
      await p.setViewportSize({ width: 390, height: 900 }); await p.clock.runFor(500);
      { const a = await tl(); check(a.afterControls && a.shown && !a.controlsOpen && a.n === 1, `ring files, 390 px phone: with the controls folded, the tools sit just under them and stay visible (${JSON.stringify(a)})`); }
      const ph = await p.evaluate(() => [...document.querySelectorAll('#daily tbody tr[data-k]')].map((r) => Math.round(r.getBoundingClientRect().height)));
      check(Math.max(...ph) <= 44, `ring files, 390 px phone: every day row is at most 44 px tall (${ph.join(', ')})`);
      /* P12.2 (ws8's condition): the ens. 0.01" column and Broadcast PoP read the same span wherever their window edges coincide
         (both 3-hourly here), so the two columns in one row can't drift apart */
      { const both = await p.evaluate(() => { const th = [...document.querySelectorAll('#daily thead th')], ec = th.findIndex((x) => x.textContent.startsWith('Ens. chance'));
          return [...document.querySelectorAll('#daily tbody tr[data-k]')].map((r) => { const b = [...r.cells].find((td) => /egional/.test(td.title || ''));
            const eT = (r.cells[ec].querySelector('span[title]') || {}).title || '', h = eT.match(/windows ending this day \(\w{3} (\d{1,2} [AP]M) to \w{3} (\d{1,2} [AP]M) [A-Z]{3,4}\)/);
            return { k: r.dataset.k, ens: h ? `${h[1]}–${h[2]}` : '',
              bc: b ? ((b.title.match(/windows (\d{1,2} [AP]M–\d{1,2} [AP]M)/) || [])[1] || '') : '' }; }).filter((r) => r.ens && r.bc); }); // Broadcast PoP's span is in its tooltip (train A, Brad's dense table)
        check(both.length >= 3 && both.every((r) => r.ens === r.bc),
          `ring files: the ens. 0.01" span equals Broadcast PoP's on every day both show one, tooltip to tooltip (${both.map((r) => `${r.k.slice(5)} ${r.ens} = ${r.bc}`).join(' | ') || 'none'})`); }
      check(!st.errors.length, `ring files: no page errors ${st.errors.join(' | ')}`);
      await ctx.close(); }
    /* Broadcast PoP from one system (GEFS ends after 3 days, so later days are Euro ENS only): the note "Overnight / Evening ·
       Euro ENS only" was one unbreakable line that made the column 264 px, and the page scrolled sideways from about 1240 to
       1320 px (ws13, live after #335). It wraps only between its parts, and only when the table needs the room: every phone and
       desktop width fits, and the note keeps every part (failed on bf209e42: sideways scroll at 1240-1320 px) */
    { const { ctx, p } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' }, { ring: 'gefs-short' });
      const notes = await p.evaluate(() => [...document.querySelectorAll('#daily td[title*="egional"] .msg')].map((d) => d.textContent.replace(/\s+/g, ' ')));
      const over = [];
      for (const w of [320, 360, 375, 390, 414, 768, ...Array.from({ length: 18 }, (_, i) => 1100 + 20 * i)]) { await p.setViewportSize({ width: w, height: w < 800 ? 800 : 900 }); await p.clock.runFor(300);
        const r = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth })); if (r.sw > r.iw + 1) over.push(`${w}: ${r.sw}`); }
      check(notes.some((x) => x === "Overnight / Evening · Euro ENS only") && !over.length,
        `Broadcast PoP from one system: the note keeps every part, and no width (phones 320-414, 768, desktop 1100-1440 px) scrolls sideways (${over.join('; ') || 'none over'}; ${notes.join(' | ')})`);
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
      { const tab = await p.evaluate(() => [...document.querySelectorAll('#tabs .tab')].map((b) => b.textContent.trim()).find((x) => /precip chance/i.test(x)) || '');
        check(/^precip chance$/i.test(tab) && !/NBM PoP/.test(t.body), `personal: labels unchanged, no NBM PoP wording (${tab})`); }
      check(st.meteo > 0 && !/Commercial profile/.test(t.msg), `control, personal profile: Open-Meteo is requested as before (${st.meteo}), no commercial line`);
      const a = await p.evaluate(() => ({ search: location.search, links: [...document.querySelectorAll('a[href]')].map((x) => x.href).filter((h) => /[?&]data=/.test(h) && h.split('#')[0] !== location.href.split('#')[0]) })); // in-page jumps (#timingCard) are this page
      check(/[?&]data=personal(&|$)/.test(a.search), `personal profile: the page's own address keeps data=personal, so a reload stays on it (${a.search})`);
      check(!a.links.length, `personal profile: no link on the page carries the profile, so it is never handed on (${a.links.join(' ') || 'none'})`);
      await ctx.close(); }
    /* Home (Brad's Dec 29 line, item 3): the site root opens on the commercial profile; point files at CVG, "Not covered"
       downtown, thunder and ensemble snow odds "not available"; Brad's opt-in keeps Open-Meteo */
    { const { ctx, p, st, t } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' }, { profile: '', page: 'index.html' });
      { const w = await meteoWords(p); check(!w.length, `Home, CVG: no Open-Meteo credit or wording anywhere on the page, folds open (${w.join(' | ')})`); }
      { const f = await footCredit(p); check(/Based on data and products of ECMWF \(CC BY 4\.0, modified\)/.test(f) && await ecTerms(p), `Home, CVG: the footer credits ECMWF while its file is in use (${f})`); }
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
      /* ws13's reds (b) and (c): the ensemble chance comes from the members' 3/6-hourly windows (a % on days they decide;
         "—" titled "a forecast window crosses midnight" where one doesn't), and a gust past the hourly data says so */
      { const c = await p.evaluate(() => { const col = (name) => [...document.querySelectorAll('#daily thead th')].findIndex((x) => x.textContent.startsWith(name));
          const ec = col('Ens. chance'), gc = col('Peakgust'), rows = [...document.querySelectorAll('#daily tbody tr[data-k]')];
          return rows.map((r) => ({ k: r.dataset.k, ens: r.cells[ec].textContent.trim().replace(/\s+/g, ' '), gust: r.cells[gc].textContent.trim(),
            open: (r.cells[ec].querySelector('[data-chance-open]') || {}).title || '', ends: (r.cells[gc].querySelector('[data-gust-ends]') || {}).title || '',
            span: (r.cells[ec].querySelector('[data-chance-span]') || {}).dataset?.chanceSpan || '', title: (r.cells[ec].querySelector('span[title]') || {}).title || '',
            det: ([...document.querySelectorAll(`#daily tr.detrow[data-for="${r.dataset.k}"] dt`)].find((x) => /Ens\. chance/.test(x.textContent)) || {}).nextElementSibling?.textContent || '' })); });
        /* P12.2 (ws4/ws8): the members' 3-hourly windows end at 03Z, not Eastern midnight (05Z), which left most days undecided ("—",
           a2c96922). Each day is now the span of windows ending in it, 10 PM to 10 PM EST: every day GEFS covers has a %, its span
           and dates in the title and the row's details (the cell shows just the %, as Broadcast PoP: Brad's dense table); none undecided. Nov 16 (GEFS alone) matches a hand count from the file. */
        const G8 = at('gefs', 8), gEnd = Date.parse(G8.times[G8.times.length - 1]), H = 3600e3, endOf = (k) => Date.parse(k + 'T05:00Z') + 24 * H;
        const cov = c.filter((r) => endOf(r.k) - 6 * H <= gEnd);
        check(cov.length >= 5 && cov.every((r) => /^\d+%$/.test(r.ens) && r.span === '10 PM–10 PM EST' && /windows ending this day \(\w{3} 10 PM to \w{3} 10 PM EST\)/.test(r.title) && /windows ending this day \(\w{3} 10 PM to \w{3} 10 PM EST\)/.test(r.det)) && !c.some((r) => r.open),
          `Blend, commercial: every day GEFS covers has the ensemble 0.01" chance over the windows ending that day, 10 PM–10 PM EST, just the % in the cell, the span in the title and in the row's details for touch; none undecided (${c.map((r) => `${r.ens} ${r.span}`).join(' | ')}; details: ${(cov[0] || {}).det})`);
        { const s0 = Date.parse('2026-11-16T03:00Z'), mem = Object.values(G8.points.find((x) => x.id === 'cvg').members).map((m) => m.intervals.precipitation.filter((w) => Date.parse(w.e) > s0 && Date.parse(w.e) <= s0 + 24 * H));
          /* GEFS alone counts that day (ENS isn't loaded; the RRFS ensemble ends Nov 14, so it takes no part): wet = members whose 8
             windows ending in the span sum to 0.01 in. or more (the file is in mm: 0.254 mm), n = members with all 8 windows. Pages
             round a chance to the nearest 5 % (stats.roundProbability: Math.round(v / 5) * 5, as Broadcast PoP's O.pct5), so
             8 of 31 = 25.8 % shows 25 % */
          const kept = mem.filter((w) => w.length === 8 && w.every((x) => x.v != null)), wet = kept.filter((w) => w.reduce((t, x) => t + Math.max(0, x.v), 0) >= 0.254 - 1e-9).length;
          const raw = (100 * wet) / kept.length, want = Math.round(raw / 5) * 5, d = c.find((r) => r.k === '2026-11-16');
          check(d && d.ens === `${want}%` && d.span === '10 PM–10 PM EST' && kept.length === 31 && /^Share of 31 ensemble members \(GEFS only\) with/.test(d.title),
            `Blend, commercial: Nov 16 matches a hand count of the GEFS file's windows ending that day: ${wet} of ${kept.length} GEFS members = ${raw.toFixed(1)}%, nearest 5% = ${want}%; the title names GEFS only (page ${d && d.ens}; ${d && d.title.slice(0, 60)})`); }
        check(c.some((r) => r.ends) && c.every((r) => r.gust !== '—' || (r.ends && /Hourly data ends here/.test(r.ends))) && c.every((r) => !r.ends || r.gust === '—'),
          `Blend, commercial: every gust dash past the hourly data is titled "Hourly data ends here" (${c.map((r) => r.gust + (r.ends ? '*' : '')).join(' ')})`); }
      const lastDay = new Date(nbEnd).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
      check(a.rows.length > 8 && a.rows[a.rows.length - 1] === lastDay, `horizon: 14 days runs to the NBM file's own end, ${lastDay}, not the grid's 7 (${a.rows.length} days, last ${a.rows[a.rows.length - 1]})`);
      /* the sim's NWS grid ends Tue Nov 17; the GEFS sample and IFS fixture end Wed Nov 18; the long NBM runs to Sun Nov 22 */
      check(a.w.endsWith(' Forecast through Sun, Nov 22; after Tue, Nov 17 only NBM, GEFS and ECMWF IFS; after Wed, Nov 18 only NBM.'), `horizon: the line says how far it runs and which sources each late stage rests on (${a.w})`);
      const PSm = require('../assets/point-sources.js'), d0 = Date.parse('2026-11-17T23:00Z');
      check(PSm.horizon([{ name: 'NBM', end: d0 - 3600e3 }], d0, d0 + 86400e3) === null, 'horizon: no line when no file runs past the NWS grid');
      await ctx.close(); }
    /* P12.2 at DEN on its own zone (a saved location with its zone, all NWS down, as below): Mountain midnight is 07Z, so the days
       are the windows ending in them: every day GEFS covers has a chance, the dry days unchanged from a2c96922, and the span reads
       11 PM–11 PM MST */
    { const DEN = { name: 'Denver Airport', lat: 39.8561, lon: -104.6737 }, { ctx, p, st } = await open(browser, base, DEN, { nbm: longNbm(), nws: 'all', saved: { ...DEN, tz: 'America/Denver' } });
      await p.selectOption('#days', '14'); await p.click('#runBtn');
      for (let i = 0; i < 80 && !(await p.evaluate(() => !/Requesting/.test(document.getElementById('runMsg').textContent)).catch(() => false)); i++) { await p.clock.runFor(250); await new Promise((r) => setTimeout(r, 40)); }
      await p.clock.runFor(2000);
      const c = await p.evaluate(() => { const ec = [...document.querySelectorAll('#daily thead th')].findIndex((x) => x.textContent.startsWith('Ens. chance'));
        return { msg: document.getElementById('runMsg').textContent, rows: [...document.querySelectorAll('#daily tbody tr[data-k]')].map((r) => ({ k: r.dataset.k, ens: r.cells[ec].textContent.trim().replace(/\s+/g, ' '),
          span: (r.cells[ec].querySelector('[data-chance-span]') || {}).dataset?.chanceSpan || '' })) }; });
      const G8 = at('gefs', 8), gEnd = Date.parse(G8.times[G8.times.length - 1]), H = 3600e3, cov = c.rows.filter((r) => Date.parse(r.k + 'T07:00Z') + 18 * H <= gEnd);
      /* passes on a2c96922 too: the dry days, with no rain in a window crossing midnight, were decided then and read the same now */
      check(/times in MST/.test(c.msg) && cov.length >= 6 && cov.slice(0, 5).every((r) => /^0%/.test(r.ens)), `Blend, commercial at DEN (MST): the dry days read 0% as before (${cov.slice(0, 5).map((r) => r.ens).join(' | ')})`);
      /* fails on a2c96922 at Nov 17: Mountain midnight (07Z) misses the 06Z edges too, and that day's rain sat in a window crossing it */
      check(cov.every((r) => /^\d+%/.test(r.ens)), `Blend, commercial at DEN (MST): every day GEFS covers has the ensemble 0.01" chance (${c.rows.map((r) => r.ens).join(' | ')})`);
      check(cov.every((r) => r.span === '11 PM–11 PM MST'), `Blend, commercial at DEN: the days are the windows ending in them, 11 PM–11 PM MST (${cov.map((r) => r.span || 'no span').join(' | ')})`);
      check(!st.errors.length && st.meteo === 0, 'Blend, commercial at DEN: no page errors, no Open-Meteo'); await ctx.close(); }
    /* NWS down (heads-up #84; reproduced on main bf646aa3 at CVG: NO DATA with seven fresh point files loaded). With the
       grid failing, our point files still draw the forecast on the NWS point's zone; the grid is not used or named as used,
       the chip reads PARTIAL DATA. With all of NWS down, a saved location's own zone is used; without one, nothing is
       drawn and the page says why. Never Open-Meteo. */
    { const { ctx, st, t } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' }, { nws: 'grid' });
      check(st.nws503 > 0 && st.meteo === 0 && !Object.keys(st.outside).length && !st.errors.length, `NWS grid down: no Open-Meteo or outside request, no page errors (${st.nws503} answered 503; ${st.errors.join(' | ')})`);
      check(t.rows >= 5 && /^Commercial profile/.test(t.msg) && /used: NBM /.test(t.msg) && !/NWS forecast grid/.test(t.msg), `NWS grid down: the point files draw the forecast; the grid is not named as used (${t.rows} days; ${t.msg.slice(0, 150)}…)`);
      check(!/NWS point forecast ×/.test(t.use) && /NBM ×/.test(t.use), `NWS grid down: the recipe has no NWS share (In use: ${t.use})`);
      check(/^PARTIAL DATA/.test(t.chip) && /times in EST/.test(t.msg), `NWS grid down: the chip reads PARTIAL DATA, times in the NWS point's zone (${t.chip})`);
      await ctx.close(); }
    { const { ctx, st, t } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' }, { nws: 'all' });
      check(st.meteo === 0 && !st.errors.length && t.rows === 0 && /^NO DATA/.test(t.chip), `all NWS down, no saved zone: nothing drawn, NO DATA (${t.rows} days; ${t.chip})`);
      check(/local time zone couldn't be looked up, so our point files aren't shown/.test(t.msg) && !/Open-Meteo request/.test(t.msg), `all NWS down, no saved zone: says why the point files aren't shown (${t.msg})`);
      await ctx.close(); }
    for (const [tz, drawn] of [['America/New_York', true], ['EST', false]]) {
      const { ctx, st, t } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' }, { nws: 'all', saved: { name: 'CVG Airport', ...RRFS_AT, tz } });
      check(st.meteo === 0 && !st.errors.length && (drawn ? t.rows >= 5 && /^PARTIAL DATA/.test(t.chip) && /used: NBM /.test(t.msg) && !/NWS forecast grid/.test(t.msg) && /times in EST/.test(t.msg)
        : t.rows === 0 && /time zone couldn't be looked up/.test(t.msg)),
        `all NWS down, saved zone ${tz}: ${drawn ? 'drawn from the point files in that zone, PARTIAL DATA' : 'a fixed offset is not a zone, so nothing is drawn'} (${t.rows} days; ${t.chip}; ${t.msg.slice(0, 120)}…)`);
      await ctx.close(); }
    /* P12.3 (ws4): a link to the saved point (?lat=&lon=, as every page links) keeps that point's own zone (saved, or the venue
       picked from search), so with all NWS down Model Blend draws our point files on it, PARTIAL DATA, instead of NO DATA (failed
       on the parent: the address dropped the zone). A pin anywhere else has no zone: still NO DATA, saying why */
    { const { ctx, st, t } = await open(browser, base, { ...RRFS_AT, name: 'CVG Airport' }, { nws: 'all', link: true, saved: { name: 'CVG Airport', ...RRFS_AT, tz: 'America/New_York' } });
      check(st.meteo === 0 && !st.errors.length && t.rows >= 5 && /^PARTIAL DATA/.test(t.chip) && /used: NBM /.test(t.msg) && /times in EST/.test(t.msg),
        `all NWS down, a link to the saved venue: drawn from the point files on the venue's zone, PARTIAL DATA (${t.rows} days; ${t.chip}; ${t.msg.slice(0, 120)}…)`); await ctx.close(); }
    { const { ctx, st, t } = await open(browser, base, { lat: 39.0550, lon: -84.6650, name: 'Pin near the airport' }, { nws: 'all', link: true, saved: { name: 'CVG Airport', ...RRFS_AT, tz: 'America/New_York' } });
      check(st.meteo === 0 && !st.errors.length && t.rows === 0 && /^NO DATA/.test(t.chip) && /local time zone couldn't be looked up/.test(t.msg),
        `all NWS down, a pin near the CVG site with no venue (the saved zone is another point's): NO DATA, saying why (${t.rows} days; ${t.chip}; ${t.msg.slice(0, 120)}…)`); await ctx.close(); }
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
