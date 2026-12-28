'use strict';
/* Broadcast PoP on the commercial preview (assets/broadcast-pop.js fromFiles/assessWindows): our own GEFS and ENS files,
   the site plus its eight 80-km ring points, precipitation in 3-hour windows never split into hours. A day counts the
   windows ending inside it. Every file here is SYNTHETIC (labelled), not a forecast. */
const assert = require('node:assert/strict'), C = require('../assets/ops-core.js'), B = require('../assets/broadcast-pop.js');
const H = 3600e3, tz = 'America/New_York', day = '2026-11-12', NOW = Date.parse('2026-11-11T20:30:00Z');
const CVG = { lat: 39.04456, lon: -84.67229 }, ring = B.grid(CVG), DIRS = ['sw', 's', 'se', 'w', 'e', 'nw', 'n', 'ne'];
const iso = (m) => new Date(m).toISOString().slice(0, 16) + 'Z';
/* wet(memberIndex, windowStartMs) -> mm in that 3 h window */
function file(model, nMembers, wet, { cycle = Date.parse('2026-11-11T12:00Z'), ringN = 8, drop = () => false, gap = null, control = false, ends = Infinity, step = 3 } = {}) {
  const wins = Array.from({ length: 168 / step }, (_, i) => cycle + i * step * H).filter((s) => s !== gap && s + step * H <= ends);
  const keys = [...(control ? ['control'] : []), ...Array.from({ length: nMembers - (control ? 1 : 0) }, (_, i) => `member${String(i + 1).padStart(2, '0')}`)];
  const pts = ring.map((p, i) => i === 4 ? { id: 'cvg', lat: CVG.lat, lon: CVG.lon } : { id: 'cvg-r' + DIRS[i < 4 ? i : i - 1], ...p }).filter((p, i) => p.id === 'cvg' || i - (i > 4) < ringN);
  return { schema: 2, method: 'synthetic', note: 'SYNTHETIC test file, not a forecast', model, cycle: iso(cycle).replace('Z', ':00Z'), generatedAt: iso(cycle + 5 * H).replace('Z', ':00Z'),
    units: { precipitation: 'mm' }, times: [], points: pts.map((p) => ({ ...p, name: p.id, members: Object.fromEntries(keys.map((k, m) => [k, { hourly: { precipitation: [] },
      intervals: { precipitation: wins.filter((s) => !drop(m, s)).map((s) => ({ s: iso(s), e: iso(s + 3 * H), v: wet(m, s) })).map((x) => ({ ...x, e: iso(Date.parse(x.s) + step * H) })) } }])) })) };
}
const W = { ecmwf_ens: 1, gefs: 1 }, assess = (area, d = day, now = NOW) => (area.tz = tz, B.assess(area, d, C, W, null, now, now));
const s0 = Date.parse('2026-11-12T15:00Z'); // a 10 AM-1 PM EST window
const dry = () => 0;

