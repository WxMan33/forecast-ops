'use strict';
/* Airport visibility on the commercial Blend (assets/point-sources.js airports()): HRRR visibility from our own hrrr-sites
   file at the point and at the airports around CVG, never blended. The HRRR file here is SYNTHETIC (labelled below): five
   sites as tools/points/points.json lists them for HRRR, with fog at Lunken (LUK) from 4 to 8 AM Eastern. */
const assert = require('node:assert/strict');
global.OpsPoint = require('../assets/ops-point.js');
global.AirportVisibility = require('../assets/airport-visibility.js');
const PS = require('../assets/point-sources.js'), C = require('../assets/ops-core.js'), I = require('../assets/impact-flags.js');
const H = 3600e3, tz = 'America/New_York', day = '2026-11-12', NOW = Date.parse('2026-11-12T05:30:00Z');
const cycle = Date.parse('2026-11-12T00:00:00Z'), n = 25, times = Array.from({ length: n }, (_, i) => new Date(cycle + i * H).toISOString().slice(0, 16) + 'Z');
const SITES = [['cvg', 'CVG', 39.04456, -84.67229], ['den', 'Denver (DEN)', 39.8561, -104.6737], ['luk', 'Lunken Field (LUK)', 39.10583, -84.41583],
  ['hao', 'Butler County (HAO)', 39.36121, -84.52061], ['mwo', 'Middletown (MWO)', 39.531, -84.3953]];
const fogHour = (i) => i >= 9 && i <= 13; // 09-13Z = 4-8 AM EST
function file({ age = 0, drop = null } = {}) {
  const shift = age * H, tt = times.map((t) => new Date(Date.parse(t) + shift).toISOString().slice(0, 16) + 'Z');
  return { schema: 2, method: 'synthetic', note: 'SYNTHETIC test file, not a forecast', model: 'hrrr', cycle: new Date(cycle + shift).toISOString().slice(0, 19) + 'Z',
    generatedAt: new Date(cycle + shift + 2.3 * H).toISOString().slice(0, 19) + 'Z', license: 'public-domain', attribution: 'NOAA/NCEP HRRR (synthetic test values)', times: tt,
    units: { visibility: 'm', temperature_2m: '°C', dew_point_2m: '°C', precipitation: 'mm', snowfall: 'cm' },
    points: SITES.filter(([id]) => id !== drop).map(([id, name, lat, lon]) => ({ id, name, lat, lon, grid: { index: 1, lat, lon, dist_km: 1 },
      members: { deterministic: { hourly: { visibility: times.map((_, i) => (id === 'luk' && fogHour(i) ? 800 : 16000)), temperature_2m: times.map(() => 2), dew_point_2m: times.map(() => 1.5),
        precipitation: times.map(() => 0), snowfall: times.map(() => 0) } } } })) };
}
const B = { tz, ms: Array.from({ length: 24 }, (_, i) => cycle + i * H), models: {} };
const params = { temperature_unit: 'fahrenheit', precipitation_unit: 'inch', wind_speed_unit: 'mph' };
const CVG = { lat: 39.04456, lon: -84.67229 };

// at CVG: HRRR visibility for the point and the three airports; IFS visibility named as not in open data
let r = PS.airports(B, { file: file(), where: CVG, params, now: NOW });
assert.deepEqual(r.sites.map((s) => s.id), ['LUK', 'HAO', 'MWO']);
assert(r.point.gfs_hrrr && r.point.gfs_hrrr.h.visibility[0] === 16000, 'the point reads HRRR visibility in metres');
assert.equal(r.sites[0].models.gfs_hrrr.h.visibility[10], 800, 'LUK fog hour, in metres, on the page axis');
assert.equal(r.sites[0].models.gfs_hrrr.h.temperature_2m[0].toFixed(1), '35.6', 'temperature in the page units (°F)');
assert.deepEqual(r.missing.map((m) => m.name), ['ECMWF IFS 9 km visibility']);
assert(!('gfs_hrrr' in B.models), 'never added to the blend');

// the existing fog cue sees LUK through these sites
const data = { ...B, visibilityPoint: AirportVisibility.identify(CVG), visibilitySites: r.sites, visibilitySources: r.point };
const flags = I.assess(data, day, C, NOW), fog = flags.find((f) => f.kind === 'fog');
assert(fog && /LUK/.test(fog.label), `the fog cue names LUK (${fog && fog.label})`);
assert(fog.visibility.some((v) => v.site === 'CVG' && v.id === 'gfs_hrrr' && v.count > 0), 'the point is checked with HRRR too');

// what is not used is said, never filled from elsewhere
r = PS.airports(B, { file: file({ age: -11 }), where: CVG, params, now: NOW + 0 });
assert.equal(r.sites.length, 0); assert(r.missing.some((m) => m.name === 'HRRR visibility' && m.why === 'older than allowed'));
r = PS.airports(B, { file: null, where: CVG, params, now: NOW });
assert(r.missing.some((m) => m.why === 'not available') && !r.sites.length);
r = PS.airports(B, { file: { ...file(), sample: true }, where: CVG, params, now: NOW });
assert(r.missing.some((m) => m.why === 'sample run, not current'));
r = PS.airports(B, { file: file({ drop: 'hao' }), where: CVG, params, now: NOW });
assert.deepEqual(r.sites.map((s) => s.id), ['LUK', 'MWO']); assert(r.missing.some((m) => m.name === 'HRRR visibility at HAO' && m.why === 'not in the file'));
// far from Cincinnati and from any HRRR site: nothing to check, nothing said
r = PS.airports(B, { file: file(), where: { lat: 35.2, lon: -101.7 }, params, now: NOW });
assert.deepEqual(r, { point: {}, sites: [], missing: [] });
// Denver: the point only (no airports listed there)
r = PS.airports(B, { file: file(), where: { lat: 39.8561, lon: -104.6737 }, params, now: NOW });
assert(r.point.gfs_hrrr && !r.sites.length);
console.log('ok - commercial airport visibility');
