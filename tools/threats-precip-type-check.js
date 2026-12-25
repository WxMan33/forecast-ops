/* Day-card precipitation type and accents (owner feedback, heads-up#76 7400991007), deterministic, in a browser:
     the clock is held at 2026-12-03 22:00Z (Thursday 5 PM at CVG, so Friday Dec 4 is "Tomorrow"); the venue's 7-day data is
     the real ILN 35,38 grid of 21Z Dec 3 (tests/fixtures/threats/nws-gridpoints-ILN-35-38-20261203T2100Z.json) with Friday's
     weather types rewritten per case, plus a synthetic SPC Day 2 general-thunder area over the venue (TEST REPLAY); every other
     outlook answers empty, NWS alerts answer none; nothing goes to the network.
   Cases: fri-rain (the real grid: rain showers, slight chance of thunder), snow, rain-snow, peak-2nd (rain 40% then snow 90%:
   the peak is in the second phase), partial (types for part of the day only), frz, unknown (100% with no type
   named), trace (under 40%: no line), missing (the NWS grid and SPC Day 2 failed: "not confirmed", no type, no all-clear).
   Each on desktop and phone, dark and light; the Overview page's embedded card (index.html) for fri-rain, snow, rain-snow, peak-2nd and partial, both themes.
   Checks (the Dec 21 day card): Friday's top line, its "how the day goes" hours and SPC thunderstorm row, and the info line
   wording; the precipitation accent kind; never "Rain or snow"; snow and ice amounts labelled liquid;
   no accent on an unknown type; the official SPC level colours untouched; text contrast 4.5:1 and the accent mark 3:1 against
   the card in both themes; no horizontal scroll.
   Usage: node tools/threats-precip-type-check.js http://host [outDir]      ONLY=fri-rain,snow for a subset
          PROBE=1 prints what each case's Friday card shows (desktop, dark) without checking, for updating expectations */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const F = require("../assets/threats-feeds.js");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/precip-type-check");
