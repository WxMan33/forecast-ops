#!/usr/bin/env node
/* Offline check of Winter's site timeline PROTOTYPE (heads-up#76 8007524812). Every value is synthetic, and every
   Open-Meteo and NWS request is answered locally; nothing reaches a provider.
   Cases:
   - "dec24": a Tri-State snow day at CVG (Dec 24 2026, 4 AM - 1 PM local, heaviest 1.2"/h near 8 AM, gusts 33 mph,
     visibility 0.4 mi), seen on the afternoon of Dec 23. Nearby preset sites differ: TQL Stadium heavy snow, Dayton
     lighter snow, Lexington snow then sleet, Louisville freezing rain, Indianapolis's NWS lookup fails.
   - "ice": a snow-to-ice replay at Columbus, seen mid-event: snow in the morning (logged as observed), NWS sleet from
     3 PM then freezing rain from 6 PM with NWS ice totals; models go from snow to freezing rain; the NWS grid has no
     visibility at all (the row must say "no data", never "clear").
   Checks:
   1. production gate: without #timeline (and not on a pages.dev preview) the card stays hidden;
   2. dec24: the top impact line, starts/ends/heaviest/gust/visibility in local time, seven lanes, the observed report
      outlined, no missing cells where every source has data;
   3. dec24: the nearby list (five presets plus this site), each with its own top impact, the failed site saying so;
      OPEN moves the page to that site and the timeline follows;
   4. ice: freezing rain leads with the NWS ice total; NWS type changes sleet -> freezing rain; models and NWS kept apart;
      the visibility row is all "no data"; two observed cells (snow, sleet) in the 12 hours before now;
   5. phones (iPhone 13, 320 px iPhone SE) and desktop: no sideways scroll, the strip pages by hours, the key times fit,
      no page errors.
   6. replay (#replay, fixed inputs from docs/beta/winter-replay only), kept simple: one-line banner, headline (a model
      range, never a middle value, when the models disagree), one agreement line, the grid without empty lanes, the
      observed block apart, one legend of the states drawn, everything else behind one closed Details toggle; the
      archived Dec 24 snapshot at CVG (no badge and not an all-clear, EITHER and unavailable HRRR hours apart, the
      HRRR-only tail, every missing hour hatched, METARs outlined), Lawrenceburg (no station: all hatched), the
      SYNTHETIC snow-to-ice night (freezing rain across midnight, the badge, snow -> sleet -> freezing rain, the missing
      7 PM report); site cards as one short line; on phones the replay leads, headline and grid fit one screen, no
      clipped labels.
   Usage: node tools/winter-timeline-check.js [screenshot-dir] */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium, devices } = require('playwright');
const { personal } = require('../tests/fixtures/em-profile.js');
const root = path.resolve(__dirname, '..'), shots = process.argv[2] || null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const H = 3600e3, CORS = { 'Access-Control-Allow-Origin': '*' };
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''), file = path.resolve(root, rel || 'index.html');
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  const ext = path.extname(file), type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' }[ext] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type }); fs.createReadStream(file).pipe(res);
});
let failed = 0, passed = 0, browser;
const check = (ok, name, info) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || info == null ? '' : `: ${typeof info === 'string' ? info : JSON.stringify(info)}`)); if (ok) passed++; else failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (ms) => new Date(ms).toISOString().replace('.000Z', '+00:00');

/* ---------- the two synthetic cases; i = hours after local midnight (EST) of day0 ---------- */
const inR = (i, a, b) => i >= a && i <= b;
const PRE = { cvg: ['CVG airport, Cincinnati/Northern Kentucky', 39.04456, -84.67229], tql: ['TQL Stadium, Cincinnati, OH', 39.11113, -84.52229], day: ['Dayton, OH', 39.7589, -84.1916],
  cmh: ['Columbus, OH', 39.9612, -82.9988], ind: ['Indianapolis, IN', 39.7684, -86.1581], sdf: ['Louisville, KY', 38.2527, -85.7585], lex: ['Lexington, KY', 38.0406, -84.5037] };
const keyOf = (lat, lon) => Object.keys(PRE).reduce((b, k) => (Math.hypot(PRE[k][1] - lat, PRE[k][2] - lon) < Math.hypot(PRE[b][1] - lat, PRE[b][2] - lon) ? k : b), 'cvg');
const snowDay = (a, b, pk, peak, base) => ({ type: (i) => (inR(i, a, b) ? 'snow' : null), snowIn: (i) => (!inR(i, a, b) ? 0 : i === pk ? peak : Math.abs(i - pk) === 1 ? (peak + base) / 2 : base) });
const CASES = {
  dec24: {
    day0: Date.parse('2026-12-23T05:00:00Z'), now: Date.parse('2026-12-23T20:00:00Z'), site: 'cvg',
    obs: [{ at: '2026-12-23T19:20:00Z', types: ['none'] }],
    sites: {
      cvg: { ...snowDay(28, 36, 32, 1.2, 0.4), gust: (i) => (inR(i, 30, 34) ? 33 : 18), visMi: (i) => (inR(i, 31, 33) ? 0.4 : inR(i, 28, 36) ? 1.5 : 10) },
      tql: { ...snowDay(28, 36, 32, 1.1, 0.4), gust: () => 20, visMi: () => 8 },
      day: { ...snowDay(29, 35, 32, 0.4, 0.2), gust: () => 22, visMi: () => 6 },
      lex: { type: (i) => (inR(i, 28, 31) ? 'snow' : inR(i, 32, 36) ? 'sleet' : null), snowIn: (i) => (inR(i, 28, 31) ? 0.3 : 0), ice: () => 0, gust: () => 20, visMi: () => 5 }, // sleet: no NWS ice accretion
      sdf: { type: (i) => (inR(i, 27, 29) ? 'rain' : inR(i, 30, 34) ? 'freezing' : null), snowIn: () => 0, ice: (i) => (inR(i, 30, 34) ? 0.02 : 0), gust: () => 24, visMi: () => 4 },
      ind: { fail: true },
    },
    tC: (i) => (i < 26 ? 1 : -3),
  },
  ice: {
    day0: Date.parse('2026-12-28T05:00:00Z'), now: Date.parse('2026-12-28T21:10:00Z'), site: 'cmh', noVis: true,
    obs: [{ at: '2026-12-28T16:30:00Z', types: ['snow'] }, { at: '2026-12-28T20:10:00Z', types: ['sleet'] }],
    sites: { cmh: { type: (i) => (inR(i, 10, 14) ? 'snow' : inR(i, 15, 17) ? 'sleet' : inR(i, 18, 26) ? 'freezing' : null), model: (i) => (inR(i, 10, 14) ? 'snow' : inR(i, 15, 26) ? 'freezing' : null),
      snowIn: (i) => (inR(i, 10, 14) ? 0.5 : 0), ice: (i) => (inR(i, 18, 26) ? 0.03 : 0), gust: () => 21 } },
    tC: (i) => (i < 9 ? 0 : -2),
  },
};
const CODE = { snow: 73, freezing: 67, sleet: 67, rain: 63 };

