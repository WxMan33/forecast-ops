/* Sleet and freezing rain in Precipitation type (HRRR ice over MRMS echo) on a hosted Threats page, from archived data.
   Case: Nov 25, 2026 22:20Z, eastern Missouri and southern Illinois (the MD 2465 storm's onset). The page clock is set 3 minutes
   after the scan so it is drawn as current, and the page reads:
     MRMS reflectivity   IEM archive lcref_202611252220 (as the live lcref.png/.wld/.json)
     MRMS PrecipFlag     IEM mtarchive PrecipFlag 20261125-222000 (through the page's /api/mrms forwarder)
     HRRR refp           IEM archive, the 20Z run's 135-minute frame (valid 22:15Z), as the live refp_0000.json / refp_0135.*;
                         a 20Z run at 22:20Z matches IEM's usual two-hour delay
   In this frame HRRR has ice pellets (sleet) under MRMS echo near St. Louis and none of its freezing rain falls under an echo, so
   the browser check sees sleet only; freezing rain is covered by the unit tests (tests/threats-radar.test.js).
   Checked on desktop (dark and light basemaps) and a 390 px phone: precipitation type is drawn with the HRRR frame (run 20:00Z,
   valid 22:15Z, 135 min); a tile the page drew is pixel for pixel the tile this script renders from the same files with the same
   code (sleet pixels purple, the rest exactly as without HRRR); sleet/mix and freezing-rain rows in the legend with the palette's
   colours; the legend note names the HRRR run and valid time; the map credit names HRRR; lines and alert outlines above radar.
   Then HRRR not answering (refp 503): precipitation type still drawn, identical to the no-HRRR render, and the legend says sleet
   and freezing rain are unavailable.
   Usage: node tools/threats-ice-check.js https://<host> [outDir]          (files downloaded from IEM at run time) */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path"), zlib = require("zlib"), { execFileSync } = require("child_process");
const RD = require("../assets/threats-radar.js");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/ice-check");
if (!HOST) { console.error("usage: node tools/threats-ice-check.js https://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const UA = "(forecast-ops, github.com/WxMan33/forecast-ops)";
const download = (u) => execFileSync("curl", ["-sSf", "--max-time", "90", "-A", UA, u], { maxBuffer: 64 * 1048576 });
const inflate = async (z) => new Uint8Array(zlib.inflateSync(Buffer.from(z)));
const results = []; let fails = 0;
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); if (!ok) fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 900))); };
const passNotice = async (p) => { if (/External Content Notice/.test(await p.title().catch(() => ""))) { await Promise.all([p.waitForNavigation({ timeout: 60000 }).catch(() => {}), p.getByText("Open the page", { exact: false }).first().click()]); } };
const DEVICES = { desktop: { viewport: { width: 1440, height: 900 } }, phone: { ...devices["iPhone 13"] } };
const SCAN = "2026-11-25T22:20:00Z", INIT = "2026-11-25T20:00:00Z", VALID = "2026-11-25T22:15:00Z", CENTER = [-90.3, 37.9], ZOOM = 7;
const F = {
  png: download("https://mesonet.agron.iastate.edu/archive/data/2026/11/25/GIS/mrms/lcref_202611252220.png"),
  wld: download("https://mesonet.agron.iastate.edu/archive/data/2026/11/25/GIS/mrms/lcref_202611252220.wld"),
  json: JSON.stringify({ meta: { product: "lcref", units: "0.5 dBZ", start_valid: SCAN, end_valid: SCAN } }),
  pf: download("https://mtarchive.geol.iastate.edu/2026/11/25/mrms/ncep/PrecipFlag/PrecipFlag_00.00_20261125-222000.grib2.gz"),
  hpng: download("https://mesonet.agron.iastate.edu/archive/data/2026/11/25/GIS/hrrr/20/refp_0135.png"),
  hwld: download("https://mesonet.agron.iastate.edu/archive/data/2026/11/25/GIS/hrrr/20/refp_0135.wld"),
};
const tileXY = (lon, lat, z) => { const n = 2 ** z, x = Math.floor(((lon + 180) / 360) * n), r = (lat * Math.PI) / 180, y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n); return [x, y]; };
const TILE = [8, ...tileXY(-90.5, 37.5, 8)]; // 8/63/99: about 5,900 sleet pixels in this frame

