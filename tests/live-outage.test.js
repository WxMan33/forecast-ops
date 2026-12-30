/* The live test may skip its thunder or winter block only when EVERY request in it was refused (network error or
   HTTP 429). Built from the site's own loaders (buildModels/buildEnsemble) with the errors fetchModel throws, so the
   failure records are the real ones. Also checks that live.test.js gates both blocks on this rule and nothing looser. */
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
/* live.test.js: both blocks gated on allRefused, the old checks unchanged inside */
const src = fs.readFileSync(path.join(__dirname, "live.test.js"), "utf8");
ok(/require\("\.\/live-outage\.js"\)/.test(src), "live.test.js uses tests/live-outage.js");
ok(/providerDown\([^\n]*thunder[^\n]*allRefused\(T\)[^\n]*\n\s*else \{\n\s*ok\(Object\.keys\(T\.models\)\.length >= 3, "thunder: at least 3 models"\)/.test(src), "live.test.js: thunder skips only on allRefused(T), then runs the unchanged checks");
ok(/providerDown\([^\n]*winter[^\n]*allRefused\(W\)[^\n]*\n\s*else \{\n\s*ok\(\(counts\.gfs025 \|\| 0\) >= 20, "winter: GEFS returns 20\+ members"\)/.test(src), "live.test.js: winter skips only on allRefused(W), then runs the unchanged checks");
for (const msg of ['"thunder: at least 3 models"', '"winter: GEFS returns 20+ members"', '"winter: ECMWF ENS returns 40+ members"', "thunder: CAPE in J/kg range", '"winter: some members cover the first 72 h completely"'])
  ok(src.includes(msg), `live.test.js still checks ${msg}`);
console.log(fails ? `${fails}/${checks} live-outage checks failed` : `ok - ${checks} live-outage checks passed`);
process.exit(fails ? 1 : 0);
