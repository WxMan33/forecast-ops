/* Threat Map cleanup acceptance scene (heads-up#76 7462721640): today's crowded CVG / Tennessee Valley view, REAL data only
   (no synthetic alerts), standalone and in the Overview embed, desktop and phone. Every step drives the page's own controls:
   - a fresh load, and again after switching optional layers on in Layers (SPC, WPC, storm reports, all river gauges) and then
     clicking Reset to defaults: only radar and the active NWS warnings, watches and advisories are drawn; nothing optional
     switches itself on (Auto off), even with flash flood warnings and flood watches in view;
   - the WWA labels checkbox in Layers: none in a wide (national) view; closer in, full names where they fit inside the area, else short codes, else nothing (heads-up#76 7489406328)
     (never off the map edge, one label per alert); unticked: no labels at any zoom, the polygons still answer a click or tap;
     no WWA centroid dots at any point;
   - the sidebar: the venue's rainfall and gusts come before the Nearby section.
   Data: every outside response the page loaded live (recorded with --record, at the venue, with All on, panned over the
   Ohio and Tennessee Valleys), replayed at the recording time (Date is fixed). Radar has no image time in the replay, so the
   radar switch is checked, not its tiles.
   Usage: node tools/threats-accept-check.js http://host <recordingDir> --record
          node tools/threats-accept-check.js http://host <recordingDir> [outDir] [--before] [--fill]
   --before: observations and screenshots on a build without the cleanup (no pass/fail). */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const args = process.argv.slice(2), flags = args.filter((a) => a.startsWith("--")), pos = args.filter((a) => !a.startsWith("--"));
const HOST = (pos[0] || "").replace(/\/$/, ""), REC = pos[1] && path.resolve(pos[1]), OUT = path.resolve(pos[2] || "docs/threats/accept-check"), BEFORE = flags.includes("--before"), FILL = flags.includes("--fill");
if (!HOST || !REC) { console.error("usage: node tools/threats-accept-check.js http://host <recordingDir> [outDir] [--before] [--fill] | --record"); process.exit(2); }
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "" : ".html";
const V = { lat: 39.1005, lon: -84.5017, name: "Sawyer Point, Cincinnati, OH" };
const CORS = { "access-control-allow-origin": "*" };
const VIEW = { desktop: { center: [-85.9, 36.6], zoom: 5.7 }, phone: { center: [-85.9, 36.6], zoom: 4.7 } }; // Cincinnati to north Alabama and Mississippi

if (flags.includes("--record")) {
  (async () => {
    fs.mkdirSync(path.join(REC, "bodies"), { recursive: true }); const index = {};
    const b = await chromium.launch(), p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage(), host = new URL(HOST).host;
    p.on("response", async (r) => { try { const u = new URL(r.url()); if (u.host === host || u.protocol === "data:" || u.protocol === "blob:") return; const body = await r.body().catch(() => null); if (!body) return;
      const k = crypto.createHash("sha1").update(r.url()).digest("hex").slice(0, 16); fs.writeFileSync(path.join(REC, "bodies", k), body);
      index[r.url()] = { k, status: r.status(), type: r.headers()["content-type"] || "", bytes: body.length, at: new Date().toISOString() }; } catch (e) { /* skipped */ } });
    await p.goto(`${HOST}/threats${PAGE}?lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}&view=active`, { waitUntil: "domcontentloaded", timeout: 90000 });
    await p.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 120000 }).catch(() => {}); await p.waitForTimeout(12000);
    await p.evaluate(() => { const b = document.querySelector("[data-vfc]"); if (b) b.click(); }).catch(() => {});
    await p.evaluate(() => { document.getElementById("txLayersBtn").click(); document.querySelector("[data-layers-all]").click(); document.querySelector("[data-layers-close]").click(); }).catch(() => {});
    await p.waitForTimeout(12000);
    for (const [c, z] of [[[-96, 38], 4.2], [[-85.9, 36.6], 5.7], [[-84.5, 39.1], 8], [[-86.7, 35.6], 7], [[-87.5, 34.5], 7], [[-89.5, 33.5], 7], [[-85.9, 36.6], 5.7]]) {
      await p.evaluate(async ([c, z]) => { const m = window.__threats.map; m.jumpTo({ center: c, zoom: z }); await new Promise((r) => m.once("idle", r)); }, [c, z]).catch(() => {}); await p.waitForTimeout(6000); }
    await p.evaluate(() => { document.getElementById("txLayersBtn").click(); document.querySelector("[data-layers-defaults]").click(); document.querySelector("[data-layers-close]").click(); }).catch(() => {});
    await p.waitForTimeout(6000);
    fs.writeFileSync(path.join(REC, "index.json"), JSON.stringify({ host: HOST, at: new Date().toISOString(), venue: V, responses: index }, null, 1));
    console.log(Object.keys(index).length, "responses recorded in", REC); await b.close();
  })(); return;
}
const REC_INDEX = JSON.parse(fs.readFileSync(path.join(REC, "index.json"), "utf8")), AT = Date.parse(REC_INDEX.at) + 60e3;
fs.mkdirSync(OUT, { recursive: true });

