/* Hosted check of the Threat Map basemap (Predictable street map on OpenFreeMap) and its Overview embed, against LIVE feeds.
   Read-only: fresh browser contexts; nothing is stored or posted. The only request rewriting is in the outage scenes, which
   abort OpenFreeMap requests inside this browser to simulate a tile-host failure.
   Checks:
     S  stamps: the page serves the expected ?v= stamps (--expect=threats.js:<v>,threats.css:<v>,predictable-basemap.js:<v>)
     L  live load, standalone and Overview embed, desktop (1440x900) and phone (iPhone 13): map ready on the street map,
        no page errors; the map credit is visible, inside the map, names OpenFreeMap, OpenMapTiles and OpenStreetMap, and on
        the phone sits above the sheet without covering the chips or the Legend; the Legend names only drawn alert types
     P  print at 1440 and 390 px (standalone and Overview embed): the credit is visible
     O  outage (standalone desktop and phone): every street tile fails -> the outline map shows under the weather and the
        warning labels (if any are drawn) stay; the whole tile host fails -> the street map's fonts, hosted with the site, stay in use; recovery ->
        the street map comes back, the outline hides again, the credit is restored, no page errors
     G  with --gauges: runs tools/threats-live-gauge-check.js against the same host (real gauge, hydrograph, flood stages
        unavailable never read as no flooding), standalone and embed
   Usage: node tools/threats-basemap-hosted-check.js <baseUrl> [outDir] [--expect=name:stamp,...] [--gauges] [--only=S,L,P,O] [--base=carto]
     --base=carto: for a build still on the CARTO map; the credit must name OpenStreetMap and CARTO (use with --only=L,P)
   Exit 0 when every check passes; 1 otherwise. Summary in <outDir>/summary.json, screenshots alongside. */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path"), { spawnSync } = require("child_process");
const args = process.argv.slice(2), flags = args.filter((a) => a.startsWith("--")), pos = args.filter((a) => !a.startsWith("--"));
const flag = (n) => { const f = flags.find((x) => x === `--${n}` || x.startsWith(`--${n}=`)); return f ? (f.includes("=") ? f.slice(f.indexOf("=") + 1) : true) : null; };
const BASE = (pos[0] || "").replace(/\/$/, ""), OUT = path.resolve(pos[1] || "threats-basemap-hosted");
if (!BASE) { console.error("usage: node tools/threats-basemap-hosted-check.js <baseUrl> [outDir] [--expect=name:stamp,...] [--gauges] [--only=S,L,P,O] [--base=carto]"); process.exit(2); }
const ONLY = flag("only") ? String(flag("only")).split(",") : ["S", "L", "P", "O"];
const SUF = /pages\.dev$/.test(new URL(BASE).hostname) ? "" : ".html"; // Cloudflare Pages serves pretty URLs
const THREATS = `${BASE}/threats${SUF}`, OVERVIEW = `${BASE}/${SUF ? "index.html" : ""}`;
// --base=carto checks a build still on the CARTO map (main before the switch): the credit must name OpenStreetMap and CARTO, the
// map must report "carto", and the street-map font check is skipped (CARTO has no bundled-font fallback). Use it with --only=L,P.
const CARTO = flag("base") === "carto";
const CREDIT = CARTO ? ["OpenStreetMap", "CARTO"] : ["OpenFreeMap", "OpenMapTiles", "OpenStreetMap"];
const BASEMAP = CARTO ? "carto" : "street";
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (scene, id, ok, detail) => { results.push({ scene, id, ok: !!ok, detail }); console.log(`${ok ? "PASS" : "FAIL"} ${scene}: ${id} :: ${typeof detail === "string" ? detail : JSON.stringify(detail)}`); };
const VIEWPORTS = [["desktop", { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }], ["phone", Object.assign({}, devices["iPhone 13"])]];
const OFM = /^https:\/\/tiles\.openfreemap\.org\//;

const waitReady = (f, ms) => f.waitForFunction(() => window.__threats && window.__threats.ready && window.__threats.liveReady !== false, null, { timeout: ms || 45000 }).then(() => true, () => false);

