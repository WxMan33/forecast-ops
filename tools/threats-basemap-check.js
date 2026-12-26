/* Basemap resilience (heads-up#76 7608099987, 7795523015): the Threat Map and the Overview's embedded map when the street map's
   tile host (OpenFreeMap) fails. Ported from the CARTO version of this check; the style itself is ours, built locally, so the
   page's 6 s test is the tiles' TileJSON.
   Modes (each on the standalone map and on the Overview embed, desktop):
     normal         the street map as it is (the control)
     style-blocked  the TileJSON request fails (connection refused)
     style-timeout  the TileJSON request hangs past the page's 6 s limit
     tiles-failed   the TileJSON loads, the street tiles (.pbf) fail; the street map's fonts still load
     tilehost-down  the TileJSON loads, everything else on the tile host fails (tiles; the fonts are hosted with the site)
     tiles-mixed    the style loads; every other street tile fails (a mixed outage): the outline map shows under the weather
                    and stays while tiles in view still fail, even as other tiles load; then the tiles come back and the page's
                    minute check (window.__threats.base.recheck) hides it again
     tile-isolated  one street tile at the venue fails: nothing changes (street map, no outline, no flicker, no TileJSON reload)
     nws-radar-down NWS alerts answer 503 and the radar host fails: the basemap must not change (street map, no outline)
     recovery       the TileJSON is blocked at first (outline map); the camera, selected time and layers are changed; the street map
                    comes back and the page's retry (window.__threats.retryStreet, the 5-minute timer's function) swaps to it; later the
                    street tiles fail (a second outage): the outline map shows again, then the tiles come back
   Each mode checks that the venue, the radar and the active warning areas are drawn, and that some geography is shown under
   them; recovery also checks the camera, time and layers are kept, with no layer, source or feature drawn twice, and that a
   theme change afterwards still works.
   Weather data: the Cleveland Dec 6 2026 17:14Z recording replayed at its own time with Date fixed, plus the SYNTHETIC
   Cleveland warnings (TEST REPLAY) of tools/threats-simplify-check.js. OpenFreeMap (TileJSON, tiles, fonts) is fetched live except where
   a mode blocks it.
   Usage: node tools/threats-basemap-check.js http://host <dec6 recording> [outDir] [--only=mode,mode] [--layout=standalone|overview] */
"use strict";
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path");
const args = process.argv.slice(2), flags = args.filter((a) => a.startsWith("--")), pos = args.filter((a) => !a.startsWith("--"));
const HOST = (pos[0] || "").replace(/\/$/, ""), REC = pos[1] && path.resolve(pos[1]), OUT = path.resolve(pos[2] || "docs/threats/basemap-check");
const opt = (k) => (flags.find((f) => f.startsWith("--" + k + "=")) || "").slice(k.length + 3);
const ONLY = opt("only").split(",").filter(Boolean), LAYOUTS = opt("layout") ? [opt("layout")] : ["standalone", "overview"];
if (!HOST || !REC) { console.error("usage: node tools/threats-basemap-check.js http://host <dec6 recording> [outDir] [--only=a,b] [--layout=standalone|overview]"); process.exit(2); }
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "" : ".html", CORS = { "access-control-allow-origin": "*" }, H = 3600e3;
const INDEX = JSON.parse(fs.readFileSync(path.join(REC, "index.json"), "utf8")), AT = Date.parse(INDEX.at) + 2 * 60e3;
const V = { lat: 41.5061, lon: -81.6995, name: "Huntington Bank Field" };
fs.mkdirSync(OUT, { recursive: true });