/* Open-Meteo deterministic models (Winter's profile request): metric units, as the page asks */
function modelForecast(c, u) {
  const q = u.searchParams, model = q.get('models') || 'best_match', n = (+q.get('forecast_days') || 5) * 24, S = c.sites[c.site];
  const hourly = (q.get('hourly') || '').split(',').filter(Boolean), time = Array.from({ length: n }, (_, i) => new Date(c.day0 + i * H - 5 * H).toISOString().slice(0, 16));
  const gone = (i) => model === 'gfs_hrrr' && i >= 48;
  const ty = (i) => (S.model ? S.model(i) : S.type(i));
  const val = (v, i) => {
    const t = c.tC(i), wt = ty(i), pr = wt ? 1.5 : 0, sn = (S.snowIn(i) || 0) * 2.54;
    if (v === 'temperature_2m') return t; if (v === 'dew_point_2m') return t - 1; if (v === 'wet_bulb_temperature_2m') return t - 0.5;
    if (v === 'precipitation') return pr; if (v === 'rain') return wt && wt !== 'snow' ? pr : 0; if (v === 'showers') return 0; if (v === 'snowfall') return sn;
    if (v === 'weather_code') return wt ? CODE[wt] : 3; if (v === 'surface_pressure') return 1000; if (v === 'soil_temperature_0cm') return t + 1;
    const m = v.match(/^(temperature|geopotential_height|relative_humidity)_(\d+)hPa$/); if (!m) return 0;
    const p = +m[2], z = 44330 * (1 - Math.pow(p / 1013.25, 0.1903));
    if (m[1] === 'geopotential_height') return Math.round(z); if (m[1] === 'relative_humidity') return wt ? 95 : 60;
    return +(t - 6.5 * Math.max(0, z - 150) / 1000 + (wt === 'freezing' && (p === 850 || p === 800) ? 9 : 0)).toFixed(2);
  };
  const h = { time }, units = { time: 'iso8601' };
  hourly.forEach((v) => { h[v] = time.map((_, i) => (gone(i) ? null : +(+val(v, i)).toFixed(3))); units[v] = /temperature|dew_point/.test(v) ? '°C' : /precipitation|rain|showers/.test(v) ? 'mm' : v === 'snowfall' ? 'cm' : ''; });
  const [, lat, lon] = PRE[c.site];
  return { latitude: lat, longitude: lon, generationtime_ms: 1, utc_offset_seconds: -18000, timezone: 'America/New_York', timezone_abbreviation: 'EST', elevation: 200, hourly_units: units, hourly: h };
}
/* Open-Meteo ensembles (US units, five members a system) */
function ensembleForecast(c, u) {
  const q = u.searchParams, n = (+q.get('forecast_days') || 7) * 24, S = c.sites[c.site], vars = (q.get('hourly') || '').split(',').filter(Boolean);
  const time = Array.from({ length: n }, (_, i) => new Date(c.day0 + i * H - 5 * H).toISOString().slice(0, 16)), h = { time }, units = { time: 'iso8601' };
  vars.forEach((v) => { units[v] = v === 'temperature_2m' ? '°F' : 'inch'; for (let k = 1; k <= 5; k++) h[`${v}_member${String(k).padStart(2, '0')}`] = time.map((_, i) => {
    const sn = (S.snowIn(i) || 0) * (0.8 + 0.1 * k); return v === 'snowfall' ? +sn.toFixed(3) : v === 'precipitation' ? +(sn / 10).toFixed(3) : +((c.tC(i) * 9) / 5 + 32).toFixed(1); }); });
  const [, lat, lon] = PRE[c.site];
  return { latitude: lat, longitude: lon, generationtime_ms: 1, utc_offset_seconds: -18000, timezone: 'America/New_York', timezone_abbreviation: 'EST', elevation: 200, hourly_units: units, hourly: h };
}
/* api.weather.gov: points, forecast, hourly forecast and grid, per preset site */
function nws(c, u) {
  const p = u.pathname, upd = iso(c.now - H);
  let m = p.match(/^\/points\/([-\d.]+),([-\d.]+)$/);
  if (m) { const k = keyOf(+m[1], +m[2]); if (c.sites[k] && c.sites[k].fail) return { status: 500, body: { detail: 'synthetic failure' } };
    return { status: 200, body: { properties: { gridId: 'ILN', gridX: 10, gridY: 10, timeZone: 'America/New_York', forecast: `https://api.weather.gov/gridpoints/ILN/${k}/forecast`, forecastHourly: `https://api.weather.gov/gridpoints/ILN/${k}/forecast/hourly`,
      forecastGridData: `https://api.weather.gov/gridpoints/ILN/${k}`, forecastZone: 'https://api.weather.gov/zones/forecast/OHZ077', county: 'https://api.weather.gov/zones/county/OHC061', relativeLocation: { properties: { city: PRE[k][0].split(',')[0], state: 'OH' } } } } }; }
  m = p.match(/^\/gridpoints\/ILN\/([a-z]+)(\/forecast(\/hourly)?)?$/);
  if (!m) return null;
  const k = m[1], S = c.sites[k] || c.sites[c.site];
  if (m[3]) return { status: 200, body: { properties: { updateTime: upd, periods: Array.from({ length: 156 }, (_, j) => ({ startTime: iso(c.day0 + j * H), endTime: iso(c.day0 + (j + 1) * H), temperature: 30, temperatureUnit: 'F', probabilityOfPrecipitation: { value: S.type(j) ? 80 : 10 }, shortForecast: S.type(j) || 'Cloudy' })) } } };
  if (m[2]) return { status: 200, body: { properties: { updateTime: upd, periods: Array.from({ length: 10 }, (_, j) => ({ name: `Period ${j + 1}`, startTime: iso(c.day0 + j * 12 * H), endTime: iso(c.day0 + (j + 1) * 12 * H), isDaytime: j % 2 === 0, temperature: 30, temperatureUnit: 'F', shortForecast: 'Cloudy', detailedForecast: 'Synthetic.' })) } } };
  const hrs = 7 * 24, one = (f) => Array.from({ length: hrs }, (_, j) => ({ validTime: `${iso(c.day0 + j * H)}/PT1H`, value: f(j) }));
  const six = (f) => Array.from({ length: hrs / 6 }, (_, j) => { let v = 0; for (let x = j * 6; x < j * 6 + 6; x++) v += f(x) || 0; return { validTime: `${iso(c.day0 + j * 6 * H)}/PT6H`, value: +(v * 25.4).toFixed(2) }; });
  const W = { snow: 'snow', sleet: 'sleet', freezing: 'freezing_rain', rain: 'rain' };
  const g = { updateTime: upd, validTimes: `${iso(c.day0)}/P7D`,
    temperature: { uom: 'wmoUnit:degC', values: one(c.tC) }, dewpoint: { uom: 'wmoUnit:degC', values: one((j) => c.tC(j) - 1) },
    probabilityOfPrecipitation: { uom: 'wmoUnit:percent', values: one((j) => (S.type(j) ? 80 : 10)) },
    windSpeed: { uom: 'wmoUnit:km_h-1', values: one((j) => S.gust(j) * 0.6 * 1.609) }, windGust: { uom: 'wmoUnit:km_h-1', values: one((j) => S.gust(j) * 1.609344) },
    weather: { values: one((j) => (S.type(j) ? [{ coverage: 'likely', weather: W[S.type(j)], intensity: 'moderate', attributes: [] }] : [{ coverage: null, weather: null, intensity: null, attributes: [] }])) },
    snowfallAmount: { uom: 'wmoUnit:mm', values: six(S.snowIn) }, iceAccumulation: { uom: 'wmoUnit:mm', values: six(S.ice || (() => 0)) },
    quantitativePrecipitation: { uom: 'wmoUnit:mm', values: six((j) => (S.type(j) ? 0.08 : 0)) } };
  if (!c.noVis && S.visMi) g.visibility = { uom: 'wmoUnit:m', values: one((j) => S.visMi(j) * 1609.344) };
  return { status: 200, body: { properties: g } };
}