/* the tile this script expects, from the same files with the same code the page's worker runs */
let ex = null;
async function expected(theme) {
  if (!ex) { const g = Object.assign(await RD.decodeIndexedPng(new Uint8Array(F.png), inflate), RD.parseWorldFile(F.wld.toString()));
    const f = RD.parsePrecipFlag(new Uint8Array(zlib.gunzipSync(F.pf))), q = await RD.decodeIndexedPng(f.png, inflate);
    const h = Object.assign(await RD.decodeIndexedPng(new Uint8Array(F.hpng), inflate), RD.parseWorldFile(F.hwld.toString()));
    ex = { g, q, cls: RD.ptypeClasses(f.scaling), lut: RD.palette(g.alpha, RD.THRESHOLD, RD.DEFAULT_PALETTE, "rain"), snow: RD.snowPalette(g.alpha, RD.THRESHOLD, RD.DEFAULT_PALETTE),
      ice: { grid: h, sleet: RD.icePalette(g.alpha, RD.THRESHOLD, "SLEET_MIX"), fzra: RD.icePalette(g.alpha, RD.THRESHOLD, "FREEZING_RAIN") } }; }
  const pat = { hatch: RD.HATCH[theme] }, [z, x, y] = TILE;
  return { withIce: RD.renderPtypeTile(ex.g, ex.lut, ex.snow, ex.q, ex.cls, z, x, y, 256, pat, ex.ice), without: RD.renderPtypeTile(ex.g, ex.lut, ex.snow, ex.q, ex.cls, z, x, y, 256, pat) };
}

