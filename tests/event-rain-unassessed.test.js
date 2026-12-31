"use strict";
/* Rain not assessed (heads-up#84 8235591977): past the ensembles' hourly range every member's rain comes in 3- or 6-hour
   windows, so a short event inside a wet window has an open ensemble chance. With the amount below rain's lowest level, the
   level rests on the amount alone and read as "No weather concern" beside a 79% NWS chance. Such a window is now "Rain not
   assessed", never "no concern". Levels and thresholds are unchanged: a dry window gives a real 0% and the normal all-clear. */
const assert = require("node:assert/strict");
const C = require("../assets/ops-core.js"), T = require("../assets/model-trends.js"), S = require("../assets/beta-story.js");
const U = require("../assets/event-briefing-ui.js");
let n = 0; const check = (name, f) => { f(); n++; console.log("PASS " + name); };
const H = 3600e3, TZ = "America/New_York", t0 = Date.UTC(2026, 10, 10, 5), ms = Array.from({ length: 96 }, (_, i) => t0 + i * H);
const at = (d, h) => C.time.toUtc(`2026-11-1${d}T${String(h).padStart(2, "0")}:00`, TZ);
const ev = { id: "r", name: "Ceremony", loc: { lat: 47.6, lon: -122.3 }, tz: TZ, times: { start: "2026-11-11T09:00", end: "2026-11-11T10:00" } };
const nul = () => ms.map(() => null);
/* deterministic guidance: 0.01" in the event hour (below rain's lowest amount level, 0.02") and a 79% hourly chance */
const det = { h: { temperature_2m: ms.map(() => 50), precipitation: ms.map((m) => (m === at(1, 10) ? 0.01 : 0)), precipitation_probability: ms.map((m) => (m === at(1, 10) ? 79 : 10)),
  wind_gusts_10m: ms.map(() => 10), apparent_temperature: ms.map(() => 48), snowfall: ms.map(() => 0) }, d: {} };
/* ensemble members with 3-hour windows only (07–10 AM EST = 12–15Z straddles the 9–10 AM event): wet in some members, or all dry */
const member = (v) => ({ h: { temperature_2m: ms.map(() => 50), precipitation: nul() }, iv: { precipitation: [{ s: at(1, 4), e: at(1, 7), v: 0 }, { s: at(1, 7), e: at(1, 10), v }, { s: at(1, 10), e: at(1, 13), v: 0 }] } });
const ctxWith = (vals) => S.context({ C, T, B: { times: ms.map((m) => C.time.toLocal(m, TZ)), ms, tz: TZ, dtimes: [], models: { d: det, e: { kind: "ens", members: vals.map(member) } } }, ws: { d: 1, e: 1 }, rules: null, now: at(0, 10) });
const wet = S.eventBrief(ctxWith([0.2, 0.15, 0, 0.3]), ev), dry = S.eventBrief(ctxWith([0, 0, 0, 0]), ev);

check("a short event inside a wet 3-hour window: the ensemble chance is open, the amount is below level 1, no concern ranks", () => {
  const p = wet.phases.find((x) => x.r); assert.equal(p.r.chanceV, null); assert.equal(p.r.chanceOpen, true); assert.equal(p.levels.rain, 0); assert.equal(wet.top, null); });
check("…so the decision says rain was not assessed, never \"No weather concern\"", () => {
  const d = S.decision(wet); assert.doesNotMatch(d.text, /no weather concern/i); assert.match(d.text, /^Rain not assessed for this window \(forecasts give 3- to 6-hour rain totals here\)\.$/); });
check("…and the page headline, the plan lines and the watch lines say the same", () => {
  assert.equal(U.headline(wet, S.decision(wet).text, { partial: false }), wet.unassessed.text);
  assert.equal(U.headline({ ...wet, coverage: "full" }, "x", {}), wet.unassessed.text);
  const A = { items: [] }, lines = U.planLines(A, wet, { state: "ok", base: "Low" }, TZ, (v) => v + "%");
  assert.ok(lines.some((l) => l.key === "none" && l.text === wet.unassessed.text)); assert.ok(!lines.some((l) => /no weather concern/i.test(l.text)));
  const W = U.watchLines({ A, b: wet, T: null, lightAll: { state: "ok", base: "Low" }, tz: TZ }); assert.ok(!W.some((l) => /no weather concern/i.test(l.text)));
  const once = (L) => L.filter((l) => l.text.includes(wet.unassessed.text)).length;
  assert.equal(once(lines), 1, "exactly one unassessed plan line with no other concern"); assert.equal(once(W), 1, "exactly one unassessed watch line with no other concern"); });
