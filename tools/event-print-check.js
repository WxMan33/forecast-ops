#!/usr/bin/env node
/* The two-page Event Manager printout (US Letter), from the forecast the page already loaded. SYNTHETIC weather (the
   labelled tests/fixtures samples); not a forecast and not a calculation check. Cases: a stadium event with gates, a
   wedding with a gap between slots, a multi-day event (one selected day and All days), partial guidance, an active
   warning.
   Page 1: an active warning first, then the concern, the schedule and the next weather check; missing guidance named.
   Page 2: the hourly outlook bars (darker where an hour needs attention), the venue gust-limit line, a three-item key, short callouts, the hourly table, and the "first 24 hours only" note when it applies.
   Every case: exactly two pages, nothing clipped, and the three bar shades told apart in grayscale.
   Usage: node tools/event-print-check.js [out-dir] */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { execFileSync } = require('node:child_process'), { chromium } = require('playwright');
const here = path.resolve(__dirname, '..'), out = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'event-print')); fs.mkdirSync(out, { recursive: true });
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const D = '2026-11-26', venue = { name: 'Riverfront park (synthetic), Cincinnati, OH', lat: 39.1, lon: -84.5 };
const E = (o, g = 25) => '?e=' + encodeURIComponent(JSON.stringify({ v: venue, z: 'America/New_York', ...(g ? { g } : {}), ...o }));
const wedding = { n: 'Garden wedding', t: { start: `${D}T13:00`, end: `${D}T22:00` }, s: [['Vendor setup', `${D}T13:00`, `${D}T15:00`], ['Outdoor ceremony', `${D}T16:00`, `${D}T16:30`, { m: 1 }], ['Reception', `${D}T17:00`, `${D}T22:00`]] };
const fest = { n: 'Riverside weekend festival', t: { start: '2026-11-27T17:00', end: '2026-11-29T18:00' }, s: [['Friday set', '2026-11-27T17:00', '2026-11-27T23:00'], ['Main day', '2026-11-28T10:00', '2026-11-28T23:00', { m: 1 }], ['Closing day', '2026-11-29T10:00', '2026-11-29T18:00']] };
const SL = 'event-slots-data.js', TG = 'event-thanksgiving-replay.js', C1 = '2026-11-25T14:00:00Z', C2 = '2026-11-25T19:30:00Z';
const CASES = [
  { name: 'stadium with gates', q: '', fx: TG, clock: C2, gates: true, limit: true },
  { name: 'wedding with a gap', q: E(wedding, 30) + '&wx=gap&meta=a', fx: SL, clock: C1, limit: '30 mph limit' }, // the venue's own limit
  { name: 'multi-day, Saturday', q: E(fest) + '&wx=festival&meta=a&day=2026-11-28', fx: SL, clock: C1, limit: true },
  { name: 'multi-day, All days', q: E(fest, 0) + '&wx=festival&meta=a&day=all', fx: SL, clock: C1, limit: '25 mph default limit', first24: true }, // no limit saved
  { name: 'partial guidance', q: '?tg=missing', fx: TG, clock: C2, missing: true, limit: true },
  { name: 'active warning', q: '?tg=warning', fx: TG, clock: C2, warn: true, limit: true },
  { name: 'long venue name', q: E({ ...wedding, v: { ...venue, name: 'Grand Riverside Botanical Conservatory & Lakeside Pavilion (synthetic), Ohio' } }, 30) + '&wx=gap&meta=a', fx: SL, clock: C1, limit: '30 mph limit', longVenue: true },
  { name: 'long schedule', q: E({ n: 'Garden wedding weekend: rehearsal, ceremony and reception', t: { start: `${D}T10:00`, end: `${D}T23:00` }, s: [['Vendor load-in', `${D}T10:00`, `${D}T12:00`], ['Tent and stage build', `${D}T12:00`, `${D}T13:30`], ['Bridal portraits', `${D}T13:30`, `${D}T14:30`], ['Guest arrival', `${D}T15:00`, `${D}T15:45`], ['Outdoor ceremony', `${D}T16:00`, `${D}T16:30`, { m: 1 }], ['Cocktail hour on the lawn', `${D}T16:45`, `${D}T17:45`], ['Reception and dinner', `${D}T18:00`, `${D}T21:30`], ['Sparkler send-off', `${D}T21:45`, `${D}T22:15`]] }, 30) + '&wx=gap&meta=a', fx: SL, clock: C1, limit: '30 mph limit', longSched: 8 },
];
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const f = path.resolve(here, rel || 'event-beta.html');
  if (!f.startsWith(here + path.sep)) { res.writeHead(403).end(); return; }
  try { res.setHeader('Content-Type', f.endsWith('.js') ? 'application/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html'); res.end(fs.readFileSync(f)); } catch { res.writeHead(404).end(); } });
