// Winter site timeline (PROTOTYPE, heads-up#76 8007524812): OpsCore.winter.siteTimeline and topImpact.
// Every value is synthetic. Hours are an hourly axis of instants; model rows have the fields winter.series gives
// (wet, precipIn, snowIn, codeType, split); the NWS block has the fields nws.onAxis gives (covered, ptype,
// wind_gusts_10m, visibility in feet, snow and ice as interval totals in inches).
// Run with: node tests/winter-timeline.test.js
const A = require("node:assert/strict");
const C = require("../assets/ops-core.js"), W = C.winter;
let n = 0; const test = (s, f) => { f(); console.log("PASS " + s); n++; };
const H = 3600e3, T0 = Date.parse("2026-12-24T05:00:00Z"), N = 24, ms = Array.from({ length: N }, (_, i) => T0 + i * H);
const fmt = (m) => `${String(new Date(m - 5 * H).getUTCHours()).padStart(2, "0")}:00`; // local EST hour, enough for the tests
const dry = () => ({ wet: false, precipIn: 0, snowIn: 0, codeType: "none", split: null });
const wet = (type, snowIn = 0) => ({ wet: true, precipIn: 0.05, snowIn, codeType: type, split: null });
const gone = () => ({ wet: false, precipIn: null, snowIn: null, codeType: null, split: null });
const model = (id, f) => ({ id, rows: ms.map((_, i) => f(i)) });
const nwsOf = ({ ptype = () => null, gust = () => 15, visMi = () => 10, snow = [], ice = [], covered = () => true } = {}) => ({
  covered: ms.map((_, i) => covered(i)), ptype: ms.map((_, i) => ptype(i)), wind_gusts_10m: ms.map((_, i) => gust(i)),
  visibility: ms.map((_, i) => (visMi(i) == null ? null : visMi(i) * 5280)), snow, ice });
const iv = (a, b, v) => ({ s: ms[a], e: ms[a] + (b - a) * H, v });

/* Case A: a Tri-State-style snow day: snow 04:00-13:00 local, heaviest 1.2"/h at 08:00, gusts 32 mph, visibility 0.5 mi */
const snowAt = (i) => (i >= 4 && i <= 12 ? (i === 8 ? 1.2 : 0.4) : 0);
const A1 = W.siteTimeline({ ms, s: 0, e: N, fmt, nowMs: T0 + 2.5 * H,
  models: ["hrrr", "gfs", "ecmwf"].map((id) => model(id, (i) => (snowAt(i) ? wet("snow", snowAt(i)) : dry()))),
  nws: nwsOf({ ptype: (i) => (i >= 5 && i <= 12 ? "snow" : null), gust: (i) => (i === 9 ? 32 : 18), visMi: (i) => (i >= 7 && i <= 9 ? 0.5 : 6), snow: [iv(0, 6, 1), iv(6, 12, 3.5), iv(12, 18, 0.2), iv(18, 24, 0)] }),
  obs: [{ ms: T0 + 1.5 * H, types: ["none"], certainty: "certain" }] });
test("snow case: onset, end and peak in local time, from the models first", () => {
  A.equal(fmt(A1.onset.ms), "04:00"); A.deepEqual(A1.onset.src, ["models"]);
  A.equal(fmt(A1.end.ms), "13:00");
  A.equal(fmt(A1.peak.ms), "08:00"); A.equal(A1.peak.in, 1.2); A.equal(A1.peak.src, "models");
});
test("snow case: no type changes, no ice; gust and low visibility windows from NWS", () => {
  A.deepEqual(A1.modelChanges, []); A.deepEqual(A1.nwsChanges, []); A.equal(A1.ice, null);
  A.equal(A1.gust.mph, 32); A.equal(fmt(A1.gust.ms), "09:00");
  A.equal(fmt(A1.lowVis.s), "07:00"); A.equal(fmt(A1.lowVis.e), "10:00"); A.ok(Math.abs(A1.lowVis.minMi - 0.5) < 1e-9);
});
test("snow case: top impact is heavy snow, with total, window, peak rate and source", () => {
  A.equal(A1.impact.kind, "heavy");
  A.equal(A1.impact.text, 'Heavy snow: about 4.4" 04:00 – 13:00, fastest near 1.2"/h around 08:00 (models).');
});
test("observations sit in their own hour, and past hours are marked", () => {
  A.deepEqual(A1.hours[1].obs.map((o) => o.types), [["none"]]); A.equal(A1.hours[2].obs.length, 0);
  A.equal(A1.hours[1].past, true); A.equal(A1.hours[3].past, false);
});
test("NWS 6-hour snow totals are spread evenly over their hours, labelled NWS", () => {
  A.ok(Math.abs(A1.hours[7].nws.snowIn - 3.5 / 6) < 1e-9);
});

