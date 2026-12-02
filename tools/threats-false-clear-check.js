/* THR-01 false-clear check (B1, B2): a summary may say "no … area" only when the source answered and is current.
   SYNTHETIC SPC outlooks (labelled: testreplay=false-clear-check; features built from the saved real SPC files' format, times moved to
   now) are served for the venue (CVG airport). Cases, desktop and a 390 px phone:
     B1  Day 1/2 buttons ("Later at the venue") and the Day-view phone line, SPC categorical outlook:
         inside    SLGT over the venue                  -> names the risk
         clear     only a far-away TSTM area             -> "No severe or thunder area" is allowed (confirmed absence)
         down      requests aborted                      -> must not claim clear; says unknown / not responding
         503       server error                          -> same
         expired   outlook whose valid time has ended    -> must not claim clear for now
         heatonly  only the Heat & cold layer on (SPC never requested) -> must not claim clear
         stale     answered once, then fails, clock moved 3 h -> must not claim a current clear; "last confirmed" or unknown
     B2  Fire view (Day 1), SPC fire weather outlook, collapsed phone line and panel:
         inside / clear / down / 503
   Usage: node tools/threats-false-clear-check.js http://host [outDir]   (serve the repository, e.g. python3 -m http.server)
          ONLY=b1-down,b2-down for a subset */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/false-clear-check");
