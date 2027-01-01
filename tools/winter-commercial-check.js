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
  b.intervals.snowfall.slice(0, 2).forEach((x) => (x.v = 1.2)); SNOWY.synthetic = 'snowfall added for tools/winter-commercial-check.js';
  /* SYNTHETIC NBM 12 h extremes (not a forecast), as the collector writes them (#306): a maximum of 2 °C for 12-00Z Dec 27
     (7 AM-7 PM EST) and a minimum of -4 °C for 00-12Z Dec 28 (7 PM Dec 27 - 7 AM Dec 28 EST) */
  SNOWY.units.temperature_2m_max = '°C'; SNOWY.units.temperature_2m_min = '°C';
  b.intervals.temperature_2m_max = [{ s: '2026-12-27T12:00Z', e: '2026-12-28T00:00Z', v: 2 }];
  b.intervals.temperature_2m_min = [{ s: '2026-12-28T00:00Z', e: '2026-12-28T12:00Z', v: -4 }]; SNOWY.synthetic += '; NBM 12 h max/min added'; }
/* the ensembles for the day-by-day temperatures and the temperature chart (assets/winter-commercial-daily.js): ws2's GEFS
   sample (a real NOAA run) as a current file, and a SYNTHETIC ECMWF ENS file (not a forecast): the GEFS members relabelled
   as 50 ENS members, each 1 °C warmer, one member with a missing 06Z value. Labelled synthetic; the shipped samples are untouched */
const GEFS = JSON.parse(fs.readFileSync(path.join(root, 'docs/beta/points-sample/gefs-sites.json'), 'utf8')); delete GEFS.sample; GEFS.synthetic = 'GEFS sample served as current for tools/winter-commercial-check.js';
const ENS = (() => { const f = JSON.parse(JSON.stringify(GEFS)); f.model = 'ens'; f.license = 'CC-BY-4.0'; f.synthetic = 'GEFS sample relabelled as ECMWF ENS (+1 °C), tools/winter-commercial-check.js';
  f.points.forEach((pt) => { const src = Object.values(pt.members); pt.members = Object.fromEntries(Array.from({ length: 50 }, (_, k) => { const a = src[k % src.length].hourly.temperature_2m.map((v) => (v == null ? null : v + 1));
    if (k === 7) a[f.times.indexOf('2026-12-27T06:00Z')] = null; return [`member${String(k + 1).padStart(2, '0')}`, { hourly: { temperature_2m: a, precipitation: a.map(() => 0) } }]; })); });
  return f; })();
/* SYNTHETIC HRRR snowfall (not a forecast): a copy of the HRRR sample (an 18 h run, 23Z, which predates the collector's
   ASNOW field) given the field as the collector writes it, in cm, hour-ending: 0.8 cm an hour for the hours ending 07-10Z,
   0 elsewhere. The run ends at 17Z, so the 12-18Z block is past it. Labelled synthetic; the shipped sample is untouched */
const HRRRSNOW = JSON.parse(JSON.stringify(SAMPLE.hrrr));
{ HRRRSNOW.units.snowfall = 'cm'; HRRRSNOW.synthetic = 'HRRR snowfall added for tools/winter-commercial-check.js';
  HRRRSNOW.points.forEach((pt) => { const b = pt.members.deterministic; b.hourly.snowfall = HRRRSNOW.times.map((t) => { const h = Date.parse(t); return pt.id === 'cvg' && h >= Date.parse('2026-12-27T07:00Z') && h <= Date.parse('2026-12-27T10:00Z') ? 0.8 : 0; }); }); }
const FILES = { nbm: SNOWY, hrrr: HRRRSNOW, gefs: GEFS, ens: ENS };
/* SYNTHETIC (not a forecast), ws13's case (#84): snow in the HRRR only. Its own snowfall 0.7 cm an hour, hour-ending, for the
   five hours ending 09-13Z Dec 27 (NOW's next hour + 5 h; 3.5 cm, snow 08-13Z = Sun 3-8 AM EST), with its type snow and its
   snow flag set those hours; every other flag as in the sample. NWS and NBM stay dry */
const HRRRONLY = JSON.parse(JSON.stringify(HRRRSNOW)); HRRRONLY.synthetic = 'HRRR-only snow 08-13Z Dec 27 for tools/winter-commercial-check.js';
/* SYNTHETIC (ws8's review of train A): no HRRR snowfall, its type freezing rain (ptype and flag set, other flags 0) for the hours ending
   14-16Z Dec 27 at cvg; with NBM snow the lead must name the freezing rain too */
const HRRRFZ = JSON.parse(JSON.stringify(HRRRSNOW)); HRRRFZ.synthetic = 'HRRR freezing rain type 13-16Z Dec 27, no snowfall';
HRRRFZ.points.forEach((pt) => { const h = pt.members.deterministic.hourly; h.snowfall = h.snowfall.map(() => 0);
  HRRRFZ.times.forEach((t, i) => { const on = pt.id === 'cvg' && Date.parse(t) >= Date.parse('2026-12-27T14:00Z') && Date.parse(t) <= Date.parse('2026-12-27T16:00Z');
    if (on) { ['rain_flag', 'snow_flag', 'ice_pellets_flag'].forEach((k) => { if (h[k]) h[k][i] = 0; }); if (h.freezing_rain_flag) h.freezing_rain_flag[i] = 1; if (h.ptype) h.ptype[i] = 'freezing_rain'; } }); });
const HRRRDRY = JSON.parse(JSON.stringify(HRRRSNOW)); HRRRDRY.synthetic = 'HRRR snowfall 0 at every hour'; HRRRDRY.points.forEach((pt) => { const b = pt.members.deterministic.hourly; b.snowfall = b.snowfall.map(() => 0); });
HRRRONLY.points.forEach((pt) => { const b = pt.members.deterministic.hourly; HRRRONLY.times.forEach((t, i) => { const h = Date.parse(t), on = pt.id === 'cvg' && h >= Date.parse('2026-12-27T09:00Z') && h <= Date.parse('2026-12-27T13:00Z');
  b.snowfall[i] = on ? 0.7 : 0; if (on) { if (b.ptype) b.ptype[i] = 'snow'; if (b.snow_flag) b.snow_flag[i] = 1; } }); });
/* SYNTHETIC (not a forecast): NBM snowfall only in its 6 h window 00-06Z Dec 29 (1.2 cm; Mon 7 PM - Tue 1 AM EST), past its
   hourly values, so the onset is that NBM window, crossing midnight, never "from" a time */
const NBM6 = JSON.parse(JSON.stringify(SAMPLE.nbm)); NBM6.synthetic = 'NBM snowfall 1.2 cm in its 6 h window 00-06Z Dec 29 only';
NBM6.points.find((x) => x.id === 'cvg').members.deterministic.intervals.snowfall[0].v = 1.2;
/* SYNTHETIC (not a forecast): NBM snowfall 19-20Z Dec 27 a trace (0.02 cm, under the shown 0.05"), then 0.5 cm an hour
   20-22Z, late in its 6 h block (18-00Z, Sun 1 PM - 7 PM EST). "snow from" is the first hour with any amount above 0,
   the trace hour (Sun 2 PM EST), not the block start and not the first hour over the threshold (ws4/ws13) */
const LATESNOW = JSON.parse(JSON.stringify(SAMPLE.nbm)); LATESNOW.synthetic = 'NBM snowfall: a trace 19-20Z, then 20-22Z Dec 27 (late in its block)';
{ const b = LATESNOW.points.find((x) => x.id === 'cvg').members.deterministic;
  LATESNOW.times.forEach((t, i) => { const h = Date.parse(t); if (h > Date.parse('2026-12-27T20:00Z') && h <= Date.parse('2026-12-27T22:00Z')) b.hourly.snowfall[i] = 0.5;
    if (h === Date.parse('2026-12-27T20:00Z')) b.hourly.snowfall[i] = 0.02; }); }
/* SYNTHETIC (not a forecast): NBM snowfall only in 13-16Z Dec 27 (0.5 cm an hour), with 16-18Z missing, so the snow is
   known inside a 6 h block (12-18Z, Sun 7 AM - 1 PM EST) that the block total can't cover (ws4/ws13) */
const GAPSNOW = JSON.parse(JSON.stringify(SAMPLE.nbm)); GAPSNOW.synthetic = 'NBM snowfall 13-16Z Dec 27, 16-18Z missing (a gap inside the snow block)';
{ const b = GAPSNOW.points.find((x) => x.id === 'cvg').members.deterministic;
  GAPSNOW.times.forEach((t, i) => { const h = Date.parse(t); if (h > Date.parse('2026-12-27T13:00Z') && h <= Date.parse('2026-12-27T16:00Z')) b.hourly.snowfall[i] = 0.5;
    if (h > Date.parse('2026-12-27T16:00Z') && h <= Date.parse('2026-12-27T18:00Z')) b.hourly.snowfall[i] = null; }); }
/* SYNTHETIC (not a forecast): HRRRSNOW with its four type flags null at every hour, as a file with the flags missing. The
   collector writes ptype null for that and for dry alike (tools/noaa-points.py kind()), so only the flags tell them apart */
const NOFLAGS = JSON.parse(JSON.stringify(HRRRSNOW)); NOFLAGS.synthetic += '; type flags null (missing)';
NOFLAGS.points.forEach((pt) => { const h = pt.members.deterministic.hourly; ['rain_flag', 'snow_flag', 'freezing_rain_flag', 'ice_pellets_flag'].forEach((k) => { h[k] = h[k].map(() => null); }); });
/* SYNTHETIC gap (not a forecast): SNOWY with NBM's hourly snowfall removed for the hours ending 13-18Z Dec 27, one 6 h block
   inside the run (ws4: the running-total line must break there, never draw through it as 0) */
const SNOWGAP = JSON.parse(JSON.stringify(SNOWY)); SNOWGAP.synthetic += '; NBM snowfall removed for 12-18Z Dec 27 (a gap)';
{ const b = SNOWGAP.points.find((x) => x.id === 'cvg').members.deterministic;
  SNOWGAP.times.forEach((t, i) => { const h = Date.parse(t); if (h > Date.parse('2026-12-27T12:00Z') && h <= Date.parse('2026-12-27T18:00Z')) b.hourly.snowfall[i] = null; }); }
/* Brad (heads-up#84): modelled snowfall is kept apart from surface accumulation and travel impacts. Outside the card's title
   and its one scope sentence, the commercial lead never says stick, accumulate, build up, roads or travel */
const WC0 = require('../assets/winter-commercial.js'), LEAD_TITLE = 'Forecast snow and ice, and when';
const scopeHits = (txt) => (txt.replace(LEAD_TITLE, '').split(WC0.LEAD_SCOPE).join(' ').match(/stick|accumulat|build(s)? up|roads?\b|travel/gi) || []);
/* the old footnote's first half stays (ws0 on ws9's review: Brad's pick did not remove it); its pavement/grass clause goes */
const LEAD_DEPTH = 'Forecast snowfall before melting, not snow depth.';
const scopeOk = (txt) => txt.includes(WC0.LEAD_SCOPE) && txt.includes(LEAD_DEPTH) && !/pavement|grass/i.test(txt) && !scopeHits(txt).length && !/could stick/.test(txt); // variant A: no "stick" in the title either
/* ECMWF ENS as it really is past 144 h: 6-hourly. The synthetic ENS above with its in-between 3-hourly steps dropped after
   144 h, beside the 3-hourly GEFS (ws9's review, heads-up#84 8226045089) */
const ENS6 = (() => { const f = JSON.parse(JSON.stringify(ENS)), c = Date.parse(f.cycle), keep = f.times.map((t) => { const h = (Date.parse(t) - c) / H; return h <= 144 || h % 6 === 0; });
  f.times = f.times.filter((_, i) => keep[i]); f.points.forEach((pt) => Object.values(pt.members).forEach((m) => Object.keys(m.hourly).forEach((k) => (m.hourly[k] = m.hourly[k].filter((_, i) => keep[i])))));
  f.synthetic += '; 6-hourly after 144 h'; return f; })();
/* SYNTHETIC NBM snow odds to f054 (not a forecast) on a copy of SNOWY, in the collector's shape: one record per 6 h window
   ending f006 to f054, under the member's intervals, in %. The 12-18Z window is left out (a gap in the run); nothing past f054 */
const ODDS = { '0p1in': [30, 85, null, 50, 2, 2, 2, 2, 2], '1in': [5, 40, null, 20, 0.3, 0.3, 0.3, 0.3, 0.3], '2in': [0, 10, null, 0, 0, 0, 0, 0, 0],
  '4in': [0, 0.4, null, 0, 0, 0, 0, 0, 0], '6in': [0, 0, null, 0, 0, 0, 0, 0, 0], '8in': [0, 0, null, 0, 0, 0, 0, 0, 0], '10in': [0, 0, null, 0, 0, 0, 0, 0, 0], '12in': [0, 0, null, 0, 0, 0, 0, 0, 0] };
const ODDS54 = JSON.parse(JSON.stringify(SNOWY)); ODDS54.synthetic = 'snowfall and snow odds to f054 added for tools/winter-commercial-check.js';
{ const b = ODDS54.points.find((x) => x.id === 'cvg').members.deterministic, c0 = Date.parse(ODDS54.cycle), hz = (m) => new Date(m).toISOString().slice(0, 16) + 'Z';
  Object.entries(ODDS).forEach(([t, vs]) => { const k = `snowfall_probability_gt_${t}`; ODDS54.units[k] = '%';
    b.intervals[k] = vs.map((v, j) => (v == null ? null : { s: hz(c0 + j * 6 * H), e: hz(c0 + (j + 1) * 6 * H), v })).filter(Boolean); }); }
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
/* EARLY: GRID with its snow in the 00-06Z Dec 27 interval (Sat 7 PM - Sun 1 AM EST), which began before the window opens
   (Sat 10 PM EST): the onset is marked as already under way, never clipped to the window's start (ws3's note, P10) */
