/* Threat Map follow-up (heads-up#76 7527260230): simpler Layers controls and the "Show on map" flood slice, on archived scenes,
   on desktop, phone and the Overview embed:
     quiet     Cleveland, Dec 6 2026 17:14Z recording as it was (no flood alert at the venue)
     flood     the same, plus a TEST Flash Flood Warning and Flood Advisory over the venue and a TEST basin of 64 river gauges
               (four at flood stage) around it
     forecast  Cincinnati, Dec 6 2026 18:46Z recording: a Flood Watch (not flooding) and WPC Day 1 Marginal excessive rainfall at the venue
     busy      Cleveland with the TEST Tornado, Severe Thunderstorm and Flash Flood Warnings, Flood Advisory and the gauge basin
   plus two failed-feed scenes: the gauges feed down (flood) and the WPC rainfall feed down (forecast).
   Checks: the Layers picker (radar, NWS alerts, labels first; one-tap overlays; specialist layers and All on/off under "More
   layers"), the opening view unchanged, a suggestion only where the story warrants it, its reason, at most two, the one tap that
   turns on what it needs, the selected time, a choice made in Layers, Not now, Reset to defaults, stale or failed feeds, and no
   duplicate gauge dots or notices.
   Data: real responses from the two recordings (tools/threats-cleanup-check.js --record), replayed at their own time with Date
   fixed; the Cleveland alerts and gauges are SYNTHETIC (TEST REPLAY). Basemap tiles and fonts load normally.
   Usage: node tools/threats-simplify-check.js http://host <dec6 recording> <cvg recording> [outDir] [--before] [--only=a,b] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const args = process.argv.slice(2), flags = args.filter((a) => a.startsWith("--")), pos = args.filter((a) => !a.startsWith("--"));
const HOST = (pos[0] || "").replace(/\/$/, ""), RECS = { dec6: pos[1] && path.resolve(pos[1]), cvg: pos[2] && path.resolve(pos[2]) }, OUT = path.resolve(pos[3] || "docs/threats/simplify-check");
const BEFORE = flags.includes("--before"), ONLY = ((flags.find((f) => f.startsWith("--only=")) || "").slice(7) || "").split(",").filter(Boolean);
if (!HOST || !RECS.dec6 || !RECS.cvg) { console.error("usage: node tools/threats-simplify-check.js http://host <dec6 recording> <cvg recording> [outDir] [--before] [--only=a,b]"); process.exit(2); }
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "" : ".html", CORS = { "access-control-allow-origin": "*" }, H = 3600e3;
const IDX = Object.fromEntries(Object.entries(RECS).map(([k, d]) => [k, JSON.parse(fs.readFileSync(path.join(d, "index.json"), "utf8"))]));
const ATS = { dec6: Date.parse(IDX.dec6.at) + 2 * 60e3, cvg: Date.parse(IDX.cvg.at) + 2 * 60e3 };
const CLE = { lat: 41.5061, lon: -81.6995, name: "Huntington Bank Field" }, CVG = { lat: 39.1005, lon: -84.5017, name: "Paycor Stadium" };
fs.mkdirSync(OUT, { recursive: true });

/* ---------- synthetic Cleveland alerts and gauges (TEST REPLAY), as in tools/threats-cleanup-check.js ---------- */
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "+00:00"), vt = (ms) => new Date(ms).toISOString().slice(2, 16).replace(/[-:]/g, "") + "Z";
const box = (lon, lat, dx, dy) => ({ type: "Polygon", coordinates: [[[lon - dx, lat - dy], [lon + dx, lat - dy], [lon + dx, lat + dy], [lon - dx, lat + dy], [lon - dx, lat - dy]]] });
const CLE_ALERTS = [["TO", "W", "Tornado Warning", 0.05, 0.02, 0.12, 0.07], ["SV", "W", "Severe Thunderstorm Warning", -0.02, -0.03, 0.22, 0.13], ["FF", "W", "Flash Flood Warning", 0.0, 0.05, 0.16, 0.1],
  ["FA", "Y", "Flood Advisory", -0.12, 0.0, 0.3, 0.18], ["SV", "W", "Severe Thunderstorm Warning", 0.42, -0.08, 0.1, 0.07]];
