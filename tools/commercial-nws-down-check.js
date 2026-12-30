#!/usr/bin/env node
/* Commercial profile with the NWS grid down (simulated network; no request reaches a provider). ws3's nwsAxis contract
   (heads-up#84 8224942600): with our point files current and a known time zone, Event Manager and Home keep a forecast
   over the point files, marked PARTIAL DATA with the NWS reason; nothing NWS-only is shown and the NWS grid is not listed
   as used. Without a known zone, the page says the point files are there but local time couldn't be looked up. No
   Open-Meteo request. Point files are ws2's checked-in samples and the ECMWF fixture, moved in time (not forecasts).
   Usage: node tools/commercial-nws-down-check.js */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const sim = require('../tests/fixtures/source-sim.js');
const root = path.resolve(__dirname, '..'), NOW = Date.parse('2026-11-11T20:30:00Z');
/* the commercial allowlist: hosts a page on this profile may reach. Anything else is a failure if restricted, and blocked either way */
const ALLOWED = [/^api\.weather\.gov$/, /^wxman33\.github\.io$/, /^raw\.githubusercontent\.com$/];
/* restricted for commercial use (non-commercial terms, or not cleared): never requested on this profile */
const RESTRICTED = [/(^|\.)open-meteo\.com$/, /^fonts\.(googleapis|gstatic)\.com$/];
const CORS = { 'Access-Control-Allow-Origin': '*' };
const PLACES = [['Columbus', 'OH', sim.VENUES.cmh.lat, sim.VENUES.cmh.lon, 900000]];
const EVENT = { id: 'ev_sim', name: 'Synthetic Riverfront Night', venueId: null, loc: { name: sim.VENUES.cvg.name, lat: sim.VENUES.cvg.lat, lon: sim.VENUES.cvg.lon }, tz: 'America/New_York',
  times: { setup: '2026-11-12T12:00', start: '2026-11-12T17:00', end: '2026-11-12T22:00' }, fold: { start: 1 }, gust: 25, overrides: [], source: { kind: 'manual' }, created: 1, updated: 1 };
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => { const f = path.resolve(root, (decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, '') || 'index.html').replace(/^event-beta$/, 'event-beta.html')); // Cloudflare Pages serves /event-beta too
  if (!f.startsWith(root)) { res.writeHead(403); return res.end(); } fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); res.end(d); }); });
let failed = 0;
const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };

/* a synthetic NOAA RRFS point feed at CVG airport (schema 1, as feeds/rrfs-cvg.json): a deterministic run and 5 members */
const RRFS_AT = { lat: 39.04456, lon: -84.67229 }, AIR = { ...EVENT, id: 'ev_air', name: 'Synthetic Airport Night', loc: { name: 'CVG Airport, Hebron, KY', ...RRFS_AT } };
function rrfsFeed(ageH = 3) { const init = NOW - ageH * 3600e3 - ((NOW - ageH * 3600e3) % 3600e3), n = 61, row = (f) => Array.from({ length: n }, (_, i) => f(i)), hourly = (d) => ({ temperature_2m: row((i) => 4 + d + Math.sin(i / 4)), precipitation: row(() => 0), snowfall: row(() => 0) });
  const members = { deterministic: { hourly: { ...hourly(0), visibility: row(() => 16000) }, grid: { lat: RRFS_AT.lat, lon: RRFS_AT.lon, distance: 1, elevation: 270 } } };
  for (let m = 1; m <= 5; m++) members[`member0${m}`] = { hourly: hourly(m - 3), grid: { lat: RRFS_AT.lat, lon: RRFS_AT.lon, distance: 1, elevation: 270 } };
  return { schema: 1, method: 'rrfs-cvg-native-v1', generatedAt: new Date(init + 100 * 60e3).toISOString(), cycle: new Date(init).toISOString(), point: { name: 'CVG', ...RRFS_AT }, source: 'https://noaa-rrfs-pds.s3.amazonaws.com/', timezone: 'UTC',
    units: { temperature_2m: '°C', precipitation: 'mm', snowfall: 'cm', visibility: 'm' }, members }; }

/* ws2's checked-in NOAA sample point files (docs/beta/points-sample/), moved in time so their run is `ageH` old at NOW; `sample` as given */
const POINTS = Object.fromEntries(['nbm', 'gefs', 'hrrr', 'gfs'].map((m) => [m, JSON.parse(fs.readFileSync(path.join(root, 'docs/beta/points-sample', m + '-sites.json'), 'utf8'))]));
/* ECMWF open data (CC BY 4.0): the IFS file is a real run (Dec 27 12Z, ws2's collector) at CVG and DEN. AIFS and ENS are
   SYNTHETIC test files built from it and labelled so (not forecasts): AIFS as IFS's twin, ENS as 50 members offset by up to ±2 °C */