// the credit as drawn: visible, inside the map, its text; on the phone also where the sheet, chips and Legend are
const creditState = (f) => f.evaluate(() => {
  const vis = (e) => { if (!e) return null; const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return { x: Math.round(r.left), y: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height), shown: r.width > 0 && r.height > 0 && cs.display !== "none" && cs.visibility !== "hidden" && +cs.opacity > 0 }; };
  const a = document.querySelector(".maplibregl-ctrl-attrib"), inner = document.querySelector(".maplibregl-ctrl-attrib-inner");
  let shown = !!a; for (let e = inner || a; e && e !== document.body; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.display === "none" || cs.visibility === "hidden") { shown = false; break; } }
  const T = window.__threats;
  return { text: a ? (inner || a).textContent.trim() : "", attrib: vis(inner || a), shown, map: vis(document.getElementById("txMap")),
    sheet: vis(document.querySelector(".tx-panel")), chips: vis(document.getElementById("txChips")), legend: vis(document.getElementById("txLegend")),
    basemap: T && T.basemap, down: T && T.base ? T.base.down : null, outline: T && T.base ? T.base.outline : null, glyphsDown: T && T.base ? T.base.glyphsDown : null };
});
const overlaps = (p, q) => p && q && p.shown && q.shown && p.x < q.r && q.x < p.r && p.y < q.b && q.y < p.b;

function judgeCredit(scene, c, vp) {
  check(scene, "the map credit is shown", c.shown && c.attrib && c.attrib.shown, c.attrib);
  check(scene, `the credit names ${CREDIT.join(", ")}`, CREDIT.every((w) => c.text.includes(w)), c.text);
  check(scene, "the credit sits inside the map", c.attrib && c.map && c.attrib.x >= c.map.x - 1 && c.attrib.r <= c.map.r + 1 && c.attrib.y >= c.map.y - 1 && c.attrib.b <= c.map.b + 1, { attrib: c.attrib, map: c.map });
  if (vp === "phone") {
    check(scene, "phone: the credit is above the sheet, not under it", !c.sheet || !c.sheet.shown || c.attrib.b <= c.sheet.y + 1, { attrib: c.attrib, sheet: c.sheet });
    check(scene, "phone: the credit doesn't cover the chips or the Legend", !overlaps(c.attrib, c.chips) && !overlaps(c.attrib, c.legend), { attrib: c.attrib, chips: c.chips, legend: c.legend });
  }
}

const legendCheck = (f) => f.evaluate(() => {
  const T = window.__threats, lg = document.getElementById("txLegend"), was = lg ? lg.open : null;
  if (lg && !lg.open) lg.open = true;
  const rows = [...document.querySelectorAll("#txLegendBody *")].filter((e) => e.children.length === 0 && e.textContent.trim()).map((e) => e.textContent.trim());
  if (lg) lg.open = was;
  let drawn = []; try { drawn = [...new Set(T.mapAlerts().map((p) => p.event || p.title || "").filter(Boolean))]; } catch (e) { drawn = []; }
  const notDrawn = rows.filter((r) => /Warning|Watch|Advisory|Statement|Emergency/.test(r) && !drawn.some((d) => r.includes(d)));
  return { rows: rows.slice(0, 30), drawn, notDrawn };
});

async function openThreats(browser, ctxOpts, scene, route) {
  const ctx = await browser.newContext(ctxOpts), page = await ctx.newPage(), errs = [];
  page.on("pageerror", (e) => errs.push(e.message));
  if (route) await page.route(OFM, route);
  const resp = await page.goto(THREATS, { waitUntil: "domcontentloaded", timeout: 60000 }).catch((e) => ({ status: () => "ERR " + e.message }));
  check(scene, "page responds", resp && resp.status && resp.status() === 200, `${THREATS} -> ${resp && resp.status && resp.status()}`);
  const ready = await waitReady(page);
  check(scene, "map ready", ready, ready ? "ok" : "not ready within 45 s");
  return { ctx, page, errs, ready };
}
async function openOverview(browser, ctxOpts, scene) {
  const ctx = await browser.newContext(ctxOpts), page = await ctx.newPage(), errs = [];
  page.on("pageerror", (e) => errs.push(e.message));
  const resp = await page.goto(OVERVIEW, { waitUntil: "domcontentloaded", timeout: 60000 }).catch((e) => ({ status: () => "ERR " + e.message }));
  check(scene, "page responds", resp && resp.status && resp.status() === 200, `${OVERVIEW} -> ${resp && resp.status && resp.status()}`);
  await page.locator("#threatsCard").scrollIntoViewIfNeeded().catch(() => {});
  const fh = await page.waitForSelector("#txFrame", { timeout: 20000 }).catch(() => null), frame = fh && (await fh.contentFrame());
  if (frame) frame.page().on("pageerror", () => {});
  const ready = frame ? await waitReady(frame) : false;
  check(scene, "embedded map ready", ready, ready ? "ok" : "not ready within 45 s");
  return { ctx, page, frame, errs, ready };
}