if (!HOST) { console.error("usage: node tools/threats-false-clear-check.js http://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "/threats" : "/threats.html";
const V = { lat: 39.0446, lon: -84.6723, name: "CVG airport (TEST)" };
const box = (lon, lat, dx, dy) => ({ type: "Polygon", coordinates: [[[lon - dx, lat - dy], [lon + dx, lat - dy], [lon + dx, lat + dy], [lon - dx, lat + dy], [lon - dx, lat - dy]]] });
const stamp = (ms) => new Date(ms).toISOString().slice(0, 16).replace(/[-:T]/g, ""), iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "+00:00");
function times(now, shiftH = 0) { const v = now - 2 * 3600e3 + shiftH * 3600e3, e = now + 18 * 3600e3 + shiftH * 3600e3, i = v - 10 * 60e3;
  return { VALID: stamp(v), EXPIRE: stamp(e), ISSUE: stamp(i), VALID_ISO: iso(v), EXPIRE_ISO: iso(e), ISSUE_ISO: iso(i), FORECASTER: "TEST REPLAY" }; }
const CAT = { TSTM: [2, "General Thunderstorms Risk"], MRGL: [3, "Marginal Risk"], SLGT: [4, "Slight Risk"] };
const catF = (label, geom, t) => ({ type: "Feature", geometry: geom, properties: { DN: CAT[label][0], ...t, LABEL: label, LABEL2: CAT[label][1] + " (TEST REPLAY)" } });
function outlook(kind, day, now) {
  const t = times(now, kind === "expired" ? -40 : (day - 1) * 24);
  if (kind === "inside" || kind === "expired") return { type: "FeatureCollection", features: [catF("TSTM", box(V.lon, V.lat, 4, 3), t), catF("MRGL", box(V.lon, V.lat, 2.5, 2), t), catF("SLGT", box(V.lon, V.lat, 1.2, 1), t)] };
  return { type: "FeatureCollection", features: [catF("TSTM", box(-81.5, 28.5, 1.5, 1.5), t)] }; // clear: thunder in Florida only
}
const fireF = (label, geom, t) => ({ type: "Feature", geometry: geom, properties: { DN: label === "ELEV" ? 5 : 8, ...t, LABEL: label, LABEL2: (label === "ELEV" ? "Elevated Fire Risk" : "Critical Fire Risk") + " (TEST REPLAY)" } });
function fire(kind, part, now) { const t = times(now);
  if (part === "dryt") return { type: "FeatureCollection", features: [] };
  return { type: "FeatureCollection", features: [kind === "inside" ? fireF("ELEV", box(V.lon, V.lat, 1.5, 1), t) : fireF("ELEV", box(-104.5, 39.5, 1.5, 1), t)] }; }
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-expose-headers": "*" };
const json = (body) => ({ status: 200, headers: { "content-type": "application/geo+json", ...CORS, "x-upstream-fetched-at": new Date().toISOString() }, body: JSON.stringify(body) });
const CASES = [
  ["b1-inside", "b1", "inside"], ["b1-clear", "b1", "clear"], ["b1-down", "b1", "down"], ["b1-503", "b1", "503"], ["b1-expired", "b1", "expired"],
  ["b1-heatonly", "b1", "heatonly"], ["b1-stale", "b1", "stale"],
  ["b2-inside", "b2", "inside"], ["b2-clear", "b2", "clear"], ["b2-down", "b2", "down"], ["b2-503", "b2", "503"],
].filter((c) => !process.env.ONLY || process.env.ONLY.split(",").includes(c[0]));
const CLEAR_SEV = /No severe or thunder area|No severe risk area/i, CLEAR_FIRE = /No fire weather area/i;
const UNKNOWN = /(unknown|not responding|unavailable|not confirmed|last confirmed|loading|checking|not loaded|not checked|turn on|not part of)/i;
const results = []; let fails = 0;
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); if (!ok) fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 700))); };
async function run(b, dev, [key, group, kind]) {
  const ctx = await b.newContext(dev === "phone" ? { ...devices["iPhone 13"] } : { viewport: { width: 1440, height: 900 } }), p = await ctx.newPage(), errs = []; let asked = 0, failNow = false;
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 160)));
  await p.addInitScript(() => { try { localStorage.setItem("ops_theme", JSON.stringify("dark")); } catch (e) { /* none */ } });
  if (kind === "stale") await p.clock.install({ time: Date.now() });
  const serve = (r, body) => { asked++; if (kind === "down" || failNow) return r.abort("failed"); if (kind === "503") return r.fulfill({ status: 503, headers: { "content-type": "application/json", ...CORS }, body: '{"error":"unavailable"}' }); return r.fulfill(json(body)); };
  await p.route(/day([123])otlk_cat/, (r) => { const d = +r.request().url().match(/day([123])otlk_cat/)[1]; return serve(r, outlook(kind === "stale" ? "clear" : kind, d, Date.now())); });
  await p.route(/fire_wx\/day([12])fw_(windrh|dryt)/, (r) => { const m = r.request().url().match(/day([12])fw_(windrh|dryt)/); return serve(r, fire(kind, m[2], Date.now())); });
  const q = group === "b2" ? "view=fire&layers=fire" : kind === "heatonly" ? "view=active&layers=heat" : "view=active&layers=severe";
  await p.goto(`${HOST}${PAGE}?scenario=live&scope=venue&radar=0&${q}&lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}&testreplay=false-clear-check`, { waitUntil: "domcontentloaded", timeout: 90000 });
  await p.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 90000 }).catch(() => {});
  await p.waitForTimeout(12000);
  if (kind === "stale") { failNow = true; await p.clock.fastForward("03:00:00"); await p.waitForTimeout(8000); await p.evaluate(() => window.__threats.drawAll && window.__threats.drawAll()); await p.waitForTimeout(1500); }
  const read = () => p.evaluate(() => ({ later: [...document.querySelectorAll(".px-later button")].map((x) => x.innerText.replace(/\s+/g, " ").trim()),
    peek: ["txPeek1", "txPeek2", "txPeek3"].map((i) => (document.getElementById(i) || {}).textContent || "").filter(Boolean),
    brief: ((document.querySelector("#txPanelBody .px-brief") || {}).innerText || "").replace(/\s+/g, " "),
    flags: [...document.querySelectorAll(".px-src.unavailable,.px-src.stale,.tx-chip.warn")].map((e) => e.innerText.replace(/\s+/g, " ").slice(0, 100)) }));
  const r = await read();
  /* the Day 1 view's own summary (phone line and panel) for the severe cases */
  let day = null;
  if (group === "b1" && kind !== "heatonly") { await p.evaluate(() => { const T = window.__threats; T.S.view = "day1"; T.drawAll(); }); await p.waitForTimeout(1500); day = await read(); }
  await p.screenshot({ path: path.join(OUT, `${key}-${dev}.png`) }); await ctx.close();
  return { ...r, day, asked, errs };
}
(async () => {
  const b = await chromium.launch();
  for (const c of CASES) for (const dev of ["desktop", "phone"]) {
    const [key, group, kind] = c, r = await run(b, dev, c), tag = `(${dev}) ${key}`;
    if (group === "b1") {
      const lines = [...r.later, ...(r.day ? r.day.peek.slice(0, 2) : [])], clear = lines.filter((x) => CLEAR_SEV.test(x) && !(kind === "stale" && /last confirmed/i.test(x))); // a last-known absence must carry its time
      if (kind === "inside") check(`${tag}: buttons name the risk ${JSON.stringify(r.later)}`, r.later.length === 2 && r.later.every((x) => /Slight/.test(x)) && !r.errs.length, r);
      else if (kind === "clear") check(`${tag}: confirmed clear may say so ${JSON.stringify(r.later)}`, r.later.length === 2 && r.later.every((x) => CLEAR_SEV.test(x)) && !r.errs.length, r);
      else check(`${tag} (${r.asked} SPC requests): no clear claim · buttons ${JSON.stringify(r.later)} · day view ${JSON.stringify(r.day && r.day.peek.slice(0, 2))}`,
        clear.length === 0 && r.later.length === 2 && r.later.every((x) => UNKNOWN.test(x)) && !r.errs.length, r);
    } else {
      const line = r.peek.join(" · ") + " · " + r.brief;
      if (kind === "inside") check(`${tag}: names the fire area · '${r.peek.join(" / ")}'`, /Elevated/.test(r.peek.join(" ")) && !r.errs.length, r);
      else if (kind === "clear") check(`${tag}: confirmed clear may say so · '${r.peek.join(" / ")}'`, CLEAR_FIRE.test(r.peek.join(" ")) && !r.errs.length, r);
      else check(`${tag} (${r.asked} fire requests): no clear claim · '${r.peek.join(" / ")}' · brief '${r.brief.slice(0, 120)}'`, !CLEAR_FIRE.test(line) && UNKNOWN.test(r.peek.join(" ")) && !r.errs.length, r);
    }
  }
  await b.close(); fs.writeFileSync(path.join(OUT, "false-clear-check.json"), JSON.stringify({ host: HOST, at: new Date().toISOString(), results }, null, 1));
  console.log(`${results.length - fails} of ${results.length} passed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
