/* Data-quality reader (assets/data-quality.js, codes v1): explicit quality blocks, the legacy shim, display, summary and
   axis mapping, on synthetic docs and on real point files copied from main (tests/fixtures/dq/, feeds/points at
   dc5abfa5) plus the checked-in GEFS sample. The reader never changes a value. */
import assert from "node:assert/strict";
import fs from "node:fs";
import DQ, { qualityAt, summarize, displayValue, onAxis, describe, CODES } from "../assets/data-quality.js";

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`ok - ${name}`); };
const H = 3600e3, iso = (ms) => new Date(ms).toISOString().slice(0, 16) + "Z", T0 = Date.parse("2026-12-28T18:00Z");
const times = Array.from({ length: 8 }, (_, i) => iso(T0 + i * H));
const read = (p) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url)));

ok("codes v1 are fixed and the module sets the page global", () => {
  assert.deepEqual(CODES, ["ok", "na", "upstream_unavailable", "missing", "stale", "error"]);
  assert.equal(globalThis.DataQuality, DQ);
});

ok("an explicit quality block: its codes and reasons; a 0 with no entry is a real zero; a null with no entry is missing", () => {
  const doc = { qualityVersion: 1, times, hourly: { precipitation: [0, null, null, 0.4, null, null, 0, null] },
    quality: { precipitation: { upstream_unavailable: [1], na: [2], stale: [4], error: [5], ok: [6] } },
    qualityReasons: { precipitation: { upstream_unavailable: "NBM did not publish this hour", na: "in the 6-hour total" } } };
  assert.deepEqual(qualityAt(doc, "precipitation", 0), { code: "ok", reason: null });
  assert.deepEqual(qualityAt(doc, "precipitation", 1), { code: "upstream_unavailable", reason: "NBM did not publish this hour" });
  assert.deepEqual(qualityAt(doc, "precipitation", 2), { code: "na", reason: "in the 6-hour total" });
  assert.equal(qualityAt(doc, "precipitation", 4).code, "stale");
  assert.equal(qualityAt(doc, "precipitation", 5).code, "error");
  assert.equal(qualityAt(doc, "precipitation", 7).code, "missing", "a null with no entry is never ok");
  assert.equal(qualityAt(doc, "precipitation", 6).code, "ok");
});

ok("legacy shim: unavailableHours, a null amount at f0, a null inside a reported window, anything else missing", () => {
  const doc = { cycle: "2026-12-28T18:00:00Z", times, unavailableHours: { precipitation: [3] },
    unavailableWhy: { precipitation: ["no accumulation window covers the whole step (file has ['50-51']) (1 steps)", "no accumulation window covers the whole step (file has ['56-57']) (1 steps)"] },
    points: [{ id: "cvg", members: { deterministic: {
      hourly: { precipitation: [null, 0, null, null, null, 0, null, null], temperature_2m: [null, 1, 2, 3, 4, 5, 6, 7] },
      intervals: { precipitation: [{ s: iso(T0 + H), e: iso(T0 + 3 * H), v: 1.2 }, { s: iso(T0 + 5 * H), e: iso(T0 + 7 * H), v: null }] } } } }] };
  assert.deepEqual(qualityAt(doc, "precipitation", 0), { code: "na", reason: "first forecast time: no hour before it" });
  assert.equal(qualityAt(doc, "precipitation", 1).code, "ok", "a reported 0 stays ok");
  assert.deepEqual(qualityAt(doc, "precipitation", 2), { code: "na", reason: "represented by interval" });
  assert.deepEqual(qualityAt(doc, "precipitation", 3), { code: "upstream_unavailable", reason: "no accumulation window covers the whole step" }, "listed hours win; the reason is tidied and de-duplicated");
  assert.equal(qualityAt(doc, "precipitation", 4).code, "missing", "a null just after a window is missing");
  assert.equal(qualityAt(doc, "precipitation", 6).code, "missing", "a window with no value does not represent the hour");
  assert.equal(qualityAt(doc, "temperature_2m", 0).code, "missing", "only amounts are na at f0");
  assert.equal(qualityAt(null, "precipitation", 0).code, "error");
});

