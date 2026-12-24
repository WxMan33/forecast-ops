#!/usr/bin/env node
/* Live smoke check for the Model Blend beta: one real request per data source the blend depends on, for the public demo
   point (Sawyer Point, Cincinnati). Read-only, five requests, no retries. Prints each status and exits 1 if any
   source fails, so a failure is reproducible with the same command. It does not test the page.
   Licensing: the free Open-Meteo API (api.open-meteo.com, ensemble-api.open-meteo.com) is for non-commercial use.
   A paid beta or commercial offer needs Open-Meteo's commercial API (customer-api / an API key) or another licensed
   source. This check calls the free endpoints the page calls today and reports that gap on every run.
   Usage: node tools/blend-live-smoke.js            free endpoints the page uses today
          node tools/blend-live-smoke.js --licensed  the commercial path: needs OPEN_METEO_API_KEY, fails without it */
'use strict';
const LAT = 39.1005, LON = -84.5017;
const OM = `latitude=${LAT}&longitude=${LON}&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=auto`;
const CHECKS = [
  ['Open-Meteo forecast (GFS, 7 days)', `https://api.open-meteo.com/v1/forecast?${OM}&models=gfs_seamless&forecast_days=7&hourly=temperature_2m,precipitation,wind_gusts_10m&daily=temperature_2m_max`],
  ['Open-Meteo forecast (HRRR, 3 days)', `https://api.open-meteo.com/v1/forecast?${OM}&models=gfs_hrrr&forecast_days=3&hourly=temperature_2m`],
  ['Open-Meteo ensemble (GEFS)', `https://ensemble-api.open-meteo.com/v1/ensemble?${OM}&models=gfs025&forecast_days=7&hourly=temperature_2m`],
  ['Open-Meteo model run metadata (GFS)', 'https://api.open-meteo.com/data/ncep_gfs013/static/meta.json'],
  ['NWS point (forecast office and grid)', `https://api.weather.gov/points/${LAT},${LON}`],
];
const LICENSED = process.argv.includes('--licensed'), KEY = process.env.OPEN_METEO_API_KEY || '';
if (LICENSED) {
  CHECKS.length = 0;
  if (!KEY) { console.log('FAIL licensed Open-Meteo: no commercial API key configured (OPEN_METEO_API_KEY is unset), so the paid-beta data path cannot be checked.\nlicensed sources: 0 of 1 available'); process.exit(1); }
  CHECKS.push(['Open-Meteo commercial forecast (GFS, 7 days)', `https://customer-api.open-meteo.com/v1/forecast?${OM}&models=gfs_seamless&forecast_days=7&hourly=temperature_2m&apikey=${encodeURIComponent(KEY)}`]);
}
(async () => {
  let bad = 0; const t0 = new Date().toISOString();
  console.log(`blend live smoke, ${t0}, demo point ${LAT},${LON}`);
  for (const [name, url] of CHECKS) {
    let line;
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'forecast-ops-beta-smoke', Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
      const body = await r.text(); let note = '';
      if (r.ok) { try { const j = JSON.parse(body); note = j.hourly ? `${j.hourly.time.length} hours` : j.properties ? `${j.properties.gridId} ${j.properties.gridX},${j.properties.gridY}` : j.last_run_initialisation_time ? `last run ${new Date(j.last_run_initialisation_time * 1000).toISOString()}` : 'ok'; } catch { note = 'not JSON'; bad++; } }
      else { bad++; note = (r.status === 429 ? 'rate limited' : 'error') + (r.headers.get('retry-after') ? `, Retry-After ${r.headers.get('retry-after')} s` : '') + `: ${body.slice(0, 120).replace(/\s+/g, ' ')}`; }
      line = `${r.ok ? 'OK  ' : 'FAIL'} HTTP ${r.status} ${name}: ${note}`;
    } catch (e) { bad++; line = `FAIL no answer ${name}: ${String(e.cause?.code || e.name || e.message)}`; }
    console.log(line + `\n     ${KEY ? url.replace(KEY, '***') : url}`);
  }
  console.log('licensing gap: the free Open-Meteo endpoints above are non-commercial; a paid offer needs a commercial key or another licensed source.');
  console.log(bad ? `${bad} of ${CHECKS.length} live sources failed` : `all ${CHECKS.length} live sources answered`);
  process.exitCode = bad ? 1 : 0;
})();