POINTS.ifs = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/points-ecmwf/ifs-sites.json'), 'utf8'));
POINTS.aifs = { ...JSON.parse(JSON.stringify(POINTS.ifs)), model: 'aifs', method: 'synthetic', note: 'SYNTHETIC test file built from the IFS fixture, not a forecast' };
POINTS.ens = (() => { const f = JSON.parse(JSON.stringify(POINTS.ifs)); f.model = 'ens'; f.method = 'synthetic'; f.note = 'SYNTHETIC test file built from the IFS fixture, not a forecast'; f.memberCount = 50;
  f.points.forEach((p) => { const d = p.members.deterministic; p.members = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`member${String(i + 1).padStart(2, '0')}`,
    { hourly: { temperature_2m: d.hourly.temperature_2m.map((v) => (v == null ? null : v + (i - 24.5) * 0.08)), precipitation: d.hourly.precipitation }, intervals: d.intervals }])); });
  return f; })();
function pointsAt(m, ageH, sample) { const f = JSON.parse(JSON.stringify(POINTS[m])), d = Math.floor((NOW - ageH * 3600e3) / 3600e3) * 3600e3 - Date.parse(f.cycle), mv = (t) => new Date(Date.parse(t) + d).toISOString().slice(0, 16) + 'Z';
  f.cycle = new Date(Date.parse(f.cycle) + d).toISOString().slice(0, 19) + 'Z'; f.generatedAt = new Date(Date.parse(f.cycle) + 3600e3).toISOString().slice(0, 19) + 'Z'; f.times = f.times.map(mv);
  f.points.forEach((p) => Object.values(p.members).forEach((b) => Object.values(b.intervals || {}).forEach((a) => a.forEach((x) => { x.s = mv(x.s); x.e = mv(x.e); }))));
  if (sample) f.sample = true; else delete f.sample; return f; }

