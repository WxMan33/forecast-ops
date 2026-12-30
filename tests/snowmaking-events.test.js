// Snowmaking resort events (forecast-ops #223 8040009356): Event Manager's record, its share codec, and what to monitor.
// Run with: node tests/snowmaking-events.test.js
const A = require("node:assert/strict");
const OC = require("../assets/ops-core.js"), EP = require("../assets/event-planner.js"), BS = require("../assets/beta-story.js");
const S = require("../assets/snowmaking-core.js"), K = require("../assets/snowmaking-cases.js"), E = require("../assets/snowmaking-events.js");
let n = 0; const test = (s, f) => { f(); console.log("PASS " + s); n++; };
const site = { id: "perfect-north", name: "Perfect North Slopes area", locName: "Perfect North Slopes area, IN", lat: 39.14717, lon: -84.88, tz: K.TZ };
const deps = { C: OC, P: EP };
const t = (ms) => new Date(ms).toLocaleString("en-US", { timeZone: K.TZ, hour: "numeric", minute: "2-digit" });
const fmt = { time: t, range: (a, b) => `${t(a)} – ${t(b)}`, gap: (ms) => `${ms / 3600e3} h` };
const race = () => E.record({ ...K.CASES.race.event, site }, deps).record;
const plan = (hours) => { const p = S.DEMO_PROFILE, cl = S.classify(hours, p), u = S.nextUsable(cl, p, { now: K.NOW, horizonH: 72, tz: K.TZ });
  return { cl, u, sp: S.surfacePlan(cl, p, { now: K.NOW, tz: K.TZ, usable: u.usable }) }; };
const watch = (ev, hours) => { const { cl, u, sp } = plan(hours); return E.watch(ev, cl, { C: OC, S, usable: u.usable, plan: sp, fmt }); };

test("record: Event Manager's shape, kind race with its default limits, valid, outer times from the slots", () => {
  const r = race(), k = EP.kindOf("race");
  A.deepEqual(OC.event.validate(r), []);
  A.equal(r.kind, "race"); A.equal(r.gust, k.limits.gust); A.deepEqual(r.limits, { wind: k.limits.wind, light: k.limits.light, rain: k.limits.rain, heat: k.limits.heat, chill: k.limits.chill });
  A.deepEqual(r.times, { start: "2026-12-25T06:30", end: "2026-12-25T12:30" });
  A.deepEqual(r.slots.map((x) => [x.name, x.phase, x.main === true]), [["Course prep", "setup", false], ["Warmups", "public", false], ["Race", "public", true], ["Teardown", "teardown", false]]);
  A.deepEqual(r.source, { kind: "snowmaking", resort: "perfect-north", zone: "a" });
  A.deepEqual(r.loc, { name: "Perfect North Slopes area, IN", lat: 39.14717, lon: -84.88 }); A.equal(r.tz, K.TZ); });
test("record: an end at or before its start is the next morning; missing name or time is refused with a reason", () => {
  const r = E.record({ name: "Night race", date: "2026-12-26", site, rows: [{ name: "Night race", start: "22:00", end: "01:00", phase: "public" }] }, deps).record;
  A.equal(r.slots[0].end, "2026-12-27T01:00");
  A.deepEqual(E.record({ name: "", date: "2026-12-26", site, rows: [{ name: "Race", start: "09:00", end: "10:00" }] }, deps).problems, ["Give the event a name."]);
  A.match(E.record({ name: "X", date: "2026-12-26", site, rows: [{ name: "Race", start: "", end: "10:00" }] }, deps).problems[0], /Race: start and end need a time/);
  A.deepEqual(E.record({ name: "X", date: "", site, rows: [] }, deps).problems, ["Pick a date.", "Add at least one time block."]); });
test("record: edit round trip (rows → record → rows)", () => {
  const r = race(), back = E.rows(r);
  A.equal(back.date, "2026-12-25"); A.equal(back.zone, "a"); A.deepEqual(back.rows.map((x) => [x.start, x.end, x.phase, x.main]), [["06:30", "08:00", "setup", false], ["08:00", "09:00", "public", false], ["09:00", "11:30", "public", true], ["11:30", "12:30", "teardown", false]]); });
test("share: Event Manager's compact link carries the slots, phases and main part unchanged", () => {
  const r = race(), back = BS.eventFromParam(BS.eventToParam(r), OC);
  A.ok(back); A.equal(back.name, r.name); A.equal(back.kind, "race"); A.deepEqual(back.limits, r.limits); A.deepEqual(back.times, r.times);
  A.deepEqual(back.slots.map((x) => [x.name, x.start, x.end, x.phase, x.main === true]), r.slots.map((x) => [x.name, x.start, x.end, x.phase, x.main === true])); });
