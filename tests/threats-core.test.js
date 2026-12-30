/* Weather threats preview: venue relationship, ordering, grouping, change rows and source states.
   Run: node tests/threats-core.test.js */
"use strict";
const assert = require("assert");
const T = require("../assets/threats-core.js"), D = require("../assets/threats-demo.js");
let n = 0; const ok = (name, fn) => { fn(); n++; console.log("ok -", name); };
const s = D.scenario("overlap"), byKind = (k) => s.products.find((p) => p.kind === k);
const W = byKind("warning"), A = byKind("watch"), M = byKind("md");

ok("venue inside the warning is covered by warning, watch and MD", () => {
  for (const p of [W, A, M]) assert.strictEqual(T.relation(p, D.VENUES.inside).kind, "covers", p.id);
});
ok("venue near the warning edge is 'near', not covered, with distance and direction", () => {
  const r = T.relation(W, D.VENUES.edge);
  assert.strictEqual(r.kind, "near"); assert.ok(r.km > 0 && r.km < T.NEAR_KM); assert.ok(/north/.test(r.dir));
  assert.match(T.relationText(r, W), /^2 miles north\w* of the venue · the venue is outside the warning area$/);
});
ok("venue outside the warning stays inside the watch", () => {
  assert.strictEqual(T.relation(W, D.VENUES.outside).kind, "outside");
  assert.strictEqual(T.relation(A, D.VENUES.outside).kind, "covers");
});
ok("moving the venue never changes the products", () => {
  const before = JSON.stringify(s.products); for (const v of Object.values(D.VENUES)) s.products.forEach((p) => T.relation(p, v));
  assert.strictEqual(JSON.stringify(s.products), before);
});
ok("MD wording is a discussion area, not something in effect", () => {
  assert.strictEqual(T.relationText(T.relation(M, D.VENUES.inside), M), "Discussion area includes the venue");
  assert.strictEqual(T.relationText(T.relation(A, D.VENUES.inside), A), "In effect at the venue");
  assert.match(T.relationText(T.relation(M, D.VENUES.outside), M), /^Discussion area 13 miles south of the venue$/);
});
ok("a warning that reaches its expiration during an outage is flagged, not cleared", () => {
  const e = D.scenario("outage-expired"), w = e.products.find((p) => p.kind === "warning"), now = Date.parse(e.clock);
  assert.ok(Date.parse(w.expires) <= now);
  assert.strictEqual(T.expiredUnconfirmed(w, e.sources.alerts, now), true);
  assert.strictEqual(T.expiredUnconfirmed(w, { state: "ok", lastOk: e.clock }, now), false);
});
ok("several-regions fixture: tornado warnings lead, groups stay separate by region", () => {
  const m = D.scenario("multi"), g = T.group(m.products);
  assert.ok(g.length >= 4, "regions " + g.length);
  assert.ok(/Tornado Warning/.test(g[0].lead.event) && /Tornado Warning/.test(g[1].lead.event));
  assert.ok(m.products.filter((p) => p.kind === "warning").length >= 6);
});
ok("a product without geometry is 'unknown', never 'outside'", () => {
  const r = T.relation({ ...W, geometry: null }, D.VENUES.inside);
  assert.strictEqual(r.kind, "unknown"); assert.match(T.relationText(r), /not drawn/);
});
ok("ordering: warning > watch > MD > outlooks (highest category first); tornado before severe thunderstorm", () => {
  const sorted = T.sort([...s.products].reverse());
  assert.deepStrictEqual(sorted.slice(0, 3).map((p) => p.kind), ["warning", "watch", "md"]);
  assert.strictEqual(sorted[3].category, "ENH");
  const svr = { ...W, id: "svr", event: "Severe Thunderstorm Warning" };
  assert.deepStrictEqual(T.sort([svr, W]).map((p) => p.id), [W.id, "svr"]);
});
ok("overlapping warning, watch and MD form one group led by the warning", () => {
  const g = T.group(s.products, [{ name: "Cincinnati, OH", lat: 39.1, lon: -84.5 }, { name: "Dallas", lat: 32.8, lon: -96.8 }]);
  assert.strictEqual(g.length, 1); assert.strictEqual(g[0].lead.id, W.id); assert.strictEqual(g[0].items.length, 3); assert.strictEqual(g[0].name, "Near Cincinnati, OH");
});
ok("separate areas stay separate groups", () => {
  const far = { ...A, id: "far", geometry: { type: "Polygon", coordinates: [[[-100, 33], [-98, 33], [-98, 35], [-100, 35], [-100, 33]]] } };
  assert.strictEqual(T.group([W, far]).length, 2);
});
ok("outlook at the venue is the highest containing category", () => {
  const d1 = s.products.filter((p) => p.kind === "outlook" && p.day === 1);
  assert.strictEqual(T.outlookAt(d1, [D.VENUES.inside.lon, D.VENUES.inside.lat]).category, "ENH");
  assert.strictEqual(T.outlookAt(d1, [-120, 40]), null);
});
ok("'What changed' only with an earlier version of the same product", () => {
  const c = T.changes(W, (x) => x);
  assert.ok(c && c.lines.some((l) => /Area reduced/.test(l)) && c.lines.some((l) => /Expiration unchanged/.test(l)));
  assert.strictEqual(T.changes(A, (x) => x), null);
  assert.strictEqual(T.changes({ ...W, previous: { ...W.previous, id: "other" } }, (x) => x), null);
});
ok("source states: empty success, stale, failed with a last copy, never-reached", () => {
  const now = Date.parse(D.CLOCK);
  assert.strictEqual(T.sourceState({ state: "ok", lastOk: D.CLOCK, count: 0 }, now).kind, "empty");
  assert.strictEqual(T.sourceState({ state: "ok", lastOk: D.CLOCK, count: 2 }, now).kind, "current");
  assert.strictEqual(T.sourceState({ state: "ok", lastOk: "2026-11-20T20:30:00Z", count: 2 }, now, 10).kind, "stale");
  assert.strictEqual(T.sourceState({ state: "failed", lastOk: "2026-11-20T20:41:00Z", count: 2 }, now).kind, "stale");
  assert.strictEqual(T.sourceState({ state: "failed", lastOk: null }, now).kind, "unavailable");
});
ok("unavailable scenario keeps the last NWS products (not cleared) and has no MD source", () => {
  const u = D.scenario("unavailable");
  assert.ok(u.products.some((p) => p.kind === "warning"));
  assert.strictEqual(u.sources.md.lastOk, null);
});
ok("quiet scenario has no active products and successful empty checks", () => {
  const q = D.scenario("quiet");
  assert.strictEqual(q.products.filter((p) => p.kind !== "outlook").length, 0);
  assert.strictEqual(T.sourceState(q.sources.alerts, Date.parse(q.clock)).kind, "empty");
});
ok("times show in the venue zone, with UTC for SPC products", () => {
  assert.strictEqual(T.fmtTime(W.expires, "America/New_York"), "4:15 PM EST");
  assert.strictEqual(T.fmtZ("2026-11-20T16:30:00Z"), "1630Z");
  assert.strictEqual(T.untilText(W.expires, Date.parse(D.CLOCK)), "17 min left");
});
ok("contains(): a missing or non-numeric point is never inside (live zone-based alerts can lack a location until their zone shapes load)", () => {
  const sq = { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]] };
  assert.strictEqual(T.contains(sq, null), false); assert.strictEqual(T.contains(sq, undefined), false); assert.strictEqual(T.contains(sq, [NaN, 0.5]), false); assert.strictEqual(T.contains(sq, [0.5, 0.5]), true);
});
ok("sweep Dec 26: an expiry on another day names the day; the Day N note names its own day", () => {
  const fs = require("fs"), path = require("path"); // a warning ending on another day named only the clock time ("Until 4:00 AM EST · 64 h 14 min left")
  const now = Date.parse("2026-12-26T16:46:00Z"), tz = "America/New_York";
  assert.strictEqual(T.otherDay("2026-12-26T21:00:00Z", now, tz), false);   // 4 PM today
  assert.strictEqual(T.otherDay("2026-12-27T04:59:00Z", now, tz), false);   // 11:59 PM today in ET (already tomorrow in UTC)
  assert.strictEqual(T.otherDay("2026-12-27T05:00:00Z", now, tz), true);    // midnight: tomorrow
  assert.strictEqual(T.otherDay("2026-12-29T09:00:00Z", now, tz), true);    // 64 h out
  const src = fs.readFileSync(path.join(__dirname, "..", "assets", "threats.js"), "utf8");
  assert.ok(!/"Not drawn on the Day 2 map/.test(src), "Day 3 view said Day 2");
  assert.ok(!/[^.\w]t\(p\.expires\)/.test(src), "an expiry printed without its day (use tEnd)"); // all end-time sites go through tEnd
  assert.ok(/const tEnd = \(iso\) => t\(iso, T\.otherDay\(iso, now, tz\(\)\)\)/.test(src), "tEnd names the day when it is not today");
});

ok("credits: the Threat Map footer names its own sources, not Open-Meteo (it shows no Open-Meteo data)", () => {
  const fs = require("fs"), path = require("path"), root = path.join(__dirname, "..");
  const body = (/<body[^>]*>/.exec(fs.readFileSync(path.join(root, "threats.html"), "utf8")) || [""])[0], credit = (/data-credit="([^"]*)"/.exec(body) || [])[1] || "";
  assert.ok(/NOAA/.test(credit) && /AirNow/.test(credit) && /NIFC/.test(credit) && /Iowa Environmental Mesonet/.test(credit), "per-source credit: " + credit);
  assert.ok(!/Open-Meteo/.test(credit), "no Open-Meteo credit on the Threat Map");
  assert.ok(/document\.body\.dataset\.credit \? esc\(document\.body\.dataset\.credit\)/.test(fs.readFileSync(path.join(root, "assets", "ops.js"), "utf8")), "the shared footer uses a page's own credit");
});

