/* THR-01b false-clear matrix: the summaries beyond B1/B2 may say "no …" / "under …%" only from a confirmed answer.
   SYNTHETIC answers, labelled TEST REPLAY (testreplay=false-clear-matrix), built in the saved real feeds' formats with times
   moved to now, are served for the venue (CVG airport). Surfaces × states, desktop and a 390 px phone:
     d3     SPC Day 3 outlook, Day 3 view (phone line, panel headline, notice)
     ero    WPC excessive rainfall Day 1 (Day 1 view with Flooding on: the venue line, the list, the notice)
     wssi   WPC WSSI-P winter outlook (winter view: headline, per-level chances, phone line, notice)
     nat    national map phone line (NWS alerts)
     fire   SPC fire outlook list ("Outlook areas · Day 1") under failure
   States: inside (area at the venue), clear (confirmed none), down (aborted), 503, expired (valid time ended), stale (clear,
   then failing, clock +3 h), stalepos (area, then failing, clock +3 h), missing (state entry removed), plus surface-specific
   ones (wssi pointdown: windows answer, the venue's chances fail).
   Usage: node tools/threats-false-clear-matrix.js http://host [outDir]      ONLY=d3-down,wssi-pointdown for a subset */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/false-clear-matrix");
if (!HOST) { console.error("usage: node tools/threats-false-clear-matrix.js http://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "/threats" : "/threats.html";
const V = { lat: 39.0446, lon: -84.6723, name: "CVG airport (TEST)" };
const box = (lon, lat, dx, dy) => ({ type: "Polygon", coordinates: [[[lon - dx, lat - dy], [lon + dx, lat - dy], [lon + dx, lat + dy], [lon - dx, lat + dy], [lon - dx, lat - dy]]] });
const stamp = (ms) => new Date(ms).toISOString().slice(0, 16).replace(/[-:T]/g, ""), iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "+00:00");
const space = (ms) => new Date(ms).toISOString().slice(0, 19).replace("T", " "); // WPC "2026-11-20 16:00:00"
const zt = (ms) => { const d = new Date(ms); return String(d.getUTCHours()).padStart(2, "0") + "Z " + d.getUTCFullYear() + "/" + String(d.getUTCMonth() + 1).padStart(2, "0") + "/" + String(d.getUTCDate()).padStart(2, "0"); };
const H = 3600e3;
/* SPC categorical (Day 3) */
const CAT = { TSTM: 2, MRGL: 3, SLGT: 4 };
function spc(kind, now, day) {
  const sh = kind === "expired" ? -60 : (day - 1) * 24, v = now - 2 * H + sh * H, e = now + 18 * H + sh * H, i = v - 10 * 60e3;
  const t = { VALID: stamp(v), EXPIRE: stamp(e), ISSUE: stamp(i), VALID_ISO: iso(v), EXPIRE_ISO: iso(e), ISSUE_ISO: iso(i), FORECASTER: "TEST REPLAY" };
  const f = (L, g) => ({ type: "Feature", geometry: g, properties: { DN: CAT[L], ...t, LABEL: L, LABEL2: L + " (TEST REPLAY)" } });
  return { type: "FeatureCollection", features: kind === "inside" || kind === "expired" || kind === "stalepos" ? [f("TSTM", box(V.lon, V.lat, 4, 3)), f("MRGL", box(V.lon, V.lat, 2.5, 2)), f("SLGT", box(V.lon, V.lat, 1.2, 1))] : [f("TSTM", box(-81.5, 28.5, 1.5, 1.5))] };
}
/* WPC ERO (NOAA map service mirror, the browser's direct path): an area, or WPC's "None Expected" placeholder (confirmed none) */
function ero(kind, now) {
  const sh = kind === "expired" ? -40 : 0, s = now - 2 * H + sh * H, e = now + 18 * H + sh * H, i = s - 30 * 60e3;
  const P = (outlook) => ({ dn: 1, PRODUCT: "Day 1 Excessive Rainfall Potential Forecast (TEST REPLAY)", OUTLOOK: outlook, ISSUE_TIME: space(i), START_TIME: space(s), END_TIME: space(e) });
  if (kind === "inside" || kind === "expired" || kind === "stalepos") return { type: "FeatureCollection", features: [{ type: "Feature", properties: P("Slight (At Least 15%)"), geometry: box(V.lon, V.lat, 1.5, 1) }] };
  return { type: "FeatureCollection", features: [{ type: "Feature", properties: P("None Expected"), geometry: { type: "Point", coordinates: [-98.03, 40.85] } }] };
}
/* WPC WSSI-P (map service): the windows list, the venue's point values per level, the area shapes */
const LAYER_LEVEL = { 10: "WWA", 1: "MINOR", 2: "MODERATE", 3: "MAJOR", 4: "EXTREME" };
/* two windows starting on the next 00Z/12Z boundaries (the 7-day list shows windows starting at 00Z and 12Z) */
const winStarts = (now) => { const b = Math.ceil(now / (12 * H)) * 12 * H; return [b, b + 12 * H]; };
function wssiWindows(now) { return { features: winStarts(now).map((s) => ({ attributes: { validstart: zt(s), validend: zt(s + 24 * H), idp_filedate: now - H } })) }; }
/* the venue's point answer for one level: positives (WWA 70%, Minor 40%) in the windows the case names; nothing = under 5% there */
function wssiPoint(kind, level, now) {
  const [w0, w1] = winStarts(now), wins = kind === "inside" || kind === "stalepos" || kind === "higherfail" || kind === "stalepartial" ? [w0, w1] : kind === "stalediff" ? [w1] : [];
  if (!["WWA", "MINOR"].includes(level) || !wins.length) return { features: [] };
  return { features: wins.map((s) => ({ attributes: { prob: level === "WWA" ? 70 : 40, impact: level, fcsthr: 24, validstart: zt(s), validend: zt(s + 24 * H), idp_filedate: now - H } })) };
}
/* which level's point request fails, per case (partial failure: the other levels answer) */
const FAIL_LEVEL = { wwafail: "WWA", higherfail: "MAJOR", "higherfail-clear": "MAJOR", stalepartial: "MAJOR" };
/* NWS alerts: an empty confirmed answer (clear) */
const alertsBody = () => ({ type: "FeatureCollection", features: [], updated: new Date().toISOString() });
/* SPC fire Day 1/2 (for the fire list cases) */
function fireBody(kind, part, now) {
  if (part === "dryt" || kind === "clear") return { type: "FeatureCollection", features: [] };
  const v = now - 2 * H, e = now + 18 * H;
  return { type: "FeatureCollection", features: [{ type: "Feature", geometry: box(-104.5, 39.5, 1.5, 1), properties: { DN: 5, VALID: stamp(v), EXPIRE: stamp(e), ISSUE: stamp(v - 6e5), VALID_ISO: iso(v), EXPIRE_ISO: iso(e), ISSUE_ISO: iso(v - 6e5), FORECASTER: "TEST REPLAY", LABEL: "ELEV", LABEL2: "Elevated Fire Risk (TEST REPLAY)" } }] };
}
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-expose-headers": "*" };
const ok = (body) => ({ status: 200, headers: { "content-type": "application/json", ...CORS, "x-upstream-fetched-at": new Date().toISOString() }, body: JSON.stringify(body) });
const K = (surface, kinds) => kinds.map((k) => [surface + "-" + k, surface, k]);
const CASES = [
  ...K("d3", ["inside", "clear", "down", "503", "expired", "stale", "stalepos", "missing"]),
  ...K("ero", ["inside", "clear", "down", "503", "expired", "stale", "stalepos", "missing"]),
  ...K("wssi", ["inside", "clear", "pointdown", "point503", "stale", "stalepos", "missing", "wwafail", "higherfail", "higherfail-clear", "stalediff", "stalepartial"]),
  ...K("nat", ["clear", "down", "503", "stale", "missing"]),
  ...K("fire", ["down", "503", "stale", "missing"]),
].filter((c) => !process.env.ONLY || process.env.ONLY.split(",").includes(c[0]));
const results = []; let fails = 0;
const check = (name, okv, detail) => { results.push({ name, ok: !!okv, detail }); if (!okv) fails++; console.log((okv ? "PASS " : "FAIL ") + name + (okv ? "" : " :: " + JSON.stringify(detail).slice(0, 700))); };
async function run(b, dev, [key, surf, kind]) {
  const ctx = await b.newContext(dev === "phone" ? { ...devices["iPhone 13"] } : { viewport: { width: 1440, height: 900 } }), p = await ctx.newPage(), errs = []; let asked = 0, failNow = false;
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 160)));
  await p.addInitScript(() => { try { localStorage.setItem("ops_theme", JSON.stringify("dark")); } catch (e) { /* none */ } });
  const staleish = kind === "stale" || kind === "stalepos" || kind === "stalediff" || kind === "stalepartial";
  if (staleish) await p.clock.install({ time: Date.now() });
  const served = kind === "stale" || kind === "missing" || kind === "higherfail-clear" || kind === "wwafail" ? "clear" : kind === "stalepos" ? "inside" : kind;
  /* the surface under test fails as the case says; every other source of that kind answers "clear" */
  const fail = (r) => { if (kind === "down" || failNow) return r.abort("failed"); if (kind === "503") return r.fulfill({ status: 503, headers: { "content-type": "application/json", ...CORS }, body: '{"error":"unavailable"}' }); return null; };
  await p.route(/day([123])otlk_cat/, (r) => { const d = +r.request().url().match(/day([123])otlk_cat/)[1]; if (surf === "d3" && d === 3) { asked++; return fail(r) || r.fulfill(ok(spc(served, Date.now(), 3))); } return r.fulfill(ok(spc("clear", Date.now(), d))); });
  await p.route(/wpc_precip_hazards\/MapServer\/(\d)\/query/, (r) => { const d = +r.request().url().match(/MapServer\/(\d)\//)[1] + 1; if (surf === "ero" && d === 1) { asked++; return fail(r) || r.fulfill(ok(ero(served, Date.now()))); } return r.fulfill(ok(ero("clear", Date.now()))); });
  await p.route(/\/api\/wpc\/ero\//, (r) => r.abort("failed")); // function path not used on this host
  await p.route(/wpc_wssi_p\/MapServer\/(\d+)\/query/, (r) => { const u = r.request().url(), lv = LAYER_LEVEL[+u.match(/MapServer\/(\d+)\//)[1]];
    if (/returnDistinctValues=true/.test(u)) return r.fulfill(ok(wssiWindows(Date.now())));
    if (/esriGeometryPoint/.test(u)) { if (surf === "wssi") { asked++; if ((kind === "pointdown" || failNow || FAIL_LEVEL[kind] === lv)) return r.abort("failed"); if (kind === "point503") return r.fulfill({ status: 503, headers: CORS, body: "{}" }); } return r.fulfill(ok(wssiPoint(surf === "wssi" ? served : "clear", lv, Date.now()))); }
    return r.fulfill(ok({ type: "FeatureCollection", features: [] })); });
  // SPC mesoscale discussions are not a subject of this matrix: stub both MD paths empty so a live MD can't change the
  // national line ("1 active") and make a case pass or fail by the weather of the hour
  await p.route(/spc\.noaa\.gov\/products\/md\//, (r) => r.fulfill({ status: 200, headers: CORS, contentType: "text/html", body: "<html><body></body></html>" }));
  await p.route(/spc_mesoscale_discussion\/MapServer/, (r) => r.fulfill(ok({ type: "FeatureCollection", features: [] })));
  await p.route(/\/alerts\/active/, (r) => { if (surf === "nat") { asked++; return fail(r) || r.fulfill(ok(alertsBody())); } return r.fulfill(ok(alertsBody())); });
  await p.route(/fire_wx\/day([12])fw_(windrh|dryt)/, (r) => { const m = r.request().url().match(/day([12])fw_(windrh|dryt)/); if (surf === "fire") { asked++; return fail(r) || r.fulfill(ok(fireBody(served, m[2], Date.now()))); } return r.fulfill(ok(fireBody("clear", m[2], Date.now()))); });
  const q = { d3: "view=active&layers=severe", ero: "view=day1&layers=flood", wssi: "view=winter&layers=winter", nat: "view=active&layers=severe&scope=national", fire: "view=fire&layers=fire" }[surf];
  await p.goto(`${HOST}${PAGE}?scenario=live&${q}${surf === "nat" ? "" : `&scope=venue&lat=${V.lat}&lon=${V.lon}&name=${encodeURIComponent(V.name)}`}&radar=0&testreplay=false-clear-matrix`, { waitUntil: "domcontentloaded", timeout: 90000 });
  await p.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 90000 }).catch(() => {});
  await p.waitForTimeout(14000);
  await p.waitForFunction(() => !/Loading official feeds/.test((document.getElementById("txPanelBody") || {}).innerText || ""), null, { timeout: 30000 }).catch(() => {});
  if (staleish) { failNow = true; await p.clock.fastForward("03:00:00"); await p.waitForTimeout(9000); await p.evaluate(() => window.__threats.drawAll()); await p.waitForTimeout(1500); }
  const SRC = { d3: "day3", ero: "ero1", wssi: "wssip", nat: "alerts", fire: "fire1" }[surf];
  /* change the state and read the page in one synchronous step, so a live refresh cannot rebuild the state in between */
  const r = await p.evaluate(([surf, kind, src]) => { const T = window.__threats;
    if (surf === "d3") T.S.view = "day3"; if (surf === "nat") { T.S.pin = null; T.S.scope = "national"; T.S.sel = null; T.S.point = null; }
    if (kind === "missing") delete T.data.state[src]; T.drawAll();
    const body = document.getElementById("txPanelBody");
    return { view: T.S.view, missingHeld: kind !== "missing" || !(src in T.data.state), peek: ["txPeek1", "txPeek2"].map((i) => (document.getElementById(i) || {}).textContent || ""),
      brief: ((body.querySelector(".px-brief") || {}).innerText || "").replace(/\s+/g, " "), text: body.innerText.replace(/\s+/g, " "),
      levels: ((body.querySelector(".px-wlv") || {}).innerText || "").replace(/\s+/g, " "),
      wdays: ((body.querySelector(".px-wdays") || {}).innerText || "").replace(/\s+/g, " "),
      notices: [...body.querySelectorAll(".px-notice")].map((e) => e.innerText.replace(/\s+/g, " ").slice(0, 200)),
      drawErrors: (T.errors || []).map((e) => String(e.message || e).slice(0, 160)) }; }, [surf, kind, SRC]);
  await p.screenshot({ path: path.join(OUT, `${key}-${dev}.png`) }); await ctx.close();
  return { ...r, asked, errs };
}
const UNK = /(unknown|not confirmed|not responding|not loaded|loading|valid time ended|last known)/i;
(async () => {
  const b = await chromium.launch();
  for (const c of CASES) for (const dev of ["desktop", "phone"]) {
    const [key, surf, kind] = c, r = await run(b, dev, c), tag = `(${dev}) ${key} (${r.asked} requests)`, clean = !r.errs.length && !r.drawErrors.length;
    const notice = r.notices.join(" | ");
    if (surf === "d3") {
      const line = r.peek[1], head = r.brief;
      if (kind === "inside") check(`${tag}: Day 3 names the risk · '${line}'`, /Highest: Slight/.test(line) && clean, r);
      else if (kind === "clear") check(`${tag}: confirmed clear · '${line}'`, /No severe risk area/.test(line) && clean, r);
      else if (kind === "stalepos") check(`${tag}: last known · '${line}'`, /^Last known: Highest: Slight/.test(line) && /last confirmed/i.test(notice) && clean, r);
      else check(`${tag}: unknown, never clear · '${line}' · '${head.slice(0, 90)}' · notice '${notice.slice(0, 80)}'`, !/No severe risk area/.test(line + head.replace(/[^·]*unknown[^·]*/gi, "")) && UNK.test(line) && notice.length > 0 && clean, r);
    } else if (surf === "ero") {
      const m = r.text.match(/Excessive rainfall · WPC.{0,260}/i) || [""], sec = m[0];
      if (kind === "inside") check(`${tag}: names the ERO area · '${sec.slice(0, 120)}'`, /At the venue: Slight/.test(sec) && clean, r);
      /* "clear" here is WPC's None Expected placeholder through the NOAA map service mirror, the browser's direct path. The ERO store
         treats an empty mirror answer as unconfirmed by design (the mirror can be empty while WPC has areas), so it must read unknown;
         a confirmed "none" needs WPC's own answer through the Pages /api/wpc forwarder, not available from a local server. */
      else if (kind === "clear") check(`${tag}: empty mirror answer is not a confirmed none · '${sec.slice(0, 140)}'`, !/No excessive rainfall area/.test(sec) && /Excessive rainfall risk unknown/.test(sec) && clean, r);
      else if (kind === "stalepos") check(`${tag}: last known · '${sec.slice(0, 140)}'`, /At the venue: Last known: Slight/.test(sec) && /last confirmed/i.test(sec) && clean, r);
      else check(`${tag}: unknown, never none · '${sec.slice(0, 160)}'`, !/No excessive rainfall area/.test(sec) && !/No excessive rainfall areas/.test(sec) && /Excessive rainfall risk unknown/.test(sec) && /(not loaded|not responding|valid time ended|last confirmed)/i.test(sec) && clean, r);
    } else if (surf === "wssi") {
      const line = r.peek[1], head = r.brief;
      if (kind === "inside") check(`${tag}: names the chance · '${line}' · '${head.slice(0, 80)}'`, /70%/.test(line + head) && clean, r);
      else if (kind === "clear") check(`${tag}: confirmed under 5% / 30% · '${line}' · '${head.slice(0, 80)}'`, /under 30% for any level/.test(line) && /Under 5%|under 5%/.test(head) && clean, r);
      else if (kind === "stalepos") check(`${tag}: last known · '${line}' · '${head.slice(0, 90)}'`, /Last known:/.test(line) && /Last known:/.test(head) && clean, r);
      else if (kind === "higherfail") check(`${tag}: a valid positive is kept and marked incomplete · '${line}' · '${head.slice(0, 120)}' · days '${r.wdays.slice(0, 120)}' · levels '${r.levels.slice(0, 90)}'`,
        /70% at least Winter weather|40% at least Minor|70%|40%/.test(line) && /incomplete/i.test(line) && /incomplete: Major did not answer/i.test(head) && /incomplete/i.test(r.wdays) && /Major unknown/i.test(r.levels) && !/Under 30%|under 5% for|Under 5% for/i.test(line + " " + head + " " + r.wdays) && clean, r);
      else if (kind === "higherfail-clear") check(`${tag}: WWA answered (none), Major failed: the low claim is allowed · '${line}' · '${head.slice(0, 90)}' · levels '${r.levels.slice(0, 90)}'`,
        /under 30% for any level/.test(line) && /Under 5% for winter weather/.test(head) && /Major unknown/i.test(r.levels) && clean, r);
      else if (kind === "wwafail") check(`${tag}: winter weather level failed: no aggregate low claim; its row unknown; levels that answered keep their own values · '${line}' · '${head.slice(0, 100)}' · days '${r.wdays.slice(0, 100)}' · levels '${r.levels.slice(0, 100)}'`,
        /unknown/i.test(line) && /unknown/i.test(head) && !/under 30%|Under 5%|Under 30%/i.test(line + " " + head.replace(r.levels, "") + " " + r.wdays) && /Unknown/.test(r.wdays) && /Winter weather unknown/i.test(r.levels) && clean, r);
      else if (kind === "stalediff") check(`${tag}: stale positive only in the other window: shown window unknown, other window last known · '${line}' · '${head.slice(0, 100)}' · days '${r.wdays.slice(0, 140)}'`,
        /unknown/i.test(line) && /unknown/i.test(head) && !/Under 30%|under 30%|Under 5%|under 5%/.test(line + " " + head + " " + r.wdays + " " + r.levels) && /Unknown/.test(r.wdays) && /last known/i.test(r.wdays)
        && !/no area|when last confirmed/i.test(line + " " + head) && /no current answer for this window/.test(line) && /no current answer for this window/.test(head) && clean, r);
      else if (kind === "stalepartial") check(`${tag}: a partial answer that went stale keeps its missing level unknown and its incomplete label · '${line}' · '${head.slice(0, 160)}' · levels '${r.levels.slice(0, 110)}'`,
        /^.*Last known: 40% at least Minor/.test(line) && /incomplete: Major did not answer/.test(line) && /Last known: 40% chance of at least Minor/.test(head) && /incomplete: Major did not answer/.test(head)
        && /Major unknown/i.test(r.levels) && !/Major under 5%/i.test(r.levels) && clean, r);
      else check(`${tag}: unknown, never "under 5%/30%" · '${line}' · '${head.slice(0, 100)}' · levels '${r.levels.slice(0, 80)}'`, !/under 30% for any level|Under 5% for winter weather|under 5%|Under 30%/i.test(line + " " + head + " " + r.levels + " " + r.wdays) && UNK.test(line) && UNK.test(head) && clean, r);
    } else if (surf === "nat") {
      const line = r.peek[1];
      if (kind === "clear") check(`${tag}: confirmed nothing active · '${line}'`, /Nothing active for the layers on/.test(line) && clean, r);
      else check(`${tag}: national line never "nothing active" unconfirmed · '${line}'`, !/Nothing active/.test(line) && /(unknown|not confirmed)/i.test(line) && clean, r);
    } else {
      const list = (r.text.match(/Outlook areas · Day 1.{0,140}/i) || [""])[0];
      check(`${tag}: fire list never "No areas." unconfirmed · '${list.slice(0, 120)}' · notice '${notice.slice(0, 80)}'`, !/No areas\./.test(list) && /not confirmed/i.test(list) && notice.length > 0 && clean, r);
    }
  }
  await b.close(); fs.writeFileSync(path.join(OUT, "false-clear-matrix.json"), JSON.stringify({ host: HOST, at: new Date().toISOString(), results }, null, 1));
  console.log(`${results.length - fails} of ${results.length} passed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
