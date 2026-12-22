#!/usr/bin/env node
/* Forecast verification page (severe-verify.html) in a browser, offline, on SYNTHETIC fixtures
   (tests/fixtures/severe-verify/). No request leaves the local server. Checks:
   - The SYNTHETIC banner shows; the answer names the sample; pending days are counted and listed, never shown as zero reports.
   - Quiet scored days fold behind one button; storm, pending and unavailable days always show.
   - A case map draws the saved file only after its checksum matches; a tampered file is refused with a message.
   - Reports outside the 12Z-to-12Z window are listed as not paired and not drawn; a quiet window says so.
   - Common Day 1/Day 2 dates, research replay labels, small-sample warning, missing report file (pending, with reason).
   - Case brief and weekly brief: timestamped, labelled, printable; an unknown case link says so; a failed index says so.
   - Desktop, phone and 320 px, light and dark: no sideways scroll and no page errors.
   Usage: node tools/severe-verify-check.js [screenshot-dir] */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium, devices } = require('playwright');
const root = path.resolve(__dirname, '..'), shots = process.argv[2] || null;
const FIX = path.join(root, 'tests/fixtures/severe-verify');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.pbf': 'application/x-protobuf' };
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const f = path.resolve(root, rel || 'index.html');
  if (!f.startsWith(root + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res); });
let failed = 0, browser, base;
const check = (ok, name, detail = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || !detail ? '' : ' — ' + detail)); if (!ok) failed++; };
const W = 'day=2&hazard=wind&region=all';

