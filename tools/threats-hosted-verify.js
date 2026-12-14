/* Hosted verification of the Threat Map and its Overview embed against LIVE feeds (no fixtures, no request rewriting).
   Read-only: it loads pages and toggles client-side layers in a fresh browser context; nothing is stored or posted.
   Checks, on desktop (1440x900) and phone (iPhone 13 profile):
     Threats page   T1 loads with no page errors and the map becomes ready
                    T2 defaults: NWS warnings/watches/advisories + radar ON; SPC outlooks and WPC rainfall OFF (time view reported)
                    T3 no view clipping: no horizontal scroll; toolbar, legend and map inside the viewport; toolbar not cut off
                    T4 legend lists only what is drawn (every legend row names a drawn type, or a non-alert layer)
                    T5 overlapping alert areas: reported (pairs of distinct drawn alerts where one sits over the other) with a screenshot
                    T6 SPC and WPC are explicit toggles: each turns on and back off from the Layers menu
     Overview embed O1 the threats card's frame loads threats.html?embed=1 for the forecast point, map ready, no page errors
                    O2 the same defaults inside the frame
                    O3 no clipping inside the frame or of the frame in the card
   Usage: node tools/threats-hosted-verify.js <baseUrl> [outDir]
     e.g. node tools/threats-hosted-verify.js https://main.forecast-ops-beta.pages.dev out/beta
          node tools/threats-hosted-verify.js https://wxman33.github.io/forecast-ops out/prod
   Exit 0 when every check passes; 1 otherwise. Summary in <outDir>/summary.json, screenshots alongside. */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const BASE = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "threats-hosted-verify");
if (!BASE) { console.error("usage: node tools/threats-hosted-verify.js <baseUrl> [outDir]"); process.exit(2); }
const host = new URL(BASE).hostname;
const SUF = /pages\.dev$/.test(host) ? "" : ".html";   // Cloudflare Pages serves pretty URLs; GitHub Pages and local servers need .html
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (scene, id, ok, detail) => { results.push({ scene, id, ok: !!ok, detail }); console.log(`${ok ? "PASS" : "FAIL"} ${scene} ${id} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`); };
const info = (scene, id, detail) => { results.push({ scene, id, ok: null, detail }); console.log(`INFO ${scene} ${id} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`); };
const VIEWPORTS = [["desktop", { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }], ["phone", Object.assign({}, devices["iPhone 13"])]];

