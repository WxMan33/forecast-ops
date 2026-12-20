// Tiny negative snowfall at the ensemble ingestion boundary (heads-up#76; owner decision: values from -0.01 inch up to
// zero count as zero, missing stays missing, larger negatives still fail validation).
// tests/fixtures/winter-gefs-negative-snowfall-denver.json is a real, read-only Open-Meteo GEFS (gfs025) ensemble response
// for Denver, trimmed to time, snowfall, precipitation and temperature_2m for every member. Member 07 carries -0.009 inch
// of snowfall (and -0.001 inch of precipitation) in three consecutive hours; that tripped the live check
// "winter: hourly snowfall in inches range".
// Run with: node tests/winter-negative-snowfall.test.js
const A = require("node:assert/strict");
const C = require("../assets/ops-core.js"), D = require("../assets/ops-data.js");
const fx = require("./fixtures/winter-gefs-negative-snowfall-denver.json");
let n = 0; const test = (s, f) => { f(); console.log("PASS " + s); n++; };
const h = fx.hourly, keys = (v) => Object.keys(h).filter((k) => k === v || k.startsWith(v + "_")).sort((a, b) => a.localeCompare(b));
const neg = (a) => a.map((x, i) => [i, x]).filter(([, x]) => x != null && x < 0).map(([i]) => i);
const spec = { ...C.config.winter, models: C.config.winter.models.filter((m) => m.id === "gfs025") };
const build = (hourly, units = fx.hourly_units) => D.buildEnsemble(spec, { gfs025: { status: "fulfilled", value: { ...fx, hourly_units: units, hourly } } });
const between = (a, lo, hi) => a.filter((x) => x != null && isFinite(x)).length > 0 && a.filter((x) => x != null && isFinite(x)).every((x) => x >= lo && x <= hi); // the live check's rule
const W = build(h), mem = C.winter.members(W, { gfs025: 1 });

/* ---- the captured case ---- */
test("fixture: inches, a control and 30 members; only member 07 is negative (-0.009 inch, three hours), precipitation negative in the same hours", () => {
  A.equal(fx.hourly_units.snowfall, "inch"); A.equal(keys("snowfall").length, 31);
  A.deepEqual(keys("snowfall").filter((k) => neg(h[k]).length), ["snowfall_member07"]);
  const hrs = neg(h.snowfall_member07); A.equal(hrs.length, 3); hrs.forEach((i) => A.equal(h.snowfall_member07[i], -0.009));
  A.deepEqual(neg(h.precipitation_member07), hrs);
});
test("ingestion: member 07's three -0.009 inch hours become 0; every other value of every member is unchanged; slot 7 is still member07", () => {
  const hrs = neg(h.snowfall_member07);
  A.deepEqual(W.ens.gfs025.snowfall[7], h.snowfall_member07.map((x, i) => (hrs.includes(i) ? 0 : x)));
  keys("snowfall").forEach((k, j) => { if (k !== "snowfall_member07") A.deepEqual(W.ens.gfs025.snowfall[j], h[k]); });
  A.deepEqual(W.ens.gfs025.precipitation[7], h.precipitation_member07); // only snowfall is normalized
});
test("diagnostics keep the raw value, unit, model, member and provider hour of each zeroed value", () => {
  A.deepEqual(W.snowfallZeroed, neg(h.snowfall_member07).map((i) => ({ model: "gfs025", member: "snowfall_member07", hour: h.time[i], raw: -0.009, unit: "inch" })));
});
test("the live range check now passes for every member; the rule itself is unchanged", () => {
  A.ok(mem.every((m) => between(m.a, 0, 10)));
});
test("before vs after: only member 07's 7-day total moves (+0.027 inch); every threshold's odds and the percentiles are unchanged", () => {
  const raw = keys("snowfall").map((k) => ({ id: "gfs025", w: 1 / 31, a: h[k] })), all = W.times.length;
  const before = C.winter.windowStats(raw, 0, all), after = C.winter.windowStats(mem, 0, all);
  before.tot.forEach((t, j) => (j === 7 ? A.ok(Math.abs(after.tot[j] - t - 0.027) < 1e-9) : A.equal(after.tot[j], t)));
  C.winter.THRESH.forEach((t) => A.equal(after.P[t], before.P[t]));
  ["p10", "p50", "p90"].forEach((q) => A.ok(Math.abs(after[q] - before[q]) < 0.03));
});

/* ---- edge values through the same ingestion path ---- */
const edge = (vals, unit = "inch") => { const hh = { ...h, snowfall_member07: h.snowfall_member07.slice() }; vals.forEach((v, i) => (hh.snowfall_member07[i] = v)); const w = build(hh, { ...fx.hourly_units, snowfall: unit }); return { out: w.ens.gfs025.snowfall[7].slice(0, vals.length), log: w.snowfallZeroed.filter((d) => d.hour <= h.time[vals.length - 1]) }; };
test("exactly -0.01 inch becomes 0 (inclusive limit) and is logged", () => {
  const r = edge([-0.01]); A.deepEqual(r.out, [0]); A.equal(r.log.length, 1); A.equal(r.log[0].raw, -0.01);
});
test("-0.02 inch is kept and still fails the live range check", () => {
  const r = edge([-0.02]); A.deepEqual(r.out, [-0.02]); A.equal(r.log.length, 0);
  A.equal(between(r.out.concat([0.1]), 0, 10), false);
});
test("0 stays 0, null stays null (missing is never filled), a positive value is unchanged, none of them logged", () => {
  const r = edge([0, null, 0.25]); A.deepEqual(r.out, [0, null, 0.25]); A.equal(r.log.length, 0);
});
test("the limit follows the response's unit: -0.025 cm (about -0.0098 inch) becomes 0, -0.03 cm is kept; an unknown unit is left untouched", () => {
  A.deepEqual(edge([-0.025, -0.03], "cm").out, [0, -0.03]);
  A.deepEqual(edge([-0.25, -0.3], "mm").out, [0, -0.3]);
  A.deepEqual(edge([-0.005], "furlong").out, [-0.005]);
});
test("the helper on its own: null, NaN and non-arrays pass through", () => {
  const log = []; A.deepEqual(D.zeroTinySnowfall([null, NaN, -0.001, 1], "inch", { model: "m", member: "k" }, log), [null, NaN, 0, 1]); A.equal(log.length, 1);
  A.equal(D.zeroTinySnowfall(null, "inch", {}, []), null);
});
console.log(`\n${n} passed`);
