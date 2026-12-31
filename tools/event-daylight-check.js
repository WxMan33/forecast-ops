#!/usr/bin/env node
/* Offline check of the Event Manager Daylight row: the Thanksgiving Day Race at TQL Stadium (public 9:00 AM start; setup, gates, end and teardown are sample inputs) while
   the forecast is pending or unavailable; an event that crosses sunset with a full briefing (row, page 1 of the
   two-page PDF, TV PNG); an overnight event; a daylight-saving change date. Synthetic weather
   (tests/fixtures/event-winter-data.js); real page; sun times from the Almanac's NOAA calculation.
   Usage: node tools/event-daylight-check.js [screenshot-dir]   (needs pdftotext) */
'use strict';
const { personal } = require('../tests/fixtures/em-profile.js');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { execFileSync } = require('node:child_process'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '..'), out = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'event-daylight')); fs.mkdirSync(out, { recursive: true });
const FIX = fs.readFileSync(path.join(root, 'tests/fixtures/event-winter-data.js'), 'utf8');
const A = require('../assets/almanac-core.js'), Cc = require('../assets/ops-core.js'), DL = require('../assets/event-daylight.js');
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const file = path.resolve(root, rel || 'event-beta.html');
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  const type = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type }); fs.createReadStream(file).pipe(res); });
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, DESK = { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 };
const NY = 'America/New_York', TQL = { name: 'TQL Stadium, Cincinnati, OH', lat: 39.1113, lon: -84.5222 };
const dayNY = (d) => new Date(Date.now() + d * 864e5).toLocaleDateString('en-CA', { timeZone: NY });
const ev = (id, name, times, extra = {}) => ({ id, name, venueId: null, loc: TQL, tz: NY, times, gust: 25, overrides: [], source: { kind: 'manual' }, created: 1, updated: 1, ...extra });
const RACE = ev('ev_dl_race', 'Thanksgiving Day Race (sample crew times)', { setup: '2026-11-26T05:00', gates: '2026-11-26T06:30', start: '2026-11-26T09:00', end: '2026-11-26T10:30', teardown: '2026-11-26T12:00' });
const t1 = dayNY(1), DUSK = ev('ev_dl_dusk', 'Synthetic Evening Match', { setup: `${t1}T13:00`, gates: `${t1}T15:30`, start: `${t1}T17:00`, end: `${t1}T19:00`, teardown: `${t1}T21:00` });
/* the review's acceptance example: a Sunday with setup at 9 AM and teardown 4–6 PM; sunrise 7:49 AM (before the hours the
   hourly view shows), sunset 5:16 PM during teardown (planner slots: their hourly columns run to the hour ending at the
   last end, so the 5–6 PM teardown hour is shown) */
const SUNDAY = ev('ev_dl_sunday', 'Synthetic Sunday Market', { start: '2026-12-13T09:00', end: '2026-12-13T18:00' }, { slots: [
  { id: 's1', name: 'Setup', start: '2026-12-13T09:00', end: '2026-12-13T11:00' }, { id: 's2', name: 'Market', start: '2026-12-13T11:00', end: '2026-12-13T16:00', main: true },
  { id: 's3', name: 'Teardown', start: '2026-12-13T16:00', end: '2026-12-13T18:00' }] });
/* the same Sunday with the fixed parts (setup 9 AM, event 11 AM–4 PM, teardown 4–6 PM), as Brad entered it: the fixed parts
   label each hourly column by the hour it STARTS and run to the last hour that starts before the end, so the last column is
   5 PM, the hour 5–6 PM, and it holds the 5:16 PM sunset */
const SUNDAY_STD = ev('ev_dl_sunday_std', 'Synthetic Sunday Market (fixed parts)', { setup: '2026-12-13T09:00', start: '2026-12-13T11:00', end: '2026-12-13T16:00', teardown: '2026-12-13T18:00' });
/* a page edge: noon to midnight is 12 columns, two phone pages of six (noon–5 PM, 6–11 PM); the 5:16 PM sunset is in the
   5 PM column, the last of the first page, and must be drawn there and nowhere on the second page */
const EDGE = ev('ev_dl_edge', 'Synthetic Sunday Late Shift', { setup: '2026-12-13T12:00', start: '2026-12-13T13:00', end: '2026-12-13T22:00', teardown: '2026-12-14T00:00' });
const NIGHT = ev('ev_dl_night', 'Synthetic Overnight Shift', { setup: '2026-12-31T18:00', start: '2026-12-31T21:00', end: '2027-01-01T01:00', teardown: '2027-01-01T08:30' });
const DST = ev('ev_dl_dst', 'Synthetic Spring Race', { setup: '2027-03-14T06:00', start: '2027-03-14T08:00', end: '2027-03-14T11:00', teardown: '2027-03-14T12:00' });
const expect = (e) => DL.compute({ A, C: Cc, windows: Cc.event.windows(e), lat: e.loc.lat, lon: e.loc.lon, tz: e.tz });

