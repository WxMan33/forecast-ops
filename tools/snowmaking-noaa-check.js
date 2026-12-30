#!/usr/bin/env node
/* Offline browser check of the Snowmaking resort screen on NOAA's own point files (assets/snowmaking-noaa.js), with the
   real files of 2026-12-28 00Z (tests/fixtures/snowmaking) and the page clock fixed at 04:00Z:
   - as published today (the resort isn't on the NBM site list): HRRR to 48 h; the run board's nights after that read
     "Beyond NOAA guidance"; the source line, Data and Pressure say so;
   - with an NBM entry at the resort (standing in for its site-list entry): HRRR then NBM to 7 days, no night beyond, the
     models table names HRRR and NBM, NBM hours use the labelled standard-atmosphere pressure;
   - phone layout: the run board doesn't overflow;
   - a stale HRRR run (clock 13 h later) is not used: the page falls back to the Blend path, which is offline here, and
     shows its unavailable state with the reason;
   - no page errors. Outside requests are refused.
   Usage: node tools/snowmaking-noaa-check.js [dir for screenshots] */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '..'), out = process.argv[2] && path.resolve(process.argv[2]);
if (out) fs.mkdirSync(out, { recursive: true });
const FX = path.join(root, 'tests/fixtures/snowmaking'), HRRR = fs.readFileSync(path.join(FX, 'hrrr-demo-2026122800.json'), 'utf8');
const NBM = fs.readFileSync(path.join(FX, 'nbm-cvg-2026122800.json'), 'utf8');
const NBM_AT_RESORT = (() => { const j = JSON.parse(NBM); Object.assign(j.points[0], { id: 'demo-a', lat: 39.14717, lon: -84.88726 }); return JSON.stringify(j); })();
const serve = () => http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const file = path.resolve(root, rel || 'index.html');
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404).end(); return; }
  const type = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' }[path.extname(file)] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type }); fs.createReadStream(file).pipe(res); });
let failed = 0, passed = 0; const check = (ok, name, detail) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || detail === undefined ? '' : ' :: ' + JSON.stringify(detail))); if (ok) passed++; else failed++; };
const T0 = Date.parse('2026-12-28T04:00:00Z');

/* parity S6 (heads-up#84 8205523411): the commercial profile and the Region tab on NOAA's file. The Region file here is the
   real HRRR file with demo-a's values copied to every 1° cell (the fixture holds only the two demo points) */
const NOT_CLEARED = (j) => JSON.stringify({ ...JSON.parse(j), license: 'CC-BY-NC-4.0' });
const REGION = (() => { const j = JSON.parse(HRRR), a = j.points.find((x) => x.id === 'demo-a');
  for (let lat = 37; lat <= 46; lat++) for (let lon = -88; lon <= -80; lon++) j.points.push({ ...a, id: `cell-${lat}-${-lon}`, lat, lon });
  j.synthetic = 'every 1° cell copies demo-a, for tools/snowmaking-noaa-check.js'; return JSON.stringify(j); })();
async function screen(browser, base, query, { hrrr = HRRR, nbm = NBM } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } }), page = await ctx.newPage(), errors = [], outside = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.clock.setFixedTime(new Date(T0));
  await page.route('**/*', (r) => { const u = r.request().url();
    if (u.includes('/feeds/points/hrrr-snowmaking-region.json')) return r.fulfill({ body: hrrr, contentType: 'application/json' });
    if (u.includes('/feeds/points/nbm-sites.json')) return r.fulfill({ body: nbm, contentType: 'application/json' });
    if (/\/feeds\/points\/(gfs|ifs)-sites\.json/.test(u)) return r.fulfill({ status: 404, body: '' });
    if (u.startsWith(base)) return r.continue(); outside.push(u); return r.abort(); });
  await page.goto(base + '/snowmaking.html?' + query); await page.waitForSelector('body[data-ready]', { timeout: 30000 }); await page.waitForTimeout(300);
  const got = await page.evaluate(() => { const tx = (s) => ((document.querySelector(s) || {}).textContent || '').replace(/\s+/g, ' ').trim();
    return { ready: document.body.dataset.ready, profile: document.documentElement.dataset.profile || null, source: tx('#smSource'), head: tx('#smHead'), why: tx('#smHead [data-error]'), region: tx('#smRegion') }; });
  await ctx.close(); return { ...got, errors, openMeteo: outside.filter((u) => /open-meteo\.com/.test(u)), outside };
}
/* parity S2: the real GFS and IFS files' CVG entry (main 82ceb9a8, trimmed), moved onto the resort and shifted 48 h earlier
   to line up with the HRRR fixture (synthetic placement, real values). Every other case answers 404 for them */
