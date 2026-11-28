/* NWS storm updates from Public Information Statements: damage surveys (a tornado is "confirmed" only when its own section
   gives a rating), revisions (newest wins, says what it replaced), snowfall summaries (**METADATA** rows), and unrelated
   statements (never shown). Real statements: tests/fixtures/threats/pns/ (api.weather.gov, Nov 22-28, 2026; NWS Des Moines
   Greenfield series from the IEM text archive, May 22-24, 2024). Run: node tests/threats-pns.test.js */
"use strict";
const assert = require("assert"), fs = require("fs"), path = require("path");
const F = require("../assets/threats-feeds.js");
const load = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "threats", "pns", f + ".json"), "utf8"));
const parse = (f) => F.parsePNS(load(f));
let n = 0; const ok = (name, fn) => { fn(); n++; console.log("ok -", name); };
const MFL = parse("nws-pns-kmfl-tornado-survey-20261122"), PBZ = parse("nws-pns-kpbz-snowfall-20261128"), DVN = parse("nws-pns-kdvn-weather-radio-outage-20261123");
const DMX = ["202405221707", "202405222138", "202405231617", "202405232058", "202405232219"].map((s) => parse("iem-pns-kdmx-" + s));
const FAU = { lat: 26.3756, lon: -80.1012, office: "MFL" }, GREENFIELD = { lat: 41.3053, lon: -94.4613, office: "DMX" };

