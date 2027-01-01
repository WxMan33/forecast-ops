#!/usr/bin/env node
/* Severe, public page: the dashboard layout (P1 restore, heads-up#84 8241141249) built from the shared pieces in
   assets/dash-ui.js. Layout only: the official SPC card is unchanged and kept apart; the guidance summary and the 72-hour
   strip use the NBM thunder card's own values (NbmThunder.read / peak / tierOf). Checks, on a SYNTHETIC NBM point file and
   a synthetic NWS answer (every other outside request refused, nothing reaches a provider):
   - columns on the NBM windows' own edges: every NBM row touches exactly one column, so no value is shown twice;
   - a freshness chip for the NBM run, which says STALE or MISSING rather than going quiet;
   - the official card and the guidance summary side by side on a wide screen, stacked on a phone, in separate boxes;
   - the next-24-h peak with its tier word; 12 six-hour columns over 72 h coloured by tier, ended (never coloured, never
     zero) past the NBM's last step;
   - a stale run, a missing file and a venue no point file covers each say so in every piece, never an all-clear;
   - the private opt-in (?data=personal) keeps its own layout; no Open-Meteo request on the public page; no page errors.
   Usage: node tools/severe-dash-check.js [screenshot dir] */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '..'), shots = process.argv[2] || null;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''), f = path.resolve(root, rel || 'index.html');
  if (!f.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, b) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); res.end(b); });
});
let failed = 0;
const check = (ok, name, detail = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || !detail ? '' : ' — ' + detail)); if (!ok) failed++; };
const H = 3600e3, iso = (ms) => new Date(ms).toISOString().replace(/:00\.000Z$/, 'Z');
const CVG = 'lat=39.0446&lon=-84.6723&name=CVG%20airport', NYC = 'lat=40.7128&lon=-74.006&name=New%20York';

/* SYNTHETIC nbm-sites.json at CVG: hourly for 36 h from the cycle (a peak of 55% at hour 10), then four 3 h windows; the
   run ends 48 h after the cycle, so the last columns of a 72 h strip are past its end */
function nbmFile({ cycle = Math.floor(Date.now() / H) * H - 2 * H, aligned = true, spike = null } = {}) {
  const hrs = 36, times = [], hv = [];
  for (let i = 0; i < hrs; i++) { times.push(iso(cycle + i * H)); hv.push(spike && i === spike.i ? spike.v : i === 10 ? 55 : i < 6 ? 0 : i < 20 ? 12 : 30); }
  /* real NBM 3 h windows end on 3-hourly UTC times (as the live file does); aligned: false starts them 1 h off, to test a
     window that would cross a column edge */
  const end = cycle + hrs * H, w0 = aligned ? Math.ceil(end / (3 * H)) * 3 * H : Math.ceil(end / (3 * H)) * 3 * H + H;
  const iv = [8, 26, 60, 0].map((v, k) => ({ s: iso(w0 + k * 3 * H), e: iso(w0 + (k + 1) * 3 * H), v }));
  return { schema: 2, cycle: iso(cycle), generatedAt: iso(cycle + H), units: { thunder_probability: '%', temperature_2m: 'degC' }, times,
    points: [{ id: 'cvg', lat: 39.04456, lon: -84.67229, members: { deterministic: { hourly: { thunder_probability: hv, temperature_2m: hv.map(() => 5) }, intervals: { thunder_probability: iv } } } }] };
}
function nws(u) {
  const t0 = Math.floor(Date.now() / H) * H, upd = new Date(Date.now() - H).toISOString();
  if (u.pathname.startsWith('/alerts')) return { type: 'FeatureCollection', features: [] };
  if (u.pathname.startsWith('/points/')) return { properties: { gridId: 'ILN', gridX: 36, gridY: 37, timeZone: 'America/New_York', forecastZone: 'https://api.weather.gov/zones/forecast/KYZ091',
    forecast: 'https://api.weather.gov/gridpoints/ILN/36,37/forecast', forecastHourly: 'https://api.weather.gov/gridpoints/ILN/36,37/forecast/hourly', forecastGridData: 'https://api.weather.gov/gridpoints/ILN/36,37',
    relativeLocation: { properties: { city: 'Hebron', state: 'KY' } } } };
  if (/\/forecast(\/hourly)?$/.test(u.pathname)) return { properties: { updateTime: upd, periods: [] } };
  return { properties: { updateTime: upd, validTimes: `${new Date(t0).toISOString()}/P7D` } };
}

