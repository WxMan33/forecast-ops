#!/usr/bin/env node
/* Event Manager public samples read sample weather, never the live model services (the free Open-Meteo API is
   non-commercial only). Real page, no fixture: every sample (wedding, festival, the first-run sample, a sample moved to
   another city) on desktop and phone must load a briefing with ZERO requests to any open-meteo.com host or to
   raw.githubusercontent.com, label the weather as sample on the page and in the headers and footers of the print and the image export, and show no
   live forecast map. Your own event (?e=) still asks the live services; its image export credits the NWS grid on the
   commercial profile, and Open-Meteo, marked "not for customers", on the personal one. External requests are answered empty here, so nothing leaves this machine.
   Usage: node tools/event-sample-saved-check.js [screenshot-dir] */
'use strict';
const { personal } = require('../tests/fixtures/em-profile.js');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '..'), out = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'event-sample-saved')); fs.mkdirSync(out, { recursive: true });
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const file = path.resolve(root, rel || 'event-beta.html');
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  const type = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type }); fs.createReadStream(file).pipe(res); });
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, DESK = { viewport: { width: 1280, height: 900 } };
const own = encodeURIComponent(JSON.stringify({ n: 'Lakefront concert', v: { name: 'Millennium Park, Chicago, IL', lat: 41.8826, lon: -87.6226 }, z: 'America/Chicago', t: { start: '2026-11-26T17:00', end: '2026-11-26T22:00' } }));
const CASES = [
  { name: 'wedding sample, desktop', q: '?sample=wedding', dev: DESK },
  { name: 'wedding sample, phone', q: '?sample=wedding', dev: PHONE },
  { name: 'festival sample, phone', q: '?sample=festival', dev: PHONE },
  { name: 'first-run sample (no event saved), desktop', q: '', dev: DESK },
  { name: 'sample moved to another city', q: '?sample=wedding&lat=41.8826&lon=-87.6226&name=Chicago%2C%20IL&tz=America%2FChicago', dev: DESK },
  { name: 'your own event (live services, not a sample)', q: '?e=' + own, dev: DESK, own: true },
];
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port, browser = await chromium.launch();
  try {
    for (const c of CASES) {
      const L = c.name + ':', ctx = await browser.newContext({ ...c.dev, timezoneId: 'America/New_York', acceptDownloads: true }), p = await ctx.newPage(), errors = [], om = [], gh = [];
      await ctx.addInitScript(() => { localStorage.setItem('beta_analytics_optout', '1'); window.print = () => {};
        window.__texts = []; const f = CanvasRenderingContext2D.prototype.fillText; CanvasRenderingContext2D.prototype.fillText = function (t, ...a) { window.__texts.push(String(t)); return f.call(this, t, ...a); }; });
      await ctx.route('**/*', (r) => { const u = new URL(r.request().url());
        if (/(^|\.)open-meteo\.com$/.test(u.hostname)) { om.push(u.hostname + u.pathname); return r.fulfill({ status: 429, contentType: 'application/json', body: '{"error":true,"reason":"blocked in this check"}' }); }
        if (u.hostname === 'raw.githubusercontent.com') gh.push(u.pathname);
        if (u.origin !== base) return r.fulfill({ status: 200, body: '', contentType: 'text/plain' }); return r.continue(); });
      p.on('pageerror', (e) => errors.push(e.message)); await p.clock.install({ time: new Date('2026-11-25T14:00:00Z') });
      await p.goto(personal(base + '/event-beta.html' + c.q)); await p.waitForTimeout(c.own ? 4000 : 0);
      if (c.own) { check(om.length > 0, `${L} still asks the live forecast service (${om.length} requests)`); await ctx.close(); continue; }
      await p.waitForFunction(() => document.body.dataset.loaded, null, { timeout: 30000 }).catch(() => errors.push('never loaded')); await p.waitForTimeout(800);
      const d = await p.evaluate(() => { const t = (s) => (document.querySelector(s) || {}).textContent || '';
        return { decision: t('#decision'), main: document.querySelector('main').innerText, foot: t('#foot'), map: t('#map'), hscroll: document.documentElement.scrollWidth > innerWidth + 1 }; });
      check(!errors.length, `${L} no page errors ${errors.join(' | ')}`);
      check(om.length === 0, `${L} zero requests to open-meteo.com${om.length ? ' (' + [...new Set(om)].slice(0, 4).join(', ') + ')' : ''}`);
      check(gh.length === 0, `${L} zero requests to raw.githubusercontent.com`);
      check(d.decision && !/could not be loaded|Reading the guidance|slow to answer/i.test(d.decision), `${L} a briefing headline: "${d.decision}"`);
      check(/sample weather \(not a forecast\)/.test(d.main), `${L} the page says the weather is sample, not a forecast`);
      check(/Sample weather, not a forecast/.test(d.foot) && !/Open-Meteo/.test(d.foot), `${L} the page footer credits sample weather, not Open-Meteo`);
      check(/not for sample weather/.test(d.map), `${L} no live forecast map on sample weather`);
      check(await p.evaluate(() => document.getElementById('secMapH').textContent) === 'Forecast radar', `${L} the map heading names no model on sample weather`);
      check(!d.hscroll, `${L} no sideways scroll`);
      /* no part of a sample reads as real model output (heads-up#76, ws2): the sources panel, the source count, the blend line,
         "How this briefing is built", the source-age table and the totals' range name no model and count no model source */
      { const m = await p.evaluate(() => { const t = (s) => (document.querySelector(s) || {}).textContent || ''; document.querySelectorAll('#detail details, #detailBody details').forEach((x) => (x.open = true));
          return { src: t('#sourceCoverage'), note: t('#sourcesNote'), blend: t('#blendLine'), body: t('#detailBody'), dash: t('#evDash'), ens: !!document.getElementById('ensDetail') }; });
        const MODELS = /\b(GFS|ECMWF|NBM|HRRR|RRFS|ICON|GEM|UKMO)\b|model sources? (available|returned)|of \d+ (model )?sources/;
        check(/^Sample weather/.test(m.src) && /No model sources were used/.test(m.src) && !MODELS.test(m.src), `${L} sources panel: "Sample weather", no model named (${m.src.slice(0, 90)})`);
        check(m.note === 'sample weather', `${L} the sources heading says "sample weather" (${m.note})`);
        check(/^Sample weather, made up/.test(m.blend) && !/Model blend|Sample weather.*Sample weather/.test(m.blend) && !MODELS.test(m.blend), `${L} blend line says sample weather (${m.blend.slice(0, 80)})`);
        check(/made up to show how a briefing reads/.test(m.body) && !/model blend \(/i.test(m.body) && !MODELS.test(m.body) && !/Sources and how recent/.test(m.body) && !m.ens, `${L} "How this briefing is built" says sample weather; no source-age table, no ensemble section`);
        check(!/Range across models/.test(m.dash), `${L} totals never say "Range across models"${/Range across sample rows/.test(m.dash) ? ' (says "sample rows")' : ''}`); }
      await p.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
      const pv = await p.evaluate(() => document.getElementById('printView').innerText);
      const ph = await p.evaluate(() => ({ iss: [...document.querySelectorAll('#printView .pv-iss')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()), titles: [...document.querySelectorAll('#printView .pv-title, #printView h1')].map((e) => e.textContent) }));
      check(/Sample weather to show how a briefing reads: not a forecast/.test(pv) && !/Open-Meteo/.test(pv), `${L} print says sample weather and doesn't credit Open-Meteo`);
      /* the headers, not only the footers: a cropped or copied page must still read as sample weather */
      check(ph.iss.length >= 2 && ph.iss.every((x) => /^Sample weather\s*Not a forecast$/.test(x)) && !/Forecast issued/.test(pv), `${L} both print headers say "Sample weather, not a forecast", no issue time (${JSON.stringify(ph.iss)})`);
      check(ph.titles.length >= 1 && ph.titles.some((x) => /\(sample\)/.test(x)), `${L} the printed name keeps "(sample)" (${JSON.stringify(ph.titles)})`);
      await p.evaluate(() => { const m = document.getElementById('shareMenu'); if (m) m.open = true; });
      const dl = await Promise.all([p.waitForEvent('download', { timeout: 20000 }), p.click('#shareImage')]).then(([x]) => x).catch(() => null);
      const texts = await p.evaluate(() => window.__texts.join(' | '));
      check(!!dl && /Sample weather, not a forecast/.test(texts) && !/Open-Meteo/.test(texts), `${L} the image export says sample weather`);
      check(!!dl && /\| Sample weather \| Not a forecast \|/.test(' | ' + texts + ' | ') && !/Forecast updated/.test(texts), `${L} the image header says "Sample weather / Not a forecast", no forecast time`);
      check(!!dl && /\(sample\)/.test(texts) && !/Model guidance · not an official forecast/.test(texts), `${L} the image title keeps "(sample)", like print, and drops the model-guidance note under the sample stamp`);
      if (dl) await dl.saveAs(path.join(out, c.name.replace(/[^a-z0-9]+/gi, '-') + '.png'));
      await p.screenshot({ path: path.join(out, c.name.replace(/[^a-z0-9]+/gi, '-') + '-screen.png') });
      await ctx.close();
    }
    /* the image footer of a real (non-sample) briefing: the credit for each profile, drawn with the same function */
    const ctx = await browser.newContext(DESK), p = await ctx.newPage(); await p.goto(personal(base + '/event-beta.html?sample=wedding')); await p.waitForFunction(() => window.EventTvExport && window.__lastHourly !== undefined || window.EventTvExport, null, { timeout: 15000 });
    const foot = await p.evaluate(() => { const texts = []; const f = CanvasRenderingContext2D.prototype.fillText; CanvasRenderingContext2D.prototype.fillText = function (t, ...a) { texts.push(String(t)); return f.call(this, t, ...a); };
      const src = window.EventTvExport.draw.toString(); return /NWS forecast grid\$\{d\.noaaCredit \? ` and \$\{d\.noaaCredit\}` : d\.noaa \? ` and NOAA \$\{d\.noaa\}` : ""\} \(\$\{d\.noaaLicence \|\| "public domain"\}\)/.test(src) && /Personal profile, not for customers: NOAA\/NWS and Open-Meteo \(non-commercial\)/.test(src) ? 'credit present' : 'missing'; });
    check(foot === 'credit present', 'a real briefing\'s image footer credits the NWS grid (commercial) or Open-Meteo marked not for customers (personal)');
    await ctx.close();
  } finally { await browser.close(); server.close(); }
  console.log(failed ? `${failed} sample-weather checks failed` : 'all sample-weather checks passed'); process.exit(failed ? 1 : 0);
})();
