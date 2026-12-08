'use strict';
const assert = require('node:assert/strict');
const V = require('../assets/severe-verification');
const run = {valid_start:'2026-12-06T12:00:00+00:00',valid_end:'2026-12-07T12:00:00+00:00'};
const csv = `Time,F_Scale,Location,County,State,Lat,Lon,Comments
1200,UNK,Start,County,MS,35,-90,(JAN)
1159,UNK,Last minute,County,MS,35,-90,(JAN)
Time,Speed,Location,County,State,Lat,Lon,Comments
1201,58,Qualifying wind,County,MS,35,-90,(JAN)
1202,UNK,Unknown wind,County,MS,40,-85,(JAN)
1203,55,Sub-threshold wind,County,MS,35,-90,(JAN)
Time,Size,Location,County,State,Lat,Lon,Comments
1204,100,Qualifying hail,County,MS,35,-90,(JAN)
1205,UNK,Unknown hail,County,MS,40,-85,(JAN)
`;
const parsed = V.parse(csv, '261206_rpts_filtered.csv', run);
assert.equal(parsed.rows.length, 7);
assert.equal(V.parse('\uFEFF' + csv, '261206_rpts_filtered.csv', run).rows.length, 7);
assert.equal(parsed.rows[0].time_utc, '2026-12-06T12:00:00Z');
assert.equal(parsed.rows[1].time_utc, '2026-12-07T11:59:00Z');
assert.equal(parsed.rows.filter(r => r.hazard === 'wind' && r.target_state === 'qualifying').length, 1);
assert.equal(parsed.rows.filter(r => r.hazard === 'wind' && r.target_state === 'unknown').length, 1);
assert.equal(parsed.rows.filter(r => r.hazard === 'wind' && r.target_state === 'below').length, 1);
assert.throws(() => V.parse(csv, '261207_rpts_filtered.csv', run), /needs 261206/);
assert.throws(() => V.parse('<html>not csv</html>', '261206_rpts_filtered.csv', run), /not an SPC/);

const grid = [[-90,35],[-90.2,35],[-85,40],[-90,35.2]], probs = [.5,.3,.1,.02];
const wind = V.score(probs, grid, parsed.rows, 'wind');
assert.equal(wind.scored, 3);
assert.equal(wind.positive, 3);
assert.equal(wind.unknownPoints, 1);
assert.deepEqual(wind.labels, [1,1,null,1]);
assert.ok(Math.abs(wind.brier - ((.5-1)**2+(.3-1)**2+(.02-1)**2)/3) < 1e-12);
const masked = V.score(probs, grid, parsed.rows, 'wind', new Set([0]));
assert.equal(masked.scored, 2);
assert.deepEqual(masked.labels, [null,1,null,1]);
console.log('NadoCast report verification: SPC date window, magnitude thresholds, unknowns, 25-mile neighborhoods, mask and Brier pass');
