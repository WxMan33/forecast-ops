/* Threat Map basemap before/after captures (heads-up#76): light and dark, at CONUS, Tri-State and venue zoom.
   TEST REPLAY: one synthetic Flood Warning and synthetic river gauges near Cincinnati; every other feed answers 404.
   Basemap tiles and glyphs load live. Date is fixed. It reports the basemap in use, the credit text and any page errors.
   Usage: node tools/threats-basemap-captures.js http://host outDir [--prefix=before] */
"use strict";
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path");
const args = process.argv.slice(2), pos = args.filter((a) => !a.startsWith("--"));
const HOST = (pos[0] || "").replace(/\/$/, ""), OUT = path.resolve(pos[1] || "docs/threats/basemap-threats-captures");
const PREFIX = ((args.find((a) => a.startsWith("--prefix=")) || "").slice(9)) || "after";
if (!HOST) { console.error("usage: node tools/threats-basemap-captures.js http://host outDir [--prefix=before]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const AT = Date.parse("2026-12-14T15:00:00Z"), H = 3600e3, CORS = { "access-control-allow-origin": "*" }, iso = (ms) => new Date(ms).toISOString();
const V = { lat: 39.1113, lon: -84.5222, name: "TQL Stadium (TEST)" };
const VIEWS = { conus: { center: [-96.5, 38.6], zoom: 3.55 }, tristate: { center: [-84.45, 39.15], zoom: 7.6 }, venue: { center: [-84.5222, 39.1113], zoom: 13.6 } };
const G = [["TGA1", "Ohio River at Test (TEST)", 39.09, -84.50, "minor", 54.2], ["TGA2", "Mill Creek (TEST)", 39.16, -84.49, "action", 12.1], ["TGA3", "Licking River (TEST)", 39.03, -84.46, "moderate", 30.4], ["TGA4", "Little Miami (TEST)", 39.12, -84.38, "no_flooding", 4.2]];
const gaugeList = () => ({ gauges: G.map(([lid, name, lat, lon, cat, v]) => ({ lid, name, latitude: lat, longitude: lon, wfo: { abbreviation: "ILN" }, state: { abbreviation: "OH" },
  status: { observed: { primary: v, primaryUnit: "ft", secondary: -999, floodCategory: cat, validTime: iso(AT - 20 * 60e3) }, forecast: { primary: v + 1, primaryUnit: "ft", secondary: -999, floodCategory: cat, validTime: iso(AT + 30 * H) } } })) });
const FLW = { type: "Polygon", coordinates: [[[-84.75, 38.98], [-84.30, 38.98], [-84.30, 39.20], [-84.75, 39.20], [-84.75, 38.98]]] };
function alerts() { const s = AT - 2 * H, e = AT + 20 * H;
  return { type: "FeatureCollection", features: [{ type: "Feature", geometry: FLW, properties: { id: "urn:test:bm:flw", "@id": "https://api.weather.gov/alerts/urn:test:bm:flw", event: "Flood Warning", sent: iso(s), effective: iso(s), onset: iso(s), expires: iso(e), ends: iso(e),
    senderName: "NWS Wilmington OH (TEST REPLAY)", headline: "Flood Warning (TEST REPLAY)", description: "TEST REPLAY.", instruction: "TEST REPLAY", messageType: "Alert", status: "Actual", severity: "Severe", certainty: "Likely", urgency: "Expected",
    areaDesc: "Hamilton, OH (TEST)", affectedZones: [], geocode: { UGC: [], SAME: [] }, references: [], parameters: { VTEC: ["/O.NEW.KILN.FL.W.0098." + iso(s).slice(2, 16).replace(/[-:]/g, "") + "Z-" + iso(e).slice(2, 16).replace(/[-:]/g, "") + "Z/"] } } }] }; }
(async () => {
  const b = await chromium.launch(), rows = [];
  for (const theme of ["light", "dark"]) for (const [vk, view] of Object.entries(VIEWS)) {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme }), p = await ctx.newPage(), errs = [];
    await p.clock.setFixedTime(new Date(AT)); p.on("pageerror", (e) => errs.push(e.message.slice(0, 200)));
    await p.addInitScript((t) => { try { localStorage.setItem("ops_theme", JSON.stringify(t)); } catch (e) {} }, theme);
    const host = new URL(HOST).host;
    await p.route(/.*/, (r) => { const u = new URL(r.request().url()), json = (o) => r.fulfill({ status: 200, headers: { "content-type": "application/json", ...CORS }, body: JSON.stringify(o) });
      if (/\/alerts\/active/.test(u.pathname)) return r.fulfill({ status: 200, headers: { "content-type": "application/geo+json", ...CORS }, body: JSON.stringify(alerts()) });
      if (u.host === "api.water.noaa.gov" && u.pathname === "/nwps/v1/gauges") return json(gaugeList());
      if (u.host === host || u.protocol === "data:" || u.protocol === "blob:" || /openfreemap|fonts\.g/.test(u.host)) return r.continue();
      return r.fulfill({ status: 404, headers: CORS, body: "not in this replay" }); });
    await p.goto(`${HOST}/threats.html?lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}&view=active&layers=flood&gauges=all&radar=0`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await p.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 90000 }).catch(() => {});
    const theme0 = await p.evaluate(() => document.documentElement.dataset.theme || "");
    await p.evaluate(async (view) => { const T = window.__threats, m = T.map; T.S.layers.flood = true; T.S.gauges = "all"; T.drawAll(); m.jumpTo(view);
      await new Promise((r) => m.once("idle", r)); await new Promise((r) => setTimeout(r, 1500)); await new Promise((r) => { if (m.loaded()) r(); else m.once("idle", r); }); }, view);
    await p.waitForTimeout(800);
    const info = await p.evaluate(() => { const T = window.__threats, m = T.map, a = document.querySelector(".maplibregl-ctrl-attrib-inner");
      return { basemap: T.basemap, zoom: +m.getZoom().toFixed(2), credit: a ? a.textContent.trim() : "", gauges: m.getLayer("gauge") ? m.queryRenderedFeatures({ layers: ["gauge"] }).length : 0, layers: m.getStyle().layers.length }; });
    const file = `${PREFIX}-${theme}-${vk}.png`; await p.screenshot({ path: path.join(OUT, file) });
    rows.push({ file, theme, pageTheme: theme0, view: vk, ...info, errors: errs }); console.log(file, JSON.stringify({ ...info, pageTheme: theme0, errors: errs.length }));
    await ctx.close();
  }
  fs.writeFileSync(path.join(OUT, PREFIX + "-captures.json"), JSON.stringify(rows, null, 1)); await b.close();
})();
