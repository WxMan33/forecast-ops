/* Forecast verification rules (assets/severe-verify-core.js). SYNTHETIC cases only.
   Run: node tests/severe-verify.test.js */
"use strict";
const assert = require("assert");
const V = require("../assets/severe-verify-core.js");
const RAW = require("./fixtures/severe-verify/index.json"), I = V.normalize(RAW);
let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok -", name); };

const day = (d, extra = {}) => ({ run_id: `r${d}`, valid_start: `2026-12-${String(d).padStart(2, "0")}T12:00:00Z`, valid_end: `2026-12-${String(d + 1).padStart(2, "0")}T12:00:00Z`, ...extra });
const sc = (d, terms, comps = {}) => day(d, { status: "scored", terms: { n_points: 100, sum_forecast: 1, events: 0, brier_sum: 1, brier_clim_sum: 2, ...terms }, comparators: comps });

t("pending and unavailable days never enter a total (missing reports are not zero)", () => {
  const cases = [sc(1, { events: 4, sum_forecast: 2, brier_sum: 3 }), day(2, { status: "pending", reason: "report file missing" }), day(3, { status: "unavailable" }),
    day(4, { status: "pending", terms: { n_points: 100, sum_forecast: 9, events: 0, brier_sum: 0, brier_clim_sum: 0 } })];
  const a = V.aggregate(cases, []), c = V.counts(cases);
  assert.strictEqual(a.n_dates, 1); assert.strictEqual(a.n_points, 100); assert.strictEqual(a.events, 4);
  assert.deepStrictEqual([c.scored, c.pending, c.unavailable], [1, 2, 1]);
});

t("totals are point-weighted sums of per-day terms", () => {
  const a = V.aggregate([sc(1, { n_points: 100, brier_sum: 2, brier_clim_sum: 4, sum_forecast: 3, events: 1 }), sc(2, { n_points: 300, brier_sum: 2, brier_clim_sum: 2, sum_forecast: 1, events: 3 })], []);
  assert.strictEqual(a.brier, 4 / 400); assert.strictEqual(a.brier_clim, 6 / 400); assert.ok(Math.abs(a.bss - (1 - 4 / 6)) < 1e-12);
  assert.strictEqual(a.ratio, 4 / 4); assert.strictEqual(a.event_dates, 2);
});

t("a comparator is scored only on its paired days, with the count", () => {
  const cases = [sc(1, { brier_sum: 2 }, { spc: { brier_sum: 4 } }), sc(2, { brier_sum: 10 }), sc(3, { brier_sum: 2 }, { spc: { brier_sum: null } })];
  const c = V.aggregate(cases, ["spc"]).comparators.spc;
  assert.strictEqual(c.paired_dates, 1); assert.strictEqual(c.brier_model, 0.02); assert.strictEqual(c.brier_comparator, 0.04); assert.strictEqual(c.diff, -0.02);
  assert.strictEqual(V.aggregate(cases, ["none"]).comparators.none.paired_dates, 0);
});

t("bootstrap is seeded and resamples whole days", () => {
  const cases = Array.from({ length: 20 }, (_, i) => sc(i + 1, { events: i % 3 ? 2 : 0, sum_forecast: 1 + (i % 4), brier_sum: 1 + (i % 5), brier_clim_sum: 3 }));
  const a = V.bootstrap(cases, (x) => x.bss), b = V.bootstrap(cases, (x) => x.bss);
  assert.deepStrictEqual(a, b); assert.ok(a[0] <= a[1]);
  assert.strictEqual(V.bootstrap([cases[0]], (x) => x.bss), null, "one day gives no interval");
});

