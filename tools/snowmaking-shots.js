'use strict';
/* Snowmaking visual-review screenshots (forecast-ops #223): sustained, split, rainmorning, clearby and unavailable (no network)
   at 1366, 390 and 320 px, viewport and full page, plus the page-wide horizontal scroll for each.
   Usage: node tools/snowmaking-shots.js <out-dir> [base-url]   (default: serves this checkout on 127.0.0.1)
   Run it on two heads for before/after. Offline: every request outside the page is refused. */
const path = require('path'), fs = require('fs'), http = require('http');
const { chromium } = require('playwright');
const [out = 'snowmaking-shots', baseArg] = process.argv.slice(2);
const STATES = { sustained: '?case=sustained', split: '?case=split', rainmorning: '?case=rainmorning', clearby: '?case=clearby', unavailable: '' };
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
  await b.close(); if (srv) srv.close();
  fs.writeFileSync(path.join(out, 'report.txt'), rep.join('\n') + '\n'); console.log(rep.join('\n'));
})();
