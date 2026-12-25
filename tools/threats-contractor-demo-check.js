/* Threat Map contractor demo link (heads-up#76 overnight queue 8049670367, item 4): the link a snow-removal or grounds
   contractor opens for snow, freeze and rain day decisions at one public demo point, checked deterministically in a browser.
   The link is the live page with its own parameters, nothing special-cased:
     threats?lat=39.0446&lon=-84.6723&name=Public demo point (CVG area)&layers=winter,flood,heat&scope=venue&view=outlook
   (Winter, Flooding and Heat & cold layers: winter alerts and the WPC winter outlook; flood alerts and WPC excessive
   rainfall; freeze, frost and cold alerts.)
   TEST REPLAY: the clock is held at 2026-12-03 22:00Z (Thursday 5 PM at CVG). The point's 7-day data is the real ILN 35,38
   grid of 21Z Dec 3 (tests/fixtures/threats/nws-gridpoints-ILN-35-38-20261203T2100Z.json) with the next three days'
   weather rewritten: Friday snow (about 4 in), Saturday freezing rain (about 0.2 in of ice), Sunday rain, Monday dry and
   cold (feels like 15°F), Tuesday dry, Wednesday rain; a synthetic Winter Weather Advisory over the point for Friday.
   Nothing goes to the network.
   Cases: week (all sources answer), stale (the NWS grid, NWS alerts and the WPC winter outlook failed: every day says what
   isn't confirmed, no precipitation type and no all-clear). Each on desktop and iPhone 13, dark and light.
   Checks: the venue name and the three layers from the link; Friday snow, Saturday freezing rain, Sunday rain, each with
   its official source; the walk-through stops (refreeze night: Monday cold and dry after Sunday's rain; rain gap: nothing on
   Tuesday between Sunday's and Wednesday's rain); amounts labelled liquid; never "Rain or snow"; the advisory leads its day; the stale case shows
   "not confirmed" lines and no "No alerts or outlook risks" all-clear; no horizontal scroll; no page errors.
   Usage: node tools/threats-contractor-demo-check.js http://host [outDir] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const F = require("../assets/threats-feeds.js");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/contractor-demo-check");
if (!HOST) { console.error("usage: node tools/threats-contractor-demo-check.js http://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const PAGE = /\.(dev|app|com|io)$/.test(new URL(HOST).hostname) ? "" : ".html";
const NOW = Date.parse("2026-12-03T22:00:00Z"), H = 3600e3, FRI0 = Date.parse("2026-12-04T05:00:00Z");
const V = { lat: 39.0446, lon: -84.6723, name: "Public demo point (CVG area)" };
const LINK = `lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}&layers=winter,flood,heat&scope=venue&view=outlook`;
const FX = path.join(__dirname, "../tests/fixtures/threats/nws-gridpoints-ILN-35-38-20261203T2100Z.json");
const iso = (ms) => new Date(ms).toISOString().replace(".000Z", "+00:00");
const at = (h) => iso(FRI0 + h * H);
function grid() {
  const j = JSON.parse(fs.readFileSync(FX, "utf8")), t0 = (v) => Date.parse(v.validTime.split("/")[0]);
  const outside = (v) => t0(v) >= FRI0 + 144 * H || t0(v) + 6 * H <= FRI0 + 1; // Fri–Wed rewritten; Thu on is the real grid
  j.properties.weather.values = [...j.properties.weather.values.filter(outside),
    { validTime: at(0) + "/PT24H", value: [{ weather: "snow", coverage: "likely", intensity: null }] },
    { validTime: at(24) + "/PT24H", value: [{ weather: "freezing_rain", coverage: "likely", intensity: null }] },
    { validTime: at(48) + "/PT24H", value: [{ weather: "rain", coverage: "likely", intensity: null }] },
    { validTime: at(72) + "/PT48H", value: [{ weather: null, coverage: null, intensity: null }] }, // Mon and Tue dry: the gap between rain days
    { validTime: at(120) + "/PT24H", value: [{ weather: "rain", coverage: "likely", intensity: null }] }].sort((x, y) => t0(x) - t0(y));
  j.properties.probabilityOfPrecipitation.values = [...j.properties.probabilityOfPrecipitation.values.filter(outside),
    ...[0, 24, 48, 120].map((h) => ({ validTime: at(h) + "/PT24H", value: 80 })), { validTime: at(72) + "/PT48H", value: 5 }].sort((x, y) => t0(x) - t0(y));
  /* after Sunday's rain, Monday turns cold: feels like 15°F (-9.4 °C) through the day; Tuesday back near 30°F */
  j.properties.apparentTemperature.values = [...j.properties.apparentTemperature.values.filter((v) => t0(v) >= FRI0 + 144 * H || t0(v) + 6 * H <= FRI0 + 72 * H + 1),
    { validTime: at(72) + "/PT24H", value: -9.4 }, { validTime: at(96) + "/PT24H", value: -1.1 }, { validTime: at(120) + "/PT24H", value: 2.2 }].sort((x, y) => t0(x) - t0(y));
  /* air temperature to match: Monday about 21°F (feels like 15°F in the wind), Tuesday about 32°F, Wednesday about 38°F */
  j.properties.temperature.values = [...j.properties.temperature.values.filter((v) => t0(v) >= FRI0 + 144 * H || t0(v) + 6 * H <= FRI0 + 72 * H + 1),
    { validTime: at(72) + "/PT24H", value: -6.1 }, { validTime: at(96) + "/PT24H", value: 0 }, { validTime: at(120) + "/PT24H", value: 3.3 }].sort((x, y) => t0(x) - t0(y));
  j.properties.snowfallAmount = { uom: "wmoUnit:mm", values: [0, 6, 12, 18].map((h) => ({ validTime: at(h) + "/PT6H", value: 25.4 })) };
  j.properties.iceAccumulation = { uom: "wmoUnit:mm", values: [24, 30, 36, 42].map((h) => ({ validTime: at(h) + "/PT6H", value: 1.27 })) };
  return F.parseGrid(j, NOW, 168);
}
function outlookData(kind) {
  const d1 = Date.parse("2026-12-03T12:00:00Z"), vs = (d) => new Date(d1 + (d - 1) * 24 * H).toISOString(), stale = kind === "stale";
  return { at: new Date(NOW).toISOString(),
    states: { gauges: "ok", spc: { 1: "ok", 2: "ok", 3: "ok" }, fire: "ok", wssi: stale ? "failed" : "ok", grid: stale ? "failed" : "ok", alerts: stale ? "failed" : "ok" },
    spc: [], spcDayStart: { 1: vs(1), 2: vs(2), 3: vs(3) },
    spc48: [4, 5, 6, 7, 8].map((d) => ({ day: d, products: [], status: "ok", validStart: vs(d), validEnd: vs(d + 1) })),
    ero: [1, 2, 3, 4, 5].map((d) => ({ day: d, products: [], validStart: vs(d) })), fire: [], wssi: [], nhc: [], aq: [], gauges: [],
    alerts: stale ? [] : [{ event: "Winter Weather Advisory", headline: "Winter Weather Advisory from Friday 1 AM to 7 PM EST (TEST REPLAY)", onset: iso(FRI0 + H), effective: iso(NOW), ends: iso(FRI0 + 19 * H), expires: iso(FRI0 + 19 * H), senderName: "NWS Wilmington OH (TEST REPLAY)" }],
    grid: stale ? null : grid(), gridInfo: stale ? null : { office: "ILN", cell: "35,38", updated: "2026-12-03T21:00:28.000Z" },
    errors: { alerts: stale ? "HTTP 503 (TEST REPLAY)" : null, grid: stale ? "HTTP 503 (TEST REPLAY)" : null } };
}
const results = []; let fails = 0;
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); if (!ok) fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 1200))); };
const CORS = { "access-control-allow-origin": "*" };
async function open(b, dev, theme, kind) {
  const ctx = await b.newContext(dev === "phone" ? { ...devices["iPhone 13"] } : { viewport: { width: 1440, height: 1000 } }), p = await ctx.newPage(), errs = [];
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 200)));
  await p.clock.setFixedTime(NOW);
  const data = outlookData(kind);
  await p.addInitScript(({ data, theme }) => {
    try { localStorage.setItem("ops_theme", JSON.stringify(theme)); } catch (e) { /* storage off */ }
    let tl = null; Object.defineProperty(window, "ThreatsLive", { configurable: true, get: () => tl, set: (v) => { tl = v; if (v) v.outlookFor = async () => JSON.parse(JSON.stringify(data)); } });
  }, { data, theme });
  const host = new URL(HOST).host;
  await p.route(/.*/, (r) => { const u = new URL(r.request().url());
    if (u.host === host) return r.continue();
    if (/\/alerts\/active/.test(u.pathname)) return kind === "stale" ? r.fulfill({ status: 503, headers: CORS, body: "" }) : r.fulfill({ status: 200, headers: { "content-type": "application/geo+json", ...CORS }, body: JSON.stringify({ type: "FeatureCollection", features: [] }) });
    return r.abort("failed"); }); // nothing else leaves the machine
  await p.goto(`${HOST}/threats${PAGE}?${LINK}&testreplay=contractor-${kind}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await p.waitForSelector(".px-olday", { timeout: 20000 }).catch(() => {});
  await p.waitForTimeout(1500);
  if (dev === "phone") { await p.locator("#txPeek").click().catch(() => {}); await p.waitForTimeout(700); }
  return { ctx, p, errs };
}
const read = (p) => p.evaluate(() => {
  const day = (d) => { const el = document.querySelector(`.px-olday[data-ol-day="${d}"]`); if (!el) return null;
    return { lead: ((el.querySelector("[data-ol-lead]") || {}).textContent || "").trim(), info: [...el.querySelectorAll(".px-olinfo")].map((x) => x.textContent), text: el.textContent,
      unk: [...el.querySelectorAll(".px-olunk")].map((x) => x.textContent), alert: el.classList.contains("px-olday-alert") }; };
  const layers = [...document.querySelectorAll("input[data-layer], [data-layer][aria-pressed], [data-layer][aria-checked]")].filter((x) => x.checked || x.getAttribute("aria-pressed") === "true" || x.getAttribute("aria-checked") === "true").map((x) => x.dataset.layer);
  return { theme: document.documentElement.dataset.theme, fri: day("2026-12-04"), sat: day("2026-12-05"), sun: day("2026-12-06"), mon: day("2026-12-07"), tue: day("2026-12-08"), wed: day("2026-12-09"),
    all: [...document.querySelectorAll(".px-olday")].map((x) => x.textContent).join(" | "), head: ((document.querySelector(".px-olhead .px-big") || {}).textContent) || "",
    body: document.body.innerText,
    layers: [...new Set(layers)].sort(), hscroll: document.documentElement.scrollWidth > window.innerWidth + 1, status: ((document.getElementById("txStatusSum") || {}).textContent || "").trim(), peek: ((document.getElementById("txPeek1") || {}).textContent || "").trim() };
});
(async () => {
  const b = await chromium.launch();
  for (const kind of ["week", "stale"]) for (const dev of ["desktop", "phone"]) for (const theme of ["dark", "light"]) {
    const { ctx, p, errs } = await open(b, dev, theme, kind), s = await read(p), tag = `(${dev}, ${theme}) ${kind}`;
    await p.locator('.px-olday[data-ol-day="2026-12-04"]').scrollIntoViewIfNeeded().catch(() => {}); await p.waitForTimeout(300);
    await p.screenshot({ path: path.join(OUT, `${kind}-${dev}-${theme}.png`) });
    const base = s.fri && s.theme === theme && !errs.length && !s.hscroll && !/Rain or snow/.test(s.all);
    check(`${tag}: page loads the link's venue, day cards, no page errors or sideways scroll`, base && s.body.includes(V.name), { errs, hscroll: s.hscroll, theme: s.theme, fri: !!s.fri });
    { const prods = (s.status.match(/(WPC|SPC) [a-z][a-z ]+?(?= ·| Day)/g) || []); check(`${tag}: the status line names each product once ('${s.status}')`, new Set(prods).size === prods.length, { status: s.status }); }
    if (dev === "desktop" && theme === "dark") check(`${tag}: the link's layers are on: ${s.layers.join(",")}`, ["flood", "heat", "winter"].every((k) => s.layers.includes(k)), { layers: s.layers });
    if (kind === "week") {
      const head = (d) => (d ? d.text.slice(0, 90) : "");
      check(`${tag}: Friday leads with the Winter Weather Advisory, then snow ('${head(s.fri)}')`, s.fri && /^Tomorrow.{0,6}Winter Weather Advisory/.test(s.fri.text) && s.fri.info.some((x) => /^Snow · .*liquid \(melted\) · snow about 4\.0 in/.test(x)), s.fri);
      check(`${tag}: Saturday freezing rain with the grid's ice amount ('${head(s.sat)}')`, s.sat && /^Sat, Dec 5.{0,4}Freezing rain likely/.test(s.sat.text) && s.sat.info.some((x) => /^Freezing rain · peak precipitation chance 80% · ice about 0\.20 in/.test(x)), s.sat);
      check(`${tag}: Sunday rain ('${head(s.sun)}')`, s.sun && /^Sun, Dec 6.{0,4}Rain likely/.test(s.sun.text) && s.sun.info.some((x) => /^Rain · peak precipitation chance 80%/.test(x)), s.sun);
      /* walk-through stops (heads-up#76 7935967528): the page states the facts; the crew reads refreeze and the dry gap from them */
      check(`${tag}: refreeze night: after Sunday's rain, Monday feels like 15°F, dry ('${head(s.mon)}')`, s.mon && /^Mon, Dec 7.{0,4}Feels like 15°F/.test(s.mon.text) && !/Snow|Freezing rain|Rain likely|precipitation chance/.test(s.mon.text), s.mon);
      check(`${tag}: rain gap: Tuesday shows nothing between Sunday's and Wednesday's rain ('${head(s.tue)}')`, s.tue && s.tue.lead === "No alerts or outlook risks shown at this venue" && !/Snow|Rain|precipitation chance/.test(s.tue.text)
        && s.wed && /^Wed, Dec 9.{0,4}Rain likely/.test(s.wed.text), { tue: s.tue, wed: s.wed });
      check(`${tag}: the forecast lines name their source (NWS hourly forecast ILN)`, /NWS hourly forecast ILN/.test(s.all), {});
    } else {
      const days = s.all.split(" | ");
      check(`${tag}: stale sources: every day says "Not confirmed" with what failed (${days.length} days)`, days.length >= 7 && days.every((d) => /Not confirmed: WPC winter outlook; NWS forecast for the venue; NWS alerts for the venue/.test(d)), { days: days.map((d) => d.slice(0, 120)) });
      if (dev === "phone") check(`${tag}: the phone summary says the outlook isn't confirmed, not "no significant threat" ('${s.peek}')`, /not fully confirmed/.test(s.peek) && !/no significant threat/i.test(s.peek), { peek: s.peek });
      check(`${tag}: no precipitation type and no all-clear when sources failed`, !/Snow|Freezing rain|Rain likely|precipitation chance/.test(s.all) && !/No alerts or outlook risks shown/.test(s.all + s.head), { head: s.head, all: s.all.slice(0, 300) });
    }
    await ctx.close();
  }
  await b.close();
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 1));
  console.log(`${results.length - fails} of ${results.length} passed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