async function open(browser, device, e, { fixture = false, clock = null } = {}) {
  const ctx = await browser.newContext({ ...device, timezoneId: NY, acceptDownloads: true }), errors = [];
  await ctx.addInitScript((s) => { localStorage.setItem('beta_analytics_optout', '1'); localStorage.setItem('ops_theme', JSON.stringify('light')); localStorage.setItem('beta_events_v2', s); }, JSON.stringify([e]));
  await ctx.route('**/*', (r) => { const u = new URL(r.request().url()); if (u.hostname !== '127.0.0.1') return r.fulfill({ status: 503, body: '' });
    if (fixture && u.pathname === '/assets/beta-event.js') return r.fulfill({ contentType: 'application/javascript', body: FIX + '\n' + fs.readFileSync(path.join(root, 'assets/beta-event.js'), 'utf8') }); return r.continue(); });
  /* the charts' sunrise / sunset marks (owner direction, #76): no line through the plot; a small "☀↓ 5:17" under the hour
     labels, on the labels' time scale (each hour label marks its own time: 5:16 PM is 16/60 of a column past the 5 PM
     label), clear of the hour labels and inside the chart. want: that position from the first column on the chart */
  await ctx.addInitScript(() => { window.__sun = (sel = '#evCharts .evc-sun') => [...document.querySelectorAll(sel)].map((g) => {
    const svg = g.closest('svg'), card = g.closest('[data-variable]'), g0 = svg.querySelector('[data-hour]'), r0 = g0 && g0.querySelector('rect'), bw = r0 ? +r0.getAttribute('width') : 0;
    const want = r0 ? +r0.getAttribute('x') + bw / 2 + ((+g.dataset.sunAt - +g0.dataset.hour) / 3600e3) * bw : null, tb = [...g.querySelectorAll('text')].map((t) => t.getBoundingClientRect()), sb = svg.getBoundingClientRect();
    const hit = (a, c) => a.left < c.right && c.left < a.right && a.top < c.bottom && c.top < a.bottom, hours = [...svg.querySelectorAll('.evc-hour')].map((t) => t.getBoundingClientRect());
    return { card: card && card.dataset.variable, kind: g.dataset.sun, at: +g.dataset.sunAt, x: +g.dataset.sunX, want, onScale: want != null && Math.abs(+g.dataset.sunX - want) < 0.6, label: g.dataset.label,
      text: [...g.querySelectorAll('text')].map((t) => t.textContent).join(' '), lines: g.querySelectorAll('line').length, clear: tb.length > 0 && tb.every((a) => !hours.some((h) => hit(a, h))),
      inside: tb.every((a) => a.left >= sb.left - 0.5 && a.right <= sb.right + 0.5 && a.top >= sb.top - 0.5 && a.bottom <= sb.bottom + 0.5), below: tb.every((a) => hours.every((h) => a.top >= h.top)) }; }); });
  const p = await ctx.newPage(); p.on('pageerror', (x) => errors.push(x.message)); if (clock) await p.clock.install({ time: new Date(clock) });
  return { ctx, p, errors };
}
const row = (p) => p.evaluate(() => { const el = document.querySelector('#daylight .ev-daylight'), sec = document.getElementById('secTimeline'), r = el && el.getBoundingClientRect();
  return { shown: !!el && !sec.hidden && r.height > 0, text: el ? el.innerText.replace(/\s+/g, ' ').trim() : '', note: (document.querySelector('#daylight [data-daylight-note]') || {}).textContent || '',
    dates: [...document.querySelectorAll('#daylight .ev-dl-date')].map((x) => x.textContent), rise: [...document.querySelectorAll('#daylight [data-sunrise]')].map((x) => x.textContent), set: [...document.querySelectorAll('#daylight [data-sunset]')].map((x) => x.textContent),
    fits: !el || el.scrollWidth <= el.clientWidth + 1, above: el && document.getElementById('phases').getBoundingClientRect().top >= r.top, decision: document.getElementById('decision').innerText }; });

