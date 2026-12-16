#!/usr/bin/env node
/* Offline reliability check: Event Manager and Model Blend against a simulated weather-data network.
   One model, several and all failing (HTTP 429/500, timeouts), recovery, partial/null hours and shorter
   horizons, cached guidance then a failed refresh, NWS forecast or alerts down, and venue switches while
   requests are pending. Pages and engines are the real ones; only the network answers are synthetic.
   Usage: node tools/source-failure-check.js [screenshot-dir] */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const sim = require('../tests/fixtures/source-sim.js');
const root = path.resolve(__dirname, '..'), shots = process.argv[2] || null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const NOW = Date.parse('2026-11-11T20:30:00Z'), H = 3600e3;
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const file = path.resolve(root, rel || 'index.html'); if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; } try { res.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.json') ? 'application/json' : 'text/html'); res.end(fs.readFileSync(file)); } catch { res.writeHead(404).end(); } });
let failed = 0, browser;
const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Retry-After' };
const GEO = { results: [{ name: 'Columbus', latitude: sim.VENUES.cmh.lat, longitude: sim.VENUES.cmh.lon, country_code: 'US', admin1: 'Ohio', timezone: 'America/New_York', population: 900000 }] };
const EVENT = { id: 'ev_sim', name: 'Synthetic Riverfront Night', loc: { name: sim.VENUES.cvg.name, lat: sim.VENUES.cvg.lat, lon: sim.VENUES.cvg.lon }, tz: 'America/New_York',
  times: { setup: '2026-11-12T12:00', gates: '2026-11-12T16:30', start: '2026-11-12T17:00', end: '2026-11-12T22:00', teardown: '2026-11-13T00:00' }, gust: 25 };

async function open(base, { phone = false, theme = 'light' } = {}) {
  const ctx = await browser.newContext({ viewport: { width: phone ? 390 : 1280, height: phone ? 760 : 960 }, timezoneId: 'America/New_York' });
  const state = { scenario: {}, log: [], errors: [] };
  await ctx.route('**/*', async (r) => {
    const url = r.request().url(), u = new URL(url);
    if (u.origin === base) return r.continue();
    if (u.hostname === 'geocoding-api.open-meteo.com') return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(GEO) });
    if (/^(api|ensemble-api)\.open-meteo\.com$|^api\.weather\.gov$/.test(u.hostname)) {
      const a = await sim.answer(url, state.scenario, state.now || NOW, state.log).catch(() => null);
      if (!a) return r.fulfill({ status: 404, headers: CORS, body: '' });
      if (a.hang) return; // never answers: the page's own timeout has to cope
      return r.fulfill({ status: a.status, headers: { ...CORS, ...(a.headers || {}) }, contentType: 'application/json', body: a.body }).catch(() => {});
    }
    return r.fulfill({ status: 200, headers: CORS, body: '', contentType: u.pathname.endsWith('.js') ? 'application/javascript' : 'text/plain' });
  });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => state.errors.push(e.message));
  /* the page clock is paused at NOW and moves only in this check's own steps: an explicit fastForward, or a wait below
     (pass, waitFor, settled), which runs it forward by the real time that wait took. clock.install alone also lets the
     clock follow real time, and in Playwright 1.48 (the version CI installs) that real-time sync can run at the same
     moment as fastForward or runFor; whichever finishes last sets the clock, so it can step back by a fraction of a
     second. A Retry-After the page remembered at one clock reading could then still be pending when its own retry timer
     fired at an earlier one, and the retry was not sent. Paused, the clock only moves forward, one step at a time. */
  await p.clock.install({ time: new Date(NOW - 60000) });
  await p.clock.pauseAt(new Date(NOW));
  await p.addInitScript((t) => { localStorage.setItem('ops_theme', JSON.stringify(t)); localStorage.setItem('fo_analytics_optout', '1'); }, theme);
  return { ctx, p, state };
}
/* the hourly charts are under the "Hour by hour" details group: open it before using them */
const openHourly = (p) => p.evaluate(() => { const s = document.getElementById('evChartsSec'); if (s) s.scrollIntoView(); }); // the hourly charts are on the page (not under "More details")
const text = (p, sel) => p.evaluate((q) => document.querySelector(q)?.textContent || '', sel).catch(() => '');
/* waits that move the paused page clock forward in step with real time, so the simulated network's real delays keep
   their place against the page's own timers. runFor rethrows a page timer's exception; it is printed, not fatal, as it
   was when real time ran those timers */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = async (p, ms) => { await p.clock.runFor(Math.max(1, Math.round(ms))).catch((e) => console.log('note: a page timer threw: ' + String(e.message || e).split('\n')[0])); };
