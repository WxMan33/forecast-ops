#!/usr/bin/env node
/* The two-page Event Manager printout (US Letter), from the forecast the page already loaded. SYNTHETIC weather (the
   labelled tests/fixtures samples); not a forecast and not a calculation check. Cases: a stadium event with gates, a
   wedding with a gap between slots, a multi-day event (one selected day and All days), partial guidance, an active
   warning.
   Page 1 (owner correction, heads-up #76 7710261026): the concern, its window and part of the event, Watch for and the
   next weather check; "What to plan for", one line per hazard naming the local time window and the part of the event;
   the amounts once; the schedule once as a small by-part table; missing guidance named. No official alert block in any
   state: an active warning stays on the screen, not on paper.
   Page 2, read from the PDF's own text: one compact hour-by-hour table in which every flagged hour names its hazard
   in the Signal column (and "Reaches N mph … limit" at the gust limit) and a missing value reads "No data"; the "first
   24 hours only" note when it applies. No "When to watch" block, no shaded bars and no key.
   More cases: the Paycor race (rain from setup through teardown), missing lightning, gusts 1 mph over a 30 mph limit,
   an overnight slot, two rounds of rain with a dry gap (the gap is never described as rainy, on either page), and two
   rounds with a missing hour between them (named as missing, never as dry).
   Every case: exactly two pages, nothing clipped, no text under 7.5 pt, and nothing that needs color or shade to read.
   Usage: node tools/event-print-check.js [out-dir] */
