/* Map-first layout prototype check (heads-up#76): ?ui=compact on threats.html. Phone (iPhone 13) and desktop (1440 x 900).
   - default (no flag) is unchanged: no tx-ux2 class, no added controls, the Time buttons stay in the map bar;
   - phone: the Time tabs are one bottom row that never wraps; 44px touch targets; Menu / venue chip / Map controls open and
     close with aria-expanded and Escape; the map gets at least 65% of the screen;
   - NWS alerts answering 503: the outage chip is on screen and not covered, the peek leads with "Not fully confirmed".
   Outside requests answer an empty FeatureCollection (TEST REPLAY) unless a case injects a failure.
   Usage: node tools/threats-ux2-check.js http://host [outDir] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = process.argv[3] ? path.resolve(process.argv[3]) : null;
if (!HOST) { console.error("usage: node tools/threats-ux2-check.js http://host [outDir]"); process.exit(2); }
if (OUT) fs.mkdirSync(OUT, { recursive: true });
const V = "lat=39.0446&lon=-84.6723&name=CVG+(TEST)&scope=venue";
const ONLY = (process.env.ONLY || "").split(",").filter(Boolean), want = (k) => !ONLY.length || ONLY.includes(k);
let pass = 0, fail = 0;
const check = (name, ok, info) => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (info ? " — " + info : "")); };
async function open(b, o) { // o: { dev, qs, fail, theme, overview, w }
  const ctx = await b.newContext(o.dev === "phone" ? { ...devices["iPhone 13"], ...(o.w ? { viewport: { width: o.w, height: 640 } } : {}) } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  if (o.theme) await ctx.addInitScript((t) => { try { localStorage.setItem("ops_theme", JSON.stringify(t)); } catch (e) { /* blocked */ } }, o.theme);
  const p = await ctx.newPage(), host = new URL(HOST).host, errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  await p.route(/.*/, (r) => { const u = r.request().url(), h = new URL(u).host;
    if (h === host || /fonts\.|cartocdn|basemaps|unpkg|jsdelivr|cdnjs|openfreemap/.test(h)) return r.continue();
    if (o.fail && o.fail.test(u)) return r.fulfill({ status: 503, body: "unavailable" });
    return r.fulfill({ status: 200, headers: { "content-type": "application/json", "access-control-allow-origin": "*" }, body: '{"type":"FeatureCollection","features":[]}' }); });
  let f = p;
  if (o.overview) {
    await p.goto(HOST + "/index.html?" + V + (o.qs ? "&" + o.qs : ""), { timeout: 90000 }); await p.locator("#threatsCard").scrollIntoViewIfNeeded().catch(() => {});
    await p.waitForFunction(() => { const fr = document.getElementById("txFrame"); return fr && fr.getAttribute("src"); }, null, { timeout: 30000 });
    await p.waitForTimeout(1500); f = await (await p.$("#txFrame")).contentFrame();
  } else await p.goto(HOST + "/threats.html?" + V + (o.qs ? "&" + o.qs : ""), { timeout: 90000 });
  await f.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 60000 }).catch(() => {});
  await p.waitForTimeout(2500);
  return { ctx, p, f, errs };
}
const box = (p, sel) => p.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return { x: r.x, y: r.y, w: r.width, h: r.height, b: r.bottom, shown: cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 }; }, sel);
(async () => {
  const b = await chromium.launch();
  if (want("base")) for (const dev of ["phone", "desktop"]) { // default stays as it was
    const { ctx, p, errs } = await open(b, { dev });
    const s = await p.evaluate(() => ({ ux: document.documentElement.classList.contains("tx-ux2"), added: !!document.querySelector("#txUxMenu, #txUxSrc, #txUxCtl, .tx-ux2-tabs, script[src*='threats-ux2']"),
      timeInTop: !!document.querySelector("#txTop > .tx-time"), navOutside: !document.querySelector(".statusbar .navbar"), demo: getComputedStyle(document.getElementById("txDemo")).display !== "none" }));
    check(`${dev} default (no flag): layout unchanged`, !s.ux && !s.added && s.timeInTop && s.navOutside && s.demo, JSON.stringify(s));
    check(`${dev} default: no page errors`, !errs.length, errs.slice(0, 2).join(" | "));
    await ctx.close();
  }
  if (want("base")) { // phone, compact
    const { ctx, p, errs } = await open(b, { dev: "phone", qs: "ui=compact" });
    check("phone compact: no page errors", !errs.length, errs.slice(0, 2).join(" | "));
    const tabs = await p.evaluate(() => { const bs = [...document.querySelectorAll(".tx-ux2-tabs .tx-tb")].filter((e) => e.offsetParent); const tops = new Set(bs.map((e) => Math.round(e.getBoundingClientRect().top))); const bar = document.querySelector(".tx-ux2-tabs").getBoundingClientRect();
      return { n: bs.length, rows: tops.size, minH: Math.min(...bs.map((e) => e.getBoundingClientRect().height)), atBottom: Math.round(innerHeight - bar.bottom), label: document.querySelector(".tx-ux2-tabs").getAttribute("aria-label") }; });
    check("phone compact: Time tabs are one row at the bottom", tabs.n >= 4 && tabs.rows === 1 && tabs.atBottom <= 1, JSON.stringify(tabs));
    check("phone compact: Time tabs are 44px tall and labelled", tabs.minH >= 44 && !!tabs.label, JSON.stringify(tabs));
    await p.setViewportSize({ width: 320, height: 640 }); await p.waitForTimeout(500);
    const narrow = await p.evaluate(() => new Set([...document.querySelectorAll(".tx-ux2-tabs .tx-tb")].filter((e) => e.offsetParent).map((e) => Math.round(e.getBoundingClientRect().top))).size);
    check("phone compact at 320 px: Time tabs still one row (scroll sideways)", narrow === 1, "rows " + narrow);
    await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(500);
    for (const sel of ["#txUxMenu", "#txUxSrc", "#themeBtn", "#txUxCtl", "#txSheetBtn"]) { const r = await box(p, sel); check(`phone compact: ${sel} is a 44px target`, r && r.shown && r.w >= 44 && r.h >= 44, JSON.stringify(r)); }
    for (const [btn, cls, pane] of [["#txUxMenu", "tx-ux2-nav-open", ".statusbar .navbar"], ["#txUxSrc", "tx-ux2-src-open", "#txDemo"], ["#txUxCtl", null, "#txLayersPop"]]) {
      await p.click(btn); await p.waitForTimeout(250);
      const o = await p.evaluate(([b, pn]) => ({ exp: document.querySelector(b).getAttribute("aria-expanded"), vis: (() => { const e = document.querySelector(pn); return !!e && getComputedStyle(e).display !== "none" && !e.hidden && e.getBoundingClientRect().height > 0; })() }), [btn, pane]);
      check(`phone compact: ${btn} opens ${pane} (aria-expanded true)`, o.exp === "true" && o.vis, JSON.stringify(o));
      if (OUT && btn !== "#txUxCtl") await p.screenshot({ path: path.join(OUT, `ux2-phone-${btn.slice(5).toLowerCase()}-open.png`) });
      if (OUT && btn === "#txUxCtl") await p.screenshot({ path: path.join(OUT, "ux2-phone-controls-open.png") });
      await p.keyboard.press("Escape"); await p.waitForTimeout(250);
      const c = await p.evaluate(([b, pn]) => ({ exp: document.querySelector(b).getAttribute("aria-expanded"), vis: (() => { const e = document.querySelector(pn); return !!e && getComputedStyle(e).display !== "none" && !e.hidden && e.getBoundingClientRect().height > 0; })() }), [btn, pane]);
      check(`phone compact: Escape closes ${pane}`, c.exp === "false" && !c.vis, JSON.stringify(c));
    }
    const lg = await p.evaluate(() => ({ inPop: !!document.querySelector("#txLayersPop #txLegend"), model: !!document.querySelector("#txLayersPop #txModel") }));
    check("phone compact: Legend and research model live in the Map controls sheet", lg.inPop && lg.model, JSON.stringify(lg));
    const area = await p.evaluate(() => { const H = innerHeight, top = document.querySelector(".statusbar").getBoundingClientRect().bottom, v = document.getElementById("txValid").getBoundingClientRect(), panel = document.getElementById("txPanel").getBoundingClientRect();
      const t = Math.max(top, v.width > innerWidth * 0.5 ? v.bottom : 0); return Math.round(((panel.top - t) / H) * 1000) / 10; });
    check("phone compact: the map gets at least 65% of the screen", area >= 65, area + "%");
    await ctx.close();
  }
  if (want("base")) { // phone, compact, NWS alerts 503
    const { ctx, p } = await open(b, { dev: "phone", qs: "ui=compact", fail: /api\.weather\.gov\/alerts/ });
    await p.waitForFunction(() => { const e = document.getElementById("txPeek1"); return e && /^Not fully confirmed|Severe|Warning|Watch/.test(e.textContent); }, null, { timeout: 45000 }).catch(() => {});
    await p.waitForTimeout(1500);
    const s = await p.evaluate(() => { const ch = [...document.querySelectorAll("#txChips .tx-chip")].find((c) => /not respond|unavailable|didn't answer|not answering/i.test(c.textContent));
      let chip = null; if (ch) { const r = ch.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); chip = { text: ch.textContent, inView: r.top >= 0 && r.bottom <= innerHeight, top: !!hit && (hit === ch || ch.contains(hit)) }; }
      return { chip, p1: document.getElementById("txPeek1").textContent, p2: document.getElementById("txPeek2").textContent }; });
    check("phone compact, NWS alerts 503: outage chip on screen and not covered", !!s.chip && s.chip.inView && s.chip.top, JSON.stringify(s.chip));
    check("phone compact, NWS alerts 503: peek leads with 'Not fully confirmed'", /^Not fully confirmed/.test(s.p1), JSON.stringify(s.p1));
    check("phone compact, NWS alerts 503: peek second line says a source didn't answer", /didn't answer/.test(s.p2), JSON.stringify(s.p2));
    if (OUT) await p.screenshot({ path: path.join(OUT, "ux2-phone-503.png") });
    await ctx.close();
  }
  if (want("base")) { // desktop, compact
    const { ctx, p, errs } = await open(b, { dev: "desktop", qs: "ui=compact" });
    check("desktop compact: no page errors", !errs.length, errs.slice(0, 2).join(" | "));
    const d = await p.evaluate(() => ({ bar: Math.round(document.querySelector(".statusbar").getBoundingClientRect().height), navIn: !!document.querySelector(".statusbar .navbar"), timeInTop: !!document.querySelector("#txTop > .tx-time"), demoHidden: getComputedStyle(document.getElementById("txDemo")).display === "none", menu: getComputedStyle(document.getElementById("txUxMenu")).display }));
    check("desktop compact: one header row with the tool links, venue chip, Time in the map bar", d.bar <= 60 && d.navIn && d.timeInTop && d.demoHidden && d.menu === "none", JSON.stringify(d));
    await p.click("#txUxSrc"); await p.waitForTimeout(250);
    const o = await p.evaluate(() => getComputedStyle(document.getElementById("txDemo")).display !== "none");
    await p.keyboard.press("Tab"); const foc = await p.evaluate(() => !!document.activeElement.closest("#txDemo"));
    check("desktop compact: venue chip opens the data/venue choices, keyboard reaches them", o && foc, JSON.stringify({ o, foc }));
    await p.keyboard.press("Escape"); await p.waitForTimeout(200);
    const c = await p.evaluate(() => ({ hidden: getComputedStyle(document.getElementById("txDemo")).display === "none", focus: document.activeElement.id }));
    check("desktop compact: Escape closes and returns focus to the chip", c.hidden && c.focus === "txUxSrc", JSON.stringify(c));
    await ctx.close();
  }

  if (want("review")) { // heads-up#76 review: tab order and dates, shared links to an offscreen tab, scroll cue, keyboard, one sheet at a time
    const { ctx, p } = await open(b, { dev: "phone", qs: "ui=compact" });
    const t = await p.evaluate(() => [...document.querySelectorAll(".tx-ux2-tabs .tx-tb")].map((e) => ({ v: e.dataset.view, text: e.textContent.trim(), name: e.getAttribute("aria-label") || e.textContent.trim(), shown: !!e.offsetParent })));
    const order = t.filter((x) => x.shown).map((x) => x.v).join(",");
    check("phone compact: tab order Active now, Next 7 days, Day 1-3, Winter (date order)", /^active,outlook,day1,day2,day3,winter(,fire)?$/.test(order), order);
    const days = t.filter((x) => /^day\d$/.test(x.v));
    check("phone compact: Day 1-3 tabs show their date, and it is in the accessible name", days.length === 3 && days.every((d) => /Day \d · [A-Z][a-z]{2} \d{1,2}$/.test(d.text) && /^Day \d outlook, [A-Z][a-z]+day, [A-Z][a-z]+ \d{1,2}$/.test(d.name)), JSON.stringify(days.map((d) => [d.text, d.name])));
    const sel = await p.evaluate(() => (document.querySelector(".tx-ux2-tabs .tx-tb[aria-pressed='true']") || {}).dataset);
    check("phone compact: default selection unchanged (Next 7 days on live)", sel && sel.view === "outlook", JSON.stringify(sel));
    const th = await p.evaluate(() => { const e = document.getElementById("themeBtn"); return { name: e.getAttribute("aria-label"), pressed: e.getAttribute("aria-pressed"), theme: document.documentElement.getAttribute("data-theme") }; });
    check("phone compact: icon-only theme switch has a name and a state", th.name === "Dark theme" && th.pressed === String(th.theme === "dark"), JSON.stringify(th));
    await p.click("#themeBtn"); await p.waitForTimeout(200);
    const th2 = await p.evaluate(() => ({ pressed: document.getElementById("themeBtn").getAttribute("aria-pressed"), theme: document.documentElement.getAttribute("data-theme") }));
    check("phone compact: theme switch state follows a change", th2.pressed === String(th2.theme === "dark") && th2.theme !== th.theme, JSON.stringify(th2));
    await p.click("#themeBtn"); await p.waitForTimeout(200);
    // keyboard: Tab across the tabs keeps the focused one in view
    await p.focus(".tx-ux2-tabs .tx-tb"); const seen = [];
    for (let i = 0; i < 8; i++) { const r = await p.evaluate(() => { const a = document.activeElement, row = document.querySelector(".tx-ux2-tabs .tx-time").getBoundingClientRect(); if (!a || !a.classList.contains("tx-tb")) return null; const q = a.getBoundingClientRect(); return { v: a.dataset.view, in: q.left >= row.left - 1 && q.right <= row.right + 1 }; }); if (!r) break; seen.push(r); await p.keyboard.press("Tab"); await p.waitForTimeout(350); }
    check("phone compact: moving through the tabs by keyboard keeps the focused tab in view", seen.length >= 5 && seen.every((x) => x.in), JSON.stringify(seen));
    // one sheet at a time, focus return
    await p.click("#txSheetBtn"); await p.waitForTimeout(300); const s0 = await p.evaluate(() => document.getElementById("txPanel").dataset.sheet);
    await p.click("#txUxCtl"); await p.waitForTimeout(300);
    const s1 = await p.evaluate(() => ({ sheet: document.getElementById("txPanel").dataset.sheet, layers: !document.getElementById("txLayersPop").hidden }));
    check("phone compact: opening Map controls folds the details sheet (one sheet at a time)", s0 === "open" && s1.sheet === "peek" && s1.layers, JSON.stringify({ s0, s1 }));
    const ov = await p.evaluate(() => { const a = document.getElementById("txLayersPop").getBoundingClientRect(), t = document.querySelector(".tx-ux2-tabs").getBoundingClientRect(); return { popBottom: Math.round(a.bottom), tabsTop: Math.round(t.top) }; });
    check("phone compact: Map controls sheet does not cover the tabs", ov.popBottom <= ov.tabsTop, JSON.stringify(ov));
    await p.click("#txUxMenu"); await p.waitForTimeout(300);
    const s2 = await p.evaluate(() => ({ layers: !document.getElementById("txLayersPop").hidden, menu: document.documentElement.classList.contains("tx-ux2-nav-open") }));
    check("phone compact: opening Menu closes Map controls", s2.menu && !s2.layers, JSON.stringify(s2));
    await p.keyboard.press("Escape"); await p.waitForTimeout(200);
    await p.focus("#txUxCtl"); await p.keyboard.press("Enter"); await p.waitForTimeout(300); await p.keyboard.press("Escape"); await p.waitForTimeout(300);
    const fr = await p.evaluate(() => ({ focus: document.activeElement.id, open: !document.getElementById("txLayersPop").hidden }));
    check("phone compact: Escape closes Map controls and returns focus to it", !fr.open && fr.focus === "txUxCtl", JSON.stringify(fr));
    await p.click("#txUxCtl"); await p.waitForTimeout(300); await p.click("#txUxCtl"); await p.waitForTimeout(300);
    const tg = await p.evaluate(() => !document.getElementById("txLayersPop").hidden);
    check("phone compact: tapping Map controls again closes the sheet", !tg, "open " + tg);
    await p.click("#txSheetBtn"); await p.waitForTimeout(300);
    const dt = await p.evaluate(() => { const c = document.getElementById("txSheetBtn").getBoundingClientRect(), t = document.querySelector(".tx-ux2-tabs").getBoundingClientRect(), hit = document.elementFromPoint(c.x + c.width / 2, c.y + c.height / 2), row = document.querySelector(".tx-ux2-tabs .tx-time").getBoundingClientRect(), hit2 = document.elementFromPoint(row.x + row.width / 2, row.y + row.height / 2), tb = hit2 && hit2.closest(".tx-tb");
      return { sheet: document.getElementById("txPanel").dataset.sheet, closeOk: hit && hit.id === "txSheetBtn", tabOk: !!tb, gap: Math.round(t.top - document.getElementById("txPanel").getBoundingClientRect().bottom) }; });
    check("phone compact: details sheet open keeps its close control and the tabs reachable, no overlap", dt.sheet === "open" && dt.closeOk && dt.tabOk && dt.gap >= 0, JSON.stringify(dt));
    if (OUT) await p.screenshot({ path: path.join(OUT, "ux2-phone-details-open.png") });
    await ctx.close();
    for (const [w, view] of [[320, "winter"], [320, "day3"], [390, "winter"]]) { // a shared link that selects a tab off the right edge
      const r = await open(b, { dev: "phone", w, qs: "ui=compact&view=" + view });
      const v = await r.p.evaluate(() => { const a = document.querySelector(".tx-ux2-tabs .tx-tb[aria-pressed='true']"), row = document.querySelector(".tx-ux2-tabs .tx-time").getBoundingClientRect(), tabs = document.querySelector(".tx-ux2-tabs"); if (!a) return null; const q = a.getBoundingClientRect();
        return { v: a.dataset.view, in: q.left >= row.left - 1 && q.right <= row.right + 1, h: Math.round(q.height), rows: new Set([...document.querySelectorAll(".tx-ux2-tabs .tx-tb")].filter((e) => e.offsetParent).map((e) => Math.round(e.getBoundingClientRect().top))).size, cue: tabs.classList.contains("more-l") || tabs.classList.contains("more-r") }; });
      check(`phone compact at ${w} px, shared link view=${view}: selected tab in view, 44 px, one row`, v && v.v === view && v.in && v.h >= 44 && v.rows === 1, JSON.stringify(v));
      if (w === 320) check(`phone compact at 320 px, view=${view}: a visible cue that the row scrolls`, v && v.cue, JSON.stringify(v));
      if (OUT) await r.p.screenshot({ path: path.join(OUT, `ux2-phone-${w}-${view}.png`) });
      await r.ctx.close();
    }
    { const r = await open(b, { dev: "phone", qs: "ui=compact&view=day1&model=1" }); await r.p.waitForTimeout(1500);
      const e = await r.p.evaluate(() => { const x = document.getElementById("txUxExp"), q = x.getBoundingClientRect(); return { shown: !x.hidden && q.height > 0 && q.top >= 0 && q.bottom <= innerHeight, text: x.textContent }; });
      check("phone compact, research model on: its name and 'experimental' stay on the map", e.shown && /research model/i.test(e.text) && /experimental/i.test(e.text), JSON.stringify(e));
      if (OUT) await r.p.screenshot({ path: path.join(OUT, "ux2-phone-model.png") });
      await r.ctx.close(); }
    { const r = await open(b, { dev: "phone", qs: "ui=compact&view=day1" }); await r.p.waitForTimeout(800);
      const e = await r.p.evaluate(() => document.getElementById("txUxExp").hidden);
      check("phone compact, research model off: no experimental chip", e === true, "hidden " + e); await r.ctx.close(); }
    { const r = await open(b, { dev: "phone", qs: "ui=compact", fail: /api\.weather\.gov\/alerts/ }); await r.p.waitForTimeout(2500);
      await r.p.click("#txUxCtl"); await r.p.waitForTimeout(400);
      const c = await r.p.evaluate(() => { const ch = [...document.querySelectorAll("#txChips .tx-chip")].find((c) => /not respond|unavailable|didn't answer/i.test(c.textContent)); if (!ch) return null; const q = ch.getBoundingClientRect(), hit = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2); return { text: ch.textContent, visible: !!hit && ch.contains(hit), layers: !document.getElementById("txLayersPop").hidden }; });
      check("phone compact, NWS alerts 503 with Map controls open: the outage chip stays visible", c && c.layers && c.visible, JSON.stringify(c));
      if (OUT) await r.p.screenshot({ path: path.join(OUT, "ux2-phone-503-controls-open.png") });
      await r.ctx.close(); }
  }
  if (want("labels")) { // one label style at both zooms, light and dark, standalone and Overview, phone and desktop; labels under the floating panels
    for (const page of ["standalone", "overview"]) for (const dev of ["phone", "desktop"]) for (const theme of ["light", "dark"]) for (const ui of ["default", "compact"]) {
      const r = await open(b, { dev, theme, overview: page === "overview", qs: ui === "compact" ? "ui=compact" : "" });
      const out = [];
      for (const z of [6.2, 9.5]) {
        await r.f.evaluate((z) => window.__threats.map.jumpTo({ center: [-84.6, 39.1], zoom: z }), z); await r.p.waitForTimeout(3000);
        out.push(await r.f.evaluate(() => { const m = window.__threats.map, st = m.getStyle(), ids = st.layers.filter((l) => l.type === "symbol" && (l["source-layer"] === "place" || l.id === "cities" || l.id === "cnty-labels") && m.getLayer(l.id)).map((l) => l.id);
          const styles = new Set(), fr = m.getCanvas().getBoundingClientRect(); let n = 0, under = 0;
          const overlays = [...document.querySelectorAll(".tx-top, .tx-mapchips .tx-chip, .tx-key:not([hidden]), .tx-legend, .tx-panel, .tx-ux2-tabs, .tx-ux2-ctl, .tx-ux2-exp:not([hidden]), .maplibregl-ctrl-group")].map((e) => e.getBoundingClientRect()).filter((q) => q.width && q.height);
          for (const f of m.queryRenderedFeatures({ layers: ids })) { if (!f.geometry || f.geometry.type !== "Point") continue; n++; const pt = m.project(f.geometry.coordinates), x = fr.left + pt.x, y = fr.top + pt.y;
            if (overlays.some((q) => x >= q.left && x <= q.right && y >= q.top && y <= q.bottom)) under++;
            styles.add(JSON.stringify([m.getLayoutProperty(f.layer.id, "text-transform") || "none", (m.getLayoutProperty(f.layer.id, "text-font") || []).join("/")])); }
          return { z: Math.round(m.getZoom() * 10) / 10, n, under, styles: [...styles] }; }));
      }
      const mixed = new Set(out.flatMap((o) => o.styles)).size;
      const info = out.map((o) => `z${o.z}: ${o.n} labels, ${o.under} under a panel, ${o.styles.join(" ")}`).join(" | ");
      if (ui === "compact") check(`${page} ${dev} ${theme} ?ui=compact: one label style at both zooms`, mixed === 1 && out.every((o) => o.n > 0) && out[0].styles[0] === JSON.stringify(["none", "Noto Sans Bold"]), info);
      else console.log(`INFO ${page} ${dev} ${theme} default: ${mixed} label styles across the two zooms — ${info}`);
      if (OUT) await r.p.screenshot({ path: path.join(OUT, `labels-${page}-${dev}-${theme}-${ui}.png`) });
      await r.ctx.close();
    }
  }
  await b.close();
  console.log(`${pass} of ${pass + fail} passed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
