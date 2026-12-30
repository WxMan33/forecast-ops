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
test("blend path: a counted-once source keeps its own run, marked same as HRRR (heads-up#76 8070348525)", () => {
  const inp = K.blendInput("sustained"), ids = Object.keys(inp.hours[0].sources), dup = ids.find((id) => id !== "hrrr" && /gfs/.test(id)) || ids[1], of = ids.find((id) => id !== dup);
  inp.hours.slice(0, 6).forEach((h) => { if (h.sources[dup]) Object.assign(h.sources[dup], { countedOnce: true, sameAs: of }); });
  const fb = C.fromBlend(inp), cw = C.compareWindows(fb, P, { now: K.NOW });
  A.ok(fb.sources[dup].hours[0].countedOnce && fb.sources[dup].hours[0].sameAs === of, "the marker reaches the per-source hours");
  A.ok(!fb.sources[dup].hours[0].borrowed.includes("countedOnce"));
  A.equal(cw.per[dup].sameAs, of); A.ok(!cw.per[dup].missing, "not missing"); A.equal(cw.per[of].sameAs, null);
  A.deepEqual({ ...cw, per: undefined }, { ...C.compareWindows(C.fromBlend(K.blendInput("sustained")), P, { now: K.NOW }), per: undefined }, "windows and agreement unchanged by the marker"); });
test("blend path: 0 qualifying hours is not missing data", () => {
  const fb = C.fromBlend(K.blendInput("humid")); fb.sources.none = { name: "Empty", hours: [] };
  const cw = C.compareWindows(fb, P, { now: K.NOW }); A.equal(cw.per.gfs.found, false); A.ok(!cw.per.gfs.missing); A.ok(cw.per.none.missing); A.equal(cw.none, 3); A.equal(cw.missing, 1); });
test("blend path: a source without wind borrows the blended wind (flagged); HRRR stops after 48 h", () => {
  const fb = C.fromBlend(K.blendInput("sustained")); A.ok(["windMph", "gustMph"].every((k) => fb.sources.ecmwf.hours[0].borrowed.includes(k))); A.ok(!fb.sources.gfs.hours[0].borrowed.includes("windMph")); A.equal(fb.sources.ecmwf.hours[0].windMph, 8);
  A.equal(fb.sources.hrrr.hours.length, 48); A.equal(fb.sources.gfs.hours.length, 168); A.ok(fb.trace.segments[1].renormalized); });
test("blend path: missing hours stay missing in the blend", () => { const fb = C.fromBlend(K.blendInput("missing")); A.ok(fb.blend.some((h) => h.wbF === null)); A.equal(fb.blend.length, K.CASES.missing.hours.length); });
test("usable time: acceptance fixture — 5 cold hours leave 2 usable after setup and the 5 AM clear-by; next usable window shown", () => {
  const u = C.nextUsable(C.classify(K.CASES.clearby.hours, P), P, { now: K.NOW, tz: K.TZ });
  A.equal(u.skipped.net.grossHours, 5); A.equal(u.skipped.net.hours, 2); A.equal(u.skipped.net.state, "shortened");
  A.equal(local(u.skipped.net.start), "Fri 2 AM"); A.equal(new Date(u.skipped.net.start).getUTCMinutes(), 30); A.equal(local(u.skipped.net.clearAt), "Fri 5 AM");
  A.deepEqual(u.skipped.net.cut, ["setup", "clearBy", "teardown"]); A.equal(u.usable.net.hours, 8); A.equal(local(u.usable.run.start), "Fri 7 PM"); });
test("usable time: a window already under way counts from now", () => {
  const cl = C.classify(K.CASES.sustained.hours, P), now = K.NOW + 6 * 3600e3; // Thu 9 PM, run began 7 PM
  const u = C.nextUsable(cl, P, { now, tz: K.TZ }); A.ok(u.usable.net.underway); A.equal(u.usable.net.start, now + 90 * 60e3); A.ok(u.usable.net.cut.includes("underway")); });
test("usable time: setup longer than the window leaves none (not missing, not shortened)", () => {
  const p = C.cleanProfile({ setupMin: 600, minNetH: 0.5 }), n = C.netWindow({ start: K.NOW, end: K.NOW + 5 * 3600e3, hours: 5 }, p, { now: K.NOW, tz: K.TZ });
  A.equal(n.state, "none"); A.equal(n.hours, 0); A.equal(n.start, null); });