async function open(browser, base, { phone = false, seed = true, scenario = {}, ctx: given = null, personal = false, rrfs = null, events = [EVENT], points = null, gridPatch = null, geocoder = null, nwsDown = null } = {}) {
  const ctx = given || await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'America/New_York', serviceWorkers: 'block' } : { viewport: { width: 1280, height: 960 }, timezoneId: 'America/New_York', serviceWorkers: 'block' });
  const st = { restricted: {}, outside: {}, allowed: {}, errors: [], personal, geo: [] }, key = (u) => u.hostname + u.pathname.split('/').slice(0, 3).join('/');
  if (given) await ctx.unrouteAll({ behavior: 'ignoreErrors' });
  await ctx.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.origin === base && /\/data\/census\/us-places\.json$/.test(u.pathname)) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(PLACES) });
    if (u.origin === base && points && /\/(feeds\/points|docs\/beta\/points-sample)\/(nbm|gefs|hrrr|gfs|ifs|ens|aifs)-sites\.json$/.test(u.pathname) && /(nbm|gefs|hrrr|gfs|ifs|ens|aifs)-sites/.exec(u.pathname)[1] in points) { const m = /(nbm|gefs|hrrr|gfs|ifs|ens|aifs)-sites/.exec(u.pathname)[1]; return typeof points[m] === 'number' ? r.fulfill({ status: points[m], contentType: 'application/json', body: '{}' }) : typeof points[m] === 'string' ? r.fulfill({ status: 200, contentType: 'text/html', body: points[m] }) : points[m] ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(points[m]) }) : r.fulfill({ status: 404, body: '' }); }
    /* geocoder: this page's origin gets a LocationIQ key (a test one) and LocationIQ answers from geocoder(url) */
    if (geocoder && u.origin === base && /\/assets\/beta-config\.js$/.test(u.pathname)) { const orig = await r.fetch();
      return r.fulfill({ status: 200, contentType: 'application/javascript', body: (await orig.text()) + `\nwindow.BETA_GEOCODER = { locationiq: { key: "pk.test", origins: [${JSON.stringify(base)}] } };` }); }
    if (geocoder && (u.hostname === 'us1.locationiq.com' || u.hostname === 'nominatim.openstreetmap.org')) { (u.hostname === 'us1.locationiq.com' ? st.geo : (st.nom = st.nom || [])).push(u.searchParams.get('q'));
      const g = geocoder(u); return g.abort ? r.abort() : r.fulfill({ status: g.status, headers: CORS, contentType: 'application/json', body: JSON.stringify(g.body) }); }
    if (u.origin === base) return r.continue();
    if (RESTRICTED.some((x) => x.test(u.hostname))) { st.restricted[key(u)] = (st.restricted[key(u)] || 0) + 1;
      if (st.personal && /open-meteo\.com$/.test(u.hostname)) { const a = await sim.answer(u.href, scenario, NOW, []).catch(() => null); if (a) return r.fulfill({ status: a.status, headers: CORS, contentType: 'application/json', body: a.body }); }
      return r.abort(); }
    if (!ALLOWED.some((x) => x.test(u.hostname))) { st.outside[key(u)] = (st.outside[key(u)] || 0) + 1; return r.abort(); }
    st.allowed[u.hostname] = (st.allowed[u.hostname] || 0) + 1;
    /* NWS down: 'grid' fails the gridpoint data only (forecast text and hourly still answer); 'all' fails every NWS forecast
       request, the points lookup included (official alerts are a separate path and answer as usual) */
    if (u.hostname === 'api.weather.gov' && nwsDown && !/^\/alerts/.test(u.pathname) && (nwsDown === 'all' || /^\/gridpoints\/[^/]+\/[^/]+$/.test(u.pathname))) return r.fulfill({ status: 503, headers: CORS, body: '' });
    if (u.hostname === 'api.weather.gov') { const a = await sim.answer(u.href, scenario, NOW, []).catch(() => null); if (!a) return r.fulfill({ status: 404, headers: CORS, body: '' });
      const body = gridPatch && a.status === 200 && /^\/gridpoints\/[^/]+\/[^/]+$/.test(u.pathname) ? JSON.stringify(gridPatch(JSON.parse(a.body))) : a.body;
      return r.fulfill({ status: a.status, headers: CORS, contentType: 'application/json', body }); }
    if (rrfs && /\/feeds\/rrfs-cvg\.json$/.test(u.pathname)) return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(rrfs) });
    return r.fulfill({ status: 404, headers: CORS, body: '' }); // our own map frames and feeds: absent offline
  });
  if (!given) await ctx.addInitScript((sd) => { localStorage.setItem('beta_analytics_optout', '1'); localStorage.setItem('fo_analytics_optout', '1');
    if (sd && !sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('beta_events_v2', sd); } }, seed ? JSON.stringify(events) : null);
  const p = await ctx.newPage(); p.on('pageerror', (e) => st.errors.push(e.message));
  await p.clock.install({ time: new Date(NOW - 60000) }); await p.clock.pauseAt(new Date(NOW));
  return { ctx, p, st };
}
async function settle(p) { for (let i = 0; i < 160; i++) { if (await p.evaluate(() => !!document.body.dataset.loaded).catch(() => false)) break; await p.clock.runFor(250); await new Promise((r) => setTimeout(r, 25)); }
  await p.clock.runFor(1500); }
const list = (o) => Object.entries(o).map(([k, n]) => `${k}×${n}`).join(', ') || 'none';

const PTS = { nbm: pointsAt('nbm', 3, false), gefs: pointsAt('gefs', 4, false), gfs: pointsAt('gfs', 5, false), ifs: pointsAt('ifs', 6, false) };
const hourMs = Math.floor(NOW / 3600e3) * 3600e3, local = (m) => new Date(m - 5 * 3600e3).toISOString().slice(0, 16);
const SOON = { ...AIR, id: 'ev_soon', name: 'Synthetic Airport Fair', times: { setup: local(hourMs + 20 * 3600e3), start: local(hourMs + 21 * 3600e3), end: local(hourMs + 25 * 3600e3) } };
async function em(browser, base, ev, opts) { const { ctx, p, st } = await open(browser, base, { events: [ev], points: PTS, ...opts });
  await p.goto(`${base}/event-beta.html?ev=${ev.id}`); await settle(p);
  for (let i = 0; i < 80 && /Reading the guidance|slow to answer/.test(await p.evaluate(() => document.getElementById('decision').textContent)); i++) { await p.clock.runFor(1000); await new Promise((r) => setTimeout(r, 25)); }
  await p.clock.runFor(1500);
  const v = await p.evaluate(() => { const t = (id) => ((document.getElementById(id) || {}).textContent || '').replace(/\s+/g, ' ');
    return { loaded: document.body.dataset.loaded || '', decision: t('decision'), blend: t('blendLine'), foot: t('foot'), keys: t('keys'), nws: [...document.querySelectorAll('.bx-note')].map((n) => n.textContent).join(' | '),
      hours: document.querySelectorAll('#evGrid tbody tr, #evGrid [data-ms]').length, body: document.body.innerText.replace(/\s+/g, ' ') }; });
  return { ctx, st, v }; }
