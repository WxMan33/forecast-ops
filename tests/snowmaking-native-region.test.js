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
  A.match(R.nativeAnswers({ ...FILE, stats: { ...FILE.stats, errorCount: 3 } }, POINTS, NOW).why, /failed to download \(3 file errors\)/, "a partly throttled run is not used");
  A.match(R.nativeAnswers({ ...FILE, unavailableHours: { precipitation: [7, 8] } }, POINTS, NOW).why, /1 field with missing hours/);
  A.match(R.nativeAnswers({ ...FILE, unavailableHours: { wind_u_10m: [7], ice_pellets_flag: [9] } }, POINTS, NOW).why, /2 fields with missing hours/);
  A.ok(R.nativeAnswers({ ...FILE, unavailableHours: { visibility: [40, 41], cape: [3] } }, POINTS, NOW).answers, "a by-design gap in a field this tab doesn't read is fine");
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
test("only an HRRR file is used, and the licence is never assumed: none or an unknown one is refused on commercial", () => {
  A.match(R.nativeAnswers({ ...FILE, model: "rrfs" }, POINTS, NOW).why, /RRFS, not HRRR/);
  A.match(R.nativeAnswers({ ...FILE, model: undefined }, POINTS, NOW).why, /not HRRR/);
  const noLic = { ...FILE }; delete noLic.license;
  A.ok(R.nativeAnswers(noLic, POINTS, NOW).answers, "personal: a file without a licence is still read");
  A.equal(R.nativeAnswers(noLic, POINTS, NOW).answers[0].source.license, null, "and its payloads say none, not public-domain");
  A.match(R.nativeAnswers(noLic, POINTS, NOW, { commercial: true }).why, /states no licence/);
  A.match(R.nativeAnswers({ ...FILE, license: "CC-BY-NC-4.0" }, POINTS, NOW, { commercial: true }).why, /CC-BY-NC-4.0.*commercial/);
  A.ok(R.nativeAnswers(FILE, POINTS, NOW, { commercial: true }).answers, "public-domain HRRR is used on commercial"); });
/* load() with a stand-in OpsData: which requests it makes on each profile */
async function loadWith({ commercial, file, search = "" }) {
  const asked = [], D = { commercial, getJSON: async (u) => { asked.push(String(u)); if (u === R.NATIVE) { if (!file) throw new Error("404"); return file; } return [] ; }, loadModelMeta: async () => ({}) };
  const w = { SnowmakingCore: C, OpsData: D, SnowmakingCases: {} }; vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../assets/snowmaking-region.js"), "utf8"), { window: w, document: {}, location: { search }, console, Date: class extends Date { static now() { return NOW; } }, URLSearchParams });
  let out, err; try { out = await w.SnowmakingRegion.load({ sites: [{ id: "a", ...SITES[0] }, { id: "b", ...SITES[1] }] }); } catch (e) { err = e; }
  return { asked, out, err, om: asked.filter((u) => /open-meteo\.com/.test(u)).length };
}
test("parity S7: a wind gap in any point's quality refuses the Region file, as on the resort screen", () => {
  const f = JSON.parse(JSON.stringify(FILE)); f.points[40].members.deterministic.quality = { wind_speed_10m: { upstream_unavailable: [3] } };
  const r = R.nativeAnswers(f, POINTS, NOW); A.equal(r.answers, undefined); A.match(r.why, /part of the HRRR run failed to download \(wind missing at 1 point-hour\)/);
  f.points[40].members.deterministic.quality = { wind_speed_10m: { na: [0] } }; A.ok(R.nativeAnswers(f, POINTS, NOW).answers, "na doesn't count"); });
(async () => {
  const a = await loadWith({ commercial: true, file: FILE }); A.ok(a.out && a.out.native, String(a.err)); A.equal(a.om, 0);
  const b = await loadWith({ commercial: true, file: null }); A.match(String(b.err), /Native NOAA data unavailable/); A.equal(b.om, 0, "commercial, no file: no Open-Meteo request");
  const c = await loadWith({ commercial: undefined, file: null }); A.match(String(c.err), /Native NOAA data unavailable/); A.equal(c.om, 0, "no profile named, no file: unavailable, no Open-Meteo request");
  const c1 = await loadWith({ commercial: false, file: null, search: "?site=region" }); A.equal(c1.om, 0, "personal by default, no opt-in in the URL: no Open-Meteo request");
  const c2 = await loadWith({ commercial: undefined, file: null, search: "?site=region&data=personal" }); A.equal(c2.om, 1, "explicit private opt-in (?data=personal), no file: the labelled Open-Meteo fallback");
  const c3 = await loadWith({ commercial: true, file: null, search: "?data=personal" }); A.equal(c3.om, 0, "the commercial profile ignores the opt-in");
  const c4 = await loadWith({ commercial: undefined, file: null, search: "?data=personalx" }); A.equal(c4.om, 0, "only the exact opt-in counts");
  const d = await loadWith({ commercial: true, file: { ...FILE, model: "gfs" } }); A.equal(d.om, 0); A.match(String(d.err), /not HRRR/);
  console.log("PASS load(): native on both profiles; with no usable file, no Open-Meteo request unless the URL opts in with ?data=personal (never on commercial)"); n++;
  console.log(`ok - ${n} native region checks`);
})().catch((e) => { console.error(e); process.exit(1); });
