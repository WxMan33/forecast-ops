#!/usr/bin/env node
/* Offline check of the Event Manager on the narrowest phones and of the trip between Overview and Events (heads-up#76
   7687450817, item 4). Weather and alerts are synthetic (tests/fixtures/source-sim.js; each alert is a synthetic sample,
   not a real product); no request reaches a provider.
   1. Narrow layout at 320, 360 and 375 px (and desktop), quiet and with alerts in effect (a Tornado Warning and a Winter
      Weather Advisory, long names): no sideways scroll; the header's first row (brand, buttons, Overview) on one line with
      every header button a 44 px tap target and its label whole; on phones Ask on the next row beside the venue field,
      whole and inside the screen; the alert banner's names whole and inside the screen.
   2. Shared-URL navigation: Overview at a place given in the address (CVG, and Seattle-Tacoma, outside the Cincinnati
      market) -> the EVENTS tab -> the Event Manager -> its header link "Overview" -> back on Overview at the same place,
      named as before; at 320 px and on desktop.
   3. A real event from a shared link: its header "Overview" opens Overview at the event's venue (320 px and desktop).
   Usage: node tools/event-narrow-check.js [screenshot-dir] */
'use strict';
const { personal } = require('../tests/fixtures/em-profile.js');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const sim = require('../tests/fixtures/source-sim.js');
const root = path.resolve(__dirname, '..'), shots = process.argv[2] || null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const NOW = Date.parse('2026-11-11T20:30:00Z'), H = 3600e3;
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const file = path.resolve(root, rel || 'index.html'); if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; } try { res.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.json') ? 'application/json' : file.endsWith('.svg') ? 'image/svg+xml' : 'text/html'); res.end(fs.readFileSync(file)); } catch { res.writeHead(404).end(); } });
let failed = 0, passed = 0, browser;
const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (ok) passed++; else failed++; };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Retry-After' };
const iso = (h) => new Date(NOW + h * H).toISOString();
let seq = 0;
const A = (event, on, end) => { const id = `https://api.weather.gov/alerts/urn:oid:2.49.0.1.840.0.synthetic.narrow.${++seq}`;
  return { id, properties: { '@id': id, event, headline: `${event} (synthetic sample, not a real alert)`, onset: iso(on), effective: iso(Math.min(on, 0)), ends: iso(end), expires: iso(end), status: 'Actual', messageType: 'Alert' } }; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(p, fn, arg, ms) { const end = Date.now() + ms; let last = Date.now();
  for (;;) { if (await p.evaluate(fn, arg).catch(() => false)) return true; if (Date.now() >= end) return false; await sleep(25); const now = Date.now(); await p.clock.runFor(Math.max(1, now - last)).catch(() => {}); last = now; } }

async function open(base, width, scenario) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 700 ? 760 : 960 }, timezoneId: 'America/New_York', isMobile: width < 700, hasTouch: width < 700 });
  const state = { errors: [], log: [] };
  await ctx.route('**/*', async (r) => {
    const url = r.request().url(), u = new URL(url);
    if (u.origin === base) return r.continue();
    if (/^(api|ensemble-api)\.open-meteo\.com$|^api\.weather\.gov$/.test(u.hostname)) {
      const a = await sim.answer(url, scenario, NOW, state.log).catch(() => null);
      if (!a || a.hang) return r.fulfill({ status: 503, headers: CORS, body: '' }).catch(() => {});
      return r.fulfill({ status: a.status, headers: { ...CORS, ...(a.headers || {}) }, contentType: 'application/json', body: a.body }).catch(() => {});
    }
    return r.fulfill({ status: 503, headers: CORS, body: '' }).catch(() => {});
  });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => state.errors.push(e.message.split('\n')[0]));
  await p.clock.install({ time: new Date(NOW - 60000) }); await p.clock.pauseAt(new Date(NOW));
  await p.addInitScript(() => { localStorage.setItem('ops_theme', JSON.stringify('light')); localStorage.setItem('fo_analytics_optout', '1'); localStorage.setItem('beta_analytics_optout', '1'); });
  return { ctx, p, state };
}
const loaded = (p) => waitFor(p, () => { const d = document.getElementById('decision')?.textContent || ''; return !!document.body.dataset.loaded || /could not be loaded|slow to answer|ended|pending|needs confirmation/i.test(d); }, null, 30000);

