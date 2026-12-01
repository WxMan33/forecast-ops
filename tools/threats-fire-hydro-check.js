/* Flame icons, our own hydrograph and the quick selects on a hosted Threats page.
     fires:     the archived NIFC incidents sample draws wildfires as flame symbols (layer inc-pt is a symbol layer with fire-* images);
                the list and legend swatches are flames too.
     hydrograph: live, CVG venue: the Ohio River at Cincinnati (CCNO1) opened from the map's gauge data; the panel draws our SVG with
                the observed line, the NWS forecast (when issued), the flood-stage lines and a summary.
     quick selects: the Layers menu shows Severe, Flooding, Winter, Fire weather, Tropical, Heat & cold; Fire weather turns on fire,
                smoke and wind only, radar off, and shows pressed.
   Desktop and a 390 px phone, dark. Usage: node tools/threats-fire-hydro-check.js https://<host> [outDir] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/fire-hydro-check");
if (!HOST) { console.error("usage: node tools/threats-fire-hydro-check.js https://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const results = []; let fails = 0;
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); if (!ok) fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 700))); };
const passNotice = async (p) => { if (/External Content Notice/.test(await p.title().catch(() => ""))) { await Promise.all([p.waitForNavigation({ timeout: 60000 }).catch(() => {}), p.getByText("Open the page", { exact: false }).first().click()]); } };
const DEV = { desktop: { viewport: { width: 1440, height: 900 } }, phone: { ...devices["iPhone 13"] } };
async function open(b, dev, q) {
  const ctx = await b.newContext(DEV[dev]), p = await ctx.newPage(), errs = [];
  p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => { if (m.type() === "error" && /layers\.|expression|style|image/i.test(m.text())) errs.push("console: " + m.text().split("\n")[0]); });
  await p.addInitScript(() => { try { localStorage.setItem("ops_theme", JSON.stringify("dark")); } catch (e) { /* none */ } });
  await p.goto(`${HOST}/threats.html?${q}`, { waitUntil: "domcontentloaded", timeout: 90000 }); await passNotice(p);
  await p.waitForFunction(() => window.__threats && window.__threats.map && window.__threats.map.isStyleLoaded(), null, { timeout: 90000 }).catch(() => {});
  await p.waitForTimeout(6000); return { ctx, p, errs };
}
(async () => {
  const b = await chromium.launch();
  for (const dev of ["desktop", "phone"]) {
    /* fires */
    { const { ctx, p, errs } = await open(b, dev, "scenario=archive-fire-incidents");
      const r = await p.evaluate(() => { const m = window.__threats.map, l = m.getLayer("inc-pt"), f = m.querySourceFeatures("inc-pt");
        return { type: l && l.type, images: m.listImages().filter((x) => /^fire-/.test(x)), features: f.length, icons: [...new Set(f.map((x) => x.properties.icon))],
          legend: !!document.querySelector("#txLegendBody path[d^='M12 2.4c.6']"), listFlames: document.querySelectorAll(".tx-item path[d^='M12 2.4c.6']").length }; });
      await p.evaluate(() => { const d = document.getElementById("txLegend"); if (d) d.open = true; }); await p.waitForTimeout(600);
      await p.screenshot({ path: path.join(OUT, `fires-${dev}.png`) });
      check(`(${dev}) wildfires are flame symbols: layer ${r.type}, ${r.images.length} flame image(s), ${r.features} fires drawn; legend flame ${r.legend}`, r.type === "symbol" && r.images.length > 0 && r.features > 0 && r.icons.every((x) => /^fire-/.test(x)) && r.legend && !errs.length, { r, errs });
      await ctx.close(); }
    /* hydrograph */
    { const { ctx, p, errs } = await open(b, dev, "scenario=live&view=active&scope=national&layers=flood&radar=0&lat=39.0446&lon=-84.6723&name=CVG%20airport");
      const sel = await p.evaluate(async () => { const L = window.ThreatsLive; await L.gaugesIn([-84.9, 38.95, -84.3, 39.25]); const T = window.__threats; T.drawAll();
        await new Promise((r) => setTimeout(r, 2500)); const g = (T.S && T.S.__products ? T.S.__products : null); return true; }).catch((e) => String(e));
      // open the gauge through the page's own selection
      const opened = await p.evaluate(() => { const T = window.__threats; T.S.sel = "gauge-CCNO1"; T.S.sheet = "open"; T.drawAll(); return T.S.sel; });
      await p.waitForFunction(() => document.querySelector(".px-hydro svg.hg") || /Hydrograph not available/.test((document.querySelector(".px-hydro") || {}).textContent || ""), null, { timeout: 45000 }).catch(() => {});
      await p.waitForTimeout(800);
      const h = await p.evaluate(() => { const el = document.querySelector(".px-hydro"); if (!el) return { panel: (document.getElementById("txPanelBody") || {}).innerText?.slice(0, 200) };
        return { svg: !!el.querySelector("svg.hg"), obs: !!el.querySelector(".hg-obs"), fc: !!el.querySelector(".hg-fc"), tiles: el.querySelectorAll(".hg-tile").length, stages: [...el.querySelectorAll(".hg-stages span")].map((x) => x.textContent), sum: (el.querySelector(".hg-sum") || {}).textContent || el.textContent.slice(0, 160) }; });
      const box = await p.$(".px-hydro"); if (box) { await box.scrollIntoViewIfNeeded().catch(() => {}); await p.waitForTimeout(300); }
      await p.screenshot({ path: path.join(OUT, `hydrograph-${dev}.png`) }); if (box) await box.screenshot({ path: path.join(OUT, `hydrograph-${dev}-panel.png`) }).catch(() => {});
      check(`(${dev}) CCNO1 hydrograph: svg ${h.svg}, observed ${h.obs}, forecast ${h.fc}, flood stages [${(h.stages || []).join(" | ")}]; "${(h.sum || "").trim().slice(0, 140)}"`, h.svg && h.obs && (h.stages || []).length >= 1 && h.tiles === 2 && !errs.length, { h, opened, sel, errs });
      await ctx.close(); }
    /* quick selects */
    { const { ctx, p, errs } = await open(b, dev, "scenario=live&view=active&scope=national&lat=39.0446&lon=-84.6723&name=CVG%20airport");
      await p.click("#txLayersBtn"); await p.waitForTimeout(500);
      const labels = await p.$$eval("#txLayersPop .tx-qb", (b) => b.map((x) => x.textContent));
      await p.screenshot({ path: path.join(OUT, `quick-${dev}-menu.png`) });
      await p.click('#txLayersPop .tx-qb[data-preset="fire"]'); await p.waitForTimeout(3000);
      const st = await p.evaluate(() => { const S = window.__threats.S; return { on: Object.entries(S.layers).filter(([, v]) => v).map(([k]) => k), radar: S.radar, menuOpen: !document.getElementById("txLayersPop").hidden }; });
      await p.click("#txLayersBtn"); await p.waitForTimeout(400);
      const pressed = await p.$$eval('#txLayersPop .tx-qb[aria-pressed="true"]', (b) => b.map((x) => x.textContent));
      await p.screenshot({ path: path.join(OUT, `quick-${dev}-fire.png`) });
      check(`(${dev}) quick selects [${labels.join(", ")}]; Fire weather -> layers ${st.on.join(",")}, radar ${st.radar}, menu closed ${!st.menuOpen}; pressed [${pressed.join(",")}]`,
        labels.join(",") === "Severe,Flooding,Winter,Fire weather,Tropical,Heat & cold" && st.on.sort().join(",") === "fire,smoke,wind" && st.radar === false && !st.menuOpen && pressed.join(",") === "Fire weather" && !errs.length, { labels, st, pressed, errs });
      await ctx.close(); }
  }
  await b.close(); fs.writeFileSync(path.join(OUT, "fire-hydro-check.json"), JSON.stringify({ host: HOST, at: new Date().toISOString(), results }, null, 1));
  console.log(`${results.length - fails} of ${results.length} passed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
