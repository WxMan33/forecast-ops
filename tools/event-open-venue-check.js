#!/usr/bin/env node
/* From the four charts to the venue on Model Blend or the Threat Map, and Back to the same day's charts (heads-up#76
   8071596304; forecast-ops #226). Weather is SYNTHETIC (tests/fixtures/event-slots-data.js, wx=festival): the guidance
   ends Saturday night. The festival sample runs Fri (load-in), Sat, Sun and Mon (teardown); the clock is Wed Nov 25, so
   Friday is the Threat Map's SPC Day 3 and Saturday is past its outlook days. Blend and the Threat Map are stand-in pages
   here; the check is the link (venue, day) and the way back. Not a forecast.
   Usage: node tools/event-open-venue-check.js [out-dir] */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const out = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'event-open-venue')); fs.mkdirSync(out, { recursive: true });
const here = path.resolve(__dirname, '..');
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const CLOCK = '2026-11-25T14:00:00Z';
const DEVICES = [['phone 390', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true }],
  ['phone 320', { viewport: { width: 320, height: 640 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true }], ['desktop', { viewport: { width: 1280, height: 900 } }]];
const serve = (root) => new Promise((ok) => { const s = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const file = path.resolve(root, rel || 'event-beta.html');
  if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
  try { res.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html'); res.end(fs.readFileSync(file)); } catch { res.writeHead(404).end(); } });
  s.listen(0, '127.0.0.1', () => ok({ s, base: 'http://127.0.0.1:' + s.address().port, root })); });
const STUB = (t) => `<!doctype html><title>${t}</title><h1>${t}</h1>`;
async function open(browser, srv, query, device) {
  const ctx = await browser.newContext({ ...device, timezoneId: 'America/Denver' }), p = await ctx.newPage(), errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.clock.install({ time: new Date(CLOCK) });
  await p.addInitScript(() => { localStorage.setItem('ops_theme', JSON.stringify('light')); localStorage.setItem('beta_analytics_optout', '1'); window.print = () => {}; });
  const fx = fs.readFileSync(path.join(here, 'tests/fixtures/event-slots-data.js'), 'utf8');
  await ctx.route('**/*', (r) => { const u = new URL(r.request().url()); if (u.origin !== srv.base) return r.fulfill({ status: 200, body: '' });
    if (u.pathname === '/blend.html') return r.fulfill({ contentType: 'text/html', body: STUB('Model Blend (stand-in)') });
    if (u.pathname === '/threats.html') return r.fulfill({ contentType: 'text/html', body: STUB('Threat Map (stand-in)') });
    if (u.pathname === '/assets/beta-event.js') return r.fulfill({ contentType: 'application/javascript', body: fx + '\n' + fs.readFileSync(path.join(srv.root, 'assets/beta-event.js'), 'utf8') }); return r.continue(); });
  await p.goto(`${srv.base}/event-beta.html${query}`);
  await loaded(p);
  return { ctx, p, errors };
}
const loaded = (p) => p.waitForFunction(() => document.body.dataset.loaded && (document.body.dataset.leadKind || document.body.dataset.readiness === 'pending'), null, { timeout: 25000 }).then(() => p.waitForTimeout(500));
const row = (p) => p.evaluate(() => { const h = document.getElementById('chartsOpen'); if (!h || h.hidden) return null; const r = h.getBoundingClientRect();
  return { links: [...h.querySelectorAll('a')].map((a) => ({ t: a.textContent.trim(), href: a.getAttribute('href'), h: Math.round(a.getBoundingClientRect().height) })), top: Math.round(r.top), vh: innerHeight, hscroll: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 }; });
const where = (p) => p.evaluate(() => ({ day: document.body.dataset.day || '', url: location.search + location.hash, sel: (document.querySelector('#chartDaysEnd select') || {}).value || '',
  chip: (document.querySelector('#dayPick .ev-day.is-on') || { dataset: {} }).dataset.day || '', secTop: Math.round(document.getElementById('evChartsSec').getBoundingClientRect().top), charts: document.getElementById('evCharts').children.length, atEnd: Math.ceil(scrollY + innerHeight) >= document.documentElement.scrollHeight - 2, vh: innerHeight }));
(async () => {
  const browser = await chromium.launch(), srv = await serve(here);
  try {
    for (const [dn, dev] of DEVICES) {
      for (const [day, label, view, target] of [['2026-11-28', 'Day 2 (Sat)', null, 'threats'], ['2026-11-27', 'Day 1 (Fri)', 'day3', 'blend'], ['2026-11-29', 'Day 3 (Sun, no guidance)', null, 'threats']]) {
        const { ctx, p, errors } = await open(browser, srv, `?sample=festival&wx=festival&day=${day}`, dev);
        await p.$eval('#chartsOpen', (e) => e.scrollIntoView({ block: 'end' })); await p.waitForTimeout(300);
        const r = await row(p), n = `${dn} ${label}`;
        check(r && r.links.length === 2 && r.links[0].t === 'Model Blend' && r.links[1].t === 'Threat Map', `${n}: "Open this venue in" Model Blend · Threat Map under the charts`);
        if (!r) { await ctx.close(); continue; }
        check(r.links.every((l) => l.h >= 44) && !r.hscroll, `${n}: links at least 44 px tall (${r.links.map((l) => l.h).join(', ')}), no sideways scroll`);
        const b = new URL(r.links[0].href, srv.base), t = new URL(r.links[1].href, srv.base);
        check(b.pathname === '/blend.html' && b.searchParams.get('lat') === '39.1091' && b.searchParams.get('lon') === '-84.5175' && /^Washington Park/.test(b.searchParams.get('name')), `${n}: Model Blend opens at the venue (${b.search})`);
        check(t.pathname === '/threats.html' && t.searchParams.get('lat') === '39.1091' && t.searchParams.get('tz') === 'America/New_York' && t.searchParams.get('view') === view, `${n}: Threat Map opens at the venue${view ? `, SPC ${view.replace('day', 'Day ')}` : ', next 7 days (past the outlook days)'} (${t.search})`);
        const before = await where(p);
        await Promise.all([p.waitForURL(`**/${target}.html?**`), p.click(`#chartsOpen [data-open="${target}"]`)]);
        check((await p.title()).includes(target === 'blend' ? 'Model Blend' : 'Threat Map'), `${n}: ${target === 'blend' ? 'Model Blend' : 'Threat Map'} opened`);
        await p.goBack(); await loaded(p); await p.waitForTimeout(2800);
        const back = await where(p);
        check(back.day === day && back.sel === day && back.chip === day && back.url.includes(`day=${day}`) && back.url.endsWith('#charts'), `${n}: Back returns to the same day (day ${back.day}, menu ${back.sel}, chip ${back.chip}, ${back.url})`);
        check(((back.secTop >= -4 && back.secTop <= 120) || (back.atEnd && back.secTop >= -4 && back.secTop < back.vh / 2)) && back.charts === before.charts, `${n}: Back lands on the charts (section top ${back.secTop} px${back.atEnd ? ', page end' : ''}; charts ${back.charts})`);
        check(!errors.length, `${n}: no page errors${errors.length ? ' — ' + errors.slice(0, 2).join(' | ') : ''}`);
        if (dn === 'phone 390' && day === '2026-11-28') await p.screenshot({ path: path.join(out, 'phone-back-sat.png') });
        await ctx.close();
      }
    }
    /* a one-day event: the same row, no day control */
    const { ctx, p, errors } = await open(browser, srv, '?sample=wedding&wx=ceremony', DEVICES[0][1]);
    const r = await row(p);
    check(r && r.links.length === 2 && !(await p.$eval('#chartDaysEnd', (e) => !e.hidden)), `wedding (one day): Model Blend · Threat Map shown, no day control`);
    check(!errors.length, 'wedding: no page errors'); await ctx.close();
  } finally { await browser.close(); srv.s.close(); }
  console.log(failed ? `FAILED ${failed}` : 'ok'); process.exit(failed ? 1 : 0);
})();
