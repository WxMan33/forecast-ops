/* NWS base alert colours on the map (heads-up#76, Dec 6): overlapping Flood Advisory, Flood Watch, Flood Warning and Flash Flood
   Warning (plus a Tornado Warning overlapping a Severe Thunderstorm Warning) over a dense green radar-like background, dark and
   light, standalone and in the Overview page's embed, desktop, and the standalone page on a phone. Checks:
   - every NWS alert polygon carries its official NWS Hazards Map colour (assets/nws-alert-colors.js) and a contrasting casing;
   - warning, watch and advisory casings follow the alert (not the theme), also after the theme switch;
   - warning/advisory labels: the alert colour as the halo, contrasting ink as the text;
   - legend and alert-detail swatches show the same colours; polygons stay selectable; no warning dot layers;
   - no page errors.
   SYNTHETIC data (TEST REPLAY) around a test venue; the green background is a synthetic image under the alert layers that
   stands in for dense radar returns (no live radar is fetched). Every other outside request answers an empty collection.
   Usage: node tools/threats-alert-colors-check.js http://host [outDir] [--ui=compact] [--before] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const args = process.argv.slice(2), flags = args.filter((a) => a.startsWith("--")), pos = args.filter((a) => !a.startsWith("--"));
const HOST = (pos[0] || "").replace(/\/$/, ""), OUT = path.resolve(pos[1] || "docs/threats/alert-colors-check"), UI = (flags.find((f) => f.startsWith("--ui=")) || "").slice(5), BEFORE = flags.includes("--before");
if (!HOST) { console.error("usage: node tools/threats-alert-colors-check.js http://host [outDir] [--ui=compact] [--before]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const OFFICIAL = { "Flood Advisory": "#00FF7F", "Flood Watch": "#2E8B57", "Flood Warning": "#00FF00", "Flash Flood Warning": "#8B0000", "Tornado Warning": "#FF0000", "Severe Thunderstorm Warning": "#FFA500" };
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "" : ".html";
const V = { lat: 39.0446, lon: -84.6723, name: "CVG airport (TEST)" }, H = 3600e3, CORS = { "access-control-allow-origin": "*" };
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "+00:00"), vt = (ms) => new Date(ms).toISOString().slice(2, 16).replace(/[-:]/g, "") + "Z";
const box = (lon, lat, dx, dy) => ({ type: "Polygon", coordinates: [[[lon - dx, lat - dy], [lon + dx, lat - dy], [lon + dx, lat + dy], [lon - dx, lat + dy], [lon - dx, lat - dy]]] });
/* [phen, sig, event, centre dx, dy (degrees from the venue), half-width, half-height]: the four flood products overlap around
   (-0.32, +0.24); the Flood Advisory alone (inside the watch) at (-0.6, +0.4); TOR and SVR overlap to the south-east */
const ALERTS = [["FA", "A", "Flood Watch", -0.3, 0.2, 0.55, 0.38], ["FA", "Y", "Flood Advisory", -0.45, 0.3, 0.22, 0.15], ["FL", "W", "Flood Warning", -0.2, 0.18, 0.2, 0.14],
  ["FF", "W", "Flash Flood Warning", -0.33, 0.24, 0.08, 0.06], ["TO", "W", "Tornado Warning", 0.4, -0.25, 0.12, 0.08], ["SV", "W", "Severe Thunderstorm Warning", 0.5, -0.2, 0.12, 0.08]];
