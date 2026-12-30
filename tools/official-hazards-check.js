#!/usr/bin/env node
/* Official hazards on Model Blend and Severe (heads-up#76 7925575941), in a browser, offline. Every weather answer is
   SYNTHETIC: model data from tests/fixtures/source-sim.js, official products from tests/fixtures/official-hazards-sim.js
   (given to the page through window.__OFFICIAL_HAZARDS_FIXTURE). No request reaches a provider.
   Clock: Wed Nov 11 2026, 8:30 AM EST. Checks:
   - Blend at Cincinnati: the strip names the SPC Day 1 Marginal (original category, issuer, valid period, source link) and the
     Wind Advisory (10 PM Wed to 4 AM Thu); Wed and Thu rows carry a badge, other days none; only the advisory's hours are
     tinted, never the outlook's (no claimed storm arrival).
   - Changed location (Cincinnati to Columbus): nothing of Cincinnati remains, at once and after loading; Columbus shows the
     Marginal only as nearby (distance and direction), with a dashed "Nearby" badge.
   - Quiet, winter-only, nearby-only and SPC-unconfirmed points: no Official hazards card at all (Next 24 hours comes first);
     Sources & freshness says when it was checked and what is stale or not confirmed. Unconfirmed NWS alerts keep one
     compact line. Advisory, watch, warning and a local SPC risk show the card; active to quiet removes it without a flash.
   - Severe: the official SPC block sits above the experimental sections; Day 1 Marginal at Cincinnati; with a failed Day 1
     and expired Day 4-8 files: "Not confirmed", "Not current" and "Not refreshed recently", never quiet.
   - Phone width: no sideways scroll; no page errors anywhere.
   Usage: node tools/official-hazards-check.js [screenshot-dir] */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium, devices } = require('playwright');
const sim = require('../tests/fixtures/source-sim.js'), oh = require('../tests/fixtures/official-hazards-sim.js');
const { personal } = require('../tests/fixtures/em-profile.js');
const root = path.resolve(__dirname, '..'), shots = process.argv[2] || null;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const f = path.resolve(root, rel || 'index.html');
  if (!f.startsWith(root + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res); });
const CORS = { 'Access-Control-Allow-Origin': '*' };
const CVG = { name: sim.VENUES.cvg.name, lat: sim.VENUES.cvg.lat, lon: sim.VENUES.cvg.lon }, CMH = { name: sim.VENUES.cmh.name, lat: sim.VENUES.cmh.lat, lon: sim.VENUES.cmh.lon };
let failed = 0, browser, base;
const check = (ok, name, detail = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || !detail ? '' : ' — ' + detail)); if (!ok) failed++; };
const fixture = (scenario, cmh = scenario, now = oh.NOW) => ({ tz: 'America/New_York', now, data: [{ ...CVG, data: oh.SCENARIOS[scenario]('cvg') }, { ...CMH, data: oh.SCENARIOS[cmh]('cmh') }] });