async function open(b, dev, { theme = "dark", hrrrDown = false } = {}) {
  const ctx = await b.newContext(DEVICES[dev]), p = await ctx.newPage(), errs = [], asked = [];
  p.on("pageerror", (e) => errs.push(e.message));
  await p.clock.setFixedTime(new Date(Date.parse(SCAN) + 3 * 60e3));
  await p.addInitScript((th) => { try { if (sessionStorage.getItem("__icecheck")) return; sessionStorage.setItem("__icecheck", "1");
    localStorage.setItem("tx_radar_mode", "ptype"); localStorage.setItem("tx_radar_opacity", "0.7"); localStorage.setItem("ops_theme", JSON.stringify(th)); } catch (e) { /* none */ } }, theme);
  const ok = (body, type) => ({ status: 200, headers: { "content-type": type, "access-control-allow-origin": "*" }, body });
  await p.route(/mrms\/lcref\.png/, (r) => r.fulfill(ok(F.png, "image/png")));
  await p.route(/mrms\/lcref\.wld/, (r) => r.fulfill(ok(F.wld, "text/plain")));
  await p.route(/mrms\/lcref\.json/, (r) => r.fulfill(ok(F.json, "application/json")));
  await p.route(/\/api\/mrms\/precipflag\/(at\/|latest)/, (r) => r.fulfill(ok(F.pf, "application/gzip")));
  await p.route(/\/api\/mrms\/precipflag\/time/, (r) => r.fulfill(ok(JSON.stringify({ product: "PrecipFlag", scan: SCAN, fetchedAt: SCAN }), "application/json")));
  await p.route(/hrrr\/refp_\d{4}\./, (r) => { const u = r.request().url(), m = /refp_(\d{4})\.(\w+)/.exec(u); asked.push(m[1] + "." + m[2]);
    if (hrrrDown) return r.fulfill({ status: 503, headers: { "access-control-allow-origin": "*" }, body: "" });
    if (m[2] === "json") return r.fulfill(ok(JSON.stringify(m[1] === "0000" ? { model_init_utc: INIT, forecast_minute: 0, model_forecast_utc: INIT } : { model_init_utc: INIT, forecast_minute: +m[1], model_forecast_utc: new Date(Date.parse(INIT) + m[1] * 60e3).toISOString().replace(".000Z", "Z") }), "application/json"));
    if (m[1] !== "0135") return r.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" });
    return r.fulfill(m[2] === "png" ? ok(F.hpng, "image/png") : ok(F.hwld, "text/plain")); });
  await p.goto(HOST + "/threats.html?lat=38.627&lon=-90.199&name=" + encodeURIComponent("St. Louis (ice check)") + "&radar=1", { waitUntil: "domcontentloaded" });
  await passNotice(p);
  await p.waitForFunction(() => { const T = window.__threats; return T && T.ready && T.radar && T.radar.state === "ok" && T.radar.via === "ptype" && T.radar.pt && T.radar.pt.state.hrrr; }, null, { timeout: 150000 }).catch(() => {});
  await p.evaluate(([lon, lat, z]) => window.__threats.map.jumpTo({ center: [lon, lat], zoom: z }), [...CENTER, ZOOM]);
  await p.waitForTimeout(4000);
  return { ctx, p, errs, asked };
}
const read = (p, tile) => p.evaluate(async ([z, x, y]) => {
  const T = window.__threats, m = T.map, st = m.getStyle(), ids = st.layers.map((l) => l.id), r = T.radar, ri = ids.indexOf("radar");
  const lines = ["hu-state", "cnty-lines"].filter((id) => ids.includes(id)), act = st.layers.filter((l) => l.source === "active" && l.type === "line").map((l) => l.id);
  const png = (await r.pt.tile({ url: `ptype://${z}/${x}/${y}` })).data, bmp = await createImageBitmap(new Blob([png], { type: "image/png" }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  const cv = new OffscreenCanvas(256, 256), cx = cv.getContext("2d"); cx.drawImage(bmp, 0, 0); const d = Array.from(cx.getImageData(0, 0, 256, 256).data);
  const lg = document.querySelector("[data-lg=ptype]"), rows = lg ? [...lg.querySelectorAll("[data-lg-ice]")].map((e) => ({ k: e.dataset.lgIce, label: e.querySelector(".lg-ptlbl").textContent, bar: [...e.querySelectorAll(".lg-snow span")].map((s) => s.style.background) })) : [];
  const credit = (m.getSource("radar") && m.getSource("radar").attribution) || "";
  return { via: r.via, hrrr: r.pt.state.hrrr, scan: r.pt.state.scan, d, rows, note: lg ? lg.querySelector(".lg-note").textContent : "", credit,
    expectRows: ["SLEET_MIX", "FREEZING_RAIN"].map((k) => ({ k, bar: window.ThreatsRadar.iceLegend(k).map((x) => x.rgba) })),
    order: { linesAbove: ri >= 0 && lines.length === 2 && lines.every((id) => ids.indexOf(id) > ri), fillsBelow: ["watch-fill", "adv-fill", "warn-fill"].every((id) => ids.includes(id) && ids.indexOf(id) < ri), outlinesAbove: act.every((id) => ids.indexOf(id) > ri) } };
}, tile);
const nums = (x) => { const m = x.match(/[\d.]+/g).map(Number); return m.length === 3 ? [...m, 1] : m; };
const sameBar = (a, b) => a.length === b.length && a.every((x, i) => { const p = nums(x), q = nums(b[i]); return p.every((v, k) => Math.abs(v - q[k]) <= (k === 3 ? 0.005 : 0.5)); });
/* compare a page tile with an expected RGBA tile: alpha exact within 1, colour within 2 where drawn */
function cmp(got, want) { let same = 0, diff = 0, first = null;
  for (let i = 0; i < want.length; i += 4) { const a = want[i + 3], b = got[i + 3]; const okPx = Math.abs(a - b) <= 1 && (a === 0 || [0, 1, 2].every((k) => Math.abs(got[i + k] - want[i + k]) <= 2));
    if (okPx) same++; else { diff++; if (!first) first = { px: i / 4, got: got.slice(i, i + 4), want: Array.from(want.slice(i, i + 4)) }; } }
  return { same, diff, first }; }
const purple = (t) => { let n = 0; for (let i = 0; i < t.length; i += 4) if (t[i + 3] && t[i + 2] > t[i + 1] + 30 && t[i] > t[i + 1] + 20 && t[i + 2] >= t[i]) n++; return n; };

(async () => {
  const b = await chromium.launch();
  for (const [dev, theme] of [["desktop", "dark"], ["desktop", "light"], ["phone", "dark"]]) {
    const { ctx, p, errs, asked } = await open(b, dev, { theme }), s = await read(p, TILE), e = await expected(theme), tag = `${dev}-${theme}`;
    const c1 = cmp(s.d, e.withIce), c0 = cmp(s.d, e.without), sl = purple(s.d), slWant = purple(e.withIce);
    await p.screenshot({ path: path.join(OUT, `ice-${tag}.png`) });
    const h = s.hrrr || {};
    check(`(${dev}, ${theme}) HRRR frame: run ${h.init}, valid ${h.valid}, ${h.minute} min, ${h.bytes} bytes, sleet cells ${h.cells && h.cells.sleet}; HRRR asked: ${[...new Set(asked)].join(" ")}`,
      s.via === "ptype" && h.init === INIT.replace("Z", ".000Z") && h.valid === VALID.replace("Z", ".000Z") && h.minute === 135 && !h.error && h.cells && h.cells.sleet > 0 && !errs.length, { h, errs });
    check(`(${dev}, ${theme}) tile ${TILE.join("/")}: ${c1.same} of 65536 pixels match the expected render with HRRR (${c1.diff} differ); ${sl} sleet (purple) pixels, expected ${slWant}; ${c0.diff} pixels differ from the render without HRRR`,
      c1.diff === 0 && sl > 200 && sl === slWant && c0.diff >= sl, { c1, sl, slWant });
    check(`(${dev}, ${theme}) legend: ${s.rows.map((r) => r.label).join(" and ")} rows in the palette's colours; note names the HRRR run and valid time; credit names HRRR`,
      s.rows.length === 2 && s.rows[0].label === "Sleet/mix" && s.rows[1].label === "Freezing rain" && s.rows.every((r, i) => sameBar(r.bar, s.expectRows[i].bar)) && /HRRR model forecasts them \(run 2:00 PM CST, valid 4:15 PM CST\)/.test(s.note.replace(/\s+/g, " ")) && /HRRR/.test(s.credit),
      { rows: s.rows.map((r) => r.label), note: s.note, credit: s.credit });
    check(`(${dev}, ${theme}) layer order: state and county lines and alert outlines above radar, fills below`, s.order.linesAbove && s.order.outlinesAbove && s.order.fillsBelow, s.order);
    if (dev === "desktop" && theme === "dark") { const lg = await p.$("[data-lg=ptype]"); if (lg && await lg.isVisible()) await lg.screenshot({ path: path.join(OUT, `ice-legend-${tag}.png`), timeout: 10000 }).catch(() => {}); }
    await ctx.close();
  }
  { const { ctx, p, errs } = await open(b, "phone", { hrrrDown: true }), s = await read(p, TILE), e = await expected("dark"), c0 = cmp(s.d, e.without);
    await p.screenshot({ path: path.join(OUT, "ice-phone-hrrr-down.png") });
    check(`(phone) HRRR not answering: precipitation type still drawn (${c0.same} of 65536 pixels as the render without HRRR); legend: "${(s.note.match(/Sleet and freezing rain[^.]*\./) || [""])[0]}"; credit without HRRR`,
      s.via === "ptype" && s.hrrr && s.hrrr.error && c0.diff === 0 && /Sleet and freezing rain unavailable/.test(s.note) && !/HRRR/.test(s.credit) && !errs.length, { c0, hrrr: s.hrrr, note: s.note, errs });
    await ctx.close(); }
  await b.close();
  fs.writeFileSync(path.join(OUT, "ice-check.json"), JSON.stringify({ host: HOST, at: new Date().toISOString(), scan: SCAN, hrrr: { init: INIT, valid: VALID }, tile: TILE, results }, null, 1));
  console.log(`${results.length - fails} of ${results.length} passed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