const alertsFor = (scene, now) => CLE_ALERTS.filter((a) => scene === "busy" || (/^flood/.test(scene) && ["FF", "FA"].includes(a[0]))).map(([ph, sg, ev, dx, dy, w, h], i) => {
  const etn = String(i + 801).padStart(4, "0"), s = now - 25 * 60e3, e = now + (sg === "W" ? 1.5 : 6) * H;
  return { type: "Feature", geometry: box(CLE.lon + dx, CLE.lat + dy, w, h), properties: { id: "urn:test:cle:" + i, "@id": "https://api.weather.gov/alerts/urn:test:cle:" + i, event: ev, sent: iso(s), effective: iso(s), onset: iso(s), expires: iso(e), ends: iso(e),
    senderName: "NWS Cleveland OH (TEST REPLAY)", headline: ev + " issued for Cuyahoga County (TEST REPLAY)", description: "TEST REPLAY", messageType: "Alert", status: "Actual", severity: "Severe", certainty: "Observed", urgency: "Immediate", areaDesc: "Cuyahoga, OH",
    affectedZones: ["https://api.weather.gov/zones/county/OHC035"], geocode: { UGC: ["OHC035"], SAME: ["039035"] }, references: [], parameters: { VTEC: [`/O.NEW.KCLE.${ph}.${sg}.${etn}.${vt(s)}-${vt(e)}/`] } } }; });
const GAUGES = (() => { const out = [], cats = ["no_flooding", "not_defined", "no_flooding", "obs_not_current", "action", "no_flooding"], flood = ["minor", "minor", "moderate", "major"];
  for (let i = 0; i < 64; i++) { const c = i < 4 ? flood[i] : cats[i % cats.length], lon = CLE.lon - 0.85 + (i % 8) * 0.24 + (i % 3) * 0.03, lat = CLE.lat - 0.5 + Math.floor(i / 8) * 0.14 + (i % 5) * 0.01;
    const ob = { primary: c === "not_defined" ? 3.1 : 8 + i % 7, primaryUnit: "ft", secondary: -999, secondaryUnit: "kcfs", floodCategory: c, validTime: new Date(ATS.dec6 - 20 * 60e3).toISOString() };
    out.push({ lid: "TST" + String(i).padStart(2, "0"), name: "Test gauge " + i + " (TEST REPLAY)", latitude: lat, longitude: lon, wfo: { abbreviation: "CLE" }, state: { abbreviation: "OH" }, status: { observed: ob, forecast: null } }); }
  return out; })();
const inside = (g, [x, y]) => { const r = g.coordinates[0]; let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };

const SCENES = { quiet: { rec: "dec6", v: CLE }, flood: { rec: "dec6", v: CLE }, forecast: { rec: "cvg", v: CVG }, busy: { rec: "dec6", v: CLE }, "flood-gaugefail": { rec: "dec6", v: CLE }, "forecast-erofail": { rec: "cvg", v: CVG } };
let pass = 0, fails = 0; const rows = [];
const check = (name, ok, detail) => { ok ? pass++ : fails++; rows.push({ name, ok, detail: ok ? undefined : detail }); console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 600))); };

