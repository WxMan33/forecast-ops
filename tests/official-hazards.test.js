/* Official hazards for Blend and Severe (assets/official-hazards.js). Every product here is SYNTHETIC
   (tests/fixtures/official-hazards-sim.js). Cases from heads-up#76 7925575941: quiet day, changed location, nearby-only
   polygon, unavailable or stale source, the Wed-to-early-Thu overlap, local midnight; plus agreement with the Threat Map. */
'use strict';
const assert = require('node:assert/strict');
const H = require('../assets/official-hazards.js'), OL = require('../assets/threats-outlook.js');
const sim = require('./fixtures/official-hazards-sim.js');
const NY = 'America/New_York';
let passed = 0;
const t = (name, f) => { f(); passed++; console.log('ok - ' + name); };
const run = (data, loc = sim.LOC.cvg, tz = NY, now = sim.NOW) => H.summarize(data, { venue: loc, tz, now });
const day = (s, date) => s.days.find((d) => d.date === date);

t('quiet day: every source answered, nothing official: quiet, nothing not confirmed', () => {
  const s = run(sim.SCENARIOS.quiet());
  assert.equal(s.quiet, true); assert.equal(s.items.length, 0); assert.deepEqual(s.unknown, []); assert.equal(s.lead, null);
  assert.deepEqual(s.spcDays.slice(0, 3).map((r) => [r.day, r.state, r.site]), [[1, 'ok', null], [2, 'ok', null], [3, 'ok', null]]);
  assert.deepEqual(s.spcDays.slice(0, 3).map((r) => r.date), ['2026-11-11', '2026-11-12', '2026-11-13']);
});

t('Wed-to-early-Thu overlap: an SPC Day 1 valid 12Z Wed to 12Z Thu is a Wednesday item only, with no hourly timing', () => {
  const s = run(sim.SCENARIOS.active('cvg'));
  const wed = day(s, '2026-11-11'), thu = day(s, '2026-11-12');
  const spcWed = wed.items.filter((x) => x.source === 'SPC Day 1'), spcThu = thu.items.filter((x) => x.source === 'SPC Day 1');
  assert.equal(spcWed.length, 1); assert.equal(spcThu.length, 0);
  const x = spcWed[0];
  assert.equal(x.category, 'MRGL'); assert.equal(x.categoryName, 'Marginal risk (1 of 5)'); assert.equal(x.near, false);
  assert.equal(x.issuer, 'NWS Storm Prediction Center'); assert.equal(x.product, 'Day 1 Convective Outlook');
  assert.equal(x.url, 'https://www.spc.noaa.gov/products/outlook/day1otlk.html');
  assert.equal(x.timing, null, 'an outlook claims no arrival time');
  assert.equal(H.period(x.validStart, x.validEnd, NY), '7 AM Wed – 7 AM Thu EST');
  assert.equal(s.spcDays[0].site.categoryName, 'Marginal risk (1 of 5)'); assert.equal(s.spcDays[0].date, '2026-11-11');
  // in another zone the same outlook is still that zone's Wednesday
  const la = run(sim.SCENARIOS.active('cvg'), sim.LOC.cvg, 'America/Los_Angeles');
  assert.ok(day(la, '2026-11-11').items.some((y) => y.source === 'SPC Day 1')); assert.ok(!day(la, '2026-11-12').items.some((y) => y.source === 'SPC Day 1'));
  assert.equal(H.period(x.validStart, x.validEnd, 'America/Los_Angeles'), '4 AM Wed – 4 AM Thu PST');
});

t('WSSI-P: each line keeps the window its chance came from (overlapping 6-hourly windows), the same as the Threat Map', () => {
  const d = sim.SCENARIOS.quiet();
  /* SYNTHETIC: rolling 24-hour windows every 6 hours, as the NOAA service returns them; the strongest on Wed is the 12Z one */
  const W = (start, pct) => ({ start, end: new Date(Date.parse(start) + 24 * 3600e3).toISOString().replace('.000', ''), levels: { WWA: pct } });
  d.wssi = [W('2026-11-11T00:00:00Z', 20), W('2026-11-11T06:00:00Z', 30), W('2026-11-11T12:00:00Z', 50), W('2026-11-11T18:00:00Z', 40),
    W('2026-11-12T00:00:00Z', 60), W('2026-11-12T06:00:00Z', 80), W('2026-11-12T12:00:00Z', 70)];
  const s = run(d);
  const line = (date) => day(s, date).items.filter((x) => x.source === 'WPC WSSI-P');
  const wed = line('2026-11-11'), thu = line('2026-11-12');
  assert.equal(wed.length, 1); assert.equal(thu.length, 1);
  assert.equal(wed[0].categoryName, 'Winter weather possible (50%)'); assert.equal(H.period(wed[0].validStart, wed[0].validEnd, NY), '7 AM Wed – 7 AM Thu EST');
  assert.equal(thu[0].categoryName, 'Winter weather possible (80%)'); assert.equal(H.period(thu[0].validStart, thu[0].validEnd, NY), '1 AM Thu – 1 AM Fri EST');
  // the Threat Map's own line for each day: the same chance and the same window
  const b = OL.build({ ...d, now: sim.NOW, tz: NY, venue: sim.LOC.cvg, days: 7 });
  for (const [date, x] of [['2026-11-11', wed[0]], ['2026-11-12', thu[0]]]) {
    const o = b.days.find((y) => y.date === date).items.find((y) => y.source === 'WPC WSSI-P');
    assert.equal(o.text, x.categoryName); assert.deepEqual(o.valid, [Date.parse(x.validStart), Date.parse(x.validEnd)]);
  }
});

