/* Shared site, zone and band IDs across Snowmaking, Mountain Operations, the shift board and the Resort map
   (forecast-ops #225: "share product foundations through site/zone IDs"). Contract only, no linking: see
   docs/resort/shared-ids.md. node tests/shared-ids.test.js */
"use strict";
const A = require("assert"), fs = require("fs"), path = require("path");
const root = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const R = require("../assets/resort-core.js"), P = require("../assets/resort-forecast-points.js"), C = require("../assets/snowmaking-core.js");
const M = require("../assets/mountain-cases.js"), B = require("../assets/shift-board-core.js");
let n = 0; const test = (name, fn) => { fn(); n++; console.log("PASS " + name); };
const BANDS = ["base", "mid", "summit"];

/* the site keys each page uses (the pages are browser scripts, so their key lists are read from the source) */
const smSites = [...read("assets/snowmaking.js").match(/const SITES = \[([\s\S]*?)\];/)[1].matchAll(/\bid: "([a-z0-9-]+)"/g)].map((m) => m[1]);
const rmSrc = read("assets/resort.js"), rmBlock = rmSrc.slice(rmSrc.indexOf("const RESORTS = {"), rmSrc.indexOf("const resortId"));
const rmSites = [...rmBlock.matchAll(/^\s{4}"?([a-z0-9-]+)"?: \{/gm)].map((m) => m[1]);
const dataSites = fs.readdirSync(path.join(root, "assets/resort-data")).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, "")).sort();

test("site keys: every Resort map site has a data file and the reverse; Perfect North is the same key in Snowmaking", () => {
  A.deepStrictEqual([...rmSites].sort(), dataSites);
  A.ok(smSites.length >= 2 && smSites.every((id) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)), JSON.stringify(smSites));
  A.ok(smSites.includes("perfect-north") && rmSites.includes("perfect-north"));
});
test("layout.id is an explicit alias: <site key>-osm names the OpenStreetMap layout; the resort record takes the site key", () => {
  for (const id of dataSites) {
    const j = JSON.parse(read(`assets/resort-data/${id}.json`));
    A.strictEqual(j.layout.id, `${id}-osm`, `${id}: layout.id`);
    A.strictEqual(R.fromPlan(j.layout, P.plan(j.layout, j.lookups), { id }).id, id, `${id}: record id`);
  }
});
test("Resort map zone IDs are unique, lower-case IDs within each site; Perfect North's zones are its base and summit bands", () => {
  for (const id of dataSites) {
    const z = JSON.parse(read(`assets/resort-data/${id}.json`)).layout.locations.filter((l) => l.kind === "zone").map((l) => l.zoneId || l.id);
    A.strictEqual(new Set(z).size, z.length, `${id}: ${z}`);
    A.ok(z.every((x) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(x)), `${id}: ${z}`);
  }
  const pn = JSON.parse(read("assets/resort-data/perfect-north.json")).layout.locations.filter((l) => l.kind === "zone").map((l) => l.zoneId);
  A.deepStrictEqual(pn, ["base", "summit"]); // Perfect North's map zones are its elevation bands
});
test("bands: Snowmaking zones, the shift board and Mountain Operations use the same three band IDs", () => {
  A.deepStrictEqual(M.AREA.bands.map((b) => b.id), BANDS);
  A.deepStrictEqual(C.cleanZones(BANDS.map((band, i) => ({ id: "z" + i, band }))).map((z) => z.band), BANDS);
  A.strictEqual(C.cleanZones([{ id: "x", band: "upper" }])[0].band, "", "an unknown band is dropped, not guessed");
  A.ok(C.cleanZones().every((z) => BANDS.includes(z.band)));
  A.ok(B.SAMPLE.zones.length && B.SAMPLE.zones.every((z) => BANDS.includes(z.band)), JSON.stringify(B.SAMPLE.zones));
});
test("a Snowmaking event names its site by the shared key", () => {
  const E = require("../assets/snowmaking-events.js");
  const keep = { source: { kind: "snowmaking", resort: "perfect-north" } }, other = { source: { kind: "snowmaking", resort: "perfect-north-osm" } };
  const ok = (e) => E.forResort([e], "perfect-north", Date.now(), { event: { hasSlots: () => true, validate: () => [], windows: () => [{ key: "all", startMs: Date.now() + 1e6, endMs: Date.now() + 2e6 }] } }).length;
  A.strictEqual(ok(keep), 1); A.strictEqual(ok(other), 0);
});
test("Perfect North: the Snowmaking brief's forecast point is the model cell every chair on the Resort map reads", () => {
  // The brief says "Zones share one forecast point"; the map's lift card gives each terminal's cell. If they parted, the
  // brief's usable hours and the map's lift weather would describe different ground.
  const pt = read("assets/snowmaking.js").match(/id: "perfect-north"[^}]*?lat: ([\d.-]+), lon: ([\d.-]+)/);
  const cell = P.hrrrCell(+pt[1], +pt[2]).key;
  const j = JSON.parse(read("assets/resort-data/perfect-north.json")), chairs = P.plan(j.layout, j.lookups).assets.filter((a) => a.type === "chair_lift");
  A.strictEqual(chairs.length, 5);
  for (const a of chairs) A.deepStrictEqual(a.hrrrCells, [cell], a.name);
});
console.log(n + " passed");
