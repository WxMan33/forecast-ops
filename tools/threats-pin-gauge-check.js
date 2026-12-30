/* Near-pin dots (heads-up#76): the venue pin is an HTML button above the map, so a gauge (or any dot) under its dot or name label
   could not be clicked. LIVE alerts and LIVE NWPS gauges: the venue is put at an active Flood Warning with gauges (or --at=lat,lon).
   Desktop (mouse) and phone (touch):
     - every gauge drawn under the pin (dot or label) opens its own detail when tapped there
     - a tap on the pin where no dot is still opens the venue view (from the national view)
     - the pin from the keyboard (Enter) opens the venue view, never a dot
   Usage: node tools/threats-pin-gauge-check.js http://host [outDir] [--at=lat,lon]   Exit 0 when every check passes. */
"use strict";
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path");
const args = process.argv.slice(2), pos = args.filter((a) => !a.startsWith("--")), opt = (k) => (args.find((a) => a.startsWith("--" + k + "=")) || "").slice(k.length + 3);
const HOST = (pos[0] || "").replace(/\/$/, ""), OUT = path.resolve(pos[1] || "threats-pin-gauge-check");
if (!HOST) { console.error("usage: node tools/threats-pin-gauge-check.js http://host [outDir] [--at=lat,lon]"); process.exit(2); }
const PAGE = /\.(dev|app|com|io)$/.test(new URL(HOST).hostname) ? "" : ".html", UA = "(forecast-ops, github.com/WxMan33/forecast-ops)";
fs.mkdirSync(OUT, { recursive: true });
let pass = 0, fails = 0; const rows = [];
const check = (name, ok, detail) => { ok ? pass++ : fails++; rows.push({ name, ok, detail }); console.log((ok ? "PASS " : "FAIL ") + name + " :: " + JSON.stringify(detail).slice(0, 300)); };

