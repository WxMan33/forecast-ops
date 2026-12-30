#!/usr/bin/env node
/* Offline check of the owner's Wedding Food Tasting printout (Wed, Dec 16, event 5:30–6:30 PM, setup from 1:30 PM,
   teardown to 8:30 PM; cold the whole time, colder toward teardown, no rain). Page 1 must say it the way a planner reads
   it: the headline covers the whole span and names the worst part; one span, clipped to the schedule, with half hours,
   used in the lead and in "What to plan for"; "Watch for" names the trend (or is left out); no peak hour when rain is
   under 5%. Page 2: every value inside its own row, and pdftotext reads the table row by row.
   Synthetic weather (tests/fixtures/event-tv-data.js, ?case=tasting); real page; needs pdftotext (poppler-utils).
   Usage: node tools/event-tasting-check.js [output-dir] */
'use strict';
const { personal } = require('../tests/fixtures/em-profile.js');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { execFileSync } = require('node:child_process'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '..'), out = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'event-tasting')); fs.mkdirSync(out, { recursive: true });
const FIX = fs.readFileSync(path.join(root, 'tests/fixtures/event-tv-data.js'), 'utf8');
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const file = path.resolve(root, rel || 'event-beta.html');
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  const type = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type }); fs.createReadStream(file).pipe(res); });
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const D = '2026-12-16', ev = { n: 'Wedding Food Tasting', v: { name: 'The Monastery Event Center, Cincinnati, OH', lat: 39.1092, lon: -84.4977 }, z: 'America/New_York', g: 25,
  t: { setup: `${D}T13:30`, start: `${D}T17:30`, end: `${D}T18:30`, teardown: `${D}T20:30` } };
const Q = '?e=' + encodeURIComponent(JSON.stringify(ev)) + '&case=tasting';
const flat = (s) => s.replace(/\s+/g, ' ').trim();

