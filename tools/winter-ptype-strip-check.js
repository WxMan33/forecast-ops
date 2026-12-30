#!/usr/bin/env node
/* Offline check of Winter's "Precipitation type & transitions" strip (heads-up#76 7711645826): about 48 hours at once on a
   wide desktop, the default paging on touch and narrow screens. Every value is synthetic: a 72-hour case with rain, then
   freezing rain under a warm nose, on the first page and snow on the second, model, NWS and profile rows, HRRR ending at
   48 hours and a short UKMO gap (missing coverage). Open-Meteo and NWS requests are answered locally; nothing reaches a provider.
   Checks:
   1. wide desktop (fine pointer): 48 hours a page at about 16 px a column, the next page reaches hour 72, group headings,
      legend and representation markers kept, no sideways scroll, model names whole;
   2. day names over midnight and over the first column of each page;
   3. Earlier/Later keyboard focus stays on the pager at the first and last page;
   4. missing coverage drawn as "not available" (HRRR past 48 h, the UKMO gap);
   5. a click on either page opens the profile for that hour, and the page and the selected hour survive the redraw;
   6. narrow desktop (under 700 px of strip), resize from wide to narrow, a wide touch tablet and a phone: the default
      24-hour, 28 px paging, readable cells, no sideways drag, names whole, the end reachable;
   7. the smallest phone (320 px, iPhone SE): no sideways scroll on first paint or after the charts draw, and the
      temperature chart fits its card.
   Usage: node tools/winter-ptype-strip-check.js [screenshot-dir] */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium, devices } = require('playwright');