test("usable time: no clear-by — runs to the weather end minus teardown", () => {
  const p = C.cleanProfile({ clearBy: "" }), u = C.nextUsable(C.classify(K.CASES.sustained.hours, p), p, { now: K.NOW, tz: K.TZ });
  A.equal(u.usable.net.hours, 11); A.equal(u.usable.net.clearAt, null); A.equal(p.clearBy, ""); });
test("usable time: clear-by across the spring DST change (2 AM skipped) lands on local 5 AM EDT", () => {
  const start = Date.parse("2027-03-14T00:00:00Z"); // 7 PM EST Sat Mar 13; clocks jump 2 AM -> 3 AM
  const t = C.nextLocal(start, "05:00", K.TZ); A.equal(new Date(t).toISOString(), "2027-03-14T09:00:00.000Z");
  const n = C.netWindow({ start, end: start + 14 * 3600e3, hours: 14 }, P, { now: start, tz: K.TZ }); A.equal(n.hours, 7); }); // 9 real hours to 5 AM EDT, minus 1.5 h setup and 0.5 h teardown
test("usable time: fall DST change (1 AM twice) still counts real hours", () => {
  const start = Date.parse("2027-11-06T23:00:00Z"); // 7 PM EDT Sat Nov 6
  const n = C.netWindow({ start, end: start + 14 * 3600e3, hours: 14 }, P, { now: start, tz: K.TZ }); A.equal(new Date(n.clearAt).toISOString(), "2027-11-07T10:00:00.000Z"); A.equal(n.hours, 9); }); // 11 real hours to 5 AM EST (1 AM happens twice)
test("profile: setup, teardown, clear-by and minimum are clamped; a bad clear-by falls back", () => {
  const p = C.cleanProfile({ setupMin: -5, teardownMin: 9999, clearBy: "25:99", minNetH: 0 }); A.equal(p.setupMin, 0); A.equal(p.teardownMin, 600); A.equal(p.clearBy, "05:00"); A.equal(p.minNetH, 0.5); });
const plan = (id, mod) => { const hs = C.fromBlend(K.blendInput(id)).blend.map((h, i) => (mod ? mod(h, i) : h)), cl = C.classify(hs, P), u = C.nextUsable(cl, P, { now: K.NOW, tz: K.TZ });
  return C.surfacePlan(cl, P, { now: K.NOW, tz: K.TZ, usable: u.usable }); };
test("surface: late run, morning rain, cooling before opening (Brad's acceptance case)", () => {
  const sp = plan("rainmorning"); A.equal(local(sp.after.gunsOff), "Fri 1 AM"); A.equal(sp.after.groom, null); A.equal(sp.after.why, "rain");
  A.equal(local(sp.rain.start), "Fri 3 AM"); A.equal(local(sp.rain.end), "Fri 6 AM"); A.equal(local(sp.rain.heaviest), "Fri 4 AM"); A.equal(sp.rain.totalIn, 0.32);
  A.equal(sp.rain.hoursAboveFreezing, 5); A.equal(local(sp.rain.inspectFrom), "Fri 7 AM"); A.equal(local(sp.rain.topUp.start), "Fri 8 PM"); });
test("surface: a pleasant dry night offers a groom window from guns off + curing to opening", () => {
  const sp = plan("sustained"); A.equal(sp.rain, null); A.equal(sp.dryUnknown, false); A.equal(local(sp.after.groom.start), "Fri 6 AM"); A.equal(local(sp.after.groom.end), "Fri 9 AM"); A.equal(sp.after.groom.hours, 2.5); });
test("surface: missing forecast hours never give a positive cue", () => {
  const sp = plan("sustained", (h) => { const lh = +new Date(h.t).toLocaleString("en-US", { timeZone: K.TZ, hour: "2-digit", hourCycle: "h23" }); return h.t > K.NOW + 12 * 3600e3 && lh === 7 ? { ...h, wbF: null, tempF: null } : h; });
  A.equal(sp.after.groom, null); A.equal(sp.after.why, "data"); A.equal(sp.dryUnknown, true);
  const sp2 = plan("rainmorning", (h) => { const lh = +new Date(h.t).toLocaleString("en-US", { timeZone: K.TZ, hour: "2-digit", hourCycle: "h23" }); return h.t < K.NOW + 24 * 3600e3 && lh >= 6 && lh < 9 ? { ...h, wbF: null, tempF: null } : h; });
  A.equal(sp2.rain.inspectFrom, null); A.equal(sp2.rain.inspectWhy, "data"); });
