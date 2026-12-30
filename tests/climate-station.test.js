/* Climate station choice (assets/climate-station.js): the rule, on synthetic candidates. Live station IDs are
   checked by the signed-out preview check against NWS and RCC-ACIS. */
"use strict";
const assert = require("assert"), CS = require("../assets/climate-station.js");
let n = 0; const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; }, ok = (c, m) => { assert(c, m); n++; };
const c = (faa, office, km, thr = false, extra = {}) => ({ faa, name: faa, office, km, cli: true, obsOk: true, normalsOk: true, thr: thr ? { sid: faa + "thr", name: faa + " threaded record", since: 1871 } : null, ...extra });
/* Carmel: Eagle Creek (EYE) is nearer, but Indianapolis (IND, threaded city record) is within 50 km */
eq(CS.choose("IND", [c("EYE", "IND", 23), c("IND", "IND", 31, true), c("MIE", "IND", 70)]).station.faa, "IND", "the market's primary site wins within 50 km");
/* Muncie: its own reporting site, not Fort Wayne (nearer but another office) and not Indianapolis (92 km) */
const m = CS.choose("IND", [c("MIE", "IND", 5), c("FWA", "IWX", 88, true), c("IND", "IND", 92, true)]);
eq(m.station.faa, "MIE", "beyond 50 km the nearest site in the office area");
ok(/no threaded city record/.test(m.missing.join(" ")), "a missing threaded record is stated");
eq(CS.choose("IND", [c("FWA", "IWX", 20, true), c("IND", "IND", 60, true)]).station.faa, "IND", "a nearer site in another office is not used");
/* nothing usable in the office area: nearest outside, and say so */
const o = CS.choose("XYZ", [c("AAA", "ABC", 40, true), c("BBB", "DEF", 80, true)]);
eq(o.station.faa, "AAA", "fallback: nearest usable site outside the area"); ok(/outside it/.test(o.missing.join(" ")), "…with the reason");
/* unusable data is skipped */
eq(CS.choose("IND", [c("EYE", "IND", 5, false, { normalsOk: false }), c("IND", "IND", 60, true)]).station.faa, "IND", "a site without normals is skipped");
eq(CS.choose("IND", [c("EYE", "IND", 5, false, { cli: false }), c("IND", "IND", 60, true)]).station.faa, "IND", "a site without an NWS daily climate report is skipped");
eq(CS.choose("IND", []).station, null, "nothing found: no station, never a guess");
eq(CS.keyOf({ lat: 39.97841, lon: -86.11801 }), "39.98,-86.12", "cache key from the point");

/* live resolution with a stand-in for NWS and RCC-ACIS: a check that got no answer is never "no usable data" */
(async () => {
  const SITES = [{ faa: "IND", ll: [-86.2944, 39.7253], thr: true }, { faa: "EYE", ll: [-86.2953, 39.8255] }];
  const fake = (fail = {}) => async (url, opt) => {
    const body = opt && opt.body ? JSON.parse(opt.body) : null, path = url.replace(/^https:\/\/[^/]+/, "");
    if (/^\/points\//.test(path)) return { properties: { gridId: "IND" } };
    if (path === "/StnMeta" && body.bbox) return { meta: SITES.map((x) => ({ name: x.faa, sids: [`9${x.faa} 1`, `${x.faa} 3`], ll: x.ll })) };
    if (path === "/StnMeta") return fail.thr || { meta: SITES.filter((x) => x.thr).map((x) => ({ name: x.faa, sids: [`${x.faa}thr 9`], valid_daterange: [["1871-01-01", "2026-12-29"]] })) };
    const cli = /location=([A-Z]+)/.exec(path); if (cli) return fail.cli && fail.cli[cli[1]] || { "@graph": [{ issuingOffice: "KIND" }] };
    if (path === "/StnData") return fail.data && fail.data[body.sid] || { data: Array.from({ length: 9 }, (_, i) => [`2026-12-${10 + i}`, "40", "38"]), meta: { valid_daterange: [["1940-01-01", "2026-12-29"]] } };
    throw new Error("unexpected " + url);
  };
  const pt = { lat: 39.7684, lon: -86.1581 };
  const good = await CS.resolve(pt, { fetchJSON: fake() });
  eq([good.station && good.station.faa, !!good.error], ["IND", false], "all checks answered: IND, not an error");
  const down = await CS.resolve(pt, { fetchJSON: fake({ data: { IND: { error: "HTTP 503" }, EYE: { error: "no response after 15 s" } } }) });
  eq([down.station, down.error], [null, true], "RCC-ACIS daily data unanswered for every candidate: no station, and an error (not \"no usable station\")");
  ok(/could be checked/.test(down.missing[0]) && /Try again/.test(down.missing[0]) && !/No usable/.test(down.missing.join(" ")), "…saying the checks got no answer, never \"no usable station\"");
  const part = await CS.resolve(pt, { fetchJSON: fake({ cli: { IND: { error: "HTTP 429" } } }) });
  eq([part.station && part.station.faa, part.error], ["EYE", true], "one candidate's NWS check unanswered: the station shown is marked an error, so it is not kept");
  eq((await CS.resolve(pt, { fetchJSON: fake({ thr: { error: "HTTP 502" } }) })).error, true, "threaded-record lookup unanswered: an error");
  /* the 14-day cache keeps only answered results */
  const mem = new Map(); globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const r1 = await CS.forPoint(pt, { fetchJSON: fake({ data: { IND: { error: "HTTP 503" }, EYE: { error: "HTTP 503" } } }) });
  eq([r1.error, mem.size], [true, 0], "a failed lookup is not cached");
  const r2 = await CS.forPoint(pt, { fetchJSON: fake() });
  eq([r2.station.faa, mem.size], ["IND", 1], "the next visit looks again and keeps the answered result");
  console.log(`ok - ${n} climate station checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
