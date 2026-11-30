/* Report icons on a hosted Threats page (TEST REPLAY): one NWS observed report of every kind (tornado, hail, wind, flood, heavy
   rain, snow, sleet, freezing rain) and SPC's three (tornado, wind, hail) around CVG, routed into the page's own feeds.
   Checked on desktop (dark and light basemaps) and a 390 px phone:
     - both report layers are icon (symbol) layers and every icon image exists, also after the theme is switched;
     - every report is drawn on screen as its own icon (rendered features by kind);
     - a tapped icon opens that report;
     - the legend and the report lists draw the same glyphs (inline SVG paths, not dots);
   with a close-up screenshot of the icons and one of the legend.
   Usage: node tools/threats-report-icons-check.js https://<host> [outDir] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/report-icons-check");
if (!HOST) { console.error("usage: node tools/threats-report-icons-check.js https://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const results = []; let fails = 0;
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); if (!ok) fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 900))); };
const passNotice = async (p) => { if (/External Content Notice/.test(await p.title().catch(() => ""))) { await Promise.all([p.waitForNavigation({ timeout: 60000 }).catch(() => {}), p.getByText("Open the page", { exact: false }).first().click()]); } };
const CVG = "lat=39.0446&lon=-84.6723&name=" + encodeURIComponent("CVG airport, Cincinnati/Northern Kentucky");
const IEM = /mesonet\.agron\.iastate\.edu\/geojson\/lsr\.geojson/;
const DEVICES = { desktop: { viewport: { width: 1440, height: 900 } }, phone: { ...devices["iPhone 13"] } };
/* the replay: eight NWS reports in a ring around CVG, SPC's three to the west */
const OBS = [["TORNADO", "tornado"], ["HAIL", "hail", 1.25], ["TSTM WND DMG", "wind"], ["FLASH FLOOD", "flood"], ["HEAVY RAIN", "rain", 2.1, "INCH"], ["HEAVY SNOW", "snow", 6, "INCH"], ["SLEET", "sleet", 0.5, "INCH"], ["FREEZING RAIN", "fzra", 0.25, "INCH"]];
const feat = (o) => ({ type: "Feature", properties: { wfo: "ILN", type: "S", magf: o.mag == null ? null : String(o.mag), magnitude: o.mag == null ? null : o.mag, unit: o.unit || "", qualifier: "M", county: "Boone", state: "KY", st: "KY", source: "Trained Spotter", remark: "TEST REPLAY report.", city: o.city, product_id: "202611271700-KILN-NWUS51-LSRILN", typetext: o.typetext, valid: o.valid }, geometry: { type: "Point", coordinates: [o.lon, o.lat] } });