t("lean needs enough storm days, then follows its interval", () => {
  const few = V.aggregate([sc(1, { events: 3 }), sc(2, {}), sc(3, { events: 1 })], []);
  assert.strictEqual(V.lean(few, [2, 3]).key, "early");
  const many = V.aggregate(Array.from({ length: 8 }, (_, i) => sc(i + 1, { events: 2, sum_forecast: 6 })), []);
  assert.strictEqual(V.lean(many, [2.5, 3.5]).key, "high"); assert.match(V.lean(many, [2.5, 3.5]).text, /3\.0 times/);
  assert.strictEqual(V.lean(many, [0.2, 0.6]).key, "low"); assert.strictEqual(V.lean(many, [0.8, 1.3]).key, "even");
  assert.strictEqual(V.lean(V.aggregate([], []), null).key, "none");
});

t("comparator verdicts need 10 paired days and read the sign the right way", () => {
  assert.strictEqual(V.comparatorVerdict({ paired_dates: 4 }, [-1, -0.5], "SPC").key, "early");
  assert.strictEqual(V.comparatorVerdict({ paired_dates: 12 }, [-0.003, -0.001], "SPC").key, "better", "model Brier lower is better");
  assert.strictEqual(V.comparatorVerdict({ paired_dates: 12 }, [0.001, 0.003], "SPC").key, "worse");
  assert.strictEqual(V.comparatorVerdict({ paired_dates: 12 }, [-0.001, 0.003], "SPC").key, "even");
  assert.strictEqual(V.comparatorVerdict({ paired_dates: 0 }, null, "SPC").key, "none");
});

t("the finding names the sample, lean and comparison in plain words", () => {
  const agg = V.aggregate(Array.from({ length: 12 }, (_, i) => sc(i + 1, { events: 2, sum_forecast: 2 })), []);
  const f = V.finding({ day: 2, hazard: "wind", agg, counts: V.counts(agg ? Array.from({ length: 12 }, (_, i) => sc(i + 1, {})) : []), leanV: { key: "even", text: "No clear lean." }, skillV: { key: "better", text: "Better than climatology." }, spcV: { key: "worse", text: "SPC scored better on the same 12 days." } });
  assert.match(f, /^Across 12 scored Day 2 damaging wind forecasts \(Dec 1 to Dec 12\)\. No clear lean\. Better than climatology\. SPC scored better on the same 12 days\.$/);
  assert.match(V.finding({ day: 1, hazard: "hail", agg: V.aggregate([], []), counts: { pending: 2 } }), /No Day 1 severe hail forecasts are scored yet: 2 are waiting/);
});

t("common-date cohort keeps only valid days scored at both leads", () => {
  const s = V.select(I, { day: 2, hazard: "wind", region: "all", common: true }), s1 = V.select(I, { day: 1, hazard: "wind", region: "all" });
  const d1 = new Set(V.scored(s1.cases).map((c) => c.valid_start)), d2 = new Set(V.scored(s.cohort.cases).map((c) => c.valid_start));
  assert.deepStrictEqual(s.dates, [...d2].filter((d) => d1.has(d)).sort());
  assert.ok(s.cases.every((c) => d1.has(c.valid_start)));
});

t("selection is separated by kind: replays never mix with issued runs", () => {
  assert.ok(V.select(I, { kind: "issued", day: 2, hazard: "wind", region: "conus" }).cohort === null);
  assert.strictEqual(V.select(I, { kind: "replay", day: 2, hazard: "wind", region: "conus" }).cohort.kind, "replay");
  assert.deepStrictEqual(V.options(I).kinds, ["issued", "replay"]);
});

t("report pairing uses the window [start, end) and splits unknown magnitude", () => {
  const c = { valid_start: "2026-12-06T12:00:00Z", valid_end: "2026-12-07T12:00:00Z", reports: [
    { time: "2026-12-06T12:00:00Z", magnitude_known: true }, { time: "2026-12-07T11:59:00Z", magnitude_known: false },
    { time: "2026-12-07T12:00:00Z", magnitude_known: true }, { time: "2026-12-06T11:59:59Z", magnitude_known: true }] };
  assert.deepStrictEqual(V.reportSummary(c), { total: 4, in_window: 2, outside: 2, known: 1, unknown: 1 });
});

