/* Layer appearance audit: screenshots of every Threats map layer and the combinations people see, for review side by side.
   Each shot is taken on desktop (1440 px) with the dark and light basemaps and on a 390 px phone (dark), with the Legend open
   on desktop. Archived scenarios replay saved official data (repeatable); "live" shots read today's feeds (whatever weather
   there is at run time). Writes <out>/<key>-<device>-<theme>.png and <out>/shots.json (what each shot shows, what the page
   said it drew). Usage: node tools/threats-layer-audit.js https://<host> [outDir]      ONLY=key1,key2 for a subset */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/layer-audit");
if (!HOST) { console.error("usage: node tools/threats-layer-audit.js https://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const CVG = "lat=39.0446&lon=-84.6723&name=" + encodeURIComponent("CVG airport");
/* [key, what it shows, query] */
const SHOTS = [
  /* live: national outlooks, the case that prompted the audit (Day 2 excessive rainfall over SPC thunder) */
  ["live-day1", "Live · Day 1 · severe + flooding outlooks (SPC categorical, WPC excessive rainfall)", `scenario=live&view=day1&scope=national&layers=severe,flood&radar=0&${CVG}`],
  ["live-day2", "Live · Day 2 · severe + flooding outlooks", `scenario=live&view=day2&scope=national&layers=severe,flood&radar=0&${CVG}`],
  ["live-day3", "Live · Day 3 · severe + flooding outlooks", `scenario=live&view=day3&scope=national&layers=severe,flood&radar=0&${CVG}`],
  ["live-day1-all", "Live · Day 1 · every hazard layer", `scenario=live&view=day1&scope=national&layers=severe,flood,winter,heat,wind,fire,smoke,tropical,coastal&radar=0&${CVG}`],
  ["live-active-default", "Live · Active now · the default (radar + NWS alerts, reports)", `scenario=live&view=active&scope=national&${CVG}`],
  ["live-active-all", "Live · Active now · every hazard + radar", `scenario=live&view=active&scope=national&layers=severe,flood,winter,heat,wind,fire,smoke,tropical,coastal&radar=1&${CVG}`],
  ["live-active-norad", "Live · Active now · alerts without radar", `scenario=live&view=active&scope=national&layers=severe,flood,winter,heat,wind,tropical,coastal&radar=0&${CVG}`],
  ["live-winter", "Live · Winter · 7 days (WSSI)", `scenario=live&view=winter&scope=national&radar=0&${CVG}`],
  ["live-fire", "Live · Fire outlook", `scenario=live&view=fire&scope=national&radar=0&${CVG}`],
  ["live-rain-fcst", "Live · Flooding + rain to come (WPC QPF)", `scenario=live&view=active&scope=national&layers=flood&rain=fcst&radar=0&${CVG}`],
  ["live-rain-obs", "Live · Flooding + rain fallen (MRMS 24 h)", `scenario=live&view=active&scope=national&layers=flood&rain=obs24&radar=0&${CVG}`],
  /* archived: one per hazard, every layer on (the archive default) */
  ["arc-ww705", "Archive · SPC Tornado Watch 705", "scenario=archive-ww705"],
  ["arc-lox", "Archive · NWS severe thunderstorm warning (Los Angeles)", "scenario=archive-lox"],
  ["arc-mtr", "Archive · NWS tornado warning (San Francisco)", "scenario=archive-mtr"],
  ["arc-reports", "Archive · SPC storm reports (Delaware)", "scenario=archive-reports-delaware"],
  ["arc-md-severe", "Archive · SPC mesoscale discussion (severe)", "scenario=archive-md-severe"],
  ["arc-md-winter", "Archive · SPC mesoscale discussion (winter)", "scenario=archive-md-winter"],
  ["arc-flood-day", "Archive · flash flood warnings + ERO + gauges (Florida)", "scenario=archive-flood-day"],
  ["arc-flood-night", "Archive · flooding at night", "scenario=archive-flood-night"],
  ["arc-winter-warning", "Archive · winter storm warning + advisory (Utah)", "scenario=archive-winter-warning"],
  ["arc-winter-outlook", "Archive · winter outlook", "scenario=archive-winter-outlook"],
  ["arc-fire-day1", "Archive · SPC fire weather Day 1", "scenario=archive-fire-day1"],
  ["arc-fire-day4", "Archive · SPC fire weather Day 3-8", "scenario=archive-fire-day4"],
  ["arc-fire-warning", "Archive · red flag warning + fire watch (Colorado)", "scenario=archive-fire-warning"],
  ["arc-fire-incidents", "Archive · wildfire incidents and perimeters", "scenario=archive-fire-incidents"],
  ["arc-smoke-chicago", "Archive · satellite smoke + AirNow monitors (Chicago)", "scenario=archive-smoke-chicago"],
  ["arc-smoke-forecast", "Archive · AirNow forecasts", "scenario=archive-smoke-forecast-0714"],
  ["arc-tropical-warning", "Archive · hurricane warning, cone, watches (Mobile)", "scenario=archive-tropical-warning"],
  ["arc-coastal", "Archive · coastal flood / high surf / rip current (Flagler)", "scenario=archive-coastal-flagler"],
  ["arc-aviation", "Archive · aviation (Chicago)", "scenario=archive-aviation-chicago"],
  ["arc-pns-tornado", "Archive · NWS tornado damage survey", "scenario=archive-pns-tornado-survey"],
  ["arc-pns-snowfall", "Archive · NWS snowfall reports", "scenario=archive-pns-snowfall"],
  /* demo combinations: overlapping and many alerts */
  ["demo-overlap", "Demo · overlapping warnings, watches and advisories", "scenario=overlap"],
  ["demo-multi", "Demo · many alerts at once", "scenario=multi"],
].filter((s) => !process.env.ONLY || process.env.ONLY.split(",").includes(s[0]));
const DEV = { desktop: { viewport: { width: 1440, height: 900 } }, phone: { ...devices["iPhone 13"] } };
const passNotice = async (p) => { if (/External Content Notice/.test(await p.title().catch(() => ""))) { await Promise.all([p.waitForNavigation({ timeout: 60000 }).catch(() => {}), p.getByText("Open the page", { exact: false }).first().click()]); } };

(async () => {
  const b = await chromium.launch(), out = [];
  for (const [key, title, q] of SHOTS) for (const [dev, theme] of [["desktop", "dark"], ["desktop", "light"], ["phone", "dark"]]) {
    const ctx = await b.newContext(DEV[dev]), p = await ctx.newPage(), errs = [];
    p.on("pageerror", (e) => errs.push(e.message));
    p.on("console", (m) => { if (m.type() === "error" && /layers\.|expression|style/i.test(m.text())) errs.push("style: " + m.text().split("\n")[0]); }); // MapLibre reports a rejected layer style on the console
    await p.addInitScript((th) => { try { localStorage.setItem("ops_theme", JSON.stringify(th)); } catch (e) { /* none */ } }, theme);
    try {
      await p.goto(`${HOST}/threats.html?${q}`, { waitUntil: "domcontentloaded", timeout: 90000 }); await passNotice(p);
      await p.waitForFunction(() => window.__threats && window.__threats.S && document.querySelector("#txMap canvas, .maplibregl-canvas"), null, { timeout: 90000 }).catch(() => {});
      await p.waitForTimeout(q.includes("live") ? 9000 : 6000);
      if (dev === "desktop") { await p.evaluate(() => { const d = document.getElementById("txLegend"); if (d) d.open = true; }); await p.waitForTimeout(800); }
      const info = await p.evaluate(() => { const T = window.__threats, m = T && T.map, st = m && m.getStyle(); const vis = st ? st.layers.filter((l) => (!l.layout || l.layout.visibility !== "none") && l.source && l.source !== "carto" && !/^(water|land|road|place|boundary|building|park|aeroway|landuse|waterway|poi|housenumber|transportation)/.test(l.id)).map((l) => l.id) : [];
        const lg = document.querySelector(".tx-legend, #txLegend"); return { layers: Object.entries(T.S.layers).filter(([, v]) => v).map(([k]) => k), radar: !!T.S.radar, view: T.S.view, drawn: vis.length, ids: vis.slice(0, 80), legendRows: lg ? lg.querySelectorAll(".lg-row, .lg-band, .lg-ptrow").length : 0 }; }).catch((e) => ({ error: String(e) }));
      const file = `${key}-${dev}-${theme}.png`; await p.screenshot({ path: path.join(OUT, file) });
      out.push({ key, title, dev, theme, file, q, ...info, errs });
      console.log(`${key} ${dev} ${theme}: ${info.drawn} drawn layers, legend rows ${info.legendRows}${errs.length ? " ERRORS " + errs.join(" | ").slice(0, 200) : ""}`);
    } catch (e) { out.push({ key, title, dev, theme, error: String(e).slice(0, 300) }); console.log(`${key} ${dev} ${theme}: FAILED ${String(e).slice(0, 200)}`); }
    await ctx.close();
  }
  await b.close();
  fs.writeFileSync(path.join(OUT, "shots.json"), JSON.stringify({ host: HOST, at: new Date().toISOString(), shots: out }, null, 1));
  console.log(`${out.filter((s) => !s.error).length} of ${out.length} shots taken`);
})().catch((e) => { console.error(e); process.exit(1); });