const OVERLAP = [V.lon - 0.32, V.lat + 0.24], FA_ONLY = [V.lon - 0.6, V.lat + 0.4], CENTER = [V.lon - 0.1, V.lat + 0.05];
function alerts(now) {
  return { type: "FeatureCollection", features: ALERTS.map(([ph, sg, ev, dx, dy, w, h], i) => { const etn = String(i + 1 + (sg === "A" ? 700 : 100)).padStart(4, "0"), s = now - 20 * 60e3, e = now + (sg === "W" ? 2 : 8) * H;
    return { type: "Feature", geometry: box(V.lon + dx, V.lat + dy, w, h), properties: { id: "urn:test:colors:" + i, "@id": "https://api.weather.gov/alerts/urn:test:colors:" + i, event: ev, sent: iso(s), effective: iso(s), onset: iso(s), expires: iso(e), ends: iso(e),
      senderName: "NWS Wilmington OH (TEST REPLAY)", headline: ev + " (TEST REPLAY)", description: "TEST REPLAY", messageType: "Alert", status: "Actual", severity: "Severe", areaDesc: "Test County, KY", affectedZones: ["https://api.weather.gov/zones/county/KYC015"],
      geocode: { UGC: ["KYC015"] }, references: [], parameters: { VTEC: [`/O.NEW.KILN.${ph}.${sg}.${etn}.${vt(s)}-${vt(e)}/`] } } }; }) };
}
let pass = 0, fails = 0; const rows = [];
const check = (name, ok, detail) => { ok ? pass++ : fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 700))); };
async function open(b, dev, o = {}) {
  const ctx = await b.newContext(dev === "phone" ? { ...devices["iPhone 13"] } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }), p = await ctx.newPage(), errs = [];
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 200)));
  const host = new URL(HOST).host;
  await p.route(/.*/, (r) => { const u = new URL(r.request().url());
    if (u.host === host || /basemaps|openfreemap|cartocdn|protomaps|fonts|glyphs|sprite|unpkg|jsdelivr|cdnjs/.test(u.href)) return r.continue();
    if (/\/alerts\/active/.test(u.pathname)) return r.fulfill({ status: 200, headers: { "content-type": "application/geo+json", ...CORS }, body: JSON.stringify(alerts(Date.now())) });
    return r.fulfill({ status: 200, headers: { "content-type": "application/json", ...CORS }, body: '{"type":"FeatureCollection","features":[]}' }); });
  const qs = `lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}&radar=0${UI ? "&ui=" + UI : ""}`;
  let f = p, fe = null;
  if (o.embed) { await p.goto(`${HOST}/index${PAGE}?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 }); await p.locator("#threatsCard").scrollIntoViewIfNeeded().catch(() => {});
    fe = await p.waitForSelector("#txFrame[src]", { timeout: 30000 }); for (let i = 0; i < 80; i++) { f = await fe.contentFrame(); if (f && f.url().includes("threats")) break; await p.waitForTimeout(250); } }
  else await p.goto(`${HOST}/threats${PAGE}?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await f.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 90000 }).catch(() => {});
  await f.waitForFunction(() => { try { const s = window.__threats.map.getSource("active"), d = (s.serialize && s.serialize().data) || s._data; return d && d.features && d.features.length >= 6; } catch (e) { return false; } }, null, { timeout: 60000 }).catch(() => {});
  await f.waitForTimeout(1500);
  if (o.theme === "light") { await p.click("#themeBtn"); await p.waitForTimeout(2500); } // the page's own theme button; the embed follows it
  await greenRadar(f);
  return { ctx, p, f, fe, errs };
}
/* a dense green "radar" image (NWS reflectivity greens, 20-35 dBZ) under the alert layers; re-added if a theme switch reloads the style */
const greenRadar = (f) => f.evaluate(([lon, lat]) => { const m = window.__threats.map; if (m.getSource("test-green")) return;
  const cv = document.createElement("canvas"); cv.width = cv.height = 256; const g = cv.getContext("2d"), G = ["#02FD02", "#01C501", "#008E00", "#02FD02"];
  for (let y = 0; y < 256; y += 8) for (let x = 0; x < 256; x += 8) { g.fillStyle = G[(Math.floor(x / 24) + Math.floor(y / 40) + ((x * 7 + y * 13) % 3)) % 4]; g.fillRect(x, y, 8, 8); }
  m.addSource("test-green", { type: "image", url: cv.toDataURL("image/png"), coordinates: [[lon - 1.6, lat + 1.1], [lon + 1.6, lat + 1.1], [lon + 1.6, lat - 1.1], [lon - 1.6, lat - 1.1]] });
  const first = m.getStyle().layers.find((l) => l.source === "active"); m.addLayer({ id: "test-green", type: "raster", source: "test-green", paint: { "raster-opacity": 0.8 } }, first && first.id); }, [V.lon, V.lat]);
