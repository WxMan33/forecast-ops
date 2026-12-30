#!/usr/bin/env node
/* Offline browser check of the Snowmaking Outlook prototype (forecast-ops #223). Opens snowmaking.html on a local server
   for each frozen case (assets/snowmaking-cases.js) on desktop and phone, then once more with a synthetic Open-Meteo
   answer standing in for live data: the "sustained" case rebuilt as a forecast response (model-suffixed keys, unix
   times) so the live parsing path runs without the network. Checks the headline, the nights, the 72 h table, missing
   hours, no sideways scroll, the profile editor and the Details toggle. Usage: node tools/snowmaking-check.js [dir] */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '..'), out = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'snowmaking-check')); fs.mkdirSync(out, { recursive: true });
const K = require('../assets/snowmaking-cases.js');
/* One clock for the whole check: the frozen cases' own time (K.NOW, Thu Dec 24 3 PM EST). Every page's clock is pinned to
   it (newContext below) and the synthetic live answers are built from it, so the result can't depend on when the check
   runs. Before this the page ran on the real clock and the answers were shifted by whole days from it, which failed the
   live and Region checks at some hours (11 failures at about 09:45 UTC, none at about 04:00) */
const AT = K.NOW;
const serve = () => http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const file = path.resolve(root, rel || 'index.html');
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  const type = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type }); fs.createReadStream(file).pipe(res); });
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, DESK = { viewport: { width: 1280, height: 900 } };
const EXPECT = { // headline = next USABLE window (demo profile: 90 min setup, 5 AM clear-by, 30 min teardown, 3 h minimum)
  sustained: { when: /Thu, Dec 24 · 8:30\s?PM – Fri, Dec 25 · 4:30\s?AM EST/, net: '8', hours: '13', state: 'ok', surface: { groom: 'candidate', after: /^Confirm snow is ready · candidate groom 6:30\s?AM – 9\s?AM, before the 9\s?AM opening · guns off 4:30\s?AM$/, dry: true } },
  humid: { when: /No weather window of 4\+ hours/, limit: 'wb', state: 'noWindow' },
  warmgap: { when: /Fri, Dec 25 · 12:30\s?AM – 4:30\s?AM/, net: '4', hours: '9', state: 'ok' },
  windrain: { when: /8:30\s?PM – Fri, Dec 25 · 12:30\s?AM/, net: '4', hours: '6', limit: 'wind', state: 'ok', after: /^Monitor rain · Fri, Dec 25 1\s?PM – 6\s?PM/ },
  missing: { when: /Fri, Dec 25 · 8:30\s?PM – Sat, Dec 26 · 4:30\s?AM/, net: '8', hours: '13', state: 'ok', gaps: true, skipped: 'shortened' },
  midnight: { when: /11:30\s?PM – Fri, Dec 25 · 4:30\s?AM/, net: '5', hours: '7', limit: 'warm', state: 'ok' },
  split: { when: /8:30\s?PM – Fri, Dec 25 · 4:30\s?AM/, net: '8', hours: '14', state: 'ok', models: 'differ', hidden: true, tentative: /^No single model shows more than \d+ h: HRRR \d+ h · GFS \d+ h · ECMWF IFS \d+ h\.$/ },
  rainmorning: { when: /Thu, Dec 24 · 8:30\s?PM – Fri, Dec 25 · 1:30\s?AM/, net: '5', hours: '7', state: 'ok', surface: { groom: 'rain', inspect: 'candidate',
    rain: /^Monitor rain · Fri, Dec 25 3\s?AM – 6\s?AM, heaviest 4\s?AM, 0\.32 in · 5 h above freezing$/, post: /^Inspect after rain · from 7\s?AM, if it refreezes · top-up Fri, Dec 25 8:30\s?PM$/ } },
  windshift: { when: /Thu, Dec 24 · 8:30\s?PM – Fri, Dec 25 · 4:30\s?AM/, net: '8', hours: '13', state: 'ok', zones: { a: 'ready', b: 'out', c: 'ready' }, zoneWhy: { b: /wind from SE leaves 2\.5 h \(needs 3 h\)/ } },
  clearby: { when: /Fri, Dec 25 · 8:30\s?PM – Sat, Dec 26 · 4:30\s?AM/, net: '8', hours: '13', state: 'ok', skipped: 'shortened',
    skipText: /^Skipped: Fri, Dec 25 1\s?AM – 6\s?AM has 5 cold hours, only 2 h usable after setup and the clear-by \(needs 3 h\)\.$/ },
};
/* The Blend page's own per-model requests (BlendPath.load), answered from the sustained case shifted to the current hour:
   GFS seamless and ECMWF IFS full length, HRRR for 48 h, the other models with no coverage. Ensembles and NWS are refused,
   so the page must carry on without them. */
function blendAnswer(u) {
  const sp = new URL(u).searchParams, model = sp.get('models'), names = (sp.get('hourly') || '').split(','), c = K.CASES.sustained;
  /* the case at its own times: the pages' clocks are pinned to AT (= K.NOW) */
  const shift = AT - K.NOW;
  const src = model === 'gfs_seamless' || model === 'ncep_rrfs_conus' ? c.hours : model === 'gfs_hrrr' ? c.hours.slice(0, 48) : model === 'ecmwf_ifs025' ? c.models.ecmwf_ifs025 : null;
  const list = src || c.hours.slice(0, 24), es = (t) => 6.112 * Math.exp(17.62 * t / (t + 243.12));
  const td = (h) => { if (!Number.isFinite(h.tempF) || !Number.isFinite(h.rh)) return null; const t = (h.tempF - 32) * 5 / 9, g = Math.log(Math.max(h.rh, 1) / 100 * es(t) / 6.112); return (243.12 * g / (17.62 - g)) * 9 / 5 + 32; };
  const map = { temperature_2m: (h) => h.tempF, dew_point_2m: td, precipitation: (h) => h.precipIn ?? 0, snowfall: (h) => h.snowIn ?? 0, wind_speed_10m: (h) => h.windMph, wind_gusts_10m: (h) => h.gustMph,
    wind_direction_10m: (h) => h.dirDeg ?? 200, apparent_temperature: (h) => h.tempF, precipitation_probability: () => 10, cloud_cover: () => 50, weather_code: (h) => h.code ?? 0 };
  const hourly = { time: list.map((h) => new Date(h.t + shift).toISOString().slice(0, 16)) };
  for (const n of names) if (n) hourly[n] = list.map((h) => (src && map[n] ? map[n](h) : null));
  if (model === 'ncep_rrfs_conus') delete hourly.dew_point_2m; // RRFS sends no dew point: weighted, never paired
  if (model === 'gfs_seamless') hourly.dew_point_2m[30] = null; // one hour without dew point in live data
  if (model === 'gfs_hrrr') for (let i = 36; i < 48; i++) hourly.dew_point_2m[i] = null; // HRRR without dew point for 12 h: its weight is renormalized
  return { latitude: 39.15, longitude: -84.88, elevation: 160, timezone: 'GMT', utc_offset_seconds: 0, hourly };
}
/* this check covers the Blend fallback (?data=personal) and the unavailable screens, so NOAA's point files are never usable
   here, even where the checkout carries live copies (feeds/points on main); snowmaking-noaa-check covers the NOAA path */
