/* River gauge hydrograph (heads-up#76 7702015791): clicking or tapping a flood gauge opens that gauge's detail with its own
   hydrograph drawn inline (NWPS stageflow over the gauge's flood stages) and a station-specific link to NOAA's page for it.
   TEST REPLAY: every gauge, series and alert is SYNTHETIC; other feeds answer 404 (the page reports them as not confirmed);
   basemap tiles load. Date is fixed.
   Entry points covered:
     A  a standalone gauge: one click opens its detail, graph drawn, link names the station (water.noaa.gov/gauges/<lid>)
     B  a gauge inside a Flood Warning: one click opens the gauge (not a list), and the warning stays one tap away under
        "Also at this gauge"; a click in the warning away from the gauge still lists the warning
     C  two gauges under one click: the "Under your click" list, choosing a gauge opens its detail with its graph
     D  the series request fails: "Graph unavailable", apart from the gauge's category, with the NOAA link still offered
     E  the series answers with no readings: "Graph unavailable" (never an empty chart or a quiet reading)
     F  phone: the same by touch (A and B)
     G  the Overview embed (index.html's threats frame): a gauge clicked there draws the graph
     H  an observed-only station (no flood stages, no forecast point; status forecast -999 with a 0001 time): the observed
        graph with no flood bands, "No flood stages defined" (never "Below flood stage" or no flooding), no -999 or 0001
     I  the gauge's flood-stage request fails while its series answers: the graph is drawn without bands and never
        claims "No flooding"; the gauge's own category is kept, and the panel says the stages could not be loaded
   Usage: node tools/threats-gauge-hydrograph-check.js http://host [outDir] [--only=desktop,phone,embed] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const args = process.argv.slice(2), flags = args.filter((a) => a.startsWith("--")), pos = args.filter((a) => !a.startsWith("--"));
const HOST = (pos[0] || "").replace(/\/$/, ""), OUT = path.resolve(pos[1] || "docs/threats/gauge-hydrograph-check");
const ONLY = ((flags.find((f) => f.startsWith("--only=")) || "").slice(7) || "").split(",").filter(Boolean);
const EXTRA_QS = (flags.find((f) => f.startsWith("--qs=")) || "").slice(5); // e.g. --qs=nwsBase=http://127.0.0.1:8731/api/nws to replay the hosted relay path locally
if (!HOST) { console.error("usage: node tools/threats-gauge-hydrograph-check.js http://host [outDir] [--only=desktop,phone,embed]"); process.exit(2); }
const PAGE = /\.(dev|app|com|io)$/.test(new URL(HOST).hostname) ? "" : ".html";
fs.mkdirSync(OUT, { recursive: true });
const AT = Date.parse("2026-12-14T15:00:00Z"), H = 3600e3, CORS = { "access-control-allow-origin": "*" };
const V = { lat: 39.10, lon: -84.51, name: "Cincinnati riverfront (TEST)" }, VIEW = { center: [-84.35, 39.05], zoom: 8.6 };
const iso = (ms) => new Date(ms).toISOString();

/* ---------- synthetic gauges ---------- */
const G = [ // lid, name, lat, lon, observed category, stage
  ["STND1", "Standalone Creek near Test (TEST)", 39.40, -84.05, "action", 21.4],
  ["INWA1", "Ohio River inside the warning (TEST)", 38.90, -84.65, "minor", 54.2],
  ["PAIR1", "Pair Creek upper (TEST)", 38.80, -84.30, "minor", 12.1],
  ["PAIR2", "Pair Creek lower (TEST)", 38.8008, -84.3008, "moderate", 15.6],
  ["FAIL1", "Series Fails River (TEST)", 39.30, -84.85, "minor", 18.0],
  ["EMPT1", "No Readings Run (TEST)", 39.45, -84.55, "no_flooding", 3.2],
  ["NOFC1", "No Forecast Brook (TEST)", 39.55, -84.25, "no_flooding", 6.4],
  ["BACK1", "Early Forecast River (TEST)", 39.20, -83.95, "action", 28.9],
  ["OBSO1", "Observed Only Run (TEST)", 39.60, -84.70, "not_defined", 4.1],
  ["DETF1", "Stages Fail Creek (TEST)", 39.05, -83.85, "action", 9.8],
];
/* OBSO1: an observed-only station. Its status carries no forecast (-999, empty unit, the 0001 placeholder time) and its
   metadata no flood stages (-999). SYNTHETIC, shaped after NOFC1's no-forecast series. */
