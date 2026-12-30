#!/usr/bin/env node
/* Offline check: JMA is no longer a Blend source (its rights are unconfirmed), so a recipe saved before that change
   can't bring it back. Saved period weights or the older model picker naming JMA: JMA is never requested and never
   shown; the other saved weights still work; a recipe with only JMA on ends with no models in use, as when every model
   is switched off, and a visible note says the Japan model is no longer offered. Pages and engines are the real ones; the network is tests/fixtures/source-sim.js.
   Usage: node tools/blend-saved-jma-check.js */
'use strict';
const path = require('node:path'), http = require('node:http'), fs = require('node:fs'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '..'), sim = require('../tests/fixtures/source-sim.js'), C = require('../assets/ops-core.js');
const { personal } = require('../tests/fixtures/em-profile.js');
const NOW = Date.parse('2026-11-11T20:30:00Z'), CORS = { 'Access-Control-Allow-Origin': '*' };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => { const file = path.resolve(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''));
  if (!file.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (e, d) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }); res.end(d); }); });
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const ids = [...C.config.blend.models.map((m) => m.id), ...C.config.blend.extra.map((e) => e.id)];
const off = Object.fromEntries(ids.map((id) => [id, { on: false, w: 1 }])), both = (o) => ({ near: o, far: o });
const CASES = [
  { name: 'saved period weights: JMA plus GFS and ECMWF IFS', store: { ops_blend_cfg_v: 3, ops_blend_preset: 'custom', ops_blend_period_weights_v1: both({ ...off, jma_seamless: { on: true, w: 3 }, gfs_seamless: { on: true, w: 1 }, ecmwf_ifs025: { on: true, w: 1 } }) },
    inUse: (t) => /In use: ECMWF IFS ×1, GFS ×1\./.test(t) && /ECMWF IFS 50%, GFS 50%/.test(t), want: 'GFS and ECMWF IFS at half each' },
  { name: 'saved period weights: only JMA on', store: { ops_blend_cfg_v: 3, ops_blend_preset: 'custom', ops_blend_period_weights_v1: both({ ...off, jma_seamless: { on: true, w: 1 } }) },
    inUse: (t) => /In use: none\./.test(t), want: 'no models in use, as with every model off', note: true },
  { name: 'older model picker: only JMA on', store: { ops_blend_cfg_v: 3, ops_blend_preset: 'custom', ops_blend_models: { ...off, jma_seamless: { on: true, w: 1 } } },
    inUse: (t) => /In use: /.test(t) && !/JMA/.test(t), want: 'a recipe without JMA' },
];
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port, browser = await chromium.launch();
  try {
    for (const c of CASES) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'America/New_York' }), log = [], asked = [], jma = [], errors = [];
      await ctx.route('**/*', async (r) => {
        const u = new URL(r.request().url()); if (u.origin === base) return r.continue();
        if (/open-meteo\.com$/.test(u.hostname) && /models=/.test(u.search)) { asked.push(u.searchParams.get('models')); if (/jma/.test(u.searchParams.get('models'))) jma.push(u.search); }
        if (/^(api|ensemble-api)\.open-meteo\.com$|^api\.weather\.gov$/.test(u.hostname)) {
          const a = await sim.answer(u.href, {}, NOW, log).catch(() => null);
          if (!a) return r.fulfill({ status: 404, headers: CORS, body: '' }); if (a.hang) return;
          return r.fulfill({ status: a.status, headers: { ...CORS, ...(a.headers || {}) }, contentType: 'application/json', body: a.body }).catch(() => {});
        }
        return r.fulfill({ status: 200, headers: CORS, body: '' });
      });
      await ctx.addInitScript((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, JSON.stringify(v)); localStorage.setItem('fo_analytics_optout', '1'); }, c.store);
      const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message));
      await p.clock.install({ time: new Date(NOW - 60000) }); await p.clock.pauseAt(new Date(NOW));
      await p.goto(personal(`${base}/blend.html?lat=${sim.VENUES.cvg.lat}&lon=${sim.VENUES.cvg.lon}&name=CVG`));
      for (let i = 0; i < 80 && !(await p.evaluate(() => /In use: /.test(document.body.textContent))); i++) { await p.clock.runFor(250); await new Promise((r) => setTimeout(r, 50)); }
      await p.clock.runFor(2000);
      const t = await p.evaluate(() => document.body.textContent.replace(/\s+/g, " ")); // the recipe line sits in a closed section
      check(jma.length === 0 && asked.length > 0, `${c.name}: JMA is never requested (${asked.length} model requests, ${jma.length} for JMA)`);
      check(!/\bJMA\b/.test(t), `${c.name}: JMA is not named anywhere on the page`);
      check(c.inUse(t), `${c.name}: ${c.want} (${(t.match(/In use: [^.]*\./) || ['?'])[0]})`);
      { const note = await p.evaluate(() => { const n = document.getElementById('jmaGone'); return n && !n.hidden && n.offsetParent !== null ? n.textContent : ''; });
        check(c.note ? /^The Japan model is no longer offered\. Pick another model below\.$/.test(note) : note === '', `${c.name}: ${c.note ? 'a visible note says the Japan model is no longer offered' : 'no note (models are still in use)'}${note ? ' (' + note + ')' : ''}`); }
      if (c.note) { /* picking a model clears the note */
        await p.evaluate(() => { document.querySelectorAll('#models details').forEach((d) => (d.open = true)); const b = document.getElementById('mp_ops_blend_models_gfs_seamless'); b.checked = true; b.dispatchEvent(new Event('change', { bubbles: true })); b.dispatchEvent(new Event('input', { bubbles: true })); });
        await p.clock.runFor(1500);
        const after = await p.evaluate(() => ({ hidden: document.getElementById('jmaGone').hidden, use: (document.body.textContent.replace(/\s+/g, ' ').match(/In use: [^.]*\./) || ['?'])[0] }));
        check(after.hidden && /GFS/.test(after.use), `${c.name}: picking GFS clears the note (${after.use})`); }
      check(!errors.length, `${c.name}: no page errors ${errors.join(' | ')}`);
      await ctx.close();
    }
  } finally { await browser.close(); server.close(); }
  console.log(failed ? `${failed} saved-JMA check(s) failed` : 'all saved-JMA checks passed'); process.exit(failed ? 1 : 0);
})();
