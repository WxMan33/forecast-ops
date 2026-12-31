#!/usr/bin/env node
/* NOAA NBM thunder chance on the public pages (owner approval, heads-up #84 8195527006): Storm timing and Severe show the
   NBM's thunder probability from our NOAA point files, as a percentage with the shared tiers (assets/nbm-thunder-tiers.js:
   Marginal from 10%, Elevated from 25%, High from 50%), labelled model guidance and never an all-clear. Values past the
   NBM's hourly steps are one row per 3 h / 6 h window, said to be a window, never split into hours. A venue no point file
   covers, a missing file or an old run says so and is not an all-clear. Nothing asks Open-Meteo.
   Part 1 checks the reader (assets/nbm-thunder.js) on synthetic files; part 2 opens both pages with the point file and
   the NWS answered locally and every other outside request refused.
   Usage: node tools/nbm-thunder-check.js */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const root = path.resolve(__dirname, '..');
let failed = 0;
const check = (ok, name, detail = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || !detail ? '' : ' — ' + detail)); if (!ok) failed++; };
const H = 3600e3, iso = (ms) => new Date(ms).toISOString().replace(/:00\.000Z$/, 'Z');

/* a synthetic nbm-sites.json (schema 2) at CVG: hourly for 36 h from the cycle, then 3 h windows; pct(k) gives values */
function nbmFile({ cycle = Math.floor(Date.now() / H) * H - 2 * H, hourly = (i) => [0, 5, 12, 30, 55][i % 5], windows = [8, 26, 60, 0], sample = false } = {}) {
  const hrs = 36, times = [], hv = [];
  for (let i = 0; i < hrs; i++) { times.push(iso(cycle + i * H)); hv.push(hourly(i)); }
  for (let k = 0; k < windows.length; k++) { times.push(iso(cycle + (hrs + 2 + 3 * k) * H)); hv.push(null); }
  const w0 = cycle + hrs * H + 1 * H; // first window starts on the hour after the last hourly step
  const iv = windows.map((v, k) => ({ s: iso(w0 + k * 3 * H), e: iso(w0 + (k + 1) * 3 * H), v }));
  return { schema: 2, cycle: iso(cycle), generatedAt: iso(cycle + H), ...(sample ? { sample: true } : {}), units: { thunder_probability: '%', temperature_2m: 'degC' }, times,
    points: [{ id: 'cvg', lat: 39.04456, lon: -84.67229, members: { deterministic: { hourly: { thunder_probability: hv, temperature_2m: hv.map(() => 5) }, intervals: { thunder_probability: iv } } } }] };
}

/* ---- part 1: the reader ---- */
const T = require(path.join(root, 'assets/nbm-thunder-tiers.js')), N = require(path.join(root, 'assets/nbm-thunder.js'));
check(T.thresholds.monitor === 10 && T.thresholds.prepare === 25 && T.thresholds.action === 50, 'tiers are the owner\'s 10 / 25 / 50 %', JSON.stringify(T.thresholds));
check([[9.9, 'normal'], [10, 'monitor'], [24.9, 'monitor'], [25, 'prepare'], [49, 'prepare'], [50, 'action'], [0, 'normal']].every(([v, t]) => N.tierOf(v) === t) && N.tierOf(null) === null, 'tier edges: 10 → Marginal, 25 → Elevated, 50 → High; no value → no tier');
const f = nbmFile(), cvg = { lat: 39.05, lon: -84.66 }, now = Date.parse(f.cycle) + 3 * H;
const r = N.read(f, cvg, { now });
check(r.state === 'ok' && r.site.id === 'cvg', `a venue within ${N.RADIUS_KM} km of CVG reads the CVG site`, JSON.stringify({ state: r.state, why: r.why }));
const hourly = r.rows ? r.rows.filter((x) => !x.window) : [], wins = r.rows ? r.rows.filter((x) => x.window) : [];
check(hourly.length === 36 && hourly.every((x) => x.e - x.s === H), '36 hourly rows, each the hour ending at its valid time', String(hourly.length));
check(wins.length === 4 && wins.every((x) => x.e - x.s === 3 * H) && wins[0].s >= hourly[hourly.length - 1].e, 'then one row per 3 h window, after the last hour, never split into hours', JSON.stringify(wins.map((x) => (x.e - x.s) / H)));
check(N.spanNote(wins[0]) === 'in this 3 h window' && N.spanNote(hourly[0]) === 'in the hour', 'a window row says "in this 3 h window"');
const pk = N.peak(r, now, now + 24 * H);
check(pk && pk.v === 55 && N.tierOf(pk.v) === 'action', 'next-24 h peak is the highest hourly chance (55% → High)', JSON.stringify(pk));
check(N.read(f, { lat: 40.71, lon: -74.0 }, { now }).state === 'not-covered', 'a venue far from every site: not covered');
check(N.read(f, { lat: 39.04456 + 0.036, lon: -84.67229 }, { now }).state === 'not-covered', 'a venue 4 km from the site: not covered (3 km limit)');
check(N.read(null, cvg, { now }).state === 'unavailable' && N.read({ error: 'HTTP 404' }, cvg, { now }).state === 'unavailable', 'no file, or an error answer: unavailable');
check(N.read(f, cvg, { now: Date.parse(f.cycle) + 19 * H }).state === 'stale', `a run older than ${N.MAX_AGE_H} h: stale, not used`);
check(N.read(nbmFile({ sample: true }), cvg, { now }).state === 'sample', 'a checked-in sample run: not used unless asked for');
const noThunder = nbmFile(); delete noThunder.points[0].members.deterministic.hourly.thunder_probability; delete noThunder.points[0].members.deterministic.intervals;
check(N.read(noThunder, cvg, { now }).state === 'no-field', 'a run without a thunder chance: says so, never 0%');
const badUnit = nbmFile(); badUnit.units.thunder_probability = 'fraction';
check(N.read(badUnit, cvg, { now }).state === 'no-field', 'a thunder chance in other units is refused');
const gappy = nbmFile({ hourly: (i) => (i === 3 ? null : 40) });
check(N.read(gappy, cvg, { now }).rows.filter((x) => !x.window).length === 35, 'a missing hour is left out, never filled');
check(/model guidance/i.test(N.LABEL) && /not a warning/.test(N.NOT_ALL_CLEAR) && /not zero/.test(N.NOT_ALL_CLEAR), 'the label says model guidance; the note says not a warning and a low chance is not zero');

