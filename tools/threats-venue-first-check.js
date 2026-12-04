/* Venue first on the 7-day cards and Active now (heads-up#76 7413750224), deterministic, in a browser.
     The clock is held at 2026-12-03 22:00Z (Thursday 5 PM at CVG). The venue's 7-day data is the real ILN 35,38 grid of 21Z Dec 3
     (tests/fixtures/threats/nws-gridpoints-ILN-35-38-20261203T2100Z.json: rain and thunder Friday and Sunday, gusts to 26 mph
     Sunday, Saturday dry) plus synthetic SPC/WPC areas (TEST REPLAY) placed at or near the venue. NWS alerts answer none, or in the
     warning case a synthetic Severe Thunderstorm Warning over the venue and another 10 mi west. Nothing goes to the network.
   Cases (the card under test):
     sunday   Sun Dec 6: at the venue SPC Day 4 15% and WPC Day 4 Marginal; nearby a 30% SPC area and a WPC Moderate (both rank as
              high as or higher than the venue's own); the venue's gusts. The venue's chips and gusts come first, nearby last.
     friday   Fri Dec 4: the grid's rain and thunder, SPC Day 2 thunder at the venue, a Slight risk nearby: the lead is the venue's
              rain and thunder only; the nearby Slight sits in the Nearby group.
     warning  Fri Dec 4 + Active now: a warning in effect at the venue outranks the nearby warning and the nearby outlook.
     nearonly Sat Dec 5: dry at the venue, an Enhanced risk nearby: kept in view, marked "Outside the venue · nearby", no venue
              level on the card, and never "No alerts or outlook risks".
     unknown  Fri Dec 4 with WPC Day 2 failed and a Slight risk nearby: "Not confirmed" stays with the venue, above Nearby.
   Each on desktop (Nearby open) and phone (Nearby collapsed when the venue has content; it opens on tap); sunday and friday also
   in the Overview page's embedded card. Levels: the nearby chips keep their own colour; the card's level is the venue's.
   Usage: node tools/threats-venue-first-check.js http://host [outDir]      ONLY=sunday,friday for a subset
          MAIN=1 on main, which has no site-alert strip or warning lead above the 7 days (beta-only): those two checks are skipped */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const F = require("../assets/threats-feeds.js");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/venue-first-check");
