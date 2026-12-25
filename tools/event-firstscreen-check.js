#!/usr/bin/env node
/* Event Manager, the first screen: what matters, when, and when to check again. SYNTHETIC weather
   (tests/fixtures/event-slots-data.js and the labelled Thanksgiving replay sample); not a forecast. Not a calculation check.
   At 375 × 667 and 1280 × 900, five cases: a quiet event, rain during a ceremony, a day with no guidance yet, partial
   guidance (3 of 9 sources) and an active warning. On the first screen: the warning first when there is one, then the
   concern headline, its timing line, and the Next check (or, with no guidance yet, when it arrives). No sideways scroll,
   no layout jump after the page settles, below the briefing "By part of the event", then the "Hour by hour" table, then
   the closed "More details", and longer coverage and missing-guidance messages neither overflow nor move the
   briefing above them. Usage: node tools/event-firstscreen-check.js [out-dir] */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const here = path.resolve(__dirname, '..'), out = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'event-firstscreen')); fs.mkdirSync(out, { recursive: true });
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const D = '2026-11-26', E = (o) => '?e=' + encodeURIComponent(JSON.stringify({ v: { name: 'Riverfront park (synthetic), Cincinnati, OH', lat: 39.1, lon: -84.5 }, z: 'America/New_York', g: 25, ...o }));
const wedding = { n: 'Garden wedding', t: { start: `${D}T13:00`, end: `${D}T22:00` }, s: [['Vendor setup', `${D}T13:00`, `${D}T15:00`], ['Outdoor ceremony', `${D}T16:00`, `${D}T16:30`, { m: 1 }], ['Reception', `${D}T17:00`, `${D}T22:00`]] };
const fest = { n: 'Riverside weekend festival', t: { start: '2026-11-27T17:00', end: '2026-11-29T18:00' }, s: [['Friday set', '2026-11-27T17:00', '2026-11-27T23:00'], ['Main day', '2026-11-28T10:00', '2026-11-28T23:00', { m: 1 }], ['Closing day', '2026-11-29T10:00', '2026-11-29T18:00']] };
const SLOTS = 'event-slots-data.js', TG = 'event-thanksgiving-replay.js', C1 = '2026-11-25T14:00:00Z', C2 = '2026-11-25T19:30:00Z';
const CASES = [
  { name: 'quiet', q: E(wedding) + '&wx=dry&meta=a', fx: SLOTS, clock: C1 },
  { name: 'ceremony rain', q: E(wedding) + '&wx=ceremony&meta=a', fx: SLOTS, clock: C1, word: /rain/i },
  { name: 'no guidance yet', q: E(fest) + '&wx=festival&meta=a&day=2026-11-29', fx: SLOTS, clock: C1, pending: true },
  { name: 'partial guidance', q: '?tg=missing', fx: TG, clock: C2, missing: true },
  { name: 'active warning', q: E(wedding) + '&wx=ceremony&meta=a&alerts=warn', fx: SLOTS, clock: C1, warn: true, word: /rain/i },
];
const DEV = [['phone', { viewport: { width: 375, height: 667 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }], ['desktop', { viewport: { width: 1280, height: 900 } }]];
const serve = () => new Promise((ok) => { const s = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const f = path.resolve(here, rel || 'event-beta.html');
  if (!f.startsWith(here + path.sep)) { res.writeHead(403).end(); return; }
  try { res.setHeader('Content-Type', f.endsWith('.js') ? 'application/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html'); res.end(fs.readFileSync(f)); } catch { res.writeHead(404).end(); } });
  s.listen(0, '127.0.0.1', () => ok({ s, base: 'http://127.0.0.1:' + s.address().port })); });
