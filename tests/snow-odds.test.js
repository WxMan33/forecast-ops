"use strict";
/* NBM snow odds (ws2's collector, heads-up#84 8162342267) through OpsPoint: the fields are window probabilities, never
   accumulations; snowOdds() returns one row per 6 h window ending 00/06/12/18Z that overlaps a span, each with exactly the
   values the file publishes for that window, and null values where the file has no such window. Nothing is added,
   averaged, split into hours or taken from a window of another length. Values are SYNTHETIC. */
const assert = require("node:assert/strict");
const P = require("../assets/ops-point.js");
let n = 0; const check = (name, f) => { f(); n++; console.log("PASS " + name); };
const H = 3600e3, b = Date.UTC(2026, 11, 29, 0), K = (t) => `snowfall_probability_gt_${t}`;
const iso = (m) => new Date(m).toISOString().slice(0, 16) + "Z";

check("the eight NBM thresholds are window probabilities in %, never accumulations", () => {
  assert.deepEqual(P.SNOW_ODDS.map((o) => o.inches), [0.1, 1, 2, 4, 6, 8, 10, 12]);
  P.SNOW_ODDS.forEach((o) => { assert.equal(P.FIELDS[o.key], "%"); assert.ok(P.WINDOWED.has(o.key)); assert.ok(!P.ACCUM.has(o.key)); });
});
check("a point file's odds reach the model's intervals as published, and the hourly values stay empty", () => {
  const file = { schema: 2, model: "nbm", cycle: iso(b) + "", generatedAt: iso(b + H), license: "public-domain", attribution: "NOAA/NWS NBM",
    times: Array.from({ length: 12 }, (_, i) => iso(b + (i + 1) * H)), units: { temperature_2m: "°C", [K("1in")]: "%" },
    points: [{ id: "x", lat: 39, lon: -84.7, members: { deterministic: { hourly: { temperature_2m: Array(12).fill(-2), [K("1in")]: Array(12).fill(null) },
      intervals: { [K("1in")]: [{ s: iso(b), e: iso(b + 6 * H), v: 40 }, { s: iso(b + 6 * H), e: iso(b + 12 * H), v: 12 }] } } } }] };
  const pay = P.fromNoaaPoints(file, { point: "x" });
  assert.ok(!pay.error, pay.error); assert.deepEqual(pay.problems || [], []);
  const md = P.toModel(pay, file.times.map(Date.parse), { precipitation_unit: "inch" });
  assert.deepEqual(md.iv[K("1in")].map((x) => [x.s, x.e, x.v]), [[b, b + 6 * H, 40], [b + 6 * H, b + 12 * H, 12]], "not converted, not split");
  assert.ok(md.h[K("1in")].every((v) => v == null));
});
check("one row per synoptic 6 h window overlapping the span; values exactly as published; a missing window is null", () => {
  const iv = { [K("1in")]: [{ s: b, e: b + 6 * H, v: 40 }, { s: b + 6 * H, e: b + 12 * H, v: 12 }], [K("0p1in")]: [{ s: b, e: b + 6 * H, v: 80 }] };
  const r = P.snowOdds(iv, b + 3 * H, b + 15 * H);
  assert.deepEqual(r.keys.map((o) => o.inches), [0.1, 1]);
  assert.deepEqual(r.rows.map((x) => [x.s - b, x.e - b, x.v]), [[0, 6 * H, { [K("0p1in")]: 80, [K("1in")]: 40 }], [6 * H, 12 * H, { [K("1in")]: 12 }], [12 * H, 18 * H, null]]);
});
check("a window of another length never stands in: a 12 h or 24 h record is not a 6 h row", () => {
  const iv = { [K("1in")]: [{ s: b, e: b + 12 * H, v: 70 }, { s: b - 12 * H, e: b + 12 * H, v: 90 }] };
  assert.deepEqual(P.snowOdds(iv, b, b + 12 * H).rows.map((x) => x.v), [null, null]);
});
check("no snow odds in the model: null (the page says not available)", () => {
  assert.equal(P.snowOdds({}, b, b + H), null); assert.equal(P.snowOdds(undefined, b, b + H), null); assert.equal(P.snowOdds({ [K("1in")]: [] }, b, b + H), null);
});
check("a window listed twice is not available: neither value is picked", () => {
  const iv = { [K("1in")]: [{ s: b, e: b + 6 * H, v: 40 }, { s: b, e: b + 6 * H, v: 70 }, { s: b + 6 * H, e: b + 12 * H, v: 12 }] };
  assert.deepEqual(P.snowOdds(iv, b, b + 12 * H).rows.map((x) => x.v), [null, { [K("1in")]: 12 }]);
});
check("an ensemble file's window probabilities (thunder, snow odds) are never averaged over members: they are left out", () => {
  const times = Array.from({ length: 6 }, (_, i) => iso(b + (i + 1) * H)), blk = (v) => ({ hourly: { temperature_2m: Array(6).fill(1), thunder_probability: Array(6).fill(v), [K("1in")]: Array(6).fill(null) },
    intervals: { thunder_probability: [{ s: iso(b), e: iso(b + 6 * H), v }], [K("1in")]: [{ s: iso(b), e: iso(b + 6 * H), v }], precipitation: [{ s: iso(b), e: iso(b + 6 * H), v: v / 10 }] } });
  const file = { schema: 2, model: "gefs", cycle: iso(b), generatedAt: iso(b + H), license: "public-domain", times, units: { temperature_2m: "°C", thunder_probability: "%", precipitation: "mm", [K("1in")]: "%" },
    points: [{ id: "x", lat: 39, lon: -84.7, members: { control: blk(10), member01: blk(90) } }] };
  const ens = P.fromNoaaPoints(file, { point: "x", kind: "ensemble" });
  assert.ok(!ens.error, ens.error); assert.deepEqual(ens.problems || [], []);
  assert.ok(!("thunder_probability" in ens.fields) && !(K("1in") in ens.fields), "no averaged window chance");
  assert.ok(!ens.memberIntervals || (!ens.memberIntervals.thunder_probability && !ens.memberIntervals[K("1in")]));
  assert.equal(ens.fields.precipitation.intervals[0].v, 5, "accumulations are still the member mean");
  const det = P.fromNoaaPoints({ ...file, points: [{ ...file.points[0], members: { deterministic: blk(30) } }] }, { point: "x" });
  assert.equal(det.fields.thunder_probability.values[0], 30); assert.equal(det.fields[K("1in")].intervals[0].v, 30);
});
console.log(`\nall ${n} snow-odds checks passed`);