const lum = (rgb) => { const m = String(rgb).match(/[\d.]+/g); if (!m) return null; const [r, g, b] = m.slice(0, 3).map(Number); return 0.299 * r + 0.587 * g + 0.114 * b; };
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port, browser = await chromium.launch();
  try {
    for (const c of CASES) {
      const L = `${c.name}:`, ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'America/New_York' }), p = await ctx.newPage(), errors = [];
      p.on('pageerror', (e) => errors.push(e.message)); await p.clock.install({ time: new Date(c.clock) });
      await p.addInitScript(() => { localStorage.setItem('ops_theme', JSON.stringify('light')); localStorage.setItem('beta_analytics_optout', '1'); window.print = () => {}; });
      const fx = fs.readFileSync(path.join(here, 'tests/fixtures', c.fx), 'utf8');
      await ctx.route('**/*', (r) => { const u = new URL(r.request().url()); if (u.origin !== base) return r.fulfill({ status: 200, body: '', contentType: u.pathname.endsWith('.js') ? 'application/javascript' : 'text/plain' });
        if (u.pathname === '/assets/beta-event.js') return r.fulfill({ contentType: 'application/javascript', body: fx + '\n' + fs.readFileSync(path.join(here, 'assets/beta-event.js'), 'utf8') }); return r.continue(); });
      await p.goto(`${base}/event-beta.html${c.q}`); await p.waitForFunction(() => document.body.dataset.loaded, null, { timeout: 30000 }); await p.waitForTimeout(600);
      await p.emulateMedia({ media: 'print' }); await p.setViewportSize({ width: Math.round(7.4 * 96), height: 1056 }); await p.evaluate(() => window.dispatchEvent(new Event('beforeprint'))); await p.waitForTimeout(300);
      const d = await p.evaluate(() => { const pv = document.getElementById('printView'), p1 = pv.querySelector('.pv-p1'), p2 = pv.querySelector('.pv-p2'), at = p2 && p2.querySelector('.at');
        const pos = (root, sel) => { const e = root && root.querySelector(sel); return e ? Math.round(e.getBoundingClientRect().top) : null; };
        const clipped = [...pv.querySelectorAll('.pv-page *')].filter((e) => { const cs = getComputedStyle(e); if (cs.display === 'none' || !e.offsetParent || e.closest('.at-track')) return false; return e.scrollWidth > e.clientWidth + 2 && cs.overflow !== 'visible'; }).map((e) => e.className || e.tagName).slice(0, 4);
        const bg = (sel) => { const e = p2 && p2.querySelector(sel); return e ? getComputedStyle(e).backgroundColor : null; };
        return { p1: p1 ? p1.innerText.replace(/\s+/g, ' ') : '', p2: p2 ? p2.innerText.replace(/\s+/g, ' ') : '', urgentTop: pos(p1, '[data-pv="official"]'), leadTop: pos(p1, '[data-pv="lead"]'),
          chart: !!at, chartBeforeTable: !!(at && p2.querySelector('.pv-hours') && (at.compareDocumentPosition(p2.querySelector('.pv-hours')) & Node.DOCUMENT_POSITION_FOLLOWING)),
          rows: at ? [...at.querySelectorAll('.at-row[data-track]')].map((r) => r.dataset.track) : [], limitLine: !!(at && at.querySelector('.at-limit[data-limit]')), limitDefault: !!(at && at.querySelector('.at-limit[data-default]')), limitText: at && at.querySelector('.at-row[data-track="wind"] small') ? at.querySelector('.at-row[data-track="wind"] small').textContent : '',
          axis: at && at.querySelector('.at-axis') ? (() => { const ax = at.querySelector('.at-axis').getBoundingClientRect(); return [...at.querySelectorAll('.at-axis span')].filter((x) => getComputedStyle(x).display !== 'none').map((x) => { const r = x.getBoundingClientRect(); return { t: x.textContent, l: r.left - ax.left, r: r.right - ax.left, w: ax.width }; }); })() : [], key: at ? [...at.querySelectorAll('.at-key > span')].map((s) => s.textContent.trim()) : [],
          hitBg: bg('.at-key .k-hit'), valBg: bg('.at-key .k-val'), trackBg: getComputedStyle(at ? at.querySelector('.at-track') : document.body).backgroundColor,
          minFont: (() => { let m = 99, where = ''; for (const e of pv.querySelectorAll('.pv-page *')) { if (!e.offsetParent || e.closest('.at-track')) continue; if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue; const px = parseFloat(getComputedStyle(e).fontSize); if (px < m) { m = px; where = (e.className || e.tagName) + ': ' + e.textContent.trim().slice(0, 30); } } return { pt: Math.round(m * 0.75 * 10) / 10, where }; })(),
          overRight: (() => { const pg = pv.querySelector('.pv-page').getBoundingClientRect(); return [...pv.querySelectorAll('.pv-page *')].filter((e) => e.offsetParent && e.getBoundingClientRect().width && e.getBoundingClientRect().right > pg.right + 0.5).map((e) => (e.className || e.tagName) + ' +' + (e.getBoundingClientRect().right - pg.right).toFixed(1) + 'px').slice(0, 4); })(),
          issuedLines: (() => { const e = pv.querySelector('.pv-p1 .pv-iss'); if (!e) return 0; const tops = []; const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { const r = document.createRange(); r.selectNodeContents(n); for (const x of r.getClientRects()) if (x.width) tops.push(x.top + x.height / 2); } return tops.sort((a, b) => a - b).filter((t, i, a) => !i || t - a[i - 1] > 3).length; })(),
          venueText: (pv.querySelector('.pv-p1 .pv-venue') || {}).textContent || '', schedCells: pv.querySelectorAll('.pv-p1 .pv-sched [data-slot], .pv-p1 .pv-sched td, .pv-p1 .pv-sched li').length,
          watch: p2 && p2.querySelector('[data-watchbox]') ? p2.querySelector('[data-watchbox]').innerText.replace(/\s+/g, ' ') : '', clipped, fit: pv.dataset.fit || '' }; });
      const pdfPath = path.join(out, c.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '.pdf'), pdf = await p.pdf({ path: pdfPath, preferCSSPageSize: true, printBackground: true });
      const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
      check(pages === 2 && !errors.length, `${L} exactly two US Letter pages (${pages}; fit ${d.fit}), no script errors ${errors.join('; ')}`);
      check(!d.clipped.length, `${L} nothing clipped on either page ${d.clipped.join(', ')}`);
      check(!d.overRight.length, `${L} nothing crosses the right margin ${d.overRight.join(', ')}`);
      check(d.minFont.pt >= 7.5, `${L} smallest printed text is at least 7.5 pt (${d.minFont.pt} pt, ${d.minFont.where})`);
      check(d.issuedLines <= 2, `${L} the issue time and time zone stay together (${d.issuedLines} lines)`);
      if (c.longVenue) check(/Lakeside Pavilion \(synthetic\), Ohio$/.test(d.venueText.trim()), `${L} the long venue name (shared links keep up to 80 characters) is printed in full`);
      if (c.longSched) check(['Vendor load-in', 'Bridal portraits', 'Cocktail hour on the lawn', 'Sparkler send-off'].every((x) => d.p1.includes(x)), `${L} all ${c.longSched} slots are named on page 1`);
      /* page 1: decision and timing */
      check(/Next weather check/.test(d.p1) && /Event schedule/.test(d.p1) && d.leadTop != null, `${L} page 1 has the concern, the event schedule and the next weather check`);
      if (c.warn) check(d.urgentTop != null && d.urgentTop < d.leadTop && /Official NWS alert in effect Flash Flood Warning/i.test(d.p1), `${L} page 1 leads with the active warning, above the forecast concern (${d.urgentTop} < ${d.leadTop})`);
      else check(d.urgentTop == null || d.urgentTop > d.leadTop, `${L} without an active warning the alert check follows the concern`);
      if (c.gates) check(/Gates\s*6:30–9 AM/.test(d.p1), `${L} the schedule shows the gates window`);
      if (c.missing) check(/Missing guidance:/.test(d.p1) && /9–11 AM/.test(d.p1), `${L} page 1 names the missing 9–11 AM hours`);
      check(!/pending Check again/.test(d.p1) && !/\. no weather change/.test(d.p1), `${L} page 1 sentences end and begin cleanly`);
      /* page 2: the hourly outlook */
      check(d.chart && d.chartBeforeTable && ['schedule', 'rain', 'wind', 'lightning'].every((k) => d.rows.includes(k)), `${L} page 2 opens with the hourly outlook bars (schedule, rain, gusts, lightning) above the table (${d.rows.join(', ')})`);
      check(d.key.length === 3 && /Needs attention/.test(d.key[0]) && /Forecast/.test(d.key[1]) && /No data \(not zero\)/.test(d.key[2]), `${L} a three-item key (${d.key.join(' | ')})`);
      check(d.limitLine, `${L} the venue gust-limit line is drawn on the gusts bars (every event carries a limit: the venue's own or the 25 mph standard)`);
      if (typeof c.limit === 'string') check(d.limitText.includes(c.limit) && d.limitDefault === /default/.test(c.limit) && (/default/.test(c.limit) || !/default/.test(d.limitText)),
        `${L} the gusts line reads "${c.limit}" (a saved venue limit is shown as is; the 25 mph fallback is labeled as the default, not as venue policy): "${d.limitText}"`);
      /* timeline labels: none overlap and none run off the axis (the first two used to collide on a multi-day printout) */
      const ov = d.axis.filter((a, i) => i && a.l < d.axis[i - 1].r + 2).map((a, i) => `"${d.axis[i].t}" / "${a.t}"`);
      check(d.axis.length >= 2 && !ov.length && d.axis.every((a) => a.l >= -1 && a.r <= a.w + 1), `${L} timeline labels are readable: no overlaps or overruns (${d.axis.map((a) => a.t).join(' · ')}) ${ov.join(', ')}`);
      check(d.watch.length > 0 && d.watch.length <= 420, `${L} the callouts under the bars stay short (${d.watch.length} characters)`);
      if (c.first24) check(/First 24 hours only \(24 of 50\)/.test(d.p2), `${L} the "first 24 hours only" coverage note is kept`);
      /* grayscale: "needs attention", "forecast" and the empty track are three clearly different grays */
      const [h, v, t] = [lum(d.hitBg), lum(d.valBg), lum(d.trackBg)];
      check(h != null && v != null && t != null && v - h > 60 && t - v > 60, `${L} grayscale: attention, forecast and empty track differ in brightness (${Math.round(h)}, ${Math.round(v)}, ${Math.round(t)})`);
      try { execFileSync('pdftoppm', ['-r', '60', '-gray', '-png', pdfPath, pdfPath.replace(/\.pdf$/, '-gray')]); } catch { /* images are a convenience */ }
      await ctx.close();
    }
  } catch (e) { console.log('FAIL ' + (e.stack || e)); failed++; }
  await browser.close(); server.close();
  console.log(failed ? `${failed} print checks failed` : 'all print checks passed'); process.exit(failed ? 1 : 0);
})();