async function open(b, run) {
  const sc = SCENES[run.scene], REC = RECS[sc.rec], INDEX = IDX[sc.rec], AT = ATS[sc.rec], V = sc.v;
  const ctx = await b.newContext(run.dev === "phone" ? { ...devices["iPhone 13"], colorScheme: "light" } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: "light" }), p = await ctx.newPage(), errs = [];
  await p.clock.setFixedTime(new Date(AT));
  await p.addInitScript(() => { try { localStorage.setItem("ops_theme", JSON.stringify("light")); } catch (e) { /* none */ } });
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 200)));
  const host = new URL(HOST).host;
  await p.route(/.*/, (r) => { const url = r.request().url(), u = new URL(url);
    if (u.host === host || u.protocol === "data:" || /basemaps|openfreemap|cartocdn|fonts\.g/.test(u.host)) return r.continue();
    if (run.scene === "flood-gaugefail" && /api\.water\.noaa\.gov$/.test(u.host)) return r.abort("failed");
    if (run.scene === "forecast-erofail" && /wpc_precip_hazards/.test(url)) return r.abort("failed");
    if (sc.rec === "dec6" && run.scene !== "quiet" && /api\.water\.noaa\.gov$/.test(u.host) && /\/nwps\/v1\/gauges$/.test(u.pathname)) {
      const bb = ["xmin", "ymin", "xmax", "ymax"].map((k) => +u.searchParams.get("bbox." + k)), g = GAUGES.filter((x) => !bb.every(isFinite) || (x.longitude >= bb[0] && x.longitude <= bb[2] && x.latitude >= bb[1] && x.latitude <= bb[3]));
      return r.fulfill({ status: 200, headers: { "content-type": "application/json", ...CORS }, body: JSON.stringify({ gauges: g }) }); }
    if (/\/alerts\/active/.test(u.pathname)) {
      const rec = INDEX.responses[url], base = rec ? JSON.parse(fs.readFileSync(path.join(REC, "bodies", rec.k), "utf8")) : { type: "FeatureCollection", features: [] }, add = sc.rec === "dec6" ? alertsFor(run.scene, AT) : [];
      const pt = u.searchParams.get("point"), feats = pt ? add.filter((f) => inside(f.geometry, pt.split(",").map(Number).reverse())) : add;
      return r.fulfill({ status: 200, headers: { "content-type": "application/geo+json", ...CORS }, body: JSON.stringify({ ...base, features: [...(base.features || []), ...feats] }) }); }
    const rec = INDEX.responses[url];
    if (rec) return r.fulfill({ status: rec.status, headers: { "content-type": rec.type || "application/octet-stream", ...CORS }, body: fs.readFileSync(path.join(REC, "bodies", rec.k)) });
    return r.fulfill({ status: 404, headers: CORS, body: "not in the recording" }); });
  const qs = `lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}`; // the opening view: no view parameter
  let f = p;
  if (run.layout === "overview") { await p.goto(`${HOST}/index${PAGE}?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 }); await p.locator("#threatsCard, #txFrame").first().scrollIntoViewIfNeeded().catch(() => {});
    const fe = await p.waitForSelector("#txFrame[src]", { timeout: 30000 }); for (let i = 0; i < 80; i++) { f = await fe.contentFrame(); if (f && f.url().includes("threats")) break; await p.waitForTimeout(250); } }
  else await p.goto(`${HOST}/threats${PAGE}?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await f.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 90000 }).catch(() => {});
  await f.waitForFunction(() => { try { const s = window.__threats.map.getSource("active"), d = (s.serialize && s.serialize().data) || s._data; return d && d.features && d.features.length >= 20; } catch (e) { return false; } }, null, { timeout: 60000 }).catch(() => {});
  await f.waitForFunction(() => !document.querySelector('[data-ol-state="loading"]'), null, { timeout: 30000 }).catch(() => {});
  await f.waitForTimeout(3000);
  return { ctx, p, f, errs, V };
}
const state = (f) => f.evaluate(() => { const T = window.__threats, S = T.S, m = T.map, txt = (e) => (e ? e.innerText.replace(/\s+/g, " ").trim() : "");
  const src = (k) => { try { const s = m.getSource(k), d = (s.serialize && s.serialize().data) || s._data; return (d && d.features) || []; } catch (e) { return []; } };
  const panel = document.getElementById("txPanelBody"), sugg = [...panel.querySelectorAll("[data-sugg-row]")].map((r) => ({ id: r.dataset.suggRow, text: txt(r), btn: txt(r.querySelector("button")) }));
  const notices = [...panel.querySelectorAll(".px-notice")].map(txt), gaugeHeads = [...panel.querySelectorAll('[data-gauges="venue"]')].length;
  const gauges = src("gauge"), ero = src("ero");
  return { view: S.view, scope: S.scope, flood: S.layers.flood, gauges: S.gauges, ero: S.show.ero, radar: S.radar, auto: S.auto, sugg, notices, gaugeHeads,
    gaugeLids: gauges.map((x) => x.properties.lid || x.properties.id), eroN: ero.length, panel: txt(panel).slice(0, 900), gstate: (T.data.state.gauges || {}).kind || null, estate: (T.data.state.ero1 || {}).kind || null }; });
