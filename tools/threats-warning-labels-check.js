/* Warning labels on the map (owner, heads-up#76 7401015152): Compact (default: TOR, SVR, FFW), Full, Off. SYNTHETIC NWS alerts
   (TEST REPLAY) clustered around the venue like the owner's screenshot: 7 Severe Thunderstorm, 2 Tornado and 2 Flash Flood
   Warnings, plus a Tornado Watch and a Flood Advisory that must keep their own labels. Every other feed fails quietly.
   Checks, desktop and phone: the rendered map text per mode (Compact: only TOR/SVR/FFW for warnings; Full: the names; Off: no
   warning text, the watch and advisory labels and the basemap untouched); every warning still drawn (no simplifying or
   deduping); the legend's plain-text key; tapping an area gives NWS's full name in every mode; the alert list and the venue's
   lead keep full names with labels off; a selected warning wins the label space and shows its full name; the choice is
   remembered, a link (wlabels=) beats it, and it doesn't change which products are shown; the Overview page's embed follows
   the same choice. Screenshots for each mode (the "before" is the Full mode, which draws what beta af84fb0a draws).
   Usage: node tools/threats-warning-labels-check.js http://host [outDir] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/warning-labels-check");
if (!HOST) { console.error("usage: node tools/threats-warning-labels-check.js http://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "" : ".html";
const V = { lat: 39.0446, lon: -84.6723, name: "CVG airport (TEST)" }, H = 3600e3, CORS = { "access-control-allow-origin": "*" };
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "+00:00"), vt = (ms) => new Date(ms).toISOString().slice(2, 16).replace(/[-:]/g, "").replace("T", "T") + "Z";
const box = (lon, lat, dx, dy) => ({ type: "Polygon", coordinates: [[[lon - dx, lat - dy], [lon + dx, lat - dy], [lon + dx, lat + dy], [lon - dx, lat + dy], [lon - dx, lat - dy]]] });
/* the cluster: offsets in degrees from the venue; the venue sits inside SVR #1 */
const CLUSTER = [["SV", "W", "Severe Thunderstorm Warning", 0, 0], ["SV", "W", "Severe Thunderstorm Warning", 0.35, 0.18], ["SV", "W", "Severe Thunderstorm Warning", -0.4, 0.22], ["SV", "W", "Severe Thunderstorm Warning", 0.5, -0.25],
  ["SV", "W", "Severe Thunderstorm Warning", -0.3, -0.3], ["SV", "W", "Severe Thunderstorm Warning", 0.8, 0.1], ["SV", "W", "Severe Thunderstorm Warning", -0.75, -0.05], ["TO", "W", "Tornado Warning", 0.2, -0.1], ["TO", "W", "Tornado Warning", -0.55, 0.35],
  ["FF", "W", "Flash Flood Warning", 0.15, 0.4], ["FF", "W", "Flash Flood Warning", -0.2, -0.5], ["TO", "A", "Tornado Watch", 0.1, 0.05, 0.75, 0.45], ["FA", "Y", "Flood Advisory", 1.2, -0.6, 0.25, 0.18]];