/* Case B: snow, then sleet, then freezing rain (a snow-to-ice replay) */
const tyB = (i) => (i >= 3 && i <= 6 ? "snow" : i >= 7 && i <= 9 ? "sleet" : i >= 10 && i <= 15 ? "freezing" : null);
const B1 = W.siteTimeline({ ms, s: 0, e: N, fmt,
  models: ["hrrr", "nam"].map((id) => model(id, (i) => { const t = tyB(i); return !t ? dry() : t === "sleet" ? wet("freezing") : wet(t, t === "snow" ? 0.3 : 0); })),
  nws: nwsOf({ ptype: tyB, ice: [iv(6, 12, 0.06), iv(12, 18, 0.12)] }) });
test("snow-to-ice: model and NWS type changes keep their own sources (sleet is NWS-only)", () => {
  A.deepEqual(B1.modelChanges.map((x) => `${x.from}>${x.to} ${fmt(x.ms)}`), ["snow>freezing 07:00"]);
  A.deepEqual(B1.nwsChanges.map((x) => `${x.from}>${x.to} ${fmt(x.ms)}`), ["snow>sleet 07:00", "sleet>freezing 10:00"]);
});
test("snow-to-ice: freezing rain outranks snow, with the window and the NWS ice inside it", () => {
  /* the window is the hours a source names sleet or freezing rain (07:00-16:00); NWS ice spread over those hours:
     0.06"/6 h x 5 h + 0.12"/6 h x 4 h = 0.13" */
  A.equal(fmt(B1.ice.s), "07:00"); A.equal(fmt(B1.ice.e), "16:00"); A.ok(B1.ice.freezing);
  A.equal(B1.impact.kind, "ice");
  A.equal(B1.impact.text, 'Freezing rain 07:00 – 16:00 could glaze untreated roads, walks and lines (NWS ice about 0.13").');
});
test("NWS ice totals spread over hours without sleet or freezing wording never widen the window", () => {
  const X = W.siteTimeline({ ms, s: 0, e: N, fmt, models: [], nws: nwsOf({ ptype: (i) => (i === 9 ? "sleet" : null), ice: [iv(6, 12, 0.3)] }) });
  A.equal(fmt(X.ice.s), "09:00"); A.equal(fmt(X.ice.e), "10:00"); A.equal(X.ice.freezing, false); A.equal(X.impact.kind, "sleet");
});
test("a range formatter, when given, writes the spans", () => {
  const X = W.siteTimeline({ ms, s: 0, e: N, fmt, range: (a, b) => `${fmt(a)}~${fmt(b)}`, models: [], nws: nwsOf({ ptype: (i) => (i >= 6 && i <= 11 ? "snow" : null), snow: [iv(0, 6, 0), iv(6, 12, 2.4), iv(12, 18, 0), iv(18, 24, 0)] }) });
  A.equal(X.impact.text, 'Snow 06:00~12:00, about 2.4" (NWS).');
});

