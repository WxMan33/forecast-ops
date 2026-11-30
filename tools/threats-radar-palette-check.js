/* Rain palette comparison (preview only): "current" beside the candidate "twc" (TWC style, from assets/radar-palettes.json), on the same real scans at the same opacity.
   Three archived MRMS scans, replayed through the page's own radar path (IEM lcref, and for the transition NOAA PrecipFlag
   through the page's /api/mrms forwarder), with the page clock set 3 minutes after each scan so it is drawn as current:
     weak rain    Nov 29, 2026 21:00Z, Missouri Ozarks (every echo under 30 dBZ), Reflectivity
     strong       Nov 29, 2026 21:00Z, western Kentucky and Tennessee (to 59 dBZ), Reflectivity
     transition   Nov 26, 2026 06:00Z, east-central Missouri (the MD 2465 storm overnight): NOAA's own rain and snow classes meet
                  across the St. Louis area, Precipitation type
   Each case on desktop (1440 px) and a 390 px phone, both basemaps on desktop: a screenshot with "current", the palette switched
   to "twc" with the selector, a second screenshot, and one side-by-side image. Checked: the selector shows; the switch reuses
   the decoded scan (same scan time, no new download) at the same opacity; a tile drawn from the scan has the same pixels covered
   in both palettes; no blue in the rain colours of either; in Precipitation type the snow pixels stay blue in both; the legend shows
   the palette's colours; state and county lines, alert outlines, labels and observed reports above radar, alert fills below.
   Also: shared beta (githack without ?radarPalette=) hides the selector and stays "current" whatever was saved.
   Usage: node tools/threats-radar-palette-check.js https://<host> [outDir]      ONLY=weak,strong,transition runs just those cases
   The scans are downloaded from IEM's archive at run time (mesonet.agron.iastate.edu, mtarchive.geol.iastate.edu). */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/palette-check");
if (!HOST) { console.error("usage: node tools/threats-radar-palette-check.js https://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const UA = "(forecast-ops, github.com/WxMan33/forecast-ops)";
const download = (u) => execFileSync("curl", ["-sSf", "--max-time", "90", "-A", UA, u], { maxBuffer: 64 * 1048576 });
const results = []; let fails = 0;
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); if (!ok) fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 900))); };
const passNotice = async (p) => { if (/External Content Notice/.test(await p.title().catch(() => ""))) { await Promise.all([p.waitForNavigation({ timeout: 60000 }).catch(() => {}), p.getByText("Open the page", { exact: false }).first().click()]); } };
const DEVICES = { desktop: { viewport: { width: 1440, height: 900 } }, phone: { ...devices["iPhone 13"] } };
const CASES = [
  { key: "weak", label: "Weak rain · Missouri Ozarks · Nov 29, 2026 21:00Z", scan: "202611292100", mode: "refl", center: [-92.05, 37.45], zoom: 7.2 },
  { key: "strong", label: "Strong echoes · western Kentucky and Tennessee · Nov 29, 2026 21:00Z", scan: "202611292100", mode: "refl", center: [-88.95, 36.75], zoom: 7.2 },
  { key: "transition", label: "Rain to snow · east-central Missouri · Nov 26, 2026 06:00Z (the MD 2465 storm, overnight)", scan: "202611260600", mode: "ptype", center: [-91.0, 38.6], zoom: 7.2 },
].filter((c) => !process.env.ONLY || process.env.ONLY.split(",").includes(c.key));
const files = {};
function scanFiles(t) {
  if (files[t]) return files[t];
  const d = `${t.slice(0, 4)}/${t.slice(4, 6)}/${t.slice(6, 8)}`, iso = `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}T${t.slice(8, 10)}:${t.slice(10, 12)}:00Z`;
  const f = { iso, png: download(`https://mesonet.agron.iastate.edu/archive/data/${d}/GIS/mrms/lcref_${t}.png`), wld: download(`https://mesonet.agron.iastate.edu/archive/data/${d}/GIS/mrms/lcref_${t}.wld`),
    json: JSON.stringify({ meta: { product: "lcref", units: "0.5 dBZ", start_valid: iso, end_valid: iso } }) };
  try { f.pf = download(`https://mtarchive.geol.iastate.edu/${d}/mrms/ncep/PrecipFlag/PrecipFlag_00.00_${t.slice(0, 8)}-${t.slice(8, 12)}00.grib2.gz`); } catch (e) { f.pf = null; }
  return (files[t] = f);
}
const tileXY = (lon, lat, z) => { const n = 2 ** z, x = Math.floor(((lon + 180) / 360) * n), r = (lat * Math.PI) / 180, y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n); return [x, y]; };

