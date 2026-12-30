#!/usr/bin/env node
/* Commercial profile (preview): Event Manager on ?data=commercial makes requests only to an allowlist of sources we can use
   commercially (the page itself, the National Weather Service, and our own NOAA-derived files), so a restricted
   fallback such as Open-Meteo can never come back silently. Every other request is blocked and counted; any request
   to a restricted host fails the check. Cases: an own event on desktop (briefing, sources line, footer, print view),
   its shared link opened fresh on a phone, every restricted loader refusing without a request, the personal profile used first in the same browser (its link and the commercial page, link and PDF stay clean), the NWS grid failing (no fallback to Open-Meteo), and a control run without
   the default (no profile named: commercial), and the personal profile as a control that proves the guard sees Open-Meteo requests. Weather is synthetic (tests/fixtures/source-sim.js).
   Usage: node tools/commercial-profile-check.js */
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

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  try {
    /* 1. own event, desktop */
    { const { ctx, p, st } = await open(browser, base);
      await p.goto(`${base}/event-beta.html?data=commercial&ev=${EVENT.id}`); await settle(p);
      const v = await p.evaluate(() => { const t = (s) => (document.querySelector(s) || {}).textContent || ''; document.querySelectorAll('details').forEach((d) => (d.open = true));
        return { loaded: !!document.body.dataset.loaded, decision: t('.bx-decision') || t('#decision') || t('h2'), blend: t('#blendLine'), foot: t('#foot'), body: document.body.textContent }; });
      check(v.loaded && !/briefing (is )?unavailable|couldn.t load/i.test(v.decision), `own event: the briefing loads from the NWS grid alone ("${v.decision.trim().slice(0, 60)}")`);
      check(!Object.keys(st.restricted).length, `own event: no request to a restricted host (${list(st.restricted)})`);
      check(!Object.keys(st.outside).length, `own event: no request outside the commercial allowlist (${list(st.outside)})`);
      check(/^Source: NWS forecast grid/.test(v.blend.trim()), `own event: the sources line names the NWS forecast grid only ("${v.blend.trim().slice(0, 70)}")`);
      check(/National Weather Service/.test(v.foot) && !/Open-Meteo/.test(v.foot), `own event: the footer credits the NWS and not Open-Meteo`);
      check(!/Open-Meteo/.test(v.body), 'own event: Open-Meteo is not named anywhere on the page');
      await p.emulateMedia({ media: 'print' }); await p.evaluate(() => { const b = document.getElementById('printBtn'); window.print = () => {}; if (b) b.click(); }); await p.clock.runFor(500);
      const src = await p.evaluate(() => [...document.querySelectorAll('.pv-src')].map((e) => e.textContent).join(' '));
      check(/National Weather Service forecast grid/.test(src) && !/Open-Meteo/.test(src), `print / PDF: the source line credits the NWS grid only ("${src.trim().slice(0, 70)}")`);
      await p.emulateMedia({ media: 'screen' });
      await ctx.grantPermissions(['clipboard-read', 'clipboard-write']); await p.locator('button', { hasText: 'Copy link' }).first().click().catch(() => {}); await p.clock.runFor(300);
      const link = await p.evaluate(() => navigator.clipboard.readText()).catch(() => '');
      const lq = link ? new URL(link) : null, lh = lq ? new URLSearchParams(lq.hash.slice(1)) : null;
      check(lq && lq.searchParams.get('data') === 'commercial' && lh.has('e') && !lq.searchParams.has('e'), `shared link: the commercial profile in the query, the event in the fragment, which browsers never send (${link ? lq.search : 'no link copied'})`);
      check(!st.errors.length, `own event: no page errors${st.errors.length ? ' (' + st.errors[0] + ')' : ''}`);
      await ctx.close();
      /* 2. the shared link, fresh browser, phone */
      if (link) { const s = await open(browser, base, { phone: true, seed: false });
        await s.p.goto(link.replace(/^https?:\/\/[^/]+/, base)); await settle(s.p);
        const name = await s.p.evaluate(() => document.body.textContent.includes('Synthetic Riverfront Night'));
        check(name && !Object.keys(s.st.restricted).length && !Object.keys(s.st.outside).length, `shared link on a phone: the event opens with no restricted or outside request (${list(s.st.restricted)}; ${list(s.st.outside)})`);
        await s.ctx.close(); } }
    /* 3. the network guard: every restricted loader the page has refuses without a request (the winter box, the 10-day
       outlook, source recovery and venue time zones all go through these, as would a new call site) */
    { const { ctx, p, st } = await open(browser, base);
      await p.goto(`${base}/event-beta.html?data=commercial&ev=${EVENT.id}`); await settle(p); st.restricted = {};
      const r = await p.evaluate(async () => { const O = window.Ops, C = O.Core, CFG = C.config, where = { lat: 39.1, lon: -84.5 }, out = {};
        const t = async (k, f) => { try { const x = await f(); out[k] = x && (x.empty || (x.failures && Object.keys(x.failures).length)) ? 'refused' : 'returned data'; } catch (e) { out[k] = /commercial/.test(e.message) ? 'refused' : 'error: ' + e.message; } };
        await t('forecast API', () => O.Data.getJSON('https://api.open-meteo.com/v1/forecast?latitude=39.1&longitude=-84.5&hourly=temperature_2m'));
        await t('blend models', () => O.Data.loadModels(CFG.blend, { ...where, days: 2 }));
        await t('ensembles', () => O.Data.loadEnsemble(CFG.blendEns, { ...where, days: 2 }));
        await t('winter guidance', () => O.Data.loadEnsemble(CFG.winter, { ...where, days: 2 }));
        await t('run metadata', () => O.Data.loadModelMeta(CFG.metaIds).then((m) => (Object.values(m || {}).some((x) => x && x.lastRunInit) ? m : { empty: true })));
        await t('time zone', () => O.zoneFor(39.1, -84.5).then((z) => (z === 'America/New_York' ? { empty: true } : z)));
        return out; });
      const bad = Object.entries(r).filter(([k, v]) => v !== 'refused');
      check(!bad.length, `guard: ${Object.keys(r).length} restricted loaders refuse on the commercial profile${bad.length ? ' (' + bad.map(([k, v]) => k + ': ' + v).join('; ') + ')' : ''}`);
      check(!Object.keys(st.restricted).length, `guard: no restricted request was sent while trying (${list(st.restricted)})`);
      await ctx.close(); }
    /* 4. personal and commercial in one browser: Brad's personal profile (Open-Meteo) is used first, then the commercial
       page, its shared link and its PDF must make no Open-Meteo request and show exactly what a fresh browser shows */
    { const per = await open(browser, base, { personal: true });
      await per.p.goto(`${base}/event-beta.html?data=personal&ev=${EVENT.id}`); await settle(per.p);
      const pv = await per.p.evaluate(() => ({ foot: (document.getElementById('foot') || {}).textContent || '' }));
      await per.ctx.grantPermissions(['clipboard-read', 'clipboard-write']); await per.p.locator('button', { hasText: 'Copy link' }).first().click().catch(() => {}); await per.p.clock.runFor(300);
      const plink = await per.p.evaluate(() => navigator.clipboard.readText()).catch(() => '');
      await per.p.evaluate(() => { window.print = () => {}; const b = document.getElementById('printBtn'); if (b) b.click(); }); await per.p.clock.runFor(500);
      const psrc = await per.p.evaluate(() => [...document.querySelectorAll('.pv-src')].map((e) => e.textContent).join(' '));
      check(Object.keys(per.st.restricted).some((k) => /open-meteo/.test(k)), `personal profile: Open-Meteo answers it (${Object.keys(per.st.restricted).length} request kinds), so the browser cache now holds Open-Meteo data`);
      check(/Personal profile, not for customers/.test(pv.foot) && /Personal profile, not for customers/.test(psrc), 'personal profile: footer and PDF say "Personal profile, not for customers"');
      check(plink && new URL(plink).searchParams.get('data') === 'commercial' && !/data=personal/.test(plink), 'personal profile: its shared link still opens on the commercial profile');
      await per.p.close();
      /* same browser context, same storage and cache: now the commercial page */
      const com = await open(browser, base, { ctx: per.ctx });
      const read = async (pg) => { await settle(pg); return pg.evaluate(() => { const t = (s) => ((document.querySelector(s) || {}).textContent || '').replace(/\s+/g, ' ').trim();
        return { decision: t('.bx-decision') || t('h2'), dash: t('#evDash'), grid: t('#evGrid'), blend: t('#blendLine').replace(/updated [^.]*ago/, 'updated …'), foot: t('#foot') }; }); };
      await com.p.goto(plink.replace(/^https?:\/\/[^/]+/, base)); const viaLink = await read(com.p);
      await com.p.evaluate(() => { window.print = () => {}; const b = document.getElementById('printBtn'); if (b) b.click(); }); await com.p.clock.runFor(500);
      const csrc = await com.p.evaluate(() => [...document.querySelectorAll('.pv-src')].map((e) => e.textContent).join(' '));
      check(!Object.keys(com.st.restricted).length, `same browser, commercial: the shared link and PDF made no Open-Meteo request (${list(com.st.restricted)})`);
      const metLinks = await com.p.evaluate(() => [...document.querySelectorAll('a[href]')].filter((a) => /meteorologist-beta\.html/.test(a.getAttribute('href'))).length);
      check(metLinks === 0, `same browser, commercial: no link to the Open-Meteo meteorologist view (${metLinks})`);
      check(!/Open-Meteo|Personal profile|Model guidance only/.test(viaLink.foot + csrc) && /Built from the NWS forecast grid; not an official forecast or warning/.test(viaLink.foot), 'same browser, commercial: footer and PDF name neither Open-Meteo nor the personal profile; the footer says it is built from the NWS grid');
      await com.ctx.close();
      const fresh = await open(browser, base, { seed: false }); await fresh.p.goto(plink.replace(/^https?:\/\/[^/]+/, base)); const clean = await read(fresh.p);
      check(JSON.stringify(viaLink) === JSON.stringify(clean), `same browser, commercial: the briefing equals a fresh browser's, so no Open-Meteo value carried over${JSON.stringify(viaLink) === JSON.stringify(clean) ? '' : ' (' + JSON.stringify(viaLink).slice(0, 160) + ' vs ' + JSON.stringify(clean).slice(0, 160) + ')'}`);
      await fresh.ctx.close(); }
    /* 4b. personal then commercial in the SAME TAB (same sessionStorage, where the page caches answers): the personal page
       fills the cache with Open-Meteo answers, then the tab opens the commercial shared link; asking again for an address
       that is in the cache must still be refused, as must every restricted loader, with no request sent */
    { const t = await open(browser, base, { personal: true });
      await t.p.goto(`${base}/event-beta.html?data=personal&ev=${EVENT.id}`); await settle(t.p);
      const cached = await t.p.evaluate(() => Object.keys(sessionStorage).map((k) => k.replace(/^[^h]*(?=https?:)/, '')).filter((u) => /open-meteo\.com/.test(u)));
      await t.ctx.grantPermissions(['clipboard-read', 'clipboard-write']); await t.p.locator('button', { hasText: 'Copy link' }).first().click().catch(() => {}); await t.p.clock.runFor(300);
      const link = await t.p.evaluate(() => navigator.clipboard.readText()).catch(() => '');
      check(cached.length > 0, `same tab: the personal page cached ${cached.length} Open-Meteo answers in this tab`);
      t.st.personal = false; t.st.restricted = {};
      await t.p.goto(link.replace(/^https?:\/\/[^/]+/, base)); await settle(t.p);
      const r = await t.p.evaluate(async (urls) => { const O = window.Ops, C = O.Core, CFG = C.config, where = { lat: 39.1, lon: -84.5 }, out = {};
        const still = urls.filter((u) => Object.keys(sessionStorage).some((k) => k.endsWith(u))).length;
        const tr = async (k, f) => { try { const x = await f(); out[k] = x && (x.empty || (x.failures && Object.keys(x.failures).length)) ? 'refused' : 'returned data'; } catch (e) { out[k] = /commercial/.test(e.message) ? 'refused' : 'error: ' + e.message; } };
        for (const u of urls.slice(0, 3)) await tr('cached ' + u.slice(8, 60), () => O.Data.getJSON(u));
        await tr('blend models', () => O.Data.loadModels(CFG.blend, { ...where, days: 2 }));
        await tr('ensembles', () => O.Data.loadEnsemble(CFG.blendEns, { ...where, days: 2 }));
        await tr('winter guidance', () => O.Data.loadEnsemble(CFG.winter, { ...where, days: 2 }));
        return { out, still, commercial: O.Data.commercial }; }, cached);
      const bad = Object.entries(r.out).filter(([, v]) => v !== 'refused');
      check(r.commercial && r.still > 0 && !bad.length, `same tab, commercial: with ${r.still} Open-Meteo answers still cached, cached addresses and every restricted loader are refused${bad.length ? ' (' + bad.map(([k, v]) => k + ': ' + v).join('; ') + ')' : ''}`);
      check(!Object.keys(t.st.restricted).length, `same tab, commercial: no restricted request (${list(t.st.restricted)})`);
      await t.ctx.close(); }
    /* 5. NWS grid down: no silent fallback */
    { const { ctx, p, st } = await open(browser, base, { scenario: { nws: { status: 500 } } });
      await p.goto(`${base}/event-beta.html?data=commercial&ev=${EVENT.id}`); await settle(p); await p.clock.runFor(16000);
      check(!Object.keys(st.restricted).length, `NWS down: still no request to a restricted host, so no silent fallback (${list(st.restricted)})`);
      check(!st.errors.length, `NWS down: no page errors${st.errors.length ? ' (' + st.errors[0] + ')' : ''}`);
      await ctx.close(); }
    /* 6. the default: with no profile named, Event Manager opens on the commercial profile */
    { const { ctx, p, st } = await open(browser, base);
      await p.goto(`${base}/event-beta.html?ev=${EVENT.id}`); await settle(p);
      const line = await p.evaluate(() => (document.querySelector('#blendLine') || {}).textContent || '');
      check(/NWS forecast grid/.test(line) && !Object.keys(st.restricted).length && !Object.keys(st.outside).length, `default (no profile named): commercial, restricted ${list(st.restricted)}`);
      await ctx.close(); }
    /* venue search on the commercial profile: U.S. Census town names from our own file, no geocoder request; the event form
       may use a town for an area forecast, the venue form opens the map over the town for a pin (owner digest, #84) */
    { const { ctx, p, st } = await open(browser, base);
      await p.goto(`${base}/event-beta.html#upcoming`); await settle(p);
      await p.click('#upAdd'); await p.waitForFunction(() => document.getElementById('editDlg').open, null, { timeout: 10000 });
      const cap = await p.evaluate(() => document.querySelector('#fCity').parentElement.textContent);
      await p.fill('#fCity .vs-q', 'Columbus OH'); await p.click('#fCity .vs-go'); await p.waitForSelector('#fCity .vs-hit', { timeout: 10000 });
      const a = await p.evaluate(() => ({ hits: [...document.querySelectorAll('#fCity .vs-hit')].map((b) => b.textContent), msg: document.querySelector('#fCity .vs-msg').textContent, foot: document.querySelector('#fCity .vs-foot').textContent, ph: document.querySelector('#fCity .vs-q').placeholder }));
      await p.fill('#fCity .vs-q', 'Paul Brown Stadium'); await p.click('#fCity .vs-go'); await p.waitForFunction(() => /No U.S. town matches/.test(document.querySelector('#fCity .vs-msg').textContent), null, { timeout: 10000 });
      const none = await p.evaluate(() => document.querySelector('#fCity .vs-msg').textContent);
      check(/Find the town, then pin the venue/.test(cap) && a.ph === 'Town, e.g. Cincinnati, OH' && /^Use Columbus, OH for planning/.test(a.hits[0] || '') && /area forecast/.test(a.msg) && /U\.S\. Census Bureau/.test(a.foot)
        && /drop a pin at the venue or enter coordinates/.test(none) && !Object.keys(st.outside).length && !Object.keys(st.restricted).length,
        `commercial venue search: Census towns, no geocoder request; a town is an area forecast, a venue name says to pin it (${a.hits[0]}; "${none.slice(0, 70)}"; outside ${list(st.outside)})`);
      await p.keyboard.press('Escape');
      await p.evaluate(() => window.BetaUpcoming.editVenue(null, {})); await p.waitForSelector('#vCity .vs-q', { timeout: 10000 });
      await p.fill('#vCity .vs-q', 'Columbus, Ohio'); await p.click('#vCity .vs-go'); await p.waitForSelector('#vCity .vs-hit', { timeout: 10000 });
      const hit = await p.evaluate(() => document.querySelector('#vCity .vs-hit').textContent);
      await p.click('#vCity .vs-hit'); await p.waitForSelector('dialog.vs-pin[open]', { timeout: 10000 });
      const pinAt = await p.evaluate(() => document.querySelector('#vsPinAt').textContent);
      check(/^Columbus, OH/.test(hit) && /Pin the venue near here/.test(hit) && pinAt === 'No pin yet.',
        `venue form: a town opens the map over it with no pin placed, so the venue is pinned, never the town centre ("${hit}"; "${pinAt}")`);
      await ctx.close(); }
    /* paid address search (owner decision, #84): LocationIQ where its key is set for the origin, with its credit; a key
       LocationIQ refuses falls back to town search plus a pin for the rest of the visit, and never to Nominatim */
    { const PAYCOR = [{ place_id: '1', lat: '39.09550', lon: '-84.51600', display_name: 'Paycor Stadium, 1 Paycor Stadium, Cincinnati, Ohio, 45202, USA', class: 'leisure', type: 'stadium',
        namedetails: { name: 'Paycor Stadium' }, address: { stadium: 'Paycor Stadium', house_number: '1', road: 'Paycor Stadium', city: 'Cincinnati', state: 'Ohio', postcode: '45202', country_code: 'us' } }];
      for (const status of [200, 401]) {
        const { ctx, p, st } = await open(browser, base, { geocoder: () => ({ status, body: status === 200 ? PAYCOR : { error: 'Invalid key' } }) });
        await p.goto(`${base}/event-beta.html#upcoming`); await settle(p);
        await p.evaluate(() => window.BetaUpcoming.editVenue(null, {})); await p.waitForSelector('#vCity .vs-q', { timeout: 10000 });
        const ui = await p.evaluate(() => ({ ph: document.querySelector('#vCity .vs-q').placeholder, foot: document.querySelector('#vCity .vs-foot').textContent }));
        await p.fill('#vCity .vs-q', status === 200 ? 'Paycor Stadium Cincinnati' : 'Columbus OH'); await p.click('#vCity .vs-go');
        await p.waitForFunction(() => document.querySelector('#vCity .vs-hit') || /No |unavailable/.test(document.querySelector('#vCity .vs-msg').textContent), null, { timeout: 10000 });
        const a = await p.evaluate(() => ({ hit: (document.querySelector('#vCity .vs-hit') || {}).textContent || '', msg: document.querySelector('#vCity .vs-msg').textContent, foot: document.querySelector('#vCity .vs-foot').textContent }));
        if (status === 200) check(ui.ph === 'Venue name or street address' && /Search by LocationIQ\.com/.test(ui.foot) && /^Paycor Stadium/.test(a.hit) && st.geo.length === 1 && !Object.keys(st.outside).length && !Object.keys(st.restricted).length,
          `paid address search: LocationIQ answers with the venue, its credit shown, nothing else outside (hit "${a.hit.slice(0, 60)}"; ${st.geo.length} LocationIQ request; outside ${list(st.outside)})`);
        else { await p.fill('#vCity .vs-q', 'Columbus, Ohio'); await p.click('#vCity .vs-go'); await p.waitForFunction(() => document.querySelector('#vCity .vs-hit') || /unavailable/.test(document.querySelector('#vCity .vs-msg').textContent), null, { timeout: 10000 });
          const b = await p.evaluate(() => ({ hit: (document.querySelector('#vCity .vs-hit') || {}).textContent || '', msg: document.querySelector('#vCity .vs-msg').textContent }));
          check(/^Address search isn't available, so this searches towns\. Choose the town/.test(a.msg) && /^Columbus, OH/.test(a.hit) && /U\.S\. Census Bureau/.test(a.foot) && st.geo.length === 1
            && /^Choose the town/.test(b.msg) && /Pin the venue near here/.test(b.hit) && !Object.keys(st.outside).length,
            `a key LocationIQ refuses: town search plus a pin, said so, Census credit; the next search goes straight to towns (${st.geo.length} LocationIQ request; "${a.msg.slice(0, 70)}")`); }
        await ctx.close(); } }
    /* LocationIQ rate-limited (429) or not answering: this search goes straight to towns from our own file, with no second
       LocationIQ request (ws3, #84); and the personal profile, whose key LocationIQ refuses, goes back to its public search */
    for (const how of [429, 'abort']) {
      const { ctx, p, st } = await open(browser, base, { geocoder: () => (how === 'abort' ? { abort: true } : { status: 429, body: { error: 'Rate Limited Second' } }) });
      await p.goto(`${base}/event-beta.html#upcoming`); await settle(p);
      await p.evaluate(() => window.BetaUpcoming.editVenue(null, {})); await p.waitForSelector('#vCity .vs-q', { timeout: 10000 });
      await p.fill('#vCity .vs-q', 'Columbus OH'); await p.click('#vCity .vs-go');
      for (let i = 0; i < 40 && !(await p.evaluate(() => !!document.querySelector('#vCity .vs-hit') || /unavailable right now/.test(document.querySelector('#vCity .vs-msg').textContent))); i++) { await p.clock.runFor(500); await p.waitForTimeout(100); }
      const a = await p.evaluate(() => ({ hit: (document.querySelector('#vCity .vs-hit') || {}).textContent || '', msg: document.querySelector('#vCity .vs-msg').textContent }));
      check(/^Address search isn't available, so this searches towns\./.test(a.msg) && /^Columbus, OH/.test(a.hit) && st.geo.length === 1 && !Object.keys(st.outside).length,
        `LocationIQ ${how === 'abort' ? 'not answering' : 'rate-limited (429)'}: towns from our own file at once, one LocationIQ request only (${st.geo.length}; "${a.msg.slice(0, 60)}"; hit "${a.hit.slice(0, 30)}")`);
      await ctx.close(); }
    { const NOM = [{ place_id: 2, lat: '39.0955', lon: '-84.516', category: 'leisure', type: 'stadium', addresstype: 'leisure', name: 'Paycor Stadium', display_name: 'Paycor Stadium, Cincinnati, Ohio, USA',
        address: { leisure: 'Paycor Stadium', road: 'Paycor Stadium', city: 'Cincinnati', state: 'Ohio', postcode: '45202', 'ISO3166-2-lvl4': 'US-OH', country_code: 'us' } }];
      const { ctx, p, st } = await open(browser, base, { personal: true, geocoder: (u) => (u.hostname === 'us1.locationiq.com' ? { status: 401, body: { error: 'Invalid key' } } : { status: 200, body: NOM }) });
      await p.goto(`${base}/event-beta.html?data=personal#upcoming`); await settle(p);
      await p.evaluate(() => window.BetaUpcoming.editVenue(null, {})); await p.waitForSelector('#vCity .vs-q', { timeout: 10000 });
      await p.fill('#vCity .vs-q', 'Paycor Stadium Cincinnati'); await p.click('#vCity .vs-go');
      for (let i = 0; i < 40 && !(await p.$('#vCity .vs-hit')); i++) { await p.clock.runFor(500); await p.waitForTimeout(100); } // the public search waits 1.1 s between requests (paused clock)
      await p.waitForFunction(() => document.querySelector('#vCity .vs-hit') || /unavailable/.test(document.querySelector('#vCity .vs-msg').textContent), null, { timeout: 15000 });
      const a = await p.evaluate(() => ({ hit: (document.querySelector('#vCity .vs-hit') || {}).textContent || '', msg: document.querySelector('#vCity .vs-msg').textContent, foot: document.querySelector('#vCity .vs-foot').textContent }));
      check(/^Paycor Stadium/.test(a.hit) && st.geo.length === 1 && (st.nom || []).length === 1 && /OpenStreetMap/.test(a.foot),
        `personal profile, key refused: the same search goes to the public search once and finds the venue, credited (LocationIQ ${st.geo.length}, public ${(st.nom || []).length}; hit "${a.hit.slice(0, 40)}"; "${a.foot}")`);
      await ctx.close(); }
    /* an event 9 days out on the commercial profile: no daily outlook past the hourly range, so the outlook says when figures
       start, with the timing and the reminder, never "could not be loaded"; no outside request (coordinator, #84) */
    { const loc = (m) => new Date(m - 5 * 3600e3).toISOString().slice(0, 16), t9 = Math.floor(NOW / 3600e3) * 3600e3 + 9 * 864e5;
      const LATER = { ...EVENT, id: 'ev_later', name: 'Synthetic Later Fair', times: { setup: loc(t9), start: loc(t9 + 3600e3), end: loc(t9 + 4 * 3600e3) } };
      const { ctx, p, st } = await open(browser, base, { events: [LATER] });
      await p.goto(`${base}/event-beta.html?ev=ev_later`); await settle(p);
      await p.waitForFunction(() => document.body.dataset.outlook, null, { timeout: 15000 }).catch(() => {});
      const o = await p.evaluate(() => ({ state: document.body.dataset.outlook || '', text: ((document.getElementById('outlook') || {}).innerText || '').replace(/\s+/g, ' ') }));
      check(o.state === 'later' && /^Early weather outlook Forecast figures start when guidance reaches the event's dates\. Hourly guidance should reach/.test(o.text) && /Add a calendar reminder/.test(o.text)
        && !/could not be loaded|10-day/.test(o.text) && !Object.keys(st.outside).length && !Object.keys(st.restricted).length,
        `event 9 days out, commercial: the outlook says when figures start, with timing and a reminder; no failure wording, no outside request ("${o.text.slice(0, 150)}")`);
      await ctx.close(); }
    /* the personal profile is opt-in and stays on: Upcoming -> open the event keeps ?data=personal; the extensionless
       address Cloudflare Pages also serves (/event-beta) opens on the commercial profile like event-beta.html */
    { const { ctx, p } = await open(browser, base, { personal: true });
      await p.goto(`${base}/event-beta.html?data=personal#upcoming`); await settle(p);
      await p.click(`text=${EVENT.name}`); await settle(p);
      const v = await p.evaluate(() => ({ q: location.search, foot: (document.querySelector('#foot') || {}).textContent || '' }));
      check(/[?&]data=personal/.test(v.q) && /Personal profile, not for customers/.test(v.foot), `personal profile: opening an event from Upcoming keeps it (${v.q})`);
      await ctx.close(); }
    { const { ctx, p, st } = await open(browser, base);
      await p.goto(`${base}/event-beta?ev=${EVENT.id}`); await settle(p);
      const line = await p.evaluate(() => (document.querySelector('#blendLine') || {}).textContent || '');
      check(/NWS forecast grid/.test(line) && !Object.keys(st.restricted).length, `extensionless /event-beta: commercial too (restricted ${list(st.restricted)})`);
      await ctx.close(); }
    /* control: on the personal profile the same page does reach Open-Meteo, so the guard above would catch it */
    { const { ctx, p, st } = await open(browser, base);
      await p.goto(`${base}/event-beta.html?data=personal&ev=${EVENT.id}`); await settle(p);
      check(Object.keys(st.restricted).some((k) => /open-meteo/.test(k)), `control (personal profile): the guard sees Open-Meteo requests (${Object.keys(st.restricted).length} kinds)`);
      await ctx.close(); }
    /* 7. a venue at CVG airport, inside our NOAA RRFS feed's 3 km: the RRFS run and its 5 members join the NWS grid at the standard
       recipe's weights, named on the sources line, footer and print; a stale feed is left out and named, never used */
    { const { ctx, p, st } = await open(browser, base, { rrfs: rrfsFeed(3), events: [AIR] });
      await p.goto(`${base}/event-beta.html?data=commercial&ev=${AIR.id}`); await settle(p);
      const v = await p.evaluate(() => { document.querySelectorAll('details').forEach((d) => (d.open = true)); const t = (s) => ((document.querySelector(s) || {}).textContent || '').replace(/\s+/g, ' ');
        return { line: t('#blendLine'), foot: t('#foot'), ens: !!document.querySelector('#ensDetail'), built: t('#evExtra') + t('main') }; });
      check(/NOAA RRFS with 5 members/.test(v.line) && /NOAA RRFS \(public domain\)/.test(v.foot), `CVG airport: RRFS and its members join the NWS grid, named on the sources line and footer ("${v.line.slice(0, 90)}")`);
      check(v.ens && /with NOAA RRFS with 5 members/.test(v.built), 'CVG airport: the members show the rain-across-members detail, and "How this briefing is built" says what is blended');
      check(!Object.keys(st.restricted).length && !Object.keys(st.outside).length && !st.errors.length, `CVG airport: restricted ${list(st.restricted)}; outside ${list(st.outside)}; errors ${st.errors.length}`);
      await ctx.close(); }
    { const { ctx, p, st } = await open(browser, base, { rrfs: rrfsFeed(20), events: [AIR] });
      await p.goto(`${base}/event-beta.html?data=commercial&ev=${AIR.id}`); await settle(p);
      const v = await p.evaluate(() => { document.querySelectorAll('details').forEach((d) => (d.open = true)); return { line: (document.querySelector('#blendLine') || {}).textContent || '', all: document.body.textContent.replace(/\s+/g, ' ') }; });
      check(!/RRFS/.test(v.line) && /RRFS point feed: older than allowed, not used/.test(v.all) && !Object.keys(st.restricted).length, 'CVG airport, stale RRFS feed: not used, and named as missing; still no restricted request');
      await ctx.close(); }
    /* 8. our NOAA point files (NBM, GEFS) at the CVG site: a recent run joins at the standard weights and is named; a sample
       run (checked in until the scheduled job exists) is used only with ?points=sample and is labelled sample, not current;
       a stale run is left out and named. Denver-only sites are not near Sawyer Point, so the default event uses none */
    const DEN = { ...EVENT, id: 'ev_den', name: 'Synthetic Denver Night', tz: 'America/Denver', loc: { name: 'Denver airport, CO', lat: 39.8561, lon: -104.6737 } };
    const runCase = async (q, points, events = [AIR]) => { const { ctx, p, st } = await open(browser, base, { points, events, rrfs: null });
      await p.goto(`${base}/event-beta.html?data=commercial&ev=${events[0].id}${q}`); await settle(p);
      const v = await p.evaluate(() => { document.querySelectorAll('details').forEach((d) => (d.open = true)); const t = (s) => ((document.querySelector(s) || {}).textContent || '').replace(/\s+/g, ' ');
        const all = document.body.textContent.replace(/\s+/g, ' '); window.print = () => {}; const pb = document.getElementById('printBtn'); if (pb) pb.click();
        return { line: t('#blendLine'), foot: t('#foot'), ens: !!document.querySelector('#ensDetail'), all, pdf: t('#printView') }; });
      const w = await p.evaluate(() => window.__lastWeights || null);
      await ctx.close(); return { v, st, w }; };
    { const { v, st } = await runCase('', { nbm: pointsAt('nbm', 3, false), gefs: pointsAt('gefs', 4, false) });
      check(!/cover the whole event/.test(v.line), `full runs, GEFS 3- and 6-hourly steps included: no short-run note (${v.line.slice(-80)})`);
      check(/NOAA NBM, GEFS with 31 members/.test(v.line) && /and NOAA NBM, GEFS \(public domain\)/.test(v.foot) && v.ens && !/sample/.test(v.line), `NOAA point files, recent run: NBM and GEFS (31 members) join, named on the sources line and footer, with the members detail ("${v.line.slice(0, 120)}")`);
      check(/NOAA runs: NBM \w{3} \d+ \d+ [AP]M UTC, GEFS \w{3} \d+ \d+ [AP]M UTC, from our point files at this site\./.test(v.all) && /NOAA runs: NBM .* UTC, GEFS .* UTC \(this site\)\./.test(v.pdf), `NOAA point files: each run and where it was read, in the briefing and the PDF ("${(/NOAA runs:[^.]*\./.exec(v.all) || [''])[0]}" / "${(/NOAA runs:[^.]*\./.exec(v.pdf) || [''])[0]}")`);
      check(!Object.keys(st.restricted).length && !Object.keys(st.outside).length && !st.errors.length, `NOAA point files: restricted ${list(st.restricted)}; outside ${list(st.outside)}; errors ${st.errors.length}`); }
    { const smp = { nbm: pointsAt('nbm', 3, true), gefs: pointsAt('gefs', 4, true) };
      const off = await runCase('', smp), on = await runCase('&points=sample', smp);
      check(!/NBM|GEFS/.test(off.v.line), 'NOAA point files marked sample: not used without ?points=sample');
      check(/NBM, GEFS with 31 members · sample data from the .* runs?, not current/.test(on.v.line) && /NOAA sample data from the .* runs?, not current/.test(on.v.foot), `NOAA point files marked sample, with ?points=sample: used and labelled sample, not current, on the sources line and footer`); }
    { const { v } = await runCase('', { nbm: pointsAt('nbm', 40, false), gefs: pointsAt('gefs', 40, false) });
      check(!/NBM|GEFS/.test(v.line) && /NOAA NBM point file: older than allowed, not used/.test(v.all) && /NOAA GEFS point file: older than allowed, not used/.test(v.all), 'NOAA point files, stale run: left out and named as missing'); }
    { const { v } = await runCase('', { nbm: '<!doctype html><html><body>fallback page</body></html>', gefs: pointsAt('gefs', 4, false) });
      check(!/NBM/.test(v.line) && /GEFS with 31 members/.test(v.line) && /NOAA NBM point file: unreadable, not used/.test(v.all) && !/GEFS point file: unreadable/.test(v.all), 'NOAA point file served as a web page (a host\'s fallback, status 200): left out and named as unreadable; GEFS still joins'); }
    { const { v } = await runCase('', { gefs: pointsAt('gefs', 4, false) });
      check(!/NBM point file: (unreadable|unavailable)/.test(v.all), 'NOAA point file not published yet (404): left out quietly, not called unreadable'); }
    { const { v } = await runCase('', { nbm: 503, gefs: pointsAt('gefs', 4, false) });
      check(!/NBM/.test(v.line) && /NOAA NBM point file: unavailable, not used/.test(v.all) && !/unreadable/.test(v.all), 'NOAA point file, server error (503): named unavailable, not unreadable'); }
    /* a venue with no NOAA point site within 3 km: the NWS grid is the designed source, so nothing is "missing" and no
       false reason is given; a source that should be there but fails says why */
    { const gap = async (points, events) => { const { ctx, p } = await open(browser, base, { points, events, rrfs: null });
        await p.goto(`${base}/event-beta.html?data=commercial&ev=${events[0].id}`); await settle(p);
        for (let i = 0; i < 50 && !(await p.evaluate(() => /sources complete/.test((document.getElementById('sourceCoverage') || {}).textContent || ''))); i++) await p.clock.runFor(100); // coverage drawn
        const r = await p.evaluate(() => { document.querySelectorAll('details').forEach((d) => (d.open = true)); const g = document.getElementById('gapFlag');
          return { gap: g && !g.hidden ? g.textContent.replace(/\s+/g, ' ') : '', cov: ((document.getElementById('sourceCoverage') || {}).textContent || '').replace(/\s+/g, ' '), all: document.body.textContent.replace(/\s+/g, ' ') }; });
        await ctx.close(); return r; };
      const far = await gap({ nbm: pointsAt('nbm', 3, false), gefs: pointsAt('gefs', 4, false), gfs: pointsAt('gfs', 5, false), hrrr: pointsAt('hrrr', 1, false) }, [EVENT]);
      check(!far.gap && !/did not answer in time/.test(far.all) && /1 of 1 sources complete/.test(far.cov) && !/NBM|GEFS|RRFS|HRRR/.test(far.cov) && !/nws_grid/.test(far.cov) && /Our NOAA point files have no site within 3 km of this venue, so they aren't used here\./.test(far.all),
        `no NOAA site within 3 km: no "Missing guidance", no false reason, no NOAA point model listed in sources and coverage, no raw source id, and the briefing says why the NWS grid is the only source (${far.gap.slice(0, 90) || 'no gap flag'}${(/.{40}(NBM|GEFS|RRFS|HRRR).{40}/.exec(far.cov) || [''])[0]})`);
      const stale = await gap({ nbm: pointsAt('nbm', 40, false), gefs: pointsAt('gefs', 4, false) }, [AIR]);
      check(/NBM: run older than allowed/.test(stale.gap) && /RRFS 3 km: RRFS point feed (unavailable|did not answer)/.test(stale.gap) && !/did not answer in time/.test(stale.gap),
        `at a covered venue, a stale NBM run and an absent RRFS feed are missing with their real reasons (${(/Why each source is missing.*$/.exec(stale.gap) || [stale.gap || 'no gap flag'])[0].slice(0, 160)})`); }
    /* owner decision (a): native GFS joins beside NBM and GEFS at the recipe's GFS weight and is named; stale, it is left out */
    { const { v, st } = await runCase('', { nbm: pointsAt('nbm', 3, false), gefs: pointsAt('gefs', 4, false), gfs: pointsAt('gfs', 5, false) });
      check(/NOAA NBM, GEFS with 31 members, GFS/.test(v.line) && /NOAA NBM, GEFS, GFS \(public domain\)/.test(v.foot) && /NOAA runs: NBM .* UTC, GEFS .* UTC, GFS .* UTC/.test(v.all), `native GFS point file, recent run: joins and is named on the sources line, footer and runs ("${v.line.slice(0, 120)}")`);
      check(!Object.keys(st.restricted).length && !st.errors.length, `native GFS: no restricted request, no page error`); }
    { const { v } = await runCase('', { nbm: pointsAt('nbm', 3, false), gefs: pointsAt('gefs', 4, false), gfs: pointsAt('gfs', 40, false) });
      check(/NOAA NBM, GEFS with 31 members/.test(v.line) && !/GFS(?! *with)/.test(v.line.replace(/GEFS/g, '')) && /NOAA GFS point file: older than allowed, not used/.test(v.all), 'native GFS point file, stale run: left out and named'); }
    { const { v } = await runCase('', { nbm: pointsAt('nbm', 3, false), gefs: pointsAt('gefs', 4, false), gfs: pointsAt('gfs', 5, false) }, [EVENT]);
      check(!/gfs_native/.test(v.all + v.pdf) && !/GFS/.test(v.line.replace(/GEFS/g, '')), 'native GFS at a venue with no site: not used, and never shown by its raw id'); }
    /* Brad (heads-up#84, "just rewire where it comes from"): ECMWF IFS, ENS and AIFS from our open-data point files join the
       commercial blend at CVG at the preferred preset's own weights, are named with ECMWF's CC BY 4.0 credit, and the NOAA-only
       wording is unchanged where no ECMWF file is used */
    { const { v, st, w } = await runCase('', { nbm: pointsAt('nbm', 3, false), gefs: pointsAt('gefs', 4, false), gfs: pointsAt('gfs', 5, false), ifs: pointsAt('ifs', 6, false), ens: pointsAt('ens', 6, false), aifs: pointsAt('aifs', 3, false) });
      check(/NOAA NBM, GEFS with 31 members, GFS and ECMWF IFS, ECMWF ENS with 50 members, ECMWF AIFS/.test(v.line) && /National Weather Service, NOAA and ECMWF open data only\./.test(v.line), `ECMWF at CVG: IFS, ENS (50 members) and AIFS join the blend and are named (${v.line.slice(0, 200)})`);
      check(/and NOAA NBM, GEFS, GFS, ECMWF IFS, ECMWF ENS, ECMWF AIFS|and NOAA NBM, GEFS, GFS and ECMWF IFS, ECMWF ENS, ECMWF AIFS \(NOAA: public domain; ECMWF open data: © ECMWF, CC BY 4\.0, values extracted and processed by Forecast Ops\)/.test(v.foot) && /ECMWF open data: © ECMWF, CC BY 4\.0/.test(v.foot),
        `ECMWF at CVG: the footer credits ECMWF with its CC BY 4.0 licence (${v.foot.slice(0, 220)})`);
      check(/Model runs: NBM .* UTC, .*ECMWF IFS .* UTC, ECMWF ENS .* UTC, ECMWF AIFS .* UTC/.test(v.all), 'ECMWF at CVG: each ECMWF run is named with its time');
      /* blended (a weight above 0 in the recipe's gate); the per-variable values (the preset's IFS 1.25, ENS 4, AIFS 1, and Brad's
         first-48 h temperature IFS 1, ENS 4, AIFS 1.25) are checked on the recipe itself, below */
      check(w && w.ecmwf_ifs025 > 0 && w.ecmwf_ens > 0 && w.ecmwf_aifs025_single > 0, `ECMWF at CVG: IFS, ENS and AIFS are blended (${JSON.stringify(w)})`);
      check(!Object.keys(st.restricted).length && !st.errors.length, 'ECMWF at CVG: no restricted request, no page error'); }
    /* ECMWF's credit, with the CC BY 4.0 change notice, reads the same on the page footer, the printout and the image, once each:
       the licence-credits line (14) does not repeat it */
    { const EC = 'ECMWF open data: © ECMWF, CC BY 4.0, values extracted and processed by Forecast Ops';
      const { ctx, p, st } = await open(browser, base, { points: { nbm: pointsAt('nbm', 3, false), gefs: pointsAt('gefs', 4, false), gfs: pointsAt('gfs', 5, false), ifs: pointsAt('ifs', 6, false), ens: pointsAt('ens', 6, false), aifs: pointsAt('aifs', 3, false) }, events: [AIR], rrfs: null });
      await p.addInitScript(() => { window.print = () => {}; });
      await p.goto(`${base}/event-beta.html?data=commercial&ev=${AIR.id}`); await settle(p);
      await p.evaluate(() => { document.getElementById('printTop').click(); document.getElementById('shareImage').click(); });
      for (let i = 0; i < 40 && !(await p.evaluate(() => document.getElementById('shareMsg').textContent)); i++) { await p.clock.runFor(100); await new Promise((ok) => setTimeout(ok, 50)); }
      const r = await p.evaluate(() => { const t = (s) => ((document.querySelector(s) || {}).textContent || '').replace(/\s+/g, ' '), L = window.__lastHourly;
        const cv = L ? window.EventTvExport.draw(document.createElement('canvas'), L) : null; return { foot: t('#foot'), pdf: t('#printView'), img: cv ? cv.footer + ' ' + (cv.credits || '') : '' }; });
      const n = (x) => x.split(EC).length - 1, ecAll = (x) => (x.match(/© ECMWF/g) || []).length;
      for (const [k, x] of [['footer', r.foot], ['printout', r.pdf], ['image', r.img]])
        check(n(x) === 1 && ecAll(x) === 1 && !/Credits:/.test(x), `ECMWF at CVG, ${k}: "${EC}" once, no other ECMWF credit, no "Credits:" line (${n(x)}x exact, ${ecAll(x)}x © ECMWF${/Credits:/.test(x) ? ', Credits line present' : ''})`);
      check(!Object.keys(st.restricted).length && !st.errors.length, 'ECMWF credit: no restricted request, no page error');
      await ctx.close(); }
    { const { v } = await runCase('', { nbm: pointsAt('nbm', 3, false), gefs: pointsAt('gefs', 4, false), ifs: pointsAt('ifs', 40, false) });
      check(!/ECMWF/.test(v.line + v.foot) && /ECMWF IFS: run older than allowed/.test(v.all), `ECMWF IFS, stale run: left out, named as not used, and not credited (${v.line.slice(0, 120)} | ${v.foot.slice(0, 160)} | ${(/.{0,60}ECMWF IFS.{0,60}/.exec(v.all) || ['no ECMWF IFS mention'])[0]})`); }
    { const { v } = await runCase('', { nbm: pointsAt('nbm', 3, false), gefs: pointsAt('gefs', 4, false) }, [DEN]);
      check(/NOAA NBM, GEFS with 31 members/.test(v.line), 'NOAA point files at the Denver site: NBM and GEFS join there too'); }
    /* 9. lightning potential on the commercial profile: the NBM thunder chance at Brad's tiers, 10/25/50 (heads-up #84
       8195527006): the tier word and the NBM's own peak chance, labelled model guidance; past the NBM's first 36 h its
       chance is for a 3 or 6 h window and is said so; Low is never an all-clear; without NBM thunder, item 1's "not
       available" wording. No placeholder wording anywhere, on the page, the PDF or the TV image. */
    /* the PDF and the TV image of the open page: the print view's text, and the PNG's data drawn on a fresh canvas */
    const exportsOf = async (p) => {
      const pdf = await p.evaluate(() => { window.print = () => {}; const b = document.getElementById('printBtn'); if (b) b.click(); return ((document.getElementById('printView') || {}).textContent || '').replace(/\s+/g, ' '); });
      await p.evaluate(() => { window.__lastHourly = null; document.getElementById('shareLayout').value = 'charts'; document.getElementById('shareImage').click(); });
      for (let i = 0; i < 40 && !(await p.evaluate(() => !!window.__lastHourly)); i++) await p.clock.runFor(100);
      const tv = await p.evaluate(() => { const d = window.__lastHourly; if (!d) return null; const cv = window.EventTvExport.draw(document.createElement('canvas'), d);
        return { winter: d.winter, placeholder: d.lightningPlaceholder, footer: cv.footer, winterNote: cv.winterNote, clipped: cv.clipped.concat(cv.truncated), minFont: cv.minFontPx, png: cv.toDataURL('image/png') }; });
      if (tv && process.env.COMMERCIAL_SHOTS) fs.writeFileSync(path.join(process.env.COMMERCIAL_SHOTS, `tv-${tv.winter ? 'winter' : 'lightning'}.png`), Buffer.from(tv.png.split(',')[1], 'base64')); // optional: the images, to look at
      if (tv) delete tv.png;
      return { pdf, tv };
    };
    const setHourly = (f, k, v) => { f.points.forEach((p) => Object.values(p.members).forEach((b) => { const a = b.hourly[k]; if (a) b.hourly[k] = a.map((x, i) => (typeof v === 'function' ? v(x, i) : x == null && v != null ? x : v)); })); return f; };
    /* every hover title and label on the page, where the hourly table explains each hour */
    const titles = (p) => p.evaluate(() => [...document.querySelectorAll('[title],[aria-label]')].map((e) => (e.getAttribute('title') || '') + ' ' + (e.getAttribute('aria-label') || '')).join(' | '));
    const thunderCase = async (nb) => { const { ctx, p } = await open(browser, base, { points: { nbm: nb, gefs: pointsAt('gefs', 4, false) }, events: [AIR] });
      await p.goto(`${base}/event-beta.html?data=commercial&ev=${AIR.id}`); await settle(p);
      const all = await p.evaluate(() => { document.querySelectorAll('details').forEach((d) => (d.open = true)); return document.body.textContent.replace(/\s+/g, ' '); });
      const t = await titles(p), x = await exportsOf(p); await ctx.close(); return { all, t, ...x }; };
    const NO_ALLCLEAR = /(?<!not an )all[- ]clear|No lightning expected|no lightning risk|No lightning guidance reaches these hours|[Pp]laceholder/;
    { const r = await thunderCase(setHourly(pointsAt('nbm', 3, false), 'thunder_probability', 60));
      check(/Lightning potential\s*High/.test(r.all) && /NBM thunder chance up to 60%\. Model guidance, not detected lightning\./.test(r.all) && !/Lightning guidance: not available/.test(r.all) && !NO_ALLCLEAR.test(r.all),
        `NBM thunder chance 60% in the event hours: High, the NBM's peak 60% labelled model guidance, no placeholder (${(/Lightning potential.{0,120}/.exec(r.all) || [''])[0]})`);
      check(/NBM thunder chance 60% this hour/.test(r.t), 'NBM thunder 60%: each hour of the hourly table gives the NBM chance for that hour');
      check(/Low under 10%, Marginal from 10%, Elevated from 25%, High from 50%/.test(r.all) && !/placeholders still under review/.test(r.all), 'How this briefing is built: the owner tiers 10/25/50 in Brad\'s four words, and no placeholder note');
      check(/Lightning potential: High, [^·]*· NBM thunder chance up to 60%, model guidance/.test(r.pdf) && !/placeholder/i.test(r.pdf), `PDF: High with the NBM's 60%, model guidance ("${(/Lightning potential: [^<]{0,110}/.exec(r.pdf) || [''])[0]}")`);
      check(r.tv && !r.tv.placeholder && !/placeholder/i.test(r.tv.footer) && !r.tv.clipped.length && r.tv.minFont >= 20, `TV image: no placeholder footer; nothing clipped (${r.tv ? r.tv.footer.slice(-60) : 'no image data'})`); }
    { const r = await thunderCase(setHourly(pointsAt('nbm', 3, false), 'thunder_probability', 0));
      check(/Lightning potential\s*Low/.test(r.all) && /NBM thunder chance up to 0%\. Model guidance, not detected lightning\. Low is not zero\./.test(r.all) && !NO_ALLCLEAR.test(r.all),
        `NBM thunder chance 0%: Low, "Low is not zero", never an all-clear (${(/Lightning potential.{0,120}/.exec(r.all) || [''])[0]}${(r.all.match(new RegExp('.{0,40}(' + NO_ALLCLEAR.source + ').{0,40}', 'g')) || []).join(' | ')})`); }
    /* past the NBM's first 36 h: no hourly thunder value, only 6 h windows (30%), as in the real files from day 2 */
    { const nb = setHourly(pointsAt('nbm', 3, false), 'thunder_probability', () => null);
      nb.points.forEach((p) => { const d = p.members.deterministic, c = Date.parse(nb.cycle); d.intervals = d.intervals || {};
        d.intervals.thunder_probability = Array.from({ length: 16 }, (_, k) => ({ s: new Date(c + k * 6 * 3600e3).toISOString().slice(0, 16) + 'Z', e: new Date(c + (k + 1) * 6 * 3600e3).toISOString().slice(0, 16) + 'Z', v: 30 })); });
      const r = await thunderCase(nb);
      check(/Lightning potential\s*Elevated/.test(r.all) && /NBM thunder chance up to 30% \(for a 6 h window\)\. Model guidance, not detected lightning\./.test(r.all) && !NO_ALLCLEAR.test(r.all),
        `NBM 6 h windows only: Elevated (30%), with the chance said to be for a 6 h window (${(/Lightning potential.{0,140}/.exec(r.all) || [''])[0]})`);
      check(/NBM thunder chance 30% in this 6 h window/.test(r.t) && !/NBM thunder chance 30% this hour/.test(r.t), 'NBM 6 h windows: each hour says its chance is for the 6 h window, never "this hour"');
      check(/NBM thunder chance up to 30% \(for a 6 h window\), model guidance/.test(r.pdf), `PDF: the window is said ("${(/Lightning potential: [^<]{0,120}/.exec(r.pdf) || [''])[0]}")`); }
    { const none = pointsAt('nbm', 3, false); none.points.forEach((p) => { delete p.members.deterministic.hourly.thunder_probability; delete (p.members.deterministic.intervals || {}).thunder_probability; });
      const { v } = await runCase('', { nbm: none, gefs: pointsAt('gefs', 4, false) });
      check(/needs thunder guidance this profile does not have yet/.test(v.all) && !/placeholders|Placeholder/.test(v.all), 'NBM file without thunder: lightning potential stays unavailable, as worded before');
      /* Brad's wording (heads-up #84 8189447422 item 1): commercial lightning without a source says "not available", never a
         phrase about "these hours" that could read as "no lightning expected" */
      check(/Lightning potential\s*Not available\s*Lightning guidance: not available\./.test(v.all) && /Lightning: Not available/.test(v.all)
        && !/No lightning guidance reaches these hours|Lightning (guidance|forecast) (is )?unavailable for these hours|Lightning: Unavailable|Lightning potential\s*Unavailable/.test(v.all),
        `NBM file without thunder: "not available" on the card and every part, with no "these hours" wording (${JSON.stringify([(/Lightning potential.{0,70}/.exec(v.all) || [''])[0]])})`);
      check(/Lightning potential: not available/.test(v.pdf) && !/placeholder/i.test(v.pdf || ''), 'NBM file without thunder: the PDF says not available, nothing about placeholder thresholds'); }
    /* 10. winter box (owner decision, heads-up#84 8136347406): NOAA guidance first (NBM snowfall and type chances, HRRR
       type), the official NWS forecast apart below it over the same hours; the snow amount is NBM's alone, labelled */
    { const WIN = { ...AIR, id: 'ev_win', name: 'Synthetic Snow Night', times: { setup: '2026-11-11T16:00', start: '2026-11-11T17:00', end: '2026-11-11T20:00' } };
      const six = Math.floor(NOW / (6 * 3600e3)) * 6 * 3600e3 - 12 * 3600e3, iso = (m) => new Date(m).toISOString().slice(0, 19) + '+00:00';
      const blocks = (n, d, v) => Array.from({ length: n }, (_, k) => ({ validTime: `${iso(six + k * d * 3600e3)}/PT${d}H`, value: v }));
      const gridPatch = (g) => { const P = g.properties; P.temperature = { uom: 'wmoUnit:degC', values: blocks(48, 1, -3) }; P.dewpoint = { uom: 'wmoUnit:degC', values: blocks(48, 1, -4) };
        P.quantitativePrecipitation = { uom: 'wmoUnit:mm', values: blocks(8, 6, 3) }; P.snowfallAmount = { uom: 'wmoUnit:mm', values: blocks(8, 6, 25) }; P.iceAccumulation = { uom: 'wmoUnit:mm', values: blocks(8, 6, 0.5) };
        P.weather = { values: blocks(48, 1, [{ coverage: 'likely', weather: 'snow', intensity: 'light', attributes: [] }]) }; return g; };
      let nb = setHourly(pointsAt('nbm', 3, false), 'snowfall', 0.5); nb = setHourly(nb, 'ptype_probability_snow', 70); nb = setHourly(nb, 'ptype_probability_freezing_rain', 2); nb = setHourly(nb, 'temperature_2m', -3);
      const hr = setHourly(pointsAt('hrrr', 1, false), 'ptype', () => 'sleet');
      const { ctx, p, st } = await open(browser, base, { points: { nbm: nb, gefs: pointsAt('gefs', 4, false), hrrr: hr }, events: [WIN], gridPatch });
      await p.goto(`${base}/event-beta.html?data=commercial&ev=ev_win`); await settle(p);
      const box = await p.evaluate(() => { const b = document.querySelector('#evWinter'); return { shown: !!b && !b.hidden, rows: b ? [...b.querySelectorAll('tbody tr')].map((r) => [...r.children].map((c) => c.textContent.trim())) : [], text: b ? b.textContent.replace(/\s+/g, ' ') : '' }; });
      const row = (n) => box.rows.find((r) => r[0] === n) || [];
      check(box.shown && /Winter: snow and ice/.test(box.text), `winter box shown on the commercial profile (${box.text.slice(0, 80)})`);
      check(/^\d+\.\d in$|^about \d+\.\d in$/.test(row('NWS forecast grid')[1] || '') && /in$/.test(row('NWS forecast grid')[2] || '') && /^Snow \d/.test(row('NWS forecast grid')[3] || ''), `winter box, NWS row: snow, ice and type from the grid (${row('NWS forecast grid').join(' | ')})`);
      check(/^\d+\.\d in$/.test(row('NOAA NBM')[1] || '') && row('NOAA NBM')[3] === 'Snow up to 70%', `winter box, NBM row: snowfall and type chance; under 5% left out (${row('NOAA NBM').join(' | ')})`);
      check(/^Sleet \d/.test(row('NOAA HRRR')[3] || ''), `winter box, HRRR row: native type (${row('NOAA HRRR').join(' | ')})`);
      check(/isn't judged in this preview/.test(box.text) && !/sample data/.test(box.text), 'winter box: says sticking is not judged; no sample note for live files');
      check(box.rows.map((r) => r[0]).join(' | ') === 'Model guidance | NOAA NBM | NOAA HRRR | Official NWS forecast | NWS forecast grid',
        `winter box: guidance first, the official NWS forecast in its own group below (${box.rows.map((r) => r[0]).join(' | ')})`);
      check(/NBM and NWS amounts cover the same event hours\./.test(box.text) && /Snow odds: not available yet\./.test(box.text) && /not observed totals/.test(box.text) && !/They differ/.test(box.text),
        `winter box: NBM and NWS over the same hours, odds not covered said, observed kept apart; no difference flag for close amounts (${(/NBM and NWS amounts[^]*$/.exec(box.text) || [''])[0].slice(0, 160)})`);
      { const x = await exportsOf(p), nws = row('NWS forecast grid'), nbmR = row('NOAA NBM');
        const tile = await p.evaluate(() => { const t = document.querySelector('[data-tile="snow"]'); return t ? t.textContent.replace(/\s+/g, ' ') : ''; });
        check(x.pdf.includes(`Winter, event hours: NBM guidance: snow ${nbmR[1]}, ${nbmR[3]}; HRRR guidance: ${row('NOAA HRRR')[3]}; NWS official forecast: snow ${nws[1]}, ice ${nws[2]}, ${nws[3]}.`) && /Forecast snow before melting, not observed; whether it sticks isn't judged in this preview/.test(x.pdf),
          `PDF: the winter rows in one line, guidance first and the NWS named official, the same values as the screen ("${(/Winter, event hours[^;]*;[^;]*;[^.]*\./.exec(x.pdf) || [''])[0].slice(0, 220)}")`);
        check(x.pdf.includes(`Snow (NOAA NBM guidance): about ${nbmR[1].replace(/ in$/, '')} in. could fall`) && /NBM guidance, before melting/.test(tile) && tile.includes(nbmR[1].replace(/ in$/, '')),
          `the snow amount is NBM's own, labelled guidance, in the PDF and the snow tile (${(/Snow \([^)]*\): [^.]*\.\d in\. could fall/.exec(x.pdf) || ['none'])[0]}; tile "${tile.slice(0, 80)}")`);
        const ab = (v) => v.replace(/^about /, '~');
        check(x.tv && x.tv.winter === `Snow: NBM ${ab(nbmR[1])}, NWS ${ab(nws[1])} · Ice: NWS ${ab(nws[2])} · HRRR ${row('NOAA HRRR')[3]}` && /^(one line|two lines)$/.test(x.tv.winterNote) && !x.tv.clipped.length && x.tv.minFont >= 20,
          `TV image: NBM first, then the NWS amounts, and HRRR's sleet, beside the precipitation title (${x.tv ? `"${x.tv.winter}", ${x.tv.winterNote}` : 'no image data'}); nothing clipped`); }
      /* NBM snow odds (ws2's collector, #84 8162342267): each published 6 h window overlapping the event, as published, never
         added; a window the file lacks says "not available". The event (4–8 PM EST = 21–01Z) overlaps 18–00Z and 00–06Z; the
         file has 12–18Z (before the event: not shown) and 18–00Z only */
      { const OD = { '0p1in': 90, '1in': 55, '2in': 30, '4in': 8, '6in': 2, '8in': 0.4, '10in': 0, '12in': 0 }, w18 = Date.parse('2026-11-11T18:00:00Z'), z = (m) => new Date(m).toISOString().slice(0, 16) + 'Z';
        const nb6 = setHourly(setHourly(setHourly(pointsAt('nbm', 3, false), 'snowfall', 0.5), 'ptype_probability_snow', 70), 'temperature_2m', -3);
        Object.keys(OD).forEach((t) => { const k = `snowfall_probability_gt_${t}`; nb6.units[k] = '%';
          nb6.points.forEach((pt) => Object.values(pt.members).forEach((b) => { (b.intervals = b.intervals || {})[k] = [{ s: z(w18 - 6 * 3600e3), e: z(w18), v: 99 }, { s: z(w18), e: z(w18 + 6 * 3600e3), v: OD[t] }]; b.hourly[k] = nb6.times.map(() => null); })); });
        const { ctx: c6, p: p6 } = await open(browser, base, { points: { nbm: nb6, gefs: pointsAt('gefs', 4, false), hrrr: hr }, events: [WIN], gridPatch });
        await p6.goto(`${base}/event-beta.html?data=commercial&ev=ev_win`); await settle(p6);
        const t6 = await p6.evaluate(() => { const t = document.querySelector('[data-snow-odds]'); return t ? { head: [...t.querySelectorAll('thead th')].map((x) => x.textContent.trim()), rows: [...t.querySelectorAll('tbody tr')].map((r) => [...r.children].map((c) => c.textContent.trim())), note: (document.querySelector('[data-snow-odds-note]') || {}).textContent || '', cap: (t.querySelector('caption') || {}).textContent || '' } : null; });
        check(t6 && t6.head.join('|') === '6-hour period|0.1 in|1 in|2 in|4 in|6 in' && /NBM snow odds: chance of more than/.test(t6.cap),
          `snow odds: NBM's thresholds 0.1 to 6 in; 8 in left out under 1% (${t6 ? t6.head.join('|') : 'no table'})`);
        check(t6 && JSON.stringify(t6.rows) === JSON.stringify([['Wed 1 PM–7 PM', '90%', '55%', '30%', '8%', '2%'], ['Wed 7 PM–Thu 1 AM', 'not available']]),
          `snow odds: one row per published window overlapping the event, values as published; the window the file lacks says "not available"; the window before the event is not shown (${t6 ? JSON.stringify(t6.rows) : ''})`);
        check(t6 && /never added together/.test(t6.note) && /start before setup or end after teardown/.test(t6.note), `snow odds: the note says each period stands alone (${t6 ? t6.note.slice(0, 90) : ''})`);
        const x6 = await exportsOf(p6);
        check(x6.pdf.includes('NBM snow odds per 6-hour period, more than 0.1 / 1 / 4 in: Wed 1 PM–7 PM 90/55/8%; Wed 7 PM–Thu 1 AM not available.'),
          `PDF: the same windows and values in one sentence (${(/NBM snow odds[^.]*\.[^.]*\./.exec(x6.pdf) || ['none'])[0].slice(0, 160)})`);
        await c6.close(); }
      /* a different NBM amount in every hour (cm = UTC hour + 1, tenths): the box and the snow tile both sum the event's own
         hours (setup through end: the hours ending after 4 PM through 8 PM), so one hour off in either changes the number (ws3, #84) */
      { const hourly = setHourly(setHourly(setHourly(pointsAt('nbm', 3, false), 'ptype_probability_snow', 70), 'temperature_2m', -3), 'snowfall', 0);
        hourly.points.forEach((pt) => Object.values(pt.members).forEach((b) => { b.hourly.snowfall = hourly.times.map((t) => (new Date(t).getUTCHours() + 1) / 10); }));
        const s0 = Date.parse(`${WIN.times.setup}:00-05:00`), e0 = Date.parse(`${WIN.times.end}:00-05:00`), at = (m) => (new Date(m).getUTCHours() + 1) / 10;
        const want = (a, b) => { let cm = 0; for (let m = a + 3600e3; m <= b; m += 3600e3) cm += at(m); return (cm / 2.54).toFixed(1); };
        const o = await open(browser, base, { points: { nbm: hourly, gefs: pointsAt('gefs', 4, false), hrrr: hr }, events: [WIN], gridPatch });
        await o.p.goto(`${base}/event-beta.html?data=commercial&ev=ev_win`); await settle(o.p);
        const r = await o.p.evaluate(() => { const b = document.querySelector('#evWinter'), n = b ? [...b.querySelectorAll('tbody tr')].map((x) => [...x.children].map((c) => c.textContent.trim())).find((x) => x[0] === 'NOAA NBM') : null;
          const t = document.querySelector('[data-tile="snow"]'); return { box: n ? n[1] : '', tile: t ? t.textContent.replace(/\s+/g, ' ') : '' }; });
        const good = want(s0, e0), early = want(s0 - 3600e3, e0 - 3600e3);
        check(good !== early && r.box === `${good} in` && r.tile.includes(good),
          `winter box and snow tile, a different NBM amount every hour: both ${good} in, the event's own hours (one hour early would be ${early} in; box "${r.box}", tile "${r.tile.slice(0, 60)}")`);
        await o.ctx.close(); }
      /* NBM snowfall stops short of the event's end: the snow total is the official NWS forecast's, labelled so on the tile and
         in the PDF, and the box says why (ws3's question on 9a8babda) */
      { const endMs = Date.parse(`${WIN.times.end}:00-05:00`);
        let nb3 = setHourly(setHourly(setHourly(pointsAt('nbm', 3, false), 'ptype_probability_snow', 70), 'temperature_2m', -3), 'snowfall', 0.5);
        nb3.points.forEach((pt) => Object.values(pt.members).forEach((b) => { b.hourly.snowfall = b.hourly.snowfall.map((v, i) => (Date.parse(nb3.times[i]) >= endMs ? null : v)); }));
        const o = await open(browser, base, { points: { nbm: nb3, gefs: pointsAt('gefs', 4, false), hrrr: hr }, events: [WIN], gridPatch });
        await o.p.goto(`${base}/event-beta.html?data=commercial&ev=ev_win`); await settle(o.p);
        const r = await o.p.evaluate(() => { const t = document.querySelector('[data-tile="snow"]'), n = document.querySelector('[data-winter-src]');
          return { tile: t ? t.textContent.replace(/\s+/g, ' ') : '', note: n ? n.textContent.replace(/\s+/g, ' ') : '' }; });
        const x3 = await exportsOf(o.p);
        check(/NWS forecast, before melting/.test(r.tile) && !/NBM guidance/.test(r.tile) && /Snow \(official NWS forecast\): /.test(x3.pdf) && !/Snow \(NOAA NBM guidance\)/.test(x3.pdf)
          && /^NBM snowfall doesn't cover every event hour, so the snow total is the official NWS forecast's\./.test(r.note),
          `NBM snowfall short of the event's end: the snow total is the NWS forecast's, labelled on the tile and in the PDF, and the box says why (tile "${r.tile.slice(0, 70)}"; "${r.note.slice(0, 100)}")`);
        await o.ctx.close(); }
      /* an NBM file that has no site near this venue (downtown, 16 km from the CVG site): NBM isn't here, so the snow total is
         the official NWS forecast's, labelled so, never "No data" (ws3, #84) */
      { const FAR = { ...WIN, id: 'ev_winfar', loc: EVENT.loc };
        let nb4 = setHourly(setHourly(pointsAt('nbm', 3, false), 'snowfall', 0.5), 'temperature_2m', -3);
        const o = await open(browser, base, { points: { nbm: nb4, gefs: pointsAt('gefs', 4, false), hrrr: hr }, events: [FAR], gridPatch });
        await o.p.goto(`${base}/event-beta.html?data=commercial&ev=ev_winfar`); await settle(o.p);
        const t = await o.p.evaluate(() => ((document.querySelector('[data-tile="snow"]') || {}).textContent || '').replace(/\s+/g, ' '));
        const x4 = await exportsOf(o.p);
        check(/NWS forecast, before melting/.test(t) && !/No data/.test(t) && /Snow \(official NWS forecast\): /.test(x4.pdf),
          `NBM file present but no site within 3 km of the venue: the snow total is the NWS forecast's, labelled official (tile "${t.slice(0, 70)}")`);
        await o.ctx.close(); }
      /* past NBM's hourly range (f048) its snowfall comes in 6-hour windows: a 60-72 h event that those windows fill exactly takes
         NBM's total; one that a window only partly overlaps falls back to the official NWS forecast, said so (ws3, #84 8139037844) */
      { const nb5 = setHourly(setHourly(pointsAt('nbm', 3, false), 'ptype_probability_snow', 70), 'temperature_2m', -3);
        nb5.points.forEach((pt) => Object.values(pt.members).forEach((b) => { if (b.intervals && b.intervals.snowfall) b.intervals.snowfall.forEach((x) => { x.v = 1.27; }); }));
        const w = nb5.points[0].members.deterministic.intervals.snowfall.map((x) => ({ s: Date.parse(x.s), e: Date.parse(x.e) })).find((x) => x.s >= NOW + 56 * 3600e3 && x.e - x.s === 6 * 3600e3);
        const loc = (m) => new Date(m - 5 * 3600e3).toISOString().slice(0, 16);
        const longGrid = (g) => { const P = gridPatch(g).properties; P.temperature = { uom: 'wmoUnit:degC', values: blocks(120, 1, -3) }; P.dewpoint = { uom: 'wmoUnit:degC', values: blocks(120, 1, -4) };
          P.quantitativePrecipitation = { uom: 'wmoUnit:mm', values: blocks(20, 6, 3) }; P.snowfallAmount = { uom: 'wmoUnit:mm', values: blocks(20, 6, 25) }; P.iceAccumulation = { uom: 'wmoUnit:mm', values: blocks(20, 6, 0.5) };
          P.weather = { values: blocks(120, 1, [{ coverage: 'likely', weather: 'snow', intensity: 'light', attributes: [] }]) }; return g; };
        for (const [lag, nbmWins] of [[0, true], [3 * 3600e3, false]]) {
          const LATE = { ...WIN, id: 'ev_winlate', times: { setup: loc(w.s + lag), start: loc(w.s + lag + 3600e3), end: loc(w.e + lag) } };
          const o = await open(browser, base, { points: { nbm: nb5, gefs: pointsAt('gefs', 4, false), hrrr: hr }, events: [LATE], gridPatch: longGrid });
          await o.p.goto(`${base}/event-beta.html?data=commercial&ev=ev_winlate`); await settle(o.p);
          const r = await o.p.evaluate(() => { const t = document.querySelector('[data-tile="snow"]'), n = document.querySelector('[data-winter-src]');
            return { tile: t ? t.textContent.replace(/\s+/g, ' ') : '', note: n ? n.textContent.replace(/\s+/g, ' ') : '' }; });
          const hrs = (w.s - NOW) / 3600e3 + lag / 3600e3;
          check(nbmWins ? /NBM guidance, before melting/.test(r.tile) && r.tile.includes('0.5') && /NBM and NWS amounts cover the same event hours/.test(r.note)
            : /NWS forecast, before melting/.test(r.tile) && /^NBM snowfall doesn't cover every event hour/.test(r.note),
            nbmWins ? `an event ${Math.round(hrs)} h out that NBM's 6-hour snow windows fill exactly: NBM's total (0.5 in), labelled guidance (tile "${r.tile.slice(0, 60)}")`
              : `the same event 3 hours later, a window only partly inside: the NWS forecast's total, and the box says why (tile "${r.tile.slice(0, 60)}"; "${r.note.slice(0, 60)}")`);
          await o.ctx.close(); } }
      /* the same night with NBM far above the official forecast: the difference is said on screen and in the PDF */
      { let nb2 = setHourly(pointsAt('nbm', 3, false), 'snowfall', 2); nb2 = setHourly(nb2, 'ptype_probability_snow', 70); nb2 = setHourly(nb2, 'temperature_2m', -3);
        const o = await open(browser, base, { points: { nbm: nb2, gefs: pointsAt('gefs', 4, false), hrrr: hr }, events: [WIN], gridPatch });
        await o.p.goto(`${base}/event-beta.html?data=commercial&ev=ev_win`); await settle(o.p);
        const t = await o.p.evaluate(() => { const d = document.querySelector('[data-winter-diff]'); return d ? d.textContent.replace(/\s+/g, ' ') : ''; });
        const x2 = await exportsOf(o.p);
        check(/^They differ: NBM \d+\.\d in, NWS (about )?\d\.\d in\. Check the next update\.$/.test(t) && /They differ: NBM \d+\.\d in, NWS (about )?\d\.\d in; check the next update\./.test(x2.pdf),
          `NBM well above the NWS forecast: the difference is flagged on screen and in the PDF, not blended ("${t}")`);
        await o.ctx.close(); }
      /* no NBM site in range: the snow amount is the official NWS forecast's, labelled so, and the box has only that group */
      { const o = await open(browser, base, { points: { nbm: null, gefs: pointsAt('gefs', 4, false), hrrr: null }, events: [WIN], gridPatch });
        await o.p.goto(`${base}/event-beta.html?data=commercial&ev=ev_win`); await settle(o.p);
        const b = await o.p.evaluate(() => { const b = document.querySelector('#evWinter'); return { heads: b ? [...b.querySelectorAll('tbody tr')].map((r) => r.children[0].textContent.trim()) : [], tile: ((document.querySelector('[data-tile="snow"]') || {}).textContent || '').replace(/\s+/g, ' ') }; });
        const x3 = await exportsOf(o.p);
        check(b.heads.join(' | ') === 'Official NWS forecast | NWS forecast grid' && /Snow \(official NWS forecast\): about/.test(x3.pdf) && /NWS forecast, before melting/.test(b.tile),
          `no NBM: the official NWS forecast alone, labelled official in the box, the PDF and the tile (${b.heads.join(' | ')}; tile "${b.tile.slice(0, 70)}")`);
        await o.ctx.close(); }
      check(!Object.keys(st.restricted).length && !Object.keys(st.outside).length && !st.errors.length, `winter box: restricted ${list(st.restricted)}; outside ${list(st.outside)}; errors ${st.errors.length}`);
      const cred = await p.evaluate(() => ({ line: (document.querySelector('#blendLine') || {}).textContent || '', foot: (document.querySelector('#foot') || {}).textContent || '' }));
      /* HRRR is blended on commercial now (#84, ws0: Brad's 2.50) and still gives the winter box its type (rows above) */
      /* the Event Manager's commercial recipe is Model Blend's commercial preferred, per variable (Brad, #84 via ws0): his weights
         for 2 m temperature in the first 48 h (HRRR 2.5, NWS 4.75), the preset's weights otherwise (HRRR 1.5), this page's feeds only */
      { const R = await p.evaluate(() => JSON.parse(JSON.stringify(window.BetaUI.COMMERCIAL_RECIPE || {})));
        const pw = (R.rules && R.rules.periodWeights) || {}; R.ws = R.ws || {}; pw.near = pw.near || {}; pw.far = pw.far || {};
        check(R.rules && R.rules.commercialTemp48 && pw.nearTemp && pw.nearTemp.hrrr_point === 2.5 && pw.nearTemp.nws_grid === 4.75 && pw.nearTemp.gfs_native === 0.5
          && pw.near.hrrr_point === 1.5 && pw.far.hrrr_point === 1.5 && pw.near.nws_grid === 3 && R.ws.hrrr_point === 2.5
          /* ECMWF from our open-data files (ws2's em-ecmwf): the preset's IFS 1.25, ENS 4, AIFS 1; Brad's first-48 h temperature IFS 1, ENS 4, AIFS 1.25 */
          && pw.near.ecmwf_ifs025 === 1.25 && pw.near.ecmwf_ens === 4 && pw.near.ecmwf_aifs025_single === 1 && pw.far.ecmwf_aifs025_single === 1
          && pw.nearTemp.ecmwf_ifs025 === 1 && pw.nearTemp.ecmwf_ens === 4 && pw.nearTemp.ecmwf_aifs025_single === 1.25
          && Object.keys(R.ws).every((id) => ['nws_grid', 'ncep_rrfs_conus', 'rrfs_ens', 'ncep_nbm_conus', 'gefs', 'gfs_native', 'hrrr_point', 'ecmwf_ifs025', 'ecmwf_ens', 'ecmwf_aifs025_single'].includes(id)),
          `Event Manager commercial recipe = Blend's commercial preferred per variable, on this page's feeds (${JSON.stringify({ ws: R.ws, nearTemp: pw.nearTemp, near: pw.near })})`); }
      /* ws2's B1 follow-up: GEFS is 3-hourly, so the source line says once that the hours between are interpolated (as Blend and Home do) */
      check(/between 3- and 6-hourly model steps, temperature, dew point and wind are interpolated; precipitation is not/.test(cred.line) && (cred.line.match(/interpolated/g) || []).length === 1,
        `Event Manager source line: the interpolated hours are named once (${cred.line.slice(0, 220)})`);
      check(/NOAA NBM, GEFS with \d+ members, HRRR\b/.test(cred.line) && !/for precipitation type/.test(cred.line) && /NOAA NBM, GEFS, HRRR/.test(cred.foot), `HRRR credited: among the blended models on the sources line, and in the footer (${cred.line.slice(0, 160)})`);
      await ctx.close(); }
    /* HRRR comes 6-hourly: a 10-hour-old run is still used; a sample HRRR run is named in the "not current" note */
    { const WIN = { ...AIR, id: 'ev_win2', name: 'Synthetic Snow Night', times: { setup: '2026-11-11T16:00', start: '2026-11-11T17:00', end: '2026-11-11T20:00' } };
      const hr = setHourly(pointsAt('hrrr', 9, false), 'ptype', () => 'snow');
      hr.times = hr.times.concat(Array.from({ length: 12 }, (_, k) => new Date(Date.parse(hr.times[hr.times.length - 1]) + (k + 1) * 3600e3).toISOString().slice(0, 16) + 'Z'));
      hr.points.forEach((p) => Object.values(p.members).forEach((b) => Object.keys(b.hourly).forEach((k) => { const a = b.hourly[k]; b.hourly[k] = a.concat(Array(12).fill(a[a.length - 1])); })));
      const { v } = await runCase('', { nbm: pointsAt('nbm', 3, false), gefs: pointsAt('gefs', 4, false), hrrr: hr }, [WIN]);
      check(/GEFS with \d+ members, HRRR\b/.test(v.line) && !/HRRR point file: older than allowed/.test(v.all), 'HRRR run 9 hours old: still used in the blend (limit 10 h; files come 6-hourly, ~2 h 20 min after the cycle)');
      const smp = await runCase('&points=sample', { nbm: pointsAt('nbm', 3, false), gefs: pointsAt('gefs', 4, false), hrrr: pointsAt('hrrr', 1, true) }, [WIN]);
      check(/HRRR\b.* sample data from the .* run, not current/.test(smp.v.line) && !/for precipitation type/.test(smp.v.line) && !/cover the whole event/.test(smp.v.line), `HRRR sample run, alone among live runs: named in the "not current" note (${smp.v.line.slice(-130)})`); }
    /* 11. a run that stops before the event ends is named; a run that reaches none of the page's hours is named as not used */
    { const cut = (f, hrs) => { const keep = f.times.length - hrs; f.times = f.times.slice(0, keep); f.points.forEach((p) => Object.values(p.members).forEach((b) => { Object.keys(b.hourly).forEach((k) => (b.hourly[k] = b.hourly[k].slice(0, keep))); b.intervals = {}; })); return f; };
      const nb = pointsAt('nbm', 3, false), endAt = Date.parse('2026-11-12T22:00:00-05:00') - 2 * 3600e3, n = nb.times.filter((t) => Date.parse(t) <= endAt).length;
      const { v } = await runCase('', { nbm: cut(nb, nb.times.length - n), gefs: pointsAt('gefs', 4, false) });
      check(/The NBM run doesn't cover the whole event/.test(v.line) && !/GEFS runs? don't/.test(v.line) && /NOAA NBM/.test(v.line), `a run that stops before the event ends: used, and the page says it doesn't cover the whole event (${v.line.slice(0, 260)})`);
      const old = pointsAt('nbm', 3, false); old.times = old.times.map((t) => new Date(Date.parse(t) - 400 * 3600e3).toISOString().slice(0, 16) + 'Z'); old.cycle = new Date(Date.parse(old.cycle) - 400 * 3600e3).toISOString().slice(0, 19) + 'Z'; old.sample = true;
      old.points.forEach((p) => Object.values(p.members).forEach((b) => { b.intervals = {}; }));
      const w = await runCase('&points=sample', { nbm: old, gefs: pointsAt('gefs', 4, false) });
      check(/NOAA NBM: this run doesn't reach these hours, not used/.test(w.v.all) && !/NOAA NBM/.test(w.v.line), 'a run that reaches none of these hours: left out and named'); }
    /* 12. data quality (assets/data-quality.js, codes v1): an hour no source has a value for says why, in the source's own
       words, and never reads 0. NBM's gusts for three event hours are marked "not published" in each member's quality block
       (the producer's format, forecast-ops 24493f5a) and the NWS grid sends no gusts, so the blended gust is missing there. */
    { const nb = pointsAt('nbm', 3, false), from = Date.parse('2026-11-12T22:00Z'), to = from + 2 * 3600e3, idx = nb.times.map((t, i) => [Date.parse(t), i]).filter(([t]) => t >= from && t <= to).map(([, i]) => i);
      nb.points.forEach((pt) => { const d = pt.members.deterministic, g = d.hourly.wind_gusts_10m; idx.forEach((i) => { g[i] = null; }); d.quality = { wind_gusts_10m: { upstream_unavailable: idx } }; });
      nb.qualityVersion = 1; nb.qualityReasons = { wind_gusts_10m: { upstream_unavailable: 'test: no gust record at this hour' } };
      const gridPatch = (g) => { g.properties.windGust = { uom: 'wmoUnit:km_h-1', values: [] }; return g; };
      const { ctx, p, st } = await open(browser, base, { points: { nbm: nb }, events: [AIR], gridPatch });
      await p.goto(`${base}/event-beta.html?data=commercial&ev=${AIR.id}`); await settle(p);
      const g = await p.evaluate(() => ({ dq: !!window.DataQuality, cells: [...document.querySelectorAll('#evGrid tr[data-row=gust] td')].map((td) => ({ ms: +td.dataset.ms, text: td.textContent.trim(), title: td.title || '' })) }));
      const gap = g.cells.filter((c) => c.ms >= from && c.ms <= to), rest = g.cells.filter((c) => c.ms < from || c.ms > to);
      check(g.dq && gap.length === idx.length && gap.every((c) => /^No data\b/.test(c.text) && /Not in the guidance for this hour · NBM: Not published by the source \(test: no gust record at this hour\)/.test(c.title)),
        `data quality: an hour with no gust from any source says "No data", and the hover gives NBM's own reason (${gap.length}/${idx.length}: "${(gap[0] || {}).title || ''}")`);
      check(!gap.some((c) => /^0\b/.test(c.text)) && rest.every((c) => !/NBM: /.test(c.title)), 'data quality: never shown as 0, and hours NBM has a value for carry no reason');
      check(!Object.keys(st.restricted).length && !st.errors.length, `data quality: no restricted request and no page error${st.errors.length ? ' (' + st.errors[0] + ')' : ''}`);
      await ctx.close(); }
    /* 13. paid exports (assets/paid-export-guard.js): Print / PDF and the PNG are made only from commercially cleared sources.
       A clean briefing prints and exports; then NBM's model is relabelled as Open-Meteo after its licence check (a stand-in
       for a regression that lets one through), and both exports are refused, saying why, with nothing printed or saved. */
    for (const leak of [false, true]) {
      const { ctx, p, st } = await open(browser, base, { points: { nbm: pointsAt('nbm', 3, false) }, events: [AIR] });
      await p.addInitScript((lk) => { window.print = () => { window.__printed = (window.__printed || 0) + 1; };
        if (!lk) return; let v; Object.defineProperty(window, 'OpsPoint', { configurable: true, get: () => v, set(x) { const t = x.toModel;
          x.toModel = (pay, ms, pr) => { const m = t(pay, ms, pr); if (/nbm/i.test(pay.source.id)) m.provenance = { ...m.provenance, provider: 'Open-Meteo NBM', license: 'non-commercial' }; return m; }; v = x; } }); }, leak);
      await p.goto(`${base}/event-beta.html?data=commercial&ev=${AIR.id}`); await settle(p);
      await p.evaluate(() => document.getElementById('printTop').click());
      await p.evaluate(() => { window.dispatchEvent(new Event('beforeprint')); document.getElementById('shareImage').click(); });
      for (let i = 0; i < 40 && !(await p.evaluate(() => document.getElementById('shareMsg').textContent)); i++) { await p.clock.runFor(100); await new Promise((ok) => setTimeout(ok, 50)); }
      const r = await p.evaluate(() => ({ guard: !!window.PaidExportGuard, printed: window.__printed || 0, refusedSheet: !!document.querySelector('#printView [data-pv=refused]'), sheet: (document.querySelector('#printView') || {}).textContent || '',
        alert: (document.getElementById('exportMsg') || {}).textContent || '', share: document.getElementById('shareMsg').textContent, png: !!window.__lastHourly, nbmUsed: /NBM/.test(document.getElementById("foot").textContent) }));
      if (!leak) check(r.guard && r.nbmUsed && r.printed === 1 && !r.refusedSheet && r.sheet.length > 500 && !r.alert && /^Saved .*\.png/.test(r.share) && r.png,
        `paid exports: a briefing from cleared sources (NWS grid, NOAA NBM) prints and saves its PNG (printed ${r.printed}, "${r.share.slice(0, 40)}")`);
      else { const why = /^Not exported: the NBM values come from Open-Meteo, which isn't cleared for paid briefings\.$/;
        check(r.printed === 0 && r.refusedSheet && why.test(r.sheet.trim()) && why.test(r.alert), `paid exports: an Open-Meteo value refuses Print / PDF, and the browser's own print shows the refusal ("${r.alert}")`);
        check(why.test(r.share) && !r.png, `paid exports: the PNG is refused too, nothing saved ("${r.share}")`); }
      check(!Object.keys(st.restricted).length && !st.errors.length, `paid exports${leak ? ' (refused)' : ''}: no restricted request and no page error${st.errors.length ? ' (' + st.errors[0] + ')' : ''}`);
      await ctx.close(); }
    /* 14. licence credits (PaidExportGuard.creditItems): a source whose licence requires attribution is credited on the
       page (with its licence link), on the printout and in the PNG, in full; a briefing from NOAA and NWS alone shows none.
       NBM's model is relabelled as ECCC GEM after its licence check, a stand-in for the GEM point file (tools/intl-points.py). */
    for (const gem of [false, true]) {
      const { ctx, p, st } = await open(browser, base, { points: { nbm: pointsAt('nbm', 3, false) }, events: [AIR] });
      await p.addInitScript((on) => { window.print = () => { window.__printed = (window.__printed || 0) + 1; };
        if (!on) return; let v; Object.defineProperty(window, 'OpsPoint', { configurable: true, get: () => v, set(x) { const t = x.toModel;
          x.toModel = (pay, ms, pr) => { const m = t(pay, ms, pr); if (/nbm/i.test(pay.source.id)) m.provenance = { ...m.provenance, provider: 'ECCC', license: 'ECCC-End-Use',
            attribution: 'Data Source: Environment and Climate Change Canada', licenseUrl: 'https://eccc-msc.github.io/open-data/licence/readme_en/' }; return m; }; v = x; } }); }, gem);
      await p.goto(`${base}/event-beta.html?data=commercial&ev=${AIR.id}`); await settle(p);
      await p.evaluate(() => document.getElementById('printTop').click());
      await p.evaluate(() => { window.dispatchEvent(new Event('beforeprint')); document.getElementById('shareImage').click(); });
      for (let i = 0; i < 40 && !(await p.evaluate(() => document.getElementById('shareMsg').textContent)); i++) { await p.clock.runFor(100); await new Promise((ok) => setTimeout(ok, 50)); }
      const r = await p.evaluate(() => { const f = document.querySelector('#foot [data-credits]'), a = f && f.querySelector('a'), L = window.__lastHourly;
        const cv = L ? window.EventTvExport.draw(document.createElement('canvas'), L) : null;
        return { printed: window.__printed || 0, foot: f ? f.textContent : '', href: a ? a.href : '', sheet: ((document.querySelector('#printView [data-credits]') || {}).textContent || ''),
          img: L ? L.credits : null, lines: cv ? cv.creditLines : [], cut: cv ? cv.clipped.concat(cv.truncated) : ['no image'], min: cv ? cv.minFontPx : 0,
          /* all three agency credits at once wrap onto more lines, never cut, and the panels stay inside the image */
          long: L ? (() => { const all = window.PaidExportGuard.creditLine([{ text: 'Source: Deutscher Wetterdienst (DWD), ICON global, point-extracted from the native grid and blended with other models by Forecast Ops', url: 'https://www.gesetze-im-internet.de/geonutzv/' },
            { text: 'Data Source: Environment and Climate Change Canada', url: 'https://eccc-msc.github.io/open-data/licence/readme_en/' }, { text: 'Météo-France, data updated 2026-12-29', url: null }]);
            const c = window.EventTvExport.draw(document.createElement('canvas'), { ...L, credits: all });
            /* and one unbroken 300-character licence URL: broken across lines, every character kept, nothing past the margin */
            const url = 'https://example.org/' + 'licence-terms/'.repeat(20), u = window.EventTvExport.draw(document.createElement('canvas'), { ...L, credits: `Credits: Someone (licence: ${url}).` });
            return { ok: c.creditLines.join(' ') === all, n: c.creditLines.length, cut: c.clipped.concat(c.truncated).length, min: c.minFontPx, bottom: Math.max(...c.panels.map((q) => q.y + q.h)),
              url: { n: u.creditLines.length, kept: u.creditLines.join('').replace(/\s/g, '') === `Credits:Someone(licence:${url}).`, fits: u.creditMaxPx <= 1920 - 2 * 56, cut: u.clipped.concat(u.truncated).length } }; })() : null }; });
      const line = 'Credits: Data Source: Environment and Climate Change Canada (licence: https://eccc-msc.github.io/open-data/licence/readme_en/).';
      if (!gem) check(r.printed === 1 && !r.foot && !r.sheet && r.img === '' && !r.lines.length, 'credits: a briefing from NWS and NOAA alone carries no credit line (page, printout, image)');
      else {
        check(r.foot === 'Credits: Data Source: Environment and Climate Change Canada (licence).' && r.href === 'https://eccc-msc.github.io/open-data/licence/readme_en/', `credits: the page credits ECCC with its licence link ("${r.foot}", ${r.href})`);
        check(r.printed === 1 && r.sheet === line, `credits: the printout carries the ECCC credit and licence link in full ("${r.sheet}")`);
        check(r.img === line && r.lines.join(' ') === line && !r.cut.length && r.min >= 20, `credits: the PNG carries it in full at 20 px or more (${r.lines.length} line(s), smallest ${r.min} px)`);
        const g = r.long || {}; check(g.ok && g.n >= 2 && !g.cut && g.min >= 20 && g.bottom <= 1080 - 58 - 26 * g.n, `credits: three agency credits wrap in full onto ${g.n} lines at 20 px, above them the panels end at ${g.bottom} px`);
        const u = g.url || {}; check(u.kept && u.fits && u.n >= 2 && !u.cut, `credits: a licence URL wider than the image breaks across ${u.n} lines, every character kept, none past the margin`); }
      check(!Object.keys(st.restricted).length && !st.errors.length, `credits${gem ? ' (ECCC)' : ''}: no restricted request and no page error${st.errors.length ? ' (' + st.errors[0] + ')' : ''}`);
      await ctx.close(); }
  } finally { await browser.close(); server.close(); }
  console.log(failed ? `${failed} commercial-profile check(s) failed` : 'all commercial-profile checks passed');
  process.exit(failed ? 1 : 0);
})();
