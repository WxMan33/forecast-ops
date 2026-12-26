// Winter snow hours, replay preview candidate (heads-up#76 8073766950): OpsCore.winter.snowHours and observedSnow.
// Archive checks: dry flag, observed trace, positive low-QPF snow, mixed precipitation, missing data. The labelled
// cases are SYNTHETIC; the last check reads the committed Dec 24 replay snapshot (real HRRR/RRFS archive values).
// Run with: node tests/winter-snow-hours.test.js
const A = require("node:assert/strict");
const C = require("../assets/ops-core.js"), W = C.winter;
let n = 0; const test = (s, f) => { f(); console.log("PASS " + s); n++; };
const one = (r) => W.snowHours([r]).hours[0];

test("dry flag (synthetic): a snow type with no precipitation is not a snow hour and is counted apart", () => {
  const h = one({ ty: "snow", p: 0, sn: 0 });
  A.deepEqual([h.signal, h.a, h.b, h.flurries, h.dryFlag], [true, false, false, false, true]); });

test("rounded to zero (synthetic): precipitation stored as 0.000 with positive model snow is flurries, not a dry flag", () => {
  const h = one({ ty: "snow", p: 0, sn: 0.004 });
  A.deepEqual([h.a, h.flurries, h.dryFlag], [false, true, false]); });

test("measurable with snow indicated (synthetic): 0.01\" liquid with a snow signal is score A", () => {
  A.equal(one({ ty: "snow", p: 0.01, sn: 0.1 }).a, true); A.equal(one({ ty: "snow", p: 0.0099, sn: 0.1 }).a, false); });

test("positive low-QPF snow (synthetic): high-ratio snow under 0.01\" liquid is flurries for A, still counts for B and in totals", () => {
  const rows = [{ ty: "snow", p: 0.008, sn: 0.12 }, { ty: "snow", p: 0.004, sn: 0.03 }], r = W.snowHours(rows);
  A.deepEqual(r.hours.map((h) => [h.a, h.b, h.flurries]), [[false, true, true], [false, false, true]]);
  A.deepEqual([r.counts.a, r.counts.b, r.counts.flurries], [0, 1, 2], "B is never ORed into A"); });

test("mixed precipitation (synthetic): a sleet or rain hour never scores A, even when wet, and B follows its own snowfall", () => {
  A.deepEqual([one({ ty: "sleet", p: 0.05, sn: 0 }).a, one({ ty: "rain", p: 0.2, sn: 0.1 }).a, one({ ty: "rain", p: 0.2, sn: 0.1 }).b], [false, false, true]);
  A.equal(one({ ty: null, p: 0.05, sn: 0.02 }).signal, false); });

test("missing data (synthetic): a missing hour or missing precipitation is unknown, never dry", () => {
  const r = W.snowHours([null, { ty: "snow", p: null, sn: 0.05 }, { ty: "snow", p: 0.02, sn: null }]);
  A.deepEqual(r.hours.map((h) => [h.missing, h.a, h.b]), [[true, null, null], [false, null, false], [false, true, null]]);
  A.deepEqual([r.counts.missing, r.counts.precipMissing, r.counts.a], [1, 1, 1]); });

test("observed occurrence (synthetic): snow, trace, none and a missing report kept apart", () => {
  A.deepEqual([{ types: ["snow"], p: 0.02 }, { types: ["snow"], p: 0.0001 }, { types: ["snow"], p: null }, { types: ["none"], p: 0 }, null, { types: ["rain", "snow"], p: 0 }].map(W.observedSnow),
    ["snow", "trace", "snow", "none", null, "trace"]); });

test("Dec 24 replay snapshot (real archive values): HRRR CVG flags snow 22 h but only 6 are measurable; 3 are dry flags", () => {
  const F = require("../docs/beta/winter-replay/dec24-snapshot.json"), cvg = F.sites.find((s) => s.key === "cvg");
  const h = W.snowHours(cvg.models.hrrr).counts, r = W.snowHours(cvg.models.rrfs).counts;
  A.deepEqual([h.signal, h.a, h.flurries, h.dryFlag, h.b], [22, 6, 13, 3, 7]);
  A.deepEqual([r.signal, r.a], [1, 0]); });

test("valid window (synthetic): the model hour ending 07Z and the 06:52Z report sit in the same 06-07Z column", () => {
  const H = 3600e3, T0 = Date.parse("2026-12-24T05:00:00Z"), N = 6;
  const rows = Array.from({ length: N }, (_, i) => ({ valid: T0 + i * H, p: T0 + i * H === Date.parse("2026-12-24T07:00:00Z") ? 0.03 : 0, ty: "snow" }));
  const reports = [{ ms: Date.parse("2026-12-24T06:52:00Z"), types: ["snow"] }];
  /* the replay builder puts a report in the column whose hour [t, t + 1 h) holds it */
  const obsCol = (o) => Math.floor((o.ms - T0) / H), cols = W.hourEndingToColumns(rows), c = obsCol(reports[0]);
  A.equal(c, 1); A.equal(cols[c].valid, Date.parse("2026-12-24T07:00:00Z")); A.equal(cols[c].p, 0.03);
  A.equal(cols[N - 1], null, "the last column's hour ends after the rows: no data, never dry");
  A.equal(rows[c].p, 0, "without the shift the wet hour sat one column late"); });

console.log(`ok - ${n} winter snow-hour checks`);
