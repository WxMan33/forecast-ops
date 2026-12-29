#!/usr/bin/env node
/* Severe: the model-guidance panel (CAPE, shear, SRH, STP, SCP) is hidden on the public page and shown only with the
   private opt-in ?data=personal (owner decision, heads-up #84 8189447422). Its only source today is Open-Meteo, so the
   public page must ask Open-Meteo nothing and say plainly that the panel isn't shown, rather than leave a silent gap.
   Every outside request is answered locally or refused; nothing reaches a provider.
   Usage: node tools/severe-public-check.js */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''), f = path.resolve(root, rel || 'index.html');
  if (!f.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, b) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); res.end(b); });
});
let failed = 0;
const check = (ok, name, detail = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || !detail ? '' : ' — ' + detail)); if (!ok) failed++; };
const LOC = 'lat=39.0446&lon=-84.6723&name=CVG%20airport';

async function open(browser, base, query, viewport = { width: 1280, height: 900 }) {
  const ctx = await browser.newContext({ viewport }), p = await ctx.newPage(), om = [], errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  await ctx.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (u.origin === base) return r.continue();
    if (/open-meteo\.com$/.test(u.hostname)) om.push(u.pathname + (u.searchParams.get('models') ? ' models=' + u.searchParams.get('models') : ''));
    return r.abort();
  });
  await p.goto(`${base}/severe.html?${query}`); await p.waitForTimeout(4000);
  const v = await p.evaluate(() => {
    const vis = (el) => !!(el && el.offsetParent);
    const blocks = [...document.querySelectorAll('[data-models]')];
    return { blocks: blocks.length, shown: blocks.filter(vis).length, note: vis(document.getElementById('modelsOff')),
      noteText: (document.getElementById('modelsOff') || {}).textContent || '', chip: (document.getElementById('dataChip') || {}).textContent || '',
      days: vis(document.getElementById('days')), research: !!document.getElementById('severe-research') && !document.getElementById('severe-research').hidden,
      daily: !!document.getElementById('severe-daily') && !document.getElementById('severe-daily').hidden, spc: !!document.getElementById('officialSpc'), href: location.href };
  });
  await ctx.close();
  return { ...v, om, errors };
}

server.listen(0, '127.0.0.1', async () => {
  const base = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch();
  try {
    for (const [label, q] of [['public default', LOC], ['commercial profile', LOC + '&data=commercial'], ['near-miss opt-in (data=personalx)', LOC + '&data=personalx'], ['no location in the address', '']]) {
      const r = await open(browser, base, q);
      check(r.om.length === 0, `${label}: no Open-Meteo request`, r.om.join(', '));
      check(r.blocks >= 9 && r.shown === 0, `${label}: every model-guidance block is hidden (${r.blocks} marked)`, `${r.shown} shown`);
      check(r.note && /not shown on the public page/.test(r.noteText) && /CAPE, shear, SRH, STP and SCP/.test(r.noteText), `${label}: a plain note says the panel isn't shown, not a silent gap`, r.noteText.slice(0, 120));
      check(/NO MODEL GUIDANCE/.test(r.chip), `${label}: the status chip says no model guidance (never "fetching" or a stale state)`, r.chip);
      check(!r.days, `${label}: the model run settings are hidden`);
      check(r.research && r.daily && r.spc, `${label}: official SPC and research panels stay on the page`);
      check(r.errors.length === 0, `${label}: no page errors`, r.errors.join(' | '));
    }
    const phone = await open(browser, base, LOC, { width: 390, height: 844 });
    check(phone.om.length === 0 && phone.shown === 0 && phone.note, 'phone width: no Open-Meteo request, panel hidden, note shown', JSON.stringify({ om: phone.om, shown: phone.shown, note: phone.note }));
    const own = await open(browser, base, LOC + '&data=personal');
    check(own.om.length >= 6, `opt-in (?data=personal): the model panel requests its guidance (${own.om.length} Open-Meteo requests)`, own.om.join(', '));
    check(own.shown === own.blocks && !own.note, 'opt-in: every model-guidance block is shown and the note is hidden', `${own.shown}/${own.blocks}, note ${own.note}`);
    check(!/data=personal/.test(own.href), 'opt-in: the page address it leaves for sharing drops the opt-in, so a shared link opens the public page', own.href);
  } catch (e) { check(false, 'threw: ' + e.message); }
  await browser.close(); server.close();
  console.log(failed ? `${failed} severe public checks failed` : 'all severe public checks passed');
  process.exit(failed ? 1 : 0);
});