async function home(browser, base, opts) { const { ctx, p, st } = await open(browser, base, { points: PTS, seed: false, ...opts });
  const q = new URLSearchParams({ data: 'commercial', lat: AIR.loc.lat, lon: AIR.loc.lon, name: AIR.loc.name });
  await p.goto(`${base}/?${q}`);
  for (let i = 0; i < 160; i++) { const d = await p.evaluate(() => ((document.getElementById('sumMsg') || {}).textContent || '') + ((document.querySelector('#days .state.err') || {}).textContent || '')).catch(() => ''); if (d) break; await p.clock.runFor(250); await new Promise((r) => setTimeout(r, 40)); }
  await p.clock.runFor(2000);
  const v = await p.evaluate(() => { const t = (s) => ((document.querySelector(s) || {}).innerText || '').replace(/\s+/g, ' ');
    return { sum: t('#sumMsg'), days: t('#days'), chip: ((document.getElementById('dataChip') || {}).textContent || '') + ' / ' + ((document.getElementById('dataChip') || {}).title || ''), err: t('#days .state.err'), nwsRows: document.querySelectorAll('#days .nwsrow').length }; });
  await ctx.close(); return { v, st }; }

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch();
  try {
    /* 1. Event Manager, the NWS grid down (forecast text still answers): the briefing from our point files, partial */
    { const { ctx, st, v } = await em(browser, base, SOON, { nwsDown: 'grid' });
      check(!!v.loaded && !/could not be loaded/.test(v.decision), `EM, grid down: the briefing loads from the point files (decision "${v.decision.slice(0, 70)}")`);
      check(/NWS forecast unavailable/.test(v.blend) && !/NWS forecast grid/.test(v.blend), `EM, grid down: the source line says the NWS forecast is unavailable and doesn't list the grid ("${v.blend.slice(0, 110)}")`);
      check(!/Built from the NWS forecast grid|National Weather Service forecast grid/.test(v.foot) && /Partial data: NWS: grid request failed/.test(v.foot), `EM, grid down: the footer credits only the point files and says partial data ("${v.foot.slice(0, 140)}")`);
      check(!/ILN office|Official NWS forecast ·|NWS hourly/.test(v.body), 'EM, grid down: no NWS forecast periods or NWS hourly shown');
      check(!Object.keys(st.restricted).length && !Object.keys(st.outside).length, `EM, grid down: no restricted or outside request (${list(st.restricted)}; ${list(st.outside)})`);
      check(!st.errors.length, `EM, grid down: no page errors${st.errors.length ? ' (' + st.errors[0] + ')' : ''}`);
      await ctx.close(); }
    /* 2. Event Manager, all of NWS down: the venue's own zone keeps the axis */
    { const { ctx, st, v } = await em(browser, base, SOON, { nwsDown: 'all' });
      check(!!v.loaded && !/could not be loaded/.test(v.decision) && /NWS forecast unavailable/.test(v.blend), `EM, all NWS down, venue zone known: the briefing loads, partial ("${v.blend.slice(0, 90)}")`);
      check(!st.errors.length, `EM, all NWS down: no page errors${st.errors.length ? ' (' + st.errors[0] + ')' : ''}`);
      await ctx.close(); }
    /* 3. Home, the grid down: the forecast from our point files, NWS not listed as used, no NWS period rows */
    { const { v, st } = await home(browser, base, { nwsDown: 'grid' });
      check(!v.err && /used: /.test(v.sum) && !/NWS forecast grid/.test(v.sum) && v.nwsRows === 0, `Home, grid down: the forecast from the point files, NWS grid not listed as used ("${v.sum.slice(0, 120)}"${v.err ? '; ' + v.err : ''})`);
      check(/^PARTIAL DATA/.test(v.chip) && /NWS: grid request failed/.test(v.chip), `Home, grid down: the chip says PARTIAL DATA and names the NWS failure ("${v.chip.slice(0, 120)}")`);
      check(!st.errors.length, `Home, grid down: no page errors${st.errors.length ? ' (' + st.errors[0] + ')' : ''}`); }
    /* 4. Home, all of NWS down: a saved place carries no zone, so it says why instead of a bare "unavailable" */
    { const { v, st } = await home(browser, base, { nwsDown: 'all' });
      check(/time zone couldn't be looked up without NWS/.test(v.err), `Home, all NWS down, no zone: says the point files are there but the time zone couldn't be looked up ("${v.err.slice(0, 120)}")`);
      check(!st.errors.length, `Home, all NWS down: no page errors${st.errors.length ? ' (' + st.errors[0] + ')' : ''}`); }
  } finally { await browser.close(); server.close(); }
  console.log(failed ? `${failed} FAILED` : 'all commercial NWS-down checks pass'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