(async () => {
  const browser = await chromium.launch(), srv = await serve();
  try {
    for (const [dev, opt] of DEV) for (const c of CASES) {
      const L = `${dev} ${c.name}:`, ctx = await browser.newContext({ ...opt, timezoneId: 'America/New_York' }), p = await ctx.newPage(), errors = [];
      p.on('pageerror', (e) => errors.push(e.message)); await p.clock.install({ time: new Date(c.clock) });
      await p.addInitScript(() => { localStorage.setItem('ops_theme', JSON.stringify('light')); localStorage.setItem('beta_analytics_optout', '1'); window.print = () => {};
        window.__late = 0; window.__settled = false; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput && window.__settled) window.__late += e.value; }).observe({ type: 'layout-shift', buffered: true }); });
      const fx = fs.readFileSync(path.join(here, 'tests/fixtures', c.fx), 'utf8');
      await ctx.route('**/*', (r) => { const u = new URL(r.request().url()); if (u.origin !== srv.base) return r.fulfill({ status: 200, body: '', contentType: u.pathname.endsWith('.js') ? 'application/javascript' : 'text/plain' });
        if (u.pathname === '/assets/beta-event.js') return r.fulfill({ contentType: 'application/javascript', body: fx + '\n' + fs.readFileSync(path.join(here, 'assets/beta-event.js'), 'utf8') }); return r.continue(); });
      await p.goto(`${srv.base}/event-beta.html${c.q}`); await p.waitForFunction(() => document.body.dataset.loaded, null, { timeout: 30000 }); await p.waitForTimeout(800);
      await p.evaluate(() => { window.__settled = true; }); await p.waitForTimeout(1200);
      const m = await p.evaluate(() => { const vh = innerHeight, box = (s) => { const e = document.querySelector(s); if (!e || e.hidden || !e.offsetParent || !e.getBoundingClientRect().height) return null; const r = e.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), text: e.innerText.replace(/\s+/g, ' ').trim() }; };
        return { vh, sw: document.documentElement.scrollWidth > innerWidth + 1, late: +window.__late.toFixed(3), urgent: box('#leadUrgent'), decision: box('#decision'), when: box('[data-lead=when]'), next: box('#keys dd.ev-next'), outlook: box('#outlook'),
          firstKeys: [...document.querySelectorAll('#keys dt')].map((d) => d.textContent.trim()), schedule: box('#secTimeline'), scheduleH: (document.getElementById('secTimelineH') || {}).textContent, phases: document.querySelectorAll('#secTimeline #phases .bx-phase').length,
          hourly: box('#secHourly'), grid: !!document.querySelector('#secHourly #evGrid table'), hourlyLink: !!document.querySelector('#hourlyLink'), oldStrip: !!document.querySelector('#schedule, ol.ev-schedule'),
          chartsDrawn: document.getElementById('evCharts').children.length, chartsNone: !document.getElementById('chartsNone').hidden, chartDay: !!document.querySelector('#chartDays select'), order: ['lead', 'secTimeline', 'evChartsSec', 'secHourly', 'secDetails'].map((id) => { const e = document.getElementById(id); return e && e.getBoundingClientRect().height > 0 ? Math.round(e.getBoundingClientRect().top + scrollY) : null; }), detailsOpen: (document.getElementById('secDetails') || {}).open,
          ask: box('#askHelper .ask-open') }; });
      const on = (b) => b && b.top >= 0 && b.bottom <= m.vh;
      if (c.warn) check(on(m.urgent) && m.urgent.bottom <= m.decision.top && /Warning/.test(m.urgent.text), `${L} the active warning comes first, above the concern (${m.urgent && m.urgent.text.slice(0, 60)})`);
      else check(!m.urgent, `${L} no warning block without an active warning`);
      check(on(m.decision) && (!c.word || c.word.test(m.decision.text)), `${L} what matters: the concern headline is on the first screen (${m.decision && m.decision.text.slice(0, 80)})`);
      if (c.pending) check(on(m.outlook) && /reach|around/i.test(m.outlook.text), `${L} when to check again: with no guidance yet, when it should arrive is on the first screen`);
      else {
        check(on(m.when) && (!c.missing || /3 of 9 model sources/.test(m.when.text)), `${L} when it matters: the timing line is on the first screen (${m.when && m.when.text.slice(0, 90)})`);
        check(on(m.next) && /\d|Check now|Now:/.test(m.next.text), `${L} when to check again: Next check is on the first screen (ends ${m.next && m.next.bottom} of ${m.vh} px: ${m.next && m.next.text.slice(0, 60)})`);
        /* concerns first, then Next check, then the rows that are not a concern */
        const ni = m.firstKeys.indexOf('Next check'), tiers = await p.evaluate(() => [...document.querySelectorAll('#keys dt')].map((d) => !!d.dataset.tier));
        check(ni >= 0 && tiers.slice(0, ni).every(Boolean) && tiers.slice(ni + 1).every((t) => !t), `${L} callouts: concern rows, then Next check, then the rest (${m.firstKeys.join(', ')})`);
      }
      /* partial guidance: the missing window stays in plain sight; the coverage breakdown stays collapsed until asked for */
      if (c.missing) { const g = await p.evaluate(() => { const f = document.getElementById('gapFlag'), w = document.getElementById('whyFlagged'), d = f && f.querySelector('details');
          return { visible: !!f && !f.hidden && !!f.offsetParent, line: f ? f.innerText.replace(/\s+/g, ' ') : '', detailsOpen: d ? d.open : null, whyOpen: w ? w.open : null }; });
        check(/9–11 AM race window/.test(m.decision.text) && on(m.decision), `${L} the missing 9–11 AM window is named in the headline on the first screen`);
        check(g.visible && /missing guidance/i.test(g.line) && /3 of 9 model sources reach these hours/.test(g.line) && !/request failed|no data returned/.test(g.line), `${L} the missing-guidance flag is one visible line; each source's reason is not shown until asked for (${g.line})`);
        check(g.detailsOpen === false && g.whyOpen === null, `${L} the per-source coverage reasons start collapsed, and there is no "Why this is flagged" disclosure on screen (${JSON.stringify(g)})`); }
      /* with no guidance yet there are no part cards or hourly values to show: the section and its daylight row stay, the hourly table stays hidden */
      if (c.pending) check(m.schedule && m.scheduleH === 'By part of the event' && m.phases > 0 && !m.hourly && !m.hourlyLink && !m.oldStrip && m.ask, `${L} "By part of the event" (${m.phases} parts, times only) and Ask Forecast Ops are on the page; with no guidance yet, no hourly table; no old schedule strip or hourly link`);
      else check(m.schedule && m.scheduleH === 'By part of the event' && m.phases > 0 && m.hourly && m.grid && !m.hourlyLink && !m.oldStrip && m.ask, `${L} "By part of the event" (${m.phases} part cards), the "Hour by hour" table and Ask Forecast Ops are on the page; no old schedule strip or hourly link`);
      /* page order below the briefing: By part of the event, then the Hourly charts and Hour by hour (when shown), then the closed More details */
      const ord = c.pending ? [m.order[0], m.order[1], m.order[4]] : m.order;
      /* a multi-day event keeps the Hourly charts heading for its day control (#225 8070128764): no charts, a plain note instead */
      if (c.pending) check(!m.chartsDrawn && m.chartsNone && m.chartDay && m.order[3] === null, `${L} with no guidance yet, no charts drawn (the day control and a note only) and no Hour by hour table (${m.order.join(', ')})`);
      check(ord.every((t, i) => t !== null && (!i || t > ord[i - 1])) && m.detailsOpen === false, `${L} order: briefing, By part of the event, Hourly charts, Hour by hour, then More details (closed) (${m.order.join(', ')}; open ${m.detailsOpen})`);
      check(!m.sw && m.late < 0.05 && !errors.length, `${L} no sideways scroll, no layout jump after the page settles (late shift ${m.late}), no page errors ${errors.join('; ')}`);
      /* longer messages: a long coverage update and a long missing-guidance flag must not overflow or move the briefing above them */
      const long = await p.evaluate(async () => { const top = () => Math.round(document.getElementById('decision').getBoundingClientRect().top), nx = () => { const n = document.querySelector('#keys dd.ev-next'); return n ? Math.round(n.getBoundingClientRect().top) : null; };
        const a = { d: top(), n: nx() }, cu = document.getElementById('coverageUpdate'), gf = document.getElementById('gapFlag');
        cu.hidden = false; cu.textContent = 'Coverage update: ECMWF IFS answered on its retry. The briefing now uses 8 of 10 sources. With it, the forecast changed: “Plan for rain through the 4 PM Outdoor ceremony and the early part of the Reception.” Trying 2 more, one at a time.';
        gf.hidden = false; gf.innerHTML = '<span class="ev-kind" data-kind="missing">Missing guidance</span> 3 of 10 model sources reach these hours (missing HRRR (48 h), NBM, ECMWF IFS and 4 more). Treat timing as rough.<details class="ev-gapwhy"><summary>Why each source is missing</summary><ul><li>HRRR (48 h): request failed (timeout after 30 seconds while the provider was limiting requests)</li></ul></details>';
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const wide = [cu, gf].filter((e) => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > innerWidth + 1).length;
        return { moved: top() !== a.d || nx() !== a.n, wide, sw: document.documentElement.scrollWidth > innerWidth + 1 }; });
      check(!long.moved && !long.wide && !long.sw, `${L} longer coverage and missing-guidance messages stay inside the page and don't move the briefing above them (${JSON.stringify(long)})`);
      /* the header's brand link keeps a name when its words are hidden on a phone (axe link-name) */
      const brand = await p.evaluate(() => { const a = document.querySelector('.bx-brand'); return a ? { label: a.getAttribute('aria-label') || '', shown: a.innerText.trim() } : null; });
      check(!!brand && /^Forecast Ops\b/.test(brand.label) && (!brand.shown || brand.label.startsWith(brand.shown.split('\n')[0])), `${L} the header's Forecast Ops link has a name ("${brand && brand.label}"; shown "${brand && brand.shown.replace(/\n/g, ' ')}")`);
      if (dev === 'phone') await p.screenshot({ path: path.join(out, `phone-${c.name.replace(/ /g, '-')}.png`) });
      await ctx.close();
    }
    /* first visit (no saved event, no link): the sample briefing says it is a sample and offers "+ Add your event" on the
       first screen, which opens a blank Add event form; an event of the planner's own never shows that offer */
    for (const [dev, opt] of DEV) for (const [q, sample] of [['', true], [E(wedding) + '&wx=dry&meta=a', false]]) {
      const L = `${dev} ${sample ? 'first visit (sample)' : 'own event'}:`, ctx = await browser.newContext({ ...opt, timezoneId: 'America/New_York' }), p = await ctx.newPage(), errors = [];
      p.on('pageerror', (e) => errors.push(e.message)); await p.clock.install({ time: new Date(C1) });
      await p.addInitScript(() => { localStorage.setItem('beta_analytics_optout', '1'); });
      const fx = fs.readFileSync(path.join(here, 'tests/fixtures', SLOTS), 'utf8');
      await ctx.route('**/*', (r) => { const u = new URL(r.request().url()); if (u.origin !== srv.base) return r.fulfill({ status: 200, body: '', contentType: 'text/plain' });
        if (u.pathname === '/assets/beta-event.js') return r.fulfill({ contentType: 'application/javascript', body: fx + '\n' + fs.readFileSync(path.join(here, 'assets/beta-event.js'), 'utf8') }); return r.continue(); });
      await p.goto(`${srv.base}/event-beta.html${q}`); await p.waitForFunction(() => document.body.dataset.loaded, null, { timeout: 30000 }); await p.waitForTimeout(500);
      const s = await p.evaluate(() => { const c = document.getElementById('sampleCta'), r = c.getBoundingClientRect(); return { tag: !document.getElementById('sampleTag').hidden, shown: !c.hidden && r.height > 0, onScreen: r.top >= 0 && r.bottom <= innerHeight, text: c.innerText.replace(/\s+/g, ' ').trim() }; });
      if (!sample) check(!s.tag && !s.shown && !errors.length, `${L} no Sample tag and no "+ Add your event" offer on the planner's own event`);
      else {
        check(s.tag && s.shown && s.onScreen && /This is a sample event/.test(s.text) && /\+ Add your event/.test(s.text), `${L} the sample says so and offers "+ Add your event" on the first screen ("${s.text}")`);
        await p.click('#addOwnBtn'); await p.waitForTimeout(400);
        const f = await p.evaluate(() => { const t = document.getElementById('editTitle'), n = document.getElementById('fName'), d = t && t.closest('dialog'); return { title: t ? t.textContent : null, name: n ? n.value : null, open: d ? d.open : !!(t && t.offsetParent) }; });
        check(f.open && f.title === 'Add event' && f.name === '' && !errors.length, `${L} "+ Add your event" opens a blank "${f.title}" form (name "${f.name}"), not the sample's settings; no page errors ${errors.join('; ')}`);
      }
      await ctx.close();
    }
  } catch (e) { console.log('FAIL ' + (e.stack || e)); failed++; }
  await browser.close(); srv.s.close();
  console.log(failed ? `${failed} first-screen checks failed` : 'all first-screen checks passed'); process.exit(failed ? 1 : 0);
})();