let pass = 0, fails = 0; const rows = [];
const check = (name, ok, detail) => { if (BEFORE) { console.log("OBS  " + name + " :: " + (ok ? "as required" : "differs: " + JSON.stringify(detail).slice(0, 300))); rows.push({ name, ok }); return; }
  ok ? pass++ : fails++; rows.push({ name, ok }); console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 600))); };

async function open(b, run) {
  const ctx = await b.newContext(run.dev === "phone" ? { ...devices["iPhone 13"], colorScheme: run.theme } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: run.theme }), p = await ctx.newPage(), errs = [];
  await p.clock.setFixedTime(new Date(AT));
  await p.addInitScript((t) => { try { localStorage.setItem("ops_theme", JSON.stringify(t)); } catch (e) { /* none */ } }, run.theme);
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 200)));
  const host = new URL(HOST).host;
  await p.route(/.*/, (r) => { const url = r.request().url(), u = new URL(url);
    if (u.host === host || u.protocol === "data:" || u.protocol === "blob:" || /basemaps|openfreemap|cartocdn|fonts\.g/.test(u.host)) return r.continue();
    const rec = REC_INDEX.responses[url];
    if (rec) return r.fulfill({ status: rec.status, headers: { "content-type": rec.type, ...CORS }, body: fs.readFileSync(path.join(REC, "bodies", rec.k)) });
    if (FILL) return r.fetch().then(async (res) => { const body = await res.body(), k = crypto.createHash("sha1").update(url).digest("hex").slice(0, 16); fs.writeFileSync(path.join(REC, "bodies", k), body);
      REC_INDEX.responses[url] = { k, status: res.status(), type: res.headers()["content-type"] || "", bytes: body.length, at: new Date().toISOString(), filled: true }; fs.writeFileSync(path.join(REC, "index.json"), JSON.stringify(REC_INDEX, null, 1));
      return r.fulfill({ status: res.status(), headers: { "content-type": res.headers()["content-type"] || "", ...CORS }, body }); }).catch(() => r.abort("failed"));
    return r.fulfill({ status: 404, headers: CORS, body: "not in the recording" }); });
  const qs = `lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}&view=active`;
  let f = p, fe = null;
  if (run.layout === "overview") { await p.goto(`${HOST}/index${PAGE}?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 }); await p.locator("#threatsCard, #txFrame").first().scrollIntoViewIfNeeded().catch(() => {});
    fe = await p.waitForSelector("#txFrame[src]", { timeout: 30000 }); for (let i = 0; i < 80; i++) { f = await fe.contentFrame(); if (f && f.url().includes("threats")) break; await p.waitForTimeout(250); }
    await f.waitForFunction(() => window.__threats && window.__threats.S, null, { timeout: 60000 }).catch(() => {});
    await f.evaluate(() => { const b = document.querySelector('.tx-tb[data-view="active"]'); if (b) b.click(); }).catch(() => {}); }
  else await p.goto(`${HOST}/threats${PAGE}?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await f.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 90000 }).catch(() => {});
  await f.waitForFunction(() => { try { const s = window.__threats.map.getSource("active"), d = (s.serialize && s.serialize().data) || s._data; return d && d.features && d.features.length >= 20; } catch (e) { return false; } }, null, { timeout: 60000 }).catch(() => {});
  await f.waitForTimeout(5000);
  return { ctx, p, f, fe, errs };
}