function alerts(now) {
  return { type: "FeatureCollection", features: CLUSTER.map(([ph, sg, ev, dx, dy, w, h], i) => { const etn = String(i + 1 + (sg === "A" ? 700 : 100)).padStart(4, "0"), s = now - 20 * 60e3, e = now + (sg === "A" ? 5 : 1) * H;
    return { type: "Feature", geometry: box(V.lon + dx, V.lat + dy, w || 0.16, h || 0.11), properties: { id: "urn:test:wl:" + i, "@id": "https://api.weather.gov/alerts/urn:test:wl:" + i, event: ev, sent: iso(s), effective: iso(s), onset: iso(s), expires: iso(e), ends: iso(e), senderName: "NWS Wilmington OH (TEST REPLAY)", headline: ev + " (TEST REPLAY)", areaDesc: "Test County " + (i + 1), description: "TEST REPLAY", severity: "Severe", parameters: { VTEC: [`/O.NEW.KILN.${ph}.${sg}.${etn}.${vt(s)}-${vt(e)}/`] }, affectedZones: [], geocode: { UGC: [] } } }; }) };
}
const N_WARN = CLUSTER.filter((c) => c[1] === "W").length;
const results = []; let fails = 0;
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); if (!ok) fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 1200))); };
async function open(b, dev, q, opt = {}) {
  const ctx = opt.ctx || await b.newContext(dev === "phone" ? { ...devices["iPhone 13"] } : { viewport: { width: 1440, height: 900 } }), p = await ctx.newPage(), errs = [];
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 200)));
  const host = new URL(HOST).host;
  await p.route(/.*/, (r) => { const u = new URL(r.request().url());
    if (u.host === host) return r.continue();
    if (/\/alerts\/active/.test(u.pathname)) return r.fulfill({ status: 200, headers: { "content-type": "application/geo+json", ...CORS }, body: JSON.stringify(alerts(Date.now())) });
    if (/basemaps|tiles|openfreemap|cartocdn|protomaps|fonts|glyphs|sprite/.test(u.href)) return r.continue(); // the basemap and its labels, left alone
    return r.abort("failed"); });
  const url = opt.embed ? `${HOST}/index${PAGE}?lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}` : `${HOST}/threats${PAGE}?scenario=live&view=active&layers=severe,flood&lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}&testreplay=warning-labels${q ? "&" + q : ""}`;
  await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  let f = p;
  if (opt.embed) { await p.locator("#threatsCard").scrollIntoViewIfNeeded(); const h = await p.waitForSelector("#txFrame[src]", { timeout: 30000 }); for (let i = 0; i < 60; i++) { f = await h.contentFrame(); if (f && f.url().includes("threats")) break; await p.waitForTimeout(250); } }
  await f.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 90000 }).catch(() => {});
  await f.waitForFunction(() => { try { const s = window.__threats.map.getSource("active"), d = (s.serialize && s.serialize().data) || s._data; return d && d.features && d.features.some((x) => x.properties.kind === "warning"); } catch (e) { return false; } }, null, { timeout: 60000 }).catch(() => {});
  await f.waitForTimeout(2500);
  return { ctx, p, f, errs };
}
const read = (f) => f.evaluate(() => {
  const T = window.__threats, m = T.map, has = (id) => !!m.getLayer(id);
  const txt = (ids) => m.queryRenderedFeatures({ layers: ids.filter(has) }).map((x) => ({ t: x.properties.text, kind: x.properties.kind }));
  const src = m.getSource("active"), data = (src.serialize && src.serialize().data) || src._data || { features: [] }, warnIds = [...new Set((data.features || []).filter((x) => x.properties.kind === "warning").map((x) => x.properties.id))];
  const lsrc = m.getSource("labels"), ldat = (lsrc.serialize && lsrc.serialize().data) || lsrc._data || { features: [] };
  const otherSrc = [...(data.features || []).filter((x) => x.properties.kind === "watch").map((x) => x.properties.text), ...(ldat.features || []).filter((x) => x.properties.kind === "advisory").map((x) => x.properties.text)];
  return { mode: T.S.wlabels, otherSrc, warnText: txt(["warn-labels", "warn-labels-more", "adv-labels", "labels"]).filter((x) => x.kind === "warning").map((x) => x.t),
    otherText: [...txt(["warn-labels", "warn-labels-more", "adv-labels", "labels"]).filter((x) => x.kind !== "warning").map((x) => x.t), ...txt(["edge-labels"]).map((x) => x.t)],
    warnDrawn: warnIds.length,
    key: ((document.querySelector("[data-wl-key]") || {}).textContent) || "", abbr: [...document.querySelectorAll("[data-wl-key] abbr")].map((a) => a.textContent + "=" + a.title),
    alertList: (document.getElementById("txPanel") || {}).innerText || "", lead: (document.getElementById("txPeek1") || {}).textContent || "", show: JSON.stringify(T.S.layers), hscroll: document.documentElement.scrollWidth > window.innerWidth + 1 };
});
/* tap the middle of the first Tornado Warning (offset 0.2, -0.1 from the venue: inside no other warning, only the watch) */
async function tapWarning(p, f) {
  const pt = await f.evaluate((c) => { const m = window.__threats.map; m.jumpTo({ center: c, zoom: Math.max(m.getZoom(), 8) }); const q = m.project(c), r = m.getCanvas().getBoundingClientRect(); return { x: r.left + q.x, y: r.top + q.y }; }, [V.lon + 0.2, V.lat - 0.1]);
  await p.waitForTimeout(800); await p.mouse.click(pt.x, pt.y); await p.waitForTimeout(1500);
  const name = await f.evaluate(() => [...document.querySelectorAll(".maplibregl-popup, #txPanel, .px-detail, .tx-sheet, aside")].map((x) => x.innerText).join(" | ").slice(0, 2000));
  return { name, pt };
}
(async () => {
  const b = await chromium.launch();
  for (const dev of ["desktop", "phone"]) {
    for (const mode of ["compact", "full", "off"]) {
      const { ctx, p, f, errs } = await open(b, dev, mode === "compact" ? "" : "wlabels=" + mode), s = await read(f), tag = `(${dev}) ${mode}`;
      await p.screenshot({ path: path.join(OUT, `${mode}-${dev}.png`) });
      const okBase = !errs.length && !s.hscroll && s.mode === mode && s.warnDrawn === N_WARN;
      if (mode === "compact") {
        check(`${tag}: warnings labelled only TOR/SVR/FFW (${[...new Set(s.warnText)].join(", ")}; ${s.warnText.length} placed of ${N_WARN}, the rest still drawn)`, okBase && s.warnText.length > 0 && s.warnText.every((x) => /^(TOR|SVR|FFW)\b/.test(x) || /^(FROM .* · |ACTIVE NOW · )?(TOR|SVR|FFW)/.test(x)), { s, errs });
        check(`${tag}: the watch and advisory keep their own label text (${s.otherSrc.join(", ")}); no short form on them`, s.otherSrc.some((x) => /^TORNADO WATCH \d+/.test(x)) && s.otherSrc.some((x) => /^FLOOD ADVISORY/.test(x)) && !s.otherSrc.some((x) => /\b(TOR|SVR|FFW)\b/.test(x)), { other: s.otherSrc, rendered: s.otherText });
        check(`${tag}: legend key ${JSON.stringify(s.abbr)}`, JSON.stringify(s.abbr.slice().sort()) === JSON.stringify(["FFW=Flash Flood Warning", "SVR=Severe Thunderstorm Warning", "TOR=Tornado Warning"]), { key: s.key });
      } else if (mode === "full") {
        check(`${tag}: warnings carry their names (${[...new Set(s.warnText)].join(", ").slice(0, 120)}); every warning drawn`, okBase && s.warnText.length > 0 && s.warnText.every((x) => /WARNING/.test(x)) && !s.abbr.length, { s, errs });
      } else {
        check(`${tag}: no warning text on the map; all ${N_WARN} warnings still drawn; the watch and advisory label text stays`, okBase && s.warnText.length === 0 && s.otherSrc.some((x) => /^TORNADO WATCH \d+/.test(x)) && s.otherSrc.some((x) => /^FLOOD ADVISORY/.test(x)) && /Off/.test(s.key), { s, errs });
        check(`${tag}: the side panel's alert list keeps NWS's full names, no short forms`, /Severe Thunderstorm Warning/.test(s.alertList) && /Tornado Warning/.test(s.alertList) && !/\b(SVR|TOR|FFW)\b/.test(s.alertList), { list: s.alertList.slice(0, 600), lead: s.lead });
      }
      const tap = await tapWarning(p, f);
      check(`${tag}: tapping a TOR area gives the full name`, /Tornado Warning/.test(tap.name), { tap: tap.name.slice(0, 300), pt: tap.pt });
      if (mode === "compact") { await f.evaluate(() => { const T = window.__threats, src = T.map.getSource("active"), d = (src.serialize && src.serialize().data) || src._data, x = d.features.find((y) => y.properties.kind === "warning" && /^TOR/.test(y.properties.text)); T.S.sel = x.properties.id; T.drawAll(); }); await p.waitForTimeout(1500);
        const s2 = await read(f); await p.screenshot({ path: path.join(OUT, `compact-${dev}-selected.png`) });
        check(`${tag}: the selected warning shows its full name and wins the space (${s2.warnText.filter((x) => /WARNING/.test(x)).join(", ")})`, s2.warnText.some((x) => /TORNADO WARNING/.test(x)) && s2.warnText.filter((x) => /WARNING/.test(x)).length === 1, { s2 }); }
      await ctx.close();
    }
    // memory: chosen in the Layers panel, remembered on this device, a link beats it, product visibility unchanged
    { const ctx = await b.newContext(dev === "phone" ? { ...devices["iPhone 13"] } : { viewport: { width: 1440, height: 900 } });
      const a = await open(b, dev, "", { ctx }), before = await read(a.f);
      await a.f.evaluate(() => { const r = document.querySelector('input[data-wlabels][value="off"]'); r.checked = true; r.dispatchEvent(new Event("change", { bubbles: true })); });
      /* the label data is cleared at once; the map's own label placement redraws within about a second (slower on a loaded machine):
         wait for it, up to 8 s, rather than reading at a fixed moment. Labels that never clear still fail below */
      await a.f.waitForFunction(() => { const m = window.__threats.map; return !m.queryRenderedFeatures({ layers: ["warn-labels", "warn-labels-more", "adv-labels", "labels"].filter((x) => m.getLayer(x)) }).some((x) => x.properties.kind === "warning"); }, null, { timeout: 8000, polling: 250 }).catch(() => {});
      const after = await read(a.f); await a.p.close();
      const c = await open(b, dev, "", { ctx }), again = await read(c.f); await c.p.close();
      const d = await open(b, dev, "wlabels=full", { ctx }), link = await read(d.f); await d.p.close();
      check(`(${dev}) memory: Off from the Layers panel (${after.warnText.length} warning labels), remembered (${again.mode}), a link wlabels=full beats it (${link.mode}); shown products unchanged`, after.mode === "off" && after.warnText.length === 0 && again.mode === "off" && link.mode === "full" && before.show === after.show && after.warnDrawn === N_WARN, { before: before.show, after: after.show, again: again.mode, link: link.mode });
      await ctx.close(); }
  }
  // the Overview page's embedded map follows the same choice (the default and a remembered Off)
  { const ctx = await b.newContext({ viewport: { width: 1280, height: 1000 } });
    const e1 = await open(b, "desktop", "", { ctx, embed: true }), s1 = await read(e1.f); await e1.p.locator("#threatsCard").screenshot({ path: path.join(OUT, "overview-compact.png") }).catch(() => {}); await e1.p.close();
    await e1.f.evaluate(() => {}).catch(() => {});
    const t = await ctx.newPage(); await t.goto(`${HOST}/threats${PAGE}?testreplay=warning-labels`, { waitUntil: "domcontentloaded" }).catch(() => {}); await t.evaluate(() => localStorage.setItem("threats_wlabels_v1", "off")); await t.close();
    const e2 = await open(b, "desktop", "", { ctx, embed: true }), s2 = await read(e2.f); await e2.p.locator("#threatsCard").screenshot({ path: path.join(OUT, "overview-off.png") }).catch(() => {}); await e2.p.close();
    check(`(overview embed) compact by default (${[...new Set(s1.warnText)].join(", ")}); a remembered Off is followed (${s2.warnText.length} warning labels, ${s2.warnDrawn} drawn)`, s1.mode === "compact" && s1.warnText.length > 0 && s1.warnText.every((x) => /(TOR|SVR|FFW)/.test(x) && !/WARNING/.test(x)) && s2.mode === "off" && s2.warnText.length === 0 && s2.warnDrawn === N_WARN, { s1: s1.warnText, s2: s2.warnText, d: [s1.warnDrawn, s2.warnDrawn] });
    await ctx.close(); }
  await b.close();
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 1));
  console.log(`${results.length - fails} of ${results.length} passed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