const EARLY = JSON.parse(JSON.stringify(GRID)); EARLY.properties.snowfallAmount.values.forEach((x, k) => (x.value = k === 0 ? 25.4 : 0));
/* NIGHT: GRID with its snow and ice moved overnight. Snow 03-06Z Dec 28 (PT3H, Sun 10 PM - Mon 1 AM EST) crosses midnight;
   ice 05-08Z Dec 28 (PT3H) starts at 12 AM EST. Both are windows, never "from" a time (Brad, via ws0) */
const NIGHT = JSON.parse(JSON.stringify(GRID));
{ const P = NIGHT.properties, z = (k) => ({ validTime: `${iso(D0 + k * 6 * H)}/PT6H`, value: 0 }), at = (h, n, v) => ({ validTime: `${iso(D0 + h * H)}/PT${n}H`, value: v });
  P.snowfallAmount.values = [0, 1, 2, 3].map(z).concat([at(24, 3, 0), at(27, 3, 25.4)], Array.from({ length: 23 }, (_, k) => z(k + 5)));
  P.iceAccumulation.values = [0, 1, 2, 3].map(z).concat([at(24, 5, 0), at(29, 3, 2.54), at(32, 4, 0)], Array.from({ length: 22 }, (_, k) => z(k + 6)));
  P.weather.values = []; }
/* ICEHR: GRID with its 12-18Z ice as hourly values: 12-13Z 0, 13-14Z a trace (0.1 mm), 14-15Z 2.54 mm, 15-18Z 0, so the
   NWS "ice from" is the first hour with any amount (13Z, Sun 8 AM EST), not the block start */
const ICEHR = JSON.parse(JSON.stringify(GRID));
ICEHR.properties.iceAccumulation.values = [...ICEHR.properties.iceAccumulation.values.filter((x, k) => k !== 2),
  ...[[12, 1, 0], [13, 1, 0.1], [14, 1, 2.54], [15, 3, 0]].map(([h, n, v]) => ({ validTime: `${iso(D0 + h * H)}/PT${n}H`, value: v }))];
/* DRY24: the dry grid with snow and ice amounts for the first 24 h only (00Z Dec 27 to 00Z Dec 28, Sun 7 PM EST), so the NWS stops early */
const DRY = JSON.parse(JSON.stringify(GRID)); DRY.properties.snowfallAmount.values.forEach((x) => (x.value = 0)); DRY.properties.iceAccumulation.values.forEach((x) => (x.value = 0)); DRY.properties.weather.values = [];
const DRY24 = JSON.parse(JSON.stringify(DRY)); ['snowfallAmount', 'iceAccumulation'].forEach((k) => { DRY24.properties[k].values = DRY24.properties[k].values.slice(0, 4); });
/* SYNTHETIC (ws13, #84): an ice-type-only day, the NWS wording freezing rain 12-15Z with every amount 0; and a trace day, the
   wording snow 06-12Z with 1 mm (0.04") of snow 06-12Z, under the table's rounding */
const FZRAONLY = JSON.parse(JSON.stringify(DRY)); FZRAONLY.properties.weather.values = [{ validTime: `${iso(D0 + 12 * H)}/PT3H`, value: [{ weather: 'freezing_rain', coverage: 'chance', intensity: 'light' }] }];
const TRACEDAY = JSON.parse(JSON.stringify(DRY)); TRACEDAY.properties.snowfallAmount.values[1].value = 1;
TRACEDAY.properties.weather.values = [{ validTime: `${iso(D0 + 6 * H)}/PT6H`, value: [{ weather: 'snow', coverage: 'chance', intensity: 'light' }] }];
/* SYNTHETIC (ws13): NBM's snow-type chance at 9% (the grid's "<10") and at 10% (listed), 06-12Z Dec 27, every other type
   chance 0 and snowfall 0: the lead names a signal only where the grid shows the type */
const nbmChance = (pct) => { const f = JSON.parse(JSON.stringify(SAMPLE.nbm)); f.synthetic = `NBM snow-type chance ${pct}% 06-12Z Dec 27`;
  f.points.forEach((pt) => { const h = pt.members.deterministic.hourly; f.times.forEach((t, i) => { const m = Date.parse(t), on = pt.id === 'cvg' && m > Date.parse('2026-12-27T06:00Z') && m <= Date.parse('2026-12-27T12:00Z');
    ['ptype_probability_snow', 'ptype_probability_ice_pellets', 'ptype_probability_freezing_rain'].forEach((k) => { if (h[k]) h[k][i] = k === 'ptype_probability_snow' && on ? pct : 0; }); if (h.snowfall && h.snowfall[i] != null) h.snowfall[i] = 0; }); });
  return f; };
