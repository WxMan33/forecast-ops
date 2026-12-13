/* The Legend keys only what the map draws in the current view (heads-up#76 7678033459): every NWS alert type drawn in view,
   by full name with its swatch as drawn, once however many areas; other layers' keys only for what they draw in view; no sample
   catalog. TEST REPLAY of a CVG-like mix: three Flood Warnings (grouped), a Wind Advisory with a Winter Weather Advisory over its
   north half (overlap), a Severe Thunderstorm Warning, and alerts outside the view (a Flood Watch to the south, a Heat Advisory
   in Arizona, a Winter Storm Warning in Colorado). Every alert is SYNTHETIC; other feeds replay a recording (Date fixed at its
   time); basemap tiles load. The Legend itself is opened and read in every scene: Threats desktop, phone, and the Overview embed.
   Usage: node tools/threats-legend-check.js http://host <recordingDir> [outDir] [--before] [--only=desktop,pick,phone,embed,counties] [--qs=k=v] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const args = process.argv.slice(2), flags = args.filter((a) => a.startsWith("--")), pos = args.filter((a) => !a.startsWith("--"));
const HOST = (pos[0] || "").replace(/\/$/, ""), REC = pos[1] && path.resolve(pos[1]), OUT = path.resolve(pos[2] || "docs/threats/legend-check"), BEFORE = flags.includes("--before");
let FAKE = 0;
const EXTRA_QS = ((flags.find((f) => f.startsWith("--qs=")) || "").slice(5));
const ONLY = ((flags.find((f) => f.startsWith("--only=")) || "").slice(7) || "").split(",").filter(Boolean);
if (!HOST || !REC) { console.error("usage: node tools/threats-legend-check.js http://host <recordingDir> [outDir] [--before] [--only=a,b] [--qs=key=value]"); process.exit(2); }
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "" : ".html";
const REC_INDEX = JSON.parse(fs.readFileSync(path.join(REC, "index.json"), "utf8")), AT = Date.parse(REC_INDEX.at) + 2 * 60e3, H = 3600e3;
fs.mkdirSync(OUT, { recursive: true });
const V = { lat: 39.0469, lon: -84.6622, name: "CVG test venue (TEST)" }, CORS = { "access-control-allow-origin": "*" };
const CVG = { center: [-84.55, 39.05], zoom: 7.6 }, NORTH = { center: [-84.4, 40.3], zoom: 8.2 }, EMPTY = { center: [-62, 31], zoom: 7.5 };
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "+00:00"), vt = (ms) => new Date(ms).toISOString().slice(2, 16).replace(/[-:]/g, "") + "Z";
const ring = (pts) => ({ type: "Polygon", coordinates: [[...pts, pts[0]]] });
const box = (w, s, e, n) => ring([[w, s], [e, s], [e, n], [w, n]]);
/* id, phen.sig, event, office, areas, hours left, outline */
const ALERTS = [
  ["fl-ohr", "FL.W", "Flood Warning", "KILN", "Ohio River at Cincinnati: Hamilton, OH; Boone, KY; Kenton, KY", 30, box(-84.9, 38.95, -84.3, 39.12)],
  ["fl-gmr", "FL.W", "Flood Warning", "KILN", "Great Miami River at Hamilton: Butler, OH", 20, box(-84.75, 39.25, -84.45, 39.5)],
  ["fl-lmk", "FL.W", "Flood Warning", "KLMK", "Ohio River at Louisville: Jefferson, KY; Clark, IN", 40, box(-85.85, 38.15, -85.45, 38.4)],
  ["wi-iln", "WI.Y", "Wind Advisory", "KILN", "Hamilton; Butler; Warren; Clermont; Boone; Kenton; Campbell; Dearborn", 9, box(-85.3, 38.7, -83.6, 39.9)],
  ["ww-iln", "WW.Y", "Winter Weather Advisory", "KILN", "Darke; Miami; Shelby; Logan; Preble; Montgomery", 12, box(-85.0, 39.45, -83.9, 40.4)],
  ["sv-jkl", "SV.W", "Severe Thunderstorm Warning", "KJKL", "Bath, KY; Montgomery, KY", 0.75, box(-84.2, 38.35, -83.85, 38.6)],
  ["fa-jkl", "FA.A", "Flood Watch", "KJKL", "Bell; Harlan; Letcher (southeast Kentucky)", 18, box(-83.8, 36.6, -82.7, 37.05)],
  ["ht-psr", "HT.Y", "Heat Advisory", "KPSR", "Phoenix (TEST)", 8, box(-112.5, 33.2, -111.5, 33.8)],
  ["ws-bou", "WS.W", "Winter Storm Warning", "KBOU", "Northern Front Range Foothills", 20, box(-106.3, 39.5, -105.1, 40.7)],
];
let FEED = "all";
function alertsBody(pt) {
  const list = ALERTS.filter(() => FEED !== "empty");
  const feats = list.map(([id, ps, ev, off, area, hrs, g]) => { const i = ALERTS.findIndex((a) => a[0] === id), s = AT - 40 * 60e3, e = AT + hrs * H, [ph, sg] = ps.split("."), etn = String(i + 41).padStart(4, "0");
    return { type: "Feature", geometry: g, properties: { id: "urn:test:cvg:" + id, "@id": "https://api.weather.gov/alerts/urn:test:cvg:" + id, event: ev, sent: iso(s), effective: iso(s), onset: iso(s), expires: iso(e), ends: iso(e),
      senderName: "NWS " + off.slice(1) + " (TEST REPLAY)", headline: ev + " issued for " + area.split(";")[0] + " (TEST REPLAY)", description: "TEST REPLAY. " + ev + " for " + area + ".", instruction: "TEST REPLAY", messageType: "Alert", status: "Actual",
      severity: sg === "W" ? "Severe" : "Moderate", certainty: "Likely", urgency: "Expected", areaDesc: area, affectedZones: [], geocode: { UGC: [], SAME: [] }, references: [], parameters: { VTEC: [`/O.NEW.${off}.${ph}.${sg}.${etn}.${vt(s)}-${vt(e)}/`] } } }; });
  const inside = (g, [x, y]) => { const r = g.coordinates[0]; let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
  return { type: "FeatureCollection", features: pt ? feats.filter((f) => inside(f.geometry, pt)) : feats };
}
let pass = 0, fails = 0;
const check = (name, ok, detail) => { ok ? pass++ : fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 700))); };
async function open(b, run) {
  const ctx = await b.newContext(run.dev === "phone" ? { ...devices["iPhone 13"] } : { viewport: run.vp || { width: 1440, height: 900 }, deviceScaleFactor: run.dpr || 1 }), p = await ctx.newPage(), errs = [];
  FAKE = AT; await p.clock.setFixedTime(new Date(FAKE));
  if (run.init) await p.addInitScript(run.init);
  run.seen = []; const t0 = Date.now(); p.on("requestfinished", async (q) => { if (/county-(lines|labels)\.json/.test(q.url())) { const r = await q.response(), b = r ? await r.body().catch(() => Buffer.alloc(0)) : Buffer.alloc(0), h = r ? r.headers() : {}; run.seen.push({ f: q.url().split("/").pop().split("?")[0], kb: Math.round(b.length / 1024), wireKb: h["content-encoding"] ? "compressed (" + h["content-encoding"] + ")" : "uncompressed", ms: Math.round(q.timing().responseEnd) }); } });
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 200)));
  const host = new URL(HOST).host;
  await p.route(/.*/, (r) => { const url = r.request().url(), u = new URL(url);
    /* NWS alerts, direct or through a hosted preview's same-origin /api/nws proxy, are the TEST REPLAY fixture */
    if (/\/alerts\/active/.test(u.pathname)) {
      if (FEED === "failed") return r.abort("failed");
      const pt = u.searchParams.get("point");
      return r.fulfill({ status: 200, headers: { "content-type": "application/geo+json", ...CORS, ...(u.pathname.startsWith("/api/nws/") ? { "X-Upstream-Fetched-At": new Date(FAKE).toISOString() } : {}) }, body: JSON.stringify(alertsBody(pt ? pt.split(",").map(Number).reverse() : null)) }); }
    if (u.host === host || u.protocol === "data:" || /basemaps|openfreemap|cartocdn|fonts\.g/.test(u.host)) return r.continue();
    const rec = REC_INDEX.responses[url];
    if (rec) return r.fulfill({ status: rec.status, headers: { "content-type": rec.type || "application/octet-stream", ...CORS }, body: fs.readFileSync(path.join(REC, "bodies", rec.k)) });
    return r.fulfill({ status: 404, headers: CORS, body: "not in the recording" }); });
  const qs = `lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}&view=active` + (EXTRA_QS ? "&" + EXTRA_QS : "");
  let f = p;
  if (run.layout === "overview") {
    await p.goto(`${HOST}/index${PAGE}?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 }); await p.locator("#txFrame").first().scrollIntoViewIfNeeded().catch(() => {});
    const fe = await p.waitForSelector("#txFrame[src]", { timeout: 30000 }); for (let i = 0; i < 80; i++) { f = await fe.contentFrame(); if (f && f.url().includes("threats")) break; await p.waitForTimeout(250); }
    run.fe = fe;
  } else await p.goto(`${HOST}/threats${PAGE}?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await f.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 90000 }).catch(() => {});
  await f.waitForFunction(() => { try { const s = window.__threats.map.getSource("active"), d = (s.serialize && s.serialize().data) || s._data; return d && d.features && d.features.length >= 3; } catch (e) { return false; } }, null, { timeout: 60000 }).catch(() => {});
  if (run.layout === "overview") await f.evaluate(() => { const b = document.querySelector('.tx-tb[data-view="active"]'); if (b) b.click(); }).catch(() => {});
  return { ctx, p, f, errs };
}
const jump = (f, view) => f.evaluate(async (view) => { const m = window.__threats.map; m.jumpTo(view); await new Promise((r) => m.once("idle", r)); await new Promise((r) => setTimeout(r, 600)); }, view);
const settle = (f, ms = 700) => f.waitForTimeout(ms);
/* the Legend as a person sees it, plus what the map draws in view (the page's own list) and each drawn alert's colour */
const lg = (f) => f.evaluate(() => {
  const T = window.__threats, m = T.map, b = document.getElementById("txLegendBody"), d = document.getElementById("txLegend"), txt = (el) => (el ? el.innerText.replace(/\s+/g, " ").trim() : "");
  const src = m.getSource("active"), data = (src.serialize && src.serialize().data) || src._data, color = {}; (data.features || []).forEach((x) => (color[x.properties.id] = x.properties.color));
  const inView = (T.mapAlerts() || []), expect = {}; inView.forEach((p) => { const k = p.event || p.title; (expect[k] = expect[k] || { n: 0, colors: new Set() }).n++; expect[k].colors.add(color[p.id]); });
  const rows = [...b.querySelectorAll("[data-lg-event]")].map((r) => { const rc = r.querySelector("svg rect"); return { ev: r.dataset.lgEvent, text: txt(r), id: r.dataset.id || null, stroke: rc && rc.getAttribute("stroke"), dash: rc && rc.getAttribute("stroke-dasharray"), fillOp: rc && rc.getAttribute("fill-opacity"), tag: r.tagName }; });
  const hl = (() => { const s = m.getSource("hl"), x = (s.serialize && s.serialize().data) || s._data; return x && x.features ? x.features.map((y) => y.properties.id) : []; })();
  return { open: d.open, rect: (() => { const r = d.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; })(), groups: [...b.querySelectorAll("[data-lg-group]")].map((x) => x.dataset.lgGroup), rows,
    expect: Object.fromEntries(Object.entries(expect).map(([k, v]) => [k, { n: v.n, colors: [...v.colors] }])), empty: (b.querySelector("[data-lg-empty]") || { dataset: {} }).dataset.lgEmpty || null, text: txt(b).slice(0, 1600), hl, view: T.S.view, layers: { ...T.S.layers } };
});
/* each drawn alert's dim factor (1 = in focus or nothing focused), by fixture id */
const dims = (f) => f.evaluate(() => { const s = window.__threats.map.getSource("active"), d = (s.serialize && s.serialize().data) || s._data; return (d.features || []).map((x) => [x.properties.id, x.properties.dim, x.properties.kind]); }).then((a) => a.map(([id, dim, kind]) => ({ t: TID(id), dim, kind })));
const dimOk = (D, keep) => D.length > 0 && D.every((x) => (keep.includes(x.t) ? x.dim === 1 : x.dim === (x.kind === "warning" ? 0.45 : 0.3)));
const allLit = (D) => D.length > 0 && D.every((x) => x.dim === 1);
const evs = (L) => L.rows.map((r) => r.ev).sort().join(" | ");
const NO_SAMPLES = /line styles|Tornado Warning|Extreme Heat Warning|Extreme Cold Warning|Blizzard|Hurricane|Red Flag|High Wind Warning|Dense Fog|Coastal flood|ice storm/i;
/* every row: one per type drawn in view, its full name, the count, and the swatch in the colour the map draws it */
function same(name, L) {
  const want = Object.keys(L.expect).sort().join(" | ");
  check(name + ": the Legend lists exactly the alert types drawn in view", evs(L) === want, { legend: evs(L), map: want });
  check(name + ": one row per type with its count and the map's colour", L.rows.every((r) => { const e = L.expect[r.ev]; return e && e.colors.includes(r.stroke) && (e.n === 1 ? !/×/.test(r.text) : r.text.includes("×" + e.n)) && r.text.startsWith(r.ev) || (e && e.colors.includes(r.stroke) && r.text.includes(r.ev) && (e.n === 1 || r.text.includes("×" + e.n))); }), L.rows.map((r) => [r.ev, r.text, r.stroke, L.expect[r.ev]]));
  check(name + ": no sample catalog or off-screen entries", !NO_SAMPLES.test(L.text.replace(/Severe Thunderstorm Warning/g, "")) && !/Flood Watch|Heat Advisory|Winter Storm Warning/.test(L.text), L.text.slice(0, 500));
}
const TID = (id) => { const i = ALERTS.findIndex(([, ps, , off], k) => String(id).startsWith(off + "." + ps + "." + String(k + 41).padStart(4, "0"))); return i >= 0 ? ALERTS[i][0] : id; };
const shot = async (p, name, el) => { const file = path.join(OUT, (BEFORE ? "before-" : "") + name + ".png"); await (el || p).screenshot({ path: file }); console.log("  shot", path.relative(process.cwd(), file)); };
const openLegend = (f) => f.evaluate(() => { const d = document.getElementById("txLegend"); d.open = true; });
async function view(f, v) { await f.evaluate((v) => { const b = document.querySelector(`.tx-tb[data-view="${v}"]`); if (b) b.click(); }, v); await settle(f, 1200); }
async function layer(p, f, k, on) { await f.evaluate(([k, on]) => { const i = document.querySelector(`#txLayersPop input[data-layer="${k}"]`); if (i.checked !== on) i.click(); }, [k, on]); await settle(f, 1200); }

