#!/usr/bin/env node
/* The printed Event Manager brief, through the page's real Print / PDF control: two US Letter pages, weather first.
   SYNTHETIC weather (tests/fixtures/event-print-brief-data.js): not a forecast and not a calculation check.
   Page 1: a compact header (event, venue, date and times, forecast issue time); one weather overview (the concern and
   the part of the event it affects, Watch for, the next weather check); the peak hourly rain chance and the forecast
   lightning potential; the schedule once, as a small by-part table with exact times (half hours kept).
   Page 2: the compact hourly table, setup through teardown (local time, phase, signal, rain chance and amount,
   temperature and feels like, wind with direction, gusts, lightning potential); "No data" for missing values.
   Never printed: official warning / watch / advisory blocks or any "no alerts" / "could not be checked" status, the
   large schedule panel, the combined hourly chart, "What would change the plan", "Why this is flagged", the NWS
   forecast text. The live page keeps its warnings on screen and has no "Why this is flagged".
   Cases: the Bengals at Panthers game (half-hour gates, 9 AM–5 PM values), quiet, an active warning, missing data, a
   longer event. Each: the Print / PDF button is clicked (window.print is recorded, not opened), the PDF is rendered at
   the page's own @page size, read back with pdftotext, and rasterised to page captures.
   Usage: node tools/event-print-brief-check.js [out-dir] */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { execFileSync } = require('node:child_process'), { chromium } = require('playwright');
const here = path.resolve(__dirname, '..'), out = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'event-print-brief')); fs.mkdirSync(out, { recursive: true });
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const CLOCK = '2026-12-12T14:00:00Z', D = '2026-12-13'; // the fixture's weather is for the day after the clock (venue time)
const venue = { name: 'Bank of America Stadium, Charlotte, NC', lat: 35.2258, lon: -80.8528 };
const E = (o, g = 30) => '?e=' + encodeURIComponent(JSON.stringify({ v: venue, z: 'America/New_York', ...(g ? { g } : {}), ...o }));
const game = { n: 'Bengals at Panthers', t: { start: `${D}T09:00`, end: `${D}T17:00` }, s: [['Setup', `${D}T09:00`, `${D}T11:30`], ['Gates', `${D}T11:30`, `${D}T13:00`], ['Game', `${D}T13:00`, `${D}T16:30`, { m: 1 }], ['Teardown', `${D}T16:30`, `${D}T17:00`]] };
const fest = { n: 'Uptown food and music festival', t: { start: `${D}T07:00`, end: `${D}T23:00` }, s: [['Vendor load-in', `${D}T07:00`, `${D}T09:30`], ['Gates', `${D}T09:30`, `${D}T10:00`], ['Festival', `${D}T10:00`, `${D}T21:30`, { m: 1 }], ['Load-out', `${D}T21:30`, `${D}T23:00`]] };
const CASES = [
  { key: 'panthers', name: 'Bengals at Panthers (standard)', q: E(game) + '&wx=game', game: true },
  { key: 'quiet', name: 'quiet', q: E(game) + '&wx=quiet', quiet: true },
  { key: 'warning', name: 'active warning', q: E(game) + '&wx=game&alerts=warn', warn: true, game: true },
  { key: 'missing', name: 'missing data', q: E(game) + '&wx=missing', missing: true },
  { key: 'long', name: 'longer event', q: E(fest) + '&wx=long', long: true },
];
const NEVER = [/Official NWS alert/i, /NWS alert/i, /Severe Thunderstorm Warning/i, /\b(Warning|Advisory) (in effect|until)\b/i, /no(ne)? (active )?(official )?alerts?/i, /could not be checked/i, /alerts? (could|can)not/i,
  /Why this is flagged/i, /What would change/i, /Hourly outlook/i, /Event schedule/i, /When to watch/i, /NWS forecast/i, /weather\.gov/i];
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const f = path.resolve(here, rel || 'event-beta.html');
  if (!f.startsWith(here + path.sep)) { res.writeHead(403).end(); return; }
  try { res.setHeader('Content-Type', f.endsWith('.js') ? 'application/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html'); res.end(fs.readFileSync(f)); } catch { res.writeHead(404).end(); } });