ok("a damage survey: office, headline, the tornado's rating, dates, places and path points, preliminary, link to the text", () => {
  assert.strictEqual(MFL.kind, "survey"); assert.strictEqual(MFL.office, "MFL"); assert.strictEqual(MFL.officeName, "NWS Miami FL");
  assert.strictEqual(MFL.title, "NWS DAMAGE SURVEY FOR SOUTHERN PALM BEACH COUNTY TORNADO EVENT"); assert.strictEqual(MFL.issued, "2026-11-22T23:09:00.000Z");
  assert.strictEqual(MFL.preliminary, true); assert.strictEqual(MFL.surveys.length, 1);
  const s = MFL.surveys[0]; assert.strictEqual(s.name, "Southern Palm Beach County Tornado"); assert.strictEqual(s.rating, "EF1"); assert.strictEqual(s.tornado, true);
  assert.strictEqual(s.eventDate, "2026-11-21"); assert.deepStrictEqual(s.start, { text: "3 S Boca Raton Equestrian / Palm Beach / FL", place: "Boca Raton Equestrian", county: "Palm Beach", st: "FL" });
  assert.deepStrictEqual(s.points, [[-80.1992, 26.3983], [-80.147, 26.4961]]); assert.strictEqual(s.peakWind, "102 mph"); assert.strictEqual(s.pathLength, "7.64 miles");
  assert.strictEqual(MFL.textUrl, "https://mesonet.agron.iastate.edu/p.php?pid=202611222309-KMFL-NOUS42-PNSMFL");
});
ok("the venue near the path gets 'NWS confirms EF1 tornado near …'; a venue 60 mi away and a week later get nothing", () => {
  const now = Date.parse("2026-11-23T01:00:00Z"), u = F.pnsUpdates([MFL], FAU, { now });
  assert.strictEqual(u.length, 1); assert.strictEqual(u[0].confirmed, true); assert.strictEqual(F.pnsHeadline(u[0]), "NWS confirms EF1 tornado near Boca Raton Equestrian, FL");
  assert.strictEqual(u[0].eventDate, "2026-11-21"); assert.strictEqual(u[0].officeName, "NWS Miami FL"); assert.ok(u[0].distanceKm > 6 && u[0].distanceKm < 12, String(u[0].distanceKm)); // FAU Stadium is about 5 mi east of the path
  assert.strictEqual(F.pnsUpdates([MFL], { lat: 27.3, lon: -80.4, office: "MLB" }, { now }).length, 0); // Port St. Lucie, about 100 km north
  assert.strictEqual(F.pnsUpdates([MFL], FAU, { now: Date.parse("2026-12-01T00:00:00Z") }).length, 0); // older than 7 days
  assert.strictEqual(F.pnsUpdates([MFL], FAU, { now: Date.parse("2026-11-22T20:00:00Z") }).length, 0); // not issued yet
});
ok("no rating, no 'confirms': a first statement without a Rating row, and a survey of straight-line winds", () => {
  const u = F.pnsUpdates([DMX[0]], GREENFIELD, { now: Date.parse("2024-05-22T18:00:00Z") });
  assert.strictEqual(u.length, 1); assert.strictEqual(u[0].confirmed, false); assert.strictEqual(u[0].rating, null);
  assert.strictEqual(F.pnsHeadline(u[0]), "NWS damage survey: Greenfield Tornado"); assert.ok(/at least EF-3 damage in Greenfield/.test(u[0].note));
  // no coordinates yet: shown for a venue in the issuing office's area only
  assert.strictEqual(F.pnsUpdates([DMX[0]], { ...GREENFIELD, office: "OAX" }, { now: Date.parse("2024-05-22T18:00:00Z") }).length, 0);
  const wind = F.parsePNS({ ...load("nws-pns-kmfl-tornado-survey-20261122"), productText: load("nws-pns-kmfl-tornado-survey-20261122").productText.replace(".Southern Palm Beach County Tornado...", ".Southern Palm Beach County Downburst...").replace(/Rating:\s+EF-1/, "Rating:                 N/A") });
  const w = F.pnsUpdates([wind], FAU, { now: Date.parse("2026-11-23T01:00:00Z") });
  assert.strictEqual(w.length, 1); assert.strictEqual(w[0].confirmed, false); assert.ok(!/confirms|tornado/i.test(F.pnsHeadline(w[0])), F.pnsHeadline(w[0]));
});
ok("a revised survey: the newest statement for each tornado wins and says the first one gave no rating", () => {
  const u = F.pnsUpdates(DMX, GREENFIELD, { now: Date.parse("2024-05-24T00:00:00Z") }), g = u.find((x) => x.section === "Greenfield Tornado");
  assert.ok(g); assert.strictEqual(g.rating, "EF4"); assert.strictEqual(g.confirmed, true); assert.strictEqual(g.update, 2); assert.strictEqual(g.revisions, 2);
  assert.strictEqual(g.firstRated, false); assert.strictEqual(g.firstIssued, "2024-05-22T17:07:00.000Z"); assert.strictEqual(g.issued, "2024-05-23T20:58:00.000Z");
  assert.strictEqual(F.pnsHeadline(g), "NWS confirms EF4 tornado near Greenfield, IA"); assert.strictEqual(u[0], g, "the tornado at the venue comes first"); assert.strictEqual(u.filter((x) => x.section === "Greenfield Tornado").length, 1);
  // the same tornado given a different rating by a later statement: the change is named
  const later = F.parsePNS({ ...load("iem-pns-kdmx-202405232058"), id: "later", issuanceTime: "2024-05-23T23:30:00+00:00", productText: load("iem-pns-kdmx-202405232058").productText.replace("Rating:                 EF4", "Rating:                 EF3") });
  const r = F.pnsUpdates([...DMX, later], GREENFIELD, { now: Date.parse("2024-05-24T00:00:00Z") }).find((x) => x.section === "Greenfield Tornado");
  assert.strictEqual(r.rating, "EF3"); assert.deepStrictEqual(r.priorRatings, ["EF4"]); assert.strictEqual(r.revisions, 3);
});
ok("a snowfall summary: the **METADATA** rows, the most near the venue, nothing for a venue without reports nearby", () => {
  assert.strictEqual(PBZ.kind, "snow"); assert.strictEqual(PBZ.reports.length, 2); assert.deepStrictEqual(PBZ.reports[1].point, [-79.4322, 39.098]);
  const u = F.pnsUpdates([PBZ], { lat: 39.0234, lon: -79.4598, office: "PBZ" }, { now: Date.parse("2026-11-28T20:30:00Z") });
  assert.strictEqual(u.length, 1); assert.strictEqual(u[0].type, "snow"); assert.strictEqual(u[0].count, 2); assert.strictEqual(u[0].top.amount, 3.601);
  assert.strictEqual(F.pnsHeadline(u[0]), "NWS snowfall reports: up to 3.6 in within 25 mi"); assert.strictEqual(u[0].eventDate, "2026-11-28");
  assert.strictEqual(F.pnsUpdates([PBZ], { lat: 40.4468, lon: -80.0158, office: "PBZ" }, { now: Date.parse("2026-11-28T20:30:00Z") }).length, 0);
});
ok("an unrelated statement (a weather radio outage) is 'other' and never shown, even in its own office's area", () => {
  assert.strictEqual(DVN.kind, "other"); assert.strictEqual(DVN.surveys.length, 0); assert.strictEqual(DVN.reports.length, 0);
  assert.strictEqual(F.pnsUpdates([DVN], { lat: 40.4709, lon: -90.6807, office: "DVN" }, { now: Date.parse("2026-11-23T22:00:00Z") }).length, 0);
});
ok("dates as statements write them; offices near a venue", () => {
  assert.strictEqual(F.pnsDate("NWS Damage Survey for 05/21/24 Tornado Event"), "2024-05-21"); assert.strictEqual(F.pnsDate("November 20-21, 2026 Preliminary Snowfall"), "2026-11-20");
  assert.strictEqual(F.pnsDate("May 24, 2024 Tornado Event"), "2024-05-24"); assert.strictEqual(F.pnsDate("no date"), null); assert.strictEqual(F.pnsOffice("PAFC"), "AFC");
  const o = F.pnsOffices(39.0446, -84.6723, "ILN"); assert.ok(o.includes("ILN") && o.includes("LMK") && o.includes("IND") && !o.includes("MFL"), o.join());
});
console.log("# pass " + n); console.log("# fail 0");
