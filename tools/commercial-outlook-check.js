#!/usr/bin/env node
/* Commercial profile parity past the NWS grid (simulated network; no request reaches a provider). Event Manager's early
   weather outlook fills the same 10 days as the personal profile (EventOutlook.OUTLOOK_DAYS) from our point files, and Home's
   forecast runs past the grid's end to the furthest fresh file, as Model Blend's does; days past every file's end stay
   empty. A venue whose files reach no further than the hourly range keeps the timing-only outlook. No Open-Meteo request.
   Long point files are SYNTHETIC (the checked-in runs with their last values carried on, labelled), not forecasts.
   Usage: node tools/commercial-outlook-check.js */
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

async function open(browser, base, { phone = false, seed = true, scenario = {}, ctx: given = null, personal = false, rrfs = null, events = [EVENT], points = null, gridPatch = null, geocoder = null } = {}) {
  const ctx = given || await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'America/New_York' } : { viewport: { width: 1280, height: 960 }, timezoneId: 'America/New_York' });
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

/* a SYNTHETIC copy of a point file run on to `days` days, its last values carried (labelled; not a forecast) */
/* hourly steps, so a day past the checked-in runs is complete for highs and lows: this checks the outlook's plumbing, not
   how 3- and 6-hourly steps are filled (that is the blend's own coverage rule) */
function longer(f, days) { const g = JSON.parse(JSON.stringify(f)), last = Date.parse(g.times[g.times.length - 1]), end = Date.parse(g.cycle) + days * 864e5, add = [];
  for (let m = last + 3600e3; m <= end; m += 3600e3) add.push(new Date(m).toISOString().slice(0, 16) + 'Z');
  g.points.forEach((p) => Object.values(p.members).forEach((b) => Object.keys(b.hourly).forEach((k) => { const a = b.hourly[k]; b.hourly[k] = a.concat(add.map(() => a[a.length - 1])); })));
  g.times = g.times.concat(add); g.method = 'synthetic'; g.note = `SYNTHETIC: run carried on to ${days} days for tools/commercial-outlook-check.js, not a forecast`; return g; }
const SHORT = { nbm: pointsAt('nbm', 3, false), gefs: pointsAt('gefs', 4, false), gfs: pointsAt('gfs', 5, false), ifs: pointsAt('ifs', 6, false) };
const LONG = { ...SHORT, nbm: longer(SHORT.nbm, 11), ifs: longer(SHORT.ifs, 15), ens: longer(pointsAt('ens', 6, false), 15) };
const hourMs = Math.floor(NOW / 3600e3) * 3600e3, local = (m) => new Date(m - 5 * 3600e3).toISOString().slice(0, 16);
const at = (days, id) => ({ ...AIR, id, name: `Synthetic Airport Fair +${days}d`, times: { setup: local(hourMs + days * 864e5), start: local(hourMs + days * 864e5 + 3600e3), end: local(hourMs + days * 864e5 + 4 * 3600e3) } });
const outlookOf = (p) => p.evaluate(() => { const h = document.getElementById('outlook') || {};
  return { state: document.body.dataset.outlook || '', text: (h.innerText || '').replace(/\s+/g, ' '), cards: [...document.querySelectorAll('#outlook .ev-ol-day:not(.ev-ol-out)')].map((d) => d.innerText.replace(/\s+/g, ' ')) }; });
