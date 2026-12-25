/* Resort forecast points: cell math, one request per distinct cell, shared cells stated, elevation kinds kept apart,
   stations separate with age. Fixtures: Breckenridge and Perfect North public layouts. OpenStreetMap lift lines (ODbL) and USGS 3DEP (EPQS)
   end-node estimates, fetched by ws0 (#76 8049295528). NWS, HRRR and IEM lookups via tools/resort/build_resort.py. */
"use strict";
const assert = require("assert");
const R = require("../assets/resort-forecast-points.js");
const f = require("./fixtures/resort/breckenridge.json");
const p = R.plan(f.layout, f.lookups);
const loc = (id) => p.locations.find((l) => l.id === id), asset = (id) => p.assets.find((a) => a.id === id);

/* the local Lambert-conformal cell equals the nearest HRRR grid point from the GRIB's own lat/lon, for every location */
for (const l of p.locations) assert.equal(l.hrrr.key, f.check.hrrrNearestByGribLatLon[l.id], `HRRR cell for ${l.id}`);
assert.deepEqual(R.hrrrCell(21.138123, -122.719528), { i: 0, j: 0, key: "hrrr:0,0", centerLat: 21.1381, centerLon: -122.7195, distKm: 0 }, "first grid point");
assert.equal(R.hrrrCell(10, -100), null, "outside the grid");

/* inventory: 35 OSM lines mapped (resort says 35 lifts; a coverage check, not a tally) */
assert.equal(p.assets.length, 35); assert.equal(f.layout.inventory.resortLiftCount, 35);
assert.ok(p.assets.every((a) => /OpenStreetMap/.test(a.source) && a.verified === false));

/* one request per distinct point/grid/source */
const keys = p.requests.map((r) => r.key);
assert.equal(new Set(keys).size, keys.length, "no duplicate requests");
assert.equal(p.requests.length, p.counts.hrrrCells + p.counts.nwsCells);
assert.deepEqual(p.counts, { locations: 76, hrrrCells: 5, nwsCells: 6 }, "76 locations need 11 requests");

/* shared cells are stated, both ways; target vs model elevation */
const tbarTop = loc("t-osm-1332924725-top"), base8 = loc("z-peak8");
assert.ok(tbarTop.sharedWith.hrrr.includes("z-peak8") && base8.sharedWith.hrrr.includes("t-osm-1332924725-top"), "the T-bar top shares the Peak 8 base HRRR cell");
assert.ok(tbarTop.hrrr.diffFt < -1800, `model ground far below the T-bar top (${tbarTop.hrrr.diffFt} ft)`);
assert.ok(p.sharedGroups.every((g) => g.members.length > 1));

/* exposed upper points: their own HRRR cell, away from the base cell, with the no-lift-wind note */
const imp = p.exposed.find((e) => e.id === "t-osm-23260004-top");
assert.ok(imp.hrrrKey && imp.hrrrKey !== base8.hrrr.key);
assert.deepEqual(imp.sharesCellWith.sort(), ["t-osm-268512446-top", "z-peak6"], "shares only with the Kensho top and the Peak 6 zone");
assert.match(imp.note, /Not a lift-specific wind/);

/* elevation kinds stay apart; the resort figure for Imperial outranks the EPQS estimate and agrees with it */
const it = loc("t-osm-23260004-top");
assert.equal(it.target.kind, "resort"); assert.equal(it.target.ft, 12840);
assert.equal(it.elevations.dem[0].ft, 12841); assert.deepEqual(it.discrepancies, []);
for (const l of p.locations) {
  assert.equal(l.verified, false, "public layout, not resort-verified");
  assert.ok(!l.elevations.surveyed); assert.match(l.elevations.dem[0].source, /estimate/);
  assert.ok(l.hrrr.gridElevFt != null && l.nws.gridElevFt != null, "grid heights are their own fields");
  if (l.id !== "t-osm-23260004-top") assert.equal(l.target.kind, "dem");
}

