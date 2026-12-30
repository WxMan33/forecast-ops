/* Real river gauges (heads-up#76 7795523015): LIVE NWS alerts and LIVE NWPS gauges, no replay, no fixed clock. The venue is put at
   an active Flood Warning that has gauges (found from api.weather.gov at run time, or --at=lat,lon). On the Threat Map and in the
   Overview embed: a real gauge clicked opens its own detail with its own hydrograph (or a plain "Graph unavailable", never a quiet
   reading) and a station-specific water.noaa.gov link; then the same gauge with only its flood-stage request failing (every other
   request live) draws the graph without bands and says "Flood stages unavailable", never "No flooding". The street-map credit is
   checked in every capture. Results depend on what is live; the gauge used is written to the summary.
   Usage: node tools/threats-live-gauge-check.js http://host [outDir] [--at=lat,lon] */
"use strict";
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path");
const args = process.argv.slice(2), pos = args.filter((a) => !a.startsWith("--")), opt = (k) => (args.find((a) => a.startsWith("--" + k + "=")) || "").slice(k.length + 3);
const HOST = (pos[0] || "").replace(/\/$/, ""), OUT = path.resolve(pos[1] || "docs/threats/live-gauge-check");
if (!HOST) { console.error("usage: node tools/threats-live-gauge-check.js http://host [outDir] [--at=lat,lon]"); process.exit(2); }
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "" : ".html", UA = "(forecast-ops, github.com/WxMan33/forecast-ops)";
fs.mkdirSync(OUT, { recursive: true });
let pass = 0, fails = 0; const rows = [];
const check = (name, ok, detail) => { ok ? pass++ : fails++; rows.push({ name, ok, detail }); console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 500))); };