/* synthetic Cleveland warnings (TEST REPLAY), as in tools/threats-simplify-check.js ("busy") */
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "+00:00"), vt = (ms) => new Date(ms).toISOString().slice(2, 16).replace(/[-:]/g, "") + "Z";
const box = (lon, lat, dx, dy) => ({ type: "Polygon", coordinates: [[[lon - dx, lat - dy], [lon + dx, lat - dy], [lon + dx, lat + dy], [lon - dx, lat + dy], [lon - dx, lat - dy]]] });
const ALERTS = [["TO", "W", "Tornado Warning", 0.05, 0.02, 0.12, 0.07], ["SV", "W", "Severe Thunderstorm Warning", -0.02, -0.03, 0.22, 0.13], ["FF", "W", "Flash Flood Warning", 0.0, 0.05, 0.16, 0.1],
  ["FA", "Y", "Flood Advisory", -0.12, 0.0, 0.3, 0.18], ["SV", "W", "Severe Thunderstorm Warning", 0.42, -0.08, 0.1, 0.07]].map(([ph, sg, ev, dx, dy, w, h], i) => {
  const etn = String(i + 801).padStart(4, "0"), s = AT - 25 * 60e3, e = AT + (sg === "W" ? 1.5 : 6) * H;
  return { type: "Feature", geometry: box(V.lon + dx, V.lat + dy, w, h), properties: { id: "urn:test:cle:" + i, "@id": "https://api.weather.gov/alerts/urn:test:cle:" + i, event: ev, sent: iso(s), effective: iso(s), onset: iso(s), expires: iso(e), ends: iso(e),
    senderName: "NWS Cleveland OH (TEST REPLAY)", headline: ev + " issued for Cuyahoga County (TEST REPLAY)", description: "TEST REPLAY", messageType: "Alert", status: "Actual", severity: "Severe", certainty: "Observed", urgency: "Immediate", areaDesc: "Cuyahoga, OH",
    affectedZones: ["https://api.weather.gov/zones/county/OHC035"], geocode: { UGC: ["OHC035"], SAME: ["039035"] }, references: [], parameters: { VTEC: [`/O.NEW.KCLE.${ph}.${sg}.${etn}.${vt(s)}-${vt(e)}/`] } } }; });
const inside = (g, [x, y]) => { const r = g.coordinates[0]; let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };

const MODES = ["normal", "style-blocked", "style-timeout", "tiles-failed", "tilehost-down", "tiles-mixed", "tile-isolated", "nws-radar-down", "recovery"];
/* the z8 street tile holding the venue (vector tiles are 512 px: at zoom 8 MapLibre asks for z8 tiles) */
const tileOf = (lon, lat, z) => { const n = 2 ** z, r = (lat * Math.PI) / 180; return [Math.floor(((lon + 180) / 360) * n), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)]; };
const VT = tileOf(V.lon, V.lat, 8);
const mvtZXY = (u) => { const m = u.pathname.match(/\/(\d+)\/(\d+)\/(\d+)\.pbf$/); return m ? m.slice(1).map(Number) : null; };
const isStyle = (u) => u.host === "tiles.openfreemap.org" && u.pathname === "/planet", isTileHost = (u) => u.host === "tiles.openfreemap.org" && !isStyle(u);
let pass = 0, fails = 0; const rows = [];
const check = (name, ok, detail) => { ok ? pass++ : fails++; rows.push({ name, ok, detail: ok ? undefined : detail }); console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 600))); };

