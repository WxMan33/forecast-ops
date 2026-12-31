#!/usr/bin/env node
/* Offline check of the "By part of the event" cards (Brad's review, #76 7829656497): on the real event page with synthetic
   weather (repo fixtures), at 1280, 900, 800, 390 and 320 px:
   - the cards in one row keep their rows on shared lines: name and temperature, time range, status, rain chance,
     lightning and gusts start at the same height in every card;
   - no card carries a daylight tag: sunrise and sunset sit once, in the Daylight strip (Brad, #84 8241171041);
   - each end of a time range stays whole ("12:15 PM" never wraps away from its PM);
   - nothing in the cards is cut off, and the page (header included) never scrolls sideways; under 360 px one part per row;
   - meaning is unchanged: the missing-lightning case still says "Unavailable", an active concern still names its level.
   Cases: four parts with sunset in teardown (quiet), an active rain concern with sunset in the event, long ranges with
   odd minutes and a teardown past midnight, five slots with the longest rain source label, and slots with lightning
   guidance missing.
   Usage: node tools/event-part-cards-check.js [screenshot-dir] */
'use strict';
const { personal } = require('../tests/fixtures/em-profile.js');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '..'), out = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'event-part-cards')); fs.mkdirSync(out, { recursive: true });
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const file = path.resolve(root, rel || 'event-beta.html');
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  const type = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type }); fs.createReadStream(file).pipe(res); });
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const NY = 'America/New_York', TQL = { name: 'TQL Stadium, Cincinnati, OH', lat: 39.1113, lon: -84.5222 };
const dayNY = (d) => new Date(Date.now() + d * 864e5).toLocaleDateString('en-CA', { timeZone: NY }), t1 = dayNY(1), t2 = dayNY(2);
const ev = (id, name, times) => ({ id, name, venueId: null, loc: TQL, tz: NY, times, gust: 25, overrides: [], source: { kind: 'manual' }, created: 1, updated: 1 });
const PARK = { name: 'Riverfront park (synthetic), Cincinnati, OH', lat: 39.1, lon: -84.5 };
const CASES = [
  { key: 'four-parts-sunset-teardown', fix: 'event-tv-data', link: { n: 'Synthetic evening match', v: TQL, z: NY, g: 25, t: { setup: `${t1}T12:00`, gates: `${t1}T13:30`, start: `${t1}T14:00`, end: `${t1}T16:00`, teardown: `${t1}T18:00` } }, q: '', parts: 4 },
  { key: 'active-concern', fix: 'event-winter-data', stored: ev('pc_concern', 'Synthetic winter match', { setup: `${t1}T12:00`, gates: `${t1}T15:30`, start: `${t1}T17:00`, end: `${t1}T20:00`, teardown: `${t1}T22:00` }), q: '&wx=transition', parts: 4, concern: true },
  { key: 'long-ranges', fix: 'event-winter-data', stored: ev('pc_long', 'Synthetic late festival', { setup: `${t1}T12:15`, gates: `${t1}T13:45`, start: `${t1}T14:30`, end: `${t1}T22:45`, teardown: `${t2}T01:15` }), q: '&wx=allrain', parts: 4 },
  /* the rain row with its longest real source label ("NBM + NWS period chance", commercial profile) on five parts: the label
     wraps inside its card, never runs into the next one (Brad, #84 8241167715). The label is forced on every part (labels
     only; no value changes) because these fixtures are personal-profile data, which carry no NWS period chance */
  { key: 'source-note-five-parts', fix: 'event-slots-data', clock: '2026-11-25T14:00:00Z', link: { n: 'Garden fair', v: PARK, z: NY, g: 25, t: { start: '2026-11-26T12:00', end: '2026-11-26T22:00' }, s: [['Setup', '2026-11-26T12:00', '2026-11-26T14:00'], ['Gates', '2026-11-26T14:00', '2026-11-26T15:00'], ['Ceremony', '2026-11-26T15:00', '2026-11-26T17:00', { m: 1 }], ['Reception', '2026-11-26T17:00', '2026-11-26T20:00'], ['Teardown', '2026-11-26T20:00', '2026-11-26T22:00']] }, q: '&wx=ceremony&meta=a', parts: 5, srcNote: true },
  { key: 'missing-lightning', fix: 'event-slots-data', clock: '2026-11-25T14:00:00Z', link: { n: 'Garden wedding', v: PARK, z: NY, g: 25, t: { start: '2026-11-26T13:00', end: '2026-11-26T22:00' }, s: [['Vendor setup', '2026-11-26T13:00', '2026-11-26T15:00'], ['Outdoor ceremony', '2026-11-26T16:00', '2026-11-26T16:30', { m: 1 }], ['Reception', '2026-11-26T17:00', '2026-11-26T22:00']] }, q: '&wx=ceremony&meta=a&nolight', parts: 3, nolight: true },
];
const DEVICES = { desktop: { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 }, tablet: { viewport: { width: 900, height: 900 }, deviceScaleFactor: 1 }, small: { viewport: { width: 800, height: 900 }, deviceScaleFactor: 1 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, narrow: { viewport: { width: 320, height: 700 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } };
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  for (const c of CASES) for (const [dev, device] of Object.entries(DEVICES)) {
    const L = `${c.key} (${dev} ${device.viewport.width} px):`;
    const ctx = await browser.newContext({ ...device, timezoneId: NY }), errors = [];
    await ctx.addInitScript((s) => { localStorage.setItem('beta_analytics_optout', '1'); localStorage.setItem('ops_theme', JSON.stringify('light')); if (s) localStorage.setItem('beta_events_v2', s); }, c.stored ? JSON.stringify([c.stored]) : '');
    const FIX = fs.readFileSync(path.join(root, `tests/fixtures/${c.fix}.js`), 'utf8');
    await ctx.route('**/*', (r) => { const u = new URL(r.request().url()); if (u.hostname !== '127.0.0.1') return r.fulfill({ status: 503, body: '' });
      if (u.pathname === '/assets/beta-event.js') return r.fulfill({ contentType: 'application/javascript', body: FIX + '\n' + (c.srcNote ? 'window.Ops.Core.blend.popSource = () => ({ key: "mixed", text: "NBM + NWS period chance" });\n' : '') + fs.readFileSync(path.join(root, 'assets/beta-event.js'), 'utf8') }); return r.continue(); });
    const p = await ctx.newPage(); p.on('pageerror', (x) => errors.push(x.message)); if (c.clock) await p.clock.install({ time: new Date(c.clock) });
    await p.goto(personal(base + 'event-beta.html' + (c.link ? '?e=' + encodeURIComponent(JSON.stringify(c.link)) : `?ev=${c.stored.id}`) + c.q));
    const ok = await p.waitForFunction((n) => document.querySelectorAll('#phases .bx-phase [data-row="gust"]').length >= n, c.parts, { timeout: 60000 }).then(() => true, () => false);
    await p.waitForTimeout(400);
    const m = ok ? await p.evaluate(() => {
      /* lines of text in an element: rectangles whose heights overlap sit on one line (mixed font sizes differ in top) */
      const lines = (el) => { const r = document.createRange(); r.selectNodeContents(el); const ls = [];
        [...r.getClientRects()].filter((x) => x.width > 0).sort((a, b) => a.top - b.top).forEach((x) => { const l = ls.find((y) => x.top < y.bottom - 1 && y.top < x.bottom - 1); if (l) { l.top = Math.min(l.top, x.top); l.bottom = Math.max(l.bottom, x.bottom); } else ls.push({ top: x.top, bottom: x.bottom }); });
        return ls.length; };
      const top = (el) => (el ? Math.round(el.getBoundingClientRect().top) : null), W = innerWidth, sec = document.getElementById('secTimeline');
      const cards = [...document.querySelectorAll('#phases .bx-phase')].map((c) => { const q = (s) => c.querySelector(s), r = c.getBoundingClientRect();
        return { key: c.dataset.phase, label: c.querySelector('.nm').firstChild.textContent.trim(), left: Math.round(r.left), right: Math.round(r.right),
          tops: { name: top(q('.lb')), temp: top(q('.tp')), time: top(q('.tm')), status: top(q('.ps')), rain: top(q('[data-row="rain"]')), light: top(q('[data-row="light"]')), gust: top(q('[data-row="gust"]')) },
          tag: (q('.ev-dl-tag') || {}).textContent || '', src: !!q('[data-row="rain"] [data-pop-src]'), status: (q('.ps') || {}).textContent || '', light: (q('[data-light]') || {}).textContent || '', quiet: !!q('.ps .bx-st.quiet'),
          split: [...c.querySelectorAll('.nw')].filter((x) => lines(x) > 1).map((x) => x.textContent),
          clipped: [...c.querySelectorAll('*')].filter((x) => { const s = getComputedStyle(x); return s.textOverflow === 'ellipsis' || (s.overflowX !== 'visible' && x.scrollWidth > x.clientWidth + 1); }).map((x) => x.className),
          outside: [...c.querySelectorAll('*')].filter((x) => { const b = x.getBoundingClientRect(); return b.width > 0 && (b.right > r.right + 0.5 || b.left < r.left - 0.5); }).map((x) => x.className || x.tagName) }; });
      const wide = [...document.querySelectorAll('body *')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.right > W + 0.5 && getComputedStyle(e).position !== 'fixed'; }).slice(0, 4).map((e) => (e.id ? '#' + e.id : '') + '.' + [...e.classList].join('.'));
      return { cards, secScroll: sec.scrollWidth > sec.clientWidth + 1, cardsInside: cards.every((c) => c.left >= 0 && c.right <= W + 0.5), pageScroll: document.documentElement.scrollWidth - W, wide }; }) : null;
    await p.locator('#secTimeline').screenshot({ path: `${out}/${c.key}-${dev}.png` }).catch(() => {});
    if (!m) { check(false, `${L} the parts loaded with their weather`); await ctx.close(); continue; }
    check(m.cards.length === c.parts && !errors.length, `${L} ${m.cards.length} parts (${m.cards.map((x) => x.label).join(', ')}), no script errors${errors.length ? ' — ' + errors.join('; ') : ''}`);
    /* cards on one visual row: grouped by their name line */
    const rows = Object.values(m.cards.reduce((a, x) => ((a[x.tops.name] = a[x.tops.name] || []).push(x), a), {}));
    const bad = rows.flatMap((g) => Object.keys(g[0].tops).filter((k) => new Set(g.map((x) => x.tops[k])).size > 1).map((k) => `${k} ${g.map((x) => x.tops[k]).join('/')}`));
    check(!bad.length, `${L} rows line up across the ${rows.length > 1 ? `${rows.length} rows of cards` : 'cards'} (name, temperature, time, status, rain, lightning, gusts)${bad.length ? ' — ' + bad.join('; ') : ''}`);
    /* Brad, #84 8241171041: sunrise and sunset once, in the Daylight strip; no card repeats a sun time or "Daylight" / "After dark" */
    check(m.cards.every((x) => !x.tag), `${L} no part card carries a daylight tag${m.cards.some((x) => x.tag) ? ': ' + m.cards.filter((x) => x.tag).map((x) => `${x.key} "${x.tag}"`).join(' · ') : ''}`);
    const split = m.cards.flatMap((x) => x.split), clipped = m.cards.flatMap((x) => x.clipped), outside = m.cards.flatMap((x) => x.outside);
    check(!split.length, `${L} every time stays whole with its AM/PM${split.length ? ' — split: ' + split.join(' | ') : ''}`);
    check(!clipped.length && !outside.length && !m.secScroll && m.cardsInside, `${L} nothing cut off, no sideways scroll${clipped.length || outside.length ? ' — ' + [...clipped, ...outside].join(', ') : ''}`);
    /* the whole page, header included, never scrolls sideways (the header's Meteorologist view button once did, at 761–830 px) */
    check(m.pageScroll <= 0 && !m.wide.length, `${L} the page does not scroll sideways (${m.pageScroll > 0 ? `${m.pageScroll} px too wide: ${m.wide.join(', ')}` : 'fits'})`);
    if (dev === 'narrow') check(rows.length === m.cards.length, `${L} one part per row (${rows.length} rows)`);
    if (c.srcNote) check(m.cards.every((x) => x.src), `${L} every part shows the rain chance's source label (${m.cards.filter((x) => x.src).length} of ${m.cards.length})`);
    if (c.nolight) check(m.cards.every((x) => x.light === 'Unavailable'), `${L} lightning still reads "Unavailable" (${m.cards.map((x) => x.light).join(', ')})`);
    if (c.concern) check(m.cards.some((x) => !x.quiet && /: (watch|plan for it|likely)/i.test(x.status)), `${L} the active concern is named on its parts (${m.cards.map((x) => x.status.trim()).join(' · ')})`);
    await ctx.close();
  }
  await browser.close(); server.close();
  console.log(failed ? `${failed} check(s) failed` : 'all part-card checks passed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
