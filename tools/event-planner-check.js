#!/usr/bin/env node
/* The planner's own setup on the Event Manager page and printout (EventPlanner): event-type starting points in the editor,
   the planner's limits marked in plain words on screen and on print page 1, the decide-by time, and heat and cold for
   people. SYNTHETIC weather (tests/fixtures/event-planner-data.js): not a forecast and not a calculation check.
   Cases:
     - each event type, picked in the real editor: limits and schedule filled, marked as starting points (not official
       guidance) with the public guidelines linked, editable, and saved with the event;
     - limits crossed (windy game day), not crossed (quiet), and missing data (no guidance 11 AM–1 PM; a hot day with
       no dew point): missing hours are named, never "inside" or "below" a limit;
     - decide by: ahead, in the final hours, and passed;
     - a heat case (heat index, "heat index only") and a cold case (wind chill);
     - print: still two US Letter pages with no clipping, with the planner lines on page 1.
   Usage: node tools/event-planner-check.js [out-dir] */
'use strict';
const { personal } = require('../tests/fixtures/em-profile.js');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { execFileSync } = require('node:child_process'), { chromium } = require('playwright');
const here = path.resolve(__dirname, '..'), out = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'event-planner')); fs.mkdirSync(out, { recursive: true });
const P = require(path.join(here, 'assets/event-planner.js'));
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const CLOCK = '2026-12-12T14:00:00Z', D = '2026-12-13', TODAY = '2026-12-12'; // 9 AM Saturday at the venue; the fixture's weather is for Sunday
const venue = { name: 'Bank of America Stadium, Charlotte, NC', lat: 35.2258, lon: -80.8528 };
const game = { n: 'Bengals at Panthers', t: { start: `${D}T09:00`, end: `${D}T17:00` }, s: [['Setup', `${D}T09:00`, `${D}T11:30`], ['Gates', `${D}T11:30`, `${D}T13:00`], ['Game', `${D}T13:00`, `${D}T16:30`, { m: 1 }], ['Teardown', `${D}T16:30`, `${D}T17:00`]] };
const lim = (k) => { const { gust, ...rest } = P.kindOf(k).limits; return Object.fromEntries(Object.entries(rest).filter(([, v]) => v != null)); };
const E = (o, g = 25) => '?e=' + encodeURIComponent(JSON.stringify({ v: venue, z: 'America/New_York', g, ...game, ...o }));
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const f = path.resolve(here, rel || 'event-beta.html');
  if (!f.startsWith(here + path.sep)) { res.writeHead(403).end(); return; }
  try { res.setHeader('Content-Type', f.endsWith('.js') ? 'application/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html'); res.end(fs.readFileSync(f)); } catch { res.writeHead(404).end(); } });