const NO_FCST = { primary: -999, primaryUnit: "", secondary: -999, secondaryUnit: "", floodCategory: "not_defined", validTime: "0001-01-01T00:00:00Z" };
const gaugeList = () => ({ gauges: G.map(([lid, name, lat, lon, cat, v]) => ({ lid, name, latitude: lat, longitude: lon, wfo: { abbreviation: "ILN" }, state: { abbreviation: "OH" },
  status: { observed: { primary: v, primaryUnit: "ft", secondary: -999, floodCategory: cat, validTime: iso(AT - 20 * 60e3) }, forecast: lid === "OBSO1" ? NO_FCST : { primary: +(v + 1.2).toFixed(1), primaryUnit: "ft", secondary: -999, floodCategory: cat, validTime: iso(AT + 30 * H) } } })) });
function stageflow(lid) {
  const g = G.find((x) => x[0] === lid), v0 = g[5];
  if (lid === "EMPT1") return { observed: { primaryName: "Stage", primaryUnits: "ft", data: [] }, forecast: { primaryName: "Stage", primaryUnits: "ft", issuedTime: null, data: [] } };
  const obs = [], fc = [];
  /* as live NWPS: generatedTime, secondary -999 when flow isn't reported */
  for (let h = -72; h <= 0; h += 2) obs.push({ validTime: iso(AT + h * H), generatedTime: iso(AT + h * H + 6e5), primary: +(v0 - 3 + 3 * (h + 72) / 72).toFixed(2), secondary: -999 });
  /* NOFC1: no forecast, as NWPS sends it (empty data, the 0001 placeholder issue time, empty units) */
  if (lid === "NOFC1" || lid === "OBSO1") return { observed: { primaryName: "Stage", primaryUnits: "ft", secondaryName: "Flow", secondaryUnits: "kcfs", data: obs }, forecast: { pedts: "", issuedTime: "0001-01-01T00:00:00Z", primaryName: "", primaryUnits: "", secondaryName: "", secondaryUnits: "", data: [] } };
  /* BACK1: the forecast starts 6 h before the latest reading, at a lower stage (as CCNO1 on 2026-12-14) */
  if (lid === "BACK1") { for (let h = -6; h <= 96; h += 6) fc.push({ validTime: iso(AT + h * H), primary: h <= 0 ? v0 - 4 : +(v0 + 1.5 * Math.sin((h / 96) * Math.PI)).toFixed(2), secondary: -999 });
    return { observed: { primaryName: "Stage", primaryUnits: "ft", data: obs }, forecast: { primaryName: "Stage", primaryUnits: "ft", issuedTime: iso(AT - 9 * H), data: fc } }; }
  for (let h = 6; h <= 96; h += 6) fc.push({ validTime: iso(AT + h * H), primary: +(v0 + 1.5 * Math.sin((h / 96) * Math.PI)).toFixed(2) });
  return { observed: { primaryName: "Stage", primaryUnits: "ft", data: obs }, forecast: { primaryName: "Stage", primaryUnits: "ft", issuedTime: iso(AT - 3 * H), data: fc } };
}
const detail = (lid) => { const v = G.find((x) => x[0] === lid)[5];
  if (lid === "OBSO1") return { lid, flood: { stageUnits: "ft", categories: { action: { stage: -999 }, minor: { stage: -999 }, moderate: { stage: -999 }, major: { stage: -999 } } } };
  return { lid, flood: { stageUnits: "ft", categories: { action: { stage: +(v - 2).toFixed(1) }, minor: { stage: +(v - 0.5).toFixed(1) }, moderate: { stage: +(v + 2).toFixed(1) }, major: { stage: +(v + 5).toFixed(1) } } } }; };

