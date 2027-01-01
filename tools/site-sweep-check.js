#!/usr/bin/env node
/* Whole-site layout sweep against a simulated network: every page on a phone and a desktop, light and dark.
   Reports horizontal page overflow (and the elements causing it), clipped controls, form controls without an accessible
   name, hourly headers that wrap, and layout shift after the page has settled. Weather data are synthetic (tests/fixtures/source-sim.js plus ACIS/CLI
   stubs); no request reaches a provider. Usage: node tools/site-sweep-check.js [screenshot-dir] [page-filter] */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const sim = require('../tests/fixtures/source-sim.js');
const root = path.resolve(__dirname, '..'), shots = process.argv[2] || null, only = process.argv[3] || null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const NOW = Date.parse('2026-11-11T13:30:00Z'); // 8:30 AM EST: the start of a working day
const CLI = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/almanac/nws-cli-cvg-20261110.json'), 'utf8'));
const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const f = path.resolve(root, rel || 'index.html'); if (!f.startsWith(root + path.sep)) { res.writeHead(403).end(); return; } try { res.setHeader('Content-Type', f.endsWith('.js') ? 'application/javascript' : f.endsWith('.css') ? 'text/css' : f.endsWith('.json') ? 'application/json' : f.endsWith('.svg') ? 'image/svg+xml' : 'text/html'); res.end(fs.readFileSync(f)); } catch { res.writeHead(404).end(); } });
const CORS = { 'Access-Control-Allow-Origin': '*' };
const PAGES = ['index.html', 'blend.html', 'thunder.html', 'severe.html', 'winter.html', 'verify.html', 'almanac.html', 'maps.html', 'meteorologist-beta.html', 'event-beta.html', 'event-beta.html#upcoming'];
let failed = 0; const results = [];
const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };

async function route(ctx, base) {
  await ctx.route('**/*', async (r) => {
    const u = new URL(r.request().url()), json = (b, status = 200) => r.fulfill({ status, headers: CORS, contentType: 'application/json', body: JSON.stringify(b) });
    if (u.origin === base) return r.continue();
    if (u.hostname === 'data.rcc-acis.org') {
      const q = r.request().postDataJSON() || {};
      /* several candidate stations with real-length names, so the station picker appears as it does live */
      if (u.pathname.endsWith('/StnMeta')) return json({ meta: [['CINCINNATI/NORTHERN KENTUCKY INTERNATIONAL AIRPORT', '93814', 'CVG', -84.67, 39.04], ['CINCINNATI MUNICIPAL AIRPORT LUNKEN FIELD', '93812', 'LUK', -84.42, 39.10], ['DAYTON JAMES M COX DAYTON INTERNATIONAL AIRPORT', '93815', 'DAY', -84.22, 39.91], ['COLUMBUS JOHN GLENN COLUMBUS INTERNATIONAL AIRPORT', '14821', 'CMH', -82.88, 39.99]].map(([name, wban, faa, lon, lat]) => ({ name, sids: [wban + ' 1', faa + ' 3'], ll: [lon, lat], valid_daterange: [['1947-01-01', '2026-11-10']] })) });
      if ((q.elems || []).some((e) => e && e.duration)) return json({ data: [] });
      if ((q.elems || []).some((e) => e && e.interval)) return json({ data: [['2025-11-11', '75', '20', '0.50', '1.0']] });
      const normal = (q.elems || []).some((e) => e && e.normal), data = [];
      for (let d = new Date((q.sdate || '2026-11-01') + 'T12:00Z'); d <= new Date((q.edate || '2026-11-10') + 'T12:00Z'); d.setUTCDate(d.getUTCDate() + 1)) {
        const day = d.toISOString().slice(0, 10); data.push([day, ...(normal ? ['56', '37', '0.10', '0.0'] : day >= '2026-11-11' ? ['M', 'M', 'M', 'M', 'M'] : ['60', '40', '0.00', '0.0', '0'])]);
      }
      return json({ data, meta: { valid_daterange: [['1947-01-01', '2026-11-10']] } });
    }
    if (u.hostname === 'api.weather.gov' && u.pathname.startsWith('/products')) {
      if (u.pathname.includes('/locations/') || u.searchParams.get('type') === 'CLI') return json({ '@graph': [{ id: CLI.id, issuingOffice: 'KILN', issuanceTime: CLI.issuanceTime }] });
      return json(CLI);
    }
    if (u.hostname === 'geocoding-api.open-meteo.com') return json({ results: [] });
    if (/^(api|ensemble-api)\.open-meteo\.com$|^api\.weather\.gov$/.test(u.hostname)) {
      const a = await sim.answer(u.href, {}, NOW, []).catch(() => null);
      if (!a || a.hang) return r.fulfill({ status: 503, headers: CORS, body: '' });
      return r.fulfill({ status: a.status, headers: { ...CORS, ...(a.headers || {}) }, contentType: 'application/json', body: a.body });
    }
    return r.fulfill({ status: 503, headers: CORS, body: '' });
  });
}

