// Snowmaking Region on native NOAA points: the tab's loader logic on a real HRRR run (2026-12-26 18Z) over the region grid.
// Run with: node tests/snowmaking-native-region.test.js
const A = require("node:assert/strict"), fs = require("fs"), path = require("path"), vm = require("vm");
const C = require("../assets/snowmaking-core.js");
let n = 0; const test = (s, f) => { f(); console.log("PASS " + s); n++; };
const FILE = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/snowmaking/hrrr-region-2026122618.json"), "utf8"));
// load the browser module with just what it touches at definition time
const win = { SnowmakingCore: C, OpsData: {}, SnowmakingCases: {} }; vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../assets/snowmaking-region.js"), "utf8"), { window: win, document: {}, console });
const R = win.SnowmakingRegion, SITES = [{ lat: 39.14717, lon: -84.88726 }, { lat: 40.67253, lon: -82.50079 }];
const POINTS = [...C.grid(R.BOX), ...SITES], NOW = Date.parse("2026-12-26T21:00:00Z");

test("native file: every cell and both demo points are found; payloads are fo-point/1 in canonical units", () => {
  const r = R.nativeAnswers(FILE, POINTS, NOW);
  A.ok(r.answers, r.why); A.equal(r.answers.length, 92);
  const p = r.answers[0]; A.equal(p.schema, "fo-point/1"); A.equal(p.times.length, 49);
  A.deepEqual(Object.fromEntries(Object.entries(p.fields).map(([k, f]) => [k, f.units])),
    { temperature_2m: "degC", dew_point_2m: "degC", wind_speed_10m: "m/s", wind_gusts_10m: "m/s", precipitation: "mm", surface_pressure: "hPa", ptype: "category" });
  const raw = FILE.points[0].members.deterministic.hourly;
  A.equal(FILE.units.surface_pressure, "hPa", "the point layer writes hPa"); A.equal(p.fields.surface_pressure.values[0], raw.surface_pressure[0]);
  const pa = R.payload({ ...FILE, units: { ...FILE.units, surface_pressure: "Pa" } }, { ...FILE.points[0], members: { deterministic: { hourly: { surface_pressure: [97300] } } } });
  A.equal(pa.fields.surface_pressure.values[0], 973, "Pa is also read, as hPa");
  A.ok(Math.abs(p.fields.wind_speed_10m.values[1] - raw.wind_speed_10m[1] / 1.943844) < 1e-9, "kn → m/s"); });
test("native file refused, with the reason, when stale, foreign, incomplete or lacking a field", () => {
  A.match(R.nativeAnswers(FILE, POINTS, Date.parse("2026-12-27T07:00:00Z")).why, /13 h old/);
  A.match(R.nativeAnswers(FILE, POINTS, Date.parse("2026-12-26T17:00:00Z")).why, /h old|unknown/, "a cycle in the future is not used");
  A.match(R.nativeAnswers({ schema: 1 }, POINTS, NOW).why, /not a point-layer file/);
  A.match(R.nativeAnswers(FILE, [...POINTS, { lat: 30, lon: -90 }], NOW).why, /every cell/);
  const noP = JSON.parse(JSON.stringify(FILE)); delete noP.units.surface_pressure;
  A.match(R.nativeAnswers(noP, POINTS, NOW).why, /lacks surface_pressure/, "no wet bulb without pressure: refused rather than guessed"); });
test("tonight scored from HRRR: every cell has a status, no cell unavailable, the run's rain and snow are typed", () => {
  const r = R.nativeAnswers(FILE, POINTS, NOW), data = { points: POINTS, cells: 90, answers: r.answers, now: Math.floor(NOW / C.H) * C.H, live: true };
  const out = R.score(data, C.DEMO_PROFILE, "America/New_York"), counts = {};
  out.cells.forEach((c) => (counts[c.status] = (counts[c.status] || 0) + 1));
  A.equal(out.cells.length, 90); A.equal(counts.unavailable || 0, 0, JSON.stringify(counts)); A.equal(out.sites.length, 2);
  const kinds = new Set(r.answers.flatMap((p) => C.classify(C.hourStarting(C.hoursFromPoint(p)), C.DEMO_PROFILE).map((h) => h.precip)));
  for (const k of ["none", "rain", "snow"]) A.ok(kinds.has(k), `HRRR's own types reach the classifier (${[...kinds]})`);
  console.log("   tonight:", JSON.stringify(counts), "| sites:", out.sites.map((s) => `${s.status} ${s.longest}h min ${s.minWbF != null ? s.minWbF.toFixed(1) : "–"}°F`).join(", ")); });
test("wet bulb from HRRR's own pressure, not sea level: a 975 hPa cell is colder than the same air at 1013", () => {
  const p = R.nativeAnswers(FILE, POINTS, NOW).answers[0], h = C.hoursFromPoint(p)[3];
  A.ok(h.pressureHpa > 900 && h.pressureHpa < 1050, String(h.pressureHpa));
  A.ok(C.wetBulbF(h.tempF, h.rh, h.pressureHpa) <= C.wetBulbF(h.tempF, h.rh, 1013.25) + 1e-9); });
console.log(`ok - ${n} native region checks`);