/* ---------- what the map draws ---------- */
const go = (f, view) => f.evaluate(async (view) => { const m = window.__threats.map; m.jumpTo(view); await new Promise((r) => m.once("idle", r)); await new Promise((r) => setTimeout(r, 700)); }, view);
const state = (f) => f.evaluate(() => { const T = window.__threats, S = T.S, m = T.map;
  const n = (src) => { const s = m.getSource(src); if (!s) return null; const d = (s.serialize && s.serialize().data) || s._data; return d && d.features ? d.features.length : typeof d === "string" ? -1 : 0; };
  const vis = (id) => !!m.getLayer(id) && m.getLayoutProperty(id, "visibility") !== "none";
  const feats = (((m.getSource("active").serialize && m.getSource("active").serialize().data) || m.getSource("active")._data).features || []);
  const lyr = m.getStyle().layers, dots = lyr.filter((l) => l.type === "circle" && ["active", "labels"].includes(l.source) && vis(l.id)).map((l) => l.id);
  return { layers: Object.keys(S.layers || {}).filter((k) => S.layers[k]).sort(), radar: !!S.radar, auto: !!S.auto, autoAdded: Object.keys(S.autoAdded || {}), show: { ...(S.show || {}) }, gauges: S.gauges, counties: !!S.counties,
    drawn: Object.fromEntries(["outlook", "ero", "lsr", "gauge", "two", "tcone", "tline", "tpts", "hms", "aqmon", "fireo", "inc", "inc-pt", "wssi", "enr", "pirep", "apt"].map((k) => [k, n(k)]).filter(([, v]) => v)),
    countyLines: vis("cnty-lines"), md: feats.filter((x) => x.properties.kind === "md").length, wwa: feats.filter((x) => ["warning", "watch", "advisory", "statement"].includes(x.properties.kind)).length,
    events: [...new Set(feats.map((x) => (T.data.products.find((q) => q.id === x.properties.id) || {}).event).filter(Boolean))].sort(), dots, dotsRendered: dots.length ? m.queryRenderedFeatures({ layers: dots }).length : 0 }; });
const labels = (f) => f.evaluate(() => { const m = window.__threats.map, w = m.getCanvas().clientWidth;
  const lyr = m.getStyle().layers.filter((l) => l.type === "symbol" && ["labels", "active"].includes(l.source)).map((l) => l.id), CZ = window.__threats.LABEL_TIERS.CLOSE_Z;
  return m.queryRenderedFeatures({ layers: lyr }).filter((x) => ["warning", "watch", "advisory", "statement"].includes(x.properties.kind)).map((x) => { const edge = x.layer.id === "edge-labels", z = m.getZoom(), full = edge ? z >= CZ : x.properties.full === true || x.properties.full === "true";
    if (edge) return { t: String(z >= CZ ? x.properties.full : x.properties.text), id: x.properties.id, full, off: false, z, edge: true };
    let off = false; if (full && x.geometry.type === "Point") { const q = m.project(x.geometry.coordinates), half = String(x.properties.text).length * (x.properties.size || 12) * 0.31; off = q.x - half < 0 || q.x + half > w; }
    return { t: String(x.properties.text), id: x.properties.id, full, off, z: m.getZoom() }; }); });