/* ---- part 2: the pages ---- */
let chromium; try { ({ chromium } = require('playwright')); } catch (e) { chromium = null; }
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''), fp = path.resolve(root, rel || 'index.html');
  if (!fp.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.readFile(fp, (e, b) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': TYPES[path.extname(fp)] || 'application/octet-stream' }); res.end(b); });
});
function nws(u) {
  const t0 = Math.floor(Date.now() / H) * H, upd = new Date(Date.now() - H).toISOString();
  if (u.pathname.startsWith('/alerts')) return { type: 'FeatureCollection', features: [] };
  if (u.pathname.startsWith('/points/')) return { properties: { gridId: 'ILN', gridX: 36, gridY: 37, timeZone: 'America/New_York', forecastZone: 'https://api.weather.gov/zones/forecast/KYZ091',
    forecast: 'https://api.weather.gov/gridpoints/ILN/36,37/forecast', forecastHourly: 'https://api.weather.gov/gridpoints/ILN/36,37/forecast/hourly', forecastGridData: 'https://api.weather.gov/gridpoints/ILN/36,37',
    relativeLocation: { properties: { city: 'Hebron', state: 'KY' } } } };
  if (/\/forecast(\/hourly)?$/.test(u.pathname)) return { properties: { updateTime: upd, periods: [] } };
  return { properties: { updateTime: upd, validTimes: `${new Date(t0).toISOString()}/P7D`, probabilityOfThunder: { uom: 'wmoUnit:percent', values: [{ validTime: `${new Date(t0).toISOString()}/PT72H`, value: 20 }] } } };
}
async function open(browser, base, page, query, file, viewport = { width: 1280, height: 900 }) {
  const ctx = await browser.newContext({ viewport }), p = await ctx.newPage(), om = [], errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  await ctx.route('**/*', (rt) => {
    const u = new URL(rt.request().url());
    if (/\/feeds\/points\/nbm-sites\.json$/.test(u.pathname)) return file === 404 ? rt.fulfill({ status: 404, body: '' }) : rt.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(file) });
    if (u.origin === base) return rt.continue();
    if (/open-meteo\.com$/.test(u.hostname)) om.push(u.pathname);
    if (u.hostname === 'api.weather.gov') return rt.fulfill({ status: 200, contentType: 'application/geo+json', body: JSON.stringify(nws(u)) });
    return rt.abort();
  });
  await p.goto(`${base}/${page}?${query}`); await p.waitForTimeout(3500);
  const v = await p.evaluate(() => {
    const vis = (el) => !!(el && el.offsetParent), txt = (el) => ((el || {}).textContent || '').replace(/\s+/g, ' ').trim();
    return { nbmShown: vis(document.getElementById('nbmThunder')), rows: [...document.querySelectorAll('#nbmThunderTable tbody tr')].map((r) => ({ t: txt(r), win: r.hasAttribute('data-window') })),
      msg: txt(document.getElementById('nbmThunderMsg')), headline: txt(document.getElementById('headline')),
      sevShown: vis(document.getElementById('nbmSevere')), sev: txt(document.getElementById('nbmSevere')), body: txt(document.body),
      hscroll: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 };
  });
  await ctx.close();
  return { ...v, om, errors };
}
const CVG = 'lat=39.0446&lon=-84.6723&name=CVG%20airport', NYC = 'lat=40.7128&lon=-74.0060&name=New%20York';
const ALLCLEAR = /all[- ]clear(?!\.)|no (thunder|lightning) expected|no thunderstorms expected/i;

