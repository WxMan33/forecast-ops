#!/usr/bin/env node
/* Offline check of Winter's status chip on the commercial profile (sweep item 7, heads-up#84): when no source loads,
   the chip says NO DATA, never PARTIAL DATA. The page is served from this checkout; api.weather.gov and the NOAA point
   files are answered locally (failures, or the checkout's own point files), so nothing reaches a provider. Denver
   airport, a public test point.
   1. every source fails (NBM file 404, HRRR file 429, NWS 503): chip NO DATA (error style), the reasons on hover;
   2. NWS fails but the point files load (the page clock is set just after their NBM cycle): chip PARTIAL DATA, as before.
   Usage: node tools/winter-no-data-check.js */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const TYPES = { '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.html': 'text/html' };
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const file = path.resolve(root, rel || 'index.html'); if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; } try { res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream'); res.end(fs.readFileSync(file)); } catch { res.writeHead(404).end(); } });
let failed = 0, passed = 0;
const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (ok) passed++; else failed++; };
const CORS = { 'Access-Control-Allow-Origin': '*' };
const NOW = Date.parse(JSON.parse(fs.readFileSync(path.join(root, 'feeds/points/nbm-sites.json'), 'utf8')).cycle) + 3 * 3600e3;

async function chip(browser, base, { pointsFail }) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 960 }, deviceScaleFactor: 1, timezoneId: 'America/New_York' });
  const page = await ctx.newPage();
  await page.clock.setSystemTime(NOW); // the checkout's point files stay fresh: the page's clock is 3 hours after their NBM cycle
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.fulfill({ status: 503, headers: CORS, body: '{}' })); // no provider is reached
  if (pointsFail) {
    await page.route(/feeds\/points\/nbm-sites\.json/, (r) => r.fulfill({ status: 404, body: 'not found' }));
    await page.route(/feeds\/points\/hrrr-sites\.json/, (r) => r.fulfill({ status: 429, headers: { 'Retry-After': '60' }, body: '{}' }));
  }
  await page.goto(`${base}/winter.html?lat=39.8561&lon=-104.6737&name=DEN`);
  await page.waitForFunction(() => { const c = document.getElementById('dataChip'); return c && !/FETCHING|LOADING/i.test(c.textContent) && /DATA|LOADED|COMMERCIAL/.test(c.textContent); }, null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(500);
  const out = await page.evaluate(() => { const c = document.getElementById('dataChip'); return { text: c.textContent, cls: c.className, title: c.title, msg: document.getElementById('runMsg').textContent }; });
  await ctx.close();
  return out;
}

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch();
  try {
    const none = await chip(browser, base, { pointsFail: true });
    check(/^NO DATA/.test(none.text) && /\berr\b/.test(none.cls) && /No source is available/.test(none.msg), `every source failed: chip "${none.text}" (${none.cls}), message "${none.msg.slice(0, 60)}"`);
    check(/NWS/.test(none.title) && /NBM/.test(none.title) && /HRRR/.test(none.title), `…the reasons on hover (${none.title.replace(/\n/g, ' | ').slice(0, 160)})`);
    const some = await chip(browser, base, { pointsFail: false });
    check(/^PARTIAL DATA/.test(some.text) && /NWS/.test(some.title), `NWS failed, point files loaded: chip "${some.text}"`);
  } finally { await browser.close(); server.close(); }
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
