/* The live test may skip its thunder or winter block only when EVERY request in it was refused (network error or
   HTTP 429). Built from the site's own loaders (buildModels/buildEnsemble) with the errors fetchModel throws, so the
   failure records are the real ones. Also checks that live.test.js skips nothing but NWS (since I-5 it asks Open-Meteo nothing). */
const fs = require("fs");
const path = require("path");
const C = require("../assets/ops-core.js");
const D = require("../assets/ops-data.js");
const { allRefused, refused, outageWhy } = require("./live-outage.js");
let fails = 0, checks = 0;
const ok = (cond, msg) => { checks++; if (!cond) { fails++; console.log("FAIL " + msg); } };
/* the errors fetchModel throws (assets/ops-data.js getJSON/fetchModel) */
const netErr = () => { const e = new Error("network error: fetch failed"); e.timeout = false; return e; };
const httpErr = (s) => { const e = new Error(`HTTP ${s}`); e.httpStatus = s; e.retryAfter = null; return e; };
const timeoutErr = () => { const e = new Error("timed out"); e.timeout = true; return e; };
const rej = (e) => ({ status: "rejected", reason: e });
const ful = () => ({ status: "fulfilled", value: { hourly: { time: [] }, daily: { time: [] } } }); /* a response arrived, with no data */
const cases = [
  ["every request a network error", () => netErr(), true],
  ["every request HTTP 429", () => httpErr(429), true],
  ["network errors and 429s mixed", (i) => (i % 2 ? netErr() : httpErr(429)), true],
  ["one model answered (empty response), the rest refused", (i) => (i === 0 ? null : netErr()), false],
  ["one model HTTP 500, the rest refused", (i) => (i === 0 ? httpErr(500) : netErr()), false],
  ["one model HTTP 503, the rest 429", (i) => (i === 0 ? httpErr(503) : httpErr(429)), false],
  ["one model timed out, the rest refused", (i) => (i === 0 ? timeoutErr() : netErr()), false],
  ["every request HTTP 400 (our bad request: must fail, not skip)", () => httpErr(400), false],
];
for (const [label, spec, build] of [["thunder", C.config.thunder, D.buildModels], ["winter", C.config.winter, D.buildEnsemble]]) {
  for (const [name, mk, want] of cases) {
    const outcomes = Object.fromEntries(spec.models.map((m, i) => { const e = mk(i); return [m.id, e ? rej(e) : ful()]; }));
    let R; try { R = build(spec, outcomes); } catch (e) { ok(false, `${label} ${name}: loader built a result (${e.message})`); continue; }
    ok(allRefused(R) === want, `${label} ${name}: ${want ? "skipped as an outage" : "keeps the full check"}`);
    if (want) ok(spec.models.every((m) => outageWhy(R).includes(m.id)), `${label} ${name}: the skip names every refused model`);
  }
  ok(!allRefused({ status: {}, failures: {} }), `${label}: no requests at all is not an outage`);
}
ok(refused({ status: 429 }) && refused({ status: null, error: "network error: fetch failed" }) && !refused({ status: null, error: "timed out" }) && !refused({ status: 503 }) && !refused(undefined), "refused(): only HTTP 429 or a network error");
/* live.test.js asks Open-Meteo nothing since I-5 (heads-up#84; the commercial profile, tests/live-commercial.test.js), so
   its thunder and winter blocks no longer have an Open-Meteo outage to gate: they run on our point files every time. The
   same rule still holds there: a skip can never hide a failed check. The only block it may skip is NWS, and only when the
   NWS point forecast didn't load; the checks that replaced the Open-Meteo ones are still there */
const src = fs.readFileSync(path.join(__dirname, "live.test.js"), "utf8");
const skipsAt = [...src.matchAll(/providerDown\(([^\n]*)/g)].map((m) => m[1]).filter((a) => !/^what, cond, why/.test(a));
ok(skipsAt.length === 1 && /^`NWS at \$\{PL\.name\}`, !NW\.ok, NW\.reason\)/.test(skipsAt[0]), `live.test.js: the only skip is NWS not loading (${skipsAt.length}: ${skipsAt.join(" | ").slice(0, 160)})`);
ok(!/allRefused|open-meteo\.com\/v1|loadModels\(|loadEnsemble\(/.test(src.replace(/\/\*[\s\S]*?\*\//g, "")), "live.test.js: no Open-Meteo loader or outage gate left in its code");
for (const msg of ["thunder: CAPE from at least 2 point sources", "thunder: NBM thunder chance read at this site", "winter daily: GEFS 20+ and ECMWF ENS 40+ members", "winter: NBM and HRRR point files used", "blend gefs: ensemble members load", "blend ecmwf_ens: ensemble members load"])
  ok(src.includes(msg), `live.test.js still checks "${msg}"`);
console.log(fails ? `${fails}/${checks} live-outage checks failed` : `ok - ${checks} live-outage checks passed`);
process.exit(fails ? 1 : 0);
