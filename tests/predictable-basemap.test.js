/* The shared basemap style (assets/predictable-basemap.js): the options Live Venue needs, and that leaving them out
   keeps the style the Threat Map uses. Run: node tests/predictable-basemap.test.js */
"use strict";
const assert = require("assert");
require("../assets/predictable-basemap.js");
const PB = globalThis.PB;
let n = 0; const ok = (name, fn) => { fn(); n++; console.log("ok -", name); };
const ids = (s) => s.layers.map((l) => l.id), layer = (s, id) => s.layers.find((l) => l.id === id);
const ROADS = ["pb-road-minor", "pb-road-minor-case", "pb-road-secondary", "pb-road-secondary-case", "pb-road-primary", "pb-road-primary-case", "pb-road-motorway", "pb-road-motorway-case"];

ok("defaults: bundled Noto Sans glyphs, opaque roads, boundaries above the roads, badges from z6", () => {
  const s = PB.style({ theme: "light" });
  assert.strictEqual(s.glyphs, PB.GLYPHS);
  assert.ok(/(^|\/)assets\/maps\/fonts\/noto-sans-v1\/\{fontstack\}\/\{range\}\.pbf$/.test(PB.GLYPHS), PB.GLYPHS);
  for (const id of ROADS) assert.ok(!("line-opacity" in layer(s, id).paint), id + " has no opacity");
  const L = ids(s); assert.ok(L.indexOf("pb-boundary-state") > L.indexOf("pb-road-motorway"), "state lines above the roads");
  assert.ok(L.indexOf("pb-boundary-state") < L.indexOf(PB.SLOTS.hazards), "state lines under the hazards slot");
  assert.strictEqual(layer(s, "pb-shield").minzoom, 6);
});

ok("glyphs: every font the style uses is bundled in the four ranges, with its licence; no third-party glyph host", () => {
  const fs = require("fs"), path = require("path"), dir = path.join(__dirname, "..", "assets", "maps", "fonts", "noto-sans-v1");
  const used = new Set(); for (const t of [{ theme: "light" }, { theme: "dark" }, { tv: true }]) for (const l of PB.style(t).layers) { const f = l.layout && l.layout["text-font"]; if (Array.isArray(f)) f.forEach((x) => used.add(x)); }
  assert.deepStrictEqual([...used].sort(), ["Noto Sans Bold", "Noto Sans Italic", "Noto Sans Regular"]);
  for (const f of used) for (const r of ["0-255", "256-511", "512-767", "8192-8447"]) assert.ok(fs.statSync(path.join(dir, f, r + ".pbf")).size > 10000, f + " " + r);
  assert.ok(/SIL Open Font License, Version 1\.1/.test(fs.readFileSync(path.join(dir, "OFL.txt"), "utf8")), "OFL.txt");
  for (const a of ["predictable-basemap.js", "threats.js"]) assert.ok(!/openfreemap\.org\/fonts/.test(fs.readFileSync(path.join(__dirname, "..", "assets", a), "utf8")), a + " still names OpenFreeMap's glyph host");
});

ok("explicit defaults give the same style as no options (Threat Map unchanged)", () => {
  for (const base of [{ theme: "light" }, { theme: "dark" }, { tv: true }, { theme: "light", counties: false }]) {
    const same = PB.style(Object.assign({ glyphs: null, typeScale: null, roadOpacity: null, boundariesUnderRoads: false, badgeMinzoom: 6 }, base));
    assert.deepStrictEqual(same, PB.style(base));
  }
});

ok("palettes: light and dark define the same colours, and every paint colour in the style is set", () => {
  const keys = (t) => Object.keys(PB.PALETTE[t]).sort();
  assert.deepStrictEqual(keys("light"), keys("dark"));
  for (const t of ["light", "dark"]) for (const [k, v] of Object.entries(PB.PALETTE[t])) assert.ok(typeof v === "string" && v.length > 3, t + "." + k);
  for (const opts of [{ theme: "light" }, { theme: "dark" }, { tv: true }]) for (const l of PB.style(opts).layers)
    for (const [k, v] of Object.entries(l.paint || {})) if (/color$/.test(k)) assert.ok(v !== undefined && v !== null, l.id + " " + k);
});

ok("glyphs: a local URL template is used as given", () => {
  assert.strictEqual(PB.style({ glyphs: "hu-glyphs://{fontstack}/{range}" }).glyphs, "hu-glyphs://{fontstack}/{range}");
});

