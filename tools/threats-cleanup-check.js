/* Threat Map cleanup pass (heads-up#76 7461172547): a crowded replay of the Dec 6 national scene, with a TEST overlap of
   Tornado, Severe Thunderstorm, Flash Flood Warnings and a Flood Advisory at a Cleveland venue (Huntington Bank Field) and a
   Severe Thunderstorm Warning nearby. Scenes: at the venue, nearby only, labels off, a failed feed (SPC not answering), on
   desktop and phone, standalone and in the Overview embed, dark and light.
   Data: every outside response the page loaded live on Dec 6 2026 17:14Z (recorded with --record), replayed at that time
   (Date is fixed); the Cleveland alerts are SYNTHETIC (TEST REPLAY). Basemap tiles and fonts load normally. A green image under
   the alert layers stands in for dense radar returns.
   Usage: node tools/threats-cleanup-check.js http://host <recordingDir> [outDir] [--before] [--only=scene,...] [--fill]
          node tools/threats-cleanup-check.js http://host <recordingDir> --record   (records a fresh live scene) */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const args = process.argv.slice(2), flags = args.filter((a) => a.startsWith("--")), pos = args.filter((a) => !a.startsWith("--"));
const HOST = (pos[0] || "").replace(/\/$/, ""), REC = pos[1] && path.resolve(pos[1]), OUT = path.resolve(pos[2] || "docs/threats/cleanup-check"), BEFORE = flags.includes("--before");
const FILL = flags.includes("--fill"); // a response the recording lacks is fetched live once and added to it (marked "filled")
const ONLY = ((flags.find((f) => f.startsWith("--only=")) || "").slice(7) || "").split(",").filter(Boolean);
if (!HOST || !REC) { console.error("usage: node tools/threats-cleanup-check.js http://host <recordingDir> [outDir] [--before] [--only=a,b] | --record"); process.exit(2); }
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "" : ".html";
const V = { lat: 41.5061, lon: -81.6995, name: "Huntington Bank Field, 100 Alfred Lerner Way, Cleveland, OH" }, SHORT = "Huntington Bank Field";
const CORS = { "access-control-allow-origin": "*" }, H = 3600e3;

/* ---------- recording ---------- */
if (flags.includes("--record")) {
  (async () => {
    fs.mkdirSync(path.join(REC, "bodies"), { recursive: true }); const index = {};
    const b = await chromium.launch(), p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage(), host = new URL(HOST).host;
    p.on("response", async (r) => { try { const u = new URL(r.url()); if (u.host === host || u.protocol === "data:") return; const body = await r.body().catch(() => null); if (!body) return;
      const k = crypto.createHash("sha1").update(r.url()).digest("hex").slice(0, 16); fs.writeFileSync(path.join(REC, "bodies", k), body);
      index[r.url()] = { k, status: r.status(), type: r.headers()["content-type"] || "", bytes: body.length, at: new Date().toISOString() }; } catch (e) { /* skipped */ } });
    await p.goto(`${HOST}/threats${PAGE}?lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(SHORT)}`, { waitUntil: "domcontentloaded", timeout: 90000 });
    await p.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 120000 }).catch(() => {}); await p.waitForTimeout(15000);
    for (const [c, z] of [[[-96, 38], 4.2], [[-81.7, 41.5], 7], [[-95, 35], 6], [[-86.5, 34], 6.5], [[-90, 32.5], 6.5]]) { await p.evaluate(async ([c, z]) => { const m = window.__threats.map; m.jumpTo({ center: c, zoom: z }); await new Promise((r) => m.once("idle", r)); }, [c, z]).catch(() => {}); await p.waitForTimeout(5000); }
    fs.writeFileSync(path.join(REC, "index.json"), JSON.stringify({ host: HOST, at: new Date().toISOString(), responses: index }, null, 1));
    console.log(Object.keys(index).length, "responses recorded in", REC); await b.close();
  })(); return;
}
const REC_INDEX = JSON.parse(fs.readFileSync(path.join(REC, "index.json"), "utf8")), AT = Date.parse(REC_INDEX.at) + 2 * 60e3;
fs.mkdirSync(OUT, { recursive: true });

/* ---------- synthetic Cleveland alerts (TEST REPLAY) ---------- */
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "+00:00"), vt = (ms) => new Date(ms).toISOString().slice(2, 16).replace(/[-:]/g, "") + "Z";
const box = (lon, lat, dx, dy) => ({ type: "Polygon", coordinates: [[[lon - dx, lat - dy], [lon + dx, lat - dy], [lon + dx, lat + dy], [lon - dx, lat + dy], [lon - dx, lat - dy]]] });
/* [phen, sig, event, dx, dy from the venue, half-width, half-height, at the venue?] */
const CLE = [["TO", "W", "Tornado Warning", 0.05, 0.02, 0.12, 0.07, true], ["SV", "W", "Severe Thunderstorm Warning", -0.02, -0.03, 0.22, 0.13, true], ["FF", "W", "Flash Flood Warning", 0.0, 0.05, 0.16, 0.1, true],
  ["FA", "Y", "Flood Advisory", -0.12, 0.0, 0.3, 0.18, true], ["SV", "W", "Severe Thunderstorm Warning", 0.42, -0.08, 0.1, 0.07, false]];
function cle(scene, now) {
  return CLE.filter((a) => scene !== "nearby" || !a[7]).map(([ph, sg, ev, dx, dy, w, h], i) => { const etn = String(i + 801).padStart(4, "0"), s = now - 25 * 60e3, e = now + (sg === "W" ? 1.5 : 6) * H;
    return { type: "Feature", geometry: box(V.lon + dx, V.lat + dy, w, h), properties: { id: "urn:test:cle:" + i, "@id": "https://api.weather.gov/alerts/urn:test:cle:" + i, event: ev, sent: iso(s), effective: iso(s), onset: iso(s), expires: iso(e), ends: iso(e),
      senderName: "NWS Cleveland OH (TEST REPLAY)", headline: ev + " issued for Cuyahoga County (TEST REPLAY)", description: "TEST REPLAY", messageType: "Alert", status: "Actual", severity: "Severe", certainty: "Observed", urgency: "Immediate", areaDesc: "Cuyahoga, OH",
      affectedZones: ["https://api.weather.gov/zones/county/OHC035"], geocode: { UGC: ["OHC035"], SAME: ["039035"] }, references: [], parameters: { VTEC: [`/O.NEW.KCLE.${ph}.${sg}.${etn}.${vt(s)}-${vt(e)}/`] } } }; });
}
/* a flooded basin around the venue (TEST): many gauges below flood stage or without stages/current data, four at flood stage */
const GAUGE_SET = (() => { const out = [], cats = ["no_flooding", "not_defined", "no_flooding", "obs_not_current", "action", "no_flooding"], flood = ["minor", "minor", "moderate", "major"];
  for (let i = 0; i < 64; i++) { const c = i < 4 ? flood[i] : cats[i % cats.length], lon = V.lon - 0.85 + (i % 8) * 0.24 + (i % 3) * 0.03, lat = V.lat - 0.5 + Math.floor(i / 8) * 0.14 + (i % 5) * 0.01;
    const ob = { primary: c === "not_defined" ? 3.1 : 8 + i % 7, primaryUnit: "ft", secondary: -999, secondaryUnit: "kcfs", floodCategory: c, validTime: new Date(AT - 20 * 60e3).toISOString() };
    out.push({ lid: "TST" + String(i).padStart(2, "0"), name: "Test gauge " + i + " (TEST REPLAY)", latitude: lat, longitude: lon, wfo: { abbreviation: "CLE" }, state: { abbreviation: "OH" }, status: { observed: ob, forecast: null } }); }
  return out; })();
const inside = (g, [x, y]) => { const r = g.coordinates[0]; let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };

let pass = 0, fails = 0; const rows = [];
const check = (name, ok, detail) => { ok ? pass++ : fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 600))); };
/* the WWA labels checkbox in Layers, clicked as a person would (heads-up#76 7462721640: not the page's internal helper) */
async function labelsControl(f, on) {
  if (await f.evaluate(() => document.getElementById("txLayersPop").hidden)) await f.locator("#txLayersBtn").click();
  const i = f.locator('#txLayersPop input[data-show="labels"]');
  if ((await i.isChecked()) !== on) { const l = f.locator('#txLayersPop label:has(> input[data-show="labels"])'); await l.scrollIntoViewIfNeeded(); await l.click(); }
  if ((await i.isChecked()) !== on) throw new Error("the WWA labels checkbox did not change");
  await f.locator("[data-layers-close]").first().click(); await f.waitForTimeout(500);
}
async function open(b, run) {
  const ctx = await b.newContext(run.dev === "phone" ? { ...devices["iPhone 13"], colorScheme: run.theme } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: run.theme }), p = await ctx.newPage(), errs = [];
  await p.clock.setFixedTime(new Date(AT));
  await p.addInitScript((t) => { try { localStorage.setItem("ops_theme", JSON.stringify(t)); } catch (e) { /* none */ } }, run.theme);
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 200)));
  const host = new URL(HOST).host, miss = new Set();
  await p.route(/.*/, (r) => { const url = r.request().url(), u = new URL(url);
    if (u.host === host || u.protocol === "data:" || /basemaps|openfreemap|cartocdn|fonts\.g/.test(u.host)) return r.continue();
    if (run.scene === "failed" && (u.host === "www.spc.noaa.gov" || /spc_mesoscale|SPC_wx_outlks|spc_/i.test(url))) return r.abort("failed");
    if (run.scene === "gauges" && /api\.water\.noaa\.gov$/.test(u.host) && /\/nwps\/v1\/gauges$/.test(u.pathname)) {
      const bb = ["xmin", "ymin", "xmax", "ymax"].map((k) => +u.searchParams.get("bbox." + k)), g = GAUGE_SET.filter((x) => !bb.every(isFinite) || (x.longitude >= bb[0] && x.longitude <= bb[2] && x.latitude >= bb[1] && x.latitude <= bb[3]));
      return r.fulfill({ status: 200, headers: { "content-type": "application/json", ...CORS }, body: JSON.stringify({ gauges: g }) }); }
    if (/\/alerts\/active/.test(u.pathname)) {
      const rec = REC_INDEX.responses[url], base = rec ? JSON.parse(fs.readFileSync(path.join(REC, "bodies", rec.k), "utf8")) : { type: "FeatureCollection", features: [] }, add = cle(run.scene, AT);
      const pt = u.searchParams.get("point"), feats = pt ? add.filter((f) => inside(f.geometry, pt.split(",").map(Number).reverse())) : add;
      return r.fulfill({ status: 200, headers: { "content-type": "application/geo+json", ...CORS }, body: JSON.stringify({ ...base, features: [...(pt ? [] : base.features), ...feats] }) }); }
    const rec = REC_INDEX.responses[url];
    if (rec) return r.fulfill({ status: rec.status, headers: { "content-type": rec.type || "application/octet-stream", ...CORS }, body: fs.readFileSync(path.join(REC, "bodies", rec.k)) });
    miss.add(u.host + u.pathname.slice(0, 60));
    if (FILL) return r.fetch().then(async (res) => { const body = await res.body(), k = crypto.createHash("sha1").update(url).digest("hex").slice(0, 16); fs.writeFileSync(path.join(REC, "bodies", k), body);
      REC_INDEX.responses[url] = { k, status: res.status(), type: res.headers()["content-type"] || "", bytes: body.length, at: new Date().toISOString(), filled: true }; fs.writeFileSync(path.join(REC, "index.json"), JSON.stringify(REC_INDEX, null, 1));
      return r.fulfill({ status: res.status(), headers: { "content-type": res.headers()["content-type"] || "", ...CORS }, body }); }).catch(() => r.abort("failed"));
    return r.fulfill({ status: 404, headers: CORS, body: "not in the recording" }); });
  const qs = `lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}&view=active`;
  let f = p, fe = null;
  if (run.layout === "overview") { await p.goto(`${HOST}/index${PAGE}?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 }); await p.locator("#threatsCard, #txFrame").first().scrollIntoViewIfNeeded().catch(() => {});
    fe = await p.waitForSelector("#txFrame[src]", { timeout: 30000 }); for (let i = 0; i < 80; i++) { f = await fe.contentFrame(); if (f && f.url().includes("threats")) break; await p.waitForTimeout(250); }
    await f.waitForFunction(() => window.__threats && window.__threats.S, null, { timeout: 60000 }).catch(() => {}); await f.evaluate(() => { const b = document.querySelector('.tx-tb[data-view="active"]'); if (b) b.click(); else window.__threats.S.view = "active"; }).catch(() => {}); }
  else await p.goto(`${HOST}/threats${PAGE}?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await f.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 90000 }).catch(() => {});
  await f.waitForFunction(() => { try { const s = window.__threats.map.getSource("active"), d = (s.serialize && s.serialize().data) || s._data; return d && d.features && d.features.length >= 40; } catch (e) { return false; } }, null, { timeout: 60000 }).catch(() => {});
  await f.waitForTimeout(4000);
  /* WWA labels start off (heads-up#76 7662492329: the "Alerts on this map" list names them); the label scenes turn them on as a person would */
  run.labelsAtStart = await f.evaluate(() => window.__threats.S.show.labels);
  if (run.scene === "labels-off") await labelsControl(f, false); else await labelsControl(f, true);
  await f.evaluate(([lon, lat]) => { const m = window.__threats.map; if (m.getSource("test-green")) return;
    const cv = document.createElement("canvas"); cv.width = cv.height = 256; const g = cv.getContext("2d"), G = ["#02FD02", "#01C501", "#008E00", "#02FD02"];
    for (let y = 0; y < 256; y += 8) for (let x = 0; x < 256; x += 8) { g.fillStyle = G[(Math.floor(x / 24) + Math.floor(y / 40) + ((x * 7 + y * 13) % 3)) % 4]; g.fillRect(x, y, 8, 8); }
    m.addSource("test-green", { type: "image", url: cv.toDataURL("image/png"), coordinates: [[lon - 2.2, lat + 1.3], [lon + 2.2, lat + 1.3], [lon + 2.2, lat - 1.3], [lon - 2.2, lat - 1.3]] });
    const first = m.getStyle().layers.find((l) => l.source === "active"); m.addLayer({ id: "test-green", type: "raster", source: "test-green", paint: { "raster-opacity": 0.75 } }, first && first.id); }, [V.lon, V.lat]);
  return { ctx, p, f, fe, errs, miss };
}
/* what is on screen: map labels (text, inside the visible map), dot layers, the toolbar, status and the panel */
const measure = (f, view) => f.evaluate(async ([view, SHORT]) => {
  const T = window.__threats, m = T.map; if (view) { m.jumpTo(view); await new Promise((r) => m.once("idle", r)); } await new Promise((r) => setTimeout(r, 700));
  const lyr = m.getStyle().layers.filter((l) => l.type === "symbol" && ["labels", "active"].includes(l.source)).map((l) => l.id), cv = m.getCanvas().getBoundingClientRect();
  const lab = m.queryRenderedFeatures({ layers: lyr }).map((x) => ({ t: x.properties.text, k: x.properties.kind, l: x.layer.id, f: x.properties.full === true || x.properties.full === "true", id: x.properties.id }));
  const vis = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  const txt = (el) => (el ? el.innerText.replace(/\s+/g, " ").trim() : "");
  const page = document.body.innerText, panel = document.getElementById("txPanelBody"), pt = txt(panel);
  const count = (s, re) => (s.match(re) || []).length;
  /* control rows above or on the map: the review bar, the toolbar, the panel's old state line and map-area row, the valid line */
  const bars = [...document.querySelectorAll(".tx-demo, .tx-toolbar, .tx-pstate, .tx-scope, .tx-time, .tx-valid")].filter(vis).filter((e) => !e.parentElement.closest(".tx-toolbar, .tx-top > .tx-time, .tx-whenpop") && !(e.classList.contains("tx-time") && e.closest(".tx-whenpop")))
    .map((e) => ({ cls: e.className, h: Math.round(e.getBoundingClientRect().height), top: Math.round(e.getBoundingClientRect().top), w: Math.round(e.getBoundingClientRect().width) }));
  const tbx = document.querySelector(".tx-toolbar"), fit = tbx ? [...tbx.children].filter(vis).map((e) => { const r = e.getBoundingClientRect(); return { cls: e.className, l: Math.round(r.left), r: Math.round(r.right) }; }) : [], vw = document.documentElement.clientWidth;
  const tb = document.querySelector(".tx-toolbar"), inBar = tb ? ["#txWhenBtn", "#txLayersBtn", ".tx-scope"].map((q) => !!tb.querySelector(q)) : [];
  const heads = [...(panel ? panel.querySelectorAll(".px-h, .px-sec-h, .px-where, summary") : [])].filter(vis).map((e) => txt(e).slice(0, 60));
  const pop = document.getElementById("txLayersPop"), toggles = pop ? [...pop.querySelectorAll("input[type=checkbox]")].map((i) => ({ k: i.dataset.layer || i.dataset.show || i.dataset.av || i.dataset.quick || [...i.attributes].map((a) => a.name).find((n) => n.startsWith("data-")) || i.id, on: i.checked })) : [];
  const btns = pop ? [...pop.querySelectorAll("button")].map((b) => b.textContent.replace(/\s+/g, " ").trim()) : []; // All on / All off sit under the closed "More layers and options"
  return { labels: lab, labelLayers: lyr, dots: m.getStyle().layers.filter((l) => /warn-dot/.test(l.id) && m.getLayoutProperty(l.id, "visibility") !== "none").map((l) => l.id),
    bars, inBar, fit, vw, livePreview: count(page, /LIVE PREVIEW/g), asOf: count(page, /\bas of\b|\bupdated\b/gi), panelText: pt.slice(0, 1500), venueInPanel: count(pt, new RegExp(SHORT, "g")), address: /Alfred Lerner/.test(pt) || /Alfred Lerner/.test(txt(document.getElementById("txPanel"))),
    heads, toggles, btns, status: txt(document.querySelector("#txStatusSum")), bad: Object.entries(T.data.state || {}).filter(([, v]) => v && ["stale", "unavailable"].includes(v.kind)).map(([k]) => k + ":" + ((T.data.sources[k] || {}).error || "")), cv: { w: Math.round(cv.width), h: Math.round(cv.height) } };
}, [view, SHORT]);
/* Defaults (heads-up#76 7462378511): radar and the NWS warnings, watches and advisories only, on a fresh load and after Reset
   to defaults; no optional overlay switches itself on, even with severe and flood warnings at the venue */