(async () => {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok)); const base = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'America/New_York' }), p = await ctx.newPage(), errors = [];
    p.on('pageerror', (e) => errors.push(e.message)); await p.clock.install({ time: new Date('2026-12-15T18:29:00Z') });
    await p.addInitScript(() => { localStorage.setItem('ops_theme', JSON.stringify('light')); localStorage.setItem('beta_analytics_optout', '1'); window.print = () => {}; });
    await ctx.route('**/*', (r) => { const u = new URL(r.request().url()); if (u.hostname !== '127.0.0.1') return r.fulfill({ status: 200, body: '' });
      if (u.pathname === '/assets/beta-event.js') return r.fulfill({ contentType: 'application/javascript', body: FIX + '\n' + fs.readFileSync(path.join(root, 'assets/beta-event.js'), 'utf8') }); return r.continue(); });
    await p.goto(personal(`${base}/event-beta.html${Q}`)); await p.waitForFunction(() => document.body.dataset.loaded, null, { timeout: 30000 }); await p.waitForTimeout(800);
    /* the screen agrees with the printout */
    const screen = flat(await p.evaluate(() => document.getElementById('decision').innerText));
    check(/Cold through the whole event; coldest at teardown \(feels like 26°\)\./.test(screen) && !/arriving earlier or later/.test(screen), `screen: "${screen.slice(0, 90)}…"`);
    const chip = flat(await p.evaluate(() => document.body.innerText)).match(/Peak hourly rain chance:? [^·|]{0,40}/i);
    check(!chip || /No rain expected/.test(chip[0]) && !/\d (AM|PM)/.test(chip[0]), `screen: ${chip ? `"${chip[0].trim()}"` : 'no peak chip'} names no hour`);
    await p.evaluate(() => window.dispatchEvent(new Event('beforeprint'))); await p.emulateMedia({ media: 'print' }); await p.waitForTimeout(300);
    /* page 2: each value cell sits inside its own row box */
    const rows = await p.evaluate(() => [...document.querySelectorAll('.pv .pv-hours2 tbody tr')].map((tr) => { const r = tr.getBoundingClientRect();
      return { cells: [...tr.cells].map((td) => td.textContent.replace(/\s+/g, ' ').trim()), inside: [...tr.cells].every((td) => [...td.getClientRects()].every((c) => c.top >= r.top - 0.5 && c.bottom <= r.bottom + 0.5))
        && [...tr.querySelectorAll('td *, td')].every((el) => { const c = el.getBoundingClientRect(); return !c.height || (c.top >= r.top - 0.5 && c.bottom <= r.bottom + 0.5); }),
        oneLine: [...tr.querySelectorAll('td:is([data-pop],[data-qpf],[data-temp],[data-wind],[data-gust],[data-light])')].every((td) => { const rg = document.createRange(); rg.selectNodeContents(td); return rg.getClientRects().length <= 1 || new Set([...rg.getClientRects()].map((x) => Math.round(x.top))).size === 1; }) }; }));
    check(rows.length === 8 && rows.every((r) => r.inside && r.oneLine), `page 2: ${rows.length} rows (1–8 PM); every value inside its row and on one line${rows.filter((r) => !r.inside || !r.oneLine).map((r) => ` [out: ${r.cells[0]}]`).join('')}`);
    const pdf = path.join(out, 'tasting.pdf'); await p.pdf({ path: pdf, format: 'Letter', printBackground: true });
    const pages = +execFileSync('pdfinfo', [pdf], { encoding: 'utf8' }).match(/Pages:\s+(\d+)/)[1];
    check(pages === 2, `the printout is ${pages} page(s) of US Letter`);
    const raw = execFileSync('pdftotext', [pdf, '-'], { encoding: 'utf8' }), [p1, p2 = ''] = raw.split('\f'); fs.writeFileSync(path.join(out, 'tasting.txt'), raw);
    const P1 = flat(p1);
    /* 1. headline: the whole span, and the worst part */
    check(/Cold through the whole event; coldest at teardown \(feels like 26°\)\./.test(P1), 'page 1 headline: "Cold through the whole event; coldest at teardown (feels like 26°)."');
    check(!/through the 5:30 PM event start/.test(P1), 'page 1 does not say the cold lasts only "through the 5:30 PM event start"');
    /* 2. one span, clipped to the schedule, with half hours, the same in the lead and in What to plan for */
    const spans = [...P1.matchAll(/(\d{1,2}(?::\d\d)?(?: [AP]M)?)–(\d{1,2}(?::\d\d)? [AP]M)/g)].map((m) => m[0]).filter((s) => !/^(5:30|6:30)–/.test(s) && !/–(5:30|6:30) PM$/.test(s));
    check(/Wed 1:30–8:30 PM, setup through teardown\./.test(P1) && /Cold: watch from setup through teardown \(1:30–8:30 PM\)\./.test(P1) && spans.every((s) => s === '1:30–8:30 PM'),
      `page 1: one cold span, 1:30–8:30 PM, in the lead and in What to plan for (found ${[...new Set(spans)].join(', ')})`);
    check(!/\b2–9 PM\b|\(2–8:30 PM\)|(^|[^:\d])9 PM/.test(P1), 'page 1 never widens the span to whole hours (no "2–9 PM", "2–8:30 PM" or "9 PM")');
    /* 3. Watch for: the trend, not a timing question that has no answer */
    check(/Watch for: it getting colder toward teardown \(feels like 26° by 8 PM\)\./.test(P1) && !/arriving earlier or later/.test(P1), 'page 1 "Watch for" names the trend: "it getting colder toward teardown (feels like 26° by 8 PM)."');
    /* 4. no peak hour under 5% */
    check(/Peak hourly rain chance: No rain expected/.test(P1) && !/Peak hourly rain chance:(?:(?!Lightning).)*\d (AM|PM)/.test(P1) && !/<5% \(/.test(P1), 'page 1: "Peak hourly rain chance: No rain expected", no hour named');
    check((P1.match(/rain chance under 5%/g) || []).length === 3, 'page 1 schedule: each part says "rain chance under 5%"');
    /* 5. page 2 read in row order: time, phase, signal, rain, amount, temp/feels, wind, gusts, lightning, then the next hour */
    const toks = p2.split('\n').map((s) => s.trim()).filter(Boolean), want = rows.map((r) => r.cells.filter(Boolean)), at = [];
    let k = 0; for (const cells of want) { for (const c of cells) { const first = c.split(' ').slice(0, 2).join(' '); const i = toks.findIndex((t, n) => n >= k && t.startsWith(first)); at.push(i); if (i >= 0) k = i + 1; } }
    check(at.length > 0 && at.every((i) => i >= 0) && at.every((i, n) => n === 0 || i > at[n - 1]), `page 2: pdftotext reads all ${at.length} values of the 8 rows in row order (first row: ${want[0] && want[0].join(' | ')})`);
    check(!errors.length, `no script errors ${errors.join('; ')}`); await ctx.close();
  } finally { await browser.close(); server.close(); }
  console.log(failed ? `${failed} tasting printout check(s) failed` : 'all tasting printout checks passed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