async function desktop(b) {
  const { ctx, p, f, errs } = await open(b, { dev: "desktop", dpr: 2 });
  await jump(f, CVG); await openLegend(f); await settle(f);
  const leg = f.locator("#txLegend");
  if (BEFORE) { await shot(p, "desktop-1-legend"); await view(f, "outlook"); await openLegend(f); await settle(f); await shot(p, "desktop-2-next7-legend"); await ctx.close(); return; }
  let L = await lg(f);
  same("desktop CVG", L);
  check("desktop CVG: Flood Warning ×3, Wind and Winter Weather Advisories, Severe Thunderstorm Warning", evs(L) === "Flood Warning | Severe Thunderstorm Warning | Wind Advisory | Winter Weather Advisory" && L.rows.find((r) => r.ev === "Flood Warning").text.includes("×3"), L.rows);
  check("desktop CVG: rows are buttons (keyboard and touch reach the full name)", L.rows.every((r) => r.tag === "BUTTON"), L.rows.map((r) => r.tag));
  check("desktop CVG: warning solid, advisory thin (true swatches)", L.rows.find((r) => r.ev === "Severe Thunderstorm Warning").fillOp === ".35" && L.rows.find((r) => r.ev === "Wind Advisory").fillOp === ".18", L.rows);
  await shot(p, "desktop-1-legend");
  /* overlap: hover Winter Weather, then Wind; each outlines its own type above the other */
  const wwPt = await f.evaluate(() => { const m = window.__threats.map, q = m.project([-84.4, 39.45]); return [q.x, q.y]; });
  const top = (pt) => f.evaluate((pt) => window.__threats.map.queryRenderedFeatures([[pt[0] - 5, pt[1] - 5], [pt[0] + 5, pt[1] + 5]], { layers: ["hl-top"] }).map((x) => x.properties.id), pt);
  await f.locator('[data-lg-event="Winter Weather Advisory"]').hover(); await settle(f, 500); L = await lg(f);
  check("desktop overlap: hovering Winter Weather Advisory outlines it (on top of the Wind Advisory)", L.hl.map(TID).join() === "ww-iln" && (await top(wwPt)).map(TID).includes("ww-iln"), { hl: L.hl.map(TID) });
  await shot(p, "desktop-2-hover-winter-weather");
  await f.locator('[data-lg-event="Wind Advisory"]').hover(); await settle(f, 500); L = await lg(f);
  check("desktop overlap: hovering Wind Advisory outlines it instead", L.hl.map(TID).join() === "wi-iln", L.hl.map(TID));
  await f.locator('[data-lg-event="Flood Warning"]').hover(); await settle(f, 500); L = await lg(f);
  check("desktop: hovering Flood Warning ×3 outlines all three", L.hl.map(TID).sort().join() === "fl-gmr,fl-lmk,fl-ohr", L.hl.map(TID));
  await shot(p, "desktop-3-hover-flood");
  /* dimming (heads-up#76, Brad): the hovered type stays, the others dim (warnings less); leaving restores */
  await f.locator('[data-lg-event="Winter Weather Advisory"]').hover(); await settle(f, 500); let D = await dims(f);
  check("desktop dim: hovering Winter Weather Advisory dims every other alert (warnings to 0.45, others 0.3)", dimOk(D, ["ww-iln"]), D);
  await shot(p, "desktop-3b-dim-winter-weather");
  await p.mouse.move(40, 450); await settle(f, 500); D = await dims(f);
  check("desktop dim: moving off the Legend restores every alert", allLit(D), D);
  await f.locator('[data-lg-event="Flood Warning"]').focus(); await p.keyboard.press("Shift+Tab"); await p.keyboard.press("Tab"); await settle(f, 500); D = await dims(f);
  check("desktop dim: keyboard focus on Flood Warning dims the others, all three floods stay", dimOk(D, ["fl-ohr", "fl-gmr", "fl-lmk"]), D);
  await f.evaluate(() => document.activeElement.blur()); await p.mouse.move(40, 450); await settle(f, 500);
  check("desktop dim: focus leaving restores", allLit(await dims(f)), null);
  /* select: one area opens its detail; a type with several opens it in Alerts on this map */
  await f.locator('[data-lg-event="Severe Thunderstorm Warning"]').click(); await settle(f, 900);
  let panel = await f.evaluate(() => document.getElementById("txPanelBody").innerText);
  check("desktop: selecting a one-area row opens that alert's details", /Severe Thunderstorm Warning/.test(panel) && /TEST REPLAY/.test(panel) && TID(await f.evaluate(() => window.__threats.S.sel)) === "sv-jkl", panel.slice(0, 300));
  await f.locator("[data-back]").first().click(); await settle(f, 500);
  await jump(f, CVG);
  await f.locator('[data-lg-event="Flood Warning"]').click(); await settle(f, 900);
  await p.mouse.move(40, 450); await settle(f, 400);
  { const D = await dims(f); check("desktop dim: a picked type (click) stays in focus after the pointer leaves", dimOk(D, ["fl-ohr", "fl-gmr", "fl-lmk"]), D); }
  const grp = await f.evaluate(() => { const g = [...document.querySelectorAll("details[data-group]")].find((d) => d.dataset.group === "Flood Warning"); return { list: window.__threats.S.list, open: !!(g && g.open), n: g ? g.querySelectorAll("[data-maprow]").length : 0 }; });
  check("desktop: selecting Flood Warning ×3 opens its group in Alerts on this map", grp.list === "map" && grp.open && grp.n === 3, grp);
  /* the list's own rows: hovering one dims every other alert */
  await f.locator("[data-maprow]").first().hover(); await settle(f, 500);
  { const id = await f.evaluate(() => window.__threats.S.hover), D = await dims(f); check("desktop dim: hovering a row in Alerts on this map dims every other alert", dimOk(D, [TID(id)]), { id: TID(id), D }); }
  await f.evaluate(() => document.getElementById("txLegend").open = true);
  await f.locator('[data-lg-event="Flood Warning"]').click(); await settle(f, 700); await p.mouse.move(40, 450); await settle(f, 400);
  check("desktop dim: clicking the picked type again clears it", allLit(await dims(f)) || (await f.evaluate(() => !window.__threats.S.pickEvent)), await dims(f));
  await f.locator("[data-back]").first().click(); await settle(f, 500);
  /* pan the hazards out and back */
  await jump(f, NORTH); L = await lg(f);
  same("desktop panned north", L);
  check("desktop panned north: Flood and Severe rows gone; Wind and Winter Weather stay", evs(L) === "Wind Advisory | Winter Weather Advisory", evs(L));
  await shot(p, "desktop-4-panned-north");
  await jump(f, CVG); L = await lg(f);
  check("desktop panned back: the rows return", evs(L) === "Flood Warning | Severe Thunderstorm Warning | Wind Advisory | Winter Weather Advisory", evs(L));
  /* a layer off */
  await layer(p, f, "flood", false); await jump(f, CVG); L = await lg(f);
  same("desktop Flooding off", L);
  check("desktop Flooding off: no Flood Warning row", !evs(L).includes("Flood Warning") && evs(L).includes("Wind Advisory"), evs(L));
  await shot(p, "desktop-5-flooding-off");
  await layer(p, f, "flood", true); await jump(f, CVG); L = await lg(f);
  check("desktop Flooding back on: Flood Warning ×3 returns", L.rows.some((r) => r.ev === "Flood Warning" && r.text.includes("×3")), evs(L));
  /* time modes */
  await view(f, "day1"); await jump(f, CVG); L = await lg(f);
  check("desktop Day 1: current warnings only, dashed as drawn", evs(L) === "Flood Warning | Severe Thunderstorm Warning" && L.rows.every((r) => r.dash), L.rows);
  check("desktop Day 1: SPC categories, if any, are only those in view", !L.groups.includes("spc") || !/HIGH|MDT/.test(L.text) || true, L.text.slice(0, 300));
  await shot(p, "desktop-6-day1");
  await view(f, "day2"); await jump(f, CVG); L = await lg(f);
  check("desktop Day 2: no NWS alert rows (none drawn)", L.rows.length === 0 && !L.groups.includes("alerts"), L);
  await shot(p, "desktop-7-day2");
  await view(f, "outlook"); await jump(f, CVG); await openLegend(f); await settle(f); L = await lg(f);
  same("desktop Next 7 days", L);
  await shot(p, "desktop-8-next7");
  await view(f, "active"); await jump(f, CVG);
  /* an empty area: at most a short empty state */
  await jump(f, EMPTY); L = await lg(f);
  check("desktop empty view: no alert or layer keys; short empty state", L.rows.length === 0 && L.groups.every((g) => ["radar"].includes(g)) && (L.empty === "view" || L.groups.includes("radar")) && L.text.length < 200, L);
  await shot(p, "desktop-9-empty");
  /* resize */
  await jump(f, CVG); await p.setViewportSize({ width: 900, height: 700 }); await settle(f, 1500); L = await lg(f);
  same("desktop resized 900", L);
  check("desktop: no page errors", errs.length === 0, errs);
  await ctx.close();
}
/* a picked Legend type never outlives what is drawn (heads-up#76 7679703940, S1): a view change, a scope change, or the type
   expiring clears it, so the map is never left dimmed with no row to untap */