(async () => {
  // ---------- S: stamps
  if (ONLY.includes("S")) {
    const html = await fetch(THREATS).then((r) => r.text(), (e) => "ERR " + e.message);
    const got = {}; for (const m of html.matchAll(/assets\/([\w.-]+\.(?:js|css))\?v=([\w]+)/g)) got[m[1]] = m[2];
    const want = flag("expect") ? Object.fromEntries(String(flag("expect")).split(",").map((s) => s.split(":"))) : {};
    if (!Object.keys(want).length) check("stamps", "expected stamps given (--expect)", false, { served: { "threats.js": got["threats.js"], "threats.css": got["threats.css"], "predictable-basemap.js": got["predictable-basemap.js"] } });
    for (const [k, v] of Object.entries(want)) check("stamps", `${k} served at ?v=${v}`, got[k] === v, { served: got[k] || null });
    for (const [k, v] of Object.entries(want)) {
      const body = await fetch(`${BASE}/assets/${k}?v=${v}`).then((r) => r.ok ? r.text() : "", () => "");
      check("stamps", `${k} answers with content`, body.length > 200, { bytes: body.length });
    }
  }
  const browser = await chromium.launch();
  try {
    for (const [vp, ctxOpts] of VIEWPORTS) {
      // ---------- L: live load
      if (ONLY.includes("L")) {
        { const scene = `threats/${vp}`;
          const { ctx, page, errs, ready } = await openThreats(browser, ctxOpts, scene);
          if (ready) {
            await page.waitForTimeout(5000);
            const c = await creditState(page);
            if (CARTO) check(scene, "on the CARTO map", c.basemap === "carto", { basemap: c.basemap });
            else {
              check(scene, "on the street map (not the outline map)", c.basemap === "street" && c.down === false && c.outline === false, { basemap: c.basemap, down: c.down, outline: c.outline });
              check(scene, "the street map's own fonts are in use", c.glyphsDown === false, { glyphsDown: c.glyphsDown });
            }
            judgeCredit(scene, c, vp);
            const lg = await legendCheck(page);
            check(scene, "the Legend names only drawn alert types", lg.notDrawn.length === 0, lg);
            await page.screenshot({ path: path.join(OUT, `threats-${vp}.png`) });
          }
          check(scene, "no page errors", errs.length === 0, errs.slice(0, 3));
          await ctx.close(); }
        { const scene = `overview/${vp}`;
          const { ctx, page, frame, errs, ready } = await openOverview(browser, ctxOpts, scene);
          if (ready) {
            await page.waitForTimeout(5000);
            const c = await creditState(frame);
            check(scene, CARTO ? "embed on the CARTO map" : "embed on the street map", CARTO ? c.basemap === "carto" : c.basemap === "street" && c.down === false, { basemap: c.basemap, down: c.down });
            check(scene, "embed: the map credit is shown and complete", c.shown && c.attrib && c.attrib.shown && CREDIT.every((w) => c.text.includes(w)), { text: c.text, attrib: c.attrib });
            const lg = await legendCheck(frame);
            check(scene, "embed: the Legend names only drawn alert types", lg.notDrawn.length === 0, lg);
            await (await page.$("#txFrame")).screenshot({ path: path.join(OUT, `overview-${vp}.png`) }).catch(() => {});
          }
          check(scene, "no page errors", errs.length === 0, errs.slice(0, 3));
          await ctx.close(); }
      }
      // ---------- O: outage and recovery (standalone)
      if (ONLY.includes("O")) {
        const scene = `outage/${vp}`;
        let mode = "tiles"; // tiles: every .pbf tile fails (fonts load); host: tiles and fonts fail; ok: nothing fails
        const route = (r) => { const u = r.request().url(), font = /\/fonts\//.test(u), tile = /\.pbf(\?|$)/.test(u) && !font;
          if ((mode === "tiles" && tile) || (mode === "host" && (tile || font))) return r.abort("failed"); return r.continue(); };
        const { ctx, page, errs, ready } = await openThreats(browser, ctxOpts, scene, route);
        if (ready) {
          await page.waitForFunction(() => window.__threats.base.down === true, null, { timeout: 30000 }).catch(() => {});
          let c = await creditState(page);
          check(scene, "tiles failing: the outline map shows under the weather", c.down === true && c.outline === true, { down: c.down, outline: c.outline });
          const labels = await page.evaluate(() => document.querySelectorAll(".tx-wlabel, [data-wlabel], .tx-label").length);
          const sym = await page.evaluate(() => { const m = window.__threats.map; return m.getStyle().layers.filter((l) => l.type === "symbol" && /lbl|label/.test(l.id) && m.getLayoutProperty(l.id, "visibility") !== "none").map((l) => l.id); });
          check(scene, "tiles failing: our label layers stay on", sym.length > 0, { layers: sym.slice(0, 8), htmlLabels: labels });
          check(scene, "tiles failing: the credit stays", c.shown && CREDIT.every((w) => c.text.includes(w)), c.text);
          await page.screenshot({ path: path.join(OUT, `outage-tiles-${vp}.png`) });
          // tiles and fonts down: reload so the font check runs with fonts failing
          mode = "host"; await page.reload({ waitUntil: "domcontentloaded" }); await waitReady(page);
          await page.waitForFunction(() => window.__threats.base.down === true, null, { timeout: 30000 }).catch(() => {}); await page.waitForTimeout(7000); // past the 6 s font test
          c = await creditState(page);
          check(scene, "host down: the street map's fonts are hosted with the site, so they stay in use", c.glyphsDown === false, { glyphsDown: c.glyphsDown });
          check(scene, "host down: the outline map shows", c.outline === true, { outline: c.outline, down: c.down });
          await page.screenshot({ path: path.join(OUT, `outage-host-${vp}.png`) });
          // recovery
          mode = "ok"; await page.evaluate(() => window.__threats.base.recheck());
          await page.waitForFunction(() => window.__threats.base.down === false && !window.__threats.base.outline, null, { timeout: 45000 }).catch(() => {});
          c = await creditState(page);
          check(scene, "recovery: the street map is back and the outline hidden", c.basemap === "street" && c.down === false && c.outline === false, { basemap: c.basemap, down: c.down, outline: c.outline });
          check(scene, "recovery: the credit is complete", c.shown && CREDIT.every((w) => c.text.includes(w)), c.text);
          await page.screenshot({ path: path.join(OUT, `outage-recovered-${vp}.png`) });
        }
        check(scene, "no page errors", errs.length === 0, errs.slice(0, 3));
        await ctx.close();
      }
    }
    // ---------- P: print
    if (ONLY.includes("P")) for (const w of [1440, 390]) for (const kind of ["threats", "overview"]) {
      const scene = `print/${kind}/${w}`;
      const o = kind === "threats" ? await openThreats(browser, { viewport: { width: w, height: 900 } }, scene) : await openOverview(browser, { viewport: { width: w, height: 900 } }, scene);
      if (o.ready) {
        await o.page.waitForTimeout(3000); await o.page.emulateMedia({ media: "print" }); await o.page.waitForTimeout(800);
        const c = await creditState(kind === "threats" ? o.page : o.frame);
        check(scene, "printed: the map credit is shown and complete", c.shown && c.attrib && c.attrib.shown && CREDIT.every((x) => c.text.includes(x)), { text: c.text, attrib: c.attrib });
        await o.page.pdf({ path: path.join(OUT, `print-${kind}-${w}.pdf`) }).catch(() => {});
      }
      await o.ctx.close();
    }
  } finally { await browser.close(); }
  // ---------- G: live gauges (separate tool)
  if (flag("gauges")) {
    const r = spawnSync(process.execPath, [path.join(__dirname, "threats-live-gauge-check.js"), BASE, path.join(OUT, "gauges")], { encoding: "utf8", env: process.env });
    process.stdout.write(r.stdout || ""); check("gauges", "threats-live-gauge-check.js passed", r.status === 0, { exit: r.status, tail: (r.stdout || "").trim().split("\n").slice(-1)[0] });
  }
  const pass = results.filter((r) => r.ok).length, fail = results.length - pass;
  fs.writeFileSync(path.join(OUT, "summary.json"), JSON.stringify({ base: BASE, at: new Date().toISOString(), pass, fail, results }, null, 1));
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
