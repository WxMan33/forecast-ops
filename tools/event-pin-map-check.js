#!/usr/bin/env node
/* Event Manager "Drop a pin" map on the shared Predictable basemap (assets/predictable-basemap.js on our vendored MapLibre;
   OpenFreeMap vector tiles). Offline: the TileJSON and tiles are answered here with a synthetic TileJSON and empty tiles,
   so the check is about the dialog, not the street detail. Desktop 1280 and phone 390:
     normal         the map opens from same-origin files only (no unpkg, no tile.openstreetmap.org); the OpenFreeMap /
                    OpenMapTiles / OpenStreetMap credit is visible; a tap sets the pin; a drag moves it; "Use this point"
                    returns that point to the venue search
     style-blocked  the TileJSON host refuses: "The map didn't load. Enter coordinates instead." and no page errors
     no-maplibre    the vendored MapLibre file is missing: the same message
   Usage: node tools/event-pin-map-check.js [out-dir] */
'use strict';
const { personal } = require('../tests/fixtures/em-profile.js');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const here = path.resolve(__dirname, '..'), out = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'event-pin-map')); fs.mkdirSync(out, { recursive: true });
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const CREDIT = 'OpenFreeMap © OpenMapTiles Data from OpenStreetMap';
const DEV = [['desktop', { viewport: { width: 1280, height: 900 } }], ['phone', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }]];
const serve = () => new Promise((ok) => { const s = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const f = path.resolve(here, rel || 'event-beta.html');
  if (!f.startsWith(here + path.sep)) { res.writeHead(403).end(); return; }
  try { res.setHeader('Content-Type', f.endsWith('.js') ? 'application/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html'); res.end(fs.readFileSync(f)); } catch { res.writeHead(404).end(); } });
  s.listen(0, '127.0.0.1', () => ok({ s, base: 'http://127.0.0.1:' + s.address().port })); });
