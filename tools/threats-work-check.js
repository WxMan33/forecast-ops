/* Work outlook PROTOTYPE on the Threat Map (threats.html?work=snow|freeze|quiet|rain). For every SAMPLE case, desktop 1440x900
   and iPhone 13, checks:
   - the panel tabs exist, Work outlook is selected, the live side panel body is hidden, and "Weather details" brings it back;
   - 7 day rows whose status chips match assets/threats-work-core.js for that case; the summary and the SAMPLE note are shown;
   - the map has the five site dots with the selected day's statuses, and picking another day recolours them;
   - phone: the collapsed sheet shows only the one-line work summary, all five sites sit above the sheet, and opening the
     sheet shows the day list;
   - plain wording (no GLM / QPF / PoP), no page errors, no sideways scroll.
   The cases are synthetic (assets/threats-work-cases.js); the live map underneath is whatever the page loads.
   Usage: node tools/threats-work-check.js http://host [outDir] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const W = require("../assets/threats-work-core.js"), C = require("../assets/threats-work-cases.js");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/work-check");
if (!HOST) { console.error("usage: node tools/threats-work-check.js http://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "/threats" : "/threats.html";
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  FAIL " + m); } };
const expect = (key) => { const c = C.CASES[key]; return W.outlook({ sites: C.SITES, crew: c.crew || C.WINTER_CREW, days: c.days, trend: c.trend, observed: c.observed, start: c.start }); };

async function one(b, key, dev) {
  const ctx = await b.newContext(dev === "phone" ? devices["iPhone 13"] : { viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage(), errs = [], tag = `${key}/${dev}`;
  p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(HOST + PAGE + "?work=" + key, { waitUntil: "domcontentloaded" });
  await p.waitForFunction(() => window.__threats && window.__threats.ready && window.__threats.map && window.__threats.map.getSource("wo-sites") && window.__work, null, { timeout: 120000 });
  await p.waitForTimeout(1500);
  const exp = expect(key);
  const ui = () => p.evaluate(() => {
    const vis = (el) => !!el && getComputedStyle(el).display !== "none" && el.getClientRects().length > 0;
    const m = window.__threats.map, src = m.getSource("wo-sites"), feats = (src._data && src._data.features) || [];
    return {
      work: document.documentElement.dataset.work, tabs: [...document.querySelectorAll(".wo-tab")].map((t) => t.textContent.trim() + ":" + t.getAttribute("aria-pressed")),
      bodyVis: vis(document.getElementById("txPanelBody")), woVis: vis(document.getElementById("txWork")),
      days: [...document.querySelectorAll("[data-wo-day]")].map((d) => ({ s: d.closest("[data-s]") ? d.closest("[data-s]").dataset.s : d.dataset.s, pressed: d.getAttribute("aria-pressed"), vis: vis(d) })),
      sum: (document.querySelector(".wo-sum") || {}).textContent || "", sumVis: vis(document.querySelector(".wo-sum")),
      sample: vis(document.querySelector(".wo-sample")) && /SAMPLE/.test(document.querySelector(".wo-sample").textContent),
      text: document.getElementById("txWork").textContent, feats: feats.map((f) => f.properties.s || f.properties.status),
      hscroll: document.documentElement.scrollWidth - innerWidth,
      call: ["first", "site", "why", "gaps"].reduce((o, k) => { const el = document.querySelector(`[data-wo-${k}]`); o[k] = el ? { t: el.textContent.replace(/\s+/g, " ").trim(), vis: vis(el), bottom: el.getBoundingClientRect().bottom } : null; return o; }, {}),
      emoji: [...(document.getElementById("txWork").textContent + " " + [...document.querySelectorAll(".wo-tabs, #txWork")].map((e) => e.textContent).join(" ")).matchAll(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F]/gu)].map((x) => x[0]),
      vh: innerHeight
    };
  });
  let u = await ui();
  ok(u.work === "on", `${tag}: work mode on (${u.work})`);
  ok(u.tabs.length === 2 && /Work outlook:true/.test(u.tabs[0]) && /Weather details:false/.test(u.tabs[1]), `${tag}: tabs ${u.tabs}`);
  ok(!u.bodyVis, `${tag}: live panel body hidden in work mode`);
  ok(u.sumVis && u.sum.trim().length > 10, `${tag}: summary shown`);
  ok(!/\b(GLM|QPF|PoP)\b/.test(u.text), `${tag}: plain wording`);
  ok(errs.length === 0, `${tag}: page errors ${errs.slice(0, 2).join(" | ")}`);
  ok(u.hscroll <= 0, `${tag}: sideways scroll ${u.hscroll}`);
  ok(u.feats.length === C.SITES.length, `${tag}: ${u.feats.length} site dots`);
  ok(!u.emoji.length, `${tag}: no emoji in the Work outlook (${u.emoji.join(" ")})`);
  /* map pins carry the site's list number; names beside the pins on wider screens only (phone: numbers + list) */
  const pins = await p.evaluate(() => { const m = window.__threats.map, f = (m.getSource("wo-sites")._data || {}).features || [];
    return { n: f.map((x) => x.properties.n), names: m.getLayoutProperty("wo-sites-l", "visibility"), pinType: m.getLayer("wo-sites-c").type,
      list: [...document.querySelectorAll(".wo-sites li")].map((li) => +li.querySelector(".wo-n").textContent) }; });
  ok(pins.pinType === "symbol" && JSON.stringify(pins.n) === JSON.stringify(pins.list), `${tag}: pin numbers match the list (${pins.n} / ${pins.list})`);
  ok(pins.names === (dev === "phone" ? "none" : "visible"), `${tag}: site names on the map ${dev === "phone" ? "hidden on a phone" : "shown"} (${pins.names})`);
  /* simple first screen (heads-up#76 8009494317): no confidence, timing, guidance or trend outside the one closed Details */
  const extra = await p.evaluate(() => { const w = document.getElementById("txWork"), d = w.querySelector("details.wo-about");
    const out = [...w.querySelectorAll("*")].filter((e) => !e.closest("details.wo-about") && e.children.length === 0).map((e) => e.textContent).join(" ");
    return { details: w.querySelectorAll("details").length, open: d ? d.open : null, leak: /confidence|Area guidance|planning trend|Work windows/i.test(out) }; });
  ok(extra.details === 1 && extra.open === false && !extra.leak, `${tag}: one closed Details holds the extras (${JSON.stringify(extra)})`);
  /* the first screen: which day needs attention, which site comes first, and why, readable without scrolling */
  const fc = exp.firstCall;
  if (fc) {
    ok(u.call.first && u.call.first.vis && u.call.first.t.includes(fc.day.long), `${tag}: first screen names the day (${u.call.first && u.call.first.t})`);
    ok(u.call.site && u.call.site.vis && u.call.site.t.includes(fc.site ? fc.site.name : "all sites"), `${tag}: first screen names the site to start with (${u.call.site && u.call.site.t})`);
    ok(u.call.why && u.call.why.vis && u.call.why.t.includes(fc.why), `${tag}: first screen says why (${u.call.why && u.call.why.t.slice(0, 90)})`);
    ok(u.call.why && u.call.why.bottom <= u.vh, `${tag}: day, site and why sit within the first screen (bottom ${u.call.why && Math.round(u.call.why.bottom)} of ${u.vh})`);
  } else ok(!u.call.first && !u.call.site, `${tag}: a quiet week names no day or site`);
  ok(exp.gaps.length ? u.call.gaps && u.call.gaps.vis && exp.gaps.every((g) => u.call.gaps.t.includes(g.text)) : !u.call.gaps, `${tag}: rain gaps ${exp.gaps.length ? "listed" : "absent"} (${u.call.gaps ? u.call.gaps.t : "none"})`);
  if (dev === "phone") {
    const sheet = await p.evaluate(() => {
      const m = window.__threats.map, r = m.getContainer().getBoundingClientRect(), top = document.getElementById("txPanel").getBoundingClientRect().top;
      const kids = [...document.getElementById("txWork").children].filter((k) => getComputedStyle(k).display !== "none").map((k) => k.className);
      return { state: document.getElementById("txPanel").dataset.sheet, kids, inView: window.ThreatsWorkCases.SITES.filter((s) => { const q = m.project([s.lon, s.lat]); return q.x > 0 && q.x < r.width && q.y > 0 && q.y + r.top < top - 8; }).length };
    });
    ok(sheet.state === "peek", `${tag}: sheet starts collapsed (${sheet.state})`);
    ok(sheet.kids.length === 1 && /wo-sum/.test(sheet.kids[0]), `${tag}: collapsed sheet shows only the summary (${sheet.kids})`);
    ok(sheet.inView === C.SITES.length, `${tag}: ${sheet.inView}/${C.SITES.length} sites above the sheet`);
    await p.screenshot({ path: path.join(OUT, `${key}-phone-peek.png`) });
    await p.click("#txSheetBtn"); await p.waitForTimeout(600);
    u = await ui();
  }
  ok(u.days.length === 7 && u.days.every((d) => d.vis), `${tag}: 7 visible day rows`);
  ok(JSON.stringify(u.days.map((d) => d.s)) === JSON.stringify(exp.days.map((d) => d.status)), `${tag}: day statuses ${u.days.map((d) => d.s)} vs ${exp.days.map((d) => d.status)}`);
  ok(u.sample, `${tag}: SAMPLE note shown`);
  const sel = u.days.findIndex((d) => d.pressed === "true");
  ok(sel >= 0 && JSON.stringify(u.feats) === JSON.stringify(exp.days[sel].sites.map((x) => x.status)), `${tag}: dots match the selected day (${u.feats})`);
  await p.screenshot({ path: path.join(OUT, `${key}-${dev}.png`) });
  // pick a different day: the dots follow
  const other = exp.days.findIndex((d, i) => i !== sel && JSON.stringify(d.sites.map((x) => x.status)) !== JSON.stringify(exp.days[sel].sites.map((x) => x.status)));
  if (other >= 0) {
    await p.locator("[data-wo-day]").nth(other).click(); await p.waitForTimeout(400);
    u = await ui();
    ok(u.days[other].pressed === "true" && JSON.stringify(u.feats) === JSON.stringify(exp.days[other].sites.map((x) => x.status)), `${tag}: day ${other} recolours the dots (${u.feats})`);
  }
  // Weather details brings the live panel back
  await p.locator(".wo-tab").nth(1).click(); await p.waitForTimeout(400);
  u = await ui();
  ok(u.work === "wx" && u.bodyVis && !u.woVis, `${tag}: Weather details shows the live panel (${u.work}, body ${u.bodyVis})`);
  await ctx.close();
}

(async () => {
  const b = await chromium.launch(process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: "127.0.0.1,localhost" } } : {});
  try { for (const key of Object.keys(C.CASES)) for (const dev of ["desktop", "phone"]) { console.log(`${key} ${dev}`); await one(b, key, dev); } }
  finally { await b.close(); }
  console.log(`${pass}/${pass + fail} work outlook checks passed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
