/* Real-world threat scenario review (Phase 3): for each hazard, region and failure mode, open the Threats map the way a user would and
   record what it SAYS, not only what it draws: the venue card, the phone peek lines, the map chips, the legend groups, the key strip,
   source warnings, and whether the layer stack holds (fills < radar < political boundaries < roads < outlines). Desktop (1440) and an
   iPhone 13, dark. Writes <out>/<key>-<device>.png and <out>/review.json for a person to judge accuracy.
   Usage: node tools/threats-scenario-review.js https://<host> [outDir]      ONLY=key1,key2 for a subset */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/scenario-review");
if (!HOST) { console.error("usage: node tools/threats-scenario-review.js https://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const CVG = "lat=39.0446&lon=-84.6723&name=" + encodeURIComponent("CVG airport");
/* [key, hazard, region, what it should communicate, query] */
const CASES = [
  // severe
  ["sev-tor-inside", "Severe", "San Francisco Bay", "Tornado warning AT the venue: urgent, unmistakable", "scenario=archive-mtr&avenue=boardwalk"],
  ["sev-svr-inside", "Severe", "Los Angeles", "Severe thunderstorm warning at SoFi", "scenario=archive-lox&avenue=sofi"],
  ["sev-svr-near", "Severe", "Los Angeles", "Second venue: inside or near — distance and direction", "scenario=archive-lox&avenue=lbcc"],
  ["sev-watch-inside", "Severe", "Mid-Atlantic", "Tornado watch covering Lincoln Financial Field", "scenario=archive-ww705&avenue=linc"],
  ["sev-watch-outside", "Severe", "Utah (far from watch)", "Venue far outside any threat: calm, no false alarm", "scenario=archive-ww705&avenue=snowbird"],
  ["sev-reports", "Severe", "Delaware Valley", "Tornado/hail reports near the venue, no active warning", "scenario=archive-reports-delaware&avenue=linc"],
  ["sev-md", "Severe", "Mid-South", "Severe MD: storms may need a watch soon", "scenario=archive-md-severe"],
  ["sev-pns", "Severe", "South Florida", "Confirmed tornado survey near a venue", "scenario=archive-pns-tornado-survey&avenue=hardrock"],
  // simultaneous / overlapping
  ["multi-demo", "Multi", "Ohio Valley + South", "Several warnings, a watch and an MD at once: most urgent first", "scenario=multi"],
  ["overlap-demo", "Multi", "Ohio Valley", "Overlapping warning, watch and MD at the venue", "scenario=overlap"],
  ["quiet-demo", "Quiet", "Ohio Valley", "Nothing active: says so plainly", "scenario=quiet"],
  // flooding
  ["flood-day", "Flooding", "Florida", "Flash flood warnings with gauges and ERO", "scenario=archive-flood-day"],
  ["flood-night", "Flooding", "Florida", "Same event at night: expired/ending warnings handled", "scenario=archive-flood-night"],
  ["flood-md", "Flooding", "Texas/Louisiana", "Heavy-rain MD: flooding risk, not severe storms", "scenario=archive-md-rain&avenue=aac"],
  // winter
  ["winter-advisory", "Winter", "Utah", "Winter weather advisory at the venue", "scenario=archive-winter-advisory"],
  ["winter-warning", "Winter", "Utah", "Upgrade to winter storm warning", "scenario=archive-winter-warning"],
  ["winter-outlook", "Winter", "Utah", "WSSI outlook: chance of impacts", "scenario=archive-winter-outlook"],
  ["winter-md", "Winter", "Midwest", "Winter MD (heavy snow)", "scenario=archive-md-winter&avenue=busch"],
  ["winter-snowfall", "Winter", "Pennsylvania", "Snowfall reports near the venue", "scenario=archive-pns-snowfall&avenue=acrisure"],
  // fire / smoke / AQ
  ["fire-day1", "Fire", "Pacific Northwest", "Extremely critical fire weather at the venue", "scenario=archive-fire-day1"],
  ["fire-warning", "Fire", "Colorado", "Red flag warning", "scenario=archive-fire-warning"],
  ["fire-incidents", "Fire", "Colorado", "Active wildfires near the venue (flames, acres)", "scenario=archive-fire-incidents"],
  ["smoke-chicago", "Smoke/AQ", "Chicago", "Hazardous AQI at the venue under smoke", "scenario=archive-smoke-chicago"],
  ["aq-forecast", "Smoke/AQ", "Northeast", "AirNow AQI forecast", "scenario=archive-smoke-forecast-0714"],
  // tropical / coastal
  ["trop-watch", "Tropical", "Gulf Coast", "Hurricane watch: prepare", "scenario=archive-tropical-watch"],
  ["trop-warning", "Tropical", "Gulf Coast", "Hurricane warning at the venue: act now", "scenario=archive-tropical-warning"],
  ["coastal", "Coastal", "NE Florida", "Coastal flood warning 1 mile from the venue", "scenario=archive-coastal-flagler&avenue=flaglerpier"],
  // failure modes
  ["fail-unavailable", "Failure", "Ohio Valley", "NWS feed unavailable: never shows 'all clear'", "scenario=unavailable"],
  ["fail-expired", "Failure", "Ohio Valley", "Outage while products expire: says they may be gone", "scenario=outage-expired"],
  ["fail-flood-outage", "Failure", "Florida", "Alerts feed fails mid-event: last known, flagged", "scenario=archive-flood-outage"],
  ["fail-md-outage", "Failure", "Mid-South", "MD bulletin unreadable: topic unavailable, no false headline", "scenario=archive-md-outage&avenue=vbc"],
  // live (whatever is happening now)
  ["live-default", "Live", "National, CVG venue", "A fresh visit: radar + alerts; venue status", `scenario=live&${CVG}`],
  ["live-all", "Live", "National", "Every hazard at once (busy map)", `scenario=live&view=active&scope=national&layers=severe,flood,winter,heat,wind,fire,smoke,tropical,coastal&radar=1&${CVG}`],
  ["live-heat-cold", "Heat/Cold", "National", "Heat & cold alerts only (no archived sample exists)", `scenario=live&view=active&scope=national&layers=heat&radar=0&${CVG}`],
  ["live-day1", "Live", "National", "Day 1 outlooks (SPC + WPC)", `scenario=live&view=day1&scope=national&layers=severe,flood&radar=0&${CVG}`],
].filter((c) => !process.env.ONLY || process.env.ONLY.split(",").includes(c[0]));
const DEV = { desktop: { viewport: { width: 1440, height: 900 } }, phone: { ...devices["iPhone 13"] } };
const passNotice = async (p) => { if (/External Content Notice/.test(await p.title().catch(() => ""))) { await Promise.all([p.waitForNavigation({ timeout: 60000 }).catch(() => {}), p.getByText("Open the page", { exact: false }).first().click()]); } };

(async () => {
  const b = await chromium.launch(), out = [];
  for (const [key, hazard, region, expect, q] of CASES) for (const dev of ["desktop", "phone"]) {
    const ctx = await b.newContext(DEV[dev]), p = await ctx.newPage(), errs = [];
    p.on("pageerror", (e) => errs.push("page: " + e.message.slice(0, 160)));
    p.on("console", (m) => { if (m.type() === "error" && /layers\.|expression|style|TypeError|ReferenceError/i.test(m.text())) errs.push("console: " + m.text().split("\n")[0].slice(0, 160)); });
    await p.addInitScript((th) => { try { localStorage.setItem("ops_theme", JSON.stringify(th)); } catch (e) { /* none */ } }, process.env.THEME || "dark");
    let info = null;
    try {
      await p.goto(`${HOST}/threats.html?${q}`, { waitUntil: "domcontentloaded", timeout: 90000 }); await passNotice(p);
      await p.waitForFunction(() => window.__threats && window.__threats.map && window.__threats.map.isStyleLoaded() && !/Loading official feeds/.test(document.body.innerText), null, { timeout: 90000 }).catch(() => {});
      await p.waitForTimeout(q.includes("live") ? 9000 : 6000);
      info = await p.evaluate(() => {
        const T = window.__threats, st = T.map.getStyle(), ids = st.layers.map((l) => l.id), idx = (id) => ids.indexOf(id), src = (l) => st.sources[l.source] || {};
        const ours = (l) => ["geojson", "image"].includes(src(l).type) || l.id === "radar";
        const fills = st.layers.filter((l) => ours(l) && (l.type === "fill" || (l.type === "raster" && l.id !== "radar")) && l.id !== "lakes").map((l) => idx(l.id));
        const bounds = st.layers.filter((l) => l.type === "line" && (/^boundar(y|ies)$/.test(l["source-layer"] || "") || ["hu-state", "cnty-lines"].includes(l.id))).map((l) => idx(l.id));
        const roads = st.layers.filter((l) => !ours(l) && l.type === "line" && /^(roads|transportation)$/.test(l["source-layer"] || "") && !/^aeroway/.test(l.id)).map((l) => idx(l.id));
        const outl = st.layers.filter((l) => ours(l) && l.type === "line" && idx(l.id) < idx("hl") && !["hu-state", "hu-state-case", "cnty-case", "cnty-lines", "states"].includes(l.id)).map((l) => idx(l.id));
        const r = idx("radar"), mx = (a) => (a.length ? Math.max(...a) : -1), mn = (a) => (a.length ? Math.min(...a) : 1e9);
        const stackOk = mx(fills) < mn(bounds) && (r < 0 || (mx(fills) < r && r < mn(bounds))) && (!roads.length || (mx(bounds) < mn(roads) && mx(roads) < mn(outl)));
        const txt = (sel) => (document.querySelector(sel) || {}).innerText || "";
        const site = document.querySelector(".px-sitealerts") || document.querySelector("[data-site]") || document.querySelector("#txPanelBody .px-site");
        const lg = [...document.querySelectorAll("#txLegendBody .lg-h")].map((e) => e.textContent.trim());
        const drawn = ["active", "outlook", "ero", "wssi", "fireo", "inc-pt", "hms", "aqmon", "lsr", "obs", "gauge", "tcone", "two"].reduce((o, s) => { try { const d = T.map.getSource(s) && T.map.getSource(s)._data; o[s] = d && d.features ? d.features.length : 0; } catch (e) { o[s] = "?"; } return o; }, {});
        return { basemap: T.basemap, view: T.S.view, scope: T.S.scope, layers: Object.entries(T.S.layers).filter(([, v]) => v).map(([k]) => k), radar: !!T.S.radar,
          valid: txt("#txValid").replace(/\s+/g, " ").slice(0, 140), key: txt("#txKey").replace(/\s+/g, " ").slice(0, 160), chips: txt("#txChips").replace(/\s+/g, " ").slice(0, 160),
          venueCard: (site ? site.innerText : txt("#txPanelBody")).replace(/\s+/g, " ").slice(0, 420), peek: [txt("#txPeek1"), txt("#txPeek2"), txt("#txPeek3")].map((x) => x.replace(/\s+/g, " ")).filter(Boolean),
          legend: lg, sources: [...document.querySelectorAll(".px-src.stale, .px-src.unavailable, .tx-chip.warn, [data-ptype-fallback]")].map((e) => e.innerText.replace(/\s+/g, " ").slice(0, 120)),
          drawn, stackOk, stack: { fills: fills.length, radar: r >= 0, bounds: bounds.length, roads: roads.length, outlines: outl.length } };
      });
      await p.screenshot({ path: path.join(OUT, `${key}-${dev}.png`) });
    } catch (e) { info = { error: String(e).slice(0, 200) }; }
    out.push({ key, hazard, region, expect, q, dev, ...info, errs });
    console.log(`${key} ${dev}: ${info && info.error ? "ERROR " + info.error : `stack ${info.stackOk ? "ok" : "BROKEN"} · venue: ${(info.venueCard || "").slice(0, 110)}`}${errs.length ? " · ERRS " + errs.length : ""}`);
    await ctx.close();
  }
  await b.close(); fs.writeFileSync(path.join(OUT, "review.json"), JSON.stringify({ host: HOST, at: new Date().toISOString(), cases: out }, null, 1));
  console.log(`${out.filter((x) => !x.error).length} of ${out.length} captured; stack broken in ${out.filter((x) => x.stackOk === false).length}; errors in ${out.filter((x) => x.errs && x.errs.length).length}`);
})().catch((e) => { console.error(e); process.exit(1); });
