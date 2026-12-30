#!/usr/bin/env node
/* Offline browser check of the Mountain Operations view (snowmaking.html?mode=operations, forecast-ops #223). Each frozen
   sample on desktop and iPhone: the lead (new snow by the cutoff, in Mountain Time), report period across the time change,
   shared grid, incomplete intervals, stale or missing stations, unavailable fields, the patrol copy and bulletin link, the
   wording limits, operator check levels, a crew reading, a midnight cutoff, no sideways scroll and no outside requests.
   Usage: node tools/mountain-check.js [dir] */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '..'), out = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'mountain-check')); fs.mkdirSync(out, { recursive: true });
const serve = () => http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const file = path.resolve(root, rel || 'index.html');
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  const type = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' }[path.extname(file)] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type }); fs.createReadStream(file).pipe(res); });
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, DESK = { viewport: { width: 1366, height: 900 } };
const COPY = 'Weather inputs for resort patrol. Use your patrol assessment and procedures for inbounds decisions.';
const EXPECT = {
  storm: { range: '11–17', cut: /^by Sun 5 AM MST$/, period: /\(24 h\)/ },
  quiet: { range: '0', cut: /^by Sat 5 AM MST$/, period: /\(24 h\)/ },
  dst: { range: '2–3', cut: /^by Sun 5 AM MDT$/, period: /\(23 h, time change\)/ },
  missing: { range: '10–17', cut: /^by Sun 5 AM MST$/, period: /\(24 h\)/ },
};
(async () => {
  const srv = serve().listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}/snowmaking.html`, browser = await chromium.launch();
  const open = async (dev, qs, hook) => {
    const ctx = await browser.newContext(dev === 'phone' ? PHONE : DESK), page = await ctx.newPage(), errs = [], outside = [];
    if (hook) hook(page);
    page.on('pageerror', (e) => errs.push(e.message));
    await ctx.route('**/*', (r) => { const u = r.request().url(); if (u.startsWith('http://127.0.0.1')) return r.continue(); if (/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(u)) return r.abort(); outside.push(u); return r.abort(); });
    await page.goto(`${base}?mode=operations${qs}`); await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 10000 });
    return { ctx, page, errs, outside };
  };
  for (const dev of ['desktop', 'phone']) for (const [id, e] of Object.entries(EXPECT)) {
    const tag = `${dev} ${id}:`, { ctx, page, errs, outside } = await open(dev, `&case=${id}`);
    const r = await page.evaluate(() => ({ range: document.querySelector('[data-snow-range]').textContent, cut: document.querySelector('[data-cutoff]').textContent,
      period: document.querySelector('.mt-head .sm-facts').textContent, src: document.getElementById('smSource').textContent, bands: [...document.querySelectorAll('.mt-bands li')].map((li) => li.dataset.band),
      shared: (document.querySelector('[data-shared]') || {}).textContent || '', copy: document.querySelector('[data-patrol-copy]').textContent,
      bull: document.querySelector('[data-bulletin] a') && document.querySelector('[data-bulletin] a').textContent, bullHref: document.querySelector('[data-bulletin] a') && document.querySelector('[data-bulletin] a').getAttribute('href'),
      bullTimes: document.querySelector('[data-bulletin]').textContent, scroll: document.documentElement.scrollWidth - innerWidth,
      na: document.querySelector('[data-unsupported]').textContent, vis: [...document.querySelectorAll('[data-lift] .sm-note')].map((p) => p.textContent).join(' '),
      liftChecks: [...document.querySelectorAll('[data-liftcheck]')].map((p) => p.textContent).join(' '),
      patrol: [...document.querySelectorAll('#mtPatrol > :not(.sm-note)')].map((x) => x.textContent).join(' '),
      lead: document.getElementById('mtHead').textContent + document.getElementById('mtChecks').textContent + document.getElementById('mtGroom').textContent,
      modes: [...document.querySelectorAll('#smMode a')].map((a) => `${a.dataset.mode}:${a.getAttribute('aria-current') || ''}`).join(),
      snowHidden: [...document.querySelectorAll('.sm-page:not(#mtPage)')].every((m) => m.hidden), stale: document.querySelectorAll('[data-stale]').length,
      inc: document.querySelectorAll('[data-incomplete]').length, anemo: (document.querySelector('[data-anemo]') || {}).dataset ? document.querySelector('[data-anemo]').dataset.anemo : null }));
    check(r.range === e.range, `${tag} lead: new snow by the cutoff ${r.range} in (expected ${e.range})`);
    check(e.cut.test(r.cut) && e.period.test(r.period), `${tag} cutoff in Mountain Time (${r.cut}; ${r.period.trim()})`);
    check(/Times in Mountain Time \(M[SD]T\)$/.test(r.src) && /Synthetic, not a forecast/.test(r.src), `${tag} source line says sample and Mountain Time (${r.src})`);
    check(r.bands.join() === 'summit,mid,base' && /^Lower and Mid share one model grid point/.test(r.shared), `${tag} bands high to low; shared grid point named`);
    check(r.copy === COPY, `${tag} patrol copy is ChatGPT's suggested text, verbatim`);
    check(/regional backcountry forecast$/.test(r.bull) && r.bullHref === 'https://avalanche.state.co.us/' && /issued .* expires /.test(r.bullTimes), `${tag} CAIC link labelled "regional backcountry forecast", with issue and expiry`);
    check(/Snow density not available · Powder totals not available/.test(r.na) && /Visibility not available/.test(r.vis), `${tag} unsupported fields stay visibly unavailable`);
    check(!/\b(safe|unsafe|danger|operating|cleared|closed?|closure|reopen|route|mitigat)/i.test(r.liftChecks + r.patrol + r.lead), `${tag} no safety, rating, closure or lift-state wording outside the limits notes`);
    check(r.modes === 'snowmaking:,operations:page,resort:' && r.snowHidden, `${tag} the "New snow & operations" mode is current; the Snowmaking view is hidden`);
    { const ri = await page.evaluate(() => ({ inc: !!document.querySelector('[data-range-incomplete]'), why: (document.querySelector('[data-range-why]') || {}).textContent || '' }));
      check(id === 'missing' ? ri.inc && /^Lower 2 h missing, Mid 2 h missing, so those totals are low$/.test(ri.why) : !ri.inc, `${tag} the lead says when its range is incomplete (${ri.why || 'complete'})`); }
    if (id === 'missing') check(r.stale >= 1 && r.inc >= 3 && r.anemo === 'missing', `${tag} stale SNOTEL, incomplete intervals and a summit anemometer with no reading are shown (stale ${r.stale}, incomplete ${r.inc}, anemometer ${r.anemo})`);
    else check(r.inc === 0, `${tag} no incomplete intervals`);
    check(r.scroll <= 0, `${tag} no sideways scroll (${r.scroll}px)`);
    check(!errs.length && !outside.length, `${tag} no script errors, no outside requests (${errs.concat(outside).join(' | ')})`);
    if (dev === 'phone' || id === 'storm') await page.screenshot({ path: path.join(out, `mt-${id}-${dev}.png`), fullPage: true });
    await ctx.close();
  }
  { /* operator settings: a lift check level flags a scheduled check; a midnight cutoff moves the report */
    const tag = 'desktop storm settings:', { ctx, page } = await open('desktop', '&case=storm');
    /* observation cells never start with a stray comma or dot when a reading has only some fields (a gust without a sustained wind) */
    { const cells = await page.$$eval('#mtObs td[data-o-lift], #mtObs td[data-o-ridge]', (xs) => xs.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
      const lift = cells.filter((c, i) => i % 2 === 1);
      check(cells.length >= 2 && !cells.some((c) => /^[,·]|, ,|· ·/.test(c)) && lift.length && lift.every((c) => /^gusts \d+ mph$|^\d+ mph(, gusts \d+)?$|^(no report|none yet)$/.test(c)), `${tag} observation wind cells read cleanly (${lift.slice(0, 2).join(' | ')})`); }
    await page.click('#mtOps summary'); await page.fill('#mtOps input[data-lift="1"]', '50'); await page.press('#mtOps input[data-lift="1"]', 'Tab');
    let t = await page.textContent('[data-lift="b"] [data-liftcheck]');
    check(/^Scheduled check: gusts forecast to reach 58 mph at Sun 12 AM \(your check level 50 mph\)\.$/.test(t.trim()), `${tag} a check level of 50 mph flags a scheduled check (${t.trim()})`);
    check(/Lift B: scheduled check/.test(await page.textContent('#mtChecks')), `${tag} the check is listed under crew checks`);
    await page.fill('#mtOps input[data-lift="1"]', '70'); await page.press('#mtOps input[data-lift="1"]', 'Tab'); t = await page.textContent('[data-lift="b"] [data-liftcheck]');
    check(/^Below your check level \(70 mph\)\.$/.test(t.trim()), `${tag} above the forecast gusts, no flag (${t.trim()})`);
    await page.fill('#mtOps input[data-k="cutoff"]', '00:00'); await page.press('#mtOps input[data-k="cutoff"]', 'Tab');
    t = await page.textContent('[data-cutoff]'); check(/^by Sun 12 AM MST$/.test(t), `${tag} a midnight cutoff (${t})`);
    await page.reload(); await page.waitForFunction(() => document.body.dataset.ready);
    check(/^by Sun 12 AM MST$/.test(await page.textContent('[data-cutoff]')), `${tag} settings persist on this device`);
    await page.click('#mtOps summary'); await page.click('#mtOpsReset'); check(/^by Sun 5 AM MST$/.test(await page.textContent('[data-cutoff]')), `${tag} reset restores the demo values`);
    /* crew reading: needs a time and a name; then it shows as observed */
    await page.click('#mtObsForm summary'); await page.selectOption('[data-o="band"]', 'base'); await page.fill('[data-o="newIn"]', '3'); await page.click('#mtObsAdd');
    check(/Needs a time, a name/.test(await page.textContent('#mtObsMsg')), `${tag} a reading without time and name is refused`);
    await page.fill('[data-o="t"]', '2026-12-26T13:30'); await page.fill('[data-o="by"]', 'Test crew'); await page.click('#mtObsAdd');
    const o = await page.textContent('tr[data-band="base"] [data-obs]');
    check(/^3 in new.*stake, Sat 1:30 PM MST, Test crew$/.test(o.trim()), `${tag} the reading shows as observed, with time and author (${o.trim()})`);
    { const ct = await page.textContent('#mtChecks'); check(/Mid: no stake or crew reading/.test(ct) && !/Lower( and Mid)?: no stake/.test(ct), `${tag} the crew check for a missing Lower reading clears; Mid's stays`); }
    await ctx.close();
  }
  { /* the Snowmaking view keeps working and links to the new mode */
    const ctx = await browser.newContext(DESK), page = await ctx.newPage();
    await ctx.route('**/*', (r) => (r.request().url().startsWith('http://127.0.0.1') ? r.continue() : r.abort()));
    await page.goto(`${base}?site=snow-trails&case=sustained`); await page.waitForFunction(() => document.body.dataset.ready);
    const m = await page.evaluate(() => ({ hidden: document.getElementById('mtPage').hidden, href: document.querySelector('#smMode [data-mode="operations"]').getAttribute('href'), cur: document.querySelector('#smMode [aria-current]').dataset.mode, head: !!document.querySelector('[data-net-hours]') }));
    /* real archived runs through ws2's data layer (tests/fixtures/mountain) */
    for (const dev of ['desktop', 'phone']) for (const id of ['', 'storm-2026-12-03', 'quiet-2026-12-24']) {
      const tag = `${dev} archived ${id || '(default)'}:`, fetched = [];
      const o = await open(dev, id ? `&case=${id}` : '', (p) => p.on('response', (r) => { if (/mountain-data|fixtures/.test(r.url())) fetched.push(`${new URL(r.url()).pathname} ${r.status()} ${r.headers()['content-type']}`); }));
      /* the quiet night also fetches its earlier run, for the shift board's "What changed?" */
      const want = [id || 'storm-2026-12-03', ...(id === 'quiet-2026-12-24' ? ['quiet-2026-12-24-06z'] : [])].map((x) => `/assets/mountain-data/${x}.json 200 application/json`).sort();
      check(JSON.stringify([...fetched].sort()) === JSON.stringify(want), `${tag} the page fetches the served data path (${fetched.join('; ')})`);
      const a = await o.page.evaluate(() => ({ src: document.getElementById('smSource').textContent, range: document.querySelector('[data-snow-range]').textContent,
        shared: (document.querySelector('[data-shared]') || {}).textContent || '', anemo: (document.querySelector('[data-anemo][data-public]') || {}).textContent || '',
        bull: document.querySelector('[data-bulletin]').textContent, checks: document.getElementById('mtChecks').textContent, level: document.querySelector('[data-level]').textContent,
        ratio: [...document.querySelectorAll('[data-ratio]')].map((x) => x.textContent).join('|'), pinc: [...document.querySelectorAll('[data-p-inc]')].map((x) => x.textContent),
        details: document.getElementById('mtDetails').textContent, cur: (document.querySelector('#smSites [aria-current]') || {}).dataset, scroll: document.documentElement.scrollWidth - innerWidth,
        lead: document.getElementById('mtHead').textContent + document.getElementById('mtChecks').textContent + document.getElementById('mtLifts').textContent }));
      const storm = id !== 'quiet-2026-12-24';
      check(/Real archived data, replayed as of .*; not a live forecast\. · Times in Mountain Time \(MST\)$/.test(a.src) && a.cur && a.cur.case === (id || 'storm-2026-12-03'), `${tag} source line says real archived data, replayed (${a.src})`);
      check(a.range === (storm ? '5–9' : '0'), `${tag} lead from the real run: ${a.range} in by the 5 AM cutoff`);
      check(/^Mid and Summit \(ridge\) share one model grid point/.test(a.shared), `${tag} the shared HRRR cell (Mid and Summit) is named`);
      check(/\(a public station, not a lift anemometer\)/.test(a.anemo), `${tag} the ridge AWOS is labelled a public station, not a lift anemometer`);
      check(/regional backcountry forecast · issue and expiry times not available$/.test(a.bull), `${tag} bulletin times shown as not available, not sample times`);
      { const alt = await o.page.evaluate(() => [...document.querySelectorAll('[data-alt]')].map((x) => x.textContent).join('|'));
        check(/^(Next window (Thu|Fri): beyond this forecast\|?){3}$/.test(alt) && (!storm || /Snow report Base, Mid and Summit \(ridge\): no stake/.test(a.checks)), `${tag} next night past the run says "beyond this forecast"; three bands listed with commas (${alt.split('|')[0]})`); }
      check(storm ? /^16:1 implied by HRRR snow\|16:1 implied by HRRR snow\|11:1 implied by HRRR snow$/.test(a.ratio) : a.ratio === '', `${tag} snow-to-liquid only from HRRR's own snow (${a.ratio || 'none'})`);
      check(a.pinc.length === 6 && a.pinc.every((x) => /^forecast ends (Thu|Fri) 5 PM$/.test(x)), `${tag} 48 and 72 h say where the run ends, not "missing" (${a.pinc[0]})`);
      check(/Station vs forecast/.test(a.details) === storm && /Sources\. HRRR .* ok/.test(a.details) && /Public points with published elevations/.test(a.details), `${tag} Details: sources, verified points${storm ? ', station vs forecast' : ''}`);
      if (!storm) check(/Lift B: public ridge station Berthoud Pass AWOS \(Colorado Mines Peak\) reading is stale/.test(a.checks) && /no report since Wed 2:15 AM MST/.test(a.anemo) && /^Snow level \(NWS\): snow to all elevations · Freezing level: 9,200 ft, at times below the slopes$/.test(a.level.trim()), `${tag} silent AWOS shown with its last report; snow level below the slopes said in words (${a.level.trim()})`);
      check(!/\b(safe|unsafe|danger|operating|cleared|closed?|closure|reopen|route|mitigat)/i.test(a.lead), `${tag} no safety, rating, closure or lift-state wording`);
      { const ui = await o.page.evaluate(() => ({ site: document.querySelector('.sm-site').innerText.replace(/\s+/g, ' ').trim(), x: [...document.querySelectorAll('.mt-bands .mt-bar')].map((b) => Math.round(b.getBoundingClientRect().left)) }));
        check((ui.site.match(/affiliat/gi) || []).length === 1 && ui.x.length === 3 && new Set(ui.x).size === 1, `${tag} the affiliation note reads once; all three bars start at the same x (${ui.site}; ${ui.x.join(',')})`); }
      /* observation path: 6 h up to the replay time, public sensors vs resort instruments, stale/missing as of that time */
      { const ob = () => o.page.evaluate(() => ({ head: document.querySelector('#mtObs .sm-h').textContent, after: (document.querySelector('[data-o-after]') || {}).dataset,
          src: [...document.querySelectorAll('#mtObs [data-src]')].map((x) => `${x.dataset.src}:${x.dataset.state}:${x.querySelector('[data-kind]').dataset.kind}`).join(','),
          srcText: document.querySelector('#mtObs .mt-src').textContent.replace(/\s+/g, ' '), hours: [...document.querySelectorAll('#mtObs [data-ohour]')].map((r) => r.textContent.replace(/\s+/g, ' ').trim()),
          cols: [...document.querySelectorAll('#mtObs thead th')].map((x) => x.textContent).join('|'), lim: document.querySelector('[data-o-limits]').textContent,
          scroll: document.documentElement.scrollWidth - innerWidth }));
        const b = await ob();
        check(b.head === `Observations 6 h to Wed ${storm ? '12' : '4'} PM MST` && b.after && b.after.oAfter === 'false' && b.hours.length === 6, `${tag} observations: 6 h to the run time (${b.head})`);
        check(b.src === `entries:none:resort,snow:ok:public,ridge:${storm ? 'ok' : 'stale'}:public,lift:none:resort`, `${tag} sources: resort entries, public snow sensor, public ridge sensor${storm ? '' : ' (stale)'}, lift instrument not connected (${b.src})`);
        check(/Public sensor Nearby ridge wind sensor, not a lift instrument: Berthoud Pass AWOS/.test(b.srcText) && /Resort Lift wind instrument · none connected/.test(b.srcText), `${tag} the ridge station is a nearby public sensor; no lift instrument is connected`);
        check(b.cols === 'Time|Snow sensor|Ridge wind' && /^Wet bulb: not observed\. Neither station reports humidity\. No lift wind instrument is connected/.test(b.lim), `${tag} wet bulb shown as not observed, not as a value (${b.cols})`);
        check(/^12 PM so far depth 6 in · 34°F none yet$/.test(b.hours[0]) || !storm, `${tag} the hour in progress says "so far" and "none yet" (${b.hours[0]})`);
        if (storm && dev === 'desktop' && !id) {
          await o.page.click('#mtObsForm summary'); await o.page.selectOption('[data-o="band"]', 'mid'); await o.page.fill('[data-o="t"]', '2026-12-02T10:30');
          await o.page.fill('[data-o="newIn"]', '1.5'); await o.page.fill('[data-o="by"]', 'Test crew'); await o.page.click('#mtObsAdd');
          const e = await ob();
          check(/Stake or crew/.test(e.cols) && e.hours.some((h) => /^10 AM Stake Mid: 1\.5 in new 10:30 AM, Test crew/.test(h)) && /entries:ok:resort/.test(e.src), `${tag} a saved stake reading shows in its hour, as a resort entry (${e.hours.find((h) => /Stake/.test(h)) || 'none'})`);
          await o.page.evaluate(() => localStorage.removeItem('mountain_obs_v1')); }
        if (storm) {
          await o.page.$eval('#mtObsT', (r) => { r.value = String(Date.parse('2026-12-03T12:00Z')); r.dispatchEvent(new Event('input')); });
          const c = await ob();
          check(c.head === 'Observations 6 h to Thu 5 AM MST' && c.after.oAfter === 'true' && /^5 AM so far depth 11 in/.test(c.hours[0]) && /^12 AM depth 7 in/.test(c.hours[5]), `${tag} replay past the run: "observations only", depth 7 → 11 in (${c.hours[0]})`);
        }
        check(b.scroll <= 0, `${tag} observations: no sideways scroll`); }
      /* shared shift board: only on the quiet night; elsewhere a link to it */
      { const bd = () => o.page.evaluate(() => ({ items: [...document.querySelectorAll('#mtBoard [data-item]')].map((li) => `${li.dataset.item}:${li.dataset.status}:${li.hasAttribute('data-flag') ? 'flag' : ''}`).join(','),
          label: (document.querySelector('[data-board-label]') || {}).textContent || '', flagged: (document.querySelector('[data-board-flagged]') || {}).textContent || '',
          gr: (document.querySelector('[data-item="gr-race"]') || {}).innerText || '', ev: (document.querySelector('[data-board-event]') || {}).href || '',
          elsewhere: (document.querySelector('[data-board-elsewhere] a') || {}).href || '', text: document.getElementById('mtBoard').textContent, scroll: document.documentElement.scrollWidth - innerWidth }));
        const x = await bd();
        if (storm) check(!x.items && /case=quiet-2026-12-24$/.test(x.elsewhere), `${tag} shift board: links to the quiet night where the sample board is set`);
        else {
          check(x.items === 'sm-upper:progress:,sm-lower:planned:,gr-race:planned:flag,ev-race:planned:' && /^Sample team and plan \(illustrative, not a real crew\)\. Statuses and actual times are entered by people and saved on this device only\.$/.test(x.label), `${tag} shift board: labelled sample, four items in order (${x.items})`);
          check(/Starts before Race hill lower and finish snowmaking stops plus 1 h settle time \(ready 5 AM\)/.test(x.gr) && /Forecast: within your grooming limits/.test(x.gr) && x.flagged === '1 handoff to check', `${tag} shift board: grooming handoff flagged against snowmaking stop plus settle`);
          check(/\/event-beta\.html\?e=/.test(x.ev) && /Clear by Fri 8 AM · race 9:30 AM – 12 PM/.test(x.text) && /wet bulb at or below 27°F for 11 of 11 h/.test(x.text), `${tag} shift board: race clear-by, event brief link from the shared event record, wet bulb hours`);
          check(!/\b(turn on|turn off|assign(ed)? to|must|safe|unsafe|cleared|open the|close the)\b/i.test(x.text.replace('no equipment commands, assignments or opening calls', '')), `${tag} shift board: no commands, assignments or decisions`);
          /* handoff: lower snowmaking recorded done, stopped 3 AM: the grooming flag clears; a held item needs a reason */
          const li = '[data-item="sm-lower"]';
          await o.page.click(`${li} summary`); await o.page.selectOption(`${li} [data-b="status"]`, 'done');
          await o.page.fill(`${li} [data-b="actualStart"]`, '2026-12-24T18:05'); await o.page.fill(`${li} [data-b="actualStop"]`, '2026-12-25T03:00'); await o.page.click(`${li} [data-bsave]`);
          const y = await bd();
          check(y.items === 'sm-upper:progress:,sm-lower:done:,gr-race:planned:,ev-race:planned:' && !y.flagged && /Actual: Thu 6:05 PM – Fri 3 AM/.test(await o.page.innerText(li)), `${tag} shift board: recording the 3 AM stop clears the grooming flag (${y.items})`);
          await o.page.click('[data-item="sm-upper"] summary'); await o.page.selectOption('[data-item="sm-upper"] [data-b="status"]', 'held'); await o.page.click('[data-item="sm-upper"] [data-bsave]');
          check(await o.page.textContent('[data-item="sm-upper"] [data-bmsg]') === 'A held item needs a reason.', `${tag} shift board: held needs a reason`);
          await o.page.click('#mtBoardReset'); check((await bd()).items === x.items, `${tag} shift board: clear entries returns to the sample plan`);
          check(x.scroll <= 0, `${tag} shift board: no sideways scroll`);
          /* "What changed?" against ws2's archived 06Z run: the real runs don't change this plan */
          const wc = await o.page.evaluate(() => (document.querySelector('[data-changed]') || {}).textContent || '');
          check(wc === "What changed since the HRRR 06Z run: nothing changed compared with the HRRR 12Z run, over each item's own hours", `${tag} what changed: compared with the archived 06Z run (${wc})`);
          /* shared constraints: the sample capacities flag water; entered capacities replace them and persist; "Use sample figures" restores */
          const cs = () => o.page.evaluate(() => ({ head: (document.querySelector('[data-constraints]') || {}).textContent || '', over: [...document.querySelectorAll('[data-over]')].map((x) => x.textContent).join(' | '),
            cards: [...document.querySelectorAll('[data-item]')].filter((li) => li.querySelector('[data-bflag="resource"]')).map((li) => li.dataset.item).join(), caps: document.querySelector('[data-caps] summary').textContent,
            draws: (document.querySelector('[data-item="sm-upper"] [data-draws]') || {}).textContent || '' }));
          const c0 = await cs();
          check(c0.head === '1 over capacity (sample capacities)' && c0.over === 'Water: 1,600 gpm planned Thu 6 PM – Fri 1 AM, over the 1,200 gpm entered · Race hill upper snowmaking, Race hill lower and finish snowmaking'
            && c0.cards === 'sm-upper,sm-lower' && c0.caps === 'Capacities (sample figures)' && c0.draws === 'Draws: 2 crew · 1 pump · 900 gpm', `${tag} shared constraints: sample water overlap named with both snowmaking items (${c0.over})`);
          await o.page.click('[data-caps] summary'); await o.page.fill('[data-cap="water"]', '2000'); await o.page.fill('[data-cap="crew"]', '3'); await o.page.click('#mtCapsSave');
          await o.page.reload(); await o.page.waitForSelector('[data-caps]'); const c1 = await cs();
          check(c1.caps === 'Capacities (yours)' && !(await o.page.$('[data-caps-sample]')) && /^Crew on shift: 4 people planned Thu 6 PM – Fri 1 AM, over the 3 people entered/.test(c1.over) && !/Water/.test(c1.over), `${tag} shared constraints: entered capacities replace the sample and persist (${c1.over})`);
          await o.page.click('[data-caps] summary'); await o.page.click('#mtCapsSample'); check((await cs()).over === c0.over, `${tag} shared constraints: "Use sample figures" restores the sample`);
          /* the printed board: one Letter page, every card shown, no controls (the snowmaking handoff's print rule once hid it) */
          await o.page.evaluate(() => { window.print = () => {}; }); await o.page.click('#mtBoardPrint'); await o.page.evaluate(() => document.body.classList.add('mt-printing')); await o.page.emulateMedia({ media: 'print' });
          const pr = await o.page.evaluate(() => { const v = (e) => !!e && e.getBoundingClientRect().height > 0, b = document.getElementById('mtBoard');
            return { board: v(b), cards: [...b.querySelectorAll('[data-item]')].filter(v).length, all: b.querySelectorAll('[data-item]').length, controls: [...b.querySelectorAll('button, details')].filter(v).length,
              printed: b.querySelector('[data-board-printed]').textContent, others: [...document.querySelectorAll('#mtPage > :not(#mtBoard), .sm-top')].filter(v).length }; });
          const pdf = await o.page.pdf({ format: 'Letter', printBackground: true }), pages = (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
          check(pr.board && pr.cards === pr.all && pr.all > 0 && !pr.controls && !pr.others && pages === 1 && /^Printed .+ · /.test(pr.printed), `${tag} printed shift board: ${pr.cards} of ${pr.all} cards on ${pages} page, no controls (${pr.printed.slice(0, 60)})`);
          await o.page.emulateMedia({ media: 'screen' }); await o.page.evaluate(() => document.body.classList.remove('mt-printing'));
        } }
      check(a.scroll <= 0 && !o.errs.length && !o.outside.length, `${tag} no sideways scroll, page errors or outside requests`);
      await o.ctx.close(); }
    { const o = await open('desktop', '&case=quiet-2026-12-24', (p) => p.route('**/assets/mountain-data/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>x</title>' })));
      const src = await o.page.textContent('#smSource');
      check(/^The archived case couldn't be loaded \(not served as JSON\)\. Showing the storm sample instead\./.test(src) && !o.errs.length, `archived: a host that answers with an HTML page instead of the data falls back visibly (${src.slice(0, 90)})`); await o.ctx.close(); }
    { const o = await open('desktop', '&case=quiet-2026-12-24', (p) => p.route('**/assets/mountain-data/quiet-2026-12-24-06z.json', (r) => r.fulfill({ status: 404, body: '' })));
      await o.page.waitForSelector('[data-changed]'); const t = await o.page.textContent('[data-changed]');
      check(t === "What changed: the earlier run couldn't be loaded, so nothing is compared." && !(await o.page.$('[data-ch]')) && !o.errs.length, `what changed: an earlier run that fails to load says so and compares nothing (${t})`); await o.ctx.close(); }
    await page.goto(`${base}?mode=operations&case=nope`); await page.waitForFunction(() => document.body.dataset.ready);
    check(/^Unknown case name\. Showing: Archived storm: Dec 2-3, 2026/.test(await page.textContent('#smSource')), 'operations: an unknown case name says so and shows the archived storm');
    check(m.hidden && m.href === '?mode=operations' && m.cur === 'snowmaking' && m.head, 'snowmaking: the Snowmaking view is unchanged and links to "New snow & operations"');
    await ctx.close();
  }
  await browser.close(); srv.close();
  console.log(failed ? `FAILED ${failed}` : 'ok - mountain browser check'); process.exit(failed ? 1 : 0);
})();
