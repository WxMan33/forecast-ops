#!/usr/bin/env node
/* Severe and Storm timing: model guidance (Severe's CAPE, shear, SRH, STP, SCP; Storm timing's model thunder signal)
   is hidden on the public page and shown only with the private opt-in ?data=personal (owner decision, heads-up #84
   8189447422; Storm timing decided by the coordinator under it). Its only source today is Open-Meteo, so the public
   pages must ask Open-Meteo nothing, say plainly that the panel isn't shown rather than leave a silent gap, and not
   credit Open-Meteo. Storm timing keeps the official NWS thunder chance. Every outside request is answered locally
   (a synthetic NWS grid) or refused; nothing reaches a provider.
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

/* a synthetic NWS point and grid: the thunder chance in 6-hour periods from the current hour (10, 20, 30, …%) */
const H = 3600e3;
function nwsAnswer(u, { thunder = true } = {}) {
  const now = Date.now(), t0 = Math.floor(now / H) * H, iso = (ms) => new Date(ms).toISOString(), upd = iso(now - H);
  if (u.pathname.startsWith('/alerts')) return { type: 'FeatureCollection', features: [] };
  if (u.pathname.startsWith('/points/')) return { properties: { gridId: 'ILN', gridX: 36, gridY: 37, timeZone: 'America/New_York', forecastZone: 'https://api.weather.gov/zones/forecast/KYZ091', county: 'https://api.weather.gov/zones/county/KYC015',
    forecast: 'https://api.weather.gov/gridpoints/ILN/36,37/forecast', forecastHourly: 'https://api.weather.gov/gridpoints/ILN/36,37/forecast/hourly', forecastGridData: 'https://api.weather.gov/gridpoints/ILN/36,37',
    relativeLocation: { properties: { city: 'Hebron', state: 'KY' } } } };
  if (u.pathname.endsWith('/forecast')) return { properties: { updateTime: upd, periods: [] } };
  if (u.pathname.endsWith('/forecast/hourly')) return { properties: { updateTime: upd, periods: [] } };
  const g = { updateTime: upd, validTimes: `${iso(t0)}/P7D`, temperature: { uom: 'wmoUnit:degC', values: [{ validTime: `${iso(t0)}/PT168H`, value: 10 }] } };
  if (thunder) g.probabilityOfThunder = { uom: 'wmoUnit:percent', values: Array.from({ length: 16 }, (_, k) => ({ validTime: `${iso(t0 + k * 6 * H)}/PT6H`, value: Math.min(90, 10 * (k + 1)) })) };
  return { properties: g };
}