async function open(q, { device = 'desktop', theme = 'light', mutate = null } = {}) {
  const opt = device === 'phone' ? devices['iPhone 13'] : device === '320' ? { viewport: { width: 320, height: 700 } } : { viewport: { width: 1280, height: 900 } };
  const ctx = await browser.newContext({ ...opt, timezoneId: 'America/New_York' });
  await ctx.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.origin !== base) return r.fulfill({ status: 503, body: '' }).catch(() => {});
    if (mutate) { const m = await mutate(u.pathname); if (m) return r.fulfill(m).catch(() => {}); }
    /* the published page reads the engine's feed; this check always runs on the local SYNTHETIC fixture */
    if (u.pathname === '/severe-verify.html') return r.fulfill({ status: 200, contentType: 'text/html', body: fs.readFileSync(path.join(root, 'severe-verify.html'), 'utf8').replace(/(<meta name="severe-verify-feed" content=")[^"]*"/, '$1tests/fixtures/severe-verify/"') }).catch(() => {});
    return r.continue();
  });
  const p = await ctx.newPage(), errors = [];
  p.on('pageerror', (e) => errors.push(e.message.split('\n')[0]));
  await p.addInitScript((t) => { localStorage.setItem('fo_analytics_optout', '1'); localStorage.setItem('ops_theme', JSON.stringify(t)); }, theme);
  await p.goto(`${base}/severe-verify.html?${q}`);
  return { ctx, p, errors };
}
const text = (p, sel) => p.evaluate((s) => (document.querySelector(s) || {}).innerText || '', sel);
const loaded = (p) => p.waitForFunction(() => { const f = document.getElementById('svFinding'); return f && !/Loading/.test(f.textContent); }, null, { timeout: 30000 });
const mapReady = (p, slot = 'main') => p.waitForSelector(`#svMap-${slot}[data-ready="true"], #svMap-${slot} .sv-mapstate`, { timeout: 30000 }).catch(() => null);
const data = (p, slot = 'main') => p.evaluate((s) => { const m = document.getElementById('svMap-' + s); return m ? { ...m.dataset, note: (m.querySelector('.sv-mapstate') || {}).textContent || '' } : null; }, slot);
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
const shot = async (p, name) => { if (!shots) return; fs.mkdirSync(shots, { recursive: true }); await p.screenshot({ path: path.join(shots, name + '.png'), fullPage: true }); };
const done = async (o, label) => { check(o.errors.length === 0, `${label}: no page errors`, o.errors.join(' | ')); await o.ctx.close(); };

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch();
  const index = JSON.parse(fs.readFileSync(path.join(FIX, 'index.json'), 'utf8'));

  /* ---- the answer and the list ---- */
  {
    const o = await open(W); await loaded(o.p);
    check(!(await o.p.$eval('#svSynthetic', (e) => e.hidden)) && /SYNTHETIC TEST DATA/.test(await text(o.p, '#svSynthetic')), 'synthetic banner shown');
    const f = await text(o.p, '#svFinding');
    check(/^Across 34 scored Day 2 damaging wind forecasts \(Nov 17 to Dec 20\)\./.test(f), 'finding names the sample and date range', f);
    const tiles = await o.p.$$eval('.sv-tile', (t) => Object.fromEntries(t.map((x) => [x.querySelector('.k').textContent, x.querySelector('.v').textContent])));
    check(tiles['Pending'] === '2' && tiles['Scored days'] === '34' && tiles['Unavailable'] === '0', 'tiles count scored, pending and unavailable separately', JSON.stringify(tiles));
    check(/Preliminary reports/i.test(await text(o.p, '#svChips')) && /Issued runs/i.test(await text(o.p, '#svChips')), 'chips say issued runs and preliminary reports');
    const rows = await o.p.$$eval('#svCases tbody tr', (r) => r.map((x) => [...x.cells].map((c) => c.innerText.trim())));
    const pend = rows.filter((r) => /Pending/i.test(r[1]));
    check(pend.length === 2 && pend.every((r) => r[2] === '—'), 'pending rows show a dash for reports, never zero', JSON.stringify(pend));
    check(rows.every((r) => !/Scored/i.test(r[1]) || r[2] !== '0'), 'quiet scored days are folded by default');
    await o.p.click('#svQuiet');
    const all = await o.p.$$eval('#svCases tbody tr', (r) => r.length), rowsAll = await o.p.$$eval('#svCases tbody tr', (r) => r.map((x) => x.innerText));
    check(all === 37 && /HIDE QUIET/.test(await text(o.p, '#svQuiet')), 'the fold button shows every day', String(all));
    await o.p.click('#svCommon');
    const common = await o.p.evaluate(() => { const V = window.SevereVerifyCore, s = window.__severeVerify; return V.select(s.index, { day: 2, hazard: 'wind', region: 'all', common: true }).dates.length; });
    const t2 = await o.p.$$eval('.sv-tile', (t) => t[0].innerText);
    check(new RegExp(`^SCORED DAYS\\s+${common}\\b`, 'i').test(t2) && /both leads/.test(t2), 'common-date toggle scores only days scored at both leads', t2);
    check(/common=1/.test(await o.p.evaluate(() => location.search)), 'common-date choice is kept in the link');
    await o.p.click('#svMore summary');
    const more = await text(o.p, '#svMoreBody');
    check(/full cohort only/.test(more), 'reliability is withheld for a subset, with the reason');
    await o.p.click('#svCommon'); await o.p.waitForTimeout(200);
    check(/Forecast bin/i.test(await text(o.p, '#svMoreBody')) && !!(await o.p.$('#svMoreBody svg[role="img"]')), 'reliability table and diagram for the full cohort');
    check(/Pending is never zero/.test(await text(o.p, '#svMoreBody')) && /a83218fb409683f2/.test(await text(o.p, '#svMoreBody')), 'methods and provenance one click away');
    check(rowsAll.some((r) => /Superseded/i.test(r) && /Replaced 9 minutes later/.test(r)), 'a superseded version is listed, never scored');
    check(/Climatology caveat/.test(await text(o.p, '#svNote')), 'climatology caveat when the event rule differs');
    check(/depends on how areas outside SPC's lines are scored/.test(await text(o.p, '#svNote')) && !/SPC/.test(await text(o.p, '#svFinding')), 'an SPC result that flips with the outside-lines choice stays out of the headline');
    check(/outside its lines as 0%/i.test(await text(o.p, '#svTiles')), 'both SPC variants are shown side by side');
    check(/Sensitivity: synthetic-rules-v1/i.test(await text(o.p, '#svMoreBody')), 'the sensitivity line is shown apart from the main scores');
    check(/recomputed on this page/.test(await text(o.p, '#svMoreBody')), 'intervals say where they came from');
    check(!/\b((better|worse) than|beats?|ties|clearly different)\b/i.test(await text(o.p, '#svFinding') + await text(o.p, '#svTiles')), 'no skill or SPC verdict wording while it is on hold', (await text(o.p, '#svFinding') + ' // ' + await text(o.p, '#svTiles')).replace(/\s+/g, ' '));
    check(!(await overflow(o.p)), 'desktop: no sideways scroll');
    await shot(o.p, 'verify-desktop-light'); await done(o, 'answer');
  }

  /* ---- a case: saved file, checksum, window pairing ---- */
  {
    const o = await open(`${W}&case=2026120512-day2`, { theme: 'dark' }); await loaded(o.p); await mapReady(o.p);
    const d = await data(o.p);
    check(d && d.ready === 'true' && +d.bands > 0 && d.reports === '17', 'case map draws the issued bands and the 17 in-window reports', JSON.stringify(d));
    const meta = await text(o.p, '#svCaseBody');
    check(/1 outside the window, not paired/.test(meta) && /17 \(13 known magnitude, 4 unknown\)/.test(meta), 'reports outside the window are listed, not paired; unknown magnitude counted');
    check(/file checksum verified/.test(meta) && /20 hours before the window/.test(meta), 'issued-before-window lead and verified checksum shown');
    check(/Sun, Dec 6, 7 AM to Mon, Dec 7, 7 AM ET/.test(meta), 'valid window in Eastern time');
    check(/1 not counted as an event \(Below the 50 kt rule\)/.test(meta), 'a report below the rule is shown but not counted');
    await o.p.click('.sv-reports summary');
    const rt = await o.p.$$eval('.sv-reports tbody tr', (r) => r.map((x) => x.innerText));
    check(rt.length === 18 && /No: outside the window/.test(rt[rt.length - 1]) && rt.some((r) => /No: Below the 50 kt rule/.test(r)) && rt.some((r) => /unknown/.test(r)), 'the report table lists every row with whether it counts', String(rt.length));
    await o.p.check('[data-spc="spc-0700"]'); await o.p.waitForTimeout(300);
    check(+(await data(o.p)).spc > 0, 'the SPC 2 AM outlook can be laid over the case map');
    await o.p.check('[data-spc="spc-1730"]'); await o.p.waitForTimeout(300);
    check(!(await o.p.isChecked('[data-spc="spc-0700"]')), 'one SPC outlook at a time');
    check(!(await o.p.$eval('#svCase', (e) => e.hidden)) && (await o.p.$eval('#svCases tr[aria-current="true"]', (e) => !!e).catch(() => false)), 'the open case is marked in the list');
    await shot(o.p, 'verify-case-dark'); await done(o, 'case');
  }
  {
    const o = await open(`${W}&case=2026121712-day2`); await loaded(o.p); await mapReady(o.p);
    const d = await data(o.p);
    check(d && d.reports === '0' && /No eligible reports in this window/.test(d.note), 'quiet window says no eligible reports', JSON.stringify(d));
    await done(o, 'quiet case');
  }
  {
    const tamper = async (p) => p.endsWith('.issued.json') ? { status: 200, contentType: 'application/json', body: fs.readFileSync(path.join(root, decodeURIComponent(p).slice(1)), 'utf8').replace('0.', '0.9') } : null;
    const o = await open(`${W}&case=2026120512-day2`, { mutate: tamper }); await loaded(o.p); await mapReady(o.p);
    const d = await data(o.p);
    check(d && (d.bands || '0') === '0' && /doesn't match its recorded checksum/.test(d.note), 'a tampered saved file is refused, not drawn', JSON.stringify(d));
    await done(o, 'tampered');
  }

  {
    const bad = async (p) => p.endsWith('.geojson') ? { status: 200, contentType: 'application/json', body: '{"type":"FeatureCollection","features":[]}' } : null;
    const o = await open(`${W}&case=2026120512-day2`, { mutate: bad }); await loaded(o.p); await mapReady(o.p);
    await o.p.check('[data-spc="spc-0700"]'); await o.p.waitForTimeout(500);
    const d = await data(o.p);
    check(d.spc === '0' && /doesn't match its recorded checksum/.test(d.note) && !(await o.p.isChecked('[data-spc="spc-0700"]')), 'a tampered SPC outlook file is refused, not drawn', JSON.stringify(d));
    await done(o, 'tampered outlook');
  }

  /* ---- missing report file, small sample, replay ---- */
  {
    const o = await open('day=2&hazard=hail&region=all'); await loaded(o.p);
    const rows = await o.p.$$eval('#svCases tbody tr', (r) => r.map((x) => x.innerText));
    check(rows.some((r) => /Dec 9/.test(r) && /Pending/i.test(r) && /report file missing/.test(r)), 'a missing report file stays pending with its reason');
    await done(o, 'missing report');
  }
  {
    const small = async (p) => {
      if (!p.endsWith('/index.json')) return null;
      const I = JSON.parse(JSON.stringify(index)); const co = I.cohorts.find((c) => c.id === 'regional-v07-d2-wind-v2');
      co.cases = co.cases.filter((c) => c.valid_start >= '2026-12-14');
      return { status: 200, contentType: 'application/json', body: JSON.stringify(I) };
    };
    const o = await open(W, { mutate: small }); await loaded(o.p);
    const note = await text(o.p, '#svNote'), f = await text(o.p, '#svFinding');
    check(/Small sample/.test(note) && /too few to judge/.test(note), 'small sample and few storm days are flagged', note);
    check(/Too early to say/.test(f), 'the finding does not name a lean on too few storm days', f);
    await done(o, 'small sample');
  }
  {
    const o = await open('kind=replay&day=2&hazard=wind&region=conus', { device: '320', theme: 'dark' }); await loaded(o.p);
    check(/Research replay/i.test(await text(o.p, '#svChips')) && /rerun after the fact/.test(await text(o.p, '#svNote')), 'research replay is labelled as rerun after the fact');
    check(/Final reports/i.test(await text(o.p, '#svChips')), 'replay shows its report source');
    check(!(await overflow(o.p)), '320 px: no sideways scroll');
    await shot(o.p, 'verify-replay-320-dark'); await done(o, 'replay');
  }

  /* ---- briefs ---- */
  {
    const o = await open(`view=brief&${W}&case=2026120512-day2`, { device: 'phone', theme: 'dark' });
    await o.p.waitForFunction(() => /Brief made/.test(document.body.innerText), null, { timeout: 30000 }); await mapReady(o.p, 'brief');
    const b = await text(o.p, '#svBrief');
    check(await o.p.evaluate(() => document.body.classList.contains('sv-brief-mode')) && await o.p.$eval('#svCases', (e) => e.offsetParent === null), 'brief shows one card, not the full page');
    check(/^CASE BRIEF · ISSUED RUNS/i.test(await text(o.p, '#svBriefKicker')) && /Dec 6 · Day 2 damaging wind/.test(b), 'brief names the case and the kind of data');
    check(/Brief made .* from verification data generated .*SYNTHETIC TEST DATA/.test(b), 'brief is timestamped and labelled synthetic');
    check(/PRINT OR SAVE PDF/.test(b) && /COPY LINK/.test(b) && /In context: Across 34 scored/.test(b), 'brief has print, link and context');
    const d = await data(o.p, 'brief');
    check(d && d.ready === 'true' && d.reports === '17', 'brief map draws the same case', JSON.stringify(d));
    check(!(await overflow(o.p)), 'phone brief: no sideways scroll');
    await shot(o.p, 'verify-brief-phone-dark'); await done(o, 'brief');
  }
  {
    const o = await open('view=week&region=all&end=2026-12-20', { device: 'phone' });
    await o.p.waitForFunction(() => /Brief made/.test(document.body.innerText), null, { timeout: 30000 });
    const b = await text(o.p, '#svBrief');
    check(/valid days Dec 14 to Dec 20/.test(b) && /Day 2 damaging wind/.test(b) && /Too few storm days in one week/.test(b), 'weekly brief covers seven valid days and flags one-week samples');
    check(!(await overflow(o.p)), 'phone weekly brief: no sideways scroll');
    await shot(o.p, 'verify-week-phone-light'); await done(o, 'week');
  }
  {
    const o = await open(`view=brief&${W}&case=2099010112-day2`);
    await o.p.waitForFunction(() => /doesn't match a saved case/.test(document.body.innerText), null, { timeout: 30000 }).catch(() => {});
    check(/doesn't match a saved case/.test(await text(o.p, '#svBrief')), 'an unknown brief link says so');
    await done(o, 'unknown brief');
  }
  {
    const o = await open(W, { mutate: async (p) => (p.endsWith('/index.json') ? { status: 404, body: '' } : null) });
    await o.p.waitForFunction(() => /Couldn't load verification data/.test(document.body.innerText), null, { timeout: 30000 }).catch(() => {});
    check(/Couldn't load verification data \(HTTP 404/.test(await text(o.p, '#svFinding')), 'a failed index says so instead of showing scores');
    await done(o, 'failed index');
  }
  {
    const o = await open(`${W}&case=2026120512-day2`, { device: 'phone' }); await loaded(o.p); await mapReady(o.p);
    check(!(await overflow(o.p)), 'phone full page: no sideways scroll');
    await shot(o.p, 'verify-phone-light'); await done(o, 'phone');
  }

  await browser.close(); server.close();
  console.log(failed ? `${failed} FAILED` : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
