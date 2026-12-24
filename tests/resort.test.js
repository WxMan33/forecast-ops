/* Resort map and lift inventory model (assets/resort-core.js): types, unknowns kept unknown, bottom/top from ground elevation,
   rise from one elevation kind only, discrepancies flagged, coverage against published counts, filters, map GeoJSON, the
   forecast-point layout for ws2, and the Perfect North record. node tests/resort.test.js */
const A = require("assert"), R = require("../assets/resort-core.js");
let n = 0; const test = (name, fn) => { fn(); n++; console.log("PASS " + name); };
const dem = (m) => ({ kind: "dem", m, source: "USGS 3DEP (test)", asOf: "2026-12-24" });
const lift = (over) => ({ id: "osm-1", name: "Test Chair", type: "chair_lift", line: [[-84.889, 39.1478], [-84.8884, 39.1433]],
  terminals: [{ id: "t-a", lat: 39.1478, lon: -84.889, elevations: [] }, { id: "t-b", lat: 39.1433, lon: -84.8884, elevations: [] }], ...over });
const resort = (assets, extra) => R.cleanResort({ id: "t", name: "Test", assets, inventory: { official: { chair: 2, carpet: 3, tow: 1 }, source: "test" }, ...extra });

test("types: OSM aerialway values map to the five shown types; unknown stays null", () => {
  A.equal(R.typeOf("chair_lift"), "chair"); A.equal(R.typeOf("magic_carpet"), "carpet"); A.equal(R.typeOf("rope_tow"), "tow");
  A.equal(R.typeOf("t-bar"), "surface"); A.equal(R.typeOf("cable_car"), "gondola"); A.equal(R.typeOf("zip_line"), null); });

test("unknowns stay unknown: no elevations means no bottom, top or rise", () => {
  const a = resort([lift()]).assets[0], e = R.ends(a);
  A.equal(e.bottom, null); A.equal(e.top, null); A.equal(R.rise(a), null); A.equal(R.bestElevation(a.terminals[0]), null);
  A.ok(R.lengthFt(a) > 1500 && R.lengthFt(a) < 1700, "map length from the line"); });

test("bottom and top come from ground elevation; the DEM rise is an estimate", () => {
  const a = resort([lift({ terminals: [{ id: "t-a", lat: 39.1478, lon: -84.889, elevations: [dem(160)] }, { id: "t-b", lat: 39.1433, lon: -84.8884, elevations: [dem(280)] }] })]).assets[0];
  const e = R.ends(a); A.equal(e.bottom.id, "t-a"); A.equal(e.top.id, "t-b"); A.equal(e.ordered, "dem");
  A.deepEqual(R.rise(a), { ft: 394, kind: "dem", estimate: true }); });

test("rise only from the same kind at both ends; surveyed beats DEM; >30 m apart is flagged, not resolved", () => {
  const mixed = resort([lift({ terminals: [{ id: "t-a", lat: 1, lon: 1, elevations: [{ kind: "surveyed", m: 150 }] }, { id: "t-b", lat: 2, lon: 2, elevations: [dem(280)] }] })]).assets[0];
  A.equal(R.rise(mixed), null, "surveyed at one end and DEM at the other give no rise");
  const both = resort([lift({ terminals: [{ id: "t-a", lat: 1, lon: 1, elevations: [{ kind: "surveyed", m: 150 }, dem(190)] }, { id: "t-b", lat: 2, lon: 2, elevations: [{ kind: "surveyed", m: 270 }, dem(280)] }] })]).assets[0];
  A.deepEqual(R.rise(both), { ft: 394, kind: "surveyed", estimate: false });
  A.equal(R.bestElevation(both.terminals[0]).kind, "surveyed");
  A.deepEqual(R.discrepancies(both.terminals[0]), [{ a: "surveyed", b: "dem", diffFt: 131 }]); A.deepEqual(R.discrepancies(both.terminals[1]), []); });

test("coverage: mapped of published per type, with what's missing", () => {
  const r = resort([lift(), lift({ id: "osm-2", type: "magic_carpet" }), lift({ id: "osm-3", type: "chair_lift", line: null })]);
  const c = R.coverage(r);
  A.equal(c.mapped, 2, "a lift with no geometry isn't counted as mapped"); A.equal(c.official, 6);
  A.deepEqual(c.missing.map((m) => [m.type, m.missing]), [["chair", 1], ["carpet", 2], ["tow", 1]]);
  A.equal(R.coverage(R.cleanResort({ id: "x", assets: [lift()] })).official, null, "no published count: nothing to check against"); });

