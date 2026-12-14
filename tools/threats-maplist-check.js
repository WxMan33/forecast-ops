/* Alerts on this map (heads-up#76 7662492329): the NWS warnings, watches and advisories drawn in the current view, listed by
   full name with the outline's swatch, areas and expiration; a selected alert outlined above any alert on top of it; coded
   labels off by default. TEST REPLAY of overlapping coastal Wind and High Surf Advisories between Mobile and Panama City, with a
   Severe Thunderstorm Warning and a Tornado Watch for priority, a second Wind Advisory (grouping) and a Winter Storm Warning far
   away (Colorado). Every alert is SYNTHETIC; all other feeds replay a recording (Date fixed at its time); basemap tiles load.
   Scenes: desktop standalone (list, order, association, overlap tap, pan-off/return, filter and feed changes, resize, failed and
   empty feeds), phone, and the narrow Overview embed.
   Usage: node tools/threats-maplist-check.js http://host <recordingDir> [outDir] [--before] [--only=desktop,phone,embed,feeds] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const args = process.argv.slice(2), flags = args.filter((a) => a.startsWith("--")), pos = args.filter((a) => !a.startsWith("--"));
const HOST = (pos[0] || "").replace(/\/$/, ""), REC = pos[1] && path.resolve(pos[1]), OUT = path.resolve(pos[2] || "docs/threats/maplist-check"), BEFORE = flags.includes("--before");
let FAKE = 0; // the page's fixed clock, for the upstream time a hosted /api/nws proxy answer carries
const EXTRA_QS = ((flags.find((f) => f.startsWith("--qs=")) || "").slice(5)); // e.g. --qs=nws=direct on a hosted preview, so its NWS calls reach the fixture
const ONLY = ((flags.find((f) => f.startsWith("--only=")) || "").slice(7) || "").split(",").filter(Boolean);
if (!HOST || !REC) { console.error("usage: node tools/threats-maplist-check.js http://host <recordingDir> [outDir] [--before] [--only=a,b] [--qs=key=value]"); process.exit(2); }
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "" : ".html";
const REC_INDEX = JSON.parse(fs.readFileSync(path.join(REC, "index.json"), "utf8")), AT = Date.parse(REC_INDEX.at) + 2 * 60e3, H = 3600e3;
fs.mkdirSync(OUT, { recursive: true });
const V = { lat: 30.4155, lon: -87.2075, name: "Pensacola Bay Center (TEST)" }, CORS = { "access-control-allow-origin": "*" };
const GULF = { center: [-86.75, 30.55], zoom: 7 }, COLO = { center: [-105.8, 39.4], zoom: 6.3 };

/* ---------- synthetic alerts (TEST REPLAY) ---------- */
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "+00:00"), vt = (ms) => new Date(ms).toISOString().slice(2, 16).replace(/[-:]/g, "") + "Z";
const ring = (pts) => ({ type: "Polygon", coordinates: [[...pts, pts[0]]] });
/* id, phen.sig, event, office, areas, hours left, outline. The coastal High Surf strip sits along the shore under the north half of
   the first Wind Advisory; the second Wind Advisory (Tallahassee) overlaps the first's east end. */
