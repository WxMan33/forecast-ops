/* Threat Map: the WPC Excessive Rainfall Outlook on its own, with NWS warnings hidden (Brad, heads-up#84 via ws0).
   Before this check, the "NWS warnings, watches and advisories" switch turned the hazard layers off, the Flood layer with them,
   and the rainfall outlook (which lives under Flood) disappeared too: there was no way to see the outlook without the flood
   warnings drawn over it. Now the switch hides NWS alerts on the map for this visit only (never saved), the outlook stays with
   its own legend and day, a "Warnings hidden" chip brings them back in one tap, and a reload shows warnings again.
   TEST REPLAY: a synthetic Flash Flood Warning, a synthetic Coastal Flood Warning (another family) and a synthetic WPC Day 1 Slight risk around a CVG test point; the clock is held.
   Only the page and the street map's tiles load; every other feed answers 404 (the side panel says so, which is not tested here).
   Usage: node tools/threats-ero-alone-check.js http://host [screenshotDir] */
"use strict";
const HOST = (process.argv[2] || "").replace(/\/$/, ""); if (!HOST) { console.error("usage: node tools/threats-ero-alone-check.js http://host"); process.exit(2); }
const { chromium, devices } = require("playwright");
const SHOTS = process.argv[3] ? require("path").resolve(process.argv[3]) : null; if (SHOTS) require("fs").mkdirSync(SHOTS, { recursive: true });
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "" : ".html";
const NOW = Date.parse("2026-12-03T18:00:00Z"), H = 3600e3, V = { lat: 39.0446, lon: -84.6723, name: "CVG airport (TEST)" };
const box = (cx, cy, dx, dy) => ({ type: "Polygon", coordinates: [[[cx - dx, cy - dy], [cx + dx, cy - dy], [cx + dx, cy + dy], [cx - dx, cy + dy], [cx - dx, cy - dy]]] });
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "+00:00"), vt = (ms) => new Date(ms).toISOString().slice(2, 16).replace(/[-:]/g, "") + "Z";
const sp = (ms) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");
const ALERTS = { type: "FeatureCollection", features: [{ type: "Feature", geometry: box(V.lon, V.lat, 0.25, 0.2), properties: {
  id: "urn:test:ero:ff", "@id": "https://api.weather.gov/alerts/urn:test:ero:ff", event: "Flash Flood Warning", sent: iso(NOW - H), effective: iso(NOW - H), onset: iso(NOW - H), expires: iso(NOW + 3 * H), ends: iso(NOW + 3 * H),
  senderName: "NWS Wilmington OH (TEST REPLAY)", headline: "Flash Flood Warning (TEST REPLAY)", description: "TEST REPLAY.", instruction: "TEST REPLAY", messageType: "Alert", status: "Actual", category: "Met",
  severity: "Severe", certainty: "Likely", urgency: "Immediate", areaDesc: "Boone, KY (TEST REPLAY)", affectedZones: [], geocode: { UGC: [], SAME: [] }, references: [],
  parameters: { VTEC: [`/O.NEW.KILN.FF.W.0001.${vt(NOW - H)}-${vt(NOW + 3 * H)}/`] } } },
  { type: "Feature", geometry: box(V.lon + 0.45, V.lat - 0.15, 0.15, 0.1), properties: {
  id: "urn:test:ero:cf", "@id": "https://api.weather.gov/alerts/urn:test:ero:cf", event: "Coastal Flood Warning", sent: iso(NOW - H), effective: iso(NOW - H), onset: iso(NOW - H), expires: iso(NOW + 6 * H), ends: iso(NOW + 6 * H),
  senderName: "NWS Wilmington OH (TEST REPLAY)", headline: "Coastal Flood Warning (TEST REPLAY, coastal family)", description: "TEST REPLAY.", instruction: "TEST REPLAY", messageType: "Alert", status: "Actual", category: "Met",
  severity: "Moderate", certainty: "Likely", urgency: "Expected", areaDesc: "Coastal zone (TEST REPLAY)", affectedZones: [], geocode: { UGC: [], SAME: [] }, references: [],
  parameters: { VTEC: [`/O.NEW.KILN.CF.W.0002.${vt(NOW - H)}-${vt(NOW + 6 * H)}/`] } } }] };