const pdfText = (f, pg) => execFileSync('pdftotext', ['-layout', '-f', String(pg), '-l', String(pg), f, '-'], { encoding: 'utf8' });

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port, browser = await chromium.launch();
  const fx = fs.readFileSync(path.join(here, 'tests/fixtures/event-planner-data.js'), 'utf8');
  async function open(q, { width = 1280, height = 900 } = {}) {
    const ctx = await browser.newContext({ viewport: { width, height }, timezoneId: 'America/New_York' }), p = await ctx.newPage(), errors = [];
    p.on('pageerror', (e) => errors.push(e.message)); await p.clock.install({ time: new Date(CLOCK) });
    await p.addInitScript(() => { localStorage.setItem('ops_theme', JSON.stringify('light')); localStorage.setItem('beta_analytics_optout', '1'); window.__printed = 0; window.print = () => { window.__printed++; }; });
    await ctx.route('**/*', (r) => { const u = new URL(r.request().url()); if (u.origin !== base) return r.fulfill({ status: 200, body: '', contentType: u.pathname.endsWith('.js') ? 'application/javascript' : 'text/plain' });
      if (u.pathname === '/assets/beta-event.js') return r.fulfill({ contentType: 'application/javascript', body: fx + '\n' + fs.readFileSync(path.join(here, 'assets/beta-event.js'), 'utf8') }); return r.continue(); });
    await p.goto(personal(`${base}/event-beta.html${q}`)); await p.waitForFunction(() => document.body.dataset.loaded, null, { timeout: 30000 }); await p.waitForTimeout(500);
    return { ctx, p, errors };
  }
  const keys = (p) => p.evaluate(() => { const k = document.getElementById('keys'), rows = {}; let dt = null;
    for (const el of k.children) { if (el.tagName === 'DT') dt = el; else if (dt) rows[dt.textContent.trim()] = { text: el.innerText.replace(/\s+/g, ' ').trim(), tier: dt.dataset.tier || '', data: { ...el.dataset } }; }
    return { rows, order: [...k.querySelectorAll('dt')].map((d) => d.textContent.trim()),
      chips: [...document.querySelectorAll('#phases .bx-phase')].map((c) => [c.querySelector('.nm').firstChild.textContent.trim(), c.querySelector('[data-limchip]') ? c.querySelector('[data-limchip]').textContent : '']) }; });
  async function printOf(p, key) {
    await p.locator('#printTop').click(); await p.waitForTimeout(300);
    await p.emulateMedia({ media: 'print' }); await p.setViewportSize({ width: Math.round(7.4 * 96), height: 1056 }); await p.waitForTimeout(200);
    const d = await p.evaluate(() => { const pv = document.getElementById('printView'), pages = [...pv.querySelectorAll('.pv-page')];
      const vis = (e) => !!e.offsetParent && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden';
      const clipped = [...pv.querySelectorAll('.pv-page *')].filter((e) => vis(e) && e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).overflow !== 'visible').map((e) => e.className || e.tagName).slice(0, 4);
      const pg = pages[0] && pages[0].getBoundingClientRect(), overRight = pg ? [...pv.querySelectorAll('.pv-page *')].filter((e) => vis(e) && e.getBoundingClientRect().width && e.getBoundingClientRect().right > pg.right + 0.5).map((e) => e.className || e.tagName).slice(0, 4) : ['no page'];
      const cut = [...pv.querySelectorAll('.pv-hours2 td')].filter((td) => vis(td) && td.scrollHeight > td.clientHeight + 2).length;
      const over = pages.map((s) => s.scrollHeight > s.clientHeight + 2);
      return { n: pages.length, clipped, overRight, cut, over, planner: [...pv.querySelectorAll('[data-pv="planner"] [data-pl]')].map((x) => [x.dataset.pl, x.textContent.replace(/\s+/g, ' ').trim().replace(/^[^:]+: /, '')]) }; });
    const pdfPath = path.join(out, `${key}.pdf`), pdf = await p.pdf({ path: pdfPath, preferCSSPageSize: true, printBackground: true });
    const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
    const t1 = pdfText(pdfPath, 1).replace(/\s+/g, ' ');
    try { execFileSync('pdftoppm', ['-r', '110', '-png', '-f', '1', '-l', '1', pdfPath, path.join(out, `${key}-page`)]); } catch (e) { check(false, `${key}: page capture (${e.message})`); }
    return { ...d, pages, t1 };
  }
  const twoPages = (pr, L) => check(pr.pages === 2 && pr.n === 2 && !pr.clipped.length && !pr.overRight.length && !pr.cut && !pr.over.some(Boolean),
    `${L} print stays two pages with nothing clipped or cut (pdf pages ${pr.pages}, clipped ${pr.clipped.join(',') || 'none'}, past the right edge ${pr.overRight.join(',') || 'none'}, cut cells ${pr.cut}, page overflow ${pr.over})`);

  try {
    /* ---------- 1. each event type, in the real editor ---------- */
    for (const k of P.KINDS) {
      const L = `type ${k.id}:`, { ctx, p, errors } = await open(E({}) + '&wx=quiet');
      await p.click('#editBtn'); await p.waitForSelector('#editDlg[open]');
      await p.selectOption('#fKind', k.id); await p.waitForTimeout(150);
      const f = await p.evaluate(() => { const v = (id) => document.getElementById(id).value, sh = (id) => !document.getElementById(id).hidden;
        return { gust: v('fGust'), wind: v('fLimWind'), light: v('fLimLight'), rain: v('fLimRain'), heat: v('fLimHeat'), chill: v('fLimChill'), tpl: v('fTpl'), legacy: sh('fLegacy'), slots: document.querySelectorAll('#fSlots .ev-slot').length,
          defNote: document.getElementById('fDefNote').textContent, setup: v('fSetup'), gates: v('fGates'), tear: v('fTear'), kindNote: document.getElementById('fKindNote').textContent, kindNoteShown: sh('fKindNote'), limNote: document.getElementById('fLimNote').innerText,
          links: [...document.querySelectorAll('#fLimNote a')].map((a) => a.href) }; });
      const want = (x) => (x == null ? '' : String(x));
      check(f.gust === want(k.limits.gust) && f.wind === want(k.limits.wind) && f.light === want(k.limits.light) && f.rain === want(k.limits.rain) && f.heat === want(k.limits.heat) && f.chill === want(k.limits.chill),
        `${L} picking "${k.label}" fills its limits (${JSON.stringify(f)})`);
      check(f.kindNoteShown && /Starting points, not official guidance/.test(f.kindNote) && /Starting points, not official guidance/.test(f.limNote) && /supplier rating; there is no single public standard/.test(f.limNote),
        `${L} every default is marked as a starting point, not official guidance; wind limits say there is no single public standard`);
      check(['https://www.weather.gov/safety/lightning', 'https://www.weather.gov/safety/heat-index', 'https://www.weather.gov/safety/cold-wind-chill-chart', 'https://glossary.ametsoc.org/wiki/Rain'].every((u) => f.links.includes(u)),
        `${L} the public guidelines behind the defaults are linked (NWS lightning, heat index, wind chill; AMS rain rates)`);
      if (k.sched.tpl === 'wedding') check(f.tpl === 'wedding' && !f.legacy && f.slots === 3, `${L} the wedding schedule (vendor setup, ceremony, reception) fills the time slots`);
      else { const hm = (m) => { const t = 13 * 60 - m; return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
        check(f.legacy && f.tpl === 'stadium' && f.setup === hm(k.sched.setup) && f.gates === hm(k.sched.gates), `${L} the Setup / Gates / Event / Teardown form fills with the type's offsets (setup ${f.setup}, gates ${f.gates}, teardown ${f.tear})`);
        check(k.id === 'stadium' ? /Standard offsets/.test(f.defNote) : new RegExp(`^From the ${k.label.toLowerCase()} starting point`).test(f.defNote) && !/setup 4 h/.test(f.defNote), `${L} the schedule note names where the times came from ("${f.defNote}")`); }
      /* editable: change one limit, clear another, set a decide-by time, save */
      await p.fill('#fLimHeat', '95'); await p.fill('#fLimRain', ''); await p.fill('#fDecideDate', D); await p.fill('#fDecideTime', '08:00');
      await p.click('#fSave'); await p.waitForFunction(() => !document.getElementById('editDlg').open, null, { timeout: 10000 }); await p.waitForTimeout(600);
      const rec = await p.evaluate(() => JSON.parse(localStorage.getItem('beta_events_v2') || '[]').slice(-1)[0] || null);
      const wantL = { ...lim(k.id), heat: 95 }; delete wantL.rain;
      check(rec && rec.kind === k.id && JSON.stringify(rec.limits) === JSON.stringify(Object.fromEntries(['wind', 'light', 'rain', 'heat', 'chill'].filter((x) => wantL[x] != null).map((x) => [x, wantL[x]]))) && rec.decide === `${D}T08:00` && rec.gust === k.limits.gust,
        `${L} the edited limits, the type and the decide-by time are saved with the event (${JSON.stringify(rec && { kind: rec.kind, gust: rec.gust, limits: rec.limits, decide: rec.decide })})`);
      const K = await keys(p);
      check(!!K.rows['Your limits'] && !!K.rows['Decide by'], `${L} the saved event shows its limits and decide-by rows (${K.order.join(' / ')})`);
      check(!errors.length, `${L} no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
      await ctx.close();
    }

    /* ---------- 2. limits crossed: windy game day, festival limits, decide by tomorrow morning ---------- */
    { const L = 'crossed:', { ctx, p, errors } = await open(E({ k: 'festival', l: lim('festival'), d: `${D}T08:00` }) + '&wx=windy');
      const K = await keys(p), r = K.rows['Your limits'] || { text: '' };
      check(r.data.limits === 'over' && r.tier === 'prepare', `${L} the limits row is marked as reached`);
      check(/Gusts reach your 25 mph tent limit 2–5 PM \(game and teardown\)/.test(r.text), `${L} plain words for the gust limit with hours and parts ("${r.text}")`);
      check(/Sustained wind reaches your 20 mph tent and booth limit 2–5 PM/.test(r.text), `${L} the sustained-wind limit is named with its hours`);
      check(/Lightning possible 12–2 PM \(gates and game\); your 10-mile rule could pause activity/.test(r.text), `${L} lightning is worded as potential against the 10-mile rule, never as a distance forecast`);
      check(!/Rain reaches/.test(r.text) && !/Heat index reaches|Wind chill reaches/.test(r.text), `${L} limits that are not reached are not listed as reached`);
      check(K.order.indexOf('Your limits') < K.order.indexOf('Next check'), `${L} a reached limit sits with the concerns, before Next check (${K.order.join(' / ')})`);
      const chips = Object.fromEntries(K.chips);
      check(/gusts/.test(chips.Game) && /wind, lightning$/.test(chips.Game) && /lightning/.test(chips.Game) && /gusts/.test(chips.Teardown) && !chips.Setup, `${L} one chip on each affected part card (${JSON.stringify(chips)})`);
      const pr = await printOf(p, 'crossed'); const pl = Object.fromEntries(pr.planner);
      check(/Gusts reach your 25 mph tent limit 2–5 PM/.test(pl.limits || '') && /^Sun, Dec 13, 8 AM · last forecast update before then: /.test(pl.decide || ''), `${L} print page 1 carries the limits and decide-by lines (${JSON.stringify(pl)})`);
      check(/Your limits: Gusts reach your 25 mph tent limit/.test(pr.t1) && /Decide by: Sun, Dec 13, 8 AM/.test(pr.t1), `${L} the lines are in the PDF text of page 1`);
      twoPages(pr, L); check(!errors.length, `${L} no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`); await ctx.close(); }

    /* ---------- 3. not crossed ---------- */
    { const L = 'not crossed:', { ctx, p, errors } = await open(E({ k: 'festival', l: lim('festival') }) + '&wx=quiet');
      const K = await keys(p), r = K.rows['Your limits'] || { text: '', data: {} };
      check(r.data.limits === 'ok' && /The forecast stays inside all 6 of your limits/.test(r.text) && !r.tier, `${L} one plain line, not highlighted ("${r.text}")`);
      check(K.order.indexOf('Your limits') > K.order.indexOf('Next check') && K.chips.every(([, c]) => !c), `${L} it sits after Next check and no part card has a chip`);
      check(!K.rows['Heat index'] && !K.rows['Wind chill'] && !K.rows['Decide by'], `${L} no heat, cold or decide-by row when they don't apply`);
      const pr = await printOf(p, 'not-crossed'); twoPages(pr, L); check(!errors.length, `${L} no page errors`); await ctx.close(); }

    /* ---------- 4. missing data ---------- */
    { const L = 'missing:', { ctx, p, errors } = await open(E({ k: 'concert', l: lim('concert') }) + '&wx=missing');
      const r = (await keys(p)).rows['Your limits'] || { text: '' };
      check(/No data for [2-9] of \d+ event hours/.test(r.text) && /not checked, not clear/.test(r.text) && !/stays inside|below your/i.test(r.text), `${L} hours without guidance are named, never inside or below a limit ("${r.text}")`);
      const pr = await printOf(p, 'missing'); check(/not checked, not clear/.test((Object.fromEntries(pr.planner).limits) || ''), `${L} print says the same`); twoPages(pr, L);
      check(!errors.length, `${L} no page errors`); await ctx.close(); }
    { const L = 'missing dew point:', { ctx, p, errors } = await open(E({ k: 'race', l: lim('race') }) + '&wx=heatnodew');
      const K = await keys(p), r = K.rows['Your limits'] || { text: '' }, h = K.rows['Heat index'] || { text: '' };
      check(!/Heat index reaches/.test(r.text) && /heat index/.test(r.text) && /not checked, not clear/.test(r.text), `${L} the heat limit is unknown, not passed ("${r.text}")`);
      check(/Heat index unknown; air temperature up to 9\d°/.test(h.text) && /not a pass/.test(h.text), `${L} the heat row says the heat index is unknown on a hot day ("${h.text}")`);
      check(!errors.length, `${L} no page errors`); await ctx.close(); }

    /* ---------- 5. decide by: ahead, in the final hours, passed ---------- */
    for (const [state, d, re] of [['ahead', `${D}T08:00`, /^Sun, Dec 13, 8 AM Last forecast update before then: [A-Z][\w ]*, about 7(:\d\d)? AM\. For the event, as forecast now: inside your limits\./],
      ['soon', `${TODAY}T12:00`, /^12 PM · about 3 h left Last forecast update before then: .*about 11(:\d\d)? AM\./],
      ['passed', `${TODAY}T08:00`, /^Passed \(Sat, Dec 12, 8 AM\) Forecasts keep updating; use radar, lightning detection and NWS warnings for live calls\./]]) {
      const L = `decide ${state}:`, { ctx, p, errors } = await open(E({ k: 'stadium', l: lim('stadium'), d }) + '&wx=quiet');
      const K = await keys(p), r = K.rows['Decide by'] || { text: '', data: {} };
      check(r.data.decide === state && re.test(r.text), `${L} "${r.text}"`);
      check(K.order.indexOf('Decide by') === K.order.indexOf('Next check') + 1, `${L} the decide-by line sits right under Next check (${K.order.join(' / ')})`);
      if (state === 'soon') check(r.tier === 'monitor', `${L} the final hours are highlighted`);
      if (state === 'ahead') { const pr = await printOf(p, 'decide-ahead'); check(/Decide by: Sun, Dec 13, 8 AM · last forecast update before then/.test(pr.t1), `${L} print page 1 has the one-line decide-by callout`); twoPages(pr, L); }
      check(!errors.length, `${L} no page errors`); await ctx.close();
    }

    /* ---------- 6. heat and cold for people ---------- */
    { const L = 'heat:', { ctx, p, errors } = await open(E({ k: 'race', l: lim('race'), d: `${D}T08:00` }) + '&wx=heat');
      const K = await keys(p), h = K.rows['Heat index'] || { text: '' }, r = K.rows['Your limits'] || { text: '' };
      check(/^Heat index up to 1\d\d° \(NWS (danger|extreme caution)\)/.test(h.text) && /Heat index only: wet-bulb globe temperature needs sun data/.test(h.text), `${L} a compact heat row with the NWS category and "heat index only" ("${h.text}")`);
      check(/Heat index reaches your 80° limit/.test(r.text), `${L} the race heat limit is reached in plain words`);
      check(!K.rows['Wind chill'], `${L} no cold row on a hot day`);
      const pr = await printOf(p, 'heat'); const pl = Object.fromEntries(pr.planner);
      check(/^Heat index up to 1\d\d° .*heat index only \(no WBGT\)/.test(pl.people || '') && /For people: Heat index up to/.test(pr.t1), `${L} print page 1 has the heat line, heat index only (${pl.people})`); twoPages(pr, L);
      check(!errors.length, `${L} no page errors`); await ctx.close(); }
    { const L = 'cold:', { ctx, p, errors } = await open(E({ k: 'festival', l: lim('festival') }) + '&wx=cold');
      const K = await keys(p), c = K.rows['Wind chill'] || { text: '' }, r = K.rows['Your limits'] || { text: '' };
      check(/^Wind chill down to -?\d+°/.test(c.text) && /NWS wind chill/.test(c.text), `${L} a compact wind chill row ("${c.text}")`);
      check(/Wind chill reaches your 20° limit/.test(r.text), `${L} the festival cold limit is reached in plain words`);
      check(!K.rows['Heat index'], `${L} no heat row on a cold day`);
      const pr = await printOf(p, 'cold'); check(/^Wind chill down to/.test(Object.fromEntries(pr.planner).people || ''), `${L} print page 1 has the wind chill line`); twoPages(pr, L);
      check(!errors.length, `${L} no page errors`); await ctx.close(); }

    /* ---------- 7. an event with no planner setup: nothing new shown ---------- */
    { const L = 'no setup:', { ctx, p, errors } = await open(E({}) + '&wx=game');
      const K = await keys(p);
      check(!K.rows['Your limits'] && !K.rows['Decide by'] && !K.rows['Heat index'] && !K.rows['Wind chill'] && K.chips.every(([, c]) => !c), `${L} an event without its own limits shows no new rows (${K.order.join(' / ')})`);
      const pr = await printOf(p, 'no-setup'); check(!pr.planner.length, `${L} and no planner lines in print`); twoPages(pr, L);
      check(!errors.length, `${L} no page errors`); await ctx.close(); }
  } catch (e) { console.log('FAIL ' + (e.stack || e)); failed++; }
  await browser.close(); server.close();
  console.log(failed ? `${failed} event planner checks failed` : 'all event planner checks passed'); process.exit(failed ? 1 : 0);
})();