async function open(page, loc, scenario, { phone = false, cmh = scenario, now = oh.NOW, theme = 'light', hourly = null, width = 1280 } = {}) {
  const ctx = await browser.newContext({ ...(phone ? devices[phone === true ? 'iPhone 13' : phone] : { viewport: { width, height: 900 } }), timezoneId: 'America/New_York' });
  await ctx.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.origin === base) return r.continue();
    if (/^(api|ensemble-api)\.open-meteo\.com$|^api\.weather\.gov$/.test(u.hostname)) {
      const a = await sim.answer(u.href, {}, oh.NOW, []).catch(() => null);
      if (!a) return r.fulfill({ status: 404, headers: CORS, body: '' }).catch(() => {});
      if (hourly && a.status === 200 && u.pathname.endsWith('/forecast/hourly')) { const j = JSON.parse(a.body); j.properties.periods = j.properties.periods.map((x) => hourly(x, u)); a.body = JSON.stringify(j); }
      return r.fulfill({ status: a.status, headers: { ...CORS, ...(a.headers || {}) }, contentType: 'application/json', body: a.body }).catch(() => {});
    }
    return r.fulfill({ status: 503, headers: CORS, body: '' }).catch(() => {});
  });
  const p = await ctx.newPage(), errors = [];
  p.on('pageerror', (e) => errors.push(e.message.split('\n')[0]));
  await p.clock.install({ time: new Date(now) });
  await p.addInitScript((fx) => { localStorage.setItem('fo_analytics_optout', '1'); localStorage.setItem('ops_theme', JSON.stringify(fx.theme)); window.__OFFICIAL_HAZARDS_FIXTURE = fx; }, { ...fixture(scenario, cmh, now), theme });
  await p.goto(personal(`${base}/${page}?lat=${loc.lat}&lon=${loc.lon}&name=${encodeURIComponent(loc.name)}`));
  return { ctx, p, errors };
}
const ready = (p, sel) => p.waitForFunction((s) => { const e = document.querySelector(s); return e && !e.hidden && e.getAttribute('aria-busy') === 'false'; }, sel, { timeout: 30000 });
/* the Blend card settles hidden when nothing official applies: wait for the answer, not for the card */
const settled = (p) => p.waitForFunction(() => { const e = document.getElementById('officialHazards'); return e && e.getAttribute('aria-busy') === 'false'; }, null, { timeout: 30000 });
const card = (p) => p.evaluate(() => { const e = document.getElementById('officialHazards'), r = e.getBoundingClientRect(); return { hidden: e.hidden, h: Math.round(r.height), text: e.innerText || '', title: !!e.querySelector('#ohTitle.section-title'), status: (document.getElementById('ohStatus') || {}).textContent || '' }; });
const firstCard = (p) => p.evaluate(() => { const v = [...document.querySelectorAll('.main > section.card')].find((e) => !e.hidden && e.getBoundingClientRect().height > 0); return v ? (v.querySelector('.section-title') || {}).textContent || v.id : null; });
const text = (p, sel) => p.evaluate((s) => (document.querySelector(s) || {}).innerText || '', sel);
const badges = (p) => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('#daily tr[data-k]')].map((r) => [r.dataset.k, (r.querySelector('.oh-badge') || {}).textContent || ''])));
const badgeNear = (p, k) => p.evaluate((k) => { const b = document.querySelector(`#daily tr[data-k="${k}"] .oh-badge`); return !!b && b.classList.contains('near'); }, k);
const tinted = (p) => p.evaluate(() => [...document.querySelectorAll('#hgGrid th.oh-hr')].map((th) => +th.dataset.ms));
const hours = (p) => p.evaluate(() => [...document.querySelectorAll('#hgGrid th[data-ms]')].map((th) => +th.dataset.ms));
const shot = async (p, sel, name) => { if (!shots) return; fs.mkdirSync(shots, { recursive: true }); const e = await p.$(sel); if (e) await e.screenshot({ path: path.join(shots, name + '.png') }); };
const openDetails = (p) => p.evaluate(() => { const d = document.querySelector('#officialHazards details.oh-details'); if (d) d.open = true; });
const flagsOf = (p) => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('#daily tr[data-k]')].map((r) => [r.dataset.k, [...r.querySelectorAll('.impact-item')].map((i) => i.textContent.trim())])));
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch();
  const ADV0 = Date.parse(oh.WIND_ADV.onset), ADV1 = Date.parse(oh.WIND_ADV.ends);

  /* ---- Blend, Cincinnati, active ---- */
  {
    const o = await open('blend.html', CVG, 'active');
    await ready(o.p, '#officialHazards');
    await o.p.waitForSelector('#daily tr[data-k] .oh-badge', { timeout: 60000 }).catch(() => {});
    await o.p.waitForSelector('#hgGrid th[data-ms]', { timeout: 60000 }).catch(() => {});
    await o.p.waitForTimeout(800);
    const s = await text(o.p, '#officialHazards');
    check(/^Today · Severe storms · Marginal risk \(1 of 5\)$/m.test(s), 'Blend strip: leads with the SPC severe line ("Today · Severe storms · Marginal risk (1 of 5)")', s.slice(0, 300));
    check(/not when storms arrive/.test(s), 'Blend strip: the outlook day is told apart from storm arrival');
    check(/Wind Advisory advisory in effect/.test(s) && /In effect 10 PM Wed – 4 AM Thu EST/.test(s), 'Blend strip: the advisory stays visible with its real start and end');
    check(/Warnings, watches and advisories in effect/i.test(s), 'Blend strip: warnings kept apart from the outlook line');
    check(!/Outlook period/.test(s) && !/SPC Day 1: Marginal/.test(s) && !/checked \d/.test(s), 'Blend strip: the outlook\'s source, validity and issue time wait behind Details (the advisory keeps its own)', s.slice(0, 400));
    await openDetails(o.p);
    const sd = await text(o.p, '#officialHazards');
    check(/SPC Day 1: Marginal risk \(1 of 5\) at this location/.test(sd) && /Outlook period 7 AM Wed – 7 AM Thu EST/.test(sd), 'Blend Details: SPC Day 1 Marginal with its own valid period (Wed to early Thu)', sd.slice(0, 500));
    check(/NWS Storm Prediction Center/.test(sd) && /issued /.test(sd) && /checked/.test(sd), 'Blend Details: issuer, issued time and when it was checked');
    const href = await o.p.evaluate(() => [...document.querySelectorAll('#officialHazards a')].map((a) => a.href));
    check(href.includes('https://www.spc.noaa.gov/products/outlook/day1otlk.html'), 'Blend strip: links to the SPC Day 1 outlook');
    const strip = await o.p.evaluate(() => { const a = document.getElementById('officialHazards'), b = [...document.querySelectorAll('.section-title')].find((x) => /Next 24 hours/.test(x.textContent)); return !!(a && b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)); });
    check(strip, 'Blend strip sits above the Next 24 hours summary');
    const b = await badges(o.p);
    check(/Wind Advisory/.test(b['2026-11-11'] || '') && /\+1/.test(b['2026-11-11'] || ''), 'Blend daily: Wed badge leads with the advisory, +1 for the SPC Marginal', JSON.stringify(b));
    check(/Wind Advisory/.test(b['2026-11-12'] || '') && !/\+/.test(b['2026-11-12'] || ''), 'Blend daily: Thu badge is the advisory only (the Wed outlook is not carried into Thu)', JSON.stringify(b));
    check(Object.entries(b).filter(([k]) => k > '2026-11-12').every(([, v]) => !v), 'Blend daily: no badge after Thu', JSON.stringify(b));
    const t = await tinted(o.p), all = await hours(o.p), want = all.filter((ms) => ms >= ADV0 && ms < ADV1);
    check(want.length > 0 && JSON.stringify(t) === JSON.stringify(want), 'Blend hourly: exactly the advisory\'s hours are marked', `tinted ${t.length}, expected ${want.length}`);
    check(!t.some((ms) => ms < ADV0 || ms >= ADV1), 'Blend hourly: no hour marked for the outlook period alone');
    check(!(await overflow(o.p)), 'Blend desktop: no sideways scroll');
    await shot(o.p, '#officialHazards', 'blend-strip-cvg'); await shot(o.p, '#daily', 'blend-daily-cvg');

    /* changed location: Columbus */
    const preset = await o.p.locator('#locPreset option', { hasText: CMH.name }).count();
    if (preset) await o.p.locator('#locPreset').selectOption({ label: CMH.name });
    else await o.p.evaluate((l) => window.Ops.setLocation(l), CMH);
    const now = await text(o.p, '#officialHazards'), nowB = await badges(o.p), nowT = await tinted(o.p);
    check(!/Wind Advisory|Marginal risk \(1 of 5\) at this location/.test(now) && !Object.values(nowB).some((v) => /Wind Advisory|^SPC Marginal/.test(v)) && !nowT.length, 'Changed location: nothing of Cincinnati remains while Columbus loads', now.slice(0, 200));
    await settled(o.p); await o.p.waitForTimeout(1500);
    const c = await card(o.p), cB = await badges(o.p), cT = await tinted(o.p);
    check(!/Wind Advisory/.test(c.text) && !cT.length, 'Changed location: no Cincinnati advisory and no marked hours at Columbus');
    check(c.hidden && c.h === 0, 'Nearby-only and general thunder: the Official hazards card is gone, space included', JSON.stringify(c));
    check(/checked/.test(c.status) && /1 nearby outlook, not over this location/.test(c.status), 'Nearby-only: Sources & freshness says when it was checked and that one outlook is nearby, not here', c.status);
    check(/Nearby SPC Marginal/.test(cB['2026-11-11'] || '') && await badgeNear(o.p, '2026-11-11'), 'Nearby-only polygon: the dashed "Nearby" badge stays on Wed', JSON.stringify(cB));
    check(!o.errors.length, 'Blend: no page errors', o.errors.join('; '));
    await o.ctx.close();
  }
  /* ---- Blend, quiet ---- */
  {
    const o = await open('blend.html', CVG, 'quiet');
    await settled(o.p); await o.p.waitForSelector('#daily tr[data-k]', { timeout: 60000 }).catch(() => {}); await o.p.waitForTimeout(800);
    const c = await card(o.p);
    check(c.hidden && c.h === 0 && !c.text, 'Quiet day: no Official hazards card and no quiet copy', JSON.stringify(c));
    check(/checked/.test(c.status) && /nothing in effect at this location/.test(c.status) && !/not confirmed/i.test(c.status), 'Quiet day: Sources & freshness says checked, nothing in effect', c.status);
    check(await firstCard(o.p) === 'Next 24 hours', 'Quiet day: Next 24 hours comes first', await firstCard(o.p));
    check(!Object.values(await badges(o.p)).some(Boolean) && !(await tinted(o.p)).length, 'Quiet day: no badges and no marked hours');
    check(!o.errors.length, 'Blend quiet: no page errors', o.errors.join('; '));
    await o.ctx.close();
  }
  /* ---- Blend, Cincinnati: an active warning under an SPC Slight ---- */
  {
    const o = await open('blend.html', CVG, 'warning');
    await ready(o.p, '#officialHazards'); await o.p.waitForSelector('#daily tr[data-k]', { timeout: 60000 }).catch(() => {}); await o.p.waitForTimeout(800);
    const s = await text(o.p, '#officialHazards');
    check(/^Today · Severe storms · Slight risk \(2 of 5\)$/m.test(s), 'Active warning: the lead reads "Today · Severe storms · Slight risk (2 of 5)"', s.slice(0, 300));
    check(/Severe Thunderstorm Warning warning in effect/.test(s) && /In effect 8 AM Wed – 9:30 AM Wed EST/.test(s), 'Active warning: plainly visible with its own times', s.slice(0, 400));
    check(!/Outlook period/.test(s), 'Active warning: outlook details stay behind Details');
    await shot(o.p, '#officialHazards', 'blend-strip-warning');
    check(!o.errors.length, 'Blend warning: no page errors', o.errors.join('; '));
    await o.ctx.close();
  }
  /* ---- Blend: SPC Day 1 did not answer ---- */
  {
    const o = await open('blend.html', CVG, 'stale');
    await ready(o.p, '#officialHazards'); await o.p.waitForTimeout(800);
    const s = await text(o.p, '#officialHazards');
    check(/^Today · SPC severe outlook not confirmed$/m.test(s) && /not an all-clear/i.test(s), 'Unavailable source: the lead says not confirmed, never quiet', s.slice(0, 300));
    check(!/No SPC severe risk area/.test(s), 'Unavailable source: no "no risk area" claim');
    check(/Not refreshed recently: last checked/.test(s), 'Unavailable source: an old answer says when it was checked, outside Details');
    check(/Marginal risk/.test(await o.p.evaluate(() => { const d = document.querySelector('#officialHazards details'); d.open = true; return d.innerText; })), 'Unavailable Day 1, Day 2 Marginal at the site: the card shows (a later-day risk here still summons it)');
    check(!o.errors.length, 'Blend unavailable: no page errors', o.errors.join('; '));
    await o.ctx.close();
  }
  /* ---- Blend: a winter-only week (WPC WSSI-P), then a changed location and a changed date ---- */
  {
    const o = await open('blend.html', CVG, 'winter', { cmh: 'quiet' });
    await settled(o.p); await o.p.waitForSelector('#daily tr[data-k]', { timeout: 60000 }).catch(() => {});
    await o.p.waitForFunction(() => [...document.querySelectorAll('#daily .impact-item')].some((i) => /Winter weather possible/.test(i.textContent)), null, { timeout: 30000 }).catch(() => {});
    await openDetails(o.p);
    const s = await text(o.p, '#officialHazards'), f = await flagsOf(o.p), b = await badges(o.p);
    check(!/Winter weather possible|Winter storm impacts|WSSI/.test(s), 'Winter: WSSI-P chances are out of the top panel', s.slice(0, 400));
    check((await card(o.p)).hidden, 'Winter-only week: WPC winter chances do not summon the Official hazards card');
    const winterDays = Object.entries(f).filter(([, v]) => v.some((x) => /winter/i.test(x))).map(([k]) => k);
    check(JSON.stringify(winterDays) === JSON.stringify(['2026-11-12', '2026-11-14']), 'Winter: flags only on Thu and Sat (no adjacent-day leakage into Fri, none on Wed)', JSON.stringify(f));
    check((f['2026-11-12'] || []).filter((x) => /winter/i.test(x)).join() === 'Winter weather possible (50%)', 'Winter: Thu reads "Winter weather possible (50%)", once', JSON.stringify(f['2026-11-12']));
    check((f['2026-11-14'] || []).some((x) => x === 'Minor winter impacts possible (40%)'), 'Winter: Sat names the Minor level and its chance', JSON.stringify(f['2026-11-14']));
    check(!Object.values(b).some((v) => /winter/i.test(v)), 'Winter: no duplicate winter badge on the day', JSON.stringify(b));
    await o.p.locator('#daily [data-impact-day="2026-11-12"]').first().click();
    const det = await text(o.p, '#impact-2026-11-12'), dHref = await o.p.evaluate(() => [...document.querySelectorAll('#impact-2026-11-12 a')].map((a) => a.href));
    check(/1 AM Thu – 1 AM Fri EST/.test(det), 'Winter detail: the exact WSSI-P window the chance came from (PR 208)', det.slice(0, 400));
    check(/NWS Weather Prediction Center/.test(det) && /WPC winter lines are official outlooks/.test(det) && dHref.includes('https://www.wpc.ncep.noaa.gov/wwd/pwssi/'), 'Winter detail: WPC attribution and source link');
    check(!/model guidance for investigation\. No flag/.test(det) || /WPC winter lines are official outlooks/.test(det), 'Winter detail: not called model guidance');
    await shot(o.p, '#daily', 'blend-daily-winter');
    // changed location: Columbus answers quiet, so no winter flag may remain
    await o.p.evaluate((l) => window.Ops.setLocation(l), CMH);
    await settled(o.p); await o.p.waitForTimeout(2500);
    const f2 = await flagsOf(o.p);
    check(!Object.values(f2).some((v) => v.some((x) => /winter/i.test(x))), 'Changed location: no Cincinnati winter flag remains at Columbus', JSON.stringify(f2));
    check(!o.errors.length, 'Blend winter: no page errors', o.errors.join('; '));
    await o.ctx.close();
    // changed date: a day later (Thu 8:30 AM EST), Thu is today and still the only Thu-window day
    const o2 = await open('blend.html', CVG, 'winter', { now: oh.NOW + 24 * oh.H });
    await settled(o2.p); await o2.p.waitForSelector('#daily tr[data-k]', { timeout: 60000 }).catch(() => {});
    await o2.p.waitForFunction(() => [...document.querySelectorAll('#daily .impact-item')].some((i) => /winter/i.test(i.textContent)), null, { timeout: 30000 }).catch(() => {});
    const f3 = await flagsOf(o2.p), d3 = Object.entries(f3).filter(([, v]) => v.some((x) => /winter/i.test(x))).map(([k]) => k);
    check(d3.includes('2026-11-12') && !d3.includes('2026-11-13') && d3.every((k) => k === '2026-11-12' || k === '2026-11-14'), 'Changed date: the Thu flag stays on Thu (today), nothing moves to Fri', JSON.stringify(f3));
    check(!o2.errors.length, 'Blend winter, next day: no page errors', o2.errors.join('; '));
    await o2.ctx.close();
  }
  /* ---- Blend: the Dec 23 CVG pattern. SPC stays the lead; the NWS point forecast's Thursday snow is one timed line ---- */
  {
    const S = oh.DEC23_SNOW, snowHour = (x, u) => (/\/cvg\//.test(u.pathname) && Date.parse(x.startTime) >= S.start && Date.parse(x.startTime) < S.end ? { ...x, shortForecast: S.short, probabilityOfPrecipitation: { value: S.pop } } : x);
    /* laptop widths: the daily table must fit its box (two official day lines once widened it by 37 px at 1366, #76) */
    for (const px of [1280, 1366, 1440]) {
      const o = await open('blend.html', CVG, 'dec23', { width: px, hourly: snowHour });
      await ready(o.p, '#officialHazards'); await o.p.waitForSelector('#daily tr[data-k="2026-11-12"] .impact-toggle', { timeout: 60000 }).catch(() => {}); await o.p.waitForTimeout(1500);
      const r = await o.p.evaluate(() => { const t = document.getElementById('daily'), w = t.parentElement; return { table: Math.round(t.getBoundingClientRect().width), box: Math.round(w.getBoundingClientRect().width), scroll: w.scrollWidth - w.clientWidth, doc: document.documentElement.scrollWidth - document.documentElement.clientWidth, line: (document.querySelector('#daily tr[data-k="2026-11-12"] .impact-line') || {}).textContent, shown: (document.querySelector('#daily tr[data-k="2026-11-12"] .impact-toggle') || {}).innerText,
        cut: [...document.querySelectorAll('#daily .impact-line')].map((l) => { const i = l.querySelector('.impact-item'); return i && i.getBoundingClientRect().right > l.getBoundingClientRect().right + 1 ? i.textContent : null; }).filter(Boolean) }; });
      check(r.table <= r.box && r.scroll <= 0 && r.doc <= 0 && /Light snow possible/.test(r.line || ''), `Dec 23 case (${px} px): the daily table fits its box, no sideways scroll, with both Thursday lines`, JSON.stringify(r));
      check(!r.cut.length, `Dec 23 case (${px} px): every day line's first hazard is shown in full, never cut mid-word`, JSON.stringify(r.cut));
      check(/^NWS Light snow possible\s*\+1/.test(r.shown || ''), `Dec 23 case (${px} px): the cut second line becomes a visible +1, never a bare ellipsis`, JSON.stringify(r.shown));
      await shot(o.p, '#daily', 'dec23-daily-' + px);
      check(!o.errors.length, `Dec 23 case (${px} px): no page errors`, o.errors.join('; '));
      await o.ctx.close();
    }
    /* the smallest phone (320 px, iPhone SE): Blend once ran 12 px past the screen here (ws3, #76); Severe rides along */
    for (const [page, scen, rd, sel] of [['blend.html', 'dec23', '#officialHazards', '#daily tr[data-k="2026-11-12"] .impact-toggle'], ['severe.html', 'active', '#officialSpc', '#officialSpc']]) {
      const o = await open(page, CVG, scen, { phone: 'iPhone SE', hourly: page === 'blend.html' ? snowHour : null });
      await ready(o.p, rd); await o.p.waitForSelector(sel, { timeout: 60000 }).catch(() => {}); await o.p.waitForTimeout(1500);
      const r = await o.p.evaluate(() => { const W = document.documentElement.clientWidth, t = document.getElementById('daily'), w = t && t.parentElement;
        return { W, doc: document.documentElement.scrollWidth - W, table: t ? Math.round(t.getBoundingClientRect().right) : null, box: w ? Math.round(w.getBoundingClientRect().right) : null,
          past: [...document.querySelectorAll('body *')].filter((e) => { if (!e.getClientRects().length || e.getBoundingClientRect().right <= W + 1) return false; for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(a).overflowX) && a.getBoundingClientRect().right <= W + 1) return false; return true; }).slice(0, 4).map((e) => e.tagName + '.' + String(e.className).split(' ')[0] + ' ' + Math.round(e.getBoundingClientRect().right)),
          lines: [...document.querySelectorAll('#daily td.day')].map((d) => d.innerText.split('\n').map((x) => x.trim())),
          spill: [...document.querySelectorAll('#daily td.day .oh-badge, #daily td.day .impact-toggle')].filter((b) => b.getClientRects().length).map((b) => { const td = b.closest('td').getBoundingClientRect(), r = b.getBoundingClientRect();
            return { t: b.textContent.trim().slice(0, 40), over: b.scrollWidth - b.clientWidth, past: Math.round(r.right - td.right) }; }).filter((x) => x.over > 1 || x.past > 1) }; });
      const name = page.replace('.html', '');
      check(r.W === 320 && r.doc <= 0 && !r.past.length, `${name} at 320 px: no sideways scroll, nothing past the screen edge`, JSON.stringify(r));
      if (page === 'blend.html') {
        check(r.table != null && r.table <= r.box + 1, 'blend at 320 px: the daily table ends inside its card', JSON.stringify(r));
        check(!r.spill.length, 'blend at 320 px: every day flag and warning pill fits its own box and its cell (ws4: "Thunderstorm" once ran into Low)', JSON.stringify(r.spill));
        check(r.lines.length && r.lines.every((l) => !l.some((x) => /^\d{1,2}$/.test(x))), 'blend at 320 px: a date never splits between month and day', JSON.stringify(r.lines.map((l) => l.slice(0, 2))));
        await shot(o.p, '#daily', 'dec23-daily-320');
      }
      /* CI's Ubuntu draws the page in DejaVu Sans, much wider than a dev box's sans-serif (Severe's view switch fit
         here with 0 px to spare and ran 19 px past in CI): draw it in DejaVu Sans everywhere and look again */
      await o.p.addStyleTag({ content: 'body, body * { font-family: "DejaVu Sans", "Verdana", sans-serif !important; }' }); await o.p.waitForTimeout(500);
      const wide = await o.p.evaluate(() => { const W = document.documentElement.clientWidth;
        const spill = [...document.querySelectorAll('#daily td.day .oh-badge, #daily td.day .impact-toggle')].filter((b) => b.getClientRects().length).map((b) => { const td = b.closest('td').getBoundingClientRect(), r = b.getBoundingClientRect();
          return { t: b.textContent.trim().slice(0, 40), over: b.scrollWidth - b.clientWidth, past: Math.round(r.right - td.right) }; }).filter((x) => x.over > 1 || x.past > 1);
        return { spill, doc: document.documentElement.scrollWidth - W, past: [...document.querySelectorAll('body *')].filter((e) => { if (!e.getClientRects().length || e.getBoundingClientRect().right <= W + 1) return false; for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(a).overflowX) && a.getBoundingClientRect().right <= W + 1) return false; return true; }).map((e) => e.tagName + '.' + (e.className.baseVal ?? e.className).split(' ')[0] + ' ' + Math.round(e.getBoundingClientRect().right)).slice(0, 6) }; });
      check(wide.doc <= 0 && !wide.past.length && !wide.spill.length, `${name} at 320 px in DejaVu Sans: still nothing past the screen edge, every flag and pill inside its box`, JSON.stringify(wide));
      check(!o.errors.length, `${name} at 320 px: no page errors`, o.errors.join('; '));
      await o.ctx.close();
    }
    for (const phone of [false, true]) {
      const o = await open('blend.html', CVG, 'dec23', { phone, hourly: snowHour });
      await ready(o.p, '#officialHazards'); await o.p.waitForSelector('#daily tr[data-k]', { timeout: 60000 }).catch(() => {});
      await o.p.waitForFunction(() => [...document.querySelectorAll('#next48HeadsUp .heads-up-chip')].some((c) => /snow/i.test(c.textContent)), null, { timeout: 30000 }).catch(() => {});
      const w = phone ? 'phone' : 'desktop', s = await text(o.p, '#officialHazards');
      check(/^Today · Severe storms · Slight risk \(2 of 5\)$/m.test(s) && /Severe Thunderstorm Warning/.test(s), `Dec 23 case (${w}): the SPC Slight still leads and the warning stays visible`, s.slice(0, 300));
      check(!/Winter weather possible|WSSI|Slight Chance Light Snow/.test(s), `Dec 23 case (${w}): no WPC stack and no point-forecast snow in Official hazards`, s.slice(0, 400));
      const chips = await o.p.evaluate(() => [...document.querySelectorAll('#next48HeadsUp .heads-up-chip')].map((c) => c.textContent.replace(/\s+/g, ' ').trim()));
      const snowChips = chips.filter((c) => /snow/i.test(c));
      check(snowChips.length === 1 && /^NWS Thu 10 AM–7 PM ?Light snow possible$/.test(snowChips[0]), `Dec 23 case (${w}): Next 48 hours has one line, "Thu 10 AM–7 PM · Light snow possible", tagged NWS`, JSON.stringify(chips));
      const f = await flagsOf(o.p);
      check((f['2026-11-12'] || []).filter((x) => /snow possible/i.test(x)).join() === 'NWS Light snow possible', `Dec 23 case (${w}): Thursday's day flags name the same hazard (hours in its details)`, JSON.stringify(f['2026-11-12']));
      check(!(f['2026-11-13'] || []).some((x) => /snow/i.test(x)) && !(f['2026-11-11'] || []).some((x) => /snow/i.test(x)), `Dec 23 case (${w}): nothing on Wed or Fri (no NWS snow wording there)`, JSON.stringify(f));
      if (!phone) {
        await o.p.locator('#daily [data-impact-day="2026-11-12"]').first().click();
        const det = await text(o.p, '#impact-2026-11-12');
        check(/NWS point forecast · Light snow possible, 10 AM–7 PM/.test(det) && /NWS hourly point forecast for this location: Slight Chance Light Snow, 10 AM–7 PM EST, hourly chance up to 20%/.test(det), 'Dec 23 case: the detail quotes the NWS wording, hours and chance', det.slice(0, 500));
        check(/Official point forecast, not model guidance/.test(det) && /NWS snow lines are the official point forecast/.test(det), 'Dec 23 case: labelled the NWS point forecast, not model guidance');
        await o.p.locator('#next48HeadsUp .heads-up-chip', { hasText: 'snow' }).click();
        const hd = await text(o.p, '#next48Detail');
        check(/Thu 10 AM–7 PM · Light snow possible/.test(hd) && /10 AM–7 PM EST/.test(hd), 'Dec 23 case: the Next 48 detail gives the same window', hd.slice(0, 300));
        await o.p.locator('#next48HeadsUp .heads-up-chip', { hasText: 'snow' }).click();
      }
      if (phone) { const ov = await overflow(o.p); check(!ov, 'Dec 23 case (phone): no sideways scroll', ov ? JSON.stringify(await o.p.evaluate(() => { const W = document.documentElement.clientWidth; return [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > W + 1 && e.getClientRects().length).slice(0, 6).map((e) => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right) + ' ' + (e.textContent || '').slice(0, 40)).concat([...document.querySelectorAll('#daily tr[data-k] > :first-child')].map((td) => td.parentElement.dataset.k + ' w' + Math.round(td.getBoundingClientRect().width) + ' ' + [...td.querySelectorAll('.oh-badge,.impact-toggle')].map((b) => b.className.split(' ')[0] + ':' + Math.round(b.getBoundingClientRect().width) + ':' + b.textContent.slice(0, 30)).join('|'))); })) : ''); }
      await shot(o.p, '#officialHazards', 'dec23-strip-' + w); await shot(o.p, '#next48HeadsUp', 'dec23-next48-' + w); await shot(o.p, '#daily', 'dec23-daily-' + w);
      check(!o.errors.length, `Dec 23 case (${w}): no page errors`, o.errors.join('; '));
      await o.ctx.close();
    }
  }
  /* ---- Blend: SPC categories in the official SPC palette, the same hexes as the Threat Map legend ---- */
  {
    const PAL = require('../assets/spc-palette.js').COLOR, NAME = { MRGL: 'Marginal risk (1 of 5)', SLGT: 'Slight risk (2 of 5)', ENH: 'Enhanced risk (3 of 5)', MDT: 'Moderate risk (4 of 5)', HIGH: 'High risk (5 of 5)' };
    const rgb = (hex) => 'rgb(' + [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ') + ')';
    for (const [cat, theme] of [['MRGL', 'light'], ['SLGT', 'light'], ['SLGT', 'dark'], ['ENH', 'dark'], ['MDT', 'light'], ['HIGH', 'dark']]) {
      const o = await open('blend.html', CVG, 'spc-' + cat, { theme });
      await ready(o.p, '#officialHazards'); await o.p.waitForSelector('#daily tr[data-k="2026-11-11"] .oh-badge', { timeout: 60000 }).catch(() => {});
      const r = await o.p.evaluate(() => {
        const L = (c) => { const m = c.match(/\d+(\.\d+)?/g).map(Number).slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]; };
        const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const b = getComputedStyle(e).backgroundColor; if (b && !/rgba\(0, 0, 0, 0\)|transparent/.test(b)) return b; } return 'rgb(255, 255, 255)'; };
        const ratio = (el) => { const a = L(getComputedStyle(el).color), b = L(bgOf(el)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
        const lead = document.querySelector('#officialHazards .oh-lead'), lsw = lead && lead.querySelector('.spc-sw'), cat = lead && lead.querySelector('.oh-lead-cat');
        const badge = document.querySelector('#daily tr[data-k="2026-11-11"] .oh-badge'), bsw = badge && badge.querySelector('.spc-sw');
        return { lead: lead && lead.innerText, leadRule: lead && getComputedStyle(lead).borderLeftColor, leadSw: lsw && getComputedStyle(lsw).backgroundColor, leadRatio: cat && ratio(cat),
          badge: badge && badge.innerText, badgeSw: bsw && getComputedStyle(bsw).backgroundColor, badgeRatio: badge && ratio(badge) };
      });
      check(r.lead && r.lead.includes(NAME[cat]) && r.leadSw === rgb(PAL[cat]) && r.leadRule === rgb(PAL[cat]), `SPC palette (${theme}): ${cat} lead names "${NAME[cat]}" with the official ${PAL[cat]} swatch and rule`, JSON.stringify(r));
      check(r.badgeSw === rgb(PAL[cat]) && /^SPC /.test(r.badge || ''), `SPC palette (${theme}): ${cat} daily chip carries the ${PAL[cat]} swatch and keeps its name in text`, JSON.stringify(r));
      check(r.leadRatio >= 4.5 && r.badgeRatio >= 4.5, `SPC palette (${theme}): ${cat} text contrast at least 4.5:1 (lead ${r.leadRatio && r.leadRatio.toFixed(1)}, chip ${r.badgeRatio && r.badgeRatio.toFixed(1)})`, JSON.stringify(r));
      if (cat === 'SLGT') { await shot(o.p, '#officialHazards', 'blend-strip-slight-' + theme); await shot(o.p, '#daily tr[data-k="2026-11-11"]', 'blend-chip-slight-' + theme); }
      check(!o.errors.length, `SPC palette ${cat}: no page errors`, o.errors.join('; '));
      await o.ctx.close();
    }
    const o = await open('blend.html', CVG, 'spc-SLGT', { phone: true });
    await ready(o.p, '#officialHazards'); await o.p.waitForSelector('#daily tr[data-k="2026-11-11"] .oh-badge', { timeout: 60000 }).catch(() => {});
    await shot(o.p, '#officialHazards', 'blend-strip-slight-phone'); await shot(o.p, '#daily tr[data-k="2026-11-11"]', 'blend-chip-slight-phone');
    check(!(await overflow(o.p)), 'SPC palette phone: no sideways scroll');
    await o.ctx.close();
  }
  /* ---- Blend, phone ---- */
  {
    const o = await open('blend.html', CVG, 'active', { phone: true });
    await ready(o.p, '#officialHazards'); await o.p.waitForSelector('#daily tr[data-k] .oh-badge', { timeout: 60000 }).catch(() => {}); await o.p.waitForTimeout(800);
    check(!(await overflow(o.p)), 'Blend phone: no sideways scroll');
    await openDetails(o.p); await o.p.waitForTimeout(200);
    check(!(await overflow(o.p)), 'Blend phone: Details open, still no sideways scroll');
    await shot(o.p, '#officialHazards', 'blend-strip-phone');
    check(!o.errors.length, 'Blend phone: no page errors', o.errors.join('; '));
    await o.ctx.close();
  }
  /* ---- Blend: the card shows only when something official applies here (heads-up#76 8035701264), phone and desktop ---- */
  {
    const S = oh.DEC23_SNOW, snowHour = (x, u) => (/\/cvg\//.test(u.pathname) && Date.parse(x.startTime) >= S.start && Date.parse(x.startTime) < S.end ? { ...x, shortForecast: S.short, probabilityOfPrecipitation: { value: S.pop } } : x);
    for (const phone of [false, true]) {
      const w = phone ? 'phone' : 'desktop';
      /* the CVG screenshot: quiet here, SPC Days 4-8 stale, WPC winter chances Thu and Sat, the NWS timed snow line */
      {
        const o = await open('blend.html', CVG, 'cvgquiet', { phone, hourly: snowHour });
        await settled(o.p); await o.p.waitForSelector('#daily tr[data-k]', { timeout: 60000 }).catch(() => {});
        await o.p.waitForFunction(() => [...document.querySelectorAll('#next48HeadsUp .heads-up-chip')].some((c) => /snow/i.test(c.textContent)), null, { timeout: 30000 }).catch(() => {});
        await o.p.waitForTimeout(800);
        const c = await card(o.p), f = await flagsOf(o.p);
        check(c.hidden && c.h === 0, `CVG quiet (${w}): no Official hazards card, space included`, JSON.stringify(c));
        check(await firstCard(o.p) === 'Next 24 hours', `CVG quiet (${w}): Next 24 hours comes first`, await firstCard(o.p));
        check(/SPC Days 4-8 not current/.test(c.status) && /checked/.test(c.status), `CVG quiet (${w}): the stale Days 4-8 file stays findable in Sources & freshness`, c.status);
        check((f['2026-11-12'] || []).some((x) => /Winter weather possible \(50%\)/.test(x)) && (f['2026-11-14'] || []).some((x) => /Minor winter impacts possible/.test(x)), `CVG quiet (${w}): WPC winter chances stay on Thu and Sat`, JSON.stringify(f));
        const chips = await o.p.evaluate(() => [...document.querySelectorAll('#next48HeadsUp .heads-up-chip')].map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
        check(chips.filter((x) => /snow/i.test(x)).length === 1 && chips.some((x) => /^NWS Thu 10 AM–7 PM ?Light snow possible$/.test(x)), `CVG quiet (${w}): the NWS timed snow chip stays in Next 48 hours`, JSON.stringify(chips));
        if (phone) check(!(await overflow(o.p)), 'CVG quiet (phone): no sideways scroll');
        await shot(o.p, '.main', 'blend-cvgquiet-' + w);
        check(!o.errors.length, `CVG quiet (${w}): no page errors`, o.errors.join('; '));
        await o.ctx.close();
      }
      /* unconfirmed feeds: alerts that did not answer keep one compact line; SPC that did not answer goes to Sources */
      {
        const o = await open('blend.html', CVG, 'alertsfail', { phone });
        await settled(o.p); await o.p.waitForTimeout(500);
        const c = await card(o.p);
        check(!c.hidden && /^NWS alerts not confirmed for this location\. Not an all-clear\.$/.test(c.text.trim()) && !c.title, `Alerts unconfirmed (${w}): one compact line, never quiet, no full card`, JSON.stringify(c));
        check(/not confirmed: NWS alerts for the venue not confirmed \(not an all-clear\)/.test(c.status), `Alerts unconfirmed (${w}): Sources & freshness says so too`, c.status);
        check(!(phone && await overflow(o.p)), `Alerts unconfirmed (${w}): no sideways scroll`);
        await shot(o.p, '#officialHazards', 'blend-alertsfail-' + w);
        await o.ctx.close();
        const o2 = await open('blend.html', CVG, 'spcfail', { phone });
        await settled(o2.p); await o2.p.waitForTimeout(500);
        const c2 = await card(o2.p);
        check(c2.hidden && /not confirmed: SPC Day 1 outlook not confirmed \(not an all-clear\)/.test(c2.status) && !/nothing in effect/.test(c2.status), `SPC unconfirmed (${w}): no card; Sources says not confirmed, never "nothing in effect"`, JSON.stringify(c2));
        check(!o.errors.length && !o2.errors.length, `Unconfirmed feeds (${w}): no page errors`, [...o.errors, ...o2.errors].join('; '));
        await o2.ctx.close();
      }
      /* a confirmed advisory stays visible while another source is unconfirmed; a watch alone summons the card */
      for (const [scen, re, name] of [['advstale', /Wind Advisory advisory in effect/, 'Advisory with SPC unconfirmed'], ['watch', /Winter Storm Watch watch in effect/, 'Watch only'], ['warning', /Severe Thunderstorm Warning warning in effect/, 'Warning'], ['spc-SLGT', /Slight risk \(2 of 5\)/, 'Local SPC Slight']]) {
        const o = await open('blend.html', CVG, scen, { phone });
        await ready(o.p, '#officialHazards'); await o.p.waitForTimeout(500);
        const c = await card(o.p);
        check(!c.hidden && c.title && re.test(c.text), `${name} (${w}): the Official hazards card shows`, c.text.slice(0, 300));
        if (scen === 'spc-SLGT') { const sw = await o.p.evaluate(() => { const e = document.querySelector('#officialHazards .oh-lead .spc-sw'); return e ? getComputedStyle(e).backgroundColor : null; });
          check(sw === 'rgb(246, 224, 94)' && /Slight risk \(2 of 5\)/.test(c.text), `${name} (${w}): SPC Slight keeps its yellow and the risk name`, String(sw)); }
        if (phone) check(!(await overflow(o.p)), `${name} (phone): no sideways scroll`);
        check(!o.errors.length, `${name} (${w}): no page errors`, o.errors.join('; '));
        await o.ctx.close();
      }
      /* active to quiet point change: the card goes, with no old hazards and no placeholder flash */
      {
        const o = await open('blend.html', CVG, 'warning', { phone, cmh: 'quiet' });
        await ready(o.p, '#officialHazards'); await o.p.waitForTimeout(500);
        await o.p.evaluate(() => { window.__ohSeen = []; new MutationObserver(() => { const e = document.getElementById('officialHazards'); window.__ohSeen.push(e.hidden ? '' : e.innerText.slice(0, 80)); }).observe(document.getElementById('officialHazards'), { attributes: true, childList: true, subtree: true }); });
        await o.p.evaluate((l) => window.Ops.setLocation(l), CMH);
        await settled(o.p); await o.p.waitForTimeout(1500);
        const c = await card(o.p), seen = await o.p.evaluate(() => window.__ohSeen.filter(Boolean));
        check(c.hidden && c.h === 0, `Active to quiet (${w}): the card is gone at the quiet point`, JSON.stringify(c));
        check(!seen.length, `Active to quiet (${w}): no placeholder or old warning shown during the switch`, JSON.stringify(seen));
        check(!(await tinted(o.p)).length && !Object.values(await badges(o.p)).some(Boolean), `Active to quiet (${w}): no badges or marked hours remain`);
        check(!o.errors.length, `Active to quiet (${w}): no page errors`, o.errors.join('; '));
        await o.ctx.close();
      }
    }
  }
  /* ---- Severe ---- */
  {
    const o = await open('severe.html', CVG, 'active');
    await ready(o.p, '#officialSpc'); await o.p.waitForTimeout(500);
    const s = await text(o.p, '#officialSpc');
    check(/Official SPC outlook at this location/.test(s), 'Severe: official SPC block');
    const row1 = await o.p.evaluate(() => (document.querySelector('#officialSpc tbody tr') || {}).innerText || '');
    check(/Day 1/i.test(row1) && /Marginal risk \(1 of 5\)/.test(row1) && /Outlook period 7 AM Wed – 7 AM Thu EST/.test(row1), 'Severe: Day 1 Marginal with its valid period', row1);
    check(/experimental and separate/.test(s), 'Severe: says the research probabilities are experimental and separate');
    const order = await o.p.evaluate(() => { const a = document.getElementById('officialSpc'); return ['strip', 'severe-daily', 'severe-research'].every((id) => { const b = document.getElementById(id); return !b || !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING); }); });
    check(order, 'Severe: the official block sits above the experimental sections');
    check(!/Wind Advisory/.test(s), 'Severe: a non-convective advisory is left to Blend');
    check(!(await overflow(o.p)), 'Severe desktop: no sideways scroll');
    await shot(o.p, '#officialSpc', 'severe-spc-cvg');
    check(!o.errors.length, 'Severe: no page errors', o.errors.join('; '));
    await o.ctx.close();
  }
  {
    const o = await open('severe.html', CVG, 'stale', { phone: true });
    await ready(o.p, '#officialSpc'); await o.p.waitForTimeout(500);
    const s = await text(o.p, '#officialSpc'), rows = await o.p.evaluate(() => [...document.querySelectorAll('#officialSpc tbody tr')].map((r) => r.innerText.replace(/\s+/g, ' ')));
    check(/Not confirmed/.test(rows[0] || '') && !/No risk area/.test(rows[0] || ''), 'Unavailable source: Day 1 "Not confirmed", never "no risk"', rows[0]);
    check(/Marginal risk \(1 of 5\)/.test(rows[1] || ''), 'Unavailable source: Day 2 still shows what answered', rows[1]);
    check(rows.some((r) => /Days 4-8/i.test(r) && /Not current/i.test(r)), 'Stale source: expired Day 4-8 files are "Not current"', rows.join(' | '));
    check(!rows.some((r) => /^Day 6/i.test(r)), 'Stale source: the expired Day 6 limit is not shown as current');
    check(/Not refreshed recently: last checked/.test(s), 'Stale answer: says when it was last checked');
    check(!(await overflow(o.p)), 'Severe phone: no sideways scroll');
    await shot(o.p, '#officialSpc', 'severe-spc-stale-phone');
    check(!o.errors.length, 'Severe stale: no page errors', o.errors.join('; '));
    await o.ctx.close();
  }
  await browser.close(); server.close();
  console.log(failed ? failed + ' official hazards check(s) failed' : 'all official hazards checks passed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