async function open(browser, base, query, file, viewport = { width: 1366, height: 900 }, shot = null, init = null, clockAt = null) {
  const ctx = await browser.newContext({ viewport, serviceWorkers: 'block' }), p = await ctx.newPage(), om = [], errors = [];
  if (init) await ctx.addInitScript(init);
  if (clockAt != null) { await p.clock.install({ time: new Date(clockAt - 60000) }); await p.clock.pauseAt(new Date(clockAt)); }
  p.on('pageerror', (e) => errors.push(String(e)));
  await ctx.route('**/*', (rt) => {
    const u = new URL(rt.request().url());
    if (/\/feeds\/points\/nbm-sites\.json$/.test(u.pathname)) return file === 404 ? rt.fulfill({ status: 404, body: '' }) : rt.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(file) });
    if (u.origin === base) return rt.continue();
    if (/open-meteo\.com$/.test(u.hostname)) om.push(u.pathname);
    if (u.hostname === 'api.weather.gov') return rt.fulfill({ status: 200, contentType: 'application/geo+json', body: JSON.stringify(nws(u)) });
    return rt.abort();
  });
  await p.goto(`${base}/severe.html?${query}`);
  await p.waitForFunction(() => { const r = document.getElementById('nbmSevereLine'); return r && !/^Loading/.test(r.textContent); }, null, { timeout: 15000 }).catch(() => {});
  await p.waitForTimeout(800);
  const v = await p.evaluate(() => {
    const vis = (el) => !!(el && el.offsetParent), box = (el) => { if (!vis(el)) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
    const t = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
    const chips = [...document.querySelectorAll('#dashFresh .chip')].map((c) => ({ state: c.dataset.state, text: t(c) }));
    const row = document.querySelector('#nbmSevereRows .dash-row');
    const cells = [...document.querySelectorAll('#dashStripBody .dash-srow .strip-cell')].map((c) => ({ cls: c.className.replace('strip-cell', '').trim(), bg: c.style.background, title: c.title }));
    const off = document.getElementById('officialSpc'), nbm = document.getElementById('nbmSevere');
    return { freshShown: vis(document.getElementById('dashFresh')), chips, row: row ? { state: row.dataset.state, text: t(row) } : null,
      stripShown: vis(document.getElementById('dashStrip')), cells, ticks: [...document.querySelectorAll('#dashStripBody .dash-tick')].map(t),
      legend: [...document.querySelectorAll('#dashStripLegend > span')].map((x) => ({ text: t(x), sw: (x.querySelector('i') || {}).className || '', bg: x.querySelector('i') ? getComputedStyle(x.querySelector('i')).backgroundColor : '' })),
      line: t(document.getElementById('nbmSevereLine')), visTicks: [...document.querySelectorAll('#dashStripBody .dash-tick')].filter((x) => getComputedStyle(x).visibility !== 'hidden').map(t), offBox: box(off), nbmBox: box(nbm), offHidden: off ? off.hidden : null,
      sharedOfficial: !!document.querySelector('[data-dash="official"]'),
      guidanceInOfficial: !!(off && off.querySelector('[data-dash], #nbmSevereRows, [data-models]')),
      overflow: document.documentElement.scrollWidth > innerWidth + 1, modelsOff: vis(document.getElementById('modelsOff')), cols: (window.__severeDash || {}).cols || [] };
  });
  if (shot && shots) await p.screenshot({ path: path.join(shots, shot), fullPage: true });
  await ctx.close();
  return { ...v, om, errors };
}

