#!/usr/bin/env node
/* Offline check of the owner's Event Manager feedback on the hourly view (the Wed, Dec 16, 1–8 PM EST screenshot): every
   hour label on one baseline with sunset moved to the date bar, the charts' sunset marker kept clear of the hour labels,
   Share links to the hourly table and to the charts, a 1920 x 1080 TV image of the charts or of the table, and no
   negative rain amount ("-0.00"). The charts image has all four panels drawn and no sunrise / sunset line in
   them (the header gives the times); with no forecast (the service failed, or the
   event is beyond the guidance) the page says so and no image is saved. "Clipped" covers both a value wider than its
   column and any header text shortened with "…". Synthetic weather (tests/fixtures/event-tv-data.js); real page.
   Usage: node tools/event-tv-check.js [screenshot-dir] */
'use strict';
const { personal } = require('../tests/fixtures/em-profile.js');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '..'), out = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'event-tv')); fs.mkdirSync(out, { recursive: true });
const FIX = fs.readFileSync(path.join(root, 'tests/fixtures/event-tv-data.js'), 'utf8');
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const file = path.resolve(root, rel || 'event-beta.html');
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  const type = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type }); fs.createReadStream(file).pipe(res); });
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const CLOCK = '2026-12-15T15:00:00Z', D = '2026-12-16', venue = { name: 'TQL Stadium, Cincinnati, OH', lat: 39.1113, lon: -84.5222 };
const E = (t, extra = '') => '?e=' + encodeURIComponent(JSON.stringify({ n: 'FC Cincinnati evening match', v: venue, z: 'America/New_York', g: 25, t })) + extra;
const MATCH = E({ start: `${D}T13:00`, end: `${D}T21:00` }, '&neg=1'), DAY24 = E({ start: `${D}T12:00`, end: '2026-12-17T12:00' }, '&neg=1');
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, DESK = { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 };
const pngSize = (f) => { const b = fs.readFileSync(f); return b.slice(1, 4).toString() === 'PNG' ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null; };