async function event(browser, base, ev, opts) { const { ctx, p, st } = await open(browser, base, { events: [ev], ...opts });
  await p.goto(`${base}/event-beta.html?${opts.personal ? 'data=personal&' : ''}ev=${ev.id}`); await settle(p);
  await p.waitForFunction(() => document.body.dataset.outlook, null, { timeout: 15000 }).catch(() => {}); await p.clock.runFor(1000);
  return { ctx, st, o: await outlookOf(p) }; }

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch();
  try {
    /* 1. an event 8 days out at the CVG site, files reaching 11-15 days: the daily outlook, as on the personal profile */
    { const { ctx, st, o } = await event(browser, base, at(8, 'ev_o8'), { points: LONG });
      check((o.state === 'outlook' || o.state === 'some') && o.cards.length >= 1 && o.cards.every((c) => /\d+°/.test(c) && /\d+%|No data/.test(c)) && !/could not be loaded/.test(o.text),
        `commercial, 8 days out, files to 11-15 days: the daily outlook shows the event's day with figures (state ${o.state}; ${o.cards[0] ? o.cards[0].slice(0, 90) : 'no card'})`);
      check(!Object.keys(st.restricted).length && !Object.keys(st.outside).length, `commercial, 8 days out: no restricted or outside request (${list(st.restricted)}; ${list(st.outside)})`);
      check(!/Open-Meteo/.test(o.text), 'commercial, 8 days out: the outlook names no Open-Meteo');
      check(!st.errors.length, `commercial, 8 days out: no page errors${st.errors.length ? ' (' + st.errors[0] + ')' : ''}`);
      await ctx.close(); }
    /* 1b. ws13's cross-product gate, by source (option C): Event Manager's rain chance and Model Blend's max hourly PoP for the
       event's day agree where they come from the same source (Event Manager's peak over the event hours never above Blend's
       day max); where Event Manager's comes from the NWS grid (a 6/12-h period chance) it is labelled so, and Blend's isn't */
    for (const d of [3, 5]) { const ev = at(d, `ev_pp${d}`), day = ev.times.start.slice(0, 10), { ctx } = await event(browser, base, ev, { points: LONG });
      const em = await ctx.pages()[0].evaluate(() => [...document.querySelectorAll('[data-row="rain"]')].map((x) => ({ v: (x.querySelector('[data-peak]') || {}).textContent || '', src: (x.querySelector('[data-pop-src]') || { dataset: {} }).dataset.popSrc || '' })));
      await ctx.close();
      const { ctx: bc, p: bp } = await open(browser, base, { points: LONG, seed: false });
      await bp.goto(`${base}/blend.html?${new URLSearchParams({ data: 'commercial', lat: AIR.loc.lat, lon: AIR.loc.lon, name: AIR.loc.name })}`);
      for (let i = 0; i < 160 && !(await bp.evaluate(() => document.querySelectorAll('#daily tbody tr[data-k]').length).catch(() => 0)); i++) { await bp.clock.runFor(250); await new Promise((r) => setTimeout(r, 25)); }
      await bp.clock.runFor(1500);
      const bl = await bp.evaluate((k) => { const c = [...document.querySelectorAll('#daily thead th')].findIndex((x) => /^Max hourly/.test(x.textContent)), r = document.querySelector(`#daily tbody tr[data-k="${k}"]`);
        return r && r.cells[c] ? r.cells[c].textContent.trim() : null; }, day);
      await bc.close();
      const pc = (t) => (/^(\d+)%$/.test(t.trim()) ? +t.trim().slice(0, -1) : null), blV = pc(bl || ''), withV = em.filter((x) => pc(x.v) != null);
      check(bl != null && withV.length > 0 && withV.every((x) => x.src === 'nws' || (blV != null && pc(x.v) <= blV)),
        `+${d} days (${day}): Event Manager's rain chance matches Blend where the source is the same, and is labelled "NWS period chance" where it isn't (Blend ${bl}; Event Manager ${withV.map((x) => x.v + (x.src ? ' [' + x.src + ']' : '')).join(', ')})`); }
    /* 1c. the outlook names its number honestly: the peak hourly chance, never "whole day", and its source when it is NWS */
    { const { ctx, o } = await event(browser, base, at(8, 'ev_ol8'), { points: LONG });
      const lab = await ctx.pages()[0].evaluate(() => [...document.querySelectorAll('#outlook .ev-ol-day[data-day]')].map((c) => { const dt = [...c.querySelectorAll('dt')].find((x) => /chance/i.test(x.textContent));
        return { dt: dt ? dt.textContent.replace(/\s+/g, ' ').trim() : '', v: ((c.querySelector('[data-ol-pop]') || {}).textContent || '').trim() }; }));
      await ctx.close();
      check(lab.length > 0 && lab.every((x) => /^Peak hourly chance/.test(x.dt) && !/whole day/i.test(x.dt)) && !/Chance of precipitation, whole day/.test(o.text),
        `outlook: the chance is labelled "Peak hourly chance", not "whole day" (${lab.map((x) => x.dt + ' = ' + x.v).join('; ') || 'no card'})`); }
    /* 1d. rain not assessed (heads-up#84 8235591977): a 1-hour event 4 days out (9–10 AM EST = 14–15Z) inside a 3-hour ensemble
       window (12–15Z). SYNTHETIC files (not forecasts): the deterministic files and the NWS grid dry, a 79% NWS chance; the ENS
       and GEFS members carry rain only as 3-hour windows. Wet windows leave the ensemble chance open and the amount below rain's
       lowest level: never "No weather concern". All-dry windows give a real 0% and the normal all-clear. */
    { const day = new Date(NOW + 4 * 864e5).toISOString().slice(0, 10), s0 = Date.parse(day + 'T14:00:00Z');
      const ev = { ...AIR, id: 'ev_ra', name: 'Synthetic Ceremony', times: { start: local(s0), end: local(s0 + 3600e3) } };
      const iso = (m) => new Date(m).toISOString().slice(0, 16) + 'Z';
      const dryDet = (f) => { const g = JSON.parse(JSON.stringify(f)); g.method = 'synthetic'; g.note = 'SYNTHETIC: dry, for the rain-not-assessed check; not a forecast';
        g.points.forEach((pt) => Object.values(pt.members).forEach((b) => { if (b.hourly.precipitation) b.hourly.precipitation = b.hourly.precipitation.map((v) => (v == null ? null : 0));
          if (b.intervals && b.intervals.precipitation) b.intervals.precipitation = b.intervals.precipitation.map((x) => ({ ...x, v: 0 })); })); return g; };
      const windowsOnly = (f, wetMm) => { const g = JSON.parse(JSON.stringify(f)), t0 = Date.parse(g.times[0]), t1 = Date.parse(g.times[g.times.length - 1]); g.method = 'synthetic';
        g.note = 'SYNTHETIC: members with 3-hour rain windows only, for the rain-not-assessed check; not a forecast';
        g.points.forEach((pt) => Object.entries(pt.members).forEach(([k, b], j) => { b.hourly.precipitation = b.hourly.precipitation.map(() => null); const w = [];
          for (let m = Math.ceil(t0 / 108e5) * 108e5; m + 108e5 <= t1; m += 108e5) w.push({ s: iso(m), e: iso(m + 108e5), v: m === s0 - 72e5 && j % 2 === 0 ? wetMm : 0 });
          b.intervals = { ...(b.intervals || {}), precipitation: w }; })); return g; };
      const gridPatch = (g) => { const pr = g.properties || {}; if (pr.quantitativePrecipitation) pr.quantitativePrecipitation.values = pr.quantitativePrecipitation.values.map((x) => ({ ...x, value: 0 }));
        if (pr.probabilityOfPrecipitation) pr.probabilityOfPrecipitation.values = pr.probabilityOfPrecipitation.values.map((x) => ({ ...x, value: 79 })); return g; };
      const files = (wet) => ({ nbm: dryDet(LONG.nbm), gfs: dryDet(LONG.gfs), ifs: dryDet(LONG.ifs), gefs: windowsOnly(LONG.gefs, wet), ens: windowsOnly(LONG.ens, wet) });
      const seen = async (wet) => { const { ctx, p, st } = await open(browser, base, { events: [ev], points: files(wet), gridPatch });
        await p.goto(`${base}/event-beta.html?ev=${ev.id}`); await settle(p); await p.clock.runFor(1000);
        const r = await p.evaluate(() => ({ decision: (document.getElementById('decision') || {}).textContent || '', parts: [...document.querySelectorAll('.bx-phase .ps')].map((x) => x.textContent.replace(/\s+/g, ' ').trim()),
          none: (document.querySelector('[data-none]') || {}).textContent || '', rainRow: ((document.querySelector('#keys dd.ev-c') || {}).textContent || '').replace(/\s+/g, ' '), all: document.body.innerText })); await ctx.close(); return { ...r, errors: st.errors }; };
      const w = await seen(6), d = await seen(0);
      check(/^Rain not assessed for this window/.test(w.decision.trim()) && !/no weather concern/i.test(w.decision) && !/no weather concerns? (flagged|for)/i.test(w.all),
        `rain not assessed: a 1-hour event inside a wet 3-hour ensemble window, NWS 79%, amounts dry, says so and never "No weather concern" ("${w.decision.trim().slice(0, 110)}")`);
      check(/rain not assessed/.test(w.rainRow) && !/no rain concern/.test(w.rainRow), `rain not assessed: the Rain chance row says so, not "no rain concern for the plan" (${w.rainRow.slice(0, 120)})`);
      check(w.parts.some((x) => /Rain not assessed/.test(x)) && !w.parts.some((x) => /No concern found/.test(x)), `rain not assessed: the part row says "Rain not assessed", not "No concern found" (${w.parts.join(' | ').slice(0, 120)})`);
      check(/^No (weather )?concern/i.test(d.decision.trim()) && !/not assessed/i.test(d.all), `rain not assessed: the same event with every window dry keeps the normal all-clear ("${d.decision.trim().slice(0, 90)}")`);
      check(!w.errors.length && !d.errors.length, `rain not assessed: no page errors${(w.errors[0] || d.errors[0]) ? ' (' + (w.errors[0] || d.errors[0]) + ')' : ''}`); }
    /* 2. the same event when the files end inside the hourly range (7-day runs): the timing-only outlook, never a failure */
    { const { ctx, o } = await event(browser, base, at(8, 'ev_o8s'), { points: SHORT });
      check(o.state === 'later' && /Forecast figures start when guidance reaches the event's dates/.test(o.text) && !/could not be loaded/.test(o.text),
        `commercial, 8 days out, 7-day files: the timing-only outlook (state ${o.state}: "${o.text.slice(0, 90)}")`);
      await ctx.close(); }
    /* 3. the personal profile, same event: its daily outlook (the parity target) */
    { const { ctx, o } = await event(browser, base, at(8, 'ev_o8p'), { personal: true });
      check(o.state === 'outlook' || o.state === 'some', `personal, 8 days out: the daily outlook, the parity target (state ${o.state})`);
      await ctx.close(); }
    /* 4. past the 10-day outlook on both profiles: "beyond", and no outlook request */
    for (const personal of [false, true]) { const { ctx, o } = await event(browser, base, at(12, personal ? 'ev_o12p' : 'ev_o12'), { points: LONG, personal });
      check(o.state === 'beyond' && /past the 10-day outlook/.test(o.text), `${personal ? 'personal' : 'commercial'}, 12 days out: past the 10-day outlook (state ${o.state})`);
      await ctx.close(); }
    /* 5. Home on the commercial profile, 10 days asked: its forecast axis runs past the NWS grid to the files' end (the
       axis Home builds, read from OpsData.nwsAxis; Home's cards show the next periods only) */
    const home = async (points) => { const { ctx, p, st } = await open(browser, base, { points, seed: false });
      await ctx.addInitScript(() => { localStorage.setItem('ops_blend_days', '10'); window.__axes = []; let od;
        Object.defineProperty(window, 'OpsData', { configurable: true, get: () => od, set: (v) => { od = v; const f = v.nwsAxis; v.nwsAxis = (...a) => { const r = f(...a); window.__axes.push(r.empty ? 0 : r.ms.length); return r; }; } }); });
      const q = new URLSearchParams({ data: 'commercial', lat: AIR.loc.lat, lon: AIR.loc.lon, name: AIR.loc.name });
      await p.goto(`${base}/?${q}`); for (let i = 0; i < 120 && !(await p.evaluate(() => (document.getElementById('sumMsg') || {}).textContent || '').catch(() => '')); i++) { await p.clock.runFor(250); await new Promise((r) => setTimeout(r, 40)); }
      await p.clock.runFor(2000); const axes = await p.evaluate(() => window.__axes); await ctx.close(); return { hours: Math.max(0, ...axes), st }; };
    /* 6. Home on the commercial profile: each period names the blend's own ensembles and members (as the footer does),
       never "no ensemble" (the Winter snowfall ensemble isn't loaded on this profile) */
    /* the ENS file as a SYNTHETIC hourly run (constant values, labelled; not a forecast), so it covers whole 12-hour periods */
    const hourlyEns = (() => { const f = JSON.parse(JSON.stringify(LONG.ens)), c = Date.parse(f.cycle), t = Array.from({ length: 96 }, (_, i) => new Date(c + i * 3600e3).toISOString().slice(0, 16) + 'Z');
      f.times = t; f.note = 'SYNTHETIC hourly test file for tools/commercial-outlook-check.js, not a forecast';
      f.points.forEach((pt) => Object.values(pt.members).forEach((b) => { b.hourly = { temperature_2m: t.map(() => 5), precipitation: t.map(() => 0) }; delete b.intervals; })); return f; })();
    { const { ctx, p } = await open(browser, base, { points: { ...LONG, ens: hourlyEns }, seed: false });
      const q = new URLSearchParams({ data: 'commercial', lat: AIR.loc.lat, lon: AIR.loc.lon, name: AIR.loc.name });
      await p.goto(`${base}/?${q}`); for (let i = 0; i < 120 && !(await p.evaluate(() => (document.getElementById('sumMsg') || {}).textContent || '').catch(() => '')); i++) { await p.clock.runFor(250); await new Promise((r) => setTimeout(r, 40)); }
      await p.clock.runFor(2000);
      const v = await p.evaluate(() => ({ lines: [...document.querySelectorAll('#days .daycard > .msg:last-child')].map((x) => x.textContent), sum: (document.getElementById('sumMsg') || {}).textContent || '' }));
      check(v.lines.length > 0 && v.lines.every((x) => !/no ensemble/.test(x) && /ENS 50 members$/.test(x)) && /ECMWF ENS[^,]*\(50 members\)/.test(v.sum),
        `Home, commercial: each period names the blend's own ensembles and members, matching the footer ("${v.lines[0] || 'no card'}")`);
      await ctx.close(); }
    { const s = await home(SHORT), l = await home(LONG);
      check(l.hours > s.hours && l.hours <= 240 && s.hours > 0, `Home, commercial, 10 days asked: the forecast axis runs past the NWS grid to the files' end, at most 10 days (${l.hours} h with files to 11-15 days, ${s.hours} h with 7-day files)`); }
  } finally { await browser.close(); server.close(); }
  console.log(failed ? `${failed} FAILED` : 'all commercial outlook checks pass'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
