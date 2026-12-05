/* NWS alert areas without dots (owner, heads-up#76 7447479367: "i dont want the dots, just a polygon for the wwas"), on the compact
   line (?ui=compact) and the Overview page's embed of it:
   - no warning marker layer (warn-dot / warn-dot-core) and no circle layer on the labels source; no dot rows in the legend;
   - overlapping Tornado and Severe Thunderstorm Warnings, a watch and an advisory are drawn as polygons at national and regional zoom;
   - a click or tap inside a polygon opens its alert, with warning labels Compact and Off;
   - phone and desktop, dark and light.
   SYNTHETIC data (TEST REPLAY): around the venue, a Tornado Warning overlapping a Severe Thunderstorm Warning, inside a Severe
   Thunderstorm Watch, and a Flood Advisory; one alert with no geometry; every other outside request answers an empty collection.
   Usage: node tools/threats-nodots-check.js http://host [outDir] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/nodots-check");
if (!HOST) { console.error("usage: node tools/threats-nodots-check.js http://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "" : ".html";
const V = { lat: 39.0446, lon: -84.6723, name: "CVG airport (TEST)" }, H = 3600e3, CORS = { "access-control-allow-origin": "*" };
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "+00:00"), vt = (ms) => new Date(ms).toISOString().slice(2, 16).replace(/[-:]/g, "") + "Z";
const box = (lon, lat, dx, dy) => ({ type: "Polygon", coordinates: [[[lon - dx, lat - dy], [lon + dx, lat - dy], [lon + dx, lat + dy], [lon - dx, lat + dy], [lon - dx, lat - dy]]] });
/* [phen, sig, event, centre dx, dy (degrees from the venue), half-width, half-height]; the TOR and SVR warnings overlap */
const ALERTS = [["TO", "W", "Tornado Warning", 0.3, -0.2, 0.16, 0.11], ["SV", "W", "Severe Thunderstorm Warning", 0.42, -0.14, 0.16, 0.11],
  ["SV", "A", "Severe Thunderstorm Watch", 0.2, -0.1, 1.1, 0.7], ["FA", "Y", "Flood Advisory", -0.5, 0.35, 0.14, 0.1], ["WI", "Y", "Wind Advisory", 0, 0, 0, 0, true]];
