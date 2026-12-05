/* Day-card cues on the compact line (owner, heads-up#76 7430774791): a quiet slate wind cue for a breezy day and a restrained
   fog cue for forecast fog, from the NWS forecast grid's own weather type with its hours. Information only: a cue never sets the
   card's level, and official alerts (Dense Fog Advisory, High Wind Warning) stay their own items above it. The default page
   (no ?ui=compact) is unchanged.
   SYNTHETIC data (TEST REPLAY): the real ILN 35,38 grid of 21Z Dec 3, with Friday Dec 4's hours set per case:
   cloudy · fog (patchy, 3-9 AM) · fog + Dense Fog Advisory · breezy (wind 18, gusts 22) · High Wind Warning (gusts 60).
   Phone and desktop. Usage: node tools/threats-cues-check.js http://host [outDir] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const F = require("../assets/threats-feeds.js");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/cues-check");
if (!HOST) { console.error("usage: node tools/threats-cues-check.js http://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "" : ".html";
const NOW = Date.parse("2026-12-03T22:00:00Z"), H = 3600e3, FRI0 = Date.parse("2026-12-04T05:00:00Z"), FRI = "2026-12-04";
const V = { lat: 39.0446, lon: -84.6723, name: "CVG airport (TEST)" };
const FX = path.join(__dirname, "../tests/fixtures/threats/nws-gridpoints-ILN-35-38-20261203T2100Z.json");
function grid(kind) {
  const g = F.parseGrid(JSON.parse(fs.readFileSync(FX, "utf8")), NOW, 168);
  for (const r of g.rows) { const k = (Date.parse(r.t) - FRI0) / H; if (k < 0 || k >= 24) continue;
    Object.assign(r, { wind: 6, gust: 12, pop: 10, qpf: 0, snow: 0, ice: 0, rh: 80, wx: [] }); // Friday: calm, cloudy, dry
    if (/fog/.test(kind) && k >= 3 && k < 9) r.wx = [{ type: "fog", coverage: "patchy", cov: 1, intensity: null }];
    if (kind === "breezy") Object.assign(r, { wind: k >= 10 && k < 18 ? 18 : 10, gust: k >= 10 && k < 18 ? 22 : 15 });
    if (kind === "hww") Object.assign(r, { wind: 40, gust: k >= 10 && k < 18 ? 60 : 45 }); }
  g.qpf = []; return g;
}
const ALERT = { "fog-dfa": { event: "Dense Fog Advisory", onset: "2026-12-04T07:00:00Z", ends: "2026-12-04T15:00:00Z", senderName: "NWS Wilmington OH (TEST REPLAY)" },
  hww: { event: "High Wind Warning", onset: "2026-12-04T15:00:00Z", ends: "2026-12-04T23:00:00Z", senderName: "NWS Wilmington OH (TEST REPLAY)" } };
function outlookData(kind) {
  const d1 = Date.parse("2026-12-03T12:00:00Z"), vs = (d) => new Date(d1 + (d - 1) * 24 * H).toISOString();
  return { at: new Date(NOW).toISOString(), states: { gauges: "ok", spc: { 1: "ok", 2: "ok", 3: "ok" }, fire: "ok", wssi: "ok", grid: "ok", alerts: "ok" },
    spc: [], spcDayStart: { 1: vs(1), 2: vs(2), 3: vs(3) }, spc48: [4, 5, 6, 7, 8].map((d) => ({ day: d, products: [], status: "ok", validStart: vs(d), validEnd: vs(d + 1) })),
    ero: [1, 2, 3, 4, 5].map((d) => ({ day: d, products: [], validStart: vs(d) })), fire: [], wssi: [], nhc: [], aq: [], gauges: [], alerts: ALERT[kind] ? [ALERT[kind]] : [],
    grid: grid(kind), gridInfo: { office: "ILN", cell: "35,38", updated: "2026-12-03T21:00:28.000Z" }, errors: { alerts: null, grid: null } };
}
let pass = 0, fails = 0;
const check = (name, ok, detail) => { ok ? pass++ : fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 900))); };
const CORS = { "access-control-allow-origin": "*" };
async function open(b, dev, kind, compact) {
  const ctx = await b.newContext(dev === "phone" ? { ...devices["iPhone 13"] } : { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 }), p = await ctx.newPage(), errs = [];
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 200)));
  await p.clock.setFixedTime(NOW);
  const data = outlookData(kind);
  await p.addInitScript(({ data }) => { let tl = null; Object.defineProperty(window, "ThreatsLive", { configurable: true, get: () => tl, set: (v) => { tl = v; if (v) v.outlookFor = async () => JSON.parse(JSON.stringify(data)); } }); }, { data });
  const host = new URL(HOST).host;
  await p.route(/.*/, (r) => { const u = new URL(r.request().url());
    if (u.host === host || /basemaps|openfreemap|cartocdn|protomaps|fonts|glyphs|sprite/.test(u.href)) return r.continue();
    if (/\/alerts\/active/.test(u.pathname)) return r.fulfill({ status: 200, headers: { "content-type": "application/geo+json", ...CORS }, body: '{"type":"FeatureCollection","features":[]}' });
    return r.abort("failed"); });
  await p.goto(`${HOST}/threats${PAGE}?lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}&testreplay=cues-${kind}${compact ? "&ui=compact" : ""}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await p.waitForSelector(`.px-olday[data-ol-day="${FRI}"]`, { timeout: 60000 }).catch(() => {});
  await p.waitForTimeout(1500);
  return { ctx, p, errs };
}
const card = (p) => p.evaluate((d) => { const c = document.querySelector(`.px-olday[data-ol-day="${d}"]`); if (!c) return null;
  return { text: c.textContent, level: (c.querySelector(".px-ollv") || {}).textContent || "", acc: [...c.querySelectorAll(".px-acc")].map((a) => [a.dataset.acc, a.textContent.trim()]),
    chips: [...c.querySelectorAll(".px-olchip")].map((x) => x.textContent.trim()) }; }, FRI);
async function shot(p, dev, kind) { const c = p.locator(`.px-olday[data-ol-day="${FRI}"]`), out = path.join(OUT, `cues-${dev}-${kind}.png`);
  if (!(await c.isVisible().catch(() => false))) { await p.evaluate(() => { const b = document.getElementById("txSheetBtn"); if (b && b.getAttribute("aria-expanded") !== "true") b.click(); }); await p.waitForTimeout(700); } // phone: open the sheet
  await c.scrollIntoViewIfNeeded().catch(() => {}); await p.waitForTimeout(300);
  await c.screenshot({ path: out }).catch(() => p.screenshot({ path: out })); }
(async () => {
  const b = await chromium.launch();
  for (const dev of ["phone", "desktop"]) {
    let r = await open(b, dev, "cloudy", true), c = await card(r.p);
    check(`${dev} cloudy: no fog cue, no wind cue, no level`, c && !c.acc.some(([a]) => a === "fog" || a === "gust") && !/fog|Breezy/i.test(c.text) && !c.level, c); await shot(r.p, dev, "cloudy"); await r.ctx.close();
    r = await open(b, dev, "fog", true); c = await card(r.p);
    check(`${dev} forecast fog: 'Patchy fog 3 AM–9 AM' with the fog accent`, c && c.acc.some(([a, t]) => a === "fog" && /Patchy fog 3 AM–9 AM/.test(t)), c);
    check(`${dev} forecast fog: no level on the card`, c && !c.level && !c.chips.length, c); await shot(r.p, dev, "fog"); await r.ctx.close();
    r = await open(b, dev, "fog-dfa", true); c = await card(r.p);
    check(`${dev} Dense Fog Advisory: its own alert item, and the fog cue separately`, c && c.chips.some((x) => /Dense Fog Advisory/.test(x)) && c.acc.some(([a]) => a === "fog"), c);
    check(`${dev} Dense Fog Advisory: the card's level is the advisory's, not raised by the cue`, c && !!c.level, c); await shot(r.p, dev, "fog-dfa"); await r.ctx.close();
    r = await open(b, dev, "breezy", true); c = await card(r.p);
    check(`${dev} breezy: 'Breezy: wind to 18 mph, gusts to 22 mph' with the slate wind accent`, c && c.acc.some(([a, t]) => a === "gust" && /Breezy: wind to 18 mph, gusts to 22 mph/.test(t)), c);
    check(`${dev} breezy: no level on the card`, c && !c.level && !c.chips.length, c); await shot(r.p, dev, "breezy"); await r.ctx.close();
    r = await open(b, dev, "hww", true); c = await card(r.p);
    check(`${dev} High Wind Warning: its own alert item first; the gust chip as before; no breezy cue`, c && /High Wind Warning/.test(c.chips[0] || "") && c.chips.some((x) => /Gusts to 60 mph/.test(x)) && !/Breezy/.test(c.text), c);
    await shot(r.p, dev, "hww"); check(`${dev} cues: no page errors`, !r.errs.length, r.errs); await r.ctx.close();
    r = await open(b, dev, "fog", false); c = await card(r.p);
    check(`${dev} default page (no ui=compact): unchanged, no fog cue`, c && !/fog/i.test(c.text), c); await r.ctx.close();
  }
  await b.close();
  console.log(`\n${pass} passed, ${fails} failed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