/* ---------- a synthetic Flood Warning around INWA1 and the PAIR gauges ---------- */
const ring = (pts) => ({ type: "Polygon", coordinates: [[...pts, pts[0]]] });
const FLW = ring([[-84.95, 38.62], [-84.10, 38.62], [-84.10, 39.02], [-84.95, 39.02]]);
function alerts(pt) {
  const s = AT - 2 * H, e = AT + 20 * H, inside = ([x, y]) => x > -84.95 && x < -84.10 && y > 38.62 && y < 39.02;
  const f = { type: "Feature", geometry: FLW, properties: { id: "urn:test:gauge:flw", "@id": "https://api.weather.gov/alerts/urn:test:gauge:flw", event: "Flood Warning", sent: iso(s), effective: iso(s), onset: iso(s), expires: iso(e), ends: iso(e),
    senderName: "NWS Wilmington OH (TEST REPLAY)", headline: "Flood Warning for the Ohio River (TEST REPLAY)", description: "TEST REPLAY. Flood Warning.", instruction: "TEST REPLAY", messageType: "Alert", status: "Actual",
    severity: "Severe", certainty: "Likely", urgency: "Expected", areaDesc: "Boone, KY; Hamilton, OH (TEST)", affectedZones: [], geocode: { UGC: [], SAME: [] }, references: [],
    parameters: { VTEC: ["/O.NEW.KILN.FL.W.0099." + new Date(s).toISOString().slice(2, 16).replace(/[-:]/g, "") + "Z-" + new Date(e).toISOString().slice(2, 16).replace(/[-:]/g, "") + "Z/"] } } };
  return { type: "FeatureCollection", features: pt && !inside(pt) ? [] : [f] };
}

