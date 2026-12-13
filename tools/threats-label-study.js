/* Threat Map label study (heads-up#76 7470972552): builds a self-contained test page that compares three ways of labelling
   NWS warning, watch and advisory areas on the same archived scenes, on desktop and phone:
     A  fit      — the default (heads-up#76 7489406328): no labels in a wide view; closer in, the full name where it fits inside
                   the area, else the short code where that fits, else nothing
     B  callouts — full names beside their areas on short leader lines, capped, never a code
     0  none     — polygons only (the baseline)
   Each trial shows a map image (the real Threat Map drawn by this checkout, with ?labelv=), asks about the venue, and records
   the answers, the time to answer and every tap on the map (a tap on an area opens its name and end time, as the map does).
   Data: the Dec 6 2026 17:14Z recording (tools/threats-cleanup-check.js --record) replayed at that time, real NWS alerts only
   (no TEST alerts); radar is the archived NEXRAD base reflectivity composite for 17:10Z from Iowa Environmental Mesonet
   (public), standing in for the NOAA radar layer, which keeps no archive.
   Usage: node tools/threats-label-study.js http://host <recordingDir> [outDir]
          node tools/threats-label-study.js --repack <outDir>   (rebuilds label-study.html from shots/ and scenes.json, offline)
   Output: <outDir>/label-study.html (one file: images and answer key inside), <outDir>/shots/*.jpg, <outDir>/scenes.json
   Packing keeps the file small enough to hand round (about 10.5 MB): images are re-encoded as WebP (phone shots scaled from 3x
   to 2x), and the answer-key rings are clipped to the picture plus a margin, rounded to whole pixels and thinned. */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const REPACK = process.argv[2] === "--repack";
const [HOST0, REC0, OUT0] = REPACK ? ["http://localhost", null, process.argv[3]] : process.argv.slice(2);
if (REPACK && !OUT0) { console.error("usage: node tools/threats-label-study.js --repack <outDir>"); process.exit(2); }
if (!REPACK && (!HOST0 || !REC0)) { console.error("usage: node tools/threats-label-study.js http://host <recordingDir> [outDir]"); process.exit(2); }
const HOST = HOST0.replace(/\/$/, ""), REC = REC0 && path.resolve(REC0), OUT = path.resolve(OUT0 || "docs/threats/label-study");
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "" : ".html";
const REC_INDEX = REPACK ? {} : JSON.parse(fs.readFileSync(path.join(REC, "index.json"), "utf8")), AT = Date.parse(REC_INDEX.replayAt || REC_INDEX.recordedAt || "2026-12-06T17:14:00Z");
const RADAR_TIME = "2026-12-06T17:10:00Z", CORS = { "access-control-allow-origin": "*" };
const VARIANTS = ["fit", "callouts", "none"];
/* venues are points chosen from the real alert polygons (shapely, see the PR notes): inside a Tornado and a Severe Thunderstorm
   Warning; 2.5 km inside and 2.5 km outside a Flash Flood Warning; inside a Flood Advisory; Huntsville in a crowded region */
const SCENES = [
  { id: "tor-svr", title: "Overlapping Tornado and Severe Thunderstorm Warnings", venue: [-86.8805, 34.0268], zoom: { desktop: 9.0, phone: 8.6 } },
  { id: "flood-in", title: "Flash Flood Warning, venue just inside", venue: [-85.8848, 34.9873], zoom: { desktop: 9.4, phone: 9.0 } },
  { id: "flood-out", title: "Flash Flood Warning, venue just outside", venue: [-85.8360, 35.0141], zoom: { desktop: 9.4, phone: 9.0 } },
  { id: "fa-region", title: "Flood Advisory, regional view", venue: [-85.7808, 36.7810], center: [-86.2, 36.55], zoom: { desktop: 7.0, phone: 6.3 } },
  { id: "clutter", title: "Crowded regional view, north Alabama", venue: [-86.586, 34.730], center: [-86.9, 34.55], zoom: { desktop: 7.0, phone: 6.3 } },
];
const radarCache = path.join(OUT, "radar-cache"); fs.mkdirSync(radarCache, { recursive: true }); fs.mkdirSync(path.join(OUT, "shots"), { recursive: true });

async function radarTile(url) { // the app's radar export request, answered with the archived composite for the same box
  const u = new URL(url), bbox = u.searchParams.get("bbox"), size = (u.searchParams.get("size") || "256,256").split(",");
  const k = crypto.createHash("sha1").update(bbox + size).digest("hex").slice(0, 16), f = path.join(radarCache, k + ".png");
  if (fs.existsSync(f)) return fs.readFileSync(f);
  const w = `https://mesonet.agron.iastate.edu/cgi-bin/wms/nexrad/n0q-t.cgi?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=nexrad-n0q-wmst&SRS=EPSG:3857&BBOX=${bbox}&WIDTH=${size[0]}&HEIGHT=${size[1]}&FORMAT=image/png&TRANSPARENT=true&TIME=${RADAR_TIME}`;
  const r = await fetch(w); if (!r.ok) throw Error("IEM radar " + r.status); const body = Buffer.from(await r.arrayBuffer()); fs.writeFileSync(f, body); return body;
}