async function open(browser, device, q, { theme = 'dark', ready = () => document.body.dataset.loaded && !document.getElementById('shareImage').disabled } = {}) {
  const ctx = await browser.newContext({ ...device, timezoneId: 'America/New_York', permissions: ['clipboard-read', 'clipboard-write'], acceptDownloads: true }), errors = [];
  const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message)); await p.clock.install({ time: new Date(CLOCK) });
  await p.addInitScript((t) => { localStorage.setItem('ops_theme', JSON.stringify(t)); localStorage.setItem('beta_analytics_optout', '1'); }, theme);
  await ctx.route('**/*', (r) => { const u = new URL(r.request().url()); if (u.hostname !== '127.0.0.1') return r.fulfill({ status: 200, body: '' });
    if (u.pathname === '/assets/beta-event.js') return r.fulfill({ contentType: 'application/javascript', body: FIX + '\n' + fs.readFileSync(path.join(root, 'assets/beta-event.js'), 'utf8') }); return r.continue(); });
  await p.goto(personal(`${base}/event-beta.html${q}`)); await p.waitForFunction(ready, null, { timeout: 30000 }); await p.waitForTimeout(700);
  return { ctx, p, errors };
}
let base;
(async () => {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok)); base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  try {
    for (const [dev, device] of [['desktop', DESK], ['phone', PHONE]]) {
      const { ctx, p, errors } = await open(browser, device, MATCH);
      /* 1. the table header: every hour label on one baseline; sunset in the date bar, not in an hour cell */
      const pages = []; for (let k = 0; k < 4; k++) {
        pages.push(await p.evaluate(() => { const ths = [...document.querySelectorAll('#evGrid .hg-hours th[data-ms]:not([hidden])')];
          return { hours: ths.map((th) => th.querySelector('.hg-hb').textContent.trim()), tops: ths.map((th) => Math.round(th.querySelector('.hg-hb').getBoundingClientRect().top * 2) / 2),
            heights: ths.map((th) => Math.round(th.querySelector('.hg-hb').getBoundingClientRect().height)),
            marks: ths.filter((th) => th.querySelector('.hg-mark')).map((th) => { const m = th.querySelector('.hg-mark'), r = m.getBoundingClientRect(), hb = th.querySelector('.hg-hb').getBoundingClientRect();
              const rg = document.createRange(); rg.selectNodeContents(th.querySelector('.hg-hb').firstChild); const tr = rg.getBoundingClientRect();
              const cx = (r.left + r.right) / 2, tr0 = th.getBoundingClientRect(), nx = th.nextElementSibling && th.nextElementSibling.getBoundingClientRect();
              return { hour: th.querySelector('.hg-hb').textContent.trim(), h: r.height, frac: nx ? (cx - (tr0.left + tr0.right) / 2) / ((nx.left + nx.right) / 2 - (tr0.left + tr0.right) / 2) : (cx - (tr0.left + tr0.right) / 2) / tr0.width, fits: r.left >= tr0.left - 0.5 && r.right <= tr0.right + 0.5, crosses: r.bottom > tr.top, sr: m.textContent, onlySr: [...m.childNodes].every((n) => n.nodeType === 1 && n.classList.contains('sr-only')) }; }),
            day: [...document.querySelectorAll('#evGrid .hg-day:not([hidden])')].map((d) => d.textContent.trim()), next: !document.querySelector('#evGrid [data-hg-next]').disabled }; }));
        if (!pages[k].next) break; await p.click('#evGrid [data-hg-next]'); await p.waitForTimeout(150);
      }
      if (pages.length > 1) { await p.click('#evGrid [data-hg-prev]'); await p.waitForTimeout(100); }
      const all = [...new Set(pages.flatMap((x) => x.hours))], oneLine = pages.every((x) => new Set(x.tops).size === 1 && new Set(x.heights).size === 1), m5 = pages.flatMap((x) => x.marks);
      check(all.join(',').replace(' EST', '') === '1 PM,2 PM,3 PM,4 PM,5 PM,6 PM,7 PM,8 PM' && oneLine, `${dev}: every hour label sits on one baseline on every page of the table (${pages.map((x) => x.tops.join('/')).join(' | ')})`);
      check(m5.length >= 1 && m5.every((m) => m.hour === '5 PM') && m5[0].hour === '5 PM' && m5[0].h <= 6 && !m5[0].crosses && m5[0].onlySr && /Sunset 5:17 PM/.test(m5[0].sr), `${dev}: the 5 PM cell has only a short tick at 5:17 (screen-reader text "${m5[0] && m5[0].sr}"), not a second line of text`);
      /* Brad (#84 8256476765): the tick goes by its real time between the hour labels' centres: 5:17 is 17/60 of the way
         from the 5 PM label to the 6 PM label, so right of the 5 PM label, not just before it */
      check(m5.length >= 1 && m5.every((m) => Math.abs(m.frac - 17 / 60) < 0.03 && m.fits), `${dev}: the 5:17 PM sunset tick sits 17/60 of the way from the 5 PM label to the 6 PM label, inside its cell (${m5.map((m) => `${m.hour} ${m.frac.toFixed(3)}${m.fits ? '' : ' clipped'}`).join(', ')})`);
      check(pages.some((x) => x.day.some((d) => /^Wed, Dec 16 · ☀↓ Sunset 5:17 PM$/.test(d))), `${dev}: the date bar reads "${pages[0].day.join(' / ')}"`);
      await p.locator('#evGrid').scrollIntoViewIfNeeded(); await p.locator('#evGrid').screenshot({ path: path.join(out, `tv-table-${dev}.png`) });
      /* 2. rain amount: the 8 PM hour (one source -0.001 in) reads "0"; no minus sign in any amount on the page */
      const amounts = await p.evaluate(() => { const cells = []; document.querySelectorAll('#evGrid tr[data-row=qpf] td').forEach((td) => cells.push(td.textContent.trim()));
        return { cells, page: /(^|[^\w])-0\.0|−0\.0/.test(document.body.innerText) }; });
      check(amounts.cells.length === 8 && amounts.cells[7] === '0' && amounts.cells.every((t) => !/-|−/.test(t)) && !amounts.page, `${dev}: rain amounts ${amounts.cells.join(' ')}; 8 PM reads "0" and nothing on the page says "-0.00"`);
      /* 3. charts: no sunset line through the plot (owner direction, #76); a small "☀↓ 5:17" under the hour labels, labelled for
         hover and screen readers; nothing over the hour labels */
      /* the four charts are on the main page (after "By part of the event", before "Hour by hour"), not under "More details" */
      const onPage = await p.evaluate(() => { const s = document.getElementById('evChartsSec'), y = (id) => document.getElementById(id).getBoundingClientRect().top;
        return { shown: !s.hidden && s.getBoundingClientRect().height > 0 && !s.closest('details'), order: y('secTimeline') < y('evChartsSec') && y('evChartsSec') < y('secHourly'), cards: document.querySelectorAll('#evCharts .evc-card').length, details: document.getElementById('secDetails').open, summary: document.querySelector('#secDetails > summary b').textContent }; });
      check(onPage.shown && onPage.order && onPage.cards === 4 && !onPage.details && onPage.summary === 'More details', `${dev}: the four hourly charts are on the page between "By part of the event" and "Hour by hour", with "${onPage.summary}" closed ${JSON.stringify(onPage)}`);
      const ch = await p.evaluate(() => [...document.querySelectorAll('#evCharts .evc-sun')].map((g) => { const t = g.querySelector('text'), tb = t.getBoundingClientRect(), svg = g.closest('svg'), card = g.closest('[data-variable]'), lines = g.querySelectorAll('line').length;
        const axis = [...svg.querySelectorAll('text')].filter((x) => !g.contains(x) && /^\d{1,2} (AM|PM)|^Noon/.test(x.textContent.trim())).map((x) => x.getBoundingClientRect());
        const hit = axis.some((a) => !(tb.right < a.left || tb.left > a.right || tb.bottom < a.top || tb.top > a.bottom));
        return { card: card && card.dataset.variable, glyph: [...g.querySelectorAll('text')].map((x) => x.textContent).join(' '), label: g.dataset.label, title: (g.querySelector('title') || {}).textContent, hit, w: tb.width, lines }; }));
      check(ch.length >= 3 && ch.every((m) => m.glyph === '☀↓ 5:17' && m.lines === 0 && /☀↓ Sunset 5:17 PM/.test(m.label) && m.title === m.label && !m.hit && m.w < 70), `${dev}: each chart marks sunset with a small "☀↓ 5:17" under the hour labels and no line (${ch.length} charts; full label on hover: "${ch[0] && ch[0].label}"); none overlaps an hour label`);
      const line = await p.evaluate(() => ((document.querySelector('#hourlyDaylight [data-sun-marks]') || {}).textContent || '').replace(/\s+/g, ' ').trim());
      check(line === '', `${dev}: no extra sun line over the charts ("${line}"); each chart marks it (Brad 8009494317)`);
      const card = p.locator('#evCharts [data-variable=pop]'); await card.scrollIntoViewIfNeeded(); await card.screenshot({ path: path.join(out, `tv-chart-${dev}.png`) });
      /* 4. the Share menu: event, table and charts links, and the image (charts or table) */
      await p.evaluate(() => scrollTo(0, 0)); await p.click('#shareMenu > summary'); await p.waitForTimeout(200);
      const menu = await p.evaluate(() => { const pop = document.querySelector('.ev-sharepop'), r = pop.getBoundingClientRect(); return { buttons: [...pop.querySelectorAll('button')].map((b) => b.textContent.trim()), layouts: [...document.querySelectorAll('#shareLayout option')].map((o) => o.textContent), fits: r.left >= 0 && r.right <= innerWidth + 1, text: pop.innerText.replace(/\s+/g, ' ') }; });
      check(JSON.stringify(menu.buttons) === JSON.stringify(['Copy event link', 'Copy hourly display link', 'Copy charts link', 'Export image (PNG)']) && menu.layouts.join('|') === 'Four charts|Hourly table' && menu.fits && /1920 × 1080 landscape/.test(menu.text),
        `${dev}: Share menu: ${menu.buttons.join(' · ')}; image of ${menu.layouts.join(' or ')}; fits the screen`);
      await p.screenshot({ path: path.join(out, `tv-sharemenu-${dev}.png`) });
      await p.click('#shareHourly'); const hourlyUrl = await p.evaluate(() => navigator.clipboard.readText());
      await p.click('#shareCharts'); const chartsUrl = await p.evaluate(() => navigator.clipboard.readText()), msg = await p.locator('#shareMsg').innerText();
      const fv = (u) => new URLSearchParams(new URL(u).hash.slice(1)).get('v');
      check(fv(hourlyUrl) === 'hourly' && fv(chartsUrl) === 'charts' && !/[?&]e=/.test(hourlyUrl) && /Charts link copied/.test(msg), `${dev}: links copied: …${hourlyUrl.slice(-8)} and …${chartsUrl.slice(-8)} ("${msg.slice(0, 40)}…")`);
      /* the PNGs: 1920 x 1080, both layouts, nothing clipped, large type */
      const png = {}; let downloads = 0; p.on('download', () => downloads++);
      for (const layout of ['charts', 'table']) {
        await p.selectOption('#shareLayout', layout);
        const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('#shareImage')]); const f = path.join(out, `tv-${layout}-${dev}.png`); await dl.saveAs(f);
        const c = await p.evaluate(() => { const cv = window.EventTvExport.draw(document.createElement('canvas'), window.__lastHourly); return { w: cv.width, h: cv.height, layout: cv.layout, clipped: cv.clipped.concat(cv.truncated), minFont: cv.minFontPx, tablePx: cv.tablePx || null, sun: cv.sunLines, rows: cv.tableRows || null, panels: cv.panels }; });
        /* the saved file itself: each of the four panels has drawn content (not one flat colour) */
        const ink = layout !== 'charts' ? [] : await p.evaluate(async ([b64, rects]) => { const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
          const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height; const g = cv.getContext('2d'); g.drawImage(img, 0, 0);
          return rects.map((r) => { const d = g.getImageData(Math.round(r.x), Math.round(r.y), Math.round(r.w), Math.round(r.h)).data, bg = [d[0], d[1], d[2]], cols = new Set(); let n = 0;
            for (let i = 0; i < d.length; i += 4) { if (Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) > 60) n++; cols.add((d[i] >> 5) * 64 + (d[i + 1] >> 5) * 8 + (d[i + 2] >> 5)); }
            return { k: r.k, ink: Math.round(1000 * n / (d.length / 4)) / 10, colours: cols.size }; }); }, [fs.readFileSync(f).toString('base64'), c.panels]);
        /* no daylight line in the four chart panels: drawn with and without the day's sunrise / sunset, every panel is
           pixel-identical; the header still gives the times (captured from the text the export draws) */
        const noLine = layout !== 'charts' ? null : await p.evaluate(() => { const d = window.__lastHourly, drawn = [], orig = CanvasRenderingContext2D.prototype.fillText;
          CanvasRenderingContext2D.prototype.fillText = function (t, ...a) { drawn.push(String(t)); return orig.call(this, t, ...a); };
          let a, b; try { a = window.EventTvExport.draw(document.createElement('canvas'), d); } finally { CanvasRenderingContext2D.prototype.fillText = orig; }
          b = window.EventTvExport.draw(document.createElement('canvas'), Object.assign({}, d, { sun: [] }));
          const ga = a.getContext('2d'), gb = b.getContext('2d');
          const diff = a.panels.map((r) => { const x = Math.round(r.x), y = Math.round(r.y), w = Math.round(r.w), h = Math.round(r.h), pa = ga.getImageData(x, y, w, h).data, pb = gb.getImageData(x, y, w, h).data; let n = 0;
            for (let i = 0; i < pa.length; i += 4) if (pa[i] !== pb[i] || pa[i + 1] !== pb[i + 1] || pa[i + 2] !== pb[i + 2]) n++; return { k: r.k, n }; });
          return { sun: (d.sun || []).length, diff, header: drawn.filter((t) => /Sunrise|Sunset/.test(t)) }; });
        /* missing hours: with every lightning hour missing (an event past the lightning guidance), the panel draws one
           "No data" per run of missing hours, never one per bar that runs together; labels never overlap */
        const noData = layout !== 'charts' ? null : await p.evaluate(() => { const d = window.__lastHourly, at = [], orig = CanvasRenderingContext2D.prototype.fillText;
          const V = Object.assign({}, d.view, { rows: d.view.rows.map((r) => r.key !== 'lightning' ? r : Object.assign({}, r, { cells: r.cells.map(() => ({ state: 'missing', text: '' })) })) });
          CanvasRenderingContext2D.prototype.fillText = function (t, x, y, ...a) { if (String(t) === 'No data') { const w = this.measureText(t).width, l = this.textAlign === 'center' ? x - w / 2 : this.textAlign === 'right' ? x - w : x; at.push([Math.round(l), Math.round(l + w), Math.round(y)]); } return orig.call(this, t, x, y, ...a); };
          try { window.EventTvExport.draw(document.createElement('canvas'), Object.assign({}, d, { view: V })); } finally { CanvasRenderingContext2D.prototype.fillText = orig; }
          const lt = at.filter((r) => r[0] > 960 && r[2] > 800); // the lightning panel's bar labels (bottom right), not its key
          const overlap = at.some((r, i) => at.some((q, j) => j !== i && q[2] === r[2] && q[0] < r[1] && r[0] < q[1]));
          return { hours: V.span.length, lightning: lt.length, overlap }; });
        png[layout] = { size: pngSize(f), name: dl.suggestedFilename(), msg: await p.textContent('#shareMsg'), ink, noLine, noData, ...c };
      }
      check(png.charts.size.join('x') === '1920x1080' && png.charts.layout === 'charts' && png.charts.clipped.length === 0 && png.charts.minFont >= 20 && png.charts.sun === 0, `${dev}: charts PNG ${png.charts.size.join(' × ')} (${png.charts.name}); smallest text ${png.charts.minFont} px; no daylight line in the panels`);
      const nd = png.charts.noData;
      check(nd.lightning === 1 && !nd.overlap, `${dev}: every lightning hour missing (${nd.hours} hours): one "No data" label across the run (${nd.lightning} drawn), none overlapping`);
      const nl = png.charts.noLine;
      check(nl.sun >= 1 && nl.diff.every((x) => x.n === 0) && nl.header.some((t) => /Sunrise 7:51 AM/.test(t) && /Sunset 5:17 PM/.test(t)),
        `${dev}: the four chart panels draw no sunrise / sunset line (panels identical with and without the day's ${nl.sun} sunset: ${nl.diff.map((x) => `${x.k} ${x.n} px differ`).join(', ')}); the header still reads "${nl.header[0] || '—'}"`);
      const four = png.charts.ink.map((x) => x.k).join(',') === 'pop,temp,wind,lightning' && png.charts.ink.every((x) => x.ink >= 2 && x.colours >= 4)
        && png.charts.panels.every((r) => r.x >= 0 && r.y >= 0 && r.x + r.w <= 1920 && r.y + r.h <= 1080);
      check(four && downloads === 2 && /1920 × 1080, four charts/.test(png.charts.msg), `${dev}: one file per click (${downloads} for 2 clicks); the charts PNG has all four panels drawn (${png.charts.ink.map((x) => `${x.k} ${x.ink}% ink, ${x.colours} colours`).join('; ')}); "${png.charts.msg.slice(0, 70)}…"`);
      check(png.table.size.join('x') === '1920x1080' && png.table.layout === 'table' && png.table.clipped.length === 0 && png.table.tablePx >= 30 && png.table.minFont >= 20 && png.table.sun === 0 && /-table-/.test(png.table.name)
        && JSON.stringify(png.table.rows) === JSON.stringify(['phase', 'hz-rain', 'hz-cold', 'lightning', 'temp', 'feel', 'pop', 'qpf', 'wind', 'gust']), `${dev}: table PNG ${png.table.size.join(' × ')} (${png.table.name}); values at ${png.table.tablePx} px; no clipped text; no daylight line; rows ${png.table.rows.join(', ')}`);
      /* the in-page way in: under the table and over the charts, one link each that opens the same Share menu */
      await p.keyboard.press('Escape'); await p.evaluate(() => { document.getElementById('shareMenu').open = false; });
      const ways = await p.evaluate(() => [...document.querySelectorAll('[data-open-share]')].map((b) => ({ k: b.dataset.openShare, t: b.textContent, in: b.closest('#secHourly') ? 'hourly' : b.closest('#evChartsSec') ? 'charts' : '?' })));
      await p.click('#secHourly [data-open-share]'); await p.waitForTimeout(200);
      const opened = await p.evaluate(() => ({ open: document.getElementById('shareMenu').open, layout: document.getElementById('shareLayout').value, focus: document.activeElement && document.activeElement.id }));
      check(ways.length === 2 && ways.filter((w) => w.in === 'hourly' && w.k === 'table').length === 1 && ways.filter((w) => w.in === 'charts' && w.k === 'charts').length === 1 && opened.open && opened.layout === 'table' && opened.focus === 'shareHourly', `${dev}: "${(ways.find((w) => w.in === 'hourly') || {}).t}" (under the table) opens the Share menu with the table image picked; one more over the charts`);
      check(!errors.length, `${dev}: no script errors ${errors.join('; ')}`); await ctx.close();
      /* 5. the copied links, opened in a clean browser, reproduce the view */
      for (const [kind, url] of [['hourly', hourlyUrl], ['charts', chartsUrl]]) {
        const q = url.slice(url.indexOf('?')), o = await open(browser, device, q); await o.p.waitForTimeout(1500);
        const v = await o.p.evaluate((kind) => { const el = document.getElementById(kind === 'charts' ? 'evChartsSec' : 'secHourly'), r = el.getBoundingClientRect();
          return { top: Math.round(r.top), vh: innerHeight, details: document.getElementById('secDetails').open, shown: !el.hidden && !el.closest('details'), name: document.getElementById('evName').textContent, hours: [...document.querySelectorAll('#evGrid .hg-hours th[data-ms]')].length, charts: document.querySelectorAll('#evCharts [data-variable]').length }; }, kind);
        check(v.top >= -2 && v.top < v.vh * 0.5 && v.name === 'FC Cincinnati evening match' && v.hours === 8 && (kind === 'charts' ? v.shown && !v.details && v.charts === 4 : true), `${dev}: the ${kind} link opens the same event (${v.hours} hours) at the ${kind === 'charts' ? 'four charts (on the page, More details left closed)' : 'hourly table'} (top ${v.top} px)`);
        check(!o.errors.length, `${dev} ${kind} link: no script errors ${o.errors.join('; ')}`); await o.ctx.close();
      }
    }
    /* 6. a 24-hour event: 24 table columns still fit 1920 px with nothing clipped */
    { const { ctx, p, errors } = await open(browser, DESK, DAY24, { theme: 'light' });
      await p.evaluate(() => { document.getElementById('shareLayout').value = 'table'; });
      await p.click('#shareMenu > summary'); const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('#shareImage')]); const f = path.join(out, 'tv-table-24h-light.png'); await dl.saveAs(f);
      const c = await p.evaluate(() => { const cv = window.EventTvExport.draw(document.createElement('canvas'), window.__lastHourly); return { clipped: cv.clipped.concat(cv.truncated), tablePx: cv.tablePx, minFont: cv.minFontPx, bands: cv.tableBands, cols: window.__lastHourly.view.span.length }; });
      check(pngSize(f).join('x') === '1920x1080' && c.cols === 24 && c.bands === 2 && c.clipped.length === 0 && c.tablePx >= 20 && c.minFont >= 20, `24-hour event: table PNG 1920 × 1080 with ${c.cols} hours in ${c.bands} bands of 12 at ${c.tablePx} px, nothing clipped (light theme)`);
      check(!errors.length, `24-hour: no script errors ${errors.join('; ')}`); await ctx.close(); }
    /* 7. no forecast: the page says so, no charts or table are left on screen, the image stays off with the reason, and
       even a forced click saves nothing. Desktop opens the event link; phone opens the charts link (#charts) */
    for (const [dev, device, hash] of [['desktop', DESK, ''], ['phone', PHONE, '#charts']]) {
      const { ctx, p, errors } = await open(browser, device, MATCH.replace('&neg=1', '') + '&fail=1' + hash, { ready: () => /could not be loaded/.test(document.getElementById('decision').textContent) });
      let downloads = 0; p.on('download', () => downloads++); await p.waitForTimeout(500);
      await p.evaluate(() => scrollTo(0, 0)); await p.click('#shareMenu > summary'); await p.waitForTimeout(200);
      const s = await p.evaluate(() => { const b = document.getElementById('shareImage'); return { decision: document.getElementById('decision').textContent, keys: document.getElementById('keys').innerText.trim(), heard: (() => { const k = document.getElementById('keys').cloneNode(true); k.querySelectorAll('[aria-hidden="true"]').forEach((e) => e.remove()); return k.textContent.replace(/\s+/g, ' ').trim(); })(), disabled: b.disabled, title: b.title,
        charts: document.querySelectorAll('#evCharts [data-variable], #evCharts svg').length, grid: !!document.querySelector('#evGrid table'), links: ['shareEvent', 'shareHourly', 'shareCharts'].filter((id) => !document.getElementById(id).disabled).length }; });
      check(s.decision === 'Weather guidance could not be loaded.' && /Try ↻ after/.test(s.keys) && !s.charts && !s.grid, `${dev} no forecast${hash ? ' (charts link)' : ''}: "${s.decision}" · "${s.keys}"; no charts or table on the page`);
      check(!/↻/.test(s.heard) && /Try after/.test(s.heard), `${dev} no forecast: screen readers hear the retry hint without the ↻ glyph ("${s.heard}")`);
      check(s.disabled && s.title === 'Available once the hourly forecast covers this event', `${dev} no forecast: Export image is off ("${s.title}"); the ${s.links} links stay (they load weather when opened)`);
      await p.screenshot({ path: path.join(out, `tv-noforecast-${dev}.png`) });
      await p.evaluate(() => { document.getElementById('shareImage').disabled = false; }); await p.click('#shareImage'); await p.waitForTimeout(1500);
      const msg = await p.textContent('#shareMsg');
      check(downloads === 0 && msg === 'The image is available once the hourly forecast covers this event.', `${dev} no forecast: a forced click saves nothing (${downloads} files) and says "${msg}"`);
      check(!errors.length, `${dev} no forecast: no script errors ${errors.join('; ')}`); await ctx.close();
    }
    /* 8. an event beyond the guidance (Dec 29, two weeks out): "pending" with when hourly guidance should reach it, no
       charts or table, the image off; a forced click saves nothing */
    { const { ctx, p, errors } = await open(browser, DESK, E({ start: '2026-12-29T13:00', end: '2026-12-29T21:00' }) + '#charts', { ready: () => /pending/.test(document.getElementById('decision').textContent) && document.body.dataset.loaded !== '' });
      let downloads = 0; p.on('download', () => downloads++); await p.waitForTimeout(1500);
      const s = await p.evaluate(() => { const b = document.getElementById('shareImage'); return { decision: document.getElementById('decision').textContent, page: document.body.innerText, disabled: b.disabled, title: b.title, charts: document.querySelectorAll('#evCharts svg').length, grid: !!document.querySelector('#evGrid table') }; });
      const when = (s.page.match(/Hourly guidance should reach the event around [^.]+/) || [''])[0];
      check(s.decision === 'Weather briefing pending' && /past the 10-day outlook/.test(s.page) && when && !s.charts && !s.grid && s.disabled && s.title === 'Available once the hourly forecast covers this event',
        `two weeks out: "${s.decision}", "${when}"; no charts or table; Export image off ("${s.title}")`);
      await p.screenshot({ path: path.join(out, 'tv-far-desktop.png') });
      await p.evaluate(() => { document.getElementById('shareImage').disabled = false; }); await p.click('#shareMenu > summary'); await p.click('#shareImage'); await p.waitForTimeout(1500);
      const msg = await p.textContent('#shareMsg');
      check(downloads === 0 && msg === 'The image is available once the hourly forecast covers this event.', `two weeks out: a forced click saves nothing (${downloads} files) and says "${msg}"`);
      check(!errors.length, `two weeks out: no script errors ${errors.join('; ')}`); await ctx.close(); }
  } finally { await browser.close(); server.close(); }
  console.log(failed ? `${failed} TV export check(s) failed` : 'all TV export checks passed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
