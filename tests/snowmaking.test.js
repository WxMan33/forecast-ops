// Snowmaking Outlook core (forecast-ops #223): wet bulb against reference values, hourly status, contiguous runs and the
// six frozen cases in assets/snowmaking-cases.js. Run with: node tests/snowmaking.test.js
const A = require("node:assert/strict");
const C = require("../assets/snowmaking-core.js"), K = require("../assets/snowmaking-cases.js");
let n = 0; const test = (s, f) => { f(); console.log("PASS " + s); n++; };
const near = (a, b, tol, msg) => A.ok(Math.abs(a - b) <= tol, `${msg}: ${a.toFixed(2)} vs ${b} (±${tol})`);
const P = C.DEMO_PROFILE, win = (id, p = P) => C.nextWindow(C.classify(K.CASES[id].hours, p), p, { now: K.NOW });
const local = (t) => new Date(t).toLocaleString("en-US", { timeZone: K.TZ, weekday: "short", hour: "numeric" });

test("wet bulb: saturated air equals the air temperature", () => { for (const t of [-10, 0, 5, 20]) near(C.wetBulbC(t, 100, 1013.25), t, 0.01, `${t} °C`); });
test("wet bulb: 20 °C, 50 % at sea level ≈ 13.8 °C (psychrometric chart)", () => near(C.wetBulbC(20, 50, 1013.25), 13.8, 0.2, "20/50"));
test("wet bulb: within 0.75 °C of Stull (2011) for −5…12 °C, RH 40–99 %", () => {
  for (let t = -5; t <= 12; t += 0.5) for (let rh = 40; rh <= 99; rh++) near(C.wetBulbC(t, rh, 1013.25), C.stullC(t, rh), 0.75, `${t}/${rh}`); });
test("wet bulb: lower pressure gives a lower wet bulb (more evaporative cooling)", () => A.ok(C.wetBulbC(2, 60, 850) < C.wetBulbC(2, 60, 1013)));
test("wet bulb: missing or impossible input gives no value", () => {
  for (const a of [[30, null, 1000], [null, 60, 1000], [30, 60, null], [30, 0, 1000], [30, 60, 200]]) A.equal(C.wetBulbF(...a), null, JSON.stringify(a)); });
test("profile: values are clamped and stop is never colder than start", () => {
  const p = C.cleanProfile({ startWbF: 30, stopWbF: 25, requiredHours: 99, maxWindMph: "x" });
  A.equal(p.stopWbF, 30); A.equal(p.requiredHours, 24); A.equal(p.maxWindMph, 20); A.equal(p.name, "Demo profile"); });
test("hour status: favorable, marginal (wb, wind, rain), too warm, unavailable", () => {
  const h = (o) => C.classifyHour({ t: 0, tempF: 22, rh: 65, pressureHpa: 985, windMph: 5, gustMph: 10, code: 3, ...o }, P);
  A.equal(h({}).status, "favorable");
  A.deepEqual(h({ tempF: 30, rh: 85 }).reasons, ["wb"]);
  A.deepEqual(h({ gustMph: 40 }).reasons, ["wind"]);
  A.deepEqual(h({ rainIn: 0.05, code: 61 }).reasons, ["rain"]);
  A.equal(h({ tempF: 36 }).status, "tooWarm");
  A.equal(h({ rh: null }).status, "unavailable");
  A.deepEqual(h({ windMph: null }).reasons, ["windData"]); });
test("case sustained: one run Thu 7 PM – Fri 8 AM, 13 h, ends when it warms", () => {
  const w = win("sustained"); A.ok(w.found); A.equal(w.hours, 13); A.equal(local(w.start), "Thu 7 PM"); A.equal(local(w.end), "Fri 8 AM"); A.equal(w.limitedBy, "warm"); });
test("case humid: no run; limited by wet bulb between the limits", () => { const w = win("humid"); A.equal(w.found, false); A.equal(w.limitedBy, "wb"); });
test("case warmgap: the 9–11 PM warm gap breaks the run; next run starts 11 PM", () => {
  const w = win("warmgap"); A.equal(local(w.start), "Thu 11 PM"); A.equal(w.hours, 9);
  const rs = C.runs(C.classify(K.CASES.warmgap.hours, P)); A.equal(local(rs[0].end), "Thu 9 PM"); A.equal(rs[0].hours, 2); });
test("case windrain: gusts end the run at 1 AM; rain after the run is a separate cue", () => {
  const w = win("windrain"); A.equal(w.hours, 6); A.equal(w.limitedBy, "wind"); A.equal(local(w.after.rainAt), "Fri 1 PM"); A.equal(w.after.rainKind, "rain"); });
test("case missing: a missing-humidity hour ends the run; absent hours are never bridged", () => {
  const w = win("missing"); A.equal(w.hours, 4); A.equal(w.limitedBy, "data"); A.equal(local(w.end), "Thu 11 PM");
  const rs = C.runs(C.classify(K.CASES.missing.hours, P)); const r = rs.find((x) => local(x.start) === "Fri 12 AM");
  A.ok(r && local(r.end) === "Fri 2 AM" && r.endReason === "data", "run before the 3-hour hole ends at the hole"); });
test("case midnight: run 10 PM – 5 AM crosses midnight as one run", () => {
  const w = win("midnight"); A.equal(local(w.start), "Thu 10 PM"); A.equal(local(w.end), "Fri 5 AM"); A.equal(w.hours, 7); });