// Read state from a frame that runs threats.js (page or iframe)
async function waitReady(f, ms) {
  return f.waitForFunction(() => window.__threats && window.__threats.ready && window.__threats.liveReady !== false, null, { timeout: ms || 45000 }).then(() => true, () => false);
}
async function defaults(f) {
  return f.evaluate(() => {
    const q = (s) => document.querySelector(s), T = window.__threats;
    const view = q('[data-view][aria-pressed="true"]');
    return {
      radarBox: !!(q("input[data-radar]") || {}).checked, nwsBox: !!(q("input[data-nws]") || {}).checked,
      spcBox: !!(q('input[data-show="spc"]') || {}).checked, eroBox: !!(q('input[data-quick="ero"]') || {}).checked,
      S: T ? { radar: T.S.radar, spc: T.S.show.spc, ero: T.S.show.ero, view: T.S.view, layersOn: Object.entries(T.S.layers).filter(([, v]) => v).map(([k]) => k) } : null,
      view: view ? view.dataset.view : null, basemap: T ? T.basemap : null,
    };
  });
}
function judgeDefaults(scene, d) {
  check(scene, "defaults: NWS alerts on", d.nwsBox, d);
  check(scene, "defaults: radar on", d.radarBox && d.S && d.S.radar, { radarBox: d.radarBox, S: d.S && d.S.radar });
  check(scene, "defaults: SPC outlooks off", !d.spcBox && d.S && !d.S.spc, { spcBox: d.spcBox, S: d.S && d.S.spc });
  check(scene, "defaults: WPC rainfall off", !d.eroBox && d.S && !d.S.ero, { eroBox: d.eroBox, S: d.S && d.S.ero });
  info(scene, "default time view", d.view);   // main opens on "Next 7 days" (outlook); reported, not judged
  info(scene, "basemap", d.basemap);
}
async function clipping(f) {
  return f.evaluate(() => {
    const vw = document.documentElement.clientWidth, vh = window.innerHeight;
    const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), r: Math.round(b.right), b: Math.round(b.bottom), sw: e.scrollWidth, cw: e.clientWidth, vis: getComputedStyle(e).display !== "none" && b.width > 0 && b.height > 0 }; };
    return { vw, vh, scrollW: document.documentElement.scrollWidth, map: r("#txMap"), canvas: r("#txMap canvas"), toolbar: r("#txToolbar"), legend: r("#txLegend"), panel: r(".tx-panel, #txPanel, .tx-side") };
  });
}
function judgeClipping(scene, c) {
  check(scene, "no horizontal scroll", c.scrollW <= c.vw + 1, { scrollW: c.scrollW, vw: c.vw });
  check(scene, "map visible and sized", c.map && c.map.vis && c.map.h >= 200 && c.canvas && c.canvas.w >= c.map.w - 2, { map: c.map, canvas: c.canvas && { w: c.canvas.w, h: c.canvas.h } });
  check(scene, "toolbar inside viewport and not cut off", c.toolbar && c.toolbar.x >= 0 && c.toolbar.r <= c.vw + 1 && c.toolbar.sw <= c.toolbar.cw + 1, c.toolbar);
  check(scene, "legend inside viewport horizontally", !c.legend || !c.legend.vis || (c.legend.x >= 0 && c.legend.r <= c.vw + 1), c.legend);
}
async function legendAndOverlaps(f) {
  return f.evaluate(() => {
    const T = window.__threats, lg = document.getElementById("txLegend");
    const wasOpen = lg ? lg.open : null; // read the rows, then put the Legend back as the page left it (the screenshot follows)
    if (lg && !lg.open) lg.open = true;
    const rows = [...document.querySelectorAll("#txLegendBody *")].filter((e) => e.children.length === 0 && e.textContent.trim()).map((e) => e.textContent.trim());
    if (lg) lg.open = wasOpen;
    let drawn = [];
    try { drawn = T.mapAlerts().map((p) => p.event || p.title || "").filter(Boolean); } catch (e) { drawn = ["(mapAlerts unavailable: " + e.message + ")"]; }
    // overlapping areas between distinct drawn alerts: one alert's part centroid inside another alert's polygon.
    // Shared county/zone edges do not count (a centroid is never on the edge of a neighbour).
    const alerts = []; try { T.mapAlerts().forEach((p) => { const g = p.geometry; if (!g) return; const cs = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : []; if (cs.length) alerts.push({ id: p.id, ev: p.event || p.title, rings: cs.map((c) => c[0]) }); }); } catch (e) { /* none */ }
    const polys = alerts.reduce((n, a) => n + a.rings.length, 0);
    const bb = (r) => r.reduce((a, [x, y]) => [Math.min(a[0], x), Math.min(a[1], y), Math.max(a[2], x), Math.max(a[3], y)], [Infinity, Infinity, -Infinity, -Infinity]);
    const cen = (r) => { const b = bb(r); const c = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; return inside(c, r) ? c : r[0]; };
    const inside = (pt, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) c = !c; } return c; };
    alerts.forEach((a) => { a.bbs = a.rings.map(bb); a.cens = a.rings.map(cen); });
    let pairs = 0; const kinds = {};
    for (let i = 0; i < alerts.length; i++) for (let j = i + 1; j < alerts.length; j++) {
      const A = alerts[i], B = alerts[j];
      const hit = (X, Y) => X.cens.some((c) => Y.rings.some((r, k) => { const b = Y.bbs[k]; return c[0] >= b[0] && c[0] <= b[2] && c[1] >= b[1] && c[1] <= b[3] && inside(c, r); }));
      if (hit(A, B) || hit(B, A)) { pairs++; const k = [A.ev, B.ev].sort().join(" + "); kinds[k] = (kinds[k] || 0) + 1; }
    }
    const top = Object.fromEntries(Object.entries(kinds).sort((a, b) => b[1] - a[1]).slice(0, 12));
    return { legendOpenAtLoad: wasOpen, legendRows: rows, drawnTypes: [...new Set(drawn)], alerts: alerts.length, polygons: polys, overlapPairs: pairs, overlapKinds: top };
  });
}
async function toggleExplicit(page, scene) {
  // Open the Layers menu and the advanced section, then flip SPC and WPC on and off again.
  const out = {};
  await page.click("#txLayersBtn").catch(() => {});
  await page.evaluate(() => { const d = document.getElementById("txLyrAdv"); if (d) d.open = true; });
  for (const [k, sel, prop] of [["spc", 'input[data-show="spc"]', "spc"], ["ero", 'input[data-quick="ero"]', "ero"]]) {
    const el = await page.$(sel);
    if (!el) { out[k] = "missing"; continue; }
    await el.click(); await page.waitForTimeout(400);
    const on = await page.evaluate((p) => window.__threats.S.show[p], prop);
    await el.click(); await page.waitForTimeout(400);
    const off = await page.evaluate((p) => window.__threats.S.show[p], prop);
    out[k] = { on, off };
    check(scene, `${k.toUpperCase()} is an explicit toggle (on, then off)`, on === true && off === false, out[k]);
  }
  await page.keyboard.press("Escape").catch(() => {});
}

