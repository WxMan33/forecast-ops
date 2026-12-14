/* Source integrity for the venue's 7-day dashboard (assets/threats-outlook.js): every source that did not answer
   leaves the dashboard "not confirmed", never quiet; and on a day, what is AT the venue comes before what is nearby.
   Run: node tests/threats-integrity.test.js */
"use strict";
const assert = require("assert"), fs = require("fs"), path = require("path");
const F = require("../assets/threats-feeds.js"), O = require("../assets/threats-outlook.js");
const FX = (f) => path.join(__dirname, "fixtures", "threats", f);
let n = 0, bad = 0; const ok = (name, fn) => { try { fn(); n++; console.log("ok -", name); } catch (e) { bad++; console.log("not ok -", name, "\n   ", e.message); } };
const box = (lon, lat, d = 1) => ({ type: "Polygon", coordinates: [[[lon - d, lat - d], [lon + d, lat - d], [lon + d, lat + d], [lon - d, lat + d], [lon - d, lat - d]]] });
const V = { name: "TQL Stadium", lat: 39.1113, lon: -84.5222 }, NOW = Date.parse("2026-11-23T21:20:00Z"), TZ = "America/New_York";
const grid = F.parseGrid(JSON.parse(fs.readFileSync(FX("nws-gridpoints-ILN-35-38.json"), "utf8")), NOW, 168);
const DAY1 = "2026-11-23T12:00:00Z";
/* every source answered and found nothing at the venue */
const base = () => ({ now: NOW, tz: TZ, venue: V, days: 7,
  states: { spc: { 1: "ok", 2: "ok", 3: "ok" }, fire: "ok", wssi: "ok", grid: "ok", alerts: "ok", gauges: "ok", nhc: "ok", aq: "ok" },
  spc: [], spc48: [], ero: [], fire: [], wssi: [], nhc: [], aq: [], alerts: [], gauges: [], grid });
const QUIET = /^No significant threats/;

/* one entry per source the page reads for the dashboard: how it reports "did not answer" */
const FAIL = {
  "SPC Day 1": (i) => { i.states.spc[1] = "failed"; i.spcDayStart = { 1: DAY1 }; },
  "SPC Day 2": (i) => { i.states.spc[2] = "failed"; i.spcDayStart = { 2: "2026-11-24T12:00:00Z" }; },
  "SPC Day 3": (i) => { i.states.spc[3] = "failed"; i.spcDayStart = { 3: "2026-11-25T12:00:00Z" }; },
  "SPC Day 4": (i) => { i.spc48 = [{ day: 4, failed: true, validStart: "2026-11-26T12:00:00Z" }]; },
  "WPC Day 1 rainfall": (i) => { i.ero = [{ day: 1, failed: true, validStart: DAY1 }]; },
  "SPC fire weather": (i) => { i.states.fire = "failed"; },
  "WPC winter": (i) => { i.states.wssi = "failed"; },
  "NWS forecast grid": (i) => { i.states.grid = "failed"; i.grid = null; },
  "NWS alerts": (i) => { i.states.alerts = "failed"; },
  "NOAA river gauges": (i) => { i.states.gauges = "failed"; },
  "NHC tropical": (i) => { i.states.nhc = "failed"; },
  "AirNow forecast": (i) => { i.states.aq = "failed"; },
};

ok("control: every source answered with nothing at the venue reads quiet, with nothing unknown", () => {
  const r = O.build(base());
  assert.ok(QUIET.test(r.headline.text), r.headline.text); assert.deepStrictEqual(r.unknown, []);
});

for (const [name, fail] of Object.entries(FAIL)) ok("FALSE CLEAR: " + name + " did not answer → 'not confirmed', never quiet", () => {
  const i = base(); fail(i); const r = O.build(i);
  assert.ok(r.unknown.length >= 1, name + ": nothing marked not confirmed");
  assert.ok(!QUIET.test(r.headline.text), name + ": headline reads quiet: " + r.headline.text);
  assert.ok(r.days.some((d) => d.unknown.length), name + ": no day carries the 'not confirmed' line");
});

ok("FALSE CLEAR: every source down at once → each named once, headline 'sources that answered'", () => {
  const i = base(); for (const f of Object.values(FAIL)) f(i); i.spcDayStart = { 1: DAY1, 2: "2026-11-24T12:00:00Z", 3: "2026-11-25T12:00:00Z" };
  const r = O.build(i);
  assert.strictEqual(new Set(r.unknown).size, r.unknown.length); assert.ok(r.unknown.length >= Object.keys(FAIL).length - 1, r.unknown.join(" | "));
  assert.ok(/sources that answered/.test(r.headline.text), r.headline.text);
});

ok("FALSE CLEAR: a failed source does not hide a threat another source found (the threat still leads)", () => {
  const i = base(); i.states.alerts = "failed"; i.states.nhc = "failed";
  i.spc = [{ day: 1, category: "ENH", geometry: box(V.lon, V.lat, 1), validStart: DAY1 }];
  const r = O.build(i);
  assert.strictEqual(r.headline.level, 3); assert.ok(r.unknown.includes("NWS alerts for the venue not confirmed"));
});

ok("a source the page did not report (older callers) is not invented as a failure", () => {
  const i = base(); delete i.states.nhc; delete i.states.aq; delete i.states.gauges;
  const r = O.build(i); assert.deepStrictEqual(r.unknown, []); assert.ok(QUIET.test(r.headline.text));
});

ok("VENUE FIRST: on a day, an area AT the venue comes before an equal-level area nearby, whatever the source order", () => {
  const i = base();
  // SPC Day 1: Moderate 20 mi away (nearby line at level 3) and nothing at the venue; WPC Day 1: Moderate AT the venue (level 3)
  i.spc = [{ day: 1, category: "MDT", geometry: box(V.lon + 0.6, V.lat, 0.25), validStart: DAY1 }];
  i.ero = [{ day: 1, validStart: DAY1, products: [{ category: "MDT", geometry: box(V.lon, V.lat, 1) }] }];
  const r = O.build(i), items = r.days[0].items.filter((x) => x.level >= 1);
  assert.ok(items.length >= 2, JSON.stringify(items.map((x) => x.text)));
  const firstNear = items.findIndex((x) => x.near), lastAt = items.map((x) => !x.near).lastIndexOf(true);
  assert.ok(firstNear === -1 || lastAt < firstNear || items[lastAt].level < items[firstNear].level, "venue item after a nearby one of the same level: " + items.map((x) => x.level + (x.near ? " near " : " at ") + x.text).join(" | "));
  assert.ok(!r.headline.text.startsWith("Nearby"), "headline leads with a nearby area: " + r.headline.text);
});

console.log(`\n${n} passed, ${bad} failed`); if (bad) process.exit(1);
