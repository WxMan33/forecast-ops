/* Threats regression check (heads-up#76): the outlook-day "Active now" card names the day shown (Day 3 said "Day 2"), and the
   phone sheet peek never reads like an all-clear while a source is not confirmed (NWS alerts answering 503).
   Outside requests answer an empty FeatureCollection (TEST REPLAY) unless a case injects an alert or a failure.
   Usage: node tools/threats-peek-check.js http://host [outDir] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = process.argv[3] ? path.resolve(process.argv[3]) : null;
if (!HOST) { console.error("usage: node tools/threats-peek-check.js http://host [outDir]"); process.exit(2); }
if (OUT) fs.mkdirSync(OUT, { recursive: true });
const ONLY = (process.env.ONLY || "").split(",").filter(Boolean);
const V = "lat=39.0446&lon=-84.6723&name=CVG+(TEST)";
const raw = JSON.parse(fs.readFileSync(path.join(__dirname, "../tests/fixtures/threats/nws-archive-kmtr-to-w-0003.json"), "utf8")), f0 = raw.features ? raw.features[0] : raw;
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "+00:00"), vt = (ms) => new Date(ms).toISOString().slice(2, 16).replace(/[-:]/g, "") + "Z";
function floodWarning(now) { // a synthetic Flood Warning over the test venue, clearly marked TEST REPLAY
  const P = JSON.parse(JSON.stringify(f0.properties)); P.id = "urn:oid:test-replay.FA9101"; P["@id"] = "https://api.weather.gov/alerts/" + P.id; P.event = "Flood Warning";
  P.sent = P.effective = P.onset = iso(now - 30 * 60e3); P.expires = P.ends = iso(now + 30 * 3600e3); P.senderName = "NWS Wilmington OH"; P.severity = "Severe";
  P.parameters = { ...P.parameters, eventEndingTime: [iso(now + 30 * 3600e3)], VTEC: ["/O.NEW.KILN.FA.W.9101." + vt(now - 30 * 60e3) + "-" + vt(now + 30 * 3600e3) + "/"], AWIPSidentifier: ["FLWILN"] };
  for (const k of ["tornadoDetection", "tornadoDamageThreat", "maxHailSize", "maxWindGust"]) delete P.parameters[k];
  P.headline = "Flood Warning (TEST REPLAY) issued by NWS Wilmington OH"; P.description = "TEST REPLAY. Synthetic Flood Warning; not issued by the NWS."; P.instruction = "TEST REPLAY.";
  P.areaDesc = "Test area"; P.geocode = { SAME: [], UGC: [] }; P.affectedZones = [];
  const lon = -84.67, lat = 39.05, dx = 0.35, dy = 0.25;
  return { type: "Feature", id: P["@id"], geometry: { type: "Polygon", coordinates: [[[lon - dx, lat - dy], [lon + dx, lat - dy], [lon + dx, lat + dy], [lon - dx, lat + dy], [lon - dx, lat - dy]]] }, properties: P };
}
let pass = 0, fail = 0;
const check = (name, ok, info) => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (info ? " — " + info : "")); };
async function open(b, o) { // o: { dev, embed, qs, alert, fail }
  const ctx = await b.newContext(o.dev === "phone" ? { ...devices["iPhone 13"] } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage(), host = new URL(HOST).host, now = Date.now();
  await p.route(/.*/, (r) => { const u = r.request().url(), h = new URL(u).host;
    if (h === host || /fonts\.|cartocdn|basemaps|unpkg|jsdelivr|cdnjs|openfreemap/.test(h)) return r.continue();
    if (o.fail && o.fail.test(u)) return r.fulfill({ status: 503, body: "unavailable" });
    if (o.alert && /api\.weather\.gov\/alerts\/active/.test(u)) return r.fulfill({ status: 200, headers: { "content-type": "application/geo+json", "access-control-allow-origin": "*" }, body: JSON.stringify({ type: "FeatureCollection", features: [floodWarning(now)] }) });
    return r.fulfill({ status: 200, headers: { "content-type": "application/json", "access-control-allow-origin": "*" }, body: '{"type":"FeatureCollection","features":[]}' }); });
  let f = p;
  if (o.embed) {
    await p.goto(HOST + "/index.html?" + V, { timeout: 90000 }); await p.locator("#threatsCard").scrollIntoViewIfNeeded().catch(() => {});
    await p.waitForFunction(() => { const fr = document.getElementById("txFrame"); return fr && fr.getAttribute("src"); }, null, { timeout: 30000 });
    if (o.qs) await p.evaluate((q) => { const fr = document.getElementById("txFrame"); fr.setAttribute("src", fr.getAttribute("src") + "&" + q); }, o.qs);
    await p.waitForTimeout(1500); f = await (await p.$("#txFrame")).contentFrame();
  } else await p.goto(HOST + "/threats.html?" + V + "&scope=venue" + (o.qs ? "&" + o.qs : ""), { timeout: 90000 });
  await f.waitForFunction(() => window.__threats && window.__threats.ready, null, { timeout: 60000 }).catch(() => {});
  return { ctx, p, f };
}
const want = (k) => !ONLY.length || ONLY.includes(k);
(async () => {
  const b = await chromium.launch();
  if (want("dayn")) for (const day of [2, 3]) { // the Active-now card in the outlook-day panel names the day being shown
    const { ctx, p, f } = await open(b, { dev: "desktop", qs: "view=day" + day, alert: true });
    await f.waitForFunction(() => document.querySelector('[data-view-go="active"] .tx-meta'), null, { timeout: 30000 }).catch(() => {});
    const meta = await f.evaluate(() => { const e = document.querySelector('[data-view-go="active"] .tx-meta'); return e ? e.textContent : null; });
    check(`Day ${day} panel: Active now card names Day ${day}`, meta != null && meta.includes(`Not drawn on the Day ${day} map`) && !new RegExp(`Day (?!${day}\\b)\\d map`).test(meta), JSON.stringify(meta));
    if (OUT) await p.screenshot({ path: path.join(OUT, `dayn-day${day}.png`) });
    await ctx.close();
  }
  if (want("peek")) for (const embed of [false, true]) { // phone sheet peek with NWS alerts answering 503: leads with "Not fully confirmed", never a clear
    const where = embed ? "Overview embed" : "standalone";
    const { ctx, p, f } = await open(b, { dev: "phone", embed, fail: /api\.weather\.gov\/alerts/ });
    await f.waitForFunction(() => { const e = document.getElementById("txPeek1"); return e && e.textContent && !/^Next 7 days at /.test(e.textContent) && !/Loading/.test((document.getElementById("txPeek2") || {}).textContent || ""); }, null, { timeout: 45000 }).catch(() => {});
    await p.waitForTimeout(1500);
    const s = await f.evaluate(() => ({ p1: (document.getElementById("txPeek1") || {}).textContent || "", p2: (document.getElementById("txPeek2") || {}).textContent || "", big: (document.querySelector(".px-olhead .px-big") || {}).textContent || "" }));
    check(`${where} phone, NWS alerts 503: peek leads with 'Not fully confirmed'`, /^Not fully confirmed/.test(s.p1), JSON.stringify(s.p1));
    check(`${where} phone, NWS alerts 503: peek never reads as a clear`, !/^(Next 7 days: )?no significant threat|^No significant threats? |no alerts or outlook risks/i.test(s.p1), JSON.stringify(s.p1));
    check(`${where} phone, NWS alerts 503: second line says a source didn't answer`, /didn't answer/.test(s.p2), JSON.stringify(s.p2));
    check(`${where} phone, NWS alerts 503: panel heading stays 'Outlook not fully confirmed'`, /not fully confirmed/i.test(s.big), JSON.stringify(s.big));
    if (OUT) await p.screenshot({ path: path.join(OUT, `peek-503-${embed ? "overview" : "standalone"}-phone.png`) });
    await ctx.close();
  }
  await b.close();
  console.log(`${pass} of ${pass + fail} passed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
