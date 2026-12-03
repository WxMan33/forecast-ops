/* River gauge failure handling (Phase 3). Gauges are fetched only in live mode, around flood warnings in view, so this test adds ONE
   SYNTHETIC, clearly labelled Flood Warning ("(TEST REPLAY)", testreplay=gauge-failure) on the Ohio River at Cincinnati to the live
   /alerts/active answer, then serves the NOAA NWPS gauge feed three ways:
     ok:    real gauges (the page should draw them and list the river gauge section)
     abort: network failure       503: server error
   Checks, desktop and a 390 px phone: on failure the page must not claim gauges are below flood stage or absent; the gauge source
   must be flagged (not responding / status unknown) on the page; nothing breaks (page errors).
   Usage: node tools/threats-gauge-failure-check.js https://<host> [outDir] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/gauge-failure-check");
if (!HOST) { console.error("usage: node tools/threats-gauge-failure-check.js https://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const raw = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "tests", "fixtures", "threats", "nws-archive-kmtr-to-w-0003.json"), "utf8")), f0 = raw.features ? raw.features[0] : raw;
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "+00:00"), vt = (ms) => new Date(ms).toISOString().slice(2, 16).replace(/[-:]/g, "") + "Z";
function floodWarning(now) {
  const P = JSON.parse(JSON.stringify(f0.properties)), end = now + 30 * 3600e3; P.id = "urn:oid:test-replay.FL9101"; P["@id"] = "https://api.weather.gov/alerts/" + P.id; P.event = "Flood Warning";
  P.sent = P.effective = P.onset = iso(now - 30 * 60e3); P.expires = P.ends = iso(end); P.senderName = "NWS Wilmington OH"; P.severity = "Severe";
  P.parameters = { ...P.parameters, eventEndingTime: [iso(end)], VTEC: ["/O.NEW.KILN.FL.W.9101." + vt(now - 30 * 60e3) + "-" + vt(end) + "/"], AWIPSidentifier: ["FLSILN"] };
  for (const k of ["tornadoDetection", "tornadoDamageThreat", "maxHailSize", "maxWindGust"]) delete P.parameters[k];
  P.headline = "Flood Warning (TEST REPLAY) issued by NWS Wilmington OH"; P.description = "TEST REPLAY. Synthetic Flood Warning for testing; not issued by the NWS."; P.instruction = "TEST REPLAY.";
  P.areaDesc = "Ohio River at Cincinnati (test area)"; P.geocode = { SAME: [], UGC: [] }; P.affectedZones = [];
  const g = { type: "Polygon", coordinates: [[[-84.85, 39.0], [-84.3, 39.0], [-84.3, 39.2], [-84.85, 39.2], [-84.85, 39.0]]] };
  return { type: "Feature", id: P["@id"], geometry: g, properties: P };
}
const results = []; let fails = 0;
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); if (!ok) fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 900))); };
const passNotice = async (p) => { if (/External Content Notice/.test(await p.title().catch(() => ""))) { await Promise.all([p.waitForNavigation({ timeout: 60000 }).catch(() => {}), p.getByText("Open the page", { exact: false }).first().click()]); } };
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET, OPTIONS", "access-control-expose-headers": "*" };
async function open(b, dev, mode) {
  const ctx = await b.newContext(dev === "phone" ? { ...devices["iPhone 13"] } : { viewport: { width: 1440, height: 900 } }), p = await ctx.newPage(), errs = []; let gaugeReq = 0;
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 160)));
  await p.addInitScript(() => { try { localStorage.setItem("ops_theme", JSON.stringify("dark")); } catch (e) { /* none */ } });
  await p.route(/\/alerts\/active/, (r) => r.request().method() === "OPTIONS" ? r.fulfill({ status: 204, headers: CORS }) :
    r.fulfill({ status: 200, headers: { "content-type": "application/geo+json", ...CORS, "x-upstream-fetched-at": new Date().toISOString(), "x-forecast-ops-cache": "miss" }, body: JSON.stringify({ type: "FeatureCollection", features: [floodWarning(Date.now())], updated: new Date().toISOString() }) }));
  await p.route(/nwps\/v1\/gauges\?/, (r) => { gaugeReq++; return mode === "ok" ? r.continue() : mode === "503" ? r.fulfill({ status: 503, headers: { "content-type": "application/json", ...CORS }, body: '{"error":"unavailable"}' }) : r.abort("failed"); });
  await p.goto(`${HOST}/threats?scenario=live&view=active&scope=venue&layers=flood&radar=0&lat=39.0974&lon=-84.5066&name=${encodeURIComponent("Great American Ball Park (TEST)")}&testreplay=gauge-failure`, { waitUntil: "domcontentloaded", timeout: 90000 }); await passNotice(p);
  await p.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 90000 }).catch(() => {}); await p.waitForTimeout(20000);
  if (dev === "phone") { const sh = await p.$("#txPeek"); if (sh) { await sh.click().catch(() => {}); await p.waitForTimeout(900); } }
  const r = await p.evaluate(() => { const T = window.__threats, g = T.map.getSource("gauge"), body = (document.getElementById("txPanelBody") || {}).innerText || "";
    return { body: body.replace(/\s+/g, " "), peek: ["txPeek1", "txPeek2", "txPeek3"].map((i) => (document.getElementById(i) || {}).textContent || "").join(" · "),
      drawn: g && g._data && g._data.features ? g._data.features.length : 0, replay: /TEST REPLAY/.test(document.body.innerText),
      srcRows: [...document.querySelectorAll(".px-src")].map((e) => e.innerText.replace(/\s+/g, " ")).filter((x) => /gauge/i.test(x)),
      flagged: [...document.querySelectorAll(".px-src.unavailable,.px-src.stale,.tx-chip.warn")].map((e) => e.innerText.replace(/\s+/g, " ").slice(0, 120)) }; });
  await p.screenshot({ path: path.join(OUT, `gauges-${mode}-${dev}.png`) }); await ctx.close(); return { ...r, gaugeReq, errs };
}
(async () => {
  const b = await chromium.launch();
  for (const dev of ["desktop", "phone"]) {
    const ok = await open(b, dev, "ok");
    check(`(${dev}) gauges ok: ${ok.gaugeReq} gauge requests, ${ok.drawn} gauges drawn, TEST REPLAY shown ${ok.replay}; source row: ${ok.srcRows[0] || "none"}`, ok.gaugeReq > 0 && ok.drawn > 0 && ok.replay && !ok.errs.length, ok);
    for (const mode of ["abort", "503"]) {
      const f = await open(b, dev, mode), text = f.body + " · " + f.peek;
      const claims = (text.match(/[^.·]{0,60}(below flood stage|no (river )?gauges?[^.·]{0,30}|all gauges[^.·]{0,30}normal)[^.·]{0,40}/gi) || []);
      const flagged = f.flagged.some((x) => /gauge/i.test(x)) || f.srcRows.some((x) => /(not responding|unknown|unavailable|failed|retry)/i.test(x));
      check(`(${dev}) gauges ${mode}: ${f.gaugeReq} requests failed, ${f.drawn} drawn; no claim of normal/absent gauges (${claims.length}); gauge source flagged ${flagged} · rows ${JSON.stringify(f.srcRows)} · flagged ${JSON.stringify(f.flagged)}`,
        f.gaugeReq > 0 && claims.length === 0 && flagged && !f.errs.length, { claims, f: { ...f, body: f.body.slice(0, 600) } });
    }
  }
  await b.close(); fs.writeFileSync(path.join(OUT, "gauge-failure-check.json"), JSON.stringify({ host: HOST, at: new Date().toISOString(), results }, null, 1));
  console.log(`${results.length - fails} of ${results.length} passed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
