/* Threat Map: SPC Mesoscale Discussion source integrity (heads-up#76 THR-01). Read-only; live feeds except the two MD sources, which it refuses.
   Usage: node tools/threats-md-source-check.js [baseUrl]   (default http://localhost:8765; serve the repo root there)
   A: SPC's MD page refused (as every browser sees it: SPC sends no CORS header) and the NOAA map service answering:
      MD is "ok" via the service, and the SPC page is asked once per session, not on every refresh.
   B: both refused: MD is "failed" and the page never says no discussion covers the venue (the banner names it "not responding"). */
const { chromium } = require('playwright');
const HOST = process.argv[2] || 'http://localhost:8765';
(async () => {
  const b = await chromium.launch(); let bad = 0; const res = {};
  for (const mode of ['A', 'B']) {
    const p = await b.newPage({ viewport: { width: 1440, height: 900 } }); const hits = { list: 0, svc: 0 };
    await p.route('https://www.spc.noaa.gov/products/md/**', (r) => { if (/\/md\/$/.test(r.request().url())) hits.list++; return r.abort('failed'); });
    await p.route(/spc_mesoscale_discussion/, (r) => { hits.svc++; return mode === 'B' ? r.abort('failed') : r.continue(); });
    await p.goto(HOST + '/threats.html', { waitUntil: 'domcontentloaded' });
    await p.waitForFunction(() => window.__threats && window.__threats.ready && window.__threats.data && window.__threats.data.sources && window.__threats.data.sources.md && window.__threats.data.sources.md.state !== 'never', null, { timeout: 60000 }).catch(() => {});
    await p.evaluate(() => window.__threats.S && (window.__threats.S.view = 'active'));
    await p.waitForTimeout(65000); // one more refresh cycle: the SPC page must not be asked again
    const r = await p.evaluate(() => { const s = window.__threats.data.sources.md, txt = document.body.innerText; return { state: s.state, via: s.via, error: s.error, txtUnknown: /Mesoscale Discussion status is unknown|Mesoscale Discussions?[^.\n]*not confirmed|MD status unknown/i.test(txt), txtNoMD: /no SPC Mesoscale Discussion covers it/i.test(txt) }; });
    res[mode] = { ...r, hits };
    const ok = mode === 'A' ? r.state === 'ok' && r.via === 'service' && hits.list === 1 : r.state === 'failed' && !r.txtNoMD;
    console.log((ok ? 'PASS ' : 'FAIL ') + mode, JSON.stringify(res[mode])); if (!ok) bad++;
    await p.close();
  }
  await b.close(); process.exit(bad ? 1 : 0);
})();