async function open(browser, base, query, viewport = { width: 1280, height: 900 }, page = 'severe.html', nws = null) {
  const ctx = await browser.newContext({ viewport }), p = await ctx.newPage(), om = [], errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  await ctx.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (u.origin === base) return r.continue();
    if (/open-meteo\.com$/.test(u.hostname)) om.push(u.pathname + (u.searchParams.get('models') ? ' models=' + u.searchParams.get('models') : ''));
    if (nws && u.hostname === 'api.weather.gov') return nws.down ? r.fulfill({ status: 500, contentType: 'application/json', body: '{}' }) : r.fulfill({ status: 200, contentType: 'application/geo+json', body: JSON.stringify(nwsAnswer(u, nws)) });
    return r.abort();
  });
  await p.goto(`${base}/${page}?${query}`); await p.waitForTimeout(4000);
  const v = await p.evaluate(() => {
    const vis = (el) => !!(el && el.offsetParent);
    const blocks = [...document.querySelectorAll('[data-models]')];
    return { blocks: blocks.length, shown: blocks.filter(vis).length, note: vis(document.getElementById('modelsOff')),
      noteText: (document.getElementById('modelsOff') || {}).textContent || '', chip: (document.getElementById('dataChip') || {}).textContent || '',
      days: vis(document.getElementById('days')), research: !!document.getElementById('severe-research') && !document.getElementById('severe-research').hidden,
      daily: !!document.getElementById('severe-daily') && !document.getElementById('severe-daily').hidden, spc: !!document.getElementById('officialSpc'), href: location.href,
      credit: ((document.querySelector('.foot-attribution') || {}).textContent || '').replace(/\s+/g, ' '),
      nwsShown: vis(document.getElementById('nwsThunder')), nwsRows: [...document.querySelectorAll('#nwsThunderTable tbody tr')].map((r) => r.textContent.replace(/\s+/g, ' ').trim()),
      headline: ((document.getElementById('headline') || {}).textContent || '').replace(/\s+/g, ' ') };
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
      check(/NO MODEL PANEL/.test(r.chip) && !/no NOAA source/i.test(r.chip), `${label}: the status chip says the model panel isn't shown (never "fetching", a stale state, or "no NOAA source" beside the NBM card)`, r.chip);
      check(!r.days, `${label}: the model run settings are hidden`);
      check(r.research && r.daily && r.spc, `${label}: official SPC and research panels stay on the page`);
      check(!/Open-Meteo/.test(r.credit) && /Storm Prediction Center/.test(r.credit) && /NOAA HRRR/.test(r.credit), `${label}: the footer credits SPC/NWS and NOAA HRRR, not Open-Meteo`, r.credit.slice(0, 160));
      check(r.errors.length === 0, `${label}: no page errors`, r.errors.join(' | '));
    }
    const phone = await open(browser, base, LOC, { width: 390, height: 844 });
    check(phone.om.length === 0 && phone.shown === 0 && phone.note, 'phone width: no Open-Meteo request, panel hidden, note shown', JSON.stringify({ om: phone.om, shown: phone.shown, note: phone.note }));
    const own = await open(browser, base, LOC + '&data=personal');
    check(own.om.length >= 6, `opt-in (?data=personal): the model panel requests its guidance (${own.om.length} Open-Meteo requests)`, own.om.join(', '));
    check(own.shown === own.blocks && !own.note, 'opt-in: every model-guidance block is shown and the note is hidden', `${own.shown}/${own.blocks}, note ${own.note}`);
    check(!/data=personal/.test(own.href), 'opt-in: the page address it leaves for sharing drops the opt-in, so a shared link opens the public page', own.href);
    check(/Open-Meteo/.test(own.credit), 'opt-in: the footer keeps the Open-Meteo + NWS credit, because the panel uses Open-Meteo', own.credit.slice(0, 120));

    /* Storm timing */
    for (const [label, q] of [['Storm timing, public default', LOC], ['Storm timing, commercial profile', LOC + '&data=commercial'], ['Storm timing, near-miss opt-in', LOC + '&data=personalx']]) {
      const r = await open(browser, base, q, undefined, 'thunder.html', {});
      check(r.om.length === 0, `${label}: no Open-Meteo request`, r.om.join(', '));
      check(r.blocks >= 6 && r.shown === 0, `${label}: every model block is hidden (${r.blocks} marked)`, `${r.shown} shown`);
      check(r.note && /not shown on the public page/.test(r.noteText), `${label}: a plain note says the model guidance isn't shown`, r.noteText.slice(0, 120));
      check(r.nwsShown && r.nwsRows.length >= 11 && /[^0-9]10%$/.test(r.nwsRows[0]) && /[^0-9]20%$/.test(r.nwsRows[1]), `${label}: the NWS thunder chance is shown per published period, values as published (${r.nwsRows.length} rows)`, r.nwsRows.slice(0, 3).join(' | '));
      check(/NWS THUNDER/.test(r.headline) && /[^0-9]50%max NWS/.test(r.headline) && /NOAA NBM model guidance/.test(r.headline) && !/Open-Meteo/.test(r.headline), `${label}: the headline gives the highest NWS chance among periods starting in the next 24 h (50%: the fifth 6-hour period) and names the only model guidance shown, NOAA NBM (owner approval 8195527006)`, r.headline.slice(0, 160));
      check(/NWS FORECAST/.test(r.chip), `${label}: the chip names the NWS forecast`, r.chip);
      check(!/Open-Meteo/.test(r.credit) && /National Weather Service/.test(r.credit), `${label}: the footer credits the NWS grid, not Open-Meteo`, r.credit.slice(0, 120));
      check(r.errors.length === 0, `${label}: no page errors`, r.errors.join(' | '));
    }
    const tPhone = await open(browser, base, LOC, { width: 390, height: 844 }, 'thunder.html', {});
    check(tPhone.om.length === 0 && tPhone.shown === 0 && tPhone.nwsShown && tPhone.nwsRows.length >= 11, 'Storm timing, phone width: NWS table shown, models hidden, no Open-Meteo request');
    const tNone = await open(browser, base, LOC, undefined, 'thunder.html', { thunder: false });
    check(tNone.om.length === 0 && /not available/.test(tNone.nwsRows.join(' ')) && /Not an all-clear/.test(tNone.nwsRows.join(' ')) && /NO DATA/.test(tNone.headline), 'Storm timing, grid without a thunder chance: says not available and not an all-clear, never 0%', tNone.nwsRows.join(' | ').slice(0, 160));
    const tDown = await open(browser, base, LOC, undefined, 'thunder.html', { down: true });
    check(tDown.om.length === 0 && /not available/.test(tDown.nwsRows.join(' ')) && /NWS UNAVAILABLE/.test(tDown.chip), 'Storm timing, NWS down: no silent fallback to a model service; the table and chip say the NWS is unavailable', `${tDown.om.join(',')} ${tDown.chip}`);
    check(tDown.errors.length === 0 && tNone.errors.length === 0, 'Storm timing, failures: no page errors', [...tDown.errors, ...tNone.errors].join(' | '));
    const tOwn = await open(browser, base, LOC + '&data=personal', undefined, 'thunder.html', {});
    check(tOwn.om.length >= 6 && tOwn.shown === tOwn.blocks && !tOwn.note && !tOwn.nwsShown, `Storm timing, opt-in: the model views load as today (${tOwn.om.length} Open-Meteo requests), the NWS-only table and note are hidden`, `${tOwn.shown}/${tOwn.blocks}`);
    check(/Open-Meteo/.test(tOwn.credit), 'Storm timing, opt-in: the footer keeps the Open-Meteo + NWS credit');
    check(!/data=personal/.test(tOwn.href), 'Storm timing, opt-in: the page address it leaves for sharing drops the opt-in, as Severe does', tOwn.href);
  } catch (e) { check(false, 'threw: ' + e.message); }
  await browser.close(); server.close();
  console.log(failed ? `${failed} severe public checks failed` : 'all severe public checks passed');
  process.exit(failed ? 1 : 0);
});