let t0g = Date.now(); const T0 = () => t0g;
async function open(b, mode, layout) { t0g = Date.now();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: "light" }), p = await ctx.newPage(), errs = [], net = { style: 0, tiles: 0, tilesFailed: 0, tilesOk: 0, fonts: 0, sprite: [] };
  const gate = { styleBlocked: mode === "style-blocked" || mode === "recovery", tiles: mode === "tiles-failed" ? "all" : mode === "tiles-mixed" ? "half" : mode === "tile-isolated" ? "one" : null };
  await p.clock.setFixedTime(new Date(AT));
  await p.addInitScript(() => { try { localStorage.setItem("ops_theme", JSON.stringify("light")); } catch (e) { /* none */ } });
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 200)));
  const host = new URL(HOST).host;
  await p.route(/.*/, async (r) => { const url = r.request().url(), u = new URL(url);
    if (u.host === host || u.protocol === "data:" || /fonts\.g/.test(u.host)) return r.continue();
    if (isStyle(u)) { net.style++;
      if (gate.styleBlocked) return r.abort("connectionrefused");
      if (mode === "style-timeout") { await new Promise((ok) => setTimeout(ok, 9000)); return r.abort("timedout").catch(() => {}); }
      return r.continue(); }
    if (isTileHost(u)) { const mvt = /\.pbf$/.test(u.pathname) && !/\/fonts\//.test(u.pathname), font = /\/fonts\//.test(u.pathname); if (mvt) net.tiles++; if (font) net.fonts++; if (/sprite/.test(u.pathname)) net.sprite.push(u.pathname.split("/").pop() + "@" + (Date.now() - T0()));
      const zxy = mvt && mvtZXY(u), failTile = mvt && (gate.tiles === "all" || (gate.tiles === "half" && zxy && zxy[0] >= 6 && (zxy[1] + zxy[2]) % 2 === 0) || (gate.tiles === "one" && zxy && zxy[0] === 8 && zxy[1] === VT[0] && zxy[2] === VT[1]));
      if (mvt && !failTile) net.tilesOk = (net.tilesOk || 0) + 1;
      if (failTile || mode === "tilehost-down") { if (mvt) net.tilesFailed++; return r.abort("failed"); }
      return r.continue(); }
    if (mode === "nws-radar-down") { if (u.host === "api.weather.gov") { net.nwsFailed = (net.nwsFailed || 0) + 1; return r.fulfill({ status: 503, headers: CORS, body: "down" }); }
      if (/\/radar\//.test(u.pathname)) { net.radarFailed = (net.radarFailed || 0) + 1; return r.abort("failed"); } }
    if (/\/alerts\/active/.test(u.pathname)) {
      const rec = INDEX.responses[url], base = rec ? JSON.parse(fs.readFileSync(path.join(REC, "bodies", rec.k), "utf8")) : { type: "FeatureCollection", features: [] };
      const pt = u.searchParams.get("point"), feats = pt ? ALERTS.filter((f) => inside(f.geometry, pt.split(",").map(Number).reverse())) : ALERTS;
      return r.fulfill({ status: 200, headers: { "content-type": "application/geo+json", ...CORS }, body: JSON.stringify({ ...base, features: [...(base.features || []), ...feats] }) }); }
    const rec = INDEX.responses[url];
    if (rec) return r.fulfill({ status: rec.status, headers: { "content-type": rec.type || "application/octet-stream", ...CORS }, body: fs.readFileSync(path.join(REC, "bodies", rec.k)) });
    return r.fulfill({ status: 404, headers: CORS, body: "not in the recording" }); });
  const qs = `lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}`, t0 = Date.now();
  let f = p;
  if (layout === "overview") { await p.goto(`${HOST}/index${PAGE}?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 }); await p.locator("#txFrame").first().scrollIntoViewIfNeeded().catch(() => {});
    const fe = await p.waitForSelector("#txFrame[src]", { timeout: 30000 }); for (let i = 0; i < 80; i++) { f = await fe.contentFrame(); if (f && f.url().includes("threats")) break; await p.waitForTimeout(250); } }
  else await p.goto(`${HOST}/threats${PAGE}?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await f.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 30000 }).catch(() => {});
  const readyMs = Date.now() - t0;
  const diag = process.env.BM_DIAG ? await f.evaluate(async () => { const T = window.__threats, m = T.map, r0 = T.ready, l = (m._listeners.load || []).length; m.triggerRepaint(); await new Promise((ok) => setTimeout(ok, 1500)); return { r0, loadListeners: l, afterRepaint: T.ready }; }) : await f.evaluate(() => { const T = window.__threats, m = T && T.map; if (!m) return "no map"; const st = m.style, sc = st.sourceCaches || st.tileManagers || {};
    return { ready: T.ready, loaded: m.loaded(), styleLoaded: m.isStyleLoaded(), tiles: m.areTilesLoaded(), fully: m._fullyLoaded, pending: Object.entries(sc).filter(([, c]) => !c.loaded()).map(([k, c]) => k + ":" + Object.values(c._tiles || {}).map((t) => t.state).join("/")) }; }).catch((e) => e.message);
  await f.waitForFunction(() => { try { const s = window.__threats.map.getSource("active"), d = (s.serialize && s.serialize().data) || s._data; return d && d.features && d.features.length >= 5; } catch (e) { return false; } }, null, { timeout: 60000 }).catch(() => {});
  // the venue's region, so the venue, radar and the TEST warnings are all in view
  // warning labels are off by default since the Startup/Reset change; turn them on so their drawing is checked under each outage
  await f.evaluate(() => { const T = window.__threats; if (T.setLabels && !T.S.show.labels) T.setLabels(true); });
  await f.evaluate((v) => window.__threats.map.jumpTo({ center: [v.lon, v.lat], zoom: 8 }), V);
  await f.waitForFunction(() => !window.__threats.S.radar || !!window.__threats.map.getLayer("radar"), null, { timeout: 30000 }).catch(() => {});
  await settle(f);
  return { ctx, p, f, errs, net, gate, readyMs, diag };
}
const settle = async (f, ms = 2500) => { await f.waitForFunction(() => { try { return window.__threats.map.loaded(); } catch (e) { return false; } }, null, { timeout: 20000 }).catch(() => {}); await f.waitForTimeout(ms); };
/* what is drawn: rendered features near the venue and across the view, per layer group */
const drawn = (f, v) => f.evaluate((v) => { const T = window.__threats, m = T.map, st = m.getStyle(), ids = st.layers.map((l) => l.id), has = (id) => !!m.getLayer(id);
  const vis = (id) => has(id) && m.getLayoutProperty(id, "visibility") !== "none", q = (layers, geom) => { const L = layers.filter(has); return L.length ? m.queryRenderedFeatures(geom, { layers: L }) : []; };
  const pv = m.project([v.lon, v.lat]), near = [[pv.x - 8, pv.y - 8], [pv.x + 8, pv.y + 8]];
  const src = (k) => { try { const s = m.getSource(k), d = (s.serialize && s.serialize().data) || s._data; return (d && d.features) || []; } catch (e) { return []; } };
  const baseSrc = Object.keys(st.sources).find((k) => st.sources[k].type === "vector"), baseLayers = baseSrc ? st.layers.filter((l) => l.source === baseSrc).map((l) => l.id) : [];
  const counts = {}; for (const id of ids) counts[id] = (counts[id] || 0) + 1;
  return { basemap: T.basemap, layers: ids.length, dupLayers: Object.keys(counts).filter((k) => counts[k] > 1), sources: Object.keys(st.sources), glyphs: st.glyphs,
    venuePt: (() => { const el = document.querySelector(".tx-pin .tx-pin-dot"); if (!el) return 0; const r = el.getBoundingClientRect(), c = m.getCanvas().getBoundingClientRect(), x = r.left + r.width / 2 - c.left, y = r.top + r.height / 2 - c.top;
      return r.width > 0 && getComputedStyle(el.closest(".tx-pin")).visibility !== "hidden" && Math.hypot(x - pv.x, y - pv.y) < 14 ? 1 : 0; })(), venueLabel: ((document.querySelector(".tx-pin .tx-pin-label") || {}).textContent || "").trim(), radarLayer: has("radar") && vis("radar"), radarLoaded: has("radar") ? m.isSourceLoaded("radar") : false, radarOn: T.S.radar,
    warnFill: q(["warn-fill"]).length, warnFillAtVenue: q(["warn-fill"], near).length, warnLabels: q(["warn-labels", "leader-labels"]).length,
    activeN: src("active").length, activeIds: src("active").map((x) => x.properties.id || x.id), labelsN: src("labels").length,
    states: vis("states") ? q(["states"]).length : -1, cities: vis("cities") ? q(["cities"]).length : -1, cityLabels: vis("cities") ? q(["cities"]).length : -1,
    base: baseLayers.length ? q(baseLayers).length : -1, baseSrcLoaded: baseSrc ? m.isSourceLoaded(baseSrc) : null, hu: has("hu-state") ? q(["hu-state"]).length : -1,
    baseDown: T.base ? T.base.down : null, glyphsDown: T.base ? T.base.glyphsDown : null, outlineLayers: ["lakes", "states", "cities"].filter(has).length, outlineVisible: ["lakes", "states", "cities"].filter(vis).length,
    camera: { c: m.getCenter().toArray(), z: m.getZoom() }, view: T.S.view, layersOn: Object.keys(T.S.layers).filter((k) => T.S.layers[k]), counties: T.S.counties, attrib: (document.querySelector(".maplibregl-ctrl-attrib") || {}).innerText || "" }; }, v);

async function shot(f, p, layout, mode, tag) {
  const file = path.join(OUT, `${layout}-${mode}${tag ? "-" + tag : ""}.png`);
  if (layout === "overview") { const el = await p.$("#txFrame"); if (el) await el.screenshot({ path: file }); } else await p.screenshot({ path: file });
}

(async () => {
  const b = await chromium.launch();
  for (const layout of LAYOUTS) for (const mode of MODES.filter((m) => !ONLY.length || ONLY.includes(m))) {
    const tag = `${layout}/${mode}`;
    let o;
    try {
      o = await open(b, mode, layout); const { p, f, errs, net } = o;
      const d = await drawn(f, V); await shot(f, p, layout, mode, mode === "recovery" ? "1-outline" : "");
      fs.writeFileSync(path.join(OUT, `${layout}-${mode}.json`), JSON.stringify({ readyMs: o.readyMs, diag: o.diag, net, d }, null, 1));
      const want = mode === "normal" || /^tile/.test(mode) || mode === "nws-radar-down" ? "street" : "fallback", weather = mode !== "nws-radar-down";
      check(`${tag}: map ready (${Math.round(o.readyMs / 100) / 10} s) on the ${want === "street" ? "street map" : "outline map"}, without a mouse move`, d.basemap === want && o.diag && o.diag.ready === true && o.readyMs < 20000, { basemap: d.basemap, readyMs: o.readyMs, diag: o.diag });
      if (mode === "style-timeout") check(`${tag}: the outline map came up after the 6 s limit, not later than about 15 s`, o.readyMs < 15000, o.readyMs);
      check(`${tag}: the venue pin is drawn at the venue, with its name`, d.venuePt >= 1 && /Huntington/.test(d.venueLabel), { pt: d.venuePt, label: d.venueLabel });
      if (weather) { check(`${tag}: radar is on and drawn`, d.radarOn && d.radarLayer && d.radarLoaded, { on: d.radarOn, layer: d.radarLayer, loaded: d.radarLoaded });
        check(`${tag}: the active warning areas are drawn, at the venue too`, d.warnFill >= 3 && d.warnFillAtVenue >= 1, { all: d.warnFill, venue: d.warnFillAtVenue });
        check(`${tag}: the official warning labels are drawn`, d.warnLabels >= 1, d.warnLabels); }
      if (want === "fallback") check(`${tag}: the outline map shows state lines${layout === "standalone" ? " and city names" : " (the small embed may hold no major city at this zoom)"}`, d.states > 0 && (layout !== "standalone" || d.cities > 0) && d.cities >= 0, { states: d.states, cities: d.cities });
      else if (mode === "normal") check(`${tag}: street map drawn, no outline map, its own fonts`, d.base > 0 && d.baseDown === false && d.outlineVisible === 0 && d.glyphsDown === false, { base: d.base, down: d.baseDown, outline: d.outlineVisible, glyphsDown: d.glyphsDown });
      else if (mode === "tile-isolated" || mode === "nws-radar-down") {
        check(`${tag}: the failure took effect (${mode === "tile-isolated" ? "the venue's street tile failed" : "NWS and radar requests failed"})`, mode === "tile-isolated" ? net.tilesFailed >= 1 : net.nwsFailed > 0 && net.radarFailed > 0, net);
        // watch the page for 4 s while the camera moves about: the outline map must neither show nor flicker, and the TileJSON is not asked again
        const flips = await f.evaluate(async (v) => { const T = window.__threats, m = T.map, seen = []; let last = T.base.down; const t = setInterval(() => { if (T.base.down !== last) { seen.push(T.base.down); last = T.base.down; } }, 50);
          m.jumpTo({ center: [v.lon + 0.05, v.lat + 0.03], zoom: 8.2 }); await new Promise((ok) => setTimeout(ok, 1500)); m.jumpTo({ center: [v.lon, v.lat], zoom: 8 }); await new Promise((ok) => setTimeout(ok, 2500)); clearInterval(t); return seen; }, V);
        const d2 = await drawn(f, V);
        check(`${tag}: the basemap does not change: street map, no outline map, no flicker, the TileJSON asked once`, d2.basemap === "street" && d2.base > 0 && d2.baseDown === false && d2.outlineVisible === 0 && flips.length === 0 && net.style === 1, { basemap: d2.basemap, base: d2.base, down: d2.baseDown, outline: d2.outlineVisible, flips, styleRequests: net.style });
        if (mode === "nws-radar-down") check(`${tag}: the venue pin is still drawn`, d2.venuePt >= 1, d2.venuePt); }
      else { check(`${tag}: some geography still drawn under the weather (street map, or the outline map's state lines)`, d.base > 0 || d.states > 0 || d.hu > 0, { base: d.base, states: d.states, hu: d.hu, tiles: net });
        check(`${tag}: the street tiles were requested and failed (the mode took effect)`, net.tilesFailed > 0, net);
        check(`${tag}: the outline map (state lines${layout === "standalone" ? ", lakes, cities" : ""}) shows under the weather`, d.baseDown === true && d.outlineVisible === 3 && d.states > 0, { down: d.baseDown, outline: d.outlineVisible, states: d.states });
        // the street map's Noto Sans is hosted with the site (assets/maps/fonts/noto-sans-v1), so a tile-host outage leaves the labels' fonts alone
        check(`${tag}: the street map's fonts (hosted with the site) still load, so they stay in use${mode === "tilehost-down" ? " though the tile host is down" : ""}`, d.glyphsDown === false && /noto-sans-v1/.test(d.glyphs || ""), { glyphsDown: d.glyphsDown, glyphs: d.glyphs });
        if (mode === "tiles-mixed") {
          check(`${tag}: a mixed outage: some street tiles load, some fail`, net.tilesOk > 0 && net.tilesFailed > 0 && d.base > 0, { ok: net.tilesOk, failed: net.tilesFailed, base: d.base });
          // a neighbouring area loads (new tiles, some fine) while tiles in view still fail: the outline must stay
          await f.evaluate((v) => window.__threats.map.jumpTo({ center: [v.lon + 0.6, v.lat], zoom: 8 }), V); await settle(f, 1500);
          await f.evaluate((v) => window.__threats.map.jumpTo({ center: [v.lon, v.lat], zoom: 8 }), V); await settle(f, 1500);
          const mid = await drawn(f, V);
          check(`${tag}: tiles loading elsewhere don't hide the outline while tiles in view still fail`, mid.baseDown === true && mid.outlineVisible === 3, { down: mid.baseDown, outline: mid.outlineVisible });
          // the street tiles come back: the page's minute check asks the failed tiles again and hides the outline
          o.gate.tiles = null; await f.evaluate(() => window.__threats.base.recheck()); await settle(f, 3000);
          const back = await drawn(f, V); await shot(f, p, layout, mode, "back");
          check(`${tag}: tiles back: the outline hides, street map drawn, the weather still drawn`, back.baseDown === false && back.outlineVisible === 0 && back.base > 0 && back.warnFill >= 3 && back.radarLayer && back.venuePt >= 1, { down: back.baseDown, outline: back.outlineVisible, base: back.base, w: back.warnFill, radar: back.radarLayer, pt: back.venuePt });
          check(`${tag}: no style reload through the outage (TileJSON asked once)`, net.style === 1, net.style); } }
      check(`${tag}: no layer drawn twice`, d.dupLayers.length === 0, d.dupLayers);
      if (mode === "recovery") {
        // change what the user would: the camera, the selected time and a layer; then the street map comes back
        await f.evaluate((v) => { const T = window.__threats; T.map.jumpTo({ center: [v.lon + 0.35, v.lat - 0.2], zoom: 8.6 }); }, V);
        await f.evaluate(() => { const b = document.querySelector('.tx-tb[data-view="day1"]'); if (b) b.click(); }); await settle(f, 1500);
        await f.evaluate(() => { const T = window.__threats; T.S.layers.winter = !T.S.layers.winter; T.S.counties = false; T.drawAll(); }); await settle(f, 1500);
        const before = await drawn(f, V);
        o.gate.styleBlocked = false; const styles0 = net.style;
        await f.evaluate(() => window.__threats.retryStreet()); await f.waitForFunction(() => window.__threats.basemap === "street", null, { timeout: 20000 }).catch(() => {}); await settle(f, 4000);
        const after = await drawn(f, V); await shot(f, p, layout, mode, "2-street");
        check(`${tag}: the street map is retried and taken back`, after.basemap === "street" && net.style > styles0, { b: after.basemap, req: net.style - styles0 });
        const dc = Math.hypot(after.camera.c[0] - before.camera.c[0], after.camera.c[1] - before.camera.c[1]), dz = Math.abs(after.camera.z - before.camera.z);
        check(`${tag}: the camera is kept`, dc < 1e-4 && dz < 1e-3, { before: before.camera, after: after.camera });
        check(`${tag}: the selected time is kept (Day 1)`, after.view === before.view && before.view === "day1", { before: before.view, after: after.view });
        check(`${tag}: the layers are kept (hazards, county lines off)`, JSON.stringify(after.layersOn) === JSON.stringify(before.layersOn) && after.counties === before.counties && after.radarOn === before.radarOn, { before: [before.layersOn, before.counties], after: [after.layersOn, after.counties] });
        check(`${tag}: the active areas and labels are the same, none twice`, after.activeN === before.activeN && new Set(after.activeIds).size === after.activeIds.length && after.labelsN === before.labelsN, { a: [before.activeN, after.activeN], l: [before.labelsN, after.labelsN] });
        check(`${tag}: no layer drawn twice; radar once`, after.dupLayers.length === 0, after.dupLayers);
        check(`${tag}: after recovery: the venue, radar and warnings drawn on the street map`, after.venuePt >= 1 && after.radarLayer && after.warnFill >= 1 && after.base > 0, { pt: after.venuePt, radar: after.radarLayer, w: after.warnFill, base: after.base });
        check(`${tag}: after recovery the attribution credits OpenFreeMap, OpenMapTiles and OpenStreetMap`, /OpenFreeMap/.test(after.attrib) && /OpenMapTiles/.test(after.attrib) && /OpenStreetMap/.test(after.attrib), after.attrib);
        // the retry timer runs every 5 minutes while the outline map is up: a second retry must not swap or add anything
        await f.evaluate(() => window.__threats.retryStreet()); await settle(f, 1500); const again = await drawn(f, V);
        check(`${tag}: a second retry changes nothing`, again.layers === after.layers && again.dupLayers.length === 0 && again.activeN === after.activeN, { l: [after.layers, again.layers] });
        // the theme still switches after recovery (both directions)
        const e0 = errs.length;
        await f.evaluate(() => { try { localStorage.setItem("ops_theme", JSON.stringify("dark")); } catch (e) { /* none */ } document.documentElement.dataset.theme = "dark"; window.dispatchEvent(new Event("ops:theme")); }); await settle(f, 3000);
        await f.evaluate(() => { try { localStorage.setItem("ops_theme", JSON.stringify("light")); } catch (e) { /* none */ } document.documentElement.dataset.theme = "light"; window.dispatchEvent(new Event("ops:theme")); }); await settle(f, 3000);
        const th = await drawn(f, V);
        check(`${tag}: a theme change after recovery keeps the weather drawn, nothing twice, no errors`, th.basemap === "street" && th.dupLayers.length === 0 && th.warnFill >= 1 && th.radarLayer && errs.length === e0, { d: th.dupLayers, w: th.warnFill, errs: errs.slice(e0) });
        check(`${tag}: after recovery the outline map's layers are kept (hidden) for a later outage`, th.outlineLayers === 3 && th.outlineVisible === 0 && th.baseDown === false, { layers: th.outlineLayers, visible: th.outlineVisible, down: th.baseDown });
        // a second outage: the street tiles fail (the source is asked again, as on expiry); the outline map must show again
        const cam = th.camera; o.gate.tiles = "all"; const failed0 = net.tilesFailed;
        await f.evaluate(() => { const T = window.__threats, s = T.map.getSource(T.base.src); s.setTiles(s.tiles); }); await settle(f, 3000);
        const second = await drawn(f, V); await shot(f, p, layout, mode, "3-second-outage");
        check(`${tag}: second outage: the street tiles failed again`, net.tilesFailed > failed0, net.tilesFailed - failed0);
        check(`${tag}: second outage: the outline map shows again (state lines${layout === "standalone" ? ", lakes, cities" : ""})`, second.baseDown === true && second.outlineVisible === 3 && second.states > 0, { down: second.baseDown, outline: second.outlineVisible, states: second.states });
        const keep = (x) => x.venuePt >= 1 && x.radarLayer && x.radarLoaded && x.warnFill >= 3 && x.warnFillAtVenue >= 1 && x.warnLabels >= 1 && Math.hypot(x.camera.c[0] - cam.c[0], x.camera.c[1] - cam.c[1]) < 1e-4 && Math.abs(x.camera.z - cam.z) < 1e-3 && x.dupLayers.length === 0;
        check(`${tag}: second outage: the venue, camera, radar, warning areas and labels all kept, nothing twice`, keep(second), { pt: second.venuePt, radar: [second.radarLayer, second.radarLoaded], w: [second.warnFill, second.warnFillAtVenue, second.warnLabels], cam: [cam, second.camera], dup: second.dupLayers });
        o.gate.tiles = null; await f.evaluate(() => window.__threats.base.recheck()); await settle(f, 3000);
        const third = await drawn(f, V);
        check(`${tag}: tiles back again: the outline hides, street map, the venue, camera, radar and warnings kept`, third.baseDown === false && third.outlineVisible === 0 && third.base > 0 && keep(third), { down: third.baseDown, outline: third.outlineVisible, base: third.base, pt: third.venuePt, w: third.warnFill, cam: third.camera });
        fs.writeFileSync(path.join(OUT, `${layout}-${mode}-after.json`), JSON.stringify({ before, after, again, theme: th, second, third }, null, 1));
      }
      check(`${tag}: no page errors`, errs.length === 0, errs);
    } catch (e) { check(`${tag}: ran`, false, e.message.slice(0, 300)); }
    if (o) await o.ctx.close();
  }
  await b.close();
  fs.writeFileSync(path.join(OUT, "basemap.json"), JSON.stringify({ host: HOST, at: new Date(AT).toISOString(), rows, pass, fails }, null, 1));
  console.log(`${pass} passed, ${fails} failed`); process.exit(fails ? 1 : 0);
})();