test("surface: rain during a candidate groom window is flagged as a conflict", () => {
  const sp = plan("sustained", (h) => { const lh = +new Date(h.t).toLocaleString("en-US", { timeZone: K.TZ, hour: "2-digit", hourCycle: "h23" }); return h.t > K.NOW + 12 * 3600e3 && h.t < K.NOW + 24 * 3600e3 && lh === 8 ? { ...h, precipIn: 0.05, rainIn: 0.05, code: 61 } : h; });
  A.equal(sp.after.groom, null); A.equal(sp.after.why, "rain"); A.equal(local(sp.rain.start), "Fri 8 AM"); });
test("Blend precipitation without type: unresolved, never rain by temperature and never dry", () => {
  const h = { t: K.NOW, tempF: 36, rh: 95, pressureHpa: 990, windMph: 5, gustMph: 8, precipIn: 0.1, rainIn: null, snowIn: 0, code: null };
  A.equal(C.classifyHour(h, P).precip, "unresolved"); A.ok(C.isWet({ precip: "unresolved" }));
  A.equal(C.classifyHour({ ...h, snowIn: 0.3 }, P).precip, "snow");
  const sp = plan("rainmorning", (x) => ({ ...x, rainIn: null, code: null }));
  A.equal(sp.rain.typed, false); A.equal(sp.after.groom, null); });
test("split run is tentative: longer than every model's own run; one model with data is limited guidance", () => {
  const cw = C.compareWindows(C.fromBlend(K.blendInput("split")), P, { now: K.NOW }); A.ok(cw.tentative); A.ok(cw.blend.hours > cw.maxModelH);
  A.ok(!C.compareWindows(C.fromBlend(K.blendInput("sustained")), P, { now: K.NOW }).tentative);
  const fb = C.fromBlend(K.blendInput("sustained")); fb.sources = { gfs: fb.sources.gfs }; A.ok(C.compareWindows(fb, P, { now: K.NOW }).limited); });
const zones = (id, z, opt, mod) => { const hs = C.fromBlend(K.blendInput(id)).blend.map((h, i) => (mod ? mod(h, i) : h)), cl = C.classify(hs, P), u = C.nextUsable(cl, P, { now: K.NOW, tz: K.TZ });
  return C.zonePlan(cl, P, u.usable, z || null, opt || {}); };
test("zones: a wind shift takes one zone out while its neighbour stays ready (Brad's surprise case)", () => {
  const z = zones("windshift"), by = Object.fromEntries(z.rows.map((r) => [r.zone.id, r]));
  A.deepEqual(z.rows.map((r) => r.zone.id), ["a", "b", "c"]); A.equal(by.a.state, "ready"); A.equal(by.a.hours, 8);
  A.equal(by.b.state, "out"); A.equal(by.b.reason, "wind from SE leaves 2.5 h (needs 3 h)"); A.equal(by.c.state, "ready"); A.equal(by.c.after, "Zone A"); A.ok(z.sameGrid); });
test("zones: limited when enough hours remain; a dependent zone waits when its first zone is out", () => {
  const lim = zones("windshift", [{ id: "x", name: "X", blockFrom: "SE" }], {}, (h) => ({ ...h, dirDeg: h.dirDeg === 135 && new Date(h.t).getUTCHours() >= 8 ? 135 : h.dirDeg === 135 ? 270 : h.dirDeg }));
  A.equal(lim.rows[0].state, "limited"); A.match(lim.rows[0].reason, /^wind from SE blocks \d h$/);
  const w = zones("windshift", [{ id: "b", name: "B", blockFrom: "SE", priority: 1 }, { id: "c", name: "C", after: "b", priority: 2 }]);
  A.equal(w.rows[1].state, "waiting"); A.equal(w.rows[1].reason, "waits on B (out)"); });
test("zones: missing wind direction never clears a zone with a wind rule; no window gives none", () => {
  const z = zones("sustained", null, {}, (h) => ({ ...h, dirDeg: null })), by = Object.fromEntries(z.rows.map((r) => [r.zone.id, r]));
  A.equal(by.b.state, "unknown"); A.equal(by.a.state, "ready");
  A.ok(zones("humid").rows.every((r) => r.state === "none")); });
