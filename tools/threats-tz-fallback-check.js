/* Threat Map: a venue's time zone when the NWS point record fails. The page must take the nearest county's zone from its
   own files (county-labels.json + county-tz.json), split Gulf County, FL by its line, fall back to the longitude offset
   outside the U.S. and say so in the footer, and make no Open-Meteo request (or any other outside time-zone lookup).
   Serves this checkout on a local port; every outside request is recorded and refused, and api.weather.gov/points
   answers 500.
   Usage: node tools/threats-tz-fallback-check.js */
"use strict";
const http = require("http"), fs = require("fs"), path = require("path");
const { chromium } = require("playwright");
const ROOT = path.resolve(__dirname, ".."), TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
let pass = 0, fail = 0; const ok = (c, msg, extra) => { console.log(`${c ? "PASS" : "FAIL"} ${msg}${extra ? ` (${extra})` : ""}`); c ? pass++ : fail++; };

const server = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/+/, "") || "index.html");
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": TYPES[path.extname(p)] || "application/octet-stream" }); fs.createReadStream(p).pipe(res);
});

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const host = `http://127.0.0.1:${server.address().port}`, b = await chromium.launch();
  const VENUES = [
    { lat: 39.1031, lon: -84.512, name: "Test venue, Cincinnati, OH", want: "America/New_York", approx: false }, // CVG
    { lat: 39.7392, lon: -104.9903, name: "Test venue, Denver, CO", want: "America/Denver", approx: false },
    { lat: 29.812, lon: -85.303, name: "Test venue, Port St. Joe, FL", want: "America/New_York", approx: false }, // split Gulf County: Eastern part
    { lat: 30.113, lon: -85.2, name: "Test venue, Wewahitchka, FL", want: "America/Chicago", approx: false }, // and its Central part
    { lat: 43.6532, lon: -79.3832, name: "Test venue, Toronto, ON", want: "Etc/GMT+5", approx: true }, // no U.S. county: longitude, approximate
  ];
  try {
    for (const V of VENUES) {
      const p = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage(), outside = [], points = [], local = [];
      await p.route(/.*/, (r) => {
        const u = new URL(r.request().url());
        if (u.hostname === "127.0.0.1") { local.push(u.pathname); return r.continue(); }
        outside.push(u.href);
        if (u.hostname === "api.weather.gov" && u.pathname.startsWith("/points/")) { points.push(u.href); return r.fulfill({ status: 500, contentType: "application/json", body: '{"title":"test outage"}' }); }
        return r.abort();
      });
      const errors = []; p.on("pageerror", (e) => errors.push(e.message));
      await p.goto(`${host}/threats.html?lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}`, { waitUntil: "domcontentloaded", timeout: 60000 });
      const got = await p.waitForFunction((w) => { const v = window.__threats && window.__threats.venue; return v && v.tz === w ? { tz: v.tz, approx: !!v.tzApprox } : false; }, V.want, { timeout: 45000 })
        .then((h) => h.jsonValue()).catch(() => p.evaluate(() => { const v = window.__threats && window.__threats.venue; return v ? { tz: v.tz, approx: !!v.tzApprox } : null; }));
      await p.waitForTimeout(1500); // let any late lookup show itself
      const foot = await p.evaluate(() => document.body.textContent), om = outside.filter((u) => /open-meteo\.com/.test(u)), place = V.name.replace(/^Test venue, /, "");
      ok(points.length > 0, `${place}: the NWS point lookup was asked and failed`, `${points.length} request(s)`);
      ok(got && got.tz === V.want && got.approx === V.approx, `${place}: zone ${V.want}${V.approx ? ", approximate" : ""}`, `got ${got ? got.tz + (got.approx ? " approximate" : "") : "none"}`);
      ok(local.includes("/assets/geo/county-tz.json"), `${place}: read our own county time-zone table`);
      ok(om.length === 0, `${place}: no Open-Meteo request of any kind`, om.length ? om.slice(0, 2).join(" ") : "0");
      ok(/approximate: the venue's time zone couldn't be looked up/.test(foot) === V.approx, `${place}: the footer ${V.approx ? "says" : "doesn't say"} the zone is approximate`);
      ok(!errors.length, `${place}: no page error`, errors.slice(0, 2).join(" | "));
      await p.context().close();
    }
  } finally { await b.close(); server.close(); }
  console.log(fail ? `${fail} failed, ${pass} passed` : `all ${pass} tz-fallback checks passed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
