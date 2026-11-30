/* SPC Mesoscale Discussion topics on the Threats page, desktop and 390 px phone (sheet open):
     MD 2465 (heavy snow, replay): "MD 2465 · WINTER", Topic "Winter weather"; on the Winter layer, off the Severe Storms layer;
     MD 2474 (severe potential, replay): Topic "Severe storms"; on Severe Storms, not on Winter;
     MD 1803 (heavy rainfall, Sep 8, 2010, archive replay): "MD 1803 · HEAVY RAIN", Topic "Heavy rain"; on Flooding only; valid
       4:34 to 6:00 PM CDT; links SPC's 2010 page;
     MD 2474 with its bulletin unreadable (replay): "TOPIC UNAVAILABLE", Topic unavailable; outline, number, end time and SPC
       link still there; shown whichever MD layer is on; the venue headline isn't a severe one;
     live, Auto, at a quiet venue inside a TEST REPLAY MD outline (the NOAA map service's answer replaced): bulletin readable as
       heavy snow -> classified winter; bulletin failing -> topic unavailable, still listed and drawn, Auto doesn't count it as severe
       (no severe cause, Severe Storms not switched on by it), no severe headline.
   Usage: node tools/threats-md-check.js https://<host>[/path] [outDir] */
"use strict";
const { chromium, devices } = require("playwright"), fs = require("fs"), path = require("path");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/md-check");
if (!HOST) { console.error("usage: node tools/threats-md-check.js https://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const results = []; let fails = 0;
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); if (!ok) fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 900))); };
const FX = (f) => fs.readFileSync(path.join(__dirname, "..", "tests", "fixtures", "threats", "md", f));
const pass = async (p) => { if (/External Content Notice/.test(await p.title().catch(() => ""))) { await Promise.all([p.waitForNavigation({ timeout: 60000 }).catch(() => {}), p.getByText("Open the page", { exact: false }).first().click()]); await p.waitForLoadState("domcontentloaded").catch(() => {}); } };
const ready = (p) => p.waitForFunction(() => window.__threats && window.__threats.ready && !window.__threats.data.loading, null, { timeout: 90000 });
// what the page shows for its MD: in the data, drawn, its map label, the detail rows, and whether each layer setting shows it
const read = (p, layersToTry) => p.evaluate((tries) => {
  const T = window.__threats, md = T.data.products.find((x) => x.kind === "md"); if (!md) return { found: false, n: T.data.products.length };
  const drawn = () => (T.map.getSource("active")._data.features || []).some((f) => f.properties.id === md.id);
  const save = { ...T.S.layers }, layers = {};
  for (const [name, set] of Object.entries(tries)) { Object.assign(T.S.layers, set); T.drawAll(); layers[name] = drawn(); }
  Object.assign(T.S.layers, save); T.drawAll();
  T.S.sel = md.id; T.drawAll(); const body = document.getElementById("txPanelBody"), rows = {}; body.querySelectorAll(".px-rows dt").forEach((dt) => { rows[dt.textContent.trim()] = dt.nextElementSibling ? dt.nextElementSibling.innerText.replace(/\s+/g, " ").trim() : ""; });
  const out = { found: true, id: md.id, number: md.number, topic: md.topic, family: md.family, topicUnknown: !!md.topicUnknown, expires: md.expires, drawn: drawn(), rows, links: [...body.querySelectorAll("a[href]")].map((a) => a.href).filter((h) => /spc\.noaa\.gov\/products\/md\/(\d{4}\/)?md\d+/.test(h)), layers };
  T.S.sel = null; T.drawAll(); out.brief = ((document.querySelector(".px-brief") || {}).innerText || "").replace(/\s+/g, " ");
  out.peek = [1, 2, 3].map((i) => (document.getElementById("txPeek" + i) || {}).textContent || "").join(" | ");
  out.label = (T.map.getSource("active")._data.features || []).filter((f) => f.properties.id === md.id).map((f) => f.properties.text || "").join(" ");
  out.big = ((document.querySelector(".px-brief .px-big") || document.querySelector(".px-big") || {}).innerText || "").replace(/\s+/g, " ");
  return out; }, layersToTry);