/* Case C: missing data */
const C1 = W.siteTimeline({ ms, s: 0, e: N, fmt, models: [model("hrrr", (i) => (i < 12 ? dry() : gone()))], nws: nwsOf({ covered: (i) => i < 18, visMi: () => null }) });
test("missing stays missing: no model rows past hour 12, no NWS past hour 18, no visibility at all", () => {
  A.equal(C1.hours[11].model.type, null); A.equal(C1.hours[12].model.type, undefined); A.equal(C1.hours[12].model.snowIn, null);
  A.equal(C1.hours[17].nws.type, null); A.equal(C1.hours[18].nws.type, undefined); A.equal(C1.hours[18].nws.gustMph, null);
  A.ok(C1.hours.every((h) => h.nws.visMi === null)); A.equal(C1.lowVis, null);
  A.equal(C1.snowTotal.hours, 12); A.equal(C1.snowTotal.of, 24);
  A.equal(C1.impact.kind, "none");
});
test("nothing at all: says so instead of 'no winter weather'", () => {
  const D = W.siteTimeline({ ms, s: 0, e: N, fmt, models: [], nws: null });
  A.equal(D.impact.kind, "nodata"); A.equal(D.onset, null);
});
test("regional (NWS only): snow from NWS intervals, labelled NWS", () => {
  const R = W.siteTimeline({ ms, s: 0, e: N, fmt, models: [], nws: nwsOf({ ptype: (i) => (i >= 6 && i <= 11 ? "snow" : null), snow: [iv(0, 6, 0), iv(6, 12, 2.4), iv(12, 18, 0), iv(18, 24, 0)] }) });
  A.equal(R.impact.kind, "snow"); A.equal(R.snowTotal.src, "NWS");
  A.equal(R.impact.text, 'Snow 06:00 – 12:00, about 2.4" (NWS).');
});
test("wind and visibility lead only when there is no snow or ice", () => {
  A.equal(W.siteTimeline({ ms, s: 0, e: N, fmt, models: [model("gfs", dry)], nws: nwsOf({ gust: (i) => (i === 14 ? 47 : 20) }) }).impact.text, "Gusts to 47 mph around 14:00 (NWS).");
  A.equal(W.siteTimeline({ ms, s: 0, e: N, fmt, models: [model("gfs", dry)], nws: nwsOf({ visMi: (i) => (i >= 2 && i <= 4 ? 0.1 : 8) }) }).impact.text, "Visibility down to under 1/4 mi 02:00 – 05:00 (NWS).");
});
test("model consensus needs half the models with data to be wet", () => {
  const X = W.siteTimeline({ ms, s: 0, e: N, fmt, models: [model("a", (i) => (i === 5 ? wet("snow", 0.1) : dry())), model("b", dry), model("c", dry)], nws: null });
  A.equal(X.hours[5].model.type, null); A.equal(X.hours[5].model.wet, 1); A.equal(X.hours[5].model.n, 3);
});
test("earlier hours stay in the rows but leave the summary: a past snow hour sets no onset", () => {
  const P = W.siteTimeline({ ms, s: 0, e: N, fmt, nowMs: T0 + 6 * H, models: [model("gfs", (i) => (i === 2 ? wet("snow", 0.6) : i === 10 ? wet("snow", 0.2) : dry()))], nws: nwsOf() });
  A.equal(P.hours.length, 24); A.equal(P.upcoming, 18); A.equal(P.hours[2].model.snowIn, 0.6);
  A.equal(fmt(P.onset.ms), "10:00"); A.equal(P.peak.in, 0.2); A.ok(Math.abs(P.snowTotal.in - 0.2) < 1e-9); A.equal(P.snowTotal.of, 18);
});
test("an NWS-only heavy snow line quotes the total, never a rate or time made by spreading a 6-hour total", () => {
  const X = W.siteTimeline({ ms, s: 0, e: N, fmt, models: [], nws: nwsOf({ ptype: (i) => (i >= 6 && i <= 11 ? "snow" : null), snow: [iv(0, 6, 0), iv(6, 12, 5), iv(12, 18, 0), iv(18, 24, 0)] }) });
  A.equal(X.impact.kind, "heavy"); A.equal(X.peak.src, "NWS");
  A.equal(X.impact.text, 'Heavy snow: about 5.0" 06:00 – 12:00 (NWS).');
});
/* ---- A2 model agreement (replay preview) ---- */
const sys = (id, f, n2 = N) => ({ id, rows: Array.from({ length: n2 }, (_, i) => f(i)) });
const sn = (v, t = 30, ty = "snow") => ({ sn: v, t, ty });
test("A2: both systems with 3 h of 0.2 in or more, flagged hours within 3 h, give BOTH and its window", () => {
  const r = W.agreeA2({ ms, systems: [sys("hrrr", (i) => sn(i >= 6 && i <= 8 ? 0.1 : 0)), sys("rrfs", (i) => sn(i >= 8 && i <= 10 ? 0.08 : 0))] });
  A.equal(r.status, "both"); A.equal(fmt(r.both.s), "07:00"); A.equal(fmt(r.both.e), "11:00"); A.equal(r.either.length, 2);
});
test("A2: one system alone is EITHER, never BOTH, and never an all-clear", () => {
  const r = W.agreeA2({ ms, systems: [sys("hrrr", (i) => sn(i >= 6 && i <= 8 ? 0.1 : 0)), sys("rrfs", () => sn(0))] });
  A.equal(r.status, "either"); A.equal(r.both, null); A.deepEqual(r.either.map((x) => x.id), ["hrrr"]);
});
test("A2: snow above 33 F without a snow type does not count; 0.19 in over 3 h does not flag", () => {
  A.equal(W.agreeA2({ ms, systems: [sys("hrrr", (i) => sn(i < 3 ? 0.2 : 0, 35, "rain")), sys("rrfs", () => sn(0))] }).status, "none");
  A.equal(W.agreeA2({ ms, systems: [sys("hrrr", (i) => sn(i < 3 ? 0.19 / 3 : 0)), sys("rrfs", (i) => sn(i < 3 ? 0.1 : 0))] }).status, "either");
});
test("A2: flags far apart (more than 3 h) are not agreement", () => {
  const r = W.agreeA2({ ms, systems: [sys("hrrr", (i) => sn(i >= 2 && i <= 4 ? 0.1 : 0)), sys("rrfs", (i) => sn(i >= 12 && i <= 14 ? 0.1 : 0))] });
  A.equal(r.status, "either"); A.equal(r.both, null);
});
test("A2: missing hours are reported apart; BOTH is judged only where both have data; no data at all is unavailable", () => {
  const r = W.agreeA2({ ms, systems: [sys("hrrr", (i) => (i >= 12 ? null : sn(0))), sys("rrfs", (i) => sn(i >= 14 && i <= 16 ? 0.1 : 0))] });
  A.equal(r.status, "either"); A.equal(r.missing.length, 1); A.equal(r.missing[0].id, "hrrr"); A.equal(fmt(r.missing[0].s), "12:00"); A.equal(r.missing[0].all, false);
  const u = W.agreeA2({ ms, systems: [sys("hrrr", () => null), sys("rrfs", (i) => sn(i < 3 ? 0.1 : 0))] });
  A.equal(u.status, "unavailable"); A.equal(u.missing[0].all, true); A.deepEqual(u.either.map((x) => x.id), ["rrfs"]);
});
test("A2: hours before now are left out", () => {
  const r = W.agreeA2({ ms, nowMs: T0 + 10 * H, systems: [sys("hrrr", (i) => sn(i < 3 ? 0.1 : 0)), sys("rrfs", (i) => sn(i < 3 ? 0.1 : 0))] });
  A.equal(r.status, "none"); A.equal(r.hours, 14);
});
test("A2: an hour with no temperature counts only with the model's own snow type", () => {
  A.equal(W.agreeA2({ ms, systems: [sys("hrrr", (i) => (i < 3 ? { sn: 0.1, t: null, ty: "rain" } : sn(0))), sys("rrfs", (i) => sn(i < 3 ? 0.1 : 0))] }).status, "either");
  A.equal(W.agreeA2({ ms, systems: [sys("hrrr", (i) => (i < 3 ? { sn: 0.1, t: null, ty: "snow" } : sn(0))), sys("rrfs", (i) => sn(i < 3 ? 0.1 : 0))] }).status, "both");
});
console.log(`${n} winter timeline tests passed`);