function alerts(now) {
  return { type: "FeatureCollection", features: ALERTS.map(([ph, sg, ev, dx, dy, w, h, nogeo], i) => { const etn = String(i + 1 + (sg === "A" ? 700 : 100)).padStart(4, "0"), s = now - 20 * 60e3, e = now + (sg === "W" ? 1 : 6) * H;
    return { type: "Feature", geometry: nogeo ? null : box(V.lon + dx, V.lat + dy, w, h), properties: { id: "urn:test:nodots:" + i, "@id": "https://api.weather.gov/alerts/urn:test:nodots:" + i, event: ev, sent: iso(s), effective: iso(s), onset: iso(s), expires: iso(e), ends: iso(e),
      senderName: "NWS Wilmington OH (TEST REPLAY)", headline: ev + " (TEST REPLAY)", description: "TEST REPLAY", messageType: "Alert", status: "Actual", severity: "Severe", areaDesc: "Test County, KY", affectedZones: nogeo ? ["https://api.weather.gov/zones/county/KYC015"] : [],
      geocode: { UGC: ["KYC015"] }, references: [], parameters: { VTEC: [`/O.NEW.KILN.${ph}.${sg}.${etn}.${vt(s)}-${vt(e)}/`] } } }; }) };
}
let pass = 0, fails = 0;
const check = (name, ok, detail) => { ok ? pass++ : fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 900))); };
async function open(b, dev, o = {}) {
  const ctx = await b.newContext(dev === "phone" ? { ...devices["iPhone 13"] } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }), p = await ctx.newPage(), errs = [];
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 200)));
  // warning labels Off is a device choice (Layers › Warning labels), remembered in storage; the Overview embed reads it too
  if (o.wlOff) await p.addInitScript(() => { try { localStorage.setItem("threats_wlabels_v1", "off"); } catch (e) { /* none */ } });
  const host = new URL(HOST).host;
  await p.route(/.*/, (r) => { const u = new URL(r.request().url());
    if (u.host === host || /basemaps|openfreemap|cartocdn|protomaps|fonts|glyphs|sprite|unpkg|jsdelivr|cdnjs/.test(u.href)) return r.continue();
    if (/\/alerts\/active/.test(u.pathname)) return r.fulfill({ status: 200, headers: { "content-type": "application/geo+json", ...CORS }, body: JSON.stringify(alerts(Date.now())) });
    return r.fulfill({ status: 200, headers: { "content-type": "application/json", ...CORS }, body: '{"type":"FeatureCollection","features":[]}' }); });
  const qs = `lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}&ui=compact${o.qs ? "&" + o.qs : ""}`;
  let f = p, fe = null;
  if (o.embed) { await p.goto(`${HOST}/index${PAGE}?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 }); await p.locator("#threatsCard").scrollIntoViewIfNeeded().catch(() => {});
    fe = await p.waitForSelector("#txFrame[src]", { timeout: 30000 }); for (let i = 0; i < 80; i++) { f = await fe.contentFrame(); if (f && f.url().includes("threats")) break; await p.waitForTimeout(250); } }
  else await p.goto(`${HOST}/threats${PAGE}?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await f.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 90000 }).catch(() => {});
  await f.waitForFunction(() => { try { const s = window.__threats.map.getSource("active"), d = (s.serialize && s.serialize().data) || s._data; return d && d.features && d.features.length >= 4; } catch (e) { return false; } }, null, { timeout: 60000 }).catch(() => {});
  await f.waitForTimeout(2000);
  if (o.theme === "light") { await p.click("#themeBtn"); await p.waitForTimeout(2500); } // the page's own theme button; the embed follows it
  return { ctx, p, f, fe, errs };
}
/* the map at a zoom around the warnings: layers, rendered polygons by kind and event, the legend's text and dot rows */
const look = (f, zoom, c = [V.lon - 0.05, V.lat + 0.05]) => f.evaluate(async ([zoom, c]) => { const T = window.__threats, m = T.map; m.jumpTo({ center: c, zoom }); await new Promise((r) => m.once("idle", r)); await new Promise((r) => setTimeout(r, 300));
  const st = m.getStyle().layers, fills = ["warn-fill", "watch-fill", "adv-fill"].filter((x) => m.getLayer(x)), ev = {};
  for (const x of m.queryRenderedFeatures({ layers: fills })) { const q = T.data.products.find((y) => y.id === x.properties.id); if (q) ev[q.event] = (ev[q.event] || 0) + 1; }
  const lg = document.getElementById("txLegendBody");
  return { zoom: m.getZoom(), dotLayers: st.filter((l) => /warn-dot/.test(l.id) || (l.type === "circle" && l.source === "labels")).map((l) => l.id), events: Object.keys(ev).sort(),
    legendDots: lg ? lg.querySelectorAll("circle").length : -1, legendText: lg ? lg.textContent : "", wl: T.S.wlabels, theme: document.documentElement.getAttribute("data-theme"),
    nogeo: T.data.products.filter((p) => p.event === "Wind Advisory").map((p) => !!p.geometry) }; }, [zoom, c]);
/* click (mouse) or tap (touch) at a lon/lat; returns what the side panel or sheet then names. The point is brought to the middle
   of the map first (a person pans to what they want), after any open sheet is closed, so nothing on the page covers it */