const sim = require('../tests/fixtures/source-sim.js');
const { personal } = require('../tests/fixtures/em-profile.js');
const root = path.resolve(__dirname, '..'), shots = process.argv[2] || null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const NOW = Date.parse('2026-11-11T20:30:00Z'), H = 3600e3, DAY0 = sim.DAY0;
const CORS = { 'Access-Control-Allow-Origin': '*' };
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const file = path.resolve(root, rel || 'index.html'); if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; } try { res.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.json') ? 'application/json' : file.endsWith('.svg') ? 'image/svg+xml' : 'text/html'); res.end(fs.readFileSync(file)); } catch { res.writeHead(404).end(); } });
let failed = 0, passed = 0, browser;
const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (ok) passed++; else failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- the synthetic winter case (data index i = hours after local midnight, Wed Nov 11) ---------- */
const local = (ms) => new Date(ms - 5 * H).toISOString().slice(0, 16);
const RAIN = [22, 28], FZRA = [29, 34], SNOW = [68, 84], UKMO_GAP = [40, 45], HRRR_HOURS = 48; // data hours after local midnight Wed
const inR = (i, [a, b]) => i >= a && i <= b;
const tsfc = (i) => (i < 29 ? 4 : i < 36 ? -1.5 : i < 60 ? -2 : -4);
const zOf = (p) => 44330 * (1 - Math.pow(p / 1013.25, 0.1903)); // standard-atmosphere height (m)
function winterForecast(u) {
  const q = u.searchParams, model = q.get('models') || 'best_match', days = +q.get('forecast_days') || 5, n = days * 24;
  const hourly = (q.get('hourly') || '').split(',').filter(Boolean), time = Array.from({ length: n }, (_, i) => local(DAY0 + i * H));
  const gone = (i) => (model === 'gfs_hrrr' && i >= HRRR_HOURS) || (model === 'ukmo_seamless' && inR(i, UKMO_GAP));
  const wetAt = (i) => inR(i, RAIN) || inR(i, FZRA) || inR(i, SNOW);
  const val = (v, i) => {
    const t = tsfc(i), wet = wetAt(i), pr = wet ? 1.2 : 0;
    if (v === 'temperature_2m') return t; if (v === 'dew_point_2m') return t - 1; if (v === 'wet_bulb_temperature_2m') return t - 0.5;
    if (v === 'precipitation') return pr; if (v === 'rain') return inR(i, SNOW) ? 0 : pr; if (v === 'showers') return 0; if (v === 'snowfall') return inR(i, SNOW) ? 0.9 : 0;
    if (v === 'weather_code') return inR(i, RAIN) ? 61 : inR(i, FZRA) ? 66 : inR(i, SNOW) ? 73 : 3;
    if (v === 'surface_pressure') return 1000; if (v === 'soil_temperature_0cm') return t + 1;
    const m = v.match(/^(temperature|geopotential_height|relative_humidity)_(\d+)hPa$/); if (!m) return 0;
    const p = +m[2], z = zOf(p);
    if (m[1] === 'geopotential_height') return Math.round(z);
    if (m[1] === 'relative_humidity') return wet ? 95 : 60;
    const nose = inR(i, FZRA) && (p === 850 || p === 800) ? 2.5 : null; // a melting layer over a sub-freezing surface
    return nose ?? +(t - 6.5 * Math.max(0, z - 150) / 1000).toFixed(2);
  };
  const h = { time }, units = { time: 'iso8601' };
  hourly.forEach((v) => { h[v] = time.map((_, i) => (gone(i) ? null : +(+val(v, i)).toFixed(3))); units[v] = /temperature|dew_point/.test(v) ? '°C' : /precipitation|rain|showers/.test(v) ? 'mm' : v === 'snowfall' ? 'cm' : ''; });
  return { latitude: 39.9612, longitude: -82.9988, generationtime_ms: 1, utc_offset_seconds: -18000, timezone: 'America/New_York', timezone_abbreviation: 'EST', elevation: 150, hourly_units: units, hourly: h };
}
/* NWS gridpoint wording for the same hours (rain, freezing rain, snow); everything else from the shared simulator */
function nwsWeather(body) {
  const iso = (ms) => new Date(ms).toISOString(), vals = [];
  for (let i = 0; i < 120; i++) { const w = inR(i, RAIN) ? 'rain' : inR(i, FZRA) ? 'freezing_rain' : inR(i, SNOW) ? 'snow' : null; vals.push({ validTime: `${iso(DAY0 + i * H)}/PT1H`, value: w ? [{ coverage: 'likely', weather: w, intensity: 'light', attributes: [] }] : [{ coverage: null, weather: null, intensity: null, attributes: [] }] }); }
  body.properties.weather = { values: vals }; return body;
}

async function open(base, opts) {
  const ctx = await browser.newContext({ timezoneId: 'America/New_York', ...opts });
  const state = { errors: [] }, log = [];
  await ctx.route('**/*', async (r) => {
    const url = r.request().url(), u = new URL(url);
    if (u.origin === base) return r.continue();
    if (u.hostname === 'api.open-meteo.com' && u.pathname === '/v1/forecast') return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(winterForecast(u)) });
    if (/^(api|ensemble-api)\.open-meteo\.com$|^api\.weather\.gov$/.test(u.hostname)) {
      const a = await sim.answer(url, { alerts: { features: [] } }, NOW, log).catch(() => null);
      if (!a || a.hang) return r.fulfill({ status: 503, headers: CORS, body: '' }).catch(() => {});
      let body = a.body; if (u.hostname === 'api.weather.gov' && /^\/gridpoints\/[^/]+\/[^/]+$/.test(u.pathname) && a.status === 200) body = JSON.stringify(nwsWeather(JSON.parse(body)));
      return r.fulfill({ status: a.status, headers: { ...CORS, ...(a.headers || {}) }, contentType: 'application/json', body }).catch(() => {});
    }
    return r.fulfill({ status: 503, headers: CORS, body: '' }).catch(() => {});
  });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => state.errors.push(e.message.split('\n')[0]));
  await p.clock.install({ time: new Date(NOW - 60000) }); await p.clock.pauseAt(new Date(NOW));
  await p.addInitScript(() => { localStorage.setItem('ops_theme', JSON.stringify('light')); localStorage.setItem('fo_analytics_optout', '1'); localStorage.setItem('beta_analytics_optout', '1'); });
  return { ctx, p, state };
}
async function waitFor(p, fn, arg, ms) { const end = Date.now() + ms; let last = Date.now(); for (;;) { if (await p.evaluate(fn, arg).catch(() => false)) return true; if (Date.now() >= end) return false; await sleep(25); const now = Date.now(); await p.clock.runFor(Math.max(1, now - last)).catch(() => {}); last = now; } }
async function load(base, opts) {
  const o = await open(base, opts);
  await o.p.goto(personal(`${base}/winter.html?lat=39.9612&lon=-82.9988&name=${encodeURIComponent('Columbus, OH')}`));
  const ok = await waitFor(o.p, () => !!document.querySelector('#ptStrip .strip-cell') && !!document.querySelector('#ptCard .table-pager'), null, 40000);
  if (!ok) throw new Error('the precipitation type strip did not render');
  await o.p.locator('#ptCard').scrollIntoViewIfNeeded(); await sleep(150);
  return o;
}