const TRY = { severeOnly: { severe: true, winter: false, flood: false }, winterOnly: { severe: false, winter: true, flood: false }, floodOnly: { severe: false, winter: false, flood: true } };
(async () => {
  const b = await chromium.launch();
  for (const [dev, opt] of [["desktop", { viewport: { width: 1440, height: 950 } }], ["phone", { ...devices["iPhone 13"] }]]) {
    for (const c of [
      { name: "MD 2465 heavy snow (replay)", q: "scenario=archive-md-winter&scope=venue&avenue=busch&view=active", shot: "md2465-winter",
        test: (r) => r.topic === "winter" && r.family === "winter" && !r.topicUnknown && r.number === 2465 && /^Winter weather/.test(r.rows.Topic || "") && /heavy snow/i.test(r.rows.Topic || "") && r.layers.winterOnly && !r.layers.severeOnly && !r.layers.floodOnly && r.links.length > 0 && /Valid/.test(Object.keys(r.rows).join()) },
      { name: "MD 2474 severe potential (replay)", q: "scenario=archive-md-severe&scope=venue&avenue=vbc&view=active", shot: "md2474-severe",
        test: (r) => r.topic === "severe" && r.family === "severe" && !r.topicUnknown && r.number === 2474 && /^Severe storms/.test(r.rows.Topic || "") && r.layers.severeOnly && !r.layers.winterOnly && r.links.length > 0 },
      { name: "MD 1803 heavy rainfall (archive replay)", q: "scenario=archive-md-rain&scope=venue&avenue=aac&view=active", shot: "md1803-rain",
        test: (r) => r.topic === "rain" && r.family === "flood" && !r.topicUnknown && r.number === 1803 && /^Heavy rain/.test(r.rows.Topic || "") && /heavy rainfall/i.test(r.rows.Topic || "") && r.layers.floodOnly && !r.layers.severeOnly && !r.layers.winterOnly && r.drawn && r.links.some((h) => /\/products\/md\/2010\/md1803\.html$/.test(h)) && /Sep 8, 4:34 PM CDT/.test(r.rows.Valid || "") && /6:00 PM CDT/.test(r.rows.Valid || "") && /HEAVY RAIN/.test(r.label) },
      { name: "MD 2474 bulletin unreadable (replay)", q: "scenario=archive-md-outage&scope=venue&avenue=vbc&view=active", shot: "md2474-outage",
        test: (r) => r.topicUnknown && r.family === "md" && r.number === 2474 && /^Topic unavailable/.test(r.rows.Topic || "") && r.expires === "2026-11-29T22:45:00.000Z" && /Until/.test(r.rows.Valid || "") && r.links.length > 0 && r.drawn && r.layers.severeOnly && r.layers.winterOnly && r.layers.floodOnly && !/Severe|Tornado|Thunderstorm|Warning/i.test(dev === "phone" ? r.peek.split(" | ")[0] : r.big) },
    ]) {
      const ctx = await b.newContext(opt), p = await ctx.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message));
      await p.goto(HOST + "/threats.html?" + c.q + (dev === "phone" ? "&sheet=open" : ""), { waitUntil: "domcontentloaded" }); await pass(p); await ready(p).catch(() => {}); await p.waitForTimeout(2500);
      const r = await read(p, TRY);
      await p.evaluate(() => { const T = window.__threats, md = T.data.products.find((x) => x.kind === "md"); if (md) { T.S.sel = md.id; T.drawAll(); } }); await p.waitForTimeout(600);
      await p.screenshot({ path: path.join(OUT, `${c.shot}-${dev}.png`) });
      check(`(${dev}) ${c.name}: topic ${r.topic} · layer ${r.family} · map label '${r.label}' · headline '${(dev === "phone" ? (r.peek || "").split(" | ")[0] : r.big) || ""}' · Topic '${(r.rows && r.rows.Topic || "").slice(0, 80)}' · Valid '${(r.rows && r.rows.Valid || "").slice(0, 50)}' · shown with severe/winter/flood only: ${JSON.stringify(r.layers)}`, r.found && c.test(r) && !errs.length, { r, errs });
      await ctx.close();
    }
    // live, Auto, a quiet venue (Denver) inside a TEST REPLAY outline: the map service's answer replaced; the bulletin readable or failing
    for (const [mode, bulletin] of [["bulletin read (heavy snow)", "2465"], ["bulletin failing", null]]) {
      const ctx = await b.newContext(opt), p = await ctx.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message));
      const svc = JSON.parse(FX("LIVE-2026-11-25T2229Z-md-service.json")); svc.features[0].geometry = { type: "Polygon", coordinates: [[[-105.4, 39.4], [-104.5, 39.4], [-104.5, 40.1], [-105.4, 40.1], [-105.4, 39.4]]] };
      svc.features[0].properties.folderpath = "MD 2465 Active Till " + new Date(Date.now() + 3 * 3600e3).toISOString().slice(11, 16).replace(":", "") + " UTC";
      await p.route(/spc_mesoscale_discussion\/MapServer\/0\/query/, (r) => r.fulfill({ status: 200, headers: { "content-type": "application/json", "access-control-allow-origin": "*" }, body: JSON.stringify(svc) }));
      const now = new Date(), z = (d) => String(d.getUTCDate()).padStart(2, "0") + String(d.getUTCHours()).padStart(2, "0") + String(d.getUTCMinutes()).padStart(2, "0") + "Z";
      const page = FX("LIVE-2026-11-25T2229Z-spc-md2465.html").toString().replace(/Valid \d{6}Z - \d{6}Z/, "Valid " + z(new Date(now - 30 * 60e3)) + " - " + z(new Date(+now + 3 * 3600e3)))
        .replace(/(\d{3,4} (?:AM|PM) [A-Z]{3}) [A-Z][a-z]{2} [A-Z][a-z]{2} \d{1,2} \d{4}/, (m0, a) => a + " " + now.toUTCString().slice(0, 3) + " " + now.toUTCString().slice(8, 11) + " " + now.getUTCDate() + " " + now.getUTCFullYear()); // TEST REPLAY: MD 2465's text, times moved to now
      await p.route(/\/api\/spc\/md\/\d{4}$/, (r) => bulletin ? r.fulfill({ status: 200, headers: { "content-type": "text/html", "access-control-allow-origin": "*" }, body: page }) : r.fulfill({ status: 502, headers: { "content-type": "application/json", "access-control-allow-origin": "*" }, body: '{"error":"TEST REPLAY outage"}' }));
      await p.route(/www\.spc\.noaa\.gov\/products\/md\/$/, (r) => r.abort()); // the browser can't read SPC's list page (no CORS): the map service path
      await p.goto(HOST + "/threats.html?lat=39.7392&lon=-104.9903&name=Denver%20test&testreplay=md-topic-" + (bulletin ? "read" : "outage") + "&view=active" + (dev === "phone" ? "&sheet=open" : ""), { waitUntil: "domcontentloaded" }); await pass(p);
      await p.waitForFunction(() => window.__threats && window.__threats.data && window.__threats.data.products.some((x) => x.kind === "md"), null, { timeout: 120000 }).catch(() => {}); await p.waitForTimeout(3000);
      const before = await p.evaluate(() => ({ auto: window.__threats.S.auto, severe: window.__threats.S.layers.severe, need: { ...(window.__threats.S.autoNeed || {}) }, sevFeeds: ["day1", "reports"].map((k) => k + " " + ((window.__threats.data.state[k] || {}).kind || "?")).join(", "), why: (window.__threats.siteAssess && (window.__threats.siteAssess() || {}).cause) || null }));
      const r = await read(p, TRY);
      await p.evaluate(() => { const T = window.__threats, md = T.data.products.find((x) => x.kind === "md"); if (md) { T.S.sel = md.id; T.drawAll(); } }); await p.waitForTimeout(600);
      await p.screenshot({ path: path.join(OUT, `live-auto-${bulletin ? "read" : "outage"}-${dev}.png`) });
      const headline = (dev === "phone" ? (r.peek || "").split(" | ")[0] : r.big) || "", severeHead = /Severe|Tornado|Thunderstorm|Warning/i.test(headline);
      const okTopic = bulletin ? r.topic === "winter" && r.family === "winter" && !r.topicUnknown : r.topicUnknown && r.family === "md" && /^Topic unavailable/.test(r.rows.Topic || "");
      check(`(${dev}) live Auto, ${mode}: topic ${r.topic || "unavailable"} · drawn ${r.drawn} · Auto ${before.auto} · severe need ${!!before.need.severe} · Auto's severe sources (SPC outlook, storm reports): ${before.sevFeeds} · headline '${headline.slice(0, 90)}'`,
        r.found && okTopic && r.drawn && r.number === 2465 && r.links.length > 0 && before.auto && !before.need.severe && /day1 off/.test(before.sevFeeds) && /reports off/.test(before.sevFeeds) && !severeHead && !errs.length, { before, r, errs });
      await ctx.close();
    }
  }
  await b.close();
  fs.writeFileSync(path.join(OUT, "md-check.json"), JSON.stringify({ host: HOST, at: new Date().toISOString(), results }, null, 1));
  console.log(`${results.length - fails} of ${results.length} passed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