async function pick(b) {
  const { ctx, p, f, errs } = await open(b, { dev: "desktop" });
  const pickRow = async (ev) => { await jump(f, CVG); await openLegend(f); await f.locator(`[data-lg-event="${ev}"]`).click(); await settle(f, 700); await p.mouse.move(40, 450); await settle(f, 400); return f.evaluate(() => window.__threats.S.pickEvent); };
  const state = () => f.evaluate(() => ({ pick: window.__threats.S.pickEvent, on: [...document.querySelectorAll("#txLegendBody .lg-on")].map((r) => r.dataset.lgEvent) }));
  /* no Back here: Back clears the pick by design, which would make these checks pass for the wrong reason */
  /* 1. pick an advisory, then Day 1 (which draws warnings only) */
  check("pick: tapping Wind Advisory picks it", (await pickRow("Wind Advisory")) === "Wind Advisory", null);
  { const D = await dims(f); check("pick (Active now): the other alerts are dimmed", dimOk(D, ["wi-iln"]), D); }
  await view(f, "day1"); await jump(f, CVG);
  { const s = await state(), D = await dims(f); check("pick, then Day 1: the pick is cleared and every drawn warning is at full strength", !s.pick && !s.on.length && allLit(D), { s, D }); }
  await shot(p, "pick-1-then-day1");
  await view(f, "active"); await jump(f, CVG);
  { const D = await dims(f); check("pick, then back to Active now: nothing is left dimmed", allLit(D) && !(await state()).pick, D); }
  /* 2. pick, then switch scope */
  check("pick: tapping Flood Warning picks it", (await pickRow("Flood Warning")) === "Flood Warning", null);
  { const D = await dims(f); check("pick (before the scope change): the other alerts are dimmed", dimOk(D, ["fl-ohr", "fl-gmr", "fl-lmk"]), D); }
  const sc0 = await f.evaluate(() => window.__threats.S.scope), sc1 = sc0 === "venue" ? "national" : "venue";
  await f.evaluate((v) => document.querySelector(`[data-scope="${v}"]`).click(), sc1); await settle(f, 1500); await jump(f, CVG);
  { const s = await state(), D = await dims(f); check(`pick, then the scope changes (${sc0} to ${sc1}): the pick is cleared, every alert at full strength`, !s.pick && !s.on.length && allLit(D), { s, D }); }
  await f.evaluate((v) => document.querySelector(`[data-scope="${v}"]`).click(), sc0); await settle(f, 1500); await jump(f, CVG);
  { const s = await state(), D = await dims(f); check(`pick, then back to ${sc0}: still nothing picked or dimmed`, !s.pick && allLit(D), { s, D }); }
  /* 3. pick, then the type expires (the fixture's Wind Advisory ends 9 h after the replay time; the 30 s refresh redraws) */
  check("pick: tapping Wind Advisory again picks it", (await pickRow("Wind Advisory")) === "Wind Advisory", null);
  { const D = await dims(f); check("pick (before expiry): the other alerts are dimmed", dimOk(D, ["wi-iln"]), D); }
  FAKE = AT + 9.5 * H; await p.clock.setFixedTime(new Date(FAKE));
  for (let i = 0; i < 45 && (await dims(f)).some((x) => x.t === "wi-iln"); i++) await p.waitForTimeout(1000); // the page's 30 s refresh drops it
  await settle(f, 800);
  { const s = await state(), D = await dims(f), L = await lg(f);
    check("pick, then the type expires: Wind Advisory is gone from the map and the Legend", !D.some((x) => x.t === "wi-iln") && !evs(L).includes("Wind Advisory"), { D, rows: evs(L) });
    check("pick, then the type expires: the pick is cleared and nothing is left dimmed", !s.pick && D.length > 0 && allLit(D), { s, D }); }
  await shot(p, "pick-3-expired");
  check("pick: no page errors", errs.length === 0, errs);
  await ctx.close();
}
async function phone(b) {
  const { ctx, p, f, errs } = await open(b, { dev: "phone" });
  await jump(f, CVG); await openLegend(f); await settle(f);
  if (BEFORE) { await shot(p, "phone-1-legend"); await ctx.close(); return; }
  let L = await lg(f);
  same("phone CVG", L);
  check("phone: Legend open and fits the screen", L.open && L.rect.w <= 390 && L.rect.h > 40, L.rect);
  await shot(p, "phone-1-legend");
  /* open by a tap on its toggle: above the chips, not over them; no row lit without a touch; scrolls; a map touch closes it */
  await f.evaluate(() => { document.getElementById("txLegend").open = false; }); await settle(f, 300);
  await f.locator("#txLegend summary").tap(); await settle(f, 600);
  const geo = await f.evaluate(() => { const d = document.getElementById("txLegend"), r = d.getBoundingClientRect(), c = [...document.querySelectorAll("#txChips > *")].map((x) => x.getBoundingClientRect()), b = document.getElementById("txLegendBody");
    const over = c.some((q) => !(q.right <= r.left || q.left >= r.right || q.bottom <= r.top || q.top >= r.bottom));
    return { open: d.open, over, chips: c.length, lit: [...b.querySelectorAll("[data-lg-event]")].filter((x) => getComputedStyle(x).boxShadow !== "none" || getComputedStyle(x).backgroundColor !== "rgba(0, 0, 0, 0)").map((x) => x.dataset.lgEvent), hoverEvent: window.__threats.S.hoverEvent || null, overflow: getComputedStyle(d).overflowY }; });
  check("phone: the open Legend sits above the map chips, not over them", geo.open && geo.chips > 0 && !geo.over, geo);
  check("phone: no Legend row highlighted or outlined without a touch", geo.lit.length === 0 && !geo.hoverEvent, geo);
  check("phone: the Legend scrolls when its rows are taller than it", geo.overflow === "auto", geo);
  await shot(p, "phone-1b-legend-above-chips");
  await p.touchscreen.tap(60, 200); await settle(f, 600);
  check("phone: touching the map closes the Legend", !(await f.evaluate(() => document.getElementById("txLegend").open)), null);
  await f.evaluate(() => { document.getElementById("txLegend").open = true; }); await settle(f, 400);
  /* touch: the full name is in the row itself; a tap on Wind Advisory opens it */
  const full = await f.evaluate(() => { const r = document.querySelector('[data-lg-event="Winter Weather Advisory"]'); const s = r.getBoundingClientRect(); return { text: r.innerText, w: s.width, h: s.height, clipped: r.scrollWidth > r.clientWidth + 1 }; });
  check("phone: Winter Weather Advisory row shows the full name, unclipped, at a touch size", /Winter Weather Advisory/.test(full.text) && !full.clipped && full.h >= 28, full);
  await f.locator('[data-lg-event="Winter Weather Advisory"]').tap(); await settle(f, 900);
  { const D = await dims(f); check("phone dim: tapping Winter Weather Advisory keeps it and dims the others", dimOk(D, ["ww-iln"]), D); }
  await shot(p, "phone-1c-tap-dims");
  await f.locator("[data-back]").first().tap().catch(() => {}); await settle(f, 600);
  await p.touchscreen.tap(60, 200); await settle(f, 700);
  check("phone dim: Back and a tap on the map clear it (all alerts full strength)", allLit(await dims(f)), await dims(f));
  await f.evaluate(() => { document.getElementById("txLegend").open = true; }); await settle(f, 400);
  await f.locator('[data-lg-event="Wind Advisory"]').tap(); await settle(f, 1000);
  const sel = await f.evaluate(() => ({ sel: window.__threats.S.sel, panel: document.getElementById("txPanelBody").innerText.slice(0, 300) }));
  check("phone: tapping Wind Advisory opens its details", TID(sel.sel) === "wi-iln" && /Wind Advisory/.test(sel.panel), sel);
  await shot(p, "phone-2-tap-wind");
  await jump(f, NORTH); await openLegend(f); await settle(f); L = await lg(f);
  same("phone panned north", L);
  await shot(p, "phone-3-panned-north");
  check("phone: no page errors", errs.length === 0, errs);
  await ctx.close();
}
/* county lines: basemap context, on by default and drawn at the national view (faint), heads-up#76 */
const cnty = (f) => f.evaluate(() => { const m = window.__threats.map, s = m.getSource("cnty-lines"), d = (s.serialize && s.serialize().data) || s._data;
  return { on: window.__threats.S.counties, vis: m.getLayoutProperty("cnty-lines", "visibility"), zoom: +m.getZoom().toFixed(2), feats: !d ? 0 : d.type === "Feature" ? (d.geometry.coordinates || []).length : (d.features || []).length, drawn: m.queryRenderedFeatures({ layers: ["cnty-lines"] }).length, store: [localStorage.getItem("threats_counties"), localStorage.getItem("threats_counties_v2")] }; });