ok("typeScale: replaces the TV x1.4 (x1.2 here) and applies to place labels", () => {
  const city = (s) => JSON.stringify(layer(s, "pb-label-city").layout["text-size"]);
  const tv12 = PB.style({ tv: true, typeScale: 1.2 }), tv = PB.style({ tv: true }), base = PB.style({ theme: "dark" });
  assert.ok(city(tv12).includes(String(17 * 1.2)) && city(tv).includes(String(17 * 1.4)) && city(base).includes("17"));
  assert.deepStrictEqual(PB.style({ tv: true, typeScale: 1.4 }), tv, "x1.4 given explicitly matches TV");
});

ok("roadOpacity: casings and fills get the opacity; 1 or out-of-range leaves them opaque", () => {
  const s = PB.style({ roadOpacity: 0.55 });
  for (const id of ROADS) assert.strictEqual(layer(s, id).paint["line-opacity"], 0.55, id);
  assert.ok(!("line-opacity" in layer(s, "pb-rail").paint), "rail unchanged");
  const curve = ["interpolate", ["linear"], ["zoom"], 4, 0.25, 7, 0.45, 10, 0.7, 13, 0.85]; // Live Venue's ROAD_OPACITY
  for (const id of ROADS) assert.deepStrictEqual(layer(PB.style({ roadOpacity: curve }), id).paint["line-opacity"], curve, id + " takes a zoom curve");
  for (const v of [1, 2, -1, "x"]) assert.ok(!("line-opacity" in layer(PB.style({ roadOpacity: v }), "pb-road-primary").paint), String(v));
});

ok("boundariesUnderRoads: county, state and country lines move just under the first road line, still above the radar slot", () => {
  const L = ids(PB.style({ boundariesUnderRoads: true })), first = Math.min(...ROADS.map((id) => L.indexOf(id)));
  for (const id of [PB.COUNTY_LAYER, "pb-boundary-state", "pb-boundary-country"]) { assert.ok(L.indexOf(id) < first, id + " under the roads"); assert.ok(L.indexOf(id) > L.indexOf(PB.SLOTS.radar), id + " above radar"); }
  assert.strictEqual(L.indexOf("pb-boundary-country") + 1, first, "directly under the first road line");
  assert.strictEqual(L.length, ids(PB.style({})).length, "same layers, only reordered");
});

ok("badgeMinzoom: route badges start at the given zoom (z8 for Live Venue)", () => {
  assert.strictEqual(layer(PB.style({ badgeMinzoom: 8 }), "pb-shield").minzoom, 8);
});

ok("route markers: Interstates and US routes from badgeMinzoom, state routes from z9 with an OH/KY/IN prefix, TV Interstates only", () => {
  const s = PB.style({ theme: "light" }), sh = layer(s, "pb-shield"), st = layer(s, "pb-shield-state");
  assert.deepStrictEqual(sh.filter[1][2][1], ["us-interstate", "us-highway"]);
  assert.strictEqual(st.minzoom, 9); assert.strictEqual(layer(PB.style({ badgeMinzoom: 10 }), "pb-shield-state").minzoom, 10);
  const pre = JSON.stringify(st.layout["text-field"]);
  for (const k of ["OH ", "KY ", "IN ", "SR "]) assert.ok(pre.includes(JSON.stringify(k)), k);
  assert.ok(pre.includes('"within"'));
  assert.ok(pre.includes('"route_1_network"') && pre.includes('"US:US"'), "the state comes from the route relation first, never the US-route network");
  assert.ok(pre.indexOf('"route_1_network"') < pre.indexOf('"within"'), "route relation before the border-geometry fallback");
  assert.deepStrictEqual(Object.keys(PB.STATE_AREAS).sort(), ["IN", "KY", "OH"]);
  for (const g of Object.values(PB.STATE_AREAS)) assert.ok(/Polygon$/.test(g.type));
  assert.ok(JSON.stringify(sh.layout["icon-image"]).includes("light"), "themed marker images");
  assert.ok(JSON.stringify(layer(PB.style({ theme: "dark" }), "pb-shield").layout["icon-image"]).includes("dark"));
  const tv = PB.style({ tv: true }); assert.ok(!layer(tv, "pb-shield-state")); assert.deepStrictEqual(layer(tv, "pb-shield").filter[1][2][1], ["us-interstate"]);
  assert.strictEqual(PB.SHIELD_VARIANT, undefined); // Style B only: no review variant left
  for (const k of Object.keys(PB.BADGE)) assert.ok(PB.BADGE[k]["us-interstate"].cap, k + ": the Interstate shield has its muted cap colour");
});

console.log(`\n${n} passed`);
