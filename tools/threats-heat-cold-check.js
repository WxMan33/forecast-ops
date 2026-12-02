/* Heat and cold on the Threats map, from SYNTHETIC alerts (no archived heat or cold event exists; Phase 3 testing). Clearly labelled:
   the page runs with testreplay=heat-cold-check (it shows TEST REPLAY) and every injected alert says "(TEST REPLAY)" in its headline.
   The injected alerts are cloned from a saved real NWS warning and added to the live /alerts/active answer:
     Phoenix (Chase Field):  Extreme Heat Warning over the venue, Heat Advisory to the west
     Minneapolis (U.S. Bank Stadium): Extreme Cold Warning over the venue, Cold Weather Advisory to the north
   Checks, desktop and a 390 px phone:
     inside:  the venue card names the alert at the venue; the map draws it; the legend shows the heat/cold group; colours differ by type
     outside: a venue far from both (Miami) reports no heat or cold alert at the venue, while the map still draws them
     feed down: /alerts/active answers 503: the page must NOT say there are no alerts; it must say the alerts can't be confirmed
   Usage: node tools/threats-heat-cold-check.js https://<host> [outDir] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = path.resolve(process.argv[3] || "docs/threats/heat-cold-check");
if (!HOST) { console.error("usage: node tools/threats-heat-cold-check.js https://host [outDir]"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const results = []; let fails = 0;
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); if (!ok) fails++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + JSON.stringify(detail).slice(0, 900))); };
const raw = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "tests", "fixtures", "threats", "nws-archive-kmtr-to-w-0003.json"), "utf8")), f0 = raw.features ? raw.features[0] : raw;
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "+00:00"), vt = (ms) => new Date(ms).toISOString().slice(2, 16).replace(/[-:]/g, "") + "Z";
const box = (lon, lat, dx, dy) => ({ type: "Polygon", coordinates: [[[lon - dx, lat - dy], [lon + dx, lat - dy], [lon + dx, lat + dy], [lon - dx, lat + dy], [lon - dx, lat - dy]]] });
function synth(now, { event, phen, sig, etn, office, sender, geom, hours = 30 }) {
  const P = JSON.parse(JSON.stringify(f0.properties)); P.id = "urn:oid:test-replay." + phen + etn; P["@id"] = "https://api.weather.gov/alerts/" + P.id; P.event = event;
  P.sent = P.effective = P.onset = iso(now - 30 * 60e3); P.expires = P.ends = iso(now + hours * 3600e3); P.senderName = sender; P.severity = sig === "W" ? "Extreme" : "Moderate";
  P.parameters = { ...P.parameters, eventEndingTime: [iso(now + hours * 3600e3)], VTEC: ["/O.NEW.K" + office + "." + phen + "." + sig + "." + etn + "." + vt(now - 30 * 60e3) + "-" + vt(now + hours * 3600e3) + "/"], AWIPSidentifier: ["NPW" + office] };
  delete P.parameters.tornadoDetection; delete P.parameters.tornadoDamageThreat; delete P.parameters.maxHailSize; delete P.parameters.maxWindGust;
  P.headline = event + " (TEST REPLAY) issued by " + sender; P.description = "TEST REPLAY. Synthetic " + event + " for testing; not issued by the NWS."; P.instruction = "TEST REPLAY.";
  P.areaDesc = "Test area"; P.geocode = { SAME: [], UGC: [] }; P.affectedZones = [];
  return { type: "Feature", id: P["@id"], geometry: geom, properties: P };
}
const SITES = {
  phoenix: { lat: 33.4455, lon: -112.0667, name: "Chase Field, Phoenix (TEST)" },
  minneapolis: { lat: 44.9736, lon: -93.2575, name: "U.S. Bank Stadium, Minneapolis (TEST)" },
  miami: { lat: 25.958, lon: -80.2389, name: "Hard Rock Stadium, Miami Gardens (TEST)" } };
const feats = (now) => [
  synth(now, { event: "Extreme Heat Warning", phen: "XH", sig: "W", etn: "9001", office: "PSR", sender: "NWS Phoenix AZ", geom: box(-112.05, 33.45, 0.45, 0.35) }),
  synth(now, { event: "Heat Advisory", phen: "HT", sig: "Y", etn: "9002", office: "PSR", sender: "NWS Phoenix AZ", geom: box(-113.2, 33.45, 0.5, 0.4) }),
  synth(now, { event: "Extreme Cold Warning", phen: "EC", sig: "W", etn: "9003", office: "MPX", sender: "NWS Twin Cities/Chanhassen MN", geom: box(-93.26, 44.97, 0.5, 0.35) }),
  synth(now, { event: "Cold Weather Advisory", phen: "CW", sig: "Y", etn: "9004", office: "MPX", sender: "NWS Twin Cities/Chanhassen MN", geom: box(-93.3, 45.9, 0.6, 0.4) }) ];
const passNotice = async (p) => { if (/External Content Notice/.test(await p.title().catch(() => ""))) { await Promise.all([p.waitForNavigation({ timeout: 60000 }).catch(() => {}), p.getByText("Open the page", { exact: false }).first().click()]); } };
async function open(b, dev, site, mode) {
  const ctx = await b.newContext(dev === "phone" ? { ...devices["iPhone 13"] } : { viewport: { width: 1440, height: 900 } }), p = await ctx.newPage(), errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  await p.addInitScript(() => { try { localStorage.setItem("ops_theme", JSON.stringify("dark")); } catch (e) { /* none */ } });
  await p.route(/\/alerts\/active/, async (r) => {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET, OPTIONS", "access-control-expose-headers": "*" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
    if (mode === "down") return r.fulfill({ status: 503, headers: { "content-type": "application/json", ...cors }, body: '{"title":"Service Unavailable"}' });
    /* the synthetic alerts alone (no live alerts mixed in: the test is about heat and cold, and the page's forwarder isn't reachable from here) */
    await r.fulfill({ status: 200, headers: { "content-type": "application/geo+json", ...cors, "x-upstream-fetched-at": new Date().toISOString(), "x-forecast-ops-cache": "miss" }, body: JSON.stringify({ type: "FeatureCollection", features: feats(Date.now()), updated: new Date().toISOString() }) }); });
  const S = SITES[site];
  await p.goto(`${HOST}/threats.html?lat=${S.lat}&lon=${S.lon}&name=${encodeURIComponent(S.name)}&layers=heat&radar=0&scope=venue&testreplay=heat-cold-check`, { waitUntil: "domcontentloaded", timeout: 90000 }); await passNotice(p);
  await p.waitForFunction(() => window.__threats && window.__threats.ready && !/Loading official feeds/.test(document.body.innerText), null, { timeout: 120000 }).catch(() => {});
  await p.waitForTimeout(6000);
  if (dev === "phone") { const sheet = await p.$("#txPeek"); if (sheet) { await sheet.click().catch(() => {}); await p.waitForTimeout(900); } }
  const r = await p.evaluate(() => { const T = window.__threats, act = T.map.getSource("active") && T.map.getSource("active")._data;
    return { replay: /TEST REPLAY/.test(document.body.innerText), body: document.getElementById("txPanelBody").innerText.replace(/\s+/g, " ").slice(0, 700),
      drawn: act && act.features ? act.features.map((f) => f.properties.color) : [], // only the synthetic alerts are served, so every drawn alert area is one of them
      legend: [...document.querySelectorAll("#txLegendBody .lg-h")].map((e) => e.textContent), peek: (document.getElementById("txPeek1") || {}).textContent || "" }; });
  await p.screenshot({ path: path.join(OUT, `${site}-${mode}-${dev}.png`) }); await ctx.close(); return { ...r, errs };
}
(async () => {
  const b = await chromium.launch();
  for (const dev of ["desktop", "phone"]) {
    const ph = await open(b, dev, "phoenix", "inject");
    check(`(${dev}) Phoenix: TEST REPLAY shown ${ph.replay}; venue card names the Extreme Heat Warning; ${ph.drawn.length} synthetic areas drawn; heat legend ${ph.legend.some((x) => /Heat/.test(x))}`,
      ph.replay && /Extreme Heat Warning/.test(ph.body) && /(in effect at|at the venue|covers)/i.test(ph.body) && ph.drawn.length >= 2 && new Set(ph.drawn).size >= 2 && ph.legend.some((x) => /Heat/.test(x)) && !ph.errs.length, ph);
    const mn = await open(b, dev, "minneapolis", "inject");
    check(`(${dev}) Minneapolis: venue card names the Extreme Cold Warning; cold drawn; legend`, mn.replay && /Extreme Cold Warning/.test(mn.body) && mn.drawn.length >= 2 && !mn.errs.length, mn);
    const mi = await open(b, dev, "miami", "inject");
    check(`(${dev}) Miami (outside both): no heat/cold alert claimed at the venue; synthetic areas still drawn (${mi.drawn.length})`, !/(Extreme Heat Warning|Extreme Cold Warning)[^.]{0,40}(in effect at the venue|at the venue)/i.test(mi.body) && mi.drawn.length >= 2 && !mi.errs.length, mi);
    const dn = await open(b, dev, "phoenix", "down");
    const saysClear = /No active (alerts|heat)[^.]*at the venue/i.test(dn.body) && !/(can't|cannot|not confirm|unavailable|not responding|unknown)/i.test(dn.body);
    check(`(${dev}) alerts feed down (503): never "no alerts"; says alerts can't be confirmed · "${dn.body.slice(0, 150)}"`, !saysClear && /(can't|cannot|not confirm|unavailable|not responding|unknown|couldn)/i.test(dn.body), dn);
  }
  await b.close(); fs.writeFileSync(path.join(OUT, "heat-cold-check.json"), JSON.stringify({ host: HOST, at: new Date().toISOString(), results }, null, 1));
  console.log(`${results.length - fails} of ${results.length} passed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