async function open(b, dev, c, { theme = "dark", query = "&radarPalette=current", saved = "current" } = {}) {
  const f = scanFiles(c.scan), ctx = await b.newContext(DEVICES[dev]), p = await ctx.newPage(), errs = [], dl = [];
  p.on("pageerror", (e) => errs.push(e.message));
  await p.clock.setFixedTime(new Date(Date.parse(f.iso) + 3 * 60e3));
  await p.addInitScript(([th, mode, pal]) => { try { if (sessionStorage.getItem("__palcheck")) return; sessionStorage.setItem("__palcheck", "1");
    localStorage.setItem("tx_radar_mode", mode); localStorage.setItem("tx_radar_opacity", "0.7"); localStorage.setItem("tx_radar_palette", pal); localStorage.setItem("ops_theme", JSON.stringify(th)); } catch (e) { /* none */ } }, [theme, c.mode, saved]);
  const ok = (body, type) => ({ status: 200, headers: { "content-type": type, "access-control-allow-origin": "*" }, body });
  await p.route(/mrms\/lcref\.png/, (r) => { dl.push("png"); r.fulfill(ok(f.png, "image/png")); });
  await p.route(/mrms\/lcref\.wld/, (r) => r.fulfill(ok(f.wld, "text/plain")));
  await p.route(/mrms\/lcref\.json/, (r) => r.fulfill(ok(f.json, "application/json")));
  if (f.pf) {
    await p.route(/\/api\/mrms\/precipflag\/(at\/|latest)/, (r) => { dl.push("pf"); r.fulfill(ok(f.pf, "application/gzip")); });
    await p.route(/\/api\/mrms\/precipflag\/time/, (r) => r.fulfill(ok(JSON.stringify({ product: "PrecipFlag", scan: f.iso, fetchedAt: f.iso }), "application/json")));
  }
  await p.goto(HOST + "/threats.html?lat=" + c.center[1] + "&lon=" + c.center[0] + "&name=" + encodeURIComponent("Palette check") + "&radar=1" + query, { waitUntil: "domcontentloaded" });
  await passNotice(p);
  await p.waitForFunction((m) => { const T = window.__threats; return T && T.ready && T.radar && T.radar.state === "ok" && T.radar.via === (m === "ptype" ? "ptype" : "iem"); }, c.mode, { timeout: 150000 }).catch(() => {});
  await p.evaluate(([lon, lat, z]) => { const m = window.__threats.map; m.jumpTo({ center: [lon, lat], zoom: z }); }, [c.center[0], c.center[1], c.zoom]);
  await p.waitForTimeout(4000);
  return { ctx, p, errs, dl };
}
/* what the page shows, and one tile drawn from the scan: covered pixels, blue pixels, and the snow pixels' colours */
const read = (p, tile) => p.evaluate(async ([z, x, y]) => {
  const T = window.__threats, m = T.map, st = m.getStyle(), ids = st.layers.map((l) => l.id), r = T.radar, ri = ids.indexOf("radar");
  const lines = ["hu-state", "cnty-lines"].filter((id) => ids.includes(id)), act = st.layers.filter((l) => l.source === "active" && l.type === "line").map((l) => l.id);
  const client = r.via === "ptype" ? r.pt : r.client, proto = r.via === "ptype" ? "ptype" : "lcref";
  const png = (await client.tile({ url: `${proto}://${z}/${x}/${y}` })).data, bmp = await createImageBitmap(new Blob([png], { type: "image/png" }));
  const cv = new OffscreenCanvas(256, 256), cx = cv.getContext("2d"); cx.drawImage(bmp, 0, 0); const d = cx.getImageData(0, 0, 256, 256).data;
  let covered = 0, blue = 0; const covMask = [], snow = [];
  for (let i = 0; i < d.length; i += 4) { const a = d[i + 3] > 0; covMask.push(a ? 1 : 0); if (!a) continue; covered++; if (d[i + 2] > Math.max(d[i], d[i + 1])) { blue++; snow.push(i / 4, d[i], d[i + 1], d[i + 2], d[i + 3]); } }
  const lg = document.querySelector("[data-lg=ptype]") || document.querySelector("[data-lg=radar]"), bar = lg ? [...lg.querySelectorAll(".lg-r26 span")].map((s) => s.style.background) : [];
  const box = document.getElementById("txRadarPal");
  return { palette: T.radarPalette(), preview: T.palPreview, selectorShown: !!box && !box.hidden, via: r.via, scan: client.state.scan, loads: client.state.loads, tiles: r.tiles,
    opacity: m.getPaintProperty("radar", "raster-opacity"), covered, blue, covHash: covMask.join("").length + ":" + covMask.reduce((h, v, i) => (h * 31 + v * (i + 1)) % 1000000007, 7), snow,
    order: { linesAbove: ri >= 0 && lines.length === 2 && lines.every((id) => ids.indexOf(id) > ri), fillsBelow: ["watch-fill", "adv-fill", "warn-fill"].every((id) => ids.includes(id) && ids.indexOf(id) < ri), outlinesAbove: act.every((id) => ids.indexOf(id) > ri),
      labelsAbove: ["labels", "lsr"].every((id) => !ids.includes(id) || ids.indexOf(id) > ri), radar: ri },
    bar, expectBar: window.ThreatsRadar.legend(T.radarPalette(), r.via === "ptype" ? "rain" : "refl").map((x) => x.rgba) };
}, tile);
/* the browser reports the legend's colours its own way (rgb() when opaque, alpha to 2 decimals): compare the numbers */
const nums = (x) => { const m = x.match(/[\d.]+/g).map(Number); return m.length === 3 ? [...m, 1] : m; };
const sameBar = (a, b) => a.length === b.length && a.every((x, i) => { const p = nums(x), q = nums(b[i]); return p.every((v, k) => Math.abs(v - q[k]) <= (k === 3 ? 0.005 : 0.5)); });
async function sideBySide(b, imgs, label, file) {
  const p = await b.newPage({ viewport: { width: 600 * imgs.length, height: 400 }, deviceScaleFactor: 1 });
  const src = (f) => "data:image/png;base64," + fs.readFileSync(f).toString("base64");
  await p.setContent(`<html><body style="margin:0;background:#111;color:#eee;font:14px system-ui"><div style="padding:8px 10px;font-weight:700">${label}</div><div style="display:flex;gap:8px;padding:0 8px 8px">${imgs.map(([t, f]) => `<figure style="margin:0;flex:1"><figcaption style="padding:4px 0">${t}</figcaption><img src="${src(f)}" style="width:100%;display:block"></figure>`).join("")}</div></body></html>`);
  await p.waitForTimeout(300); const h = await p.evaluate(() => document.body.scrollHeight); await p.setViewportSize({ width: 600 * imgs.length, height: h });
  await p.screenshot({ path: file, fullPage: true }); await p.close();
}

