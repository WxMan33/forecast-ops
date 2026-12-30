#!/usr/bin/env node
/* Winter on the commercial data profile (preview): ?data=commercial reads only the NWS forecast and our NOAA NBM and HRRR
   point files, and makes no request to a restricted host (Open-Meteo) or outside the commercial allowlist. Snow odds and
   profiles say plainly that they are not in our data yet. The lead card says what could stick and when (and plainly when
   nothing does), quotes NBM's highest single-period odds without adding periods, and says where each source stops. The NBM
   snow total is checked against a sum taken
   straight from the raw file. Point files: ws2's checked-in samples (docs/beta/points-sample, real NOAA runs, CC0 / public
   domain); the NWS grid is synthetic.
   Cases: CVG airport (both files used) on desktop and phone; downtown Cincinnati (no point site within 3 km: NWS only); the
   NBM file missing and the HRRR run too old; the 24 h window; the personal profile as a control that the guard sees
   Open-Meteo requests. Usage: node tools/winter-commercial-check.js */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '..'), H = 3600e3;
const NOW = Date.parse('2026-12-27T03:20:00Z'); // NBM sample run 00Z (3 h old), HRRR sample run 23Z (4 h old)
const ALLOWED = [/^api\.weather\.gov$/, /^wxman33\.github\.io$/, /^raw\.githubusercontent\.com$/];
const RESTRICTED = [/(^|\.)open-meteo\.com$/, /^fonts\.(googleapis|gstatic)\.com$/];
const CORS = { 'Access-Control-Allow-Origin': '*' };
const SAMPLE = Object.fromEntries(['nbm', 'hrrr'].map((m) => [m, JSON.parse(fs.readFileSync(path.join(root, 'docs/beta/points-sample', m + '-sites.json'), 'utf8'))]));
/* the CVG sample run has no snow, so a copy gets synthetic snowfall (0.5 cm an hour 05-10Z; 1.2 cm in the first two
   windows past the hourly part) to give the totals something to add up. Labelled synthetic; the shipped samples are untouched */
const SNOWY = JSON.parse(JSON.stringify(SAMPLE.nbm));
{ const b = SNOWY.points.find((x) => x.id === 'cvg').members.deterministic;
  SNOWY.times.forEach((t, i) => { const h = Date.parse(t); if (h >= Date.parse('2026-12-27T05:00Z') && h <= Date.parse('2026-12-27T10:00Z')) b.hourly.snowfall[i] = 0.5; });
  b.intervals.snowfall.slice(0, 2).forEach((x) => (x.v = 1.2)); SNOWY.synthetic = 'snowfall added for tools/winter-commercial-check.js'; }
/* SYNTHETIC NBM snow odds to f054 (not a forecast) on a copy of SNOWY, in the collector's shape: one record per 6 h window
   ending f006 to f054, under the member's intervals, in %. The 12-18Z window is left out (a gap in the run); nothing past f054 */
const ODDS = { '0p1in': [30, 85, null, 50, 2, 2, 2, 2, 2], '1in': [5, 40, null, 20, 0.3, 0.3, 0.3, 0.3, 0.3], '2in': [0, 10, null, 0, 0, 0, 0, 0, 0],
  '4in': [0, 0.4, null, 0, 0, 0, 0, 0, 0], '6in': [0, 0, null, 0, 0, 0, 0, 0, 0], '8in': [0, 0, null, 0, 0, 0, 0, 0, 0], '10in': [0, 0, null, 0, 0, 0, 0, 0, 0], '12in': [0, 0, null, 0, 0, 0, 0, 0, 0] };
const ODDS54 = JSON.parse(JSON.stringify(SNOWY)); ODDS54.synthetic = 'snowfall and snow odds to f054 added for tools/winter-commercial-check.js';
{ const b = ODDS54.points.find((x) => x.id === 'cvg').members.deterministic, c0 = Date.parse(ODDS54.cycle), hz = (m) => new Date(m).toISOString().slice(0, 16) + 'Z';
  Object.entries(ODDS).forEach(([t, vs]) => { const k = `snowfall_probability_gt_${t}`; ODDS54.units[k] = '%';
    b.intervals[k] = vs.map((v, j) => (v == null ? null : { s: hz(c0 + j * 6 * H), e: hz(c0 + (j + 1) * 6 * H), v })).filter(Boolean); }); }
/* SYNTHETIC ECMWF IFS point file (not a forecast), in the collector's shape (tools/noaa-points.py): 3-hourly steps from 00Z,
   CC BY 4.0 with ECMWF's attribution, its type and raw type code (table 4.201) at each step: snow at 09Z and 12Z, code 12
   (freezing drizzle) at 15Z, code 3 (freezing rain) at 18Z, otherwise 0 (no precipitation, so no type) */
const IFS = (() => { const c0 = Date.parse('2026-12-27T00:00:00Z'), n = 49, times = Array.from({ length: n }, (_, i) => new Date(c0 + i * 3 * H).toISOString().slice(0, 16) + 'Z');
  const code = (t) => ({ '2026-12-27T09:00Z': 5, '2026-12-27T12:00Z': 5, '2026-12-27T15:00Z': 12, '2026-12-27T18:00Z': 3 })[t] || 0;
  const name = { 0: null, 3: 'freezing_rain', 5: 'snow', 12: 'freezing_rain' };
  const pt = (p) => ({ id: p.id, lat: p.lat, lon: p.lon, name: p.name, members: { deterministic: { hourly: { temperature_2m: times.map(() => -2), ptype: times.map((t) => name[code(t)]), ptype_code: times.map(code) } } } });
  return { schema: 2, method: 'noaa-points-v1', model: 'ifs', cycle: '2026-12-27T00:00:00Z', generatedAt: '2026-12-27T02:30:00Z', license: 'CC-BY-4.0',
    attribution: '© ECMWF, ECMWF open data (CC BY 4.0), source www.ecmwf.int; point values extracted by Forecast Ops', times,
    units: { temperature_2m: '°C', ptype: 'category', ptype_code: 'code' }, points: SAMPLE.nbm.points.map(pt), synthetic: 'IFS file for tools/winter-commercial-check.js' }; })();
const FILES = { nbm: SNOWY, hrrr: SAMPLE.hrrr, ifs: IFS };
/* SYNTHETIC ECMWF ENS file (not a forecast): 50 members, 3-hourly from 00Z to f60 only, every member at 2 °C (35.6 °F), CC BY 4.0 */
const ENSF = (() => { const c0 = Date.parse('2026-12-27T00:00:00Z'), times = Array.from({ length: 21 }, (_, i) => new Date(c0 + i * 3 * H).toISOString().slice(0, 16) + 'Z');
  const pt = (p) => ({ id: p.id, lat: p.lat, lon: p.lon, name: p.name, members: Object.fromEntries(Array.from({ length: 50 }, (_, k) => [`member${String(k + 1).padStart(2, '0')}`, { hourly: { temperature_2m: times.map(() => 2), precipitation: times.map(() => 1) } }])) });
  return { schema: 2, method: 'noaa-points-v1', model: 'ens', cycle: '2026-12-27T00:00:00Z', generatedAt: '2026-12-27T02:50:00Z', license: 'CC-BY-4.0', attribution: '© ECMWF, ECMWF open data (CC BY 4.0), source www.ecmwf.int; point values extracted by Forecast Ops', times,
    units: { temperature_2m: '°C', precipitation: 'mm' }, points: SAMPLE.nbm.points.map(pt), synthetic: 'ENS file for tools/winter-commercial-check.js' }; })();
/* SYNTHETIC GEFS ensemble file (not a forecast), the collector's shape: 3-hourly from 00Z to f168, control + 30 members.
   Member j has 2 m temperature -5 + 0.2 j °C at every step (so the 10th, 50th and 90th percentiles of all 31 are -4.4, -2.0 and
   0.4 °C = 24.08, 28.4 and 32.72 °F), and precipitation, which must never become snow. member30 has no value at 06Z */
const GEFS = (() => { const c0 = Date.parse('2026-12-27T00:00:00Z'), times = Array.from({ length: 57 }, (_, i) => new Date(c0 + i * 3 * H).toISOString().slice(0, 16) + 'Z');
  const mem = (j) => ({ hourly: { temperature_2m: times.map((t) => (j === 30 && t === '2026-12-27T06:00Z' ? null : -5 + 0.2 * j)), precipitation: times.map(() => 1) } });
  const pt = (p) => ({ id: p.id, lat: p.lat, lon: p.lon, name: p.name, members: Object.fromEntries([['control', mem(0)], ...Array.from({ length: 30 }, (_, k) => [`member${String(k + 1).padStart(2, '0')}`, mem(k + 1)])]) });
  return { schema: 2, method: 'noaa-points-v1', model: 'gefs', cycle: '2026-12-27T00:00:00Z', generatedAt: '2026-12-27T02:40:00Z', license: 'public-domain', times,
    units: { temperature_2m: '°C', precipitation: 'mm' }, points: SAMPLE.nbm.points.map(pt), synthetic: 'GEFS file for tools/winter-commercial-check.js' }; })();
/* SYNTHETIC IFS snow water (not a forecast): ECMWF sf in 3 h windows, as the collector writes it, 3 mm in each of 06-09Z and
   09-12Z (6 mm in all), 0 otherwise. Water only: ECMWF publishes no snowfall depth */