(async () => {
  const browser = await chromium.launch();
  for (const [vp, ctxOpts] of VIEWPORTS) {
    // ---------- Threats page
    {
      const scene = `threats/${vp}`;
      const ctx = await browser.newContext(ctxOpts), page = await ctx.newPage();
      const errs = []; page.on("pageerror", (e) => errs.push(e.message));
      const url = `${BASE}/threats${SUF}`;
      const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 }).catch((e) => ({ status: () => "ERR " + e.message }));
      check(scene, "page responds", resp && resp.status && resp.status() === 200, `${url} -> ${resp && resp.status && resp.status()}`);
      const ready = await waitReady(page);
      check(scene, "map ready", ready, ready ? "window.__threats.ready" : "not ready within 45 s");
      await page.waitForTimeout(4000);   // let live feeds and radar settle
      judgeDefaults(scene, await defaults(page));
      judgeClipping(scene, await clipping(page));
      const lo = await legendAndOverlaps(page);
      const unknownRows = lo.legendRows.filter((r) => /Warning|Watch|Advisory|Statement|Emergency/.test(r) && !lo.drawnTypes.some((d) => r.includes(d)));
      check(scene, "legend names only drawn alert types", unknownRows.length === 0, { drawnTypes: lo.drawnTypes, legendRows: lo.legendRows.slice(0, 40), notDrawn: unknownRows });
      if (vp === "desktop") check(scene, "legend starts collapsed on desktop (never covers the map)", lo.legendOpenAtLoad === false, { open: lo.legendOpenAtLoad });
      info(scene, "overlapping alert areas", { alerts: lo.alerts, polygons: lo.polygons, overlapPairs: lo.overlapPairs, topKinds: lo.overlapKinds });
      await page.screenshot({ path: path.join(OUT, `threats-${vp}.png`) });
      await toggleExplicit(page, scene);
      check(scene, "no page errors", errs.length === 0, errs.slice(0, 5));
      await ctx.close();
    }
    // ---------- Overview embed
    {
      const scene = `overview/${vp}`;
      const ctx = await browser.newContext(ctxOpts), page = await ctx.newPage();
      const errs = []; page.on("pageerror", (e) => errs.push(e.message));
      const url = `${BASE}/${SUF ? "index.html" : ""}`;
      const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 }).catch((e) => ({ status: () => "ERR " + e.message }));
      check(scene, "page responds", resp && resp.status && resp.status() === 200, `${url} -> ${resp && resp.status && resp.status()}`);
      await page.locator("#threatsCard").scrollIntoViewIfNeeded().catch(() => {});
      const src = await page.waitForFunction(() => { const f = document.getElementById("txFrame"); return f && f.getAttribute("src"); }, null, { timeout: 20000 }).then((h) => h.jsonValue(), () => null);
      check(scene, "frame loads threats with embed=1", !!src && /threats(\.html)?\?/.test(src) && /embed=1/.test(src), src);
      const fh = await page.$("#txFrame"), frame = fh && (await fh.contentFrame());
      const ready = frame ? await waitReady(frame) : false;
      check(scene, "embedded map ready", ready, ready ? "ok" : "not ready within 45 s");
      if (frame && ready) {
        await page.waitForTimeout(4000);
        judgeDefaults(scene, await defaults(frame));
        const c = await clipping(frame);
        check(scene, "no horizontal scroll inside the frame", c.scrollW <= c.vw + 1, { scrollW: c.scrollW, vw: c.vw });
        check(scene, "embedded map visible and sized", c.map && c.map.vis && c.map.h >= 150, c.map);
        const card = await page.evaluate(() => { const f = document.getElementById("txFrame").getBoundingClientRect(), vw = document.documentElement.clientWidth; return { x: Math.round(f.left), r: Math.round(f.right), w: Math.round(f.width), h: Math.round(f.height), vw, scrollW: document.documentElement.scrollWidth }; });
        check(scene, "frame inside the page width", card.x >= 0 && card.r <= card.vw + 1 && card.scrollW <= card.vw + 1, card);
        const open = await page.getAttribute("#txOpen", "href");
        check(scene, "'Open the threats map' links to the same point", /threats(\.html)?\?lat=/.test(open || ""), open);
        const lo = await legendAndOverlaps(frame);
        info(scene, "overlapping alert areas", { alerts: lo.alerts, polygons: lo.polygons, overlapPairs: lo.overlapPairs, topKinds: lo.overlapKinds });
      }
      await page.locator("#threatsCard").screenshot({ path: path.join(OUT, `overview-embed-${vp}.png`) }).catch(() => {});
      check(scene, "no page errors (page and frame)", errs.length === 0, errs.slice(0, 5));
      await ctx.close();
    }
  }
  await browser.close();
  const fails = results.filter((r) => r.ok === false);
  fs.writeFileSync(path.join(OUT, "summary.json"), JSON.stringify({ base: BASE, at: new Date().toISOString(), passed: results.filter((r) => r.ok).length, failed: fails.length, results }, null, 1));
  console.log(`\n${results.filter((r) => r.ok).length} passed, ${fails.length} failed (${results.filter((r) => r.ok === null).length} info). Summary: ${path.join(OUT, "summary.json")}`);
  process.exit(fails.length ? 1 : 0);
})();
