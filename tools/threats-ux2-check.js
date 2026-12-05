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
let pass = 0, fail = 0;
const check = (name, ok, info) => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (info ? " — " + info : "")); };
async function open(b, o) { // o: { dev, qs, fail }
  const ctx = await b.newContext(o.dev === "phone" ? { ...devices["iPhone 13"] } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage(), host = new URL(HOST).host, errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  await p.route(/.*/, (r) => { const u = r.request().url(), h = new URL(u).host;
    if (h === host || /fonts\.|cartocdn|basemaps|unpkg|jsdelivr|cdnjs|openfreemap/.test(h)) return r.continue();
    if (o.fail && o.fail.test(u)) return r.fulfill({ status: 503, body: "unavailable" });
    return r.fulfill({ status: 200, headers: { "content-type": "application/json", "access-control-allow-origin": "*" }, body: '{"type":"FeatureCollection","features":[]}' }); });
  await p.goto(HOST + "/threats.html?" + V + (o.qs ? "&" + o.qs : ""), { timeout: 90000 });
  await p.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 60000 }).catch(() => {});
  await p.waitForTimeout(2500);
  return { ctx, p, errs };
}
const box = (p, sel) => p.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return { x: r.x, y: r.y, w: r.width, h: r.height, b: r.bottom, shown: cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 }; }, sel);
(async () => {
  const b = await chromium.launch();
  for (const dev of ["phone", "desktop"]) { // default stays as it was
    const { ctx, p, errs } = await open(b, { dev });
    const s = await p.evaluate(() => ({ ux: document.documentElement.classList.contains("tx-ux2"), added: !!document.querySelector("#txUxMenu, #txUxSrc, #txUxCtl, .tx-ux2-tabs, script[src*='threats-ux2']"),
      timeInTop: !!document.querySelector("#txTop > .tx-time"), navOutside: !document.querySelector(".statusbar .navbar"), demo: getComputedStyle(document.getElementById("txDemo")).display !== "none" }));
    check(`${dev} default (no flag): layout unchanged`, !s.ux && !s.added && s.timeInTop && s.navOutside && s.demo, JSON.stringify(s));
    check(`${dev} default: no page errors`, !errs.length, errs.slice(0, 2).join(" | "));
    await ctx.close();
  }
  { // phone, compact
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
  { // phone, compact, NWS alerts 503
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
  { // desktop, compact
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
  await b.close();
  console.log(`${pass} of ${pass + fail} passed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