async function open(b, dev, theme) {
  const ctx = await b.newContext(DEVICES[dev]), p = await ctx.newPage(), errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  const now = new Date(), valid = new Date(now - 40 * 60e3).toISOString().replace(/\.\d+Z$/, "Z");
  const fc = { type: "FeatureCollection", features: OBS.map(([typetext, cat, mag, unit], i) => { const a = (i / OBS.length) * 2 * Math.PI; return feat({ typetext, mag, unit, city: "TEST " + cat, valid, lat: 39.06 + 0.32 * Math.sin(a), lon: -84.55 + 0.42 * Math.cos(a) }); }) };
  const hh = String(now.getUTCHours()).padStart(2, "0"), mm = String(Math.max(0, now.getUTCMinutes() - 30)).padStart(2, "0");
  const csv = `Time,F_Scale,Location,County,State,Lat,Lon,Comments\n${hh}${mm},UNK,TEST tornado,Dearborn,IN,39.20,-85.40,TEST REPLAY. (ILN)\nTime,Speed,Location,County,State,Lat,Lon,Comments\n${hh}${mm},65,TEST wind,Ripley,IN,39.00,-85.45,TEST REPLAY. (ILN)\nTime,Size,Location,County,State,Lat,Lon,Comments\n${hh}${mm},175,TEST hail,Ohio,IN,38.85,-85.30,TEST REPLAY. (ILN)\n`;
  const csvHead = "Time,F_Scale,Location,County,State,Lat,Lon,Comments\nTime,Speed,Location,County,State,Lat,Lon,Comments\nTime,Size,Location,County,State,Lat,Lon,Comments\n";
  const spcHdr = { "content-type": "text/csv", "access-control-allow-origin": "*", "X-Upstream-Fetched-At": now.toISOString(), "Access-Control-Expose-Headers": "X-Upstream-Fetched-At" };
  await p.route(IEM, (r) => r.fulfill({ status: 200, headers: { "content-type": "application/json", "access-control-allow-origin": "*" }, body: JSON.stringify(fc) }));
  await p.route(/\/api\/spc\/reports\/today|climo\/reports\/today_filtered\.csv/, (r) => r.fulfill({ status: 200, headers: spcHdr, body: csv }));
  await p.route(/\/api\/spc\/reports\/yesterday|climo\/reports\/yesterday_filtered\.csv/, (r) => r.fulfill({ status: 200, headers: spcHdr, body: csvHead }));
  await p.addInitScript((th) => { try { if (sessionStorage.getItem("__iconcheck")) return; sessionStorage.setItem("__iconcheck", "1"); localStorage.setItem("ops_theme", JSON.stringify(th)); localStorage.setItem("threats_obs", "1"); } catch (e) { /* none */ } }, theme);
  await p.goto(HOST + "/threats.html?" + CVG + "&view=active&scope=national&radar=0", { waitUntil: "domcontentloaded", timeout: 60000 }); await passNotice(p);
  await p.waitForFunction(() => window.__threats && window.__threats.ready && window.__threats.data.sources.obs && window.__threats.data.sources.obs.state === "ok", null, { timeout: 120000 }).catch(() => {});
  await p.evaluate(() => { const T = window.__threats; T.S.layers.severe = true; T.S.auto = false; T.drawAll(); });
  /* every report in view, above the phone's bottom sheet */
  await p.evaluate((ph) => window.__threats.map.fitBounds([[-85.6, 38.62], [-84.05, 39.5]], { padding: ph ? { top: 120, bottom: Math.round(window.innerHeight * 0.48), left: 24, right: 24 } : { top: 120, bottom: 60, left: 60, right: 60 }, duration: 0 }), dev === "phone");
  await p.waitForTimeout(5000);
  return { ctx, p, errs };
}
const read = (p) => p.evaluate(() => { const T = window.__threats, m = T.map, lay = (id) => m.getLayer(id) ? m.getLayer(id).type : null;
  const img = [];
  for (const [src, types] of [["lsr", ["tornado", "wind", "hail"]], ["obs", ["tornado", "hail", "wind", "flood", "rain", "snow", "sleet", "fzra"]]]) for (const t of types) img.push([`rpt-${t}-${src}`, m.hasImage(`rpt-${t}-${src}`)]);
  const shown = (id, k) => m.queryRenderedFeatures({ layers: [id] }).reduce((a, f) => ((a[f.properties[k]] = (a[f.properties[k]] || 0) + 1), a), {});
  /* the two report sections of the legend only: observed reports, and SPC's storm reports */
  const spcSec = [...document.querySelectorAll(".lg-h")].find((h) => /^Storm reports/.test(h.textContent));
  const lg = [...document.querySelectorAll("[data-lg=obs] .lg-row"), ...(spcSec ? spcSec.parentElement.querySelectorAll(".lg-row") : [])];
  return { layers: { lsr: lay("lsr"), obs: lay("obs") }, images: img, obs: shown("obs", "cat"), lsr: shown("lsr", "type"), legendGlyphs: lg.map((r) => ({ text: r.textContent.trim().slice(0, 40), paths: r.querySelectorAll("svg path").length, dots: r.querySelectorAll("svg circle, svg rect").length })) };
});