let pass = 0, fails = 0;
const check = (name, ok, d) => { ok ? pass++ : fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(d).slice(0, 600))); };
const asked = { series: [], detail: [] };
async function open(b, run) {
  const ctx = await b.newContext(run.dev === "phone" ? { ...devices["iPhone 13"] } : { viewport: { width: 1440, height: 900 } }), p = await ctx.newPage(), errs = [];
  await p.clock.setFixedTime(new Date(AT));
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 200)));
  const host = new URL(HOST).host;
  await p.route(/.*/, (r) => { const u = new URL(r.request().url()), json = (o, st = 200) => r.fulfill({ status: st, headers: { "content-type": "application/json", ...CORS }, body: JSON.stringify(o) });
    /* NWS alerts, direct or through a hosted preview's same-origin /api/nws relay: the relay's answers carry X-Upstream-Fetched-At,
       which the page requires before it counts the feed as confirmed (without it: "not responding") */
    if (/\/alerts\/active/.test(u.pathname)) { const pt = (u.searchParams.get("point") || "").split(",").map(Number);
      return r.fulfill({ status: 200, headers: { "content-type": "application/geo+json", ...CORS, ...(u.pathname.startsWith("/api/nws/") ? { "X-Upstream-Fetched-At": new Date(AT).toISOString() } : {}) }, body: JSON.stringify(alerts(pt.length === 2 ? [pt[1], pt[0]] : null)) }); }
    if (u.host === "api.water.noaa.gov") {
      if (u.pathname === "/nwps/v1/gauges") return json(gaugeList());
      const m = /^\/nwps\/v1\/gauges\/([A-Z0-9]+)(\/stageflow)?$/.exec(u.pathname);
      if (m && m[2]) { asked.series.push(m[1]); return m[1] === "FAIL1" ? r.fulfill({ status: 503, headers: CORS, body: "unavailable" }) : json(stageflow(m[1])); }
      if (m) { asked.detail.push(m[1]); return m[1] === "DETF1" ? r.fulfill({ status: 500, headers: CORS, body: "error" }) : json(detail(m[1])); }
    }
    if (u.host === host || u.protocol === "data:" || /openfreemap|fonts\.g/.test(u.host)) return r.continue();
    return r.fulfill({ status: 404, headers: CORS, body: "not in this replay" }); });
  const qs = `lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}&view=active&layers=flood&gauges=all&radar=0` + (EXTRA_QS ? "&" + EXTRA_QS : "");
  let f = p;
  if (run.layout === "overview") {
    await p.goto(`${HOST}/index${PAGE}?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 }); await p.locator("#txFrame").first().scrollIntoViewIfNeeded().catch(() => {});
    const fe = await p.waitForSelector("#txFrame[src]", { timeout: 30000 }); for (let i = 0; i < 80; i++) { f = await fe.contentFrame(); if (f && f.url().includes("threats")) break; await p.waitForTimeout(250); }
    run.fe = fe;
  } else await p.goto(`${HOST}/threats${PAGE}?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await f.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 90000 }).catch(() => {});
  // the embed keeps its own layer choice: turn river gauges on the way the Layers control does
  await f.evaluate(() => { const T = window.__threats; T.S.layers.flood = true; T.S.gauges = "all"; T.S.sel = null; T.S.point = null; T.drawAll(); });
  await jump(f, VIEW);
  await f.waitForFunction(() => { try { const s = window.__threats.map.getSource("gauges") || null; const fs = window.__threats.map.queryRenderedFeatures({ layers: ["gauge"] }); return fs.length >= 5; } catch (e) { return false; } }, null, { timeout: 30000 }).catch(() => {});
  return { ctx, p, f, errs };
}
const jump = (f, view) => f.evaluate(async (view) => { const m = window.__threats.map; m.jumpTo(view); await new Promise((r) => m.once("idle", r)); await new Promise((r) => setTimeout(r, 600)); }, view);
/* the page position of a map point (frame offset added for the embed) */
async function at(run, f, lonlat) {
  const q = await f.evaluate((ll) => { const m = window.__threats.map, c = m.getCanvas().getBoundingClientRect(), p = m.project(ll); return { x: c.left + p.x, y: c.top + p.y }; }, lonlat);
  if (run.fe) { const b = await run.fe.boundingBox(); q.x += b.x; q.y += b.y; }
  return q;
}
async function hit(run, s, lonlat) {
  /* bring the target into the open part of the map (a phone's sheet covers the lower half; the embed is narrow) */
  await s.f.evaluate(async (ll) => { const T = window.__threats; if (T.S.sheet === "open" && matchMedia("(max-width: 760px)").matches) { document.getElementById("txSheetBtn").click(); await new Promise((r) => setTimeout(r, 900)); } const m = T.map, h = m.getCanvas().clientHeight; m.easeTo({ center: ll, offset: [0, -Math.round(h * 0.22)], duration: 0 }); await new Promise((r) => m.once("idle", r)); await new Promise((r) => setTimeout(r, 300));
    /* the target must be on the map itself, not under the toolbar or the sheet: a camera move the page starts on its own (the
       sheet's padding easeTo) can be cut short and leave the offset jump under the toolbar, where a tap reaches no map (CI, three PR
       heads: sel null, point false). If it is covered, pan it to the middle of the clear band and check again; the tap itself
       is unchanged */
    for (let i = 0; i < 4; i++) {
      const c = m.getCanvas().getBoundingClientRect(), p = m.project(ll), el = document.elementFromPoint(c.left + p.x, c.top + p.y);
      if (el === m.getCanvas()) break;
      const top = Math.max(c.top, (document.getElementById("txToolbar") || { getBoundingClientRect: () => ({ bottom: c.top }) }).getBoundingClientRect().bottom);
      const sheet = document.getElementById("txPanel"), sb = sheet && getComputedStyle(sheet).position === "fixed" ? sheet.getBoundingClientRect().top : c.bottom;
      const bottom = Math.min(c.bottom, sb), tx = c.left + c.width / 2, ty = (top + bottom) / 2;
      m.panBy([c.left + p.x - tx, c.top + p.y - ty], { duration: 0 }); await new Promise((r) => m.once("idle", r)); await new Promise((r) => setTimeout(r, 300));
    } }, lonlat);
  const q = await at(run, s.f, lonlat); if (run.dev === "phone") await s.p.touchscreen.tap(q.x, q.y); else await s.p.mouse.click(q.x, q.y); await s.p.waitForTimeout(500);
}
const panel = (f) => f.evaluate(() => { const b = document.getElementById("txPanelBody"), T = window.__threats, h = b.querySelector("[data-hydro]"), a = b.querySelector("[data-hydro-link]");
  return { sel: T.S.sel, point: !!T.S.point, title: (b.querySelector(".px-title") || {}).textContent || "", hydro: h ? h.dataset.hydro : null, hydroText: h ? h.textContent.trim().slice(0, 240) : "", svg: !!(h && h.querySelector("svg.hg path.hg-obs")),
    fc: !!(h && h.querySelector("svg.hg path.hg-fc")), bands: h ? h.querySelectorAll("svg.hg rect").length : 0, bandRects: h ? h.querySelectorAll('svg.hg rect[opacity=".3"]').length : 0, link: a ? { href: a.href, text: a.textContent } : null,
    ids: [...b.querySelectorAll("[data-id]")].map((x) => x.dataset.id),
    also: [...b.querySelectorAll("[data-gauge-also] ~ [data-id]")].map((x) => x.dataset.id), under: [...b.querySelectorAll('[data-spot="under"] ~ [data-id]')].map((x) => x.dataset.id), head: (b.querySelector(".px-headline") || {}).textContent || "",
    all: b.textContent, fcStartX: (() => { const q = h && h.querySelector("svg.hg path.hg-fc"); const m = q && /^M([\d.]+)/.exec(q.getAttribute("d")); return m ? +m[1] : null; })(),
    fcXs: (() => { const q = h && h.querySelector("svg.hg path.hg-fc"); return q ? [...q.getAttribute("d").matchAll(/[ML]([\d.]+) /g)].map((m) => +m[1]) : []; })(),
    nowX: (() => { const c = h && h.querySelector("svg.hg circle.hg-nowdot"); return c ? +c.getAttribute("cx") : null; })() }; });