t('local midnight: an alert from 10 PM Wed to 4 AM Thu is on both days, with its real timing; one ending at midnight is not on the next day', () => {
  const s = run(sim.SCENARIOS.active('cvg'));
  for (const d of ['2026-11-11', '2026-11-12']) assert.ok(day(s, d).items.some((x) => x.kind === 'alert' && x.event === 'Wind Advisory'), d);
  assert.ok(!day(s, '2026-11-13').items.some((x) => x.kind === 'alert'));
  const a = s.alerts[0];
  assert.equal(a.alertKind, 'advisory'); assert.deepEqual(a.timing, { start: '2026-11-12T03:00:00.000Z', end: '2026-11-12T09:00:00.000Z' });
  const d = sim.SCENARIOS.quiet(); d.alerts = [sim.alert('Frost Advisory', '2026-11-12T02:00:00Z', '2026-11-12T05:00:00Z')]; // 9 PM to midnight EST
  const m = run(d);
  assert.ok(day(m, '2026-11-11').items.some((x) => x.event === 'Frost Advisory')); assert.ok(!day(m, '2026-11-12').items.some((x) => x.event === 'Frost Advisory'));
  // the same alert in Central time (8 PM to 11 PM CST) stays on Wednesday too; one hour later it would cross midnight there
  const c = run(d, sim.LOC.cvg, 'America/Chicago');
  assert.ok(day(c, '2026-11-11').items.some((x) => x.event === 'Frost Advisory')); assert.ok(!day(c, '2026-11-12').items.some((x) => x.event === 'Frost Advisory'));
  // an alert that already ended is gone
  const e = sim.SCENARIOS.quiet(); e.alerts = [sim.alert('Dense Fog Advisory', '2026-11-11T08:00:00Z', '2026-11-11T13:00:00Z')];
  assert.equal(run(e).items.length, 0);
});

t('changed location: the same feeds give the Marginal at Cincinnati and only a nearby note at Columbus, with no alert carried over', () => {
  const a = run(sim.SCENARIOS.active('cvg'), sim.LOC.cvg), b = run(sim.SCENARIOS.active('cmh'), sim.LOC.cmh);
  assert.ok(a.atSite.some((x) => x.source === 'SPC Day 1' && x.category === 'MRGL'));
  assert.equal(b.atSite.filter((x) => x.source === 'SPC Day 1' && x.key === 'severe' && x.level >= 1).length, 0);
  assert.equal(b.alerts.length, 0);
  assert.deepEqual([a.venue.lat, b.venue.lat], [sim.LOC.cvg.lat, sim.LOC.cmh.lat]);
});

t('nearby-only polygon: Columbus is outside the Marginal box (about 60 mi away): listed as nearby with distance, never at the site', () => {
  const s = run(sim.SCENARIOS.active('cmh'), sim.LOC.cmh);
  const near = s.items.filter((x) => x.near);
  assert.equal(near.length, 1); assert.equal(near[0].source, 'SPC Day 1'); assert.equal(near[0].category, 'MRGL');
  assert.match(near[0].nearText, /^\d+ mi [a-z]+$/); assert.ok(+near[0].nearText.split(' ')[0] < 100);
  assert.equal(s.spcDays[0].site && s.spcDays[0].site.category, 'TSTM'); // the site itself is in general thunderstorms
  assert.equal(s.spcDays[0].near.category, 'MRGL');
  assert.ok(!s.lead || s.lead.near === false, 'a nearby area never leads');
  // the far Slight box (hundreds of miles away) is not mentioned anywhere
  assert.ok(!s.items.some((x) => x.category === 'SLGT'));
});

