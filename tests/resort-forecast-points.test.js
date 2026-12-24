/* Resort forecast points: cell math, one request per distinct cell, shared cells stated, elevation kinds kept apart,
   stations separate with age. Fixture: Breckenridge reference layout (approximate, unverified points) with real
   DEM, NWS and HRRR lookups (tools/resort/build_resort.py). */
"use strict";
const assert = require("assert");
const R = require("../assets/resort-forecast-points.js");
const f = require("./fixtures/resort/breckenridge.json");
const p = R.plan(f.layout, f.lookups);

/* the local Lambert-conformal cell equals the nearest HRRR grid point from the GRIB's own lat/lon, for every location */
for (const l of p.locations) assert.equal(l.hrrr.key, f.check.hrrrNearestByGribLatLon[l.id], `HRRR cell for ${l.id}`);
assert.deepEqual(R.hrrrCell(21.138123, -122.719528), { i: 0, j: 0, key: "hrrr:0,0", centerLat: 21.1381, centerLon: -122.7195, distKm: 0 }, "first grid point");
assert.equal(R.hrrrCell(10, -100), null, "outside the grid");

/* one request per distinct point/grid/source */
const keys = p.requests.map((r) => r.key);
assert.equal(new Set(keys).size, keys.length, "no duplicate requests");
assert.equal(p.requests.length, p.counts.hrrrCells + p.counts.nwsCells);
assert.ok(p.requests.length < p.locations.length * 2, "fewer requests than locations x sources");
assert.deepEqual(p.counts, { locations: 13, hrrrCells: 4, nwsCells: 6 });

/* shared cells are stated, both ways */
const imp = p.locations.find((l) => l.id === "t-p8chair-bottom"), base8 = p.locations.find((l) => l.id === "z-peak8-base");
assert.ok(imp.sharedWith.hrrr.includes("z-peak8-base") && base8.sharedWith.hrrr.includes("t-p8chair-bottom"), "the upper chair bottom shares the Peak 8 base HRRR cell");
assert.ok(p.sharedGroups.every((g) => g.members.length > 1));
/* target vs model elevation: the upper chair bottom sits far above that shared cell's ground */
assert.ok(imp.hrrr.diffFt < -1500, `model ground well below the terminal (${imp.hrrr.diffFt} ft)`);

/* the exposed upper point has its own cell, shared only with the co-located chair top */
const ex = p.exposed.find((e) => e.id === "f-peak8-ridge");
assert.ok(ex.hrrrKey && ex.hrrrKey !== base8.hrrr.key);
assert.deepEqual(ex.sharesCellWith, ["t-p8chair-top"]);
assert.match(ex.note, /Not a lift-specific wind/);

/* elevation kinds stay apart: only DEM estimates exist here, none is relabelled surveyed or resort */
for (const l of p.locations) {
  assert.equal(l.target.kind, "dem"); assert.ok(!l.elevations.surveyed && !l.elevations.resort);
  assert.match(l.elevations.dem[0].source, /estimate/);
  assert.equal(l.verified, false, "approximate placements are explicitly unverified");
  assert.ok(l.hrrr.gridElevFt != null && l.nws.gridElevFt != null, "grid heights are their own fields");
}

/* the long lift crosses zones and cells; its rise is a DEM estimate */
const gon = p.assets.find((a) => a.id === "gondola");
assert.deepEqual(gon.zones, ["town", "peak7", "peak8"]); assert.ok(gon.crossesZones);
assert.equal(gon.hrrrCells.length, 2); assert.equal(gon.nwsCells.length, 2);
assert.equal(gon.rise.kind, "dem"); assert.ok(gon.rise.estimate); assert.ok(gon.rise.ft > 400 && gon.rise.ft < 800);

/* rise never mixes kinds; discrepancies are flagged, not resolved */
const syn = R.plan({ locations: [
  { id: "b", kind: "terminal", assetId: "x", lat: 39.48, lon: -106.07, elevations: [{ kind: "surveyed", m: 3000, source: "synthetic" }] },
  { id: "t", kind: "terminal", assetId: "x", lat: 39.47, lon: -106.10, elevations: [{ kind: "dem", m: 3600, source: "synthetic" }, { kind: "resort", m: 3650, source: "synthetic" }] }] }, {});
assert.equal(syn.assets[0].rise, null, "no rise from a surveyed bottom and a resort/DEM top");
assert.equal(syn.locations[1].target.kind, "resort", "resort figure outranks the DEM estimate");
assert.deepEqual(syn.locations[1].discrepancies.map((d) => d.kinds), [["dem", "resort"]], "a 50 m disagreement is flagged");
assert.equal(syn.locations[0].nws.unavailable, "NWS point not looked up");

/* stations: separate from forecast points, with age */
assert.ok(p.stations.every((s) => s.ageH != null && s.ageH >= 0 && /observed, not a forecast/.test(s.note)));
assert.ok(!p.forecastPoints.some((fp) => p.stations.some((s) => fp.members.includes(s.id))));
assert.match(p.geometryNote, /APPROXIMATE/);
console.log("ok - resort forecast points (" + p.requests.length + " requests for " + p.locations.length + " locations)");
