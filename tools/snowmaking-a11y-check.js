#!/usr/bin/env node
/* Offline accessibility check of snowmaking.html in its three modes (Snowmaking, ?mode=operations, ?mode=resort), on desktop
   and iPhone, dark and light (WCAG 2.2 AA; found with axe-core 4.14):
   - text contrast 4.5:1 or better for the operations "resort" source tag and the resort map's pressed lift-type filter
     (light theme: #9fcbff read 1.54:1 and #E8EDF3 1.07:1);
   - the operations tables that scroll sideways are keyboard-reachable named regions (tabindex 0, role region, a label);
   - no empty table header cells in the operations tables;
   - headings never skip a level (the resort list's lift-type h3 sit under an h2);
   - inputs, selects and disclosure summaries at least 24 px tall (target size 2.5.8);
   - no page errors. Outside requests are refused, so the archived demo data is used.
   Usage: node tools/snowmaking-a11y-check.js [dir] */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '..'), out = process.argv[2] && path.resolve(process.argv[2]);
if (out) fs.mkdirSync(out, { recursive: true });
const serve = () => http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const file = path.resolve(root, rel || 'index.html');
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404).end(); return; }
  const type = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' }[path.extname(file)] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type }); fs.createReadStream(file).pipe(res); });
let failed = 0, passed = 0; const check = (ok, name, detail) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || detail === undefined ? '' : ' :: ' + JSON.stringify(detail))); if (ok) passed++; else failed++; };
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, DESK = { viewport: { width: 1366, height: 900 } };

/* in the page: the contrast of an element's text over the first opaque background behind it */
const probe = () => {
  const P = (s) => { const m = (s.match(/[\d.]+/g) || [0, 0, 0, 0]).map(Number); return m.length < 4 ? m.concat([1]) : m; };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const over = (t, u) => [0, 1, 2].map((i) => t[i] * t[3] + u[i] * (1 - t[3])).concat([1]);
  const bgOf = (el) => { const L = []; for (let e = el; e; e = e.parentElement) { const c = P(getComputedStyle(e).backgroundColor); if (c[3] > 0) { L.push(c); if (c[3] >= 1) break; } }
    let r = P(getComputedStyle(document.body).backgroundColor); if (r[3] < 1) r = [255, 255, 255, 1]; for (let i = L.length - 1; i >= 0; i--) r = over(L[i], r); return r; };
  const ratio = (el) => { const bg = bgOf(el), fg = over(P(getComputedStyle(el).color), bg), a = lum(fg), b = lum(bg); return +((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2); };
  const shown = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[hidden]');
  const page = [...document.querySelectorAll('main.sm-page')].find((m) => !m.hidden) || document;
  const ink = (sel) => [...page.querySelectorAll(sel)].filter(shown).map((e) => ({ t: e.textContent.trim().slice(0, 24), r: ratio(e) }));
  /* rendered headings only, as axe counts them (a closed disclosure's headings are skipped) */
  const levels = [...page.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter((h) => h.checkVisibility() || h.classList.contains('sr-only')).map((h) => +h.tagName[1]);
  const top = document.querySelector('h1') && !page.querySelector('h1') ? [1] : [];
  const skips = []; [...top, ...levels].forEach((l, i, a) => { if (i && l > a[i - 1] + 1) skips.push(`h${a[i - 1]} to h${l}`); });
  return {
    resortTag: ink('.mt-kind[data-kind="resort"]'), pressed: ink('.rm-filters .sm-tab[aria-pressed="true"]'),
    scrolls: [...page.querySelectorAll('.sm-scroll')].filter(shown).map((e) => ({ tab: e.getAttribute('tabindex'), role: e.getAttribute('role'), label: e.getAttribute('aria-label') || '' })),
    emptyTh: [...page.querySelectorAll('th')].filter(shown).filter((th) => !th.textContent.trim()).length,
    skips,
    small: [...page.querySelectorAll('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), select, details > summary')].filter(shown)
      .map((e) => ({ t: `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''} "${(e.textContent || e.value || '').trim().slice(0, 20)}"`, h: Math.round(e.getBoundingClientRect().height * 10) / 10 })).filter((x) => x.h < 24),
  };
};

(async () => {
  const srv = serve().listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}/snowmaking.html`, browser = await chromium.launch();
  for (const [mode, qs] of [['snowmaking', ''], ['operations', '?mode=operations'], ['resort', '?mode=resort']]) for (const theme of ['dark', 'light']) for (const [dev, opt] of [['desktop', DESK], ['phone', PHONE]]) {
    const ctx = await browser.newContext(opt), tag = `${mode} ${dev} ${theme}`, errs = [];
    await ctx.addInitScript((t) => { try { localStorage.setItem('ops_theme', JSON.stringify(t)); } catch (e) { /* storage blocked */ } }, theme);
    await ctx.route('**/*', (r) => (r.request().url().startsWith('http://127.0.0.1') ? r.continue() : r.abort()));
    const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
    await page.goto(base + qs, { waitUntil: 'load' }); await page.waitForTimeout(3500);
    const d = await page.evaluate(probe);
    if (mode === 'operations') {
      check(d.resortTag.length > 0 && d.resortTag.every((x) => x.r >= 4.5), `${tag}: "resort" source tags read at 4.5:1 or better (${d.resortTag.map((x) => x.r).join(', ')})`, d.resortTag);
      check(d.scrolls.length >= 3 && d.scrolls.every((s) => s.tab === '0' && s.role === 'region' && s.label), `${tag}: ${d.scrolls.length} scrolling tables are keyboard-reachable named regions`, d.scrolls);
      check(d.emptyTh === 0, `${tag}: no empty table header cells`, d.emptyTh);
    }
    if (mode === 'resort') check(d.pressed.length > 0 && d.pressed.every((x) => x.r >= 4.5), `${tag}: pressed lift-type filter reads at 4.5:1 or better (${d.pressed.map((x) => x.r).join(', ')})`, d.pressed);
    check(d.skips.length === 0, `${tag}: headings never skip a level`, d.skips);
    check(d.small.length === 0, `${tag}: inputs, selects and summaries at least 24 px tall`, d.small);
    check(errs.length === 0, `${tag}: no page errors`, errs);
    if (out) await page.screenshot({ path: path.join(out, `a11y-${mode}-${dev}-${theme}.png`) });
    await ctx.close();
  }
  await browser.close(); srv.close();
  console.log(failed ? `FAILED ${failed} (${passed} passed)` : `ok - snowmaking accessibility check (${passed})`);
  process.exit(failed ? 1 : 0);
})();