if (!chromium) { console.log('SKIP part 2: playwright not installed'); finish(); }
else server.listen(0, '127.0.0.1', async () => {
  const base = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch();
  try {
    const live = nbmFile();
    /* Storm timing, public, covered */
    const t = await open(browser, base, 'thunder.html', CVG, live);
    const hrs = t.rows.filter((x) => !x.win), ws = t.rows.filter((x) => x.win);
    check(t.nbmShown && hrs.length >= 30, `Storm timing (public, CVG): the NBM thunder table shows hourly rows (${hrs.length})`, JSON.stringify(t.rows.slice(0, 2)));
    check(ws.length === 4 && ws.every((x) => /in this 3 h window/.test(x.t)), 'Storm timing: window rows say "in this 3 h window"', JSON.stringify(ws.map((x) => x.t)));
    check(t.rows.some((x) => /(?<!\d)55%\s*HIGH$/.test(x.t)) && t.rows.some((x) => /(?<!\d)30%\s*ELEVATED$/.test(x.t)) && t.rows.some((x) => /(?<!\d)12%\s*MARGINAL$/.test(x.t)) && t.rows.some((x) => /(?<!\d)5%\s*LOW$/.test(x.t)),
      'Storm timing: each row shows the percentage and its tier (5% Low, 12% Marginal, 30% Elevated, 55% High)', JSON.stringify(t.rows.slice(0, 5).map((x) => x.t)));
    check(/model guidance/i.test(t.msg) && /not a warning/.test(t.msg) && /not zero/.test(t.msg) && /CVG/.test(t.msg), 'Storm timing: labelled NOAA model guidance, not a warning, low is not zero, site named', t.msg);
    check(/55%\s*max NBM thunder chance, next 24 h \(model guidance/.test(t.headline) && /max NWS thunder chance/.test(t.headline), 'Storm timing headline: the NBM 24 h peak beside the NWS one', t.headline);
    check(!ALLCLEAR.test(t.body), 'Storm timing: no all-clear wording anywhere');
    check(t.om.length === 0 && t.errors.length === 0, 'Storm timing: no Open-Meteo request, no page errors', JSON.stringify({ om: t.om, e: t.errors }));
    /* not covered / unavailable / stale */
    const far = await open(browser, base, 'thunder.html', NYC, live);
    check(far.rows.length === 1 && /not covered here/.test(far.rows[0].t) && /Not an all-clear/.test(far.rows[0].t) && !/%/.test(far.rows[0].t), 'Storm timing, New York: "not covered here", not an all-clear, no percentage', JSON.stringify(far.rows));
    check(!/NBM thunder chance, next 24 h/.test(far.headline), 'Storm timing, New York: no NBM number in the headline', far.headline);
    const gone = await open(browser, base, 'thunder.html', CVG, 404);
    check(gone.rows.length === 1 && /not available/.test(gone.rows[0].t) && /Not an all-clear/.test(gone.rows[0].t), 'Storm timing, file missing: "not available", not an all-clear', JSON.stringify(gone.rows));
    const old = await open(browser, base, 'thunder.html', CVG, nbmFile({ cycle: Math.floor(Date.now() / H) * H - 20 * H }));
    check(old.rows.length === 1 && /older than allowed/.test(old.rows[0].t), 'Storm timing, run 20 h old: not used, says why', JSON.stringify(old.rows));
    const phone = await open(browser, base, 'thunder.html', CVG, live, { width: 390, height: 844 });
    check(phone.nbmShown && phone.rows.length >= 30 && !phone.hscroll, 'Storm timing on a phone: table shown, no sideways scroll', JSON.stringify({ n: phone.rows.length, h: phone.hscroll }));
    /* Severe, public */
    const s = await open(browser, base, 'severe.html', CVG, live);
    check(s.sevShown && /up to 55%\s*(·\s*)?HIGH/.test(s.sev) && /model guidance/i.test(s.sev) && /not a warning/.test(s.sev) && /Storm timing/.test(s.sev), 'Severe (public, CVG): next-24 h NBM peak with its tier, model guidance, link to Storm timing', s.sev);
    const sf = await open(browser, base, 'severe.html', NYC, live);
    check(sf.sevShown && /not covered here/.test(sf.sev) && /Not an all-clear/.test(sf.sev) && !/%/.test(sf.sev), 'Severe, New York: "not covered here", not an all-clear', sf.sev);
    check(s.om.length === 0 && sf.om.length === 0 && s.errors.length === 0 && sf.errors.length === 0, 'Severe: no Open-Meteo request, no page errors', JSON.stringify({ a: s.errors, b: sf.errors }));
  } catch (e) { check(false, 'run', String(e && e.stack || e)); }
  await browser.close(); server.close(); finish();
});
function finish() { console.log(failed ? `${failed} NBM thunder check(s) failed` : 'all NBM thunder checks passed'); process.exitCode = failed ? 1 : 0; }