/* the strip as drawn */
const measure = (p) => p.evaluate(() => {
  const sc = document.getElementById('ptStrip'), card = document.getElementById('ptCard'), nav = card.querySelector('.table-pager');
  const vis = (e) => !e.hidden && e.getBoundingClientRect().width > 0;
  const rows = [...sc.querySelectorAll('.strip-row')].filter((r) => r.children.length > 1);
  const named = rows.filter((r) => r.querySelector('.strip-name'));
  const row = (name) => named.find((r) => r.querySelector('.strip-name').textContent.trim().startsWith(name));
  const cells = (r) => (r ? [...r.querySelectorAll('.strip-cell')].filter(vis) : []);
  const first = named[0], fc = cells(first);
  const blank = (c) => /var\(--raised\)/.test(c.getAttribute('style') || '');
  const span = nav.querySelector('span').textContent, m = span.match(/(\d+)–(\d+) of (\d+) hours/);
  const sel = sc.querySelector('.strip-cell.sel:not([hidden])');
  return {
    total: first ? first.querySelectorAll('.strip-cell').length : 0, cols: fc.length, colW: fc.length ? +fc[0].getBoundingClientRect().width.toFixed(1) : 0,
    page: m ? { from: +m[1], to: +m[2], of: +m[3] } : null, span, prevDis: nav.querySelector('[data-strip-prev]').disabled, nextDis: nav.querySelector('[data-strip-next]').disabled, navHidden: nav.hidden,
    stripHs: sc.scrollWidth > sc.clientWidth + 1, hs: sc.scrollWidth > sc.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1, stripW: sc.clientWidth,
    hsWhy: `strip ${sc.scrollWidth}/${sc.clientWidth}, page ${document.documentElement.scrollWidth}/${innerWidth}` + (() => { const o = [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && getComputedStyle(e).position !== 'fixed').sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)[0]; return o ? `, widest ${o.tagName.toLowerCase()}${o.id ? '#' + o.id : ''}.${[...o.classList].join('.')} → ${Math.round(o.getBoundingClientRect().right)}` : ''; })(),
    /* a row name is whole when its own text (the model name, not a COARSE badge after it) fits */
    clipped: [...sc.querySelectorAll('.strip-name')].filter((e) => { const r = document.createRange(), t = [...e.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim()); if (!t) return false; r.selectNodeContents(t); const a = r.getBoundingClientRect(), b = e.getBoundingClientRect(); return a.right > b.right + 0.5 || a.left < sc.getBoundingClientRect().left - 0.5; }).map((e) => e.textContent.trim()),
    badgeCut: [...sc.querySelectorAll('.strip-name .ltd')].filter((e) => e.getBoundingClientRect().right > e.parentElement.getBoundingClientRect().right + 0.5).length,
    names: named.map((r) => r.querySelector('.strip-name').textContent.trim()),
    groups: [...sc.querySelectorAll('.kicker')].map((e) => e.textContent.trim()), legend: card.querySelectorAll('.legend .sw').length,
    repsens: sc.querySelectorAll('.strip-cell.rs').length, transitions: !!card.querySelector('table tbody tr'), trRows: [...((card.querySelector('table') || {}).querySelectorAll ? card.querySelector('table').querySelectorAll('tbody tr') : [])].map((tr) => tr.cells[0].innerText.replace(/\s+/g, ' ').trim()),
    days: [...sc.querySelectorAll('.strip-lab.day')].filter(vis).map((e) => e.textContent).filter(Boolean),
    firstDay: (() => { const d = [...sc.querySelectorAll('.strip-lab.day')].filter(vis)[0]; return d ? d.textContent : null; })(),
    midnights: fc.filter((c) => c.classList.contains('d0')).length,
    hrrrLate: (() => { const c = cells(row('HRRR')).filter((x) => +x.dataset.i >= 48); return { n: c.length, blank: c.filter(blank).length }; })(),
    snowShown: (() => { const h = cells(row('HRRR')), r = cells(row('RRFS')); return { hrrr: h.filter((x) => +x.dataset.i >= 68 && +x.dataset.i <= 84 && !blank(x)).length, rrfs: r.filter((x) => +x.dataset.i >= 68 && +x.dataset.i <= 84 && !blank(x)).length }; })(),
    ukmoBlankIdx: cells(row('UKMO')).filter(blank).map((c) => +c.dataset.i),
    wetIdx: cells(row('RRFS')).filter((c) => !blank(c)).map((c) => +c.dataset.i),
    sel: sel ? { i: +sel.dataset.i, title: sel.title } : null,
    when: (document.querySelector('#profPanel .when') || {}).textContent || null,
    focus: document.activeElement ? (document.activeElement.hasAttribute('data-strip-prev') ? 'earlier' : document.activeElement.hasAttribute('data-strip-next') ? 'later' : document.activeElement.id || document.activeElement.tagName) : null,
  };
});
/* the clicked cell's "Wed 4p" against the profile's "Wed Nov 11 · 4p EST" */
const sameHour = (title, when) => { const a = (title || '').match(/· (\w{3}) (\d+[ap])/i), b = (when || '').match(/^(\w{3}) \w{3} \d+ · (\d+[ap])/i); return !!a && !!b && a[1].toLowerCase() === b[1].toLowerCase() && a[2] === b[2]; };
const pageClick = async (p, which) => { await p.locator(`#ptCard [data-strip-${which}]`).click(); await sleep(120); };
const clickCell = async (p, i) => { await p.locator(`#ptStrip .strip-row .strip-cell[data-i="${i}"]:not([hidden])`).first().click(); await sleep(250); };

