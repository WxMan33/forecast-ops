#!/usr/bin/env node
/* Offline browser check of the Resort map view (snowmaking.html?mode=resort, forecast-ops #223 spec 8048921647) on desktop and
   iPhone: "mapped X of Y" with type filters, missing-asset states, selection from the list and from the map, the bottom-to-top
   card (or its unknown state), the official-map link, wording limits, the three-way mode switch, no sideways scroll, no page
   errors and no outside requests (basemap tiles are refused here, so the lift lines draw over an empty base).
   Usage: node tools/resort-check.js [dir] */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '..'), out = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'resort-check')); fs.mkdirSync(out, { recursive: true });
const R = require(path.join(root, 'assets/resort-core.js')), P = require(path.join(root, 'assets/resort-forecast-points.js'));
const load = (id) => { const j = JSON.parse(fs.readFileSync(path.join(root, `assets/resort-data/${id}.json`), 'utf8')); return R.fromPlan(j.layout, P.plan(j.layout, j.lookups), { id }); };
let R_ZONE6 = null;
const ftS = (m) => Math.round(m * R.M_FT).toLocaleString('en-US');
const serve = () => http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const file = path.resolve(root, rel || 'index.html');
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404).end(); return; }
  const type = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' }[path.extname(file)] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type }); fs.createReadStream(file).pipe(res); });
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, DESK = { viewport: { width: 1366, height: 900 } };
const BANNED = /\b(open|opened|closed|operating|running|on hold|wind hold|safe|unsafe|cleared|available|availability)\b/i;
(async () => {
  const srv = serve().listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}/snowmaking.html`, browser = await chromium.launch();
  const pn = load('perfect-north'), cov = R.coverage(pn), br = load('breckenridge'); R_ZONE6 = R.filter(br, { zone: 'peak6' }).length;
  for (const dev of ['desktop', 'phone']) {
    const tag = `${dev} perfect-north:`, ctx = await browser.newContext(dev === 'phone' ? PHONE : DESK), page = await ctx.newPage(), errs = [], outside = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await ctx.route('**/*', (r) => { const u = r.request().url(); if (u.startsWith('http://127.0.0.1')) return r.continue();
      if (/^https:\/\/(tiles\.openfreemap\.org|fonts\.(googleapis|gstatic)\.com)\//.test(u)) return r.abort(); outside.push(u); return r.abort(); });
    await page.goto(`${base}?mode=resort`); await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 15000 });
    await page.waitForFunction(() => document.getElementById('rmMap').dataset.ready, null, { timeout: 15000 }).catch(() => {});
    const h = await page.evaluate(() => ({ mapped: document.querySelector('[data-mapped]').textContent, lead: document.querySelector('#rmHead .sm-big').textContent.replace(/\s+/g, ' ').trim(),
      chips: [...document.querySelectorAll('#rmHead [data-type]')].map((b) => `${b.dataset.type || 'all'}:${(b.querySelector('[data-count]') || {}).textContent || ''}`).join('|'),
      missing: (document.querySelector('[data-missing]') || {}).textContent || '', official: (document.querySelector('[data-official]') || {}).href || '',
      items: [...document.querySelectorAll('#rmList [data-lift]')].map((b) => b.dataset.lift), card: document.querySelector('[data-card]').dataset.card,
      site: document.querySelector('.sm-site').innerText.replace(/\s+/g, ' ').trim(), src: document.getElementById('smSource').textContent,
      modes: [...document.querySelectorAll('#smMode a')].map((a) => `${a.dataset.mode}:${a.getAttribute('href')}:${a.getAttribute('aria-current') || ''}`).join(','),
      tabs: [...document.querySelectorAll('#smSites [data-resort]')].map((a) => `${a.dataset.resort}:${a.getAttribute('aria-current') || ''}`).join(','),
      others: [...document.querySelectorAll('.sm-page:not(#rmPage)')].every((m) => m.hidden), scroll: document.documentElement.scrollWidth - innerWidth }));
    check(h.lead === `${cov.mapped} public lift lines · the resort lists ${cov.official}` && h.mapped === String(cov.mapped), `${tag} lead "${h.lead}"`);
    check(h.chips === 'all:|chair:5|carpet:7|tow:2', `${tag} type filters show line counts only; the resort's figures stay in the headline and note (${h.chips})`);
    check(/^Fewer public lines than listed: 1 carpet \(7 lines, the resort lists 8\)\. Names aren't cross-checked/.test(h.missing), `${tag} missing assets named (${h.missing.slice(0, 60)})`);
    check(h.official === 'https://perfectnorth.com/', `${tag} the resort's own trail map is linked, not reproduced`);
    check(h.items.length === 14 && h.card === 'none', `${tag} 14 lifts listed; no lift picked yet (${h.items.length})`);
    check(/^Perfect North Slopes, IN public data, no affiliation$/.test(h.site) && /^Public data: lift lines © OpenStreetMap contributors \(ODbL\), USGS 3DEP ground estimates\. Not resort data, unverified\.$/.test(h.src), `${tag} public data, no affiliation (${h.site})`);
    check(h.modes === 'snowmaking:?:,operations:?mode=operations:,resort:?mode=resort:page' && h.tabs === 'perfect-north:page,breckenridge:' && h.others, `${tag} mode switch has three modes, Resort map current; resort picker (${h.modes})`);
    /* filter: carpets have no lines */
    await page.click('#rmHead [data-type="carpet"]');
    const f = await page.evaluate(() => ({ list: document.getElementById('rmList').textContent.trim(), url: location.search, pressed: document.querySelector('#rmHead [data-type="carpet"]').getAttribute('aria-pressed') }));
    const nCarpet = await page.evaluate(() => document.querySelectorAll('#rmList [data-lift]').length);
    check(nCarpet === 7 && /type=carpet/.test(f.url) && f.pressed === 'true', `${tag} Carpets filter lists the 7 mapped carpets (${nCarpet})`);
    await page.click('#rmHead [data-type="chair"]');
    /* select from the list */
    const pick = pn.assets.find((a) => a.name === 'White Chair');
    await page.click(`#rmList [data-lift="${pick.id}"]`);
    const c = await page.evaluate(() => ({ card: document.querySelector('[data-card]').dataset.card, text: document.getElementById('rmCard').innerText.replace(/\s+/g, ' '), url: location.search,
      pressed: [...document.querySelectorAll('#rmList [aria-pressed="true"]')].map((b) => b.dataset.lift), sel: document.getElementById('rmMap').dataset.sel,
      st: (() => { const m = window.ResortView.map(); return m && m.getSource('rm-lines') ? m.getFeatureState({ source: 'rm-lines', id: document.getElementById('rmMap').dataset.sel }) : null; })() }));
    const e = R.ends(pick), r = R.rise(pick);
    check(c.card === pick.id && c.pressed.join() === pick.id && c.sel === pick.id && c.st && c.st.sel === true && new RegExp(`lift=${pick.id}`).test(c.url), `${tag} picking White Chair in the list selects it on the map and in the card`);
    check(e.bottom ? new RegExp(`Top ${ftS(R.bestElevation(e.top).m)} ft ground, terrain estimate Rise ${r.ft.toLocaleString('en-US')} ft estimate from terrain, not a surveyed terminal height Bottom ${ftS(R.bestElevation(e.bottom).m)} ft ground, terrain estimate`).test(c.text)
      : /Bottom and top unknown: no ground elevation at both ends yet/.test(c.text), `${tag} card: ${e.bottom ? 'top, rise (estimate) and bottom' : 'bottom and top unknown'} (${c.text.slice(0, 120)})`);
    check(c.text.includes(`About ${R.lengthFt(pick).toLocaleString('en-US')} ft long (map length)`) && /(Bottom: HRRR cell \d+,\d+|share one forecast cell, so their model weather is the same: HRRR cell \d+,\d+, model ground [\d,]+ ft( \(bottom [\d,]+ ft (above|below)\))?)/.test(c.text) && /Unverified public data: OpenStreetMap way \d+/.test(c.text) && /Operating status isn't shown here\./.test(c.text), `${tag} card: length, unverified OSM source, no status`);
    check(!BANNED.test(c.text.replace("Operating status isn't shown here.", '')), `${tag} card has no status, availability or safety wording`);
    /* a flagged carpet says so in the list and on the card */
    const fl = pn.assets.find((a) => a.flags.length);
    await page.click('#rmHead [data-type=""]').catch(() => {}); await page.click(`#rmList [data-lift="${fl.id}"]`);
    const ft = await page.evaluate((id) => ({ tag: !!document.querySelector(`#rmList [data-lift="${id}"] [data-flagged]`), note: (document.querySelector('#rmCard [data-flags]') || {}).textContent || '' }), fl.id);
    check(ft.tag && ft.note === fl.flags.join(' '), `${tag} flagged lift marked "check" with its note (${ft.note.slice(0, 60)})`);
    /* the basemap is blocked here: the page says so and the lift lines still draw */
    const off = await page.evaluate(() => { const m = window.ResortView.map(); return { basemap: document.getElementById('rmMap').dataset.basemap, note: (document.querySelector('[data-basemap-off]') || {}).textContent || '',
      drawn: m ? [...new Set(m.queryRenderedFeatures({ layers: ['rm-lines'] }).map((f) => f.properties.id))] : [], sel: document.getElementById('rmMap').dataset.sel }; });
    check(off.basemap === 'off' && off.note === 'Basemap unavailable: lift lines only' && !!off.sel && off.drawn.includes(off.sel), `${tag} basemap blocked: says so, and the lift lines still draw, the selected one included (${off.drawn.length} on screen)`);
    /* select from the map: click the middle of Orange Chair's line */
    const orange = pn.assets.find((a) => a.name === 'Orange Chair');
    const pt = await page.evaluate((L) => { const m = window.ResortView.map(); if (!m) return null; document.getElementById('rmMap').scrollIntoView({ block: 'center' });
      const mid = [L[0][0] + (L[L.length - 1][0] - L[0][0]) * 0.7, L[0][1] + (L[L.length - 1][1] - L[0][1]) * 0.7];
      m.jumpTo({ center: mid, zoom: 17 }); const p = m.project(mid), r = m.getCanvas().getBoundingClientRect(); return { x: r.left + p.x, y: r.top + p.y }; }, orange.line);
    if (pt) { await page.waitForTimeout(300); await page.mouse.click(pt.x, pt.y); }
    const mc = await page.evaluate(() => document.querySelector('[data-card]').dataset.card);
    check(mc === orange.id, `${tag} tapping Orange Chair on the map selects it (${mc})`);
    await page.screenshot({ path: path.join(out, `perfect-north-${dev}.png`), fullPage: true });
    { const sts = await page.evaluate(() => [...document.querySelectorAll('.rm-stations [data-station]')].map((x) => x.textContent));
      check(sts.length === 2 && sts.every((x) => /^Cincinnati .* · public airport or road weather station · not on the mountain \(\d+\.\d km/.test(x)), `${tag} nearby stations: CVG and Lunken, both off the mountain (${sts.length})`); }
    check(h.scroll <= 0 && !errs.length && !outside.length, `${tag} no sideways scroll, page errors or outside requests (${errs.concat(outside).join('; ').slice(0, 120)})`);
    await ctx.close();
  }
  /* Breckenridge: total-only published count, zones, exposed upper points */
  for (const dev of ['desktop', 'phone']) {
    const tag = `${dev} breckenridge:`, ctx = await browser.newContext(dev === 'phone' ? PHONE : DESK), page = await ctx.newPage(), errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await ctx.route('**/*', (r) => (r.request().url().startsWith('http://127.0.0.1') ? r.continue() : r.abort()));
    await page.goto(`${base}?mode=resort&resort=breckenridge`); await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 15000 });
    const h = await page.evaluate(() => ({ lead: document.querySelector('#rmHead .sm-big').textContent.replace(/\s+/g, ' ').trim(), site: document.querySelector('.sm-site').innerText.replace(/\s+/g, ' ').trim(),
      chips: [...document.querySelectorAll('#rmHead [data-type]')].map((b) => `${b.dataset.type || 'all'}:${(b.querySelector('[data-count]') || {}).textContent || ''}`).join('|'),
      missing: !!document.querySelector('[data-missing]'), zones: [...document.querySelectorAll('#rmZone option')].map((o) => o.value).join(','), official: (document.querySelector('[data-official]') || {}).href || '',
      scroll: document.documentElement.scrollWidth - innerWidth }));
    check(h.lead === '35 public lift lines · the resort lists 35' && !h.missing && /^Breckenridge, CO public data, no affiliation$/.test(h.site), `${tag} "${h.lead}", public data, no affiliation`);
    check(h.chips === 'all:|chair:20|gondola:1|carpet:10|surface:4', `${tag} type filters show counts only (no per-type published count) (${h.chips})`);
    check(h.zones === ',town,peak9,peak8,peak7,peak6,peak10' && /^https:\/\/www\.breckenridge\.com\//.test(h.official), `${tag} zone picker and the resort's own map link`);
    await page.selectOption('#rmZone', 'peak6');
    const z = await page.evaluate(() => ({ n: document.querySelectorAll('#rmList [data-lift]').length, url: location.search }));
    check(z.n === R_ZONE6 && /zone=peak6/.test(z.url), `${tag} Peak 6 zone filter (${z.n} lifts)`);
    await page.selectOption('#rmZone', '');
    const imp = br.assets.find((a) => a.name === 'Imperial SuperChair');
    await page.click(`#rmList [data-lift="${imp.id}"]`);
    const c = await page.evaluate(() => document.getElementById('rmCard').innerText.replace(/\s+/g, ' '));
    check(/Top 12,840 ft resort figure Rise 939 ft estimate from terrain/.test(c) && /The top is an exposed upper point \(its cell also covers Peak 6 upper, Kensho SuperChair top\)\. Its forecast is a weather input at a terrain point, not a lift-specific wind\./.test(c) && /Nearest station: .*observed, not a forecast/.test(c), `${tag} Imperial card: resort top figure, terrain rise, exposed top, station (${c.slice(0, 90)})`);
    check(!BANNED.test(c.replace("Operating status isn't shown here.", '')), `${tag} card has no status, availability or safety wording`);
    await page.screenshot({ path: path.join(out, `breckenridge-${dev}.png`), fullPage: true });
    /* nearby observing stations (ws2's matchStations): each says it's off the mountain, with the gap to the model ground */
    const sts = await page.evaluate(() => [...document.querySelectorAll('.rm-stations [data-station]')].map((x) => x.textContent));
    check(sts.length === 3 && sts[0] === "Copper Mountain SNOTEL · public snow sensor · not on the mountain (5.4 km from the nearest mapped point) · 883 ft below the model ground it's compared with"
      && /^Breckenridge 5S · weather station, source not stated · not on the mountain/.test(sts[1]), `${tag} nearby stations listed with their match (${sts.length})`);
    check(h.scroll <= 0 && !errs.length, `${tag} no sideways scroll or page errors (${errs.join('; ').slice(0, 120)})`);
    await ctx.close();
  }
  /* a small phone (320 px): no sideways scroll, and every control in the Resort map at least 44 px tall to tap */
  for (const id of ['perfect-north', 'breckenridge']) {
    const ctx = await browser.newContext({ viewport: { width: 320, height: 640 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true }), page = await ctx.newPage();
    await ctx.route('**/*', (r) => (r.request().url().startsWith('http://127.0.0.1') ? r.continue() : r.abort()));
    await page.goto(`${base}?mode=resort&resort=${id}`); await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 15000 });
    const m = await page.evaluate(() => { const all = [...document.querySelectorAll('#rmPage button, #rmPage a, #rmPage select, #rmPage summary, #rmDetails summary, #smSites a, #smMode a')].filter((e) => e.getBoundingClientRect().height > 0);
      return { sw: document.documentElement.scrollWidth, n: all.length, small: all.map((e) => ({ t: (e.textContent || '').trim().slice(0, 24), h: Math.round(e.getBoundingClientRect().height) })).filter((x) => x.h < 44) }; });
    check(m.sw <= 320 && m.n > 10 && !m.small.length, `phone 320 ${id}: no sideways scroll (${m.sw} px), ${m.n} controls all at least 44 px tall${m.small.length ? ` (under: ${JSON.stringify(m.small.slice(0, 4))})` : ''}`);
    await ctx.close(); }
  /* 320 px with every Details panel open (shift brief included): the page never scrolls sideways; a counted-once model note reads as plain text */
  { const ctx = await browser.newContext({ viewport: { width: 320, height: 640 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true }), page = await ctx.newPage();
    await ctx.route('**/*', (r) => (r.request().url().startsWith('http://127.0.0.1') ? r.continue() : r.abort()));
    await page.route(/snowmaking-cases\.js/, async (r) => { const res = await r.fetch(); r.fulfill({ response: res, body: (await res.text()) + ';(function(){const K=window.SnowmakingCases,o=K.blendInput;K.blendInput=function(id){const inp=o(id),ids=Object.keys(inp.hours[0].sources),dup=ids.find((x)=>/gfs/.test(x)),of=ids.find((x)=>/hrrr/.test(x));inp.hours.slice(0,6).forEach((h)=>{if(h.sources[dup])Object.assign(h.sources[dup],{countedOnce:true,sameAs:of});});return inp;};})();' }); });
    await page.goto(`${base}?case=sustained`); await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 15000 });
    const m = await page.evaluate(() => { document.querySelectorAll('details').forEach((d) => { d.open = true; }); const n = document.querySelector('[data-counted-once]'), cs = n && getComputedStyle(n), box = document.querySelector('.sm-hscroll');
      return { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, note: !!n, tt: cs && cs.textTransform, fw: cs && cs.fontWeight, box: !!box, scrolls: box ? box.scrollWidth > box.clientWidth : null, focus: box ? box.tabIndex === 0 && !!box.getAttribute('aria-label') : false }; });
    check(m.sw <= m.cw && m.box && m.focus, `phone 320 snowmaking, all Details open: no sideways page scroll (${m.sw}/${m.cw} px); hand-off table scrolls in its own labelled box (${m.scrolls ? 'scrolls' : 'fits'})`);
    check(m.note && m.tt === 'none' && Number(m.fw) < 600, `counted-once note is plain text (${m.tt}, ${m.fw})`);
    await ctx.close(); }
  /* the Snowmaking page and Mountain Operations keep working with the third mode */
  { const ctx = await browser.newContext(DESK), page = await ctx.newPage();
    await ctx.route('**/*', (r) => (r.request().url().startsWith('http://127.0.0.1') ? r.continue() : r.abort()));
    await page.goto(`${base}?mode=operations`); await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 15000 });
    const m = await page.evaluate(() => [...document.querySelectorAll('#smMode a')].map((a) => `${a.dataset.mode}:${a.getAttribute('href')}:${a.getAttribute('aria-current') || ''}`).join(','));
    check(m === 'snowmaking:?:,operations:?mode=operations:page,resort:?mode=resort:', `Mountain Operations: three modes, its own current (${m})`);
    await ctx.close(); }
  await browser.close(); srv.close();
  console.log(failed ? `FAILED ${failed}` : 'ok - resort browser check'); process.exit(failed ? 1 : 0);
})();
