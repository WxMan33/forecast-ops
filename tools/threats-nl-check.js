/* Compact line layer model (owner, heads-up#76 7430774791), on ?ui=compact and the Overview page's embed of it:
   - startup and Reset: radar plus every supported active NWS watch, warning and advisory, across hazard families; every outlook
     overlay off; not gated on outlook choices;
   - one Active alerts control and separate SPC severe / WPC excessive rainfall / fire / tropical outlook toggles, each on its own;
     the time tabs stay independent of them;
   - the side panel keeps the outlook and the alert list whatever is drawn on the map;
   - a failed alert feed stays visible (outage chip) with the overlay on or off.
   SYNTHETIC data (TEST REPLAY): a dozen NWS alerts in eight families around the venue, a Slight Risk SPC Day 1-3 over it; every
   other outside request answers an empty FeatureCollection.
   Usage: node tools/threats-nl-check.js http://host [outDir]   (ONLY=start,toggles,overview,outage to run some) */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/nl-check");
if (!HOST) { console.error("usage: node tools/threats-nl-check.js http://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "" : ".html";
const ONLY = (process.env.ONLY || "").split(",").filter(Boolean), want = (k) => !ONLY.length || ONLY.includes(k);
const V = { lat: 39.0446, lon: -84.6723, name: "CVG airport (TEST)" }, H = 3600e3, CORS = { "access-control-allow-origin": "*" };
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "+00:00"), vt = (ms) => new Date(ms).toISOString().slice(2, 16).replace(/[-:]/g, "") + "Z";
const stamp = (ms) => new Date(ms).toISOString().slice(0, 16).replace(/[-:T]/g, "");
const box = (lon, lat, dx, dy) => ({ type: "Polygon", coordinates: [[[lon - dx, lat - dy], [lon + dx, lat - dy], [lon + dx, lat + dy], [lon - dx, lat + dy], [lon - dx, lat - dy]]] });
/* [phen, sig, event, dx, dy, w, h]: offsets in degrees from the venue */
const ALERTS = [["TO", "W", "Tornado Warning", 0.2, -0.1], ["SV", "A", "Severe Thunderstorm Watch", 0, 0, 1.4, 0.9], ["FF", "W", "Flash Flood Warning", 0.15, 0.4], ["FA", "Y", "Flood Advisory", -0.6, 0.5],
  ["WS", "W", "Winter Storm Warning", -1.6, 1.2, 0.5, 0.35], ["WC", "Y", "Wind Chill Advisory", 1.8, 1.3, 0.5, 0.35], ["WI", "Y", "Wind Advisory", -1.7, -1.1, 0.5, 0.35], ["HW", "W", "High Wind Warning", 1.7, -1.2, 0.45, 0.3],
  ["FW", "W", "Red Flag Warning", 2.6, 0.1, 0.4, 0.3], ["FG", "Y", "Dense Fog Advisory", -2.6, 0.1, 0.4, 0.3], ["CF", "Y", "Coastal Flood Advisory", 0, -1.9, 0.6, 0.2], ["TR", "A", "Tropical Storm Watch", 0, 1.9, 0.6, 0.2]];
const FAMS = ["severe", "flood", "winter", "heat", "wind", "fire", "coastal", "tropical"];
function alerts(now) {
  return { type: "FeatureCollection", features: ALERTS.map(([ph, sg, ev, dx, dy, w, h], i) => { const etn = String(i + 1 + (sg === "A" ? 700 : 100)).padStart(4, "0"), s = now - 20 * 60e3, e = now + (sg === "W" ? 1 : 6) * H;
    return { type: "Feature", geometry: box(V.lon + dx, V.lat + dy, w || 0.16, h || 0.11), properties: { id: "urn:test:nl:" + i, "@id": "https://api.weather.gov/alerts/urn:test:nl:" + i, event: ev, sent: iso(s), effective: iso(s), onset: iso(s), expires: iso(e), ends: iso(e), senderName: "NWS Wilmington OH (TEST REPLAY)", headline: ev + " (TEST REPLAY)", areaDesc: "Test County " + (i + 1), description: "TEST REPLAY", severity: sg === "W" ? "Severe" : "Moderate", parameters: { VTEC: [`/O.NEW.KILN.${ph}.${sg}.${etn}.${vt(s)}-${vt(e)}/`] }, affectedZones: [], geocode: { UGC: [] } } }; }) };
}
function spc(day, now) { const v = now - 2 * H + (day - 1) * 24 * H, e = v + 20 * H, i = v - 10 * 60e3, t = { VALID: stamp(v), EXPIRE: stamp(e), ISSUE: stamp(i), VALID_ISO: iso(v), EXPIRE_ISO: iso(e), ISSUE_ISO: iso(i), FORECASTER: "TEST REPLAY" };
  const f = (label, dn, name, g) => ({ type: "Feature", geometry: g, properties: { DN: dn, ...t, LABEL: label, LABEL2: name + " (TEST REPLAY)" } });
  return { type: "FeatureCollection", features: [f("TSTM", 2, "General Thunderstorms Risk", box(V.lon, V.lat, 4, 3)), f("MRGL", 3, "Marginal Risk", box(V.lon, V.lat, 2.5, 2)), f("SLGT", 4, "Slight Risk", box(V.lon, V.lat, 1.2, 1))] };
}
let pass = 0, fails = 0;
const check = (name, ok, detail) => { ok ? pass++ : fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 900))); };
async function open(b, dev, o = {}) {
  const ctx = await b.newContext(dev === "phone" ? { ...devices["iPhone 13"] } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }), p = await ctx.newPage(), errs = [];
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 200)));
  const host = new URL(HOST).host;
  await p.route(/.*/, (r) => { const u = new URL(r.request().url());
    if (u.host === host || /basemaps|openfreemap|cartocdn|protomaps|fonts|glyphs|sprite|unpkg|jsdelivr|cdnjs/.test(u.href)) return r.continue();
    if (/\/alerts\/active/.test(u.pathname)) return o.alertsDown ? r.fulfill({ status: 503, body: "unavailable" }) : r.fulfill({ status: 200, headers: { "content-type": "application/geo+json", ...CORS }, body: JSON.stringify(alerts(Date.now())) });
    const d = u.pathname.match(/day([123])otlk_cat/); if (d) return r.fulfill({ status: 200, headers: { "content-type": "application/json", ...CORS }, body: JSON.stringify(spc(+d[1], Date.now())) });
    return r.fulfill({ status: 200, headers: { "content-type": "application/json", ...CORS }, body: '{"type":"FeatureCollection","features":[]}' }); });
  const qs = `lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}&ui=compact${o.qs ? "&" + o.qs : ""}`;
  let f = p;
  if (o.embed) { await p.goto(`${HOST}/index${PAGE}?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 }); await p.locator("#threatsCard").scrollIntoViewIfNeeded().catch(() => {});
    const h = await p.waitForSelector("#txFrame[src]", { timeout: 30000 }); for (let i = 0; i < 80; i++) { f = await h.contentFrame(); if (f && f.url().includes("threats")) break; await p.waitForTimeout(250); } }
  else await p.goto(`${HOST}/threats${PAGE}?${qs}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await f.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 90000 }).catch(() => {});
  if (!o.alertsDown) await f.waitForFunction(() => { try { const s = window.__threats.map.getSource("active"), d = (s.serialize && s.serialize().data) || s._data; return d && d.features && d.features.length >= 10; } catch (e) { return false; } }, null, { timeout: 60000 }).catch(() => {});
  await f.waitForTimeout(2500);
  return { ctx, p, f, errs };
}
const state = (f) => f.evaluate(() => { const T = window.__threats, S = T.S, src = (id) => { try { const s = T.map.getSource(id), d = (s.serialize && s.serialize().data) || s._data; return (d && d.features) || []; } catch (e) { return []; } };
  const act = src("active").map((x) => x.properties), alertsDrawn = act.filter((x) => /warning|watch|advisory|statement/.test(x.kind));
  return { alerts: S.alerts, radar: S.radar, ol: { ...S.ol }, view: S.view, fams: [...new Set(alertsDrawn.map((x) => { const q = T.data.products.find((y) => y.id === x.id); return q ? q.family || "severe" : "?"; }))].sort(), nAlerts: alertsDrawn.length, outlook: src("outlook").length, ero: src("ero").length,
    radarState: T.radar.state, down: Object.keys(T.data.state).filter((k) => T.data.state[k] && ["stale", "unavailable"].includes(T.data.state[k].kind)), sum: (document.getElementById("txLayersSum") || {}).textContent || "",
    panel: (document.getElementById("txPanelBody") || {}).textContent || "", checks: [...document.querySelectorAll("#txLayersPop [data-nl] input")].map((i) => [i.dataset.nlAlerts != null ? "alerts" : i.dataset.nlOl, i.checked]),
    chip: [...document.querySelectorAll("#txChips .tx-chip")].map((c) => c.textContent).find((t) => /not respond|unavailable|didn't answer|not answering/i.test(t)) || null }; });
const click = (f, sel) => f.evaluate((s) => { const e = document.querySelector(s); if (!e) return false; e.click(); return true; }, sel);
const settle = (f) => f.waitForTimeout(1800);
const DEF = (s) => s.alerts === true && s.radar === true && Object.values(s.ol).every((v) => v === false);
async function openLayers(f) { await f.evaluate(() => { const c = document.getElementById("txUxCtl"); if (c && c.offsetParent) c.click(); else document.getElementById("txLayersBtn").click(); }); await f.waitForTimeout(600); }
async function closeLayers(f) { await f.evaluate(() => { const pop = document.getElementById("txLayersPop"); if (pop && !pop.hidden) { const d = [...pop.querySelectorAll("button")].find((x) => /^Done$/.test(x.textContent.trim())); if (d) d.click(); } }); await f.waitForTimeout(400); }
(async () => {
  const b = await chromium.launch();
  for (const dev of ["phone", "desktop"]) {
    if (want("start")) {
      const { ctx, p, f, errs } = await open(b, dev), s = await state(f);
      check(`${dev} startup: alerts on, radar on, every outlook off`, DEF(s), s);
      check(`${dev} startup: radar requested (no radar data in the fixture)`, s.radarState !== "off", s.radarState);
      check(`${dev} startup: alerts in all ${FAMS.length} families drawn (${ALERTS.length} alerts)`, FAMS.every((x) => s.fams.includes(x)) && s.nAlerts === ALERTS.length, { fams: s.fams, n: s.nAlerts });
      check(`${dev} startup: no SPC outlook drawn on the map`, s.outlook === 0, s.outlook);
      check(`${dev} startup: layer summary reads 'Alerts + Radar'`, /Alerts \+ Radar/.test(s.sum), s.sum);
      check(`${dev} startup: the side panel still has the SPC outlook (Slight)`, /Slight/.test(s.panel), s.panel.slice(0, 300));
      check(`${dev} startup: the NWS alerts feed is not reported down`, !s.down.includes("alerts"), { chip: s.chip, down: s.down });
      await p.screenshot({ path: path.join(OUT, `nl-${dev}-startup.png`) });
      await openLayers(f); await p.screenshot({ path: path.join(OUT, `nl-${dev}-layers.png`) });
      const s2 = await state(f); check(`${dev} Layers: Active alerts checked, outlooks unchecked`, JSON.stringify(s2.checks) === JSON.stringify([["alerts", true], ["spc", false], ["ero", false], ["fire", false], ["tropical", false]]), s2.checks);
      await closeLayers(f);
      check(`${dev} startup: no page errors`, !errs.length, errs);
      await ctx.close();
    }
    if (want("toggles")) {
      const { ctx, p, f, errs } = await open(b, dev);
      await openLayers(f); await click(f, '#txLayersPop input[data-nl-ol="spc"]'); await settle(f);
      let s = await state(f); check(`${dev} SPC on: only SPC changes`, s.ol.spc && !s.ol.ero && !s.ol.fire && !s.ol.tropical && s.alerts && s.radar, s);
      check(`${dev} SPC on: outlook drawn on the map`, s.outlook > 0, s.outlook);
      await click(f, '#txLayersPop input[data-nl-ol="spc"]'); await click(f, '#txLayersPop input[data-nl-ol="ero"]'); await settle(f);
      s = await state(f); check(`${dev} WPC on, SPC off: each on its own`, s.ol.ero && !s.ol.spc && s.outlook === 0 && s.alerts, s);
      await click(f, '#txLayersPop input[data-nl-alerts]'); await settle(f);
      s = await state(f); check(`${dev} Active alerts off: no alerts drawn, radar stays`, !s.alerts && s.nAlerts === 0 && s.radar, { n: s.nAlerts, radar: s.radar });
      check(`${dev} Active alerts off: the side panel still lists them (Tornado Warning)`, /Tornado Warning/.test(s.panel), s.panel.slice(0, 300));
      await closeLayers(f);
      await click(f, '.tx-tb[data-view="day1"]'); await settle(f);
      s = await state(f); check(`${dev} Day 1 tab: the time choice leaves the toggles alone`, s.view === "day1" && !s.alerts && s.ol.ero && !s.ol.spc && s.outlook === 0, s);
      check(`${dev} Day 1 tab, SPC off: the panel still has the Day 1 outlook`, /Slight/.test(s.panel), s.panel.slice(0, 300));
      await p.screenshot({ path: path.join(OUT, `nl-${dev}-day1-ero-only.png`) });
      await openLayers(f); await click(f, "#txLayersPop [data-layers-reset]"); await settle(f);
      s = await state(f); check(`${dev} Clear all: everything off, radar too`, !s.alerts && !s.radar && Object.values(s.ol).every((v) => !v), s);
      await click(f, "#txLayersPop [data-layers-default]"); await settle(f);
      s = await state(f); check(`${dev} Reset: back to alerts + radar, outlooks off`, DEF(s), s);
      await closeLayers(f); await click(f, '.tx-tb[data-view="active"]'); await settle(f);
      s = await state(f); check(`${dev} Reset then Active now: every family drawn`, DEF(s) && FAMS.every((x) => s.fams.includes(x)), { fams: s.fams, n: s.nAlerts });
      check(`${dev} toggles: no page errors`, !errs.length, errs);
      await ctx.close();
    }
    if (want("overview")) {
      const { ctx, p, f, errs } = await open(b, dev, { embed: true }), s = await state(f);
      check(`${dev} Overview: alerts on, radar on, outlooks off`, DEF(s), s);
      check(`${dev} Overview: alerts in all ${FAMS.length} families drawn`, FAMS.every((x) => s.fams.includes(x)) && s.nAlerts === ALERTS.length, { fams: s.fams, n: s.nAlerts });
      check(`${dev} Overview: no SPC outlook on the map`, s.outlook === 0, s.outlook);
      await p.locator("#threatsCard").screenshot({ path: path.join(OUT, `nl-${dev}-overview.png`) }).catch(() => p.screenshot({ path: path.join(OUT, `nl-${dev}-overview.png`) }));
      await openLayers(f); const s2 = await state(f);
      check(`${dev} Overview: the Layers controls are there`, s2.checks.length === 5, s2.checks);
      await click(f, '#txLayersPop input[data-nl-ol="spc"]'); await settle(f); await click(f, "#txLayersPop [data-layers-default]"); await settle(f);
      const s3 = await state(f); check(`${dev} Overview: Reset after SPC on returns to the defaults`, DEF(s3), s3);
      check(`${dev} Overview: no page errors`, !errs.length, errs);
      await ctx.close();
    }
    if (want("labels")) {
      const { ctx, p, f, errs } = await open(b, dev);
      const lab = () => f.evaluate(() => { const T = window.__threats, m = T.map, ids = ["warn-labels", "warn-labels-more", "adv-labels", "edge-labels"].filter((l) => m.getLayer(l));
        const rendered = [...new Set(m.queryRenderedFeatures(undefined, { layers: ids }).map((x) => x.properties.text))].sort();
        const key = [...document.querySelectorAll("[data-wl-key] abbr")].map((a) => [a.textContent, a.title]);
        return { zoom: m.getZoom(), rendered, key, sr: (document.getElementById("txMapSr") || {}).textContent || null, desc: m.getCanvas().getAttribute("aria-describedby"), codes: T.alertCode, panel: (document.getElementById("txPanelBody") || {}).textContent || "" }; });
      await f.evaluate(() => window.__threats.map.jumpTo({ center: [-84.6723, 39.0446], zoom: 7 })); await f.waitForTimeout(1500);
      let s = await lab();
      const vals = Object.values(s.codes), CODE = s.codes;
      check(`${dev} labels: every code is unique and 3 letters`, new Set(vals).size === vals.length && vals.every((v) => /^[A-Z]{3}$/.test(v)), vals);
      check(`${dev} labels: the owner's codes (TOR, SVR, FFW)`, CODE["Tornado Warning"] === "TOR" && CODE["Severe Thunderstorm Warning"] === "SVR" && CODE["Flash Flood Warning"] === "FFW", CODE);
      check(`${dev} labels: map text is codes only (no full names)`, s.rendered.length >= 3 && s.rendered.every((t) => /^[A-Z]{3}( \(|$)/.test(t)), s.rendered);
      check(`${dev} labels: the legend key spells out every alert drawn`, ALERTS.every((a) => s.key.some(([c, t]) => t === a[2] && c === CODE[a[2]])), s.key);
      check(`${dev} labels: the map's accessible description names each alert in full`, s.desc === "txMapSr" && ALERTS.every((a) => s.sr.includes(CODE[a[2]] + ", " + a[2])), s.sr);
      check(`${dev} labels: the side panel keeps NWS's full names`, /Tornado Warning/.test(s.panel) && !/\bTOR\b/.test(s.panel), s.panel.slice(0, 200));
      await p.screenshot({ path: path.join(OUT, `nl-${dev}-labels-z7.png`) });
      await f.evaluate(() => window.__threats.map.jumpTo({ center: [-84.6723, 39.0446], zoom: 5.2 })); await f.waitForTimeout(1500);
      const s5 = await f.evaluate(() => { const m = window.__threats.map, ids = ["warn-labels", "warn-labels-more", "adv-labels", "edge-labels"].filter((l) => m.getLayer(l));
        const pin = document.querySelector(".tx-pin-label"), pr = pin && pin.getBoundingClientRect(), mr = m.getContainer().getBoundingClientRect();
        const pts = m.queryRenderedFeatures(undefined, { layers: ids.filter((l) => l !== "edge-labels") }).map((x) => ({ t: x.properties.text, p: m.project(x.geometry.coordinates) }));
        const onPin = pr ? pts.filter((x) => x.p.x + mr.left >= pr.left && x.p.x + mr.left <= pr.right && x.p.y + mr.top >= pr.top && x.p.y + mr.top <= pr.bottom).map((x) => x.t) : [];
        return { overlap: ids.map((l) => [l, m.getLayoutProperty(l, "text-allow-overlap") || false, m.getLayoutProperty(l, "text-ignore-placement") || false]), onPin, n: pts.length }; });
      check(`${dev} labels at zoom 5.2: labels collide-and-drop (no overlap allowed), none on the venue label`, s5.overlap.every(([, a, i]) => !a && !i) && !s5.onPin.length, s5);
      await p.screenshot({ path: path.join(OUT, `nl-${dev}-labels-z5.png`) });
      await f.evaluate(() => { const S = window.__threats.S; S.wlabels = "full"; window.__threats.drawAll(); }); await f.evaluate(() => window.__threats.map.jumpTo({ center: [-84.6723, 39.0446], zoom: 7 })); await f.waitForTimeout(1500);
      s = await lab(); check(`${dev} labels, Full: full names come back`, s.rendered.some((t) => /TORNADO WARNING|WIND ADVISORY|FLOOD ADVISORY/.test(t)), s.rendered);
      check(`${dev} labels: no page errors`, !errs.length, errs);
      await ctx.close();
    }
    if (want("outage")) {
      const { ctx, p, f, errs } = await open(b, dev, { alertsDown: true });
      await f.waitForFunction(() => [...document.querySelectorAll("#txChips .tx-chip")].some((c) => /not respond|unavailable|didn't answer|not answering/i.test(c.textContent)), null, { timeout: 45000 }).catch(() => {});
      let s = await state(f); check(`${dev} NWS alerts 503: outage chip shown, alerts reported down`, !!s.chip && s.down.includes("alerts"), { chip: s.chip, down: s.down });
      await p.screenshot({ path: path.join(OUT, `nl-${dev}-outage.png`) });
      const sr = await f.evaluate(() => (document.getElementById("txMapSr") || {}).textContent || "");
      check(`${dev} NWS alerts 503: the map description says unknown, never 'no alerts'`, /NWS alerts unknown/.test(sr) && !/^No NWS alerts/.test(sr), sr);
      await openLayers(f); await click(f, '#txLayersPop input[data-nl-alerts]'); await settle(f); await closeLayers(f);
      s = await state(f); check(`${dev} NWS alerts 503, overlay off: outage chip still shown, alerts still reported down`, !s.alerts && !!s.chip && s.down.includes("alerts"), { alerts: s.alerts, chip: s.chip, down: s.down });
      check(`${dev} outage: no page errors`, !errs.length, errs);
      await ctx.close();
    }
  }
  await b.close();
  console.log(`\n${pass} passed, ${fails} failed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