/* bottom/top chosen by elevation, not OSM way direction (the T-bar is mapped top to bottom in a duplicate way) */
assert.ok(p.assets.every((a) => !a.rise || a.rise.ft >= 0), "no negative rises");

/* the long lift crosses zones and cells; rise from matching kinds only (Imperial: DEM both ends, not resort top minus DEM bottom) */
const gon = asset("osm-31535782");
assert.equal(gon.name, "BreckConnect Gondola"); assert.deepEqual(gon.zones, ["town", "peak8"]); assert.ok(gon.crossesZones);
assert.equal(gon.hrrrCells.length, 2); assert.equal(gon.rise.kind, "dem"); assert.ok(gon.rise.estimate);
assert.equal(asset("osm-23260004").rise.kind, "dem");

/* rise never mixes kinds; discrepancies are flagged, not resolved (synthetic) */
const syn = R.plan({ locations: [
  { id: "b", kind: "terminal", assetId: "x", lat: 39.48, lon: -106.07, elevations: [{ kind: "surveyed", m: 3000, source: "synthetic" }] },
  { id: "t", kind: "terminal", assetId: "x", lat: 39.47, lon: -106.10, elevations: [{ kind: "dem", m: 3600, source: "synthetic" }, { kind: "resort", m: 3650, source: "synthetic" }] }] }, {});
assert.equal(syn.assets[0].rise, null, "no rise from a surveyed bottom and a resort/DEM top");
assert.equal(syn.locations[1].target.kind, "resort");
assert.deepEqual(syn.locations[1].discrepancies.map((d) => d.kinds), [["dem", "resort"]], "a 50 m disagreement is flagged");
assert.equal(syn.locations[0].nws.unavailable, "NWS point not looked up");
const both = R.plan({ locations: ["b", "t"].map((id, i) => ({ id, kind: "terminal", assetId: "y", lat: 39.48 - i / 100, lon: -106.07,
  elevations: [{ kind: "dem", m: 3000 + i * 300, source: "synthetic" }, { kind: "resort", m: 3010 + i * 290, source: "synthetic" }] })) }, {});
assert.equal(both.assets[0].rise.kind, "resort", "rise prefers the better kind present at both ends"); assert.equal(both.assets[0].rise.estimate, false);

/* stations: separate from forecast points, with age */
assert.ok(p.stations.every((s) => s.ageH != null && s.ageH >= 0 && /observed, not a forecast/.test(s.note)));
assert.ok(!p.forecastPoints.some((fp) => p.stations.some((s) => fp.members.includes(s.id))));
assert.match(p.geometryNote, /OpenStreetMap/); assert.match(p.geometryNote, /not surveyed/);
/* full OSM lines: GeoJSON [lon, lat] in OSM order; reversed when that order runs top to bottom */
for (const a of p.assets) {
  assert.ok(Array.isArray(a.line) && a.line.length >= 2 && a.line.every((c) => c.length === 2 && c[0] < -100 && c[1] > 39), `line for ${a.id}`);
  const b = loc(a.terminals[0]), t = loc(a.terminals[a.terminals.length - 1]), first = a.line[0], last = a.line[a.line.length - 1];
  const [lo, hi] = a.lineReversed ? [last, first] : [first, last];
  assert.deepEqual([lo[1], lo[0], hi[1], hi[0]], [b.lat, b.lon, t.lat, t.lon], `terminals are the line ends, bottom first (${a.id})`);
}
assert.equal(asset("osm-1332924725").lineReversed, false);
/* no included line is mapped top to bottom here, so check the converter's flag on a synthetic reversed way */
{ const { execFileSync } = require("child_process"), fs = require("fs"), os = require("os"), path = require("path");
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "rfp-")), w = (n, o) => fs.writeFileSync(path.join(d, n), JSON.stringify(o));
  w("osm.json", { fetchedAt: "2026-12-24T00:00Z", ways: [{ id: 1, tags: { aerialway: "chair_lift", name: "Synthetic" }, coords: [[-106.10, 39.47], [-106.09, 39.475], [-106.07, 39.48]] }], ends: { 1: { first: 3600, last: 3000 } } });
  w("cfg.json", { id: "s", name: "s", tz: "UTC", geometryNote: "synthetic", resortFigures: [], areas: [], stations: [], typeGroups: { chair_lift: "chair" }, inventory: {}, zones: [] });
  execFileSync("python3", [path.join(__dirname, "../tools/resort/osm_to_layout.py"), path.join(d, "osm.json"), path.join(d, "cfg.json"), path.join(d, "out.json")]);
  const s = JSON.parse(fs.readFileSync(path.join(d, "out.json"))), sp = R.plan(s, {}), a = sp.assets[0], b = sp.locations.find((l) => l.id === a.terminals[0]);
  assert.equal(a.lineReversed, true, "a way mapped top to bottom is flagged");
  assert.deepEqual([b.lon, b.lat], a.line[a.line.length - 1], "its bottom terminal is the line's last node");
  assert.equal(a.rise.ft, Math.round(600 * 3.28084)); } assert.equal(p.inventory.mappedLines, 35);