(async () => {
  const b = await chromium.launch();
  for (const c of CASES) {
    if (c.mode === "ptype" && !scanFiles(c.scan).pf) { check(`${c.key}: archived PrecipFlag for ${c.scan}`, false, {}); continue; }
    for (const [dev, theme] of [["desktop", "dark"], ["desktop", "light"], ["phone", "dark"]]) {
      const { ctx, p, errs, dl } = await open(b, dev, c, { theme }), z = 8, tile = [z, ...tileXY(c.center[0], c.center[1], z)], tag = `${c.key}-${dev}-${theme}`;
      const a = await read(p, tile); await p.screenshot({ path: path.join(OUT, `${tag}-current.png`) });
      const dl0 = dl.length;
      await p.evaluate(() => { const i = document.querySelector('[data-radar-pal][value="twc"]'); i.checked = true; i.dispatchEvent(new Event("change", { bubbles: true })); });
      await p.waitForFunction(() => /p=twc/.test(window.__threats.radar.tiles || ""), null, { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(3500);
      const k = await read(p, tile); await p.screenshot({ path: path.join(OUT, `${tag}-twc.png`) });
      const where = (sn) => sn.filter((x, i) => i % 5 === 0).join(","); // the snow pixels' positions (each pixel is [index, r, g, b, a])
      const snowSame = c.mode !== "ptype" || (a.snow.length > 0 && where(a.snow) === where(k.snow) && a.blue === k.blue);
      check(`${c.key} (${dev}, ${theme} basemap): selector shown; ${a.palette} -> ${k.palette}; same scan ${new Date(a.scan).toISOString()} (no new download: ${dl.length === dl0}); opacity ${a.opacity} -> ${k.opacity}; covered pixels ${a.covered} -> ${k.covered}, same mask ${a.covHash === k.covHash}; rain blue pixels ${c.mode === "ptype" ? "n/a" : a.blue + "/" + k.blue}; snow pixels ${c.mode === "ptype" ? a.blue + " -> " + k.blue + ", same pixels and blue in both " + snowSame : "n/a"}; legend matches ${sameBar(a.bar, a.expectBar) && sameBar(k.bar, k.expectBar)} (and changed ${!sameBar(a.bar, k.bar)}); lines/outlines/labels above, fills below`,
        a.selectorShown && a.palette === "current" && k.palette === "twc" && a.scan === k.scan && a.loads === k.loads && dl.length === dl0 && a.opacity === 0.7 && k.opacity === 0.7 && a.covered > 500 && a.covHash === k.covHash &&
        (c.mode === "ptype" ? snowSame : a.blue === 0 && k.blue === 0) && sameBar(k.bar, k.expectBar) && sameBar(a.bar, a.expectBar) && !sameBar(a.bar, k.bar) &&
        k.order.linesAbove && k.order.fillsBelow && k.order.outlinesAbove && k.order.labelsAbove && !errs.length, { a: { ...a, snow: a.snow.length }, k: { ...k, snow: k.snow.length }, errs, dl });
      /* Reflectivity: also the green weak-echo option (differs from TWC style only below 21 dBZ) */
      const panels = [["Current", path.join(OUT, `${tag}-current.png`)], ["Predictable, grey weak echoes", path.join(OUT, `${tag}-twc.png`)]];
      if (c.mode === "refl") {
        await p.evaluate(() => { const i = document.querySelector('[data-radar-pal][value="twcg"]'); i.checked = true; i.dispatchEvent(new Event("change", { bubbles: true })); });
        await p.waitForFunction(() => /p=twcg/.test(window.__threats.radar.tiles || ""), null, { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(3500);
        const g = await read(p, tile); await p.screenshot({ path: path.join(OUT, `${tag}-twcg.png`) }); panels.push(["Predictable, green weak echoes", path.join(OUT, `${tag}-twcg.png`)]);
        check(`${c.key} (${dev}, ${theme} basemap): green weak echoes: palette ${g.palette}; same scan, no new download ${dl.length === dl0}; same mask ${a.covHash === g.covHash}; legend matches ${sameBar(g.bar, g.expectBar)} and differs from grey ${!sameBar(k.bar, g.bar)}; no blue ${g.blue === 0}`,
          g.palette === "twcg" && g.scan === a.scan && dl.length === dl0 && g.opacity === 0.7 && a.covHash === g.covHash && sameBar(g.bar, g.expectBar) && !sameBar(k.bar, g.bar) && g.blue === 0 && !errs.length, { g: { ...g, snow: 0 }, errs });
      }
      await sideBySide(b, panels, `${c.label} · ${dev === "phone" ? "390 px phone" : "desktop"} · ${theme} basemap · same scan, 70% opacity`, path.join(OUT, `${tag}-side-by-side.png`));
      await ctx.close();
    }
  }
  /* shared beta: no ?radarPalette=, a saved "twc": the selector stays hidden and the palette "current" (githack hosts only) */
  if (/raw\.githack\.com/.test(HOST) && CASES.length) { const { ctx, p, errs } = await open(b, "desktop", CASES[0], { query: "", saved: "twc" }); const r = await read(p, [8, ...tileXY(CASES[0].center[0], CASES[0].center[1], 8)]);
    check(`shared beta (no ?radarPalette=, "twc" saved): selector hidden ${!r.selectorShown}, palette ${r.palette}, tiles ${String(r.tiles).replace(/.*\?/, "?")}`, !r.selectorShown && !r.preview && r.palette === "current" && /p=current/.test(r.tiles) && !errs.length, { r: { ...r, snow: 0 }, errs }); await ctx.close(); }
  await b.close();
  fs.writeFileSync(path.join(OUT, "palette-check.json"), JSON.stringify({ host: HOST, at: new Date().toISOString(), results }, null, 1));
  console.log(`${results.length - fails} of ${results.length} passed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
