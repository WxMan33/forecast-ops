#!/usr/bin/env node
/* Offline check of the Thunder page's NBM table time zone (sweep minor, heads-up#84): when the NWS can't give the location's
   zone, the times are shown in UTC and labelled as such, never in Eastern by default. The page is served from this checkout;
   api.weather.gov is answered locally and the checkout's own NBM point file is served, with the page clock set just after
   its cycle, so nothing reaches a provider. Denver airport, a public test point.
   1. every NWS request fails: the NBM table header reads "UTC: the location's time zone is unknown", no EST anywhere in it;
   2. the NWS points answer gives America/Denver (the grid fails): the header reads MST.
   Usage: node tools/thunder-tz-check.js */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const TYPES = { '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.html': 'text/html' };
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const file = path.resolve(root, rel || 'index.html'); if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; } try { res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream'); res.end(fs.readFileSync(file)); } catch { res.writeHead(404).end(); } });
let failed = 0, passed = 0;
const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (ok) passed++; else failed++; };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/geo+json' };
const NOW = Date.parse(JSON.parse(fs.readFileSync(path.join(root, 'feeds/points/nbm-sites.json'), 'utf8')).cycle) + 3 * 3600e3;
const DEN = { lat: 39.8561, lon: -104.6737 };

async function table(browser, base, { zone }) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 960 }, deviceScaleFactor: 1, timezoneId: 'America/New_York' });
  const page = await ctx.newPage();
  await page.clock.setSystemTime(NOW);
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.fulfill({ status: 503, headers: CORS, body: '{}' })); // no provider is reached
  if (zone) await page.route(/api\.weather\.gov\/points\//, (r) => r.fulfill({ status: 200, headers: CORS, body: JSON.stringify({ properties: { gridId: 'BOU', gridX: 1, gridY: 1, timeZone: zone,
    forecast: 'https://api.weather.gov/gridpoints/BOU/1,1/forecast', forecastHourly: 'https://api.weather.gov/gridpoints/BOU/1,1/forecast/hourly', forecastGridData: 'https://api.weather.gov/gridpoints/BOU/1,1' } }) }));
  await page.goto(`${base}/thunder.html?lat=${DEN.lat}&lon=${DEN.lon}&name=DEN`);
  await page.waitForFunction(() => { const t = document.getElementById('nbmThunderTable'); return t && t.querySelector('thead'); }, null, { timeout: 30000 }).catch(() => {});
  const out = await page.evaluate(() => { const t = document.getElementById('nbmThunderTable'); return { head: t.querySelector('thead') ? t.querySelector('thead').textContent : '', text: t.textContent }; });
  await ctx.close();
  return out;
}

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch();
  try {
    const none = await table(browser, base, {});
    check(/UTC: the location's time zone is unknown/.test(none.head) && !/\bE[SD]T\b/.test(none.text), `NWS failed: NBM times in UTC, said so ("${none.head.slice(0, 70)}")`);
    const den = await table(browser, base, { zone: 'America/Denver' });
    check(/Time \(MST\)/.test(den.head), `NWS zone America/Denver: NBM times in MST ("${den.head.slice(0, 50)}")`);
  } finally { await browser.close(); server.close(); }
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
