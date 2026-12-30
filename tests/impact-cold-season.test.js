'use strict';
/* Office/zone frost-freeze season (heads-up#76, Dec 15). NWS Wilmington, OH (ILN) suspended its frost/freeze program for
   its whole forecast area on Nov 9, 2026 "until spring 2027", with no restart date. Model-only "Frost?"/"Freeze?" cues are
   left out where the point's office/zone is inactive, in the Model Blend calendar and the next-48-hours line, through one
   shared decision (assets/cold-season.js). Model inputs, alerts and the restart/county records below are synthetic. */
const assert = require('node:assert/strict'), C = require('../assets/ops-core.js'), I = require('../assets/impact-flags.js'),
  N = require('../assets/next48-heads-up.js'), S = require('../assets/cold-season.js');
const H = 3600000, tz = 'America/New_York';
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok - ' + name); };
const axis = day => Array.from({ length: 24 }, (_, i) => C.time.toUtc(day + 'T' + String(i).padStart(2, '0') + ':00', tz));
const model = (ms, changes = {}) => ({ h: Object.fromEntries(Object.entries({ temperature_2m: 35, dew_point_2m: 34, wind_speed_10m: 3, cloud_cover: 20, precipitation: 0, ...changes }).map(([k, v]) => [k, ms.map(() => v)])) });
const freezeData = day => { const ms = axis(day); return { tz, ms, models: { a: model(ms, { temperature_2m: 28, dew_point_2m: 26 }), b: model(ms, { temperature_2m: 29, dew_point_2m: 27 }) } }; };
const frostData = day => { const ms = axis(day); return { tz, ms, models: { a: model(ms), b: model(ms) } }; };
const CVG = { office: 'ILN', zone: 'OHZ077', county: 'OHC061' }, SDF = { office: 'LMK', zone: 'KYZ030', county: 'KYC111' };
const run = (d, day, point, alerts = []) => I.assess(d, day, C, d.ms[0], null, alerts, { point });
const kinds = f => f.map(x => x.kind);
const DAY = '2026-12-15';