/* the header's first row and the alert banner, measured as drawn */
const measure = (p) => p.evaluate(() => {
  const vis = (e) => { if (!e) return false; const s = getComputedStyle(e); if (s.display === 'none' || s.visibility === 'hidden') return false; const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
  /* first row: brand, Print, Feedback, reload, theme, Overview; Ask belongs on the venue row, beside the venue field */
  const head = document.querySelector('.bx-head-in'), brand = head.querySelector('.bx-brand'), all = [...head.querySelectorAll(':scope > .bx-btn')].filter(vis);
  const ask = all.find((b) => b.id === 'askTop'), ctxEl = document.getElementById('bxCtx'), btns = all.filter((b) => b !== ask);
  const mid = (e) => { const b = e.getBoundingClientRect(); return b.top + b.height / 2; };
  const tap = (a) => { const r = a.getBoundingClientRect(), x = r.left + r.width / 2; let n = 0; for (let y = r.top - 20; y < r.bottom + 20; y += 1) if (a.contains(document.elementFromPoint(x, y + 0.5))) n++; return n; };
  const ov = btns.find((b) => b.tagName === 'A');
  const u = document.getElementById('leadUrgent'), items = u && !u.hidden ? [...u.querySelectorAll('[data-wwa]')] : [];
  return {
    hs: document.documentElement.scrollWidth > innerWidth + 1, W: innerWidth,
    oneRow: btns.every((b) => Math.abs(mid(b) - mid(brand)) < 4), rows: [...new Set(btns.map((b) => Math.round(b.getBoundingClientRect().top)))].length,
    taps: btns.map((b) => [b.textContent.trim() || b.getAttribute('aria-label'), tap(b)]), whole: btns.every((b) => b.scrollWidth <= b.clientWidth + 1),
    inside: btns.every((b) => b.getBoundingClientRect().right <= innerWidth + 0.5 && b.getBoundingClientRect().left >= -0.5),
    overview: ov ? { label: ov.textContent.trim(), href: ov.href } : null,
    ask: ask ? { dy: Math.round(mid(ask) - mid(ctxEl)), beside: Math.abs(mid(ask) - mid(ctxEl)) < 4, below: mid(ask) > mid(brand) + 10 || innerWidth >= 700, whole: (() => { const r = document.createRange(); r.selectNodeContents(ask); const t = r.getBoundingClientRect(), b = ask.getBoundingClientRect(); return t.width > 0 && t.left >= b.left - 0.5 && t.right <= b.right + 0.5; })(), inside: ask.getBoundingClientRect().right <= innerWidth + 0.5, tap: tap(ask) } : null,
    banner: items.map((d) => { const b = d.querySelector('b'); return { name: b ? b.textContent.trim() : '', whole: !b || b.scrollWidth <= b.clientWidth + 1, inside: d.getBoundingClientRect().right <= innerWidth + 0.5 }; }),
  };
});

async function narrow(base) {
  const ALERTS = [A('Tornado Warning', -0.2, 0.8), A('Winter Weather Advisory', -1, 12)];
  for (const width of [320, 360, 375, 1280]) for (const [st, scenario] of [['quiet', { alerts: { features: [] } }], ['alerts', { alerts: { features: ALERTS } }]]) {
    const { ctx, p, state } = await open(base, width, scenario), tag = `${width} px ${st}`;
    try {
      await p.goto(personal(base + '/event-beta.html')); await loaded(p);
      if (st === 'alerts') await waitFor(p, () => !document.getElementById('leadUrgent').hidden, null, 5000);
      const m = await measure(p);
      check(!m.hs, `${tag}: no sideways scroll`);
      check(m.oneRow && m.rows === 1 && m.whole && m.inside, `${tag}: Print, Feedback, reload, theme and Overview on the brand's row, labels whole, inside the screen (${m.taps.map((t) => t[0]).join(' | ')})`);
      if (width < 700) check(!!m.ask && m.ask.beside && m.ask.whole && m.ask.inside && m.ask.tap >= 44, `${tag}: Ask sits beside the venue field on the second row, whole, inside the screen, ${m.ask && m.ask.tap} px tap target ${JSON.stringify(m.ask)}`);
      if (width < 700) check(m.taps.every((t) => t[1] >= 44), `${tag}: every header button is a 44 px tap target (${m.taps.map((t) => `${t[0]} ${t[1]}`).join(', ')})`);
      check(!!m.overview && m.overview.label === 'Overview' && /\/index\.html\?/.test(m.overview.href), `${tag}: the header link reads "Overview" and leads to Overview (${m.overview && m.overview.href.replace(base, '')})`);
      if (st === 'alerts') check(m.banner.length === 2 && m.banner.every((b) => b.whole && b.inside) && /Tornado Warning/.test(m.banner[0].name), `${tag}: both alerts in the banner, most urgent first, names whole and inside the screen (${m.banner.map((b) => b.name).join(' | ')})`);
      else check(m.banner.length === 0, `${tag}: no banner when nothing is in effect`);
      if (shots) { await p.evaluate(() => scrollTo(0, 0)); await p.screenshot({ path: path.join(shots, `narrow-${width}-${st}.png`) }); }
      check(!state.errors.length, `${tag}: no script errors ${state.errors.join('; ')}`);
    } catch (e) { check(false, `${tag}: ${e.message.split('\n')[0]}`); }
    await ctx.close();
  }
}

const PLACES = [
  { key: 'CVG', lat: 39.1005, lon: -84.5017, name: 'Sawyer Point, Cincinnati, OH' },
  { key: 'SEA', lat: 47.4502, lon: -122.3088, name: 'Seattle-Tacoma International Airport, WA' },
];
const where = (p) => p.evaluate(() => { const q = new URLSearchParams(location.search); return { page: location.pathname.split('/').pop(), lat: +q.get('lat'), lon: +q.get('lon'), name: q.get('name') || '', shown: document.body.innerText }; });
const same = (a, b) => Math.abs(a.lat - b.lat) < 1e-4 && Math.abs(a.lon - b.lon) < 1e-4 && a.name === b.name;

async function roundTrip(base) {
  for (const width of [320, 1280]) for (const P of PLACES) {
    const { ctx, p, state } = await open(base, width, { alerts: { features: [] } }), tag = `${width} px ${P.key}`;
    try {
      await p.goto(`${base}/index.html?${new URLSearchParams({ lat: P.lat, lon: P.lon, name: P.name })}`);
      await waitFor(p, () => !!document.querySelector('a[href*="event-beta.html"]'), null, 15000);
      const start = await where(p);
      check(start.page === 'index.html' && same(start, P), `${tag}: Overview opens at the place in the address (${start.name})`);
      const ev = p.locator('a[href*="event-beta.html"]').first();
      await Promise.all([p.waitForURL(/event-beta\.html/, { timeout: 15000 }), ev.click()]);
      await waitFor(p, () => !!document.querySelector('.bx-head-in a.bx-btn'), null, 15000);
      const back = await p.evaluate(() => { const a = [...document.querySelectorAll('.bx-head-in > a.bx-btn')].pop(); return a ? { label: a.textContent.trim(), href: a.href } : null; });
      const bq = back ? new URL(back.href).searchParams : new URLSearchParams();
      check(!!back && back.label === 'Overview' && same({ lat: +bq.get('lat'), lon: +bq.get('lon'), name: bq.get('name') || '' }, P),
        `${tag}: the Event Manager's "Overview" link carries the Overview place (${back && back.href.replace(base, '')})`);
      await Promise.all([p.waitForURL(/index\.html/, { timeout: 15000 }), p.locator('.bx-head-in > a.bx-btn', { hasText: 'Overview' }).click()]);
      await waitFor(p, () => document.body.innerText.length > 200, null, 15000);
      const end = await where(p);
      check(end.page === 'index.html' && same(end, P) && end.shown.includes(P.name.split(',')[0]), `${tag}: back on Overview at the same place, named on the page (${end.name})`);
      if (shots) await p.screenshot({ path: path.join(shots, `roundtrip-${width}-${P.key}.png`) });
      check(!state.errors.length, `${tag}: no script errors ${state.errors.join('; ')}`);
    } catch (e) { check(false, `${tag}: ${e.message.split('\n')[0]}`); }
    await ctx.close();
  }
}

/* 3. A real event opened from a shared link (?e=…): the header "Overview" opens Overview at the event's venue, not at
   Overview's own point (3a92c7b5). The event is a synthetic sample in the format event-share-check.js uses. */
const SHARED = { n: 'Synthetic test event', v: { name: 'TQL Stadium, Cincinnati, OH', lat: 39.1113, lon: -84.5222 }, z: 'America/New_York', t: { start: '2026-11-21T19:30', end: '2026-11-21T21:30' }, g: 25 };
async function sharedEvent(base) {
  for (const width of [320, 1280]) {
    const { ctx, p, state } = await open(base, width, { alerts: { features: [] } }), tag = `${width} px shared event`, V = SHARED.v;
    try {
      await p.goto(personal(`${base}/event-beta.html?e=${encodeURIComponent(JSON.stringify(SHARED))}`));
      await waitFor(p, () => document.body.dataset.loaded && !!document.querySelector('.bx-head-in > a.bx-btn'), null, 20000);
      const back = await p.evaluate(() => { const a = [...document.querySelectorAll('.bx-head-in > a.bx-btn')].pop(); return a ? { label: a.textContent.trim(), href: a.href } : null; });
      /* the venue reaches Overview through this site's own storage: the link's address carries no venue, name or place */
      const bu = back ? new URL(back.href) : null;
      check(!!back && back.label === 'Overview' && bu.pathname.endsWith('/index.html') && !bu.search && !bu.hash,
        `${tag}: "Overview" leads to Overview and its address carries no venue (${back && back.href.replace(base, '')})`);
      await Promise.all([p.waitForURL(/index\.html/, { timeout: 15000 }), p.locator('.bx-head-in > a.bx-btn', { hasText: 'Overview' }).click()]);
      await waitFor(p, () => document.body.innerText.length > 200, null, 15000);
      const end = await where(p);
      const at = await p.evaluate(() => JSON.parse(localStorage.getItem('ops_loc') || 'null'));
      check(end.page === 'index.html' && at && same({ lat: +at.lat, lon: +at.lon, name: at.name || '' }, V) && end.shown.includes('TQL Stadium'), `${tag}: Overview opens at the venue, named on the page (${at && at.name})`);
      check(!state.errors.length, `${tag}: no script errors ${state.errors.join('; ')}`);
    } catch (e) { check(false, `${tag}: ${e.message.split('\n')[0]}`); }
    await ctx.close();
  }
}

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch();
  try { await narrow(base); await roundTrip(base); await sharedEvent(base); } catch (e) { check(false, e.stack || String(e)); }
  await browser.close(); server.close();
  console.log(`${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
})();