server.listen(0, '127.0.0.1', async () => {
  const base = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch();
  if (shots) fs.mkdirSync(shots, { recursive: true });
  try {
    /* a fresh run at CVG */
    const cyc = Math.floor(Date.now() / H) * H - 2 * H; // one cycle for the fresh-run cases and the expected peak time
    const ok = await open(browser, base, CVG, nbmFile({ cycle: cyc }), undefined, 'severe-dash-desktop.png');
    check(ok.freshShown && ok.chips.length === 1 && ok.chips[0].state === 'fresh' && /^NBM \d\dZ$/.test(ok.chips[0].text), 'fresh run: one NBM chip with its cycle', JSON.stringify(ok.chips));
    /* the peak is the hour ending at the fixture's hour 10, so it starts 9 h after the fixture's own cycle: its weekday and
       hour at CVG, on whatever day this runs (the weekday was once written in as "Thu", which held only on Thursdays). From
       the cycle, never a second Date.now(), so an hour that turns over mid-run can't move it (ws13's nit on 075cc9ef) */
    const peakAt = cyc + 9 * H, ny = (o) => new Date(peakAt).toLocaleString('en-US', { timeZone: 'America/New_York', ...o });
    const wantRow = `Next 24 h up to 55% · HIGH ${ny({ weekday: 'short' })} ${ny({ hour: 'numeric' })}`;
    check(ok.row && ok.row.state === 'ok' && ok.row.text === wantRow, `summary: the next-24-h peak and its tier word (55% → HIGH, the page tier word) and its hour, the card's own value ("${wantRow}")`, ok.row && ok.row.text);
    /* CI's older Chromium (ICU) writes a weekday with an hour as "Thu, 5 PM" (PR 323): emulated here, the row still reads "Thu 5 PM" */
    { const oldIcu = `(() => { const f = Date.prototype.toLocaleString; Date.prototype.toLocaleString = function (l, o) { const s = f.call(this, l, o); return o && o.weekday && o.hour && !o.month ? s.replace(/^(\\w{3}) /, '$1, ') : s; }; })();`;
      const old = await open(browser, base, CVG, nbmFile({ cycle: cyc }), undefined, null, oldIcu);
      check(old.row && old.row.text === wantRow, `summary under an older ICU (weekday and hour joined with a comma): still "${wantRow}"`, old.row && old.row.text); }
    /* ws13 (review of #323): the strip's first column counts only from now, the same window as "Next 24 h". At 16:30Z (the
       12-18Z column), an 80% hour at 14-15Z, already past, must not colour that column or reach the summary */
    { const T = Date.parse('2026-12-31T16:30:00Z'), past = await open(browser, base, CVG, nbmFile({ cycle: Date.parse('2026-12-31T14:00:00Z'), spike: { i: 0, v: 80 } }), undefined, null, null, T);
      check(past.cells[0] && !/80%/.test(past.cells[0].title) && past.row && !/80%/.test(past.row.text) && /up to 55%/.test(past.row.text),
        `strip column 0 counts from now: an 80% hour already past colours neither the "now" column nor the summary (column 0 "${past.cells[0] && past.cells[0].title}"; summary "${past.row && past.row.text}")`); }
    check(/not a warning/.test(ok.line) && /not zero/.test(ok.line) && /Storm timing/.test(ok.line) && !/\d+%/.test(ok.line), 'the NBM card line keeps its note and link, without repeating the summary row\'s number (ws4)', ok.line.slice(0, 160));
    check(ok.stripShown && ok.cells.length === 12 && ok.ticks.length === 12, '72 h strip: 12 six-hour columns', `${ok.cells.length} cells, ${ok.ticks.length} ticks`);
    check(!!ok.cells[0] && /now/.test(ok.cells[0].cls), 'the first column holds now');
    /* no NBM value in two columns (ws4): each row of the file, hourly or window, overlaps exactly one column */
    const touch = (cols, file) => { const N = require(path.join(root, 'assets/nbm-thunder.js')), r = N.read(file, { lat: 39.0446, lon: -84.6723 }); const end = cols.length ? cols[cols.length - 1].e : 0;
      return r.rows.filter((x) => x.s < end && x.e > cols[0].s).map((x) => cols.filter((c) => c.s < x.e && c.e > x.s).length); };
    const okFile = nbmFile(), okCols = (await open(browser, base, CVG, okFile)).cols;
    const t1 = touch(okCols, okFile);
    check(okCols.length === 12 && okCols.every((c, i) => i === 0 || c.s === okCols[i - 1].e) && okCols.every((c) => (c.e - c.s) === 6 * H) && okCols[0].s % (6 * H) === 0, '12 contiguous six-hour columns on 00/06/12/18 UTC', JSON.stringify(okCols.map((c) => (c.e - c.s) / H)));
    check(t1.length > 20 && t1.every((n) => n === 1), 'every NBM row (hourly and 3 h windows) touches exactly one column', JSON.stringify(t1));
    const offFile = nbmFile({ aligned: false }), offCols = (await open(browser, base, CVG, offFile)).cols, t2 = touch(offCols, offFile);
    check(offCols.length === 12 && offCols.every((c, i) => i === 0 || c.s === offCols[i - 1].e) && t2.every((n) => n === 1), 'windows off the column edges: a column ends at the window\'s own end instead, still exactly one column per row', JSON.stringify({ spans: offCols.map((c) => (c.e - c.s) / H), t2 }));
    const colored = ok.cells.filter((c) => !/dash-end|dash-nd/.test(c.cls)), ended = ok.cells.filter((c) => /dash-end/.test(c.cls));
    check(colored.length >= 7 && colored.every((c) => /var\(--(normal|monitor|prepare|action)\)/.test(c.bg) && /^up to \d+% \(in (the hour|this \d h window)\)$/.test(c.title)), 'covered columns: coloured by the NBM tier, with the peak and its span', JSON.stringify(colored.slice(0, 3)));
    check(colored.some((c) => /--action/.test(c.bg)), 'the 55% hour colours its column High');
    check(ok.legend.length >= 4 && ['LOW', 'MARGINAL', 'ELEVATED', 'HIGH'].every((w, i) => ok.legend[i] && ok.legend[i].text === w && ok.legend[i].bg && ok.legend[i].bg !== 'rgba(0, 0, 0, 0)'), 'the strip has a legend: the page\'s tier words, each with its colour swatch (ws4)', JSON.stringify(ok.legend.map((x) => x.text)));
    check(ok.legend.some((x) => x.text === 'not available' && /dash-nd/.test(x.sw)) && ok.legend.some((x) => x.text === 'NBM run ends here' && /dash-end/.test(x.sw)), 'the legend shows the hatched "not available" and the end marker as visible text, not only a tooltip (ws4)', JSON.stringify(ok.legend.map((x) => x.text)));
    check(ended.length >= 2 && ended.every((c) => !c.bg && /NBM run ends here/.test(c.title)) && ok.cells.findIndex((c) => /dash-end/.test(c.cls)) === ok.cells.length - ended.length, 'columns past the run\'s end are marked as ended, never coloured or zero, and only at the end', JSON.stringify(ok.cells.map((c) => c.cls)));
    check(ok.ticks.some((x) => /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/.test(x)) && ok.ticks.every((x) => /^(\d{1,2}(am|pm)|Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/.test(x)), 'axis: local hours, with the day name at each midnight', ok.ticks.join(' '));
    /* layout: official card beside the guidance summary, separate boxes; the shared official card is not used here */
    check(!ok.offHidden, 'the official SPC card is on the page (it says what it has, or that the outlook could not be read)');
    check(ok.offBox && ok.nbmBox && Math.abs(ok.offBox.y - ok.nbmBox.y) < 4 && ok.nbmBox.x > ok.offBox.x + ok.offBox.w, 'wide screen: the official card and the guidance summary sit side by side', JSON.stringify({ off: ok.offBox, nbm: ok.nbmBox }));
    check(!ok.guidanceInOfficial, 'no model guidance inside the official card');
    check(!ok.sharedOfficial, 'Severe keeps its own official card and empty wording (it does not use DashUI.officialCard, so no "Not available" default can replace "No risk area")');
    check(ok.modelsOff, 'the plain note that the model panel is not shown stays');
    check(ok.om.length === 0 && ok.errors.length === 0, 'no Open-Meteo request and no page errors', JSON.stringify({ om: ok.om, errors: ok.errors }));

    /* stale, missing, not covered: each piece says so */
    for (const [label, q, file, chip, rowText] of [
      ['stale run (20 h old)', CVG, nbmFile({ cycle: Math.floor(Date.now() / H) * H - 20 * H }), 'stale', /not available/],
      ['point file missing (HTTP 404)', CVG, 404, 'missing', /not available/],
      ['venue no point file covers (New York)', NYC, nbmFile(), 'missing', /not covered here/],
    ]) {
      const r = await open(browser, base, q, file);
      check(r.chips.length === 1 && r.chips[0].state === chip && (chip === 'stale' ? / · STALE$/ : / · MISSING$/).test(r.chips[0].text), `${label}: the chip says ${chip.toUpperCase()}`, JSON.stringify(r.chips));
      check(r.row && r.row.state !== 'ok' && rowText.test(r.row.text) && !/\d+%/.test(r.row.text), `${label}: the summary says so, no percentage`, r.row && r.row.text);
      check(r.stripShown && r.cells.length === 12 && r.cells.every((c) => /dash-end/.test(c.cls) && !c.bg), `${label}: the strip is ended throughout, never coloured or zero`, JSON.stringify(r.cells.slice(0, 2)));
      check(r.legend.some((x) => rowText.test(x.text) && /dash-end/.test(x.sw)) && !r.legend.some((x) => /^(LOW|MARGINAL|ELEVATED|HIGH)$/.test(x.text)), `${label}: the legend names the ended state, no tier colours`, JSON.stringify(r.legend.map((x) => x.text)));
      check(/Not an all-clear/.test(r.line), `${label}: the card line still says it is not an all-clear`, r.line.slice(0, 120));
      check(r.errors.length === 0 && r.om.length === 0, `${label}: no page errors, no Open-Meteo`, r.errors.join(' | '));
    }

    /* phone: stacked, no sideways scroll */
    const ph = await open(browser, base, CVG, nbmFile(), { width: 360, height: 800 }, 'severe-dash-phone360.png');
    check(ph.offBox && ph.nbmBox && ph.nbmBox.y >= ph.offBox.y + ph.offBox.h - 1, '360 px phone: the guidance summary stacks under the official card', JSON.stringify({ off: ph.offBox, nbm: ph.nbmBox }));
    check(!ph.overflow && ph.stripShown && ph.cells.length === 12, '360 px phone: no sideways scroll; the strip fits');
    check(ph.visTicks.some((x) => /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/.test(x)), '360 px phone: the day names stay visible on the axis (ws4)', ph.visTicks.join(' '));

    /* private opt-in keeps its own layout */
    const own = await open(browser, base, CVG + '&data=personal', nbmFile());
    check(!own.freshShown && !own.stripShown, '?data=personal: the public dashboard pieces stay hidden (the model panel has its own)');
  } catch (e) { check(false, 'severe dashboard check ran', e.stack); }
  await browser.close(); server.close();
  console.log(failed ? `${failed} check(s) failed` : 'ok - Severe dashboard layout (synthetic NBM and NWS; nothing reaches a provider)');
  process.exit(failed ? 1 : 0);
});