const CODE = /^[A-Z]{2,3}( \d+)?\*?( \(last known\))?$/, FULLNAME = /\b(Warning|Watch|Advisory|Statement)\b/;

/* ---------- the real controls in Layers ---------- */
async function layers(f, open) { await f.evaluate((open) => { const p = document.getElementById("txLayersPop"), b = document.getElementById("txLayersBtn"); if (!p || !b) return; if (p.hidden === open) { b.scrollIntoView({ block: "nearest" }); } }, open);
  const hidden = await f.evaluate(() => { const p = document.getElementById("txLayersPop"); return !p || p.hidden; });
  if (open && hidden) await f.locator("#txLayersBtn").click(); if (!open && !hidden) { const c = f.locator("[data-layers-close]"); if (await c.count()) await c.first().click(); else await f.locator("#txLayersBtn").click(); }
  await f.waitForTimeout(400); }
async function tick(f, sel, want) { const i = f.locator(`#txLayersPop input${sel}`); if (!(await i.count())) return "missing";
  await f.evaluate((sel) => { const d = document.querySelector(`#txLayersPop input${sel}`).closest("details"); if (d && !d.open) d.querySelector("summary").click(); }, sel); // "More layers and options", as a person opens it const on = await i.first().isChecked(); if (on === want) return "already";
  const lab = f.locator(`#txLayersPop label:has(> input${sel})`); await lab.first().scrollIntoViewIfNeeded(); await lab.first().click(); await f.waitForTimeout(250); return (await i.first().isChecked()) === want ? "clicked" : "no effect"; }
async function button(f, sel) { const b = f.locator(`#txLayersPop ${sel}`); if (!(await b.count())) return false; await b.first().scrollIntoViewIfNeeded(); await b.first().click(); await f.waitForTimeout(400); return true; }

const FAM = ["coastal", "flood", "heat", "severe", "tropical", "wind", "winter"];
function defaults(tag, d, when) {
  check(`${tag}: ${when}: map layers are radar and the NWS WWAs only (${d.layers.join(",")}; radar switch ${d.radar}; ${d.wwa} WWA areas: ${d.events.filter((e) => /Flood|Tornado|Thunder|Wind/.test(e)).join(", ")})`, d.radar && d.wwa > 0 && JSON.stringify(d.layers) === JSON.stringify(FAM), d);
  check(`${tag}: ${when}: nothing optional on or drawn (SPC ${d.show.spc}, WPC ${d.show.ero}, reports ${d.show.reports}, obs ${d.show.points}, NHC ${d.show.nhc}, gauges ${d.gauges}, counties ${d.counties}; drawn ${JSON.stringify(d.drawn)}; MDs ${d.md})`,
    !d.show.spc && !d.show.ero && !d.show.reports && !d.show.points && !d.show.nhc && d.gauges === "off" && !d.counties && !d.countyLines && !Object.keys(d.drawn).length && d.md === 0, d);
  check(`${tag}: ${when}: no automatic overlays during active flooding (Auto ${d.auto}, added ${JSON.stringify(d.autoAdded)}; flood products in view: ${d.events.filter((e) => /Flood/.test(e)).length})`, !d.auto && !d.autoAdded.length, d);
  check(`${tag}: ${when}: no WWA centroid dots (${d.dots.join(",") || "no dot layers"}; ${d.dotsRendered} drawn)`, d.dotsRendered === 0, d.dots);
}
/* a point inside a drawn polygon of the given alert, found on screen */
const inside = (ring, [x, y]) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if ((ring[i][1] > y) !== (ring[j][1] > y) && x < ((ring[j][0] - ring[i][0]) * (y - ring[i][1])) / (ring[j][1] - ring[i][1]) + ring[i][0]) c = !c; return c; };
async function closeTargets(f) { return f.evaluate(() => { const feats = (((window.__threats.map.getSource("active").serialize && window.__threats.map.getSource("active").serialize().data) || window.__threats.map.getSource("active")._data).features || []);
  const P = new Map(window.__threats.data.products.map((q) => [q.id, q])), out = []; for (const x of feats) { const p = { ...x.properties, event: (P.get(x.properties.id) || {}).event || String(x.properties.full || "").replace(/\*$/, "") }; if (!["warning", "watch", "advisory"].includes(p.kind) || !x.geometry) continue; const ring = x.geometry.type === "Polygon" ? x.geometry.coordinates[0] : x.geometry.type === "MultiPolygon" ? x.geometry.coordinates[0][0] : null; if (!ring) continue;
    const xs = ring.map((q) => q[0]), ys = ring.map((q) => q[1]), bb = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], c = [(bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2];
    if (c[0] < -91 || c[0] > -82 || c[1] < 33 || c[1] > 39.6) continue; out.push({ id: p.id, event: p.event, kind: p.kind, ring, bb, area: (bb[2] - bb[0]) * (bb[3] - bb[1]) }); }
  return out; }); }