async function open(c, base, url, opts) {
  const ctx = await browser.newContext({ timezoneId: 'America/New_York', ...opts });
  const state = { errors: [], nws: 0 };
  await ctx.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.origin === base) return r.continue();
    const json = (status, body) => r.fulfill({ status, headers: CORS, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
    if (u.hostname === 'api.open-meteo.com' && u.pathname === '/v1/forecast') return json(200, modelForecast(c, u));
    if (u.hostname === 'ensemble-api.open-meteo.com') return json(200, ensembleForecast(c, u));
    if (u.hostname === 'api.weather.gov') {
      state.nws++;
      if (u.pathname.startsWith('/alerts')) return json(200, { type: 'FeatureCollection', features: [] });
      const a = nws(c, u); return a ? json(a.status, a.body) : json(404, { detail: 'not simulated' });
    }
    return r.fulfill({ status: 503, headers: CORS, body: '' }).catch(() => {});
  });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => state.errors.push(e.message.split('\n')[0]));
  await p.clock.install({ time: new Date(c.now - 60000) }); await p.clock.pauseAt(new Date(c.now));
  const [name, lat, lon] = PRE[c.site];
  const obs = c.obs.map((o, k) => ({ schema: 1, kind: 'observation', id: 'ob_t' + k, validUtc: o.at, recordedAt: o.at, location: { lat, lon, name }, types: o.types, mixed: false, certainty: 'certain', intensity: null, source: 'My own observation', notes: '' }));
  await p.addInitScript((obs) => { localStorage.setItem('ops_theme', JSON.stringify('light')); localStorage.setItem('fo_analytics_optout', '1'); localStorage.setItem('beta_analytics_optout', '1'); localStorage.setItem('ops_obs', JSON.stringify(obs)); }, obs);
  await p.goto(personal(`${base}/winter.html?lat=${lat}&lon=${lon}&name=${encodeURIComponent(name)}${url}`));
  return { ctx, p, state };
}
async function waitFor(p, fn, arg, ms) { const end = Date.now() + ms; let last = Date.now(); for (;;) { if (await p.evaluate(fn, arg).catch(() => false)) return true; if (Date.now() >= end) return false; await sleep(25); const now = Date.now(); await p.clock.runFor(Math.max(1, now - last)).catch(() => {}); last = now; } }
const ready = (p) => waitFor(p, () => !!document.querySelector('#tlStrip .strip-cell') && !!document.querySelector('#tlImpact'), null, 40000);
const regionDone = (p, n) => waitFor(p, (n) => document.querySelectorAll('#tlRegion .tl-site').length === n + 1 && !/Loading NWS/.test(document.getElementById('tlRegion').textContent), n, 30000);

