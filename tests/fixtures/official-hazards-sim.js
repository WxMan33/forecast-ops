/* SYNTHETIC official-hazard answers for the Blend and Severe official hazards checks. None of these products were issued
   by NWS, SPC or WPC: shapes, categories and times are made up to exercise the rules (heads-up#76 7925575941).
   Each scenario returns the object ThreatsLive.outlookFor returns, so the pages and OfficialHazards.summarize see the same
   shape as on the live site.
   Clock: NOW is Wed Nov 11 2026, 8:30 AM EST (13:30Z), the same as tests/fixtures/source-sim.js. SPC Day 1 is valid
   12Z Wed to 12Z Thu: the Wed-to-early-Thu overlap. */
'use strict';
const H = 3600e3;
const NOW = Date.parse('2026-11-11T13:30:00Z');
const iso = (ms) => new Date(ms).toISOString();
const D1 = Date.parse('2026-11-11T12:00:00Z');
const box = (w, s, e, n) => ({ type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] });
/* a Marginal box over Cincinnati (both CVG and Sawyer Point), 50-odd miles from Columbus; a Slight box far to the southwest */
const MRGL_BOX = box(-85.5, 38.5, -84.0, 39.5), SLGT_FAR = box(-91, 34, -89.5, 35.2);
const LOC = { cvg: { lat: 39.1005, lon: -84.5017 }, cvgAirport: { lat: 39.04456, lon: -84.67229 }, cmh: { lat: 39.9612, lon: -82.9988 } };

function spcProducts(day, cats) {
  const start = D1 + (day - 1) * 24 * H;
  return cats.map(([category, geometry]) => ({ id: 'SYNTHETIC-spc-d' + day + '-' + category, kind: 'outlook', program: 'spc', day, category, geometry,
    event: 'Day ' + day + ' Convective Outlook', validStart: iso(start), validEnd: iso(start + 24 * H), issued: iso(D1 - 6.5 * H), synthetic: true }));
}
function base(now = NOW) {
  return {
    at: iso(now), synthetic: true,
    states: { spc: { 1: 'ok', 2: 'ok', 3: 'ok' }, fire: 'ok', wssi: 'ok', grid: 'ok', alerts: 'ok', gauges: 'ok' },
    spc: [], spcDayStart: { 1: iso(D1), 2: iso(D1 + 24 * H), 3: iso(D1 + 48 * H) },
    spc48: [4, 5, 6, 7, 8].map((d) => ({ day: d, products: [], validStart: iso(D1 + (d - 1) * 24 * H), validEnd: iso(D1 + d * 24 * H), issued: iso(D1 - 4 * H), status: 'none' })),
    ero: [1, 2, 3, 4, 5].map((d) => ({ day: d, products: [], validStart: iso(D1 + (d - 1) * 24 * H) })),
    fire: [], wssi: [], nhc: [], aq: [], gauges: [], alerts: [], grid: null
  };
}
/* NWS alert at the point (the point query only returns alerts covering it) */
function alert(event, onset, ends, extra = {}) {
  return { id: 'SYNTHETIC-' + event.replace(/\W/g, '') + '-' + onset, event, headline: 'SYNTHETIC ' + event + ' (test fixture, not issued by NWS)',
    onset, effective: iso(Math.min(Date.parse(onset), NOW - 2 * H)), sent: iso(Math.min(Date.parse(onset), NOW) - 2 * H), ends, expires: ends, senderName: 'NWS Wilmington OH (SYNTHETIC)', ...extra };
}
const WIND_ADV = alert('Wind Advisory', '2026-11-12T03:00:00Z', '2026-11-12T09:00:00Z'); // 10 PM Wed to 4 AM Thu EST: crosses local midnight

