#!/usr/bin/env node
/* Plain-words check (owner criterion 7600658253): someone with no weather background answers "What's coming? When?
   Which part of my event does it affect?" at a glance. For two fixtures, on screen (the planning summary: the decision
   headline and the line under it) and in print (page 1's "What to plan for", read from the PDF's own text; owner correction #76 7710261026), the summary
   names the hazard, a local time window and the part of the event, in short sentences, with no color key needed.
     Paycor race   tests/fixtures/event-outlook-data.js ?cov=full: rain from setup through teardown (synthetic)
     Sawyer Point  the sample event's venue and hours as an own event on the simulated network (tests/fixtures/source-sim.js), with synthetic rain from
                   9 PM to midnight: late in the event and through teardown
   Real page, engines and printing; synthetic weather; fixed clocks. Usage: node tools/event-plain-words-check.js [out-dir] */
'use strict';
const { personal } = require('../tests/fixtures/em-profile.js');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { execFileSync } = require('node:child_process'), { chromium } = require('playwright');
const sim = require('../tests/fixtures/source-sim.js');
const root = path.resolve(__dirname, '..'), out = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'event-plain-words')); fs.mkdirSync(out, { recursive: true });
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const f = path.resolve(root, rel || 'event-beta.html');
  if (!f.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
  try { res.setHeader('Content-Type', f.endsWith('.js') ? 'application/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html'); res.end(fs.readFileSync(f)); } catch { res.writeHead(404).end(); } });
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const CORS = { 'Access-Control-Allow-Origin': '*' }, NOW = Date.parse('2026-11-11T20:30:00Z');
/* synthetic rain in every source for local hours [a, b) of Thu Nov 12 (the sample event's day on this clock) */
const wet = (body, a, b) => { const j = JSON.parse(body), h = j.hourly; if (!h || !h.time) return body;
  h.time.forEach((t, i) => { const hr = +t.slice(11, 13); if (t.slice(0, 10) !== '2026-11-12' || hr < a || hr >= b) return;
    Object.keys(h).forEach((k) => { if (/^precipitation_probability/.test(k)) h[k][i] = 85; else if (/^(precipitation|rain)(_member\d+)?$/.test(k)) h[k][i] = hr === b - 1 ? 0.18 : 0.08; }); });
  return JSON.stringify(j); };