test("zones: a supervisor override reorders, keeps its note; zones are cleaned and capped", () => {
  const z = zones("sustained", null, { override: { order: ["c", "a", "b"], note: "Tubing first for the event", at: "x" } });
  A.deepEqual(z.rows.map((r) => r.zone.id), ["c", "a", "b"]); A.equal(z.override.note, "Tubing first for the event");
  const cz = C.cleanZones([{ name: "<b>x</b>".repeat(20), priority: "abc", blockFrom: "XX" }]); A.equal(cz[0].name.length, 40); A.equal(cz[0].priority, 1); A.equal(cz[0].blockFrom, "");
  A.ok(C.inSector(315, "NW") && !C.inSector(270, "NW") && C.inSector(359, "N") && C.inSector(10, "N")); });
test("zones: calm hours clear a wind rule; variable direction stays Check (BlendPath dirCalm / dirVariable)", () => {
  const calm = zones("windshift", null, {}, (h) => (h.dirDeg === 135 ? { ...h, dirDeg: null, dirCalm: true } : h)), by = Object.fromEntries(calm.rows.map((r) => [r.zone.id, r]));
  A.equal(by.b.state, "ready");
  const vr = zones("windshift", null, {}, (h) => (h.dirDeg === 135 ? { ...h, dirDeg: null, dirVariable: true } : h));
  A.equal(vr.rows.find((r) => r.zone.id === "b").state, "unknown");
  const dis = zones("windshift", null, {}, (h) => (h.dirDeg === 270 ? { ...h, dirAgree: false } : h)).rows.find((r) => r.zone.id === "b");
  A.equal(dis.state, "unknown"); A.match(dis.reason, /^models disagree on wind direction; check the SE drift rule$/); });
test("zones: lance zones use the lance wet-bulb limits (a marginal night runs fan guns only); bands and elevation are kept", () => {
  const marg = (h) => (Number.isFinite(h.wbF) && h.wbF < 27 ? { ...h, wbF: 26, tempF: null } : h);
  const hs = C.fromBlend(K.blendInput("sustained")).blend.map(marg), cl = C.classify(hs, P), u = C.nextUsable(cl, P, { now: K.NOW, tz: K.TZ });
  const z = C.zonePlan(cl, P, u.usable, null, { now: K.NOW, tz: K.TZ }), by = Object.fromEntries(z.rows.map((r) => [r.zone.id, r]));
  A.ok(u.usable); A.equal(by.a.state, "ready"); A.equal(by.c.zone.gun, "lance"); A.equal(by.c.state, "none"); A.equal(by.c.reason, "no usable lance window (start ≤ 25°F)");
  const cz = C.cleanZones([{ name: "Summit bowl", gun: "lance", band: "summit", elevFt: "9800" }, { gun: "laser", band: "moon", elevFt: "high" }]);
  A.equal(cz[0].elevFt, 9800); A.equal(cz[0].band, "summit"); A.equal(cz[1].gun, "fan"); A.equal(cz[1].band, ""); A.equal(cz[1].elevFt, null);
  const pr = C.cleanProfile({ lanceStartWbF: 26, lanceStopWbF: 20 }); A.equal(pr.lanceStopWbF, 26); });