(async () => {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok)); const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  try {
    /* 1. the review case: shown at once, before (and without) any forecast */
    const xr = expect(RACE);
    for (const [dev, device] of [['phone', PHONE], ['desktop', DESK]]) {
      const { ctx, p, errors } = await open(browser, device, RACE); await p.goto(personal(`${base}/event-beta.html?ev=${RACE.id}`)); await p.waitForFunction(() => document.querySelector('#daylight .ev-daylight'), null, { timeout: 15000 });
      const f = await row(p);
      check(f.shown && f.dates.join() === 'Thu, Nov 26' && f.rise.join() === '7:33 AM' && f.set.join() === '5:17 PM' && /times EST/.test(f.text) && f.fits, `${dev} race: "${f.text}" above the parts of the event, with no forecast yet ("${f.decision.slice(0, 40)}")`);
      /* Brad 8009494317: sunrise and sunset once on screen (the Daylight strip and each part's tag); the schedule note stays in print and on the TV image */ check(f.note === '' && xr.note === 'Setup starts before sunrise (7:33 AM).', `${dev} race: the note ("${xr.note}") is not repeated on screen ("${f.note}"); each part carries its own tag`);
      /* the venue's time zone is named in the site overview; the "By part of the event" cards need no forecast: each part
         with its times and daylight tag is there while the forecast is pending */
      const tg = await p.evaluate(() => ({ cards: document.querySelectorAll('#phases .bx-phase').length, tagged: [...document.querySelectorAll('#phases .bx-phase')].filter((c) => c.querySelector('.ev-dl-tag')).map((c) => c.querySelector('.nm').firstChild.textContent.trim()), zone: (document.getElementById('evSiteTime') || {}).innerText || '' }));
      check(tg.cards > 0 && tg.tagged.includes('Setup'), `${dev} race: with no forecast yet the parts are listed with their times, and setup carries its before-sunrise tag (${tg.cards} parts; tagged ${tg.tagged.join(', ')})`);
      check(tg.zone === (dev === 'phone' ? 'Venue time: EST' : 'Venue time: Eastern Standard Time (EST)'), `${dev} race: the site overview names the venue time zone; sunrise and sunset sit once, in the Daylight strip ("${tg.zone}")`);
      await p.locator('#secTimeline').screenshot({ path: path.join(out, `daylight-race-${dev}.png`) });
      if (dev === 'phone') await p.screenshot({ path: path.join(out, 'daylight-race-phone-page.png') });
      check(!errors.length, `${dev} race: no script errors ${errors.join('; ')}`); await ctx.close();
    }
    /* 1b. the race with its hourly forecast (synthetic weather, clock on the day before): the line above the charts,
       the TV image in Light and Dark, and the Almanac for the same place and date */
    { const want = DL.lineText(xr);
      const { ctx, p, errors } = await open(browser, PHONE, RACE, { fixture: true, clock: '2026-11-25T15:00:00Z' });
      await p.goto(personal(`${base}/event-beta.html?ev=${RACE.id}#hourly`)); await p.waitForFunction(() => document.body.dataset.loaded && document.querySelector('#evCharts .evc-card') && !document.getElementById('shareImage').disabled, null, { timeout: 30000 }); await p.waitForTimeout(800);
      /* over the charts: only the sunrise and sunset inside the hours shown (the race runs 5 AM to noon: the sunrise); the
         sunset stays in the daylight row of "By part of the event". Each chart marks the sunrise at its exact time, labelled
         (no hover). The charts are on the page (not under "More details"). */
      await p.waitForTimeout(300);
      const h = await p.evaluate(() => { const el = document.querySelector('#hourlyDaylight [data-sun-marks]'), c = document.querySelector('#evCharts .evc-card'), r = el && el.getBoundingClientRect();
        const card = document.querySelector('#evCharts [data-variable=pop]'), m = card && card.querySelector('.evc-sun'), x = (ms) => { const g = card.querySelector(`[data-hour="${ms}"] rect`); return g ? +g.getAttribute('x') + +g.getAttribute('width') / 2 : null; };
        return { text: el ? el.textContent.replace(/\s+/g, ' ').trim() : '', above: !!el && r.bottom <= c.getBoundingClientRect().top + 1, fits: !!el && r.right <= innerWidth, open: document.getElementById('secDetails').open, top: r ? Math.round(r.top) : -1,
          marks: window.__sun(), label: m ? m.dataset.label : '', anyLine: document.querySelectorAll('#evCharts .evc-sun line, #evCharts [data-sun] line').length,
          row: (document.querySelector('#daylight .ev-daylight') || {}).textContent || '' }; });
      check(h.text === '' && want === 'Sunrise 7:33 AM · Sunset 5:17 PM EST' && !h.open, `race, Hour by hour (phone): no extra sun line above the charts ("${h.text}"; each chart marks it), with "More details" left closed`);
      check(h.marks.length >= 1 && h.marks.every((m) => m.kind === 'rise' && m.text === '☀↑ 7:33') && h.marks.every((m) => m.lines === 0 && m.onScale && m.clear && m.inside && m.below) && /☀↑ Sunrise 7:33 AM/.test(h.label) && h.anyLine === 0, `race, Hour by hour (phone): no line through the charts; under the hour labels each chart shows "☀↑ 7:33" just after the 7 AM label (33/60 of a column), clear of the labels and inside the chart, labelled "${h.label}" for hover; no sunset mark (${JSON.stringify(h.marks[0])})`);
      check(/Sunset\s*5:17 PM/.test(h.row), 'race: the sunset outside the hourly charts stays in the daylight row by the parts of the event');
      /* each part daylight affects carries its own tag on its card in "By part of the event" (after its times), readable without hovering */
      const tg = await p.evaluate(() => [...document.querySelectorAll('#phases .ev-dl-tag')].map((e) => { const r = e.getBoundingClientRect(), nm = e.closest('.nm'), tm = nm.querySelector('.tm');
        return { part: nm.firstChild.textContent.trim(), text: e.textContent, afterTime: !!tm && !!(tm.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING), shown: r.width > 0 && r.right <= innerWidth + 1 }; }));
      check(tg.map((t) => `${t.part}: ${t.text}`).join('; ') === 'Setup: Before sunrise; Gates: Sunrise 7:33 AM; Event: Daylight; Teardown: Daylight' && tg.every((t) => t.shown && t.afterTime), `race (phone): each part's tag after its times (Brad 8231473365): Setup 'Before sunrise', Gates the sunrise inside it by its time only, the event and teardown 'Daylight': "${tg.map((t) => `${t.part}: ${t.text}`).join('; ')}"`);
      /* Brad 8231473365: on a narrow phone (320 px) and in print, each tag stays on one line, says only "Daylight", "After
         dark", "Before sunrise" or its own sunrise/sunset time, and carries no date (the daylight row has the dates) */
      for (const media of ['screen', 'print']) {
        await p.setViewportSize({ width: 320, height: 800 }); await p.emulateMedia({ media }); await p.waitForTimeout(300);
        const nt = await p.evaluate(() => [...document.querySelectorAll('#phases .ev-dl-tag')].map((e) => { const r = e.getBoundingClientRect(), lh = parseFloat(getComputedStyle(e).lineHeight) || 16;
          return { text: e.textContent.trim(), oneLine: r.height <= lh * 1.5, fits: r.right <= document.documentElement.clientWidth + 1 }; }));
        const okText = (t) => /^(Daylight|After dark|Before sunrise|(?:Sun(?:set|rise) \d{1,2}:\d\d [AP]M)(?: · Sun(?:set|rise) \d{1,2}:\d\d [AP]M)*)$/.test(t) && !/(Mon|Tue|Wed|Thu|Fri|Sat|Sun),|Nov|Dec|Jan|\(|then dark/.test(t);
        check(nt.length === 4 && nt.every((t) => t.oneLine && t.fits && okText(t.text)), `race (320 px, ${media}): each part's tag on one line, inside the page, no date or repeated sunset (${nt.map((t) => `${t.text}${t.oneLine ? '' : ' [wraps]'}${t.fits ? '' : ' [overflows]'}`).join('; ')})`);
      }
      await p.emulateMedia({ media: 'screen' }); await p.setViewportSize(PHONE.viewport); await p.waitForTimeout(300);
      await p.evaluate(() => { const el = document.getElementById('hourlyDaylight'); window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 150); }); await p.waitForTimeout(300);
      await p.screenshot({ path: path.join(out, 'daylight-race-hourly-phone.png') });
      for (const theme of ['light', 'dark']) {
        if (!(await p.evaluate(() => document.getElementById('shareMenu').open))) await p.click('#shareMenu > summary');
        await p.selectOption('#shareTheme', theme);
        const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 20000 }), p.click('#shareImage')]); await dl.saveAs(path.join(out, `daylight-race-tv-${theme}.png`));
        const tv = await p.evaluate(() => { const d = window.__lastHourly, a = window.EventTvExport.draw(document.createElement('canvas'), d), b = window.EventTvExport.draw(document.createElement('canvas'), { ...d, daylightLine: '', daylight: '' });
          const px = (c) => c.getContext('2d').getImageData(0, 217, 1920, 1080 - 217 - 40).data; const A = px(a), B = px(b); let diff = 0; for (let i = 0; i < A.length; i++) if (A[i] !== B[i]) { diff++; }
          return { line: d.daylightLine, at: a.daylight, min: a.minFontPx, minPlain: b.minFontPx, diff, w: a.width, h: a.height, theme: a.theme }; });
        check(tv.line === want && /^line/.test(tv.at) && tv.diff === 0 && tv.min === tv.minPlain && tv.w === 1920 && tv.h === 1080 && tv.theme === theme,
          `race, TV image (${theme}): "${tv.line}" under the event details (${tv.at}); the four charts are pixel-for-pixel the same as without it (${tv.diff} pixels differ); smallest text ${tv.min}px`);
      }
      check(!errors.length, `race hourly: no script errors ${errors.join('; ')}`); await ctx.close();
      /* the Almanac page for the same place and date is compared in the live beta check: offline it has no time zone lookup */ }
    /* 2. crosses sunset, full synthetic briefing: row, PDF page 1, TV PNG */
    /* 1c. the acceptance example, phone and desktop: sunrise and sunset in the site overview and in the daylight row by the parts of the event; teardown
       tagged with the sunset; in the hourly view the sunset belongs to the hour that contains 5:16 PM. Columns are labelled
       by the hour they end, so the data table marks the 6 PM column (5–6 PM); the charts' small mark goes by the labels' time
       scale, 16 minutes past the 5 PM label. The sunrise is outside the hours shown, so it is not marked there. */
    for (const [dev, device] of [['phone', PHONE], ['desktop', DESK]]) {
      const xs = expect(SUNDAY), { ctx, p, errors } = await open(browser, device, SUNDAY, { fixture: true, clock: '2026-12-12T15:00:00Z' });
      await p.goto(personal(`${base}/event-beta.html?ev=${SUNDAY.id}#hourly`)); await p.waitForFunction(() => document.body.dataset.loaded && document.querySelector('#evCharts .evc-card') && !document.getElementById('shareImage').disabled, null, { timeout: 30000 }); await p.waitForTimeout(800);
      const at = (h, m) => Date.parse(`2026-12-13T${h}:${m}:00-05:00`);
      /* choose the 6 PM hour in the data table: every chart moves to it (on a phone the charts show six hours at a time) */
      await p.evaluate((ms) => { document.getElementById('secDetails').open = true; document.querySelector(`#evGrid button[data-ms="${ms}"]`).click(); }, at('18', '00')); await p.waitForTimeout(400);
      const s = await p.evaluate(() => { const card = document.querySelector('#evCharts [data-variable=pop]'), col = (ms) => { const g = card.querySelector(`[data-hour="${ms}"] rect`); return g ? [+g.getAttribute('x'), +g.getAttribute('x') + +g.getAttribute('width')] : null; };
        const m = window.__sun('#evCharts [data-variable=pop] .evc-sun');
        return { site: (document.getElementById('evSiteTime') || {}).innerText || '', row: (document.querySelector('#daylight .ev-daylight') || {}).textContent || '', note: (document.querySelector('#daylight [data-daylight-note]') || {}).textContent || '',
          tags: [...document.querySelectorAll('#phases .ev-dl-tag')].map((e) => `${e.closest('.nm').firstChild.textContent.trim()}: ${e.textContent}`),
          line: ((document.querySelector('#hourlyDaylight [data-sun-marks]') || {}).textContent || '').replace(/\s+/g, ' ').trim(), marks: m, cols: Object.fromEntries([...card.querySelectorAll('[data-hour]')].map((g) => [g.dataset.hour, col(+g.dataset.hour)])),
          table: [...document.querySelectorAll('#evGrid th[data-ms]')].filter((th) => th.querySelector('.hg-mark')).map((th) => ({ ms: +th.dataset.ms, hour: th.querySelector('.hg-hb').textContent.trim(), text: th.querySelector('.hg-mark').textContent })) }; });
      const c6 = s.cols[at('18', '00')], set = s.marks.find((m) => m.kind === 'set');
      check(xs.days[0].date === '2026-12-13' && DL.hm(Cc, xs.days[0].rise, NY) === '7:49 AM' && DL.hm(Cc, xs.days[0].set, NY) === '5:16 PM' && s.site === (dev === 'phone' ? 'Venue time: EST' : 'Venue time: Eastern Standard Time (EST)') && /7:49 AM/.test(s.row) && /5:16 PM/.test(s.row),
        `${dev} Sunday: the site overview keeps "${s.site}" (the sunrise is outside the hourly view) and the daylight row by the parts of the event has both`);
      check(s.note === '' && JSON.stringify(s.tags) === JSON.stringify(['Setup: Daylight', 'Market: Daylight', 'Teardown: Sunset 5:16 PM']), `${dev} Sunday: teardown carries the sunset by its exact time, no date or 'then dark'; the parts before it 'Daylight' ("${s.note}"; ${s.tags.join('; ')})`);
      check(s.marks.length === 1 && set && set.at === at('17', '16') && c6 && Math.abs(set.x - ((c6[0] + c6[1]) / 2 - (44 / 60) * (c6[1] - c6[0]))) < 0.6 && [set].every((m) => m.lines === 0 && m.onScale && m.clear && m.inside && m.below) && /Sunset 5:16 PM/.test(set.label),
        `${dev} Sunday: no line through the chart; "${set && set.text}" sits 16 minutes past the 5 PM label (the slot columns are labelled by the hour they end, so 44 minutes before the 6 PM label), clear of the hour labels, labelled "${set && set.label}"; no sunrise mark`);
      check(s.line === '', `${dev} Sunday: no extra sun line over the charts ("${s.line}"); each chart marks it`);
      check(s.table.length === 1 && s.table[0].ms === at('18', '00') && s.table[0].hour === '6 PM' && s.table[0].text === '☀↓ Sunset 5:16 PM', `${dev} Sunday: the data table marks only the 6 PM column (${JSON.stringify(s.table)})`);
      await p.screenshot({ path: path.join(out, `daylight-sunday-${dev}-hourly.png`) });
      check(!errors.length, `${dev} Sunday: no script errors ${errors.join('; ')}`); await ctx.close();
    }
    /* 1d. the acceptance example as entered with the fixed parts, phone and desktop: the sunset is in the last column, 5 PM
       (the hour 5–6 PM), in the charts and in the data table; the sunrise stays in the site overview and the daylight row */
    for (const [dev, device] of [['phone', PHONE], ['desktop', DESK]]) {
      const { ctx, p, errors } = await open(browser, device, SUNDAY_STD, { fixture: true, clock: '2026-12-12T15:00:00Z' });
      await p.goto(personal(`${base}/event-beta.html?ev=${SUNDAY_STD.id}#hourly`)); await p.waitForFunction(() => document.body.dataset.loaded && document.querySelector('#evCharts .evc-card') && !document.getElementById('shareImage').disabled, null, { timeout: 30000 }); await p.waitForTimeout(800);
      const at = (h, m) => Date.parse(`2026-12-13T${h}:${m}:00-05:00`);
      await p.evaluate((ms) => { document.getElementById('secDetails').open = true; document.querySelector(`#evGrid button[data-ms="${ms}"]`).click(); }, at('17', '00')); await p.waitForTimeout(400);
      const s = await p.evaluate(() => { const card = document.querySelector('#evCharts [data-variable=pop]'), col = (ms) => { const g = card.querySelector(`[data-hour="${ms}"] rect`); return g ? [+g.getAttribute('x'), +g.getAttribute('x') + +g.getAttribute('width')] : null; };
        const m = window.__sun();
        return { site: (document.getElementById('evSiteTime') || {}).innerText || '', row: (document.querySelector('#daylight .ev-daylight') || {}).textContent || '', note: (document.querySelector('#daylight [data-daylight-note]') || {}).textContent || '',
          tags: [...document.querySelectorAll('#phases .ev-dl-tag')].map((e) => `${e.closest('.nm').firstChild.textContent.trim()}: ${e.textContent}`),
          line: ((document.querySelector('#hourlyDaylight [data-sun-marks]') || {}).textContent || '').replace(/\s+/g, ' ').trim(), marks: m, cards: document.querySelectorAll('#evCharts [data-variable]').length,
          fit: (() => { const vw = document.documentElement.clientWidth, el = document.querySelector('#hourlyDaylight [data-sun-marks]'), mk = document.querySelector('#evGrid .hg-mark'), box = mk && mk.closest('.hg-scroll, [class*=scroll], .tablewrap') ;
            const r = (e) => e ? e.getBoundingClientRect() : null, th = mk && mk.closest('th'), lr = r(el), mr = r(mk), tr = r(th), br = r(box), segs = el ? [...el.querySelectorAll('*')].map((e) => r(e).right) : [];
            return { line: !!el && Math.max(lr.right, ...segs) <= vw + 1, mark: !!mk && mr.right <= tr.right + 1 && mr.right <= vw + 1 && (!br || mr.right <= br.right + 1) && mk.scrollWidth <= mk.clientWidth + 1, info: JSON.stringify({ vw, line: lr && Math.round(Math.max(lr.right, ...segs)), mark: mr && Math.round(mr.right), th: tr && Math.round(tr.right), box: br && Math.round(br.right), sw: mk && [mk.scrollWidth, mk.clientWidth] }) }; })(),
          hours: [...card.querySelectorAll('[data-hour]')].map((g) => +g.dataset.hour), cols: Object.fromEntries([...card.querySelectorAll('[data-hour]')].map((g) => [g.dataset.hour, col(+g.dataset.hour)])),
          axis: [...document.querySelectorAll('#evGrid th[data-ms]')].map((th) => +th.dataset.ms),
          table: [...document.querySelectorAll('#evGrid th[data-ms]')].filter((th) => th.querySelector('.hg-mark')).map((th) => ({ ms: +th.dataset.ms, hour: th.querySelector('.hg-hb').textContent.trim(), text: th.querySelector('.hg-mark').textContent })) }; });
      const c5 = s.cols[at('17', '00')], pop = s.marks.filter((m) => m.card === 'pop');
      check(s.axis[s.axis.length - 1] === at('17', '00') && !s.axis.includes(at('18', '00')), `${dev} Sunday (fixed parts): the hourly columns end with 5 PM (the hour 5–6 PM); no 6 PM column`);
      check(!/Sunrise/.test(s.site) && /7:49 AM/.test(s.row) && /5:16 PM/.test(s.row) && s.note === '' && JSON.stringify(s.tags) === JSON.stringify(['Setup: Daylight', 'Event: Daylight', 'Teardown: Sunset 5:16 PM']),
        `${dev} Sunday (fixed parts): site "${s.site}", schedule note "${s.note}", ${s.tags.join('; ')}`);
      check(s.marks.length === s.cards && s.marks.every((m) => m.kind === 'set' && m.at === at('17', '16') && /☀↓ Sunset 5:16 PM/.test(m.label) && /5:16/.test(m.text)) && s.marks.every((m) => m.lines === 0 && m.onScale && m.clear && m.inside && m.below) && pop.length === 1 && c5 && Math.abs(pop[0].x - ((c5[0] + c5[1]) / 2 + (16 / 60) * (c5[1] - c5[0]))) < 0.6,
        `${dev} Sunday (fixed parts): every chart (${s.marks.length} of ${s.cards}) shows "${pop[0] && pop[0].text}" 16 minutes past the 5 PM label, the last column, clear of the hour labels and inside the chart; no line, no sunrise mark`);
      check(s.line === '', `${dev} Sunday (fixed parts): no extra sun line over the charts ("${s.line}")`);
      check(s.fit.mark, `${dev} Sunday (fixed parts): the table's sunset mark fits on screen, nothing clipped (${s.fit.info})`);
      if (dev === 'phone') { await p.setViewportSize({ width: 360, height: 740 }); await p.waitForTimeout(500);
        const f3 = await p.evaluate(() => (() => { const vw = document.documentElement.clientWidth, el = document.querySelector('#hourlyDaylight [data-sun-marks]'), mk = document.querySelector('#evGrid .hg-mark'), box = mk && mk.closest('.hg-scroll, [class*=scroll], .tablewrap') ;
            const r = (e) => e ? e.getBoundingClientRect() : null, th = mk && mk.closest('th'), lr = r(el), mr = r(mk), tr = r(th), br = r(box), segs = el ? [...el.querySelectorAll('*')].map((e) => r(e).right) : [];
            return { line: !!el && Math.max(lr.right, ...segs) <= vw + 1, mark: !!mk && mr.right <= tr.right + 1 && mr.right <= vw + 1 && (!br || mr.right <= br.right + 1) && mk.scrollWidth <= mk.clientWidth + 1, info: JSON.stringify({ vw, line: lr && Math.round(Math.max(lr.right, ...segs)), mark: mr && Math.round(mr.right), th: tr && Math.round(tr.right), box: br && Math.round(br.right), sw: mk && [mk.scrollWidth, mk.clientWidth] }) }; })());
        check(f3.mark, `phone 360px Sunday (fixed parts): the table's sunset mark still fits, nothing clipped (${f3.info})`); }
      check(s.table.length === 1 && s.table[0].ms === at('17', '00') && s.table[0].hour === '5 PM' && s.table[0].text === '☀↓ Sunset 5:16 PM', `${dev} Sunday (fixed parts): the data table marks the 5 PM column (${JSON.stringify(s.table)})`);
      await p.screenshot({ path: path.join(out, `daylight-sunday-fixed-${dev}-hourly.png`) });
      check(!errors.length, `${dev} Sunday (fixed parts): no script errors ${errors.join('; ')}`); await ctx.close();
    }
    /* 1e. a page edge (phone, six hours a page): the sunset 16 minutes past the last label of one page is marked on that
       page, and not on the next page (it is before that page's first label) */
    { const { ctx, p, errors } = await open(browser, PHONE, EDGE, { fixture: true, clock: '2026-12-12T15:00:00Z' });
      await p.goto(personal(`${base}/event-beta.html?ev=${EDGE.id}#hourly`)); await p.waitForFunction(() => document.body.dataset.loaded && document.querySelector('#evCharts .evc-card') && !document.getElementById('shareImage').disabled, null, { timeout: 30000 }); await p.waitForTimeout(800);
      const at = (h, m) => Date.parse(`2026-12-13T${h}:${m}:00-05:00`);
      await p.waitForTimeout(300); // the charts are on the page
      while (await p.locator('#evCharts [data-move="-1"]').isEnabled()) { await p.locator('#evCharts [data-move="-1"]').click(); await p.waitForTimeout(150); }
      const page = () => p.evaluate(() => { const card = document.querySelector('#evCharts [data-variable=pop]'), hours = [...card.querySelectorAll('[data-hour]')].map((g) => +g.dataset.hour);
        const cols = Object.fromEntries([...card.querySelectorAll('[data-hour]')].map((g) => { const r = g.querySelector('rect'); return [g.dataset.hour, [+r.getAttribute('x'), +r.getAttribute('x') + +r.getAttribute('width')]]; }));
        return { hours, cols, marks: window.__sun(), cards: document.querySelectorAll('#evCharts [data-variable]').length }; });
      const a = await page(); await p.locator('#evCharts [data-move="1"]').click(); await p.waitForTimeout(300); const b = await page();
      const c5 = a.cols[at('17', '00')], m5 = a.marks.find((m) => m.card === 'pop');
      check(a.hours.length === 6 && a.hours[0] === at('12', '00') && a.hours[5] === at('17', '00') && b.hours[0] === at('18', '00') && b.hours[5] === at('23', '00'),
        `page edge (phone): two pages of six hours, noon–5 PM then 6–11 PM (${a.hours.length} + ${b.hours.length})`);
      check(a.marks.length === a.cards && a.marks.every((m) => m.at === at('17', '16')) && a.marks.every((m) => m.lines === 0 && m.onScale && m.clear && m.inside && m.below) && m5 && c5 && Math.abs(m5.x - ((c5[0] + c5[1]) / 2 + (16 / 60) * (c5[1] - c5[0]))) < 0.6,
        `page edge (phone): the 5:16 PM sunset mark ("${m5 && m5.text}") is on the first page, 16 minutes past its last label (5 PM), on every chart (${a.marks.length} of ${a.cards}), clear and inside`);
      check(b.marks.length === 0, `page edge (phone): the next page (6–11 PM) has no sunset mark: 5:16 PM is before its first label (${b.marks.length} marks)`);
      check(!errors.length, `page edge (phone): no script errors ${errors.join('; ')}`); await ctx.close();
    }
    { const xd = expect(DUSK), DLline = DL.lineText(xd), { ctx, p, errors } = await open(browser, DESK, DUSK, { fixture: true });
      await p.goto(personal(`${base}/event-beta.html?ev=${DUSK.id}`)); await p.waitForFunction(() => document.body.dataset.loaded && !document.getElementById('shareImage').disabled, null, { timeout: 20000 }); await p.waitForTimeout(500);
      const f = await row(p);
      check(f.shown && /^Sunset during (setup|gates|the event)/.test(xd.note) && f.note === '' && f.set.join() === xd.hm(xd.days[0].set), `crosses sunset: "${f.text}" · "${f.note}" (ready briefing)`);
      await p.locator('#secTimeline').screenshot({ path: path.join(out, 'daylight-dusk-desktop.png') });
      const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 20000 }), p.click('#shareMenu > summary').then(() => p.click('#shareImage'))]);
      const png = path.join(out, 'daylight-dusk-tv.png'); await dl.saveAs(png);
      const tv = await p.evaluate(() => { const c = window.EventTvExport.draw(document.createElement('canvas'), window.__lastHourly); return { at: c.daylight, line: window.__lastHourly.daylightLine, note: window.__lastHourly.daylight }; });
      check(tv.line === DLline && tv.note === xd.note && tv.at === 'line+note', `TV PNG (crosses sunset): "${tv.line}" with the note "${tv.note}" under the event details (${tv.at})`);
      await p.emulateMedia({ media: 'print' }); await p.setViewportSize({ width: Math.round(7.4 * 96), height: 1056 }); await p.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
      const pdfPath = path.join(out, 'daylight-dusk-briefing.pdf'); await p.pdf({ path: pdfPath, preferCSSPageSize: true, printBackground: true });
      const pages = +execFileSync('pdfinfo', [pdfPath], { encoding: 'utf8' }).match(/Pages:\s+(\d+)/)[1], p1 = execFileSync('pdftotext', ['-layout', '-f', '1', '-l', '1', pdfPath, '-'], { encoding: 'utf8' }), p2 = execFileSync('pdftotext', ['-layout', '-f', '2', '-l', '2', pdfPath, '-'], { encoding: 'utf8' });
      const line = (p1.split('\n').find((l) => /Daylight/.test(l)) || '').trim();
      check(pages === 2 && /Daylight/.test(p1) && p1.includes(`Sunset ${xd.hm(xd.days[0].set)}`) && p1.includes(xd.note.replace(/\.$/, '')) && !/Daylight/.test(p2), `PDF: still two pages; page 1 has "${line}"`);
      check(!errors.length, `crosses sunset: no script errors ${errors.join('; ')}`); await ctx.close(); }
    /* 3. overnight and 4. a daylight-saving change date (both pending: no forecast reaches them) */
    for (const [what, e] of [['overnight', NIGHT], ['spring-forward date', DST]]) {
      const x = expect(e), { ctx, p, errors } = await open(browser, PHONE, e); await p.goto(personal(`${base}/event-beta.html?ev=${e.id}`)); await p.waitForFunction(() => document.querySelector('#daylight .ev-daylight'), null, { timeout: 15000 });
      const f = await row(p);
      check(f.shown && JSON.stringify(f.rise) === JSON.stringify(x.shown.map((d) => x.hm(d.rise))) && JSON.stringify(f.set) === JSON.stringify(x.shown.map((d) => x.hm(d.set))) && f.dates.length === x.shown.length && f.note === '' && f.fits,
        `${what}: "${f.text}"${f.note ? ` · "${f.note}"` : ''}`);
      if (what === 'overnight') check(f.dates.join() === 'Thu, Dec 31,Fri, Jan 1' && /after sunset/.test(x.note) && /sunrise during teardown/.test(x.note), 'overnight: both dates labelled; sunset before the start and sunrise during teardown in one note');
      else check(/times EDT/.test(f.text) && f.rise.join() === '7:51 AM', 'spring-forward date (Mar 14, 2027): EDT, sunrise 7:51 AM');
      await p.locator('#secTimeline').screenshot({ path: path.join(out, `daylight-${what.split(' ')[0]}-phone.png`) });
      check(!errors.length, `${what}: no script errors ${errors.join('; ')}`); await ctx.close();
    }
  } finally { await browser.close(); server.close(); }
  console.log(failed ? `${failed} check(s) failed` : 'all daylight checks passed'); process.exit(failed ? 1 : 0);
})();