const graphLoaded = (f) => f.waitForFunction(() => { const h = document.querySelector("#txPanelBody [data-hydro]"); return h && h.dataset.hydro !== "loading"; }, null, { timeout: 15000 }).catch(() => {});
const back = (f) => f.evaluate(() => { const T = window.__threats; T.S.sel = null; T.S.point = null; T.S.pointHits = null; T.drawAll(); });
const GL = (lid) => { const g = G.find((x) => x[0] === lid); return [g[3], g[2]]; };

/* evidence screenshots: let the map settle first, freeze CSS animations, and allow one retry. A phone screenshot timed out
   once on CI after "fonts loaded" while the map was still redrawing (PR #274, job 162976871329). A screenshot is evidence,
   not a check: no assertion depends on it, and a second timeout still fails the run */
async function shot(s, target, file) {
  await s.f.evaluate(() => new Promise((r) => { const m = window.__threats && window.__threats.map; if (!m || !m.isMoving() && m.loaded()) return r(); m.once("idle", r); setTimeout(r, 5000); })).catch(() => {});
  const opts = { path: path.join(OUT, file), animations: "disabled", timeout: 45000 };
  try { await target.screenshot(opts); } catch (e) { if (!/Timeout/.test(String(e))) throw e; console.log(`retrying screenshot ${file}: ${String(e).split("\n")[0]}`); await target.screenshot(opts); }
}

async function gaugeOpens(run, s, sc, lid, extra) {
  await hit(run, s, GL(lid)); await graphLoaded(s.f); const d = await panel(s.f);
  check(`${sc}: ${lid} opens its own detail (not a list)`, d.sel === "gauge-" + lid && !d.point, d);
  check(`${sc}: ${lid} hydrograph drawn inline (observed, forecast, flood bands)`, d.hydro === "ok" && d.svg && d.fc && d.bands >= 1, d);
  check(`${sc}: ${lid} link is station-specific`, !!d.link && d.link.href === "https://water.noaa.gov/gauges/" + lid.toLowerCase() && d.link.text.includes(lid), d.link);
  if (extra) await extra(d);
  return d;
}