test("hour convention: live Open-Meteo amounts (hour ending at t) move back one hour; other fields stay; frozen cases untouched", () => {
  const base = K.CASES.sustained.hours, k = 10, t0 = base[k].t;
  const ending = base.map((h, i) => (i === k ? { ...h, precipIn: 0.05, rainIn: 0.05, snowIn: 0 } : { ...h, precipIn: 0, rainIn: 0, snowIn: 0 }));
  const hs = C.hourStarting(ending), at = (t) => hs.find((h) => h.t === t);
  A.equal(at(t0 - C.H).rainIn, 0.05); A.equal(at(t0 - C.H).precipIn, 0.05); A.equal(at(t0).rainIn, 0);
  A.equal(at(t0).tempF, base[k].tempF);
  const codes = [3, 61, 63, 2, 45, 0].map((code, i) => ({ t: t0 + i * C.H, code, precipIn: 0 })), cs = C.hourStarting(codes).map((h) => h.code);
  A.deepEqual(cs, [61, 63, 2, 2, 45, 0]); A.equal(C.hourStarting([{ t: t0, code: 61 }])[0].code, null);
  A.equal(hs.at(-1).precipIn, null); A.equal(hs.at(-1).rainIn, null); // rain codes (hour ending) move back an hour; cloud and fog codes stay
  const wet = (list) => C.classify(list, P).filter((h) => h.reasons.includes("rain")).map((h) => h.t);
  A.deepEqual(wet(ending), [t0]); A.deepEqual(wet(hs), [t0 - C.H]);
  const gap = ending.filter((h, i) => i !== k + 1), g = C.hourStarting(gap).find((h) => h.t === t0);
  A.equal(g.precipIn, null); A.equal(g.rainIn, null);
  const bi = K.blendInput("rainmorning"), sh = C.hourStartingBlend(bi), id = Object.keys(bi.hours[0].sources)[0];
  A.equal(sh.hours[3].blend.precipIn, bi.hours[4].blend.precipIn); A.equal(sh.hours[3].blend.snowIn, bi.hours[4].blend.snowIn); A.equal(sh.hours[3].blend.wbF, bi.hours[3].blend.wbF);
  A.equal(sh.hours[3].sources[id].precipIn ?? null, bi.hours[4].sources[id].precipIn ?? null); A.equal(sh.hours.at(-1).blend.precipIn, null); A.equal(sh.trace, bi.trace);
  const toAns = (list) => ({ hourly: { time: list.map((h) => h.t / 1000), temperature_2m: list.map((h) => h.tempF), relative_humidity_2m: list.map((h) => h.rh),
    surface_pressure: list.map((h) => h.pressureHpa), wind_speed_10m: list.map((h) => h.windMph), wind_gusts_10m: list.map((h) => h.gustMph), precipitation: list.map((h) => h.precipIn), rain: list.map((h) => h.rainIn), snowfall: list.map((h) => h.snowIn), weather_code: list.map((h) => h.code) } });
  const pt = [{ lat: 39, lon: -85 }], plain = C.regionTonight(pt, [toAns(ending)], P, { tz: K.TZ, now: K.NOW }), live = C.regionTonight(pt, [toAns(ending)], P, { tz: K.TZ, now: K.NOW, hourEnding: true });
  A.deepEqual(plain, C.regionTonight(pt, [toAns(ending)], P, { tz: K.TZ, now: K.NOW, hourEnding: false })); A.deepEqual(live, C.regionTonight(pt, [toAns(hs)], P, { tz: K.TZ, now: K.NOW }));
  A.equal(C.fromBlend(K.blendInput("rainmorning")).blend[3].precipIn, bi.hours[3].blend.precipIn); });
test("wet bulb display: a value that would round onto a limit from the other side keeps one decimal", () => {
  // the run board showed "Too warm · min 29°F" beside "Marginal · min 29°F": 29.4 is above the 29°F stop limit, 28.8 is not
  A.deepEqual([29.4, 28.8, 29, 29.04, 28.96, 27.3, 26.6, 27, 30.2, 25.4, 31.6, NaN].map((v) => C.wbText(v, P)),
    ["29.4", "28.8", "29", "29.1", "28.9", "27.3", "26.6", "27", "30", "25", "32", "–"]);
  const nightNote = (minWbF) => C.wbText(minWbF, P);
  A.notEqual(nightNote(29.4), nightNote(28.8), "too warm and marginal nights never show the same minimum"); });

/* ---------- native NOAA points (fo-point/1) ---------- */
const pay = (fields, times = ["2026-12-27T00:00:00Z", "2026-12-27T01:00:00Z", "2026-12-27T02:00:00Z"]) => ({ schema: "fo-point/1", times, fields });
test("fo-point/1 → hours: SI to °F, mph and inches; humidity from temperature and dew point; missing stays null", () => {
  const h = C.hoursFromPoint(pay({ temperature_2m: { units: "degC", values: [0, -5, null] }, dew_point_2m: { units: "degC", values: [-2, -5, -8] },
    surface_pressure: { units: "hPa", values: [985, 984, 983] }, wind_speed_10m: { units: "m/s", values: [4.4704, 0, null] }, wind_gusts_10m: { units: "m/s", values: [8.9408, 1, 2] },
    precipitation: { units: "mm", values: [null, 2.54, 0] } }));
  A.deepEqual(h.map((x) => x.t), [Date.parse("2026-12-27T00:00:00Z"), Date.parse("2026-12-27T01:00:00Z"), Date.parse("2026-12-27T02:00:00Z")]);
  near(h[0].tempF, 32, 1e-9, "0 °C"); near(h[0].windMph, 10, 1e-4, "4.4704 m/s"); near(h[0].gustMph, 20, 1e-4, "gust"); near(h[1].precipIn, 0.1, 1e-9, "2.54 mm");
  near(h[0].rh, 86.4, 0.1, "RH 0/−2 °C"); near(h[1].rh, 100, 1e-9, "saturated");
  A.equal(h[2].tempF, null); A.equal(h[2].rh, null); A.equal(h[2].windMph, null); A.equal(h[0].precipIn, null, "a missing amount is null, never 0");
  A.equal(h[0].pressureHpa, 985); A.ok(!("ptype" in h[0]), "no ptype field: the type is left to the amounts, as before");
  near(C.wetBulbF(h[0].tempF, h[0].rh, h[0].pressureHpa), C.wetBulbF(32, h[0].rh, 985), 1e-9, "wet bulb from the converted hour"); });
