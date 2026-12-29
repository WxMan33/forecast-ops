/* paid-export guard (assets/paid-export-guard.js): which briefings may be printed or exported as a paid brief */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const G = require("../assets/paid-export-guard.js");
let n = 0; const ok = (name, f) => { f(); n++; console.log("ok - " + name); };
const md = (provider, license, source) => ({ provenance: { provider, license, source } });
const res = (models, extra = {}, more = {}) => ({ ctx: {}, commercial: true, parts: { B: { models, extra } }, ...more });
const CLEAN = { nws_grid: md("NWS forecast grid", "public-domain", "nws_grid"), ncep_nbm_conus: md("NBM (Forecast Ops point file)", "public-domain", "nbm"), gefs: md("GEFS (Forecast Ops point file)", "public-domain", "gefs") };

ok("a commercial briefing from NWS and NOAA sources passes, every source listed", () => {
  const g = G.check(res(CLEAN, { hrrr_point: md("HRRR (Forecast Ops point file)", "public-domain", "hrrr") }));
  assert.equal(g.ok, true); assert.equal(g.profile, "commercial");
  assert.deepEqual(g.sources.map((s) => s.id), ["nws_grid", "ncep_nbm_conus", "gefs", "hrrr_point"]);
});
ok("an Open-Meteo model is refused, by provider, source or id, in the blend or in the extras", () => {
  for (const [models, extra] of [[{ ...CLEAN, gfs_seamless: md("Open-Meteo gfs_seamless", "non-commercial", "gfs_seamless") }, {}],
    [{ ...CLEAN, gfs_native: md("GFS", "public-domain", "open-meteo") }, {}], [CLEAN, { open_meteo_hrrr: md("HRRR", "public-domain", "hrrr") }]]) {
    const g = G.check(res(models, extra)); assert.equal(g.ok, false); assert.match(g.problems[0], /come from Open-Meteo, which isn't cleared for paid briefings$/);
  }
  assert.equal(G.refusal(G.check(res({ ...CLEAN, ncep_nbm_conus: md("Open-Meteo NBM", "non-commercial", "nbm") }))), "Not exported: the NBM values come from Open-Meteo, which isn't cleared for paid briefings.");
});
ok("a licence not cleared, or a model with no source record, is refused too", () => {
  assert.match(G.check(res({ ...CLEAN, x: md("Someone", "CC-BY-NC-4.0", "x") })).problems[0], /x values carry a CC-BY-NC-4.0 licence/);
  assert.match(G.check(res({ ...CLEAN, gfs_native: { h: {} } })).problems[0], /the GFS values have no source record/);
  const two = G.check(res({ a: { h: {} }, b: { h: {} } })); assert.equal(G.refusal(two), "Not exported: the a values have no source record (and 1 more).");
});
ok("not judged: the personal profile, samples; and nothing exports before the briefing loads", () => {
  const bad = { gfs_seamless: md("Open-Meteo", "non-commercial", "gfs_seamless") };
  assert.equal(G.check(res(bad, {}, { commercial: false })).profile, "personal");
  assert.equal(G.check(res(bad, {}, { sample: true })).profile, "sample");
  assert.equal(G.check(null).ok, false); assert.equal(G.check({ commercial: true }).ok, false);
});
ok("ws3's nits: no source at all is refused; Open-Meteo named only in the attribution is refused; CC BY needs its attribution", () => {
  assert.equal(G.refusal(G.check(res({}))), "Not exported: no forecast source was found for this briefing.");
  assert.equal(G.check({ ctx: {}, commercial: true }).ok, false, "no parts at all");
  const om = { provenance: { provider: "NBM", license: "public-domain", source: "nbm", attribution: "Data: Open-Meteo.com" } };
  assert.match(G.check(res({ ...CLEAN, ncep_nbm_conus: om })).problems[0], /NBM values come from Open-Meteo/);
  const ec = (attribution) => ({ provenance: { provider: "ECMWF", license: "CC-BY-4.0", source: "ifs", ...(attribution ? { attribution } : {}) } });
  assert.equal(G.check(res({ ...CLEAN, ifs: ec("© ECMWF") })).ok, true, "ECMWF open data with its attribution passes");
  assert.match(G.check(res({ ...CLEAN, ifs: ec(null) })).problems[0], /ifs values are CC BY but carry no attribution/);
});
console.log(`${n} checks passed`);