async function hit(r, dev, lonlat) {
  await r.f.evaluate(() => { const T = window.__threats; T.S.sel = null; T.S.point = null; T.drawAll(); const sb = document.getElementById("txSheetBtn"); if (sb && sb.offsetParent && sb.getAttribute("aria-expanded") === "true") sb.click(); });
  await r.f.waitForTimeout(700);
  if (r.fe) await r.fe.scrollIntoViewIfNeeded().catch(() => {});
  const pt = await r.f.evaluate(async (ll) => { const m = window.__threats.map; m.jumpTo({ center: ll, zoom: 8 }); await new Promise((res) => m.once("idle", res)); await new Promise((res) => setTimeout(res, 300));
    const q = m.project(ll), b = m.getCanvas().getBoundingClientRect(), x = b.left + q.x, y = b.top + q.y; return { x, y, reach: document.elementFromPoint(x, y) === m.getCanvas() }; }, lonlat);
  let off = { x: 0, y: 0 }; if (r.fe) { const bb = await r.fe.boundingBox(); off = { x: bb.x, y: bb.y }; }
  if (dev === "phone") await r.p.touchscreen.tap(off.x + pt.x, off.y + pt.y); else await r.p.mouse.click(off.x + pt.x, off.y + pt.y);
  await r.f.waitForTimeout(1200);
  const res = await r.f.evaluate(() => { const T = window.__threats, sel = T.S.sel && T.data.products.find((p) => p.id === T.S.sel), panel = ((document.getElementById("txPanelBody") || {}).textContent || "").replace(/\s+/g, " ");
    // one area: its detail opens (S.sel); several: "At this spot" lists every alert under the point
    const spot = T.S.point ? (panel.split(/NWS warnings, watches and advisories/)[0] || "") : "";
    return { sel: sel ? sel.event : null, spot: T.S.point ? ["Tornado Warning", "Severe Thunderstorm Warning", "Severe Thunderstorm Watch", "Flood Advisory"].filter((e) => spot.includes(e)) : [], panel: panel.slice(0, 300) }; });
  res.reach = pt.reach; return res;
}
const names = (h) => [h.sel, ...h.spot].filter(Boolean);
(async () => {
  const b = await chromium.launch();
  for (const layout of ["standalone", "overview"]) for (const dev of ["phone", "desktop"]) for (const theme of ["dark", "light"]) {
    const tag = `${layout} ${dev} ${theme}`, r = await open(b, dev, { embed: layout === "overview", theme });
    const nat = await look(r.f, 4.2);
    check(`${tag}: theme is ${theme}`, nat.theme === theme, nat.theme);
    check(`${tag}: no warning dot layer on the map`, nat.dotLayers.length === 0, nat.dotLayers);
    check(`${tag}: national zoom: TOR, SVR, watch and advisory polygons drawn`, ["Flood Advisory", "Severe Thunderstorm Warning", "Severe Thunderstorm Watch", "Tornado Warning"].every((e) => nat.events.includes(e)), nat);
    check(`${tag}: the alert with no geometry stays off the map`, !nat.events.includes("Wind Advisory") && nat.nogeo.every((g) => !g), nat);
    await (r.fe || r.p).screenshot({ path: path.join(OUT, `nodots-${layout}-${dev}-${theme}-national.png`) });
    const reg = await look(r.f, 8);
    check(`${tag}: regional zoom: TOR, SVR, watch and advisory polygons drawn`, ["Flood Advisory", "Severe Thunderstorm Warning", "Severe Thunderstorm Watch", "Tornado Warning"].every((e) => reg.events.includes(e)), reg);
    check(`${tag}: legend has no dot rows`, reg.legendDots === 0 && !/zoomed out/i.test(reg.legendText), { dots: reg.legendDots, text: reg.legendText.slice(0, 300) });
    await (r.fe || r.p).screenshot({ path: path.join(OUT, `nodots-${layout}-${dev}-${theme}-regional.png`) });
    // inside the Tornado Warning only (not the SVR overlap): it opens; inside only the watch: the watch; the advisory: the advisory
    let h = await hit(r, dev, [V.lon + 0.2, V.lat - 0.26]);
    check(`${tag}: tap inside the Tornado Warning opens it`, names(h).includes("Tornado Warning"), h);
    h = await hit(r, dev, [V.lon + 0.36, V.lat - 0.17]);
    check(`${tag}: tap in the TOR/SVR overlap offers both`, names(h).includes("Tornado Warning") && names(h).includes("Severe Thunderstorm Warning"), h);
    h = await hit(r, dev, [V.lon - 0.5, V.lat + 0.35]);
    check(`${tag}: tap inside the Flood Advisory opens it`, names(h).includes("Flood Advisory"), h);
    if (theme === "dark") await (r.fe || r.p).screenshot({ path: path.join(OUT, `nodots-${layout}-${dev}-tap.png`) });
    check(`${tag}: no page errors`, !r.errs.length, r.errs);
    await r.ctx.close();
    // warning labels Off: the polygons still open on tap
    const o = await open(b, dev, { embed: layout === "overview", theme, wlOff: true });
    const off = await look(o.f, 8);
    check(`${tag} labels Off: mode is off, polygons still drawn`, off.wl === "off" && off.events.includes("Tornado Warning") && off.dotLayers.length === 0, off);
    h = await hit(o, dev, [V.lon + 0.2, V.lat - 0.26]);
    check(`${tag} labels Off: tap inside the Tornado Warning opens it`, names(h).includes("Tornado Warning"), h);
    await o.ctx.close();
  }
  await b.close();
  console.log(`\n${pass} passed, ${fails} failed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
