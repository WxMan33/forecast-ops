/* 7-day outlook day-card and week-headline leads (owner feedback, WxMan33/heads-up#76 comment 7367138044): a day with forecast
   evidence (general thunder, rain/snow chance, a nearby outlook risk, highlights) must not say "No threats expected" / "No significant
   hazards identified" above it. SYNTHETIC outlook results (TEST REPLAY), fed to the page's own card renderer by replacing
   ThreatsOutlook.build after load; the outlook module that builds them has its own unit tests. Desktop and a 390 px phone.
     friday        thunder + rain/snow chance 99% (the reported Friday card)  -> evidence leads; no quiet/negative line
     friday-heavy  the same plus the NWS amount highlight (hl-rain)           -> adds "Locally heavy rain possible"
     nearby        a nearby WPC risk only                                      -> it leads; no quiet line
     official      SPC Slight at the venue + a heavy-rain highlight            -> official chip and headline; no quiet line
     missing       a source not confirmed, nothing else                        -> no reassuring line; "Not confirmed" shows
     quiet         every source answered, nothing at all                       -> "No alerts or outlook risks shown at this venue"
   Usage: node tools/threats-outlook-lead-check.js http://host [outDir] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/outlook-lead-check");
if (!HOST) { console.error("usage: node tools/threats-outlook-lead-check.js http://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "/threats" : "/threats.html";
const CVG = "lat=39.0446&lon=-84.6723&name=" + encodeURIComponent("CVG airport (TEST)");
const FRI = 2; // the card under test: the third day
const I = {
  tstm: { key: "severe", level: 0, text: "Thunderstorms possible", source: "SPC Day 3 (TEST REPLAY)" },
  pop: { key: "precip", level: 0, text: "Rain or snow chance 99%", source: "NWS forecast (TEST REPLAY)" },
  heavy: { key: "hl-rain", level: 0, highlight: true, text: "Heavy rain: about 1.4 in Friday afternoon", source: "NWS forecast (TEST REPLAY)" },
  near: { key: "rain", level: 0, near: true, text: "Nearby: excessive rainfall Marginal (1 of 4), 18 mi NW", source: "WPC Day 3 (TEST REPLAY)" },
  slight: { key: "severe", level: 2, text: "Severe storms: Slight risk (2 of 5)", source: "SPC Day 3 (TEST REPLAY)" },
};
const CASES = {
  friday: { items: [I.tstm, I.pop] }, "friday-heavy": { items: [I.heavy, I.tstm, I.pop] }, nearby: { items: [I.near] },
  official: { items: [I.slight, I.heavy], head: { level: 2, text: "Severe storms: Slight risk (2 of 5)", source: "SPC Day 3 (TEST REPLAY)" } },
  missing: { items: [], unknown: ["SPC Day 3 outlook not confirmed"] }, quiet: { items: [] },
};
const results = []; let fails = 0;
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); if (!ok) fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 600))); };
(async () => {
  const b = await chromium.launch();
  for (const dev of ["desktop", "phone"]) for (const [key, C] of Object.entries(CASES)) {
    const ctx = await b.newContext(dev === "phone" ? { ...devices["iPhone 13"] } : { viewport: { width: 1440, height: 1000 } }), p = await ctx.newPage(), errs = [];
    p.on("pageerror", (e) => errs.push(e.message.slice(0, 160)));
    await p.addInitScript(([C, FRI]) => { try { localStorage.setItem("ops_theme", JSON.stringify("dark")); } catch (e) { /* none */ }
      let ol; Object.defineProperty(window, "ThreatsOutlook", { configurable: true, get: () => ol, set: (v) => { const real = v.build.bind(v);
        v.build = (inp) => { const base = real(inp); const days = base.days.map((d, i) => ({ ...d, items: i === FRI ? C.items.map((x) => ({ ...x })) : [], unknown: i === FRI ? C.unknown || [] : [], limits: [] }));
          const unknown = [...new Set(days.flatMap((d) => d.unknown))], head = C.head ? { ...C.head, when: days[FRI].label } : { level: 0, text: "No significant threats in the next 7 days", when: null, source: null };
          return { ...base, days, unknown, alerts: [], headline: head, highlights: { list: [], notes: [], unchecked: [] } }; }; ol = v; } }); }, [C, FRI]);
    await p.goto(`${HOST}${PAGE}?scenario=live&view=outlook&scope=venue&radar=0&${CVG}&testreplay=outlook-lead-check`, { waitUntil: "domcontentloaded", timeout: 90000 });
    await p.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 90000 }).catch(() => {});
    await p.waitForFunction(() => !!document.querySelector(".px-olhead"), null, { timeout: 60000 }).catch(() => {});
    const r = await p.evaluate(([C, FRI]) => {
      const T = window.__threats; T.S.view = "outlook"; T.drawAll();
      const card = document.querySelectorAll(".px-olday")[FRI], head = document.querySelector(".px-olhead");
      return { label: card ? card.querySelector(".px-olday-h b").textContent : null, card: card ? card.innerText.replace(/\s+/g, " ") : "",
        lead: card ? ((card.querySelector("[data-day-lead]") || {}).textContent || "") : "", leadKind: card ? ((card.querySelector("[data-day-lead]") || { dataset: {} }).dataset.dayLead || "") : "",
        chips: card ? [...card.querySelectorAll(".px-olchip")].map((x) => x.dataset.olKey) : [], unk: card ? ((card.querySelector(".px-olunk") || {}).textContent || "") : "",
        weekLead: head ? head.dataset.lead : "", weekBig: head ? ((head.querySelector(".px-big") || {}).textContent || "") : "", weekSub: head ? [...head.querySelectorAll(".px-sub")].map((x) => x.textContent).join(" | ") : "",
        drawErrors: (T.errors || []).map((e) => String(e.message || e).slice(0, 120)) };
    }, [C, FRI]);
    const card = await p.$$(".px-olday"); if (card[FRI]) { await card[FRI].scrollIntoViewIfNeeded().catch(() => {}); await card[FRI].screenshot({ path: path.join(OUT, `${key}-${dev}-card.png`) }).catch(() => {}); }
    await p.screenshot({ path: path.join(OUT, `${key}-${dev}.png`) }); await ctx.close();
    const NEG = /No threats expected|No significant hazard|No significant threat|No alerts or outlook risks/i, clean = !errs.length && !r.drawErrors.length;
    const tag = `(${dev}) ${key} · ${r.label}: lead '${r.lead}' · week '${r.weekBig}'`;
    if (key === "friday") check(tag, /Rain or snow likely · Thunderstorms possible/.test(r.lead) && !/heavy/i.test(r.lead) && !NEG.test(r.card) && r.weekLead === "forecast" && /Rain or snow likely · Thunderstorms possible/.test(r.weekBig) && !NEG.test(r.weekBig) && clean, r);
    else if (key === "friday-heavy") check(tag, /Locally heavy rain possible/.test(r.lead) && /Thunderstorms possible/.test(r.lead) && !NEG.test(r.card) && clean, r);
    else if (key === "nearby") check(tag, /Nearby: excessive rainfall Marginal/.test(r.lead) && !NEG.test(r.card) && r.weekLead === "forecast" && !NEG.test(r.weekBig) && clean, r);
    else if (key === "official") check(`${tag} · chips ${r.chips.join(",")}`, r.chips.includes("severe") && r.chips.includes("hl-rain") && !NEG.test(r.card) && r.weekLead === "outlook" && /Slight risk/.test(r.weekBig) && clean, r);
    else if (key === "missing") check(`${tag} · '${r.unk}'`, !NEG.test(r.card) && !r.leadKind && /Not confirmed: SPC Day 3 outlook not confirmed/.test(r.unk) && /Outlook not fully confirmed/.test(r.weekBig) && /Not confirmed/.test(r.weekSub) && clean, r);
    else check(tag, r.leadKind === "quiet" && /^No alerts or outlook risks shown at this venue$/.test(r.lead) && /No alerts or outlook risks shown at this venue in the next 7 days/.test(r.weekBig) && clean, r);
  }
  await b.close(); fs.writeFileSync(path.join(OUT, "outlook-lead-check.json"), JSON.stringify({ host: HOST, at: new Date().toISOString(), results }, null, 1));
  console.log(`${results.length - fails} of ${results.length} passed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
