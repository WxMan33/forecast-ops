#!/usr/bin/env node
/* Offline check of the Event Manager dashboard layout: briefing → timeline → details.
   Design case: tests/fixtures/event-orlando-data.js (synthetic Orlando match), plus a quiet match, a partly covered
   match, and the existing Cincinnati overnight and missing-hour fixtures. Real engines and page; data is synthetic.
   Usage: node tools/event-dashboard-check.js [screenshot-dir] */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { execFileSync } = require('node:child_process'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '..'), out = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'event-dashboard')); fs.mkdirSync(out, { recursive: true });
const ORL = fs.readFileSync(path.join(root, 'tests/fixtures/event-orlando-data.js'), 'utf8'), CIN = fs.readFileSync(path.join(root, 'tests/fixtures/event-polish-data.js'), 'utf8');
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const file = path.resolve(root, rel || 'event-beta.html'); if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; } try { res.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html'); res.end(fs.readFileSync(file)); } catch { res.writeHead(404).end(); } });
let failed = 0, browser = null; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const PHONE = { viewport: { width: 390, height: 664 }, deviceScaleFactor: 2 }, DESK = { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 };

async function open(browser, base, { fixture, query = '', device = PHONE, theme = 'light', clock = null }) {
  const ctx = await browser.newContext({ ...device, timezoneId: 'America/New_York' }), p = await ctx.newPage(), errors = [];
  p.on('pageerror', (e) => errors.push(e.message + ' @ ' + String(e.stack || '').split('\n').slice(1, 3).join(' | ')));
  if (clock) await p.clock.install({ time: new Date(clock) });
  await p.addInitScript((t) => { localStorage.setItem('ops_theme', JSON.stringify(t)); localStorage.setItem('beta_analytics_optout', '1'); window.print = () => {}; }, theme);
  await ctx.route('**/*', (r) => { const u = new URL(r.request().url()); if (u.origin !== base) return r.fulfill({ status: 200, body: '' }); if (u.pathname === '/assets/beta-event.js') return r.fulfill({ contentType: 'application/javascript', body: fixture + '\n' + fs.readFileSync(path.join(root, 'assets/beta-event.js'), 'utf8') }); return r.continue(); });
  await p.goto(`${base}/event-beta.html${query}`);
  const ok = await p.waitForFunction(() => document.body.dataset.loaded || document.body.dataset.readiness === 'pending', null, { timeout: 20000 }).then(() => true, () => false);
  if (!ok) throw new Error(`page did not load: decision "${await p.locator('#decision').innerText().catch(() => '?')}" errors ${errors.join('; ')}`);
  await p.waitForTimeout(300);
  return { ctx, p, errors };
}
const row = (f, label) => f.callouts[f.keys.indexOf(label)] || '';
const firstScreen = (p) => p.evaluate(() => { const vh = innerHeight, dd = [...document.querySelectorAll('#keys dd')], last = dd[dd.length - 1], nextDd = document.querySelector('#keys dd.ev-next'), r = (e) => e && e.getBoundingClientRect();
  return { decision: document.getElementById('decision').innerText, keys: [...document.querySelectorAll('#keys dt')].map((d) => d.textContent), callouts: [...document.querySelectorAll('#keys dd')].map((d) => d.innerText.replace(/\s+/g, ' ')),
    decisionBottom: r(document.getElementById('decision')).bottom, nextBottom: nextDd ? r(nextDd).bottom : 9999, calloutsBottom: last ? r(last).bottom : 9999, tiers: [...document.querySelectorAll('#keys dt')].map((d) => !!d.dataset.tier), vh, hscroll: document.documentElement.scrollWidth > innerWidth + 1,
    printTop: r(document.getElementById('printTop')).bottom <= vh && !document.getElementById('printTop').disabled }; });

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch();
  /* ---- Orlando design case: phone and desktop, both themes ---- */
  for (const theme of ['light', 'dark']) for (const [dev, device] of [['phone', PHONE], ['desktop', DESK]]) {
    const L = `orlando ${dev} ${theme}:`, { ctx, p, errors } = await open(browser, base, { fixture: ORL, device, theme });
    const f = await firstScreen(p);
    if (dev === 'phone') {
      check(f.nextBottom <= f.vh && f.calloutsBottom <= f.vh, `${L} decision, callouts and next check fit the first 390×664 screen (next check ends at ${Math.round(f.nextBottom)} px, the last callout at ${Math.round(f.calloutsBottom)} px)`);
      check(f.printTop, `${L} Print / PDF is on the first screen and ready`);
    }
    check(!f.hscroll, `${L} no sideways page scroll`);
    if (theme === 'light' && dev === 'phone') {
      console.log('   decision: ' + f.decision.replace(/\n/g, ' ')); f.keys.forEach((k, i) => console.log(`   ${k}: ${f.callouts[i]}`));
      check(/rain/i.test(f.decision), `${L} the decision is about rain`);
      check(f.keys.join('|') === 'Rain chance|Lightning potential|Gusts|Next check', `${L} three callouts then the next check (${f.keys.join(', ')})`);
      /* the rain number and the planning impact are separate lines; the concern's hours and parts are in the lead line */
      const leadWhen = await p.locator('[data-lead=when]').innerText();
      check(/^Up to 60% in the likeliest hour/.test(row(f, 'Rain chance')) && /Plan for it\. Cover gear and protect power\./.test(row(f, 'Rain chance')) && !/Plan for it · up to/.test(row(f, 'Rain chance')) && /setup through teardown/.test(leadWhen), `${L} rain chance and planning impact on separate lines; the lead says rain affects setup through teardown (${row(f, 'Rain chance')} | ${leadWhen.replace(/\s+/g, ' ')})`);
      check(/^(Moderate|High)/.test(row(f, 'Lightning potential')) && /(Mainly|During) setup/.test(row(f, 'Lightning potential')) && /not detected/.test(row(f, 'Lightning potential')), `${L} lightning potential is mainly a setup concern, labelled as forecast potential`);
      check(/Reach your 25 mph limit/.test(row(f, 'Gusts')) && /(Mainly|During) setup/.test(row(f, 'Gusts')), `${L} gusts reach the 25 mph venue limit, mainly during setup`);
      const keysText = await p.locator('#keys').innerText();
      check(/Rain chance/.test(keysText) && /Lightning potential\s*(Low|Moderate|High|Unavailable|Not available yet)/.test(keysText) && /Next check/.test(keysText), `${L} callout labels read in sentence case as rendered (the live preview check matches this text)`);
      check(row(f, 'Next check').length > 0, `${L} next check with its reason: ${row(f, 'Next check')}`);
      /* the event schedule: each part once with its times, in plain text; no weather bars, legend, badges or hour card */
      const sch = await p.evaluate(() => ({ items: [...document.querySelectorAll('#secTimeline .ev-schedule li')].map((li) => [...li.children].filter((c) => !c.classList.contains('ev-dl-tag')).map((c) => c.innerText).join(' ').replace(/\s+/g, ' ').trim()), /* each part's daylight tag is checked in the daylight and slots checks */
        strips: document.querySelectorAll('#briefView .sch-bar, #briefView .sch-visual').length, weather: document.querySelectorAll('#secTimeline .at, #secTimeline .at-key, #secTimeline .sch-number, #hourReadout').length,
        height: document.getElementById('secTimeline').getBoundingClientRect().height }));
      check(sch.items.length === 4 && /^Setup 1–5 PM$/.test(sch.items[0]) && /^Gates 5–7:30 PM$/.test(sch.items[1]) && /^Event 7:30–9:30 PM$/.test(sch.items[2]) && /^Teardown 9:30–11:30 PM$/.test(sch.items[3]), `${L} event schedule shows each part once with local times (${sch.items.join(' | ')})`);
      check(sch.strips === 1 && sch.weather === 0, `${L} one schedule, with no weather bars, legend, numbered badges or selected-hour card`);
      /* hourly values are one tap away */
      await p.locator('#hourlyLink').click(); await p.waitForTimeout(700);
      const h = await p.evaluate(() => { const d = document.getElementById('secHourly'), r = d.getBoundingClientRect(); return { open: d.open, top: Math.round(r.top), vh: innerHeight, charts: document.querySelectorAll('#evCharts .evc-card').length }; });
      check(h.open && h.top >= -2 && h.top < h.vh / 2 && h.charts === 4, `${L} "View hourly forecast" opens the hourly section and brings it to the top (${JSON.stringify(h)})`);
      await p.locator('#evCharts [data-variable=pop] [data-hour]').nth(2).click(); await p.waitForTimeout(150);
      const a = { sel: +(await p.evaluate(() => document.body.dataset.selected)) };
      await p.locator('#secHourly > summary').click();
      const groups = await p.evaluate(() => [...document.querySelectorAll('#secDetails details.ev-group')].map((d) => `${d.querySelector('summary b').textContent}${d.open ? ' (open)' : ''}`));
      check(groups.length >= 4 && groups.every((x) => !/open/.test(x)), `${L} details grouped and closed by default: ${groups.join(' · ')}`);
    }
    await p.evaluate(() => scrollTo(0, 0));
    await p.screenshot({ path: path.join(out, `orlando-${dev}-${theme}.png`) });
    if (dev === 'phone' && theme === 'light') { await p.screenshot({ path: path.join(out, `orlando-phone-light-full.png`), fullPage: true });
      await p.locator('#secTimeline').screenshot({ path: path.join(out, 'orlando-schedule-phone.png') }); }
    if (dev === 'desktop' && theme === 'light') {
      await p.emulateMedia({ media: 'print' }); await p.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
      const pdfPath = path.join(out, 'orlando-briefing.pdf'), pdf = await p.pdf({ path: pdfPath, preferCSSPageSize: true, printBackground: true });
      const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
      const t = (n) => execFileSync('pdftotext', ['-layout', '-f', String(n), '-l', String(n), pdfPath, '-'], { encoding: 'utf8' });
      check(pages === 2 && /What to plan for/.test(t(1)) && /Next weather check/.test(t(1)) && /Local time/.test(t(2)), `${L} PDF exports as two pages (got ${pages}): handout, then the hour-by-hour table`);
      try { execFileSync('pdftoppm', ['-r', '70', '-png', pdfPath, path.join(out, 'orlando-briefing')]); } catch {}
    }
    check(errors.length === 0, `${L} no script errors ${errors.join('; ')}`);
    await ctx.close();
  }
  /* ---- other cases: quiet, partly covered, and the Cincinnati overnight and missing-hour fixtures ---- */
  const cases = [['orlando quiet', { fixture: ORL, query: '?orl=quiet' }], ['orlando partly covered', { fixture: ORL, query: '?orl=partial' }],
    ['cincinnati overnight', { fixture: CIN, query: '?overnight=1', clock: '2026-11-11T20:30:00Z' }], ['cincinnati missing hour', { fixture: CIN, query: '?gaps=1', clock: '2026-11-11T20:30:00Z' }]];
  for (const [name, o] of cases) for (const [dev, device] of [['phone', PHONE], ['desktop', DESK]]) {
    const L = `${name} ${dev}:`, { ctx, p, errors } = await open(browser, base, { ...o, device });
    const f = await firstScreen(p);
    if (dev === 'phone') check(f.nextBottom <= f.vh || /partly/.test(name), `${L} decision and next check on the first screen (${Math.round(f.nextBottom)} px)`);
    { const ni = f.keys.indexOf('Next check'); check(ni >= 0 && f.keys.filter((k) => k === 'Next check').length === 1 && f.keys.includes('Rain chance') && f.keys.includes('Lightning potential') && f.tiers.slice(0, ni).every(Boolean) && f.tiers.slice(ni + 1).every((t) => !t), `${L} callouts: the concern rows, then one Next check, then the rows that are not a concern (${f.keys.join(', ')})`); }
    check(!f.hscroll, `${L} no sideways page scroll`);
    if (name === 'orlando quiet') check(/No weather concern/.test(f.decision) && /below your 25 mph/i.test(row(f, 'Gusts')) && !(await p.locator('#keys dd[data-tier]').count()), `${L} quiet: no concern, nothing highlighted (${f.decision})`);
    if (name === 'orlando partly covered') check(/partly covered|pending/i.test(await p.locator('#coverage').innerText()), `${L} partial coverage is stated next to the decision: ${(await p.locator('#coverage').innerText()).replace(/\s+/g, ' ').slice(0, 120)}`);
    if (name === 'cincinnati missing hour') { await p.locator('#hourlyLink').click(); await p.waitForTimeout(300); await p.locator('#evCharts [data-variable=pop] [data-hour="' + Date.parse('2026-11-12T19:00Z') + '"]').click();
      const v = await p.locator('#evCharts [data-value=pop]').innerText(); check(v === 'No data', `${L} a missing hour stays missing ("No data", never 0%) one tap away in the hourly forecast`); }
    if (name === 'cincinnati overnight') { const items = await p.evaluate(() => [...document.querySelectorAll('#secTimeline .ev-schedule li')].map((li) => li.innerText.replace(/\s+/g, ' ')));
      check(items.length === 4 && items.some((x) => /Fri/.test(x)), `${L} an overnight schedule names the next day where a part ends after midnight (${items.join(' | ')})`); }
    await p.evaluate(() => scrollTo(0, 0)); await p.screenshot({ path: path.join(out, `${name.replace(/\s+/g, '-')}-${dev}.png`) });
    check(errors.length === 0, `${L} no script errors ${errors.join('; ')}`);
    await ctx.close();
  }
})().catch((e) => { failed++; console.error(e); }).finally(async () => { if (browser) await browser.close().catch(() => {}); server.close(); console.log(failed ? `${failed} dashboard checks failed` : 'all dashboard checks passed'); process.exitCode = failed ? 1 : 0; });