async function wide(base) {
  const tag = 'wide desktop 1440 px';
  const { ctx, p, state } = await load(base, { viewport: { width: 1440, height: 1000 } });
  try {
    let m = await measure(p);
    check(m.total === 72 && m.cols === 48 && m.page && m.page.from === 1 && m.page.to === 48 && m.page.of === 72 && m.colW >= 14 && m.colW <= 22, `${tag}: 48 of 72 hours on the first page at about 16 px a column (${m.cols} visible, ${m.colW} px, "${m.span}")`);
    check(!m.hs && m.clipped.length === 0 && m.badgeCut === 0, `${tag}: no sideways scroll, every model name and COARSE badge whole (strip ${m.stripW} px${m.clipped.length ? '; clipped: ' + m.clipped.join(', ') : ''}${m.badgeCut ? '; ' + m.badgeCut + ' badges cut' : ''})`);
    check(m.groups.length === 3 && /Model weather code/.test(m.groups[0]) && /NWS/.test(m.groups[1]) && /Profile type/.test(m.groups[2]) && m.legend >= 5 && m.transitions,
      `${tag}: group headings, legend and transition table kept (${m.groups.join(' | ')}; ${m.legend} legend swatches)`);
    console.log(`info ${tag}: ${m.repsens} representation-sensitive profile cells on this page`);
    check(m.trRows.length === 3 && /^HRRR/.test(m.trRows[0]) && /^7 models RRFS 3 km, GFS, ECMWF IFS, ICON, GEM, UKMO, NBM$/.test(m.trRows[1]) && m.trRows[2] === 'NWS',
      `${tag}: models whose type changes read the same share one row; HRRR (ending at 48 h) keeps its own (${m.trRows.join(' | ')})`);
    check(m.names.includes('NWS wording') && m.names.filter((n) => /HRRR/.test(n)).length >= 1, `${tag}: model, NWS and profile rows drawn (${m.names.length} rows)`);
    check(m.firstDay === 'WED' && m.days.includes('THU') && m.midnights >= 1, `${tag}: first page names its first day and each midnight (${m.days.join(', ')}; ${m.midnights} midnight columns)`);
    check(m.hrrrLate.n === 16 && m.hrrrLate.blank === 16, `${tag}: HRRR past its 48 hours drawn as not available on page 1 (${m.hrrrLate.blank} of ${m.hrrrLate.n} late HRRR hours blank)`);
    check(m.ukmoBlankIdx.length >= 6 && [40, 41, 42, 43, 44, 45].every((i) => m.ukmoBlankIdx.includes(i)), `${tag}: the UKMO gap drawn as not available (hours ${m.ukmoBlankIdx.filter((i) => i >= 40 && i <= 45).join(', ')})`);
    if (shots) await p.locator('#ptCard').screenshot({ path: path.join(shots, 'winter-ptype-desktop-page1.png') });

    /* selection on page 1: the first freezing-rain hour */
    await clickCell(p, 30); m = await measure(p);
    check(m.sel && m.sel.i === 30 && m.page.from === 1 && sameHour(m.sel.title, m.when), `${tag}: a click on page 1 opens the profile for that hour and keeps it after the redraw (${m.sel && m.sel.title.split(' · ').slice(0, 2).join(' · ')} → "${m.when}")`);

    /* Later: the next page reaches the end; focus stays on the pager */
    await p.locator('#ptCard [data-strip-next]').focus(); await p.keyboard.press('Enter'); await sleep(150); m = await measure(p);
    check(m.page.to === 72 && m.page.of === 72 && m.cols === 48 && m.nextDis && !m.prevDis, `${tag}: Later reaches hour 72 ("${m.span}")`);
    check(m.focus === 'earlier', `${tag}: at the last page focus moves from the disabled Later to Earlier (focus: ${m.focus})`);
    check(m.firstDay === 'THU' || m.firstDay === 'FRI', `${tag}: the second page names the day over its first column (${m.firstDay}; ${m.days.join(', ')})`);
    check(m.hrrrLate.n === m.hrrrLate.blank && m.hrrrLate.n >= 40 && m.snowShown.hrrr === 0 && m.snowShown.rrfs === 17, `${tag}: page 2 shows the snow in RRFS (${m.snowShown.rrfs} of 17 hours) and HRRR past 48 hours as not available (${m.hrrrLate.blank} of ${m.hrrrLate.n} blank)`);

    /* selection on page 2: a snow hour; the page and the hour survive the redraw */
    await clickCell(p, 72); m = await measure(p);
    check(m.sel && m.sel.i === 72 && m.page.to === 72 && sameHour(m.sel.title, m.when), `${tag}: a click on page 2 opens that hour's profile and stays on page 2 (${m.sel && m.sel.title.split(' · ').slice(0, 2).join(' · ')} → "${m.when}", "${m.span}")`);
    if (shots) { await p.locator('#ptCard').screenshot({ path: path.join(shots, 'winter-ptype-desktop-page2-selected.png') }); }

    /* back with Earlier: focus moves to Later at the first page */
    await p.locator('#ptCard [data-strip-prev]').focus(); await p.keyboard.press('Enter'); await sleep(150); m = await measure(p);
    check(m.page.from === 1 && m.prevDis && m.focus === 'later', `${tag}: Earlier returns to hour 1 and focus moves to Later (focus: ${m.focus}, "${m.span}")`);

    /* resize to a narrow window: default paging, the selected hour still in view */
    await pageClick(p, 'next'); m = await measure(p); const pick = m.wetIdx[m.wetIdx.length - 1]; await clickCell(p, pick);
    /* the page clock is paused, and Chart.js redraws on an animation frame: let it run so the plume chart can follow the resize */
    await p.setViewportSize({ width: 600, height: 1000 }); await sleep(200); await p.clock.runFor(1000); await sleep(200); m = await measure(p);
    check(m.cols <= 24 && m.colW >= 26 && !m.stripHs && m.sel && m.sel.i === pick && m.clipped.length === 0, `wide → 600 px resize: default paging, no sideways drag in the strip, the selected hour still shown (${m.cols} visible at ${m.colW} px, selected ${m.sel && m.sel.i} of ${pick}, "${m.span}"${m.clipped.length ? ', clipped: ' + m.clipped.join(', ') : ''})`);
    check(!m.hs, `wide → 600 px resize: the page fits the window (${m.hsWhy})`);
    check(!state.errors.length, `${tag}: no script errors ${state.errors.join('; ')}`);
  } catch (e) { check(false, `${tag}: ${e.message.split('\n')[0]}`); }
  await ctx.close();
}