test("native precipitation type: NOAA's flags decide; sleet counts as mixed; no type with an amount is unresolved", () => {
  A.deepEqual(["rain", "snow", "freezing_rain", "mix", "sleet"].map((ptype) => C.precipKind({ ptype, precipIn: 0.02 })), ["rain", "snow", "freezing", "mixed", "mixed"]);
  A.equal(C.precipKind({ ptype: null, precipIn: 0 }), "none"); A.equal(C.precipKind({ ptype: null, precipIn: 0.02 }), "unresolved");
  A.equal(C.precipKind({ ptype: null, precipIn: null }), "unresolved", "a missing amount is unknown, never dry");
  A.equal(C.precipKind({ ptype: "rain", precipIn: 0 }), "rain", "a rain flag counts even with a trace, like a rain code");
  const cold = { tempF: 20, rh: 70, pressureHpa: 1000, windMph: 5, gustMph: 8 };
  A.ok(C.classifyHour({ ...cold, ptype: "sleet", precipIn: 0.02 }, P).reasons.includes("rain"), "sleet keeps an hour from being favorable");
  A.equal(C.classifyHour({ ...cold, ptype: "snow", precipIn: 0.02 }, P).status, "favorable"); });
test("native type moves back with the hour's amounts (hour-ending → hour-starting)", () => {
  const h = C.hoursFromPoint(pay({ temperature_2m: { units: "degC", values: [-5, -5, -5] }, dew_point_2m: { units: "degC", values: [-7, -7, -7] },
    precipitation: { units: "mm", values: [0, 1, 0] }, ptype: { units: "category", values: [null, "freezing_rain", null] } }));
  const s = C.hourStarting(h);
  A.deepEqual(s.map((x) => [x.precipIn && +x.precipIn.toFixed(4), x.ptype]), [[0.0394, "freezing_rain"], [0, null], [null, null]]); });
test("region: fo-point/1 payloads score like Open-Meteo answers of the same weather", () => {
  const times = Array.from({ length: 30 }, (_, i) => new Date(Date.parse("2026-12-27T18:00:00Z") + i * 36e5).toISOString());
  const p = pay({ temperature_2m: { units: "degC", values: times.map(() => -6) }, dew_point_2m: { units: "degC", values: times.map(() => -9) },
    surface_pressure: { units: "hPa", values: times.map(() => 990) }, wind_speed_10m: { units: "m/s", values: times.map(() => 2) }, wind_gusts_10m: { units: "m/s", values: times.map(() => 4) },
    precipitation: { units: "mm", values: times.map(() => 0) }, ptype: { units: "category", values: times.map(() => null) } }, times);
  const om = { hourly: { time: times.map((t) => Date.parse(t) / 1000), temperature_2m: times.map(() => C.cToF(-6)), relative_humidity_2m: times.map(() => C.magnusRh(-6, -9)),
    surface_pressure: times.map(() => 990), wind_speed_10m: times.map(() => 2 * 2.236936), wind_gusts_10m: times.map(() => 4 * 2.236936), precipitation: times.map(() => 0), rain: times.map(() => 0), showers: times.map(() => 0), snowfall: times.map(() => 0), weather_code: times.map(() => 0) } };
  const opt = { tz: "America/New_York", now: Date.parse("2026-12-27T18:00:00Z"), hourEnding: true };
  const [a] = C.regionTonight([{ lat: 40, lon: -84 }], [p], P, opt), [b] = C.regionTonight([{ lat: 40, lon: -84 }], [om], P, opt);
  A.deepEqual([a.status, a.longest], [b.status, b.longest]); near(a.minWbF, b.minWbF, 1e-6, "same coldest wet bulb"); A.equal(a.status, "favorable"); });
console.log(`ok - ${n} snowmaking checks`);