const local = (r, u) => (/\/feeds\/points\//.test(u) ? r.fulfill({ status: 404, body: '' }) : r.continue());
const forecastRoute = (r, u, onAsk) => { const sp = new URL(u).searchParams; if (onAsk) onAsk(sp); return r.fulfill({ contentType: 'application/json', body: JSON.stringify(blendAnswer(u)) }); };
(async () => {
  const srv = serve().listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}/snowmaking.html`, browser = await chromium.launch();
  /* every page runs at AT, whatever the real time */
  const open = browser.newContext.bind(browser);
  browser.newContext = async (o) => { const c = await open(o); await c.clock.setFixedTime(new Date(AT)); return c; };
  { const c = await browser.newContext({}), p = await c.newPage(), t = await p.evaluate(() => Date.now()); await c.close();
    check(t === AT, `every page's clock is pinned to the cases' time (${new Date(t).toISOString()})`); }
  for (const [dev, opt] of [['desktop', DESK], ['phone', PHONE]]) {
    for (const id of [...Object.keys(EXPECT), 'live']) {
      const ctx = await browser.newContext({ ...opt, timezoneId: 'America/New_York' }), page = await ctx.newPage(), errors = [], outside = [], asked = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await ctx.route('**/*', (r) => { const u = r.request().url();
        if (u.startsWith('http://127.0.0.1')) return local(r, u);
        if (u.startsWith('https://api.open-meteo.com/v1/forecast')) { asked.push(new URL(u).searchParams.get('models')); return forecastRoute(r, u); }
        if (/open-meteo\.com\/data\/.*meta\.json/.test(u)) return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ last_run_initialisation_time: Math.floor(AT / 1000) - 3 * 3600 }) });
        if (/ensemble-api\.open-meteo\.com|api\.weather\.gov|raw\.githubusercontent\.com\/WxMan33\/forecast-ops\/main\/feeds\//.test(u)) return r.abort(); // the Blend page's own ensemble, NWS and native RRFS requests, refused here
        if (/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(u)) return r.abort(); // the Archivo webfont Event Manager also loads (falls back to system fonts offline)
        outside.push(u); return r.abort(); });
      await page.goto(id === 'live' ? base + '?data=personal' : `${base}?case=${id}`); // the Blend path asks Open-Meteo: only with the explicit private opt-in
      await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 15000 }).catch(() => {});
      const r = await page.evaluate(() => ({ ready: document.body.dataset.ready, when: (document.querySelector('.sm-when') || {}).textContent || '',
        hours: ((document.querySelector('[data-hours]') || {}).textContent || '').split(' ')[0], net: document.querySelector('[data-net-hours]')?.dataset.netHours, state: document.querySelector('[data-state]')?.dataset.state, skipped: document.querySelector('[data-skipped]')?.dataset.skipped, skipText: document.querySelector('[data-skipped]')?.textContent || '', limit: (document.querySelector('[data-limit]') || {}).dataset?.limit,
        after: document.querySelector('[data-surface="rain"]')?.textContent || '', nights: document.querySelectorAll('.sm-night').length,
        labelled: [...document.querySelectorAll('.sm-night')].every((n) => /Favorable|Marginal|Too warm|Data unavailable/.test(n.textContent)),
        cols: document.querySelectorAll('.sm-tl thead tr:nth-child(2) th').length - 1, gaps: !!document.querySelector('[data-gaps]'),
        hx: document.documentElement.scrollWidth - innerWidth, src: document.getElementById('smSource').textContent,
models: document.querySelector('[data-models]')?.dataset.models, mline: document.querySelector('.sm-mline')?.textContent, hidden: !!document.querySelector('[data-hidden]'), mrows: document.querySelectorAll('.sm-mtable tbody tr').length, mClosed: !!document.querySelector('#smDetails .sm-mcomp') && !document.querySelector('#smDetails details').open,
                detailsClosed: !document.querySelector('#smDetails details').open, profileClosed: !document.querySelector('#smProfile details').open }));
      const tag = `${dev} ${id}:`;
      check(r.ready === '1' && !errors.length, `${tag} renders without errors ${errors.join('; ')}`);
      check(!outside.length, `${tag} no requests outside the page and Open-Meteo ${outside.slice(0, 2).join(' ')}`);
      check(r.nights === 7 && r.labelled, `${tag} seven nights, each with a text status`);
      check(r.hx <= 1, `${tag} no sideways page scroll (${r.hx}px)`);
      check(r.detailsClosed && r.profileClosed, `${tag} Details and profile closed by default`);
      if (id === 'live') {
        check(r.cols === 72, `${tag} 72 hourly columns (${r.cols})`);
        check(/^Snowmaking wet-bulb blend · your Blend recipe \(.+\) · oldest run .*\(3 h old\) · times E[SD]T$/.test(r.src), `${tag} source is the user's Blend recipe, with run age (${r.src})`);
        check(asked.includes('gfs_seamless') && asked.includes('ecmwf_ifs025') && asked.includes('gfs_hrrr') && asked.length >= 8 && new Set(asked).size === asked.length, `${tag} the Blend page's own per-model requests, once each (${asked.length})`);
        check(await page.evaluate(() => !localStorage.getItem('ops_blend_period_weights_v1')), `${tag} the user's saved Blend weights are not written`);
        { const zb = await page.evaluate(() => { const z = document.querySelector('.sm-zone[data-zone="b"]'); return { st: z.dataset.zstate, why: z.querySelector('.sm-zwhy').textContent }; });
          check(zb.st === 'ready', `${tag} Blend wind direction (models agree, from the WNW) clears Zone B's SE rule (${zb.st}: ${zb.why})`); }
        { await page.click('#smDetails summary'); const d = await page.textContent('#smDetails');
          check(/Weighted but without paired inputs: [^;]*RRFS 3 km \(no dew point\)/.test(d) && /^Hours\. Each hour runs from its start time\. Open-Meteo reports rain and snow for the hour ending at a time, so they are moved back one hour here\.$/.test(await page.textContent('[data-hourconv]')), `${tag} Details: RRFS shows "no dew point"; the hour convention is stated (${(d.match(/Weighted but without[^.]*\./) || ['no dropped line'])[0]} | ${(await page.textContent('[data-hourconv]').catch(() => 'none'))})`);
          check(/Sources with paired inputs: [^.]*GFS[^.]*\./.test(d) && /Weighted but without paired inputs: .*renormalized in \d+ of 72 h/.test(d) && /At least \d+% of the recipe's temperature weight kept a paired dew point/.test(d) && /Pressure\. Model Blend fetches no pressure.*For the usable window here: up to \d\.\d\d °F\./.test(d), `${tag} Details name the paired sources and the renormalized weight (${(d.match(/Sources with[^]*?h\./) || ['none'])[0]})`); }
        check(/^\S/.test(r.when) && r.ready === '1', `${tag} headline from live parsing (${r.when.trim()})`);
      } else {
        const e = EXPECT[id];
        check(e.when.test(r.when), `${tag} headline ${r.when.trim()}`);
        if (e.hours) check(r.hours === e.hours, `${tag} ${e.hours} weather hours (${r.hours})`);
        if (e.net) check(r.net === e.net, `${tag} ${e.net} h usable (${r.net})`);
        check(r.state === e.state, `${tag} state ${e.state} (${r.state})`);
        check(r.skipped === e.skipped, `${tag} earlier shortened window ${e.skipped ? 'noted' : 'absent'} (${r.skipped})`);
        if (e.surface) { const f = e.surface, sv = await page.evaluate(() => ({ groom: document.querySelector('[data-groom]')?.dataset.groom, after: document.querySelector('[data-surface="after"]')?.textContent || '',
            rain: document.querySelector('[data-surface="rain"]')?.textContent || '', post: document.querySelector('[data-surface="post"]')?.textContent || '', inspect: document.querySelector('[data-inspect]')?.dataset.inspect,
            dry: !!document.querySelector('[data-surface="dry"]'), crew: document.querySelector('[data-crew]')?.dataset.crew, lines: document.querySelectorAll('#smSurface > p[data-surface]').length }));
          check(sv.groom === f.groom, `${tag} surface: groom ${f.groom} (${sv.groom})`);
          if (f.after) check(f.after.test(sv.after), `${tag} surface: after-run line (${sv.after.trim()})`);
          if (f.rain) check(f.rain.test(sv.rain), `${tag} surface: rain line (${sv.rain.trim()})`);
          if (f.post) check(f.post.test(sv.post) && sv.inspect === f.inspect, `${tag} surface: after-rain line (${sv.post.trim()})`);
          if (f.dry) check(sv.dry, `${tag} surface: dry line`);
          check(sv.lines <= 3 && sv.crew === 'none', `${tag} surface: ${sv.lines} short lines, not confirmed by crew by default`);
          if (id === 'rainmorning') {
            await page.click('#smSurface .sm-crew summary'); await page.click('.sm-mark[data-grp="after"][data-mark="ready"]'); await page.click('.sm-mark[data-grp="rain"][data-mark="monitor"]');
            check(/Crew: Ready · Monitor \(this device\)/.test(await page.textContent('#smSurface .sm-crew summary')), `${tag} crew marks recorded on this device`);
            await page.reload(); await page.waitForFunction(() => document.body.dataset.ready);
            check((await page.getAttribute('[data-crew]', 'data-crew')) === 'marked', `${tag} crew marks kept after reload`);
            await page.goto(base + '?case=sustained'); await page.waitForFunction(() => document.body.dataset.ready);
            check((await page.getAttribute('[data-crew]', 'data-crew')) === 'none', `${tag} marks belong to their own run, not another`);
          } }
        { const tv = await page.evaluate(() => ({ tag: !!document.querySelector('.sm-kicker [data-tentative]') && !/Favorable/.test(document.querySelector('.sm-kicker').textContent), line: document.querySelector('[data-tentative-line]')?.textContent || '' }));
          if (e.tentative) check(tv.tag && e.tentative.test(tv.line), `${tag} stitched run: "Tentative" in place of "Favorable", model durations alongside (${tv.line})`);
          else check(!tv.tag, `${tag} not marked tentative`); }
        if (e.zones) { const zs = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.sm-zone')].map((z) => [z.dataset.zone, { st: z.dataset.zstate, why: z.querySelector('.sm-zwhy').textContent }])));
          check(Object.entries(e.zones).every(([k, v]) => zs[k] && zs[k].st === v), `${tag} zone states ${JSON.stringify(Object.fromEntries(Object.entries(zs).map(([k, v]) => [k, v.st])))}`);
          for (const [k, re] of Object.entries(e.zoneWhy || {})) check(re.test(zs[k].why), `${tag} ${k} reason in one line (${zs[k].why})`);
          { const m = await page.evaluate(() => ({ mode: !document.getElementById('smMode').hidden && document.querySelector('#smMode [aria-current]').dataset.mode === 'snowmaking', guns: [...document.querySelectorAll('.sm-zmeta')].map((x) => x.dataset.gun).join() }));
            check(m.mode && m.guns === 'fan,fan,lance', `${tag} mode switch shows Snowmaking as current; gun type on each zone (${m.guns})`); }
          if (dev === 'desktop') {
            await page.evaluate(() => { window.print = () => { window.__printed = (window.__printed || 0) + 1; }; });
            await page.click('#smHandoff summary');
            const h = await page.evaluate(() => ({ win: document.querySelector('[data-hand-window]').textContent, rows: document.querySelectorAll('.sm-htable tbody tr').length,
              watch: document.querySelector('[data-hand-watch]').textContent, ch: document.querySelector('[data-hand-changes]').textContent, sheet: document.getElementById('smSheet').textContent }));
            check(/8:30\s?PM .* 8 h usable \(weather 7\s?PM – 8\s?AM, 13 h\)/.test(h.win) && h.rows === 3, `handoff: window and three zone rows (${h.win})`);
            check(/Zone B: wind from SE leaves 2\.5 h/.test(h.watch) && /First handoff on this device/.test(h.ch), `handoff: watch-outs and first-handoff note`);
            check(/Frozen sample/.test(h.sheet) && /no equipment commands and not an opening declaration/.test(h.sheet) && /Actual start \/ stop/.test(h.sheet), 'handoff: source, disclaimer and fill-in columns');
            await page.click('#smPrint'); check((await page.evaluate(() => window.__printed)) === 1, 'handoff: Print opens the print dialog once');
            await page.click('#smZones .sm-crew summary'); await page.selectOption('#smOvZone', 'c'); await page.fill('#smOvNote', 'Tubing first'); await page.click('#smOvSet');
            const ord = await page.evaluate(() => [...document.querySelectorAll('.sm-zone')].map((z) => z.dataset.zone).join());
            check(ord === 'c,a,b' && /Supervisor order: Tubing first/.test(await page.textContent('#smZones')), `override: Zone C first with the note (${ord})`);
            await page.reload(); await page.waitForFunction(() => document.body.dataset.ready); await page.evaluate(() => { window.print = () => {}; });
            await page.click('#smHandoff summary'); const ch2 = await page.textContent('[data-hand-changes]');
            check(/^Zone order changed: Zone C, Zone A, Zone B \(supervisor\)\.$/.test(ch2.trim()) && !/First handoff/.test(ch2), `handoff: changes compared with the saved handoff (${ch2.trim()})`);
            check((await page.evaluate(() => [...document.querySelectorAll('.sm-zone')].map((z) => z.dataset.zone).join())) === 'c,a,b', 'override kept after reload');
            await page.click('#smProfile summary'); await page.selectOption('.sm-zrow[data-i="0"] select[data-z="band"]', 'summit'); await page.fill('.sm-zrow[data-i="0"] input[data-z="elevFt"]', '9800');
            await page.dispatchEvent('.sm-zrow[data-i="0"] input[data-z="elevFt"]', 'change');
            check(/summit 9,800 ft/.test(await page.textContent('.sm-zone[data-zone="a"] .sm-zmeta')), 'zone editor: band and elevation saved and shown');
          } }
        if (e.skipText) check(e.skipText.test(r.skipText), `${tag} one-line reason (${r.skipText.trim()})`);
        if (e.limit) check(r.limit === e.limit, `${tag} limited by ${e.limit} (${r.limit})`);
        if (e.after) check(e.after.test(r.after), `${tag} after-run cue (${r.after.trim()})`);
        check(r.gaps === !!e.gaps, `${tag} missing-hours note ${e.gaps ? 'shown' : 'absent'}`);
        check(/Not a forecast/.test(r.src), `${tag} labelled as a frozen sample`);
        check(r.models === (e.models || (id === 'humid' ? 'other' : 'agree')), `${tag} model line: ${r.models} (${r.mline})`);
        check(r.hidden === !!e.hidden, `${tag} blended-run caution ${e.hidden ? 'shown' : 'absent'}`);
        check(r.mrows === 4 && r.mClosed, `${tag} per-model timing under the closed Details: Blend + 3 models`);
      }
      if (id === 'sustained') {
        await page.click('#smProfile summary'); await page.fill('#smProfile input[data-k="requiredHours"]', '14'); await page.dispatchEvent('#smProfile input[data-k="requiredHours"]', 'change');
        const t = await page.textContent('#smHead'); check(/No weather window of 14\+ hours/.test(t) && /longest 13 h, needs 14/.test(t), `${tag} profile edit to 14 h updates the headline`);
        await page.reload(); await page.waitForFunction(() => document.body.dataset.ready);
        check(/No weather window of 14\+ hours/.test(await page.textContent('#smHead')), `${tag} profile is remembered`);
        await page.click('#smProfile summary'); await page.click('#smReset');
        check(/8 h usable/.test(await page.textContent('#smHead')), `${tag} reset restores the demo profile`);
        if (!(await page.$eval('#smProfile details', (d) => d.open))) await page.click('#smProfile summary'); await page.fill('#smProfile input[data-k="clearBy"]', ''); await page.dispatchEvent('#smProfile input[data-k="clearBy"]', 'change');
        const t2 = await page.textContent('#smHead'); check(/11 h usable/.test(t2) && /Weather ends/.test(t2), `${tag} no clear-by: usable runs to the weather end minus teardown (${(t2.match(/[\d½]+ h usable/) || [''])[0]})`);
        await page.click('#smReset'); if (await page.$eval('#smProfile details', (d) => d.open)) await page.click('#smProfile summary');
        await page.click('#smDetails summary'); check(/psychrometric/.test(await page.textContent('#smDetails')) && !(await page.$('[data-hourconv]')), `${tag} Details opens with the wet-bulb method; no hour-shift line on a frozen sample`);
        await page.click('#smDetails summary');
      }
      if (id === 'sustained' || id === 'live') await page.screenshot({ path: path.join(out, `${id}-${dev}.png`), fullPage: true });
      await ctx.close();
    }
  }
  { // visual clarity: the decision on the first screen, side by side on desktop, stacked on phones, no sideways scroll
    for (const w of [1366, 390, 320]) for (const id of ['sustained', 'split', 'rainmorning', 'unavailable']) {
      const ctx = await browser.newContext({ viewport: { width: w, height: 800 }, timezoneId: 'America/New_York' }), page = await ctx.newPage();
      await ctx.route('**/*', (r) => (r.request().url().startsWith('http://127.0.0.1') ? local(r, r.request().url()) : r.abort()));
      await page.goto(base + (id === 'unavailable' ? '?data=personal' : `?case=${id}`)); await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 20000 }).catch(() => {});
      const v = await page.evaluate(() => { const box = (q) => { const e = document.querySelector(q); if (!e || e.hidden || !e.offsetParent) return null; const b = e.getBoundingClientRect(); return { t: b.top, b: b.bottom, l: b.left }; };
        return { hx: document.documentElement.scrollWidth - innerWidth, head: box('#smHead'), surf: box('#smSurface'), big: box('.sm-big'), limit: box('#smHead .sm-limit'), tent: box('[data-tentative-line]'),
          zones: box('#smZones'), nights: box('#smNights'), vis: ['smSurface', 'smZones', 'smNights', 'smTimeline', 'smHandoff', 'smDetails'].filter((i) => !document.getElementById(i).hidden), h: innerHeight }; });
      const tag = `layout ${w} ${id}:`;
      check(v.hx <= 1, `${tag} no page-wide horizontal scroll (${v.hx}px)`);
      if (id === 'unavailable') { check(v.vis.length === 0, `${tag} only the heading and profile, no empty cards (${v.vis.join()})`); await ctx.close(); continue; }
      check(v.big && v.limit && v.limit.b <= v.h, `${tag} usable hours and the limiting factor on the first screen`);
      if (id === 'split') check(v.tent && v.tent.b <= v.h, `${tag} Tentative and why beside the time, on the first screen`);
      if (w === 1366) check(v.surf && Math.abs(v.surf.t - v.head.t) < 2 && v.surf.l > v.head.l, `${tag} window summary and surface plan side by side`);
      else check(v.surf && v.surf.t >= v.head.b, `${tag} surface plan stacked under the window`);
      check(v.zones && v.nights && v.zones.t > v.surf.b - 1 && v.nights.t > v.zones.b - 1, `${tag} then zone priorities, then the seven-night board`);
      await ctx.close(); }
  }
  { // resort events (#223 8040009356): clean view without events; the race demo; save, reopen and open in Event Manager by ?ev= and ?e=
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, timezoneId: 'America/New_York', permissions: ['clipboard-read', 'clipboard-write'] }), page = await ctx.newPage(), errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await ctx.addInitScript(() => { localStorage.setItem('fo_analytics_optout', '1'); }); // Event Manager's analytics beacon stays off in this offline check (a beacon is not routed)
    await ctx.route('**/*', (r) => (r.request().url().startsWith('http://127.0.0.1') ? local(r, r.request().url()) : r.abort()));
    const ready = async (u) => { await page.goto(base + u); await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 20000 }).catch(() => {}); };
    await ready('?case=sustained');
    const clean = await page.evaluate(() => ({ strip: !document.getElementById('smEvents').hidden, evRow: [...document.querySelectorAll('.sm-tl th.sm-rh')].some((t) => t.textContent === 'Event'), add: !!document.getElementById('smAddEv') && !document.getElementById('smAddEv').hidden }));
    check(!clean.strip && !clean.evRow && clean.add, 'events: no events → no strip and no event row; "Add event" offered');
    await ready('?case=race');
    const headWith = await page.locator('#smHead').innerText(), surfWith = await page.locator('#smSurface').innerText();
    const r = await page.evaluate(() => ({ strip: !document.getElementById('smEvents').hidden, picks: document.querySelectorAll('.sm-evpick').length, sel: document.querySelector('.sm-evpick[aria-pressed=true]')?.textContent || '',
      items: [...document.querySelectorAll('[data-item]')].map((d) => d.dataset.item + ':' + d.dataset.level), refreeze: document.querySelector('[data-item=refreeze] dd')?.textContent || '',
      parts: [...document.querySelectorAll('.sm-evpart')].map((p) => [...p.children].map((x) => x.textContent.trim()).join(' ')),
      evRow: [...document.querySelectorAll('.sm-tl tbody tr')].find((tr) => tr.querySelector('th').textContent === 'Event'), brief: document.getElementById('smEvBrief')?.getAttribute('href') || '' }));
    check(r.strip && r.picks === 1 && /Christmas morning slalom/.test(r.sel), 'events: race demo shows the strip with the sample event selected');
    check(r.parts.length === 4 && /^Course prep Setup 6:30\s?AM – 8\s?AM$/.test(r.parts[0]) && /^Teardown Teardown/.test(r.parts[3]) && /^Race Public 9\s?AM – 11:30\s?AM$/.test(r.parts[2]), `events: four parts with Setup/Public/Teardown tags (${r.parts.join(' | ')})`);
    check(['groom:monitor', 'rain:monitor', 'refreeze:monitor'].every((k) => r.items.includes(k)) && r.items.includes('guns:clear') && r.items.includes('wind:clear'), `events: monitor groom, rain and refreeze; guns and wind clear (${r.items.join()})`);
    check(/31°F at 7\s?AM, before Race at 9\s?AM/.test(r.refreeze), `events: refreeze before the start (${r.refreeze})`);
    const tl = await page.evaluate(() => { const tr = [...document.querySelectorAll('.sm-tl tbody tr')].find((x) => x.querySelector('th').textContent === 'Event'); if (!tr) return null;
      const marks = [...tr.querySelectorAll('td')].map((td, i) => [i, td.className, td.textContent]).filter((x) => /sm-ev/.test(x[1])); return { n: marks.length, labels: marks.map((m) => m[2]).filter(Boolean) }; });
    check(tl && tl.n >= 6 && tl.labels.join() === 'Course prep,Warmups,Race,Teardown', `events: phase markers on the hourly timeline (${JSON.stringify(tl)})`);
    check(/event-beta\.html\?e=/.test(r.brief), 'events: sample "Open briefing" uses Event Manager\'s share link (not saved)');
    await page.click('#smEvClear'); await page.waitForTimeout(150);
    check(await page.locator('#smHead').innerText() === headWith && await page.locator('#smSurface').innerText() === surfWith && await page.locator('.sm-evwatch').count() === 0, 'events: the resort view is identical with the event selected or hidden');
    await page.click('.sm-evpick'); await page.waitForTimeout(150);
    await page.click('#smEvSave'); await page.waitForTimeout(150);
    const saved = await page.evaluate(() => { const l = JSON.parse(localStorage.getItem('beta_events_v2') || '[]'); return { l, sel: document.querySelector('.sm-evpick[aria-pressed=true]')?.dataset.ev, brief: document.getElementById('smEvBrief')?.getAttribute('href') || '' }; });
    const rec = saved.l[0] || {};
    check(saved.l.length === 1 && /^ev_/.test(rec.id) && rec.kind === 'race' && rec.source && rec.source.kind === 'snowmaking' && rec.source.resort === 'perfect-north' && saved.sel === rec.id && saved.brief.endsWith('event-beta.html?ev=' + rec.id),
      `events: "Save to my events" stores one Event Manager record via EventStore and opens it by ?ev= (${rec.id})`);
    await ready('?case=race');
    check(await page.evaluate((id) => [...document.querySelectorAll('.sm-evpick')].map((b) => b.dataset.ev).includes(id), rec.id), 'events: the saved event is listed again after reopening the page');
    if (await page.getAttribute(`.sm-evpick[data-ev="${rec.id}"]`, 'aria-pressed') !== 'true') { await page.click(`.sm-evpick[data-ev="${rec.id}"]`); await page.waitForTimeout(150); }
    check(await page.getAttribute(`.sm-evpick[data-ev="${rec.id}"]`, 'aria-pressed') === 'true', 'events: the selected event is remembered on reopening');
    await page.click('#smEvShare'); await page.waitForTimeout(150);
    const share = await page.evaluate(() => document.getElementById('smEvShare').dataset.link);
    /* Event Manager opens the same record both ways, with the same parts and types (its forecast requests are refused offline) */
    const em = async (u) => { await page.goto(u); await page.waitForFunction(() => /\S/.test(document.getElementById('evName')?.textContent || '') && !/Loading/.test(document.getElementById('evName').textContent), null, { timeout: 15000 }).catch(() => {});
      return page.evaluate(() => ({ name: document.getElementById('evName')?.textContent || '', when: document.getElementById('evWhen')?.textContent || '' })); };
    const byId = await em(base.replace(/snowmaking\.html.*$/, '') + 'event-beta.html?ev=' + rec.id), byLink = await em(share);
    check(byId.name === rec.name && byLink.name === rec.name, `events: Event Manager opens the record by ?ev= and by ?e= (${byId.name} / ${byLink.name})`);
    const emSlots = await page.evaluate(async (param) => { const ev = window.BetaStory.eventFromParam(param, window.OpsCore); return ev && ev.slots.map((x) => [x.name, x.start, x.end, x.phase, x.main === true]); }, decodeURIComponent(new URL(share).searchParams.get('e')));
    check(JSON.stringify(emSlots) === JSON.stringify(rec.slots.map((x) => [x.name, x.start, x.end, x.phase, x.main === true])), 'events: the share link carries identical slots and phases');
    /* add: validation, then a saved planner event */
    await ready('?site=snow-trails&case=sustained'); await page.waitForTimeout(100);
    await page.click('#smAddEv'); await page.click('#smEvOk');
    check(/Give the event a name/.test(await page.locator('.sm-evprob').innerText().catch(() => '')), 'events: a nameless event is refused with a reason');
    await page.fill('#smEvName', 'Sunday GS'); await page.selectOption('[data-i="0"] [data-r=phase]', 'teardown'); await page.click('#smEvOk'); await page.waitForTimeout(150);
    const added = await page.evaluate(() => JSON.parse(localStorage.getItem('beta_events_v2') || '[]').find((e) => e.name === 'Sunday GS'));
    check(added && added.source.resort === 'snow-trails' && added.slots[0].phase === 'teardown' && added.slots.length === 4, 'events: "Add event" saves a record for the active resort with the edited type');
    check(added && added.loc.lat === 40.67253 && await page.locator('#smEvForm').isHidden() && (await page.locator('.sm-evpick[aria-pressed=true]').innerText()).includes('Sunday GS'), 'events: the new event is selected and the form closes');
    await ready(''); check(await page.locator('#smAddEv').isHidden(), 'events: no "Add event" while the forecast is unavailable');
    check(await page.locator('#smHead .sm-limit').innerText() === "The forecast couldn't be loaded. Try again in a few minutes." && /request failed|network|Failed|NOAA HRRR at this resort unavailable/i.test(await page.locator('[data-error]').textContent()) && !(await page.locator('.sm-why').evaluate((d) => d.open)), 'unavailable: plain words, the technical reason under "What failed" (closed)');
    check(errs.length === 0, `events: no script errors (${errs.join('; ')})`);
    await ctx.close();
  }
  { // events on a phone: strip, watch and form fit with no sideways scroll
    for (const w of [390, 320]) { const ctx = await browser.newContext({ viewport: { width: w, height: 800 }, timezoneId: 'America/New_York' }), page = await ctx.newPage();
      await ctx.route('**/*', (r) => (r.request().url().startsWith('http://127.0.0.1') ? local(r, r.request().url()) : r.abort()));
      await page.goto(base + '?case=race'); await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 20000 }).catch(() => {});
      const a = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); await page.click('#smAddEv'); await page.waitForTimeout(100);
      const b = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      check(a <= 1 && b <= 1, `events ${w}: race view and the Add event form fit (${a}px, ${b}px)`); await ctx.close(); }
  }
  { // equipment and additive profiles (#223 8041044228): closed by default, separate from the forecast, versioned, no automatic uplift
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, timezoneId: 'America/New_York' }), page = await ctx.newPage(), errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await ctx.route('**/*', (r) => (r.request().url().startsWith('http://127.0.0.1') ? local(r, r.request().url()) : r.abort()));
    const ready = async (u) => { await page.goto(base + u); await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 20000 }).catch(() => {}); };
    await ready('?case=humid');
    const head0 = await page.locator('#smHead').innerText(), tl0 = await page.locator('#smTimeline').innerHTML();
    const e0 = await page.evaluate(() => ({ closed: !document.querySelector('#smEquip details.sm-eq').open, sum: document.querySelector('#smEquip summary').textContent, guns: document.querySelectorAll('#smEquip tr[data-gi]').length,
      st: document.querySelector('.sm-adst').textContent, exA: document.querySelector('[data-ex=unverified]').textContent, exB: document.querySelector('[data-ex=hypothetical]').textContent, src: document.querySelectorAll('.sm-srct tbody tr').length, neutral: getComputedStyle(document.querySelector('.sm-adst b')).color === getComputedStyle(document.querySelector('.sm-adst')).color, eqver: document.querySelector('[data-eqver]').textContent }));
    check(e0.neutral && /^v1 · /.test(e0.eqver), `equipment: "No additive" is neutral, not amber; heading reads ${e0.eqver}`);
    check(/demo profile no usable window in the next 72 hours; with these limits \w{3}, \w{3} \d+ · .* usable\./.test(e0.exB), 'equipment: example B shows the crew-entered limits binding on the humid sample');
    check(e0.closed && /equipment v1 · 2026-12-24 · Demo · illustrative · no additive/.test(e0.sum) && e0.guns === 3, `equipment: behind a closed disclosure, demo labelled illustrative (${e0.sum.trim()})`);
    check(/^Additive effect not modeled\. The window stays /.test(e0.exA) && /with these limits/.test(e0.exB) && e0.src === 5, 'equipment: worked examples (unverified: not modeled, same window; hypothetical crew limits) and the five sources');
    await page.click('#smEquip summary');
    await page.selectOption('[data-a=mode]', 'unknown'); await page.fill('[data-a=product]', 'Product X'); await page.fill('[data-a=startWbF]', '29'); await page.fill('[data-a=stopWbF]', '31'); await page.fill('#smEqBy', 'Ops lead'); await page.click('#smAdSave');
    const u1 = await page.evaluate(() => ({ st: document.querySelector('.sm-adst').textContent, cmp: !!document.querySelector('.sm-adcmp'), ver: document.querySelector('[data-adver]').textContent }));
    check(/^Additive effect not modeled\./.test(u1.st) && !u1.cmp && /^v2 · \d{4}-\d{2}-\d{2} · Ops lead$/.test(u1.ver), `equipment: an unknown additive is not modeled even with limits typed in; saved as v2 by its author (${u1.ver})`);
    await page.selectOption('[data-a=mode]', 'verified'); await page.fill('[data-a=evidence]', 'matched runs'); await page.fill('[data-a=validatedBy]', 'Night crew'); await page.fill('[data-a=validatedOn]', '2026-12-10'); await page.click('#smAdSave');
    const v1 = await page.evaluate(() => ({ st: document.querySelector('.sm-adst').textContent, base: document.querySelector('[data-cmp=base]')?.textContent || '', alt: document.querySelector('[data-cmp=alt]')?.textContent || '' }));
    check(/Resort-entered limits for Product X: start at or below 29°F, stop above 31°F .*Not validated by this tool/.test(v1.st) && v1.base && v1.alt, 'equipment: a complete verified record shows a separate comparison with the resort-entered limits');
    check(await page.locator('#smHead').innerText() === head0 && await page.locator('#smTimeline').innerHTML() === tl0, 'equipment: the forecast headline and hourly table are unchanged by any additive setting');
    await page.fill('tr[data-gi="1"] [data-g=startWbF]', '26.5'); await page.click('#smEqSave');
    await ready('?case=humid');
    const r1 = await page.evaluate(() => ({ eq: JSON.parse(localStorage.getItem('snowmaking_equipment_v1')), ad: JSON.parse(localStorage.getItem('snowmaking_additive_v1')), sum: document.querySelector('#smEquip summary').textContent }));
    check(r1.eq.current.version === 2 && r1.eq.current.guns[1].startWbF === 26.5 && r1.eq.history.length === 1 && r1.eq.history[0].version === 1 && r1.ad.current.version === 3 && r1.ad.history.length === 2 && /equipment v2 .*Ops lead · operator-verified/.test(r1.sum),
      `equipment: versions persist with history after reopening (${r1.sum.trim()})`);
    check(errs.length === 0, `equipment: no script errors (${errs.join('; ')})`);
    await ctx.close();
    for (const w of [390, 320]) { const c2 = await browser.newContext({ viewport: { width: w, height: 800 }, timezoneId: 'America/New_York' }), p2 = await c2.newPage();
      await c2.route('**/*', (r) => (r.request().url().startsWith('http://127.0.0.1') ? local(r, r.request().url()) : r.abort()));
      await p2.goto(base + '?case=humid'); await p2.waitForFunction(() => document.body.dataset.ready, null, { timeout: 20000 }).catch(() => {});
      await p2.click('#smEquip summary'); await p2.click('[data-sub=ex] summary'); await p2.click('[data-sub=src] summary');
      check(await p2.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1, `equipment ${w}: the open section fits (the gun table scrolls inside its own frame)`); await c2.close(); }
  }
  { // share: Copy link carries the resort and the frozen sample, nothing else
    const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, timezoneId: 'America/New_York', permissions: ['clipboard-read', 'clipboard-write'] }), page = await ctx.newPage();
    await ctx.route('**/*', (r) => (r.request().url().startsWith('http://127.0.0.1') ? local(r, r.request().url()) : r.abort()));
    await page.goto(base + '?case=rainmorning&site=snow-trails'); await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 20000 }).catch(() => {});
    await page.click('#smCopy'); await page.waitForTimeout(200);
    const got = await page.evaluate(async () => ({ msg: document.getElementById('smCopyMsg').textContent, link: document.getElementById('smCopy').dataset.link, clip: await navigator.clipboard.readText().catch(() => '') }));
    const u = new URL(got.link || 'http://x/');
    check(u.searchParams.get('site') === 'snow-trails' && u.searchParams.get('case') === 'rainmorning' && [...u.searchParams.keys()].length === 2 && got.clip === got.link && got.msg === 'Link copied', `share: Copy link copies this resort and sample (${got.link})`);
    await ctx.close();
  }
  { // second demo location: Snow Trails, chosen by tab and remembered
    const ctx = await browser.newContext({ ...DESK, timezoneId: 'America/New_York' }), page = await ctx.newPage(), lats = [], errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await ctx.route('**/*', (r) => { const u = r.request().url();
      if (u.startsWith('http://127.0.0.1')) return local(r, u);
      if (u.startsWith('https://api.open-meteo.com/v1/forecast')) return forecastRoute(r, u, (sp) => { if (sp.get('models') === 'gfs_seamless') lats.push(sp.get('latitude')); });
      if (/meta\.json/.test(u)) return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ last_run_initialisation_time: Math.floor(AT / 1000) - 3600 }) });
      return r.abort(); });
    await page.goto(base + '?data=personal'); await page.waitForFunction(() => document.body.dataset.ready);
    check((await page.textContent('#smSite')) === 'Perfect North Slopes area, IN' && lats[0] === '39.14717', `desktop sites: Perfect North by default (${lats[0]})`);
    await page.click('#smSites a[data-site="snow-trails"]'); await page.waitForFunction(() => document.body.dataset.ready);
    check((await page.textContent('#smSite')) === 'Snow Trails area, OH' && lats[1] === '40.67253', `desktop sites: Snow Trails tab loads its own point (${lats[1]})`);
    check(await page.$eval('#smSites a[aria-current="page"]', (a) => a.dataset.site) === 'snow-trails', 'desktop sites: current tab marked');
    await page.goto(base + '?data=personal'); await page.waitForFunction(() => document.body.dataset.ready);
    check((await page.textContent('#smSite')) === 'Snow Trails area, OH', 'desktop sites: choice remembered');
    await page.goto(base + '?site=perfect-north&case=midnight'); await page.waitForFunction(() => document.body.dataset.ready);
    check((await page.getAttribute('#smSites a[data-site="snow-trails"]', 'href')) === '?site=snow-trails&case=midnight', 'desktop sites: tabs keep a frozen case');
    check(!errors.length, `desktop sites: no errors ${errors.join('; ')}`);
    await ctx.close();
  }
  for (const [dev, opt] of [['desktop', DESK], ['phone', PHONE]]) { // Region tab (owner decision heads-up#76 8037694422, Option A)
    for (const mode of ['case', 'live']) {
      const ctx = await browser.newContext({ ...opt, timezoneId: 'America/New_York' }), page = await ctx.newPage(), errors = [], asked = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await ctx.route('**/*', (r) => { const u = r.request().url();
        if (u.startsWith('http://127.0.0.1')) return local(r, u);
        if (u.startsWith('https://api.open-meteo.com/v1/forecast')) { const sp = new URL(u).searchParams, lat = sp.get('latitude').split(','), lon = sp.get('longitude').split(',');
          asked.push(lat.length); const pts = lat.map((a, i) => ({ lat: +a, lon: +lon[i] })), ans = K.region(pts), shift = Math.floor(AT / 3600e3) * 3600e3 - K.NOW;
          ans.forEach((a) => { a.hourly.time = a.hourly.time.map((t) => t + shift / 1000); });
          return r.fulfill({ contentType: 'application/json', body: JSON.stringify(ans) }); }
        if (/meta\.json/.test(u)) return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ last_run_initialisation_time: Math.floor(AT / 1000) - 3600 }) });
        return r.abort(); });
      await page.goto(base + '?site=region' + (mode === 'case' ? '&case=sustained' : '&data=personal'));
      await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 20000 }).catch(() => {});
      const r = await page.evaluate(() => ({ ready: document.body.dataset.ready, lead: document.querySelector('[data-region-lead]')?.textContent || '', counts: window.__sm?.counts,
        cells: window.__sm?.cells.length, layer: !!window.__sm?.map.getLayer('sm-grid-fill'), pins: [...document.querySelectorAll('.sm-pin')].map((a) => a.getAttribute('href')),
        sites: [...document.querySelectorAll('.sm-rsites li')].map((l) => l.textContent.replace(/\s+/g, ' ').trim()), hidden: ['smHead', 'smSurface', 'smZones', 'smHandoff', 'smNights', 'smTimeline'].every((id) => document.getElementById(id).hidden),
        current: document.querySelector('.sm-tab[aria-current="page"]')?.dataset.site, hx: document.documentElement.scrollWidth - innerWidth, src: document.getElementById('smSource').textContent }));
      const tag = `${dev} region ${mode}:`;
      check(r.ready === '1' && !errors.length, `${tag} renders without errors ${errors.join('; ')}`);
      check(r.cells === 90 && r.layer, `${tag} 90 grid cells drawn (${r.cells})`);
      check(r.counts && r.counts.favorable === 72 && r.counts.marginal === 9 && r.counts.tooWarm === 9, `${tag} sample scores: warm south, windy north-west (${JSON.stringify(r.counts)})`);
      check(/^Favorable in 80% of the region · Marginal 10% · Too warm 10%$/.test(r.lead), `${tag} one-line summary (${r.lead})`);
      check(r.pins.join() === '?site=perfect-north,?site=snow-trails' && r.sites.length === 2 && r.sites.every((x) => /Favorable/.test(x)), `${tag} only the two demo points, each linking to its screen`);
      check(r.hidden && r.current === 'region', `${tag} resort sections hidden, Region tab current`);
      check(r.hx <= 1, `${tag} no sideways page scroll (${r.hx}px)`);
      if (mode === 'live') { check(asked.length === 1 && asked[0] === 92, `${tag} one multi-point request for 90 cells + 2 points (${asked.join()})`); check(/^Open-Meteo GFS, not your Blend · HRRR run/.test(r.src), `${tag} source says it is not the Blend (${r.src})`); }
      else check(/Not a forecast/.test(r.src), `${tag} labelled as a frozen sample`);
      if (mode === 'case') { await page.click('#smProfile summary'); await page.fill('#smProfile input[data-k="startWbF"]', '20'); await page.dispatchEvent('#smProfile input[data-k="startWbF"]', 'change');
        await page.waitForFunction(() => window.__sm && window.__sm.counts.favorable !== 72, null, { timeout: 5000 }).catch(() => {});
        check((await page.evaluate(() => window.__sm.counts.favorable)) < 72, `${tag} profile edit re-scores the grid`);
        await page.click('#smReset'); }
      if (mode === 'case') await page.screenshot({ path: path.join(out, `region-${dev}.png`), fullPage: true });
      await ctx.close();
    }
  }
  /* zero Open-Meteo traffic by default (heads-up #84 8185952800): with NOAA's point files unusable, the resort screen and
     the Region map say the forecast is unavailable and ask Open-Meteo nothing, unless the URL carries the explicit private
     opt-in (?data=personal); a copied link never carries it */
  for (const [what, u, sel] of [['resort', '', '#smHead'], ['region', '?site=region', '#smRegion']]) {
    const ctx = await browser.newContext({ ...DESK, timezoneId: 'America/New_York' }), page = await ctx.newPage(), om = [], errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await ctx.route('**/*', (r) => { const x = r.request().url();
      if (x.startsWith('http://127.0.0.1')) return /\/feeds\/points\//.test(x) ? r.fulfill({ status: 404, body: '' }) : r.continue(); // NOAA's point files unusable
      if (/open-meteo\.com/.test(x)) om.push(x); return r.abort(); });
    await page.goto(base + u); await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 20000 }).catch(() => {});
    const st = await page.evaluate((q) => ({ ready: document.body.dataset.ready, text: (document.querySelector(q) || {}).textContent || '' }), sel);
    check(!om.length && st.ready === 'error' && /Forecast unavailable/.test(st.text) && !errors.length, `default, NOAA files unusable (${what}): forecast unavailable, no Open-Meteo request (${om.length} asked; ${st.ready})`);
    om.length = 0; await page.goto(base + u + (u ? '&' : '?') + 'data=personal'); await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 20000 }).catch(() => {});
    check(om.length > 0, `explicit private opt-in (${what}, ?data=personal): the labelled Open-Meteo fallback is still offered (${om.length} asked)`);
    if (what === 'resort') { const link = await page.evaluate(async () => { document.getElementById('smCopy').click(); await new Promise((r) => setTimeout(r, 300)); return document.getElementById('smCopy').dataset.link || ''; });
      const tab = await page.getAttribute('#smSites a[data-site="snow-trails"]', 'href');
      check(tab === '?site=snow-trails&data=personal', `the site tabs keep the private opt-in, so it never switches off silently (${tab})`);
      check(/snowmaking\.html\?site=/.test(link) && !/data=personal/.test(link), `a copied link never carries the private opt-in (${link.replace(/^https?:\/\/[^/]+/, '')})`); }
    await ctx.close();
  }
  await browser.close(); srv.close();
  console.log(failed ? `FAILED ${failed}` : 'ok - snowmaking browser check'); process.exit(failed ? 1 : 0);
})();