const OPTIONAL_SOURCES = ["outlook", "ero", "lsr", "gauge", "two", "tcone", "tline", "tpts", "hms", "aqmon", "fireo", "inc", "inc-pt", "wssi", "enr", "pirep", "apt", "cnty"];
const defaultsState = (f) => f.evaluate(() => { const T = window.__threats, S = T.S, m = T.map, st = m.getStyle();
  const n = (src) => { const s = m.getSource(src); if (!s) return null; const d = (s.serialize && s.serialize().data) || s._data; return d && d.features ? d.features.length : typeof d === "string" ? -1 : 0; };
  const vis = (id) => !!m.getLayer(id) && m.getLayoutProperty(id, "visibility") !== "none";
  return { layers: Object.keys(S.layers).filter((k) => S.layers[k]).sort(), radar: !!S.radar, auto: !!S.auto, autoAdded: Object.keys(S.autoAdded || {}), show: { ...S.show }, gauges: S.gauges, counties: !!S.counties,
    drawn: Object.fromEntries(["outlook", "ero", "lsr", "gauge", "two", "tcone", "tline", "tpts", "hms", "aqmon", "fireo", "inc", "inc-pt", "wssi", "enr", "pirep", "apt"].map((k) => [k, n(k)]).filter(([, v]) => v)),
    countyLines: vis("cnty-lines"), md: (((m.getSource("active").serialize && m.getSource("active").serialize().data) || m.getSource("active")._data).features || []).filter((x) => x.properties.kind === "md").length,
    radarShown: vis("radar"), wwa: (((m.getSource("active").serialize && m.getSource("active").serialize().data) || m.getSource("active")._data).features || []).filter((x) => ["warning", "watch", "advisory", "statement"].includes(x.properties.kind)).length }; });
function checkDefaults(tag, d, when) {
  const fam = ["coastal", "flood", "heat", "severe", "tropical", "wind", "winter"];
  check(`${tag}: ${when}: map layers are radar and the NWS WWAs only (${d.layers.join(",")}; radar ${d.radar}, drawn ${d.radarShown} (the replay has no radar image time); ${d.wwa} WWA areas)`, d.radar && d.wwa > 0 && JSON.stringify(d.layers) === JSON.stringify(fam), d);
  check(`${tag}: ${when}: optional overlays off (SPC ${d.show.spc}, WPC ${d.show.ero}, reports ${d.show.reports}, obs ${d.show.points}, NHC ${d.show.nhc}, gauges ${d.gauges}, county lines on: ${d.counties}); nothing else drawn (${JSON.stringify(d.drawn)}, MDs ${d.md})`,
    !d.show.spc && !d.show.ero && !d.show.reports && !d.show.points && !d.show.nhc && d.gauges === "off" && d.counties && !Object.keys(d.drawn).length && d.md === 0, d);
  check(`${tag}: ${when}: no automatic overlays with severe and flood warnings at the venue (auto ${d.auto}, added ${JSON.stringify(d.autoAdded)})`, !d.auto && !d.autoAdded.length && !d.layers.includes("fire") && !d.layers.includes("smoke"), d);
}
/* WWA labels by zoom (heads-up#76 7462330705, Brad on PR 133): none in a wide view, codes at regional zoom; at close zoom the full name where it fits,
   else the code or nothing; Off hides every label at every zoom and the areas stay clickable */
/* close tier, leader lines: each leader name's box (estimated as the map draws it) clears every other drawn label's anchor box and the
   venue pin; its line passes through no other label; its dot is inside its own alert's area */
