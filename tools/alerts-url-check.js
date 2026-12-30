#!/usr/bin/env node
/* NWS alerts URLs: every api.weather.gov/alerts request the pages make is one NWS accepts (heads-up#88, release-train-1230).
   NWS answers 400 to an unknown or malformed parameter, so point= must be exactly "lat,lon": a cache key such as
   "lat,lon|no-air" (ThreatsLive.outlookFor with { air: false }) must never reach the URL, or Blend and Severe show
   "alerts not confirmed". Blend, Severe and the Threat Map load with synthetic answers (tests/fixtures/source-sim.js);
   an alerts request NWS would refuse is answered 400 here as NWS does; then outlookFor is called with { air: false } and
   with its default, and both must report the alerts as confirmed. Offline: nothing reaches a provider.
   Usage: node tools/alerts-url-check.js */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '..'); const sim = require('../tests/fixtures/source-sim.js');
const NOW = Date.parse('2026-11-11T13:30:00Z'), CORS = { 'Access-Control-Allow-Origin': '*' };
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => { const f = path.resolve(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, '') || 'index.html');
  if (!f.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); res.end(d); }); });
const NUM = '-?\\d{1,3}(\\.\\d+)?', POINT = new RegExp(`^${NUM},${NUM}$`);
const ALLOWED = new Set(['point', 'area', 'zone', 'status', 'message_type', 'event', 'urgency', 'severity', 'certainty', 'limit', 'region', 'region_type', 'code', 'start', 'end', 'cursor']);
/* NWS's own rule as we know it: unknown parameter or malformed point -> 400 */
function valid(u) { for (const k of u.searchParams.keys()) if (!ALLOWED.has(k)) return 'unknown parameter ' + k;
  const p = u.searchParams.get('point'); if (p !== null && !POINT.test(p)) return 'malformed point "' + p + '"'; return null; }
let failed = 0; const check = (ok, n) => { console.log((ok ? 'PASS ' : 'FAIL ') + n); if (!ok) failed++; };
/* the rule itself: a plain point passes; the cache-key suffix and an unknown parameter are refused */
const A = 'https://api.weather.gov/alerts/active?point=';
check(valid(new URL(A + '39.0446,-84.6723')) === null, 'rule: a plain "lat,lon" point is accepted');
check(/malformed point/.test(valid(new URL(A + '39.0446,-84.6723|no-air')) || ''), 'rule: "lat,lon|no-air" is refused as NWS does');
check(/unknown parameter/.test(valid(new URL(A + '39.0446,-84.6723&_=1')) || ''), 'rule: an unknown parameter is refused as NWS does');
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  try {
    for (const page of ['blend.html', 'severe.html', 'threats.html']) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'America/New_York' }), seen = [];
      await ctx.route('**/*', async (r) => { const u = new URL(r.request().url());
        if (u.origin === base) return r.continue();
        if (u.hostname === 'api.weather.gov' && /^\/alerts/.test(u.pathname)) { const bad = valid(u); seen.push({ url: u.pathname + u.search, bad });
          if (bad) return r.fulfill({ status: 400, headers: CORS, contentType: 'application/problem+json', body: JSON.stringify({ status: 400, detail: bad }) }); }
        if (u.hostname === 'api.weather.gov') { const a = await sim.answer(u.href, {}, NOW, []).catch(() => null);
          if (a && !a.hang) return r.fulfill({ status: a.status, headers: { ...CORS, ...(a.headers || {}) }, contentType: 'application/json', body: a.body }); }
        return r.fulfill({ status: 503, headers: CORS, body: '' }); });
      await ctx.addInitScript(() => { localStorage.setItem('beta_analytics_optout', '1'); localStorage.setItem('fo_analytics_optout', '1'); localStorage.setItem('ops_cvg_default_v1', 'true'); });
      const p = await ctx.newPage(); await p.goto(`${base}/${page}`); await p.waitForTimeout(6000);
      /* the direct call, both ways, whatever the page did on its own */
      const direct = await p.evaluate(async () => { if (!window.ThreatsLive || !window.ThreatsLive.outlookFor) return 'no ThreatsLive.outlookFor';
        const a = await window.ThreatsLive.outlookFor(39.0446, -84.6723, { air: false }); const b = await window.ThreatsLive.outlookFor(39.0446, -84.6723);
        return { noAir: a.states.alerts, air: b.states.alerts }; }).catch((e) => e.message);
      await p.waitForTimeout(500);
      const alertsReq = seen.filter((s) => /point=/.test(s.url));
      check(alertsReq.length > 0, `${page}: point alerts requested (${alertsReq.length})`);
      const bad = seen.filter((s) => s.bad);
      check(!bad.length, `${page}: every alerts URL valid for NWS (${bad.map((s) => s.url + ' -> ' + s.bad).join('; ') || 'all ok'})`);
      check(typeof direct === 'object' && direct.noAir === 'ok' && direct.air === 'ok', `${page}: outlookFor alerts state with air:false and default (${JSON.stringify(direct)})`);
      await ctx.close();
    }
  } finally { await browser.close(); server.close(); }
  console.log(failed ? `${failed} failed` : 'ok - alerts URLs valid'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