async function standard(base, tag, opts, shot) {
  const { ctx, p, state } = await load(base, opts);
  try {
    let m = await measure(p);
    check(m.total === 72 && m.cols <= 24 && m.colW >= 26 && m.page.of === 72, `${tag}: default paging, readable cells (${m.cols} visible at ${m.colW} px, "${m.span}")`);
    /* the first precipitation (rain from 10 PM Wed, hour 7 of the strip, which starts at 4 PM) opens in the page's second
       column when the default page would leave it in its last two columns: short phone pages open on the weather */
    const FIRST_WET = 7, lastCol = m.page.from + m.cols - 1;
    check(FIRST_WET >= m.page.from && FIRST_WET <= lastCol - 2 && (m.page.from === 1 || m.page.from === FIRST_WET - 1), `${tag}: the first page opens on the precipitation, not in its last two columns ("${m.span}")`);
    check(!m.hs && m.clipped.length === 0 && m.badgeCut === 0, `${tag}: no sideways drag, every model name and COARSE badge whole (strip ${m.stripW} px${m.clipped.length ? '; clipped: ' + m.clipped.join(', ') : ''}${m.badgeCut ? '; ' + m.badgeCut + ' badges cut' : ''})`);
    if (shot && shots) await p.locator('#ptCard').screenshot({ path: path.join(shots, shot) });
    let guard = 0; while (!m.nextDis && guard++ < 20) { await pageClick(p, 'next'); m = await measure(p); }
    check(m.page.to === 72 && !m.hs, `${tag}: Later reaches hour 72 (${guard} pages, "${m.span}")`);
    const wet = m.wetIdx.find((i) => i >= 68); if (wet != null) { await clickCell(p, wet); m = await measure(p); }
    check(wet != null && m.sel && m.sel.i === wet && m.page.to === 72 && sameHour(m.sel.title, m.when), `${tag}: a tap on the last page opens that hour's profile and stays there (${m.sel && m.sel.title.split(' · ').slice(0, 2).join(' · ')} → "${m.when}")`);
    check(!state.errors.length, `${tag}: no script errors ${state.errors.join('; ')}`);
  } catch (e) { check(false, `${tag}: ${e.message.split('\n')[0]}`); }
  await ctx.close();
}