async function pass(p, ms) { const end = Date.now() + ms; let last = Date.now(); while (Date.now() < end) { await sleep(Math.min(25, end - Date.now())); const now = Date.now(); await step(p, now - last); last = now; } }
async function waitFor(p, fn, arg, ms) { const end = Date.now() + ms; let last = Date.now();
  for (;;) { if (await p.evaluate(fn, arg).catch(() => false)) return true; if (Date.now() >= end) return false; await sleep(25); const now = Date.now(); await step(p, now - last); last = now; } }
const settled = async (p, ms = 30000) => { if (!(await waitFor(p, () => { const d = document.getElementById('decision')?.textContent || ''; return document.body.dataset.loaded || /could not be loaded|slow to answer|ended|pending|needs confirmation/i.test(d); }, null, ms))) throw new Error(`settled: timeout ${ms}ms exceeded`); };
const requests = (st, host) => st.log.filter((x) => !host || x.host === host).length;

/* the failure checks below are about what a page says when there is no kept copy to fall back on, so they clear the
   kept copies (ops_bk:) along with the tab's short cache; backupChecks covers the kept copies themselves */
const clearCaches = () => { sessionStorage.clear(); Object.keys(localStorage).filter((k) => k.startsWith('ops_bk:')).forEach((k) => localStorage.removeItem(k)); };
async function eventChecks(base) {
  const { ctx, p, state } = await open(base);
  await p.goto(base + '/event-beta.html'); await settled(p);
  await p.evaluate((e) => window.EventStore.saveEvent(e), EVENT);
  await p.goto(base + '/event-beta.html?ev=ev_sim'); await settled(p);
  const all = (await text(p, '#sourceCoverage')).match(/(\d+) of (\d+)/);
  check(all && all[1] === all[2], 'event: all simulated sources answer and all are counted (' + (all && all[0]) + ')');
  const total = all ? +all[2] : 0;
  check(await p.locator('#sourceCoverage [data-support]').count()===1, 'event: shared guidance support panel renders');

  /* ---- one model rate-limited ---- */
  state.scenario = { forecast: { gfs_seamless: { status: 429 } } };
  await p.goto(base + '/event-beta.html?ev=ev_sim'); await p.evaluate(clearCaches); await p.reload(); await settled(p);
  let cov = await text(p, '#sourceCoverage'), line = await text(p, '#blendLine');
  check(await p.locator('#sourceCoverage [data-support]').getAttribute('data-support')==='Limited coverage','event: rate limit leaves support limited, not improving weather');
  check(cov.includes(`${total - 1} of ${total}`) && /GFS/.test(cov), 'event: one rate-limited model is excluded from the count and named');
  check(/GFS \(request failed[^)]*429/.test(line), 'event: the blend line records the provider status for the missing model (HTTP 429)');

  /* ---- several missing: two HTTP 500s and an ensemble timeout ---- */
  state.scenario = { forecast: { ecmwf_ifs025: { status: 500 }, ncep_nbm_conus: { status: 500 } }, ensemble: { gfs025: { hang: true } } };
  await p.evaluate(clearCaches); await p.reload(); await settled(p, 45000);
  cov = await text(p, '#sourceCoverage'); line = await text(p, '#blendLine');
  check(cov.includes(`${total - 3} of ${total}`) && /ECMWF IFS/.test(cov) && /NBM/.test(cov) && /GEFS/.test(cov), 'event: several missing sources are excluded and each is named (' + (cov.match(/\d+ of \d+/) || [''])[0] + ')');
  check(/ECMWF IFS \(request failed[^)]*500/.test(line) && /NBM \(request failed[^)]*500/.test(line), 'event: HTTP 500 failures are recorded per model');

  /* ---- everything fails: never an all-clear, never the previous briefing ---- */
  state.scenario = {}; await p.evaluate(clearCaches); await p.reload(); await settled(p);
  const before = await text(p, '#evCharts');
  check(before.length > 0, 'event: baseline hourly charts are drawn');
  state.scenario = { forecast: { '*': { status: 500 } } };
  await p.evaluate(clearCaches); await p.locator('#bxRefresh').click(); await settled(p);
  let dec = await text(p, '#decision');
  check(!/No weather concern|all clear/i.test(dec) && /slow to answer|could not be loaded/i.test(dec), 'event: all models failing never reads as an all-clear (' + dec + ')');
  check(!(await text(p, '#evCharts')).trim() && !(await text(p, '#nwsEv')).trim() && !(await p.locator('#printView').innerHTML()).trim(), 'event: the previous briefing\'s charts, NWS block and printout are cleared while guidance is unavailable');
  await p.clock.fastForward(21000); await settled(p);
  await waitFor(p, () => /could not be loaded/i.test(document.getElementById('decision').textContent), null, 15000);
  dec = await text(p, '#decision');
  check(/could not be loaded/i.test(dec), 'event: one bounded automatic retry, then a plain failure');
  const n0 = requests(state, 'api.open-meteo.com'); await p.clock.fastForward(180000); await pass(p, 500);
  check(requests(state, 'api.open-meteo.com') === n0, 'event: no further automatic retries after the bounded one');

  /* ---- provider retry guidance: Retry-After 45 s is respected, not the fixed 20 s ---- */
  state.scenario = { forecast: { '*': { status: 429, retryAfter: 45 } } };
  await p.evaluate(clearCaches); await p.locator('#bxRefresh').click(); await settled(p);
  const n1 = requests(state, 'api.open-meteo.com');
  await p.clock.fastForward(25000); await pass(p, 500);
  check(requests(state, 'api.open-meteo.com') === n1, 'event: no automatic retry before the provider\'s Retry-After (45 s)');
  check(/45 seconds|in 45/.test(await text(p, '#keys')), 'event: the wait follows the provider\'s guidance (' + (await text(p, '#keys')) + ')');
  state.scenario = {};
  await p.clock.fastForward(21000); await settled(p);
  await waitFor(p, () => document.body.dataset.loaded, null, 20000);
  check(requests(state, 'api.open-meteo.com') > n1 && !!(await p.evaluate(() => document.body.dataset.loaded)), 'event: retries after Retry-After and recovers');

  /* ---- recovery keeps the selected hour and clears obsolete errors ---- */
  const hour = Date.parse('2026-11-12T23:00:00Z');
  await openHourly(p); await pass(p, 200);
  await p.locator(`#evCharts [data-variable=pop] [data-hour="${hour}"]`).click();
  check(await p.evaluate((h) => +document.body.dataset.selected === h, hour), 'event: an hour can be selected');
  state.scenario = { forecast: { '*': { status: 500 } } }; await p.evaluate(clearCaches); await p.locator('#bxRefresh').click(); await settled(p);
  state.scenario = {}; await p.evaluate(clearCaches); await p.locator('#bxRefresh').click(); await settled(p);
  await waitFor(p, () => document.body.dataset.loaded, null, 20000);
  dec = await text(p, '#decision');
  check(!/slow to answer|could not be loaded/i.test(dec) && !/Try/.test(await text(p, '#keys')), 'event: recovery clears the obsolete failure message');
  check(await p.evaluate((h) => +document.body.dataset.selected === h && document.querySelector('#evCharts [aria-pressed=true]')?.dataset.hour === String(h), hour), 'event: recovery keeps the selected event hour');
  check(/Synthetic Riverfront Night/.test(await text(p, '#evName')), 'event: recovery keeps the selected event');

  /* ---- cached guidance keeps its original time; a failed refresh after it expires is not shown as fresh ---- */
  state.scenario = {}; await p.evaluate(clearCaches); await p.locator('#bxRefresh').click(); await settled(p);
  const firstAt = await p.evaluate(() => Date.now());
  await p.clock.fastForward(10 * 60e3); state.scenario = { forecast: { '*': { status: 500 } } };
  await p.locator('#bxRefresh').click(); await settled(p);
  const upd = await text(p, '#bxUpd'), stamp = new Date(firstAt).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
  check(await p.evaluate(() => !!document.body.dataset.loaded), 'event: guidance still within its cache window is reused when a refresh fails');
  check(upd.includes(stamp) && /saved|cached/i.test(upd), `event: reused guidance shows its original retrieval time and says it is a saved copy (${upd})`);
  /* no kept copy here (eventBackupChecks covers the labelled backup): an expired cache plus a failed refresh is a failure */
  await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('ops_bk:')).forEach((k) => localStorage.removeItem(k)));
  await p.clock.fastForward(10 * 60e3); await p.locator('#bxRefresh').click(); await settled(p);
  dec = await text(p, '#decision');
  check(/slow to answer|could not be loaded/i.test(dec), 'event: expired cache plus a failed refresh is reported as unavailable, not as current guidance');
  state.scenario = {}; await p.clock.fastForward(21000); await settled(p);
  await waitFor(p, () => document.body.dataset.loaded, null, 20000);
  check(!!(await p.evaluate(() => document.body.dataset.loaded)) && !/saved/i.test(await text(p, '#bxUpd')), 'event: recovery replaces the failure with fresh guidance');

  /* ---- NWS forecast and alerts down, models fine ---- */
  state.scenario = { nws: { status: 503 }, alerts: { status: 500 } };
  await p.evaluate(() => { sessionStorage.clear(); Object.keys(localStorage).filter((k) => k.startsWith('ops_bk:')).forEach((k) => localStorage.removeItem(k)); Object.keys(localStorage).filter((k) => k.startsWith('ops_nwspt')).forEach((k) => localStorage.removeItem(k)); });
  await p.locator('#bxRefresh').click(); await settled(p);
  check(!/Official NWS forecast/.test(await text(p, '#nwsEv')) && !/Official NWS forecast/.test(await p.evaluate(() => document.getElementById('lead').innerText)), 'event: the NWS forecast outage is a source error: it is not shown in the weather summary');
  check(/NWS point forecast/.test(await text(p, '#sourceCoverage')), 'event: the NWS point forecast is not counted as an available source');
  check(/alerts could not be checked/i.test(await text(p, '#alertsStatus')) && !/no watch, warning or advisory/.test(await text(p, '#alertsStatus')) && await p.evaluate(() => document.getElementById('leadUrgent').hidden && !document.getElementById('detail').open && !!document.getElementById('alertsStatus').closest('#detail')),
    'event: an alert-check failure is stated in Sources and model details (never as "none"), with no alert-style banner');
  check(await p.evaluate(() => !!document.body.dataset.loaded), 'event: model guidance still produces a briefing without NWS');
  await p.evaluate(() => scrollTo(0, 0));
  if (shots) await p.screenshot({ path: path.join(shots, 'source-failure-nws-down-desktop-light.png') });
  await p.setViewportSize({ width: 390, height: 760 }); await p.locator('#bxTheme').click(); await p.evaluate(() => scrollTo(0, 0));
  check(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'event: phone layout with the alert notice has no horizontal overflow');
  if (shots) await p.screenshot({ path: path.join(shots, 'source-failure-nws-down-phone-dark.png') });
  await p.locator('#bxTheme').click(); await p.setViewportSize({ width: 1280, height: 960 });
  state.scenario = {}; await p.evaluate(clearCaches); await p.locator('#bxRefresh').click(); await settled(p);
  check(!/could not be checked/i.test(await text(p, '#alertsStatus')) && /no watch, warning or advisory in effect/.test(await text(p, '#alertsStatus')), 'event: a recovered alert check replaces the failure with "none in effect"');

  /* ---- partial hours and a shorter horizon: missing never becomes zero; every view agrees ---- */
  const gapFrom = 24 + 17, gapTo = 24 + 20; // Nov 12, 5 PM to 8 PM local: the event phase
  state.scenario = { forecast: { '*': { nullFrom: [gapFrom, gapTo], nullVars: ['precipitation_probability'] }, gfs_hrrr: { hoursAvailable: 30 } }, ensemble: { '*': { nullFrom: [gapFrom, gapTo] } } };
  await p.evaluate(clearCaches); await p.locator('#bxRefresh').click(); await settled(p);
  const gapHour = sim.DAY0 + (gapFrom + 1) * H;
  await openHourly(p); await pass(p, 200);
  await p.locator(`#evCharts [data-variable=pop] [data-hour="${gapHour}"]`).click();
  check((await text(p, '#evCharts [data-value=pop]')).trim() === 'No data', 'event: an hour with no rain-chance guidance shows "No data" on the chart, not 0%');
  check(await p.evaluate((ms) => { const g = document.querySelector(`#evCharts [data-variable=pop] [data-hour="${ms}"]`), c = document.querySelector(`#evGrid [data-ms="${ms}"]`);
    return !!g && !/\b0%/.test(g.getAttribute('aria-label') || '') && /No data/.test(g.getAttribute('aria-label') || '') && (!c || !/\b0%/.test(c.textContent)); }, gapHour), 'event: the selected hour (chart and data table) never turns the missing chance into 0%');
  /* the printout has no phase table; each phase's peak in the printed hourly table must equal its card's peak */
  const agree = await p.evaluate(() => { const cards = [...document.querySelectorAll('#phases .bx-phase[data-phase]')].map((c) => ({ label: c.querySelector('.nm').childNodes[0].textContent.trim(), peak: c.querySelector('[data-peak]').textContent.trim() }));
    window.dispatchEvent(new Event('beforeprint'));
    const rows = [...document.querySelectorAll('#printView .pv-hours tbody tr')].map((tr) => ({ phase: tr.children[1].textContent, pop: tr.querySelector('[data-pop]').textContent.trim() }));
    const pr = cards.map((c) => { const v = rows.filter((r) => r.phase.includes(c.label)).map((r) => r.pop).filter((x) => /%$/.test(x)); return v.length ? v.reduce((a, b) => ((/^<5%$/.test(b) ? 2.5 : parseFloat(b)) > (/^<5%$/.test(a) ? 2.5 : parseFloat(a)) ? b : a)) : '—'; });
    return { card: cards.map((c) => c.peak), pr }; });
  check(agree.card.length > 0 && JSON.stringify(agree.card) === JSON.stringify(agree.pr), 'event: phase cards and printout show the same peak rain chances (' + agree.card.join(',') + ' / ' + agree.pr.join(',') + ')');
  const reach = await text(p, '#sourceCoverage');
  check(/HRRR/.test(reach) && /reach|event hours/i.test(reach), 'event: a model whose horizon ends before the event is not counted as contributing (' + reach + ')');
  await ctx.close();
}