t('unavailable and stale: a failed SPC day is not confirmed (never quiet), an old answer says so, expired Day 4-8 files are not current', () => {
  const s = run(sim.SCENARIOS.stale());
  assert.equal(s.quiet, false); assert.equal(s.stale, true);
  assert.ok(s.unknown.includes('SPC Day 1 outlook not confirmed'), s.unknown.join('; '));
  assert.ok(s.unknown.some((u) => /SPC Days 4-8 outlook not current/.test(u)));
  assert.equal(s.spcDays[0].state, 'failed'); assert.equal(s.spcDays[0].site, null);
  assert.equal(s.spcDays[1].site.category, 'MRGL');
  const old = s.spcDays.find((r) => r.day === '4-8'); assert.equal(old.state, 'stale');
  assert.ok(!s.spcDays.some((r) => r.day === 6), 'the expired Day 6 "predictability too low" is not shown as current');
  assert.equal(run(sim.SCENARIOS.quiet(), sim.LOC.cvg, NY, sim.NOW + 19 * 60e3).stale, false);
  assert.equal(run(sim.SCENARIOS.quiet(), sim.LOC.cvg, NY, sim.NOW + 21 * 60e3).stale, true);
});

t('same answer as the Threat Map: every official outlook item matches ThreatsOutlook.build on day, text and level', () => {
  for (const [name, loc] of [['cvg', sim.LOC.cvg], ['cmh', sim.LOC.cmh], ['cvgAirport', sim.LOC.cvgAirport]]) {
    const data = sim.SCENARIOS.active(name === 'cmh' ? 'cmh' : 'cvg'), s = run(data, loc), b = OL.build({ ...data, now: sim.NOW, tz: NY, venue: loc, days: 7 });
    const theirs = b.days.flatMap((d) => d.items.filter((x) => ['severe', 'rain', 'fire', 'winter', 'tropical'].includes(x.key)).map((x) => d.date + '|' + x.source + '|' + x.text + '|' + x.level)).sort();
    const ours = s.items.filter((x) => x.kind === 'outlook').map((x) => x.date + '|' + x.source + '|' + x.text + '|' + x.level).sort();
    assert.deepEqual(ours, theirs, name);
  }
});

t('alert kinds: warnings, watches, advisories and statements are told apart; convective ones are flagged for Severe', () => {
  assert.deepEqual(['Tornado Warning', 'Severe Thunderstorm Watch', 'Wind Advisory', 'Beach Hazards Statement'].map(H.alertKind), ['warning', 'watch', 'advisory', 'statement']);
  const d = sim.SCENARIOS.quiet(); d.alerts = [sim.alert('Severe Thunderstorm Watch', '2026-11-11T13:00:00Z', '2026-11-11T20:00:00Z'), sim.alert('Wind Advisory', '2026-11-11T13:00:00Z', '2026-11-11T20:00:00Z')];
  const s = run(d);
  assert.deepEqual(s.alerts.map((a) => [a.event, a.convective]), [['Severe Thunderstorm Watch', true], ['Wind Advisory', false]]);
  assert.equal(s.lead.kind, 'alert');
});

t('SPC palette: the Blend accent uses the same category colours as the Threat Map legend (no second set of hexes)', () => {
  const pal = require('../assets/spc-palette.js');
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'assets', 'threats.js'), 'utf8');
  const m = /const OUTLOOK_COLOR = (\{[^}]*\})/.exec(src); assert.ok(m, 'threats.js OUTLOOK_COLOR found');
  const legend = Function('return ' + m[1])();
  assert.deepEqual({ ...pal.COLOR }, legend);
  assert.equal(pal.color('slgt'), '#F6E05E'); assert.equal(pal.color('15%'), null);
});

t('overnight (2 AM, before 12Z): SPC Day 1 started yesterday but is still in force, so its row is today\'s with the venue\'s risk, as on the Threat Map (heads-up#76, ws4)', () => {
  const sq = (lon, lat, d = 1) => ({ type: 'Polygon', coordinates: [[[lon - d, lat - d], [lon + d, lat - d], [lon + d, lat + d], [lon - d, lat + d], [lon - d, lat - d]]] });
  const loc = sim.LOC.cvg, data = sim.SCENARIOS.quiet();
  data.spc = [{ day: 1, category: 'ENH', geometry: sq(+loc.lon, +loc.lat), validStart: '2026-11-23T12:00:00Z', validEnd: '2026-11-24T12:00:00Z' }];
  data.spcDayStart = { 1: '2026-11-23T12:00:00Z' };
  const s = run(data, loc, NY, Date.parse('2026-11-24T07:00:00Z')), d1 = s.spcDays.find((x) => x.day === 1);
  assert.equal(d1.dayLabel, 'Today'); assert.ok(d1.site && /Enhanced/.test(d1.site.text), JSON.stringify(d1));
  assert.equal(s.quiet, false);
});

console.log(passed + ' passed');
