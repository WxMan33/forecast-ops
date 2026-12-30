#!/usr/bin/env node
/* Browser check of the shared hourly grid on deterministic fixtures (tests/fixtures/hourly/harness.html): no network.
   Cases: ordinary, overnight, overlapping concerns, multi-day partly beyond the guidance, DST fall-back, missing data;
   the Event Manager view and the Model Blend view; desktop and phone; dark and light.
   Usage: node tools/hourly-grid-check.js <base URL of the repository root, ending in /> <screenshot dir> */
"use strict";
const { chromium, devices } = require("playwright");
const [base, out] = process.argv.slice(2);
const DESK = { viewport: { width: 1280, height: 900 } }, PHONE = { ...devices["iPhone 13"] };
let failed = 0;
const report = (ok, name, detail) => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"} ${name}: ${detail}`); };
(async () => {
  const browser = await chromium.launch();
  const open = async (dev, query) => {
    const ctx = await browser.newContext(dev), p = await ctx.newPage(), errors = []; p.on("pageerror", (e) => errors.push(e.message));
    await ctx.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (r) => r.abort()); // fixtures only: nothing leaves the machine
    await p.goto(`${base}tests/fixtures/hourly/harness.html?${query}`, { waitUntil: "load" });
    await p.waitForFunction(() => document.body.dataset.ready === "1", null, { timeout: 15000 });
    return { ctx, p, errors };
  };
  /* what the grid shows, read back from the DOM */
  const read = (p) => p.evaluate(() => {
    const hours = [...document.querySelectorAll(".hg-hb")].map((b) => b.innerText.replace(/\s+/g, " ").trim());
    const days = [...document.querySelectorAll(".hg-day")].map((d) => d.innerText.trim());
    const rows = Object.fromEntries([...document.querySelectorAll("tr.hg-row")].map((tr) => [tr.dataset.row, [...tr.querySelectorAll("td")].map((td) => ({ text: td.querySelector(".hg-v").innerText.trim(), state: [...td.classList].find((c) => c.startsWith("hg-s-")).slice(5), tier: ([...td.classList].find((c) => c.startsWith("hg-t-")) || "").slice(5) || null }))]));
    const labels = [...document.querySelectorAll("tr.hg-row th")].map((th) => th.childNodes[0].textContent.trim());
    return { hours, days, rows, labels, detail: document.getElementById("detail").innerText };
  });

  for (const [theme, dev, devName] of [["dark", DESK, "desktop"], ["light", DESK, "desktop"], ["dark", PHONE, "phone"], ["light", PHONE, "phone"]]) {
    const shots = devName === "phone" ? ["overlap", "dst"] : ["overlap", "multiday"];
    /* ---------- ordinary ---------- */
    { const { ctx, p, errors } = await open(dev, `case=ordinary&theme=${theme}`), g = await read(p);
      report(g.hours[0] === "3 PM EST" && g.hours[g.hours.length - 1] === "9 PM" && g.hours.length === 7 && !Object.keys(g.rows).some((k) => k.startsWith("hz-"))
        && g.rows.concern.every((c) => c.state === "clear" && c.text === "–") && g.rows.phase[3].text === "Setup → Gates :30" && !errors.length,
        `ordinary event (${devName}, ${theme}): setup 3 PM to teardown 10 PM is 7 hours; no concern rows; every hour "no concern identified"; gates at 6:30 shown inside the 6 PM hour`,
        `hours ${g.hours.join(", ")} · phase@6PM "${g.rows.phase[3].text}" · concern row ${[...new Set(g.rows.concern.map((c) => c.state))].join("/")}${errors.length ? " · " + errors.join("; ") : ""}`);
      await ctx.close(); }
    /* ---------- overnight ---------- */
    { const { ctx, p, errors } = await open(dev, `case=overnight&theme=${theme}`), g = await read(p);
      const mid = g.hours.indexOf("12 AM");
      report(g.days.length === 2 && mid > 0 && g.rows.phase[g.rows.phase.length - 1].text === "Teardown to :30" && g.rows.phase[3].text === "Setup → Gates :30" && !errors.length,
        `overnight event (${devName}, ${theme}): two local dates, midnight starts the second; gates at :30 and teardown ending at 2:30 sit inside their hours`,
        `days ${g.days.join(" | ")} · 12 AM at column ${mid} · last phase cell "${g.rows.phase[g.rows.phase.length - 1].text}"${errors.length ? " · " + errors.join("; ") : ""}`);
      await ctx.close(); }
    /* ---------- overlapping concerns: tiers come only from the engine ---------- */
    { const { ctx, p, errors } = await open(dev, `case=overlap&theme=${theme}`), g = await read(p);
      const engine = await p.evaluate(() => { const b = window.__brief, S = window.BetaStory, v = window.__view;
        return v.con.rows.filter((r) => r.key !== "lightning").flatMap((r) => r.cells.map((c, i) => { if (c.state !== "concern") return null;
          const ms = v.span[i], lvl = Math.max(0, ...b.phases.filter((ph) => ph.r && ph.startMs < ms + 3600e3 && ph.endMs > ms).map((ph) => ph.levels[r.key] || 0));
          return { want: S.LEVEL_TIER[lvl], got: c.tier }; }).filter(Boolean)); });
      const at = (h) => g.hours.findIndex((x) => x.startsWith(h));
      const concernRows = [g.rows.lightning ? "lightning" : null, ...["wind", "rain"].filter((k) => g.rows[`hz-${k}`])].filter(Boolean);
      const tiersUsed = new Set(Object.values(g.rows).flat().map((c) => c.tier).filter(Boolean));
      report(concernRows.length === 3 && g.rows.concern[at("11 PM")].text.endsWith("×3") && g.rows.lightning[at("11 PM")].tier === "prepare" && g.rows.lightning[at("11 PM")].text === "Elevated" && g.rows.lightning[at("10 PM")].tier === "monitor" && g.rows.lightning[at("10 PM")].text === "Marginal" && g.rows.lightning[at("4 PM")].text === "Low" && g.rows.lightning[at("4 PM")].state === "clear" && Object.keys(g.rows).filter((k) => k.startsWith("hz-")).length === 2 && !g.rows.chance
        && engine.length > 0 && engine.every((x) => x.want === x.got) && [...tiersUsed].every((t) => ["monitor", "prepare", "action"].includes(t)) && !errors.length,
        `overlapping concerns (${devName}, ${theme}): lightning, wind and rain each get a row; 11 PM shows all three; every coloured hour matches the engine's phase level; lightning reads Low / Marginal / Elevated / High from the hour's thunder tier; the ensemble share is not in the event grid`,
        `rows ${concernRows.join(", ")} · 11 PM summary "${g.rows.concern[at("11 PM")].text}" · ${engine.length} coloured hours checked against the engine, ${engine.filter((x) => x.want !== x.got).length} mismatches · tiers ${[...tiersUsed].join(", ")}${errors.length ? " · " + errors.join("; ") : ""}`);
      /* selecting an hour shows its details */
      for(let page=0;page<30&&!(await p.locator('.hg-hb').nth(at("11 PM")).isVisible());page++)await p.locator('[data-hg-next]').click();
      await p.click(`.hg-hb >> nth=${at("11 PM")}`); const d = await p.evaluate(() => ({ t: document.getElementById("detail").innerText, pressed: [...document.querySelectorAll('.hg-hb[aria-pressed="true"]')].map((b) => b.innerText.replace(/\s+/g, " ")) }));
      report(/11 PM/.test(d.t) && /Lightning/.test(d.t) && /Wind/.test(d.t) && /Rain/.test(d.t) && d.pressed.length === 1 && /11 PM/.test(d.pressed[0]),
        `selecting an hour (${devName}, ${theme}) reveals that hour's concerns and why`, `"${d.t.split("\n").slice(0, 2).join(" / ").slice(0, 160)}"`);
      if (shots.includes("overlap")) await p.screenshot({ path: `${out}/hourly-event-overlap-${devName}-${theme}.png`, fullPage: true });
      // Walk every page with real controls: every hour remains reachable without sideways dragging.
      while(await p.locator('[data-hg-prev]').isEnabled())await p.locator('[data-hg-prev]').click();
      const reached=new Set(),heights=[];for(let page=0;page<100;page++){heights.push(await p.locator('.hg-t').evaluate(t=>Math.round(t.getBoundingClientRect().height)));for(const ms of await p.locator('.hg-hours th[data-ms]:not([hidden])').evaluateAll(xs=>xs.map(x=>x.dataset.ms)))reached.add(ms);if(!(await p.locator('[data-hg-next]').isEnabled()))break;await p.locator('[data-hg-next]').click();}
      report(reached.size===g.hours.length,`hour paging (${devName}, ${theme}): every forecast hour remains reachable`,`${reached.size} of ${g.hours.length} hours`);
      report(Math.max(...heights)-Math.min(...heights)<=1,`hour paging (${devName}, ${theme}): the table keeps one height, so the page below never jumps`,`table heights ${[...new Set(heights)].join(', ')} px`);
      /* Every device pages readable hours; no sideways scroller is needed. */
      {const m=await p.evaluate(()=>{const sc=document.querySelector('.hg-scroll');return {scrolls:sc.scrollWidth>sc.clientWidth+1,pageOverflow:document.documentElement.scrollWidth>innerWidth+1,shown:document.querySelectorAll('.hg-hours th[data-ms]:not([hidden])').length}});
       report(!m.scrolls&&!m.pageOverflow&&m.shown>0,`hour pages (${devName}, ${theme}): readable columns without horizontal scrolling`,JSON.stringify(m));}
      await ctx.close(); }
    /* ---------- multi-day, partly beyond the guidance ---------- */
    { const { ctx, p, errors } = await open(dev, `case=multiday&theme=${theme}`), g = await read(p);
      const beyond = g.rows.concern.filter((c) => c.state === "missing"), wrong = g.rows.concern.filter((c, i) => c.state === "clear" && g.rows.temp[i].state === "missing");
      const partial = g.rows.concern.filter((c) => c.state === "partial");
      report(g.days.length === 3 && g.hours.length === 60 && beyond.length > 0 && beyond.every((c) => c.text === "n/a") && !wrong.length && partial.length > 0 && partial.every((c) => c.text === "Limited") && g.rows.temp.filter((c) => c.state === "missing").every((c) => c.text === "No data") && !errors.length,
        `multi-day event (${devName}, ${theme}): 60 hours over three dates; hours beyond the guidance read n/a (never "no concern") and their values "No data"; hours without thunder guidance read Limited`,
        `${g.days.join(" | ")} · ${beyond.length} beyond · ${partial.length} partial · ${wrong.length} missing hours shown as clear${errors.length ? " · " + errors.join("; ") : ""}`);
      if (shots.includes("multiday")) await p.screenshot({ path: `${out}/hourly-event-multiday-${devName}-${theme}.png` });
      await ctx.close(); }
    /* ---------- DST fall-back ---------- */
    { const { ctx, p, errors } = await open(dev, `case=dst&theme=${theme}`), g = await read(p);
      const ones = g.hours.filter((h) => h.startsWith("1 AM"));
      report(ones.length === 2 && ones[0] === "1 AM EDT" && ones[1] === "1 AM EST" && g.hours.length === 7 && g.rows.phase[g.hours.indexOf("1 AM EST")].text === "Event → Teardown :30" && !errors.length,
        `fall-back night (${devName}, ${theme}): both 1 AM hours appear, labelled EDT and EST; the event ends at the second 1:30`,
        `hours ${g.hours.join(", ")} · 1 AM EST phase "${g.rows.phase[g.hours.indexOf("1 AM EST")] && g.rows.phase[g.hours.indexOf("1 AM EST")].text}"${errors.length ? " · " + errors.join("; ") : ""}`);
      if (shots.includes("dst")) await p.screenshot({ path: `${out}/hourly-event-dst-${devName}-${theme}.png` });
      await ctx.close(); }
    /* ---------- missing data ---------- */
    { const { ctx, p, errors } = await open(dev, `case=missing&theme=${theme}`), g = await read(p);
      const i8 = g.hours.indexOf("8 PM"), i9 = g.hours.indexOf("9 PM");
      const valueRows = ["temp", "feel", "pop", "qpf", "wind", "gust"];
      report(valueRows.every((k) => g.rows[k][i8].state === "missing" && g.rows[k][i8].text === "No data") && g.rows.concern[i8].text === "n/a" && g.rows.pop[i9].state === "missing" && g.rows.temp[i9].state === "ok"
        && g.rows.concern[i9].text === "Limited" && g.rows.lightning[i9].text === "Unavail." && g.rows.lightning[i9].state === "missing" && g.rows.lightning[i8].text === "n/a" && !errors.length,
        `missing data (${devName}, ${theme}): a source gap reads "No data" and n/a (never 0 or "no concern"); one missing field stays missing while the rest show; missing lightning guidance reads Unavailable, never Low`,
        `8 PM ${valueRows.map((k) => g.rows[k][i8].text).join(" ")} / concern ${g.rows.concern[i8].text} · 9 PM PoP ${g.rows.pop[i9].text}, temp ${g.rows.temp[i9].text}, concern ${g.rows.concern[i9].text}${errors.length ? " · " + errors.join("; ") : ""}`);
      /* wind: direction before speed; missing direction is the speed alone (never N); calm reads Calm; gusts unchanged;
         on a phone direction stacks above speed and every wind cell keeps one height */
      const i10 = g.hours.indexOf("10 PM"), i11 = g.hours.indexOf("7 PM"), wt = (c) => c.text.replace(/\s+/g, " ").trim();
      const w = await p.evaluate(() => { const tds = [...document.querySelectorAll('tr.hg-row[data-row="wind"] td')].filter((td) => !td.hidden && td.offsetParent);
        return { heights: [...new Set(tds.map((td) => td.offsetHeight))], stacked: tds.filter((td) => td.querySelector(".hg-wd")).map((td) => getComputedStyle(td.querySelector(".hg-ws")).display), label: document.querySelector('tr.hg-row[data-row="wind"] th').innerText.replace(/\s+/g, " ").trim(),
          why10: (document.querySelectorAll('tr.hg-row[data-row="wind"] td')[2] || {}).title || "" }; });
      const firstOk = g.rows.wind.findIndex((c) => c.state === "ok" && /^NW/.test(wt(c)));
      report(firstOk >= 0 && wt(g.rows.wind[firstOk]) === "NW 6" && wt(g.rows.wind[i10]) === "6" && !/^N\b|^N\s/.test(wt(g.rows.wind[i10])) && wt(g.rows.wind[i11]) === "Calm" && wt(g.rows.gust[i10]) === "12"
        && /mph/.test(w.label) && /direction/i.test(w.label) && w.heights.length === 1 && (devName === "phone" ? w.stacked.every((d) => d === "block") : w.stacked.every((d) => d !== "block")) && !errors.length,
        `wind direction (${devName}, ${theme}): "NW 6" before speed, mph in the row label; missing direction shows the speed alone, never north; calm reads Calm; gusts stay separate; ${devName === "phone" ? "direction stacks above speed" : "one line"}; every wind cell the same height`,
        `first "${firstOk >= 0 ? wt(g.rows.wind[firstOk]) : "none"}" · 10 PM "${wt(g.rows.wind[i10])}" · 7 PM "${wt(g.rows.wind[i11])}" · gust 10 PM "${wt(g.rows.gust[i10])}" · label "${w.label}" · heights ${w.heights.join("/")} · display ${[...new Set(w.stacked)].join("/")}`);
      /* screen readers: the wind cell's own visible text ("NW 6"), not an aria-label on a plain span (axe aria-prohibited-attr) */
      const sr = await p.evaluate(() => { const cells = [...document.querySelectorAll('tr.hg-row[data-row="wind"] .hg-wind')]; return { n: cells.length, labelled: cells.filter((c) => c.hasAttribute("aria-label")).length, hidden: cells.filter((c) => c.querySelector('.hg-ws[aria-hidden], .hg-wd:not(.hg-wd-none)[aria-hidden]')).length }; });
      report(sr.n > 0 && !sr.labelled && !sr.hidden, `wind cells (${devName}, ${theme}): screen readers read the shown direction and speed`, JSON.stringify(sr));
      if (devName === "phone") await p.screenshot({ path: `${out}/hourly-event-wind-${devName}-${theme}.png` });
      await ctx.close(); }
    /* ---------- Model Blend view: 24/48/72 hours ---------- */
    for (const hrs of [24, 48, 72]) {
      const { ctx, p, errors } = await open(dev, `case=multiday&view=blend&hours=${hrs}&theme=${theme}&sel=5`), g = await read(p);
      const want = ["Temperature", "Feels like", "Precip chance", "Ensemble ≥0.01″", "Precip amount", "Wind", "Gusts"];
      const ok = g.hours.length === hrs && JSON.stringify(g.labels) === JSON.stringify(want) && /Source \(1\)/i.test(g.detail) && /GFS \(synthetic\)/.test(g.detail) && /hourly PoP/.test(g.detail)
        && g.rows.temp.slice(40).every((c) => c.state === "missing") && !errors.length;
      report(ok, `Model Blend view, next ${hrs} h (${devName}, ${theme}): local time, temperature, feels like, hourly PoP, ensemble threshold probability, amount, wind and gusts; the selected hour lists its sources`,
        `${g.hours.length} hours · rows ${g.labels.join(" | ")} · detail "${g.detail.split("\n")[0]}"${errors.length ? " · " + errors.join("; ") : ""}`);
      if (hrs === 48 && devName === "desktop") await p.screenshot({ path: `${out}/hourly-blend-fixture-${devName}-${theme}.png` });
      await ctx.close();
    }
  }
  await browser.close();
  console.log(failed ? `${failed} check(s) failed` : "all hourly grid checks passed");
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