ok("displayValue: a value shows; a null, an unknown code or a non-ok 0 is never shown as 0", () => {
  const doc = { times, hourly: { precipitation: [0, null, 0, null] }, quality: { precipitation: { error: [2], future_code: [3] } } };
  assert.deepEqual(displayValue(doc, "precipitation", 0), { ok: true, value: 0, code: "ok" });
  const miss = displayValue(doc, "precipitation", 1);
  assert.equal(miss.ok, false); assert.equal(miss.text, "—"); assert.equal(miss.labelKey, "dq.missing"); assert.equal(miss.label, "Missing");
  assert.deepEqual([displayValue(doc, "precipitation", 2).labelKey, displayValue(doc, "precipitation", 2).text], ["dq.error", "—"], "an error hour holding 0 is not shown as 0");
  assert.equal(displayValue(doc, "precipitation", 3).labelKey, "dq.unknown");
  assert.equal(displayValue(doc, "precipitation", 0, NaN).ok, false, "a converted value that isn't a number is not shown");
  assert.equal(describe({ code: "upstream_unavailable", reason: "no VIS record" }), "Not published by the source (no VIS record)");
  assert.equal(describe({ code: "ok", reason: null }), "");
});

ok("summarize and onAxis", () => {
  const doc = { cycle: "2026-12-28T18:00:00Z", times: times.slice(0, 4), points: [{ id: "a", members: { m1: { hourly: { precipitation: [null, 0, null, 1] } }, m2: { hourly: { precipitation: [null, null, 0, 0] } } } }] };
  assert.deepEqual(summarize(doc), { precipitation: { na: 2, ok: 4, missing: 2 } });
  const axis = [T0 - H, T0, T0 + H, T0 + 2 * H];
  const q = onAxis(doc, axis, { point: "a", member: "m1" });
  assert.deepEqual(q.precipitation.map((x) => x && x.code), [null, "na", null, "missing"], "no doc time -> null; ok -> null");
});

ok("the producer's format (forecast-ops 24493f5a): quality in each member block, reasons and version at the top", () => {
  const doc = { qualityVersion: 1, indexing: "indices into times", cycle: "2026-12-28T18:00:00Z", times: times.slice(0, 4),
    qualityReasons: { frozen_precip_percent: { na: "percent frozen undefined: no precipitation" }, precipitation: { na: "carried by a 3 h window" } },
    unavailableHours: { frozen_precip_percent: [1] }, // legacy fields stay; in a versioned file they are not read
    points: [{ id: "cvg", members: {
      control: { hourly: { frozen_precip_percent: [null, 40, null, 0] }, quality: { frozen_precip_percent: { na: [0, 2] } } },
      member01: { hourly: { frozen_precip_percent: [null, null, 10, null] }, quality: { frozen_precip_percent: { na: [0, 1, 3] } } },
      member02: { hourly: { frozen_precip_percent: [5, null, 5, 5] } } } }] };
  const at = (m, i) => qualityAt(doc, "frozen_precip_percent", i, { point: "cvg", member: m });
  assert.deepEqual(at("control", 0), { code: "na", reason: "percent frozen undefined: no precipitation" });
  assert.equal(at("control", 3).code, "ok", "a 0 with no entry is a real zero");
  assert.deepEqual([at("member01", 1).code, at("member01", 2).code], ["na", "ok"], "each member reads its own block");
  assert.equal(at("member02", 1).code, "missing", "a member with no block in a versioned file: an unflagged null is missing, not ok or na");
  assert.equal(at("member02", 0).code, "ok");
  assert.equal(qualityAt(doc, "frozen_precip_percent", 0).code, "na", "default: the first point and member");
  assert.deepEqual(summarize(doc), { frozen_precip_percent: { na: 5, ok: 6, missing: 1 } });
});