const leaderOverlap = (f) => f.evaluate(() => { const T = window.__threats, m = T.map, est = (t, sz) => String(t).length * sz * 0.62 + 10;
  const box = (x, sz) => { const q = m.project(x.geometry.coordinates), w = est(x.properties.text, sz), h = sz * 1.5; return [q.x - w / 2, q.y - h / 2, q.x + w / 2, q.y + h / 2]; };
  const ov = (a, b) => !(a[2] <= b[0] || a[0] >= b[2] || a[3] <= b[1] || a[1] >= b[3]);
  const L = m.queryRenderedFeatures({ layers: ["leader-labels"] }), O = m.queryRenderedFeatures({ layers: ["warn-labels", "labels"] }), bad = [];
  const pin = document.querySelector(".tx-pin"), cv = m.getCanvas().getBoundingClientRect(), pr = pin && pin.offsetParent ? pin.getBoundingClientRect() : null, pb = pr && pr.width ? [pr.left - cv.left, pr.top - cv.top, pr.right - cv.left, pr.bottom - cv.top] : null;
  const src = m.getSource("leaders"), lines = ((src.serialize && src.serialize().data) || src._data || {}).features || [], act = ((m.getSource("active").serialize && m.getSource("active").serialize().data) || m.getSource("active")._data || {}).features || [];
  const inRing = (ring, [x, y]) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if ((ring[i][1] > y) !== (ring[j][1] > y) && x < ((ring[j][0] - ring[i][0]) * (y - ring[i][1])) / (ring[j][1] - ring[i][1]) + ring[i][0]) c = !c; return c; };
  const inGeom = (g, pt) => g.type === "Polygon" ? inRing(g.coordinates[0], pt) : g.type === "MultiPolygon" ? g.coordinates.some((p) => inRing(p[0], pt)) : false;
  for (const x of L) { const b = box(x, 12.5);
    for (const y of L) if (y !== x && y.properties.id !== x.properties.id && ov(b, box(y, 12.5))) bad.push(["leader names overlap", x.properties.text, y.properties.text]);
    for (const y of O) if (ov(b, box(y, y.properties.size || 12))) bad.push(["leader name over a label", x.properties.text, y.properties.text]);
    if (pb && ov(b, pb)) bad.push(["leader name over the venue pin", x.properties.text]);
    const ln = lines.find((g) => g.geometry.type === "LineString" && g.properties.id === x.properties.id), dot = lines.find((g) => g.geometry.type === "Point" && g.properties.id === x.properties.id);
    if (!ln || !dot) { bad.push(["leader name without its line", x.properties.text]); continue; }
    const a = act.find((g) => g.properties.id === x.properties.id); if (a && a.geometry && !inGeom(a.geometry, dot.geometry.coordinates)) bad.push(["leader dot outside its area", x.properties.text]);
    const [p0, p1] = ln.geometry.coordinates.map((c) => m.project(c));
    for (const y of [...L, ...O]) { if (y.properties.id === x.properties.id) continue; const yb = box(y, y === x ? 12.5 : y.properties.size || 12.5);
      for (let k = 1; k < 12; k++) { const px = p0.x + ((p1.x - p0.x) * k) / 12, py = p0.y + ((p1.y - p0.y) * k) / 12; if (px > yb[0] && px < yb[2] && py > yb[1] && py < yb[3]) { bad.push(["leader crosses a label", x.properties.text, y.properties.text]); break; } } } }
  return { leaders: L.length, bad }; });
/* the default "fit" labels (heads-up#76 7489406328): every WWA label drawn sits wholly inside its own alert's area (centre and four
   corners of its box as the map sizes it), no two overlap, none is over the venue pin, one per alert, at most FIT_CODES codes */
