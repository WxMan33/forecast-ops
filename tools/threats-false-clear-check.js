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
     also: stalepos (area over the venue, then failing: "Last known: …"), missing (state entry absent), archive (sample without SPC: "Not part of this sample")
     B2  Fire view (Day 1), SPC fire weather outlook, collapsed phone line, panel headline and notice:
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
function fire(kind, part, now) { const t = times(now, kind === "expired" ? -40 : 0);
  if (part === "dryt") return { type: "FeatureCollection", features: [] };
  return { type: "FeatureCollection", features: [kind === "inside" || kind === "expired" ? fireF("ELEV", box(V.lon, V.lat, 1.5, 1), t) : fireF("ELEV", box(-104.5, 39.5, 1.5, 1), t)] }; }
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-expose-headers": "*" };
const json = (body) => ({ status: 200, headers: { "content-type": "application/geo+json", ...CORS, "x-upstream-fetched-at": new Date().toISOString() }, body: JSON.stringify(body) });
const CASES = [
  ["b1-inside", "b1", "inside"], ["b1-clear", "b1", "clear"], ["b1-down", "b1", "down"], ["b1-503", "b1", "503"], ["b1-expired", "b1", "expired"],
  ["b1-heatonly", "b1", "heatonly"], ["b1-stale", "b1", "stale"], ["b1-stalepos", "b1", "stalepos"], ["b1-missing", "b1", "missing"], ["b1-archive-na", "b1", "archive"],
  ["b2-inside", "b2", "inside"], ["b2-clear", "b2", "clear"], ["b2-down", "b2", "down"], ["b2-503", "b2", "503"], ["b2-expired", "b2", "expired"],
  ["b2-stale", "b2", "stale"], ["b2-stalepos", "b2", "stalepos"],
].filter((c) => !process.env.ONLY || process.env.ONLY.split(",").includes(c[0]));
const CLEAR_SEV = /No severe or thunder area|No severe risk area/i, CLEAR_FIRE = /No fire weather area/i;
const UNKNOWN = /(unknown|not responding|unavailable|not confirmed|last confirmed|loading|checking|not loaded|not checked|turn on|not part of)/i;
const results = []; let fails = 0;
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); if (!ok) fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 700))); };
async function run(b, dev, [key, group, kind]) {
  const ctx = await b.newContext(dev === "phone" ? { ...devices["iPhone 13"] } : { viewport: { width: 1440, height: 900 } }), p = await ctx.newPage(), errs = []; let asked = 0, failNow = false;
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 160)));
  await p.addInitScript(() => { try { localStorage.setItem("ops_theme", JSON.stringify("dark")); } catch (e) { /* none */ } });
  const staleish = kind === "stale" || kind === "stalepos";
  if (staleish) await p.clock.install({ time: Date.now() });
  /* what each request serves: stale = a clear answer then failures; stalepos = an area over the venue then failures */
  const served = kind === "stale" || kind === "missing" ? "clear" : kind === "stalepos" ? "inside" : kind;
  const serve = (r, body) => { asked++; if (kind === "down" || failNow) return r.abort("failed"); if (kind === "503") return r.fulfill({ status: 503, headers: { "content-type": "application/json", ...CORS }, body: '{"error":"unavailable"}' }); return r.fulfill(json(body)); };
  await p.route(/day([123])otlk_cat/, (r) => { const d = +r.request().url().match(/day([123])otlk_cat/)[1]; return serve(r, outlook(served, d, Date.now())); });
  await p.route(/fire_wx\/day([12])fw_(windrh|dryt)/, (r) => { const m = r.request().url().match(/day([12])fw_(windrh|dryt)/); return serve(r, fire(served, m[2], Date.now())); });
  const q = kind === "archive" ? "scenario=archive-mtr&view=active&layers=severe" : group === "b2" ? "scenario=live&view=fire&layers=fire" : kind === "heatonly" ? "scenario=live&view=active&layers=heat" : "scenario=live&view=active&layers=severe";
  await p.goto(`${HOST}${PAGE}?${q}&scope=venue&radar=0${kind === "archive" ? "" : `&lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}`}&testreplay=false-clear-check`, { waitUntil: "domcontentloaded", timeout: 90000 });
  await p.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 90000 }).catch(() => {});
  await p.waitForTimeout(12000);
  if (staleish) { failNow = true; await p.clock.fastForward("03:00:00"); await p.waitForTimeout(8000); await p.evaluate(() => window.__threats.drawAll && window.__threats.drawAll()); await p.waitForTimeout(1500); }
  /* missing: the source's state entry is absent (a code path that forgot to build it) */
  if (kind === "missing") { await p.evaluate(() => { const T = window.__threats, d = T.data; delete d.state.day1; delete d.state.day2; T.drawAll(); }); await p.waitForTimeout(1200); }
  const read = () => p.evaluate(() => ({ later: [...document.querySelectorAll(".px-later button")].map((x) => x.innerText.replace(/\s+/g, " ").trim()),
    peek: ["txPeek1", "txPeek2", "txPeek3"].map((i) => (document.getElementById(i) || {}).textContent || "").filter(Boolean),
    brief: ((document.querySelector("#txPanelBody .px-brief") || {}).innerText || "").replace(/\s+/g, " "),
    notices: [...document.querySelectorAll("#txPanelBody .px-notice")].map((e) => e.innerText.replace(/\s+/g, " ").slice(0, 200)),
    flags: [...document.querySelectorAll(".px-src.unavailable,.px-src.stale,.tx-chip.warn")].map((e) => e.innerText.replace(/\s+/g, " ").slice(0, 100)) }));
  const r = await read();
  /* the Day 1 view's own summary (phone line, panel headline, notices) for the severe cases */
  let day = null;
  if (group === "b1" && !["heatonly", "archive"].includes(kind)) { await p.evaluate((k) => { const T = window.__threats; T.S.view = "day1"; if (k === "missing") delete T.data.state.day1; T.drawAll(); }, kind); await p.waitForTimeout(1500); day = { ...(await read()), view: await p.evaluate(() => window.__threats.S.view), drawErrors: await p.evaluate(() => (window.__threats.errors || []).slice(-3).map((e) => String(e.stack || e.message || e).slice(0, 300))) }; }
  await p.screenshot({ path: path.join(OUT, `${key}-${dev}.png`) }); await ctx.close();
  return { ...r, day, asked, errs };
}
/* the notice a Day or Fire panel must show for each failure kind */
const NOTICE = { down: /not responding/i, "503": /not responding/i, expired: /valid time ended/i, stale: /last confirmed/i, stalepos: /last confirmed/i, missing: /not loaded/i };
(async () => {
  const b = await chromium.launch();
  for (const c of CASES) for (const dev of ["desktop", "phone"]) {
    const [key, group, kind] = c, r = await run(b, dev, c), tag = `(${dev}) ${key}`, ok0 = !r.errs.length;
    if (group === "b1") {
      const lines = [...r.later, ...(r.day ? [r.day.peek[1] || "", r.day.brief] : [])].filter(Boolean), clear = lines.filter((x) => CLEAR_SEV.test(x) && !/unknown/i.test(x));
      const notices = r.day ? r.day.notices.join(" | ") : "";
      if (kind === "inside") check(`${tag}: buttons name the risk ${JSON.stringify(r.later)}`, r.later.length === 2 && r.later.every((x) => /Slight/.test(x)) && ok0, r);
      else if (kind === "clear") check(`${tag}: confirmed clear may say so ${JSON.stringify(r.later)}`, r.later.length === 2 && r.later.every((x) => CLEAR_SEV.test(x)) && ok0, r);
      else if (kind === "archive") check(`${tag}: archived sample without SPC outlooks says so ${JSON.stringify(r.later)}`, r.later.length === 2 && r.later.every((x) => /Not part of this sample/.test(x)) && ok0, r);
      else if (kind === "heatonly") check(`${tag} (${r.asked} SPC requests): not requested, not clear ${JSON.stringify(r.later)}`, r.asked === 0 && r.later.length === 2 && r.later.every((x) => /not checked/i.test(x)) && !clear.length && ok0, r);
      else if (kind === "stalepos") check(`${tag}: a last-known area leads with "Last known" and its time · buttons ${JSON.stringify(r.later)} · day ${JSON.stringify(r.day && r.day.peek[1])} · notice '${notices.slice(0, 90)}'`,
        r.later.length === 2 && r.later.every((x) => /^Day \d · Last known: Slight/.test(x) && /confirmed/.test(x)) && /^Last known: Highest: Slight/.test((r.day && r.day.peek[1]) || "") && NOTICE.stalepos.test(notices) && ok0, r);
      else check(`${tag} (${r.asked} SPC requests): leads with unknown, no clear claim · buttons ${JSON.stringify(r.later)} · day ${JSON.stringify(r.day && r.day.peek[1])} · notice '${notices.slice(0, 90)}'`,
        !clear.length && r.later.length === 2 && r.later.every((x) => /^Day \d · Severe risk unknown/.test(x)) && (!NOTICE[kind] || NOTICE[kind].test(notices)) && (!r.day || !r.day.drawErrors.length) && ok0, r);
    } else {
      const line = r.peek.join(" · ") + " · " + r.brief, notices = r.notices.join(" | ");
      if (kind === "inside") check(`${tag}: names the fire area · '${r.peek.join(" / ")}'`, /Elevated/.test(r.peek.join(" ")) && ok0, r);
      else if (kind === "clear") check(`${tag}: confirmed clear may say so · '${r.peek.join(" / ")}'`, CLEAR_FIRE.test(r.peek.join(" ")) && ok0, r);
      else if (kind === "stalepos") check(`${tag}: last-known fire area leads with "Last known" · '${r.peek.join(" / ")}' · notice '${notices.slice(0, 90)}'`, /^Last known: Elevated/.test(r.peek[1] || "") && /Last known: Elevated/.test(r.brief) && NOTICE.stalepos.test(notices) && ok0, r);
      else check(`${tag} (${r.asked} fire requests): leads with unknown · '${r.peek.join(" / ")}' · brief '${r.brief.slice(0, 110)}' · notice '${notices.slice(0, 90)}'`,
        !CLEAR_FIRE.test(line.replace(/[^·]*unknown[^·]*/gi, "")) && /^Fire weather unknown/.test(r.peek[1] || "") && /Fire weather unknown/.test(r.brief) && NOTICE[kind].test(notices) && ok0, r);
    }
  }
  await b.close(); fs.writeFileSync(path.join(OUT, "false-clear-check.json"), JSON.stringify({ host: HOST, at: new Date().toISOString(), results }, null, 1));
  console.log(`${results.length - fails} of ${results.length} passed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