const NBM9 = nbmChance(9), NBM10 = nbmChance(10);
let nwsAllDown = false; // the NWS points lookup fails too (a full NWS outage)
function nws(u) {
  const p = u.pathname; if (nwsAllDown) return null;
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
async function open(browser, base, where, { profile = 'commercial', phone = false, files = FILES, win = null, nwsGrid = GRID, oldIcu = false, nwsDown = false, saved = null } = {}) {
  grid = nwsGrid; nwsAllDown = nwsDown;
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
  /* an older ICU (CI's Chromium 130, Node 20): weekday + hour reads "Sun, 1 AM", with a narrow no-break space before AM/PM.
     PR #321's offline job failed on exactly this (heads-up#84); the page must write the same labels on either */
  if (oldIcu) await ctx.addInitScript(() => { const Real = Intl.DateTimeFormat;
    class Old extends Real {
      constructor(l, o) { super(l, o); this.wh = !!(o && o.weekday && o.hour); this.h = !!(o && o.hour); }
      format(d) { let t = super.format(d); if (this.wh) t = t.replace(/^([A-Z][a-z]{2}) /, '$1, '); return this.h ? t.replace(/ (AM|PM)\b/g, '\u202f$1') : t; }
      formatToParts(d) { const p = super.formatToParts(d);
        return p.map((x, i) => (x.type !== 'literal' ? x : this.wh && p[i - 1] && p[i - 1].type === 'weekday' ? { type: 'literal', value: ', ' } : this.h && p[i + 1] && p[i + 1].type === 'dayPeriod' ? { type: 'literal', value: '\u202f' } : x)); } }
    Intl.DateTimeFormat = Old; });
  await ctx.addInitScript((w) => { localStorage.setItem('beta_analytics_optout', '1'); localStorage.setItem('fo_analytics_optout', '1'); localStorage.setItem('ops_cvg_default_v1', 'true'); if (w.win) localStorage.setItem('ops_winter_win', JSON.stringify(w.win)); if (w.saved) localStorage.setItem('ops_loc', JSON.stringify(w.saved)); }, { win, saved });
  const p = await ctx.newPage(); p.on('pageerror', (e) => st.errors.push(e.message));
  await p.clock.install({ time: new Date(NOW - 60000) }); await p.clock.pauseAt(new Date(NOW));
  await p.goto(`${base}/winter.html?${profile ? `data=${profile}&` : ''}lat=${where.lat}&lon=${where.lon}&name=${encodeURIComponent(where.name)}`);
  for (let i = 0; i < 120; i++) { if (profile !== 'commercial' || await p.evaluate(() => /Whole window/.test(document.getElementById('amtCard').textContent)).catch(() => false)) break; await p.clock.runFor(250); await new Promise((r) => setTimeout(r, 25)); }
  await p.clock.runFor(1500);
  return { ctx, p, st };
}
const read = (p) => p.evaluate(() => { const t = (id) => (document.getElementById(id) || {}).textContent || '';
  /* every data row, folded or not (a fold hides rows, never drops them); the fold lines themselves are read apart */
  const rows = (sel) => [...document.querySelectorAll(sel + ' tbody tr:not(.wc-fold)')].map((tr) => [...tr.children].map((td) => td.textContent.trim()));
  const folds = (sel) => [...document.querySelectorAll(sel + ' tbody tr.wc-fold')].map((tr) => ({ text: (tr.querySelector('[data-fold-text]') || {}).textContent || '',
    rows: document.querySelectorAll(sel + ` tbody tr[data-fold-of="${tr.dataset.fold}"]`).length, hidden: [...document.querySelectorAll(sel + ` tbody tr[data-fold-of="${tr.dataset.fold}"]`)].every((x) => x.hidden) }));
  const head = (sel) => [...document.querySelectorAll(sel + ' thead th')].map((th) => th.textContent.trim());
  return { odds: t('oddsSub') + t('odds'), oddsHead: head('.wc-odds'), oddsRows: rows('.wc-odds'), lead: t('winterRead'), leadHidden: document.getElementById('winterRead').hidden,
    leadKind: (document.querySelector('[data-lead]') || {}).dataset ? (document.querySelector('[data-lead]') || { dataset: {} }).dataset.lead : null, profiles: t('tSub'), foot: (document.querySelector('.foot-attribution') || {}).textContent || '', button: t('runBtn').trim(),
    foldsHidden: [...document.querySelectorAll('.side-extra details.fold:not([data-dash])')].every((d) => d.hidden),
    /* the header (DashUI pieces): chips, the official card's items or state, and each guidance row as what | value | when or its state */
    head: (() => { const h = document.querySelector('[data-wc-head]'); if (!h) return null; const tx = (e) => (e ? e.textContent.replace(/\s+/g, ' ').trim() : '');
      return { chips: [...h.querySelectorAll('[data-dash="fresh"] .chip')].map((c) => `${tx(c)}:${c.dataset.state}`), official: [...h.querySelectorAll('[data-dash="official"] .dash-oitem')].map(tx),
        ostate: (() => { const st = h.querySelector('[data-dash="official"] .dash-state'); return st ? `${st.dataset.state}:${tx(st)}` : ''; })(),
        rows: [...h.querySelectorAll('[data-dash="guidance"]')].map((g) => [...g.querySelectorAll('.dash-what, .dash-val, .dash-when')].map(tx).join(' | ') + (g.dataset.state === 'ok' ? '' : ` [${g.dataset.state}]`)) }; })(), amt: rows('.wc-amounts'), amtHead: head('.wc-amounts'), amtSub: t('amtCard'), pt: rows('.wc-ptype'), ptHead: head('.wc-ptype'), sources: t('models'), msg: t('runMsg'),
    hiddenPlume: document.getElementById('chartTitle').closest('.card').hidden, hiddenDaily: document.getElementById('dailyTitle').closest('.card').hidden,
    daily: rows('#daily'), foldAmt: folds('.wc-amounts'), foldOdds: folds('.wc-odds'), foldPt: folds('.wc-ptype'), nbmT: [...document.querySelectorAll('#daily td[data-wcd-nbmt]')].map((td) => td.textContent.trim()), dailyHead: head('#daily'), dailyCap: (document.querySelector('#daily caption') || {}).textContent || '', dailyTitle: t('dailyTitle'), dailyText: t('daily'),
    chartTitle: t('chartTitle'), chartSub: t('chartSub'), tabsHidden: document.getElementById('tabs').hidden, legend: t('legend'),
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
      check(st.points.sort().join() === 'ens,gefs,hrrr,nbm', `airport: reads exactly the NBM, HRRR, GEFS and ECMWF ENS point files, each once (${st.points.join() || 'none'})`);
      check(/Not available yet/.test(v.odds) && /NBM's own snow odds/.test(v.odds) && /never turn rain/.test(v.odds) && !/on this plan/.test(v.odds), 'airport: snow odds say "Not available yet", and why');
      /* Brad's #261 preview (heads-up#84 8195963580): a plain data-availability label, never "on this plan" (it reads like a paid tier) */
      check(/^Not in our data yet\./.test(v.profiles) && /surface fields only/.test(v.profiles) && !/plan/i.test(v.profiles + v.odds), `airport: profiles say "Not in our data yet", and why; no "plan" wording (${v.profiles.slice(0, 90)})`);
      { const all = await p.evaluate(() => document.body.innerText); check(!/on this plan/i.test(all), 'airport: no "on this plan" wording anywhere on the page'); }
      /* the lead card: what could stick, when, and from which source; coverage of each source */
      check(!v.leadHidden && v.leadKind === 'wet' && /Snow or ice is forecast in this window/.test(v.lead), `lead: shown, and says snow or ice is forecast (${v.lead.slice(0, 120)})`);
      check(/snow forecast Sun 1 AM – 7 AM EST \(NWS\)/.test(v.lead) && /ice forecast Sun 7 AM – 1 PM EST \(NWS\)/.test(v.lead) && !/(snow|ice) from [^;(]*\(NWS\)/.test(v.lead),
        `lead: the NWS 6 h snow and ice onsets read as their windows (snow forecast Sun 1 AM – 7 AM, ice forecast Sun 7 AM – 1 PM), each named as NWS, never "from" a time (${(v.lead.match(/: (snow|ice)[^.]*/) || [''])[0]})`);
      check(v.head && v.head.official.join(' / ') === 'Snow 1.0" Sat 10 PM – Tue 10 PM EST / Ice 0.10" Sat 10 PM – Tue 10 PM EST' && v.head.rows[0] === 'NOAA NBM snowfall (model guidance) | 2.1" | Sat 10 PM – Tue 10 PM EST',
        `header: the official NWS totals in their own card, the NBM guidance total in its own row, each with its period (${v.head && v.head.official.join(' / ')} // ${v.head && v.head.rows.join(' // ')})`);
      check(v.head && v.head.chips.join(' ') === 'NWS forecast:fresh NBM 00Z:fresh HRRR 23Z:fresh' && v.head.rows.some((x) => /^HRRR snowfall \(model guidance\) \| 1\.3" \| Sat 10 PM – Sun 7 AM EST; its run ends Sun 12 PM EST$/.test(x)) && !/HIGH|ELEVATED|tier/i.test(v.lead),
        `header: one chip per source with its run; the HRRR's own total through its last whole block, with its run's end; no tier (${v.head && v.head.chips.join(' ')} // ${v.head && v.head.rows.join(' // ')})`);
      check(v.lead.indexOf(LEAD_DEPTH) > v.lead.indexOf('Covered:') && v.lead.indexOf('Covered:') > 0, `lead: "${LEAD_DEPTH}" stays as the card's last note, after what each source covers`);
      check(v.lead.includes(WC0.LEAD_SCOPE) && v.lead.indexOf(WC0.LEAD_SCOPE) < v.lead.indexOf('Official NWS forecast') && !/7:1/.test(v.lead), 'lead: right under the headline, forecast amounts are not what builds up on the ground or roads; no 7:1');
      check(scopeOk(v.lead), `lead: no accumulation, sticking, road or travel claim outside the one scope sentence (${scopeHits(v.lead).join(', ')})`);
      check(v.lead.startsWith(LEAD_TITLE), `lead: the title names forecast snow and ice, never what sticks (${v.lead.slice(0, 40)})`);
      check(v.head && v.head.rows.includes('NBM snow odds | none in this run [missing]') && /HRRR type and snowfall through/.test(v.lead) && /NWS amounts through/.test(v.lead), `lead: without odds in the file it says so; coverage names where each source stops (${(v.lead.match(/Covered:[^]*?guessed/) || [''])[0]})`);
      check(v.foldsHidden, 'airport: the ensemble and Open-Meteo notes are hidden');
      /* day by day: temperatures from the GEFS and ECMWF ENS members at today's Winter weights; no snow columns (no ensemble
         snowfall, never made from precipitation); each value checked against the module run here on the same files */
      { const WD = require('../assets/winter-commercial-daily.js'), Core = require('../assets/ops-core.js');
        const R = WD.read({ files: [GEFS, ENS], where: AIRPORT, weights: Object.fromEntries(Core.config.winter.models.map((m) => [m.id, m.w])), now: NOW }), s0 = Math.floor(NOW / H) * H;
        const want = WD.days(R, s0, s0 + 72 * H, 'America/New_York').map((d) => (d.few ? ['too few samples for a low or high', '—', '—'] : [d.lo == null ? '—' : Math.round(d.lo) + '°', d.hi == null ? '—' : Math.round(d.hi) + '°', `${d.used}/${d.total}`]));
        check(!v.hiddenDaily && v.dailyHead.join('|') === 'Day|Samples|Median low|Median high|Members|NBM 12 h low / high|NBM snow, one model (in)|NBM chance of 1"+ in a 6 h window',
          `airport: the day-by-day card: ensemble temperatures, then NBM snow labelled one model and 6 h window (${v.dailyHead.join(' | ')})`);
        /* NBM's own 12 h low / high (synthetic windows above): the 7 AM-7 PM maximum on Dec 27, the 7 PM-7 AM minimum on the morning
           it ends (Dec 28); no other day gets either, and the caption names the windows in local time */
        check(JSON.stringify(v.nbmT) === JSON.stringify(['— / —', '— / 36°', '25° / —', '— / —']),
          `airport: NBM's 12 h high on its own day and its low on the morning it ends, nothing else filled (${v.nbmT.join(', ')})`);
        check(v.dailyCap.includes('NBM overnight low (7 PM–7 AM) and daytime high (7 AM–7 PM). Model guidance, not the official forecast.'),
          `airport: the caption is Brad's NBM low / high wording, with NBM's windows (${(v.dailyCap.match(/NBM overnight[^.]*\.[^.]*\./) || [''])[0]})`);
        /* NBM snow by day against a sum taken straight from the raw file: whole intervals inside the day, and a range when
           midnight splits a 6-hour window; no chance column value without NBM odds in the file */
        const fmt = (x) => (x < 0.05 ? (x > 0 ? 'T' : '0') : x.toFixed(1));
        const wantSnow = WD.dayBounds(s0, s0 + 72 * H, 'America/New_York').map((b) => { const t = rawNbmSnow('cvg', b.s, b.e); return Math.abs(t.upper - t.total) < 0.05 ? fmt(t.total) : `${fmt(t.total)}–${fmt(t.upper)}`; });
        check(JSON.stringify(v.daily.map((x) => x[x.length - 2])) === JSON.stringify(wantSnow) && v.daily.some((x) => /–/.test(x[x.length - 2])) && v.daily.some((x) => +x[x.length - 2] >= 0.5),
          `airport: NBM snow by day equals the raw file's sum, a split window as a range (${v.daily.map((x) => x[x.length - 2]).join(', ')} vs ${wantSnow.join(', ')})`);
        check(v.daily.every((x) => x[x.length - 1] === '—') && /NOAA NBM alone \(one model/.test(v.dailyCap) && /in a 6 h window touching that day/.test(v.dailyCap) && /Never made from rain amounts/.test(v.dailyCap),
          `airport: no NBM odds in this file, so the chance column is blank, and the note says one model and 6 h window (${v.daily.map((x) => x[x.length - 1]).join(', ')})`);
        check(JSON.stringify(v.daily.map((x) => x.slice(2, x.length - 3))) === JSON.stringify(want) && want.length >= 3, `airport: each day's median low, high and members match the files (${JSON.stringify(v.daily.map((x) => x.slice(2)))} vs ${JSON.stringify(want)})`);
        check(v.daily.some((x) => /\/81$/.test(x[4])) && /all day, every 3 h/.test(v.dailyText), `airport: 31 GEFS + 50 ENS members, 3-hourly samples (${v.daily.map((x) => x[1] + ' ' + x[4]).join('; ')})`);
        { const vis = await p.evaluate(() => [...document.querySelectorAll('#daily tr')].map((tr) => { let c = 0; const on = [];
            [...tr.children].forEach((td) => { for (let k = 0; k < td.colSpan; k++) if (!td.hidden) on.push(c + k); c += td.colSpan; }); return on.join(' '); }));
          check(vis.length > 2 && vis.every((x) => x === vis[0]), `airport: every day-by-day row shows the header's columns under the column pager (${[...new Set(vis)].join(' | ')})`); }
        { const d0 = v.daily[0] || [];
          check(/^only 1 sample \(SAT 10p\)$/.test(d0[1] || '') && d0[2] === 'too few samples for a low or high', `airport: tonight's one sample before midnight is not shown as a low and a high (${d0.join(' | ')})`); }
        check(v.daily.some((x) => x[4] === '80/81'), `airport: the ENS member with a missing 06Z value is left out of that day, never filled (${v.daily.map((x) => x[4]).join(', ')})`);
        check(/its own model's steps/.test(v.dailyCap) && /miss the true one by a degree or two/.test(v.dailyCap) && /left out, not filled/.test(v.dailyCap) && /GEFS \(31\) and ECMWF ENS \(50\)/.test(v.dailyCap),
          `airport: the card says how the values were sampled and which members (${v.dailyCap.slice(0, 140)}…)`);
        check(!v.hiddenPlume && v.chartTitle === 'Temperature' && v.tabsHidden && /left out of it/.test(v.chartSub) && /81|GEFS \(31\)/.test(v.legend),
          `airport: the chart is the members' temperature, no plume or snow-per-hour tab (${v.chartTitle}; tabs hidden ${v.tabsHidden})`); }
      check(/NWS forecast and NOAA NBM, HRRR and GEFS point files/.test(v.foot) && !/Open-Meteo/.test(v.foot), `airport: the footer credits the NWS and NOAA, not Open-Meteo ("${v.foot.slice(0, 90)}")`);
      /* the ECMWF ENS file is used here (day-by-day temperatures), so ECMWF's credit and its terms show in the footer (OpsData) */
      { const ec = await p.evaluate(() => { const s = document.querySelector('.foot-attribution .foot-ecmwf'), d = document.querySelector('.foot details.foot-terms');
          return { line: s && !s.hidden ? s.textContent : '', terms: d && !d.hidden ? d.textContent : '' }; });
        check(ec.line === ' · Based on data and products of ECMWF (CC BY 4.0, modified)' && /does not accept any liability whatsoever/.test(ec.terms),
          `airport: with the ECMWF ENS file in use, the footer shows ECMWF's credit and terms ("${ec.line}" | ${ec.terms.slice(0, 60)})`); }
      check(/^Load forecast$/i.test(v.button), `airport: the button says Load forecast, not Fetch ensembles ("${v.button}")`);
      check(v.amtHead.join('|') === 'Hours (EST)|NBM snow (in)|HRRR snow, 48 h (in)|NWS snow (in)|NWS ice (in)', `airport: amounts show NBM and the HRRR beside the NWS, each its own column, never blended (${v.amtHead.join(' | ')})`);
      /* the HRRR's own snowfall per block, against the raw synthetic file: 4 h x 0.8 cm in 06-12Z; n/a once the 18 h run ends (17Z) */
      { const at = (re) => v.amt.find((x) => re.test(x[0])), b0612 = at(/^Sun 1 AM – 7 AM$/), b1218 = at(/^Sun 7 AM – 1 PM$/), want = (4 * 0.8 / 2.54).toFixed(1);
        check(b0612 && b0612[2] === want && v.amt[0][2] === '0', `airport: HRRR snow is its own file's sum, ${want}" in 06-12Z and 0 before (${b0612 ? b0612[2] : 'no row'}, ${v.amt[0][2]})`);
        check(b1218 && b1218[2] === 'n/a' && v.amt[v.amt.length - 1][2] === 'n/a', `airport: past the end of the HRRR run its snow reads n/a, never 0, and so does the whole window (${b1218 ? b1218[2] : 'no row'}, ${v.amt[v.amt.length - 1][2]})`);
        check(/NBM's and the HRRR's own snowfall/.test(v.amtSub) && /HRRR runs about 48 hours: n\/a past that/.test(v.amtSub), `airport: the card names both models' own snowfall and the HRRR's reach ("${v.amtSub.slice(0, 120)}")`); }
      const tot = v.amt[v.amt.length - 1], raw = rawNbmSnow('cvg', Math.floor(NOW / H) * H, Math.floor(NOW / H) * H + 72 * H);
      const shown = parseFloat(tot[1]);
      check(raw.total > 1 && tot[0] === 'Whole window' && shown >= raw.total - 0.051 && shown <= raw.upper + 0.051, `airport: NBM 72 h snow ${tot[1]}" matches the raw file sum ${raw.total.toFixed(2)}" (up to ${raw.upper.toFixed(2)}" with windows crossing the edge)`);
      check(tot[3] === '1.0' && tot[4] === '0.10', `airport: NWS window totals 1.0" snow and 0.10" ice (${tot[3]}, ${tot[4]})`);
      const b0612 = v.amt.find((r) => /^Sun 1 AM – 7 AM$/.test(r[0]));
      check(b0612 && b0612[3] === '1.0', `airport: the 06-12Z block (1-7 AM EST) carries the NWS 1.0" (${b0612 ? b0612.join(' | ') : 'no such row'})`);
      check(v.amt.length === 1 + Math.ceil((72 * H - (6 * H - (Math.floor(NOW / H) * H) % (6 * H))) / (6 * H)) + 1, `airport: 6-hour blocks on the synoptic hours, first one from now (${v.amt.length - 1} rows + total)`);
      check(v.ptHead.join('|') === 'Hours (EST)|NWS|HRRR type|NBM chance' && v.pt.length === 16, `airport: type table has NWS, HRRR and NBM columns, 16 three-hour blocks (${v.ptHead.join(' | ')}; ${v.pt.length})`);
      check(v.pt.some((r) => /^Sun 1 AM/.test(r[0]) && r[1] === 'Snow') && v.pt.some((r) => /^Sun 7 AM/.test(r[0]) && r[1] === 'Freezing rain'), 'airport: NWS wording reads Snow 1-4 AM and Freezing rain 7-10 AM EST');
      check(v.pt.every((r) => r[2] && r[3]), 'airport: every block has an HRRR and an NBM entry (a type, "—", "past the run" or "none 10%+")');
      check(v.pt.filter((r) => r[2] === 'past the run').length > 0, 'airport: blocks past the 18 h HRRR sample run say so, not a blank');
      check(/NBM run 2026-12-27 00Z/.test(v.sources) && /HRRR run 2026-12-26 23Z/.test(v.sources) && /No Open-Meteo request/.test(v.sources), 'airport: sources name each run and say no Open-Meteo request is made');
      check(!st.errors.length, `airport: no page errors (${st.errors.join('; ') || 'none'})`);
      await ctx.close(); }
    /* 1e. ws13's QA: HRRR type flags missing are no data (hatched, "—" in the table, never folded as no type), never DRY */
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { files: { ...FILES, hrrr: NOFLAGS } }), v = await read(p);
      const g = await p.evaluate(() => { const r = document.querySelector('[data-wc-tgrid] .dash-srow[data-source="HRRR"]'); return r ? [...r.querySelectorAll('.strip-cell')].map((c) => (/dash-nd/.test(c.className) ? `nd${c.textContent}` : /dash-end/.test(c.className) ? `end${c.textContent}` : c.textContent)) : null; });
      const lg = await p.evaluate(() => [...document.querySelectorAll('[data-wc-tgrid] .wc-tlegend > span')].map((x) => x.textContent));
      const hcol = v.pt.map((x) => x[2]).slice(0, 5), folds = await p.evaluate(() => [...document.querySelectorAll('.wc-ptype tr.wc-fold')].map((t) => t.textContent));
      check(g && g.slice(0, 5).every((x) => x === 'nd—') && g.slice(5).every((x) => x === 'end') && !g.includes('DRY'), `no HRRR flags: its cells are hatched with "—" inside its run and ended (empty) after it, never DRY (${g && g.join(',')})`);
      check(lg.includes('—not available') && !lg.some((x) => /no data/.test(x)), `no HRRR flags: the type grid's legend calls the hatched "—" cell "not available", never "no data" (${lg.join(' | ')})`);
      check(hcol.every((x) => x === '—') && !folds.some((f) => /no precipitation type from[^.]*HRRR/.test(f)), `no HRRR flags: the table shows "—" and never folds the HRRR as giving no type (${hcol.join(',')})`);
      check(!st.errors.length, 'no HRRR flags: no page errors'); await ctx.close(); }
    /* 1d. a gap inside NBM's run: the table says n/a for that block and for the whole window; the running-total line stops at
       the gap with a hollow marker and the legend names the missing block, never carrying on as if it were 0 */
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { files: { ...FILES, nbm: SNOWGAP } }), v = await read(p);
      const g = await p.evaluate(() => { const c = Chart.getChart(document.getElementById('amtChart')), d = c.data.datasets.find((x) => x.label === 'NOAA NBM snowfall (model guidance)');
        return { data: d.data, hollow: d.pointBackgroundColor !== d.borderColor, legend: document.querySelector('#amtLegend [data-run-line="nbm"]').textContent }; });
      const gapRow = v.amt.find((x) => /^Sun 7 AM – 1 PM/.test(x[0])) || [], tot = v.amt.find((x) => /^Whole window/.test(x[0])) || [], k = g.data.findIndex((x) => x == null);
      check(gapRow[1] === 'n/a' && tot[1] === 'n/a', `gap: the table gives n/a for the missing NBM block and for the whole window (${gapRow.join(' | ')} / ${tot.join(' | ')})`);
      check(k === 3 && g.data.slice(k).every((x) => x == null) && Math.abs(g.data[2] - 1.2) < 0.051 && g.hollow,
        `gap: the NBM line stops at the block before the gap with a hollow marker (${g.data.slice(0, 5).join(', ')}), never drawn through it as 0; no running total past it, as the whole window is n/a`);
      check(g.legend === 'NOAA NBM snowfall (model guidance) · no value for Sun 7 AM – 1 PM EST, so no running total past Sun 7 AM EST ○', `gap: the legend names the missing block (${g.legend})`);
      check(!st.errors.length, 'gap: no page errors'); await ctx.close(); }
    /* 1f. snow known inside a block with a gap: the lead's "snow from" uses the known hours and names the gap, never skipping
       the block (and never reading dry) */
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { files: { nbm: GAPSNOW, hrrr: SAMPLE.hrrr } }), v = await read(p);
      check(/^wet/.test(v.leadKind) && /snow from Sun 8 AM EST \(NBM guidance; no value for Sun 11 AM – 1 PM EST\)/.test(v.lead) && !/No snow or ice amounts/.test(v.lead),
        `gap in the snow block: the lead's "snow from" is the first known snow hour, and it names the gap (${v.leadKind}: ${v.lead.slice(0, 220)})`);
      check(!st.errors.length, 'gap in the snow block: no page errors'); await ctx.close(); }
    /* 1g. snow late in a covered block: "snow from" is the first hour with snow in the hourly values, not the block's start */
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { files: { nbm: LATESNOW, hrrr: SAMPLE.hrrr } }), v = await read(p);
      check(/^wet/.test(v.leadKind) && /snow from Sun 2 PM EST \(NBM guidance\)/.test(v.lead),
        `snow late in its block: "snow from" is the first hour with any amount (the trace at Sun 2 PM EST), not the block start or the first hour over 0.05" (${v.lead.slice(0, 240)})`);
      check(!st.errors.length, 'snow late in its block: no page errors'); await ctx.close(); }
    /* a window that began before now: named in full and marked "already under way", never clipped (P10) */
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { nwsGrid: EARLY, files: { nbm: SAMPLE.nbm, hrrr: SAMPLE.hrrr } }), v = await read(p);
      check(/snow forecast Sat 7 PM – Sun 1 AM EST \(NWS; already under way\)/.test(v.lead), `under way: a window that began before now is named in full and marked "already under way" (${(v.lead.match(/: [^.]*/) || [''])[0]})`);
      check(/ice forecast Sun 7 AM – 1 PM EST \(NWS\)/.test(v.lead), `under way: a window still ahead carries no mark (${(v.lead.match(/ice[^;.]*/) || [''])[0]})`);
      check(!st.errors.length, 'under way: no page errors'); await ctx.close(); }
    /* block and window onsets (NWS intervals over 1 h, NBM 6 h windows) read as windows, also across midnight */
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { nwsGrid: NIGHT, files: { nbm: NBM6, hrrr: SAMPLE.hrrr } }), v = await read(p);
      check(/snow forecast Sun 10 PM – Mon 1 AM EST \(NWS\)/.test(v.lead), `overnight: the NWS snow window crossing midnight reads "Sun 10 PM – Mon 1 AM" (${(v.lead.match(/: [^.]*/) || [''])[0]})`);
      check(/ice forecast Mon 12 AM – 3 AM EST \(NWS\)/.test(v.lead), `overnight: the NWS ice window starting at midnight reads "Mon 12 AM – 3 AM" (${(v.lead.match(/ice[^;.]*/) || [''])[0]})`);
      check(/snow possible Mon 7 PM – Tue 1 AM EST \(NBM guidance\)/.test(v.lead), `NBM 6 h window: the onset is the window, "Mon 7 PM – Tue 1 AM", across midnight (${(v.lead.match(/[^;:]*NBM guidance\)/) || [''])[0]})`);
      check(!/(snow|ice) from /.test(v.lead), 'overnight and NBM window: no "from <time>" for a block or window source');
      check(!/(snow|ice) possible [^;(]*\(NWS\)/.test(v.lead) && !/(snow|ice) forecast [^;(]*\(NBM guidance/.test(v.lead) && /snow forecast [^;(]*\(NWS\)/.test(v.lead) && /snow possible [^;(]*\(NBM guidance\)/.test(v.lead),
        'overnight and NBM window: the official NWS windows say "forecast", never "possible"; the NBM window says "possible", never "forecast"');
      check(!st.errors.length && !Object.keys(st.restricted).length, 'overnight: no page errors, no Open-Meteo'); await ctx.close(); }
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { nwsGrid: ICEHR }), v = await read(p);
      check(/ice from Sun 8 AM EST \(NWS\)/.test(v.lead), `NWS hourly ice: "ice from" is the first hour with any amount (Sun 8 AM EST), not the block start (${(v.lead.match(/ice from[^;.]*/) || [''])[0]})`);
      check(!st.errors.length, 'NWS hourly ice: no page errors'); await ctx.close(); }
    /* 1h. the NWS grid answer failed, NBM and HRRR present: missing NWS data is never an absence. Blocks still fold on the
       HRRR and NBM, but no fold names the NWS; the table says the NWS forecast is not available (ws13's review of #323, ws0) */
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { nwsGrid: null }); await p.waitForSelector('.wc-ptype tbody tr', { state: 'attached' });
      const o = await p.evaluate(() => ({ folds: [...document.querySelectorAll('.wc-ptype tr.wc-fold')].map((t) => t.textContent),
        nws: [...document.querySelectorAll('.wc-ptype tbody tr:not(.wc-fold)')].map((t) => (t.cells[1] || {}).textContent) }));
      check(o.folds.length > 0 && !o.folds.some((f) => /NWS/.test(f)) && o.folds.every((f) => /no precipitation type from (HRRR|NBM)/.test(f)), `NWS failed: blocks fold on the HRRR and NBM, and no fold names the NWS (${o.folds.length} folds: ${(o.folds[0] || '').slice(0, 110)})`);
      check(o.nws.length > 0 && o.nws.every((x) => x === 'NWS forecast not available'), `NWS failed: every block's NWS cell says "NWS forecast not available" (${[...new Set(o.nws)].join(' | ')})`);
      check(!st.errors.length && !Object.keys(st.restricted).length, 'NWS failed: no page errors, no Open-Meteo'); await ctx.close(); }
    /* 1h'. the NWS answered with no precipitation wording (dry): b.nws is null, and the fold still names the NWS */
    { const { ctx, p } = await open(browser, base, AIRPORT, { nwsGrid: DRY }); await p.waitForSelector('.wc-ptype tbody tr', { state: 'attached' });
      const f = await p.evaluate(() => [...document.querySelectorAll('.wc-ptype tr.wc-fold')].map((t) => t.textContent));
      check(f.length > 0 && f.some((x) => /no precipitation type from NWS/.test(x)), `NWS dry: the fold still names the NWS as giving no type (${(f[0] || '').slice(0, 110)})`); await ctx.close(); }
    /* 1i. the NWS fully down (its points lookup too): the zone is never guessed. At our public site (within 3 km) its own zone is
       used; with no known zone the times stay in UTC and say so (P12, the standing rule in #84 8225489823) */
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { nwsDown: true }), v = await read(p);
      check(/\(Sat 10 PM – Tue 10 PM EST\)/.test(v.lead) && !/UTC/.test(v.lead), `NWS down at the CVG site: the lead's times are in the site's own zone, EST, never UTC (${v.lead.slice(0, 160)})`);
      check(!st.errors.length && !Object.keys(st.restricted).length, 'NWS down at the CVG site: no page errors, no Open-Meteo'); await ctx.close(); }
    /* ws9: the run-total legend's times carry the same label, never the browser's zone (O.tzShort(null)). SYNTHETIC: the CVG
       site renamed (zz1), so the files still draw lines there but no site zone is known; the NWS is down */
    { const anon = (f) => { const g = JSON.parse(JSON.stringify(f)); g.points.forEach((x) => { if (x.id === 'cvg') x.id = 'zz1'; }); return g; };
      const { ctx, p, st } = await open(browser, base, AIRPORT, { nwsDown: true, files: { nbm: anon(SNOWY), hrrr: anon(HRRRSNOW) } });
      const leg = await p.evaluate(() => (document.getElementById('amtLegend') || {}).textContent || '');
      check(/\d{1,2} [AP]M UTC: the location's time zone is unknown/.test(leg) && !/\b(EST|EDT|CST|CDT|MST|MDT|PST|PDT|GMT[+-]\d)/.test(leg),
        `NWS down, no zone known: the run-total legend's times say "UTC: the location's time zone is unknown" and name no other zone (${leg.slice(0, 200)})`);
      check(!st.errors.length, 'NWS down, no zone known: no page errors'); await ctx.close(); }
    { const { ctx, p, st } = await open(browser, base, DOWNTOWN, { nwsDown: true }), v = await read(p);
      check(/UTC: the location's time zone is unknown/.test(v.lead) && !/EST|EDT|CST|MST|PST/.test(v.lead), `NWS down, no site near: the times stay in UTC and say the zone is unknown, never a guessed zone (${v.lead.slice(0, 200)})`);
      check(!st.errors.length && !Object.keys(st.restricted).length, 'NWS down, no site near: no page errors, no Open-Meteo'); await ctx.close(); }
    /* the venue picked there: its own zone (venue-search.js, by state; Central here so it can't be the site's or a default) */
    { const { ctx, p, st } = await open(browser, base, DOWNTOWN, { nwsDown: true, saved: { ...DOWNTOWN, tz: 'America/Chicago' } }), v = await read(p);
      check(/\(Sat 9 PM – Tue 9 PM CST\)/.test(v.lead) && !/UTC/.test(v.lead), `NWS down at a picked venue: the venue's own zone (${v.lead.slice(0, 160)})`);
      check(!st.errors.length && !Object.keys(st.restricted).length, 'NWS down at a picked venue: no page errors'); await ctx.close(); }
    /* a fixed offset saved as a zone is not a zone (as Model Blend): UTC, labelled unknown */
    { const { ctx, p } = await open(browser, base, DOWNTOWN, { nwsDown: true, saved: { ...DOWNTOWN, tz: 'EST' } }), v = await read(p);
      check(/UTC: the location's time zone is unknown/.test(v.lead), `NWS down, "EST" saved as the zone: not used, UTC labelled unknown (${v.lead.slice(0, 160)})`); await ctx.close(); }
    { const { ctx, p } = await open(browser, base, DOWNTOWN, { nwsDown: true, saved: { ...AIRPORT, tz: 'America/Chicago' } }), v = await read(p);
      check(/UTC: the location's time zone is unknown/.test(v.lead) && !/CST/.test(v.lead), `NWS down, a venue zone saved for another point: not used (${v.lead.slice(0, 160)})`); await ctx.close(); }
    { const WC = require('../assets/winter-commercial.js');
      check(WC.zoneFor([FILES.nbm], { lat: 39.8561, lon: -104.6737 }, null) === 'America/Denver' && WC.zoneFor([FILES.nbm], DOWNTOWN, null) === null && WC.zoneFor([], AIRPORT, null) === null
        && WC.zoneFor([FILES.nbm], AIRPORT, 'America/Chicago') === 'America/Chicago', 'zoneFor: the den site is Mountain; no site near or no file: null; a picked venue wins'); }
    /* 1b. NBM odds to f054 in the file: the lead quotes the highest single 6 h period for more than 0.1" and 1", with the
       period, never a sum, and says the odds stop at f054 (Tue 1 AM EST); no signal tier is made from them */
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { files: { nbm: ODDS54, hrrr: SAMPLE.hrrr } }), v = await read(p);
      check(v.leadKind === 'wet' && v.head && v.head.rows.includes('NBM chance of more than 0.1" | 85% | highest single 6-hour period: Sun 1 AM – 7 AM EST') && v.head.rows.includes('NBM chance of more than 1" | 40% | highest single 6-hour period: Sun 1 AM – 7 AM EST'),
        `header with odds: the highest single 6-hour NBM chances, each tied to its window (${v.head && v.head.rows.join(' // ')})`);
      check(/NBM snow odds through Tue 1 AM EST/.test(v.lead), `lead with odds: coverage says the NBM odds stop at f054 (${(v.lead.match(/Covered:[^]*?guessed/) || [''])[0]})`);
      check(!/HIGH|ELEVATED|MARGINAL/.test(v.odds + v.lead) && !st.errors.length, 'lead with odds: no signal tier is made from NBM odds; no page errors');
      await ctx.close(); }
    /* 1c. folds (P1 restore; wording drafts with ws4/Brad, strings in WinterCommercial.FOLD): runs that say one true thing read
       as one line with its cutoff and open on click. Only measured zeros fold, n/a never reads 0, a gap inside a source's
       reach never folds, nothing is said past a cutoff */
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { files: { ...FILES, nbm: ODDS54 } }), v = await read(p);
      check(v.foldOdds.length === 1 && v.foldOdds[0].text === 'No NBM snow odds after Tue 1 AM EST (the last window this run publishes).' && v.foldOdds[0].rows === 4 && v.foldOdds[0].hidden,
        `folds: NBM odds past the last published window are one line with its cutoff, 4 windows hidden (${JSON.stringify(v.foldOdds)})`);
      const gap = await p.evaluate(() => { const tr = [...document.querySelectorAll('.wc-odds tbody tr')].find((x) => /^Sun 7 AM – 1 PM/.test(x.textContent.trim())); return tr ? { hidden: tr.hidden, folded: tr.hasAttribute('data-fold-of'), text: tr.textContent } : null; });
      check(gap && !gap.hidden && !gap.folded && /not published/.test(gap.text), 'folds: a window NBM skipped inside its reach stays its own "not published" row');
      check(v.foldAmt.length === 2 && v.foldAmt[0].text === 'Sun 1 PM – Mon 7 PM EST: 0 from NBM and NWS snow and ice. HRRR: no data after Sun 12 PM EST (its run ends there).' && v.foldAmt[0].rows === 5
        && v.foldAmt[1].text === 'Tue 7 AM – 10 PM EST: 0 from NBM and NWS snow and ice. HRRR: no data after Sun 12 PM EST (its run ends there).' && v.foldAmt[1].rows === 3,
        `folds: amounts runs of measured zeros, with the HRRR named as ended, never 0 (${v.foldAmt.map((f) => f.text + ' [' + f.rows + ']').join(' | ')})`);
      { const hid = await p.evaluate(() => [...document.querySelectorAll('.wc-amounts tbody tr[data-fold-of]')].map((tr) => [...tr.children].slice(1).map((td) => td.textContent.trim())));
        const vis = v.amt.filter((x) => !/^Whole window/.test(x[0]));
        check(hid.length === 8 && hid.every((c) => c.every((x) => x === '0' || x === '0.00' || x === 'n/a')) && vis.some((x) => x[0] === 'Sun 7 AM – 1 PM' && x[4] === '0.10') && vis.length === 13,
          `folds: a folded block holds only zeros and ended n/a; the 0.10" ice block and the 0.5" blocks stay; every block is still in the table (${hid.length} folded of ${vis.length})`); }
      check(v.foldPt.length === 1 && /^Sun 7 PM – Mon 10 PM EST: no precipitation type from NWS or NBM \(none at 10% or more\)\. That isn't a forecast of no precipitation; see amounts\. HRRR: no data after Sun 12 PM EST \(its run ends there\)\.$/.test(v.foldPt[0].text) && v.foldPt[0].rows === 9,
        `folds: type blocks with no type from any source, never read as dry (${JSON.stringify(v.foldPt)})`);
      /* the heatmap: NBM's own windows to the last one published, every cell printing its percentage, a skipped window hatched,
         the cutoff said under it; the exact table is the closed drilldown below it */
      const hm = await p.evaluate(() => { const t = document.querySelector('#oddsHeat table.wc-heat'); if (!t) return null;
        return { head: [...t.tHead.rows[0].cells].slice(1).map((c) => c.textContent.trim()), rows: [...t.tBodies[0].rows].map((tr) => [...tr.cells].map((c) => c.textContent.trim())),
          cls: [...t.tBodies[0].rows].map((tr) => [...tr.querySelectorAll('td')].map((c) => c.className)), end: (document.querySelector('#oddsHeat [data-heat-end]') || {}).textContent || '',
          legend: (document.querySelector('#oddsHeat .wc-heat-legend') || {}).textContent || '', tableClosed: !!document.querySelector('details.wc-odds-fold:not([open]) table.wc-odds') }; });
      check(hm && hm.head.length === 9 && hm.head[0] === 'Sat 7 PMunder way' && hm.head[8] === 'Mon 7 PM', `heatmap: NBM's 6-hour windows to the last published one, the current one marked (${hm && hm.head.join(' | ')})`);
      check(hm && JSON.stringify(hm.rows[0]) === JSON.stringify(['More than 0.1"', '30%', '85%', '—', '50%', '2%', '2%', '2%', '2%', '2%']) && JSON.stringify(hm.rows[1].slice(1, 6)) === JSON.stringify(['5%', '40%', '—', '20%', '<1%']),
        `heatmap: every cell prints NBM's published percentage (under 1% as <1%), a skipped window "—" (${hm && hm.rows.slice(0, 2).map((r) => r.join(' ')).join(' / ')})`);
      check(hm && hm.cls[0][1] === 'h4' && hm.cls[0][0] === 'h3' && hm.cls[0][2] === 'hx' && hm.cls[2][0] === 'h0' && hm.cls[1][4] === 'h1' && JSON.stringify(WC0.ODDS_BINS) === '[10,30,60]',
        `heatmap: colour bins come from the one ODDS_BINS constant; 0% and a skipped window have their own looks (${hm && hm.cls[0].join(',')})`);
      check(hm && hm.end === 'No NBM snow odds after Tue 1 AM EST (the last window this run publishes).' && hm.legend.replace(/\s+/g, '') === '0%under10%10–30%30–60%60%ormorenotpublished',
        `heatmap: the cutoff line and a legend of the colours (${hm && hm.end}; ${hm && hm.legend})`);
      check(hm && hm.tableClosed, 'heatmap: the exact table is the drilldown, closed under the heatmap');
      await p.click('details.wc-odds-fold > summary');
      await p.click('.wc-odds [data-fold-open]');
      const after = await p.evaluate(() => { const b = document.querySelector('.wc-odds [data-fold-open]'); return { label: b.textContent, exp: b.getAttribute('aria-expanded'), shown: [...document.querySelectorAll('.wc-odds tr[data-fold-of]')].every((x) => !x.hidden) }; });
      check(after.label === 'Hide them' && after.exp === 'true' && after.shown, `folds: the button shows every folded window, then reads "Hide them" (${JSON.stringify(after)})`);
      /* the running-total chart: one line per source, the official NWS solid; each line's last value is that source's own total
         in the table; the HRRR line stops at its last whole block and the legend gives its run's real end; nothing summed */
      const rc = await p.evaluate(() => { const c = window.Chart && Chart.getChart(document.getElementById('amtChart')); if (!c) return null;
        return { sets: c.data.datasets.map((d) => ({ label: d.label, data: d.data, dash: (d.borderDash || []).length > 0 })), labels: c.data.labels.length,
          legend: document.getElementById('amtLegend').textContent, title: (document.querySelector('[data-wc-run] .wr-h') || {}).textContent, sub: (document.querySelector('[data-run-sub]') || {}).textContent,
          tableClosed: !!document.querySelector('details.wc-amt-fold:not([open]) table.wc-amounts') }; });
      const lastOf = (d) => d.data.filter((x) => x != null).pop(), byL = (k) => rc && rc.sets.find((d) => d.label === k);
      const tot = v.amt.find((x) => /^Whole window/.test(x[0])) || [];
      check(rc && rc.title === 'Modeled snowfall, running total' && rc.sets.filter((d) => !/upper end/.test(d.label)).map((d) => d.label).join('|') === 'NWS snow (official forecast)|NOAA NBM snowfall (model guidance)|HRRR snowfall (model guidance)'
        && !byL('NWS snow (official forecast)').dash && byL('NOAA NBM snowfall (model guidance)').dash, `running total: one line per source, the official NWS solid, guidance dashed (${rc && rc.sets.map((d) => d.label).join(' | ')})`);
      check(rc && Math.abs(lastOf(byL('NOAA NBM snowfall (model guidance)')) - parseFloat(tot[1])) < 0.051 && Math.abs(lastOf(byL('NWS snow (official forecast)')) - parseFloat(tot[3])) < 0.051,
        `running total: each line ends at its own source's window total in the table (NBM ${rc && lastOf(byL('NOAA NBM snowfall (model guidance)'))} vs ${tot[1]}, NWS ${rc && lastOf(byL('NWS snow (official forecast)'))} vs ${tot[3]})`);
      { const h = byL('HRRR snowfall (model guidance)'), k = h ? h.data.findIndex((x) => x == null) : -1;
        check(h && k === 3 && h.data.slice(k).every((x) => x == null) && Math.abs(h.data[2] - 1.3) < 0.051 && /HRRR snowfall \(model guidance\) · its run ends Sun 12 PM EST; the line stops at Sun 7 AM EST, the last whole block ●/.test(rc.legend),
          `running total: the HRRR line stops at its last whole block (1.3"), never drawn as 0 past it; the legend gives its run's real end (${rc && rc.legend})`); }
      check(rc && /never added together/.test(rc.sub) && /not what builds up on the ground or on roads/.test(rc.sub) && !/accumulat/i.test(rc.title + rc.sub + rc.legend) && rc.tableClosed,
        'running total: says each source is never added together and is not what builds up on the ground; never "accumulation"; the exact table is closed under it');
      /* the type grid (DashUI.sourceStrip): rows NWS, HRRR, NBM on the table's 16 blocks; the HRRR row ends after its run with
         the strip's end marker and FOLD.ended, never coloured or DRY; the exact table is the closed drilldown */
      const tg = await p.evaluate(() => ({ rows: [...document.querySelectorAll('[data-wc-tgrid] .dash-srow')].map((r) => ({ name: r.dataset.source, cells: [...r.querySelectorAll('.strip-cell')].map((c) => ({ cls: c.className, title: c.title, bg: c.style.background, text: c.textContent })) })),
        box: (() => { const b = document.querySelector('[data-wc-tgrid] [data-dash="strip"]'); return b ? { role: b.getAttribute('role'), label: b.getAttribute('aria-label'), tab: b.getAttribute('tabindex') } : null; })(),
        legend: [...document.querySelectorAll('[data-wc-tgrid] .wc-tlegend > span')].map((x) => x.textContent).join(' | '), closed: !!document.querySelector('details.wc-pt-fold:not([open]) table.wc-ptype') }));
      const tr = (n) => tg.rows.find((x) => x.name === n) || { cells: [] }, hr = tr('HRRR').cells, ended = hr.filter((c) => /dash-end/.test(c.cls));
      check(tg.rows.map((x) => x.name).join('|') === 'NWS|HRRR|NBM' && tg.rows.every((x) => x.cells.length === 16) && /\bnow\b/.test(tr('NWS').cells[0].cls), `type grid: one row per source on the 16 blocks, the first marked now (${tg.rows.map((x) => x.name + ':' + x.cells.length).join(' ')})`);
      check(tr('NWS').cells[1].title === 'NWS (official), Sun 1 AM – 4 AM EST: Snow' && tr('NWS').cells[3].title === 'NWS (official), Sun 7 AM – 10 AM EST: Freezing rain' && /no precipitation type/.test(tr('NWS').cells[5].title),
        `type grid: each cell names its source, block and type (${tr('NWS').cells.slice(1, 4).map((c) => c.title).join(' / ')})`);
      check(ended.length === 11 && hr.slice(5).every((c) => /dash-end/.test(c.cls) && !c.bg && c.title === 'HRRR: no data after Sun 12 PM EST (its run ends there).'),
        `type grid: the HRRR row ends after its run with the end marker and FOLD.ended, never coloured or DRY (${ended.length} ended)`);
      check(tg.legend === 'S snow | R rain | FZRA freezing rain | DRY no type | <10 NBM: none 10%+ | —not available | past the end of a run' && tg.closed,
        `type grid: a legend of the codes, DRY, no data and a run's end; the exact table is closed under it (${tg.legend})`);
      /* rendered (ws3's 1b): every cell prints its code; DRY prints DRY; the HRRR's ended cells print nothing; the scrolling box is a
         named region */
      check(tr('NWS').cells.slice(0, 5).map((c) => c.text).join(',') === 'DRY,S,S,FZRA,DRY' && hr.slice(0, 5).every((c) => c.text === 'DRY') && hr.slice(5).every((c) => c.text === '') && tr('NBM').cells.every((c) => c.text !== '' && c.text !== 'DRY') && tr('NBM').cells.some((c) => c.text === '<10' && /: none 10%\+$/.test(c.title)),
        `type grid: every cell prints its code, ended cells nothing (NWS ${tr('NWS').cells.slice(0, 5).map((c) => c.text).join(',')}; NBM ${tr('NBM').cells.slice(0, 8).map((c) => c.text).join(',')})`);
      check(tg.box && tg.box.role === 'region' && tg.box.label === 'Precipitation type' && tg.box.tab === '0', `type grid: the scrolling box is a named, focusable region (${JSON.stringify(tg.box)})`);
      { const B = (h) => Date.parse('2026-12-27T03:00Z') + h * H, G = WC0.typeStrip({ nwsOk: true, used: { nbm: {} }, reach: null,
          ptype: [{ s: B(0), e: B(3), nws: ['snow', 'rain'], nbm: [['snow', 60], ['rain', 20]] }, { s: B(3), e: B(6), nws: [], nbm: null }, { s: B(6), e: B(9), nws: ['freezing'], nbm: [] }] }, 'America/New_York');
        const [nws, nbm] = G.rows, j = (x) => JSON.stringify(x);
        check(j(nws.cells.map((c) => c.text)) === j(['S/R', 'DRY', 'FZRA']) && j(nws.cells[0].colors) === j(['#60A5FA', '#2DD4BF']) && nws.cells[1].color === '#94A3B8' && nws.cells[2].color === '#F472B6'
          && nbm.cells[1] === null && nbm.cells[2].text === '<10' && nbm.cells[2].color !== nws.cells[1].color && /: none 10%\+$/.test(nbm.cells[2].title) && nbm.cells[0].title === 'NBM chance (model guidance), Sat 10 PM – Sun 1 AM EST: Snow 60% · Rain 20%' && G.rows.every((r) => r.cells.every((c) => c === null || /^#[0-9A-F]{6}$|^var\(--[a-z-]+\)$/i.test(c.color || '') || (c.colors || []).every((x) => /^#[0-9A-F]{6}$/i.test(x)))),
          `type grid cells: a code on every cell, two types split (colors), DRY in a neutral colour, NBM without values null (no data), colours only #hex or var(--…) (${nws.cells.map((c) => c.text).join(', ')})`); }
      /* ws13's review of #323: inside the NWS grid's validTimes, wording without precipitation is DRY; past their end the NWS
         row ends with the strip's marker (no forecast), never DRY; with the NWS fetch failed there is no NWS row at all */
      { const B = (h) => Date.parse('2026-12-27T03:00Z') + h * H, blk = (k, nws) => ({ s: B(3 * k), e: B(3 * k + 3), nws, nbm: null });
        const pt = [blk(0, ['snow']), blk(1, null), blk(2, null), blk(3, null)];
        const G = WC0.typeStrip({ nwsOk: true, used: { nbm: {} }, reach: null, nwsTypeEnd: B(6), ptype: pt }, 'America/New_York'), nws = G.rows[0];
        const F = WC0.typeStrip({ nwsOk: true, used: { nbm: {} }, reach: null, nwsTypeEnd: B(48), ptype: pt }, 'America/New_York').rows[0];
        const M = WC0.typeStrip({ nwsOk: true, used: { nbm: {} }, reach: null, nwsTypeEnd: B(4), ptype: pt }, 'America/New_York').rows[0];
        const X = WC0.typeStrip({ nwsOk: false, used: { nbm: {} }, reach: null, nwsTypeEnd: null, ptype: pt }, 'America/New_York');
        const XG = WC0.typeStrip({ nwsOk: true, nwsGridOk: false, used: { nbm: {} }, reach: null, nwsTypeEnd: null, ptype: pt }, 'America/New_York');
        check(nws.name === 'NWS' && nws.cells.length === 2 && nws.cells[0].text === 'S' && nws.cells[1].text === 'DRY' && nws.endText === 'NWS: no forecast after Sun 4 AM EST.'
          && F.cells.length === 4 && F.cells.slice(1).every((c) => c.text === 'DRY') && M.cells.length === 2 && M.cells[0].text === 'S' && M.cells[1] === null && !X.rows.some((r) => r.name === 'NWS') && !XG.rows.some((r) => r.name === 'NWS'),
          `type grid, NWS coverage: dry inside the grid's validTimes, ended after them, no row when the NWS failed (cells ${nws.cells.map((c) => c.text).join(',')}; end "${nws.endText}"; full ${F.cells.map((c) => c.text).join(',')}; end mid-block ${M.cells.map((c) => (c ? c.text : 'gap')).join(',')}; failed rows ${X.rows.map((r) => r.name).join(',')}; grid failed rows ${XG.rows.map((r) => r.name).join(',')})`); }
      /* ws4's screenshot pass: the DRY code reads on its cell in both themes (WCAG 4.5:1); the NWS running-total line is the
         text colour, apart from the HRRR's; the guidance group heading never says accumulation */
      const lum = (c) => { const m = c.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]; };
      const contrast = async () => p.evaluate(() => { const c = [...document.querySelectorAll('[data-wc-tgrid] .strip-cell.dash-tx')].find((x) => x.textContent === 'DRY'); const st = getComputedStyle(c); return [st.color, st.backgroundColor]; });
      const ratio = ([fg, bg]) => { const a = lum(fg), b = lum(bg); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
      const dark = ratio(await contrast()); await p.evaluate(() => document.documentElement.setAttribute('data-theme', 'light')); const light = ratio(await contrast()); await p.evaluate(() => document.documentElement.removeAttribute('data-theme'));
      check(dark >= 4.5 && light >= 4.5, `type grid: the DRY code reads on its cell in both themes (contrast ${dark.toFixed(1)}:1 dark, ${light.toFixed(1)}:1 light)`);
      const lc = await p.evaluate(() => { const c = Chart.getChart(document.getElementById('amtChart')), col = (k) => (c.data.datasets.find((d) => d.label === k) || {}).borderColor;
        return { nws: col('NWS snow (official forecast)'), hrrr: col('HRRR snowfall (model guidance)'), text: getComputedStyle(document.documentElement).getPropertyValue('--text').trim(), heads: [...document.querySelectorAll('h2.group-title')].map((h) => h.textContent) }; });
      check(lc.nws && lc.nws.toLowerCase() === lc.text.toLowerCase() && lc.nws.toLowerCase() !== (lc.hrrr || '').toLowerCase(), `running total: the NWS line is the text colour, apart from the HRRR's (${lc.nws} vs ${lc.hrrr})`);
      check(lc.heads.includes('Snow guidance') && !lc.heads.some((h) => /accumulat/i.test(h)), `the guidance group heading is "Snow guidance", never accumulation (${lc.heads.join(' | ')})`);
      check(!st.errors.length, 'folds: no page errors'); await ctx.close(); }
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
      /* no point file reaches downtown, so no ECMWF value is shown and ECMWF's credit and terms stay hidden */
      { const ec = await p.evaluate(() => { const s = document.querySelector('.foot-attribution .foot-ecmwf'), d = document.querySelector('.foot details.foot-terms');
          return { line: !!s && !s.hidden, terms: !!d && !d.hidden, have: !!s && !!d }; });
        check(ec.have && !ec.line && !ec.terms, `downtown: no ECMWF file in use, so ECMWF's credit and terms stay hidden (${JSON.stringify(ec)})`); }
      check(v.amtHead.join('|') === 'Hours (EST)|NWS snow (in)|NWS ice (in)' && v.ptHead.join('|') === 'Hours (EST)|NWS', `downtown: NWS columns only (${v.amtHead.join(' | ')}; ${v.ptHead.join(' | ')})`);
      check(/NBM, HRRR: no site near this location, so no chip for them above; the NWS forecast covers it/.test(v.sources) && v.head && v.head.chips.every((c) => !/^(NBM|HRRR)/.test(c)), `downtown: sources say NBM and HRRR have no site near here, which is why they have no chip (${v.head && v.head.chips.join(' ')})`);
      check(!v.hiddenDaily && /Ensemble temperatures aren't available here \(GEFS: no site within 3 km of this location · ECMWF ENS: no site within 3 km of this location\)/.test(v.dailyText) && v.hiddenPlume,
        `downtown: the day-by-day card says the ensembles have no site here, and no chart (${v.dailyText.slice(0, 160)})`);
      check(/Not available yet/.test(v.odds) && !v.oddsRows.length, 'downtown: snow odds keep the "not available yet" note, with no table');
      check(/Not used:[^]*NBM: no site near here/.test(v.lead) && !/NBM snow odds/.test(v.lead), 'downtown: the lead names NBM as not used here and quotes no NBM odds');
      check(/^Not covered: no point site near this location, so this is the NWS forecast only · times in /.test(v.msg), `downtown: the status line says "Not covered" first (${v.msg})`);
      check(!Object.keys(st.restricted).length && !Object.keys(st.outside).length && !st.errors.length, 'downtown: no restricted or outside request, no errors'); await ctx.close(); }
    /* 4. NBM not published, HRRR older than allowed: each named with its reason, nothing replaces them */
    { const old = JSON.parse(JSON.stringify(SAMPLE.hrrr)); old.cycle = '2026-12-26T12:00:00Z'; old.generatedAt = '2026-12-26T14:20:00Z';
      const { ctx, p, st } = await open(browser, base, AIRPORT, { files: { nbm: null, hrrr: old } }), v = await read(p);
      check(/NBM: not used \(point file not published yet\)/.test(v.sources) && /HRRR: not used \(run older than allowed\)/.test(v.sources), 'missing: NBM "not published yet", HRRR "run older than allowed"');
      check(v.amtHead.length === 3 && v.ptHead.length === 2 && v.amt[v.amt.length - 1][1] === '1.0', 'missing: NWS amounts and wording still shown, alone');
      check(!Object.keys(st.restricted).length && !st.errors.length, 'missing: still no restricted request, no errors'); await ctx.close(); }
    /* 4b. a dry window: the NWS grid and the NBM sample carry no snow or ice, and that run carries no snow odds */
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { files: { nbm: SAMPLE.nbm, hrrr: SAMPLE.hrrr }, nwsGrid: DRY }), v = await read(p);
      check(scopeOk(v.lead), `dry: the lead makes no accumulation or travel claim (${scopeHits(v.lead).join(', ')})`);
      check(v.leadKind === 'dry' && /No snow or ice amounts are forecast in this window/.test(v.lead) && !/is forecast in this window/.test(v.lead), `dry: the lead says plainly that no snow or ice amounts are forecast (${v.lead.slice(0, 110)})`);
      check(v.head && /^Snow 0 /.test(v.head.official[0] || '') && /^Ice 0(\.00")? /.test(v.head.official[1] || '') && v.head.rows.includes('NBM snow odds | none in this run [missing]'), `dry: the official card shows the measured NWS zeros (0, never blank) and a row says this NBM run has no snow odds (${v.head && v.head.official.join(' / ')})`);
      check(/Not available yet/.test(v.odds) && !v.oddsRows.length, 'dry: no odds in this run, so the note stays and no 0% is drawn');
      check(!st.errors.length && !Object.keys(st.restricted).length, 'dry: no page errors, no restricted request'); await ctx.close(); }
    /* 4b2. ws13 (#84): snow in the HRRR alone, NWS and NBM dry. The lead never says "No snow or ice amounts" while a source
       shows snow: it names the HRRR as guidance, gives its hourly start, and says the others show none */
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { files: { nbm: SAMPLE.nbm, hrrr: HRRRONLY }, nwsGrid: DRY }), v = await read(p);
      check(v.leadKind === 'wet-hrrr' && !/No snow or ice amounts/.test(v.lead) && /Snow shows in HRRR guidance in this window/.test(v.lead) && /snow from Sun 3 AM EST \(HRRR guidance\)/.test(v.lead)
        && /none in NBM guidance/.test(v.lead) && /none in the official NWS forecast/.test(v.lead) && !/Snow or ice is forecast/.test(v.lead),
        `HRRR only: the lead names the HRRR's snow from 3 AM as guidance, and NBM and NWS as none; never the dry headline (${v.lead.slice(0, 220)})`);
      check(scopeOk(v.lead), `HRRR only: no accumulation or travel claim (${scopeHits(v.lead).join(', ')})`);
      check(/HRRR type and snowfall through/.test(v.lead), `HRRR only: the covered line says the HRRR's snowfall is read (${(v.lead.match(/Covered:[^.]*/) || [''])[0]})`);
      check(!st.errors.length && !Object.keys(st.restricted).length, 'HRRR only: no page errors, no restricted request'); await ctx.close(); }
    /* 4b3. ws13 (#84): no amount to show, but a frozen type (FZRA in the NWS wording) or a trace of snow: never the dry headline */
    for (const [name, grid, want] of [['ice type only', FZRAONLY, /freezing rain Sun 7 AM – 10 AM EST \(NWS forecast wording\)/], ['trace day', TRACEDAY, /a trace of snow Sun 1 AM – 7 AM EST \(NWS\)/]]) {
      const { ctx, p, st } = await open(browser, base, AIRPORT, { files: { nbm: SAMPLE.nbm, hrrr: SAMPLE.hrrr }, nwsGrid: grid }), v = await read(p);
      check(v.leadKind === 'signal' && !/No snow or ice amounts/.test(v.lead) && /No measurable snow or ice is forecast, but/.test(v.lead) && want.test(v.lead) && scopeOk(v.lead),
        `${name}: the lead says no measurable amount but names what shows, in its window and source; never the dry headline (${v.lead.slice(0, 220)})`);
      check(!st.errors.length, `${name}: no page errors`); await ctx.close(); }
    /* 4b4. ws13: the lead's NBM type signal uses the grid's own 10% line: 9% (grid "<10") is no signal, 10% is */
    for (const [pct, file] of [[9, NBM9], [10, NBM10]]) {
      const { ctx, p } = await open(browser, base, AIRPORT, { files: { nbm: file, hrrr: SAMPLE.hrrr }, nwsGrid: DRY }), v = await read(p);
      const grid = await p.evaluate(() => { const r = [...document.querySelectorAll('[data-wc-tgrid] .dash-srow')].find((x) => x.dataset.source === 'NBM'); return r ? [...r.querySelectorAll('.strip-cell')].map((c) => c.textContent.trim()).join(' ') : ''; });
      check(pct === 9 ? v.leadKind !== 'signal' && !/NBM guidance\)/.test(v.lead) && !/\bS\b/.test(grid) && /<10/.test(grid) : v.leadKind === 'signal' && /snow Sun 1 AM – 4 AM EST \(NBM guidance\)|snow Sun 4 AM – 7 AM EST \(NBM guidance\)/.test(v.lead) && /\bS\b/.test(grid),
        `NBM snow type ${pct}%: the lead ${pct === 9 ? 'names no NBM signal (the grid shows <10)' : 'names the NBM snow signal the grid shows'} (${v.lead.slice(0, 200)}; grid ${grid.slice(0, 120)})`); await ctx.close(); }
    /* 4c. ws4's review (#84 8198526761): never an all-clear past what the sources cover. NWS amounts for 24 of the 72 h and
       no point site: dry is said only through the NWS reach. The NWS grid failing with no point site: no source covers it */
    { const { ctx, p, st } = await open(browser, base, DOWNTOWN, { nwsGrid: DRY24 }), v = await read(p);
      check(v.leadKind === 'dry-partial' && /No snow or ice amounts are forecast through Sun 7 PM EST; after that, no source covers this window/.test(v.lead) && !/forecast in this window/.test(v.lead), `partial: dry only through the NWS reach, then "no source covers" (${v.lead.slice(0, 140)})`);
      check(!st.errors.length, 'partial: no page errors'); await ctx.close(); }
    { const { ctx, p, st } = await open(browser, base, DOWNTOWN, { nwsGrid: null }), v = await read(p);
      check(scopeOk(v.lead), `no source: the lead makes no accumulation or travel claim (${scopeHits(v.lead).join(', ')})`);
      check(v.leadKind === 'none' && /No source covers this window/.test(v.lead) && !/No snow or ice amounts are forecast/.test(v.lead) && v.head && v.head.ostate === 'none:no snow or ice amounts came back for this window' && /NWS amounts: none came back/.test(v.lead) && !/through —/.test(v.lead), `no source: says no source covers the window, never "no snow" (${v.lead.slice(0, 400)})`);
      check(!st.errors.length && !Object.keys(st.restricted).length, 'no source: no page errors, no restricted request'); await ctx.close(); }
    { const WC = require('../assets/winter-commercial.js'), s0 = Date.parse('2026-12-27T03:00Z');
      const h = WC.leadHtml({ used: {}, missing: [], notHere: [{ name: 'NBM' }, { name: 'HRRR' }], nwsOk: false, nwsReason: '503', nwsReach: null, nbmReach: null, odds: null, reach: null,
        amounts: [{ s: s0, e: s0 + 6 * H, nbm: null, nwsSnow: null, nwsIce: null }], total: { s: s0, e: s0 + 72 * H, nbm: null, nwsSnow: null, nwsIce: null } }, 'America/New_York');
      check(/data-lead="none"/.test(h) && /No source covers this window/.test(h) && /not available \(503\)/.test(h) && !/No snow or ice amounts are forecast/.test(h), 'no source (NWS answer failed, no NBM): "No source covers this window", never "no snow"');
      /* ws9's review of train A (rows 2 and 6): (1) a type signal with no amount source at all never says "no measurable snow
         or ice is forecast"; (3) the HRRR's own snowfall reach alone makes a dry headline partial, never "No source covers";
         (2) a table block straddling the NWS grid's end never folds into "no type from NWS" */
      { const hrrrOnly = (snow, ptypeHrrr) => ({ used: { hrrr: {} }, missing: [], notHere: [{ name: 'NBM' }], nwsOk: false, nwsReason: '503', nwsReach: null, nbmReach: null, odds: null,
          reach: s0 + 18 * H, iv: snow ? { hrrr: [{ s: s0, e: s0 + H, v: 0 }] } : {}, ptype: [{ s: s0, e: s0 + 3 * H, nws: null, hrrr: ptypeHrrr, nbm: null }],
          amounts: [{ s: s0, e: s0 + 6 * H, nbm: null, nwsSnow: null, nwsIce: null, hrrr: snow ? { covers: true, upper: 0 } : null }], total: { s: s0, e: s0 + 72 * H, nbm: null, nwsSnow: null, nwsIce: null } });
        const sig = WC.leadHtml(hrrrOnly(false, ['snow']), 'America/New_York'), dry = WC.leadHtml(hrrrOnly(true, []), 'America/New_York');
        check(/data-lead="signal"/.test(sig) && /No source gives snow or ice amounts for this window, but snow shows in HRRR guidance in this window/.test(sig) && !/No measurable snow or ice is forecast/.test(sig),
          `type only, no amount source: "No source gives snow or ice amounts for this window, but snow shows in HRRR guidance" (${(sig.match(/data-lead="signal"><b>[^<]*/) || [''])[0]})`);
        check(/data-lead="dry-partial"/.test(dry) && !/No source covers this window/.test(dry), `HRRR-only dry (NWS down, no NBM): a partial dry headline from the HRRR's reach, never "No source covers" (${(dry.match(/data-lead="[a-z-]+"/) || [''])[0]})`);
        /* ws9 (rebase onto train A): an HRRR snow window that began before the page's window opens reads as the NBM's and the
           NWS's do: named in full and marked "already under way" (P10). SYNTHETIC: a 3 h HRRR value from 2 h before the window's
           start (an hourly one can't start before an hour-aligned window) */
        { const early = { ...hrrrOnly(true, []), iv: { hrrr: [{ s: s0 - 2 * H, e: s0 + H, v: 5 }] }, amounts: [{ s: s0, e: s0 + 6 * H, nbm: null, nwsSnow: null, nwsIce: null, hrrr: { covers: true, upper: 0.2 } }] };
          const h = WC.leadHtml(early, 'America/New_York'), want = `${WC.span({ s: s0 - 2 * H, e: s0 + H }, 'America/New_York')}`;
          check(/data-lead="wet-hrrr"/.test(h) && /\(HRRR guidance; already under way\)/.test(h) && h.includes(`snow possible ${want}`),
            `under way, HRRR: an HRRR window that began before the window opens is named in full and marked "(HRRR guidance; already under way)" (${(h.match(/: snow[^;<]*;[^<]*?\)/) || [''])[0]})`); }
        /* ws13's QA (P12.5): hourly HRRR snow already falling when the window opens (from 2 h before; the window opens now). The
           hour ending at the window's start has snow, so the onset, clipped to the start by the hourly values, is still marked;
           the wording stays "snow from <start>". A dry hour before the start is a new onset, never marked. SYNTHETIC */
        { const hourly = (from) => Array.from({ length: 6 }, (_, k) => ({ s: s0 + (from + k) * H, e: s0 + (from + k + 1) * H, v: 3 }));
          const mk = (iv) => ({ ...hrrrOnly(true, []), iv: { hrrr: iv }, amounts: [{ s: s0, e: s0 + 6 * H, nbm: null, nwsSnow: null, nwsIce: null, hrrr: { covers: true, upper: 0.5 } }] });
          const on = WC.leadHtml(mk(hourly(-2)), 'America/New_York'), off = WC.leadHtml(mk(hourly(0)), 'America/New_York'), t0 = WC.when(s0, 'America/New_York', true);
          check(/data-lead="wet-hrrr"/.test(on) && on.includes(`snow from ${t0} EST (HRRR guidance; already under way)`),
            `under way, HRRR hourly: snow falling in the hour before the window opens is marked, "snow from ${t0} EST (HRRR guidance; already under way)" (${(on.match(/: snow from [^<]*?\)/) || [''])[0]})`);
          check(off.includes(`snow from ${t0} EST (HRRR guidance)`) && !/already under way/.test(off),
            `under way, HRRR hourly: snow starting as the window opens (the hour before dry) is not marked (${(off.match(/: snow[^;<]*?\)/) || [''])[0]})`); }
        /* ws4 (P12.5): NWS ice goes through the same onTxt as snow, so an hourly NWS ice onset at the window's start whose hour
           before is icy is marked too (iceParts, the guidance ice lines, is P27 and untouched). SYNTHETIC */
        { const iceH = (from) => Array.from({ length: 4 }, (_, k) => ({ s: s0 + (from + k) * H, e: s0 + (from + k + 1) * H, v: 0.5 }));
          const mkI = (iv) => ({ ...hrrrOnly(false, []), used: {}, nwsOk: true, nwsReason: null, nwsReach: s0 + 72 * H, reach: null, iv: { nwsIce: iv },
            amounts: [{ s: s0, e: s0 + 6 * H, nbm: null, nwsSnow: { covers: true, upper: 0 }, nwsIce: { covers: true, upper: 0.08 }, hrrr: null }] });
          const onI = WC.leadHtml(mkI(iceH(-2)), 'America/New_York'), offI = WC.leadHtml(mkI(iceH(0)), 'America/New_York'), t0 = WC.when(s0, 'America/New_York', true);
          check(onI.includes(`ice from ${t0} EST (NWS; already under way)`),
            `under way, NWS ice hourly: ice in the hour before the window opens is marked, "ice from ${t0} EST (NWS; already under way)" (${(onI.match(/: ice from [^<]*?\)/) || onI.match(/data-lead="[^"]*"><b>[^<]*/) || [''])[0]})`);
          check(offI.includes(`ice from ${t0} EST (NWS)`) && !/already under way/.test(offI),
            `under way, NWS ice hourly: ice starting as the window opens (the hour before dry) is not marked (${(offI.match(/: ice from [^<]*?\)/) || [''])[0]})`); }
        /* ws9's review of P12.5: each snow source's started() call, the previous hour's "above 0" and its "1 h or less" each have a
           case of their own. SYNTHETIC */
        { const hr = (from, n = 6) => Array.from({ length: n }, (_, k) => ({ s: s0 + (from + k) * H, e: s0 + (from + k + 1) * H, v: 3 }));
          const t0 = WC.when(s0, 'America/New_York', true), cut = (h) => (h.match(/: snow from [^<]*?\)/) || h.match(/data-lead="[^"]*"><b>[^<]*/) || [''])[0];
          const nwsS = { ...hrrrOnly(false, []), used: {}, nwsOk: true, nwsReason: null, nwsReach: s0 + 72 * H, reach: null, iv: { nwsSnow: hr(-2) },
            amounts: [{ s: s0, e: s0 + 6 * H, nbm: null, nwsSnow: { covers: true, upper: 0.5 }, nwsIce: { covers: true, upper: 0 }, hrrr: null }] };
          const nbmS = { ...hrrrOnly(false, []), used: { nbm: {} }, notHere: [], nbmReach: s0 + 72 * H, reach: s0 + 72 * H, iv: { nbm: hr(-2) },
            amounts: [{ s: s0, e: s0 + 6 * H, nbm: { covers: true, upper: 0.5 }, nwsSnow: null, nwsIce: null, hrrr: null }] };
          const hrr = (iv) => ({ ...hrrrOnly(true, []), iv: { hrrr: iv }, amounts: [{ s: s0, e: s0 + 6 * H, nbm: null, nwsSnow: null, nwsIce: null, hrrr: { covers: true, upper: 0.5 } }] });
          const a1 = WC.leadHtml(nwsS, 'America/New_York'), a2 = WC.leadHtml(nbmS, 'America/New_York');
          const b0 = WC.leadHtml(hrr([{ s: s0 - H, e: s0, v: 0 }, ...hr(0)]), 'America/New_York'), c3 = WC.leadHtml(hrr([{ s: s0 - 3 * H, e: s0, v: 3 }, ...hr(0)]), 'America/New_York');
          check(a1.includes(`snow from ${t0} EST (NWS; already under way)`), `under way, NWS snow hourly: snow in the hour before the window opens is marked (${cut(a1)})`);
          check(a2.includes(`snow from ${t0} EST`) && /snow from [^<]*?\(NBM[^)<]*; already under way\)/.test(a2), `under way, NBM hourly: snow in the hour before the window opens is marked (${cut(a2)})`);
          check(b0.includes(`snow from ${t0} EST (HRRR guidance)`) && !/already under way/.test(b0), `under way, HRRR hourly: a previous hour with 0 snow is not marked (${cut(b0)})`);
          check(c3.includes(`snow from ${t0} EST (HRRR guidance)`) && !/already under way/.test(c3), `under way, HRRR hourly: a 3 h value ending at the window's start is not an hourly start, so not marked (${cut(c3)})`); }
        const B = (h) => s0 + h * H, blk = (k) => ({ s: B(3 * k), e: B(3 * k + 3), nws: null, hrrr: null, nbm: [] });
        const tb = WC.ptypeHtml({ nwsOk: true, nwsGridOk: true, nwsTypeEnd: B(4), used: { nbm: {} }, reach: null, total: { s: B(0), e: B(12) }, ptype: [blk(0), blk(1), blk(2), blk(3)] }, 'America/New_York');
        const straddle = (tb.match(/<tr[^>]*>(?:(?!<\/tr>)[^])*the NWS forecast ends inside this block(?:(?!<\/tr>)[^])*<\/tr>/) || [''])[0];
        check(straddle && !/data-fold-of/.test(straddle) && !/: no precipitation type from NWS/.test(tb), 'type table: the block straddling the NWS end stands alone, never folded into "no type from NWS"'); }
      /* with the shared pieces (ws4's note 1): NWS down and an NWS answer without amounts never look the same in the official card */
      globalThis.DashUI = require('../assets/dash-ui.js');
      const base = { used: {}, missing: [], notHere: [{ name: 'NBM' }, { name: 'HRRR' }], nwsReach: null, nbmReach: null, odds: null, reach: null,
        amounts: [{ s: s0, e: s0 + 6 * H, nbm: null, nwsSnow: null, nwsIce: null }], total: { s: s0, e: s0 + 72 * H, nbm: null, nwsSnow: null, nwsIce: null } };
      const down = WC.leadHtml({ ...base, nwsOk: false, nwsReason: '503' }, 'America/New_York'), none = WC.leadHtml({ ...base, nwsOk: true }, 'America/New_York');
      const ost = (x) => (x.match(/data-dash="official"[^]*?<p class="dash-state" data-state="([a-z]+)">([^<]*)</) || []).slice(1).join(':');
      check(ost(down) === 'missing:not available (503)' && ost(none) === 'none:no snow or ice amounts came back for this window' && /NWS forecast · MISSING/.test(down) && !/NWS forecast · MISSING/.test(none),
        `header: NWS down and an NWS answer without amounts read differently in the official card and its chip (${ost(down)} / ${ost(none)})`);
      delete globalThis.DashUI; }
    /* 4c2. mixed headline (ws9's review, heads-up#84 8237375409): NBM snow starts before the NWS snow, so its own start is named
       as NBM guidance beside the NWS starts; when both start together it is not repeated. Direct calls, SYNTHETIC blocks */
    { const WC = require('../assets/winter-commercial.js'), s0 = Date.parse('2026-12-27T06:00Z'), T = (v) => ({ lower: v, upper: v, exact: true, covers: true });
      const blk = (j, nbm, sn) => ({ s: s0 + j * 6 * H, e: s0 + (j + 1) * 6 * H, nbm: T(nbm), nwsSnow: T(sn), nwsIce: T(0) });
      const mk = (a) => ({ used: { nbm: {} }, missing: [], notHere: [], nwsOk: true, nwsReach: s0 + 24 * H, nbmReach: s0 + 24 * H, odds: null, reach: null,
        amounts: a, total: { s: s0, e: s0 + 24 * H, nbm: T(1), nwsSnow: T(1), nwsIce: T(0) } });
      const apart = WC.leadHtml(mk([blk(0, 0.5, 0), blk(1, 0.5, 1), blk(2, 0, 0), blk(3, 0, 0)]), 'America/New_York');
      const same = WC.leadHtml(mk([blk(0, 0.5, 1), blk(1, 0.5, 0), blk(2, 0, 0), blk(3, 0, 0)]), 'America/New_York');
      check(/data-lead="wet"/.test(apart) && /snow forecast Sun 7 AM – 1 PM EST \(NWS\); snow possible Sun 1 AM – 7 AM EST \(NBM guidance\)/.test(apart) && !/(snow|ice) from /.test(apart),
        `mixed headline: NBM's earlier start is named as NBM guidance beside the NWS start (${(apart.match(/window<\/b>[^<]*/) || [''])[0]})`);
      check([apart, same].every((h) => scopeOk(h.replace(/<[^>]+>/g, ''))), 'mixed headline: no accumulation or travel claim outside the scope sentence');
      check(/snow forecast Sun 1 AM – 7 AM EST \(NWS\)/.test(same) && !/NBM guidance\)/.test(same), 'mixed headline: a shared window is said once, as NWS'); }
    /* 4d. only the NBM has snow (NWS dry, the HRRR's snowfall 0): the headline names NBM guidance, not the forecast, and says
       the HRRR and NWS show none */
    { const { ctx, p } = await open(browser, base, AIRPORT, { nwsGrid: DRY, files: { ...FILES, hrrr: HRRRDRY } }), v = await read(p);
      check(scopeOk(v.lead), `NBM only: the lead makes no accumulation or travel claim (${scopeHits(v.lead).join(', ')})`);
      check(v.leadKind === 'wet-nbm' && /Snow shows in NBM guidance in this window/.test(v.lead) && /none in HRRR guidance/.test(v.lead) && /none in the official NWS forecast/.test(v.lead) && !/Snow or ice is forecast/.test(v.lead), `NBM only: the headline says NBM guidance, and that the HRRR and the NWS forecast have none (${v.lead.slice(0, 220)})`); await ctx.close(); }
    /* 4d2. both models have snow (NWS dry): both named as guidance, each with its own hourly start */
    { const { ctx, p } = await open(browser, base, AIRPORT, { nwsGrid: DRY }), v = await read(p);
      check(v.leadKind === 'wet-nbm' && /Snow shows in NBM and HRRR guidance in this window/.test(v.lead) && /\(NBM guidance\); snow from Sun 1 AM EST \(HRRR guidance\); none in the official NWS forecast/.test(v.lead) && !/Snow or ice is forecast/.test(v.lead),
        `NBM and HRRR: both named as guidance, the HRRR's hourly start Sun 1 AM; NWS none (${v.lead.slice(0, 240)})`); await ctx.close(); }
    /* 4d3. NBM snow plus an HRRR freezing-rain type, no NWS ice amount (ws8): the lead names both, the ice type with its block */
    { const { ctx, p } = await open(browser, base, AIRPORT, { nwsGrid: DRY, files: { ...FILES, hrrr: HRRRFZ } }), v = await read(p);
      check(v.leadKind === 'wet-nbm' && /Snow shows in NBM guidance in this window, and freezing rain shows in HRRR guidance/.test(v.lead) && /freezing rain [^;]*\(HRRR guidance; no ice amount\)/.test(v.lead),
        `NBM snow + HRRR freezing rain: the lead names both, freezing rain with its block (${v.lead.slice(0, 300)})`); await ctx.close(); }
    /* 5. the 24 h window */
    { const { ctx, p } = await open(browser, base, AIRPORT, { win: 24, files: { nbm: ODDS54, hrrr: SAMPLE.hrrr } }), v = await read(p);
      const raw = rawNbmSnow('cvg', Math.floor(NOW / H) * H, Math.floor(NOW / H) * H + 24 * H), tot = v.amt[v.amt.length - 1];
      check(raw.total > 0.5 && v.amt.length === 6 && Math.abs(parseFloat(tot[1]) - raw.total) < 0.051, `24 h window: 5 blocks + total, NBM ${tot[1]}" = raw ${raw.total.toFixed(2)}"`);
      check(v.oddsRows.length === 5, `24 h window: the odds follow the window (5 periods) (${v.oddsRows.length})`); await ctx.close(); }
    /* 4f. the observation log sits lower down, closed, never lost (P1 restore): it says what is saved here, opens on click,
       and stays open with the new count after a save */
    { const { ctx, p, st } = await open(browser, base, AIRPORT), q = () => p.evaluate(() => { const d = document.querySelector('#obsCard details.obs-fold');
        return d ? { open: d.open, count: (d.querySelector('[data-obs-count]') || {}).textContent || '', formShown: !!document.getElementById('obsSave') && document.getElementById('obsSave').checkVisibility() } : null; });
      const a0 = await q();
      check(a0 && !a0.open && a0.count === 'none saved here yet' && !a0.formShown, `observation log: closed at first, says none saved here yet, form hidden (${JSON.stringify(a0)})`);
      await p.click('#obsCard details.obs-fold > summary'); const a1 = await q();
      check(a1 && a1.open && a1.formShown, 'observation log: opens on click and shows the form');
      await p.check('#obsCard .chk input[value="snow"]'); await p.click('#obsSave'); await p.waitForTimeout(200); const a2 = await q();
      check(a2 && a2.open && a2.count === '1 saved here', `observation log: a save keeps it open and counts it (${JSON.stringify(a2)})`);
      check(!st.errors.length, 'observation log: no page errors'); await ctx.close(); }
    /* 4e. the same airport page under an older ICU ("Sun, 1 AM"): the same labels, rows and lead as on a current browser */
    { const { ctx, p, st } = await open(browser, base, AIRPORT, { oldIcu: true }), v = await read(p);
      const emu = await p.evaluate(() => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric' }).format(new Date('2026-12-27T06:00Z')));
      check(emu === 'Sun,\u202f1\u202fAM'.replace('\u202f1', ' 1'), `older ICU emulated in the page (${JSON.stringify(emu)})`);
      check(v.amt.some((r) => /^Sun 1 AM – 7 AM$/.test(r[0])) && /snow forecast Sun 1 AM – 7 AM EST \(NWS\)/.test(v.lead) && /NWS amounts through Tue 10 PM EST/.test(v.lead) && !/[A-Z][a-z]{2},|\u202f/.test(v.lead + v.amt.map((r) => r[0]).join('')),
        `older ICU: amounts rows and the lead read "Sun 1 AM", never "Sun, 1 AM" (${v.amt.map((r) => r[0]).slice(0, 3).join(' | ')}; ${(v.lead.match(/snow (from|possible)[^;.]*/) || [''])[0]})`);
      check(!st.errors.length, 'older ICU: no page errors'); await ctx.close(); }
    /* 5a. the 7-day window, ECMWF ENS 6-hourly after 144 h: its members stay in every day (a step only GEFS has is not a
       missing value), each day's values equal the module's, and the chart's member count never alternates */
    { const { ctx, p } = await open(browser, base, AIRPORT, { win: 168, files: { ...FILES, ens: ENS6 } }), v = await read(p);
      const WD = require('../assets/winter-commercial-daily.js'), Core = require('../assets/ops-core.js'), s0 = Math.floor(NOW / H) * H;
      const R = WD.read({ files: [GEFS, ENS6], where: AIRPORT, weights: Object.fromEntries(Core.config.winter.models.map((m) => [m.id, m.w])), now: NOW });
      const want = WD.days(R, s0, s0 + 168 * H, 'America/New_York').map((d) => (d.few ? ['too few samples for a low or high', '—', '—'] : [d.lo == null ? '—' : Math.round(d.lo) + '°', d.hi == null ? '—' : Math.round(d.hi) + '°', `${d.used}/${d.total}`]));
      const S = WD.series(R, s0, s0 + 168 * H), late = S.filter((x) => x.ms - Date.parse(ENS6.cycle) > 144 * H);
      check(v.daily.length >= 7 && JSON.stringify(v.daily.map((x) => x.slice(2, x.length - 3))) === JSON.stringify(want) && !v.daily.some((x) => /^(31|50)\/81$/.test(x[4] || '')),
        `7 days: ECMWF ENS stays in every day, values match the module (${v.daily.map((x) => x[4] || x[2]).join(', ')})`);
      check(v.daily.some((x) => /^GEFS .*every 3 h · ECMWF ENS .*every 3 h, then 6 h$/.test(x[1])) && v.daily.some((x) => /^GEFS .*every 3 h · ECMWF ENS .*every 6 h$/.test(x[1])), `7 days: a day says each model's spacing (${v.daily.map((x) => x[1]).slice(-3).join(' | ')})`);
      check(late.length >= 2 && late.every((x, i) => i === 0 || x.ms - late[i - 1].ms === 6 * H) && new Set(S.filter((x) => x.total === 81).map((x) => x.used)).size <= 2 && !S.some((x, i) => i > 1 && x.total !== S[i - 1].total && S[i - 1].total !== S[i - 2].total),
        `7 days: the chart goes 6-hourly with ECMWF ENS, member count never alternating (${S.map((x) => x.total).slice(-12).join(' ')})`);
      check(/its own model's steps/.test(v.dailyCap) && /every 6 hours after 6 days/.test(v.dailyCap) && /steps both models share/.test(v.chartSub), '7 days: the notes say each model keeps its own steps'); await ctx.close(); }
    /* 5b. a saved "Active event" window is not offered here: the picker reads 72 h and says so, not a hidden swap */
    { const { ctx, p } = await open(browser, base, AIRPORT, { win: 'event' }), v = await read(p);
      const sel = await p.evaluate(() => { const o = document.querySelector('#win option[value="event"]'); return { val: document.getElementById('win').value, hidden: !!(o && o.hidden && o.disabled) }; });
      check(sel.val === '72' && sel.hidden && v.amt.length === 14, `event window: "Active event" not offered, the picker shows 72 h (${sel.val}, ${v.amt.length - 1} blocks)`); await ctx.close(); }
    /* 5b2. Brad's #261 preview (heads-up#84 8195963580): Winter shows NBM's own published snow odds when the file carries
       them, each cell in its own state: a chance (0% is NBM's zero), not published, under way. The note stays without them */
    { const { ctx, p } = await open(browser, base, AIRPORT, { files: { nbm: ODDSY, hrrr: SAMPLE.hrrr } }), v = await read(p);
      const t = await p.evaluate(() => [...document.querySelectorAll('table#odds.wc-odds tr')].map((tr) => [...tr.cells].map((c) => c.textContent.replace(/\s+/g, ' ').trim())));
      /* the shipped HRRR sample predates the ASNOW field: no HRRR snow column at all, rather than a column of dashes or zeros */
      check(v.amtHead.join('|') === 'Hours (EST)|NBM snow (in)|NWS snow (in)|NWS ice (in)' && !/HRRR/.test(v.amtSub), `HRRR file without snowfall: no HRRR snow column and no HRRR in the note (${v.amtHead.join(' | ')})`);
      check(t.length >= 4 && t[0].slice(1).join('|') === 'More than 0.1"|More than 1"|More than 2"|More than 4"|More than 6"', `snow odds: a table with columns 0.1" to 6" (${(t[0] || []).join('|')})`);
      check(t[1] && /under way/.test(t[1][0]) && t[1][1] === '10%', `snow odds: the window under way is marked and keeps its chance (${(t[1] || []).join('|')})`);
      check(t[2] && t[2].slice(1).join('|') === '80%|45%|20%|5%|0%', `snow odds: 06-12Z as published, 0% shown as 0% (${(t[2] || []).join('|')})`);
      check(t[3] && t[3][2] === '0%' && t[4] && t[4][1] === '25%' && t[4][2] === 'not published' && t[4][4] === 'not published', `snow odds: a real 0% and a window NBM didn't publish stay apart (${(t[3] || []).join('|')} / ${(t[4] || []).join('|')})`);
      check(/NBM's own published chance/.test(v.odds) && !/Not available yet/.test(v.odds), 'snow odds: the note explains the odds; "not available yet" is gone when the file has them');
      /* the day-by-day chance column: the highest published 1"+ chance among the 6-hour windows touching each local day, with
         how many of them NBM published; an unpublished window is never 0%. Sat Dec 26 (EST) touches 00-06Z only (2%); Sun Dec 27
         touches 00-06Z (2%), 06-12Z (45%), 12-18Z (0%), 18-24Z (none) and 00-06Z Dec 28 (none). No ensembles here: the
         temperature cells say so and the snow columns still show */
      const ch = v.daily.map((x) => x[x.length - 1]);
      check(ch[0] === '2%' && ch[1] === '45% (3 of 5 windows)' && ch.slice(2).every((x) => x === 'not published'), `day by day: NBM's 1"+ chance per day, unpublished windows counted, never 0% (${ch.join(' | ')})`);
      check(/Ensemble temperatures aren't available here/.test(v.dailyCap) && v.daily.length === 4 && v.daily.every((x) => x[1] === '—'), `day by day: without the ensembles the snow columns stay, the temperatures say why (${v.daily.map((x) => x[1]).join(', ')})`);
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
      await p.waitForSelector('#obsCard details.obs-fold', { state: 'attached' }); // read before meteoWords opens every fold
      const logOpen = await p.evaluate(() => document.querySelector('#obsCard details.obs-fold').open);
      check((await meteoWords(p)).some((x) => /Open-Meteo/.test(x)), 'personal profile: the Open-Meteo wording is kept');
      check(Object.keys(st.restricted).some((k) => /open-meteo/.test(k)), `control: the personal profile requests Open-Meteo (${list(st.restricted)})`);
      const search = await p.evaluate(() => location.search);
      check(/[?&]data=personal(&|$)/.test(search), `personal profile: the page's own address keeps data=personal, so a reload stays on it (${search})`);
      /* Brad's preview list (P11): on personal Winter too, the observation log is closed by default and the guidance heading is
         "Snow guidance", never accumulation */
      const pv = await p.evaluate(() => ({ heads: [...document.querySelectorAll('h2.group-title')].map((h) => h.textContent) }));
      check(logOpen === false, `personal profile: the observation log is closed by default (open=${logOpen})`);
      check(pv.heads.includes('Snow guidance') && !pv.heads.some((h) => /accumulat/i.test(h)), `personal profile: the guidance heading is "Snow guidance" (${pv.heads.join(' | ')})`); await ctx.close(); }
    /* 7. no profile in the address: Winter opens on the commercial profile (assets/ops-data.js) */
    { const { ctx, st } = await open(browser, base, AIRPORT, { profile: '' });
      check(!Object.keys(st.restricted).length && !st.errors.length, `default, no data= in the address: no Open-Meteo request (${list(st.restricted) || 'none'})`); await ctx.close(); }
  } finally { await browser.close(); server.close(); }
  console.log(failed ? `${failed} check(s) failed` : 'ok - winter commercial profile');
  process.exit(failed ? 1 : 0);
})();