(async () => {
  const b = await chromium.launch();
  const runs = [{ name: "desktop", dev: "desktop" }, { name: "phone", dev: "phone" }, { name: "embed", dev: "desktop", layout: "overview" }].filter((r) => !ONLY.length || ONLY.includes(r.name));
  for (const run of runs) {
    const s = await open(b, run), sc = run.name;
    const n = await s.f.evaluate(() => window.__threats.map.queryRenderedFeatures({ layers: ["gauge"] }).length).catch(() => 0);
    check(`${sc}: synthetic gauges drawn in view`, n >= (run.dev === "phone" ? 3 : 5), n);
    // A: standalone
    await gaugeOpens(run, s, sc, "STND1");
    await shot(s, run.fe ? run.fe : s.p, `${sc}-A-standalone.png`);
    await back(s.f);
    // B: inside the Flood Warning
    await gaugeOpens(run, s, sc, "INWA1", async (d) => check(`${sc}: INWA1 warning still one tap away (Also at this gauge)`, d.also.some((id) => /FL\.W\.0099/.test(id)), d.also));
    await shot(s, run.fe ? run.fe : s.p, `${sc}-B-in-warning.png`);
    if (run.name !== "embed") {
      const ok = await s.f.evaluate(() => { const x = [...document.querySelectorAll('#txPanelBody [data-gauge-also] ~ [data-id]')].find((e) => /FL\.W\.0099/.test(e.dataset.id)); if (!x) return false; x.click(); return true; });
      await s.p.waitForTimeout(400); const w = await panel(s.f);
      check(`${sc}: the warning opens from the gauge detail`, ok && /FL\.W\.0099/.test(w.sel || ""), w.sel);
      await back(s.f);
      await hit(run, s, [-84.8, 38.7]); const sp = await panel(s.f);
      check(`${sc}: a click in the warning away from gauges lists the warning`, sp.point && sp.sel === null && sp.ids.some((id) => /FL\.W\.0099/.test(id)) && !sp.ids.some((id) => /^gauge-/.test(id)), sp);
      await back(s.f);
    }
    if (run.name === "desktop") {
      // C: two gauges under one click: the list, then the gauge
      await hit(run, s, GL("PAIR1")); const l = await panel(s.f);
      check(`${sc}: two gauges under one click list both`, l.point && l.under.includes("gauge-PAIR1") && l.under.includes("gauge-PAIR2"), l);
      await s.f.evaluate(() => document.querySelector('#txPanelBody [data-id="gauge-PAIR2"]').click()); await graphLoaded(s.f); const c = await panel(s.f);
      check(`${sc}: gauge chosen from the list shows its graph`, c.sel === "gauge-PAIR2" && c.hydro === "ok" && c.svg, c);
      check(`${sc}: chosen gauge link is station-specific`, !!c.link && /\/gauges\/pair2$/.test(c.link.href), c.link);
      await shot(s, s.p, `${sc}-C-from-list.png`);
      await back(s.f);
      // D: the series fails
      await hit(run, s, GL("FAIL1")); await graphLoaded(s.f); const fd = await panel(s.f);
      check(`${sc}: failed series shows "Graph unavailable"`, fd.hydro === "failed" && /Graph unavailable/.test(fd.hydroText) && !fd.svg, fd);
      check(`${sc}: unavailable is not read as normal (category kept, wording explicit)`, /Minor flooding/.test(fd.head) && /says nothing about the river/.test(fd.hydroText), fd);
      check(`${sc}: NOAA link still offered when the graph fails`, !!fd.link && /\/gauges\/fail1$/.test(fd.link.href), fd.link);
      await shot(s, s.p, `${sc}-D-series-failed.png`);
      await back(s.f);
      // E: no readings
      await hit(run, s, GL("EMPT1")); await graphLoaded(s.f); const ed = await panel(s.f);
      check(`${sc}: no readings shows "Graph unavailable", not an empty chart`, ed.hydro === "failed" && /no stage readings/.test(ed.hydroText) && !ed.svg, ed);
      await back(s.f);
      // F: no forecast (empty data, 0001 placeholder, empty units): the observed graph with "no NWS forecast", not unavailable
      await hit(run, s, GL("NOFC1")); await graphLoaded(s.f); const nf = await panel(s.f);
      check(`${sc}: no-forecast gauge draws the observed graph`, nf.hydro === "ok" && nf.svg && !nf.fc, nf);
      check(`${sc}: no-forecast reads "no NWS forecast", never a 0001 date or unavailable`, /no NWS forecast/.test(nf.hydroText) && !/0001|\b1\/1\/1\b|Graph unavailable/.test(nf.all) && !/NWS forecast · /.test(nf.hydroText), nf.hydroText);
      await shot(s, s.p, `${sc}-F-no-forecast.png`);
      await back(s.f);
      // G: the forecast starts before the latest reading: the line starts at the latest reading and only moves forward
      await hit(run, s, GL("BACK1")); await graphLoaded(s.f); const bk = await panel(s.f);
      check(`${sc}: early-starting forecast drawn from the latest reading forward`, bk.hydro === "ok" && bk.fc && bk.nowX != null && Math.abs(bk.fcStartX - bk.nowX) < 0.6 && bk.fcXs.every((x, i, a) => !i || x > a[i - 1]), { start: bk.fcStartX, now: bk.nowX, xs: bk.fcXs.slice(0, 4) });
      check(`${sc}: unreported flow (-999) never printed`, !/-999/.test(bk.all) && !/-999/.test(nf.all), "");
      await back(s.f);
      // H: an observed-only station (no stages, no forecast point)
      await hit(run, s, GL("OBSO1")); await graphLoaded(s.f); const oo = await panel(s.f);
      check(`${sc}: observed-only station draws the observed graph, no forecast, no flood bands`, oo.sel === "gauge-OBSO1" && oo.hydro === "ok" && oo.svg && !oo.fc && oo.bandRects === 0, oo);
      check(`${sc}: observed-only reads "No flood stages defined", never below flood stage or no flooding`, /No flood stages defined/.test(oo.all) && !/Below flood stage|No flooding/.test(oo.all), oo.all.slice(0, 400));
      check(`${sc}: observed-only never prints -999 or a 0001 date`, !/-999|0001|\b1\/1\/1\b/.test(oo.all) && /no NWS forecast/.test(oo.hydroText), oo.hydroText);
      check(`${sc}: observed-only shows no "stages unavailable" note (its stages loaded; there are none)`, !(await s.f.evaluate(() => !!document.querySelector("#txPanelBody [data-hydro-stages]"))));
      await shot(s, s.p, `${sc}-H-observed-only.png`);
      await back(s.f);
      // I: the flood-stage request fails, the series answers
      await hit(run, s, GL("DETF1")); await graphLoaded(s.f); const df = await panel(s.f);
      check(`${sc}: stages unavailable: graph still drawn, without bands`, df.sel === "gauge-DETF1" && df.hydro === "ok" && df.svg && df.bandRects === 0, df);
      check(`${sc}: stages unavailable: category kept, never "No flooding"`, /Action stage/.test(df.all) && !/No flooding/.test(df.hydroText), df.hydroText);
      const note = await s.f.evaluate(() => { const n = document.querySelector("#txPanelBody [data-hydro-stages=failed]"); return n ? { text: n.innerText, role: n.getAttribute("role") } : null; });
      check(`${sc}: stages unavailable: the panel says the flood stages could not be loaded (status, not silence)`, !!note && /Flood stages unavailable/.test(note.text) && /DETF1/.test(note.text) && note.role === "status", note);
      await shot(s, s.p, `${sc}-I-stages-failed.png`);
      await back(s.f);
    }
    check(`${sc}: no page errors`, !s.errs.length, s.errs);
    await s.ctx.close();
  }
  await b.close();
  console.log(`\n${pass} passed, ${fails} failed`);
  fs.writeFileSync(path.join(OUT, "summary.json"), JSON.stringify({ host: HOST, at: new Date().toISOString(), pass, fails, seriesAsked: [...new Set(asked.series)] }, null, 2));
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