const IFS_W = JSON.parse(JSON.stringify(IFS));
{ const c0 = Date.parse(IFS_W.cycle), hz = (m) => new Date(m).toISOString().slice(0, 16) + 'Z';
  IFS_W.points.forEach((p) => { p.members.deterministic.intervals = { snow_water_equivalent: Array.from({ length: 48 }, (_, j) => ({ s: hz(c0 + j * 3 * H), e: hz(c0 + (j + 1) * 3 * H), v: j === 2 || j === 3 ? 3 : 0 })) }; });
  IFS_W.units.snow_water_equivalent = 'mm'; IFS_W.synthetic = 'IFS file with snow water for tools/winter-commercial-check.js'; }
/* SYNTHETIC new Winter fields (not a forecast) on copies of the samples, as the collector writes them (hour-ending values): the
   HRRR's own snowfall (0.5 cm an hour ending 07-12Z), freezing rain (0.5 mm an hour ending 10-11Z) and snow water (0.5 mm an
   hour with the snow);
   NBM ice (0.4 mm an hour ending 13-15Z) and NBM snowfall percentiles per 6 h window (06-12Z: 0.5, 2.5 and 6.0 cm; others 0) */
const HRRR_W = JSON.parse(JSON.stringify(SAMPLE.hrrr)), NBM_W = JSON.parse(JSON.stringify(SNOWY));
{ const b = HRRR_W.points.find((x) => x.id === 'cvg').members.deterministic, hr = (t) => new Date(Date.parse(t)).getUTCHours(), day27 = (t) => t.startsWith('2026-12-27');
  b.hourly.snowfall = HRRR_W.times.map((t, i) => (i === 0 ? null : day27(t) && hr(t) >= 7 && hr(t) <= 12 ? 0.5 : 0));
  b.hourly.freezing_rain = HRRR_W.times.map((t, i) => (i === 0 ? null : day27(t) && hr(t) >= 10 && hr(t) <= 11 ? 0.5 : 0));
  b.hourly.snow_water_equivalent = HRRR_W.times.map((t, i) => (i === 0 ? null : day27(t) && hr(t) >= 7 && hr(t) <= 12 ? 0.5 : 0));
  Object.assign(HRRR_W.units, { snowfall: 'cm', freezing_rain: 'mm', snow_water_equivalent: 'mm' }); HRRR_W.synthetic = 'snowfall, freezing rain and snow water added for tools/winter-commercial-check.js'; }
{ const b = NBM_W.points.find((x) => x.id === 'cvg').members.deterministic, c0 = Date.parse(NBM_W.cycle), hz = (m) => new Date(m).toISOString().slice(0, 16) + 'Z';
  b.hourly.ice_accumulation = NBM_W.times.map((t, i) => { const h = Date.parse(t); return b.hourly.snowfall[i] == null ? null : h >= Date.parse('2026-12-27T13:00Z') && h <= Date.parse('2026-12-27T15:00Z') ? 0.4 : 0; });
  b.intervals.ice_accumulation = (b.intervals.snowfall || []).map((x) => ({ ...x, v: 0 })); // the longer windows past the hourly part, dry
  const P = { 10: 0.5, 50: 2.5, 90: 6.0 };
  Object.entries(P).forEach(([q, v]) => { const k = `snowfall_p${q}`; NBM_W.units[k] = 'cm'; b.intervals[k] = Array.from({ length: 9 }, (_, j) => ({ s: hz(c0 + j * 6 * H), e: hz(c0 + (j + 1) * 6 * H), v: j === 1 ? v : 0 })); });
  NBM_W.units.ice_accumulation = 'mm'; NBM_W.synthetic = 'snowfall, ice and snowfall percentiles added for tools/winter-commercial-check.js'; }
/* SYNTHETIC snow odds (not a forecast), as the collector writes them (tools/noaa-points.py SNOW_ODDS): 6-hour windows on
   00/06/12/18Z. 00-06Z is under way at NOW; 06-12Z has odds; 12-18Z has a published 0% for 1" and up; 18-24Z has no 1"
   record (not published); 4" and up are left out of 18-24Z entirely */
const ODDSY = JSON.parse(JSON.stringify(SNOWY));
{ const b = ODDSY.points.find((x) => x.id === 'cvg').members.deterministic, W = (h) => ({ s: new Date(Date.parse('2026-12-27T00:00Z') + h * H).toISOString().slice(0, 16) + 'Z', e: new Date(Date.parse('2026-12-27T00:00Z') + (h + 6) * H).toISOString().slice(0, 16) + 'Z' });
  const T = { '0p1in': [10, 80, 30, 25], '1in': [2, 45, 0, null], '2in': [0, 20, 0, 5], '4in': [0, 5, 0, undefined], '6in': [0, 0, 0, undefined] };
  Object.entries(T).forEach(([t, vs]) => { const k = `snowfall_probability_gt_${t}`; ODDSY.units[k] = '%';
    b.intervals[k] = vs.map((v, i) => (v === null || v === undefined ? null : { ...W(i * 6), v })).filter(Boolean); });
  ODDSY.synthetic = 'snowfall and snow odds added for tools/winter-commercial-check.js'; }
const AIRPORT = { lat: 39.04456, lon: -84.67229, name: 'CVG Airport' }, DOWNTOWN = { lat: 39.1005, lon: -84.5017, name: 'Downtown Cincinnati' };

/* synthetic NWS grid: 1.0" of snow 06-12Z, 0.10" of ice 12-18Z, wording snow 06-12Z then freezing rain 12-15Z */
const iso = (ms) => new Date(ms).toISOString().replace('.000Z', '+00:00');
const D0 = Date.parse('2026-12-27T00:00:00Z');
const six = (f) => Array.from({ length: 28 }, (_, k) => ({ validTime: `${iso(D0 + k * 6 * H)}/PT6H`, value: f(k) }));
const GRID = { properties: { updateTime: iso(NOW - H), validTimes: `${iso(D0)}/P7D`,
  temperature: { uom: 'wmoUnit:degC', values: six(() => -2) },
  snowfallAmount: { uom: 'wmoUnit:mm', values: six((k) => (k === 1 ? 25.4 : 0)) },
  iceAccumulation: { uom: 'wmoUnit:mm', values: six((k) => (k === 2 ? 2.54 : 0)) },
  weather: { values: [
    { validTime: `${iso(D0 + 6 * H)}/PT6H`, value: [{ weather: 'snow', coverage: 'likely', intensity: 'moderate' }] },
    { validTime: `${iso(D0 + 12 * H)}/PT3H`, value: [{ weather: 'freezing_rain', coverage: 'chance', intensity: 'light' }] }] } } };
let grid = GRID;
/* DRY24: the dry grid with snow and ice amounts for the first 24 h only (00Z Dec 27 to 00Z Dec 28, Sun 7 PM EST), so the NWS stops early */
const DRY = JSON.parse(JSON.stringify(GRID)); DRY.properties.snowfallAmount.values.forEach((x) => (x.value = 0)); DRY.properties.iceAccumulation.values.forEach((x) => (x.value = 0)); DRY.properties.weather.values = [];
const DRY24 = JSON.parse(JSON.stringify(DRY)); ['snowfallAmount', 'iceAccumulation'].forEach((k) => { DRY24.properties[k].values = DRY24.properties[k].values.slice(0, 4); });
function nws(u) {
  const p = u.pathname;
  if (p.startsWith('/points/')) return { properties: { gridId: 'ILN', gridX: 30, gridY: 40, timeZone: 'America/New_York', forecast: 'https://api.weather.gov/gridpoints/ILN/30,40/forecast',
    forecastHourly: 'https://api.weather.gov/gridpoints/ILN/30,40/forecast/hourly', forecastGridData: 'https://api.weather.gov/gridpoints/ILN/30,40', relativeLocation: { properties: { city: 'Hebron', state: 'KY' } } } };
  if (/\/forecast(\/hourly)?$/.test(p)) return { properties: { updateTime: iso(NOW - H), periods: [] } };
  return grid;
}

/* the NBM snow over [s, e] straight from the raw file at a site, in inches: hour-ending values plus the longer windows */
function rawNbmSnow(site, s, e) {
  const f = SNOWY, b = f.points.find((p) => p.id === site).members.deterministic, out = [];
  f.times.forEach((t, i) => { const v = b.hourly.snowfall[i]; if (v != null) out.push({ s: Date.parse(t) - H, e: Date.parse(t), v }); });
  (b.intervals.snowfall || []).forEach((x) => out.push({ s: Date.parse(x.s), e: Date.parse(x.e), v: x.v }));
  const inside = out.filter((x) => x.s >= s && x.e <= e), cover = out.filter((x) => x.e > s && x.s < e);
  return { total: inside.reduce((a, x) => a + x.v, 0) / 2.54, upper: cover.reduce((a, x) => a + x.v, 0) / 2.54 };
}

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => { const f = path.resolve(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, '') || 'index.html');
  if (!f.startsWith(root)) { res.writeHead(403); return res.end(); } fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); res.end(d); }); });
let failed = 0;
const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const list = (o) => Object.entries(o).map(([k, n]) => `${k}×${n}`).join(', ') || 'none';

/* every word a reader can see, with each fold opened; the source line's own "no Open-Meteo" is the one allowed mention */
const meteoWords = (p) => p.evaluate(() => { document.querySelectorAll('details').forEach((d) => { d.open = true; });
  return (document.body.innerText.replace(/\bno Open-Meteo/gi, '').match(/[^.\n]*Open-Meteo[^.\n]*/gi) || []).map((x) => x.trim()); });