const d1 = Date.parse("2026-12-03T12:00:00Z");
/* Day 1 Slight and Day 4 Marginal at the venue, Day 3 Marginal far away, Day 2 "None Expected"; Day 5 fails (see the route) */
const ERO = (day) => ({ type: "FeatureCollection", features: day === 4
  ? [{ type: "Feature", geometry: box(V.lon + 0.3, V.lat, 2.5, 1.6), properties: { OUTLOOK: "Marginal Risk (at least 5%)", ISSUE_TIME: sp(NOW - 5 * H), START_TIME: sp(d1 + 3 * 24 * H), END_TIME: sp(d1 + 4 * 24 * H) } }]
  : day === 3 // an area far from the venue (Texas): the venue is below Marginal
  ? [{ type: "Feature", geometry: box(-97.5, 31, 1.5, 1), properties: { OUTLOOK: "Marginal Risk (at least 5%)", ISSUE_TIME: sp(NOW - 4 * H), START_TIME: sp(d1 + 2 * 24 * H), END_TIME: sp(d1 + 3 * 24 * H) } }]
  : day === 1
  ? [{ type: "Feature", geometry: box(V.lon, V.lat, 2, 1.4), properties: { OUTLOOK: "Slight Risk (at least 15%)", ISSUE_TIME: sp(NOW - 3 * H), START_TIME: sp(d1), END_TIME: sp(d1 + 24 * H) } }]
  : [{ type: "Feature", geometry: { type: "Point", coordinates: [-98, 39] }, properties: { OUTLOOK: "None Expected", ISSUE_TIME: sp(NOW - 3 * H), START_TIME: sp(d1 + (day - 1) * 24 * H), END_TIME: sp(d1 + day * 24 * H) } }] });
let fails = 0; const ok = (n, c, x) => { console.log((c ? "PASS " : "FAIL ") + n + (c ? "" : " :: " + JSON.stringify(x).slice(0, 600))); if (!c) fails++; };
const state = (p) => p.evaluate(() => { const T = window.__threats, s = T.map.getSource("ero"), d = (s.serialize && s.serialize().data) || s._data;
  const nws = document.querySelector("#txLayersPop input[data-nws]"), chip = document.querySelector("[data-warn-show]");
  return { alerts: (T.mapAlerts() || []).length, ero: (d && d.features || []).length, legend: !!document.querySelector('#txLegend [data-lg-group="ero"]'),
    nws: nws && nws.checked, panel: /Flash Flood Warning/.test((document.getElementById("txPanel") || {}).textContent || ""), chip: chip ? chip.textContent.trim() : null, sum: (document.getElementById("txLayersSum") || {}).textContent || "", view: T.S.view, flood: T.S.layers.flood, auto: T.S.auto, layers: JSON.stringify(T.S.layers), saved: JSON.stringify(Object.assign({}, localStorage, sessionStorage)) }; });
