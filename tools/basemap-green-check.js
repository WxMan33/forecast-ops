/* Basemap green patches (heads-up#76 7925575941): the shared Predictable street map has no wood, grass or farmland
   fills, and its subtle park fill shows only when the visible map is about 15 miles across or closer (PB.PARK_MILES).
   Checked on the Threat Map at CVG, standalone and embedded in Overview, desktop and phone, light and dark, with a
   SYNTHETIC radar field on (TEST radar in the street map's radar slot, as tools/threats-basemap-captures.js draws it).
   The broad gray land-use fills (residential, commercial, industrial; PB.LANDUSE_LAYERS) follow the same local-scale rule
   (heads-up#76 7935154611), and buildings and stadium footprints still draw at close street zoom.
   Views: regional (zoom 7.6), metro (10), city (11.6), local (13) at CVG; street (15.5) at Great American Ball Park, where
   buildings and the stadium footprint are checked. Basemap tiles and glyphs load live; every other feed
   answers 404, so no warnings are drawn and the base reads on its own. Saves one capture per view.
   Usage: node tools/basemap-green-check.js http://host outDir [--prefix=after] [--layouts=standalone,embedded] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const args = process.argv.slice(2), pos = args.filter((a) => !a.startsWith("--"));
const HOST = (pos[0] || "").replace(/\/$/, ""), OUT = path.resolve(pos[1] || "/tmp/basemap-green");
const PREFIX = ((args.find((a) => a.startsWith("--prefix=")) || "").slice(9)) || "after";
const LAYOUTS = (((args.find((a) => a.startsWith("--layouts=")) || "").slice(10)) || "standalone,embedded").split(",");
if (!HOST) { console.error("usage: node tools/basemap-green-check.js http://host outDir [--prefix=after]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const V = { lat: 39.0489, lon: -84.6678, name: "CVG (TEST)" }, CVG = [-84.6678, 39.0489], GABP = [-84.5071, 39.0975];
const VIEWS = { regional: 7.6, metro: 10, city: 11.6, local: 13, street: 15.5 };
let fails = 0;
const check = (ok, msg) => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${msg}`); };
(async () => {
  const b = await chromium.launch();
  for (const layout of LAYOUTS) for (const dev of ["desktop", "phone"]) for (const theme of ["light", "dark"]) {
    const ctx = await b.newContext(dev === "phone" ? { ...devices["iPhone 13"], colorScheme: theme } : { viewport: { width: 1440, height: 900 }, colorScheme: theme });
    const p = await ctx.newPage(), errs = [];
    p.on("pageerror", (e) => errs.push(e.message.slice(0, 160)));
    await p.addInitScript((t) => { try { localStorage.setItem("ops_theme", JSON.stringify(t)); } catch (e) {} }, theme);
    const host = new URL(HOST).host;
    await p.route(/.*/, (r) => { const u = new URL(r.request().url());
      if (u.host === host || u.protocol === "data:" || u.protocol === "blob:" || /openfreemap/.test(u.host)) return r.continue();
      return r.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "not in this check" }); });
    const qs = `lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}&radar=0`;
    let f = p, el = null;
    if (layout === "embedded") {
      await p.goto(`${HOST}/index.html?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 });
      el = await p.waitForSelector("#txFrame[src]", { timeout: 30000 }).catch(() => null);
      if (el) { await el.scrollIntoViewIfNeeded().catch(() => {}); for (let i = 0; i < 80; i++) { f = await el.contentFrame(); if (f && f.url().includes("threats")) break; await p.waitForTimeout(250); } }
    } else await p.goto(`${HOST}/threats.html?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 });
    const ready = await f.waitForFunction(() => window.__threats && window.__threats.ready && window.__threats.basemap === "street", null, { timeout: 90000 }).then(() => true, () => false);
    const tag = `${layout} ${dev} ${theme}`;
    check(ready, `${tag}: the Threat Map is ready on the street basemap`);
    if (!ready) { await ctx.close(); continue; }
    // TEST radar on: a synthetic squall line through the Tri-State, in the street map's radar slot
    await f.evaluate(async () => { const m = window.__threats.map, W = 512, H = 512, c = document.createElement("canvas"); c.width = W; c.height = H;
      const g = c.getContext("2d"), ramp = [[20, "#04e9e7"], [30, "#01c501"], [40, "#fdf802"], [45, "#fd9500"], [50, "#fd0000"], [55, "#bc0000"]];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const u = x / W - 0.5, v = y / H - 0.5, d = Math.abs(v - 0.55 * u + 0.08 * Math.sin(u * 9));
        const dbz = 52 * Math.exp(-(d * d) / 0.006) * (0.75 + 0.25 * Math.sin(u * 23 + v * 7)); if (dbz < 18) continue;
        g.fillStyle = (ramp.filter(([t]) => dbz >= t).pop() || ramp[0])[1]; g.fillRect(x, y, 1, 1); }
      m.addSource("test-radar", { type: "image", url: c.toDataURL(), coordinates: [[-85.6, 39.9], [-83.3, 39.9], [-83.3, 38.4], [-85.6, 38.4]] });
      m.addLayer({ id: "test-radar", type: "raster", source: "test-radar", paint: { "raster-opacity": ["interpolate", ["linear"], ["zoom"], 9, 0.6, 12, 0.45, 15, 0.32], "raster-fade-duration": 0 } }, window.PB.SLOTS.radar); });
    for (const [vk, zoom] of Object.entries(VIEWS)) {
      const d = await f.evaluate(async ({ center, zoom }) => { const m = window.__threats.map, PB = window.PB; m.jumpTo({ center, zoom });
        await new Promise((r) => m.once("idle", r)); await new Promise((r) => setTimeout(r, 900)); await new Promise((r) => { if (m.loaded()) r(); else m.once("idle", r); });
        const ids = m.getStyle().layers.map((l) => l.id), vis = m.getLayer(PB.PARK_LAYER) ? m.getLayoutProperty(PB.PARK_LAYER, "visibility") || "visible" : "absent";
        return { miles: PB.milesAcross ? PB.milesAcross(m) : null, limit: PB.PARK_MILES, vis, green: ids.filter((i) => /landcover|wood|grass/.test(i)),
          parks: vis === "visible" ? m.queryRenderedFeatures({ layers: [PB.PARK_LAYER] }).length : 0, radarAbovePark: ids.indexOf("test-radar") > ids.indexOf(PB.PARK_LAYER), width: m.getContainer().clientWidth,
          lu: (PB.LANDUSE_LAYERS || []).map((id) => ({ id, vis: m.getLayer(id) ? m.getLayoutProperty(id, "visibility") || "visible" : "absent" })),
          luDrawn: (PB.LANDUSE_LAYERS || []).filter((id) => m.getLayer(id)).reduce((n, id) => n + m.queryRenderedFeatures({ layers: [id] }).length, 0),
          buildings: m.getLayer("pb-building") ? m.queryRenderedFeatures({ layers: ["pb-building"] }).length : -1,
          stadium: m.getLayer("pb-landuse-stadium") ? m.queryRenderedFeatures({ layers: ["pb-landuse-stadium"] }).length : -1,
          labels: ids.filter((i) => /^pb-label-/.test(i)).length, roads: m.queryRenderedFeatures({ layers: ids.filter((i) => /^pb-road/.test(i) && m.getLayer(i).type === "line") }).length }; }, { center: vk === "street" ? GABP : CVG, zoom });
      const t = `${tag} ${vk} (zoom ${zoom}, ${d.width} px, ${d.miles == null ? "?" : d.miles.toFixed(1)} mi across)`;
      check(!d.green.length, `${t}: no wood, grass or landcover fills (${d.green.join(", ") || "none"})`);
      if (d.miles != null && d.limit) {
        const want = d.miles <= d.limit ? "visible" : "none";
        check(d.vis === want, `${t}: park fill ${want === "visible" ? "shown" : "hidden"} (${d.vis}${d.vis === "visible" ? `, ${d.parks} park areas drawn` : ""})`);
        if (vk === "regional" || vk === "metro" && dev === "desktop") check(d.vis === "none", `${t}: no park fill at regional scale`);
      } else check(false, `${t}: PB.milesAcross and PB.PARK_MILES are available`);
      check(d.radarAbovePark, `${t}: TEST radar draws above the park fill`);
      if (d.miles != null && d.limit) { const want = d.miles <= d.limit ? "visible" : "none";
        check(d.lu.length === 2 && d.lu.every((x) => x.vis === want), `${t}: gray land-use fills ${want === "visible" ? "shown" : "hidden"} (${d.lu.map((x) => x.id.replace("pb-landuse-", "") + " " + x.vis).join(", ")}${want === "visible" ? `, ${d.luDrawn} areas drawn` : ""})`);
        if (vk === "regional" || vk === "metro" && dev === "desktop") check(d.lu.every((x) => x.vis === "none") && !d.luDrawn, `${t}: no gray land-use fill at metro or regional scale`); }
      check(d.roads > 0, `${t}: roads still draw (${d.roads} road features)`);
      if (vk === "street") check(d.buildings > 0 && d.stadium > 0, `${t}: buildings and the stadium footprint still draw at close street zoom (${d.buildings} buildings, ${d.stadium} stadium/pitch areas)`);
      const file = path.join(OUT, `${PREFIX}-${layout}-${dev}-${theme}-${vk}.png`);
      if (el) await el.screenshot({ path: file }); else await p.screenshot({ path: file });
    }
    check(!errs.length, `${tag}: no page errors${errs.length ? " (" + errs.join("; ") + ")" : ""}`);
    await ctx.close();
  }
  await b.close();
  console.log(fails ? `${fails} basemap green check(s) failed` : "all basemap green checks passed"); process.exit(fails ? 1 : 0);
})();
