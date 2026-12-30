'use strict';
/* Snowmaking visual-review screenshots (forecast-ops #223): sustained, split, rainmorning, clearby, race (resort event) and unavailable (no network)
   at 1366, 390 and 320 px, viewport and full page, plus the page-wide horizontal scroll for each.
   Usage: node tools/snowmaking-shots.js <out-dir> [base-url]   (default: serves this checkout on 127.0.0.1)
   Run it on two heads for before/after. Offline: every request outside the page is refused.
   It also captures Event Manager (event-beta.html with its own offline layout fixture, tests/fixtures/event-polish-data.js) at the same widths as em-<w>.png, the design benchmark (#223 8040009356). */
const path = require('path'), fs = require('fs'), http = require('http');
const { chromium } = require('playwright');
const [out = 'snowmaking-shots', baseArg] = process.argv.slice(2);
const STATES = { sustained: '?case=sustained', split: '?case=split', rainmorning: '?case=rainmorning', clearby: '?case=clearby', race: '?case=race', unavailable: '' };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
function serve(root) { return http.createServer((q, r) => { const f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }); }
(async () => {
  fs.mkdirSync(out, { recursive: true });
  let srv = null, base = baseArg;
  if (!base) { srv = serve(path.resolve(__dirname, '..')).listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r)); base = `http://127.0.0.1:${srv.address().port}`; }
  const b = await chromium.launch(), rep = [];
  for (const w of [1366, 390, 320]) for (const [id, qs] of Object.entries(STATES)) {
    const ctx = await b.newContext({ viewport: { width: w, height: 900 }, timezoneId: 'America/New_York' }), p = await ctx.newPage();
    await ctx.route('**/*', (r) => (r.request().url().startsWith(base) ? r.continue() : r.abort()));
    await p.goto(`${base}/snowmaking.html${qs}`); await p.waitForFunction(() => document.body.dataset.ready, null, { timeout: 20000 }).catch(() => {});
    const hx = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await p.screenshot({ path: path.join(out, `${id}-${w}.png`) }); await p.screenshot({ path: path.join(out, `${id}-${w}-full.png`), fullPage: true });
    rep.push(`${id} ${w}px: horizontal scroll ${hx}px`); await ctx.close();
  }
  const fixture = path.resolve(__dirname, '..', 'tests/fixtures/event-polish-data.js'), em = path.resolve(__dirname, '..', 'assets/beta-event.js');
  if (fs.existsSync(fixture)) for (const w of [1366, 390, 320]) { /* Event Manager, as its own layout check renders it (clock fixed at the fixture's time) */
    const ctx = await b.newContext({ viewport: { width: w, height: 900 }, timezoneId: 'America/New_York' }), p = await ctx.newPage(); await p.clock.install({ time: new Date('2026-11-11T20:30:00Z') });
    await p.addInitScript(() => { localStorage.setItem('ops_theme', '"dark"'); localStorage.setItem('beta_analytics_optout', '1'); });
    await ctx.route('**/*', (r) => { const u = new URL(r.request().url()); if (!r.request().url().startsWith(base)) return r.abort();
      if (u.pathname === '/assets/beta-event.js') return r.fulfill({ contentType: 'application/javascript', body: fs.readFileSync(fixture, 'utf8') + '\n' + fs.readFileSync(em, 'utf8') }); return r.continue(); });
    await p.goto(`${base}/event-beta.html`); await p.waitForFunction(() => document.body.dataset.loaded, null, { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(400);
    await p.screenshot({ path: path.join(out, `em-${w}.png`) }); await p.screenshot({ path: path.join(out, `em-${w}-full.png`), fullPage: true }); await ctx.close();
  }
  await b.close(); if (srv) srv.close();
  fs.writeFileSync(path.join(out, 'report.txt'), rep.join('\n') + '\n'); console.log(rep.join('\n'));
})();
