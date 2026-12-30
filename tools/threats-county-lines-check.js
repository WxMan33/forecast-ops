/* Threat Map county lines on the street map (heads-up#76): the street map's own county layer is left out, so lines are never
   drawn twice and the County lines toggle hides every county line (the toggle once left the street map's county lines at
   zoom 8+). Light and dark, zoom 9. Only the page and the street map's tiles load; every other feed answers 404.
   Usage: node tools/threats-county-lines-check.js http://host */
"use strict";
const HOST = (process.argv[2] || "").replace(/\/$/, ""); if (!HOST) { console.error("usage: node tools/threats-county-lines-check.js http://host"); process.exit(2); }
const { chromium } = require("playwright");
(async () => { const b = await chromium.launch(); let fail = 0; const ok = (n, c, x) => { console.log((c ? "ok  " : "FAIL") + " " + n + (x ? " " + JSON.stringify(x) : "")); if (!c) fail++; };
  for (const theme of ["light", "dark"]) {
    const p = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    await p.addInitScript((t) => localStorage.setItem("ops_theme", JSON.stringify(t)), theme);
    await p.route(/.*/, (r) => { const u = new URL(r.request().url()); return (u.host === new URL(HOST).host || /openfreemap/.test(u.host)) ? r.continue() : r.fulfill({ status: 404, body: "" }); });
    await p.goto(HOST + "/threats.html?lat=39.11&lon=-84.52&name=T&radar=0");
    await p.waitForFunction(() => window.__threats && window.__threats.ready && window.__threats.map.loaded(), null, { timeout: 90000 });
    const st = async () => p.evaluate(async () => { const T = window.__threats, m = T.map; m.jumpTo({ center: [-84.5, 39.1], zoom: 9 }); await new Promise((r) => m.once("idle", r));
      const L = m.getStyle().layers, vis = (id) => m.getLayer(id) ? (m.getLayoutProperty(id, "visibility") || "visible") : "absent";
      // every line layer that can draw admin_level 6 (counties) or is one of ours
      const countyish = L.filter((l) => l.type === "line" && (/cnty|county/.test(l.id) || JSON.stringify(l.filter || "").includes('"admin_level"],6') || JSON.stringify(l.filter || "").match(/admin_level.*<=.*6/))).map((l) => [l.id, vis(l.id)]);
      return { basemap: T.basemap, countyish, badges: L.some((l) => l.id === "pb-shield" && l.layout["icon-text-fit"] === "both") }; });
    let s = await st(); ok(theme + ": street map up", s.basemap === "street", s.basemap);
    ok(theme + ": street map county layer left out (no doubled lines)", !s.countyish.some(([id]) => id === "pb-boundary-county"), s.countyish);
    ok(theme + ": own county lines visible by default", s.countyish.some(([id, v]) => id === "cnty-lines" && v === "visible"), s.countyish);
    ok(theme + ": badges sized to text", s.badges);
    await p.evaluate(() => { const T = window.__threats; T.S.counties = false; T.drawAll(); });
    s = await st(); ok(theme + ": County lines off hides every county line layer", s.countyish.every(([, v]) => v !== "visible"), s.countyish);
    await p.close(); }
  await b.close(); console.log(fail ? fail + " failed" : "all passed"); process.exit(fail ? 1 : 0); })();