test("list: only this resort's Snowmaking events that haven't ended, soonest first", () => {
  const a = { ...race(), id: "ev_a" }, later = { ...E.record({ name: "Later", date: "2026-12-27", site, rows: [{ name: "Race", start: "09:00", end: "10:00" }] }, deps).record, id: "ev_b" };
  const other = { ...a, id: "ev_c", source: { kind: "snowmaking", resort: "snow-trails" } }, manual = { ...a, id: "ev_d", source: { kind: "manual" } };
  const past = { ...E.record({ name: "Past", date: "2026-12-20", site, rows: [{ name: "Race", start: "09:00", end: "10:00" }] }, deps).record, id: "ev_e" };
  A.deepEqual(E.forResort([later, other, manual, past, a], "perfect-north", K.NOW, OC).map((e) => e.id), ["ev_a", "ev_b"]); });
test("watch, race demo: no groom window, rain before course prep, refreeze before the start; guns off and wind clear", () => {
  const w = watch(race(), K.CASES.race.hours), by = Object.fromEntries(w.items.map((x) => [x.key, x]));
  A.equal(by.groom.level, "monitor"); A.match(by.groom.text, /Rain before the opening/);
  A.equal(by.rain.level, "monitor"); A.match(by.rain.text, /3:00 AM – 6:00 AM, 0\.5 h before Course prep/);
  A.equal(by.refreeze.level, "monitor"); A.match(by.refreeze.text, /through 6:00 AM, then 31°F at 7:00 AM, before Race at 9:00 AM/);
  A.equal(by.guns.level, "clear"); A.match(by.guns.text, /Guns off 1:30 AM, 5 h before Course prep/);
  A.equal(by.wind.level, "clear"); A.equal(by.vis, undefined); A.equal(by.snow, undefined); A.equal(by.data, undefined);
  A.equal(w.monitor, 3); A.deepEqual(w.parts.list.map((p) => p.phase), ["setup", "public", "public", "teardown"]); });
test("watch: gusts at the race default during the race, fog-prone air and new snow are called out", () => {
  const hours = K.CASES.race.hours.map((h) => { const hr = +new Date(h.t).toLocaleString("en-US", { timeZone: K.TZ, hour: "numeric", hour12: false }), d = new Date(h.t).toLocaleDateString("en-US", { timeZone: K.TZ });
    if (d !== "12/25/2026") return h;
    if (hr === 10) return { ...h, gustMph: 27, windMph: 14 };
    if (hr === 8) return { ...h, rh: 99, windMph: 3 };
    if (hr === 7) return { ...h, snowIn: 0.3 };
    return h; });
  const by = Object.fromEntries(watch(race(), hours).items.map((x) => [x.key, x]));
  A.equal(by.wind.level, "monitor"); A.match(by.wind.text, /Gusts to 27 mph.*from 10:00 AM during Race \(race defaults: gusts 25, wind 20 mph\)/);
  A.equal(by.vis.level, "monitor"); A.match(by.vis.text, /no visibility value/);
  A.equal(by.snow.level, "monitor"); A.match(by.snow.text, /About 0\.3 in from 7:00 AM/); });
test("watch: a run that ends after course prep starts, and an event beyond the forecast", () => {
  const r = E.record({ name: "Early", date: "2026-12-25", site, rows: [{ name: "Course prep", start: "01:00", end: "02:00", phase: "setup" }, { name: "Race", start: "02:00", end: "03:00", main: true }] }, deps).record;
  const by = Object.fromEntries(watch(r, K.CASES.race.hours).items.map((x) => [x.key, x]));
  A.equal(by.guns.level, "monitor"); A.match(by.guns.text, /Guns run until 1:30 AM, during Course prep/);
  const far = E.record({ name: "Far", date: "2027-01-20", site, rows: [{ name: "Race", start: "09:00", end: "10:00" }] }, deps).record;
  A.match(Object.fromEntries(watch(far, K.CASES.race.hours).items.map((x) => [x.key, x])).data.text, /No forecast covers the event yet/); });
test("the resort plan is the same with or without an event (events never change the forecast or weights)", () => {
  const a = plan(K.CASES.race.hours); watch(race(), K.CASES.race.hours); const b = plan(K.CASES.race.hours);
  A.deepEqual(JSON.stringify(a.u), JSON.stringify(b.u)); A.deepEqual(JSON.stringify(a.sp), JSON.stringify(b.sp)); });
console.log(`ok - ${n} snowmaking event checks`);