const ALERTS = [
  ["wi-mob", "WI.Y", "Wind Advisory", "KMOB", "Mobile Inland; Baldwin Inland; Escambia Inland; Santa Rosa Inland; Okaloosa Inland; Baldwin Coastal; Escambia Coastal; Santa Rosa Coastal; Okaloosa Coastal", 9,
    ring([[-88.45, 30.32], [-87.6, 30.24], [-86.9, 30.33], [-86.2, 30.36], [-85.45, 30.30], [-85.45, 31.0], [-86.4, 31.05], [-87.5, 31.0], [-88.45, 31.02]])],
  ["su-mob", "SU.Y", "High Surf Advisory", "KMOB", "Mobile Coastal; Baldwin Coastal; Escambia Coastal; Santa Rosa Coastal; Okaloosa Coastal; Coastal Bay", 15,
    ring([[-88.3, 30.18], [-87.5, 30.14], [-86.6, 30.22], [-85.6, 30.06], [-85.55, 30.30], [-86.5, 30.46], [-87.3, 30.47], [-88.3, 30.45]])],
  ["wi-tae", "WI.Y", "Wind Advisory", "KTAE", "Coastal Bay; Coastal Gulf; Inland Bay; Calhoun; Washington; Walton", 7,
    ring([[-85.95, 29.95], [-84.9, 29.85], [-84.85, 30.8], [-85.95, 30.85]])],
  ["sv-mob", "SV.W", "Severe Thunderstorm Warning", "KMOB", "Escambia, AL; Conecuh, AL", 0.75, ring([[-87.75, 31.0], [-87.3, 30.95], [-87.25, 31.25], [-87.7, 31.3]])],
  ["to-a", "TO.A", "Tornado Watch", "KWNS", "34 counties in Alabama and Mississippi", 5, ring([[-89.6, 30.9], [-87.1, 30.9], [-87.1, 32.2], [-89.6, 32.2]])],
  ["ws-bou", "WS.W", "Winter Storm Warning", "KBOU", "Rocky Mountain National Park and the Medicine Bow Range; Northern Front Range Foothills", 20, ring([[-106.3, 39.6], [-105.2, 39.5], [-105.1, 40.6], [-106.2, 40.7]])],
];
let FEED = "all"; // all | no-surf | empty | failed (changed mid-run for the feed-change checks)
function alertsBody(pt) {
  const list = ALERTS.filter((a) => !(FEED === "no-surf" && a[0] === "su-mob")).filter(() => FEED !== "empty");
  const feats = list.map(([id, ps, ev, off, area, hrs, g]) => { const i = ALERTS.findIndex((a) => a[0] === id), s = AT - 40 * 60e3, e = AT + hrs * H, [ph, sg] = ps.split("."), etn = String(i + 31).padStart(4, "0");
    return { type: "Feature", geometry: g, properties: { id: "urn:test:gulf:" + id, "@id": "https://api.weather.gov/alerts/urn:test:gulf:" + id, event: ev, sent: iso(s), effective: iso(s), onset: iso(s), expires: iso(e), ends: iso(e),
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
  await f.waitForFunction(() => { try { const s = window.__threats.map.getSource("active"), d = (s.serialize && s.serialize().data) || s._data; return d && d.features && d.features.length >= 5; } catch (e) { return false; } }, null, { timeout: 60000 }).catch(() => {});
  if (run.layout === "overview") await f.evaluate(() => { const b = document.querySelector('.tx-tb[data-view="active"]'); if (b) b.click(); }).catch(() => {});
  return { ctx, p, f, errs };
}
const jump = (f, view) => f.evaluate(async (view) => { const m = window.__threats.map; m.jumpTo(view); await new Promise((r) => m.once("idle", r)); await new Promise((r) => setTimeout(r, 500)); }, view);
/* what the list and chip say, and what the map shows */
const state = (f) => f.evaluate(() => {
  const T = window.__threats, m = T.map, txt = (el) => (el ? el.innerText.replace(/\s+/g, " ").trim() : "");
  const body = document.getElementById("txPanelBody"), chip = document.querySelector("[data-maplist-chip]");
  const rows = [...body.querySelectorAll("[data-maprow]")].map((r) => ({ id: r.dataset.id, text: txt(r), group: r.closest("[data-group]") ? r.closest("[data-group]").dataset.group : null, venue: !!r.querySelector("[data-at-venue]") }));
  const hl = (() => { const s = m.getSource("hl"), d = (s.serialize && s.serialize().data) || s._data; return d && d.features ? d.features.map((x) => x.properties.id) : []; })();
  const order = m.getStyle().layers.map((l) => l.id);
  const labels = m.queryRenderedFeatures({ layers: ["labels", "warn-labels", "leader-labels", "edge-labels"].filter((l) => m.getLayer(l)) }).map((x) => x.properties.text);
  return { chip: chip ? txt(chip) : null, chipN: chip ? +chip.dataset.maplistChip : null, head: txt(body.querySelector("[data-maplist-h]")), rows, empty: (body.querySelector("[data-maplist-empty]") || { dataset: {} }).dataset.maplistEmpty || null,
    emptyText: txt(body.querySelector("[data-maplist-empty]")), note: txt(body.querySelector("[data-maplist-note]")), panel: txt(body).slice(0, 1600), hl, order, labels, showLabels: T.S.show.labels, list: T.S.list, sel: T.S.sel, alertsState: (T.data.state.alerts || {}).kind };
});
/* the page keys NWS alerts by office.phenomenon.significance.ETN.year (VTEC); back to the fixture's short names */
const TID = (id) => { const a = ALERTS.find(([, ps, , off]) => String(id).startsWith(off + "." + ps + ".")); return a ? a[0] : id; };
const RID = (t) => { const i = ALERTS.findIndex((a) => a[0] === t), a = ALERTS[i]; return a[3] + "." + a[1] + "." + String(i + 31).padStart(4, "0") + "." + new Date(AT - 40 * 60e3).getUTCFullYear(); };
const ids = (s) => s.rows.map((r) => TID(r.id));
const shot = async (p, name, el) => { const file = path.join(OUT, (BEFORE ? "before-" : "") + name + ".png"); await (el || p).screenshot({ path: file }); console.log("  shot", path.relative(process.cwd(), file)); };

async function desktop(b) {
  const { ctx, p, f, errs } = await open(b, { dev: "desktop", dpr: 2 });
  await jump(f, GULF);
  if (BEFORE) { await shot(p, "desktop-gulf"); await ctx.close(); return; }
  let s = await state(f);
  check("desktop: coded WWA labels default off, no WIY/SUY on the map", s.showLabels === false && !s.labels.some((t) => /^(WIY|SUY|SVR|TOA)\b/.test(t || "")), s.labels.slice(0, 12));
  check("desktop: chip counts the 5 alerts in the Gulf view", s.chipN === 5 && /5 alerts on this map/.test(s.chip), s.chip);
  check("desktop: Active now panel has the entry row", /Alerts on this map/.test(s.panel) && /1 warning · 1 watch · 3 advisories/.test(s.panel), s.panel.slice(0, 400));
  await shot(p, "desktop-1-gulf-default");
  await f.locator("[data-maplist-chip]").click(); await f.waitForTimeout(600); s = await state(f);
  check("desktop: chip opens the list", s.list === "map" && /Alerts on this map/i.test(s.head), s.head);
  check("desktop: order warning, watch, then advisories", JSON.stringify(ids(s)) === JSON.stringify(["sv-mob", "to-a", "su-mob", "wi-mob", "wi-tae"]) || JSON.stringify(ids(s)) === JSON.stringify(["sv-mob", "to-a", "wi-mob", "wi-tae", "su-mob"]), ids(s));
  check("desktop: full names, no codes", s.rows.length === 5 && /Severe Thunderstorm Warning/.test(s.panel) && /High Surf Advisory/.test(s.panel) && /Wind Advisory/.test(s.panel) && /Tornado Watch/.test(s.panel) && !/\b(WIY|SUY|TOA|SVW)\b/.test(s.panel), s.panel.slice(0, 600));
  check("desktop: Wind Advisories grouped (2), venue's first", s.rows.filter((r) => r.group === "Wind Advisory").map((r) => TID(r.id)).join() === "wi-mob,wi-tae", s.rows);
  check("desktop: areas and expiration on each row", s.rows.every((r) => /Until /.test(r.text)) && s.rows.find((r) => TID(r.id) === "su-mob").text.includes("Escambia Coastal"), s.rows.map((r) => r.text.slice(0, 120)));
  check("desktop: venue alerts tagged (Wind MOB, High Surf)", s.rows.filter((r) => r.venue).map((r) => TID(r.id)).sort().join() === "su-mob,wi-mob", s.rows.map((r) => [r.id, r.venue]));
  check("desktop: Colorado warning not listed in the Gulf view", !ids(s).includes("ws-bou"), ids(s));
  check("desktop: venue impact still leads the list panel", /pensacola/i.test(s.panel) && s.panel.search(/pensacola/i) < s.panel.search(/alerts on this map/i), s.panel.slice(0, 300));
  check("desktop: hl-top drawn above every alert layer", ["warn-line", "adv-line", "watch-line", "adv-fill", "warn-fill", "md-line"].every((l) => s.order.indexOf("hl-top") > s.order.indexOf(l)), s.order.filter((l) => /hl|warn|adv|watch/.test(l)));
  await shot(p, "desktop-2-list");
  /* association: hover the High Surf row (under the Wind Advisory's fill) -> its own outline on top */
  await f.locator(`[data-maprow][data-id="${RID("su-mob")}"]`).hover(); await f.waitForTimeout(500); s = await state(f);
  const surfTop = await f.evaluate(() => { const m = window.__threats.map, pt = m.project([-87.3, 30.47]); return m.queryRenderedFeatures([[pt.x - 4, pt.y - 4], [pt.x + 4, pt.y + 4]], { layers: ["hl-top"] }).map((x) => x.properties.id); });
  check("desktop: hovering High Surf outlines High Surf (above the Wind Advisory)", s.hl.map(TID).join() === "su-mob" && surfTop.map(TID).includes("su-mob"), { hl: s.hl, surfTop });
  await shot(p, "desktop-3-hover-highsurf");
  await f.locator(`[data-maprow][data-id="${RID("wi-mob")}"]`).hover(); await f.waitForTimeout(400); s = await state(f);
  check("desktop: hovering Wind (MOB) outlines Wind (MOB)", s.hl.map(TID).join() === "wi-mob", s.hl);
  /* select: the detail with the NWS text, the outline stays; back to the list */
  await f.locator(`[data-maprow][data-id="${RID("su-mob")}"]`).click(); await f.waitForTimeout(900); s = await state(f);
  check("desktop: selecting High Surf opens its detail and keeps its outline", TID(s.sel) === "su-mob" && s.hl.map(TID).join() === "su-mob" && /High Surf Advisory/.test(s.panel) && /TEST REPLAY/.test(s.panel), { sel: s.sel, hl: s.hl, panel: s.panel.slice(0, 300) });
  await shot(p, "desktop-4-selected-highsurf");
  await f.locator("[data-back]").first().click(); await f.waitForTimeout(600); s = await state(f);
  check("desktop: back returns to the list", s.list === "map" && s.rows.length >= 4 && !s.sel, { list: s.list, rows: s.rows.length });
  /* a tap where both advisories overlap lists both by full name */
  await jump(f, GULF);
  const tap = await f.evaluate(() => { const m = window.__threats.map, q = m.project([-86.4, 30.41]); const r = m.getCanvas().getBoundingClientRect(); return { x: r.left + q.x, y: r.top + q.y }; });
  await p.mouse.click(tap.x, tap.y); await f.waitForTimeout(800); s = await state(f);
  check("desktop: tap on the overlap lists Wind Advisory and High Surf Advisory", /At this spot/i.test(s.panel) && /Wind Advisory/.test(s.panel) && /High Surf Advisory/.test(s.panel), s.panel.slice(0, 500));
  await shot(p, "desktop-5-overlap-tap");
  await f.locator("[data-back]").first().click(); await f.waitForTimeout(500); s = await state(f);
  check("desktop: back from the spot returns to the list", s.list === "map" && /Alerts on this map/i.test(s.head), s.head);
  /* pan off and back */
  await jump(f, COLO); s = await state(f);
  check("desktop: pan to Colorado: list and chip follow (Winter Storm Warning only)", JSON.stringify(ids(s)) === '["ws-bou"]' && s.chipN === 1, { ids: ids(s), chip: s.chip });
  await jump(f, { center: [-70, 33], zoom: 6 }); s = await state(f);
  check("desktop: open ocean: fresh empty, not an all-clear", s.rows.length === 0 && s.empty === "fresh" && /drawn in this map view/.test(s.emptyText) && s.chipN === 0, { empty: s.empty, t: s.emptyText, chip: s.chip });
  await jump(f, GULF); s = await state(f);
  check("desktop: back to the Gulf: 5 again", s.rows.length === 5 && s.chipN === 5, ids(s));
  /* partial overlap: only the High Surf strip's west end in view (the view box sits south of the Wind Advisory's coast) */
  await jump(f, { center: [-88.4, 29.93], zoom: 10 }); s = await state(f);
  check("desktop: partial view (offshore of the west end): High Surf listed, Wind (MOB) not", ids(s).includes("su-mob") && !ids(s).includes("wi-mob"), ids(s));
  const unit = await f.evaluate(() => { const iv = window.__threats.inView; if (!iv) return null; const tri = { type: "Polygon", coordinates: [[[0, 0], [10, 0], [0, 10], [0, 0]]] };
    return [iv(tri, [6, 6, 9, 9]), iv(tri, [1, 1, 2, 2]), iv(tri, [-5, -5, 20, 20]), iv(tri, [4, -1, 5, 1]), iv({ type: "Polygon", coordinates: [[[-1, -1], [30, -1], [30, 30], [-1, 30], [-1, -1]]] }, [5, 5, 6, 6])]; });
  check("desktop: inView: corner outside a triangle, inside, around, edge crossing, view inside a big area", JSON.stringify(unit) === "[false,true,true,true,true]", unit);
  await jump(f, GULF);
  /* filter change: Coastal off in Layers -> High Surf leaves the list, noted as off */
  const setLayer = async (k, on) => { await f.locator("#txLayersBtn").click(); if (!(await f.locator("#txLyrAdv").evaluate((d) => d.open))) await f.locator("#txLyrAdv > summary").click(); const i = f.locator(`#txLayersPop input[data-layer="${k}"]`); if ((await i.isChecked()) !== on) { await f.locator(`#txLayersPop label:has(> input[data-layer="${k}"])`).click(); } await f.locator("[data-layers-close]").first().click(); await f.waitForTimeout(700); };
  await setLayer("coastal", false); s = await state(f);
  check("desktop: Coastal off: High Surf out of the list and the chip, noted", !ids(s).includes("su-mob") && s.chipN === 4 && /1 more active alert is for hazards that are off in Layers/.test(s.note), { ids: ids(s), chip: s.chip, note: s.note });
  await setLayer("coastal", true); s = await state(f);
  check("desktop: Coastal back on: High Surf back", ids(s).includes("su-mob") && s.chipN === 5, ids(s));
  /* feed change: NWS ends the High Surf Advisory, then a fresh empty feed, then a failed feed */
  const cam = () => f.evaluate(() => { const m = window.__threats.map, c = m.getCenter(); return [+c.lng.toFixed(2), +c.lat.toFixed(2), +m.getZoom().toFixed(1)]; });
  const cam0 = await cam();
  FAKE = AT + 90e3; await p.clock.setFixedTime(new Date(FAKE)); // the next minute's check (with the clock fixed, a product ended "now" is not yet past)
  FEED = "no-surf"; await f.evaluate(() => window.ThreatsLive.refresh()); await f.waitForTimeout(1500); console.log("  camera before/after the feed update", JSON.stringify(cam0), JSON.stringify(await cam())); await jump(f, GULF); s = await state(f);
  check("desktop: feed update (High Surf dropped): list and chip follow", !ids(s).includes("su-mob") && s.chipN === 4, { ids: ids(s), chip: s.chip });
  FAKE = AT + 180e3; await p.clock.setFixedTime(new Date(FAKE));
  FEED = "empty"; await f.evaluate(() => window.ThreatsLive.refresh()); await f.waitForTimeout(1500); s = await state(f);
  check("desktop: fresh empty feed: 'none drawn', never stale wording", s.rows.length === 0 && s.empty === "fresh" && s.chipN === 0, { empty: s.empty, t: s.emptyText, st: s.alertsState });
  FAKE = AT + 270e3; await p.clock.setFixedTime(new Date(FAKE));
  FEED = "all"; await f.evaluate(() => window.ThreatsLive.refresh()); await f.waitForTimeout(1500);
  /* resize: a narrower window, then back */
  await p.setViewportSize({ width: 1024, height: 760 }); await f.waitForTimeout(1200); s = await state(f);
  const expect = await f.evaluate(() => window.__threats.mapAlerts().map((p) => p.id).sort().join());
  check("desktop: resize recomputes (list matches the view)", s.rows.map((r) => r.id).sort().join() === expect && s.chipN === s.rows.length, { rows: s.rows.map((r) => r.id), expect });
  await p.setViewportSize({ width: 1440, height: 900 }); await f.waitForTimeout(800);
  check("desktop: no page errors", errs.length === 0, errs);
  await ctx.close();
}
async function feeds(b) {
  /* a failed alerts feed from the start: never an all-clear, in the chip, the entry row and the list */
  FEED = "failed"; const { ctx, p, f, errs } = await open(b, { dev: "desktop" }); await f.waitForTimeout(3000); await jump(f, GULF);
  let s = await state(f);
  check("feeds: failed NWS feed: chip says not confirmed", /not confirmed/i.test(s.chip || "") && s.alertsState !== "current", { chip: s.chip, st: s.alertsState });
  await f.locator("[data-maplist-chip]").click().catch(() => {}); await f.waitForTimeout(600); s = await state(f);
  check("feeds: failed NWS feed: list says not an all-clear", ["unknown", "stale"].includes(s.empty) && /not an all-clear/.test(s.emptyText), { empty: s.empty, t: s.emptyText });
  await shot(p, "feeds-failed-list");
  FEED = "all"; await f.evaluate(() => window.ThreatsLive.refresh()); await f.waitForTimeout(2000); await jump(f, GULF); s = await state(f);
  check("feeds: recovery: the 5 alerts listed", s.rows.length === 5, ids(s));
  check("feeds: no page errors", errs.length === 0, errs);
  await ctx.close();
}
async function phone(b) {
  FEED = "all"; const { ctx, p, f, errs } = await open(b, { dev: "phone" });
  await jump(f, GULF);
  if (BEFORE) { await shot(p, "phone-gulf"); await ctx.close(); return; }
  let s = await state(f);
  const chipBox = await f.locator("[data-maplist-chip]").boundingBox().catch(() => null), sheet = await f.locator("#txPanel").boundingBox();
  check("phone: chip visible above the sheet", !!chipBox && chipBox.y + chipBox.height <= sheet.y + 1 && chipBox.x >= 0, { chipBox, sheet });
  await shot(p, "phone-1-gulf");
  await f.locator("[data-maplist-chip]").tap(); await f.waitForTimeout(800); s = await state(f);
  check("phone: tap opens the list in the sheet", s.list === "map" && s.rows.length >= 4, { list: s.list, rows: ids(s) });
  /* both overlapping advisories, by name, in the phone sheet and in a phone tap on the overlap (heads-up#76 7666376705) */
  check("phone: the list sheet names both Wind Advisory and High Surf Advisory, each with its row", /Wind Advisory/.test(s.panel) && /High Surf Advisory/.test(s.panel) && ids(s).includes("wi-mob") && ids(s).includes("su-mob"), s.panel.slice(0, 600));
  const wide = await f.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  check("phone: no horizontal scroll", wide, null);
  await shot(p, "phone-2-list");
  await f.evaluate(() => { const h = document.querySelector("[data-maprow][data-id*=\".SU.Y.\"]") || document.querySelector("[data-maplist-h]"); if (h) h.scrollIntoView({ block: "center" }); }); await f.waitForTimeout(500); await shot(p, "phone-2b-list-scrolled");
  await f.locator(`[data-maprow][data-id="${RID("su-mob")}"]`).tap(); await f.waitForTimeout(900); s = await state(f);
  check("phone: tap High Surf: its detail, its outline", TID(s.sel) === "su-mob" && s.hl.map(TID).join() === "su-mob", { sel: s.sel, hl: s.hl });
  await shot(p, "phone-3-selected");
  await f.locator("[data-back]").first().tap(); await f.waitForTimeout(600);
  await f.evaluate(() => { window.scrollTo(0, 0); document.querySelectorAll("*").forEach((e) => { if (e.scrollTop) e.scrollTop = 0; }); }); await f.waitForTimeout(400);
  await f.evaluate(() => { const m = window.__threats.map; m.jumpTo({ center: [-86.4, 30.0], zoom: 7.2 }); }); await f.waitForTimeout(1500);
  const tq = await f.evaluate(() => { const m = window.__threats.map, q = m.project([-86.4, 30.41]); const r = m.getCanvas().getBoundingClientRect(); return { x: r.left + q.x, y: r.top + q.y }; });
  await p.touchscreen.tap(tq.x, tq.y); await f.waitForTimeout(900); s = await state(f);
  check("phone: a tap on the overlap lists Wind Advisory and High Surf Advisory in the sheet", /At this spot/i.test(s.panel) && /Wind Advisory/.test(s.panel) && /High Surf Advisory/.test(s.panel), s.panel.slice(0, 500));
  await shot(p, "phone-4-overlap-tap");
  await f.evaluate(() => { const b = document.getElementById("txPanelBody"), el = [...b.querySelectorAll("*")].find((x) => x.children.length === 0 && /At this spot/i.test(x.textContent)); if (el) el.scrollIntoView({ block: "start" }); }); await f.waitForTimeout(500); await shot(p, "phone-4b-overlap-scrolled");
  check("phone: no page errors", errs.length === 0, errs);
  await ctx.close();
}
async function embed(b) {
  FEED = "all"; const run = { dev: "desktop", layout: "overview", vp: { width: 820, height: 1000 }, dpr: 2 }, { ctx, p, f, errs } = await open(b, run);
  await jump(f, GULF);
  const fe = run.fe; await fe.scrollIntoViewIfNeeded();
  if (BEFORE) { await shot(p, "embed-gulf", fe); await ctx.close(); return; }
  let s = await state(f);
  check("embed: chip in the narrow Overview frame", s.chipN === 5 || (s.chipN > 0 && s.chipN <= 5), s.chip);
  await shot(p, "embed-1-gulf", fe);
  await f.locator("[data-maplist-chip]").click(); await f.waitForTimeout(700); s = await state(f);
  check("embed: chip opens the list", s.list === "map" && s.rows.length >= 1, { list: s.list, rows: ids(s) });
  await shot(p, "embed-2-list", fe);
  check("embed: no page errors", errs.length === 0, errs);
  await ctx.close();
}
(async () => {
  const b = await chromium.launch();
  for (const [k, fn] of [["desktop", desktop], ["feeds", feeds], ["phone", phone], ["embed", embed]]) if (!ONLY.length || ONLY.includes(k)) { try { await fn(b); } catch (e) { check(k + ": ran", false, e.message); } }
  await b.close(); console.log(`\n${pass} passed, ${fails} failed`); process.exit(fails ? 1 : 0);
})();