function interior(t) { for (let k = 1; k < 12; k++) for (let i = 1; i < k; i++) for (let j = 1; j < k; j++) { const q = [t.bb[0] + (t.bb[2] - t.bb[0]) * i / k, t.bb[1] + (t.bb[3] - t.bb[1]) * j / k]; if (inside(t.ring, q)) return q; } return null; }

async function scene(b, run) {
  const tag = `${run.layout} ${run.dev} ${run.theme}`, r = await open(b, run), { f } = r, shot = (n) => (r.fe || r.p).screenshot({ path: path.join(OUT, `${run.layout}-${run.dev}-${run.theme}-${n}${BEFORE ? "-before" : ""}.png`) });
  const view = VIEW[run.dev];
  /* 1. fresh load */
  await go(f, view); await f.waitForTimeout(1500); await shot("1-fresh"); defaults(tag, await state(f), "fresh load");
  /* 2. optional layers on by hand, then Reset to defaults */
  await layers(f, true); const hand = { spc: await tick(f, '[data-show="spc"]', true), ero: await tick(f, (await f.locator('#txLayersPop input[data-quick="ero"]').count()) ? '[data-quick="ero"]' : '[data-show="ero"]', true), reports: await tick(f, '[data-show="reports"]', true), gauges: await tick(f, '[data-gauges][value="all"]', true) };
  await layers(f, false); await f.waitForTimeout(4000); await go(f, view); await shot("2-manual"); const man = await state(f);
  check(`${tag}: optional layers switched on by hand in Layers (${JSON.stringify(hand)}; drawn ${JSON.stringify(man.drawn)})`, man.show.spc && man.show.ero && man.show.reports && man.gauges === "all" && Object.keys(man.drawn).length > 0, { hand, man });
  await layers(f, true); const reset = await button(f, "[data-layers-defaults]"); await layers(f, false); await f.waitForTimeout(3000); await go(f, view); await shot("3-reset");
  check(`${tag}: Reset to defaults button clicked`, reset, null); defaults(tag, await state(f), "after optional layers by hand, then Reset to defaults");
  /* 3. labels by zoom, through the WWA labels checkbox */
  await layers(f, true); const lon = await f.evaluate(() => { const i = document.querySelector('#txLayersPop input[data-show="labels"]'); return i ? i.checked : null; }); await layers(f, false);
  check(`${tag}: WWA labels checkbox is on by default (${lon})`, lon === true, lon);
  /* on a phone the default regional view (zoom 4.7) leaves every area too small for a name or a code to fit inside it, so the
     labels drop by design (heads-up#76 7489406328); the label checks look one step closer, still in the regional tier */
  const nat = { center: [-90, 37.5], zoom: run.dev === "phone" ? 3.2 : 4.1 }, reg = run.dev === "phone" ? { ...view, zoom: 5.6 } : view;
  for (const [nm, v] of [["national", nat], ["regional", reg]]) { await go(f, v); const L = await labels(f), d = await state(f), tier = await f.evaluate(() => window.__threats.labelTier()); await shot("4-labels-" + nm);
    if (nm === "national") check(`${tag}: national zoom ${v.zoom} (${tier}): no WWA labels in a wide view (${L.length})`, tier === "wide" && L.length === 0, L.slice(0, 6));
    else check(`${tag}: ${nm} zoom ${v.zoom} (${tier}): WWA labels are full names where they fit, else short codes (${L.length}: ${[...new Set(L.map((l) => l.t))].slice(0, 10).join(", ")})`, tier === "region" && L.length > 0 && L.every((l) => l.edge || (l.full ? FULLNAME.test(l.t) : CODE.test(l.t))), L.filter((l) => !l.edge && !(l.full ? FULLNAME.test(l.t) : CODE.test(l.t))).slice(0, 6));
    check(`${tag}: ${nm} zoom: no WWA dots (${d.dotsRendered})`, d.dotsRendered === 0, d.dots); }
  const targets = (await closeTargets(f)).sort((a, b) => (a.kind === "warning" ? 0 : 1) - (b.kind === "warning" ? 0 : 1) || a.area - b.area);
  const picks = [targets.find((t) => t.kind === "warning" && t.area > 0.02), targets.find((t) => t.kind === "warning" && t.area > 0.15), targets.find((t) => t.kind !== "warning")].filter(Boolean);
  let sawFull = 0, sawCode = 0, clickT = null; const CZ = run.dev === "phone" ? 9.2 : 9.6;
  for (const t of picks) { const q = interior(t); if (!q) continue; if (!clickT) clickT = { ...t, q }; await go(f, { center: q, zoom: CZ }); const L = await labels(f), d = await state(f); await shot("5-close-" + t.event.replace(/\W+/g, ""));
    sawFull += L.filter((l) => l.full).length; sawCode += L.filter((l) => !l.full).length;
    check(`${tag}: close zoom ${CZ} on ${t.event}: one area label per warning (watch outlines carry their name along the edge), full names only where they fit (${L.map((l) => l.t + (l.full ? "" : " [code]") + (l.edge ? " [watch outline]" : "")).slice(0, 8).join(", ")})`, new Set(L.filter((l) => !l.edge).map((l) => l.id)).size === L.filter((l) => !l.edge).length && L.every((l) => (l.full ? FULLNAME.test(l.t) && !l.off : CODE.test(l.t))), L);
    check(`${tag}: close zoom on ${t.event}: no WWA dots (${d.dotsRendered})`, d.dotsRendered === 0, d.dots); }
  check(`${tag}: close zoom shows full names where they fit (${sawFull} full, ${sawCode} codes where a name did not fit, over ${picks.length} spots)`, sawFull > 0, { sawFull, sawCode, picks: picks.map((t) => t.event) });
  /* 4. labels off with the checkbox: nothing at any zoom; the polygon answers a click or tap */
  await layers(f, true); const offc = await tick(f, '[data-show="labels"]', false); await layers(f, false); await f.waitForTimeout(600);
  for (const [nm, v] of [["national", nat], ["regional", reg], ["close", clickT ? { center: clickT.q, zoom: CZ } : reg]]) { await go(f, v); const L = await labels(f), d = await state(f); await shot("6-off-" + nm);
    check(`${tag}: WWA labels unticked (${offc}): ${nm} zoom: no labels (${L.length}), no dots (${d.dotsRendered})`, offc === "clicked" && L.length === 0 && d.dotsRendered === 0, { L: L.slice(0, 5), dots: d.dots }); }
  if (clickT) { const xy = await f.evaluate(([lon, lat]) => { const m = window.__threats.map, q = m.project([lon, lat]), c = m.getCanvas().getBoundingClientRect(); return { x: c.left + q.x, y: c.top + q.y }; }, clickT.q);
    const off = r.fe ? await r.fe.boundingBox() : { x: 0, y: 0 };
    if (run.dev === "phone") await r.p.touchscreen.tap(off.x + xy.x, off.y + xy.y); else await r.p.mouse.click(off.x + xy.x, off.y + xy.y);
    await f.waitForTimeout(1200); await shot("7-off-click");
    const panel = await f.evaluate(() => (document.getElementById("txPanelBody") || {}).innerText || "");
    check(`${tag}: labels off: ${run.dev === "phone" ? "tapping" : "clicking"} the ${clickT.event} polygon lists it`, panel.includes(clickT.event), panel.slice(0, 300));
    await f.evaluate(() => { const b = document.querySelector("[data-point-close], .px-back"); if (b) b.click(); }).catch(() => {}); }
  await layers(f, true); const onc = await tick(f, '[data-show="labels"]', true); await layers(f, false); await go(f, reg); const back = await labels(f);
  check(`${tag}: WWA labels ticked again (${onc}): labels return (${back.length})`, onc === "clicked" && back.length > 0, back.length);
  /* 5. sidebar order: venue rainfall and gusts, then Nearby */
  await f.evaluate(() => { const T = window.__threats; T.S.point = null; if (T.S.scope !== "venue") { const b = document.querySelector('[data-scope-go="venue"]'); if (b) b.click(); } }).catch(() => {}); await f.waitForTimeout(800);
  const vfc = f.locator("#txPanelBody [data-vfc]"); if (await vfc.count()) { await vfc.first().scrollIntoViewIfNeeded(); await vfc.first().click(); await f.waitForTimeout(2500); }
  if (run.dev === "phone") await f.evaluate(() => { const b = document.getElementById("txSheetBtn"); if (b && b.getAttribute("aria-expanded") !== "true") b.click(); }).catch(() => {});
  const order = await f.evaluate(() => { const all = [...document.querySelectorAll("#txPanelBody [data-sec]")].map((e) => e.dataset.sec); return all; });
  const iN = order.indexOf("nearby"), iR = order.indexOf("precip"), iG = order.indexOf("gusts");
  await f.evaluate(() => { const e = document.querySelector('#txPanelBody [data-sec="precip"], #txPanelBody [data-sec="gusts"]'); if (e) e.scrollIntoView({ block: "start" }); }).catch(() => {}); await f.waitForTimeout(400); await shot("8-sidebar");
  check(`${tag}: sidebar: venue rainfall and gusts come before Nearby (${order.join(" > ")})`, iR >= 0 && iG >= 0 && (iN < 0 || (iN > iR && iN > iG)), order);
  check(`${tag}: no page errors`, !r.errs.length, r.errs);
  await r.ctx.close();
}

(async () => {
  const b = await chromium.launch();
  for (const run of [{ layout: "standalone", dev: "desktop", theme: "dark" }, { layout: "standalone", dev: "phone", theme: "light" }, { layout: "overview", dev: "desktop", theme: "light" }, { layout: "overview", dev: "phone", theme: "dark" }]) {
    try { await scene(b, run); } catch (e) { check(`${run.layout} ${run.dev}: scene ran to the end`, false, String(e.message || e).slice(0, 300)); } }
  await b.close();
  fs.writeFileSync(path.join(OUT, `accept${BEFORE ? "-before" : ""}.json`), JSON.stringify({ host: HOST, venue: V, recordedAt: REC_INDEX.at, replayAt: new Date(AT).toISOString(), rows, pass, fails }, null, 1));
  console.log(BEFORE ? `\n${rows.length} observations (before)` : `\n${pass} passed, ${fails} failed`); process.exit(BEFORE || !fails ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
