#!/usr/bin/env node
/* Offline check of the Event Manager's official-alert banner, on the default Sawyer Point view against the simulated
   weather network (tests/fixtures/source-sim.js; every alert below is synthetic, not a real product).
   The banner above the site shows every watch, warning and advisory in effect at the venue, most urgent first, each
   product once, with its name, expiration and a link to the official bulletin. With none in effect there is no banner,
   no "No active official alerts" line and no Outlooks link; a product that starts later, an expired one or an outlook
   alone never shows it. A failed alert check is stated in Sources and model details, never as "none" and never as a
   banner. The banner is drawn from the alert answer alone: before the forecast arrives and while the briefing is pending.
   (After a venue switch: tools/source-failure-check.js, race.)
   Also: the removed blocks stay off the screen, and the order is banner, site, summary, next check, then the schedule.
   Usage: node tools/event-alerts-check.js [screenshot-dir] */
'use strict';
const { personal } = require('../tests/fixtures/em-profile.js');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const sim = require('../tests/fixtures/source-sim.js');
const root = path.resolve(__dirname, '..'), shots = process.argv[2] || null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const NOW = Date.parse('2026-11-11T20:30:00Z'), H = 3600e3;
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const file = path.resolve(root, rel || 'index.html'); if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; } try { res.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.json') ? 'application/json' : 'text/html'); res.end(fs.readFileSync(file)); } catch { res.writeHead(404).end(); } });
let failed = 0, browser;
const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Retry-After' };
const iso = (h) => new Date(NOW + h * H).toISOString();
/* one synthetic NWS alert feature: onset and end in hours from now */
let seq = 0;
const A = (event, on, end, extra = {}) => { const id = `https://api.weather.gov/alerts/urn:oid:2.49.0.1.840.0.synthetic.${++seq}`;
  return { id, properties: { '@id': id, event, headline: `${event} (synthetic sample, not a real alert)`, onset: iso(on), effective: iso(Math.min(on, 0)), ends: end == null ? null : iso(end), expires: end == null ? null : iso(end), status: 'Actual', messageType: 'Alert', ...extra } }; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = async (p, ms) => { await p.clock.runFor(Math.max(1, Math.round(ms))).catch(() => {}); };
async function waitFor(p, fn, arg, ms) { const end = Date.now() + ms; let last = Date.now();
  for (;;) { if (await p.evaluate(fn, arg).catch(() => false)) return true; if (Date.now() >= end) return false; await sleep(25); const now = Date.now(); await step(p, now - last); last = now; } }
const settled = async (p, ms = 30000) => { if (!(await waitFor(p, () => { const d = document.getElementById('decision')?.textContent || ''; return document.body.dataset.loaded || /could not be loaded|slow to answer|ended|pending|needs confirmation/i.test(d); }, null, ms))) throw new Error(`settled: timeout ${ms}ms exceeded`); };

async function open(base, { phone = false, scenario = {} } = {}) {
  const ctx = await browser.newContext({ viewport: { width: phone ? 390 : 1280, height: phone ? 760 : 960 }, timezoneId: 'America/New_York' });
  const state = { scenario, log: [], errors: [] };
  await ctx.route('**/*', async (r) => {
    const url = r.request().url(), u = new URL(url);
    if (u.origin === base) return r.continue();
    if (/^(api|ensemble-api)\.open-meteo\.com$|^api\.weather\.gov$/.test(u.hostname)) {
      const a = await sim.answer(url, state.scenario, NOW, state.log).catch(() => null);
      if (!a) return r.fulfill({ status: 404, headers: CORS, body: '' });
      if (a.hang) return;
      return r.fulfill({ status: a.status, headers: { ...CORS, ...(a.headers || {}) }, contentType: 'application/json', body: a.body }).catch(() => {});
    }
    return r.fulfill({ status: 200, headers: CORS, body: '', contentType: u.pathname.endsWith('.js') ? 'application/javascript' : 'text/plain' });
  });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => state.errors.push(e.message));
  await p.clock.install({ time: new Date(NOW - 60000) }); await p.clock.pauseAt(new Date(NOW));
  await p.addInitScript(() => { localStorage.setItem('ops_theme', JSON.stringify('light')); localStorage.setItem('fo_analytics_optout', '1'); });
  return { ctx, p, state };
}
/* what the page shows: the banner's items, the Sources line, the removed blocks, and the order of the first sections */
const read = (p) => p.evaluate(() => {
  const u = document.getElementById('leadUrgent'), y = (e) => (e ? Math.round(e.getBoundingClientRect().top + scrollY) : null), body = document.body.innerText;
  const items = [...u.querySelectorAll('[data-wwa]')].map((d) => ({ level: d.dataset.wwa, name: (d.querySelector('b') || {}).textContent || '', until: (d.querySelector('[data-expires]') || {}).textContent || '', link: (d.querySelector('a') || {}).href || '', text: d.innerText.replace(/\s+/g, ' ').trim() }));
  const pos = (a, b) => { const x = document.querySelector(a), z = document.querySelector(b); return !!x && !!z && !!(x.compareDocumentPosition(z) & Node.DOCUMENT_POSITION_FOLLOWING); };
  return { shown: !u.hidden && !!u.textContent.trim(), boxEmptyHidden: u.hidden === !u.textContent.trim(), items, status: ((document.getElementById('alertsStatus') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
    statusInSources: !!(document.getElementById('alertsStatus') || document.body).closest('#detail'),
    none: /No active official alerts/i.test(body), outlooks: /Outlooks and other official products/i.test(body), lowerBlock: !!document.getElementById('alerts'),
    removed: { change: /What would change the plan/.test(body), why: !!document.getElementById('whyFlagged') || /Why this is flagged/.test(body), periods: /Official NWS forecast for these hours/.test(body) },
    order: pos('#leadUrgent', '#siteOverview') && pos('#siteOverview', '#decision') && pos('#decision', '#keys') && pos('#keys', '#secTimeline'),
    nextBeforeSchedule: (() => { const n = document.querySelector('#keys dd.ev-next'), s = document.getElementById('secTimeline'); return !!n && !!s && y(n) < y(s); })(),
    decision: (document.getElementById('decision') || {}).textContent || '', loaded: document.body.dataset.loaded || '', bannerBottom: u.hidden ? 0 : Math.round(u.getBoundingClientRect().bottom), vh: innerHeight,
    hscroll: document.documentElement.scrollWidth > innerWidth + 1 }; });
const clean = (s) => !s.none && !s.outlooks && !s.lowerBlock && !s.removed.change && !s.removed.why && !s.removed.periods;

async function cases(base) {
  const B = 'https://api.weather.gov/alerts/';
  const ONE = [
    ['watch', 'Tornado Watch', 'watch'],
    ['warning', 'Severe Thunderstorm Warning', 'warning'],
    ['advisory', 'Wind Advisory', 'advisory'],
  ];
  for (const phone of [true, false]) {
    const dev = phone ? 'phone' : 'desktop';
    /* 1. the quiet Sawyer Point view: no alert in effect */
    { const { ctx, p, state } = await open(base, { phone, scenario: { alerts: { features: [] } } });
      await p.goto(personal(base + '/event-beta.html')); await settled(p); await waitFor(p, () => /checked/.test(document.getElementById('alertsStatus').textContent), null, 5000);
      const s = await read(p);
      check(!s.shown && s.boxEmptyHidden && s.items.length === 0, `${dev} quiet Sawyer Point: no banner, no empty box`);
      check(clean(s), `${dev} quiet: no "No active official alerts" line, no Outlooks link, no lower alert block, and none of the removed blocks ("What would change the plan", "Why this is flagged", NWS forecast periods) (${JSON.stringify({ none: s.none, outlooks: s.outlooks, lower: s.lowerBlock, ...s.removed })})`);
      check(s.statusInSources && /^Official alerts checked \(\d{1,2}(:\d\d)? [AP]M\): no watch, warning or advisory in effect at the venue\.$/.test(s.status), `${dev} quiet: Sources and model details says the check found none (${s.status})`);
      check(s.order && s.nextBeforeSchedule && !s.hscroll, `${dev} quiet: site, planning summary, next check, then the event schedule; no sideways scroll`);
      if (shots) { await p.evaluate(() => scrollTo(0, 0)); await p.screenshot({ path: path.join(shots, `alerts-quiet-${dev}.png`) }); }
      check(!state.errors.length, `${dev} quiet: no script errors ${state.errors.join('; ')}`); await ctx.close(); }
    /* 2. one watch, one warning, one advisory, each on its own */
    for (const [k, event, level] of ONE) {
      const f = A(event, -1, 5), { ctx, p, state } = await open(base, { phone, scenario: { alerts: { features: [f] } } });
      await p.goto(personal(base + '/event-beta.html')); await settled(p); await waitFor(p, () => !document.getElementById('leadUrgent').hidden, null, 5000);
      const s = await read(p), it = s.items[0] || {};
      check(s.shown && s.items.length === 1 && it.level === level && it.name === `${event} in effect` && /^until \d{1,2}(:\d\d)? [AP]M Wed$/.test(it.until) && it.link === f.properties['@id'],
        `${dev} ${k}: the banner shows the ${event} once, with its expiration (${it.until}) and the official bulletin (${it.link.replace(B, '…/')})`);
      check(s.order && clean(s) && s.statusInSources && /1 in effect at the venue, shown at the top/.test(s.status), `${dev} ${k}: the banner is above the site; nothing removed is back; Sources counts it (${s.status})`);
      if (phone) check(s.bannerBottom > 0 && s.bannerBottom <= s.vh, `${dev} ${k}: the banner is on the first phone screen (ends ${s.bannerBottom} px)`);
      if (shots) { await p.evaluate(() => scrollTo(0, 0)); await p.screenshot({ path: path.join(shots, `alerts-${k}-${dev}.png`) }); }
      check(!state.errors.length, `${dev} ${k}: no script errors ${state.errors.join('; ')}`); await ctx.close();
    }
    /* 3. mixed: most urgent first, each product once; products that start later, expired ones and outlooks left out */
    { const feats = [A('Wind Advisory', -3, 9), A('Tornado Watch', -2, 4), A('Severe Thunderstorm Warning', -0.5, 0.5), A('Tornado Warning', -0.2, 0.6), A('Severe Thunderstorm Warning', -0.1, 1.2),
        A('Winter Storm Warning', 10, 30), A('Frost Advisory', -14, -6), A('Hazardous Weather Outlook', -8, 16), A('Special Weather Statement', -0.5, 1)];
      const { ctx, p, state } = await open(base, { phone, scenario: { alerts: { features: feats } } });
      await p.goto(personal(base + '/event-beta.html')); await settled(p); await waitFor(p, () => !document.getElementById('leadUrgent').hidden, null, 5000);
      const s = await read(p), names = s.items.map((x) => x.name.replace(/ in effect$/, ''));
      check(JSON.stringify(names) === JSON.stringify(['Tornado Warning', 'Severe Thunderstorm Warning', 'Tornado Watch', 'Wind Advisory']), `${dev} mixed: warnings first (tornado before severe thunderstorm), then the watch, then the advisory; each once (${names.join(' · ')})`);
      const svr = s.items.find((x) => /Severe Thunderstorm/.test(x.name)) || {};
      check(svr.link === feats[4].properties['@id'] && /^until 4:42 PM Wed$/.test(svr.until), `${dev} mixed: the repeated Severe Thunderstorm Warning is shown once, with the later expiration (${svr.until})`);
      check(!/Winter Storm|Frost|Outlook|Special Weather Statement/.test(s.items.map((x) => x.text).join(' ')) && /Issued, not yet in effect: Winter Storm Warning from 1:30 AM Thu/.test(s.status) && /4 in effect/.test(s.status),
        `${dev} mixed: the Winter Storm Warning starting later, the expired Frost Advisory, the outlook and the statement are not in the banner; Sources notes the later one (${s.status})`);
      check(s.order && clean(s), `${dev} mixed: banner above the site; nothing removed is back`);
      if (shots) { await p.evaluate(() => scrollTo(0, 0)); await p.screenshot({ path: path.join(shots, `alerts-mixed-${dev}.png`) }); }
      check(!state.errors.length, `${dev} mixed: no script errors ${state.errors.join('; ')}`); await ctx.close(); }
  }
  /* 4. never a banner: an outlook alone; only a product that starts later and an expired one */
  for (const [k, feats] of [['an outlook alone', [A('Hazardous Weather Outlook', -6, 18)]], ['a later product and an expired one', [A('Winter Storm Watch', 6, 30), A('Frost Advisory', -14, -6)]]]) {
    const { ctx, p, state } = await open(base, { phone: true, scenario: { alerts: { features: feats } } });
    await p.goto(personal(base + '/event-beta.html')); await settled(p); await waitFor(p, () => /checked/.test(document.getElementById('alertsStatus').textContent), null, 5000);
    const s = await read(p);
    check(!s.shown && s.items.length === 0 && clean(s) && /no watch, warning or advisory in effect/.test(s.status), `${k}: no banner (${s.status})`);
    check(!state.errors.length, `${k}: no script errors ${state.errors.join('; ')}`); await ctx.close();
  }
  /* 5. the alert feed fails: no banner, no "none"; Sources says the check failed */
  { const { ctx, p, state } = await open(base, { phone: true, scenario: { alerts: { status: 500 } } });
    await p.goto(personal(base + '/event-beta.html')); await settled(p); await waitFor(p, () => /could not be checked/.test(document.getElementById('alertsStatus').textContent), null, 8000);
    const s = await read(p);
    check(!s.shown && clean(s) && s.statusInSources && /^Official alerts could not be checked \(\d{1,2}(:\d\d)? [AP]M\)\. No banner above does not mean none is in effect; check weather\.gov\.$/.test(s.status),
      `feed failure: no banner and no "none" line; Sources and model details says the check failed (${s.status})`);
    if (shots) { await p.evaluate(() => { document.getElementById('detail').open = true; document.getElementById('detail').scrollIntoView(); }); await p.screenshot({ path: path.join(shots, 'alerts-feed-failure-sources.png') }); }
    check(!state.errors.length, `feed failure: no script errors ${state.errors.join('; ')}`); await ctx.close(); }
  /* 6. the alert answer comes before the forecast: the banner is up while the briefing is still loading, and stays one
     banner once the forecast arrives */
  { const warn = A('Severe Thunderstorm Warning', -0.5, 2);
    const { ctx, p, state } = await open(base, { phone: true, scenario: { alerts: { features: [warn] }, delay: (u) => (u.hostname === 'api.weather.gov' ? 0 : 4000) } });
    // an own event at the sample's venue: the public samples read sample weather with no network wait (event-sample-guidance.js)
    const own = { n: 'Riverfront Music Night', v: { name: 'Sawyer Point, Cincinnati, OH', lat: 39.0966, lon: -84.4996 }, z: 'America/New_York', t: { start: '2026-11-12T17:00', end: '2026-11-12T22:00' } };
    await p.goto(personal(base + '/event-beta.html?e=' + encodeURIComponent(JSON.stringify(own))));
    const early = await waitFor(p, () => !document.getElementById('leadUrgent').hidden, null, 3500), s0 = await read(p);
    check(early && !s0.loaded && s0.items.length === 1 && /Severe Thunderstorm Warning in effect/.test(s0.items[0].name), `alerts first: the warning is in the banner before the forecast has loaded (decision "${s0.decision}")`);
    await settled(p, 30000); await waitFor(p, () => document.body.dataset.loaded, null, 10000); const s1 = await read(p);
    check(!!s1.loaded && s1.items.length === 1 && s1.order && clean(s1), `alerts first: after the forecast arrives there is still exactly one banner item, above the site`);
    check(!state.errors.length, `alerts first: no script errors ${state.errors.join('; ')}`); await ctx.close(); }
  /* 7. a pending briefing (the event is beyond the forecast's reach): an advisory in effect at the venue now is still shown */
  { const adv = A('Wind Advisory', -2, 10), { ctx, p, state } = await open(base, { phone: true, scenario: { alerts: { features: [adv] } } });
    await p.goto(personal(base + '/event-beta.html')); await settled(p);
    await p.evaluate((e) => window.EventStore.saveEvent(e), { id: 'ev_far', name: 'Synthetic Winter Market', loc: { name: sim.VENUES.cvg.name, lat: sim.VENUES.cvg.lat, lon: sim.VENUES.cvg.lon }, tz: 'America/New_York',
      times: { setup: '2026-12-05T09:00', start: '2026-12-05T11:00', end: '2026-12-05T16:00', teardown: '2026-12-05T18:00' }, gust: 25 });
    await p.goto(personal(base + '/event-beta.html?ev=ev_far')); await settled(p); await waitFor(p, () => !document.getElementById('leadUrgent').hidden, null, 5000);
    const s = await read(p);
    check(/pending/i.test(s.decision) && s.items.length === 1 && /Wind Advisory in effect/.test(s.items[0].name) && s.order && clean(s), `pending briefing: the Wind Advisory in effect now is in the banner above the site ("${s.decision}")`);
    check(!state.errors.length, `pending: no script errors ${state.errors.join('; ')}`); await ctx.close(); }
}

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch();
  try { await cases(base); } catch (e) { failed++; console.log('FAIL threw: ' + String(e.message || e).split('\n')[0]); }
})().catch((e) => { failed++; console.error(e); }).finally(async () => { if (browser) await browser.close(); server.close(); console.log(failed ? `${failed} alert checks failed` : 'all alert checks passed'); process.exitCode = failed ? 1 : 0; });