check("a dry window resolves: a real 0% ensemble chance and the normal all-clear (no new threshold)", () => {
  const p = dry.phases.find((x) => x.r); assert.equal(p.r.chanceV, 0); assert.equal(dry.unassessed, null); assert.match(S.decision(dry).text, /No weather concern/); });
check("no ensemble at all but a real amount: rain is assessed by the amount, as before (the normal all-clear)", () => {
  const c = S.context({ C, T, B: { times: ms.map((m) => C.time.toLocal(m, TZ)), ms, tz: TZ, dtimes: [], models: { d: det } }, ws: { d: 1 }, rules: null, now: at(0, 10) }), b = S.eventBrief(c, ev);
  assert.equal(b.unassessed, null); assert.match(S.decision(b).text, /No weather concern/); });
check("alongside another concern (gusts), the unassessed rain still gets its own plan and watch line; the headline stays the gust concern", () => {
  const gusty = { ...det, h: { ...det.h, wind_gusts_10m: ms.map((m) => (m === at(1, 10) ? 38 : 10)) } };
  const c = S.context({ C, T, B: { times: ms.map((m) => C.time.toLocal(m, TZ)), ms, tz: TZ, dtimes: [], models: { d: gusty, e: { kind: "ens", members: [0.2, 0.15, 0, 0.3].map(member) } } }, ws: { d: 1, e: 1 }, rules: null, now: at(0, 10) });
  const b = S.eventBrief(c, ev); assert.equal(b.top && b.top.key, "wind"); assert.ok(b.unassessed);
  const A = { items: [{ key: "wind", label: "Wind", word: "Plan for it", level: 2, phases: ["Event"], windows: [], phaseOnly: ["Event"] }] };
  assert.ok(U.planLines(A, b, { state: "ok", base: "Low" }, TZ, (v) => v + "%").some((l) => l.key === "unassessed" && l.text === b.unassessed.text), "plan line");
  assert.ok(U.watchLines({ A, b, T: null, lightAll: { state: "ok", base: "Low" }, tz: TZ }).some((l) => l.key === "unassessed" && l.text === b.unassessed.text), "watch line"); });
check("rain levels are unchanged: the same inputs score the same level as before", () => {
  assert.equal(S.HAZARDS.rain.level({ chanceV: null, qpf: 0.01 }), 0); assert.equal(S.HAZARDS.rain.level({ chanceV: null, qpf: 0.02 }), 1); assert.equal(S.HAZARDS.rain.level({ chanceV: 0.2, qpf: null }), 1); });
check("the lead's header chip: \"Rain not assessed\", never \"No forecast concern\", when rain wasn't assessed; a real dry window keeps it", () => {
  const LD = require("../assets/event-lead.js"), M = require("../assets/hourly-model.js"), HV = require("../assets/hourly-views.js");
  const lead = (b, c) => { const V = HV.eventView({ C, S, M, ctx: c, brief: b, thr: { gust: 25 }, tz: TZ, now: c.now });
    return LD.model({ b, A: U.attention({ b, V, S, thr: { gust: 25 } }), R: S.readiness(b, c), S, V, ctx: c, feeds: { used: ["GFS", "ECMWF ENS"], missing: [] }, alerts: [], alertsAvailable: true, tz: TZ, now: c.now, limit: 25, names: {} }); };
  const cw = ctxWith([0.2, 0.15, 0, 0.3]), cd = ctxWith([0, 0, 0, 0]), Lw = lead(wet, cw), Ld = lead(dry, cd);
  assert.equal(Lw.kind, "none"); assert.equal(Lw.unassessed, true); assert.equal(Ld.unassessed, false);
  const kw = LD.leadKind(Lw), kd = LD.leadKind(Ld);
  assert.match(kw, /data-kind="unassessed">Rain not assessed</); assert.doesNotMatch(kw, /No forecast concern/);
  assert.match(kd, /data-kind="none">No forecast concern</);
  const hw = LD.leadHtml(Lw, { tz: TZ, lat: 47.6, lon: -122.3 });
  assert.doesNotMatch(hw, /No forecast concern/); assert.equal((hw.match(/rain not assessed/gi) || []).length, 2, "the chip and the lead's one line"); });
console.log(`ok - ${n} rain-not-assessed checks passed`);