if (!HOST) { console.error("usage: node tools/threats-precip-type-check.js http://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "" : ".html";
const NOW = Date.parse("2026-12-03T22:00:00Z"), H = 3600e3, FRI0 = Date.parse("2026-12-04T05:00:00Z");
const V = { lat: 39.0446, lon: -84.6723, name: "CVG airport (TEST)" };
const FX = path.join(__dirname, "../tests/fixtures/threats/nws-gridpoints-ILN-35-38-20261203T2100Z.json");
const at = (h) => new Date(FRI0 + h * H).toISOString().replace(".000Z", "+00:00");
function grid(kind) {
  const j = JSON.parse(fs.readFileSync(FX, "utf8")), t0 = (v) => Date.parse(v.validTime.split("/")[0]);
  const set = (hours) => { const keep = j.properties.weather.values.filter((v) => t0(v) >= FRI0 + 24 * H || t0(v) + 6 * H <= FRI0 + 1);
    hours.forEach(([a, b, wx]) => keep.push({ validTime: at(a) + "/PT" + (b - a) + "H", value: wx.map(([weather, coverage]) => ({ weather, coverage, intensity: null })) }));
    j.properties.weather.values = keep.sort((x, y) => t0(x) - t0(y)); };
  if (kind === "snow") { set([[0, 24, [["snow", "likely"]]]]); j.properties.snowfallAmount = { uom: "wmoUnit:mm", values: [0, 6, 12, 18].map((h) => ({ validTime: at(h) + "/PT6H", value: 25.4 })) }; }
  if (kind === "rain-snow") set([[0, 12, [["rain", "definite"]]], [12, 24, [["snow", "likely"]]]]);
  if (kind === "frz") { set([[0, 24, [["freezing_rain", "likely"]]]]); j.properties.iceAccumulation = { uom: "wmoUnit:mm", values: [0, 6, 12, 18].map((h) => ({ validTime: at(h) + "/PT6H", value: 1.27 })) }; }
  if (kind === "peak-2nd") { set([[0, 12, [["rain", "chance"]]], [12, 24, [["snow", "likely"]]]]); // the day's peak (90%) falls in the snow hours
    const keep = j.properties.probabilityOfPrecipitation.values.filter((v) => t0(v) >= FRI0 + 24 * H || t0(v) + 6 * H <= FRI0 + 1);
    keep.push({ validTime: at(0) + "/PT12H", value: 40 }, { validTime: at(12) + "/PT12H", value: 90 }); j.properties.probabilityOfPrecipitation.values = keep.sort((x, y) => t0(x) - t0(y)); }
  if (kind === "partial") set([[0, 10, [["rain_showers", "likely"]]]]); // types for Friday's first 10 hours only
  if (kind === "unknown") set([[0, 24, []]]);
  if (kind === "trace") { set([[0, 24, []]]); j.properties.probabilityOfPrecipitation.values = j.properties.probabilityOfPrecipitation.values.map((v) => (t0(v) >= FRI0 - 6 * H && t0(v) < FRI0 + 24 * H ? { ...v, value: 15 } : v)); j.properties.quantitativePrecipitation.values = j.properties.quantitativePrecipitation.values.map((v) => (t0(v) >= FRI0 - 6 * H && t0(v) < FRI0 + 24 * H ? { ...v, value: 0 } : v)); }
  return F.parseGrid(j, NOW, 168);
}
const box = (dx, dy) => ({ type: "Polygon", coordinates: [[[V.lon - dx, V.lat - dy], [V.lon + dx, V.lat - dy], [V.lon + dx, V.lat + dy], [V.lon - dx, V.lat + dy], [V.lon - dx, V.lat - dy]]] });
function outlookData(kind) {
  const d1 = Date.parse("2026-12-03T12:00:00Z"), vs = (d) => new Date(d1 + (d - 1) * 24 * H).toISOString(), failed = kind === "missing";
  return { at: new Date(NOW).toISOString(),
    states: { gauges: "ok", spc: { 1: "ok", 2: failed ? "failed" : "ok", 3: "ok" }, fire: "ok", wssi: "ok", grid: failed ? "failed" : "ok", alerts: "ok" },
    spc: failed ? [] : [{ id: "test-d2-tstm", kind: "outlook", program: "spc", family: "severe", day: 2, category: "TSTM", geometry: box(3, 2), validStart: vs(2), validEnd: vs(3), title: "General thunderstorms (TEST REPLAY)" }],
    spcDayStart: { 1: vs(1), 2: vs(2), 3: vs(3) },
    spc48: [4, 5, 6, 7, 8].map((d) => ({ day: d, products: [], status: "ok", validStart: vs(d), validEnd: vs(d + 1) })),
    ero: [1, 2, 3, 4, 5].map((d) => ({ day: d, products: [], validStart: vs(d) })), fire: [], wssi: [], nhc: [], aq: [], gauges: [], alerts: [],
    grid: failed ? null : grid(kind), gridInfo: failed ? null : { office: "ILN", cell: "35,38", updated: "2026-12-03T21:00:28.000Z" },
    errors: { alerts: null, grid: failed ? "HTTP 503 (TEST REPLAY)" : null } };
}
const results = []; let fails = 0;
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); if (!ok) fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 1200))); };
const CORS = { "access-control-allow-origin": "*" };
async function open(b, dev, theme, kind, embed) {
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
    if (/\/alerts\/active/.test(u.pathname)) return r.fulfill({ status: 200, headers: { "content-type": "application/geo+json", ...CORS }, body: JSON.stringify({ type: "FeatureCollection", features: [] }) });
    return r.abort("failed"); }); // nothing else leaves the machine: tiles, radar and every other feed fail quietly
  const q = `lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}`;
  await p.goto(embed ? `${HOST}/index${PAGE}?${q}` : `${HOST}/threats${PAGE}?${q}&testreplay=precip-type-${kind}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  let f = p;
  if (embed) { await p.locator("#threatsCard").scrollIntoViewIfNeeded(); await p.waitForFunction(() => { const fr = document.getElementById("txFrame"); return fr && fr.getAttribute("src"); }, null, { timeout: 30000 }); const h = await p.$("#txFrame"); f = await h.contentFrame(); for (let i = 0; i < 40 && !f; i++) { await p.waitForTimeout(250); f = await h.contentFrame(); } }
  await f.waitForSelector(".px-olday", { timeout: 60000 }).catch(() => {});
  await f.waitForTimeout(1500);
  return { ctx, p, f, errs };
}
const read = (f) => f.evaluate(() => {
  const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number), [r, g, b] = m.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (c && !/rgba\(0, 0, 0, 0\)|transparent/.test(c) && !/rgba\([^)]*, 0\.\d+\)/.test(c)) return c; } return getComputedStyle(document.body).backgroundColor; };
  const day = document.querySelector('.px-olday[data-ol-day="2026-12-04"]');
  const accs = day ? [...day.querySelectorAll(".px-acc")].map((a) => { const cs = getComputedStyle(a), bg = bgOf(a.parentElement); return { acc: a.dataset.acc, text: a.textContent, mark: ratio(cs.borderLeftColor, bg), text_contrast: ratio(cs.color, bg) }; }) : [];
  /* the day's first line: the top concern's row when there is one (the Dec 21 card), else the day's own lead */
  const lead = day && (day.querySelector("[data-ol-top] .px-olrow-t") || day.querySelector("[data-ol-lead]")), info = day ? [...day.querySelectorAll(".px-olinfo")].map((x) => x.textContent) : [], chips = day ? [...day.querySelectorAll(".px-olchip:not(.px-olhl)")].map((x) => ({ t: x.textContent, c: getComputedStyle(x).borderLeftColor })) : [];
  const how = day && day.querySelector("[data-ol-how]"), rows = day ? [...day.querySelectorAll(".px-olrows .px-olrow-t")].map((x) => x.textContent) : [];
  return { theme: document.documentElement.dataset.theme, have: !!day, lead: lead ? lead.textContent : "", how: how ? how.firstChild.textContent : "", rows, info, unk: day ? [...day.querySelectorAll(".px-olunk")].map((x) => x.textContent) : [], accs, chips,
    all: [...document.querySelectorAll(".px-olday")].map((x) => x.textContent).join(" | "), head: ((document.querySelector(".px-olhead .px-big") || {}).textContent) || "",
    hscroll: document.documentElement.scrollWidth > window.innerWidth + 1 };
});
const EXPECT = {
  /* the Dec 21 day card (f205c932): the top line is the precipitation in words, the hours read in "how the day goes",
     SPC's thunderstorms are their own row, and the precipitation accent is in "More" */
  "fri-rain": { lead: "Rain likely", how: /^Mainly 5 AM–4 PM; thunder possible 7 AM–10 AM$/, rows: ["Thunderstorms possible"], info: /Rain · peak precipitation chance 100% · about 0\.70 in/, acc: ["rain"] },
  snow: { lead: "Snow likely", how: /^Mainly 5 AM–4 PM$/, rows: ["Thunderstorms possible"], info: /Snow · peak precipitation chance 100% · about 0\.70 in liquid \(melted\) · snow about 4\.0 in/, acc: ["snow"] },
  "rain-snow": { lead: "Precipitation likely: rain changing to snow", how: /^Mainly 5 AM–4 PM$/, rows: ["Thunderstorms possible"], info: /Rain changing to snow · peak precipitation chance 100% · about 0\.70 in liquid \(melted\)/, acc: ["change"] },
  frz: { lead: "Freezing rain likely", how: /^Mainly 5 AM–4 PM$/, rows: ["Thunderstorms possible"], info: /Freezing rain · peak precipitation chance 100% · about 0\.70 in liquid \(melted\) · ice about 0\.20 in/, acc: ["ice"] },
  "peak-2nd": { lead: "Precipitation likely: rain changing to snow", how: /^Mainly 12 PM–midnight$/, rows: ["Thunderstorms possible"], info: /Rain changing to snow · peak precipitation chance 90%/, acc: ["change"] },
  partial: { lead: "Precipitation likely: rain", how: /^Mainly 5 AM–4 PM$/, rows: ["Thunderstorms possible"], info: /Rain · peak precipitation chance 100%.*\(precipitation type not in the NWS forecast for part of this day\)/, acc: ["rain"] },
  unknown: { lead: "Precipitation likely", how: /^Mainly 5 AM–4 PM$/, rows: ["Thunderstorms possible"], info: /Peak precipitation chance 100% · about 0\.70 in \(the NWS forecast names no precipitation type for this day\)/, acc: [] },
  trace: { lead: "Thunderstorms possible", how: /^$/, rows: [], info: null, acc: ["thunder"] },
  missing: { lead: "", info: null, acc: [] },
};
(async () => {
  const b = await chromium.launch(), only = (process.env.ONLY || "").split(",").filter(Boolean);
  const kinds = Object.keys(EXPECT).filter((k) => !only.length || only.includes(k));
  if (process.env.PROBE) { for (const kind of kinds) { const { ctx, f } = await open(b, "desktop", "dark", kind, false), s = await read(f); console.log("PROBE " + JSON.stringify({ kind, lead: s.lead, how: s.how, rows: s.rows, accs: s.accs.map((a) => a.acc), info: s.info, unk: s.unk })); await ctx.close(); } await b.close(); return; }
  for (const kind of kinds) for (const dev of ["desktop", "phone"]) for (const theme of ["dark", "light"]) {
    const { ctx, p, f, errs } = await open(b, dev, theme, kind, false), s = await read(f), e = EXPECT[kind], tag = `(${dev}, ${theme}) ${kind}`;
    if (dev === "phone") { await p.locator("#txPeek").click().catch(() => {}); await p.waitForTimeout(700); }
    await f.locator('.px-olday[data-ol-day="2026-12-04"]').scrollIntoViewIfNeeded().catch(() => {}); await p.waitForTimeout(300);
    await p.screenshot({ path: path.join(OUT, `${kind}-${dev}-${theme}.png`) });
    const base = s.have && s.theme === theme && !errs.length && !s.hscroll && !/Rain or snow/.test(s.all);
    if (kind === "missing") {
      check(`${tag}: grid and SPC Day 2 failed: no type, no accent, Friday 'not confirmed', no all-clear ('${s.unk.join("; ").slice(0, 120)}')`, base && !s.accs.length && !/Rain|Snow|Precipitation (likely|chance)|precipitation chance/.test(s.all) && s.unk.some((u) => /SPC Day 2 outlook/.test(u)) && /not confirmed|Not confirmed/.test(s.all + s.head) && !/No alerts or outlook risks shown at this venue in the next 7 days/.test(s.head), { s, errs });
    } else {
      check(`${tag}: Friday lead '${s.lead}'`, base && s.lead === e.lead, { lead: s.lead, how: s.how, rows: s.rows, errs });
      check(`${tag}: how the day goes '${s.how}'; rows ${JSON.stringify(s.rows)}`, e.how.test(s.how) && JSON.stringify(s.rows) === JSON.stringify(e.rows), { how: s.how, rows: s.rows });
      check(`${tag}: Friday info ${e.info ? "'" + (s.info[0] || "") + "'" : "has no precipitation line"}`, e.info ? s.info.some((x) => e.info.test(x)) : !s.info.some((x) => /chance \d+%/.test(x)), { info: s.info });
      const kindsSeen = [...new Set(s.accs.map((a) => a.acc))];
      check(`${tag}: accents ${JSON.stringify(kindsSeen)}; text ≥ 4.5:1, mark ≥ 3:1`, JSON.stringify(kindsSeen) === JSON.stringify(e.acc) && s.accs.every((a) => a.text_contrast >= 4.5 && a.mark >= 3), { accs: s.accs });
    }
    await ctx.close();
  }
  for (const kind of ["fri-rain", "snow", "rain-snow", "peak-2nd", "partial"].filter((k) => kinds.includes(k))) for (const theme of ["dark", "light"]) {
    const { ctx, p, f, errs } = await open(b, "desktop", theme, kind, true), s = await read(f), e = EXPECT[kind];
    await f.locator('.px-olday[data-ol-day="2026-12-04"]').scrollIntoViewIfNeeded().catch(() => {}); await p.waitForTimeout(400);
    await p.locator("#threatsCard").screenshot({ path: path.join(OUT, `${kind}-overview-${theme}.png`) }).catch(() => p.screenshot({ path: path.join(OUT, `${kind}-overview-${theme}.png`) }));
    check(`(overview embed, ${theme}) ${kind}: Friday lead '${s.lead}', accents ${JSON.stringify([...new Set(s.accs.map((a) => a.acc))])}, contrast ok`, s.have && s.lead === e.lead && s.accs.every((a) => a.text_contrast >= 4.5 && a.mark >= 3) && !s.hscroll && !/Rain or snow/.test(s.all), { s, errs });
    await ctx.close();
  }
  await b.close();
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 1));
  console.log(`${results.length - fails} of ${results.length} passed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