const settle = (p) => p.evaluate(async () => { const m = window.__threats.map; await new Promise((r) => (m.loaded() ? r() : m.once("idle", r))); await new Promise((r) => setTimeout(r, 400)); });
(async () => {
  const b = await chromium.launch();
  for (const dev of ["desktop", "phone"]) {
    const ctx = await b.newContext(dev === "phone" ? { ...devices["iPhone 13"], serviceWorkers: "block" } : { viewport: { width: 1440, height: 900 }, serviceWorkers: "block" }), p = await ctx.newPage(), errs = [];
    p.on("pageerror", (e) => errs.push(e.message.slice(0, 200)));
    await p.clock.setFixedTime(NOW);
    const host = new URL(HOST).host;
    await p.route(/.*/, (r) => { const u = new URL(r.request().url()), J = { "content-type": "application/geo+json", "access-control-allow-origin": "*" };
      if (/\/alerts\/active/.test(u.pathname)) return r.fulfill({ status: 200, headers: J, body: JSON.stringify(ALERTS) });
      const m = /wpc_precip_hazards\/MapServer\/(\d)\/query/.exec(u.pathname) || /\/api\/wpc\/ero\/day(\d)/.exec(u.pathname);
      if (m && +m[1] + (m[0].includes("MapServer") ? 1 : 0) === 5) return r.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, body: "" });
      if (m) return r.fulfill({ status: 200, headers: J, body: JSON.stringify(ERO(+m[1] + (m[0].includes("MapServer") ? 1 : 0))) });
      if (u.host === host || u.protocol === "data:" || /openfreemap/.test(u.host)) return r.continue();
      return r.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" }); });
    const url = `${HOST}/threats${PAGE}?lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}&view=day1`;
    await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
    await p.waitForFunction(() => window.__threats && window.__threats.ready && window.__threats.map, null, { timeout: 90000 });
    await p.waitForFunction(() => (window.__threats.mapAlerts() || []).length > 0, null, { timeout: 60000 }).catch(() => {});
    /* turn the rainfall outlook on from Layers (the quick switch), as Brad would */
    await p.evaluate(() => { const i = document.querySelector('#txLayersPop input[data-quick="ero"]'); if (!i.checked) { i.checked = true; i.dispatchEvent(new Event("change", { bubbles: true })); } });
    await settle(p);
    let s = await state(p);
    ok(`${dev}: Day 1 with the outlook on draws the outlook, the flood warning and a coastal-family warning`, s.view === "day1" && s.ero > 0 && s.legend && s.alerts === 2 && s.nws !== false && !s.chip, s);
    /* hide NWS warnings */
    await p.evaluate(() => { const i = document.querySelector("#txLayersPop input[data-nws]"); i.checked = false; i.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle(p);
    s = await state(p);
    ok(`${dev}: warnings off: no NWS alert drawn on the map`, s.alerts === 0, s);
    ok(`${dev}: warnings off: the rainfall outlook is still drawn, with its own legend`, s.ero > 0 && s.legend, s);
    ok(`${dev}: warnings off: a "Warnings hidden" chip shows, and the Layers button says so`, !!s.chip && /warnings hidden/i.test(s.chip) && /warnings hidden/i.test(s.sum), s);
    ok(`${dev}: warnings off: not saved anywhere`, !/warn/i.test(s.saved), s.saved);
    ok(`${dev}: warnings off: the venue's Flash Flood Warning is still in the side panel`, s.panel, s);
    if (SHOTS) { await p.evaluate(async ([lon, lat]) => { const m = window.__threats.map; m.jumpTo({ center: [lon, lat], zoom: 6.3 }); await new Promise((r) => m.once("idle", r)); }, [V.lon, V.lat]); await p.waitForTimeout(500); await p.screenshot({ path: require("path").join(SHOTS, `ero-alone-${dev}.png`) }); }
    /* the chip restores them in one tap */
    if (await p.locator("[data-warn-show]").count()) await p.locator("[data-warn-show]").first().click();
    await settle(p);
    s = await state(p);
    ok(`${dev}: one tap on the chip brings the warnings back and the chip goes`, s.alerts === 2 && s.ero > 0 && s.nws === true && !s.chip, s);
    /* session only: hide, reload, warnings are back */
    await p.evaluate(() => { const i = document.querySelector("#txLayersPop input[data-nws]"); i.checked = false; i.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle(p);
    await p.reload({ waitUntil: "domcontentloaded" });
    await p.waitForFunction(() => window.__threats && window.__threats.ready && window.__threats.map, null, { timeout: 90000 });
    await p.waitForFunction(() => (window.__threats.mapAlerts() || []).length > 0, null, { timeout: 60000 }).catch(() => {});
    await settle(p);
    s = await state(p);
    ok(`${dev}: after a reload warnings are shown again (default on)`, s.alerts === 2 && s.nws !== false && !s.chip, s);
    await p.evaluate(() => { const f = document.querySelector('#txLayersPop input[data-layer="flood"]'); f.checked = false; f.dispatchEvent(new Event("change", { bubbles: true }));
      const e = document.querySelector('#txLayersPop input[data-quick="ero"]'); e.checked = false; e.dispatchEvent(new Event("change", { bubbles: true })); window.__threats.S.view = "active"; window.__threats.drawAll(); });
    await settle(p);
    await p.evaluate(() => { const e = document.querySelector('#txLayersPop input[data-quick="ero"]'); e.checked = true; e.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle(p);
    s = await state(p);
    ok(`${dev}: the ERO switch alone (Flooding off, from Active now): opens Day 1 and draws the outlook without turning Flooding on`, s.view === "day1" && s.ero > 0 && s.legend && s.flood === false && s.alerts === 1, s);
    /* automatic mode switches nothing back on while warnings are hidden */
    await p.evaluate(() => { const T = window.__threats; T.S.auto = true; const i = document.querySelector("#txLayersPop input[data-nws]"); i.checked = false; i.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle(p);
    const before = (await state(p)).layers;
    await p.evaluate(() => { const T = window.__threats; T.S.auto = true; T.drawAll(); });
    await settle(p);
    s = await state(p);
    ok(`${dev}: warnings hidden: automatic mode switches no hazard layer on`, s.layers === before && s.alerts === 0 && s.ero > 0, { before, s });
    /* Rainfall · 5 days: the outlook alone, Days 1-5, each day's valid period from the product; a day that failed never reads as no risk */
    await p.evaluate(() => { const b = document.querySelector('[data-view="rain"]'); if (b) b.click(); });
    await settle(p);
    await p.evaluate(() => { const b = document.querySelector("[data-rday='4']"); if (b) b.click(); });
    await settle(p);
    s = await state(p);
    if (SHOTS) { await p.evaluate(async ([lon, lat]) => { const m = window.__threats.map; m.jumpTo({ center: [lon, lat], zoom: 5.6 }); await new Promise((r) => m.once("idle", r)); }, [V.lon, V.lat]); await p.screenshot({ path: `${SHOTS}/${dev}-rain-day4.png` }); }
    const r4 = await p.evaluate(() => ({ panel: (document.getElementById("txPanelBody") || {}).textContent || "", valid: (document.getElementById("txValid") || {}).textContent || "", lg: ((document.querySelector('#txLegend [data-lg-group="ero"]') || {}).textContent || "") }));
    ok(`${dev}: Rainfall · 5 days, Day 4: draws WPC's Day 4 area and nothing current`, s.view === "rain" && s.ero > 0 && s.alerts === 0 && /Day 4/.test(r4.lg), { s, lg: r4.lg });
    const pc = await p.evaluate(() => getComputedStyle(document.getElementById("txPeek")).getPropertyValue("--peek-c").trim().toUpperCase());
    ok(`${dev}: Day 4: the phone sheet's colour bar is the outlook's own Marginal green, not a warning colour`, pc === "#8BD28B", pc);
    const rad = await p.evaluate(() => { const T = window.__threats; return { on: T.S.radar, vis: T.map.getLayer("radar") ? T.map.getLayoutProperty("radar", "visibility") : "absent" }; });
    await p.evaluate(() => { const T = window.__threats; T.S.rday = 3; T.drawAll(); }); await settle(p);
    const pk3 = await p.evaluate(() => (document.getElementById("txPeek2") || {}).textContent || "");
    await p.evaluate(() => { const T = window.__threats; T.S.rday = 4; T.drawAll(); }); await settle(p);
    ok(`${dev}: Day 3 (an area, none at the venue): the phone sheet says Below Marginal, never blank`, /Below Marginal/.test(pk3), pk3);
    ok(`${dev}: Day 4: no current radar drawn under the future outlook`, rad.vis !== "visible", rad);
    ok(`${dev}: Day 4: the venue's category and the product's own valid period and issue time`, /Marginal risk \(1 of 4\)/.test(r4.panel) && /Dec 6/.test(r4.valid) && /Dec 7/.test(r4.valid) && /issued/.test(r4.valid), { valid: r4.valid, panel: r4.panel.slice(0, 300) });
    await p.evaluate(() => { const b = document.querySelector("[data-rday='5']"); if (b) b.click(); });
    await settle(p);
    s = await state(p);
    const r5 = await p.evaluate(() => (document.getElementById("txPanelBody") || {}).textContent || "");
    const pk5 = await p.evaluate(() => (document.getElementById("txPeek2") || {}).textContent || "");
    ok(`${dev}: Day 5 failed: the phone sheet says not available too`, /not available/i.test(pk5), pk5);
    ok(`${dev}: Day 5 failed to load: says not available, never no risk`, s.ero === 0 && /not available/i.test(r5) && /Not a sign of no risk/.test(r5) && !/No excessive rainfall area/.test(r5), r5.slice(0, 400));
    await p.evaluate(() => { const b = document.querySelector("[data-rday='2']"); if (b) b.click(); });
    await settle(p);
    const r2 = await p.evaluate(() => (document.getElementById("txPanelBody") || {}).textContent || "");
    ok(`${dev}: Day 2 with WPC's own "None Expected", or not confirmed: never a made-up area`, (await state(p)).ero === 0 && (/No excessive rainfall areas \(WPC, Day 2\)/.test(r2) || /Not a sign of no risk/.test(r2)), r2.slice(0, 300));
    const drawErr = await p.evaluate(() => (window.__threats.drawErrors || []).map((x) => x.stage + ": " + x.message));
    ok(`${dev}: no page errors and no caught draw errors`, errs.length === 0 && drawErr.length === 0, { errs, drawErr });
    await ctx.close();
  }
  await b.close();
  console.log(fails ? `${fails} failed` : "all ERO-alone checks passed"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