const SHIFTED = (f) => { const j = JSON.parse(fs.readFileSync(path.join(FX, f), 'utf8')), d = (s) => new Date(Date.parse(s) - 48 * 3600e3).toISOString().slice(0, 16) + 'Z';
  j.cycle = new Date(Date.parse(j.cycle) - 48 * 3600e3).toISOString(); j.times = j.times.map(d); Object.assign(j.points[0], { id: 'demo-a', lat: 39.14717, lon: -84.88726 });
  Object.values(j.points[0].members.deterministic.intervals || {}).forEach((ws) => ws.forEach((w) => { w.s = d(w.s); w.e = d(w.e); })); return JSON.stringify(j); };
const GFS_AT = SHIFTED('gfs-cvg-2026122918.json'), IFS_AT = SHIFTED('ifs-cvg-2026122912.json');
async function view(browser, base, { nbm, gfs = null, ifs = null, at = T0, phone = false, shot = null }) {
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.clock.setFixedTime(new Date(at));
  await page.route('**/*', (r) => { const u = r.request().url();
    if (u.includes('/feeds/points/hrrr-snowmaking-region.json')) return r.fulfill({ body: HRRR, contentType: 'application/json' });
    if (u.includes('/feeds/points/nbm-sites.json')) return r.fulfill({ body: nbm, contentType: 'application/json' });
    if (u.includes('/feeds/points/gfs-sites.json')) return gfs ? r.fulfill({ body: gfs, contentType: 'application/json' }) : r.fulfill({ status: 404, body: '' });
    if (u.includes('/feeds/points/ifs-sites.json')) return ifs ? r.fulfill({ body: ifs, contentType: 'application/json' }) : r.fulfill({ status: 404, body: '' });
    return u.startsWith(base) ? r.continue() : r.abort(); });
  await page.goto(base + '/snowmaking.html?site=perfect-north'); await page.waitForSelector('body[data-ready]', { timeout: 30000 }); await page.waitForTimeout(500);
  const got = await page.evaluate(() => { const tx = (s) => (document.querySelector(s) || {}).textContent || '';
    const srcRow = [...document.querySelectorAll('#smTimeline tr')].find((r) => /Source/.test(r.textContent));
    const ol = document.querySelector('.sm-nights');
    return { ready: document.body.dataset.ready, source: tx('#smSource'), head: tx('#smHead'),
      nights: [...document.querySelectorAll('.sm-night')].map((n) => ({ status: n.dataset.status, text: n.textContent.replace(/\s+/g, ' ').trim() })),
      note: tx('#smNights .sm-note'), models: [...document.querySelectorAll('.sm-mtable tbody th')].map((t) => t.textContent.trim()),
      tl: srcRow ? [...new Set([...srcRow.querySelectorAll('td')].map((t) => t.textContent))] : [],
      data: tx('#smDetails p'), details: tx('#smDetails'), dirRuns: [...document.querySelectorAll('[data-dir-runs] li')].map((li) => [li.dataset.dirRun, li.textContent.replace(/\s+/g, ' ').trim()]), credit: (window.OpsData || {}).ECMWF_CREDIT || '', mline: tx('#smModels .sm-mline'), pressure: tx('#smDetails p[data-pressure]'), overflow: ol ? ol.scrollWidth - ol.clientWidth : null, docOverflow: document.documentElement.scrollWidth - innerWidth }; });
  if (shot && out) await page.screenshot({ path: path.join(out, shot), fullPage: true });
  await ctx.close(); return { ...got, errors };
}