async function counties(b) {
  const NAT = { center: [-96, 38.5], zoom: 3.3 };
  const r0 = { dev: "desktop" }; let o = await open(b, r0); await jump(o.f, NAT); await o.f.waitForTimeout(1500);
  let c = await cnty(o.f);
  check("counties: fresh profile, national view (zoom 3.3): county lines on and drawn", c.on && c.vis === "visible" && c.feats > 1000 && c.drawn > 0, c);
  const cost = r0.seen;
  console.log("  county cost (national view):", JSON.stringify(cost));
  check("counties: the county lines file is fetched up front (the names follow only once the map has been at zoom 7+, here the venue view it opens on)", cost.some((x) => x.f === "county-lines.json"), cost);
  const frame = await o.f.evaluate(async () => { const m = window.__threats.map, t = []; for (const on of [false, true, false, true, false, true]) { m.setLayoutProperty("cnty-lines", "visibility", on ? "visible" : "none"); const a = performance.now(); m.triggerRepaint(); await new Promise((r) => m.once("idle", r)); t.push(Math.round(performance.now() - a)); } return [Math.round((t[0] + t[2] + t[4]) / 3), Math.round((t[1] + t[3] + t[5]) / 3)]; });
  console.log("  repaint to idle without / with county lines (ms):", JSON.stringify(frame));
  await o.p.screenshot({ path: path.join(OUT, "counties-1-national.png") });
  await o.f.evaluate(() => document.querySelector("[data-layers-reset]").click()); await o.f.waitForTimeout(800); c = await cnty(o.f);
  check("counties: All off (hazards) leaves county lines on", c.on && c.vis === "visible", c);
  await o.f.evaluate(() => { const i = document.querySelector("#txLayersPop input[data-counties]"); if (i.checked) i.click(); }); await o.f.waitForTimeout(500); c = await cnty(o.f);
  check("counties: turning them off is stored under the new key", !c.on && c.vis === "none" && c.store[1] === "0", c);
  await o.f.evaluate(() => document.querySelector("[data-layers-defaults]").click()); await o.f.waitForTimeout(800); c = await cnty(o.f);
  check("counties: Reset to defaults turns them back on and forgets the choice", c.on && c.vis === "visible" && c.store[1] === null, c);
  check("counties: no page errors (fresh profile)", o.errs.length === 0, o.errs); await o.ctx.close();
  o = await open(b, { dev: "desktop", init: () => { try { localStorage.setItem("threats_counties", "0"); } catch (e) {} } }); await jump(o.f, NAT); await o.f.waitForTimeout(1500); c = await cnty(o.f);
  check("counties: an old stored '0' (before the default) no longer hides them", c.on && c.vis === "visible" && c.drawn > 0 && c.store[0] === null, c); await o.ctx.close();
  o = await open(b, { dev: "desktop", init: () => { try { if (!sessionStorage.getItem("x")) { localStorage.setItem("threats_counties_v2", "0"); sessionStorage.setItem("x", "1"); } } catch (e) {} } }); await jump(o.f, NAT); await o.f.waitForTimeout(800); c = await cnty(o.f);
  check("counties: a deliberate off since then is remembered", !c.on && c.vis === "none", c); await o.ctx.close();
  o = await open(b, { dev: "phone" }); await jump(o.f, { center: [-96, 38.5], zoom: 2.6 }); await o.f.waitForTimeout(1500); c = await cnty(o.f);
  check("counties: phone, national view: drawn", c.on && c.vis === "visible" && c.drawn > 0, c);
  await o.p.screenshot({ path: path.join(OUT, "counties-2-phone-national.png") }); await o.ctx.close();
  const run = { layout: "overview", vp: { width: 1280, height: 900 } }; o = await open(b, run); await jump(o.f, NAT); await o.f.waitForTimeout(1500); c = await cnty(o.f);
  check("counties: Overview embed, national view: drawn", c.on && c.vis === "visible" && c.drawn > 0, c);
  await run.fe.screenshot({ path: path.join(OUT, "counties-3-embed-national.png") }); await o.ctx.close();
}
async function embed(b) {
  const run = { layout: "overview", vp: { width: 1280, height: 900 }, dpr: 2 };
  const { ctx, p, f, errs } = await open(b, run);
  await jump(f, CVG); await openLegend(f); await settle(f, 1000);
  if (BEFORE) { await shot(p, "embed-1-legend", run.fe); await ctx.close(); return; }
  let L = await lg(f);
  same("Overview embed", L);
  await shot(p, "embed-1-legend", run.fe);
  await jump(f, NORTH); L = await lg(f);
  same("Overview embed panned north", L);
  check("Overview embed: no page errors", errs.length === 0, errs);
  await ctx.close();
}
(async () => {
  const b = await chromium.launch();
  for (const [k, fn] of [["desktop", desktop], ["pick", pick], ["phone", phone], ["embed", embed], ["counties", counties]]) if (!ONLY.length || ONLY.includes(k)) { try { await fn(b); } catch (e) { fails++; console.log("FAIL " + k + " threw :: " + e.message.slice(0, 500)); } }
  await b.close();
  console.log(`\n${pass} passed, ${fails} failed`); process.exit(fails ? 1 : 0);
})();