t("weekly slice covers seven valid days ending on the chosen day", () => {
  const cases = Array.from({ length: 12 }, (_, i) => sc(i + 1, {}));
  const w = V.week(cases, "2026-12-10");
  assert.deepStrictEqual(w.map((c) => c.valid_start.slice(8, 10)), ["04", "05", "06", "07", "08", "09", "10"]);
});

t("times read in Eastern time, and the fixture is labelled SYNTHETIC", () => {
  assert.strictEqual(V.fmtWindow("2026-12-06T12:00:00Z", "2026-12-07T12:00:00Z"), "Sun, Dec 6, 7 AM to Mon, Dec 7, 7 AM ET");
  assert.ok(Math.abs(V.leadHours("2026-12-05T15:33:00Z", "2026-12-06T12:00:00Z") - 20.45) < 1e-9);
  assert.strictEqual(RAW.synthetic, true);
  assert.ok(I.cohorts.every((c) => c.cases.every((x) => x.status !== "scored" || (x.terms && x.terms.n_points > 0))));
});

t("ws4 format: one cohort per region, sensitivity lines kept aside, superseded never scored", () => {
  assert.throws(() => V.normalize({ schema: "other", cohorts: [] }), /Unrecognized/);
  const withDomain = V.normalize({ ...RAW, cohorts: RAW.cohorts.map((c) => ({ ...c, region: "regional-box" })) });
  assert.strictEqual(withDomain.cohorts.filter((c) => c.base_id === "regional-v07-d2-wind-v2").length, 3, "a cohort's overall domain is not mistaken for a region");
  assert.strictEqual(withDomain.cohorts[0].domain, "regional-box");
  assert.strictEqual(V.normalize(I), I, "normalizing twice is harmless");
  const s = V.select(I, { day: 2, hazard: "wind", region: "se" });
  assert.strictEqual(s.cohort.id, "regional-v07-d2-wind-v2@se");
  const raw = RAW.cohorts.find((c) => c.id === "regional-v07-d2-wind-v2"), c0 = raw.cases.find((c) => c.status === "scored");
  assert.deepStrictEqual(s.cases.find((c) => c.run_id === c0.run_id).terms, c0.terms.se, "cases carry their region's terms");
  assert.ok(!V.select(I, { day: 2, hazard: "wind", region: "all" }).cohort.sensitivity_of, "selection never lands on a sensitivity cohort");
  assert.strictEqual(V.sensitivity(I, s.cohort).sensitivity_of, "regional-v07-d2-wind-v2");
  const n = V.counts(V.select(I, { day: 2, hazard: "wind", region: "all" }).cases);
  assert.strictEqual(n.superseded, 1); assert.ok(V.scored(raw.cases.filter((c) => c.status === "superseded")).length === 0);
});

t("only our repository at a full commit (or a synthetic feed-relative file) can be opened", () => {
  const ref = { repo_path: "assets/severe-daily/day2.json", commit: "a".repeat(40), grid_path: "assets/severe-daily/grid.json", grid_commit: "b".repeat(40), local: "cases/x.json" };
  assert.deepStrictEqual(V.forecastUrl(ref), { abs: `https://raw.githubusercontent.com/WxMan33/forecast-ops/${"a".repeat(40)}/assets/severe-daily/day2.json` });
  assert.deepStrictEqual(V.forecastUrl(ref, { which: "grid" }).abs.includes("b".repeat(40)), true);
  assert.deepStrictEqual(V.forecastUrl(ref, { synthetic: true }), { rel: "cases/x.json" });
  assert.strictEqual(V.forecastUrl({ ...ref, commit: "main" }), null, "a branch name is not a fixed version");
  assert.strictEqual(V.forecastUrl({ ...ref, repo_path: "../../etc" }), null);
  assert.strictEqual(V.forecastUrl({ ...ref, local: "../x" }, { synthetic: true }).abs.startsWith("https://raw.githubusercontent.com/WxMan33/forecast-ops/"), true);
});