async function historyChecks(base) {
  /* "Since your last briefing" never reads a lost source as better weather */
  const { ctx, p, state } = await open(base);
  await p.goto(base + '/event-beta.html'); await settled(p);
  await p.evaluate((e) => window.EventStore.saveEvent(e), { ...EVENT, loc: { name: sim.VENUES.cmh.name, lat: sim.VENUES.cmh.lat, lon: sim.VENUES.cmh.lon }, gust: 25 });
  await p.goto(base + '/event-beta.html?ev=ev_sim'); await settled(p);
  await p.clock.fastForward(2 * H);
  // the wet, windy contributors fail; what is left is drier and calmer only because it is different guidance
  state.scenario = { forecast: { ecmwf_ifs025: { status: 500 }, gfs_seamless: { status: 429 }, ncep_nbm_conus: { hang: true } } };
  await p.evaluate(clearCaches); await p.reload(); await settled(p, 45000);
  const t = await text(p, '#briefUpdate');
  check(!/Improved|Better:|no longer|fell from|below your/i.test(t), 'history: losing sources never reads as improving weather (' + t.replace(/\s+/g, ' ').slice(0, 120) + ')');
  check(/source coverage changed/i.test(t), 'history: the summary says source coverage changed');
  await ctx.close();
}

async function raceChecks(base) {
  /* Event Manager: a slow answer for the previous venue cannot replace the new one */
  { const { ctx, p, state } = await open(base);
    state.scenario = { delay: { cvg: 3500 }, alerts: (u, v) => v === 'cvg' ? { features: [{ id: 'a1', properties: { event: 'Wind Advisory', headline: 'Synthetic', onset: '2026-11-11T18:00:00Z', ends: '2026-11-13T06:00:00Z', status: 'Actual', messageType: 'Alert', '@id': 'a1' } }] } : {} };
    await p.goto(base + '/event-beta.html'); await settled(p, 30000);
    check(/Wind Advisory/.test(await text(p, '#leadUrgent')), 'race: the first venue\'s alert is shown for it, in the banner');
    state.scenario = { delay: { cvg: 4000, cmh: 1500 }, alerts: state.scenario.alerts };
    await p.locator('#bxRefresh').click(); await pass(p, 200);
    const inp = p.locator('#picker input'); await inp.fill('Columbus'); await waitFor(p, () => [...document.querySelectorAll('#picker [role=option]')].some((o) => /Columbus/.test(o.textContent)), null, 5000); await p.locator('#picker [role=option]:has-text("Columbus")').first().click({ timeout: 5000 });
    await pass(p, 400);
    check(!/Wind Advisory/.test(await text(p, '#leadUrgent')) && await p.evaluate(() => document.getElementById('leadUrgent').hidden), 'race: the previous venue\'s alert disappears as soon as the venue changes');
    await waitFor(p, () => /Columbus/.test(document.body.dataset.loaded || ''), null, 20000);
    await pass(p, 5000);
    const s = await p.evaluate(() => ({ loaded: document.body.dataset.loaded, place: document.body.dataset.place, office: document.body.dataset.office, name: document.getElementById('evVenue').textContent }));
    check(/Columbus/.test(s.loaded) && /Columbus/.test(s.place) && /Columbus/.test(s.name), 'race: the newer venue stays selected after the slow answer for the old one arrives (' + JSON.stringify(s) + ')');
    check(!/Wind Advisory/.test(await text(p, '#leadUrgent')), 'race: a late alert answer for the old venue is not shown for the new one');
    check(state.errors.length === 0, 'race: no script errors ' + state.errors.join('; '));
    await ctx.close(); }
  /* Model Blend: the same */
  { const { ctx, p, state } = await open(base);
    state.scenario = { delay: { cvg: 2500 } };
    await p.goto(base + '/blend.html');
    await pass(p, 300);
    await p.locator('#locPreset').selectOption({ label: 'Columbus, OH' }).catch(async () => { const v = await p.locator('#locPreset option', { hasText: 'Columbus' }).first().getAttribute('value'); await p.locator('#locPreset').selectOption(v); });
    await waitFor(p, () => /grid 82,70/.test(document.getElementById('runMsg')?.textContent || ''), null, 20000);
    // the old point's answers (each delayed, several in sequence) land well after the new point's; wait them out
    await waitFor(p, () => !document.getElementById('runBtn').disabled, null, 30000);
    await pass(p, 12000);
    const old = state.log.filter((x) => x.venue === 'cvg').length;
    const m = await text(p, '#runMsg');
    check(old > 0, 'race: the old point was still being requested when the new one was chosen (' + old + ' requests)');
    check(/grid 82,70/.test(m) && !/grid 36,37/.test(m), 'race: Model Blend keeps the newly selected location when the old request finishes later (' + m.slice(-60) + ')');
    check(state.errors.length === 0, 'blend: no script errors ' + state.errors.join('; '));
    await ctx.close(); }
}