ok("a venue's fallback zone: the nearest county's IANA zone, split Gulf County by its line, else longitude (approximate)", () => {
  const labels = require("../assets/geo/county-labels.json"), table = require("../assets/geo/county-tz.json"), Z = (lat, lon) => T.venueZone(labels, table, lat, lon);
  for (const [lat, lon, tz, county] of [[39.10, -84.51, "America/New_York", "Hamilton, OH"], [39.05, -84.67, "America/New_York", "Boone, KY"],
    [37.08, -88.60, "America/Chicago", "McCracken, KY"], [39.74, -104.99, "America/Denver", "Denver, CO"], [39.77, -86.16, "America/Indiana/Indianapolis", "Marion, IN"],
    [29.81, -85.30, "America/New_York", "Gulf, FL"], [30.11, -85.20, "America/Chicago", "Gulf, FL"]]) {
    const z = Z(lat, lon); assert.deepStrictEqual([z.tz, z.approx, z.county], [tz, false, county], `${lat},${lon}`);
  }
  assert.deepStrictEqual(Z(35.68, -109.05), { tz: "America/Phoenix", approx: true, county: "Apache, AZ" }, "another split county: NWS's first zone, approximate");
  assert.deepStrictEqual(Z(43.65, -79.38), { tz: "Etc/GMT+5", approx: true, county: null }, "outside the U.S.: longitude, approximate");
  assert.strictEqual(T.venueZone(null, null, 39.74, -104.99).tz, "Etc/GMT+7", "without the files: longitude");
  assert.ok(Object.keys(table.county).length > 3200 && table.zones.every((z) => new Intl.DateTimeFormat("en-US", { timeZone: z })), "every county zone is a real IANA zone");
  assert.deepStrictEqual([-84.5, -104.99, -157.8, 0, 7.5, 139.7].map(T.lonZone), ["Etc/GMT+6", "Etc/GMT+7", "Etc/GMT+11", "Etc/GMT", "Etc/GMT-1", "Etc/GMT-9"]);
  assert.strictEqual(T.lonZone(NaN), "Etc/GMT");
});
console.log(n + " passed");
