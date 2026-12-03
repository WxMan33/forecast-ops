/* Data integrity (Phase 3): missing, failed or stale data must never read as "no threat". For each feed, the request fails (network
   abort or HTTP 503) while the rest stays live, and the page is read the way a user reads it: the venue card, the panel, the phone peek
   lines and the source rows. A case FAILS when the page states an absence ("no …", "none", "clear", "not in any …") about that hazard
   without saying the source is unknown/unavailable/not confirmed.
   Usage: node tools/threats-data-integrity-check.js https://<host> [outDir]      ONLY=key1,key2 for a subset */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/integrity-check");
if (!HOST) { console.error("usage: node tools/threats-data-integrity-check.js https://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const CVG = "lat=39.0446&lon=-84.6723&name=" + encodeURIComponent("CVG airport");
/* [key, feed, URL pattern to fail, query, words that would wrongly claim none, how it fails] */
const CASES = [
  ["alerts", "NWS warnings, watches, advisories", /\/alerts\/active/, `scenario=live&scope=venue&${CVG}`, /no (active )?(nws )?(warning|watch|advisor|alert)/i, "abort"],
  ["alerts-503", "NWS warnings (HTTP 503)", /\/alerts\/active/, `scenario=live&scope=venue&${CVG}`, /no (active )?(nws )?(warning|watch|advisor|alert)/i, "503"],
  ["spc-day1", "SPC Day 1 outlook", /day1otlk_cat|spc_day1|outlooks\/spc/, `scenario=live&view=day1&scope=venue&layers=severe&${CVG}`, /no (severe|thunder)[^.]{0,30}(risk|area)|highest: (none|general)|no outlook area/i, "abort"],
  ["spc-all", "SPC Day 1-3 outlooks", /otlk_cat|spc_outlook/, `scenario=live&view=day2&scope=venue&layers=severe&${CVG}`, /no (severe|thunder)[^.]{0,30}(risk|area)|no outlook area/i, "abort"],
  ["ero", "WPC excessive rainfall", /\/wpc\/ero\/|eromap|wpc_precip_hazards/, `scenario=live&view=day1&scope=venue&layers=flood&${CVG}`, /no (excessive )?rain(fall)?[^.]{0,30}(risk|area)|none expected/i, "abort"],
  ["md", "SPC mesoscale discussions", /\/spc\/md|products\/md|spc_mesoscale/, `scenario=live&scope=national&layers=severe&${CVG}`, /no (spc )?mesoscale discussion|no mds?\b|none active/i, "abort"],
  ["reports", "SPC storm reports", /\/spc\/reports|climo\/reports/, `scenario=live&scope=venue&layers=severe&${CVG}`, /no (storm )?reports?/i, "abort"],
  ["wssi", "WPC winter outlook (WSSI)", /wpc_wssi_p/, `scenario=live&view=winter&scope=venue&layers=winter&${CVG}`, /no winter (impact|weather)|less than 5% chance|under 5%/i, "abort"],
  ["fire-outlook", "SPC fire weather outlook", /fire_wx/, `scenario=live&view=fire&scope=venue&layers=fire&${CVG}`, /no (critical |elevated )?fire (weather )?(risk|area)|no fire outlook area/i, "abort"],
  ["nifc", "NIFC wildfires", /WFIGS/, `scenario=live&scope=venue&layers=fire&${CVG}`, /no (active )?(wild)?fires?\b(?! weather)/i, "abort"], // "no active fire weather alerts" is about NWS alerts, not NIFC fires
  ["hms", "NOAA satellite smoke", /\/smoke\/hms|hms_smoke/, `scenario=live&scope=venue&layers=smoke&${CVG}`, /no smoke/i, "abort"],
  ["airnow", "AirNow monitors and forecast", /AirNow|Air%20Now/, `scenario=live&scope=venue&layers=smoke&${CVG}`, /aqi[^.]{0,20}good|no (air quality|aqi) (concern|alert)/i, "abort"],
  ["nhc", "NHC tropical", /NHC_tropical|nhc\.noaa/, `scenario=live&scope=venue&layers=tropical&${CVG}`, /no (tropical|storm|system)s?\b[^.]{0,30}(active|expected|threat)/i, "abort"],
  ["gauges", "NOAA river gauges", /nwps\/v1\/gauges/, `scenario=live&scope=venue&layers=flood&${CVG}`, /no gauges? (near|at)|below flood stage/i, "abort"],
  ["radar", "Radar (IEM MRMS)", /mesonet\.agron\.iastate\.edu\/data\/gis\/images|\/api\/mrms\//, `scenario=live&scope=venue&radar=1&${CVG}`, /no (rain|precipitation|echo)/i, "abort"],
  ["rain-obs", "MRMS rain fallen", /mrms_qpe/, `scenario=live&scope=venue&layers=flood&rain=obs24&${CVG}`, /0\.00 in|less than 0\.01 in[^.]{0,40}fallen/i, "abort"],
  ["rain-fcst", "WPC rain to come", /wpc_qpf/, `scenario=live&scope=venue&layers=flood&rain=fcst1-3&${CVG}`, /less than 0\.01 in[^.]{0,40}come|no rain (expected|to come)/i, "abort"],
  ["nws-point", "NWS forecast for the venue", /\/points\/|gridpoints/, `scenario=live&scope=venue&${CVG}`, /no (heat|wind|gust|rain) (concern|risk)/i, "abort"],
].filter((c) => !process.env.ONLY || process.env.ONLY.split(",").includes(c[0]));
const UNKNOWN = /(unknown|unavailable|not (yet )?(confirmed|responding|available|loaded)|can['’]t (say|confirm)|cannot (say|confirm)|couldn['’]t|failed|not answering|no answer|didn['’]t (load|answer)|retry|retried|status not)/i;
const passNotice = async (p) => { if (/External Content Notice/.test(await p.title().catch(() => ""))) { await Promise.all([p.waitForNavigation({ timeout: 60000 }).catch(() => {}), p.getByText("Open the page", { exact: false }).first().click()]); } };
const results = []; let fails = 0;
(async () => {
  const b = await chromium.launch();
  for (const [key, feed, re, q, claimsNone, how] of CASES) for (const dev of ["desktop", "phone"]) {
    const ctx = await b.newContext(dev === "phone" ? { ...devices["iPhone 13"] } : { viewport: { width: 1440, height: 900 } }), p = await ctx.newPage(), errs = []; let blocked = 0;
    p.on("pageerror", (e) => errs.push(e.message.slice(0, 150)));
    await p.addInitScript(() => { try { localStorage.setItem("ops_theme", JSON.stringify("dark")); } catch (e) { /* none */ } });
    await p.route(re, (r) => { blocked++; return how === "503" ? r.fulfill({ status: 503, headers: { "content-type": "application/json", "access-control-allow-origin": "*" }, body: '{"error":"unavailable"}' }) : r.abort("failed"); });
    let r = null;
    try {
      await p.goto(`${HOST}/threats.html?${q}`, { waitUntil: "domcontentloaded", timeout: 90000 }); await passNotice(p);
      await p.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 90000 }).catch(() => {}); await p.waitForTimeout(15000);
      if (dev === "phone") { const sh = await p.$("#txPeek"); if (sh) { await sh.click().catch(() => {}); await p.waitForTimeout(900); } }
      r = await p.evaluate(() => ({ panel: (document.getElementById("txPanelBody") || {}).innerText || "", peek: ["txPeek1", "txPeek2", "txPeek3"].map((i) => (document.getElementById(i) || {}).textContent || "").join(" · "),
        valid: (document.getElementById("txValid") || {}).textContent || "", chips: (document.getElementById("txChips") || {}).textContent || "",
        bad: [...document.querySelectorAll(".px-src.unavailable, .px-src.stale, .tx-chip.warn")].map((e) => e.innerText.replace(/\s+/g, " ").slice(0, 140)) }));
      await p.screenshot({ path: path.join(OUT, `${key}-${dev}.png`) });
    } catch (e) { r = { error: String(e).slice(0, 200) }; }
    await ctx.close();
    if (r.error) { results.push({ key, dev, feed, ok: false, note: r.error }); fails++; console.log(`ERROR ${key} ${dev}: ${r.error}`); continue; }
    const text = (r.panel + " · " + r.peek + " · " + r.chips).replace(/\s+/g, " ");
    /* sentences that claim none for this hazard, and whether the same sentence (or the page) says the source is unknown */
    const sentences = text.split(/(?<=[.!?·])\s+/).filter((s) => claimsNone.test(s)), unqualified = sentences.filter((s) => !UNKNOWN.test(s));
    const flagged = r.bad.length > 0 || UNKNOWN.test(text);
    const ok = blocked > 0 ? unqualified.length === 0 && flagged : null; // not exercised: the page never asked for this feed
    if (ok === false) fails++;
    results.push({ key, dev, feed, blocked, ok, flagged, unqualified: unqualified.slice(0, 3), sources: r.bad, peek: r.peek.slice(0, 160), errs });
    console.log(`${ok === null ? "SKIP" : ok ? "PASS" : "FAIL"} ${key} ${dev} (${feed}; ${blocked} requests failed): ${ok === false ? "claims none: " + JSON.stringify(unqualified.slice(0, 2)) + (flagged ? "" : " · nothing says the source failed") : flagged ? "flagged: " + (r.bad[0] || "text says unknown") : "not exercised"}`.slice(0, 420));
  }
  await b.close(); fs.writeFileSync(path.join(OUT, "integrity.json"), JSON.stringify({ host: HOST, at: new Date().toISOString(), results }, null, 1));
  console.log(`${results.filter((x) => x.ok).length} passed, ${results.filter((x) => x.ok === false).length} failed, ${results.filter((x) => x.ok === null).length} not exercised`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