test("filters by type and zone; GeoJSON has one line per mapped lift and terminals only once oriented", () => {
  const r = resort([lift({ zoneIds: ["z1"] }), lift({ id: "osm-2", type: "magic_carpet", zoneIds: ["z2"] })], { zones: [{ id: "z1", name: "Base" }, { id: "z2", name: "Hill" }] });
  A.deepEqual(R.filter(r, { type: "carpet" }).map((a) => a.id), ["osm-2"]); A.deepEqual(R.filter(r, { zone: "z1" }).map((a) => a.id), ["osm-1"]);
  const g = R.geojson(r); A.equal(g.lines.features.length, 2); A.equal(g.terminals.features.length, 0);
  A.deepEqual(R.bounds(r), [[-84.889, 39.1433], [-84.8884, 39.1478]]); });

test("forecast-point layout for ws2: one location per oriented terminal and zone point, elevations by kind", () => {
  const r = resort([lift({ terminals: [{ id: "t-a", lat: 39.1478, lon: -84.889, elevations: [dem(160)] }, { id: "t-b", lat: 39.1433, lon: -84.8884, elevations: [dem(280)] }] })], { zones: [{ id: "z-base", name: "Base", lat: 39.148, lon: -84.888, elevations: [dem(155)] }] });
  const L = R.toForecastLayout(r);
  A.deepEqual(L.locations.map((l) => [l.id, l.kind]), [["z-base", "zone"], ["t-a", "terminal"], ["t-b", "terminal"]]);
  A.equal(L.locations[1].assetId, "osm-1"); A.equal(L.locations[1].elevations[0].kind, "dem"); });

const P = require("../assets/resort-forecast-points.js"), fs = require("fs"), path = require("path");
const load = (id) => { const j = require(`../assets/resort-data/${id}.json`); return { j, r: R.fromPlan(j.layout, P.plan(j.layout, j.lookups), { id }) }; };

test("served resort data is byte-identical to ws2's fixtures", () => {
  for (const id of ["perfect-north", "breckenridge"]) A.ok(fs.readFileSync(path.join(__dirname, `../assets/resort-data/${id}.json`)).equals(fs.readFileSync(path.join(__dirname, `fixtures/resort/${id}.json`))), id); });

test("Perfect North from ws2's plan: 14 of the published 15 (one carpet short), oriented by ground elevation, flags kept", () => {
  const { j, r } = load("perfect-north"), c = R.coverage(r);
  A.equal(c.mapped, 14); A.equal(c.official, 15); A.deepEqual(c.rows.map((x) => [x.type, x.mapped, x.official]), [["chair", 5, 5], ["carpet", 7, 8], ["tow", 2, 2]]);
  A.deepEqual(c.missing.map((m) => [m.type, m.missing]), [["carpet", 1]]);
  const orange = r.assets.find((a) => a.name === "Orange Chair"), e = R.ends(orange);
  A.equal(e.bottom.id, "t-osm-28742250-bottom"); A.equal(e.top.id, "t-osm-28742250-top"); A.deepEqual(R.rise(orange), { ft: 360, kind: "dem", estimate: true });
  A.ok(r.assets.every((a) => /^osm-\d+$/.test(a.id) && a.line && a.verified === false));
  A.ok(r.assets.filter((a) => a.flags.length).length >= 4, "possible duplicates and tubing conveyors stay flagged");
  A.ok(!/\b(open|closed|operating|availab|wind hold|safe)\b/i.test(JSON.stringify(j.layout.assets.map((a) => [a.name, a.flags]))), "no status, availability or safety in lift data"); });

test("Breckenridge from ws2's plan: 35 of 35 against a total-only count; zones, exposed tops and stations come through", () => {
  const { r } = load("breckenridge"), c = R.coverage(r);
  A.equal(c.mapped, 35); A.equal(c.official, 35); A.ok(c.rows.every((x) => x.official == null), "no per-type count published");
  A.deepEqual(r.zones.map((z) => z.id), ["town", "peak9", "peak8", "peak7", "peak6", "peak10"]);
  A.deepEqual(r.forecast.exposed.map((x) => x.id), ["t-osm-23260004-top", "t-osm-268512446-top"]);
  const g = r.assets.find((a) => a.type === "gondola"); A.equal(g.name, "BreckConnect Gondola"); A.deepEqual(g.zoneIds, ["town", "peak8"]);
  A.ok(R.ends(r.assets.find((a) => a.name === "Imperial SuperChair")).top.elevations.some((x) => x.kind === "resort"), "the resort's published top figure is kept by kind"); });

console.log(`ok - ${n} resort checks`);
