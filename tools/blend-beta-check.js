#!/usr/bin/env node
/* Model Blend January beta: the three cohort links on desktop and phone against the simulated weather network
   (tests/fixtures/source-sim.js; every value synthetic). Checks the guide card and feedback question, demo links that
   never rewrite the tester's saved settings, recipe persistence on an ordinary link, source freshness, rate limiting
   (HTTP 429) on a demo link, the compact official-hazards card, phone overflow, and that Blend and Event Manager ask
   the same models for the same point (shared request) with the same recipe weights.
   Usage: node tools/blend-beta-check.js [screenshot-dir] */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const sim = require('../tests/fixtures/source-sim.js');
const root = path.resolve(__dirname, '..'), shots = process.argv[2] || null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const NOW = Date.parse('2026-11-11T20:30:00Z');
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const file = path.resolve(root, rel || 'index.html'); if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; } try { res.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.json') ? 'application/json' : 'text/html'); res.end(fs.readFileSync(file)); } catch { res.writeHead(404).end(); } });
let failed = 0, browser;
const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Retry-After' };
const V = sim.VENUES.cvg, DEMO_Q = `lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}`;
const SAVED = { ops_loc: { name: 'Columbus, OH', lat: 39.9612, lon: -82.9988 }, ops_blend_preset: 'near48', ops_cvg_default_v1: true, ops_blend_cfg_v: 3 };
const SETTINGS = ['ops_loc', 'ops_blend_preset', 'ops_blend_models', 'ops_blend_period_weights_v1', 'ops_blend_weight_scope'];

async function open(base, { phone = false, seed = SAVED } = {}) {
  const ctx = await browser.newContext({ viewport: { width: phone ? 390 : 1280, height: phone ? 760 : 960 }, timezoneId: 'America/New_York' });
  const state = { scenario: {}, log: [], urls: [], errors: [] };
  await ctx.route('**/*', async (r) => {
    const url = r.request().url(), u = new URL(url);
    if (u.origin === base) return r.continue();
    if (/^(api|ensemble-api)\.open-meteo\.com$|^api\.weather\.gov$/.test(u.hostname)) {
      state.urls.push(url);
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
  await p.addInitScript((s) => { if (sessionStorage.getItem('seeded')) return; sessionStorage.setItem('seeded', '1'); localStorage.setItem('fo_analytics_optout', '1'); for (const [k, v] of Object.entries(s || {})) localStorage.setItem(k, JSON.stringify(v)); }, seed);
  return { ctx, p, state };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(p, fn, arg, ms) { const end = Date.now() + ms; let last = Date.now();
  for (;;) { if (await p.evaluate(fn, arg).catch(() => false)) return true; if (Date.now() >= end) return false; await sleep(25); const now = Date.now(); await p.clock.runFor(Math.max(1, now - last)).catch(() => {}); last = now; } }
const loaded = (p) => waitFor(p, () => !document.getElementById('runBtn')?.disabled && /models|Couldn't|limiting|error/.test(document.getElementById('runMsg')?.textContent || ''), null, 40000);
const saved = (p) => p.evaluate((keys) => Object.fromEntries(keys.map((k) => [k, localStorage.getItem(k)])), SETTINGS);
const selectedPreset = (p) => p.evaluate(() => document.querySelector('#presetTabs .tab[aria-selected="true"]')?.textContent || '');

async function cohortChecks(base) {
  for (const cohort of ['grounds', 'pro', 'venue']) for (const phone of [false, true]) {
    const tag = `${cohort} ${phone ? 'phone' : 'desktop'}`;
    const { ctx, p, state } = await open(base, { phone });
    await p.goto(`${base}/blend.html?cohort=${cohort}&demo=1&${DEMO_Q}`); await loaded(p);
    const before = await saved(p);
    if (shots) await p.screenshot({ path: path.join(shots, `blend-${cohort}-${phone ? 'phone' : 'desktop'}.png`), fullPage: false });
    if (phone) { const top = await p.evaluate(() => document.getElementById('cohortGuide')?.getBoundingClientRect().top ?? 1e9); check(top < 760, `${tag}: guide is on the first phone screen (top ${Math.round(top)} px)`); }
    check(await p.locator('#cohortGuide[data-cohort="' + cohort + '"]').count() === 1, `${tag}: guide card shows`);
    check(/Feedback question/.test(await p.locator('#cohortGuide [data-feedback-ask]').innerText()), `${tag}: one feedback question for this group`);
    check(await p.locator('#cohortGuide [data-demo-note]').count() === 1, `${tag}: demo note says changes are not saved`);
    check((await p.locator('#siteName').innerText()).includes('SAWYER POINT'), `${tag}: opens on the public demo point`);
    await p.evaluate(() => { const d = document.getElementById('forecastControls'); if (d) d.open = true; });
    const tabs = p.locator('#presetTabs .tab'); const n = await tabs.count();
    for (let i = 0; i < n; i++) { const t = tabs.nth(i); if ((await t.getAttribute('aria-selected')) !== 'true') { await t.click(); break; } }
    await p.evaluate(() => { const s = document.getElementById('archiveLag'); if (s && s.options.length > 1) { s.selectedIndex = (s.selectedIndex + 1) % s.options.length; s.dispatchEvent(new Event('change', { bubbles: true })); } });
    const logOk = await p.evaluate(() => { const r = window.Ops && window.Ops.appendLog ? window.Ops.appendLog('ops_demo_probe_log', [{ id: 1 }], 10, (x) => x.id) : null; return !!(r && r.ok && r.added === 1); });
    check(logOk, `${tag}: logs still record in a demo tab`);
    /* The archive's run-lag control only renders at CVG once the shared archive loads, so drive its wiring directly. */
    const lagOk = await p.evaluate(() => { if (!window.TrendArchiveUI) return false; const ui = window.TrendArchiveUI.create({ E: (x) => String(x), dayLabel: () => '', name: '', rerender: () => {} });
      const d = document.createElement('div'); d.innerHTML = '<select id="archiveLag"><option value="12">12</option><option value="24">24</option></select>'; ui.wire(d);
      const sel = d.querySelector('select'); sel.value = '24'; sel.dispatchEvent(new Event('change')); return ui.state().lag === 24; });
    check(lagOk, `${tag}: run-lag choice still applies in a demo tab`);
    await waitFor(p, () => false, null, 1500);
    const whole = await p.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)])));
    const expect = Object.fromEntries([['fo_analytics_optout', '1'], ...Object.entries(SAVED).map(([k, v]) => [k, JSON.stringify(v)])].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
    /* Not settings, so allowed: the NWS point-to-grid cache (ops_nwspt:*) and the analytics browser id (fo_bid), which
       every page visit writes. Anything else a demo writes fails here. */
    const NOT_SETTINGS = (k) => /^ops_nwspt:/.test(k) || k === 'fo_bid';
    const extra = Object.keys(whole).filter((k) => whole[k] !== expect[k] && !NOT_SETTINGS(k));
    check(!extra.length && Object.keys(expect).every((k) => k in whole), `${tag}: demo writes nothing to the browser's saved storage${extra.length ? ' (wrote ' + extra.join(', ') + ')' : ''}`);
    const after = await saved(p);
    check(JSON.stringify(after) === JSON.stringify(before) && JSON.parse(after.ops_loc).name === 'Columbus, OH' && JSON.parse(after.ops_blend_preset) === 'near48', `${tag}: demo leaves the saved location and recipe untouched`);
    const nav = await p.evaluate(() => [...document.querySelectorAll('a[href*="lat="]')].map((a) => a.href));
    check(nav.length > 0 && nav.every((h) => /[?&]demo=1/.test(h)), `${tag}: links to other pages stay in demo mode (${nav.length})`);
    await waitFor(p, () => /provider-reported|confirmed/.test(document.getElementById('covCard')?.textContent || ''), null, 15000);
    const runs = await p.evaluate(() => document.getElementById('covCard')?.textContent || '');
    check(/provider-reported|confirmed/.test(runs) && /from NWS/.test(runs), `${tag}: source table shows each run time and whether it is confirmed or provider-reported`);
    const oh = await p.evaluate(() => { const e = document.getElementById('officialHazards'); return e ? { hidden: e.hidden, h: e.getBoundingClientRect().height } : null; });
    check(oh && (oh.hidden || oh.h < (phone ? 420 : 320)), `${tag}: official hazards card is compact or hidden when empty (${oh && Math.round(oh.h)} px)`);
    if (phone) check(await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), `${tag}: no sideways scroll at 390 px`);
    await p.locator('#cohortGuide [data-cohort-hide]').click();
    check(await p.locator('#cohortGuide').count() === 0, `${tag}: guide can be hidden`);
    check(state.errors.length === 0, `${tag}: no script errors ${state.errors.join('; ')}`);
    await ctx.close();
  }
}

async function persistenceChecks(base) {
  const { ctx, p, state } = await open(base);
  await p.goto(`${base}/blend.html?${DEMO_Q}`); await loaded(p);
  const target = p.locator('#presetTabs .tab').filter({ hasText: /EQUAL/ });
  await target.click(); const want = await selectedPreset(p);
  await p.reload(); await loaded(p);
  check(await selectedPreset(p) === want && /EQUAL/.test(want), `ordinary link: the chosen recipe is still selected after reopening (${want})`);
  check(JSON.parse((await saved(p)).ops_loc).name.startsWith('Sawyer Point'), 'ordinary link: the opened point becomes the saved point, as before');
  check(state.errors.length === 0, 'ordinary link: no script errors ' + state.errors.join('; '));
  await ctx.close();
}

async function degradedChecks(base) {
  for (const [label, scenario, re] of [
    ['every model rate-limited (HTTP 429)', { forecast: { '*': { status: 429, retryAfter: 30 } }, ensemble: { '*': { status: 429, retryAfter: 30 } } }, /limiting requests/i],
    ['one model rate-limited (HTTP 429)', { forecast: { gfs_seamless: { status: 429 } } }, /GFS: request failed \(HTTP 429\)/],
    ['every source unavailable (HTTP 500)', { forecast: { '*': { status: 500 } }, ensemble: { '*': { status: 500 } } }, /error for every model \(HTTP 500\)/]]) {
    const { ctx, p, state } = await open(base, { phone: true }); state.scenario = scenario;
    await p.goto(`${base}/blend.html?cohort=grounds&demo=1&${DEMO_Q}`); await loaded(p);
    const m = await p.locator('#runMsg').textContent();
    check(re.test(m), `demo, ${label}: the page says so (${m.slice(0, 120)})`);
    check(await p.locator('#cohortGuide').count() === 1, `demo, ${label}: the guide stays usable`);
    if (shots && /every model rate/.test(label)) { await p.evaluate(() => { const d = document.querySelector('#forecastControls details.guidance-details'); if (d) d.open = true; document.getElementById('runMsg')?.scrollIntoView(); }); await p.screenshot({ path: path.join(shots, 'blend-demo-429-phone.png') }); }
    check(state.errors.length === 0, `demo, ${label}: no script errors ${state.errors.join('; ')}`);
    await ctx.close();
  }
}

/* shared request: the blend's own requests (7-day forecasts with daily values, and 7-day ensembles) are identical, parameter
   for parameter, on Blend and Event Manager for the same point. Extra requests either page makes for other panels
   (3-day hourly detail, broadcast rain chances) are listed, not compared. */
async function parityChecks(base) {
  const req = (urls) => { const out = new Map(), extra = new Set(); for (const s of urls) { const u = new URL(s); if (!/open-meteo/.test(u.hostname) || u.pathname.startsWith('/data/')) continue;
    const q = u.searchParams, model = q.get('models') || 'best_match', core = q.get('forecast_days') === '7' && (u.hostname.startsWith('ensemble') || q.has('daily'));
    if (!core) { extra.add(`${u.hostname.split('.')[0]}:${model}:${q.get('forecast_days')}d`); continue; }
    out.set(`${u.hostname}|${model}`, [...q.entries()].sort().map(([k, v]) => k + '=' + v).join('&')); } return { out, extra }; };
  const a = await open(base, { seed: { ...SAVED, ops_loc: { name: V.name, lat: V.lat, lon: V.lon } } });
  await a.p.goto(`${base}/blend.html?${DEMO_Q}`); await loaded(a.p);
  const blendReq = req(a.state.urls);
  const w = await a.p.evaluate(() => { const C = window.Ops.Core, S = C.config.blend; return C.blend.presetWeights('preferred', S, Object.fromEntries([...S.extra, ...S.models].map((m) => [m.id, m.on !== false ? m.w : 0]))); });
  await a.ctx.close();
  const b = await open(base);
  await b.p.goto(`${base}/event-beta.html`); await waitFor(b.p, () => !!window.EventStore, null, 20000);
  await b.p.evaluate((e) => window.EventStore.saveEvent(e), { id: 'ev_par', name: 'Synthetic Riverfront Day', loc: { name: V.name, lat: V.lat, lon: V.lon }, tz: 'America/New_York',
    times: { setup: '2026-11-12T08:00', gates: '2026-11-12T10:00', start: '2026-11-12T11:00', end: '2026-11-12T16:00', teardown: '2026-11-12T18:00' }, gust: 25 });
  b.state.urls.length = 0;
  await b.p.goto(`${base}/event-beta.html?ev=ev_par`); await waitFor(b.p, () => /of \d+/.test(document.getElementById('sourceCoverage')?.textContent || ''), null, 40000);
  const evReq = req(b.state.urls);
  const w2 = await b.p.evaluate(() => { const C = window.Ops.Core, S = C.config.blend; return C.blend.presetWeights('preferred', S, Object.fromEntries([...S.extra, ...S.models].map((m) => [m.id, m.on !== false ? m.w : 0]))); });
  const keys = [...blendReq.out.keys()], same = keys.filter((k) => evReq.out.get(k) === blendReq.out.get(k)), diff = keys.filter((k) => !same.includes(k));
  check(keys.length >= 12 && diff.length === 0 && evReq.out.size === blendReq.out.size, `shared request: the ${keys.length} blend requests are identical on both pages${diff.length ? '; differ: ' + diff.join(', ') : ''}`);
  console.log('note: other requests, Blend only: ' + [...blendReq.extra].filter((x) => !evReq.extra.has(x)).join(', ') + ' | Event Manager only: ' + [...evReq.extra].filter((x) => !blendReq.extra.has(x)).join(', '));
  check(JSON.stringify(w) === JSON.stringify(w2) && Object.keys(w).length > 3, `shared weights: the preferred recipe gives the same weights on both pages (${Object.keys(w).length} sources)`);
  check(a.state.errors.length + b.state.errors.length === 0, 'parity: no script errors ' + [...a.state.errors, ...b.state.errors].join('; '));
  await b.ctx.close();
}

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch();
  const only = process.env.ONLY;
  for (const [k, f] of [['cohort', cohortChecks], ['persist', persistenceChecks], ['degraded', degradedChecks], ['parity', parityChecks]]) {
    if (only && only !== k) continue;
    try { await f(base); } catch (e) { failed++; console.log('FAIL ' + k + ' threw: ' + String(e.message || e).split('\n')[0]); }
  }
})().catch((e) => { failed++; console.error(e); }).finally(async () => { if (browser) await browser.close(); server.close(); console.log(failed ? `${failed} blend beta checks failed` : 'all blend beta checks passed'); process.exitCode = failed ? 1 : 0; });
