#!/usr/bin/env node
/* The control at the four charts (forecast-ops #225 8070128764; Brad via heads-up#76): ← Earlier · the day (a menu of every
   day and All days) · Later →, at the charts' heading and after the last chart. Earlier / Later page the hours and carry on
   into the previous or next day, sharing the day picker's selected day.
   Weather is SYNTHETIC (tests/fixtures/event-slots-data.js, wx=festival): the guidance ends Saturday night, so Sunday and
   Monday have none yet. The festival sample runs Fri (load-in), Sat, Sun and Mon (teardown). Not a forecast.
   Usage: node tools/event-chart-days-check.js [out-dir] */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const out = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'event-chart-days')); fs.mkdirSync(out, { recursive: true });
const here = path.resolve(__dirname, '..');
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const CLOCK = '2026-11-25T14:00:00Z', DAYS = ['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30'];
const DEVICES = [['phone 390', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true }],
  ['phone 320', { viewport: { width: 320, height: 640 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true }], ['desktop', { viewport: { width: 1280, height: 900 } }]];
const serve = (root) => new Promise((ok) => { const s = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const file = path.resolve(root, rel || 'event-beta.html');
  if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
  try { res.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html'); res.end(fs.readFileSync(file)); } catch { res.writeHead(404).end(); } });
  s.listen(0, '127.0.0.1', () => ok({ s, base: 'http://127.0.0.1:' + s.address().port, root })); });
async function open(browser, srv, query, device, hash = '') {
  const ctx = await browser.newContext({ ...device, timezoneId: 'America/Denver' }), p = await ctx.newPage(), errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.clock.install({ time: new Date(CLOCK) });
  await p.addInitScript(() => { localStorage.setItem('ops_theme', JSON.stringify('light')); localStorage.setItem('beta_analytics_optout', '1'); window.print = () => {}; });
  const fx = fs.readFileSync(path.join(here, 'tests/fixtures/event-slots-data.js'), 'utf8');
  await ctx.route('**/*', (r) => { const u = new URL(r.request().url()); if (u.origin !== srv.base) return r.fulfill({ status: 200, body: '' });
    if (u.pathname === '/assets/beta-event.js') return r.fulfill({ contentType: 'application/javascript', body: fx + '\n' + fs.readFileSync(path.join(srv.root, 'assets/beta-event.js'), 'utf8') }); return r.continue(); });
  await p.goto(`${srv.base}/event-beta.html${query}${hash}`);
  await p.waitForFunction(() => document.body.dataset.loaded && document.body.dataset.leadKind, null, { timeout: 25000 });
  await p.waitForTimeout(500);
  return { ctx, p, errors };
}
/* what the charts section shows: both day controls, the top picker and the URL */
const state = (p) => p.evaluate(() => { const ctl = (id) => { const h = document.getElementById(id); if (!h || h.hidden) return null; const s = h.querySelector('select'), b = (r) => h.querySelector(`[data-cd=${r}]`), r = h.getBoundingClientRect();
    return { value: s.value, text: s.selectedOptions[0].textContent, prev: !b('prev').disabled, next: !b('next').disabled, top: Math.round(r.top), height: Math.round(r.height),
      minTap: Math.min(...[...h.querySelectorAll('button, select')].map((x) => Math.round(x.getBoundingClientRect().height))), font: parseFloat(getComputedStyle(s).fontSize) }; };
  const a = document.activeElement, on = document.querySelector('#dayPick .ev-day.is-on');
  return { when: (document.getElementById('evWhen') || {}).textContent || '', satLabel: (document.querySelector('#dayPick [data-day="2026-11-28"]') || { getAttribute: () => '' }).getAttribute('aria-label'), day: document.body.dataset.day, chip: on ? on.dataset.day : null, top: ctl('chartDays'), end: ctl('chartDaysEnd'), search: location.search,
    focus: a ? `${(a.closest('[id]') || {}).id || ''}:${a.dataset.cd || a.tagName}` : '', secHidden: document.getElementById('evChartsSec').hidden,
    charts: document.getElementById('evCharts').children.length, none: document.getElementById('chartsNone').hidden ? '' : document.getElementById('chartsNone').textContent,
    share: !document.querySelector('#evChartsSec .ev-shareto').hidden, atEnd: Math.ceil(scrollY + innerHeight) >= document.documentElement.scrollHeight - 2, hscroll: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1, vh: innerHeight }; });
const settle = (p, d) => p.waitForFunction((d) => document.body.dataset.day === d && document.body.dataset.loaded && document.body.dataset.leadKind && (document.querySelector('#chartDaysEnd select') || {}).value === d, d, { timeout: 25000 })
  .then(() => p.waitForTimeout(1700));
/* page Earlier / Later within the day until the next press moves to another day (its label names that day) */
const toEdge = async (p, host, role) => { for (let i = 0; i < 12; i++) { const l = await p.getAttribute(`#${host} [data-cd=${role}]`, 'aria-label'); if (/: /.test(l || '') || await p.isDisabled(`#${host} [data-cd=${role}]`)) return; await p.click(`#${host} [data-cd=${role}]`); await p.waitForTimeout(250); } };
const cross = async (p, host, role, d) => { await toEdge(p, host, role); await p.click(`#${host} [data-cd=${role}]`); await settle(p, d); };
(async () => {
  const browser = await chromium.launch(), srv = await serve(here);
  try {
    for (const [dev, device] of DEVICES) {
      const L = `festival (${dev}):`, { ctx, p, errors } = await open(browser, srv, '?sample=festival&wx=festival', device);
      let s = await state(p); const d0 = s.day;
      check(DAYS.includes(d0) && s.chip === d0 && s.top && s.end && s.top.value === d0 && s.end.value === d0, `${L} both chart controls show the picker's day (${d0}: "${s.end && s.end.text}")`);
      check(/^Fri, Nov 27 · Day 1 of 4$/.test(s.end.text) && !s.end.prev && s.end.next, `${L} first day: "Day 1 of 4", Earlier off at the very start, Later on`);
      check(s.end.minTap >= 44 && s.end.font >= 16, `${L} controls at least 44 px tall (${s.end.minTap}); menu text ${s.end.font} px (no iOS zoom)`);
      check(!s.hscroll, `${L} no sideways page scroll`);
      /* scroll to the very bottom and walk the days from the control after the last chart, never leaving the chart area */
      await p.evaluate(() => scrollTo(0, document.documentElement.scrollHeight)); await p.waitForTimeout(300);
      await p.evaluate(() => document.getElementById('chartDaysEnd').scrollIntoView({ block: 'center' })); await p.waitForTimeout(300);
      for (let k = 1; k < DAYS.length; k++) {
        await toEdge(p, 'chartDaysEnd', 'next'); const label = await p.getAttribute('#chartDaysEnd [data-cd=next]', 'aria-label');
        check(label === `Later: ${(await p.$eval(`#chartDaysEnd option[value="${DAYS[k]}"]`, (o) => o.textContent)).split(' · ')[0]}`, `${L} at the end of ${DAYS[k - 1]}'s hours, Later names the next day ("${label}")`);
        const before = (await state(p)).end.top; await p.click('#chartDaysEnd [data-cd=next]'); await settle(p, DAYS[k]); s = await state(p);
        const last = k === DAYS.length - 1;
        check(s.day === DAYS[k] && s.chip === DAYS[k] && s.top.value === DAYS[k] && s.search.includes(`day=${DAYS[k]}`), `${L} Later → ${DAYS[k]}: top chip, both controls and ?day= agree`);
        check((Math.abs(s.end.top - before) <= 4 || s.atEnd) && s.end.top >= 0 && s.end.top + s.end.height <= s.vh, `${L} ${DAYS[k]}: the control stays put on screen, or as near as a shorter page allows (${before} → ${s.end.top} px${s.atEnd ? ', page end' : ''})`);
        check(s.focus === (last ? 'chartDaysEnd:pick' : 'chartDaysEnd:next'), `${L} ${DAYS[k]}: focus stays on the control (${s.focus})`);
        check(s.when.startsWith(s.end.text.split(' · ')[0] + ', 2026'), `${L} ${DAYS[k]}: the briefing is for that day ("${s.when}")`);
        check(new RegExp(`· Day ${k + 1} of 4$`).test(s.end.text) && s.end.next === !last && s.end.prev, `${L} ${DAYS[k]}: "${s.end.text}"${last ? ', Later off at the very end' : ''}`);
        if (last) { const al = await p.getAttribute('#chartDaysEnd [data-cd=next]', 'aria-label'); check(al === 'Later', `${L} the switched-off Later is named plain "Later" ("${al}")`); }
        if (DAYS[k] === '2026-11-28') check(s.charts > 0 && !s.none && s.share, `${L} Saturday: the four charts drawn, share link shown`);
        if (DAYS[k] >= '2026-11-29') check(!s.secHidden && !s.charts && /The hourly guidance doesn't reach (Sun|Mon), Nov (29|30) yet\./.test(s.none) && !s.share && s.top && s.end, `${L} ${DAYS[k]} (no guidance yet): a plain note, the controls stay ("${s.none}")`);
      }
      for (let k = DAYS.length - 2; k >= 0; k--) await cross(p, 'chartDaysEnd', 'prev', DAYS[k]);
      s = await state(p); const fridayEnd = await p.evaluate(() => (document.querySelector('.evc-window') || {}).textContent || '');
      check(s.day === DAYS[0] && /7 PM EST$/.test(fridayEnd) && s.end.prev === !/8 AM/.test(fridayEnd), `${L} Earlier from Saturday lands on Friday's last hours ("${fridayEnd}"); Earlier ${s.end.prev ? 'still on' : 'off (the whole day fits)'}`);
      await toEdge(p, 'chartDaysEnd', 'prev'); s = await state(p);
      check(s.day === DAYS[0] && s.chip === DAYS[0] && !s.end.prev && s.focus === 'chartDaysEnd:pick' && s.charts > 0, `${L} back to Friday's first hours: Earlier off, focus on the menu, charts drawn (${s.focus})`);
      /* the menu: All days, and from All, Next day goes to Day 1 */
      await p.selectOption('#chartDaysEnd select', 'all'); await settle(p, 'all'); s = await state(p);
      check(s.day === 'all' && s.chip === 'all' && s.top.value === 'all' && /^All 4 days$/.test(s.end.text) && (s.end.prev || s.end.next) && s.search.includes('day=all'), `${L} All days from the menu: picker and ?day=all agree; Earlier / Later page the whole event`);
      await p.selectOption('#chartDaysEnd select', DAYS[1]); await settle(p, DAYS[1]); s = await state(p);
      check(s.day === DAYS[1] && s.focus === 'chartDaysEnd:pick', `${L} jump to Saturday from the menu (focus ${s.focus})`);
      /* the top control and the picker chips move the same state */
      await p.evaluate(() => document.getElementById('evChartsSec').scrollIntoView({ block: 'start' })); await p.waitForTimeout(200);
      await cross(p, 'chartDays', 'prev', DAYS[0]); s = await state(p);
      check(s.day === DAYS[0] && s.end.value === DAYS[0] && s.focus === (s.top.prev ? 'chartDays:prev' : 'chartDays:pick'), `${L} Earlier at the heading → Friday; the bottom control follows (${s.focus})`);
      await p.evaluate(() => scrollTo(0, 0)); await p.click(`#dayPick [data-day="${DAYS[1]}"]`); await settle(p, DAYS[1]); s = await state(p);
      check(s.top.value === DAYS[1] && s.end.value === DAYS[1], `${L} a chip at the top moves both chart controls to Saturday`);
      check(/^Sat, Nov 28, 11 AM–1 AM:/.test(s.satLabel), `${L} Saturday's chip label keeps both halves of an overnight show ("${s.satLabel.slice(0, 40)}")`);
      /* the viewer scrolls away with the keyboard right after a day change: the hold lets go */
      await p.evaluate(() => document.getElementById('chartDaysEnd').scrollIntoView({ block: 'center' })); await toEdge(p, 'chartDaysEnd', 'next'); await p.click('#chartDaysEnd [data-cd=next]');
      await p.waitForFunction((d) => document.body.dataset.day === d && document.body.dataset.leadKind && (document.querySelector('#chartDaysEnd select') || {}).value === d, DAYS[2], { timeout: 25000 }); await p.waitForTimeout(100);
      await p.evaluate(() => document.activeElement && document.activeElement.blur()); const y0 = await p.evaluate(() => scrollY); await p.keyboard.press('PageUp'); await p.keyboard.press('PageUp'); await p.waitForTimeout(300);
      const y1 = await p.evaluate(() => scrollY); await p.waitForTimeout(2000); const y2 = await p.evaluate(() => scrollY);
      check(y1 < y0 && Math.abs(y2 - y1) <= 4, `${L} PageUp after a day change isn't pulled back (${y0} → ${y1} → ${y2} px)`);
      await p.click('#chartDaysEnd [data-cd=prev]').catch(() => {}); await settle(p, DAYS[1]); await toEdge(p, 'chartDaysEnd', 'next');
      /* keyboard: Tab to Later after the last chart, press Enter */
      await p.focus('#chartDaysEnd [data-cd=prev]'); await p.keyboard.press('Tab'); await p.keyboard.press('Tab'); await p.keyboard.press('Enter'); await settle(p, DAYS[2]); s = await state(p);
      check(s.day === DAYS[2] && s.focus === 'chartDaysEnd:next', `${L} keyboard: Tab to Later, Enter → Sunday, focus kept (${s.focus})`);
      /* the PNG export dates the day being looked at */
      await p.click('#chartDaysEnd [data-cd=prev]'); await settle(p, DAYS[1]);
      const when = await p.evaluate(async () => { window.__lastHourly = null; document.getElementById('shareImage').click(); for (let i = 0; i < 60 && !window.__lastHourly; i++) await new Promise((r) => setTimeout(r, 250)); return (window.__lastHourly || {}).when || ''; });
      check(/^Day 2 of 4 · Sat, Nov 28, 2026 · /.test(when) && !/Fri/.test(when), `${L} the PNG export is dated Saturday, the day shown ("${when}")`);
      if (dev === 'phone 390') await p.screenshot({ path: path.join(out, 'festival-end-390.png') });
      /* a copied charts link opens the same day and section in a fresh browser */
      const url = await p.evaluate(() => location.href.replace(/#.*$/, ''));
      const f = await open(browser, srv, new URL(url).search, device, '#charts'); await f.p.waitForTimeout(1500); const fs2 = await state(f.p);
      const secTop = await f.p.evaluate(() => Math.round(document.getElementById('evChartsSec').getBoundingClientRect().top));
      check(fs2.day === DAYS[1] && fs2.end.value === DAYS[1] && secTop >= -4 && secTop <= 120, `${L} the copied link (?day=…#charts) opens Saturday at the charts (section top ${secTop} px)`);
      check(!errors.length && !f.errors.length, `${L} no page errors (${[...errors, ...f.errors].join('; ').slice(0, 120)})`);
      await f.ctx.close(); await ctx.close();
    }
    /* Brad (via heads-up#76): Earlier / Later move seamlessly through the hours and days. A multi-day event has one pair,
       the control's (no second pair at the charts); Later pages within the day before it moves to the next one */
    for (const [dn, dev] of DEVICES) { const f = await open(browser, srv, `?sample=festival&wx=festival&day=${DAYS[1]}`, dev);
      const m = await f.p.evaluate(() => ({ own: document.querySelectorAll('#evCharts [data-move], #evCharts .evc-nav').length, words: [...document.querySelectorAll('#chartDays [data-cd=prev], #chartDays [data-cd=next]')].map((b) => b.textContent.trim()) }));
      check(!m.own && m.words[0] === '←Earlier' && m.words[1] === 'Later→', `${dn} festival: one Earlier / Later pair, the control's; none drawn by the charts (${JSON.stringify(m.words)})`);
      const w0 = await f.p.evaluate(() => document.querySelector('.evc-window').textContent);
      if (/hours$/.test(await f.p.getAttribute('#chartDays [data-cd=next]', 'aria-label'))) { await f.p.click('#chartDays [data-cd=next]'); await f.p.waitForTimeout(250);
        const w1 = await f.p.evaluate(() => document.querySelector('.evc-window').textContent);
        check(await f.p.evaluate((d) => document.body.dataset.day === d, DAYS[1]) && w1 !== w0, `${dn} festival: Later pages Saturday's hours first (${w0} → ${w1})`); }
      await f.ctx.close(); }
    const w = await open(browser, srv, '?sample=wedding&wx=ceremony', DEVICES[0][1]); const ws = await state(w.p);
    check(!ws.top && !ws.end && !ws.none && ws.charts > 0, 'wedding (one day): no day controls at the charts, charts drawn');
    check(await w.p.$$eval('#evCharts .evc-nav [data-move]', (b) => b.length) === 2, 'wedding (one day): the charts keep their Earlier / Later hour buttons');
    /* a concern opens on its first hour: Saturday's "rain from 1 PM" opens on the 2 PM column (1–2 PM, 60%), not 12–1 PM (10%) */
    { const q = await open(browser, srv, '?sample=festival&wx=festival&day=2026-11-28', DEVICES[2][1]);
      const r = await q.p.evaluate(() => ({ head: (document.querySelector('.bx-lead, #lead, h2') || {}).textContent || '', sel: ((document.querySelector('#evCharts .evc-selected') || {}).textContent || '').replace(/\s+/g, ' ').trim(), big: ((document.querySelector('#evCharts .evc-card .evc-big, #evCharts .evc-now') || {}).textContent || '').trim() }));
      check(/2 PM EST/.test(r.sel), `festival Sat: the charts open on the rain's first hour (1–2 PM), not the hour before ("${r.sel}" · ${r.big})`); await q.ctx.close(); }
    /* the charts open on the ceremony's hour (the 5 PM column, 4–5 PM), not the gap before it (the 4 PM column, 3–4 PM) */
    const sel = await w.p.evaluate(() => (document.querySelector('#evCharts .evc-selected') || {}).textContent || '');
    check(/4 PM–5 PM|5 PM/.test(sel) && !/Between slots/.test(sel) && /Outdoor ceremony/.test(sel), `wedding: the charts open on the ceremony hour, not a gap ("${sel}")`);
    /* no chart words overlap: the "Gap" label and the venue limit's words */
    const clash = await w.p.evaluate(() => { const out = []; document.querySelectorAll('#evCharts svg').forEach((svg) => { const t = [...svg.querySelectorAll('.evc-betweentext, .evc-limittext')].map((e) => ({ s: e.textContent, b: e.getBBox() }));
      t.forEach((a, i) => t.slice(i + 1).forEach((c) => { if (a.b.x < c.b.x + c.b.width && c.b.x < a.b.x + a.b.width && a.b.y < c.b.y + c.b.height && c.b.y < a.b.y + a.b.height) out.push(`${a.s} × ${c.s}`); })); }); return out; });
    check(!clash.length, `wedding: chart labels don't overlap (${clash.join('; ') || 'none'})`);
    /* the hour-by-hour table names clock times ("Outdoor ceremony until 4:30 PM"), not ":30" */
    const grid = await w.p.evaluate(() => document.getElementById('evGrid').innerText.replace(/\s+/g, ' '));
    check(/Outdoor ceremony until 4:30 PM/.test(grid) && !/ (to|until|from)? ?:\d\d\b/.test(grid.replace(/\d:\d\d/g, '')), `wedding: the table says "Outdoor ceremony until 4:30 PM" (${(grid.match(/Outdoor ceremony[^·]{0,20}/) || ['none'])[0].trim()})`);
    /* the Daylight times use the surrounding typeface */
    const fonts = await w.p.evaluate(() => { const b = document.querySelector('.ev-daylight [data-sunrise]') || document.querySelector('.ev-daylight .ev-dl-t b'), d = document.querySelector('.ev-daylight .ev-dl-date'); return b && d ? [getComputedStyle(b).fontFamily, getComputedStyle(d).fontFamily] : null; });
    check(fonts && fonts[0] === fonts[1], `wedding: Daylight times use the text's typeface (${fonts ? fonts[0].slice(0, 30) : 'none'})`);
    /* phone: the floating Ask launcher never covers the key facts; it waits while they are on screen and appears after */
    const fab = async () => w.p.evaluate(() => { const b = document.querySelector('#askHelper .ask-open'), k = document.getElementById('keys'); if (!b || !k) return null; const r = b.getBoundingClientRect(), q = k.getBoundingClientRect(), vis = getComputedStyle(b).visibility === 'visible';
      return { vis, over: vis && r.left < q.right && q.left < r.right && r.top < q.bottom && q.top < r.bottom }; });
    await w.p.evaluate(() => window.scrollTo(0, 0)); await w.p.waitForTimeout(300); const f0 = await fab();
    await w.p.evaluate(() => { const k = document.getElementById('keys'); window.scrollTo(0, k.getBoundingClientRect().bottom + window.scrollY + 40); }); await w.p.waitForTimeout(300); const f1 = await fab();
    check(f0 && !f0.over && f1 && f1.vis, `wedding phone: the help button doesn't cover the key facts (top: ${f0 && (f0.vis ? 'shown' : 'waiting')}, past the facts: ${f1 && (f1.vis ? 'shown' : 'hidden')})`);
    await w.ctx.close();
  } finally { await browser.close(); srv.s.close(); }
  console.log(failed ? `${failed} failed` : 'ok - event chart days check'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