async function open(browser, base, where, { profile = 'commercial', phone = false, files = FILES, win = null, nwsGrid = GRID } = {}) {
  grid = nwsGrid;
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'America/New_York' } : { viewport: { width: 1280, height: 960 }, timezoneId: 'America/New_York' });
  const st = { restricted: {}, outside: {}, points: [], errors: [] }, key = (u) => u.hostname + u.pathname.split('/').slice(0, 3).join('/');
  await ctx.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    const pm = /\/feeds\/points\/(nbm|hrrr|gfs|gefs|ifs|ens|aifs)-sites\.json$/.exec(u.pathname);
    if (pm) { st.points.push(pm[1]); const f = files[pm[1]]; return f ? r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(f) }) : r.fulfill({ status: 404, headers: CORS, body: '' }); }
    if (u.origin === base) return r.continue();
    if (RESTRICTED.some((x) => x.test(u.hostname))) { st.restricted[key(u)] = (st.restricted[key(u)] || 0) + 1; return r.abort(); }
    if (!ALLOWED.some((x) => x.test(u.hostname))) { st.outside[key(u)] = (st.outside[key(u)] || 0) + 1; return r.abort(); }
    if (u.hostname === 'api.weather.gov') { const b = nws(u); return b ? r.fulfill({ status: 200, headers: CORS, contentType: 'application/geo+json', body: JSON.stringify(b) }) : r.fulfill({ status: 503, headers: CORS, body: '' }); } // a null grid: the NWS grid fails
    return r.fulfill({ status: 404, headers: CORS, body: '' });
  });
  await ctx.addInitScript((w) => { localStorage.setItem('beta_analytics_optout', '1'); localStorage.setItem('fo_analytics_optout', '1'); localStorage.setItem('ops_cvg_default_v1', 'true'); if (w) localStorage.setItem('ops_winter_win', JSON.stringify(w)); }, win);
  const p = await ctx.newPage(); p.on('pageerror', (e) => st.errors.push(e.message));
  await p.clock.install({ time: new Date(NOW - 60000) }); await p.clock.pauseAt(new Date(NOW));
  await p.goto(`${base}/winter.html?${profile ? `data=${profile}&` : ''}lat=${where.lat}&lon=${where.lon}&name=${encodeURIComponent(where.name)}`);
  for (let i = 0; i < 120; i++) { if (profile !== 'commercial' || await p.evaluate(() => /Whole window/.test(document.getElementById('amtCard').textContent)).catch(() => false)) break; await p.clock.runFor(250); await new Promise((r) => setTimeout(r, 25)); }
  await p.clock.runFor(1500);
  return { ctx, p, st };
}
const read = (p) => p.evaluate(() => { const t = (id) => (document.getElementById(id) || {}).textContent || '';
  const rows = (sel) => [...document.querySelectorAll(sel + ' tbody tr')].map((tr) => [...tr.children].map((td) => td.textContent.trim()));
  const head = (sel) => [...document.querySelectorAll(sel + ' thead th')].map((th) => th.textContent.trim());
  return { odds: t('oddsSub') + t('odds'), oddsHead: head('.wc-odds'), oddsRows: rows('.wc-odds'), lead: t('winterRead'), leadHidden: document.getElementById('winterRead').hidden,
    leadKind: (document.querySelector('[data-lead]') || {}).dataset ? (document.querySelector('[data-lead]') || { dataset: {} }).dataset.lead : null, profiles: t('tSub'), foot: (document.querySelector('.foot-attribution') || {}).textContent || '', button: t('runBtn').trim(),
    foldsHidden: [...document.querySelectorAll('.side-extra details.fold')].every((d) => d.hidden), amt: rows('.wc-amounts'), amtHead: head('.wc-amounts'), pt: rows('.wc-ptype'), ptHead: head('.wc-ptype'), sources: t('models'), msg: t('runMsg'),
    hiddenPlume: document.getElementById('chartTitle').closest('.card').hidden, hiddenDaily: document.getElementById('dailyTitle').closest('.card').hidden,
    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 }; });

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  try {
    /* 1. CVG airport, desktop: NWS + NBM + HRRR */
    { const { ctx, p, st } = await open(browser, base, AIRPORT), v = await read(p);
      { const w = await meteoWords(p); check(!w.length, `airport: no Open-Meteo credit or wording anywhere on the page, folds open (${w.join(' | ')})`); }
      check(!Object.keys(st.restricted).length, `airport: no request to a restricted host (${list(st.restricted)})`);
      check(!Object.keys(st.outside).length, `airport: no request outside the commercial allowlist (${list(st.outside)})`);
      check(st.points.sort().join() === 'ens,gefs,hrrr,ifs,nbm', `airport: reads exactly the NBM, HRRR, ECMWF IFS, GEFS and ECMWF ENS point files (${st.points.join() || 'none'})`);
      /* parity G2: with no GEFS file the temperature chart stays hidden, and the sources say why */
      check(!(await p.evaluate(() => !!document.querySelector('#ctabs [data-ct=temp]'))) && /NOAA GEFS<\/b>: not used \(point file not published yet\)/.test(await p.evaluate(() => document.getElementById('models').innerHTML)), 'temperature spread: no tab with no GEFS file, named in the sources');
      check(/Not available yet/.test(v.odds) && /NBM's own snow odds/.test(v.odds) && /never turn rain/.test(v.odds) && !/on this plan/.test(v.odds), 'airport: snow odds say "Not available yet", and why');
      /* Brad's #261 preview (heads-up#84 8195963580): a plain data-availability label, never "on this plan" (it reads like a paid tier) */
      check(/^Not in our data yet\./.test(v.profiles) && /surface fields only/.test(v.profiles) && !/plan/i.test(v.profiles + v.odds), `airport: profiles say "Not in our data yet", and why; no "plan" wording (${v.profiles.slice(0, 90)})`);
      { const all = await p.evaluate(() => document.body.innerText); check(!/on this plan/i.test(all), 'airport: no "on this plan" wording anywhere on the page'); }
      /* the lead card: what could stick, when, and from which source; coverage of each source */
      check(!v.leadHidden && v.leadKind === 'wet' && /Snow or ice is forecast in this window/.test(v.lead), `lead: shown, and says snow or ice is forecast (${v.lead.slice(0, 120)})`);
      check(/snow from Sun 1 AM EST \(NWS\)/.test(v.lead) && /ice from Sun 7 AM EST \(NWS\)/.test(v.lead), 'lead: NWS snow from 1 AM and ice from 7 AM, each named as NWS');
      check(/Official NWS forecast: snow 1\.0", ice 0\.10"/.test(v.lead) && /NOAA NBM snowfall \(model guidance, its own snow\): /.test(v.lead), 'lead: the official NWS amounts and the NBM guidance amount are separate lines');
      check(/isn't judged yet/.test(v.lead) && /not snow depth/.test(v.lead) && !/7:1/.test(v.lead), 'lead: pavement vs grass is plainly not judged yet; snowfall is not depth; no 7:1');
      check(/NBM snow odds: none in this run/.test(v.lead) && !/NBM snow odds<\/b>, highest/.test(v.lead) && /HRRR type through/.test(v.lead) && /NWS amounts through/.test(v.lead), `lead: without odds in the file it says so; coverage names where each source stops (${(v.lead.match(/Covered:[^]*?guessed/) || [''])[0]})`);
      { const ct = await p.evaluate(() => [...document.querySelectorAll('#ctabs .tab')].map((b) => b.textContent).join('|') + '/' + document.getElementById('tabs').hidden + '/' + document.getElementById('chartTitle').textContent);
        check(!v.hiddenPlume && ct === 'Snow per hour/true/Snow per hour, by model' && !v.hiddenDaily && v.foldsHidden, `airport: the chart card shows Snow per hour (G3), the ensemble tabs and Open-Meteo notes are hidden; the day-by-day card is shown (G1) (${ct})`); }
      check(/NWS forecast and NOAA NBM and HRRR point files/.test(v.foot) && !/Open-Meteo/.test(v.foot), `airport: the footer credits the NWS and NOAA, not Open-Meteo ("${v.foot.slice(0, 90)}")`);
      check(/^Load forecast$/i.test(v.button), `airport: the button says Load forecast, not Fetch ensembles ("${v.button}")`);
      check(v.amtHead.join('|') === 'Hours (EST)|NBM snow (in)|NWS snow (in)|NWS ice (in)', `airport: amounts show NBM beside the NWS, never blended (${v.amtHead.join(' | ')})`);
      const tot = v.amt[v.amt.length - 1], raw = rawNbmSnow('cvg', Math.floor(NOW / H) * H, Math.floor(NOW / H) * H + 72 * H);
      const shown = parseFloat(tot[1]);
      check(raw.total > 1 && tot[0] === 'Whole window' && shown >= raw.total - 0.051 && shown <= raw.upper + 0.051, `airport: NBM 72 h snow ${tot[1]}" matches the raw file sum ${raw.total.toFixed(2)}" (up to ${raw.upper.toFixed(2)}" with windows crossing the edge)`);
      check(tot[2] === '1.0' && tot[3] === '0.10', `airport: NWS window totals 1.0" snow and 0.10" ice (${tot[2]}, ${tot[3]})`);
      const b0612 = v.amt.find((r) => /^Sun 1 AM – 7 AM$/.test(r[0]));
      check(b0612 && b0612[2] === '1.0', `airport: the 06-12Z block (1-7 AM EST) carries the NWS 1.0" (${b0612 ? b0612.join(' | ') : 'no such row'})`);
      check(v.amt.length === 1 + Math.ceil((72 * H - (6 * H - (Math.floor(NOW / H) * H) % (6 * H))) / (6 * H)) + 1, `airport: 6-hour blocks on the synoptic hours, first one from now (${v.amt.length - 1} rows + total)`);
      check(v.ptHead.join('|') === 'Hours (EST)|NWS|HRRR type|ECMWF type|NBM chance' && v.pt.length === 16, `airport: type table has NWS, HRRR, ECMWF and NBM columns, 16 three-hour blocks (${v.ptHead.join(' | ')}; ${v.pt.length})`);
      check(v.pt.some((r) => /^Sun 1 AM/.test(r[0]) && r[1] === 'Snow') && v.pt.some((r) => /^Sun 7 AM/.test(r[0]) && r[1] === 'Freezing rain'), 'airport: NWS wording reads Snow 1-4 AM and Freezing rain 7-10 AM EST');
      check(v.pt.every((r) => r[2] && r[3]), 'airport: every block has an HRRR and an NBM entry (a type, "—", "past the run" or "none 10%+")');
      check(v.pt.filter((r) => r[2] === 'past the run').length > 0, 'airport: blocks past the 18 h HRRR sample run say so, not a blank');
      check(/NBM run 2026-12-27 00Z/.test(v.sources) && /HRRR run 2026-12-26 23Z/.test(v.sources) && /No Open-Meteo request/.test(v.sources), 'airport: sources name each run and say no Open-Meteo request is made');
      check(!st.errors.length, `airport: no page errors (${st.errors.join('; ') || 'none'})`);
      await ctx.close(); }
    /* 1b. NBM odds to f054 in the file: the lead quotes the highest single 6 h period for more than 0.1" and 1", with the
       period, never a sum, and says the odds stop at f054 (Tue 1 AM EST); no signal tier is made from them */
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { files: { nbm: ODDS54, hrrr: SAMPLE.hrrr } }), v = await read(p);
      check(v.leadKind === 'wet' && /more than 0\.1" 85% Sun 1 AM – 7 AM; more than 1" 40% Sun 1 AM – 7 AM/.test(v.lead), `lead with odds: the highest single-period NBM odds, with the period (${(v.lead.match(/NBM snow odds, highest[^.]*/) || [''])[0]})`);
      check(!(await p.evaluate(() => document.querySelector('table.wc-swe'))), 'snow by model: no table when no file carries snow water');
      check(/NBM snow odds through Tue 1 AM EST/.test(v.lead), `lead with odds: coverage says the NBM odds stop at f054 (${(v.lead.match(/Covered:[^]*?guessed/) || [''])[0]})`);
      check(!/HIGH|ELEVATED|MARGINAL/.test(v.odds + v.lead) && !st.errors.length, 'lead with odds: no signal tier is made from NBM odds; no page errors');
      await ctx.close(); }
    /* 2. phone, same point, with odds in the file so the table is drawn */
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { phone: true, files: { nbm: ODDS54, hrrr: SAMPLE.hrrr } }), v = await read(p);
      check(!v.overflow && !st.errors.length && v.amt.length > 1, `phone: no sideways scroll, no errors, amounts drawn (${v.amt.length} rows)`);
      const ph = await p.evaluate(() => { const t = document.querySelector('table.wc-odds'); if (!t) return { table: 'missing' };
        const w = t.parentElement, c = [...t.querySelectorAll('tbody td')].find((x) => x.textContent === '30%'); if (!c) return { cell: 'no 30% cell' };
        const lh = parseFloat(getComputedStyle(c).lineHeight) || 20;
        return { paged: !!(w.previousElementSibling && w.previousElementSibling.classList.contains('table-pager')) || t.classList.contains('paged-detail-table'), shown: [...t.querySelectorAll('thead th')].filter((x) => !x.hidden && x.offsetWidth > 0).length,
          fits: t.offsetWidth <= w.clientWidth + 1, oneLine: c.getClientRects().length && c.firstChild && (() => { const r = document.createRange(); r.selectNodeContents(c); return r.getClientRects().length === 1; })(), lh }; });
      check(!ph.paged && ph.shown === 6 && ph.fits, `phone: the snow-odds table shows all six columns at once, unpaged, within the width (${JSON.stringify(ph)})`);
      check(ph.oneLine, 'phone: a percentage such as "30%" stays on one line'); await ctx.close(); }
    /* 3. downtown: no point site within 3 km, so the NWS alone, and the files are named as not near here */
    { const { ctx, p, st } = await open(browser, base, DOWNTOWN), v = await read(p);
      check(v.amtHead.join('|') === 'Hours (EST)|NWS snow (in)|NWS ice (in)' && v.ptHead.join('|') === 'Hours (EST)|NWS', `downtown: NWS columns only (${v.amtHead.join(' | ')}; ${v.ptHead.join(' | ')})`);
      check(/NBM, HRRR, ECMWF IFS: no site near this location/.test(v.sources), 'downtown: sources say NBM, HRRR and ECMWF IFS have no site near here');
      check(/Not available yet/.test(v.odds) && !v.oddsRows.length, 'downtown: snow odds keep the "not available yet" note, with no table');
      check(/Not used:[^]*NBM: no site near here/.test(v.lead) && !/NBM snow odds/.test(v.lead), 'downtown: the lead names NBM as not used here and quotes no NBM odds');
      check(/^Not covered: no point site near this location, so this is the NWS forecast only · times in /.test(v.msg), `downtown: the status line says "Not covered" first (${v.msg})`);
      check(!Object.keys(st.restricted).length && !Object.keys(st.outside).length && !st.errors.length, 'downtown: no restricted or outside request, no errors'); await ctx.close(); }
    /* 4. NBM not published, HRRR older than allowed: each named with its reason, nothing replaces them */
    { const old = JSON.parse(JSON.stringify(SAMPLE.hrrr)); old.cycle = '2026-12-26T12:00:00Z'; old.generatedAt = '2026-12-26T14:20:00Z';
      const { ctx, p, st } = await open(browser, base, AIRPORT, { files: { nbm: null, hrrr: old } }), v = await read(p);
      check(/NBM: not used \(point file not published yet\)/.test(v.sources) && /HRRR: not used \(run older than allowed\)/.test(v.sources), 'missing: NBM "not published yet", HRRR "run older than allowed"');
      check(v.amtHead.length === 3 && v.ptHead.length === 2 && v.amt[v.amt.length - 1][1] === '1.0', 'missing: NWS amounts and wording still shown, alone');
      /* ws4 (8199470130): the footer credits ECMWF only when its file is used; here the IFS file isn't published */
      check(/NWS forecast and NOAA NBM and HRRR point files \(public domain\), processed by Forecast Ops/.test(v.foot) && !/ECMWF/.test(v.foot), `missing: no ECMWF credit when no ECMWF file is used ("${v.foot.slice(-120)}")`);
      check(!Object.keys(st.restricted).length && !st.errors.length, 'missing: still no restricted request, no errors'); await ctx.close(); }
    /* 4b. a dry window: the NWS grid and the NBM sample carry no snow or ice, and that run carries no snow odds */
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { files: { nbm: SAMPLE.nbm, hrrr: SAMPLE.hrrr }, nwsGrid: DRY }), v = await read(p);
      check(v.leadKind === 'dry' && /No snow or ice amounts are forecast in this window/.test(v.lead) && !/is forecast in this window/.test(v.lead), `dry: the lead says plainly that no snow or ice amounts are forecast (${v.lead.slice(0, 110)})`);
      check(/Official NWS forecast: snow 0, ice 0/.test(v.lead) && /NBM snow odds: none in this run/.test(v.lead), 'dry: the lead shows the measured NWS zeros and says this NBM run has no snow odds');
      check(/Not available yet/.test(v.odds) && !v.oddsRows.length, 'dry: no odds in this run, so the note stays and no 0% is drawn');
      check(!st.errors.length && !Object.keys(st.restricted).length, 'dry: no page errors, no restricted request'); await ctx.close(); }
    /* 4c. ws4's review (#84 8198526761): never an all-clear past what the sources cover. NWS amounts for 24 of the 72 h and
       no point site: dry is said only through the NWS reach. The NWS grid failing with no point site: no source covers it */
    { const { ctx, p, st } = await open(browser, base, DOWNTOWN, { nwsGrid: DRY24 }), v = await read(p);
      check(v.leadKind === 'dry-partial' && /No snow or ice amounts are forecast through Sun 7 PM EST; after that, no source covers this window/.test(v.lead) && !/forecast in this window/.test(v.lead), `partial: dry only through the NWS reach, then "no source covers" (${v.lead.slice(0, 140)})`);
      check(!st.errors.length, 'partial: no page errors'); await ctx.close(); }
    { const { ctx, p, st } = await open(browser, base, DOWNTOWN, { nwsGrid: null }), v = await read(p);
      check(v.leadKind === 'none' && /No source covers this window/.test(v.lead) && !/No snow or ice amounts are forecast/.test(v.lead) && /Official NWS forecast: no snow or ice amounts came back/.test(v.lead) && /NWS amounts: none came back/.test(v.lead) && !/through —/.test(v.lead), `no source: says no source covers the window, never "no snow" (${v.lead.slice(0, 400)})`);
      check(!st.errors.length && !Object.keys(st.restricted).length, 'no source: no page errors, no restricted request'); await ctx.close(); }
    { const WC = require('../assets/winter-commercial.js'), s0 = Date.parse('2026-12-27T03:00Z');
      const h = WC.leadHtml({ used: {}, missing: [], notHere: [{ name: 'NBM' }, { name: 'HRRR' }], nwsOk: false, nwsReason: '503', nwsReach: null, nbmReach: null, odds: null, reach: null,
        amounts: [{ s: s0, e: s0 + 6 * H, nbm: null, nwsSnow: null, nwsIce: null }], total: { s: s0, e: s0 + 72 * H, nbm: null, nwsSnow: null, nwsIce: null } }, 'America/New_York');
      check(/data-lead="none"/.test(h) && /No source covers this window/.test(h) && /not available \(503\)/.test(h) && !/No snow or ice amounts are forecast/.test(h), 'no source (NWS answer failed, no NBM): "No source covers this window", never "no snow"') }
    /* 4d. only the NBM has snow (NWS dry): the headline names NBM guidance, not the forecast */
    { const { ctx, p } = await open(browser, base, AIRPORT, { nwsGrid: DRY }), v = await read(p);
      check(v.leadKind === 'wet-guidance' && /Snow shows in NBM guidance in this window/.test(v.lead) && /none in the official NWS forecast/.test(v.lead) && !/Snow or ice is forecast/.test(v.lead), `NBM only: the headline says NBM guidance, and that the NWS forecast has none (${v.lead.slice(0, 160)})`); await ctx.close(); }
    /* 4e. the new Winter fields (heads-up#84 8197513705): the HRRR's own snowfall and freezing rain lead the amounts for its run,
       NBM ice and its snowfall range beside them, ECMWF's type with code 12 named; each model apart from the official NWS */
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { files: { nbm: NBM_W, hrrr: HRRR_W, ifs: IFS_W } }), v = await read(p);
      /* D2's parity-safe step (ws0): each model's own snowfall beside its snow water; water only reads "not estimated from snow water" (ws4 8203738144, was "depth not estimated" */
      const sw = await p.evaluate(() => [...document.querySelectorAll('table.wc-swe tr')].map((tr) => [...tr.cells].map((c) => c.textContent.replace(/\s+/g, ' ').trim()).join('|')));
      check(sw[0] === 'Model|Its own snowfall (in)|Snow water, melted (in)' && sw.includes('NOAA HRRR (through Sun 12 PM EST)|1.2|0.12') && sw.includes('ECMWF IFS|none published; not estimated from snow water|0.24') && sw.some((x) => /^NOAA NBM\|[\d.]+\|not published$/.test(x)), `snow by model: own snowfall and snow water; ECMWF water only, no depth (${sw.join(' / ')})`);
      check(/ECMWF IFS snow water \(model guidance, melted\): 0\.24"; snowfall not estimated from snow water\./.test(v.lead), 'snow by model: the lead names ECMWF snow water and says no depth is estimated');
      /* D2 (owner decision, heads-up#84 8203621153): 10:1 is an optional labelled scenario, off by default; never 7:1 or Kuchera */
      { const off = await p.evaluate(() => { const c = document.getElementById('amtCard'), t = c.querySelector('table.wc-swe'), x = c.cloneNode(true); x.querySelectorAll('.wc-ten-opt').forEach((n) => n.remove());
          return { th: [...t.rows[0].cells].map((c) => c.textContent), box: !!c.querySelector('input.wc-ten:not(:checked)'), rest: x.textContent + document.getElementById('winterRead').textContent }; });
        check(off.box && off.th.length === 3 && !/10:1|7:1|Kuchera|ratio/i.test(off.rest), `10:1: off by default, only its unchecked toggle names it; no 7:1 or Kuchera (${off.th.join('|')})`); }
      await p.click('input.wc-ten'); await p.clock.runFor(200);
      { const on = await p.evaluate(() => ({ rows: [...document.querySelectorAll('table.wc-swe tr')].map((tr) => [...tr.cells].map((c) => c.textContent.replace(/\s+/g, ' ').trim()).join('|')), note: (document.querySelector('.wc-ten-note') || {}).textContent || '', lead: document.getElementById('winterRead').textContent, all: document.getElementById('amtCard').textContent }));
        check(on.rows[0] === 'Model|Its own snowfall (in)|Snow water, melted (in)|10:1 scenario (in)' && on.rows.includes('NOAA HRRR (through Sun 12 PM EST)|1.2|0.12|1.2') && on.rows.includes('ECMWF IFS|none published; not estimated from snow water|0.24|2.4') && on.rows.some((x) => /^NOAA NBM\|[\d.]+\|not published\|no snow water$/.test(x)), `10:1: when turned on, a labelled column from snow water only (${on.rows.join(' / ')})`);
        /* ws4 (8203942696): the subtitle stays true with the scenario on */
        check(/Snowfall is shown only where a model publishes its own; snow water is never made into a snowfall forecast\./.test(on.all) && !/No snow depth is estimated/.test(on.all), 'snow by model: the subtitle stays true with the 10:1 scenario on');
        check(/a fixed what-if, not a forecast of snow depth/.test(on.note) && !/10:1/.test(on.lead) && !/7:1|Kuchera/.test(on.all), '10:1: labelled a what-if, never in the lead; still no 7:1 or Kuchera'); }
      { await p.reload(); for (let i = 0; i < 60 && !(await p.evaluate(() => !!document.querySelector('table.wc-swe')).catch(() => false)); i++) await p.clock.runFor(500);
        check(await p.evaluate(() => document.querySelectorAll('table.wc-swe tr:first-child th').length === 4 && document.querySelector('input.wc-ten').checked), '10:1: the reader\'s choice is remembered'); }
      /* parity G1 (heads-up#84 8204094257): day by day from each source's own amounts, cut at local midnights; n/a where a
         source doesn't cover the whole day, "past the run" after the HRRR's end; lows and highs only when every hour is there */
      { const dd = await p.evaluate(() => [document.getElementById('dailyTitle').textContent, (document.querySelector('.wc-daily-sub') || {}).textContent || '', ...[...document.querySelectorAll('#daily tr')].map((tr) => [...tr.cells].map((c) => c.textContent.trim()).join('|'))]);
        check(dd[0] === 'Day by day, within the 72-hour window' && dd[2] === 'Day|Hours (EST)|HRRR snow (in)|NBM snow (in)|NWS snow (in)|NWS ice (in)|NBM low · high|NWS low · high' && dd.length === 7
          && /^Sat, Dec 26\|10 PM–12 AM\|/.test(dd[3]) && dd[4] === 'Sun, Dec 27|All day|n/a|1.0|1.0|0.10|35° · 43°|28° · 28°' && /^Mon, Dec 28\|All day\|past the run\|.*\|— · —\|28° · 28°$/.test(dd[5]) && /^Tue, Dec 29\|12 AM–10 PM\|past the run\|/.test(dd[6]),
          `day by day: per local day, own amounts, n/a / past the run, lows and highs only when whole (${dd.slice(2).join(' / ')})`);
        check(/never computed from precipitation/.test(dd[1]) && /never blended/.test(dd[1]), 'day by day: the note says own amounts only, never blended'); }
    /* ws4 (8204365524): 2 m temperature is instantaneous, so a day's low and high read its own hours, 00:00 to 23:00 local, like the
       NWS column; the next midnight (Mon 12 AM EST = 05Z Dec 28), made the coldest hour here, belongs to Monday, not Sunday */
    { const COLD = JSON.parse(JSON.stringify(NBM_W)), cb = COLD.points.find((x) => x.id === 'cvg').members.deterministic, i = COLD.times.indexOf('2026-12-28T05:00Z');
      cb.hourly.temperature_2m[i] = -20; COLD.synthetic = 'NBM_W with -20 °C at 05Z Dec 28 for tools/winter-commercial-check.js';
      const { ctx, p } = await open(browser, base, AIRPORT, { files: { nbm: COLD, hrrr: HRRR_W, ifs: IFS_W } });
      const sun = await p.evaluate(() => [...document.querySelectorAll('#daily tr')].map((tr) => [...tr.cells].map((c) => c.textContent.trim()).join('|')).find((x) => /^Sun, Dec 27/.test(x)) || '');
      check(i > 0 && /\|35° · 43°\|28° · 28°$/.test(sun), `day by day: the next midnight's cold hour stays out of Sunday's NBM low (${sun})`); await ctx.close(); }
      /* parity G3 (heads-up#84 8204094257): snow per hour, each model's own one-hour snowfall; HRRR_W has 0.5 cm in each hour
         ending 07-12Z Dec 27 (0.2 in), and its run ends at 17Z (Sun 12 PM EST); nothing past a model's hourly values, nothing from precipitation */
      { const g3 = await p.evaluate(() => { const ch = Chart.getChart('chart'); return { title: document.getElementById('chartTitle').textContent, sub: document.getElementById('chartSub').textContent,
          labels: ch.data.labels, ds: ch.data.datasets.map((d) => ({ n: d.label, v: d.data.map((x) => (x == null ? null : Math.round(x * 1000) / 1000)) })), leg: document.getElementById('legend').textContent }; });
        const H3 = g3.ds.find((d) => d.n === 'HRRR'), i7 = g3.labels.indexOf('Sun 2 AM'), last = H3 ? H3.v.reduce((j, x, k) => (x == null ? j : k), -1) : -1;
        check(g3.title === 'Snow per hour, by model' && g3.labels.length === 72 && g3.labels[0] === 'Sat 11 PM' && g3.ds.map((d) => d.n).join() === 'HRRR,NBM' && /HRRR.*NBM/.test(g3.leg), `snow per hour: HRRR and NBM lines over the window's 72 hours (${g3.title}; ${g3.labels.length}; ${g3.ds.map((d) => d.n)})`);
        check(i7 > 0 && H3.v[i7] === 0.197 && H3.v[i7 - 1] === 0 && g3.labels[last] === 'Sun 12 PM' && H3.v.slice(last + 1).every((x) => x == null), `snow per hour: the HRRR's own 0.2 in hours, and its line stops at the end of its run (${H3 && H3.v.slice(0, 12)}; last ${g3.labels[last]})`);
        check(/HRRR through Sun 12 PM; NBM through Mon 7 PM\./.test(g3.sub) && /Longer windows aren't split into hours, and nothing is computed from precipitation/.test(g3.sub) && /The earlier page showed the ensemble median and 90th percentile here; no ensemble snowfall is in our data\./.test(g3.sub), `snow per hour: the note names how far each model's hourly values go (${g3.sub.slice(0, 160)})`); }
      /* parity G4 (heads-up#84 8204094257): surface temperatures. Expected values computed from the fixtures: the mean of HRRR_W
         and NBM_W 2 m temperature (and dew point) at each hour, IFS_W at its 3-hourly steps only, the NWS grid (-2 °C) */
      { const at = (f, k, ms) => { const i = f.times.findIndex((t) => Date.parse(t) === ms), a = f.points.find((x) => x.id === 'cvg').members.deterministic.hourly[k]; return i < 0 || !a || a[i] == null ? null : a[i] * 9 / 5 + 32; };
        const m0 = Date.parse('2026-12-27T03:00Z'), m1 = m0 + H, mean = (k, m) => { const xs = [at(HRRR_W, k, m), at(NBM_W, k, m)].filter((x) => x != null); return xs.length ? Math.round(xs.reduce((a, c) => a + c, 0) / xs.length * 100) / 100 : null; };
        const g4 = await p.evaluate(() => { const ch = Chart.getChart('tChart'); return ch ? { title: document.getElementById('tTitle').textContent, sub: (document.querySelector('.wc-sfc-sub') || {}).textContent || '', na: document.getElementById('tSub').textContent,
          n: ch.data.labels.length, l0: ch.data.labels[0], ds: ch.data.datasets.map((d) => [d.label, d.data.slice(0, 2).map((x) => (x == null ? null : Math.round(x * 100) / 100))]), leg: document.getElementById('tLegend').textContent } : null; });
        const want = [['Temperature', [mean('temperature_2m', m0), mean('temperature_2m', m1)]], ['Dew point', [mean('dew_point_2m', m0), mean('dew_point_2m', m1)]], ['ECMWF IFS temperature', [28.4, null]], ['NWS temperature', [28.4, 28.4]], ['32°F', [32, 32]]];
        check(g4 && g4.title === 'Surface temperatures (upper-air profiles not in our data yet)' && g4.n === 73 && g4.l0 === 'Sat 10 PM' && JSON.stringify(g4.ds) === JSON.stringify(want) && want[0][1][0] != null,
          `surface: model mean at each hour, IFS at its steps only, NWS, 32°F (${g4 && JSON.stringify(g4.ds)} vs ${JSON.stringify(want)}; ${g4 && g4.n})`);
        check(/the mean of HRRR and NBM at each hour \(equal weight, each where it has a value; HRRR through Sun 12 PM\)/.test(g4.sub) && /ECMWF IFS temperature as its own points \(3-hourly\)/.test(g4.sub) && /Wet-bulb isn't drawn yet/.test(g4.sub) && /^Not in our data yet\./.test(g4.na) && /Temperature.*Dew point.*ECMWF IFS temperature.*NWS temperature/.test(g4.leg),
          `surface: the note (blend, coverage, no wet-bulb), the profiles still "not in our data yet" (${g4.sub.slice(0, 200)})`); }
      check(v.amtHead.join('|') === 'Hours (EST)|HRRR snow (in)|NBM snow (in)|NWS snow (in)|HRRR freezing rain (in)|NBM ice (in)|NWS ice (in)', `fields: snow then ice columns, the HRRR first, the official NWS last in each (${v.amtHead.join(' | ')})`);
      const row = (lab) => v.amt.find((r) => r[0] === lab) || [];
      check(row('Sun 1 AM – 7 AM')[1] === '1.2' && row('Sun 1 AM – 7 AM')[3] === '1.0', `fields: 06-12Z, HRRR 1.2" of its own snow beside the NWS 1.0" (${row('Sun 1 AM – 7 AM').join(' | ')})`);
      check(row('Sun 1 AM – 7 AM')[4] === '0.04' && row('Sun 7 AM – 1 PM')[5] === '0.05' && row('Sun 7 AM – 1 PM')[6] === '0.10', `fields: HRRR freezing rain 0.04" (06-12Z); 12-18Z NBM ice 0.05", NWS ice 0.10" (${row('Sun 1 AM – 7 AM')[4]} / ${row('Sun 7 AM – 1 PM').join(' | ')})`);
      check(row('Sun 7 AM – 1 PM')[1] === 'n/a', 'fields: a block the HRRR run ends inside reads n/a, not a partial total');
      check(v.amt.filter((r) => r[1] === 'past the run').length > 0 && v.amt.filter((r) => r[1] === 'past the run').every((r) => r[4] === 'past the run'), 'fields: blocks past the 18 h HRRR run say "past the run" for its snow and freezing rain');
      const rg = await p.evaluate(() => [...document.querySelectorAll('table.wc-range tr')].map((tr) => [...tr.cells].map((c) => c.textContent.trim())));
      check(rg.length > 2 && rg[0].join('|') === '6-hour period (EST)|10th (in)|50th (in)|90th (in)' && rg.some((r) => r.join('|') === 'Sun 1 AM – 7 AM|0.2|1.0|2.4'), `fields: the NBM range per period as published (${(rg.find((r) => /^Sun 1 AM/.test(r[0])) || []).join(' | ')})`);
      check(/each period stands alone: never added together/i.test(await p.evaluate(() => document.getElementById('amtCard').textContent)), 'fields: the range note says periods are never added');
      const li = await p.evaluate(() => [...document.querySelectorAll('.wc-lead-amts li')].map((x) => x.textContent));
      check(/^NOAA HRRR \(3 km, high-resolution guidance; leads the first 48 hours\) through Sun 12 PM EST: snow 1\.2", freezing rain 0\.04", snow water 0\.12" \(melted\)\.$/.test(li[0] || ''), `fields: the lead's first line is the HRRR's own amounts through its run (${li[0]})`);
      check(/^Official NWS forecast: snow 1\.0", ice 0\.10"\.$/.test(li[1] || '') && /NBM ice 0\.05"/.test(li[2] || ''), `fields: the official NWS line and the NBM line (with its ice) stay separate (${li[1]} / ${li[2]})`);
      check(/Snow or ice is forecast in this window[^:]*: snow from Sat 10 PM EST \(NBM guidance\); snow from Sun 1 AM EST \(NWS; HRRR guidance\); freezing rain from Sun 1 AM EST \(HRRR guidance\); ice from Sun 7 AM EST \(NWS; NBM guidance\)\./.test(v.lead), `fields: the starts in time order, each source named, the NWS apart from guidance (${(v.lead.match(/forecast in this window[^.]*/) || [''])[0]})`);
      check(/HRRR amounts and type through/.test(v.lead) && /ECMWF type through/.test(v.lead), 'fields: coverage names the HRRR amounts and the ECMWF type');
      const pt = (lab) => (v.pt.find((r) => r[0] === lab) || []);
      check(pt('Sun 7 AM – 10 AM')[3] === 'Freezing rain/drizzle' && pt('Sun 10 AM – 1 PM')[3] === 'Freezing rain' && pt('Sun 1 AM – 4 AM')[3] === 'Snow', `fields: ECMWF type, code 12 reads "Freezing rain/drizzle", code 3 "Freezing rain" (${pt('Sun 7 AM – 10 AM')[3]} / ${pt('Sun 10 AM – 1 PM')[3]} / ${pt('Sun 1 AM – 4 AM')[3]})`);
      check(/ECMWF IFS run 2026-12-27 00Z/.test(v.sources) && /© ECMWF/.test(v.sources) && (v.sources.match(/CC BY 4\.0/g) || []).length === 1 && /ECMWF IFS open data \(© ECMWF, CC BY 4\.0\)/.test(v.foot), 'fields: ECMWF is credited with its attribution and CC BY 4.0 in the sources and the footer');
      check(!Object.keys(st.restricted).length && !Object.keys(st.outside).length && !st.errors.length, 'fields: no restricted or outside request, no page errors'); await ctx.close(); }
    /* 4e2. ws4 (8199470130): sources whose snow starts in the same block share one entry, each named: NBM snow beside the HRRR's */
    { const SAME = JSON.parse(JSON.stringify(SAMPLE.nbm)), sb = SAME.points.find((x) => x.id === 'cvg').members.deterministic;
      SAME.times.forEach((t, i) => { const h = Date.parse(t); if (h >= Date.parse('2026-12-27T07:00Z') && h <= Date.parse('2026-12-27T12:00Z')) sb.hourly.snowfall[i] = 0.5; });
      SAME.synthetic = 'snowfall 07-12Z added for tools/winter-commercial-check.js';
      const { ctx, p } = await open(browser, base, AIRPORT, { files: { nbm: SAME, hrrr: HRRR_W, ifs: IFS } }), v = await read(p);
      check(/: snow from Sun 1 AM EST \(NWS; HRRR and NBM guidance\); freezing rain from Sun 1 AM EST \(HRRR guidance\)/.test(v.lead), `same block: NBM is named beside the HRRR, the NWS apart (${(v.lead.match(/forecast in this window[^.]*/) || [''])[0]})`); await ctx.close(); }
    /* 4e3. parity G2 (heads-up#84 8204094257): the GEFS members' temperature spread, missing members left out and counted */
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { files: { ...FILES, gefs: GEFS } }), v = await read(p);
      await p.click('#ctabs [data-ct=temp]'); await p.clock.runFor(200);
      const c = await p.evaluate(() => { const ch = window.Chart && Chart.getChart('chart'), card = document.getElementById('chartTitle').closest('.card');
        return { shown: !card.hidden, title: document.getElementById('chartTitle').textContent, sub: document.getElementById('chartSub').textContent, tabs: document.getElementById('tabs').hidden,
          labels: ch ? ch.data.labels : [], ds: ch ? ch.data.datasets.map((d) => [d.label, d.data.slice(0, 2).map((x) => Math.round(x * 100) / 100)]) : [], src: document.getElementById('models').textContent,
          amt: document.getElementById('amtCard').textContent + document.getElementById('winterRead').textContent + document.getElementById('daily').textContent }; });
      check(c.shown && c.tabs && c.title === 'Temperature spread: NOAA GEFS ensemble' && c.labels.length === 24 && c.labels[0] === 'Sun 1 AM', `temperature spread: shown, 24 steps in the 72 h window from Sun 1 AM EST (${c.title}; ${c.labels.length}; ${c.labels[0]})`);
      check(JSON.stringify(c.ds) === JSON.stringify([['10th pct', [23.72, 24.08]], ['90th pct', [32.36, 32.72]], ['Median', [28.04, 28.4]], ['32°F', [32, 32]]]), `temperature spread: the old tab's weighted percentile (stepped, OpsCore.stats.weightedQuantile) of the members present (30 at 06Z, 31 at 09Z) (${JSON.stringify(c.ds)})`);
      check(/pooled across NOAA GEFS \(NOAA GEFS 31 members, weight 1; each member weighs its ensemble's weight over its member count, the recipe the earlier page used\), from the members with a value at that step/.test(c.sub) && /ICON and GEM ensembles aren't in our data\./.test(c.sub) && /At 1 step some members have no value and are left out\./.test(c.sub), `temperature spread: the note, and the step with a missing member (${c.sub})`);
      check(/NOAA GEFS run 2026-12-27 00Z · site .* · 31 members, 2 m temperature only · NOAA \(public domain\)/.test(c.src) && !/GEFS/.test(c.amt) && !st.errors.length, 'temperature spread: GEFS in the sources, temperature only; never in the amounts, lead or day by day');
      await ctx.close(); }
    /* 4e4. parity G2b (ws0, heads-up#84): GEFS and ECMWF ENS pooled by the old tab's rule (OpsCore.config.winter weights GEFS 1,
       ENS 1.25, each member its ensemble's weight over its member count; stepped weighted percentile). ENS stops at f60. With both:
       10th = the 7th coldest GEFS member (-3.8 °C = 25.16 °F; 7 x 1/31 of 1/2.25 first reaches 10%), 50th and 90th = ENS (35.6 °F);
       after f60, GEFS alone. No IFS file here, so the footer credits ECMWF ENS alone */
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { files: { nbm: SNOWY, hrrr: SAMPLE.hrrr, ifs: null, gefs: GEFS, ens: ENSF } });
      await p.click('#ctabs [data-ct=temp]'); await p.clock.runFor(200);
      const c = await p.evaluate(() => { const ch = Chart.getChart('chart'), L = ch.data.labels, d = (k) => ch.data.datasets.find((x) => x.label === k).data.map((x) => Math.round(x * 100) / 100);
        return { title: document.getElementById('chartTitle').textContent, sub: document.getElementById('chartSub').textContent, leg: document.getElementById('legend').textContent, L, p10: d('10th pct'), p50: d('Median'), p90: d('90th pct'),
          foot: (document.querySelector('.foot-attribution') || {}).textContent || '', src: document.getElementById('models').textContent }; });
      const k60 = c.L.indexOf('Tue 7 AM'), k63 = c.L.indexOf('Tue 10 AM');
      check(c.title === 'Temperature spread: NOAA GEFS + ECMWF ENS ensembles' && /Members: NOAA GEFS \(31\) \+ ECMWF ENS \(50\)/.test(c.leg), `pooled: title and legend name both ensembles (${c.title}; ${c.leg})`);
      check(c.p10[0] === 25.16 && c.p50[0] === 35.6 && c.p90[0] === 35.6 && c.p10[1] === 25.16 && c.p50[1] === 35.6 && k60 > 0 && c.p50[k60] === 35.6 && c.p10[k63] === 24.08 && c.p50[k63] === 28.4 && c.p90[k63] === 32.72,
        `pooled: weighted by the old recipe while both reach, GEFS alone after ENS stops (${c.p10[0]}/${c.p50[0]}/${c.p90[0]}; at ${c.L[k60]} ${c.p50[k60]}; at ${c.L[k63]} ${c.p10[k63]}/${c.p50[k63]}/${c.p90[k63]})`);
      check(/NOAA GEFS 31 members, weight 1; ECMWF ENS 50 members, weight 1\.25/.test(c.sub) && /From Tue 10 AM only NOAA GEFS has values\./.test(c.sub), `pooled: the note gives each weight and says where ENS stops (${c.sub})`);
      check(/ECMWF ENS open data \(© ECMWF, CC BY 4\.0\)/.test(c.foot) && !/IFS/.test(c.foot) && /ECMWF ENS run 2026-12-27 00Z · site .* · 50 members, 2 m temperature only · © ECMWF.*licence/.test(c.src) && !st.errors.length, `pooled: ECMWF ENS credited (footer and sources) (${c.foot.slice(-110)})`);
      await ctx.close(); }
    /* 4e5. parity G5 (heads-up#84 8204094257): changes since the last load, whole local days only, each source's own single-figure
       snowfall, the earlier page's 0.5" step. First load: nothing to compare. 31 minutes later NBM's Sunday snow is 1" more */
    { const files = { nbm: JSON.parse(JSON.stringify(NBM_W)), hrrr: HRRR_W, ifs: IFS_W }, { ctx, p, st } = await open(browser, base, AIRPORT, { files });
      const first = await p.evaluate(() => document.getElementById('changes').hidden);
      const nb = files.nbm.points.find((x) => x.id === 'cvg').members.deterministic, i = files.nbm.times.findIndex((t) => Date.parse(t) === Date.parse('2026-12-27T18:00Z'));
      nb.hourly.snowfall[i] += { m: 0.0254, cm: 2.54, mm: 25.4 }[files.nbm.units.snowfall];
      await p.clock.pauseAt(new Date(NOW + 31 * 60e3)); await p.click('#runBtn');
      for (let k = 0; k < 60 && !(await p.evaluate(() => !document.getElementById('changes').hidden)); k++) await p.clock.runFor(500);
      const ch = await p.evaluate(() => ({ hidden: document.getElementById('changes').hidden, items: [...document.querySelectorAll('#changes .change')].map((x) => x.textContent), text: document.getElementById('changes').textContent }));
      check(first && i > 0 && !ch.hidden && ch.items.length === 1 && /▲ Sun, Dec 27 · NBM snow 1\.0" → 2\.0"/.test(ch.items[0]) && /Since your last check/.test(ch.text) && !st.errors.length,
        `changes: hidden on the first load; then only NBM's Sunday rise is listed (${first}; ${ch.items.join(' / ')})`);
      check(await p.evaluate(() => Object.keys(localStorage).some((k) => /^ops_snap2_winter-commercial_/.test(k)) && !Object.keys(localStorage).some((k) => /^ops_snap2_winter_/.test(k))), 'changes: stored apart from the personal page\'s snapshots');
      await ctx.close(); }
    /* 4f. phone with every new column: no sideways scroll */
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { phone: true, files: { nbm: NBM_W, hrrr: HRRR_W, ifs: IFS_W, gefs: GEFS } }), v = await read(p);
      check(!v.overflow && !st.errors.length && v.amt.length > 1, `fields, phone: no sideways scroll, no errors (${v.amt.length} rows)`);
      await p.tap('input.wc-ten'); await p.clock.runFor(200);
      check(await p.evaluate(() => document.querySelectorAll('table.wc-swe tr:first-child th').length === 4 && document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'fields, phone: the 10:1 column fits too'); await ctx.close(); }
    /* 4g. ws4's note (8198725944): NBM snowfall running past the NWS grid says nothing about ice. NWS amounts for 24 h, NBM snowfall
       (no ice record) for the whole window: no snow or ice through the NWS reach, then no snow, and no source has ice amounts */
    { const { ctx, p } = await open(browser, base, AIRPORT, { files: { nbm: SAMPLE.nbm, hrrr: null, ifs: IFS }, nwsGrid: DRY24 }), v = await read(p);
      check(v.leadKind === 'dry-partial' && /No snow or ice amounts are forecast through Sun 7 PM EST; after that, no snow through the end of the window, and no source has ice amounts/.test(v.lead), `ice past the NWS reach: never "no ice" where only NBM snowfall reaches (${(v.lead.match(/No snow[^(]*/) || [''])[0]})`); await ctx.close(); }
    /* 4h. only the HRRR shows snow and freezing rain (NWS dry): the headline names HRRR guidance, never the forecast */
    { const { ctx, p } = await open(browser, base, AIRPORT, { files: { nbm: SAMPLE.nbm, hrrr: HRRR_W, ifs: IFS }, nwsGrid: DRY }), v = await read(p);
      check(v.leadKind === 'wet-guidance' && /Snow and ice show in HRRR guidance in this window/.test(v.lead) && /none in the official NWS forecast/.test(v.lead) && !/is forecast in this window/.test(v.lead), `HRRR only: the headline names HRRR guidance (${(v.lead.match(/Snow and ice show[^.]*/) || [v.lead.slice(0, 120)])[0]})`); await ctx.close(); }
    /* 4h2. NBM odds of 0% in every period: said once, not pinned to the first period */
    { const ZERO = JSON.parse(JSON.stringify(ODDS54)), zb = ZERO.points.find((x) => x.id === 'cvg').members.deterministic;
      Object.keys(zb.intervals).filter((k) => /^snowfall_probability_gt_/.test(k)).forEach((k) => zb.intervals[k].forEach((x) => (x.v = 0)));
      const { ctx, p } = await open(browser, base, AIRPORT, { files: { nbm: ZERO, hrrr: SAMPLE.hrrr, ifs: IFS } }), v = await read(p);
      check(/NBM snow odds: 0% for more than 0\.1" in every published period/.test(v.lead) && !/highest single 6-hour period/.test(v.lead), 'zero odds: the lead says 0% in every period, never "highest" at 0%'); await ctx.close(); }
    /* 4i. a raw type code is a category: an ensemble file never averages ptype_code over members */
    { const P = require('../assets/ops-point.js'), t = ['2026-12-27T00:00Z', '2026-12-27T01:00Z'];
      const ens = { schema: 2, model: 'ens', cycle: '2026-12-27T00:00:00Z', times: t, units: { temperature_2m: '°C', ptype_code: 'code' }, license: 'CC-BY-4.0', attribution: '© ECMWF',
        points: [{ id: 'cvg', lat: 39.04, lon: -84.67, members: { member01: { hourly: { temperature_2m: [0, 0], ptype_code: [3, 5] } }, member02: { hourly: { temperature_2m: [0, 0], ptype_code: [5, 12] } } } }] };
      const pay = P.fromNoaaPoints(ens, { kind: 'ensemble' }), det = P.fromNoaaPoints(IFS, { point: 'cvg' });
      check(!pay.fields.ptype_code && !(pay.members || {}).ptype_code && det.fields.ptype_code && det.fields.ptype_code.values.includes(12), 'ptype_code: kept as published in a deterministic file, never averaged over ensemble members'); }
    /* 5. the 24 h window */
    { const { ctx, p } = await open(browser, base, AIRPORT, { win: 24, files: { nbm: ODDS54, hrrr: SAMPLE.hrrr } }), v = await read(p);
      const raw = rawNbmSnow('cvg', Math.floor(NOW / H) * H, Math.floor(NOW / H) * H + 24 * H), tot = v.amt[v.amt.length - 1];
      check(raw.total > 0.5 && v.amt.length === 6 && Math.abs(parseFloat(tot[1]) - raw.total) < 0.051, `24 h window: 5 blocks + total, NBM ${tot[1]}" = raw ${raw.total.toFixed(2)}"`);
      check(v.oddsRows.length === 5, `24 h window: the odds follow the window (5 periods) (${v.oddsRows.length})`); await ctx.close(); }
    /* 5b. a saved "Active event" window is not offered here: the picker reads 72 h and says so, not a hidden swap */
    { const { ctx, p } = await open(browser, base, AIRPORT, { win: 'event' }), v = await read(p);
      const sel = await p.evaluate(() => { const o = document.querySelector('#win option[value="event"]'); return { val: document.getElementById('win').value, hidden: !!(o && o.hidden && o.disabled) }; });
      check(sel.val === '72' && sel.hidden && v.amt.length === 14, `event window: "Active event" not offered, the picker shows 72 h (${sel.val}, ${v.amt.length - 1} blocks)`); await ctx.close(); }
    /* 5b2. Brad's #261 preview (heads-up#84 8195963580): Winter shows NBM's own published snow odds when the file carries
       them, each cell in its own state: a chance (0% is NBM's zero), not published, under way. The note stays without them */
    { const { ctx, p } = await open(browser, base, AIRPORT, { files: { nbm: ODDSY, hrrr: SAMPLE.hrrr } }), v = await read(p);
      const t = await p.evaluate(() => [...document.querySelectorAll('table#odds.wc-odds tr')].map((tr) => [...tr.cells].map((c) => c.textContent.replace(/\s+/g, ' ').trim())));
      check(t.length >= 4 && t[0].slice(1).join('|') === 'More than 0.1"|More than 1"|More than 2"|More than 4"|More than 6"', `snow odds: a table with columns 0.1" to 6" (${(t[0] || []).join('|')})`);
      check(t[1] && /under way/.test(t[1][0]) && t[1][1] === '10%', `snow odds: the window under way is marked and keeps its chance (${(t[1] || []).join('|')})`);
      check(t[2] && t[2].slice(1).join('|') === '80%|45%|20%|5%|0%', `snow odds: 06-12Z as published, 0% shown as 0% (${(t[2] || []).join('|')})`);
      check(t[3] && t[3][2] === '0%' && t[4] && t[4][1] === '25%' && t[4][2] === 'not published' && t[4][4] === 'not published', `snow odds: a real 0% and a window NBM didn't publish stay apart (${(t[3] || []).join('|')} / ${(t[4] || []).join('|')})`);
      check(/NBM's own published chance/.test(v.odds) && !/Not available yet/.test(v.odds), 'snow odds: the note explains the odds; "not available yet" is gone when the file has them');
      await ctx.close(); }
    { const WC = require('../assets/winter-commercial.js'), s = Date.parse('2026-12-27T06:00Z');
      const h = WC.oddsHtml({ odds: { keys: [{ key: 'snowfall_probability_gt_1in' }], rows: [{ s, e: s + 6 * H, v: null, pastRun: true }] } }, 'America/New_York');
      check(/past the run/.test(h) && !/\d%/.test(h), 'snow odds: a window past the end of the run says so, never 0%');
      check(WC.oddsHtml({ odds: null }, 'UTC') === null, 'snow odds: no odds in the file, no table (the page keeps its note)');
      const two = [{ key: 'snowfall_probability_gt_0p1in' }, { key: 'snowfall_probability_gt_1in' }];
      const e = WC.oddsHtml({ odds: { keys: two, rows: [{ s, e: s + 6 * H, v: { snowfall_probability_gt_0p1in: null } }, { s: s + 6 * H, e: s + 12 * H, v: { snowfall_probability_gt_0p1in: 20 } }] } }, 'America/New_York');
      check((e.match(/<td class="msg" colspan="2"[^>]*>not published<\/td>/g) || []).length === 1 && /<td>20%<\/td><td class="msg"[^>]*>not published<\/td>/.test(e), 'snow odds: a window with nothing published says so once across the row; a partly published window keeps each cell'); }
    /* 5c. ice ranges keep two decimals: 0.00-0.04" is a range, not "0.00" */
    { const WC = require('../assets/winter-commercial.js'), s0 = Date.parse('2026-12-27T06:00Z'), b = { s: s0, e: s0 + 6 * H };
      const one = (ice) => WC.amountsHtml({ used: {}, amounts: [{ ...b, nbm: null, nwsSnow: { lower: 0, upper: 0, exact: true, covers: true }, nwsIce: ice }], total: { ...b, nbm: null, nwsSnow: { lower: 0, upper: 0, exact: true, covers: true }, nwsIce: ice } }, 'America/New_York');
      const r = one({ lower: 0, upper: 0.04, exact: false, covers: true }), e = one({ lower: 0.1, upper: 0.104, exact: false, covers: true });
      check(/0\.00–0\.04/.test(r) && /<td>0\.10<\/td>/.test(e), 'ice amounts: a 0.00–0.04" range stays a range; under 0.005" apart reads as one value'); }
    /* 6. control: the personal profile does ask Open-Meteo, so the guard above would have seen it */
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { profile: 'personal' });
      check((await meteoWords(p)).some((x) => /Open-Meteo/.test(x)), 'personal profile: the Open-Meteo wording is kept');
      check(Object.keys(st.restricted).some((k) => /open-meteo/.test(k)), `control: the personal profile requests Open-Meteo (${list(st.restricted)})`);
      const search = await p.evaluate(() => location.search);
      check(/[?&]data=personal(&|$)/.test(search), `personal profile: the page's own address keeps data=personal, so a reload stays on it (${search})`); await ctx.close(); }
    /* 7. no profile in the address: Winter opens on the commercial profile (assets/ops-data.js) */
    { const { ctx, st } = await open(browser, base, AIRPORT, { profile: '' });
      check(!Object.keys(st.restricted).length && !st.errors.length, `default, no data= in the address: no Open-Meteo request (${list(st.restricted) || 'none'})`); await ctx.close(); }
  } finally { await browser.close(); server.close(); }
  console.log(failed ? `${failed} check(s) failed` : 'ok - winter commercial profile');
  process.exit(failed ? 1 : 0);
})();