async function blendChecks(base) {
  for (const [label, scenario] of [['one model 429', { forecast: { gfs_seamless: { status: 429 } } }], ['all models 500', { forecast: { '*': { status: 500 } }, ensemble: { '*': { status: 500 } } }], ['all models 429', { forecast: { '*': { status: 429 } }, ensemble: { '*': { status: 429 } } }], ['all models unreachable', { forecast: { '*': { hang: true } }, ensemble: { '*': { hang: true } } }], ['NWS down', { nws: { status: 503 }, alerts: { status: 500 } }]]) {
    const { ctx, p, state } = await open(base); state.scenario = scenario;
    await p.goto(base + '/blend.html');
    await waitFor(p, () => !document.getElementById('runBtn')?.disabled && /models|Couldn't/.test(document.getElementById('runMsg')?.textContent || ''), null, 40000);
    const m = await text(p, '#runMsg');
    if (label === 'one model 429') check(/GFS: request failed \(HTTP 429\)/.test(m), 'blend: a rate-limited model is named with its HTTP status (' + m.slice(0, 160) + ')');
    if (label === 'all models unreachable') check(/Couldn't reach Open-Meteo/.test(m), 'blend: requests that never answer are reported as unreachable (' + m.slice(0, 100) + ')');
    if (label === 'all models 429') { check(/limiting requests/i.test(m) && /HTTP 429/.test(m) && !/connection/i.test(m), 'blend: every model rate-limited is reported as provider rate limiting (HTTP 429), not as a connection problem (' + m.slice(0, 140) + ')'); check(!/No (additional )?flags|all clear/i.test(await text(p, '#next48HeadsUp')), 'blend: no all-clear while every model is rate-limited'); }
    if (label === 'all models 500') { check(/error for every model \(HTTP 500\)/.test(m) && !/connection/i.test(m), 'blend: all models failing says so, naming the provider error rather than the connection (' + m.slice(0, 120) + ')'); check(!/No (additional )?flags|all clear/i.test(await text(p, '#next48HeadsUp')), 'blend: no all-clear while every model is down'); }
    if (label === 'all models 500') { const o = await p.evaluate(() => { const h = document.getElementById('nwsOnly'); return h && !h.hidden ? { t: h.textContent, rows: h.querySelectorAll('tbody tr').length } : null; });
      check(o && /NWS only/.test(o.t) && /Showing 0 of \d+ days from the models/.test(o.t) && /HTTP|answer/.test(o.t) && o.rows >= 3, 'blend: with every model down, the NWS forecast fills the days in its own table labelled NWS only (' + (o ? o.rows + ' rows; ' + o.t.slice(0, 120) : 'not shown') + ')'); }
    if (label === 'one model 429') check(await p.evaluate(() => { const h = document.getElementById('nwsOnly'); return !h || h.hidden; }), 'blend: no NWS-only table while the models cover every requested day');
    if (label === 'NWS down') { check(/NWS unavailable/.test(m), 'blend: NWS outage is named while models load'); check(/NWS alert check unavailable/.test(await text(p, '#next48HeadsUp')), 'blend: alert-check failure is stated'); }
    if(!/^all models/.test(label)){
      check(await p.locator('#guidanceSupport [data-support]').count()===1, `blend (${label}): shared coverage and agreement panel renders`);
    }
    if(label==='one model 429'){
      const before=await p.locator('#guidanceSupport .fs-window').innerText();
      await p.locator('#hgRange').getByRole('tab',{name:'48 H',exact:true}).click();
      check((await p.locator('#guidanceSupport .fs-window').innerText())!==before,'blend: support follows the selected 48-hour window');
      const supportWindow=await p.locator('#guidanceSupport .fs-window').innerText();
      await p.clock.fastForward(50*60e3);
      check((await p.locator('#guidanceSupport .fs-window').innerText())===supportWindow,'blend: refreshing age does not shift support away from the displayed hourly grid');
      await p.locator('#hgRange').getByRole('tab',{name:'CUSTOM',exact:true}).click();
      await p.locator('#hgFrom').fill('2026-11-12T12:00');await p.locator('#hgTo').fill('2026-11-12T18:00');await p.locator('#hgApply').click();
      check((await p.locator('#guidanceSupport').textContent()).includes('6/6 hours'),'blend: custom six-hour support counts the same six forecast hours');
    }
    check(state.errors.length === 0, `blend (${label}): no script errors ` + state.errors.join('; '));
    await ctx.close();
  }
}

/* the primary backup: the last good copy of each model (kept in this browser up to 12 hours) stands in when Open-Meteo fails */
async function backupChecks(base) {
  const { ctx, p, state } = await open(base);
  await p.goto(base + '/blend.html');
  await waitFor(p, () => !document.getElementById('runBtn')?.disabled && /models/.test(document.getElementById('runMsg')?.textContent || ''), null, 40000);
  const rows0 = await p.locator('#daily tbody tr').count(), days0 = await p.evaluate(() => [...document.querySelectorAll('#daily tbody tr')].map((r) => r.cells[0]?.textContent.trim().slice(0, 12)).join('|'));
  check(await p.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('ops_bk:'))), 'backup: a good model answer is kept in this browser');
  state.scenario = { forecast: { '*': { status: 503 } }, ensemble: { '*': { status: 503 } } };
  await p.evaluate(() => sessionStorage.clear()); await p.clock.fastForward(3 * 3600e3); await p.reload();
  await waitFor(p, () => !document.getElementById('runBtn')?.disabled && /models|Couldn't/.test(document.getElementById('runMsg')?.textContent || ''), null, 40000);
  const chip = await p.evaluate(() => document.querySelector('.chip, #chip, [data-chip]')?.textContent || document.body.textContent.match(/BACKUP DATA[^\n]{0,20}/)?.[0] || '');
  const rows1 = await p.locator('#daily tbody tr').count();
  check(/BACKUP DATA/.test(chip), 'backup: the status chip says BACKUP DATA while kept copies stand in (' + chip.slice(0, 40) + ')');
  const days1 = await p.evaluate(() => [...document.querySelectorAll('#daily tbody tr')].map((r) => r.cells[0]?.textContent.trim().slice(0, 12)).join('|'));
  /* the clock moved 3 hours into the evening, so today's row is folded away by design; every later day must still be there */
  const later = (d) => d.split('|').filter((x) => /^▸/.test(x) && !/NOV 11/.test(x)).join('|');
  check(rows1 > 0 && later(days1) === later(days0), `backup: the daily table keeps every later day from the kept copies (${later(days0)} || ${later(days1)})`);
  /* 13 hours later the kept copies are too old to stand in: the NWS forecast fills the days, labelled NWS only */
  state.now = NOW + 13 * 3600e3; // the simulated NWS issues a fresh forecast for the later time, as the real one would
  await p.evaluate(() => sessionStorage.clear()); await p.clock.fastForward(10 * 3600e3); await p.reload();
  await waitFor(p, () => !document.getElementById('runBtn')?.disabled && /models|Couldn't/.test(document.getElementById('runMsg')?.textContent || ''), null, 40000);
  const o = await p.evaluate(() => { const h = document.getElementById('nwsOnly'); return { shown: !!h && !h.hidden, t: h ? h.textContent : '', backup: /BACKUP DATA/.test(document.body.textContent) }; });
  check(o.shown && /NWS only/.test(o.t) && /HTTP 503/.test(o.t) && !o.backup, 'backup: past 12 hours the kept copies are not used and the NWS forecast fills in, naming the outage (' + o.t.slice(0, 110) + ')');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/nws-only.png', fullPage: true });
  check(state.errors.length === 0, 'backup: no script errors ' + state.errors.join('; '));
  await ctx.close();
}

/* Event Manager and the other pages use the same kept copies: labelled as a backup, and never past 12 hours */
async function eventBackupChecks(base) {
  const { ctx, p, state } = await open(base);
  await p.goto(base + '/event-beta.html'); await settled(p);
  await p.evaluate((e) => window.EventStore.saveEvent(e), EVENT);
  await p.goto(base + '/event-beta.html?ev=ev_sim'); await settled(p);
  await p.goto(base + '/index.html'); await waitFor(p, () => /GUIDANCE LOADED|PARTIAL DATA/.test(document.body.textContent), null, 40000);
  state.scenario = { forecast: { '*': { status: 503 } }, ensemble: { '*': { status: 503 } } };
  await p.evaluate(() => sessionStorage.clear()); await p.clock.fastForward(2 * 3600e3);
  await p.goto(base + '/event-beta.html?ev=ev_sim'); await settled(p, 45000);
  const upd = await text(p, '#bxUpd'), line = await text(p, '#blendLine'), dec = await text(p, '#decision');
  check(/backup copy, Open-Meteo unavailable/.test(upd), 'event backup: the header says the guidance is a backup copy and gives its time (' + upd + ')');
  check(/backup copies \(Open-Meteo unavailable\): .*\((under 1 h|\d+ h) old\)/.test(line), 'event backup: the blend line names each backup source with its age (' + line.slice(0, 160) + ')');
  check(!/could not be loaded/i.test(dec) && !!(await p.evaluate(() => document.body.dataset.loaded)), 'event backup: the briefing still loads from the kept copies');
  check(/Backup data:/.test(await text(p, '#foot')), 'event backup: the footer says Backup data, not current data');
  /* the notice under the decision: visible on a desktop and on a phone (where the header's time is hidden), and on the printout */
  const note = async () => p.evaluate(() => { const n = document.getElementById('backupNote'); return { vis: !!n && !n.hidden && !!n.offsetParent && n.getBoundingClientRect().height > 0, t: n ? n.textContent : '', top: n ? Math.round(n.getBoundingClientRect().top + scrollY) : 0 }; });
  let n1 = await note(); check(n1.vis && /Backup guidance\./.test(n1.t) && /retrieved .*\(.*ago\)/.test(n1.t) && /not a new forecast/.test(n1.t), 'event backup: a notice under the decision says it is backup guidance, when it was retrieved and that it is not a new forecast (' + n1.t.slice(0, 140) + ')');
  await p.setViewportSize({ width: 390, height: 760 }); await pass(p, 400); n1 = await note();
  check(n1.vis && n1.top < 900, 'event backup: on a phone the notice is visible near the top (' + n1.top + ' px)');
  await p.setViewportSize({ width: 1280, height: 960 });
  check(await p.evaluate(() => /class="pv-backup"/.test(document.getElementById('printView').innerHTML) && /Not a new forecast/.test(document.getElementById('printView').textContent)), 'event backup: the printed brief says Backup guidance with the retrieval time');
  /* one time everywhere: the header, the notice and the printout name the same retrieval time (the oldest backup in use) */
  { const t = await p.evaluate(() => ({ upd: document.getElementById('bxUpd').textContent, note: document.getElementById('backupNote').textContent, pv: (document.querySelector('#printView .pv-backup') || {}).textContent || '' }));
    const hm = (x) => ((x.match(/\d{1,2}(:\d\d)? ?[AP]M/) || [''])[0]).replace(/:00/, '').replace(' ', '');
    check(hm(t.upd) && hm(t.upd) === hm(t.note) && hm(t.note) === hm(t.pv), `event backup: header, notice and printout give the same retrieval time (${hm(t.upd)} / ${hm(t.note)} / ${hm(t.pv)})`); }
  await p.evaluate(() => sessionStorage.clear()); await p.goto(base + '/index.html');
  await waitFor(p, () => /BACKUP DATA|PARTIAL DATA|NO DATA/.test(document.body.textContent), null, 40000);
  check(/BACKUP DATA/.test(await p.evaluate(() => document.body.textContent)), 'overview backup: the home page chip says BACKUP DATA from the same kept copies');
  /* a source with no kept copy (the global ensembles are too large to keep) is named as not available, never implied */
  await p.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('ops_bk:') && /ensemble-api/.test(k)) localStorage.removeItem(k); sessionStorage.clear(); });
  await p.goto(base + '/event-beta.html?ev=ev_sim'); await settled(p, 45000);
  { const t = await p.evaluate(() => document.getElementById('backupNote').textContent);
    check(/Not available now: .*(ENS|GEFS|ensemble)/i.test(t), 'event backup: ensembles without a kept copy are named as not available in the notice (' + t.slice(-90) + ')'); }
  /* past 12 hours: no kept copy is used, and the outage is reported as before */
  state.now = NOW + 13 * 3600e3;
  await p.evaluate(() => sessionStorage.clear()); await p.clock.fastForward(11 * 3600e3);
  await p.goto(base + '/event-beta.html?ev=ev_sim'); await settled(p, 45000);
  await waitFor(p, () => /could not be loaded/i.test(document.getElementById('decision')?.textContent || ''), null, 60000);
  check(await p.evaluate(() => document.getElementById('backupNote').hidden), 'event backup: after 12 hours there is no backup notice');
  check(!/backup/i.test(await text(p, '#bxUpd')) && /could not be loaded/i.test(await text(p, '#decision')), 'event backup: after 12 hours the kept copies are not used and the outage is stated');
  check(state.errors.length === 0, 'event backup: no script errors ' + state.errors.join('; '));
  await ctx.close();
}

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch();
  const only = process.env.ONLY;
  for (const [k, f] of [['event', eventChecks], ['history', historyChecks], ['race', raceChecks], ['blend', blendChecks], ['backup', backupChecks], ['eventbackup', eventBackupChecks]]) {
    if (only && only !== k) continue;
    try { await f(base); } catch (e) { failed++; console.log('FAIL ' + k + ' threw: ' + String(e.message || e).split('\n')[0]); }
  }
})().catch((e) => { failed++; console.error(e); }).finally(async () => { if (browser) await browser.close(); server.close(); console.log(failed ? `${failed} source-failure checks failed` : 'all source-failure checks passed'); process.exitCode = failed ? 1 : 0; });