t("an SPC comparison that flips with the outside-lines choice stays out of the headline", () => {
  const mk = (id, key, before = true) => ({ meta: { id, label: id, available_before_model: before }, verdict: { key, text: id + " " + key } });
  assert.strictEqual(V.headlineComparator([mk("spc-0700", "better"), mk("spc-0700-outside0", "better")]).key, "better");
  const split = V.headlineComparator([mk("spc-0700", "better"), mk("spc-0700-outside0", "worse")]);
  assert.strictEqual(split.key, "split"); assert.match(split.text, /depends on how areas outside SPC's lines are scored/);
  assert.strictEqual(V.headlineComparator([mk("spc-1730", "better", false)]), null, "a later outlook never headlines");
  assert.strictEqual(V.finding({ day: 2, hazard: "wind", agg: V.aggregate([sc(1, { events: 1 })], []), counts: { first: "2026-12-01T12:00:00Z", last: "2026-12-01T12:00:00Z" }, leanV: { key: "early", text: "Too early to say." }, skillV: { key: "early" }, spcV: split }).includes("SPC"), false);
});

t("the Nov-Dec climatology comparator falls back to the season Brier term", () => {
  const a = V.aggregate([sc(1, { brier_sum: 2, brier_clim_season_sum: 4 }), sc(2, { brier_sum: 2 })], ["climatology-nov-dec"]).comparators["climatology-nov-dec"];
  assert.strictEqual(a.paired_dates, 1); assert.strictEqual(a.brier_comparator, 0.04);
});

t("comparator ids get plain ET labels; the base SPC fill comes from the engine's label", () => {
  assert.strictEqual(V.plainLabel("spc-0700", "SPC Day 2 07Z outlook (outside contours = 0.02)"), "SPC's 2 AM ET Day 2 outlook, outside its lines as 2%");
  assert.strictEqual(V.plainLabel("spc-0700-outside0", "SPC Day 2 07Z outlook (sensitivity: outside contours = 0)"), "SPC's 2 AM ET Day 2 outlook, outside its lines as 0%");
  assert.strictEqual(V.plainLabel("spc-0600", "SPC Day 1 06Z outlook"), "SPC's 1 AM ET Day 1 outlook", "no fill stated, none invented");
  assert.strictEqual(V.plainLabel("spc-1730", "x"), "SPC's 12:30 PM ET Day 2 outlook");
  assert.strictEqual(V.plainLabel("something-new", "Engine label"), "Engine label");
});

t("What's scored: one row per Severe product; a product with no cohort says not scored, never zero", () => {
  const ix = V.normalize({ ...RAW, cohorts: RAW.cohorts.map((c) => ({ ...c, region: c.id.startsWith("conus") ? "conus" : "regional-box" })) });
  const rows = V.coverage(ix);
  assert.strictEqual(rows.length, 12);
  const key = (r) => `${r.domain} d${r.day} ${r.hazard}`;
  assert.deepStrictEqual(rows.filter((r) => r.state === "scored").map(key),
    ["regional-box d1 wind", "regional-box d1 hail", "regional-box d1 tornado", "regional-box d2 wind", "regional-box d2 hail", "regional-box d2 tornado", "conus d2 wind"]);
  for (const r of rows.filter((x) => x.state !== "scored")) { assert.strictEqual(r.n, null); assert.strictEqual(r.cohort, null); }
  const d2w = rows.find((r) => key(r) === "regional-box d2 wind");
  assert.strictEqual(d2w.cohort.base_id, "regional-v07-d2-wind-v2", "the sensitivity copy is never the row's cohort");
  assert.deepStrictEqual(d2w.n, V.counts(d2w.cohort.cases));
  assert.strictEqual(rows.find((r) => key(r) === "conus d2 wind").kind, "replay");
  assert.ok(V.coverage(I).every((r) => r.state === "not-scored"), "cohorts with no stated domain are not guessed into a product");
});

console.log(`${n} passed`);