ok("a file written by ws2's writer (24493f5a, offline build, hour 2 not published): its codes and reasons, never the shim", () => {
  const w = read("./fixtures/dq/writer-hrrr-offline.json");
  assert.equal(typeof w.quality, "string", "the top-level quality is a description, not codes");
  assert.deepEqual(qualityAt(w, "precipitation", 0), { code: "na", reason: "no accumulation window at the analysis time (f000)" });
  assert.deepEqual(qualityAt(w, "temperature_2m", 2), { code: "upstream_unavailable", reason: "forecast-hour file not published" }, "the reason without its step count");
  assert.equal(qualityAt(w, "precipitation", 2).code, "upstream_unavailable");
  assert.deepEqual(summarize(w), { temperature_2m: { ok: 3, upstream_unavailable: 1 }, precipitation: { na: 1, ok: 2, upstream_unavailable: 1 } });
  assert.equal(describe(qualityAt(w, "temperature_2m", 2)), "Not published by the source (forecast-hour file not published)");
});

/* real files from main */
const nbm = read("./fixtures/dq/nbm-sites.json"), gfs = read("./fixtures/dq/gfs-sites.json"), ifs = read("./fixtures/dq/ifs-sites.json"), hrrr = read("./fixtures/dq/hrrr-sites.json");
const gefs = read("../docs/beta/points-sample/gefs-sites.json");

ok("real NBM (main): a listed hour is not published by the source, with NBM's own reason; an hour inside a 6-hour window is na", () => {
  const list = nbm.unavailableHours.precipitation, i = list[0], h = nbm.points[0].members.deterministic.hourly.precipitation;
  const q = qualityAt(nbm, "precipitation", i);
  assert.equal(q.code, "upstream_unavailable"); assert.match(q.reason, /^no accumulation window covers the whole step$/);
  const j = h.findIndex((v, k) => v == null && !list.includes(k));
  assert(j > 0, "a null hour not listed exists"); assert.deepEqual(qualityAt(nbm, "precipitation", j), { code: "na", reason: "represented by interval" });
  const vis = qualityAt(nbm, "visibility", nbm.unavailableHours.visibility[0]);
  assert.equal(vis.code, "upstream_unavailable"); assert.match(vis.reason, /VIS/);
  assert.equal(displayValue(nbm, "precipitation", i).text, "—");
});

ok("real GFS, HRRR and IFS (main): precipitation at f0 is na; IFS gusts it doesn't publish are named", () => {
  [gfs, hrrr].forEach((d) => { assert.equal(Date.parse(d.times[0]), Date.parse(d.cycle)); assert.equal(qualityAt(d, "precipitation", 0).code, "na"); });
  assert.equal(qualityAt(gfs, "temperature_2m", 0).code, "ok");
  const k = ifs.unavailableHours.wind_gusts_10m[0]; assert.equal(qualityAt(ifs, "wind_gusts_10m", k).code, "upstream_unavailable");
});

ok("real files: every value is accounted for exactly once, and nothing is changed", () => {
  [nbm, gfs, ifs, hrrr, gefs].forEach((d) => {
    const before = JSON.stringify(d), s = summarize(d), series = d.points.reduce((a, p) => a + Object.values(p.members).reduce((b, m) => b + Object.keys(m.hourly).length, 0), 0);
    const total = Object.values(s).reduce((a, c) => a + Object.values(c).reduce((x, y) => x + y, 0), 0);
    assert.equal(total, series * d.times.length, d.model);
    Object.values(s).forEach((c) => Object.keys(c).forEach((code) => assert(CODES.includes(code), code)));
    assert.equal(JSON.stringify(d), before, `${d.model}: the reader changed nothing`);
  });
  assert.deepEqual(Object.keys(summarize(gefs).precipitation), ["na"], "GEFS hourly precipitation is all carried by its 3-hour windows");
});

console.log(`${n} checks passed`);