assert.deepEqual(Object.keys(p.excluded).sort(), ["1524991765", "1586659564"], "the two goods ways are excluded on purpose");

/* Perfect North: 14 OSM lift lines for a resort count of 15 (type count, not name match); base and summit share one HRRR and one NWS cell, so the models give one forecast for both */
const fn = require("./fixtures/resort/perfect-north.json"), pn = R.plan(fn.layout, fn.lookups), pl = (id) => pn.locations.find((l) => l.id === id);
for (const l of pn.locations) assert.equal(l.hrrr.key, fn.check.hrrrNearestByGribLatLon[l.id], `HRRR cell for ${l.id}`);
assert.deepEqual(pn.inventory.mappedByType, { chair: 5, carpet: 7, tow: 2 }); assert.equal(pn.inventory.mappedLines, 14); assert.equal(pn.inventory.resortLiftCount, 15);
assert.deepEqual(pn.counts, { locations: 30, hrrrCells: 2, nwsCells: 2 }, "30 locations need 4 requests");
const zb = pl("z-base"), zs = pl("z-summit");
assert.equal(zb.hrrr.key, zs.hrrr.key); assert.equal(zb.nws.key, zs.nws.key);
assert.ok(zb.sharedWith.hrrr.includes("z-summit"), "said out loud: base and summit share the cell");
assert.ok(zb.hrrr.diffFt > 0 && zs.hrrr.diffFt < 0, "the cell's ground sits between base and summit");
assert.ok(pn.assets.filter((a) => a.typeGroup === "chair").every((a) => a.rise && a.rise.kind === "dem" && a.rise.ft > 50 && a.rise.ft < 400));
assert.ok(pn.stations.every((s) => s.ageH != null));
assert.match(pn.inventory.note, /names not cross-checked/);
assert.deepEqual(pn.assets.filter((a) => a.flags.some((x) => /duplicate/.test(x))).map((a) => a.id).sort(), ["osm-1012568124", "osm-256851051", "osm-432397424", "osm-432397425"]);
assert.deepEqual(pn.assets.filter((a) => a.flags.some((x) => /tubing/.test(x))).map((a) => a.id).sort(), ["osm-1012568128", "osm-256851047"]);
assert.ok(pn.assets.every((a) => a.flags.every((x) => /Unconfirmed/.test(x))));
/* matchStations: which forecast point each station is compared with (time-free) */
const M = (st, pl0 = p) => R.matchStations(st, pl0);
const real = M(f.layout.stations).concat(R.matchStations(fn.layout.stations, pn));
assert.deepEqual(real.map((x) => [x.stationId, x.kind]), [["CPMC2", "snotel"], ["BKRC2", "dcp"], ["CCU", "anemometer"], ["CVG", "anemometer"], ["LUK", "anemometer"]], "SNOTEL and AWOS/ASOS kinds; others kept as given");
assert.ok(real.every((x) => x.flags.some((t) => /^station not on the mountain \(\d+(\.\d)? km/.test(t))), "every real nearby station is off the mapped mountain, and says so");
real.forEach((x) => assert.equal(x.elevGapFt, x.stationElevFt - x.match.cellElevFt, `${x.stationId}: gap is station minus cell ground`));
const p8 = p.locations.find((l) => l.id === "z-peak8"), p6 = p.locations.find((l) => l.id === "z-peak6");
assert.notEqual(p8.hrrr.key, p6.hrrr.key, "Peak 8 base and Peak 6 upper are in different HRRR cells");
const [on] = M([{ id: "syn-on", kind: "snotel", lat: p8.lat, lon: p8.lon, elevFt: p8.hrrr.gridElevFt + 420, band: "peak8" }]);
assert.deepEqual(on, { stationId: "syn-on", kind: "snotel", public: true, stationElevFt: p8.hrrr.gridElevFt + 420,
  match: { locationId: "z-peak8", band: "peak8", gridId: p8.hrrr.key, cellElevFt: p8.hrrr.gridElevFt }, elevGapFt: 420, distanceKm: 0, flags: [] }, "a station at its band: no flags, 420 ft above the cell ground");
const [cross] = M([{ id: "syn-cross", kind: "anemometer", public: false, lat: p6.lat, lon: p6.lon, elevFt: p8.hrrr.gridElevFt - 1500, band: "peak8" }]);
assert.equal(cross.match.locationId, "z-peak8"); assert.equal(cross.public, false);
assert.deepEqual(cross.flags, ["different forecast cell from the band it's compared with", "elevation gap over 1,000 ft (station 1,500 ft below the cell ground)"]);
const [near] = M([{ id: "syn-near", kind: "snotel", lat: p6.lat + 0.001, lon: p6.lon, elevM: 3500 }]);
assert.equal(near.match.locationId, "z-peak6", "no band: the nearest mapped zone"); assert.equal(near.stationElevFt, Math.round(3500 * 3.28084));
const [off] = M([{ id: "syn-off", kind: "snotel", lat: 39.62, lon: -105.95, elevFt: 11000 }]);
assert.ok(off.flags[0].startsWith("station not on the mountain ("), "a synthetic station 15 km away is off the mountain");
const [noLoc] = M([{ id: "syn-noloc", kind: "snotel", elevFt: 10000, band: "peak8" }]);
assert.equal(noLoc.match.locationId, "z-peak8"); assert.equal(noLoc.distanceKm, null); assert.deepEqual(noLoc.flags, ["station location not given"]);
const [badBand] = M([{ id: "syn-band", kind: "snotel", lat: p8.lat, lon: p8.lon, elevFt: 10000, band: "peak99" }]);
assert.equal(badBand.match.locationId, "z-peak8", "an unknown band falls back to the nearest zone"); assert.equal(badBand.match.band, "peak8", "and reports the zone it used"); assert.ok(badBand.flags.includes('no mapped location for band "peak99"'));
assert.deepEqual(real.map((x) => x.public), [true, null, true, true, true], "SNOTEL/AWOS/ASOS are public; a DCP that doesn't say is unknown");
assert.equal(M([{ id: "d", kind: "dcp", public: true }])[0].public, true); assert.equal(M([{ id: "s", kind: "snotel", public: false }])[0].public, false, "an explicit value wins");
assert.equal(near.match.band, "peak6", "no band given: the nearest zone's band");
assert.deepEqual(R.matchStations([], p), []); assert.ok(M([{ id: "x" }])[0].flags.includes("station elevation not given"));
assert.ok(!Object.keys(on).some((k) => /age|stale|last/i.test(k)), "time-free: no age fields");
console.log("ok - station matching (" + real.length + " real stations, 7 synthetic)");
console.log("ok - resort forecast points (" + pn.requests.length + " requests for " + pn.locations.length + " Perfect North locations)");
console.log("ok - resort forecast points (" + p.requests.length + " requests for " + p.locations.length + " locations)");