// 40% of ENS members wet in one window at every site; 20% of GEFS -> 30 with equal weights; 40 with ENS alone
let area = B.fromFiles(CVG, { ens: file('ens', 50, (m, s) => (s === s0 && m < 20 ? 1 : 0)), gefs: file('gefs', 31, (m, s) => (s === s0 && m < 6 ? 1 : 0), { control: true }) }, NOW);
assert.equal(area.status, 'ready'); assert.deepEqual(area.missing, []);
let b = assess(area);
assert(Math.abs(b.probability - (40 + 100 * 6 / 31) / 2) < 1e-9, b.probability);
assert.deepEqual(b.systems, ['Euro ENS', 'GEFS']); assert.equal(b.points, 9); assert.equal(b.members, 9 * 50 + 9 * 31);
assert.equal(b.spanLabel, '10 PM–10 PM', 'windows ending in the local day: 03Z to 03Z, 10 PM to 10 PM EST');
assert.equal(b.timing, 'AM'); assert(b.heavyShare === 0);
// a window that ends after local midnight (03-06Z, 10 PM-1 AM) belongs to the day it ends in, never split
const late = Date.parse('2026-11-12T03:00Z'), ensLate = file('ens', 50, (m, s) => (s === late && m < 25 ? 1 : 0));
b = assess(B.fromFiles(CVG, { ens: ensLate }, NOW)); assert(Math.abs(b.probability - 50) < 1e-9, b.probability); assert(b.partial && b.systems[0] === 'Euro ENS');
b = assess(B.fromFiles(CVG, { ens: ensLate }, NOW), '2026-11-11'); assert(Math.abs(b.probability) < 1e-9, 'the window ending 06Z is not in the day before');
// heavier burst: 0.5 inch (12.7 mm) in one 3 h window
b = assess(B.fromFiles(CVG, { ens: file('ens', 50, (m, s) => (s === s0 && m < 10 ? 13 : 0)) }, NOW)); assert(Math.abs(b.heavyShare - .2) < 1e-9);
// a member missing a window is left out; under 90% left, the system is not used; a gap in the chain too
b = assess(B.fromFiles(CVG, { ens: file('ens', 50, dry, { drop: (m, s) => m < 4 && s === s0 }) }, NOW)); assert.equal(b.members, 9 * 46);
assert.equal(assess(B.fromFiles(CVG, { ens: file('ens', 50, dry, { drop: (m, s) => m < 6 && s === s0 }) }, NOW)), null, 'under 90% of members');
assert.equal(assess(B.fromFiles(CVG, { ens: file('ens', 50, dry, { gap: s0 }) }, NOW)), null, 'a gap is never read as dry');
// a run that stops partway through the day leaves the day unread, never dry (ws4 review): files ending 12Z on Nov 12
// (7 AM EST), with rain only after 7 AM, must not read 0% for Nov 12
const short = (m) => file(m, m === 'ens' ? 50 : 31, (k, s) => (s >= Date.parse('2026-11-12T12:00Z') ? 5 : 0), { ends: Date.parse('2026-11-12T12:00Z') });
assert.equal(assess(B.fromFiles(CVG, { ens: short('ens'), gefs: short('gefs') }, NOW)), null, 'files ending 7 AM: Nov 12 unread');
assert(assess(B.fromFiles(CVG, { ens: short('ens') }, NOW), '2026-11-11'), 'the full day before still reads');
// a chain that starts after the day began (the first window of Nov 12, 03-06Z, missing from every member) is unread too
assert.equal(assess(B.fromFiles(CVG, { ens: file('ens', 50, dry, { drop: (m, s) => s === Date.parse('2026-11-12T03:00Z') }) }, NOW)), null, 'late start');
// a span with only 6 h windows has no heavier-burst signal, named in the title instead of silently 0
const b6 = assess(B.fromFiles(CVG, { ens: file('ens', 50, dry, { step: 6 }) }, NOW));
assert(b6 && b6.heavyShare === null && /heavier-burst signal not available/.test(b6.areaLabel), b6 && b6.areaLabel);
// the title carries the full span with days
b = assess(area); assert.match(b.areaLabel, /\(Wed 10 PM to Thu 10 PM\)/, b.areaLabel);
// what is not used is named
const why = (f, w = CVG) => B.fromFiles(w, f, NOW).missing.map((m) => m.name + ': ' + m.why);
assert.deepEqual(why({ ens: file('ens', 50, dry, { ringN: 7 }), gefs: { error: true, httpStatus: 404 } }), ['Broadcast PoP Euro ENS: no ring at this site', 'Broadcast PoP GEFS: not published yet']);
assert.deepEqual(why({ ens: file('ens', 50, dry, { cycle: NOW - 30 * H }) }).slice(0, 1), ['Broadcast PoP Euro ENS: older than allowed']);
assert.deepEqual(why({ ens: { ...file('ens', 50, dry), sample: true } }).slice(0, 1), ['Broadcast PoP Euro ENS: sample run, not current']);
assert.deepEqual(why({ ens: file('ens', 50, dry) }, { lat: 39.1, lon: -84.5 }).slice(0, 1), ['Broadcast PoP Euro ENS: no site within 3 km']);
assert.equal(B.fromFiles(CVG, {}, NOW).status, 'unavailable');
// the personal path is untouched: an Open-Meteo-shaped area still goes through assess's hourly method
assert.equal(B.assess({ systems: [{ sites: [], members: 51 }], points: [] }, day, C, W, null, NOW, NOW), null);
console.log('ok - Broadcast PoP from our own files (preview)');