/* the shared decision */
/* expand a UGC line (INZ050-058-073>075-...) into codes, for the zone check below */
const expandUgc = line => { const out = []; let pre = ''; for (const part of line.split('-').filter(Boolean)) { if (/^\d{6}$/.test(part)) continue; const m = part.match(/^([A-Z]{2}[CZ])?(\d{3})(?:>(\d{3}))?$/); if (!m) throw Error('bad UGC ' + part); pre = m[1] || pre; for (let k = +m[2]; k <= +(m[3] || m[2]); k++) out.push(pre + String(k).padStart(3, '0')); } return out; };
t('ILN record matches the verified PNS: product, issue time, whole forecast area, quoted wording, sources', () => {
  const r = S.RECORDS.find(x => x.office === 'ILN');
  assert.deepEqual([r.status, r.effective, r.zones, r.product, r.issued, r.productId], ['inactive', '2026-11-09', null, 'PNS', '2026-11-09T16:08Z', '202611091608-KILN-NOUS41-PNSILN']);
  assert.match(r.source, /^https:\/\/forecast\.weather\.gov\/product\.php\?.*issuedby=ILN&product=PNS.*version=43$/);
  assert.match(r.verifiedText, /AFOS archive, product 202611091608-KILN-NOUS41-PNSILN/);
  assert.match(r.note, /ENTIRE WILMINGTON OHIO FORECAST AREA.*no longer issue Frost\/Freeze headlines for the remainder of 2026\. The program will resume in spring of 2027\.".*No exact restart date/);
  assert(!/suspend/i.test(r.note), 'the notice ends the season; it does not say suspended');
});
t('the PNS zone list covers the test point (OHZ077, Hamilton County) and 52 zones (IN 8, KY 12, OH 32)', () => {
  const z = expandUgc(S.RECORDS[0].ugc);
  assert(z.includes('OHZ077')); assert.equal(z.length, 52); assert.deepEqual(['IN', 'KY', 'OH'].map(s => z.filter(c => c.startsWith(s)).length), [8, 12, 32]);
});
t('ILN is the only office with a record: nothing applies its calendar elsewhere', () => assert.deepEqual([...new Set(S.RECORDS.map(r => r.office))], ['ILN']));
t('decision at an ILN point: inactive, not eligible', () => assert.deepEqual([S.decide(CVG, DAY).status, S.decide(CVG, DAY).eligible], ['inactive', false]));
t('office id spelled as api.weather.gov or ICAO (ILN, KILN, iln) gives the same decision', () => ['KILN', 'iln', ' ILN '].forEach(o => assert.equal(S.decide({ office: o }, DAY).eligible, false)));
t('in season elsewhere: an office with no record is unknown and keeps its cues', () => assert.deepEqual([S.decide(SDF, DAY).status, S.decide(SDF, DAY).eligible], ['unknown', true]));
t('before the notice takes effect (Nov 8) ILN is unknown and keeps its cues', () => assert.equal(S.decide(CVG, '2026-11-08').eligible, true));
t('the inactive record carries across New Year and into spring: no silent expiry', () => ['2026-12-31', '2027-01-01', '2027-03-15', '2027-05-01', '2027-09-01'].forEach(d => assert.equal(S.decide(CVG, d).eligible, false, d)));
t('an unconfirmed record is reported stale for review but keeps its status', () => {
  assert.equal(S.decide(CVG, '2027-01-15').stale, false); const late = S.decide(CVG, '2027-03-15'); assert.deepEqual([late.stale, late.status], [true, 'inactive']);
});
t('spring restart only through a confirmed notice record', () => {
  const recs = [...S.RECORDS, { office: 'ILN', zones: null, status: 'active', effective: '2027-04-01', product: 'PNS', issued: '2027-03-31', source: 'synthetic', note: 'synthetic restart notice', confirmed: '2027-03-31' }];
  assert.equal(S.decide(CVG, '2027-03-31', recs).eligible, false); assert.deepEqual([S.decide(CVG, '2027-04-01', recs).status, S.decide(CVG, '2027-04-01', recs).eligible], ['active', true]);
});
t('county-by-county notice: a zone/county record applies only to those codes and beats the office-wide record', () => {
  const recs = [...S.RECORDS, { office: 'ILN', zones: ['OHC061'], status: 'active', effective: '2027-03-20', product: 'PNS', issued: '2027-03-20', source: 'synthetic', note: 'synthetic county restart', confirmed: '2027-03-20' }];
  assert.equal(S.decide(CVG, '2027-03-25', recs).eligible, true, 'Hamilton County point restarted');
  assert.equal(S.decide({ office: 'ILN', zone: 'OHZ074', county: 'OHC017' }, '2027-03-25', recs).eligible, false, 'Butler County point still inactive');
  const same = [...S.RECORDS, { ...recs.at(-1), effective: '2026-11-09', zones: ['OHZ077'] }];
  assert.equal(S.decide(CVG, DAY, same).status, 'active', 'on the same date the scoped record wins');
});
t('repeated notices: the latest in effect wins, a duplicate changes nothing', () => {
  const recs = [...S.RECORDS, { ...S.RECORDS[0], issued: '2026-11-20', effective: '2026-11-20', confirmed: '2026-12-15' }];
  assert.deepEqual([S.decide(CVG, DAY, recs).status, S.decide(CVG, DAY, recs).record.effective], ['inactive', '2026-11-20']);
});
t('outage or unknown input keeps the cues (status unknown)', () => [null, undefined, {}, { office: '' }, { office: 42 }].forEach(p => assert.deepEqual([S.decide(p, DAY).status, S.decide(p, DAY).eligible], ['unknown', true])));
t('a bad date keeps the cues', () => [null, '', '12/15/2026'].forEach(d => assert.equal(S.decide(CVG, d).eligible, true)));

/* both surfaces */
t('calendar flags at an ILN point: no model freeze or frost cue', () => { assert.deepEqual(run(freezeData(DAY), DAY, CVG), []); assert.deepEqual(run(frostData(DAY), DAY, CVG), []); });
t('calendar line at ILN: no "Freeze possible"; at LMK it stays', () => {
  assert.deepEqual(I.plain(run(freezeData(DAY), DAY, CVG)), []);
  assert.deepEqual(I.plain(run(freezeData(DAY), DAY, SDF)).map(i => i.text), ['Freeze possible']);
});
t('in season (no record, or before Nov 9) the cue stays', () => { assert.deepEqual(kinds(run(freezeData(DAY), DAY, SDF)), ['freeze']); assert.deepEqual(kinds(run(freezeData('2026-11-08'), '2026-11-08', CVG)), ['freeze']); });
t('NWS point lookup failed (no point): the cue stays', () => assert.deepEqual(kinds(run(freezeData(DAY), DAY, null)), ['freeze']));
t('venue moves ILN → LMK → ILN: the decision follows the point, nothing is kept between calls', () => {
  const d = freezeData(DAY);
  assert.deepEqual(run(d, DAY, CVG), []); assert.deepEqual(kinds(run(d, DAY, SDF)), ['freeze']); assert.deepEqual(run(d, DAY, CVG), []);
});
t('other cues at ILN are untouched (gusts)', () => { const d = freezeData(DAY); assert.deepEqual(kinds(I.assess(d, DAY, C, d.ms[0], 31, [], { point: CVG })), ['wind']); });
t('temperatures are not changed', () => { const d = freezeData(DAY), before = JSON.stringify(d); run(d, DAY, CVG); assert.equal(JSON.stringify(d), before); });

const warning = (day, event) => ({ id: 'urn:test:' + event, status: 'Actual', messageType: 'Alert', event, headline: event + ' (synthetic)', senderName: 'NWS Wilmington OH',
  effective: new Date(C.time.toUtc(day + 'T00:00', tz) - 6 * H).toISOString(), onset: new Date(C.time.toUtc(day + 'T00:00', tz)).toISOString(),
  ends: new Date(C.time.toUtc(day + 'T09:00', tz)).toISOString(), expires: new Date(C.time.toUtc(day + 'T09:00', tz)).toISOString(), sent: new Date(C.time.toUtc(day + 'T00:00', tz) - 6 * H).toISOString() });
t('official Freeze Warning at an inactive ILN point still shows and takes precedence', () => {
  const d = freezeData(DAY); assert.deepEqual(I.assess(d, DAY, C, d.ms[0] - 3 * H, null, [warning(DAY, 'Freeze Warning')], { point: CVG }).map(x => [x.kind, x.origin, x.label]), [['freeze', 'nws', 'Freeze Warning']]);
});
t('official Frost Advisory at an inactive ILN point still shows', () => {
  const d = frostData(DAY); assert.deepEqual(I.assess(d, DAY, C, d.ms[0] - 3 * H, null, [warning(DAY, 'Frost Advisory')], { point: CVG }).map(x => [x.kind, x.origin]), [['frost', 'nws']]);
});
const collect = (point, alerts = []) => { const d = freezeData(DAY), now = d.ms[0] - 3 * H; return N.collect({ data: { tz }, rows: [{ k: DAY }], impacts: new Map([[DAY, I.assess(d, DAY, C, now, null, alerts, { point })]]), C, now }); };
t('next 48 hours at ILN: no "Freeze possible" chip', () => assert.deepEqual(collect(CVG), []));
t('next 48 hours at LMK: the "Freeze possible" chip stays', () => assert.deepEqual(collect(SDF).map(i => [i.label, i.origin]), [['Freeze possible', 'model']]));
t('next 48 hours at ILN with an official Freeze Warning: the NWS chip stays', () => assert.deepEqual(collect(CVG, [warning(DAY, 'Freeze Warning')]).map(i => [i.label, i.origin]), [['Freeze Warning', 'nws']]));
t('cold-season.js makes no network requests', () => assert(!/fetch\(|XMLHttpRequest|getJSON|https?:\/\/(?!forecast\.weather\.gov\/product)/.test(require('node:fs').readFileSync(require.resolve('../assets/cold-season.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''))));
console.log(`${n} passed`);