'use strict';
const { personal } = require('../tests/fixtures/em-profile.js');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { execFileSync } = require('node:child_process'), { chromium } = require('playwright');
const here = path.resolve(__dirname, '..'), out = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'event-print')); fs.mkdirSync(out, { recursive: true });
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const D = '2026-11-26', venue = { name: 'Riverfront park (synthetic), Cincinnati, OH', lat: 39.1, lon: -84.5 };
const E = (o, g = 25) => '?e=' + encodeURIComponent(JSON.stringify({ v: venue, z: 'America/New_York', ...(g ? { g } : {}), ...o }));
const wedding = { n: 'Garden wedding', t: { start: `${D}T13:00`, end: `${D}T22:00` }, s: [['Vendor setup', `${D}T13:00`, `${D}T15:00`], ['Outdoor ceremony', `${D}T16:00`, `${D}T16:30`, { m: 1 }], ['Reception', `${D}T17:00`, `${D}T22:00`]] };
const fest = { n: 'Riverside weekend festival', t: { start: '2026-11-27T17:00', end: '2026-11-29T18:00' }, s: [['Friday set', '2026-11-27T17:00', '2026-11-27T23:00'], ['Main day', '2026-11-28T10:00', '2026-11-28T23:00', { m: 1 }], ['Closing day', '2026-11-29T10:00', '2026-11-29T18:00']] };
const SL = 'event-slots-data.js', TG = 'event-thanksgiving-replay.js', OL = 'event-outlook-data.js', C1 = '2026-11-25T14:00:00Z', C2 = '2026-11-25T19:30:00Z';
const CASES = [
  { name: 'Paycor race', q: '?cov=full', fx: OL, clock: C2, paycor: true },
  { name: 'missing lightning', q: E(wedding) + '&wx=ceremony&meta=a&nolight', fx: SL, clock: C1, nolight: true },
  { name: 'gusts just over the limit', q: E(wedding, 30) + '&wx=sunny-wind&meta=a', fx: SL, clock: C1, wind: 'your 30 mph limit' },
  { name: 'two rounds with a dry gap', q: E(wedding) + '&wx=tworounds&meta=a', fx: SL, clock: C1, tworounds: true },
  { name: 'two rounds, missing hour between', q: E(wedding) + '&wx=rainmiss&meta=a', fx: SL, clock: C1, rainmiss: true },
  { name: 'overnight slot', q: E({ n: 'Night market', t: { start: `${D}T21:00`, end: '2026-11-27T03:00' }, s: [['Night market', `${D}T21:00`, '2026-11-27T03:00']] }) + '&wx=night&meta=a', fx: SL, clock: C1, overnight: true },
  { name: 'stadium with gates', q: '', fx: TG, clock: C2, gates: true, limit: true },
  { name: 'wedding with a gap', q: E(wedding, 30) + '&wx=gap&meta=a', fx: SL, clock: C1, limit: '30 mph limit' }, // the venue's own limit
  { name: 'multi-day, Saturday', q: E(fest) + '&wx=festival&meta=a&day=2026-11-28', fx: SL, clock: C1, limit: true },
  { name: 'multi-day, Sunday not in range yet', q: E(fest) + '&wx=festival&meta=a&day=2026-11-29', fx: SL, clock: C1, pending: true }, // the screen says "Weather briefing pending"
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
      await p.goto(personal(`${base}/event-beta.html${c.q}`)); await p.waitForFunction(() => document.body.dataset.loaded, null, { timeout: 30000 }); await p.waitForTimeout(600);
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
          watch: p2 && p2.querySelector('[data-watchbox]') ? p2.querySelector('[data-watchbox]').innerText.replace(/\s+/g, ' ') : '', clipped, fit: pv.dataset.fit || '',
          wl: p1 ? [...p1.querySelectorAll('.pv-plan li')].map((e) => ({ key: e.dataset.key, text: e.innerText.replace(/\s+/g, ' ').trim() })) : [],
          flagged: p2 ? [...p2.querySelectorAll('.pv-hours tr[data-watch]')].map((tr) => /Rain|Wind|Lightning|Snow|Heat|Cold/.test((tr.querySelector('[data-sig]') || {}).innerText || '')) : [],
          phaseNames: [...pv.querySelectorAll('.pv-p1 .pv-phs tbody tr td:first-child')].map((e) => e.textContent.trim()),
          official: pv.querySelectorAll('[data-pv="official"], .pv-alerts').length,
          lowerNd: p2 ? [...p2.querySelectorAll('.pv-nd')].filter((e) => e.textContent !== 'No data').length : 0,
          lightCol: p2 ? [...p2.querySelectorAll('.pv-hours tbody tr')].map((tr) => tr.lastElementChild.textContent.trim()) : [] }; });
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
      check(/Next weather check/.test(d.p1) && /Schedule and weather by part/.test(d.p1) && (c.pending || d.leadTop != null), `${L} page 1 has the concern, the schedule (once, by part) and the next weather check`);
      check(d.urgentTop == null && !d.official && !/Official NWS alert|Flash Flood Warning|No active official alerts|none active for the site|could not be checked/i.test(d.p1 + ' ' + d.p2), `${L} no official alert block or alert status on either page${c.warn ? ' (the active warning stays on the screen)' : ''}`);
      if (c.gates) check(/Gates\s*6:30–9 AM/.test(d.p1), `${L} the schedule shows the gates window`);
      if (c.pending) check(/Weather briefing pending/.test(d.p1) && /missing, not “no concern”/.test(d.p1) && !/No weather concern/i.test(d.p1 + d.p2), `${L} prints as pending, never "No weather concern"`);
      if (c.pending) { const nx = (d.p1.match(/Next weather check:[^\n]*/) || [''])[0];
        check(/The hourly forecast starts covering the event/.test(nx) && /\d{1,2}(:\d\d)? [AP]M/.test(nx) && !/Before/.test(nx), `${L} the next check is when the hourly forecast reaches the event, not the event morning ("${nx}")`); }
      if (c.missing) check(/Missing guidance:/.test(d.p1) && /9–11 AM/.test(d.p1), `${L} page 1 names the missing 9–11 AM hours`);
      check(!/pending Check again/.test(d.p1) && !/\. no weather change/.test(d.p1), `${L} page 1 sentences end and begin cleanly`);
      /* page 2, from the PDF's own text: "When to watch", then the titled table; no bars and no key */
      const t2 = execFileSync('pdftotext', ['-layout', '-f', '2', '-l', '2', pdfPath, '-'], { encoding: 'utf8' }), at2 = (re) => { const m = t2.search(re); return m < 0 ? Infinity : m; };
      check(at2(/HOUR-BY-HOUR FORECAST|Hour-by-hour forecast/) < at2(/Local time/) && !/When to watch|Needs attention|Dark bars|Hourly outlook|No data \(not zero\)/.test(t2),
        `${L} PDF page 2 is the titled hour-by-hour table; no "When to watch", shaded-bar chart or key`);
      /* each concern says what, when (a local time window) and which part of the event, in a short plain sentence */
      const WIN = /\d(:\d\d)?( [AP]M)?–(\w{3} )?\d{1,2}(:\d\d)? [AP]M/, hz = d.wl.filter((l) => ['official', 'none', 'nolightning', 'winter'].indexOf(l.key) < 0 && !(l.key === 'lightning' && /^Lightning (potential is|guidance is unavailable)/.test(l.text)));
      const t1 = execFileSync('pdftotext', ['-layout', '-f', '1', '-l', '1', pdfPath, '-'], { encoding: 'utf8' }).replace(/\s+/g, ' ');
      const named = (t) => d.phaseNames.some((n) => t.toLowerCase().includes(n.toLowerCase()));
      const twoWin = (t) => / and again /.test(t) && (t.match(new RegExp(WIN.source, 'g')) || []).length >= 2;
      check(hz.length <= 3 && hz.every((l) => WIN.test(l.text) || /exact time (is )?uncertain/.test(l.text)) && hz.every((l) => named(l.text)) && hz.every((l) => l.text.replace(/ No forecast for [^.]*\./, '').replace(/ Exact time uncertain[^.]*\./, '').length <= (twoWin(l.text) ? 230 : 190)), // only a line naming two actual windows gets more room; a missing-guidance note is extra
        `${L} each concern names the time window and the part of the event in one short line (${hz.map((l) => l.text).join(' | ') || 'none'})`);
      check(hz.every((l) => t1.includes(l.text.slice(0, 40))), `${L} the concern lines are in the PDF text as printed`);
      if (!hz.length && !c.pending) check(d.wl.some((l) => l.key === 'none' && /no weather concern/i.test(l.text)), `${L} a quiet event says so in one line`);
      const both = t1 + ' ' + t2.replace(/\s+/g, ' ');
      check((both.match(/in the heaviest hour/g) || []).length <= 1 && (both.match(/over (the event|your slots)/g) || []).length <= 1, `${L} the rain amount and the heaviest hour are stated once`);
      /* grayscale: every flagged hour carries a word, and a missing value is written out */
      check(d.flagged.every(Boolean) && d.lowerNd === 0, `${L} every flagged hour names its hazard in the Signal column (${d.flagged.length} rows) and missing values read "No data"`);
      if (c.paycor) check(/from setup through teardown \(5 AM–12 PM\)/.test((d.wl.find((l) => l.key === 'rain') || {}).text || '') && /Rain: about 0\.21 in\. over the event/.test(t1), `${L} rain timing and teardown read without a legend (${(d.wl.find((l) => l.key === 'rain') || {}).text})`);
      if (c.nolight) check(d.wl.some((l) => l.key === 'lightning' && /^Lightning guidance is unavailable for these hours/.test(l.text)) && /Lightning potential: unavailable/.test(t1) && d.lightCol.every((t) => t === 'No data'), `${L} lightning guidance named unavailable on page 1; the lightning column reads "No data"`);
      if (c.wind) check(d.wl.some((l) => l.key === 'wind' && l.text.includes(c.wind.replace('your ', 'the venue’s ')) && /up to 31 mph/.test(l.text)), `${L} the gust line names ${c.wind} and the peak (${(d.wl.find((l) => l.key === 'wind') || {}).text})`);
      if (c.tworounds) { const r = (d.wl.find((l) => l.key === 'rain') || {}).text || '';
        check(/1–3 PM/.test(r) && /and again/.test(r) && /7–9 PM/.test(r) && !/1–9 PM|3–7 PM|Outdoor ceremony/.test(r) && !/1–9 PM/.test(t2.replace(/\s+/g, ' ')), `${L} two rounds stay separate and the dry gap (the Outdoor ceremony, 3–7 PM) is never called rainy (${r})`); }
      if (c.tworounds) { const plan = d.p1.slice(d.p1.indexOf('What to plan for'), d.p1.indexOf('Schedule and weather by part'));
        check(/1–3 PM and 7–9 PM/.test(d.p1) && !/1–9 PM|3–7 PM/.test(d.p1) && plan.indexOf('Outdoor ceremony') < 0 && !/(rain|Rain)[^.]* the 4 PM Outdoor ceremony\./.test(d.p1) && /during the Vendor setup \(1–3 PM\), and again during the Reception \(7–9 PM\)/.test(plan)
          && !/What would change the plan|Why this is flagged/.test(d.p1),
          `${L} page 1 agrees with page 2: two windows, no 1–9 PM span, the dry Outdoor ceremony is never the rainy slot, and no "What would change the plan" or "Why this is flagged" (${plan})`); }
      if (c.rainmiss) { const r = (d.wl.find((l) => l.key === 'rain') || {}).text || '', both = d.p1 + ' ' + t2.replace(/\s+/g, ' ');
        check(/No forecast for 3–4 PM in between\./.test(d.p1) && /No forecast for 3–4 PM in between\./.test(r) && /1–3 PM and 4–6 PM/.test(d.p1) && !/1–6 PM/.test(both) && !/\bdry\b/i.test(both) && /No data/.test(t2),
          `${L} the missing hour between two rounds is named as missing on both pages, never dry, and never joined into one span (${r})`); }
      if (c.overnight) check(d.wl.some((l) => l.key === 'wind' && /9 PM–(Fri )?2 AM/.test(l.text) && /Night market/.test(l.text)), `${L} an overnight window names both days' times and the slot (${(d.wl.find((l) => l.key === 'wind') || {}).text})`);
      if (typeof c.limit === 'string' && d.wl.some((l) => l.key === 'wind')) check(d.wl.find((l) => l.key === 'wind').text.includes(c.limit.replace(' limit', '')), `${L} the gust line keeps the ${c.limit}`);
      check(d.wl.length >= 1 && d.wl.length <= 4 && d.wl.every((l) => l.text.length <= 260), `${L} "What to plan for" stays short (${d.wl.length} lines)`);
      if (c.first24) check(/First 24 hours only \(24 of 50\)/.test(d.p2), `${L} the "first 24 hours only" coverage note is kept`);
      try { execFileSync('pdftoppm', ['-r', '60', '-gray', '-png', pdfPath, pdfPath.replace(/\.pdf$/, '-gray')]); } catch { /* images are a convenience */ }
      await ctx.close();
    }
  } catch (e) { console.log('FAIL ' + (e.stack || e)); failed++; }
  await browser.close(); server.close();
  console.log(failed ? `${failed} print checks failed` : 'all print checks passed'); process.exit(failed ? 1 : 0);
})();