const SCENARIOS = {
  /* CVG: an SPC Day 1 Marginal over the site (12Z Wed to 12Z Thu) and a Wind Advisory across local midnight */
  active(loc) {
    const d = base();
    d.spc = [...spcProducts(1, [['TSTM', box(-87, 37.5, -82, 41)], ['MRGL', MRGL_BOX], ['SLGT', SLGT_FAR]])];
    d.alerts = loc === 'cmh' ? [] : [WIND_ADV];
    return d;
  },
  /* nothing official anywhere, every source answered */
  quiet() { return base(); },
  /* CVG: an SPC Day 1 Slight over the site and a Severe Thunderstorm Warning in effect now (8 AM to 9:30 AM EST) */
  warning(loc) {
    const d = base();
    d.spc = spcProducts(1, [['TSTM', box(-87, 37.5, -82, 41)], ['MRGL', box(-86, 38, -83, 40.5)], ['SLGT', MRGL_BOX]]);
    d.alerts = loc === 'cmh' ? [] : [alert('Severe Thunderstorm Warning', '2026-11-11T13:00:00Z', '2026-11-11T14:30:00Z')];
    return d;
  },
  /* winter only, no SPC area: WPC WSSI-P rolling 24-hour windows (every 6 hours). Thu carries "winter weather" 50% from the
     06Z Thu window (1 AM Thu to 1 AM Fri EST); its later windows run into Fri but still belong to Thu. Sat: Minor 40%. */
  winter() {
    const d = base(), W = (start, levels) => ({ start, end: iso(Date.parse(start) + 24 * H), levels });
    d.wssi = [W('2026-11-12T06:00:00Z', { WWA: 50 }), W('2026-11-12T12:00:00Z', { WWA: 40 }), W('2026-11-12T18:00:00Z', { WWA: 30 }),
      W('2026-11-14T12:00:00Z', { WWA: 70, MINOR: 40 })];
    return d;
  },
  /* SPC Day 1 did not answer, the answer is 40 minutes old, and SPC's Day 4-8 files are past their valid period */
  stale() {
    const d = base(NOW - 40 * 60e3);
    d.states.spc[1] = 'failed';
    d.spc = spcProducts(2, [['MRGL', MRGL_BOX]]);
    const old = Date.parse('2026-11-01T12:00:00Z');
    d.spc48 = [4, 5, 6, 7, 8].map((x) => ({ day: x, products: [], validStart: iso(old + (x - 4) * 24 * H), validEnd: iso(old + (x - 3) * 24 * H), issued: iso(old - 50 * H), status: x === 6 ? 'predictability-too-low' : 'none' }));
    return d;
  }
};
/* the Dec 23 2026 CVG pattern, SYNTHETIC and moved onto this clock: an SPC Slight and a warning today, a WPC winter line
   tomorrow (Thu); the NWS hourly "Slight Chance Light Snow" for Thu 10 AM-6 PM is injected by the check (DEC23_SNOW) */
SCENARIOS.dec23 = (loc) => { const d = SCENARIOS.warning(loc); d.wssi = SCENARIOS.winter().wssi.slice(0, 3); return d; };
const DEC23_SNOW = { start: Date.parse('2026-11-12T15:00:00Z'), end: Date.parse('2026-11-13T00:00:00Z'), short: 'Slight Chance Light Snow', pop: 20 };
/* Blend's hidden-card cases (heads-up#76 8035701264), SYNTHETIC:
   cvgquiet: the Dec 24 CVG screenshot pattern: nothing local, SPC Days 4-8 past their valid period, WPC winter chances Thu and Sat.
   alertsfail: NWS alerts did not answer; everything else quiet. spcfail: SPC Day 1 did not answer; nothing else.
   advstale: a Wind Advisory in effect while SPC Day 1 did not answer. watch: a Winter Storm Watch only. */
const STALE48 = () => { const old = Date.parse('2026-11-01T12:00:00Z'); return [4, 5, 6, 7, 8].map((x) => ({ day: x, products: [], validStart: iso(old + (x - 4) * 24 * H), validEnd: iso(old + (x - 3) * 24 * H), issued: iso(old - 50 * H), status: 'none' })); };
SCENARIOS.cvgquiet = () => { const d = SCENARIOS.winter(); d.spc48 = STALE48(); return d; };
SCENARIOS.alertsfail = () => { const d = base(); d.states.alerts = 'failed'; return d; };
SCENARIOS.spcfail = () => { const d = base(); d.states.spc[1] = 'failed'; return d; };
SCENARIOS.advstale = (loc) => { const d = base(); d.states.spc[1] = 'failed'; d.alerts = loc === 'cmh' ? [] : [WIND_ADV]; return d; };
SCENARIOS.watch = (loc) => { const d = base(); d.alerts = loc === 'cmh' ? [] : [alert('Winter Storm Watch', '2026-11-12T11:00:00Z', '2026-11-13T05:00:00Z')]; return d; };
/* one SPC Day 1 category over CVG (and the nearby box for Columbus), for the palette checks */
for (const cat of ['MRGL', 'SLGT', 'ENH', 'MDT', 'HIGH']) SCENARIOS['spc-' + cat] = () => { const d = base(); d.spc = spcProducts(1, [['TSTM', box(-87, 37.5, -82, 41)], [cat, MRGL_BOX]]); return d; };
module.exports = { DEC23_SNOW, NOW, LOC, SCENARIOS, base, alert, spcProducts, box, MRGL_BOX, SLGT_FAR, WIND_ADV, D1, H };
