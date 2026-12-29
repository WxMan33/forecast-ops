#!/usr/bin/env node
/* Rain wording vs rain numbers (heads-up #76, Dec 17): the phase cards, the hourly grid and the printout use one rounding
   rule (BetaStory.formatPrecipPercent: nearest 5%, a small nonzero chance reads "<5%"), and "No rain expected" appears
   only when every displayed value is "<5%" or 0% (BetaStory.precipShowsNone). A peak from 2.5% to 4.99% displays as 5%,
   so it is never called "No rain expected".
   The sample event on the simulated network (tests/fixtures/source-sim.js), with every forecast hour's blended rain
   chance set to one value (2.4, 2.5, 4.99, 5.0) and no rain amount: the real page, engines and printout draw from it.
   Usage: node tools/event-rain-rounding-check.js [out-dir] */
'use strict';
const { personal } = require('../tests/fixtures/em-profile.js');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const sim = require('../tests/fixtures/source-sim.js');
const root = path.resolve(__dirname, '..'), out = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'event-rain-rounding')); fs.mkdirSync(out, { recursive: true });
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const f = path.resolve(root, rel || 'event-beta.html');
  if (!f.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
  try { res.setHeader('Content-Type', f.endsWith('.js') ? 'application/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html'); res.end(fs.readFileSync(f)); } catch { res.writeHead(404).end(); } });
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const CORS = { 'Access-Control-Allow-Origin': '*' }, NOW = Date.parse('2026-11-11T20:30:00Z');
/* every blended hour with data gets rain chance X and no amount (wraps HourlyModel.blendHours, which the grid, the cards and
   the printout all read) */
const pin = (X) => `\n;(function(){var M=window.HourlyModel,f=M.blendHours;M.blendHours=function(){return f.apply(this,arguments).map(function(h){return h&&h.state==="ok"?Object.assign({},h,{pop:${X},qpf:0,chance:0}):h;});};})();\n`;
const CASES = [{ X: 2.4, shown: '<5%', none: true }, { X: 2.5, shown: '5%', none: false }, { X: 4.99, shown: '5%', none: false }, { X: 5.0, shown: '5%', none: false }];
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port, browser = await chromium.launch();
  try {
    for (const c of CASES) {
      const L = `peak ${c.X}%:`, ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'America/New_York' }), p = await ctx.newPage(), errors = [], log = [];
      p.on('pageerror', (e) => errors.push(e.message));
      await ctx.route('**/*', async (r) => { const url = r.request().url(), u = new URL(url);
        if (u.origin === base) { if (u.pathname === '/assets/hourly-model.js') return r.fulfill({ contentType: 'application/javascript', body: fs.readFileSync(path.join(root, 'assets/hourly-model.js'), 'utf8') + pin(c.X) }); return r.continue(); }
        if (/^(api|ensemble-api)\.open-meteo\.com$|^api\.weather\.gov$/.test(u.hostname)) { const a = await sim.answer(url, { alerts: { features: [] } }, NOW, log).catch(() => null);
          if (!a) return r.fulfill({ status: 404, headers: CORS, body: '' }); if (a.hang) return;
          return r.fulfill({ status: a.status, headers: { ...CORS, ...(a.headers || {}) }, contentType: 'application/json', body: a.body }); }
        return r.fulfill({ status: 200, headers: CORS, body: '' }); });
      await p.clock.install({ time: new Date(NOW - 60000) }); await p.clock.pauseAt(new Date(NOW));
      await p.addInitScript(() => { localStorage.setItem('ops_theme', JSON.stringify('light')); localStorage.setItem('beta_analytics_optout', '1'); window.print = () => {}; });
      await p.goto(personal(base + '/event-beta.html'));
      for (let i = 0; i < 300 && !(await p.evaluate(() => document.body.dataset.loaded && document.querySelector('#evGrid .hg-t') && document.querySelector('#printView .pv-p2'))); i++) { await p.clock.runFor(200); await new Promise((r) => setTimeout(r, 30)); }
      await p.waitForTimeout(300);
      const r = await p.evaluate(() => ({
        cards: [...document.querySelectorAll('.bx-phase[data-phase] [data-peak]')].map((e) => e.textContent.trim()),
        grid: [...document.querySelectorAll('#evGrid tr[data-row="pop"] td .hg-v')].map((e) => e.textContent.trim()).filter((t) => t && t !== '—'),
        print: [...document.querySelectorAll('#printView td[data-pop]')].map((e) => e.textContent.trim()).filter((t) => /%$/.test(t)),
        printText: document.getElementById('printView').innerText }));
      const same = (a) => a.length > 0 && a.every((t) => t === c.shown);
      check(same(r.grid), `${L} every hourly grid cell reads ${c.shown} (${[...new Set(r.grid)].join(', ')}; ${r.grid.length} cells)`);
      check(same(r.print), `${L} every printed hourly cell reads ${c.shown} (${[...new Set(r.print)].join(', ')}; ${r.print.length} cells)`);
      check(r.cards.length > 0 && r.cards.every((t) => t === (c.none ? 'No rain expected' : c.shown)), `${L} every phase card's peak reads ${c.none ? '"No rain expected"' : c.shown} (${[...new Set(r.cards)].join(', ')})`);
      check(/No rain expected/.test(r.printText) === c.none && /rain chance under 5%/.test(r.printText) === c.none, `${L} the printout says "No rain expected" / "under 5%" ${c.none ? 'as the grid shows <5%' : 'nowhere, as the grid shows 5%'}`);
      check(!errors.length, `${L} no script errors ${errors.join('; ')}`);
      if (c.X === 4.99) await p.screenshot({ path: path.join(out, 'rain-4.99-phone.png'), fullPage: false });
      await ctx.close();
    }
  } catch (e) { failed++; console.log('FAIL threw: ' + String(e.stack || e).split('\n')[0]); }
  await browser.close(); server.close(); console.log(failed ? `${failed} rain-rounding checks failed` : 'all rain-rounding checks passed'); process.exit(failed ? 1 : 0);
})();
