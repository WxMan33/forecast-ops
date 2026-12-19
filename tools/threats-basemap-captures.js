/* Threat Map basemap before/after captures (heads-up#76): light and dark, at CONUS, Tri-State and venue zoom.
   TEST REPLAY: one synthetic Flood Warning and synthetic river gauges near Cincinnati; every other feed answers 404.
   Basemap tiles and glyphs load live. Date is fixed. It reports the basemap in use, the credit text and any page errors.
   --wx adds a SYNTHETIC radar field (TEST radar, drawn where the page puts radar: the street map's radar slot, or under the
   outlooks on the outline map, at the page's radar opacity) and opens the Legend, to judge radar, warning, gauge and
   Legend readability on the basemap. --views=conus,tristate,venue limits the views.
   Usage: node tools/threats-basemap-captures.js http://host outDir [--prefix=before] [--wx] [--views=a,b] [--current-carto] [--device=phone] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const args = process.argv.slice(2), pos = args.filter((a) => !a.startsWith("--"));
const HOST = (pos[0] || "").replace(/\/$/, ""), OUT = path.resolve(pos[1] || "docs/threats/basemap-threats-captures");
const PREFIX = ((args.find((a) => a.startsWith("--prefix=")) || "").slice(9)) || "after", WX = args.includes("--wx");
const CARTO = args.includes("--current-carto"); // only to capture the CURRENT page (main), which still loads CARTO tiles
const ONLY = ((args.find((a) => a.startsWith("--views=")) || "").slice(8)).split(",").filter(Boolean);
if (!HOST) { console.error("usage: node tools/threats-basemap-captures.js http://host outDir [--prefix=before]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const AT = Date.parse("2026-12-14T15:00:00Z"), H = 3600e3, CORS = { "access-control-allow-origin": "*" }, iso = (ms) => new Date(ms).toISOString();
const V = { lat: 39.1113, lon: -84.5222, name: "TQL Stadium (TEST)" };
const VIEWS = { conus: { center: [-96.5, 38.6], zoom: 3.55 }, tristate: { center: [-84.45, 39.15], zoom: 7.6 }, cincy: { center: [-84.5, 39.12], zoom: 10.6 }, venue: { center: [-84.5222, 39.1113], zoom: 13.6 } };
const DEVICE = ((args.find((a) => a.startsWith("--device=")) || "").slice(9)) || "desktop"; // desktop (1440x900) or phone (iPhone 13)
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
  for (const theme of ["light", "dark"]) for (const [vk, view] of Object.entries(VIEWS).filter(([k]) => !ONLY.length || ONLY.includes(k))) {
    const ctx = await b.newContext(DEVICE === "phone" ? { ...devices["iPhone 13"], colorScheme: theme } : { viewport: { width: 1440, height: 900 }, colorScheme: theme }), p = await ctx.newPage(), errs = [];
    await p.clock.setFixedTime(new Date(AT)); p.on("pageerror", (e) => errs.push(e.message.slice(0, 200)));
    await p.addInitScript((t) => { try { localStorage.setItem("ops_theme", JSON.stringify(t)); } catch (e) {} }, theme);
    const host = new URL(HOST).host;
    await p.route(/.*/, (r) => { const u = new URL(r.request().url()), json = (o) => r.fulfill({ status: 200, headers: { "content-type": "application/json", ...CORS }, body: JSON.stringify(o) });
      if (/\/alerts\/active/.test(u.pathname)) return r.fulfill({ status: 200, headers: { "content-type": "application/geo+json", ...CORS }, body: JSON.stringify(alerts()) });
      if (u.host === "api.water.noaa.gov" && u.pathname === "/nwps/v1/gauges") return json(gaugeList());
      if (u.host === host || u.protocol === "data:" || u.protocol === "blob:" || /openfreemap|fonts\.g/.test(u.host) || (CARTO && /basemaps\.cartocdn/.test(u.host))) return r.continue();
      return r.fulfill({ status: 404, headers: CORS, body: "not in this replay" }); });
    await p.goto(`${HOST}/threats.html?lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}&view=active&layers=flood&gauges=all&radar=0`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await p.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 90000 }).catch(() => {});
    const theme0 = await p.evaluate(() => document.documentElement.dataset.theme || "");
    await p.evaluate(async (view) => { const T = window.__threats, m = T.map; T.S.layers.flood = true; T.S.gauges = "all"; T.drawAll(); m.jumpTo(view);
      await new Promise((r) => m.once("idle", r)); await new Promise((r) => setTimeout(r, 1500)); await new Promise((r) => { if (m.loaded()) r(); else m.once("idle", r); }); }, view);
    if (WX) await p.evaluate(async () => {
      /* TEST radar: a synthetic squall line with a 50+ dBZ core across the Tri-State, in a common reflectivity ramp */
      const T = window.__threats, m = T.map, W = 512, H = 512, c = document.createElement("canvas"); c.width = W; c.height = H;
      const g = c.getContext("2d"), ramp = [[20, "#04e9e7"], [30, "#01c501"], [40, "#fdf802"], [45, "#fd9500"], [50, "#fd0000"], [55, "#bc0000"]];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const u = x / W - 0.5, v = y / H - 0.5, d = Math.abs(v - 0.55 * u + 0.08 * Math.sin(u * 9)), cell = Math.exp(-((u - 0.08) ** 2 + (v + 0.02) ** 2) / 0.004);
        const dbz = 52 * Math.exp(-(d * d) / 0.006) * (0.75 + 0.25 * Math.sin(u * 23 + v * 7)) + 8 * cell; if (dbz < 18) continue;
        g.fillStyle = (ramp.filter(([t]) => dbz >= t).pop() || ramp[0])[1]; g.fillRect(x, y, 1, 1); }
      const before = window.PB && m.getLayer(window.PB.SLOTS.radar) ? window.PB.SLOTS.radar : m.getLayer("outlook-fill") ? "outlook-fill" : undefined;
      m.addSource("test-radar", { type: "image", url: c.toDataURL(), coordinates: [[-85.6, 39.9], [-83.3, 39.9], [-83.3, 38.4], [-85.6, 38.4]] });
      m.addLayer({ id: "test-radar", type: "raster", source: "test-radar", paint: { "raster-opacity": ["interpolate", ["linear"], ["zoom"], 9, 0.6, 12, 0.45, 15, 0.32], "raster-fade-duration": 0 } }, before);
      const d = document.getElementById("txLegend"); if (d) d.open = true;
      await new Promise((r) => { if (m.loaded()) r(); else m.once("idle", r); }); });
    await p.waitForTimeout(800);
    const info = await p.evaluate(() => { const T = window.__threats, m = T.map, a = document.querySelector(".maplibregl-ctrl-attrib-inner");
      return { basemap: T.basemap, zoom: +m.getZoom().toFixed(2), credit: a ? a.textContent.trim() : "", gauges: m.getLayer("gauge") ? m.queryRenderedFeatures({ layers: ["gauge"] }).length : 0, layers: m.getStyle().layers.length }; });
    if (DEVICE === "phone") await p.evaluate(async () => { const T = window.__threats, m = T.map; if (T.S.sheet === "open") { const bt = document.getElementById("txSheetBtn"); if (bt) bt.click(); } await new Promise((r) => setTimeout(r, 900)); await new Promise((r) => { if (m.loaded()) r(); else m.once("idle", r); }); });
    const file = `${PREFIX}-${theme}-${vk}${DEVICE === "phone" ? "-phone" : ""}.png`; await p.screenshot({ path: path.join(OUT, file) });
    rows.push({ file, device: DEVICE, theme, pageTheme: theme0, view: vk, ...info, errors: errs }); console.log(file, JSON.stringify({ ...info, pageTheme: theme0, errors: errs.length }));
    await ctx.close();
  }
  fs.writeFileSync(path.join(OUT, PREFIX + (DEVICE === "phone" ? "-phone" : "") + "-captures.json"), JSON.stringify(rows, null, 1)); await b.close();
})();
