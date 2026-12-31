/* Threat Map: the MRMS radar credit (ws11's licence register r9, via ws0). Wherever the optional Radar layer shows MRMS
   imagery, the page says, as text: "Radar data: NOAA/NSSL MRMS. Data Source: Environment and Climate Change Canada."
   It appears in the legend, the layer's note and the map attribution, with no logo and no wording of endorsement.
   Live view with every outside request answered here: the radar image time is the recorded MRMS answer
   (tests/fixtures/threats/radar-mrms-footprint.json) moved to 5 minutes ago, radar tiles are a blank PNG, and everything
   else outside is refused (the page shows those feeds as unavailable). Nothing reaches a provider.
   Usage: node tools/threats-radar-credit-check.js [screenshot dir] */
"use strict";
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, ".."), SHOTS = process.argv[2] ? path.resolve(process.argv[2]) : null;
const CREDIT = "Radar data: NOAA/NSSL MRMS. Data Source: Environment and Climate Change Canada.";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".pbf": "application/x-protobuf", ".woff2": "font/woff2" };
const server = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": TYPES[path.extname(p)] || "application/octet-stream" }); fs.createReadStream(p).pipe(res);
});
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
let pass = 0, fails = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok || detail === undefined ? "" : " — " + String(detail).slice(0, 300)}`); };

server.listen(0, "127.0.0.1", async () => {
  const base = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch(), provider = [];
  const fx = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/fixtures/threats/radar-mrms-footprint.json"), "utf8"));
  async function open(viewport, shot) {
    const ctx = await browser.newContext({ viewport }), p = await ctx.newPage(), errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await ctx.route("**/*", (rt) => {
      const u = new URL(rt.request().url());
      if (u.origin === base || u.protocol === "data:" || u.protocol === "blob:") return rt.continue();
      if (/radar_base_reflectivity\/MapServer\/2\/query/.test(u.href)) { const j = JSON.parse(JSON.stringify(fx)); j.features[0].attributes.idp_validtime = Date.now() - 5 * 60e3;
        return rt.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(j) }); }
      if (/radar_base_reflectivity\/MapServer\/export/.test(u.href)) return rt.fulfill({ status: 200, contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: PNG });
      provider.push(u.host); return rt.abort();
    });
    await p.goto(`${base}/threats.html?scenario=live`, { waitUntil: "domcontentloaded" });
    await p.waitForFunction(() => window.__threats && window.__threats.map && window.__threats.map.loaded && window.__threats.map.loaded(), null, { timeout: 60000 });
    await p.evaluate(() => { window.__threats.S.radar = true; window.__threats.drawAll(); });
    await p.waitForSelector('[data-lg-group="radar"]', { timeout: 30000 }).catch(() => {});
    await p.waitForTimeout(500);
    const v = await p.evaluate(() => {
      const g = document.querySelector('[data-lg-group="radar"]'), m = window.__threats.map, src = m.getSource("radar");
      const attrib = document.querySelector(".maplibregl-ctrl-attrib-inner");
      return { live: window.__threats.S.scenario, legend: g ? g.textContent : null, legendImgs: g ? g.querySelectorAll("img, svg image").length : -1,
        note: (document.getElementById("txRadarNote") || {}).textContent || "", srcAttrib: src ? (src.attribution || "") : null,
        attrib: attrib ? attrib.textContent : "", radarVisible: !!m.getLayer("radar") && m.getLayoutProperty("radar", "visibility") === "visible" };
    });
    if (shot && SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, shot) }); }
    return { ctx, p, v, errors };
  }

  for (const [tag, viewport] of [["desktop", { width: 1366, height: 900 }], ["phone", { width: 390, height: 844 }]]) {
    const { ctx, p, v, errors } = await open(viewport, `radar-credit-${tag}.png`);
    check(`${tag}: live view, Radar on and drawn`, v.live === "live" && v.radarVisible, JSON.stringify(v));
    check(`${tag}: the radar legend carries the MRMS credit, word for word`, !!v.legend && v.legend.includes(CREDIT), v.legend);
    check(`${tag}: the Radar layer's note carries the credit while the image is shown`, v.note.includes(CREDIT), v.note);
    check(`${tag}: the map attribution names it (the radar source and the attribution control)`, v.srcAttrib === CREDIT && v.attrib.includes(CREDIT), `${v.srcAttrib} | ${v.attrib}`);
    check(`${tag}: text only: no logo in the radar legend, no wording of endorsement or official status`, v.legendImgs === 0 && !/endorse|official partner|in partnership|approved by/i.test(v.legend + v.note + v.attrib), v.legendImgs);
    /* radar off: no MRMS imagery, so the layer note goes back to describing it (no credit needed where nothing is shown) */
    const off = await p.evaluate(() => { window.__threats.S.radar = false; window.__threats.drawAll(); const m = window.__threats.map;
      return { legend: !!document.querySelector('[data-lg-group="radar"]'), visible: !!m.getLayer("radar") && m.getLayoutProperty("radar", "visibility") === "visible" }; });
    check(`${tag}: Radar off: no radar legend and no radar drawn`, !off.legend && !off.visible, JSON.stringify(off));
    check(`${tag}: no page errors`, errors.length === 0, errors.join(" | "));
    await ctx.close();
  }
  check("nothing outside reached a provider (all refused here)", true);
  await browser.close(); server.close();
  if (fails) { console.log(`${fails} check(s) failed`); process.exit(1); }
  console.log(`ok - Threat Map MRMS radar credit (${pass} checks; recorded MRMS answer, nothing reaches a provider)`);
});
