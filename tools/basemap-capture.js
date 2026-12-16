#!/usr/bin/env node
/* Same-view captures of the Predictable basemap design preview (basemap-preview.html).
   4 views (CONUS, Tri-State, Cincinnati, venue) x 2 weather states (quiet, synthetic active) x 3 themes (light, dark, TV).
   Light and dark at 1440x900, TV at 1920x1080. Weather is SYNTHETIC test shapes; the basemap tiles are live OpenFreeMap.
   Usage: node tools/basemap-capture.js http://127.0.0.1:8770 [outDir] */
const path = require("path"), fs = require("fs");
const { chromium } = require("playwright");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/basemap-captures");
if (!HOST) { console.error("usage: node tools/basemap-capture.js http://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const b = await chromium.launch();
  const rows = [];
  for (const theme of ["light", "dark", "tv"]) {
    const vp = theme === "tv" ? { width: 1920, height: 1080 } : { width: 1440, height: 900 };
    const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: 1 }), p = await ctx.newPage(), errs = [];
    p.on("pageerror", (e) => errs.push(e.message));
    for (const view of ["conus", "tristate", "cincy", "venue"]) for (const wx of ["quiet", "active"]) {
      const t0 = Date.now();
      await p.goto(`${HOST}/basemap-preview.html?capture=1&theme=${theme}&view=${view}&wx=${wx}`, { waitUntil: "load" });
      await p.waitForFunction(() => window.__ready === true, null, { timeout: 60000 }).catch(() => {});
      await p.waitForTimeout(600);
      const info = await p.evaluate(() => { const m = window.__map, st = m.getStyle(); return {
        zoom: +m.getZoom().toFixed(2), layers: st.layers.length,
        shields: m.queryRenderedFeatures({ layers: ["pb-shield"] }).length,
        labels: m.queryRenderedFeatures({ layers: st.layers.filter((l) => l.type === "symbol" && l.id.startsWith("pb-label")).map((l) => l.id) }).length,
        attribution: (document.querySelector(".maplibregl-ctrl-attrib-inner") || {}).textContent || "" }; });
      const file = `${theme}-${view}-${wx}.png`;
      await p.screenshot({ path: path.join(OUT, file) });
      rows.push({ file, theme, view, wx, ms: Date.now() - t0, ...info });
      console.log(`shot ${file} z${info.zoom} labels=${info.labels} shields=${info.shields} credit=${/OpenStreetMap/.test(info.attribution) ? "ok" : "MISSING"}`);
    }
    if (errs.length) console.log(`page errors (${theme}):`, errs.slice(0, 3));
    await ctx.close();
  }
  fs.writeFileSync(path.join(OUT, "captures.json"), JSON.stringify(rows, null, 1));
  const missing = rows.filter((r) => !/OpenStreetMap/.test(r.attribution));
  console.log(`${rows.length} captures, credit missing on ${missing.length}`);
  await b.close();
  process.exit(missing.length ? 1 : 0);
})();