async function shoot(b, dev, sc, v) {
  const ctx = await b.newContext(dev === "phone" ? { ...devices["iPhone 13"], colorScheme: "light" } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: "light" });
  const p = await ctx.newPage(), errs = [], host = new URL(HOST).host; await p.clock.setFixedTime(new Date(AT));
  await p.addInitScript(() => { try { localStorage.setItem("ops_theme", JSON.stringify("light")); } catch (e) { /* none */ } });
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 200)));
  await p.route(/.*/, async (r) => { const url = r.request().url(), u = new URL(url);
    if (u.host === host || u.protocol === "data:" || /basemaps|openfreemap|cartocdn|fonts\.g/.test(u.host)) return r.continue();
    if (/radar_base_reflectivity\/MapServer\/export/.test(url)) { try { return r.fulfill({ status: 200, headers: { "content-type": "image/png", ...CORS }, body: await radarTile(url) }); } catch (e) { return r.abort("failed"); } }
    const rec = REC_INDEX.responses[url];
    if (rec) return r.fulfill({ status: rec.status, headers: { "content-type": rec.type || "application/octet-stream", ...CORS }, body: fs.readFileSync(path.join(REC, "bodies", rec.k)) });
    if (/\/alerts\/active/.test(u.pathname)) return r.fulfill({ status: 200, headers: { "content-type": "application/geo+json", ...CORS }, body: JSON.stringify({ type: "FeatureCollection", features: [] }) });
    return r.fulfill({ status: 404, headers: CORS, body: "not in the recording" }); });
  const [lon, lat] = sc.venue;
  await p.goto(`${HOST}/threats${PAGE}?lat=${lat}&lon=${lon}&name=Venue&view=active&labelv=${v}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await p.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 90000 }).catch(() => {});
  await p.waitForFunction(() => { try { const s = window.__threats.map.getSource("active"), d = (s.serialize && s.serialize().data) || s._data; return d && d.features && d.features.length >= 40; } catch (e) { return false; } }, null, { timeout: 60000 }).catch(() => {});
  await p.waitForTimeout(3000);
  // the map alone: no sidebar, toolbar or chips (the test page keeps its own constant sidebar); radar on
  await p.addStyleTag({ content: ".tx-panel,.tx-top,.tx-mapchips,.tx-demo,.tx-legend,.maplibregl-ctrl-top-right,.site-header,header,nav{display:none!important} .tx-body{display:block!important} #txMap,.tx-mapwrap{width:100vw!important;height:100vh!important;position:fixed!important;inset:0!important;z-index:10}" });
  const out = await p.evaluate(async ([sc, dev]) => { const T = window.__threats, m = T.map; m.resize();
    if (!T.S.radar) { const r = document.querySelector("[data-radar]"); if (r && !r.checked) r.click(); }
    T.S.show.labels = true; // the map starts with WWA labels off (heads-up#76 7662492329); the study compares ways of drawing them
    m.jumpTo({ center: sc.center || sc.venue, zoom: sc.zoom[dev] }); await new Promise((r) => m.once("idle", r)); await new Promise((r) => setTimeout(r, 1500));
    T.drawAll(); await new Promise((r) => m.once("idle", r)); await new Promise((r) => setTimeout(r, 800));
    const P = new Map(T.data.products.map((q) => [q.id, q])), src = m.getSource("active"), feats = ((src.serialize && src.serialize().data) || src._data).features;
    const inRing = (ring, [x, y]) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if ((ring[i][1] > y) !== (ring[j][1] > y) && x < ((ring[j][0] - ring[i][0]) * (y - ring[i][1])) / (ring[j][1] - ring[i][1]) + ring[i][0]) c = !c; return c; };
    const polys = (g) => g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
    const cv = m.getCanvas(), W = cv.clientWidth, H = cv.clientHeight, areas = [];
    for (const f of feats) { if (!["warning", "watch", "advisory"].includes(f.properties.kind) || !f.geometry) continue; const pr = P.get(f.properties.id) || {};
      const rings = polys(f.geometry).map((pp) => pp[0].map((c) => { const q = m.project(c); return [Math.round(q.x * 10) / 10, Math.round(q.y * 10) / 10]; }));
      if (!rings.some((r) => r.some(([x, y]) => x > -50 && x < W + 50 && y > -50 && y < H + 50))) continue;
      areas.push({ id: f.properties.id, event: pr.event || f.properties.full, kind: f.properties.kind, ends: pr.ends || pr.expires || null, onset: pr.onset || pr.effective || null, rings,
        venue: polys(f.geometry).some((pp) => inRing(pp[0], sc.venue)) }); }
    const vq = m.project(sc.venue), lab = m.queryRenderedFeatures({ layers: m.getStyle().layers.filter((l) => l.type === "symbol" && ["labels", "active"].includes(l.source)).map((l) => l.id) })
      .filter((x) => ["warning", "watch", "advisory", "statement"].includes(x.properties.kind)).map((x) => String(x.properties.full && x.layer.id === "edge-labels" && m.getZoom() >= T.LABEL_TIERS.CLOSE_Z ? x.properties.full : x.properties.text));
    return { W, H, venue: [Math.round(vq.x), Math.round(vq.y)], areas, labels: [...new Set(lab)], tier: T.labelTier(), variant: T.labelVariant(), zoom: m.getZoom() }; }, [sc, dev]);
  const file = `${sc.id}-${dev}-${v}.jpg`; await p.locator("#txMap").screenshot({ path: path.join(OUT, "shots", file), type: "jpeg", quality: 78 });
  await ctx.close(); return { ...out, file, errs };
}

/* clip a ring to the box [-m, W+m] x [-m, H+m] (Sutherland-Hodgman; the box is convex, so a tap test on the result matches the
   original inside the picture), then round to whole pixels and drop points closer than 1 px to the last kept one */
function clipRing(ring, W, H, m = 8) {
  const edges = [[(p) => p[0] >= -m, (a, b) => { const t = (-m - a[0]) / (b[0] - a[0]); return [-m, a[1] + t * (b[1] - a[1])]; }],
    [(p) => p[0] <= W + m, (a, b) => { const t = (W + m - a[0]) / (b[0] - a[0]); return [W + m, a[1] + t * (b[1] - a[1])]; }],
    [(p) => p[1] >= -m, (a, b) => { const t = (-m - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), -m]; }],
    [(p) => p[1] <= H + m, (a, b) => { const t = (H + m - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), H + m]; }]];
  let pts = ring;
  for (const [inside, cut] of edges) { const out = []; for (let i = 0; i < pts.length; i++) { const a = pts[(i + pts.length - 1) % pts.length], b = pts[i];
      if (inside(b)) { if (!inside(a)) out.push(cut(a, b)); out.push(b); } else if (inside(a)) out.push(cut(a, b)); } pts = out; if (!pts.length) break; }
  const r = []; for (const p of pts) { const q = [Math.round(p[0]), Math.round(p[1])], l = r[r.length - 1]; if (!l || Math.abs(l[0] - q[0]) + Math.abs(l[1] - q[1]) >= 1) r.push(q); }
  return r.length >= 3 ? r : null;
}

async function pack(scenes, replayAt) {
  const b = await chromium.launch(), p = await (await b.newContext()).newPage(), img = {};
  for (const s of scenes) { const src = "data:image/jpeg;base64," + fs.readFileSync(path.join(OUT, "shots", s.file)).toString("base64");
    img[s.file] = await p.evaluate(async ({ src, w, q }) => { const im = new Image(); im.src = src; await im.decode();
      const c = document.createElement("canvas"), k = Math.min(1, w / im.naturalWidth); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
      const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(im, 0, 0, c.width, c.height); return c.toDataURL("image/webp", q); },
    { src, w: s.dev === "phone" ? s.W * 2 : s.W, q: 0.8 }); }
  await b.close();
  const slim = scenes.map(({ errs, ...s }) => ({ ...s, areas: s.areas.map((a) => ({ ...a, rings: a.rings.map((r) => clipRing(r, s.W, s.H)).filter(Boolean) })).filter((a) => a.rings.length) }));
  const tpl = fs.readFileSync(path.join(__dirname, "threats-label-study.html"), "utf8"), f = path.join(OUT, "label-study.html");
  fs.writeFileSync(f, tpl.replace("/*__STUDY_DATA__*/null", JSON.stringify({ replayAt, scenes: slim, img })));
  console.log("wrote", f, (fs.statSync(f).size / 1048576).toFixed(1) + " MB");
}

(async () => {
  if (REPACK) { const d = JSON.parse(fs.readFileSync(path.join(OUT, "scenes.json"), "utf8")); return pack(d.scenes, d.replayAt); }
  const b = await chromium.launch(), scenes = [];
  for (const sc of SCENES) for (const dev of ["desktop", "phone"]) for (const v of VARIANTS) { const r = await shoot(b, dev, sc, v);
    console.log(`${sc.id} ${dev} ${v}: ${r.tier}, ${r.areas.length} areas, venue in [${r.areas.filter((a) => a.venue).map((a) => a.event).join(", ")}], labels [${r.labels.join(", ")}]${r.errs.length ? " ERRORS " + r.errs.join(" | ") : ""}`);
    scenes.push({ scene: sc.id, title: sc.title, dev, variant: v, ...r }); }
  await b.close();
  fs.writeFileSync(path.join(OUT, "scenes.json"), JSON.stringify({ built: new Date().toISOString(), replayAt: new Date(AT).toISOString(), radarTime: RADAR_TIME, scenes }, null, 1));
  await pack(scenes, new Date(AT).toISOString());
})().catch((e) => { console.error(e); process.exit(1); });