(async () => {
  const srv = serve(); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + srv.address().port;
  const browser = await chromium.launch();
  try {
    const a = await view(browser, base, { nbm: NBM, shot: 'noaa-hrrr-only.png' });
    check(a.ready === '1' && !a.errors.length, 'today: page ready, no page errors', a.errors);
    check(/^NOAA HRRR, read directly, not your Blend · HRRR run /.test(a.source) && !/NBM/.test(a.source), 'today: source line names HRRR only', a.source);
    check(a.nights.length === 7 && a.nights.slice(2).every((n) => n.status === 'beyond' && /Beyond NOAA guidance/.test(n.text)), 'today: nights 3-7 read "Beyond NOAA guidance"', a.nights.map((n) => n.status));
    check(a.nights.slice(0, 2).every((n) => n.status !== 'beyond'), 'today: tonight and tomorrow night have a forecast', a.nights.map((n) => n.status));
    check(/HRRR, 48 h\): this resort isn't on the NBM point list yet/.test(a.note), 'today: the run board says why guidance stops', a.note);
    check(a.tl.join() === 'HRRR', 'today: every timeline hour is HRRR', a.tl);
    check(/HRRR, with wet bulb from its temperature, dew point and surface pressure/.test(a.data) && /isn't on the NBM point list yet/.test(a.data), 'today: Data paragraph', a.data);
    check(/No standard-atmosphere hours/.test(a.pressure), 'today: Pressure paragraph', a.pressure);

    const b = await view(browser, base, { nbm: NBM_AT_RESORT, shot: 'noaa-hrrr-nbm.png' });
    check(b.ready === '1' && !b.errors.length, 'with NBM: page ready, no page errors', b.errors);
    check(/^NOAA HRRR then NBM, read directly · |^NOAA HRRR then NBM, read directly, not your Blend · HRRR run .* · NBM run /.test(b.source), 'with NBM: source line names both runs', b.source);
    check(b.nights.length === 7 && b.nights.every((n) => n.status !== 'beyond'), 'with NBM: all seven nights have a forecast', b.nights.map((n) => n.status));
    check(/NOAA guidance runs to .* \(NBM, 7 days\)/.test(b.note), 'with NBM: the run board says how far guidance runs', b.note);
    check(b.models[0] === 'NOAA (HRRR, then NBM)' && b.models.includes('HRRR') && b.models.includes('NBM'), 'with NBM: models table names the NOAA blend, HRRR and NBM', b.models);
    check(b.tl.join() === 'HRRR,NBM', 'with NBM: the 72 h timeline shows HRRR, then NBM', b.tl);
    check(/standard atmosphere at 520 ft \(994 hPa\), the USGS 3DEP elevation at the forecast point/.test(b.pressure), 'with NBM: Pressure paragraph labels the standard atmosphere at the USGS elevation', b.pressure);
    check(/drawn straight from one to the next/.test(b.data) && /never split into hours/.test(b.data), 'with NBM: Data paragraph explains 3-hour steps', b.data);

    const p = await view(browser, base, { nbm: NBM, phone: true, shot: 'noaa-hrrr-only-phone.png' });
    check(p.ready === '1' && !p.errors.length && p.docOverflow <= 0, 'phone: ready, no page errors, no sideways scroll', { errors: p.errors, docOverflow: p.docOverflow });

    const s = await view(browser, base, { nbm: NBM_AT_RESORT, at: T0 + 13 * 3600e3 });
    check(s.ready === 'error' && !s.errors.length, 'stale HRRR run: not used; the offline Blend fallback shows the unavailable state', { ready: s.ready, errors: s.errors });

    /* parity S2: GFS and ECMWF IFS in the per-model timing and the Details, for comparison only; ECMWF credited only when used */
    const m = await view(browser, base, { nbm: NBM_AT_RESORT, gfs: GFS_AT, ifs: IFS_AT, shot: 'noaa-compare.png' });
    check(m.ready === '1' && !m.errors.length && m.models[0] === 'NOAA (HRRR, then NBM)' && m.models.includes('GFS') && m.models.includes('ECMWF IFS') && m.tl.join() === 'HRRR,NBM',
      'S2: the models table adds GFS and ECMWF IFS; the timeline is still HRRR, then NBM', { models: m.models, tl: m.tl, errors: m.errors });
    /* here GFS and IFS find a run two nights before NBM's: the line names the days, never "start 1 AM – 2 AM" */
    check(/^Models differ: start Mon \d+\u202fAM – Wed \d+\u202fAM, end Mon \d+\u202f[AP]M – Wed \d+\u202f[AP]M/.test(m.mline), 'S2: "models differ" names the days when the runs fall on different nights', m.mline);
    check(/For comparison only, not in these hours: GFS \(to [A-Z][a-z]{2}, [A-Z][a-z]{2} \d+, \d+ [AP]M E[SD]T\) and ECMWF IFS \(to [A-Z][a-z]{2}, [A-Z][a-z]{2} \d+, \d+ [AP]M E[SD]T\)/.test(m.data) && /^ECMWF open data: © ECMWF, CC BY 4\.0, /.test(m.credit) && m.details.includes(m.credit) && /GFS and ECMWF IFS, compared only, use the same standard-atmosphere pressure/.test(m.details),
      'S2: Details say GFS and IFS are compared only, their pressure, and credit ECMWF', m.details.slice(0, 600));
    check(!/© ECMWF|CC BY/.test(b.details) && /Not compared: GFS \(the GFS file didn't load \(HTTP 404\)\); ECMWF IFS \(the ECMWF IFS file didn't load \(HTTP 404\)\)/.test(b.data), 'S2: without IFS, no ECMWF credit; the files not compared are named', b.data.slice(-300));
    /* parity option C: Details list which models' wind directions agreed, hour by hour, over the next 72 h */
    check(/Wind direction\. Each hour's direction is the equal-weight average/.test(m.details) && m.dirRuns.length > 0 && m.dirRuns.some(([k, t]) => k === 'agree' && /HRRR, GFS and ECMWF IFS agree \(at most \d+° from their average\)/.test(t))
      && m.dirRuns.every(([k]) => ['agree', 'disagree', 'one', 'none', 'calm'].includes(k)), 'option C: Details list the models that agreed on wind direction, hour by hour', m.dirRuns.slice(0, 4));
    check(b.dirRuns.length > 0 && !b.dirRuns.some(([, t]) => /GFS|IFS/.test(t)), 'option C: without GFS and IFS files, only HRRR and NBM appear', b.dirRuns.slice(0, 3));
    /* feed path (heads-up#84): on a preview host (no feeds/ there) both files are read from the main Pages site, through
       OpsData.pointsUrl; the page itself is served from this checkout under the preview's address */
    { const PREVIEW = 'https://forecast-ops-beta.pages.dev', MAIN = 'https://wxman33.github.io/forecast-ops/feeds/points/';
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } }), page = await ctx.newPage(), asked = [], errors = [];
      page.on('pageerror', (e) => errors.push(String(e))); await page.clock.setFixedTime(new Date(T0));
      await page.route('**/*', (r) => { const u = r.request().url();
        if (u.startsWith(MAIN)) { asked.push(u.slice(MAIN.length)); return r.fulfill({ body: /hrrr-snowmaking-region/.test(u) ? HRRR : NBM, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' } }); }
        if (u.startsWith(PREVIEW + '/')) { const rel = decodeURIComponent(new URL(u).pathname).replace(/^\//, ''), f = path.resolve(root, rel);
          if (/^feeds\//.test(rel) || !f.startsWith(root + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { asked.push('preview:' + rel); return r.fulfill({ status: 404, body: '' }); }
          return r.fulfill({ path: f }); }
        return r.abort(); });
      await page.goto(PREVIEW + '/snowmaking.html?site=perfect-north'); await page.waitForSelector('body[data-ready]', { timeout: 30000 });
      const pv = await page.evaluate(() => ({ ready: document.body.dataset.ready, source: (document.querySelector('#smSource') || {}).textContent || '' }));
      check(pv.ready === '1' && /^NOAA HRRR, read directly/.test(pv.source) && asked.includes('hrrr-snowmaking-region.json') && asked.includes('nbm-sites.json') && !asked.some((a) => /^preview:feeds/.test(a)) && !errors.length,
        'preview host: both feeds come from the main Pages site, none from the preview', { ...pv, asked, errors });
      await ctx.close(); }
    /* S6: the commercial profile (main's ?data=commercial, OpsData.commercial) on the resort screen: NOAA's files are used,
       their licence is checked, and nothing reaches Open-Meteo, even when the files can't be used */
    const c = await screen(browser, base, 'site=perfect-north&data=commercial');
    check(c.ready === '1' && /^NOAA HRRR, read directly/.test(c.source) && !c.openMeteo.length && !c.errors.length, 'commercial: the resort screen runs on NOAA\'s files, no Open-Meteo request', c);
    const cx = await screen(browser, base, 'site=perfect-north&data=commercial', { hrrr: NOT_CLEARED(HRRR) });
    check(cx.ready === 'error' && /Forecast unavailable/.test(cx.head) && /isn't cleared for commercial use/.test(cx.why) && !cx.openMeteo.length && !cx.errors.length,
      'commercial: a file not cleared for commercial use is refused, with the reason; no Open-Meteo request', { ready: cx.ready, why: cx.why, om: cx.openMeteo });
    const px = await screen(browser, base, 'site=perfect-north', { hrrr: NOT_CLEARED(HRRR) });
    check(px.ready === '1' && /^NOAA HRRR, read directly/.test(px.source), 'personal: the same file is used (the licence gate is the commercial profile\'s)', { ready: px.ready, source: px.source });
    /* S6: the Region tab on NOAA's file */
    const g = await screen(browser, base, 'site=region', { hrrr: REGION });
    check(g.ready === '1' && /Favorable in \d+% of the region/.test(g.region) && /NOAA HRRR, read directly/.test(g.source) && !g.openMeteo.length && !g.errors.length,
      'Region: scored from NOAA\'s HRRR file, no Open-Meteo request', { ready: g.ready, region: g.region.slice(0, 120), source: g.source, om: g.openMeteo });
    const gx = await screen(browser, base, 'site=region&data=commercial', { hrrr: NOT_CLEARED(REGION) });
    check(gx.ready === 'error' && /Forecast unavailable/.test(gx.region) && /isn't cleared for commercial use/.test(gx.region) && !gx.openMeteo.length,
      'Region, commercial: a file not cleared for commercial use is refused, with the reason; no Open-Meteo request', { ready: gx.ready, region: gx.region.slice(0, 200) });
  } finally { await browser.close(); srv.close(); }
  console.log(failed ? `not ok - snowmaking NOAA check: ${failed} failed, ${passed} passed` : `ok - snowmaking NOAA check (${passed})`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
