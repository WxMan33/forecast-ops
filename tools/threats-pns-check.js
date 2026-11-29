/* NWS storm updates (Public Information Statements) on the Threats page, desktop and 390 px phone (sheet open):
     a real tornado survey (NWS Miami, Nov 22, 2026): "NWS confirms EF1 tornado near …", office, event date, statement time,
       preliminary, the link to the statement's text; also for a venue about 30 mi away;
     a first survey statement without a rating (NWS Des Moines, Greenfield, May 22, 2024): no "confirms", the statement's words;
     the revised survey (Update #2, EF4): the newest revision only, saying the first statement gave no rating;
     a snowfall summary (NWS Pittsburgh, Nov 28, 2026): the most near the venue; nothing for a venue without reports nearby;
     an unrelated statement (a NOAA Weather Radio outage): no update, the plain "none" line;
     live CVG: the section answers (updates or "None"), the statements are read from api.weather.gov, no script errors;
   and in every case the section comes after the venue's warning summary. Screenshots of each.
   Usage: node tools/threats-pns-check.js https://<host>[/path] [outDir] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/pns-check");
if (!HOST) { console.error("usage: node tools/threats-pns-check.js https://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const results = []; let fails = 0;
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); if (!ok) fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 900))); };
const passNotice = async (p) => { if (/External Content Notice/.test(await p.title().catch(() => ""))) { await p.getByText("Open the page", { exact: false }).first().click(); await p.waitForLoadState("domcontentloaded"); } };
const read = (p) => p.evaluate(() => {
  const hdr = document.querySelector("[data-pns]"), cards = [...document.querySelectorAll(".px-pns")], all = [...document.querySelectorAll(".tx-panel-body *, #txPanel *")];
  const brief = document.querySelector(".px-brief, .px-olhead"), pos = (el) => (el ? all.indexOf(el) : -1);
  return { header: hdr ? hdr.textContent : null, count: hdr ? +hdr.getAttribute("data-pns") : null, empty: (document.querySelector("[data-pns-empty]") || {}).textContent || null,
    note: (document.querySelector("[data-pns-src]") || {}).textContent || null, afterBrief: !brief || !hdr || pos(hdr) > pos(brief),
    cards: cards.map((c) => ({ type: c.getAttribute("data-pns-card"), tag: (c.querySelector(".tx-kind") || {}).textContent, head: (c.querySelector(".px-pns-h") || {}).textContent,
      facts: (c.querySelector(".px-pns-f") || {}).textContent || "", quote: (c.querySelector(".px-pns-q") || {}).textContent || "", rev: (c.querySelector("[data-pns-rev]") || {}).textContent || "",
      meta: [...c.querySelectorAll(".px-pns-m")].map((m) => m.textContent), link: (c.querySelector(".px-pns-a") || {}).href || null, visible: c.getBoundingClientRect().width > 0 })) };
});
const CASES = [
  { name: "tornado survey (NWS Miami, EF1)", q: "scenario=archive-pns-tornado-survey&scope=venue&avenue=fau", shot: "tornado-survey", test: (r) => {
    const c = r.cards[0] || {}; return r.count === 1 && c.tag === "TORNADO CONFIRMED" && c.head === "NWS confirms EF1 tornado near Boca Raton Equestrian, FL" && /^NWS Miami FL · Event Sat, Nov 21, 2026 · Statement issued /.test(c.meta[0] || "")
      && /Preliminary: subject to change pending NWS final review/.test(c.meta[1] || "") && /p\.php\?pid=202611222309-KMFL-NOUS42-PNSMFL$/.test(c.link || "") && /Peak wind 102 mph · path 7.64 miles · 0 killed, 0 injured · path passes .* of the venue/.test(c.facts); } },
  { name: "tornado survey, venue about 30 mi away", q: "scenario=archive-pns-tornado-survey&scope=venue&avenue=hardrock", shot: "tornado-survey-30mi", test: (r) => r.count === 1 && (r.cards[0] || {}).head === "NWS confirms EF1 tornado near Boca Raton Equestrian, FL" && /path passes 30 miles north of the venue/.test((r.cards[0] || {}).facts) },
  { name: "first survey statement, no rating (NWS Des Moines, Greenfield)", q: "scenario=archive-pns-survey-first&scope=venue&avenue=greenfield", shot: "survey-first", test: (r) => {
    const c = r.cards[0] || {}; return r.count === 1 && c.tag === "DAMAGE SURVEY · NO RATING YET" && c.head === "NWS damage survey: Greenfield Tornado" && !/confirms/i.test(c.head) && /at least EF-3 damage in Greenfield/.test(c.quote) && /^NWS Des Moines IA · Event Tue, May 21, 2024 · Statement issued /.test(c.meta[0] || ""); } },
  { name: "revised survey (Update #2, EF4): the newest revision only", q: "scenario=archive-pns-survey-revised&scope=venue&avenue=greenfield", shot: "survey-revised", test: (r) => {
    const g = r.cards.filter((c) => /Greenfield/.test(c.head) || /Greenfield/.test(c.quote)); const c = g[0] || {};
    return g.length === 1 && r.cards[0] && /Greenfield/.test(r.cards[0].head) && c.tag === "TORNADO CONFIRMED" && c.head === "NWS confirms EF4 tornado near Greenfield, IA" && /^Update #2 · the first statement \(.+\) gave no rating$/.test(c.rev) && /Statement updated /.test(c.meta[0] || "") && /Peak wind 175-185 mph/.test(c.facts) && /5 killed, 35 injured/.test(c.facts); } },
  { name: "snowfall summary (NWS Pittsburgh): the most near the venue", q: "scenario=archive-pns-snowfall&scope=venue&avenue=canaan", shot: "snowfall", test: (r) => {
    const c = r.cards[0] || {}; return r.count === 1 && c.tag === "SNOWFALL REPORTS" && c.head === "NWS snowfall reports: up to 3.6 in within 25 mi" && /^3\.6 in at Davis \(3 mi SE\), WV, \d+ miles? \w+ of the venue · 2 reports within 25 mi · Snowfall reports over the past 24 hours ending at 7 AM Saturday$/.test(c.facts) && /not all are official/.test(c.meta[1] || ""); } },
  { name: "snowfall summary, venue without reports nearby: none", q: "scenario=archive-pns-snowfall&scope=venue&avenue=acrisure", shot: "snowfall-none", test: (r) => r.count === 0 && r.cards.length === 0 && /No NWS damage surveys or snowfall or rainfall summaries near the venue in the last 7 days/.test(r.empty || "") },
  { name: "unrelated statement (weather radio outage): not shown", q: "scenario=archive-pns-unrelated&scope=venue&avenue=macomb", shot: "unrelated", test: (r) => r.count === 0 && r.cards.length === 0 && /No NWS damage surveys/.test(r.empty || "") },
];
(async () => {
  const b = await chromium.launch();
  for (const [dev, opt] of [["desktop", { viewport: { width: 1440, height: 1000 } }], ["phone", { ...devices["iPhone 13"] }]]) {
    for (const c of CASES) {
      const ctx = await b.newContext(opt), p = await ctx.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message));
      await p.goto(HOST + "/threats.html?" + c.q + (dev === "phone" ? "&sheet=open" : ""), { waitUntil: "domcontentloaded", timeout: 60000 }); await passNotice(p);
      await p.waitForFunction(() => document.querySelector("[data-pns]") && !/Checking/.test(document.querySelector("[data-pns]").textContent), null, { timeout: 60000 }).catch(() => {});
      await p.waitForTimeout(1200); const r = await read(p);
      const sec = await p.$("[data-pns]"); if (sec) await sec.scrollIntoViewIfNeeded().catch(() => {}); await p.waitForTimeout(400);
      await p.screenshot({ path: path.join(OUT, `${c.shot}-${dev}.png`) });
      check(`(${dev}) ${c.name}: ${r.cards.map((x) => `[${x.tag}] ${x.head}${x.rev ? " | " + x.rev : ""}`).join(" ; ") || r.empty}`, c.test(r) && r.afterBrief && !errs.length && r.cards.every((x) => x.visible), { r, errs });
      await ctx.close();
    }
    // live: the venue's statements from api.weather.gov (direct where the NWS function lacks the routes)
    const ctx = await b.newContext(opt), p = await ctx.newPage(), errs = [], reqs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("response", (r) => { if (/\/products(\/|$)/.test(r.url())) reqs.push({ url: r.url().replace(/\?.*$/, ""), status: r.status() }); });
    await p.goto(HOST + "/threats.html?lat=39.0446&lon=-84.6723&name=CVG" + (dev === "phone" ? "&sheet=open" : ""), { waitUntil: "domcontentloaded", timeout: 60000 }); await passNotice(p);
    await p.waitForFunction(() => document.querySelector("[data-pns]") && !/Checking/.test(document.querySelector("[data-pns]").textContent), null, { timeout: 120000 }).catch(() => {});
    await p.waitForTimeout(1500); const r = await read(p); const sec = await p.$("[data-pns]"); if (sec) await sec.scrollIntoViewIfNeeded().catch(() => {});
    await p.screenshot({ path: path.join(OUT, `live-cvg-${dev}.png`) });
    const list = reqs.filter((x) => /\/products\/types\/PNS$/.test(x.url)), texts = reqs.filter((x) => !/types/.test(x.url));
    check(`(${dev}) live CVG: header '${r.header}'; ${r.cards.length} card(s) ${r.cards.map((x) => x.head).join(" ; ")}${r.empty ? "; '" + r.empty + "'" : ""}; statement list read ${list.length}x (${[...new Set(list.map((x) => x.status + " " + x.url.replace(/^https:\/\/([^/]+).*$/, "$1")))].join(", ")}), ${texts.length} statement text(s)`,
      r.header && !/Checking|Not responding/.test(r.header) && list.some((x) => x.status === 200) && r.afterBrief && !errs.length, { r, errs, reqs: reqs.slice(0, 20) });
    await ctx.close();
  }
  await b.close();
  fs.writeFileSync(path.join(OUT, "pns-check.json"), JSON.stringify({ host: HOST, at: new Date().toISOString(), results }, null, 1));
  console.log(`${results.length - fails} of ${results.length} passed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