/* the map's own state: the active source's colours and casings, label colours, casing paints, the legend and dot layers */
const state = (f) => f.evaluate(async ([c]) => { const T = window.__threats, m = T.map; m.jumpTo({ center: c, zoom: 8 }); await new Promise((r) => m.once("idle", r)); await new Promise((r) => setTimeout(r, 300));
  const src = (id) => { const s = m.getSource(id); return ((s.serialize && s.serialize().data) || s._data || { features: [] }).features; }, ev = (id) => (T.data.products.find((p) => p.id === id) || {}).event;
  const active = {}; for (const x of src("active")) { const e = ev(x.properties.id); if (e) active[e] = { color: x.properties.color, case: x.properties.case, tc: x.properties.tc, hc: x.properties.hc, kind: x.properties.kind }; }
  const labels = {}; for (const x of src("labels")) { const e = ev(x.properties.id); if (e) labels[e] = { tc: x.properties.tc, hc: x.properties.hc }; }
  const paint = {}; for (const id of ["warn-case", "watch-case", "adv-case"]) paint[id] = m.getLayer(id) ? JSON.stringify(m.getPaintProperty(id, "line-color")) : null;
  const lg = document.getElementById("txLegendBody");
  return { theme: document.documentElement.getAttribute("data-theme"), active, labels, paint, legend: lg ? lg.innerHTML : "", dotLayers: m.getStyle().layers.filter((l) => /warn-dot/.test(l.id) || (l.type === "circle" && l.source === "labels")).map((l) => l.id) }; }, [CENTER]);