async function openLayers(f) { if (await f.evaluate(() => document.getElementById("txLayersPop").hidden)) await f.locator("#txLayersBtn").click(); await f.waitForTimeout(250); }
async function closeLayers(f) { if (!(await f.evaluate(() => document.getElementById("txLayersPop").hidden))) await f.locator("[data-layers-close]").first().click(); await f.waitForTimeout(400); }
const layersInfo = (f) => f.evaluate(() => { const pop = document.getElementById("txLayersPop"), adv = document.getElementById("txLyrAdv"), main = pop.querySelector(".tx-lyrmain"), quick = pop.querySelector(".tx-lyrquick");
  const keyOf = (i) => i.dataset.layer || i.dataset.show || i.dataset.quick || [...i.attributes].map((a) => a.name).find((n) => n.startsWith("data-"));
  return { main: main ? [...main.querySelectorAll("input")].map((i) => ({ k: keyOf(i), on: i.checked, ind: i.indeterminate })) : null, quick: quick ? [...quick.querySelectorAll("input")].map((i) => ({ k: keyOf(i), on: i.checked })) : null,
    advOpen: adv ? adv.open : null, inAdv: adv ? ["data-layers-all", "data-layers-reset"].map((a) => !!adv.querySelector(`[${a}]`)) : null, advLayers: adv ? adv.querySelectorAll("input[data-layer]").length : null,
    btns: [...pop.querySelectorAll(".tx-lyract:not(.tx-lyract2) button")].map((b) => b.innerText.trim()), h: Math.round(pop.getBoundingClientRect().height), sh: pop.scrollHeight }; });
async function expand(f, run) { if (run.dev !== "phone") return; await f.evaluate(() => { const b = document.getElementById("txSheetBtn"); if (b && b.getAttribute("aria-expanded") !== "true") b.click(); }); await f.waitForTimeout(700); }
async function tap(f, run, sel) { await expand(f, run); const l = f.locator(sel).first(); await l.scrollIntoViewIfNeeded(); await l.click(); }
async function shot(f, p, run, name) { const file = path.join(OUT, `${run.tag}-${name}.png`); await (run.layout === "overview" ? p : f.page ? f.page() : p).screenshot({ path: file }).catch(() => p.screenshot({ path: file })); }