if (!HOST) { console.error("usage: node tools/threats-venue-first-check.js http://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "" : ".html";
const NOW = Date.parse("2026-12-03T22:00:00Z"), H = 3600e3;
const V = { lat: 39.0446, lon: -84.6723, name: "CVG airport (TEST)" };
const FX = path.join(__dirname, "../tests/fixtures/threats/nws-gridpoints-ILN-35-38-20261203T2100Z.json");
const box = (cx, cy, dx, dy) => ({ type: "Polygon", coordinates: [[[cx - dx, cy - dy], [cx + dx, cy - dy], [cx + dx, cy + dy], [cx - dx, cy + dy], [cx - dx, cy - dy]]] });
const AT = box(V.lon, V.lat, 0.6, 0.4), WEST = box(V.lon - 0.85, V.lat, 0.2, 0.3); // WEST: its east edge ~30 mi west of the venue
const DAY = { sunday: "2026-12-06", friday: "2026-12-04", warning: "2026-12-04", nearonly: "2026-12-05", unknown: "2026-12-04" };
function outlookData(kind) {
  const d1 = Date.parse("2026-12-03T12:00:00Z"), vs = (d) => new Date(d1 + (d - 1) * 24 * H).toISOString();
  const spc = [], spc48 = [4, 5, 6, 7, 8].map((d) => ({ day: d, products: [], status: "ok", validStart: vs(d), validEnd: vs(d + 1) })), ero = [1, 2, 3, 4, 5].map((d) => ({ day: d, products: [], validStart: vs(d) }));
  const cat = (day, category, geometry) => spc.push({ id: "test-d" + day + "-" + category + "-" + spc.length, kind: "outlook", program: "spc", family: "severe", day, category, geometry, validStart: vs(day), validEnd: vs(day + 1), title: category + " (TEST REPLAY)" });
  if (kind === "sunday") { spc48[0].products = [{ prob: 15, geometry: AT }, { prob: 30, geometry: WEST }]; ero[3].products = [{ category: "MRGL", geometry: AT }, { category: "MDT", geometry: WEST }]; }
  if (["friday", "warning", "unknown"].includes(kind)) { cat(2, "TSTM", box(V.lon, V.lat, 3, 2)); cat(2, "SLGT", WEST); }
  if (kind === "nearonly") cat(3, "ENH", WEST);
  if (kind === "unknown") ero[1] = { day: 2, failed: true, products: [], validStart: vs(2) };
  const alerts = kind === "warning" ? [{ event: "Severe Thunderstorm Warning", headline: "Severe Thunderstorm Warning (TEST REPLAY)", onset: new Date(NOW - 10 * 60e3).toISOString(), expires: new Date(NOW + 45 * 60e3).toISOString(), ends: new Date(NOW + 45 * 60e3).toISOString(), senderName: "NWS Wilmington OH" }] : [];
  return { at: new Date(NOW).toISOString(),
    states: { gauges: "ok", spc: { 1: "ok", 2: "ok", 3: "ok" }, fire: "ok", wssi: "ok", grid: "ok", alerts: "ok" },
    spc, spcDayStart: { 1: vs(1), 2: vs(2), 3: vs(3) }, spc48, ero, fire: [], wssi: [], nhc: [], aq: [], gauges: [], alerts,
    grid: F.parseGrid(JSON.parse(fs.readFileSync(FX, "utf8")), NOW, 168), gridInfo: { office: "ILN", cell: "35,38", updated: "2026-12-03T21:00:28.000Z" }, errors: { alerts: null, grid: null } };
}
/* NWS alerts for the warning case, in the API's own shape (a saved real warning, re-timed and moved) */
const raw = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "tests", "fixtures", "threats", "nws-archive-kmtr-to-w-0003.json"), "utf8")), f0 = raw.features ? raw.features[0] : raw;
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "+00:00"), vt = (ms) => new Date(ms).toISOString().slice(2, 16).replace(/[-:]/g, "") + "Z";
function warn(etn, geometry, where) {
  const P = JSON.parse(JSON.stringify(f0.properties)), s = NOW - 10 * 60e3, e = NOW + 45 * 60e3; P.id = "urn:test:venue-first:" + etn; P["@id"] = "https://api.weather.gov/alerts/" + P.id;
  P.event = "Severe Thunderstorm Warning"; P.sent = P.effective = P.onset = iso(s); P.expires = P.ends = iso(e); P.senderName = "NWS Wilmington OH"; P.areaDesc = where + " (TEST REPLAY)";
  P.affectedZones = []; P.geocode = { SAME: [], UGC: [] }; P.messageType = "Alert";
  P.parameters = { ...P.parameters, eventEndingTime: [iso(e)], VTEC: ["/O.NEW.KILN.SV.W." + etn + "." + vt(s) + "-" + vt(e) + "/"], tornadoDetection: undefined, maxHailSize: ["1.00"], maxWindGust: ["60 MPH"] };
  P.headline = "Severe Thunderstorm Warning (TEST REPLAY) issued by NWS Wilmington OH"; return { type: "Feature", id: P["@id"], geometry, properties: P };
}
const W_AT = warn("0901", box(V.lon, V.lat, 0.15, 0.12), "the venue"), W_NEAR = warn("0902", box(V.lon - 0.25, V.lat, 0.05, 0.05), "10 mi west");
const results = []; let fails = 0;
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); if (!ok) fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 1400))); };
const CORS = { "access-control-allow-origin": "*" };
async function open(b, dev, kind, embed) {
  const ctx = await b.newContext(dev === "phone" ? { ...devices["iPhone 13"] } : { viewport: { width: 1440, height: 1000 } }), p = await ctx.newPage(), errs = [];
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 200)));
  await p.clock.setFixedTime(NOW);
  const data = outlookData(kind);
  await p.addInitScript(({ data }) => {
    let tl = null; Object.defineProperty(window, "ThreatsLive", { configurable: true, get: () => tl, set: (v) => { tl = v; if (v) v.outlookFor = async () => JSON.parse(JSON.stringify(data)); } });
  }, { data });
  const host = new URL(HOST).host;
  await p.route(/.*/, (r) => { const u = new URL(r.request().url());
    if (u.host === host) return r.continue();
    if (/\/alerts\/active/.test(u.pathname)) { const point = u.searchParams.get("point"), feats = kind !== "warning" ? [] : point ? [W_AT] : [W_AT, W_NEAR]; // NWS's point check answers only what covers the point
      return r.fulfill({ status: 200, headers: { "content-type": "application/geo+json", ...CORS }, body: JSON.stringify({ type: "FeatureCollection", features: feats }) }); }
    return r.abort("failed"); });
  const q = `lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}`;
  await p.goto(embed ? `${HOST}/index${PAGE}?${q}` : `${HOST}/threats${PAGE}?${q}&testreplay=venue-first-${kind}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  let f = p;
  if (embed) { await p.locator("#threatsCard").scrollIntoViewIfNeeded(); await p.waitForFunction(() => { const fr = document.getElementById("txFrame"); return fr && fr.getAttribute("src"); }, null, { timeout: 30000 }); const h = await p.$("#txFrame"); f = await h.contentFrame(); for (let i = 0; i < 40 && !f; i++) { await p.waitForTimeout(250); f = await h.contentFrame(); } }
  await f.waitForSelector(".px-olday", { timeout: 60000 }).catch(() => {});
  if (kind === "warning") await f.waitForSelector('.px-olhead[data-lead="warning"]', { timeout: 30000 }).catch(() => {});
  await f.waitForTimeout(1500);
  return { ctx, p, f, errs };
}
const read = (f, date) => f.evaluate((date) => {
  const day = document.querySelector(`.px-olday[data-ol-day="${date}"]`); if (!day) return { have: false };
  const kids = [...day.children], nb = day.querySelector("[data-ol-nearblock]"), nbIdx = nb ? kids.indexOf(nb) : -1;
  const siteEls = kids.filter((k) => k !== nb && k.matches(".px-olchip, [data-ol-lead], .px-olinfo, .px-olunk"));
  const lastSite = Math.max(-1, ...siteEls.map((k) => kids.indexOf(k)));
  const txt = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
  const outsideNear = siteEls.map(txt).filter((t) => /Nearby/.test(t)).concat(kids.filter((k) => k !== nb && k.matches("[data-ol-near]:not([data-ol-nearsub])")).map(txt));
  return { have: true, nearOnly: day.hasAttribute("data-ol-nearonly"), level: txt(day.querySelector(".px-ollv")), border: getComputedStyle(day).borderLeftColor,
    order: kids.map((k) => k === nb ? "NEAR" : k.matches("[data-ol-nearsub]") ? "sub:" + txt(k) : k.matches(".px-olhl") ? "hl:" + txt(k.querySelector(".px-olchip-text")) : k.matches(".px-olchip") ? "chip:" + txt(k.querySelector(".px-olchip-text")) : k.matches("[data-ol-lead]") ? "lead:" + txt(k) : k.matches(".px-olunk") ? "unk:" + txt(k) : k.matches(".px-olinfo") ? "info:" + txt(k) : k.className),
    lead: txt(day.querySelector(":scope > [data-ol-lead]")), siteBeforeNear: nbIdx < 0 || lastSite < nbIdx, outsideNear,
    nb: nb ? { tag: nb.tagName, open: nb.tagName === "DETAILS" ? nb.open : true, head: txt(nb.querySelector("summary, .px-olnear-h")), chips: [...nb.querySelectorAll(".px-olchip")].map((c) => ({ t: txt(c.querySelector(".px-olchip-text")), c: getComputedStyle(c).borderLeftColor, vis: c.getBoundingClientRect().height > 0 })), text: txt(nb) } : null,
    subs: [...day.querySelectorAll(":scope > [data-ol-nearsub]")].map((k) => ({ t: txt(k), prev: k.previousElementSibling && k.previousElementSibling.matches(".px-olchip:not([data-ol-near])") ? txt(k.previousElementSibling.querySelector(".px-olchip-text")) : null, color: getComputedStyle(k).color, size: parseFloat(getComputedStyle(k).fontSize), dot: getComputedStyle(k.querySelector(".px-olnearsub-dot")).backgroundColor, vis: k.getBoundingClientRect().height > 0, rowVis: !!k.previousElementSibling && k.previousElementSibling.getBoundingClientRect().height > 0 })),
    unkVisible: [...day.querySelectorAll(".px-olunk")].every((u) => u.getBoundingClientRect().height > 0 && !u.closest("details:not([open])")),
    head: txt(document.querySelector(".px-olhead .px-big")), headLead: (document.querySelector(".px-olhead") || {}).dataset ? document.querySelector(".px-olhead").dataset.lead : "",
    strip: [...document.querySelectorAll(".px-sitealerts .px-h")].map(txt),
    stats: [...document.querySelectorAll(".px-brief .px-stat")].map((s) => ({ near: s.classList.contains("near"), t: txt(s.querySelector(".px-stat-h")) })),
    hscroll: document.documentElement.scrollWidth > window.innerWidth + 1 };
}, date);
const RGB = { 1: "rgb(217, 164, 0)", 2: "rgb(232, 116, 42)", 3: "rgb(215, 38, 61)" };
async function verify(kind, dev, s, errs, tag) {
  const base = s.have && !errs.length && !s.hscroll;
  check(`${tag}: card renders, no page errors, no sideways scroll`, base, { errs, hscroll: s.hscroll, have: s.have });
  if (kind === "nearonly") {
    check(`${tag}: nearby-only card keeps the nearby risk in view, marked outside the venue ('${s.nb && s.nb.head}'; ${JSON.stringify(s.nb && s.nb.chips.map((c) => c.t))})`, s.nearOnly && s.nb && s.nb.open && /Outside the venue/.test(s.nb.head) && s.nb.chips.some((c) => /^Nearby: Enhanced/.test(c.t) && c.vis), s);
    check(`${tag}: the card carries no venue level ('${s.level}'), the nearby chip keeps its own colour`, s.level === "Nearby only" && s.nb.chips.every((c) => c.c === RGB[2]), { level: s.level, chips: s.nb && s.nb.chips });
    check(`${tag}: never an all-clear: headline '${s.head}'`, !/No alerts or outlook risks shown at this venue in the next 7 days|No significant threats/.test(s.head), { head: s.head });
    return;
  }
  if (kind === "sunday") { // owner order (heads-up#76 7416947408): site SPC, site WPC, gusts, rain potential; both nearby risks secondary
    const o = s.order.filter((x) => !/^px-olday-h/.test(x));
    const want = [/^chip:Severe storms: 15% chance within 25 miles$/, /^sub:\(Nearby: 30% severe area, \d+ mi west\) SPC Day 4$/, /^chip:Excessive rainfall: Marginal \(1 of 4\)$/, /^sub:\(Nearby: excessive rainfall Moderate \(3 of 4\), \d+ mi west\) WPC Day 4$/, /^info:💨Gusts to 26 mph · 💧Rain · peak precipitation chance \d+%/].concat(process.env.MAIN ? [] : [/^hl:Rain likely for about 18 hours/]); // main has no forecast highlights
    check(`${tag}: Sunday order: site SPC 15% (nearby 30% beneath it), site WPC Marginal (nearby Moderate beneath it), gusts, rain potential, then the rain-timing highlight: ${JSON.stringify(o)}`, want.every((re, i) => re.test(o[i] || "")) && !o.includes("NEAR"), { order: o });
    check(`${tag}: both nearby risks secondary: under their own venue row, smaller muted text, own level colour as a dot, shown whenever its venue row is`, s.subs.length === 2 && s.subs[0].prev === "Severe storms: 15% chance within 25 miles" && s.subs[1].prev === "Excessive rainfall: Marginal (1 of 4)" && s.subs.every((x) => x.vis === x.rowVis && x.size < 14 && x.dot === RGB[2] && x.color !== "rgb(255, 255, 255)" && /^\(Nearby: /.test(x.t)) && !s.outsideNear.length, { subs: s.subs, outsideNear: s.outsideNear });
    check(`${tag}: levels unchanged: card '${s.level}' (the venue's)`, s.level === "Moderate" && s.border === RGB[2], { level: s.level, border: s.border });
    check(`${tag}: headline is the venue's own ('${s.head}')`, !/^Nearby/.test(s.head) && /Severe storms: 15% chance within 25 miles/.test(s.head), { head: s.head });
    return;
  }
  check(`${tag}: venue content first, nearby last: ${JSON.stringify(s.order)}`, s.siteBeforeNear && s.nb && !s.outsideNear.length, { order: s.order, outsideNear: s.outsideNear });
  const wantOpen = dev !== "phone";
  check(`${tag}: Nearby group ${wantOpen ? "open" : "collapsed"} ('${s.nb && s.nb.head}')`, s.nb && s.nb.tag === "DETAILS" && s.nb.open === wantOpen && /^Nearby · outside the venue/.test(s.nb.head), s.nb);
  if (kind === "friday" || kind === "unknown") {
    check(`${tag}: Friday lead is the venue's thunder (SPC) then rain only ('${s.lead}'); the nearby Slight is in the group`, s.lead === "⚡Thunderstorms possible · 💧Rain likely" && /Nearby: Slight risk \(2 of 5\), \d+ mi west/.test(s.nb.text), { lead: s.lead, nb: s.nb });
    check(`${tag}: headline is not the nearby risk ('${s.head}')`, !/^Nearby/.test(s.head), { head: s.head });
  }
  if (kind === "unknown") check(`${tag}: 'Not confirmed' stays with the venue, visible, above Nearby: ${JSON.stringify(s.order)}`, s.unkVisible && s.order.some((o) => /^unk:Not confirmed: WPC Day 2 rainfall outlook not confirmed/.test(o)) && s.order.findIndex((o) => /^unk:/.test(o)) < s.order.indexOf("NEAR"), { order: s.order });
  if (kind === "warning" && !process.env.MAIN) {
    check(`${tag}: the 7-day lead is the warning at the venue ('${s.head}', ${s.headLead})`, s.headLead === "warning" && /Severe Thunderstorm Warning/.test(s.head), { head: s.head, headLead: s.headLead });
    check(`${tag}: site alerts: 'In effect at this site' before 'Nearby': ${JSON.stringify(s.strip)}`, s.strip.length >= 2 && /^In effect at this site/.test(s.strip[0]) && s.strip.findIndex((x) => /^Nearby/.test(x)) > 0, { strip: s.strip });
  }
}
async function activeNow(f) { // the Active now view: the warning at the venue outranks the nearby one
  await f.evaluate(() => { const b = document.querySelector('[data-view-go="active"], [data-view="active"]'); if (b) b.click(); });
  await f.waitForTimeout(1200);
  return f.evaluate(() => ({ stats: [...document.querySelectorAll(".px-brief .px-stat")].map((s) => ({ near: s.classList.contains("near"), t: s.textContent.replace(/\s+/g, " ").trim() })),
    heads: [...document.querySelectorAll("#txPanel .px-h")].map((h) => h.textContent.replace(/\s+/g, " ").trim()) }));
}
(async () => {
  const b = await chromium.launch(), only = (process.env.ONLY || "").split(",").filter(Boolean);
  const kinds = Object.keys(DAY).filter((k) => !only.length || only.includes(k));
  for (const kind of kinds) for (const dev of ["desktop", "phone"]) {
    const { ctx, p, f, errs } = await open(b, dev, kind, false), tag = `(${dev}) ${kind}`;
    if (dev === "phone") { await p.locator("#txPeek").click().catch(() => {}); await p.waitForTimeout(700); }
    const s = await read(f, DAY[kind]);
    await f.locator(`.px-olday[data-ol-day="${DAY[kind]}"]`).scrollIntoViewIfNeeded().catch(() => {}); await p.waitForTimeout(300);
    await p.screenshot({ path: path.join(OUT, `${kind}-${dev}.png`) });
    await verify(kind, dev, s, errs, tag);
    if (dev === "phone" && s.nb && s.nb.tag === "DETAILS") { // collapsed on a phone: one tap opens it, the nearby rows are all there
      await f.locator(`.px-olday[data-ol-day="${DAY[kind]}"] [data-ol-nearblock] > summary`).click();
      const o = await read(f, DAY[kind]); await p.screenshot({ path: path.join(OUT, `${kind}-${dev}-nearby-open.png`) });
      check(`${tag}: tapping 'Nearby' opens it and shows ${o.nb.chips.length} nearby chip(s)`, o.nb.open && o.nb.chips.every((c) => c.vis) && o.nb.text.length > s.nb.head.length, o.nb);
    }
    if (kind === "warning") { const a = await activeNow(f); await p.screenshot({ path: path.join(OUT, `${kind}-${dev}-active-now.png`) });
      const atI = a.stats.findIndex((x) => !x.near && /in effect at the venue/.test(x.t)), nearI = a.stats.findIndex((x) => x.near);
      const hAt = a.heads.findIndex((x) => /^At the venue/.test(x)), hNear = a.heads.findIndex((x) => /^Nearby/.test(x));
      check(`${tag}: Active now: the warning at the venue first (${JSON.stringify(a.stats.map((x) => (x.near ? "near: " : "at: ") + x.t.slice(0, 60)))}), 'At the venue' above 'Nearby' (${JSON.stringify(a.heads.slice(0, 6))})`, atI === 0 && nearI > atI && hAt >= 0 && hNear > hAt, a); }
    await ctx.close();
  }
  for (const kind of ["sunday", "friday"].filter((k) => kinds.includes(k))) for (const dev of ["desktop", "phone"]) {
    const { ctx, p, f, errs } = await open(b, dev, kind, true), s = await read(f, DAY[kind]), tag = `(overview embed, ${dev}) ${kind}`;
    await f.locator(`.px-olday[data-ol-day="${DAY[kind]}"]`).scrollIntoViewIfNeeded().catch(() => {}); await p.waitForTimeout(400);
    await p.locator("#threatsCard").screenshot({ path: path.join(OUT, `${kind}-overview-${dev}.png`) }).catch(() => p.screenshot({ path: path.join(OUT, `${kind}-overview-${dev}.png`) }));
    const src = await p.evaluate(() => document.getElementById("txFrame").getAttribute("src")), js = await f.evaluate(() => [...document.scripts].map((x) => x.getAttribute("src")).filter((x) => /threats(-outlook)?\.js/.test(x || "")));
    check(`${tag}: the embed loads the shared day-card assets (${src}; ${js.join(", ")})`, /threats(\.html)?\?.*embed=1/.test(src) && js.some((x) => /assets\/threats\.js\?v=/.test(x)) && js.some((x) => /assets\/threats-outlook\.js\?v=/.test(x)), { src, js });
    await verify(kind, dev === "phone" && (await f.evaluate(() => matchMedia("(max-width: 760px)").matches)) ? "phone" : "desktop", s, errs, tag);
    await ctx.close();
  }
  await b.close();
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 1));
  console.log(`${results.length - fails} of ${results.length} passed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