/* hit-test (the same fill layers a click uses) at a point, and a real click/tap there: what opens and the swatch colours shown */
async function at(r, dev, ll) {
  await r.f.evaluate(() => { const T = window.__threats; T.S.sel = null; T.S.point = null; T.drawAll(); const sb = document.getElementById("txSheetBtn"); if (sb && sb.offsetParent && sb.getAttribute("aria-expanded") === "true") sb.click(); });
  await r.f.waitForTimeout(600); if (r.fe) await r.fe.scrollIntoViewIfNeeded().catch(() => {});
  const pt = await r.f.evaluate(async (ll) => { const T = window.__threats, m = T.map; m.jumpTo({ center: ll, zoom: 8 }); await new Promise((res) => m.once("idle", res)); await new Promise((res) => setTimeout(res, 300));
    const q = m.project(ll), b = m.getCanvas().getBoundingClientRect(), layers = ["warn-fill", "watch-fill", "adv-fill"].filter((x) => m.getLayer(x));
    const under = [...new Set(m.queryRenderedFeatures(q, { layers }).map((x) => (T.data.products.find((p) => p.id === x.properties.id) || {}).event).filter(Boolean))].sort();
    return { x: b.left + q.x, y: b.top + q.y, under }; }, ll);
  let off = { x: 0, y: 0 }; if (r.fe) { const bb = await r.fe.boundingBox(); off = { x: bb.x, y: bb.y }; }
  if (dev === "phone") await r.p.touchscreen.tap(off.x + pt.x, off.y + pt.y); else await r.p.mouse.click(off.x + pt.x, off.y + pt.y);
  await r.f.waitForTimeout(1200);
  const res = await r.f.evaluate(() => { const T = window.__threats, sel = T.S.sel && T.data.products.find((p) => p.id === T.S.sel), body = document.getElementById("txPanelBody"), html = body ? body.innerHTML : "", text = body ? body.textContent.replace(/\s+/g, " ") : "";
    return { sel: sel ? sel.event : null, point: !!T.S.point, html, text: text.slice(0, 400) }; });
  return { under: pt.under, ...res };
}
const has = (html, hex) => html.toUpperCase().includes(hex.toUpperCase());
(async () => {
  const b = await chromium.launch(), runs = [];
  for (const layout of ["standalone", "overview"]) for (const theme of ["dark", "light"]) runs.push({ layout, dev: "desktop", theme });
  for (const theme of ["dark", "light"]) runs.push({ layout: "standalone", dev: "phone", theme });
  for (const run of runs) {
    const tag = `${run.layout} ${run.dev} ${run.theme}`, r = await open(b, run.dev, { embed: run.layout === "overview", theme: run.theme });
    const s = await state(r.f);
    check(`${tag}: theme is ${run.theme}`, s.theme === run.theme, s.theme);
    for (const [e, hex] of Object.entries(OFFICIAL)) { const a = s.active[e] || {}; rows.push({ run: tag, event: e, polygon: a.color, casing: a.case, labelHalo: (s.labels[e] || {}).hc, labelText: (s.labels[e] || {}).tc });
      check(`${tag}: ${e} polygon is the official ${hex} (got ${a.color})`, String(a.color).toUpperCase() === hex, a); }
    const NC = await r.f.evaluate(() => !!window.NwsAlertColors);
    if (NC) for (const e of Object.keys(OFFICIAL)) { const a = s.active[e] || {}, ink = await r.f.evaluate((h) => window.NwsAlertColors.ink(h), a.color);
      check(`${tag}: ${e} casing contrasts with its colour (${a.case})`, a.case === ink, a);
      if (s.labels[e]) check(`${tag}: ${e} label: halo ${s.labels[e].hc}, text ${s.labels[e].tc}`, String(s.labels[e].hc).toUpperCase() === OFFICIAL[e] && s.labels[e].tc === ink, s.labels[e]); }
    else check(`${tag}: the shared NWS colour table is loaded`, false, "window.NwsAlertColors missing");
    for (const id of ["warn-case", "watch-case", "adv-case"]) check(`${tag}: ${id} follows the alert colour (${s.paint[id]})`, s.paint[id] === '["get","case"]', s.paint);
    for (const e of ["Flood Advisory", "Flood Watch", "Flood Warning", "Flash Flood Warning"]) check(`${tag}: legend swatch for ${e} is ${OFFICIAL[e]}`, has(s.legend, OFFICIAL[e]), s.legend.length);
    check(`${tag}: no warning dot layers`, UI !== "compact" || s.dotLayers.length === 0, s.dotLayers);
    await r.f.evaluate(async (c) => { const m = window.__threats.map; m.jumpTo({ center: c, zoom: 8.6 }); await new Promise((res) => m.once("idle", res)); }, [V.lon - 0.22, V.lat + 0.16]);
    await r.f.waitForTimeout(500);
    await (r.fe || r.p).screenshot({ path: path.join(OUT, `colors-${run.layout}-${run.dev}-${run.theme}${BEFORE ? "-before" : ""}.png`) });
    let h = await at(r, run.dev, OVERLAP);
    check(`${tag}: the four flood polygons are all selectable at their overlap (${h.under.join(", ")})`, ["Flash Flood Warning", "Flood Advisory", "Flood Warning", "Flood Watch"].every((e) => h.under.includes(e)), h.under);
    check(`${tag}: a click/tap in the overlap lists them`, ["Flood Advisory", "Flood Warning", "Flood Watch", "Flash Flood Warning"].filter((e) => h.text.includes(e) || h.sel === e).length >= 2, { sel: h.sel, text: h.text });
    h = await at(r, run.dev, FA_ONLY);
    check(`${tag}: a click/tap inside the Flood Advisory opens it`, h.sel === "Flood Advisory" || h.text.includes("Flood Advisory"), { sel: h.sel, text: h.text });
    check(`${tag}: its detail/list swatch is ${OFFICIAL["Flood Advisory"]}`, has(h.html, OFFICIAL["Flood Advisory"]), h.text);
    if (run.theme === "dark" && run.dev === "desktop") await (r.fe || r.p).screenshot({ path: path.join(OUT, `colors-${run.layout}-${run.dev}-tap${BEFORE ? "-before" : ""}.png`) });
    check(`${tag}: no page errors`, !r.errs.length, r.errs);
    await r.ctx.close();
  }
  await b.close();
  fs.writeFileSync(path.join(OUT, `colors${BEFORE ? "-before" : ""}.json`), JSON.stringify({ host: HOST, ui: UI || "standard", rows, pass, fails }, null, 1));
  console.log(`\n${pass} passed, ${fails} failed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