(async () => {
  const b = await chromium.launch(), runs = [];
  for (const scene of ["quiet", "flood", "forecast", "busy"]) for (const [layout, dev] of [["standalone", "desktop"], ["standalone", "phone"], ["overview", "desktop"]]) runs.push({ scene, layout, dev });
  runs.push({ scene: "busy", layout: "overview", dev: "phone" }, { scene: "flood-gaugefail", layout: "standalone", dev: "desktop" }, { scene: "forecast-erofail", layout: "standalone", dev: "desktop" });
  for (const run of runs.filter((r) => !ONLY.length || ONLY.includes(r.scene))) {
    run.tag = `${run.scene}-${run.layout}-${run.dev}${BEFORE ? "-before" : ""}`; const tag = run.tag;
    const { ctx, p, f, errs } = await open(b, run);
    try {
      const s0 = await state(f); await shot(f, p, run, "1-open"); if (run.dev === "phone") { await expand(f, run); await shot(f, p, run, "1b-sheet"); }
      await openLayers(f); const L = await layersInfo(f); await shot(f, p, run, "2-layers"); await closeLayers(f);
      if (BEFORE) { console.log(tag, "before: view", s0.view, "layers h", L.h, "/", L.sh); continue; }
      check(`${tag}: opening view unchanged (Next 7 days, radar on, NWS alerts on, no overlays added)`, s0.view === "outlook" && s0.radar && s0.flood && s0.gauges === "off" && !s0.ero, s0);
      /* heads-up#76 7662492329: coded WWA labels start off (the "Alerts on this map" list names each alert); radar and NWS alerts on */
      check(`${tag}: Layers leads with radar, NWS alerts and labels (radar and alerts on, labels off at the start)`, L.main && L.main.map((x) => x.k).join() === "data-radar,data-nws,labels" && L.main.every((x) => x.on === (x.k !== "labels") && !x.ind), L.main);
      check(`${tag}: one-tap overlays (river gauges at flood stage, excessive rainfall) off at the start`, L.quick && L.quick.map((x) => x.k).join() === "gauges,ero" && L.quick.every((x) => !x.on), L.quick);
      check(`${tag}: hazard-by-hazard layers and All on/All off under "More layers", closed`, L.advOpen === false && L.inAdv.every(Boolean) && L.advLayers === 10, L);
      check(`${tag}: the picker's bottom row is Reset to defaults and Done`, L.btns.join() === "Reset to defaults,Done", L.btns);
      check(`${tag}: at most two suggestions`, s0.sugg.length <= 2, s0.sugg);
      const g0 = s0.sugg.find((x) => x.id === "gauges"), e0 = s0.sugg.find((x) => x.id === "ero");
      if (run.scene === "quiet") check(`${tag}: quiet: no suggestion`, s0.sugg.length === 0, s0.sugg);
      if (/^flood|busy/.test(run.scene)) {
        check(`${tag}: active flood: river gauges offered, with the reason (the Flash Flood Warning at the venue)`, g0 && /Flash Flood Warning in effect at the venue/.test(g0.text) && g0.btn === "Show river gauges", s0.sugg);
        check(`${tag}: the gauge suggestion never reads a gauge as flooding at the venue`, g0 && /not flooding at the venue/.test(g0.text), g0);
        check(`${tag}: no rainfall-outlook suggestion (no WPC area at Cleveland)`, !e0, s0.sugg);
        // the one tap, as a person does it
        await tap(f, run, '[data-sugg="gauges"]'); await f.waitForTimeout(3500);
        const s1 = await state(f); await shot(f, p, run, "3-gauges");
        if (run.scene === "flood-gaugefail") {
          const g1 = s1.sugg.find((x) => x.id === "gauges");
          check(`${tag}: gauges feed down: the suggestion says so instead of showing nothing as if dry`, s1.gauges === "flood" && g1 && /Gauges: not responding/.test(g1.text) && s1.gaugeLids.length === 0, { s: s1.gstate, g1, n: s1.gaugeLids.length });
        } else {
          check(`${tag}: one tap turns on Flooding and gauges at flood stage, and draws them (4 TEST gauges)`, s1.flood && s1.gauges === "flood" && s1.gaugeLids.length === 4, { flood: s1.flood, gauges: s1.gauges, lids: s1.gaugeLids });
          check(`${tag}: no duplicate gauge dots`, new Set(s1.gaugeLids).size === s1.gaugeLids.length, s1.gaugeLids);
          check(`${tag}: the suggestion now says On the map, with Hide`, (s1.sugg.find((x) => x.id === "gauges") || {}).btn === "Hide", s1.sugg);
        }
        check(`${tag}: no duplicate notices in the panel`, new Set(s1.notices).size === s1.notices.length && s1.gaugeHeads <= 1, { n: s1.notices, h: s1.gaugeHeads });
        // a choice made in Layers stands: gauges off there, the suggestion is offered again, nothing turns back on by itself
        await openLayers(f); await f.locator('#txLayersPop label:has(> input[data-quick="gauges"])').click(); await f.waitForTimeout(300); await closeLayers(f); await f.waitForTimeout(1500);
        const s2 = await state(f);
        check(`${tag}: gauges turned off in Layers stay off; the suggestion is offered again`, s2.gauges === "off" && s2.gaugeLids.length === 0 && (s2.sugg.find((x) => x.id === "gauges") || {}).btn === "Show river gauges", { g: s2.gauges, n: s2.gaugeLids.length, s: s2.sugg });
        check(`${tag}: turning gauges off leaves the flood alerts on`, s2.flood, s2.flood);
        await tap(f, run, '[data-sugg-hide^="gauges"]'); await f.waitForTimeout(400); const s3 = await state(f);
        check(`${tag}: Not now hides the suggestion`, !s3.sugg.find((x) => x.id === "gauges"), s3.sugg);
        // the selected time: Day 2 shows forecasts only, so no gauge suggestion there
        await f.evaluate(() => { window.__threats.S.suggHide = {}; }); await f.evaluate(() => { const b = document.querySelector('.tx-tb[data-view="day2"]'); if (b) b.click(); }); await f.waitForTimeout(1500); const s4 = await state(f);
        check(`${tag}: Day 2 selected: no gauge suggestion (gauges are observations)`, s4.view === "day2" && !s4.sugg.find((x) => x.id === "gauges"), { v: s4.view, s: s4.sugg });
        await openLayers(f); await f.locator("[data-layers-defaults]").click(); await closeLayers(f); await f.evaluate(() => { const b = document.querySelector('.tx-tb[data-view="active"]'); if (b) b.click(); }); await f.waitForTimeout(1500); const s5 = await state(f);
        check(`${tag}: Reset to defaults: gauges off, the suggestion back on Active now`, s5.gauges === "off" && !!s5.sugg.find((x) => x.id === "gauges"), { g: s5.gauges, s: s5.sugg }); await shot(f, p, run, "4-active");
      }
      if (/^forecast/.test(run.scene)) {
        check(`${tag}: forecast only: no gauge suggestion (a Flood Watch is not flooding)`, !g0, s0.sugg);
        if (run.scene === "forecast-erofail") check(`${tag}: WPC feed down: no rainfall suggestion (a risk is never claimed from a failed feed)`, !e0 && s0.estate !== "current", { e0, st: s0.estate });
        else {
          check(`${tag}: WPC Day 1 rainfall outlook offered, with the reason (Marginal, 1 of 4, at the venue) and "not a warning"`, e0 && /Day 1: Marginal risk \(1 of 4\) at the venue/.test(e0.text) && /not a warning/.test(e0.text) && e0.btn === "Show Day 1 rainfall outlook", s0.sugg);
          await tap(f, run, '[data-sugg="ero"]'); await f.waitForTimeout(2500);
          const s1 = await state(f); await shot(f, p, run, "3-ero");
          check(`${tag}: one tap opens Day 1 with Flooding and the WPC outlook drawn`, s1.view === "day1" && s1.flood && s1.ero && s1.eroN >= 1, { v: s1.view, f: s1.flood, e: s1.ero, n: s1.eroN });
          check(`${tag}: the suggestion now says On the map`, (s1.sugg.find((x) => x.id === "ero") || {}).btn === "Hide", s1.sugg);
          check(`${tag}: no duplicate notices`, new Set(s1.notices).size === s1.notices.length, s1.notices);
          await f.evaluate(() => { const b = document.querySelector('.tx-tb[data-view="day2"]'); if (b) b.click(); }); await f.waitForTimeout(1500); const s2 = await state(f);
          check(`${tag}: Day 2 selected: no rainfall suggestion (no WPC Day 2 area at the venue)`, s2.view === "day2" && !s2.sugg.find((x) => x.id === "ero"), s2.sugg);
          await openLayers(f); await f.locator('#txLayersPop label:has(> input[data-quick="ero"])').click(); await f.waitForTimeout(300); await closeLayers(f); const s3 = await state(f);
          check(`${tag}: the rainfall outlook turned off in Layers stays off`, !s3.ero && s3.eroN === 0, { e: s3.ero, n: s3.eroN });
        }
      }
      check(`${tag}: no page errors`, errs.length === 0, errs);
    } catch (e) { check(`${tag}: ran`, false, e.message.slice(0, 300)); }
    await ctx.close();
  }
  await b.close();
  fs.writeFileSync(path.join(OUT, `simplify${BEFORE ? "-before" : ""}.json`), JSON.stringify({ host: HOST, rows, pass, fails }, null, 1));
  console.log(`${pass} passed, ${fails} failed`); process.exit(fails ? 1 : 0);
})();