test("required hours: the same night fails a 14 h requirement and says why", () => {
  const p = C.cleanProfile({ requiredHours: 14 }), w = win("sustained", p); A.equal(w.found, false); A.equal(w.limitedBy, "short"); A.equal(w.longest.hours, 13); });
test("nights: seven nights from tonight, 6 PM – 9 AM; nights 4–7 marked outlook; model split flagged", () => {
  const ns = C.nights(C.classify(K.CASES.sustained.hours, P), P, { tz: K.TZ, now: K.NOW, models: K.CASES.sustained.models });
  A.equal(ns.length, 7); A.equal(ns[0].date, "2026-12-24"); A.deepEqual(ns.map((x) => x.outlook), [false, false, false, true, true, true, true]);
  A.equal(ns[0].status, "favorable"); A.equal(ns[0].longest, 13); A.ok(ns[4].disagree, "night 5 models differ"); A.ok(!ns[0].models, "no model spread before night 4"); });
test("nights: a night with too few readable hours is unavailable", () => {
  const hs = C.classify(K.CASES.sustained.hours.map((h, i) => (i >= 4 && i < 18 ? { ...h, rh: null } : h)), P);
  A.equal(C.nights(hs, P, { tz: K.TZ, now: K.NOW })[0].status, "unavailable"); });
test("region: grid covers the box at the step, south-west first", () => {
  const g = C.grid({ south: 37, north: 46, west: -88, east: -80, step: 1 }); A.equal(g.length, 10 * 9); A.deepEqual(g[0], { lat: 37, lon: -88 }); A.deepEqual(g.at(-1), { lat: 46, lon: -80 }); });
test("region: tonight per point from a multi-point answer; an empty answer is unavailable", () => {
  const toAns = (hs) => ({ hourly: { time: hs.map((h) => h.t / 1000), temperature_2m: hs.map((h) => h.tempF), relative_humidity_2m: hs.map((h) => h.rh),
    surface_pressure: hs.map((h) => h.pressureHpa), wind_speed_10m: hs.map((h) => h.windMph), wind_gusts_10m: hs.map((h) => h.gustMph), weather_code: hs.map((h) => h.code) } });
  const pts = [{ lat: 39, lon: -85 }, { lat: 40, lon: -83 }, { lat: 41, lon: -84 }];
  const r = C.regionTonight(pts, [toAns(K.CASES.sustained.hours), toAns(K.CASES.humid.hours), {}], P, { tz: K.TZ, now: K.NOW });
  A.deepEqual(r.map((x) => x.status), ["favorable", "marginal", "unavailable"]); A.equal(r[0].longest, 13); A.equal(r[1].lat, 40); });
test("blend path: split case — each model has 8 h, the blend shows a 14 h run no model has", () => {
  const cw = C.compareWindows(C.fromBlend(K.blendInput("split")), P, { now: K.NOW });
  A.equal(cw.blend.hours, 14); A.equal(local(cw.blend.start), "Thu 7 PM"); A.equal(local(cw.blend.end), "Fri 9 AM");
  A.deepEqual(Object.values(cw.per).map((w) => `${w.name} ${local(w.start)}-${local(w.end)} ${w.hours}`), ["HRRR Thu 7 PM-Fri 3 AM 8", "GFS Thu 7 PM-Fri 3 AM 8", "ECMWF IFS Fri 1 AM-Fri 9 AM 8"]);
  A.equal(cw.agree, false); A.ok(cw.hidden); A.equal(cw.startH, 6); A.equal(cw.endH, 6); A.deepEqual(cw.spread.hours, { min: 8, max: 8 }); });
test("blend path: sustained case — models agree within 1 h", () => { const cw = C.compareWindows(C.fromBlend(K.blendInput("sustained")), P, { now: K.NOW }); A.ok(cw.agree); A.ok(!cw.hidden); A.equal(cw.blend.hours, 13); });
test("blend path: 0 qualifying hours is not missing data", () => {
  const fb = C.fromBlend(K.blendInput("humid")); fb.sources.none = { name: "Empty", hours: [] };
  const cw = C.compareWindows(fb, P, { now: K.NOW }); A.equal(cw.per.gfs.found, false); A.ok(!cw.per.gfs.missing); A.ok(cw.per.none.missing); A.equal(cw.none, 3); A.equal(cw.missing, 1); });
test("blend path: a source without wind borrows the blended wind (flagged); HRRR stops after 48 h", () => {
  const fb = C.fromBlend(K.blendInput("sustained")); A.ok(["windMph", "gustMph"].every((k) => fb.sources.ecmwf.hours[0].borrowed.includes(k))); A.ok(!fb.sources.gfs.hours[0].borrowed.includes("windMph")); A.equal(fb.sources.ecmwf.hours[0].windMph, 8);
  A.equal(fb.sources.hrrr.hours.length, 48); A.equal(fb.sources.gfs.hours.length, 168); A.ok(fb.trace.segments[1].renormalized); });
test("blend path: missing hours stay missing in the blend", () => { const fb = C.fromBlend(K.blendInput("missing")); A.ok(fb.blend.some((h) => h.wbF === null)); A.equal(fb.blend.length, K.CASES.missing.hours.length); });
console.log(`ok - ${n} snowmaking checks`);