async function findVenue() {
  if (opt("at")) { const [lat, lon] = opt("at").split(",").map(Number); return { lat, lon, why: "--at" }; }
  const j = await (await fetch("https://api.weather.gov/alerts/active?event=Flood%20Warning", { headers: { "user-agent": UA } })).json();
  for (const f of j.features) { if (!f.geometry || f.geometry.type !== "Polygon") continue; const r = f.geometry.coordinates[0];
    const lon = r.reduce((a, p) => a + p[0], 0) / r.length, lat = r.reduce((a, p) => a + p[1], 0) / r.length;
    const g = await (await fetch(`https://api.water.noaa.gov/nwps/v1/gauges?bbox.xmin=${lon - 0.5}&bbox.ymin=${lat - 0.38}&bbox.xmax=${lon + 0.5}&bbox.ymax=${lat + 0.38}&srid=EPSG_4326`)).json().catch(() => null);
    if (g && g.gauges && g.gauges.length) return { lat: +lat.toFixed(4), lon: +lon.toFixed(4), why: f.properties.headline || f.properties.event, area: f.properties.areaDesc, gauges: g.gauges.length }; }
  return null;
}
async function open(b, V, layout, failStagesFor) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }), p = await ctx.newPage(), errs = [], asked = { detail: [], series: [], stagesFailed: 0 };
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 200)));
  await p.route(/api\.water\.noaa\.gov/, (r) => { const u = new URL(r.request().url()), m = /^\/nwps\/v1\/gauges\/([A-Z0-9]+)(\/stageflow)?$/i.exec(u.pathname);
    if (m && m[2]) asked.series.push(m[1]); else if (m) { asked.detail.push(m[1]); if (failStagesFor && m[1].toUpperCase() === failStagesFor) { asked.stagesFailed++; return r.fulfill({ status: 503, body: "unavailable", headers: { "access-control-allow-origin": "*" } }); } }
    return r.continue(); });
  const qs = `lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent("Flood Warning test venue (LIVE)")}&view=active&layers=flood&gauges=all&radar=0`;
  let f = p, fe = null;
  if (layout === "overview") { await p.goto(`${HOST}/index${PAGE}?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 }); await p.locator("#txFrame").first().scrollIntoViewIfNeeded().catch(() => {});
    fe = await p.waitForSelector("#txFrame[src]", { timeout: 30000 }); for (let i = 0; i < 80; i++) { f = await fe.contentFrame(); if (f && f.url().includes("threats")) break; await p.waitForTimeout(250); } }
  else await p.goto(`${HOST}/threats${PAGE}?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await f.waitForFunction(() => window.__threats && window.__threats.ready && window.__threats.liveReady, null, { timeout: 90000 }).catch(() => {});
  await f.evaluate(() => { const T = window.__threats; T.S.layers.flood = true; T.S.gauges = "all"; T.S.sel = null; T.S.point = null; T.drawAll(); });
  await f.evaluate(async (v) => { const m = window.__threats.map; m.jumpTo({ center: [v.lon, v.lat], zoom: 8.6 }); await new Promise((r) => m.once("idle", r)); }, V);
  await f.waitForFunction(() => { try { return window.__threats.map.queryRenderedFeatures({ layers: ["gauge"] }).length >= 1; } catch (e) { return false; } }, null, { timeout: 45000 }).catch(() => {});
  await p.waitForTimeout(1200);
  return { ctx, p, f, fe, errs, asked };
}
const gaugesDrawn = (f) => f.evaluate(() => { const T = window.__threats, m = T.map; return m.queryRenderedFeatures({ layers: ["gauge"] }).map((x) => ({ id: x.properties.id, rank: x.properties.rank, ll: x.geometry.coordinates }))
  .filter((v, i, a) => a.findIndex((w) => w.id === v.id) === i); });
async function clickAt(s, ll) {
  await s.f.evaluate(async (ll) => { const m = window.__threats.map; m.easeTo({ center: ll, duration: 0 }); await new Promise((r) => m.once("idle", r)); await new Promise((r) => setTimeout(r, 300)); }, ll);
  const q = await s.f.evaluate((ll) => { const m = window.__threats.map, c = m.getCanvas().getBoundingClientRect(), p = m.project(ll); return { x: c.left + p.x, y: c.top + p.y }; }, ll);
  if (s.fe) { const bb = await s.fe.boundingBox(); q.x += bb.x; q.y += bb.y; }
  await s.p.mouse.click(q.x, q.y); await s.p.waitForTimeout(600);
  await s.f.waitForFunction(() => { const h = document.querySelector("#txPanelBody [data-hydro]"); return h && h.dataset.hydro !== "loading"; }, null, { timeout: 20000 }).catch(() => {});
  await s.p.waitForTimeout(400);
}
const panel = (f) => f.evaluate(() => { const b = document.getElementById("txPanelBody"), T = window.__threats, h = b.querySelector("[data-hydro]"), a = b.querySelector("[data-hydro-link]"), st = b.querySelector("[data-hydro-stages]");
  return { sel: T.S.sel, point: !!T.S.point, title: (b.querySelector(".px-title") || {}).textContent || "", head: (b.querySelector(".px-headline") || {}).textContent || "", hydro: h ? h.dataset.hydro : null,
    svg: !!(h && h.querySelector("svg.hg path.hg-obs")), bands: h ? h.querySelectorAll('svg.hg rect[opacity=".3"]').length : 0, stages: st ? st.textContent.trim() : null, link: a ? a.href : null,
    hydroText: h ? h.textContent.replace(/\s+/g, " ").trim().slice(0, 300) : "", credit: (document.querySelector(".maplibregl-ctrl-attrib-inner") || {}).textContent || "" }; });

(async () => {
  const V = await findVenue(); if (!V) { console.log("No active Flood Warning with NWPS gauges right now: nothing to check (not a failure of the page)."); fs.writeFileSync(path.join(OUT, "summary.json"), JSON.stringify({ at: new Date().toISOString(), venue: null }, null, 1)); return; }
  console.log("venue", JSON.stringify(V));
  const b = await chromium.launch(), used = {};
  for (const layout of ["standalone", "overview"]) {
    const tag = layout === "overview" ? "Overview embed" : "Threat Map";
    let s = await open(b, V, layout);
    const g = await gaugesDrawn(s.f); check(`${tag}: real NWPS gauges drawn at the live Flood Warning`, g.length >= 1, { n: g.length });
    if (!g.length) { await s.ctx.close(); continue; }
    const pick = used.lid ? g.find((x) => x.id === "gauge-" + used.lid) || g[0] : [...g].sort((a, b2) => b2.rank - a.rank)[0];
    await clickAt(s, pick.ll); const d = await panel(s.f); const lid = (d.sel || "").replace(/^gauge-/, ""); used.lid = used.lid || lid; used.name = used.name || d.title;
    await s.p.screenshot({ path: path.join(OUT, `${layout}-real-gauge.png`) });
    check(`${tag}: a real gauge click opens that gauge's own detail (${lid} ${d.title})`, /^gauge-/.test(d.sel || "") && !d.point && d.title.length > 0, d);
    check(`${tag}: ${lid}: its hydrograph is drawn, or plainly "Graph unavailable" (never a quiet reading)`, (d.hydro === "ok" && d.svg) || (d.hydro === "failed" && /Graph unavailable/.test(d.hydroText) && /says nothing about the river/.test(d.hydroText)), { hydro: d.hydro, svg: d.svg, text: d.hydroText });
    check(`${tag}: ${lid}: the link names this station on water.noaa.gov`, !!d.link && d.link.toLowerCase() === "https://water.noaa.gov/gauges/" + lid.toLowerCase(), d.link);
    check(`${tag}: the street-map credit is shown`, /OpenFreeMap/.test(d.credit) && /OpenStreetMap/.test(d.credit), d.credit);
    check(`${tag}: no page errors`, s.errs.length === 0, s.errs); used[layout] = { lid, hydro: d.hydro, bands: d.bands, head: d.head };
    await s.ctx.close();
    // the same gauge with only its flood-stage request failing
    s = await open(b, V, layout, lid.toUpperCase());
    const g2 = await gaugesDrawn(s.f), again = g2.find((x) => x.id === "gauge-" + lid);
    if (!again) { check(`${tag}: ${lid} drawn again for the flood-stage failure`, false, g2.map((x) => x.id)); await s.ctx.close(); continue; }
    await clickAt(s, again.ll); const e = await panel(s.f); await s.p.screenshot({ path: path.join(OUT, `${layout}-stages-unavailable.png`) });
    const graphOk = e.hydro === "ok";
    check(`${tag}: ${lid} flood-stage request failed (the failure took effect)`, s.asked.stagesFailed >= 1, s.asked);
    check(`${tag}: ${lid} with flood stages unavailable: ${graphOk ? "the graph is drawn without bands and the panel says \"Flood stages unavailable\"" : "the series also failed: \"Graph unavailable\" shown"}`,
      graphOk ? e.bands === 0 && /Flood stages unavailable/.test(e.stages || "") && /says nothing about flooding/.test(e.stages || "") : e.hydro === "failed" && /Graph unavailable/.test(e.hydroText), { hydro: e.hydro, bands: e.bands, stages: e.stages, text: e.hydroText });
    check(`${tag}: ${lid} never claims "No flooding" while its stages are unknown`, !/No flooding/.test(e.hydroText), e.hydroText);
    check(`${tag}: ${lid} keeps the gauge's own category`, e.head === used[layout].head, { before: used[layout].head, now: e.head });
    check(`${tag}: no page errors (flood stages unavailable)`, s.errs.length === 0, s.errs);
    await s.ctx.close();
  }
  await b.close();
  fs.writeFileSync(path.join(OUT, "summary.json"), JSON.stringify({ host: HOST, at: new Date().toISOString(), venue: V, used, pass, fails, rows }, null, 1));
  console.log(`${pass} passed, ${fails} failed`); process.exit(fails ? 1 : 0);
})();