const fitCheck = (f) => f.evaluate(() => { const T = window.__threats, m = T.map, est = (t, sz) => String(t).length * sz * 0.62 + 10, bad = [];
  const box = (x) => { const q = m.project(x.geometry.coordinates), sz = x.properties.size || 12, w = est(x.properties.text, sz), h = sz * 1.5; return [q.x - w / 2, q.y - h / 2, q.x + w / 2, q.y + h / 2]; };
  const ov = (a, b) => !(a[2] <= b[0] || a[0] >= b[2] || a[3] <= b[1] || a[1] >= b[3]);
  const act = ((m.getSource("active").serialize && m.getSource("active").serialize().data) || m.getSource("active")._data || {}).features || [];
  const pin = document.querySelector(".tx-pin"), cv = m.getCanvas().getBoundingClientRect(), pr = pin && pin.offsetParent ? pin.getBoundingClientRect() : null, pb = pr && pr.width ? [pr.left - cv.left, pr.top - cv.top, pr.right - cv.left, pr.bottom - cv.top] : null;
  const L = m.queryRenderedFeatures({ layers: ["warn-labels", "labels"] }).filter((x) => ["warning", "watch", "advisory", "statement"].includes(x.properties.kind));
  const inRing = (ring, [x, y]) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if ((ring[i][1] > y) !== (ring[j][1] > y) && x < ((ring[j][0] - ring[i][0]) * (y - ring[i][1])) / (ring[j][1] - ring[i][1]) + ring[i][0]) c = !c; return c; };
  const inPoly = (p, pt) => inRing(p[0], pt) && !p.slice(1).some((h) => inRing(h, pt)), inGeom = (g, pt) => g.type === "Polygon" ? inPoly(g.coordinates, pt) : g.type === "MultiPolygon" ? g.coordinates.some((p) => inPoly(p, pt)) : false;
  const seen = new Map(); for (const x of L) seen.set(x.properties.id + "|" + x.properties.text, x); const U = [...seen.values()];
  const ids = U.map((x) => x.properties.id), sel = T.S.sel;
  if (new Set(ids).size !== ids.length) bad.push(["two labels for one alert", ids]);
  for (const x of U) { const b = box(x), a = act.find((g) => g.properties.id === x.properties.id);
    if (x.properties.id !== sel && a && a.geometry && ![[(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], [b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]].every(([px, py]) => inGeom(a.geometry, m.unproject([px, py]).toArray()))) bad.push(["label not wholly inside its area", x.properties.text]);
    if (pb && ov(b, pb)) bad.push(["label over the venue pin", x.properties.text]);
    for (const y of U) if (y !== x && ov(b, box(y)) && x.properties.text < y.properties.text) bad.push(["labels overlap", x.properties.text, y.properties.text]);
    if (x.properties.id !== sel && !(x.properties.tor === true || x.properties.tor === "true")) for (const o of act) { if (o.properties.id === x.properties.id || !["warning", "advisory", "statement"].includes(o.properties.kind) || !o.geometry) continue;
      const n = [[(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], [b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]].filter(([px, py]) => inGeom(o.geometry, m.unproject([px, py]).toArray())).length;
      if (n > 0 && n < 5) { bad.push(["label straddles another alert's edge", x.properties.text, o.properties.id]); break; } } }
  const full = U.filter((x) => x.properties.full === true || x.properties.full === "true"), codes = U.length - full.length;
  return { n: U.length, full: full.length, codes, cap: T.FIT_CODES ? T.FIT_CODES[matchMedia("(max-width: 760px)").matches ? "phone" : "desktop"] : 99, texts: U.map((x) => x.properties.text), bad }; });
/* dense archived scenes (heads-up#76 7489406328): the real Dec 6 alerts over north Alabama and Tennessee and the Kentucky Flood
   Advisories, walked from the National view in to county scale on the default labels; the wide view again after All on and Reset
   to defaults; a real tap on a crowded polygon and the selected alert's name */
async function denseScene(r, run, tag, shot) {
  const { f } = r, ph = run.dev === "phone";
  const goNational = async () => { await f.evaluate(() => { const b = document.querySelector('[data-scope="national"]'); if (b) b.click(); }); await f.waitForTimeout(2500);
    return f.evaluate(async () => { const T = window.__threats, m = T.map; await new Promise((res) => (m.loaded() && !m.isMoving() ? res() : m.once("idle", res))); await new Promise((res) => setTimeout(res, 700));
      const al = m.queryRenderedFeatures({ layers: ["warn-labels", "labels", "edge-labels", "leader-labels"].filter((id) => m.getLayer(id)) }).filter((x) => ["warning", "watch", "advisory", "statement"].includes(x.properties.kind));
      return { tier: T.labelTier(), z: +m.getZoom().toFixed(2), n: al.length, t: al.slice(0, 6).map((x) => x.properties.text) }; }); };
  let nat = await goNational(); await shot("national");
  check(`${tag}: National button: wide view (${nat.tier}, zoom ${nat.z}), no automatic WWA labels (${nat.n})`, nat.tier === "wide" && nat.n === 0, nat);
  await f.evaluate(() => { const b = document.getElementById("txLayersBtn"); if (b) b.click(); }); await f.waitForTimeout(500);
  await f.evaluate(() => { const b = document.querySelector("[data-layers-all]"); if (b) b.click(); }); await f.waitForTimeout(800);
  await f.evaluate(() => { const b = document.querySelector("[data-layers-defaults]"); if (b) b.click(); }); await f.waitForTimeout(2500);
  await f.evaluate(() => { const p = document.getElementById("txLayersPop"); if (p && !p.hidden) { const c = document.querySelector("[data-layers-close]"); if (c) c.click(); } });
  nat = await goNational(); await shot("national-after-reset");
  check(`${tag}: after All on and Reset to defaults, the National view still has no WWA labels (${nat.tier}, ${nat.n})`, nat.tier === "wide" && nat.n === 0 && !(await f.evaluate(() => window.__threats.S.show.labels)), nat);
  await labelsControl(f, true); // Reset puts WWA labels back off; the walk below is about where they go
  const walks = [["al", [-86.9, 34.55], ph ? [3.4, 4.6, 5.6, 6.3, 7.2, 8.1, 9.0, 10] : [4.2, 5.2, 6.2, 7.0, 7.8, 8.6, 9.4, 10.4]], ["ky", [-86.2, 36.55], ph ? [5.6, 6.3, 7.4, 8.4] : [6.2, 7.0, 8.0, 9.0]]];
  const seen = new Set(); let full = 0, codes = 0;
  for (const [name, c, zs] of walks) for (const z of zs) { const tier = await f.evaluate(async ([c, z]) => { const m = window.__threats.map; m.jumpTo({ center: c, zoom: z }); await new Promise((res) => m.once("idle", res)); await new Promise((res) => setTimeout(res, 600)); return window.__threats.labelTier(); }, [c, z]);
    seen.add(tier); const fc = await fitCheck(f); full += fc.full; codes += fc.codes; await shot(`${name}-z${String(z).replace(".", "_")}`);
    check(`${tag}: ${name} zoom ${z} (${tier}): ${tier === "wide" ? "no WWA labels" : `${fc.n} labels (${fc.full} full, ${fc.codes} codes, cap ${fc.cap}), each wholly inside its area, no overlaps, clear of the pin`} (${fc.texts.slice(0, 10).join(", ")})`,
      tier === "wide" ? fc.n === 0 : !fc.bad.length && fc.codes <= fc.cap, fc); }
  const ms = await f.evaluate(async ([c, z]) => { const T = window.__threats, m = T.map; m.jumpTo({ center: c, zoom: z }); await new Promise((res) => m.once("idle", res)); const t = []; for (let i = 0; i < 5; i++) { const t0 = performance.now(); T.drawAll(); t.push(performance.now() - t0); } return t.sort((a, b) => a - b)[2]; }, [[-86.9, 34.55], ph ? 7.2 : 7.8]);
  check(`${tag}: a full redraw with label placement in the crowded view takes ${ms.toFixed(0)} ms (median of 5; under 400 ms)`, ms < 400, ms);
  check(`${tag}: the dense walk crossed wide, regional and close (${[...seen].join(", ")}); ${full} full names and ${codes} codes drawn in all`, ["wide", "region", "close"].every((t) => seen.has(t)) && full > 0, [...seen]);
  /* a real tap inside a crowded polygon: an interior point of the largest Flash Flood Warning in view, away from labels and the pin */
  const target = await f.evaluate(async ([c, z]) => { const T = window.__threats, m = T.map; m.jumpTo({ center: c, zoom: z }); await new Promise((res) => m.once("idle", res)); await new Promise((res) => setTimeout(res, 600));
    const cv = m.getCanvas(), w = cv.clientWidth, h = cv.clientHeight, src = m.getSource("active"), fs = ((src.serialize && src.serialize().data) || src._data).features;
    const want = new Set(T.data.products.filter((p) => p.event === "Flash Flood Warning").map((p) => p.id)), ffw = fs.filter((x) => want.has(x.properties.id) && x.geometry);
    for (const x of ffw) { for (let i = 1; i < 12; i++) for (let j = 1; j < 12; j++) { const px = (w * i) / 12, py = (h * j) / 12;
        const hits = m.queryRenderedFeatures([px, py]).filter((q) => q.source === "active" && q.layer.id === "warn-fill").map((q) => q.properties.id);
        if (hits.length === 1 && hits[0] === x.properties.id) { const r = cv.getBoundingClientRect(); return { id: x.properties.id, x: r.left + px, y: r.top + py }; } } }
    const at = m.queryRenderedFeatures([w / 2, h / 2]).filter((q) => q.source === "active"); return { none: true, n: fs.length, ffw: ffw.length, keys: Object.keys((fs[0] || {}).properties || {}), events: [...new Set(fs.map((x) => x.properties.event))].slice(0, 12), center: at.map((q) => [q.layer.id, q.properties.id, q.properties.event]) }; }, [[-86.9, 34.55], ph ? 7.2 : 7.8]);
  check(`${tag}: found a Flash Flood Warning to tap in the crowded view`, target && !target.none, target);
  if (target && !target.none) { const off = r.fe ? await r.fe.boundingBox() : { x: 0, y: 0 };
    if (ph) await r.p.touchscreen.tap(off.x + target.x, off.y + target.y); else await r.p.mouse.click(off.x + target.x, off.y + target.y);
    await f.waitForTimeout(1200); await shot("tap");
    /* a tap on overlapping areas (the warning inside a Flood Watch) lists what is at that spot; picking the warning there selects it */
    const listed = await f.evaluate((id) => { const T = window.__threats; if (T.S.sel === id) return "selected"; const b = [...document.querySelectorAll(".tx-item[data-id]")].find((x) => x.dataset.id === id); if (!b) return "not listed"; b.click(); return "picked from the list"; }, target.id);
    await f.waitForTimeout(1800); await shot("selected");
    check(`${tag}: the tap lists or selects the tapped Flash Flood Warning (${listed})`, listed !== "not listed", listed);
    const st = await f.evaluate(() => { const T = window.__threats, p = T.data.products.find((x) => x.id === T.S.sel); return { sel: T.S.sel, point: !!T.S.point, panel: (document.getElementById("txPanelBody") || {}).innerText || "", headline: p ? (p.headline || p.title || p.event) : null }; });
    check(`${tag}: tapping the crowded polygon selects that Flash Flood Warning and the panel gives its full headline (${String(st.headline).slice(0, 90)})`, st.sel === target.id && !!st.headline && st.panel.includes(String(st.headline).slice(0, 40)), { sel: st.sel, want: target.id, panel: st.panel.slice(0, 200) });
    const sl = await f.evaluate((id) => window.__threats.map.queryRenderedFeatures({ layers: ["warn-labels", "labels"] }).filter((x) => x.properties.id === id).map((x) => ({ t: x.properties.text, full: x.properties.full })), target.id);
    check(`${tag}: the selected alert is labelled with its full name on the map (${sl.map((x) => x.t).join(", ")})`, sl.length === 1 && /Flash Flood Warning/.test(sl[0].t), sl);
    const fc = await fitCheck(f); check(`${tag}: with the selection, the other labels still fit inside their areas without overlaps (${fc.texts.slice(0, 8).join(", ")})`, !fc.bad.length, fc); }
}
async function zoomScene(r, run, tag, shot) {
  const { f } = r, Z = run.dev === "phone" ? [3.2, 6, 8, 9.6, 10.8, 7.5, 4] : [4, 6.5, 8.4, 10, 11.2, 7.5, 4.2];
  const at = async (z) => measure(f, { center: [V.lon + 0.02, V.lat + 0.01], zoom: z });
  const ALERTK = ["warning", "watch", "advisory", "statement"], isAlert = (l) => ALERTK.includes(l.k);
  let sawFull = false, sawLeader = false;
  const seen = new Set();
  for (const z of Z) { const m = await at(z); const al = m.labels.filter(isAlert), full = al.filter((l) => l.f || /\b(Warning|Watch|Advisory|Statement)\b/.test(l.t));
    const tier = await f.evaluate(() => window.__threats.labelTier()); seen.add(tier);
    if (z >= 8 || z === Z[0] || z === Z[1]) await shot("z" + String(z).replace(".", "_")); // all three tiers: wide, regional, close
    check(`${tag}: zoom ${z} (${tier}): no dots; ${al.length} WWA labels (${al.map((l) => l.t).slice(0, 8).join(", ")})`, !m.dots.length, m.dots);
    if (tier === "wide") check(`${tag}: zoom ${z}: wide view: no WWA labels at all (${al.length})`, al.length === 0, al);
    else { const fc = await fitCheck(f); if (fc.full) sawFull = true;
      check(`${tag}: zoom ${z} (${tier}): ${fc.n} labels (${fc.full} full names, ${fc.codes} codes, cap ${fc.cap}), each wholly inside its own area, none overlapping another or the venue pin (${fc.texts.slice(0, 8).join(", ")})`, !fc.bad.length && fc.codes <= fc.cap, fc);
      if (tier === "region") check(`${tag}: zoom ${z}: regional: one label per alert`, new Set(al.filter((l) => l.l !== "edge-labels").map((l) => l.id)).size === al.filter((l) => l.l !== "edge-labels").length, al); }
    if (tier === "close") {

      check(`${tag}: zoom ${z}: close-zoom labels are full names or codes, never both for one alert`, new Set(al.map((l) => l.id)).size === al.length, al);
      const edge = await f.evaluate(() => { const m = window.__threats.map, c = m.getCanvas(), w = c.clientWidth, out = [];
        for (const x of m.queryRenderedFeatures({ layers: ["warn-labels", "labels", "leader-labels"] })) { if (!(x.properties.full === true || x.properties.full === "true")) continue; const q = m.project(x.geometry.coordinates), half = String(x.properties.text).length * x.properties.size * 0.31;
          if (q.x - half < 0 || q.x + half > w) out.push(x.properties.text); } return out; });
      check(`${tag}: zoom ${z}: no full name runs off the map edge`, !edge.length, edge); } }
  check(`${tag}: below the wide view at least one alert is labelled with its full name where it fits`, sawFull, null);
  check(`${tag}: the zoom walk saw all three label tiers (${[...seen].join(", ")})`, ["wide", "region", "close"].every((t) => seen.has(t)), [...seen]);
  /* the label test page's variants (heads-up#76 7470972552): callouts — full names on leader lines, capped, never a code, never
     over another label or the pin, no crossed leaders, each dot in its own area; none — polygons only */
  const variant = async (v, z) => { await f.evaluate((v) => { window.__threats.S.labelv = v; window.__threats.drawAll(); }, v); const m = await at(z); const al = m.labels.filter(isAlert); return { al, tier: await f.evaluate(() => window.__threats.labelTier()), ov: await leaderOverlap(f) }; };
  { const r = await variant("codes", Z[1]); await shot("codes-z" + String(Z[1]).replace(".", "_"));
    check(`${tag}: comparison variant "codes", zoom ${Z[1]} (${r.tier}): regional labels are short codes only (${r.al.map((l) => l.t).slice(0, 8).join(", ")})`, r.tier !== "region" || r.al.every((l) => l.l === "edge-labels" || ALERT_RE.test(String(l.t)) || /^[A-Z]{2,3}( \d+)?\*?( \(last known\))?$/.test(l.t)), r.al); }
  for (const z of [Z[1], Z[2], Z[3]]) { const r = await variant("callouts", z); await shot("callouts-z" + String(z).replace(".", "_"));
    if (r.ov.leaders) sawLeader = true;
    check(`${tag}: callouts, zoom ${z} (${r.tier}): ${r.ov.leaders} names on leader lines (cap ${r.tier === "close" ? 8 : 6}), no codes; none overlaps another label or the venue pin, no leader crosses a label, every dot inside its own area (${r.al.map((l) => l.t).slice(0, 8).join(", ")})`,
      r.ov.leaders <= (r.tier === "close" ? 8 : 6) && r.al.filter((l) => l.l !== "edge-labels").every((l) => !/^[A-Z]{2,3}( \d+)?\*?( \(last known\))?$/.test(l.t)) && !r.ov.bad.length, { bad: r.ov.bad, al: r.al.slice(0, 8) }); }
  check(`${tag}: callouts: at least one name sits beside its area on a leader line`, sawLeader, null);
  for (const z of [Z[1], Z[3]]) { const r = await variant("none", z); await shot("none-z" + String(z).replace(".", "_"));
    check(`${tag}: polygon-only baseline, zoom ${z} (${r.tier}): no WWA labels (${r.al.length})`, r.al.length === 0, r.al); }
  await f.evaluate(() => { window.__threats.S.labelv = null; window.__threats.drawAll(); });
  /* crowded: the four overlapping TEST alerts at the venue at close zoom: each alert at most one label, no two labels overlap */
  const crowd = await f.evaluate(async ([lon, lat, z]) => { const m = window.__threats.map; m.jumpTo({ center: [lon, lat], zoom: z }); await new Promise((r) => m.once("idle", r)); await new Promise((r) => setTimeout(r, 600));
    const lyr = m.getStyle().layers.filter((l) => l.type === "symbol" && ["labels", "active"].includes(l.source)).map((l) => l.id);
    const fs = m.queryRenderedFeatures({ layers: lyr }).filter((x) => /urn:test:cle/.test(String(x.properties.id)) || /KCLE/.test(String(x.properties.id)));
    return fs.map((x) => ({ id: x.properties.id, t: x.properties.text, full: x.properties.full })); }, [V.lon + 0.02, V.lat + 0.01, run.dev === "phone" ? 9.6 : 10]);
  check(`${tag}: crowded overlap at close zoom: one label per alert at most (${crowd.map((x) => x.t).join(", ")})`, new Set(crowd.map((x) => x.id)).size === crowd.length, crowd);
  /* the selected alert's label is its full name where it fits, even at regional zoom */
  const sel = await f.evaluate(async ([lon, lat, z]) => { const T = window.__threats, m = T.map; m.jumpTo({ center: [lon, lat], zoom: z }); await new Promise((r) => m.once("idle", r));
    const tor = T.data.products.find((p) => p.event === "Tornado Warning" && /KCLE|cle/i.test(p.id + (p.vtec || ""))); if (!tor) return null; T.S.sel = tor.id; T.drawAll(); await new Promise((r) => setTimeout(r, 900));
    const l = m.queryRenderedFeatures({ layers: ["warn-labels", "leader-labels"] }).find((x) => x.properties.id === tor.id); const panel = document.getElementById("txPanelBody").innerText; T.S.sel = null; T.drawAll(); return { label: l && l.properties.text, panel: /Tornado Warning/.test(panel) }; }, [V.lon + 0.05, V.lat + 0.02, run.dev === "phone" ? 8.6 : 8.8]);
  await shot("selected");
  check(`${tag}: a selected alert shows its full name (map label "${sel && sel.label}", details name it)`, sel && sel.panel && (sel.label === "Tornado Warning" || sel.label === "TOR"), sel);
  /* labels off at close zoom: nothing, and the polygon still answers a tap */
  await labelsControl(f, false); const off = await at(run.dev === "phone" ? 10.8 : 11.2); await shot("off-close");
  check(`${tag}: labels off at close zoom: no labels at all (${off.labels.length})`, off.labels.length === 0, off.labels);
  const off2 = await at(4); check(`${tag}: labels off at national zoom: no labels (${off2.labels.length})`, off2.labels.length === 0, off2.labels);
  await labelsControl(f, true);
}
/* River gauges: Off (default) / At flood stage / All gauges, chosen in Layers; the map shows only what the choice allows */
const gaugesShown = (f) => f.evaluate(async () => { const m = window.__threats.map; await new Promise((r) => setTimeout(r, 300)); if (!m.getLayer("gauge")) return [];
  return [...new Map(m.queryRenderedFeatures({ layers: ["gauge"] }).map((x) => [x.properties.id, x.properties.rank])).entries()]; });
async function gaugeScene(r, run, tag, shot) {
  const { f } = r, total = GAUGE_SET.filter((g) => g.status.observed.floodCategory).length;
  await f.evaluate(([lon, lat, z]) => { const m = window.__threats.map; m.jumpTo({ center: [lon, lat], zoom: z }); return new Promise((res) => m.once("idle", res)); }, [V.lon, V.lat, run.dev === "phone" ? 7.4 : 8.2]);
  await f.waitForTimeout(1500);
  const pick = async (v) => { await f.evaluate((v) => { const pop = document.getElementById("txLayersPop"); if (pop.hidden) document.getElementById("txLayersBtn").click(); const i = pop.querySelector(`input[data-gauges][value="${v}"]`), d = i.closest("details"); if (d && !d.open) d.querySelector("summary").click(); i.scrollIntoView({ block: "center" }); }, v);
    await f.locator(`#txLayersPop label:has(> input[data-gauges][value="${v}"])`).click(); await f.waitForTimeout(200); await shot("layers-" + v);
    await f.evaluate(() => { const b = document.querySelector("[data-layers-close]"); if (b) b.click(); }); await f.waitForTimeout(2500); };
  const def = await gaugesShown(f); await shot("default");
  const sel = await f.evaluate(() => (document.querySelector("#txLayersPop input[data-gauges]:checked") || {}).value);
  check(`${tag}: river gauges off by default (radio ${sel}, ${def.length} on the map)`, sel === "off" && def.length === 0, { sel, def });
  await pick("flood"); const fl = await gaugesShown(f); await shot("flood");
  await pick("all"); const al = await gaugesShown(f); await shot("all");
  const inView = al.filter(([, rk]) => rk >= 2).length; // of the 4 at flood stage, those inside this screen's view
  check(`${tag}: At flood stage shows only the gauges at minor or above (${fl.length} of ${inView} in view)`, fl.length >= 3 && fl.length === inView && fl.every(([, rk]) => rk >= 2), fl);
  check(`${tag}: All gauges adds normal and uncategorized gauges (${al.length} of ${total})`, al.length > fl.length && al.some(([, rk]) => rk < 0) && al.some(([, rk]) => rk === 0), al.length);
  await pick("off"); const of = await gaugesShown(f);
  check(`${tag}: a manual Off clears them (${of.length})`, of.length === 0, of);
  check(`${tag}: no page errors`, !r.errs.length, r.errs);
}
const ALERT_RE = /^(TOR|SVR|FFW|FLW|FFA|FA|[A-Z]{2,3})( \(.+\))?$/;
(async () => {
  const b = await chromium.launch(), runs = [];
  const add = (r) => { if (!ONLY.length || ONLY.includes(r.scene)) runs.push(r); };
  for (const theme of ["dark", "light"]) add({ scene: "venue", layout: "standalone", dev: "desktop", theme });
  add({ scene: "venue", layout: "standalone", dev: "phone", theme: "dark" }); add({ scene: "venue", layout: "standalone", dev: "phone", theme: "light" });
  add({ scene: "venue", layout: "overview", dev: "desktop", theme: "dark" }); add({ scene: "venue", layout: "overview", dev: "desktop", theme: "light" });
  if (!BEFORE) add({ scene: "venue", layout: "overview", dev: "phone", theme: "dark" });
  add({ scene: "nearby", layout: "standalone", dev: "desktop", theme: "dark" }); add({ scene: "nearby", layout: "standalone", dev: "phone", theme: "light" });
  if (!BEFORE) { add({ scene: "labels-off", layout: "standalone", dev: "desktop", theme: "dark" }); add({ scene: "labels-off", layout: "standalone", dev: "phone", theme: "dark" });
    add({ scene: "labels-off", layout: "overview", dev: "desktop", theme: "light" }); add({ scene: "labels-off", layout: "overview", dev: "phone", theme: "light" }); }
  if (!BEFORE) { add({ scene: "gauges", layout: "standalone", dev: "desktop", theme: "dark" }); add({ scene: "gauges", layout: "standalone", dev: "phone", theme: "light" }); }
  if (!BEFORE) for (const layout of ["standalone", "overview"]) for (const dev of ["desktop", "phone"]) add({ scene: "zoom", layout, dev, theme: dev === "phone" ? "light" : "dark" });
  if (!BEFORE) for (const layout of ["standalone", "overview"]) for (const dev of ["desktop", "phone"]) add({ scene: "dense", layout, dev, theme: dev === "phone" ? "dark" : "light" });
  add({ scene: "failed", layout: "standalone", dev: "desktop", theme: "dark" }); add({ scene: "failed", layout: "standalone", dev: "phone", theme: "dark" });
  for (const run of runs) {
    const tag = `${run.scene} ${run.layout} ${run.dev} ${run.theme}`, r = await open(b, run), shot = (n) => (r.fe || r.p).screenshot({ path: path.join(OUT, `${run.scene}-${run.layout}-${run.dev}-${run.theme}-${n}${BEFORE ? "-before" : ""}.png`) });
    if (run.scene === "gauges") { await gaugeScene(r, run, tag, shot); await r.ctx.close(); continue; }
    if (run.scene === "dense") { await denseScene(r, run, tag, shot); check(`${tag}: no page errors`, !r.errs.length, r.errs); await r.ctx.close(); continue; }
    if (run.scene === "zoom") { await zoomScene(r, run, tag, shot); check(`${tag}: no page errors`, !r.errs.length, r.errs); await r.ctx.close(); continue; }
    if (run.scene === "venue" && !BEFORE) { await r.f.waitForTimeout(3000); checkDefaults(tag, await defaultsState(r.f), "fresh load");
      await r.f.evaluate(() => { const b = document.querySelector("[data-layers-all]"); b.click(); }); await r.f.waitForTimeout(800);
      await r.f.evaluate(() => { const b = document.querySelector("[data-layers-defaults]"); b.click(); }); await r.f.waitForTimeout(2500);
      checkDefaults(tag, await defaultsState(r.f), "after All on, then Reset to defaults"); await r.f.evaluate(() => { const p = document.getElementById("txLayersPop"); if (p && !p.hidden) document.querySelector("[data-layers-close]").click(); });
      check(`${tag}: Reset to defaults leaves WWA labels off`, !(await r.f.evaluate(() => window.__threats.S.show.labels)), null); await labelsControl(r.f, true); }
    const nat = await measure(r.f, { center: [-90, 37.5], zoom: run.dev === "phone" ? 3.2 : 4.1 }); await shot("national");
    const reg = await measure(r.f, { center: [V.lon, V.lat], zoom: run.dev === "phone" ? 7.6 : 8.4 }); await shot("venue");
    if (run.dev === "desktop" && run.layout === "standalone" && run.scene === "venue") { await r.f.evaluate(() => { const b = document.getElementById("txLayersBtn"); if (b) b.click(); }); await r.f.waitForTimeout(500); await shot("layers"); }
    if (run.dev === "phone" && run.scene === "venue") { await r.f.evaluate(() => { const b = document.getElementById("txSheetBtn"); if (b && b.getAttribute("aria-expanded") !== "true") b.click(); }); await r.f.waitForTimeout(700); await shot("sheet"); }
    const lp = await measure(r.f, null);
    rows.push({ run: tag, national: { labels: nat.labels.length, sample: [...new Set(nat.labels.map((l) => l.t))].slice(0, 25), maxLen: Math.max(0, ...nat.labels.map((l) => String(l.t).length)), dots: nat.dots }, venue: { labels: reg.labels.map((l) => l.t) },
      bars: lp.bars, inBar: lp.inBar, livePreview: lp.livePreview, asOf: lp.asOf, venueInPanel: lp.venueInPanel, address: lp.address, heads: lp.heads, toggles: lp.toggles, btns: lp.btns, status: lp.status, bad: lp.bad, panel: lp.panelText, missing: [...r.miss].slice(0, 20) });
    if (!BEFORE) {
      check(`${tag}: no warning dots`, !nat.dots.length, nat.dots);
      if (run.scene !== "labels-off") { check(`${tag}: national (wide) view: no WWA labels, MD numbers and outlook names only (${nat.labels.length})`, nat.labels.every((l) => !["warning", "watch", "advisory", "statement"].includes(l.k)), nat.labels.slice(0, 12));
        /* the Tornado Warning at the venue is labelled where a label fits clear of the venue pin; on a phone at this zoom its area is
           mostly under the pin and its name, so the label drops (heads-up#76 7489406328) and the venue panel names it instead */
        const torLab = reg.labels.some((l) => /^(TOR|Tornado Warning)/.test(l.t)), torPanel = /Tornado Warning in effect/.test(reg.panelText);
        check(`${tag}: venue labels present (${reg.labels.map((l) => l.t).join(", ")}); the Tornado Warning at the venue is ${torLab ? "labelled on the map" : "named in the venue panel"}`, reg.labels.length > 0 && (run.scene !== "venue" || torLab || (run.dev === "phone" && torPanel)), { labels: reg.labels, panel: reg.panelText.slice(0, 200) }); }
      else { check(`${tag}: labels off: no alert labels on the map`, !nat.labels.length && !reg.labels.length, [nat.labels.length, reg.labels.length]);
        /* the polygons stay drawn and clickable: a tap inside the TEST Tornado Warning, away from the venue pin, lists it "At this spot" */
        const at = [V.lon + 0.13, V.lat + 0.06], xy = await r.f.evaluate((at) => { const m = window.__threats.map, q = m.project(at), c = m.getCanvas().getBoundingClientRect();
          const fill = m.getStyle().layers.filter((l) => l.type === "fill" && l.source === "active").map((l) => l.id);
          return { x: c.left + q.x, y: c.top + q.y, drawn: m.queryRenderedFeatures(q, { layers: fill }).map((x) => x.properties.event || x.properties.id) }; }, at);
        const off = r.fe ? await r.fe.boundingBox() : { x: 0, y: 0 };
        if (run.dev === "phone") await r.p.touchscreen.tap(off.x + xy.x, off.y + xy.y); else await r.p.mouse.click(off.x + xy.x, off.y + xy.y);
        await r.f.waitForTimeout(900); await shot("click");
        const after = await r.f.evaluate(() => { const T = window.__threats; return { point: !!T.S.point, panel: (document.getElementById("txPanelBody") || {}).innerText || "" }; });
        check(`${tag}: labels off: the warning polygon is drawn under the tap (${xy.drawn.slice(0, 4).join(", ")})`, xy.drawn.some((t) => /Tornado|urn:test:cle:0|\.TO\.W\./.test(String(t))), xy.drawn);
        check(`${tag}: labels off: tapping the polygon lists the Tornado Warning at that spot`, after.point && /Tornado Warning/.test(after.panel), after.panel.slice(0, 300)); }
      if (run.scene === "venue") { const ov = await r.f.evaluate(() => { const m = window.__threats.map; return m.getStyle().layers.filter((l) => l.type === "symbol" && ["labels", "active"].includes(l.source)).map((l) => [l.id, m.getLayoutProperty(l.id, "text-allow-overlap") === true, m.getLayoutProperty(l.id, "text-ignore-placement") === true]); });
        /* leader-labels draw with allow-overlap because their spots are reserved by our own placement; that placement is checked here instead */
        const lo = await leaderOverlap(r.f), coll = ov.filter((x) => x[0] !== "leader-labels");
        check(`${tag}: overlapping labels are hidden, not stacked (${coll.map((x) => x[0]).join(", ")}: no allow-overlap; leader-labels: own placement, ${lo.bad.length} overlaps)`, coll.length > 0 && coll.every((x) => !x[1] && !x[2]) && !lo.bad.length, { ov, bad: lo.bad }); }
      check(`${tag}: one toolbar row with time, layers and map area (${lp.bars.map((x) => x.cls + ":" + x.h + "px").join(", ")})`, lp.bars.length === 1 && /tx-toolbar/.test(lp.bars[0].cls) && lp.bars[0].h <= 40 && lp.inBar.every(Boolean), { bars: lp.bars, inBar: lp.inBar });
      check(`${tag}: every toolbar control fits inside the frame (width ${lp.vw}: ${lp.fit.map((x) => x.l + "–" + x.r).join(", ")})`, lp.fit.length >= 3 && lp.fit.every((x) => x.l >= 0 && x.r <= lp.vw), lp.fit);
      check(`${tag}: LIVE PREVIEW at most once (${lp.livePreview})`, lp.livePreview <= 1, lp.livePreview);
      check(`${tag}: freshness said once (${lp.asOf})`, lp.asOf <= 1, lp.asOf);
      check(`${tag}: venue named once in the sidebar (${lp.venueInPanel}), no street address`, lp.venueInPanel === 1 && !lp.address, { n: lp.venueInPanel, a: lp.address });
      const keys = lp.toggles.map((x) => x.k), on = Object.fromEntries(lp.toggles.map((x) => [x.k, x.on]));
      for (const k of ["data-radar", "severe", "flood", "winter", "labels", "spc", "ero", "reports", "points", "nhc", "data-counties", "data-pin"]) check(`${tag}: Layers has a ${k} toggle`, keys.includes(k), keys);
      check(`${tag}: optional overlays and WWA labels off by default in Layers (SPC, WPC, reports, observations, NHC); county lines on`, on.reports === false && on.points === false && on.spc === false && on.ero === false && on.nhc === false && on["data-counties"] === true && on.labels === (run.scene !== "labels-off") && run.labelsAtStart === false && on["data-radar"] === true, { ...on, labelsAtStart: run.labelsAtStart });
      check(`${tag}: All on / All off / Reset to defaults`, ["All on", "All off", "Reset to defaults"].every((x) => lp.btns.some((t) => t.includes(x))), lp.btns);
      if (run.scene === "failed") check(`${tag}: the status names the failing source (${lp.status})`, /SPC/.test(lp.status), lp.status);
      if (run.scene === "venue") { const i = (re) => lp.heads.findIndex((h) => re.test(h)); const a = i(/^At the venue|alerts/i), n = i(/Nearby/i);
        check(`${tag}: venue alerts lead, nearby at the bottom (${lp.heads.join(" | ")})`, a >= 0 && (n < 0 || n > a) && /Tornado Warning/.test(lp.panelText.slice(0, 400)), lp.heads); }
      if (run.scene === "nearby") check(`${tag}: nearby-only says the venue is outside`, /outside/i.test(lp.panelText), lp.panelText.slice(0, 300));
    }
    check(`${tag}: no page errors`, !r.errs.length, r.errs);
    await r.ctx.close();
  }
  await b.close();
  fs.writeFileSync(path.join(OUT, `cleanup${BEFORE ? "-before" : ""}.json`), JSON.stringify({ host: HOST, recordedAt: REC_INDEX.at, replayAt: new Date(AT).toISOString(), rows, pass, fails }, null, 1));
  console.log(`\n${pass} passed, ${fails} failed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