const WIN = /\d(:\d\d)?( [AP]M)?–(\w{3} )?\d{1,2}(:\d\d)? [AP]M|from \d{1,2}(:\d\d)? [AP]M/;
const CASES = [
  { name: 'Paycor race', hazard: /\brain\b/i, phases: ['setup', 'teardown'], clock: '2026-11-25T19:30:00Z',
    route: (base) => async (r) => { const u = new URL(r.request().url()); if (u.origin !== base) return r.fulfill({ status: 200, body: '' });
      if (u.pathname === '/assets/beta-event.js') return r.fulfill({ contentType: 'application/javascript', body: fs.readFileSync(path.join(root, 'tests/fixtures/event-outlook-data.js'), 'utf8') + '\n' + fs.readFileSync(path.join(root, 'assets/beta-event.js'), 'utf8') });
      return r.continue(); }, url: '/event-beta.html?cov=full' },
  { name: 'Sawyer Point', hazard: /\brain\b/i, phases: ['event', 'teardown'], clock: null,
    route: (base) => { const log = []; return async (r) => { const url = r.request().url(), u = new URL(url); if (u.origin === base) return r.continue();
      if (/^(api|ensemble-api)\.open-meteo\.com$|^api\.weather\.gov$/.test(u.hostname)) { const a = await sim.answer(url, { alerts: { features: [] } }, NOW, log).catch(() => null);
        if (!a) return r.fulfill({ status: 404, headers: CORS, body: '' }); if (a.hang) return;
        return r.fulfill({ status: a.status, headers: { ...CORS, ...(a.headers || {}) }, contentType: 'application/json', body: /open-meteo/.test(u.hostname) ? wet(a.body, 21, 24) : a.body }); }
      return r.fulfill({ status: 200, headers: CORS, body: '' }); }; },
    /* the sample event's venue and hours as an own event: the public samples read sample weather, not the network (event-sample-guidance.js) */
    url: '/event-beta.html?e=' + encodeURIComponent(JSON.stringify({ n: 'Riverfront Music Night', v: { name: 'Sawyer Point, Cincinnati, OH', lat: 39.0966, lon: -84.4996 }, z: 'America/New_York',
      t: { setup: '2026-11-12T12:00', start: '2026-11-12T17:00', end: '2026-11-12T22:00', teardown: '2026-11-13T00:00' } })) },
];
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port, browser = await chromium.launch();
  try {
    for (const c of CASES) {
      const L = `${c.name}:`, ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'America/New_York' }), p = await ctx.newPage(), errors = [];
      p.on('pageerror', (e) => errors.push(e.message)); await ctx.route('**/*', c.route(base));
      if (c.clock) await p.clock.install({ time: new Date(c.clock) }); else { await p.clock.install({ time: new Date(NOW - 60000) }); await p.clock.pauseAt(new Date(NOW)); }
      await p.addInitScript(() => { localStorage.setItem('ops_theme', JSON.stringify('light')); localStorage.setItem('beta_analytics_optout', '1'); window.print = () => {}; });
      await p.goto(personal(base + c.url));
      for (let i = 0; i < 300 && !(await p.evaluate(() => document.body.dataset.loaded)); i++) { if (!c.clock) await p.clock.runFor(200); await new Promise((r) => setTimeout(r, 30)); }
      await p.waitForTimeout(400);
      /* on screen: the planning summary (headline + the line under it) */
      const scr = await p.evaluate(() => `${document.getElementById('decision').innerText} ${document.getElementById('leadBody').innerText}`.replace(/\s+/g, ' ').trim());
      check(c.hazard.test(scr) && WIN.test(scr) && c.phases.every((x) => scr.toLowerCase().includes(x)), `${L} the on-screen summary names the hazard, the time window and the part of the event ("${scr.slice(0, 200)}")`);
      check(scr.split(/(?<=\.)\s/).every((x) => x.length <= 140), `${L} the on-screen summary is in short sentences`);
      /* in print: page 1's "What to plan for", from the PDF text */
      await p.emulateMedia({ media: 'print' }); await p.setViewportSize({ width: Math.round(7.4 * 96), height: 1056 }); await p.evaluate(() => window.dispatchEvent(new Event('beforeprint'))); await p.waitForTimeout(300);
      const first = await p.evaluate(() => { const e = document.querySelector('.pv-plan li'); return e ? e.innerText.replace(/\s+/g, ' ').trim() : ''; });
      const pdf = path.join(out, c.name.replace(/\W+/g, '-').toLowerCase() + '.pdf'); await p.pdf({ path: pdf, preferCSSPageSize: true, printBackground: true });
      const t1 = execFileSync('pdftotext', ['-f', '1', '-l', '1', pdf, '-'], { encoding: 'utf8' }).replace(/\s+/g, ' ');
      check(c.hazard.test(first) && WIN.test(first) && c.phases.every((x) => first.toLowerCase().includes(x)) && first.length <= 200, `${L} the printed "What to plan for" line names the hazard, the time window and the part of the event ("${first}")`);
      check(/What to plan for/i.test(t1) && t1.includes(first.slice(0, 40)) && !/Needs attention|Dark bars/.test(t1), `${L} that line is in the PDF text, with no color key to decode`);
      check(!errors.length, `${L} no script errors ${errors.join('; ')}`); await ctx.close();
    }
  } catch (e) { failed++; console.log('FAIL threw: ' + String(e.stack || e).split('\n')[0]); }
  await browser.close(); server.close(); console.log(failed ? `${failed} plain-words checks failed` : 'all plain-words checks passed'); process.exit(failed ? 1 : 0);
})();