const read = (p) => p.evaluate(() => {
  const card = document.getElementById('tlCard'), sc = document.getElementById('tlStrip');
  const vis = (e) => !e.hidden && e.getBoundingClientRect().width > 0;
  const rows = [...sc.querySelectorAll('.strip-row')].filter((r) => r.querySelector('.strip-name'));
  const row = (name) => rows.find((r) => r.querySelector('.strip-name').textContent.trim() === name);
  const cells = (r) => (r ? [...r.querySelectorAll('.strip-cell')] : []);
  const kv = Object.fromEntries([...card.querySelectorAll('.tl-kv > div')].map((d) => [d.querySelector('dt').textContent.trim(), d.querySelector('dd').textContent.replace(/\s+/g, ' ').trim()]));
  const nav = card.querySelector('.table-pager');
  return {
    hidden: card.hidden, impact: document.getElementById('tlImpact').textContent.replace(/^\s*Top impact\s*/, '').trim(), kv,
    names: rows.map((r) => r.querySelector('.strip-name').textContent.trim()),
    miss: Object.fromEntries(rows.map((r) => [r.querySelector('.strip-name').textContent.trim(), cells(r).filter((c) => c.classList.contains('tl-miss')).length])),
    total: cells(rows[0]).length,
    obs: cells(row('Observed')).map((c, i) => ({ i, obs: c.classList.contains('tl-obs'), title: c.title })).filter((x) => x.obs),
    firstHour: (() => { const c = cells(rows[0])[0]; return c ? c.title.split(' · ')[0] : null; })(),
    region: [...document.querySelectorAll('#tlRegion .tl-site')].map((li) => [li.querySelector('.tl-site-h').innerText.replace(/\s+/g, ' ').replace(/ OPEN$/, '').trim(), li.querySelector('.tl-site-t').innerText.replace(/\s+/g, ' ').trim()]),
    siteFit: [...document.querySelectorAll('#tlRegion .tl-site')].every((li) => li.getBoundingClientRect().right <= document.getElementById('tlCard').getBoundingClientRect().right + 1 && li.scrollWidth <= li.clientWidth + 1),
    paged: !!nav && !nav.hidden, visCols: cells(rows[0]).filter(vis).length,
    hs: document.documentElement.scrollWidth > innerWidth + 1, hsWhy: `${document.documentElement.scrollWidth}/${innerWidth}`,
    kvFit: [...card.querySelectorAll('.tl-kv dd')].every((d) => d.scrollWidth <= d.clientWidth + 1 && d.getBoundingClientRect().right <= card.getBoundingClientRect().right + 1),
    cardFit: card.getBoundingClientRect().right <= innerWidth + 1,
  };
});