/* 7: the smallest phone width; the page must not scroll sideways before or after the charts draw */
async function smallPhone(base) {
  const tag = 'smallest phone 320 px (iPhone SE)';
  const ctx = await browser.newContext({ timezoneId: 'America/New_York', ...devices['iPhone SE'] }), p = await ctx.newPage();
  const over = () => ({ page: document.documentElement.scrollWidth, w: document.documentElement.clientWidth, chart: (() => { const c = document.getElementById('tChart'), b = c && c.closest('.chartbox'); return c ? { right: Math.round(c.getBoundingClientRect().right), box: Math.round(b.getBoundingClientRect().right) } : null; })() });
  try {
    await p.route('**/*', (r) => (r.request().url().startsWith(base) ? r.continue() : r.abort()));
    await p.goto(personal(base + '/winter.html'), { waitUntil: 'load' });
    const first = await p.evaluate(over);
    check(first.page <= first.w + 1 && first.chart && first.chart.right <= first.chart.box + 1, `${tag}: no sideways scroll on first paint (page ${first.page}/${first.w}, chart right ${first.chart && first.chart.right} in a card ending ${first.chart && first.chart.box})`);
  } catch (e) { check(false, `${tag} first paint: ${e.message.split('\n')[0]}`); }
  await ctx.close();
  const { ctx: c2, p: p2, state } = await load(base, devices['iPhone SE']);
  try {
    const m = await measure(p2), after = await p2.evaluate(over);
    check(!m.hs && after.page <= after.w + 1 && after.chart && after.chart.right <= after.chart.box + 1, `${tag}: no sideways scroll with data and charts drawn (${m.hsWhy}; chart right ${after.chart && after.chart.right} in a card ending ${after.chart && after.chart.box})`);
    if (shots) await p2.screenshot({ path: path.join(shots, 'winter-320-phone.png'), fullPage: true });
    check(!state.errors.length, `${tag}: no script errors ${state.errors.join('; ')}`);
  } catch (e) { check(false, `${tag}: ${e.message.split('\n')[0]}`); }
  await c2.close();
}

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch();
  try {
    await wide(base);
    await standard(base, 'narrow desktop 720 px', { viewport: { width: 720, height: 1000 } });
    await standard(base, 'touch tablet 1366 px (iPad Pro 11 landscape)', devices['iPad Pro 11 landscape']);
    await standard(base, 'phone (iPhone 13)', devices['iPhone 13'], 'winter-ptype-phone.png');
    await smallPhone(base);
  } catch (e) { check(false, e.stack || String(e)); }
  await browser.close(); server.close();
  console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
})();