/* W = the device width: a mobile browser zooms out to fit wide content, so innerWidth itself can grow to match it */
async function measure(p, W) {
  return p.evaluate((W) => {
    const vis = (e) => { const s = getComputedStyle(e); if (s.display === 'none' || s.visibility === 'hidden') return false; const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
    const clipped = (e) => { for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) { const ox = getComputedStyle(a).overflowX; if (ox !== 'visible') return true; } return false; };
    const name = (e) => `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}${e.classList.length ? '.' + [...e.classList].slice(0, 2).join('.') : ''}`;
    const over = [...document.querySelectorAll('body *')].filter((e) => vis(e) && e.getBoundingClientRect().right > W + 1 && !clipped(e) && getComputedStyle(e).position !== 'fixed');
    const top = over.filter((e) => !over.includes(e.parentElement)).slice(0, 5).map((e) => `${name(e)}→${Math.round(e.getBoundingClientRect().right)}`);
    const controls = [...document.querySelectorAll('button, a.btn, a.bx-btn, [role=tab], select, label.chip')].filter(vis);
    const cut = controls.filter((e) => e.tagName !== 'SELECT' && e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).overflow !== 'visible').slice(0, 5).map((e) => `${name(e)} "${e.textContent.trim().slice(0, 24)}"`);
    const cutBy = (e) => { const b = e.getBoundingClientRect(); for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) { const ox = getComputedStyle(a).overflowX; if (ox === 'hidden' || ox === 'clip') { const r = a.getBoundingClientRect(); return b.right > r.right + 1 || b.left < r.left - 1; } if (ox === 'auto' || ox === 'scroll') return false; } return false; };
    const offscreen = controls.filter((e) => { const b = e.getBoundingClientRect(); return ((b.left < -1 || b.right > W + 1) && !clipped(e)) || cutBy(e); }).slice(0, 5).map(name);
    const heads = [...document.querySelectorAll('.hg-hours .hg-hb')].filter(vis);
    const tall = heads.filter((b) => b.getBoundingClientRect().height > parseFloat(getComputedStyle(b).lineHeight || '16') * 1.7 + 8).length;
    return { overflow: Math.max(document.documentElement.scrollWidth, ...over.map((e) => Math.round(e.getBoundingClientRect().right))) - W, top, cut, offscreen, heads: heads.length, wrappedHeads: tall, cls: +(window.__cls || 0).toFixed(3), lateShift: +(window.__late || 0).toFixed(3) };
  }, W);
}