const pdfText = (f, pg) => execFileSync('pdftotext', ['-layout', '-f', String(pg), '-l', String(pg), f, '-'], { encoding: 'utf8' });
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port, browser = await chromium.launch();
  const fx = fs.readFileSync(path.join(here, 'tests/fixtures/event-print-brief-data.js'), 'utf8');
  try {
    for (const c of CASES) {
      const L = `${c.name}:`, ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'America/New_York' }), p = await ctx.newPage(), errors = [];
      p.on('pageerror', (e) => errors.push(e.message)); await p.clock.install({ time: new Date(CLOCK) });
      await p.addInitScript(() => { localStorage.setItem('ops_theme', JSON.stringify('light')); localStorage.setItem('beta_analytics_optout', '1'); window.__printed = 0; window.print = () => { window.__printed++; }; });
      await ctx.route('**/*', (r) => { const u = new URL(r.request().url()); if (u.origin !== base) return r.fulfill({ status: 200, body: '', contentType: u.pathname.endsWith('.js') ? 'application/javascript' : 'text/plain' });
        if (u.pathname === '/assets/beta-event.js') return r.fulfill({ contentType: 'application/javascript', body: fx + '\n' + fs.readFileSync(path.join(here, 'assets/beta-event.js'), 'utf8') }); return r.continue(); });
      await p.goto(`${base}/event-beta.html${c.q}`); await p.waitForFunction(() => document.body.dataset.loaded, null, { timeout: 30000 }); await p.waitForTimeout(600);
      /* the live page: no "Why this is flagged" anywhere; an active warning stays on screen */
      const screen = await p.evaluate(() => ({ text: document.getElementById('briefView') ? document.getElementById('briefView').innerText : document.body.innerText, why: !!document.getElementById('whyFlagged') || /Why this is flagged/i.test(document.documentElement.textContent) }));
      check(!screen.why, `${L} the live page has no "Why this is flagged" (not in the DOM at all, shown or hidden)`);
      /* the screen for a non-meteorologist (owner request relayed on #76): header, one status line, live warnings, a compact
         by-part row, the hourly table, the next check, Print / Share; forecaster material in one collapsed section */
      const S2 = await p.evaluate(() => {
        const q = (s) => document.querySelector(s), shown = (e) => !!e && e.checkVisibility({ visibilityProperty: true }) && !e.closest('details:not([open]) > :not(summary)');
        const main = [...document.querySelectorAll('#briefView details')].filter((d) => d.id !== 'shareMenu' && d.id !== 'bxSiteMenu' && !d.closest('#secThreats') && !d.closest('#secDetails') && d.id !== 'secDetails'); // beta: the Forecast Ops menu (navigation) and the beta-only Official weather threats section are not counted
        const det = q('#secDetails');
        return { met: !!det && det.tagName === 'DETAILS' && !det.open && /^More details/.test(det.querySelector('summary').textContent.trim()),
          metInside: ['#evDash', '#nwsEv', '#checks', '#sourceCoverage', '#map'].every((s) => q(s) && q(s).closest('#secDetails')),
          expanders: main.filter(shown).length, phases: document.querySelectorAll('#secTimeline .bx-phase').length,
          table: shown(q('#evGrid table')), next: /Next check/.test(q('#keys') ? q('#keys').innerText : ''), share: shown(q('#shareMenu > summary')), print: shown(q('#printTop')),
          gone: { change: /What would change the plan/i.test(document.body.textContent), strip: !!q('#schedule') || !!q('.ev-schedule'), after: !!q('#leadAfter') || !!q('[data-evidence]'),
            byPhase: !!q('#secPhases'), tv: !!q('#tvExport') || !!q('#hourlyCopy'), jump: !!q('#hourlyLink') },
          charts: shown(q('#evChartsSec')) && !q('#evCharts').closest('details') && document.querySelectorAll('#evCharts .evc-card').length === 4,
          visibleDash: shown(q('#evDash .evd')) };
      });
      check(S2.met && S2.metInside, `${L} one collapsed "More details" holds the dashboard, NWS wording, check-ins, sources and radar`);
      check(S2.expanders === 0 && S2.charts && !S2.visibleDash, `${L} the four hourly charts are on the main screen; no other expander, and the dashboard stays under "More details" (${S2.expanders} expanders)`);
      check(Object.values(S2.gone).every((x) => !x), `${L} removed: "What would change the plan", the duplicate schedule strip, the jump links, the old By phase expander, the duplicate share buttons ${JSON.stringify(S2.gone)}`);
      check(S2.phases === 4 && S2.table && S2.next && S2.share && S2.print, `${L} on screen: the by-part row (${S2.phases} parts), the hourly table, the next check, Share and Print / PDF`);
      if (c.warn) check(/Severe Thunderstorm Warning/.test(screen.text), `${L} the live page still shows the active warning`);
      /* the real control: the top Print / PDF button */
      const btn = p.locator('#printTop'); await btn.waitFor({ state: 'visible' });
      check(await btn.isEnabled() && /print|pdf/i.test((await btn.innerText()) + ' ' + ((await btn.getAttribute('aria-label')) || '') + ' ' + ((await btn.getAttribute('title')) || '')), `${L} the Print / PDF control is enabled`);
      await btn.click(); await p.waitForTimeout(300);
      check(await p.evaluate(() => window.__printed) === 1, `${L} the control opens printing once`);
      await p.emulateMedia({ media: 'print' }); await p.setViewportSize({ width: Math.round(7.4 * 96), height: 1056 }); await p.waitForTimeout(200);
      const d = await p.evaluate(() => { const pv = document.getElementById('printView'), pages = [...pv.querySelectorAll('.pv-page')];
        const vis = (e) => !!e.offsetParent && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden';
        const clipped = [...pv.querySelectorAll('.pv-page *')].filter((e) => { const cs = getComputedStyle(e); if (!vis(e)) return false; return e.scrollWidth > e.clientWidth + 2 && cs.overflow !== 'visible'; }).map((e) => e.className || e.tagName).slice(0, 4);
        let minPx = 99, minWhere = ''; for (const e of pv.querySelectorAll('.pv-page *')) { if (!vis(e) || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue; const px = parseFloat(getComputedStyle(e).fontSize); if (px < minPx) { minPx = px; minWhere = (e.className || e.tagName) + ': ' + e.textContent.trim().slice(0, 30); } }
        const pg = pages[0] && pages[0].getBoundingClientRect(), overRight = pg ? [...pv.querySelectorAll('.pv-page *')].filter((e) => vis(e) && e.getBoundingClientRect().width && e.getBoundingClientRect().right > pg.right + 0.5).map((e) => e.className || e.tagName).slice(0, 4) : ['no page'];
        const cut = [...pv.querySelectorAll('.pv-hours2 td')].filter((td) => vis(td) && td.scrollHeight > td.clientHeight + 2).length;
        return { n: pages.length, fit: pv.dataset.fit || '', clipped, overRight, minPt: +(minPx * 0.75).toFixed(2), minWhere, cut,
          dom: { official: pv.querySelectorAll('[data-pv="official"], .pv-alerts, [data-official], .ev-official, .bx-alert').length, sched: pv.querySelectorAll('.pv-sched, .ev-schedule').length, chart: pv.querySelectorAll('.at, .at-track, canvas, svg').length, watchbox: pv.querySelectorAll('[data-watchbox]').length, nws: pv.querySelectorAll('.pv-nws, [data-nws-period]').length },
          phases: [...pv.querySelectorAll('.pv-phs tbody tr')].map((tr) => [...tr.children].map((td) => td.innerText.replace(/\s+/g, ' ').trim())),
          head: [...pv.querySelectorAll('.pv-hours2 thead th')].map((th) => th.textContent.replace(/\s+/g, ' ').trim().toLowerCase()),
          rows: [...pv.querySelectorAll('.pv-hours2 tbody tr')].map((tr) => [...tr.children].map((td) => td.innerText.replace(/\s+/g, ' ').trim())) }; });
      const pdfPath = path.join(out, `${c.key}.pdf`), pdf = await p.pdf({ path: pdfPath, preferCSSPageSize: true, printBackground: true });
      const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length, mb = pdf.toString('latin1').match(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/);
      const t1 = pdfText(pdfPath, 1), t2 = pages >= 2 ? pdfText(pdfPath, 2) : '', all = (t1 + '\n' + t2).replace(/\s+/g, ' '), t1s = t1.replace(/\s+/g, ' '), t2s = t2.replace(/\s+/g, ' ');
      check(pages === 2 && d.n === 2 && !errors.length, `${L} exactly two pages (${pages}; fit ${d.fit}), no script errors ${errors.join('; ')}`);
      check(mb && Math.round(+mb[1]) === 612 && Math.round(+mb[2]) === 792, `${L} US Letter (${mb ? mb[1] + ' x ' + mb[2] : '?'} pt)`);
      check(!d.clipped.length && !d.overRight.length && !d.cut, `${L} nothing clipped or past the right margin (${[...d.clipped, ...d.overRight].join(', ')}${d.cut ? `; ${d.cut} cut cells` : ''})`);
      check(d.minPt >= 7.5, `${L} smallest printed text ${d.minPt} pt (≥ 7.5; ${d.minWhere})`);
      const hit = NEVER.filter((re) => re.test(all)).map(String);
      check(!hit.length && !d.dom.official && !d.dom.sched && !d.dom.chart && !d.dom.watchbox && !d.dom.nws, `${L} excluded sections absent from the PDF text (${hit.join(', ') || 'none'}) and the print DOM (${JSON.stringify(d.dom)})`);
      /* page 1 */
      check(/Event weather brief/i.test(t1s) && /Bank of America Stadium/.test(t1s) && /Forecast issued/i.test(t1s), `${L} page 1 header: event, venue, date and issue time`);
      check(/Next weather check:/.test(t1s) && /Peak hourly rain chance:/.test(t1s) && /Lightning potential:/.test(t1s), `${L} page 1 overview: next check, peak rain chance, lightning potential`);
      check(/Schedule and weather by part/.test(t1s) && d.phases.length >= 3, `${L} the schedule once, as a by-part table (${d.phases.length} parts)`);
      check(!/Hour-by-hour forecast|Local time/i.test(t1s), `${L} the hourly table is not on page 1`);
      /* page 2 */
      check(/Hour-by-hour forecast/i.test(t2s) && ['local time', 'phase', 'signal', 'rain chance', 'rain amount', 'temp / feels', 'wind', 'gusts', 'lightning'].every((h) => d.head.includes(h)), `${L} page 2: the compact hourly table (${d.head.join(' | ')})`);
      check(!/Peak hourly rain chance|Schedule and weather by part/i.test(t2s), `${L} page 2 holds the table only`);
      if (c.game) {
        const ph = Object.fromEntries(d.phases.map((r) => [r[0], r[1]]));
        check(ph.Setup === '9–11:30 AM' && ph.Gates === '11:30 AM–1 PM' && ph.Game === '1–4:30 PM' && ph.Teardown === '4:30–5 PM', `${L} half-hour boundaries kept (${JSON.stringify(ph)})`);
        check(/Peak hourly rain chance: 70% \(1–2 PM\)/.test(t1s) && /Lightning potential: Moderate, 1–3 PM/.test(t1s), `${L} peak 70% and moderate lightning named with their hours (${(t1s.match(/Peak hourly[^·]*?Lightning potential: [^.]*?(?=What to plan|$)/) || [''])[0].slice(0, 160)})`);
        const first = d.rows[0] ? d.rows[0][0] : '', last = d.rows.length ? d.rows[d.rows.length - 1][0] : '';
        check(d.rows.length >= 8 && /9 AM|10 AM/.test(first) && /5 PM/.test(last), `${L} page 2 covers setup through teardown (${d.rows.length} hours, ${first} … ${last})`);
        check(d.rows.some((r) => r.includes('56° / 54°')) && d.rows.some((r) => r.includes('SW 12 mph')) && d.rows.some((r) => r.includes('24 mph')) && d.rows.some((r) => r.includes('0.17 in.')) && d.rows.some((r) => r.includes('Moderate')), `${L} the example's hourly values print (temp/feels, SW wind, 24 mph gust, 0.17 in., moderate lightning)`);
      }
      if (c.quiet) check(/No weather concern|no weather change/i.test(t1s) && /Lightning potential: Low \(not zero\)/.test(t1s) && d.rows.every((r) => r[2] === '–'), `${L} a quiet event says so, lightning low (not zero), no hour signalled`);
      if (c.missing) check(/Missing guidance:/.test(t1s) && /no data/i.test(t1s) && (t2s.match(/No data/g) || []).length >= 6 && d.rows.some((r) => r[r.length - 1] === 'No data'), `${L} missing hours named on page 1 and written "No data" on page 2, never zero`);
      if (c.long) check(d.rows.length >= 16 && /11 PM/.test(d.rows[d.rows.length - 1][0]) && d.phases.length === 4, `${L} the long event keeps every hour (${d.rows.length}) and every part on two pages`);
      try { execFileSync('pdftoppm', ['-r', '110', '-png', pdfPath, path.join(out, `${c.key}-page`)]); } catch (e) { check(false, `${L} page captures (${e.message})`); }
      const caps = fs.readdirSync(out).filter((f) => f.startsWith(`${c.key}-page`) && f.endsWith('.png'));
      check(caps.length === 2 && caps.every((f) => fs.statSync(path.join(out, f)).size > 20000), `${L} page 1 and page 2 captures (${caps.join(', ')})`);
      await ctx.close();
    }
  } catch (e) { console.log('FAIL ' + (e.stack || e)); failed++; }
  await browser.close(); server.close();
  console.log(failed ? `${failed} print brief checks failed` : 'all print brief checks passed'); process.exit(failed ? 1 : 0);
})();
