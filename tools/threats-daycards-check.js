/* Threat Map day cards (Brad's live feedback, heads-up#76 7925575941), deterministic, in a browser.
   Each day reads in order: the top concern at the venue, then how the day goes when the NWS hourly forecast supports it,
   then a few separate threat rows, each with its official source and valid period. Nearby risks, gust and amount details and
   technical probabilities sit below, in a "More" disclosure. An NWS alert in effect at the venue leads its day and is marked.
   No generic level badge ("LOW") when the top concern already names an official category.
   TEST REPLAY: the clock is held at 2026-12-03 22:00Z (Thursday 5 PM at CVG). The venue's 7-day data is the real ILN 35,38 grid of
   21Z Dec 3 (tests/fixtures/threats/nws-gridpoints-ILN-35-38-20261203T2100Z.json) plus synthetic official products:
     Thu Dec 3: a Wind Advisory over the venue, in effect now until 11 PM;
     Fri Dec 4: SPC Day 2 general thunderstorms over the venue, a Slight risk 40 mi northeast (nearby only), WPC Day 2 Marginal;
     Sat Dec 5: SPC Day 3 Marginal over the venue (the CVG Day 3 case from the feedback).
   Nothing goes to the network. Cards on the standalone page (desktop and phone) and in Overview's embedded panel, dark and light.
   Usage: node tools/threats-daycards-check.js http://host [outDir] [--capture-only] [--prefix=after] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const F = require("../assets/threats-feeds.js");
const args = process.argv.slice(2), pos = args.filter((a) => !a.startsWith("--"));
const HOST = (pos[0] || "").replace(/\/$/, ""), OUT = path.resolve(pos[1] || "docs/threats/daycards-check");
const CAPTURE_ONLY = args.includes("--capture-only"), PREFIX = ((args.find((a) => a.startsWith("--prefix=")) || "").slice(9)) || "after";
if (!HOST) { console.error("usage: node tools/threats-daycards-check.js http://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "" : ".html";
const NOW = Date.parse("2026-12-03T22:00:00Z"), H = 3600e3;
const V = { lat: 39.0446, lon: -84.6723, name: "CVG airport (TEST)" };
const FX = path.join(__dirname, "../tests/fixtures/threats/nws-gridpoints-ILN-35-38-20261203T2100Z.json");
const box = (cx, cy, dx, dy) => ({ type: "Polygon", coordinates: [[[cx - dx, cy - dy], [cx + dx, cy - dy], [cx + dx, cy + dy], [cx - dx, cy + dy], [cx - dx, cy - dy]]] });
const iso = (ms) => new Date(ms).toISOString();
function outlookData() {
  const d1 = Date.parse("2026-12-03T12:00:00Z"), vs = (d) => iso(d1 + (d - 1) * 24 * H);
  const spc = (d, cat, geometry, id) => ({ id, kind: "outlook", program: "spc", family: "severe", day: d, category: cat, geometry, validStart: vs(d), validEnd: vs(d + 1), title: cat + " (TEST REPLAY)" });
  return { at: iso(NOW),
    states: { gauges: "ok", spc: { 1: "ok", 2: "ok", 3: "ok" }, fire: "ok", wssi: "ok", grid: "ok", alerts: "ok" },
    spc: [spc(2, "TSTM", box(V.lon, V.lat, 3, 2), "t-d2-tstm"), spc(2, "MRGL", box(V.lon + 0.75, V.lat + 0.55, 0.6, 0.4), "t-d2-mrgl"), spc(2, "SLGT", box(V.lon + 0.75, V.lat + 0.55, 0.3, 0.2), "t-d2-slgt"),
      spc(3, "TSTM", box(V.lon, V.lat, 4, 3), "t-d3-tstm"), spc(3, "MRGL", box(V.lon, V.lat, 1.5, 1), "t-d3-mrgl")],
    spcDayStart: { 1: vs(1), 2: vs(2), 3: vs(3) },
    spc48: [4, 5, 6, 7, 8].map((d) => ({ day: d, products: [], status: "ok", validStart: vs(d), validEnd: vs(d + 1) })),
    ero: [1, 2, 3, 4, 5].map((d) => ({ day: d, products: d === 2 ? [{ id: "t-ero2", category: "MRGL", geometry: box(V.lon, V.lat, 2, 1.5), validStart: vs(2), validEnd: vs(3) }] : [], validStart: vs(d), validEnd: vs(d + 1) })),
    fire: [], wssi: [], nhc: [], aq: [], gauges: [],
    alerts: [{ event: "Wind Advisory", headline: "Wind Advisory until 11 PM EST (TEST REPLAY)", onset: iso(NOW - 2 * H), effective: iso(NOW - 2 * H), ends: iso(NOW + 6 * H), expires: iso(NOW + 6 * H), senderName: "NWS Wilmington OH (TEST REPLAY)" }],
    grid: F.parseGrid(JSON.parse(fs.readFileSync(FX, "utf8")), NOW, 168), gridInfo: { office: "ILN", cell: "35,38", updated: "2026-12-03T21:00:28.000Z" },
    errors: { alerts: null, grid: null } };
}
const results = []; let fails = 0;
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); if (!ok) fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 900))); };
async function open(b, dev, theme, embed) {
  const ctx = await b.newContext(dev === "phone" ? { ...devices["iPhone 13"] } : { viewport: { width: 1440, height: 1000 } }), p = await ctx.newPage(), errs = [];
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 200)));
  await p.clock.setFixedTime(NOW);
  const data = outlookData();
  await p.addInitScript(({ data, theme }) => {
    try { localStorage.setItem("ops_theme", JSON.stringify(theme)); } catch (e) { /* storage off */ }
    let tl = null; Object.defineProperty(window, "ThreatsLive", { configurable: true, get: () => tl, set: (v) => { tl = v; if (v) v.outlookFor = async () => JSON.parse(JSON.stringify(data)); } });
  }, { data, theme });
  const host = new URL(HOST).host;
  await p.route(/.*/, (r) => { const u = new URL(r.request().url());
    if (u.host === host) return r.continue();
    if (/\/alerts\/active/.test(u.pathname)) return r.fulfill({ status: 200, headers: { "content-type": "application/geo+json", "access-control-allow-origin": "*" }, body: JSON.stringify({ type: "FeatureCollection", features: [] }) });
    return r.abort("failed"); });
  const q = `lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}`;
  await p.goto(embed ? `${HOST}/index${PAGE}?${q}` : `${HOST}/threats${PAGE}?${q}&testreplay=daycards`, { waitUntil: "domcontentloaded", timeout: 60000 });
  let f = p;
  if (embed) { await p.locator("#threatsCard").scrollIntoViewIfNeeded(); await p.waitForFunction(() => { const fr = document.getElementById("txFrame"); return fr && fr.getAttribute("src"); }, null, { timeout: 30000 });
    const h = await p.$("#txFrame"); for (let i = 0; i < 40; i++) { f = await h.contentFrame(); if (f && f.url().includes("threats")) break; await p.waitForTimeout(250); } }
  await f.waitForSelector(".px-olday", { timeout: 60000 }).catch(() => {});
  await f.waitForTimeout(1200);
  return { ctx, p, f, errs };
}
const read = (f) => f.evaluate(() => {
  const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number), [r, g, b] = m.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  /* the colour text sits on: translucent layers (a tinted alert card) composited over what is under them */
  const rgba = (c) => { const n = (c.match(/[\d.]+/g) || []).map(Number); if (/^color\(srgb/.test(c)) return [n[0] * 255, n[1] * 255, n[2] * 255, n.length > 3 ? n[3] : 1]; return [n[0], n[1], n[2], n.length > 3 ? n[3] : 1]; };
  const bgOf = (el) => { const layers = []; for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (!c || c === "transparent") continue; const v = rgba(c); if (!v[3]) continue; layers.push(v); if (v[3] >= 1) break; }
    let out = [255, 255, 255]; if (!layers.length || layers[layers.length - 1][3] < 1) out = rgba(getComputedStyle(document.body).backgroundColor).slice(0, 3);
    for (const v of layers.reverse()) out = out.map((x, i) => x * (1 - v[3]) + v[i] * v[3]); return `rgb(${out.map(Math.round).join(", ")})`; };
  const txt = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
  const days = [...document.querySelectorAll(".px-olday")].map((d) => {
    const top = d.querySelector("[data-ol-top]"), how = d.querySelector("[data-ol-how]"), more = d.querySelector("details.px-olmore");
    const kids = [...d.children].map((k) => k.dataset.olTop !== undefined ? "top" : k.dataset.olHow !== undefined ? "how" : k.classList.contains("px-olrows") ? "rows" : k.tagName === "DETAILS" ? "more" : k.classList.contains("px-olday-h") ? "head" : k.className);
    const visText = [...d.querySelectorAll("*")].filter((e) => !e.matches(".px-olrow-i")).filter((e) => !e.closest("details:not([open]) > :not(summary)") && e.children.length === 0 && e.offsetParent !== null);
    const low = visText.filter((e) => getComputedStyle(e).fontSize && e.textContent.trim().length > 0).map((e) => ({ r: ratio(getComputedStyle(e).color, bgOf(e)), t: e.textContent.trim().slice(0, 30) })).filter((x) => x.r < 4.5);
    return { date: d.dataset.olDay, order: kids, top: txt(top && (top.querySelector(".px-olrow-t") || top.querySelector("[data-ol-lead]") || top)), topSrc: txt(top && top.querySelector(".px-olsrc")), how: txt(how), rows: [...d.querySelectorAll(".px-olrow")].map((r) => ({ t: txt(r.querySelector(".px-olrow-t")), src: txt(r.querySelector(".px-olsrc")) })),
      marks: [...d.querySelectorAll(".px-olrow-i")].map((m) => ({ ch: m.textContent, label: m.getAttribute("aria-label"), role: m.getAttribute("role"), key: (m.closest("[data-ol-key]") || {}).dataset ? m.closest("[data-ol-key]").dataset.olKey : null })),
      more: more ? { open: more.open, text: txt(more) } : null, badge: txt(d.querySelector(".px-ollv")), now: txt(d.querySelector("[data-ol-now]")), alert: d.classList.contains("px-olday-alert"), all: txt(d), lowContrast: low };
  });
  /* Brad (heads-up#76): no emoji anywhere in the 7-day outlook (headline, alert list, every card including the closed "More")
     or the rest of the side panel (status line, notices, Sources), except the one alert marker U+26A0 U+FE0E. Covers pictographs, emoji modifiers, keycaps and flags. */
  const panel = [".px-olhead", ".px-olalert", ".px-oldays", "#txPanel"].flatMap((q) => [...document.querySelectorAll(q)]); // #txPanel: the whole side panel (status line, notices, Sources, everything below the cards)
  const EMO = /[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Emoji_Modifier}\p{Regional_Indicator}\u20E3\uFE0F]/gu;
  const scanOK = ["🌧", "⛈", "❄", "☂", "💧", "⚡", "😷", "✨", "⚠\uFE0F", "⚠"].every((c) => (c.match(EMO) || []).length > 0); // the scan itself sees the old icons
  const emoji = []; for (const el of panel) { const all = el.textContent + " " + [...el.querySelectorAll("[aria-label],[title]")].map((e) => (e.getAttribute("aria-label") || "") + (e.getAttribute("title") || "")).join(" ");
    for (const m of all.replace(/\u26A0\uFE0E/g, "").matchAll(EMO)) emoji.push(m[0] + " U+" + m[0].codePointAt(0).toString(16).toUpperCase()); }
  return { theme: document.documentElement.dataset.theme, days, emoji: [...new Set(emoji)], scanOK, panelParts: [".px-olhead", ".px-oldays"].every((q) => document.querySelector(q)) ? panel.length : 0, head: txt(document.querySelector(".px-olhead .px-big")), hscroll: document.documentElement.scrollWidth > window.innerWidth + 1 };
});
(async () => {
  const b = await chromium.launch();
  const runs = [["desktop", false], ["phone", false], ["desktop", true]];
  for (const [dev, embed] of runs) for (const theme of ["dark", "light"]) {
    const { ctx, p, f, errs } = await open(b, dev, theme, embed), s = await read(f), tag = `(${embed ? "embedded" : dev}, ${theme})`;
    if (dev === "phone" && !embed) { await p.locator("#txPeek").click().catch(() => {}); await p.waitForTimeout(700); }
    for (const [i, date] of ["2026-12-03", "2026-12-04", "2026-12-05"].entries()) {
      await f.locator(`.px-olday[data-ol-day="${date}"]`).scrollIntoViewIfNeeded().catch(() => {}); await p.waitForTimeout(250);
      const file = path.join(OUT, `${PREFIX}-${embed ? "embedded" : dev}-${theme}-${["thu", "fri", "sat"][i]}.png`);
      if (embed) await p.locator("#threatsCard").screenshot({ path: file }).catch(() => p.screenshot({ path: file })); else await p.screenshot({ path: file });
    }
    if (CAPTURE_ONLY) { console.log(tag, "captured", s.days.length, "day cards"); await ctx.close(); continue; }
    const day = (d) => s.days.find((x) => x.date === d) || { order: [], rows: [], all: "" };
    const thu = day("2026-12-03"), fri = day("2026-12-04"), sat = day("2026-12-05");
    check(`${tag}: seven day cards, theme ${s.theme}, no page errors, no horizontal scroll`, s.days.length === 7 && s.theme === theme && !errs.length && !s.hscroll, { n: s.days.length, errs, hscroll: s.hscroll });
    check(`${tag}: every card reads header, top concern, then how the day goes / threat rows, then More (${JSON.stringify(s.days.map((d) => d.order.join(">")))})`,
      s.days.every((d) => d.order[0] === "head" && d.order[1] === "top" && d.order.indexOf("more") < 0 || d.order.indexOf("more") > d.order.indexOf("top")) && s.days.every((d) => { const o = d.order.filter((k) => ["top", "how", "rows"].includes(k)); return o.join() === ["top", "how", "rows"].filter((k) => o.includes(k)).join(); }), s.days.map((d) => d.order));
    check(`${tag}: Thursday leads with the Wind Advisory in effect at the venue ('${thu.top}' · '${thu.now}')`, /^Wind Advisory/.test(thu.top) && /In effect at the venue/.test(thu.now) && thu.alert && /NWS/.test(thu.topSrc) && /until/.test(thu.topSrc), thu);
    check(`${tag}: Saturday's top concern is the SPC Day 3 Marginal at the venue with its source and valid period ('${sat.top}' · '${sat.topSrc}')`, /Marginal risk \(1 of 5\)/.test(sat.top) && /SPC Day 3/.test(sat.topSrc) && /Valid .+→/.test(sat.topSrc), sat);
    check(`${tag}: no generic level badge where the category says it (Sat '${sat.badge}', Fri '${fri.badge}', Thu '${thu.badge}')`, !sat.badge && !fri.badge && !thu.badge, { sat: sat.badge, fri: fri.badge, thu: thu.badge });
    check(`${tag}: Friday leads with the at-site WPC Marginal, not the nearby SPC Slight ('${fri.top}')`, /Excessive rainfall: Marginal \(1 of 4\)/.test(fri.top) && /WPC Day 2/.test(fri.topSrc) && !/Nearby/.test(fri.top), fri);
    check(`${tag}: Friday says how the day goes from the NWS hourly forecast ('${fri.how}')`, /Rain likely/.test(fri.how) && /\d (AM|PM)/.test(fri.how) && /NWS/.test(fri.how), fri.how);
    check(`${tag}: Friday's other threats are separate rows with their sources (${JSON.stringify(fri.rows)})`, fri.rows.some((r) => /Thunderstorms possible/.test(r.t) && /SPC Day 2/.test(r.src)) && fri.rows.every((r) => r.src), fri.rows);
    check(`${tag}: the nearby Slight risk and the technical detail sit in Friday's closed "More" ('${fri.more && fri.more.text.slice(0, 160)}')`, fri.more && !fri.more.open && /Nearby: Slight risk \(2 of 5\)/.test(fri.more.text) && /peak precipitation chance/.test(fri.more.text) && !fri.rows.some((r) => /Nearby/.test(r.t)), fri.more);
    check(`${tag}: no emoji in the side panel or the 7-day outlook except the alert marker (${s.panelParts} parts scanned; found ${JSON.stringify(s.emoji)})`, s.scanOK && s.panelParts >= 2 && !s.emoji.length, s.emoji);
    const marks = s.days.flatMap((d) => d.marks);
    check(`${tag}: the only marker is one text-style ⚠ on NWS alert lines, labelled for screen readers (${JSON.stringify(marks)})`, marks.length >= 1 && marks.every((m) => m.ch === "\u26A0\uFE0E" && m.key === "alert" && m.role === "img" && m.label === "NWS alert") && thu.marks.length === 1, marks);
    check(`${tag}: no visible card text under 4.5:1 (${JSON.stringify(s.days.flatMap((d) => d.lowContrast)).slice(0, 200)})`, s.days.every((d) => !d.lowContrast.length), s.days.flatMap((d) => d.lowContrast));
    await ctx.close();
  }
  await b.close();
  fs.writeFileSync(path.join(OUT, PREFIX + "-results.json"), JSON.stringify(results, null, 1));
  if (CAPTURE_ONLY) return;
  console.log(`${results.length - fails} of ${results.length} passed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
