#!/usr/bin/env node
/* Start/stop sensitivity on real observations (Snowmaking science gate, forecast-ops #223 8041044228). Offline research
   tool, not run in CI: fetches public IEM observations, computes the wet bulb with assets/snowmaking-core.js and counts
   hours whose call at a limit (Tw <= limit) changes under each perturbation. Observations, not forecasts: this measures
   sensitivity of the calculation, not forecast skill.
   Usage: node tools/snowmaking/flip-obs.js 2026-12-01 2026-12-23
   Sites: KCVG ASOS (267 m; station pressure from the altimeter setting) and Berthoud Summit SNOTEL BTSC2 (3,444 m; no
   pressure observed, so the standard atmosphere is the base). */
const C = require('../../assets/snowmaking-core.js');
const pstd = (z) => 1013.25 * Math.pow(1 - 2.25577e-5 * z, 5.25588);
const UA = { headers: { 'User-Agent': 'forecast-ops-research' } };
async function getJSON(u) { for (let k = 0; ; k++) { const r = await fetch(u, UA), t = await r.text(); try { return JSON.parse(t); } catch (e) { if (k >= 3) throw Error(`${u}: ${t.slice(0, 80)}`); await new Promise((f) => setTimeout(f, 2000 * (k + 1))); } } }
async function kcvg(d1, d2) {
  const [y1, m1, a1] = d1.split('-'), [y2, m2, a2] = d2.split('-');
  const u = `https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?station=CVG&data=tmpf&data=relh&data=alti&year1=${y1}&month1=${+m1}&day1=${+a1}&year2=${y2}&month2=${+m2}&day2=${+a2}&tz=Etc/UTC&format=onlycomma&latlon=no&elev=yes&missing=null&trace=null&report_type=3`;
  const rows = (await (await fetch(u, UA)).text()).trim().split('\n').slice(1).map((l) => l.split(','));
  return rows.filter((r) => ![r[3], r[4], r[5]].includes('null')).map((r) => { const A = +r[5] * 33.8639, z = +r[2];
    return { tF: +r[3], rh: Math.min(100, +r[4]), p: Math.pow(Math.pow(A, 0.190263) - 8.417286e-5 * z, 1 / 0.190263), z }; });
}
async function btsc2(d1, d2) {
  const out = [];
  for (let t = Date.parse(d1 + 'T00:00:00Z'); t <= Date.parse(d2 + 'T00:00:00Z'); t += 864e5) {
    const j = await getJSON(`https://mesonet.agron.iastate.edu/api/1/obhistory.json?station=BTSC2&network=CO_DCP&date=${new Date(t).toISOString().slice(0, 10)}&full=1`);
    for (const o of j.data || []) if (Number.isFinite(o.TAIRMZZ) && o.XRIRMZZ > 0) out.push({ tF: o.TAIRMZZ, rh: Math.min(100, o.XRIRMZZ), p: null, z: 3444.2 });
  }
  return out;
}
function report(name, R) {
  const pB = (r) => r.p ?? pstd(r.z), W = C.wetBulbF, base = R.map((r) => W(r.tF, r.rh, pB(r)));
  const pert = { 'standard atmosphere instead of station pressure': (r) => W(r.tF, r.rh, pstd(r.z)), 'pressure +30 hPa': (r) => W(r.tF, r.rh, pB(r) + 30),
    'pressure -30 hPa': (r) => W(r.tF, r.rh, pB(r) - 30), 'sea-level 1013 hPa used by mistake': (r) => W(r.tF, r.rh, 1013.25),
    'temperature +1 F (model-spread stand-in)': (r) => W(r.tF + 1, r.rh, pB(r)), 'temperature -1 F': (r) => W(r.tF - 1, r.rh, pB(r)), 'temperature +2 F': (r) => W(r.tF + 2, r.rh, pB(r)) };
  console.log(`== ${name}: ${R.length} hours; wet bulb ${Math.min(...base).toFixed(1)} to ${Math.max(...base).toFixed(1)} F`);
  for (const thr of [27, 29]) console.log(`   within 0.5 F of ${thr}: ${base.filter((b) => Math.abs(b - thr) <= 0.5).length}; at or below: ${base.filter((b) => b <= thr).length}`);
  for (const [k, f] of Object.entries(pert)) { const v = R.map(f), d = v.map((x, i) => x - base[i]), fl = (t) => v.filter((x, i) => (x <= t) !== (base[i] <= t)).length;
    console.log(`   ${k.padEnd(48)} max |dTw| ${Math.max(...d.map(Math.abs)).toFixed(2)} F; changed calls at 27: ${fl(27)}, at 29: ${fl(29)}`); }
}
(async () => { const [d1 = '2026-12-01', d2 = '2026-12-23'] = process.argv.slice(2); report('KCVG ASOS', await kcvg(d1, d2)); report('Berthoud Summit SNOTEL', await btsc2(d1, d2)); })().catch((e) => { console.error(e); process.exit(1); });
