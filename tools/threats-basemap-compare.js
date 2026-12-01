/* Street basemap before/after: the same Threats views on two hosted builds (A = before, B = after), screenshots side by side and the
   order of our own layers (everything that isn't the basemap's) compared, plus where they sit relative to the basemap's labels.
   Usage: node tools/threats-basemap-compare.js <hostA> <hostB> [outDir] */
"use strict";
const { chromium, devices } = require("playwright"), fs = require("fs"), path = require("path");
const [A, B] = process.argv.slice(2, 4).map((h) => (h || "").replace(/\/$/, "")), OUT = path.resolve(process.argv[4] || "docs/threats/basemap-compare");
if (!A || !B) { console.error("usage: node tools/threats-basemap-compare.js hostA hostB [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const CVG = "lat=39.0446&lon=-84.6723&name=" + encodeURIComponent("CVG airport");
const VIEWS = [
  ["active-national", `scenario=live&view=active&scope=national&layers=severe,flood,winter,heat,wind,tropical,coastal&radar=1&${CVG}`, null],
  ["active-street", `scenario=live&view=active&scope=national&layers=severe,flood,winter,heat,wind,tropical,coastal&radar=1&${CVG}`, [-84.51, 39.10, 10.5]],
  ["day2", `scenario=live&view=day2&scope=national&layers=severe,flood&radar=0&${CVG}`, null],
  ["coastal", "scenario=archive-coastal-flagler", null],
];
const passNotice = async (p) => { if (/External Content Notice/.test(await p.title().catch(() => ""))) { await Promise.all([p.waitForNavigation({ timeout: 60000 }).catch(() => {}), p.getByText("Open the page", { exact: false }).first().click()]); } };
const results = []; let fails = 0;
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); if (!ok) fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 700))); };
async function shot(b, host, dev, theme, q, cam, file) {
  const ctx = await b.newContext(dev === "phone" ? { ...devices["iPhone 13"] } : { viewport: { width: 1440, height: 900 } }), p = await ctx.newPage(), errs = [];
  p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => { if (m.type() === "error" && /layers\.|expression|style/i.test(m.text())) errs.push("style: " + m.text().split("\n")[0]); });
  await p.addInitScript((th) => { try { localStorage.setItem("ops_theme", JSON.stringify(th)); } catch (e) { /* none */ } }, theme);
  await p.goto(`${host}/threats.html?${q}`, { waitUntil: "domcontentloaded", timeout: 90000 }); await passNotice(p);
  await p.waitForFunction(() => window.__threats && window.__threats.map && window.__threats.map.isStyleLoaded(), null, { timeout: 90000 }).catch(() => {});
  await p.waitForTimeout(7000);
  if (cam) { await p.evaluate(([lon, lat, z]) => window.__threats.map.jumpTo({ center: [lon, lat], zoom: z }), cam); await p.waitForTimeout(5000); }
  const info = await p.evaluate(() => { const T = window.__threats, st = T.map.getStyle();
    /* ours: every layer on our own GeoJSON/image/raster sources, plus the state lines we draw from the basemap's tiles */
    T.isOurLayer = (l) => ["hu-state", "hu-state-case", "radar", "rain-obs", "rain-fcst"].includes(l.id) || (!!l.source && st.sources[l.source] && ["geojson", "image"].includes(st.sources[l.source].type)) || l.source === "radar";
    const ids = st.layers.map((l) => l.id), base = st.layers.filter((l) => !T.isOurLayer(l)).map((l) => l.id);
    const mine = st.layers.filter((l) => T.isOurLayer(l)).map((l) => l.id), lowest = ids.indexOf("watch-fill");
    /* what the street map draws on top of our lowest hazard fill: only labels may sit above our data (no roads, water, land or lines) */
    const above = st.layers.filter((l, i) => i > lowest && !T.isOurLayer(l)).map((l) => l.type + ":" + l.id);
    /* the forecaster's stack: every colour fill < radar < political boundaries < outlines (our non-boundary lines before the highlight) */
    const idx = (id) => ids.indexOf(id), hl = idx("hl");
    const fills = st.layers.filter((l) => T.isOurLayer(l) && (l.type === "fill" || (l.type === "raster" && !["radar", "rain-obs", "rain-fcst"].includes(l.id))) && l.id !== "lakes").map((l) => idx(l.id));
    const bounds = st.layers.filter((l) => l.type === "line" && (/^boundar(y|ies)$/.test(l["source-layer"] || "") || ["hu-state", "hu-state-case", "cnty-case", "cnty-lines"].includes(l.id))).map((l) => idx(l.id));
    const outlines = st.layers.filter((l, i) => T.isOurLayer(l) && i < hl && l.type === "line" && !["hu-state", "hu-state-case", "cnty-case", "cnty-lines", "states"].includes(l.id)).map((l) => idx(l.id));
    const roads = st.layers.filter((l) => !T.isOurLayer(l) && l.type === "line" && /^(roads|transportation)$/.test(l["source-layer"] || "") && !/^aeroway/.test(l.id)).map((l) => idx(l.id));
    const roadNames = st.layers.filter((l) => l.type === "symbol" && /^(roads|transportation_name)$/.test(l["source-layer"] || "")).map((l) => idx(l.id));
    const r = idx("radar"), maxFill = Math.max(...fills), minB = Math.min(...bounds), maxB = Math.max(...bounds), minR = Math.min(...roads), maxR = Math.max(...roads), minO = Math.min(...outlines), maxO = Math.max(...outlines);
    /* fills < radar < political boundaries < roads < outlines < road names (labels) */
    const boundsOver = bounds.length > 0 && roads.length > 0 && maxFill < minB && (r < 0 || (maxFill < r && r < minB)) && maxB < minR && maxR < minO && roadNames.every((i) => i > maxO);
    const bInfo = { fills: fills.length, radar: r >= 0, bounds: bounds.length, roads: roads.length, outlines: outlines.length, roadNames: roadNames.length };
    return { basemap: T.basemap, mine, boundsOver, bInfo, bounds: bounds.map((i) => ids[i]), aboveTypes: [...new Set(above.map((x) => x.split(":")[0]))], above, baseCount: base.length, attribution: (document.querySelector(".maplibregl-ctrl-attrib-inner") || {}).textContent || "" }; });
  await p.screenshot({ path: path.join(OUT, file) }); await ctx.close(); return { ...info, errs };
}
async function pair(b, f1, f2, label, out) {
  const p = await b.newPage({ viewport: { width: 1860, height: 100 }, deviceScaleFactor: 1 }), img = (f) => "data:image/png;base64," + fs.readFileSync(path.join(OUT, f)).toString("base64");
  await p.setContent(`<body style="margin:0;background:#111;color:#eee;font:600 15px system-ui"><div style="padding:8px 10px">${label}</div><div style="display:flex;gap:10px;padding:0 5px 8px"><figure style="margin:0;flex:1"><figcaption style="padding:3px 0">Before · CARTO</figcaption><img style="width:100%" src="${img(f1)}"></figure><figure style="margin:0;flex:1"><figcaption style="padding:3px 0">After · OpenFreeMap</figcaption><img style="width:100%" src="${img(f2)}"></figure></div>`);
  await p.waitForTimeout(200); const h = await p.evaluate(() => document.body.scrollHeight); await p.setViewportSize({ width: 1860, height: h });
  await p.screenshot({ path: path.join(OUT, out), type: "jpeg", quality: 78, fullPage: true }); await p.close();
}
(async () => {
  const b = await chromium.launch();
  for (const [key, q, cam] of VIEWS) for (const [dev, theme] of [["desktop", "dark"], ["desktop", "light"], ["phone", "dark"]]) {
    const tag = `${key}-${dev}-${theme}`, a = await shot(b, A, dev, theme, q, cam, `${tag}-A.png`), z = await shot(b, B, dev, theme, q, cam, `${tag}-B.png`);
    /* radar can still be loading on one build: compare the order without it. Above our data the street map may draw only its labels
       and its political boundaries */
    const strip = (m) => m.filter((x) => x !== "radar"), same = JSON.stringify(strip(a.mine)) === JSON.stringify(strip(z.mine)), labelsOnly = (x) => x.above.every((t) => t.startsWith("symbol:") || /^line:/.test(t)); // labels, boundaries and roads (checked by the stack test)
    check(`${tag}: basemap ${a.basemap} -> ${z.basemap}; our ${z.mine.length} layers in the same order: ${same}; street-map layers above our data: before ${a.above.length} (${a.aboveTypes.join("/") || "none"}), after ${z.above.length} (${z.aboveTypes.join("/") || "none"}); credit names OpenFreeMap and OpenStreetMap: ${/OpenFreeMap/.test(z.attribution) && /OpenStreetMap/.test(z.attribution)}; stack fills ${z.bInfo.fills} < radar${z.bInfo.radar ? "" : " (off)"} < boundaries ${z.bInfo.bounds} < roads ${z.bInfo.roads} < outlines ${z.bInfo.outlines} < road names ${z.bInfo.roadNames}: before ${a.boundsOver}, after ${z.boundsOver}`,
      z.basemap === "openfreemap" && same && labelsOnly(a) && labelsOnly(z) && z.boundsOver && a.boundsOver && /OpenFreeMap/.test(z.attribution) && /OpenStreetMap/.test(z.attribution) && !z.errs.length, { onlyA: a.mine.filter((x) => !z.mine.includes(x)), onlyB: z.mine.filter((x) => !a.mine.includes(x)), aboveA: a.above, aboveB: z.above, errs: z.errs });
    if (dev === "desktop" || key === "day2") await pair(b, `${tag}-A.png`, `${tag}-B.png`, `${key} · ${dev} · ${theme}`, `${tag}-compare.jpg`);
    fs.writeFileSync(path.join(OUT, `${tag}-layers.json`), JSON.stringify({ before: a, after: z }, null, 1));
  }
  await b.close(); fs.writeFileSync(path.join(OUT, "basemap-compare.json"), JSON.stringify({ A, B, at: new Date().toISOString(), results }, null, 1));
  console.log(`${results.length - fails} of ${results.length} passed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