async function findVenue() {
  if (opt("at")) { const [lat, lon] = opt("at").split(",").map(Number); return { lat, lon, why: "--at" }; }
  const j = await (await fetch("https://api.weather.gov/alerts/active?event=Flood%20Warning", { headers: { "user-agent": UA } })).json();
  for (const f of j.features) { if (!f.geometry || f.geometry.type !== "Polygon") continue; const r = f.geometry.coordinates[0];
    const lon = r.reduce((a, p) => a + p[0], 0) / r.length, lat = r.reduce((a, p) => a + p[1], 0) / r.length;
    const g = await (await fetch(`https://api.water.noaa.gov/nwps/v1/gauges?bbox.xmin=${lon - 0.1}&bbox.ymin=${lat - 0.08}&bbox.xmax=${lon + 0.1}&bbox.ymax=${lat + 0.08}&srid=EPSG_4326`)).json().catch(() => null);
    if (g && g.gauges && g.gauges.length) { const n = g.gauges[0]; return { lat: n.latitude, lon: n.longitude, why: f.properties.headline || f.properties.event, area: f.properties.areaDesc, nearGauge: n.lid }; } }
  return null;
}
const VPS = [["desktop", { viewport: { width: 1440, height: 900 } }], ["phone", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }]];
async function open(b, opts, V, scope) {
  const ctx = await b.newContext(opts), p = await ctx.newPage(), errs = [];
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 200)));
  const qs = `lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent("Flood Warning test venue (LIVE)")}&view=active&layers=flood&gauges=all&radar=0`;
  await p.goto(`${HOST}/threats${PAGE}?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await p.waitForFunction(() => window.__threats && window.__threats.ready && window.__threats.liveReady, null, { timeout: 90000 }).catch(() => {});
  if (scope === "national") { await p.click('[data-scope="national"]').catch(() => {}); await p.waitForTimeout(800); }
  await p.evaluate(() => { const T = window.__threats; T.S.layers.flood = true; T.S.gauges = "all"; T.S.sel = null; T.S.point = null; T.drawAll(); });
  await p.evaluate(async (v) => { const m = window.__threats.map; m.jumpTo({ center: [v.lon, v.lat], zoom: 8.6 }); await new Promise((r) => m.once("idle", r)); }, V);
  await p.waitForFunction(() => { try { return window.__threats.map.queryRenderedFeatures({ layers: ["gauge"] }).length >= 1; } catch (e) { return false; } }, null, { timeout: 45000 }).catch(() => {});
  await p.waitForTimeout(1200);
  return { ctx, p, errs };
}
// gauges whose screen point falls on the pin (dot or label), and a point on the pin with no dot within 14 px
const underPin = (p) => p.evaluate(() => {
  const T = window.__threats, m = T.map, c = m.getCanvas().getBoundingClientRect(), pin = document.querySelector(".tx-pin");
  const g = m.queryRenderedFeatures({ layers: ["gauge"] }).map((x) => ({ id: x.properties.id, ll: x.geometry.coordinates })).filter((x, i, a) => a.findIndex((w) => w.id === x.id) === i)
    .map((x) => { const q = m.project(x.ll); return Object.assign(x, { px: [Math.round(c.left + q.x), Math.round(c.top + q.y)] }); });
  const onPin = g.filter((x) => { const e = document.elementFromPoint(x.px[0], x.px[1]); return e && pin && pin.contains(e); });
  const all = m.queryRenderedFeatures().filter((f) => ["pirep-turb", "pirep-ice", "lsr", "gauge", "inc-pt", "aqmon", "apt", "tpts"].includes(f.layer.id)).map((f) => { const q = m.project(f.geometry.coordinates); return [c.left + q.x, c.top + q.y]; });
  let empty = null; if (pin) { const r = pin.getBoundingClientRect(); for (let y = r.top + 3; y < r.bottom - 2 && !empty; y += 3) for (let x = r.left + 3; x < r.right - 2 && !empty; x += 3) {
    const e = document.elementFromPoint(x, y); if (e && pin.contains(e) && all.every(([a, b]) => Math.hypot(a - x, b - y) > 14)) empty = [Math.round(x), Math.round(y)]; } }
  return { onPin, empty, pinBox: pin && (({ left, top, right, bottom }) => ({ left: Math.round(left), top: Math.round(top), right: Math.round(right), bottom: Math.round(bottom) }))(pin.getBoundingClientRect()) };
});
const state = (p) => p.evaluate(() => { const T = window.__threats, b = document.getElementById("txPanelBody"); return { scope: T.S.scope, sel: T.S.sel, point: !!T.S.point, hits: T.S.pointHits || null, title: ((b && b.querySelector(".px-title")) || {}).textContent || "" }; });
/* the dots a tap at this gauge's point hits, with the app's own padding (threats.js dotsAt: 6 px, 12 px on a phone). Gauges a few
   pixels apart (STIF1 and SJDF1 on the Steinhatchee, 6 px at this zoom) are one tap: the app lists them ("Under your click"). */
const hitIds = (p, vp, id) => p.evaluate(([vp, id]) => {
  const m = window.__threats.map, f = m.queryRenderedFeatures({ layers: ["gauge"] }).find((x) => x.properties.id === id); if (!f) return [];
  const q = m.project(f.geometry.coordinates), r = vp === "phone" ? 12 : 6;
  const layers = ["pirep-turb", "pirep-ice", "lsr", "gauge", "inc-pt", "aqmon", "apt", "tpts"].filter((l) => m.getLayer(l));
  return [...new Set(m.queryRenderedFeatures([[q.x - r, q.y - r], [q.x + r, q.y + r]], { layers }).map((x) => x.properties.id))];
}, [vp, id]);
const tap = (p, vp, pt) => vp === "phone" ? p.touchscreen.tap(pt[0], pt[1]) : p.mouse.click(pt[0], pt[1]);

(async () => {
  const V = await findVenue(); if (!V) { console.log("No active Flood Warning with an NWPS gauge right now: nothing to check (not a failure of the page)."); return; }
  console.log("venue", JSON.stringify(V));
  const b = await chromium.launch();
  for (const [vp, opts] of VPS) {
    // 1. gauges under the pin open their own detail
    let s = await open(b, opts, V, "venue"); const u = await underPin(s.p);
    check(`${vp}: at least one gauge sits under the venue pin (the case under test)`, u.onPin.length >= 1, { onPin: u.onPin.map((x) => x.id), pin: u.pinBox });
    await s.p.screenshot({ path: path.join(OUT, `${vp}-pin.png`) });
    for (const g0 of u.onPin.slice(0, 3)) {
      // fresh page state for each gauge: nothing open, the map back on the venue (an open sheet moves the map on the phone)
      await s.p.evaluate(async (v) => { const T = window.__threats; T.S.sel = null; T.S.point = null; T.drawAll(); const m = T.map; m.jumpTo({ center: [v.lon, v.lat], zoom: 8.6 }); await new Promise((r) => m.once("idle", r)); }, V);
      await s.p.waitForTimeout(600);
      const g = (await underPin(s.p)).onPin.find((x) => x.id === g0.id);
      if (!g) { check(`${vp}: ${g0.id} still under the pin after resetting the view (test setup)`, false, "moved off the pin"); continue; }
      const near = await hitIds(s.p, vp, g.id);
      await tap(s.p, vp, g.px); await s.p.waitForTimeout(2000); const st = await state(s.p);
      if (near.length <= 1) check(`${vp}: a tap on the pin over ${g.id} opens that gauge's own detail`, st.sel === g.id && !st.point && st.title.length > 0, st);
      else check(`${vp}: a tap on the pin over ${g.id}, with ${near.length - 1} other dot(s) under the same tap, lists them all ("Under your click")`,
        st.point && !st.sel && Array.isArray(st.hits) && near.every((id) => st.hits.includes(id)), Object.assign({ near }, st));
      if (g.id === u.onPin[0].id) await s.p.screenshot({ path: path.join(OUT, `${vp}-gauge-opened.png`) });
    }
    check(`${vp}: no page errors`, s.errs.length === 0, s.errs.slice(0, 3)); await s.ctx.close();
    // 2. a tap on the pin away from any dot opens the venue view (from National)
    s = await open(b, opts, V, "national"); const u2 = await underPin(s.p), before = await state(s.p);
    if (u2.empty) { await tap(s.p, vp, u2.empty); await s.p.waitForTimeout(1500); const st = await state(s.p);
      check(`${vp}: a tap on the pin where no dot is opens the venue view`, before.scope === "national" && st.scope === "venue" && !st.sel, { before: before.scope, after: st, at: u2.empty }); }
    else check(`${vp}: a tap on the pin where no dot is opens the venue view`, false, "no dot-free point on the pin");
    await s.ctx.close();
    // 3. keyboard: Enter on the pin opens the venue view, never a dot
    s = await open(b, opts, V, "national");
    await s.p.focus(".tx-pin"); await s.p.keyboard.press("Enter"); await s.p.waitForTimeout(1500); const st3 = await state(s.p);
    check(`${vp}: Enter on the pin opens the venue view, not a dot`, st3.scope === "venue" && !st3.sel, st3);
    await s.ctx.close();
  }
  await b.close();
  fs.writeFileSync(path.join(OUT, "summary.json"), JSON.stringify({ at: new Date().toISOString(), host: HOST, venue: V, pass, fails, rows }, null, 1));
  console.log(`${pass} passed, ${fails} failed`); process.exit(fails ? 1 : 0);
})();