const sepOf = (p, idp) => p.evaluate((idp) => {
  const sc = document.getElementById(idp + 'Strip'), head = document.getElementById(idp + 'ObsHead');
  const rows = [...sc.querySelectorAll('.strip-row')].filter((r) => r.querySelector('.strip-name'));
  const obs = rows[rows.length - 1], fc = rows[rows.length - 2];
  if (!head || !obs || !fc) return { ok: false, why: 'missing' };
  const vis = (r) => [...r.querySelectorAll('.strip-cell')].filter((c) => c.getBoundingClientRect().width > 0).map((c) => Math.round(c.getBoundingClientRect().left));
  const gap = obs.getBoundingClientRect().top - fc.getBoundingClientRect().bottom, a = vis(obs), b = vis(fc);
  return { ok: true, title: head.textContent.trim(), afterHead: head.compareDocumentPosition(obs) & Node.DOCUMENT_POSITION_FOLLOWING ? true : false, gap: Math.round(gap),
    aligned: a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) <= 1), tinted: getComputedStyle(obs).backgroundColor !== 'rgba(0, 0, 0, 0)',
    legend: [...document.querySelectorAll(`#${idp}Legend > span`)].map((x) => x.textContent.trim()),
    clipped: [...sc.querySelectorAll('.strip-name')].filter((x) => x.getBoundingClientRect().width > 0 && x.scrollWidth > x.clientWidth + 1).map((x) => `${x.textContent} ${x.scrollWidth}/${x.clientWidth}`),
    together: (() => { const h = document.getElementById(idp + 'Impact').getBoundingClientRect().top, g = fc.getBoundingClientRect().bottom; return Math.round(g - h); })(), vh: innerHeight };
}, idp);
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
  try {
    /* 1. production gate */
    { const o = await open(CASES.dec24, base, '', { viewport: { width: 1280, height: 900 } });
      await waitFor(o.p, () => !!document.querySelector('#ptStrip .strip-cell'), null, 40000); await sleep(300);
      check(await o.p.evaluate(() => document.getElementById('tlCard').hidden && !document.getElementById('tlStrip')), 'gate: without #timeline (not a preview host) the timeline card stays hidden');
      await o.ctx.close(); }

    /* 2-3. the Dec 24 snow case on a desktop */
    { const o = await open(CASES.dec24, base, '#timeline', { viewport: { width: 1280, height: 900 } });
      check(await ready(o.p), 'dec24: the timeline renders');
      check(await regionDone(o.p, 5), 'dec24: the nearby list finishes loading (five presets)');
      const r = await read(o.p);
      check(/^Heavy snow: about [\d.]+" THU DEC 24 4a – 1p, fastest near 1\.2"\/h around THU DEC 24 8a \(models\)\.$/.test(r.impact), 'dec24: top impact is heavy snow with the total, window, peak rate and time, and its source', r.impact);
      check(/^THU DEC 24 4a/.test(r.kv['Starts']) && /models \+ NWS/.test(r.kv['Starts']), 'dec24: starts 4 AM Thu local, from models and NWS', r.kv['Starts']);
      check(/^THU DEC 24 1p/.test(r.kv['Ends']), 'dec24: ends 1 PM Thu local', r.kv['Ends']);
      check(/^1\.20"\/h at THU DEC 24 8a/.test(r.kv['Heaviest snow']), 'dec24: heaviest snow 1.2"/h at 8 AM', r.kv['Heaviest snow']);
      check(/^33 mph at THU DEC 24 6a/.test(r.kv['Strongest gust']), 'dec24: strongest gust 33 mph, NWS', r.kv['Strongest gust']);
      check(/^0\.40 mi, under 1 mi THU DEC 24 7a – 10a/.test(r.kv['Lowest visibility']), 'dec24: lowest visibility 0.40 mi with its window', r.kv['Lowest visibility']);
      check(/none/.test(r.kv['Type changes · models']) && /none/.test(r.kv['Type changes · NWS']) && /none/.test(r.kv['Sleet / freezing rain']), 'dec24: no type changes and no ice', r.kv);
      check(JSON.stringify(r.names) === JSON.stringify(['Type · models', 'Type · NWS', 'Snow · models', 'Gust · NWS', 'Vis · NWS', 'Observed']), 'dec24: forecast lanes with something to show (no ice all window: that lane is left out), models and NWS apart, then observed', r.names);
      check(await o.p.evaluate(() => !document.getElementById('tlDetails').open && /Not shown \(nothing all window\): Ice · NWS/.test(document.getElementById('tlDetails').textContent) && !/Prototype wording rules/.test(document.getElementById('tlCard').textContent)), 'dec24: key times and notes sit behind one closed Details toggle, which names the lane left out; no wording-rules paragraph');
      check(r.miss['Type · NWS'] === 0 && r.miss['Gust · NWS'] === 0 && r.miss['Vis · NWS'] === 0 && r.miss['Type · models'] === 0, 'dec24: no "no data" cells where every source has data', r.miss);
      check(r.obs.length === 1 && /^WED 2p · observed \(your log\): none$/.test(r.obs[0].title), 'dec24: the logged report sits outlined in its hour', r.obs);
      check(r.firstHour === 'WED 3a', 'dec24: the rows start 12 hours before now (3 AM Wed)', r.firstHour);
      const reg = Object.fromEntries(r.region.map((x) => [x[0].split(' ').slice(0, 2).join(' '), x[1]]));
      check(r.region.length === 6 && /this site · models \+ NWS/.test(r.region[0][0]), 'dec24: this site first (models + NWS), then five nearby presets', r.region.map((x) => x[0]));
      check(/^Heavy snow: about [\d.]+" THU DEC 24 4a – 1p \(NWS\)\.$/.test(reg['TQL Stadium,'] || ''), 'dec24: TQL Stadium leads with heavy snow from NWS totals, with no made-up hourly peak', reg['TQL Stadium,']);
      check(/^Snow .*\(NWS\)\.$/.test(reg['Dayton, OH'] || ''), 'dec24: Dayton leads with snow, NWS only', reg['Dayton, OH']);
      check(/^Sleet THU DEC 24 [0-9]+[ap] – [0-9]+[ap] makes slick, slushy roads\.$/.test(reg['Lexington, KY'] || ''), 'dec24: Lexington leads with sleet', reg['Lexington, KY']);
      check(/^Freezing rain .*NWS ice about 0\.\d\d"/.test(reg['Louisville, KY'] || ''), 'dec24: Louisville leads with freezing rain and its NWS ice', reg['Louisville, KY']);
      check(/NWS points lookup failed|unavailable/i.test(reg['Indianapolis, IN'] || ''), 'dec24: Indianapolis says its NWS forecast is unavailable', reg['Indianapolis, IN']);
      check(!r.hs && r.kvFit, 'desktop: no sideways scroll, key times fit', r.hsWhy);
      { const q = await sepOf(o.p, 'tl'); check(q.ok && q.title === 'What was observed · your log' && q.afterHead && q.gap >= 20 && q.aligned && q.tinted && q.legend.includes('Now') && q.legend.includes('Gust 25+') && !q.legend.includes('Sleet'),
        'dec24: observations sit in their own block under the forecast grid (heading, gap, tint), on the same hour columns; one legend of the states drawn', q); }
      if (shots) await o.p.locator('#tlCard').screenshot({ path: path.join(shots, 'timeline-dec24-desktop.png') });
      /* OPEN on Dayton */
      const before = o.state.nws;
      await o.p.evaluate(() => { const li = [...document.querySelectorAll('#tlRegion .tl-site')].find((x) => /Dayton/.test(x.textContent)); li.querySelector('[data-tl-open]').click(); });
      const moved = await waitFor(o.p, () => /^Dayton/.test(((document.querySelector('#tlDetails .msg') || {}).textContent || '').trim()), null, 40000);
      check(moved && o.state.nws > before, 'dec24: OPEN moves the page to Dayton and the timeline follows', { moved });
      check(!o.state.errors.length, 'dec24: no page errors', o.state.errors.join('; '));
      await o.ctx.close(); }

    /* 4. the snow-to-ice replay */
    /* the 12-hour look-back keeps the hour that holds "12 hours ago", so a clock a few minutes past the hour (as on a
       slow runner) starts at the same column */
    { const o = await open({ ...CASES.dec24, now: CASES.dec24.now + 45 * 60e3 }, base, '#timeline', { viewport: { width: 1280, height: 900 } });
      const r = (await ready(o.p)) ? await read(o.p) : {};
      check(r.firstHour === 'WED 3a', 'dec24 at 3:45 PM: the rows still start in the 3 AM hour', r.firstHour);
      await o.ctx.close(); }

    { const o = await open(CASES.ice, base, '#timeline', { viewport: { width: 1280, height: 900 } });
      check(await ready(o.p), 'ice: the timeline renders');
      const r = await read(o.p);
      check(/^Freezing rain .+ could glaze untreated roads, walks and lines \(NWS ice about 0\.\d\d"\)\.$/.test(r.impact), 'ice: freezing rain leads, with its window and the NWS ice total', r.impact);
      check(/SLEET → FZRA MON DEC 28 6p/.test(r.kv['Type changes · NWS']), 'ice: NWS type change sleet to freezing rain at 6 PM', r.kv['Type changes · NWS']);
      check(/none/.test(r.kv['Type changes · models']), 'ice: the models stay freezing rain for the hours to come (their snow was earlier)', r.kv['Type changes · models']);
      check(r.miss['Vis · NWS'] === r.total && /no data/.test(r.kv['Lowest visibility']), 'ice: no NWS visibility at all: every visibility cell says "no data", and so does the summary', { miss: r.miss['Vis · NWS'], of: r.total, kv: r.kv['Lowest visibility'] });
      check(r.obs.length === 2 && /snow/.test(r.obs[0].title) && /sleet/.test(r.obs[1].title), 'ice: two observed cells (snow, then sleet) in the hours before now', r.obs.map((x) => x.title));
      check(!o.state.errors.length, 'ice: no page errors', o.state.errors.join('; '));
      if (shots) await o.p.locator('#tlCard').screenshot({ path: path.join(shots, 'timeline-ice-desktop.png') });
      await o.ctx.close(); }

    /* 6. replay (#replay): fixed inputs from the repository only */
    const rpRead = (p) => p.evaluate(() => {
      const card = document.getElementById('rpCard'), sc = document.getElementById('rpStrip');
      const rows = [...sc.querySelectorAll('.strip-row')].filter((r) => r.querySelector('.strip-name'));
      const row = (name) => rows.find((r) => r.querySelector('.strip-name').textContent.trim() === name);
      const cells = (r) => (r ? [...r.querySelectorAll('.strip-cell')] : []);
      return { banner: document.getElementById('rpBanner').textContent.replace(/\s+/g, ' ').trim(), impact: document.getElementById('rpImpact').textContent.replace(/^\s*Top impact\s*/, '').trim(),
        details: document.getElementById('rpDetails').textContent.replace(/\s+/g, ' '), detailsOpen: document.getElementById('rpDetails').open,
        a2: document.getElementById('rpA2').textContent.replace(/\s+/g, ' ').trim(), a2on: document.getElementById('rpA2').classList.contains('on'),
        a2d: document.getElementById('rpA2d').textContent.replace(/\s+/g, ' '), src: [...document.querySelectorAll('#rpSrc li')].map((x) => x.textContent.replace(/\s+/g, ' ').trim()).join('\n'), names: rows.map((r) => r.querySelector('.strip-name').textContent.trim()),
        missOf: (() => { const o = {}; rows.forEach((r) => { const c = cells(r); o[r.querySelector('.strip-name').textContent.trim()] = c.filter((x) => x.classList.contains('tl-miss')).length; }); return o; })(),
        obsCells: cells(rows[rows.length - 1]).map((c) => (c.classList.contains('tl-miss') ? 'miss' : c.classList.contains('tl-obs') ? 'obs' : 'none')),
        obsTitles: cells(rows[rows.length - 1]).map((c) => c.title), total: cells(rows[0]).length,
        sh: (document.getElementById('rpSH') || {}).textContent ? document.getElementById('rpSH').textContent.replace(/\s+/g, ' ') : '', hrrrTitles: cells(row('Snow · HRRR')).map((c) => c.title),
        sites: [...document.querySelectorAll('#rpRegion .tl-site')].map((li) => li.querySelector('.tl-site-t').textContent.trim()), selfSite: (document.querySelector('#rpRegion .tl-site.tl-self') || {}).textContent || '',
        pressed: [...card.querySelectorAll('.tl-switch [aria-pressed="true"]')].map((b) => b.textContent.trim()),
        top: Math.round(card.getBoundingClientRect().top + scrollY), headBottom: Math.round(document.getElementById('rpA2').getBoundingClientRect().bottom + scrollY), vh: innerHeight,
        hs: document.documentElement.scrollWidth > innerWidth + 1, hsWhy: `${document.documentElement.scrollWidth}/${innerWidth}`, cardFit: card.getBoundingClientRect().right <= innerWidth + 1,
        hash: location.hash };
    });
    const rpReady = (p, re) => waitFor(p, (re) => { const x = document.getElementById('rpImpact'); return !!x && !!document.querySelector('#rpStrip .strip-cell') && new RegExp(re).test(document.getElementById('rpBanner').textContent); }, re, 40000);
    const fx = (f) => JSON.parse(fs.readFileSync(path.join(root, 'docs/beta/winter-replay', f), 'utf8'));
    const D24 = fx('dec24-snapshot.json'), SI = fx('snow-ice-synthetic.json');
    { const o = await open(CASES.dec24, base, '#replay', { viewport: { width: 1280, height: 900 } });
      check(await rpReady(o.p, '^REPLAY ·'), 'replay: #replay opens the archived Dec 24 snapshot, CVG selected');
      let r = await rpRead(o.p);
      check(r.banner === 'REPLAY · inputs as of 3 PM ET Wed Dec 23 · not the live forecast', 'replay dec24: a one-line banner: replay, inputs as of when, not the live forecast', r.banner);
      check(JSON.stringify(r.pressed) === JSON.stringify(['Dec 24 snapshot', 'CVG airport']), 'replay dec24: case and site switches show the selection', r.pressed);
      check(r.impact === 'Model guidance Snow possible · models range from 0 to 1.8 inches', 'replay dec24: models disagree, so the headline gives their range (never a middle value), tagged model guidance', r.impact);
      check(!r.detailsOpen && /Snow by model \(hours still to come\): HRRR 1\.8 in · RRFS 0 in at 7:1, the production baseline · RRFS ASNOW 0 in/.test(r.details), 'replay dec24: each model\'s amount (HRRR, RRFS 7:1 baseline, RRFS ASNOW) sits behind the closed Details toggle', r.details.slice(0, 200));
      check(!r.a2on && r.a2 === 'No model agreement on snow · not an all-clear', 'replay dec24: no agreement badge, one short line saying it is not an all-clear', r.a2);
      check(/Either model: HRRR/.test(r.a2d) && /Unavailable: HRRR no data FRI DEC 25 7a – 7p \(12 h\)/.test(r.a2d), 'replay dec24: details keep EITHER and the unavailable HRRR hours apart (from the 7–8 AM hour, after its last valid time)', r.a2d);
      check(/10p – 11p snow: HRRR only \(RRFS dry\)/.test(r.src) && /FRI DEC 25 12a – 5a snow: HRRR only \(RRFS dry\)/.test(r.src) && !/9p – FRI DEC 25 8a/.test(r.src) && /last hour FRI DEC 25 6a/.test(r.src), 'replay dec24: source details keep the HRRR-only overnight tail (measurable or 0.1" hours only, heads-up#76 8073766950) and where the HRRR run ends (its last hour, 6–7 AM, ends at its last valid time)', r.src);
      check(/HRRR: measurable with snow signal \d+ h · flurries possible \d+ h · new snow 0\.1" or more \d+ h · dry type flag, not shown 3 h/.test(r.sh) && /the model's precipitation and snow for that hour and the observed report from it sit together/.test(r.sh), 'replay dec24: details count snow hours by kind (candidate), dry flags counted apart, and say the valid-window convention', r.sh);
      const dryT = D24.sites[0].models.hrrr.slice(1).map((x, i) => (x && x.ty === 'snow' && x.p === 0 && !(x.sn > 0) ? r.hrrrTitles[i] : null)).filter((x) => x != null);
      check(dryT.length === 3 && dryT.every((t) => !/type|snow signal/.test(t.replace(/" snow/, ''))) && r.hrrrTitles.some((t) => /model type signal: snow · 0\.0\d" precip/.test(t)) && r.hrrrTitles.some((t) => /flurries possible/.test(t)), 'replay dec24: a dry type flag is left out of the cell title; measurable hours say "model type signal: snow" with the amount, sub-0.01" hours "flurries possible"', dryT.slice(0, 2));
      check(r.names.includes('Snow · HRRR') && !r.names.includes('Snow · RRFS') && !r.names.includes('ASNOW · RRFS') && !r.names.includes('Ice · NWS') && /Not shown \(nothing all window\): Snow · RRFS, ASNOW · RRFS, Ice · NWS, Vis · NWS/.test(r.details), 'replay dec24: lanes with nothing all window (RRFS 7:1, ASNOW, ice, visibility) are left out and named in Details', { n: r.names });
      const nullsH = D24.sites[0].models.hrrr.filter((x) => x == null).length;
      check(r.missOf['Snow · HRRR'] === nullsH, `replay dec24: every hour HRRR has no record is hatched, never dry (${nullsH})`, r.missOf);
      const past = D24.sites[0].obs.hours;
      check(past.every((x, i) => (x ? r.obsCells[i] === 'obs' : r.obsCells[i] === 'miss')) && r.obsCells.slice(past.length).every((x) => x === 'none'), 'replay dec24: each archived CVG METAR hour is outlined, a missing one hatched, later hours "not yet"', r.obsCells.slice(0, 14));
      check(/-RA/.test(r.obsTitles.join('|')), 'replay dec24: observed rain is labelled with its METAR code', r.obsTitles.slice(0, 4));
      check(r.sites.length === 4 && r.sites[0] === 'Snow possible · 0–1.8 in' && r.sites.every((x) => x.length > 10 && !/\(models\)|[A-Z]{3} [A-Z]{3} \d/.test(x)), 'replay dec24: each site card is one short normal-case line (CVG: "Snow possible · 0–1.8 in")', r.sites);
      check(/^CVG airport/.test(r.selfSite) && !/selected/i.test(r.selfSite), 'replay dec24: the selected site is shown by its highlight, not a word', r.selfSite);
      { const q = await sepOf(o.p, 'rp'); check(q.ok && q.title === 'What was observed · CVG' && q.afterHead && q.gap >= 20 && q.aligned && q.tinted && JSON.stringify(q.legend) === JSON.stringify(['Snow', 'Rain', 'Gust 25+', 'Observed', 'Observed dry', 'No data', 'Now']),
        'replay dec24: the CVG METARs sit in their own block under the forecast grid (heading, gap, tint), on the same hour columns; one legend row of the states drawn', q); }
      await o.p.click('[data-rp-site="law"] >> nth=0');
      await waitFor(o.p, () => /site=law/.test(location.hash) && /Lawrenceburg/.test(document.querySelector('#rpCard .tl-switch [aria-pressed="true"]:last-child, #rpCard .section-sub').textContent), null, 10000);
      r = await rpRead(o.p);
      check(/Lawrenceburg/.test(r.pressed.join()) && /site=law/.test(r.hash), 'replay: SELECT moves the replay to Lawrenceburg and the address keeps it', { p: r.pressed, h: r.hash });
      check(r.obsCells.every((x) => x === 'miss'), 'replay dec24 Lawrenceburg: no station nearby, so every observed cell is hatched (never dry)', r.obsCells.slice(0, 6));
      if (shots) await o.p.locator('#rpCard').screenshot({ path: path.join(shots, 'replay-dec24-law-desktop.png') });
      await o.p.click('[data-rp-case="snowice"]'); await o.p.click('[data-rp-site="cvg"] >> nth=0');
      check(await rpReady(o.p, 'SYNTHETIC'), 'replay: the case switch opens the synthetic snow-to-ice night');
      r = await rpRead(o.p);
      check(r.banner === 'SYNTHETIC · invented values to test the layout, not a forecast', 'replay snow-ice: the one-line banner says SYNTHETIC', r.banner);
      check(/^Freezing rain Mon 10p – Tue 7a · ice about 0\.\d\d inModel guidance Snow before it · 0\.7–1\.3 in$/.test(r.impact), 'replay snow-ice: freezing rain leads, its window crossing midnight with both days named; the snow before it as a model range', r.impact);
      check(r.a2on && r.a2 === 'HRRR and RRFS show snow · Mon 8p – Tue 1a', 'replay snow-ice: the agreement badge shows both models with its window', r.a2);
      check(['Snow · HRRR', 'Snow · RRFS', 'ASNOW · RRFS', 'Ice · NWS'].every((x) => r.names.includes(x)) && r.missOf['Snow · HRRR'] === SI.sites[0].models.hrrr.filter((x) => x == null).length, 'replay snow-ice: snow lanes for HRRR, RRFS (7:1) and RRFS ASNOW side by side, and ice; the hours after the HRRR run are hatched', { n: r.names, m: r.missOf });
      const kv = await o.p.evaluate(() => Object.fromEntries([...document.querySelectorAll('#rpCard .tl-kv > div')].map((d) => [d.querySelector('dt').textContent.trim(), d.querySelector('dd').textContent.replace(/\s+/g, ' ').trim()])));
      check(/SNOW → SLEET MON DEC 28 10p · SLEET → FZRA TUE DEC 29 1a/.test(kv['Type changes · NWS']), 'replay snow-ice: NWS snow → sleet at 10 PM, sleet → freezing rain at 1 AM', kv['Type changes · NWS']);
      const miss7 = SI.sites[0].obs.hours.findIndex((x) => x == null);
      check(miss7 >= 0 && r.obsCells[miss7] === 'miss' && /no CVG report this hour/.test(r.obsTitles[miss7]) && r.obsCells[miss7 - 1] === 'obs', 'replay snow-ice: the missing 7 PM report is hatched as missing, next to the observed snow', { at: miss7, c: r.obsCells.slice(8, 14) });
      check(r.missOf['Vis · NWS'] === r.total, 'replay snow-ice: the grid has no visibility, so every visibility cell is hatched', r.missOf);
      check(!o.state.errors.length, 'replay desktop: no page errors', o.state.errors.join('; '));
      if (shots) await o.p.locator('#rpCard').screenshot({ path: path.join(shots, 'replay-snowice-desktop.png') });
      await o.ctx.close(); }
    for (const dev of ['iPhone 13', 'iPhone SE']) for (const [hash, re, nm] of [['#replay', '^REPLAY ·', 'dec24'], ['#replay=snowice&site=cvg', 'SYNTHETIC', 'snowice']]) {
      const o = await open(CASES.dec24, base, hash, { ...devices[dev] });
      const ok = await rpReady(o.p, re); const r = ok ? await rpRead(o.p) : {};
      check(ok && !r.hs && r.cardFit, `${dev} replay ${nm}: no sideways scroll, the card fits`, r.hsWhy);
      check(ok && r.top < 400 && r.headBottom - r.top < 2 * r.vh, `${dev} replay ${nm}: the replay leads the page, headline, spread and badge near the top`, { top: r.top, headBottom: r.headBottom, vh: r.vh });
      { const q = ok ? await sepOf(o.p, 'rp') : {}; check(q.ok && q.afterHead && q.gap >= 20 && q.aligned, `${dev} replay ${nm}: the observed block stays separate and lines up with the forecast hours`, q);
        check(q.ok && q.together < q.vh, `${dev} replay ${nm}: headline and forecast grid fit on one screen (${q.together} px of ${q.vh})`, q);
        check(q.ok && !q.clipped.length, `${dev} replay ${nm}: no lane label is clipped`, q.clipped); }
      check(!o.state.errors.length, `${dev} replay ${nm}: no page errors`, o.state.errors.join('; '));
      if (shots) await o.p.locator('#rpCard').screenshot({ path: path.join(shots, `replay-${nm}-${dev.replace(/\s+/g, '').toLowerCase()}.png`) });
      await o.ctx.close();
    }

    /* 5. phones */
    for (const dev of ['iPhone 13', 'iPhone SE']) for (const cname of ['dec24', 'ice']) {
      const o = await open(CASES[cname], base, '#timeline', { ...devices[dev] });
      const ok = await ready(o.p); if (cname === 'dec24') await regionDone(o.p, 5);
      await o.p.locator('#tlCard').scrollIntoViewIfNeeded(); await sleep(200);
      const r = ok ? await read(o.p) : {};
      check(ok && !r.hs && r.cardFit, `${dev} ${cname}: no sideways scroll, the card fits`, r.hsWhy);
      check(ok && r.paged && r.visCols > 0 && r.visCols < r.total, `${dev} ${cname}: the strip pages by hours (${r.visCols} of ${r.total} shown)`, r);
      check(ok && r.kvFit, `${dev} ${cname}: the key times fit`, r.kv);
      check(ok && r.siteFit && r.region.every((x) => x[1].length > 0), `${dev} ${cname}: every nearby site fits, its line readable`, r.region);
      check(!o.state.errors.length, `${dev} ${cname}: no page errors`, o.state.errors.join('; '));
      if (shots) await o.p.locator('#tlCard').screenshot({ path: path.join(shots, `timeline-${cname}-${dev.replace(/\s+/g, '').toLowerCase()}.png`) });
      await o.ctx.close();
    }
  } catch (e) { check(false, 'check ran to the end', e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : String(e)); }
  await browser.close(); server.close();
  console.log(failed ? `${failed} failed, ${passed} passed` : `all ${passed} winter timeline checks passed`);
  process.exit(failed ? 1 : 0);
})();