(async () => {
  /* light-theme contrast (#184): text set in the tier hues uses the --*-ink tokens; swatches, borders and backgrounds may keep the bright hue.
     Covers stylesheets, inline styles written by the page scripts, and <style> blocks in the site pages. */
  { const files = [...fs.readdirSync(path.join(root, 'assets')).filter((x) => /\.(css|js)$/.test(x)).map((x) => 'assets/' + x), ...fs.readdirSync(root).filter((x) => x.endsWith('.html'))];
    const bad = []; for (const f of files) fs.readFileSync(path.join(root, f), 'utf8').split('\n').forEach((l, i) => { if (/(^|[^-\w])color:\s*var\(--(monitor|prepare|action)\s*[,)]/.test(l)) bad.push(`${f}:${i + 1}`); });
    check(!bad.length, `text colour in the tier hues uses the --*-ink tokens${bad.length ? ` (bright hue as text at ${bad.join(', ')})` : ''}`); }
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch();
  try {
    for (const page of PAGES.filter((x) => !only || x.includes(only))) for (const phone of [true, false]) for (const theme of ['light', 'dark']) {
      const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 900 }, timezoneId: 'America/New_York', isMobile: phone, hasTouch: phone });
      await route(ctx, base);
      const p = await ctx.newPage(), errors = [];
      p.on('pageerror', (e) => errors.push(e.message.split('\n')[0]));
      await p.clock.install({ time: new Date(NOW) });
      await p.addInitScript((t) => {
        localStorage.setItem('ops_theme', JSON.stringify(t)); localStorage.setItem('fo_analytics_optout', '1');
        window.__cls = 0; window.__late = 0; window.__settled = false;
        new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) { window.__cls += e.value; if (window.__settled) window.__late += e.value; } }).observe({ type: 'layout-shift', buffered: true });
      }, theme);
      const label = `${page} ${phone ? 'phone' : 'desktop'} ${theme}`;
      await p.goto(`${base}/${page.replace('#', '?lat=39.1005&lon=-84.5017&name=Sawyer%20Point#')}${page.includes('?') || page.includes('#') ? '' : '?lat=39.1005&lon=-84.5017&name=Sawyer%20Point'}`);
      await p.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
      await p.waitForTimeout(1500);
      await p.evaluate(() => { window.__settled = true; });
      await p.waitForTimeout(1500); // anything moving now moved after the page looked finished
      const m = await measure(p, phone ? 390 : 1280); m.errors = errors; results.push({ label, ...m });
      if (!results.selfTested) { // the sweep must be able to see what it reports on: a wide element and a cut button
        results.selfTested = true;
        await p.evaluate(() => { const d = document.createElement('div'); d.id = 'sweepProbe'; d.style.cssText = 'width:' + (innerWidth + 300) + 'px;height:4px'; d.innerHTML = '<div style="width:60px;overflow:hidden"><button style="width:200px;white-space:nowrap">Wide probe button</button></div>'; document.body.append(d); });
        const probe = await measure(p, phone ? 390 : 1280); await p.evaluate(() => document.getElementById('sweepProbe').remove());
        check(probe.overflow > 1 && probe.offscreen.length > 0, `self-test: the sweep detects page overflow and a clipped control (+${probe.overflow}px, ${probe.offscreen.join(', ')})`);
      }
      /* the Next 48 hours status changes after load (records and NWS alerts are checked late); every wording it can take must
         keep the section the same height, or the hourly table below jumps (CI caught a 26 px shift on slow runners) */
      if (await p.locator('#next48HeadsUp .heads-up-status').count()) {
        const hs = await p.evaluate(() => { const st = document.querySelector('#next48HeadsUp .heads-up-status'), sec = document.getElementById('next48HeadsUp'), was = st.textContent, out = [];
          const base = 'No additional flags in available guidance.';
          for (const t of [base, base + ' Checking records…', base + ' Checking records… Checking NWS alerts…', base + ' Record checks incomplete.', base + ' Record checks incomplete. NWS alert check unavailable.', 'Model guidance unavailable. Record checks incomplete.']) { st.textContent = t; out.push([t, Math.round(sec.getBoundingClientRect().height)]); }
          st.textContent = was; return out; });
        const hset = new Set(hs.map((x) => x[1]));
        check(hset.size === 1, `${label}: the Next 48 hours status keeps the same height whatever it says${hset.size === 1 ? '' : ` (${JSON.stringify(hs)})`}`);
      }
      /* paging the hourly table and the variable charts: the page around them must not jump */
      for (const [open, next, what] of [['#hourlyTable, #hgWrap, details:has(#hgGrid)', '[data-hg-next]', 'hourly table'], [null, '#evCharts [data-move="1"]', 'variable charts']]) {
        if (open) await p.evaluate((q) => document.querySelectorAll(q).forEach((d) => { if (d.tagName === 'DETAILS') d.open = true; }), open);
        const btn = p.locator(next).first();
        if (!(await btn.count()) || !(await btn.isVisible().catch(() => false)) || !(await btn.isEnabled().catch(() => false))) continue;
        const pos = () => p.evaluate(([q, W]) => { const b = document.querySelector(q), host = b.closest('section, .card, details, .bx-sec') || b.parentElement; let after = host.nextElementSibling; while (after && !after.getBoundingClientRect().height) after = after.nextElementSibling; return { nav: Math.round(b.getBoundingClientRect().top + scrollY), after: after ? Math.round(after.getBoundingClientRect().top + scrollY) : null, sw: document.documentElement.scrollWidth - W, wide: [...host.querySelectorAll('table')].some((t) => t.getBoundingClientRect().width > t.parentElement.getBoundingClientRect().width + 1) }; }, [next, phone ? 390 : 1280]);
        const a = await pos(); const moves = [];
        for (let i = 0; i < 3 && (await btn.isEnabled().catch(() => false)); i++) { await btn.click(); await p.waitForTimeout(150); const b = await pos(); moves.push(b); }
        const jump = moves.some((b) => Math.abs(b.nav - a.nav) > 2 || (a.after != null && Math.abs(b.after - a.after) > 2)), wide = [a, ...moves].some((b) => b.sw > 1 || b.wide);
        check(!jump && !wide, `${label}: paging the ${what} keeps the layout still and inside the page${jump || wide ? ` (${JSON.stringify([a, ...moves])})` : ''}`);
      }
      /* a visitor who did not come from a beta sees no usage notice or Feedback button: nothing is counted for them */
      const fb = await p.evaluate(() => ({ fb: !!document.getElementById('bxFeedback'), pv: !!document.getElementById('bxPrivacy') }));
      if (/-beta\.html/.test(page)) check(fb.fb, `${label}: the beta keeps its Feedback button`);
      if (!/-beta\.html/.test(page)) check(!fb.fb && !fb.pv, `${label}: no beta Feedback button or usage notice for a visitor who did not come from a beta (${JSON.stringify(fb)})`);
      /* every visible form control has an accessible name: a <label>, aria-label, aria-labelledby or title */
      const unnamed = await p.evaluate(() => [...document.querySelectorAll('input:not([type=hidden]),select,textarea')].filter((e) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); if (!r.width || !r.height || cs.visibility === 'hidden') return false;
        return !((e.labels && e.labels.length) || (e.getAttribute('aria-label') || '').trim() || e.getAttribute('aria-labelledby') || (e.getAttribute('title') || '').trim()); }).map((e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.type ? '[' + e.type + ']' : '')));
      check(!unnamed.length, `${label}: every visible form control has an accessible name${unnamed.length ? ` (missing: ${unnamed.join(', ')})` : ''}`);
      check(m.overflow <= 1, `${label}: no horizontal page overflow${m.overflow > 1 ? ` (+${m.overflow}px: ${m.top.join(', ')})` : ''}`);
      check(!m.cut.length && !m.offscreen.length, `${label}: controls are not clipped or off screen${m.cut.length || m.offscreen.length ? ` (${[...m.cut, ...m.offscreen].join('; ')})` : ''}`);
      if (m.heads) check(!m.wrappedHeads, `${label}: hourly headers stay on one line (${m.wrappedHeads} of ${m.heads} wrap)`);
      check(m.lateShift < 0.05, `${label}: no layout jump after the page settles (late shift ${m.lateShift}, total ${m.cls})`);
      /* ARIA (axe aria-required-parent): every tab sits in a tablist */
      const aria = await p.evaluate(() => { const name = (e) => `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}`;
        const orphans = [...document.querySelectorAll('[role=tab]')].filter((t) => !t.closest('[role=tablist]')).map((t) => `${name(t.parentElement)} > "${t.textContent.trim().slice(0, 20)}"`);
        return { orphans: [...new Set(orphans)].slice(0, 5) }; });
      if (page === 'blend.html') check(!aria.orphans.length, `${label}: every tab sits in a tablist${aria.orphans.length ? ` (${JSON.stringify(aria)})` : ''}`);
      else if (aria.orphans.length) console.log(`note ${label}: tabs outside a tablist ${JSON.stringify(aria)}`);
      /* axe page-has-heading-one: Blend names the page with a level-one heading (visually hidden) */
      if (page === 'blend.html') { const h1 = await p.evaluate(() => [...document.querySelectorAll('h1')].map((h) => h.textContent.trim()));
        check(h1.includes('Model Blend'), `${label}: page has a level-one heading "Model Blend" (${JSON.stringify(h1)})`); }
      /* axe page-has-heading-one on Forecast Ops, Thunder, Winter, Severe and Verify: one visually hidden level-one heading names the page */
      const H1 = { 'index.html': 'Forecast Ops', 'thunder.html': 'Thunder', 'maps.html': 'Model Maps', 'meteorologist-beta.html': 'Meteorologist beta', 'winter.html': 'Winter', 'severe.html': 'Severe', 'verify.html': 'Forecast verification' };
      if (H1[page]) { const h1 = await p.evaluate(() => [...document.querySelectorAll('h1')].map((h) => h.textContent.trim()));
        check(h1.length === 1 && h1[0] === H1[page], `${label}: one level-one heading "${H1[page]}" (${JSON.stringify(h1)})`); }
      /* axe aria-allowed-attr: links never carry aria-pressed (the Maps Tri-State | CONUS switch marks the current one with aria-current) */
      { const lp = await p.evaluate(() => [...document.querySelectorAll('a[aria-pressed]')].map((a) => a.getAttribute('href')));
        check(!lp.length, `${label}: no link carries aria-pressed${lp.length ? ` (${lp.join(', ')})` : ''}`);
        if (page === 'maps.html') { const cur = await p.evaluate(() => [...document.querySelectorAll('#regionSeg a[aria-current="page"]')].map((a) => a.textContent.trim()));
          check(cur.length === 1 && cur[0] === 'Tri-State', `${label}: the Tri-State region link is marked current (${JSON.stringify(cur)})`); } }
      /* Meteorologist beta menu (Q-18): the five tool cards, Weather Threats first, and no empty slot in the grid. The Threats card
         was added on beta only (Nov 24) and dropped by the Dec 30 beta sync from main, leaving a blank fifth column; only the
         post-push beta check saw it. Every row of cards reaches the grid's right edge at every width */
      if (page === 'meteorologist-beta.html') { const m = await p.evaluate(() => { const g = document.getElementById('tools'), gr = g.getBoundingClientRect();
          const cards = [...g.querySelectorAll('.hubcard')].map((c) => ({ t: c.querySelector('h2').textContent.trim(), r: c.getBoundingClientRect() }));
          const rows = {}; cards.forEach((c) => { const k = Math.round(c.r.top); rows[k] = Math.max(rows[k] || 0, c.r.right); });
          return { names: cards.map((c) => c.t), short: Object.values(rows).map((r) => Math.round(gr.right - r)).filter((d) => d > 2) }; });
        check(m.names.join('|') === 'Weather Threats|Severe|Winter|Almanac|Model Maps' && !m.short.length,
          `${label}: tool cards Weather Threats, Severe, Winter, Almanac, Model Maps, with no empty grid slot (${m.names.join(', ')}${m.short.length ? `; a row ends ${m.short.join(', ')} px short of the grid` : ''})`); }
      /* axe heading-order: rendered heading levels never skip on the way down (h1 then h3 with no h2 between); hidden headings and
         closed panels don't count, visually hidden (sr-only) ones do */
      { const lv = await p.evaluate(() => [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter((h) => h.checkVisibility()).map((h) => +h.tagName[1]));
        const skip = lv.findIndex((l, i) => i > 0 && l > lv[i - 1] + 1);
        check(skip < 0, `${label}: heading levels do not skip (${lv.join('')}${skip >= 0 ? `; h${lv[skip - 1]} then h${lv[skip]}` : ''})`); }
      /* Almanac departures and badges (warm, cold, wet, dry) are readable text: 4.5:1 or better on their own card, in both themes */
      if (page === 'almanac.html') { const low = await p.evaluate(() => {
          const rgb = (s) => (s.match(/[\d.]+/g) || []).map(Number), lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }; return .2126 * f(r) + .7152 * f(g) + .0722 * f(b); };
          const bg = (e) => { for (let x = e; x; x = x.parentElement) { const c = rgb(getComputedStyle(x).backgroundColor); if (c.length === 3 || c[3] > .99) return c.slice(0, 3); } return [255, 255, 255]; };
          const els = [...document.querySelectorAll('.wndep, .wnbadge')].filter((e) => e.checkVisibility() && e.textContent.trim());
          return { n: els.length, low: els.map((e) => { const a = lum(rgb(getComputedStyle(e).color).slice(0, 3)), b = lum(bg(e)); return { t: e.className + ' "' + e.textContent.trim().slice(0, 20) + '"', r: +((Math.max(a, b) + .05) / (Math.min(a, b) + .05)).toFixed(2) }; }).filter((x) => x.r < 4.5) }; });
        check(low.n > 0 && !low.low.length, `${label}: almanac departures and badges have 4.5:1 contrast (${low.n} checked${low.low.length ? `; low: ${low.low.map((x) => `${x.t} ${x.r}`).join(', ')}` : ''})`); }
      /* axe landmark-unique and region: two sidebars get distinct names; the Severe views note sits inside the views nav */
      if (['index.html', 'thunder.html', 'severe.html', 'winter.html'].includes(page)) {
        const lm = await p.evaluate(() => { const L = [...document.querySelectorAll('aside, nav')].map((e) => `${e.tagName.toLowerCase()}:${(e.getAttribute('aria-label') || '').trim()}`);
          const x = document.querySelector('.viewtabs-x'); return { L, dup: L.filter((v, i) => L.indexOf(v) !== i || /:$/.test(v)), note: x ? !!x.closest('nav[aria-label]') : null }; });
        check(!lm.dup.length, `${label}: every sidebar and nav landmark has its own name (${JSON.stringify(lm.L)})`);
        if (lm.note !== null) check(lm.note, `${label}: the Severe views note sits inside the "Severe views" nav`); }
      /* with the Decision briefing open, the briefing title sits under the page heading: still one h1 */
      if (page === 'blend.html') { await p.click('#viewMode'); await p.waitForTimeout(600);
        const bh = await p.evaluate(() => ({ open: !document.getElementById('briefingView').hidden, h1: [...document.querySelectorAll('h1')].map((h) => h.textContent.trim()) }));
        await p.click('#viewMode'); await p.waitForTimeout(300);
        check(bh.open && bh.h1.length === 1 && bh.h1[0] === 'Model Blend', `${label}: Decision briefing open, one level-one heading (${JSON.stringify(bh)})`); }
      /* the fetch outcome is announced: the run message itself sits in a folded panel */
      /* Model Blend opens on the commercial profile by default (assets/ops-data.js), which announces its sources, not models */
      if (page === 'blend.html') { const rs = await p.evaluate(() => { const s = document.getElementById('runStatus'); return s ? { role: s.getAttribute('role'), text: s.textContent.trim(), folded: !!s.closest('details:not([open])') } : null; });
        check(!!rs && rs.role === 'status' && /^Forecast loaded(: \d+ models| on the commercial profile: \d+ sources?, \d+ not used\.$)/.test(rs.text) && !rs.folded, `${label}: the fetch outcome is announced to screen readers (${JSON.stringify(rs)})`); }
      /* the Daily table carries no bare asterisk (NWS proration notes and bounds live in the day's source details), and no legend for one */
      if (page === 'blend.html') { const st = await p.evaluate(() => { const d = document.getElementById('daily'), n = document.getElementById('dailyNote');
          return { rows: d ? d.querySelectorAll('tbody tr').length : 0, table: d ? (d.textContent.match(/.{0,30}\*.{0,30}/g) || []) : [], note: n ? (n.textContent.match(/.{0,30}\*.{0,30}/g) || []) : [] }; });
        check(st.rows > 0 && !st.table.length && !st.note.length, `${label}: Daily table and its note have no asterisk (${JSON.stringify(st)})`); }
      check(!errors.length, `${label}: no script errors ${errors.join('; ')}`);
      if (shots) await p.screenshot({ path: path.join(shots, `${page.replace(/[#.]/g, '_')}-${phone ? 'phone' : 'desktop'}-${theme}.png`) });
      await ctx.close();
    }
  } finally { await browser.close(); server.close(); }
  console.log(failed ? `${failed} site sweep checks failed` : 'all site sweep checks passed');
  process.exitCode = failed ? 1 : 0;
})();