(async () => {
  const browser = await chromium.launch(), srv = await serve();
  const TILEJSON = JSON.stringify({ tilejson: '2.0.0', tiles: ['https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf'], minzoom: 0, maxzoom: 14 });
  try {
    for (const mode of ['normal', 'style-blocked', 'no-maplibre']) for (const [dev, opt] of DEV) {
      if (mode !== 'normal' && dev === 'phone') continue;
      const L = `${dev} ${mode}:`, ctx = await browser.newContext({ ...opt, timezoneId: 'America/New_York' }), p = await ctx.newPage(), errors = [], hosts = new Set();
      p.on('pageerror', (e) => errors.push(e.message)); await p.clock.install({ time: new Date('2026-11-25T14:00:00Z') });
      await p.addInitScript(() => { localStorage.setItem('beta_analytics_optout', '1'); localStorage.setItem('ops_theme', JSON.stringify('light')); });
      await ctx.route('**/*', (r) => { const u = new URL(r.request().url()); hosts.add(u.host);
        if (u.origin === srv.base) { if (mode === 'no-maplibre' && /maplibre-gl-4\.7\.1\.js$/.test(u.pathname)) return r.fulfill({ status: 404, body: '' }); return r.continue(); }
        if (u.host === 'tiles.openfreemap.org') {
          if (mode === 'style-blocked') return r.fulfill({ status: 503, body: 'down' });
          if (u.pathname === '/planet') return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: TILEJSON });
          return r.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*' }, body: '' }); }
        return r.fulfill({ status: 200, body: '', contentType: 'text/plain' }); });
      await p.goto(personal(`${srv.base}/event-beta.html`)); await p.waitForSelector('#addOwnBtn', { state: 'visible', timeout: 30000 });
      await p.click('#addOwnBtn'); await p.waitForSelector('#fCity .vs-pinbtn', { state: 'visible', timeout: 10000 });
      await p.click('#fCity .vs-pinbtn'); await p.waitForSelector('dialog.vs-pin[open]', { timeout: 10000 });
      if (mode !== 'normal') {
        await p.waitForFunction(() => /didn't load/.test((document.querySelector('#vsMap') || {}).textContent || ''), null, { timeout: 20000 }).catch(() => {});
        const t = await p.evaluate(() => document.querySelector('#vsMap').innerText.trim());
        check(t === "The map didn't load. Enter coordinates instead." && !errors.length, `${L} the dialog says "${t}"; no page errors ${errors.join('; ')}`);
        await p.screenshot({ path: path.join(out, `pin-${mode}-${dev}.png`) }); await ctx.close(); continue;
      }
      await p.waitForFunction(() => document.querySelector('#vsMap canvas.maplibregl-canvas'), null, { timeout: 20000 }); await p.waitForTimeout(1500);
      const a = await p.evaluate(() => { const at = document.querySelector('#vsMap .maplibregl-ctrl-attrib'), dlg = document.querySelector('dialog.vs-pin').getBoundingClientRect(), r = at && at.getBoundingClientRect();
        return { credit: at ? at.innerText.replace(/\s+/g, ' ').trim() : '', inside: !!r && r.width > 0 && r.top >= dlg.top && r.bottom <= dlg.bottom && r.left >= dlg.left - 1 && r.right <= dlg.right + 1,
          leaflet: !!document.querySelector('.leaflet-container'), sw: document.documentElement.scrollWidth > innerWidth + 1 }; });
      check(!hosts.has('unpkg.com') && !hosts.has('tile.openstreetmap.org') && !a.leaflet, `${L} no unpkg and no tile.openstreetmap.org requests; MapLibre map, not Leaflet (hosts: ${[...hosts].filter((h) => !/127\.0\.0\.1/.test(h)).join(', ') || 'none'})`);
      check(a.credit.includes(CREDIT) && a.inside, `${L} the map credit is visible inside the dialog ("${a.credit}")`);
      const box = await p.locator('#vsMap').boundingBox();
      await p.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5); await p.waitForTimeout(300);
      const s1 = await p.evaluate(() => ({ at: document.querySelector('#vsPinAt').textContent, ok: !document.querySelector('#vsPinOk').disabled, marker: !!document.querySelector('#vsMap .maplibregl-marker') }));
      check(/^Pin at -?\d+\.\d+, -?\d+\.\d+$/.test(s1.at) && s1.ok && s1.marker, `${L} a tap sets the pin ("${s1.at}"); "Use this point" is enabled`);
      const mk = await p.locator('#vsMap .maplibregl-marker').boundingBox();
      await p.mouse.move(mk.x + mk.width / 2, mk.y + mk.height - 4); await p.mouse.down(); await p.mouse.move(mk.x + mk.width / 2 + 60, mk.y + mk.height - 4 + 40, { steps: 8 }); await p.mouse.up(); await p.waitForTimeout(300);
      const s2 = await p.evaluate(() => document.querySelector('#vsPinAt').textContent);
      check(s2 !== s1.at && /^Pin at /.test(s2), `${L} dragging the pin moves the point ("${s1.at}" → "${s2}")`);
      await p.screenshot({ path: path.join(out, `pin-normal-${dev}.png`) });
      await p.click('#vsPinOk'); await p.waitForTimeout(400);
      const s3 = await p.evaluate(() => ({ open: !!document.querySelector('dialog.vs-pin'), msg: (document.querySelector('#fCity .vs-msg') || {}).textContent || '' }));
      check(!s3.open && s3.msg === `Selected: ${s2}` && !a.sw && !errors.length, `${L} "Use this point" closes the map and the venue search shows "${s3.msg}"; no sideways scroll; no page errors ${errors.join('; ')}`);
      await ctx.close();
    }
  } catch (e) { console.log('FAIL ' + (e.stack || e)); failed++; }
  await browser.close(); srv.s.close();
  console.log(failed ? `${failed} pin-map checks failed` : 'all pin-map checks passed'); process.exit(failed ? 1 : 0);
})();