(async () => {
  const b = await chromium.launch();
  for (const [dev, theme] of [["desktop", "dark"], ["desktop", "light"], ["phone", "dark"]]) {
    const { ctx, p, errs } = await open(b, dev, theme), tag = `${dev}-${theme}`;
    const r = await read(p); await p.screenshot({ path: path.join(OUT, `icons-${tag}.png`) });
    const want = ["tornado", "hail", "wind", "flood", "rain", "snow", "sleet", "fzra"];
    check(`(${dev}, ${theme}) both report layers are icon layers (${r.layers.lsr}, ${r.layers.obs}); all ${r.images.length} icon images exist; on screen NWS ${JSON.stringify(r.obs)}, SPC ${JSON.stringify(r.lsr)}`,
      r.layers.lsr === "symbol" && r.layers.obs === "symbol" && r.images.every(([, ok]) => ok) && want.every((k) => r.obs[k] >= 1) && ["tornado", "wind", "hail"].every((k) => r.lsr[k] >= 1) && !errs.length, { r, errs });
    /* tap a report icon nothing else covers (the venue pin's label can sit over one): that report opens */
    const pt = await p.evaluate(() => { const T = window.__threats, r = T.map.getCanvas().getBoundingClientRect(), names = { fzra: "Freezing rain", sleet: "Sleet", snow: "Snow", rain: "Heavy rain", flood: "Flood", hail: "Hail", wind: "Wind", tornado: "Tornado" };
      for (const cat of ["fzra", "sleet", "snow", "flood", "rain", "hail", "wind", "tornado"]) { const f = T.map.queryRenderedFeatures({ layers: ["obs"] }).find((x) => x.properties.cat === cat); if (!f) continue;
        const q = T.map.project(f.geometry.coordinates), x = r.left + q.x, y = r.top + q.y, e = document.elementFromPoint(x, y); if (e && e.tagName === "CANVAS") return { x, y, cat, name: names[cat] }; }
      return null; });
    if (pt) { if (dev === "phone") await p.touchscreen.tap(pt.x, pt.y); else await p.mouse.click(pt.x, pt.y); await p.waitForTimeout(1500); } // a real tap on the phone
    const opened = await p.evaluate(() => { const b = document.getElementById("txPanelBody"); return b ? b.innerText.replace(/\s+/g, " ").slice(0, 160) : ""; });
    check(`(${dev}, ${theme}) tapping the ${pt ? pt.cat : "?"} icon opens its report: '${opened.slice(0, 90)}'`, !!pt && /LOCAL STORM REPORT/i.test(opened) && new RegExp("TEST " + pt.cat, "i").test(opened), { pt, opened });
    /* legend: glyphs, not dots */
    await p.evaluate(() => { const b = document.querySelector("[data-legend-toggle], #txLegendBtn, .tx-legend-btn"); if (b) b.click(); }); await p.waitForTimeout(800);
    const r2 = await read(p); await p.screenshot({ path: path.join(OUT, `legend-${tag}.png`) });
    const g = r2.legendGlyphs.filter((x) => x.paths > 0);
    check(`(${dev}, ${theme}) the legend draws report glyphs (${g.length} rows with glyph paths, ${r2.legendGlyphs.filter((x) => x.dots > 0 && !x.paths).length} with old dots): ${g.map((x) => x.text.slice(0, 18)).join(" | ")}`, g.length >= 8 && r2.legendGlyphs.every((x) => !(x.dots > 0 && !x.paths)), { legend: r2.legendGlyphs });
    /* switch the theme: icons still there */
    if (dev === "desktop") { await p.evaluate((th) => { try { localStorage.setItem("ops_theme", JSON.stringify(th)); } catch (e) { /* none */ } document.documentElement.dataset.theme = th; window.dispatchEvent(new Event("ops:theme")); }, theme === "dark" ? "light" : "dark"); await p.waitForTimeout(6000);
      const r3 = await read(p); check(`(${dev}) after switching the theme from ${theme}: icon layers ${r3.layers.lsr}/${r3.layers.obs}, images ${r3.images.filter(([, ok]) => ok).length}/${r3.images.length}, on screen NWS ${Object.keys(r3.obs).length} kinds, SPC ${Object.keys(r3.lsr).length}`,
        r3.layers.obs === "symbol" && r3.images.every(([, ok]) => ok) && Object.keys(r3.obs).length === 8 && Object.keys(r3.lsr).length === 3, r3); }
    await ctx.close();
  }
  await b.close();
  fs.writeFileSync(path.join(OUT, "report-icons-check.json"), JSON.stringify({ host: HOST, at: new Date().toISOString(), results }, null, 1));
  console.log(`${results.length - fails} of ${results.length} passed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
