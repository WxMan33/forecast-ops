/* The venue's 7-day dashboard (assets/threats-outlook.js) and SPC Day 4-8 parsing.
   Run: node tests/threats-outlook.test.js */
"use strict";
const assert = require("assert"), fs = require("fs"), path = require("path");
const F = require("../assets/threats-feeds.js"), O = require("../assets/threats-outlook.js");
const FX = (f) => path.join(__dirname, "fixtures", "threats", f);
let n = 0; const ok = (name, fn) => { fn(); n++; console.log("ok -", name); };
const box = (lon, lat, d = 1) => ({ type: "Polygon", coordinates: [[[lon - d, lat - d], [lon + d, lat - d], [lon + d, lat + d], [lon - d, lat + d], [lon - d, lat - d]]] });
const V = { name: "TQL Stadium", lat: 39.1113, lon: -84.5222 }, NOW = Date.parse("2026-11-23T21:20:00Z"), TZ = "America/New_York";

ok("SPC Day 4-8: today's real Day 4 file is 'Potential Too Low' (quiet); Days 6-8 wording 'Predictability Too Low' is unknown; a 15% area is read", () => {
  const d4 = F.parseDay48(JSON.parse(fs.readFileSync(FX("spc-day4prob-20261124.json"), "utf8")), 4);
  assert.strictEqual(d4.status, "potential-too-low"); assert.strictEqual(d4.products.length, 0); assert.strictEqual(d4.validStart, "2026-11-27T12:00:00.000Z");
  const d6 = F.parseDay48({ features: [{ type: "Feature", geometry: { type: "GeometryCollection", geometries: [] }, properties: { DN: 0, LABEL: "Predictability Too Low", VALID_ISO: "2026-11-29T12:00:00+00:00", EXPIRE_ISO: "2026-11-30T12:00:00+00:00" } }] }, 6);
  assert.strictEqual(d6.status, "predictability-too-low");
  const d5 = F.parseDay48({ features: [{ type: "Feature", geometry: box(-90, 35, 3), properties: { DN: 15, LABEL: "15%", VALID_ISO: "2026-11-28T12:00:00+00:00", EXPIRE_ISO: "2026-11-29T12:00:00+00:00" } }] }, 5);
  assert.strictEqual(d5.status, "areas"); assert.strictEqual(d5.products[0].prob, 15);
  assert.throws(() => F.parseDay48({ features: [] }, 4), /unrecognized SPC Day 4-8/);
});

const grid = F.parseGrid(JSON.parse(fs.readFileSync(FX("nws-gridpoints-ILN-35-38.json"), "utf8")), NOW, 168);
const base = () => ({ now: NOW, tz: TZ, venue: V, days: 7, states: { spc: { 1: "ok", 2: "ok", 3: "ok" }, fire: "ok", wssi: "ok", grid: "ok", alerts: "ok" },
  spc: [], spc48: [], ero: [], fire: [], wssi: [], nhc: [], aq: [], alerts: [], grid });

ok("DASHBOARD: 7 local days from today; the headline is the highest threat (an SPC Slight risk tomorrow), with its source and day", () => {
  const i = base(); i.spc = [{ day: 2, category: "MRGL", geometry: box(V.lon, V.lat, 3), validStart: "2026-11-24T12:00:00Z" }, { day: 2, category: "SLGT", geometry: box(V.lon, V.lat, 1), validStart: "2026-11-24T12:00:00Z" }];
  const r = O.build(i);
  assert.deepStrictEqual(r.days.map((d) => d.date), ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29"]);
  assert.strictEqual(r.days[0].label, "Today"); assert.strictEqual(r.days[1].label, "Tomorrow"); assert.strictEqual(r.days[2].label, "Wed, Nov 25");
  assert.deepStrictEqual(r.headline, { level: 2, text: "Severe storms: Slight risk (2 of 5)", when: "Tomorrow", source: "SPC Day 2" });
  assert.ok(!r.days[1].items.some((x) => /Marginal/.test(x.text)), "only the highest SPC category at the venue");
});

ok("DASHBOARD: a source that did not answer is 'not confirmed' on its day, never quiet; SPC 'predictability too low' is shown as a limit, not a failure", () => {
  const i = base(); i.states.spc[1] = "failed"; i.spcDayStart = { 1: "2026-11-23T12:00:00Z" };
  i.ero = [{ day: 1, failed: true, validStart: "2026-11-23T12:00:00Z" }];
  i.spc48 = [{ day: 6, status: "predictability-too-low", products: [], validStart: "2026-11-28T12:00:00Z" }];
  const r = O.build(i);
  assert.deepStrictEqual(r.days[0].unknown, ["SPC Day 1 outlook not confirmed", "WPC Day 1 rainfall outlook not confirmed"]);
  assert.deepStrictEqual(r.days[5].unknown, []); assert.deepStrictEqual(r.days[5].limits, ["SPC can't say yet for severe storms (Day 6: predictability too low)"]);
  assert.ok(/sources that answered/.test(r.headline.text) || r.headline.level >= 1, r.headline.text);
});

ok("OUTAGE HEADLINE (heads-up#76): with nothing found and NWS alerts not answering, the headline leads with 'Not fully confirmed' and never reads as a clear", () => {
  const i = base(); i.grid = null; i.states.alerts = "failed";
  const r = O.build(i);
  assert.strictEqual(r.headline.level, 0); assert.ok(r.unknown.includes("NWS alerts for the venue not confirmed"), r.unknown.join(" | "));
  assert.strictEqual(r.headline.text, "Not fully confirmed: no significant threat found in the sources that answered");
  assert.ok(!/^No significant threat/.test(r.headline.text));
  const ok2 = O.build(base()); // every source answered and nothing found: the plain quiet line (not a qualified one)
  assert.strictEqual(ok2.headline.level, 0); assert.deepStrictEqual(ok2.unknown, []); assert.strictEqual(ok2.headline.text, "No significant threats in the next 7 days");
});

ok("DASHBOARD: NWS alerts at the venue are listed and placed on every local day they cover; the NWS grid adds gusts and rain chance by day", () => {
  const i = base(); i.alerts = [{ event: "Wind Advisory", onset: "2026-11-24T15:00:00Z", ends: "2026-11-25T23:00:00Z", senderName: "NWS Wilmington OH" }, { event: "Special Weather Statement", onset: "2026-11-23T20:00:00Z", ends: "2026-11-23T23:00:00Z" }];
  const r = O.build(i);
  assert.deepStrictEqual(r.alerts.map((a) => [a.event, a.level]), [["Wind Advisory", 1], ["Special Weather Statement", 0]]);
  assert.ok(r.days[1].items.some((x) => x.text === "Wind Advisory") && r.days[2].items.some((x) => x.text === "Wind Advisory") && !r.days[3].items.some((x) => x.text === "Wind Advisory"));
  const g = grid.rows.filter((x) => O.localDate(Date.parse(x.t), TZ) === "2026-11-24").reduce((m, x) => Math.max(m, x.gust || 0), 0);
  const gi = r.days[1].items.find((x) => x.key === "wind"); assert.ok(g >= 25 ? gi && gi.text === "Gusts to " + g + " mph" : !gi, JSON.stringify({ g, gi }));
});

ok("DASHBOARD: Day 4-8 15% area over the venue, WPC Day 2 rainfall, WSSI-P Moderate 40%, fire Critical, AirNow USG each land on their own day", () => {
  const i = base();
  i.spc48 = [{ day: 4, status: "areas", products: [{ prob: 15, geometry: box(V.lon, V.lat) }], validStart: "2026-11-26T12:00:00Z" }];
  i.ero = [{ day: 2, products: [{ category: "SLGT", geometry: box(V.lon, V.lat) }], validStart: "2026-11-24T12:00:00Z" }];
  i.wssi = [{ start: "2026-11-25T12:00:00Z", end: "2026-11-26T12:00:00Z", levels: { WWA: 80, MINOR: 60, MODERATE: 40, MAJOR: 10, EXTREME: 0 } }];
  i.fire = [{ day: 3, part: "windrh", category: "CRIT", geometry: box(V.lon, V.lat), validStart: "2026-11-25T12:00:00Z" }];
  i.aq = [{ validDate: "2026-11-27", category: "Unhealthy for Sensitive Groups", aqi: 105, pollutant: "PM2.5" }];
  const r = O.build(i), find = (d, k) => r.days[d].items.find((x) => x.key === k);
  assert.strictEqual(find(3, "severe").text, "Severe storms: 15% chance within 25 miles");
  assert.strictEqual(find(1, "rain").text, "Excessive rainfall: Slight (2 of 4)");
  assert.strictEqual(find(2, "winter").text, "Winter storm impacts: 40% chance of Moderate or worse");
  assert.strictEqual(find(2, "fire").text, "Fire weather: Critical");
  assert.strictEqual(find(4, "air").text, "Air quality: Unhealthy for Sensitive Groups (AQI 105), PM2.5");
});
ok("DASHBOARD: a river gauge within 25 miles forecast to reach moderate flooding lands on the forecast day; one 60 miles away does not; a failed gauge query is 'not confirmed'", () => {
  const i = base(); i.states.gauges = "ok";
  i.gauges = [{ name: "Ohio River at Cincinnati", point: [-84.51, 39.09], obs: { category: "action", value: 50, unit: "ft" }, fcst: { category: "moderate", value: 60, unit: "ft", time: "2026-11-26T06:00:00Z" } },
    { name: "Far River", point: [-85.6, 39.6], obs: { category: "major", value: 30, unit: "ft" }, fcst: null }];
  const r = O.build(i), it = r.days[3].items.find((x) => x.key === "river"); // 06Z Nov 26 is 1 a.m. EST Nov 26
  assert.strictEqual(it.text, "Ohio River at Cincinnati: forecast moderate flooding (60 ft)"); assert.strictEqual(it.level, 2);
  assert.ok(!r.days.some((d) => d.items.some((x) => /Far River/.test(x.text))));
  const j = base(); j.states.gauges = "failed"; assert.ok(O.build(j).days[0].unknown.includes("NOAA river gauges not confirmed"));
});
ok("DASHBOARD: approaching: a higher SPC area within 100 miles shows as 'Nearby', with distance and direction, one level lower; farther away it doesn't", () => {
  const i = base(), west = { type: "Polygon", coordinates: [[[-86.4, 38.6], [-85.6, 38.6], [-85.6, 39.6], [-86.4, 39.6], [-86.4, 38.6]]] }, far = { type: "Polygon", coordinates: [[[-92, 38], [-91, 38], [-91, 39], [-92, 39], [-92, 38]]] };
  i.spc = [{ day: 1, category: "MRGL", geometry: box(V.lon, V.lat, 2), validStart: "2026-11-23T12:00:00Z" }, { day: 1, category: "ENH", geometry: west, validStart: "2026-11-23T12:00:00Z" }, { day: 1, category: "HIGH", geometry: far, validStart: "2026-11-23T12:00:00Z" }];
  const r = O.build(i), nb = r.days[0].items.find((x) => x.near);
  assert.ok(/^Nearby: Enhanced risk \(3 of 5\), \d+ mi west$/.test(nb.text), nb.text); assert.strictEqual(nb.level, 2);
  assert.ok(r.days[0].items.some((x) => x.text === "Severe storms: Marginal risk (1 of 5)"));
});
ok("VENUE FIRST: the headline is the venue's own risk even when a stronger nearby area (near: true) ranks higher; nearby leads only when the venue has none; the items keep their levels", () => {
  const west = { type: "Polygon", coordinates: [[[-86.4, 38.6], [-85.6, 38.6], [-85.6, 39.6], [-86.4, 39.6], [-86.4, 38.6]]] };
  const i = base(); i.spc = [{ day: 1, category: "MRGL", geometry: box(V.lon, V.lat, 2), validStart: "2026-11-23T12:00:00Z" }, { day: 1, category: "MDT", geometry: west, validStart: "2026-11-23T12:00:00Z" }];
  const r = O.build(i), nb = r.days[0].items.find((x) => x.near);
  assert.ok(nb.level > 1, "the nearby item keeps its own (higher) level: " + nb.level);
  assert.strictEqual(r.headline.text, "Severe storms: Marginal risk (1 of 5)"); assert.strictEqual(r.headline.level, 1);
  const j = base(); j.spc = [{ day: 1, category: "MDT", geometry: west, validStart: "2026-11-23T12:00:00Z" }];
  const q = O.build(j); assert.ok(/^Nearby: /.test(q.headline.text), q.headline.text); // nearby-only: still said, and marked as nearby
  assert.strictEqual(q.headline.near, true, "a nearby headline carries near: true, so the panel can put the venue's own evidence first");
});

/* ---------- the rain headline: duration, day labels and rounds (from "Heavy rain Thursday · Rain for 40 h Thursday") ---------- */
const NOW_W = Date.parse("2026-11-25T21:32:24Z"), H1 = 3600e3;
const THU = Date.parse("2026-11-26T05:00:00Z"); // Thursday 00:00 in Cincinnati
/* hourly rows from Thursday 00:00 local for 72 h; `hour(i)` returns { cov, qpf } for hour i (cov 0 = no rain type; wx: null = missing) */
const rowsFrom = (hour) => Array.from({ length: 72 }, (_, i) => { const h = hour(i) || {}; return { t: new Date(THU + i * H1).toISOString(), qpf: h.qpf === undefined ? 0 : h.qpf,
  wx: h.wx === null ? null : h.cov ? [{ type: "rain", cov: h.cov }] : [] }; });
const plain = (s) => s.replace(/\u00a0/g, " "); // the timing line keeps "7 PM" together with a no-break space
const gridOf = (rows) => ({ rows, qpfThrough: rows.at(-1).t, wxThrough: rows.at(-1).t });
const lead = (rows) => { const hl = O.highlights(gridOf(rows), TZ, NOW_W); return { hl, lead: O.highlightLead(hl.list, TZ) }; };

ok("RAIN HEADLINE, real Cincinnati forecast grid (ILN 35,38, downtown; 2026-11-25 21:32Z): one event, not a 40-hour Thursday; the separate Sunday round reads 'More rain Sunday'", () => {
  const g = F.parseGrid(JSON.parse(fs.readFileSync(FX("nws-gridpoints-ILN-35-38-20261125T2132Z.json"), "utf8")), NOW_W, 168);
  const hl = O.highlights(g, TZ, NOW_W), L = O.highlightLead(hl.list, TZ);
  assert.strictEqual(L.text, "Heavy rain Thursday · More rain Sunday");
  assert.strictEqual(plain(L.timing), "Rain likely from 3 AM Thursday through 7 PM Friday, with light rain after 7 AM Friday");
  const thu = hl.list.find((x) => x.kind === "linger" && x.day === "Thursday");
  assert.strictEqual(thu.short, "Rain likely Thursday into Friday");
  // Friday's 0.01 in per 6 h (NWS's smallest measurable amount, chance 70-79%) is light rain, said as such, not dropped
  assert.ok(/^Rain likely for about 40 hours, Thu 3 AM – Fri 7 PM \(about 1\.2 in\); covers 4 commutes: .*; light after Fri 7 AM \(0\.01 in or less per 6 hours\)$/.test(thu.text), thu.text);
  const sun = hl.list.find((x) => x.kind === "linger" && x.day === "Sunday");
  assert.ok(/\(rain amounts not in the NWS forecast yet\)/.test(sun.text), sun.text);
  assert.ok(!hl.list.some((x) => /40 h/.test(x.short)));
});

ok("RAIN HEADLINE: continuous rain across midnight is one round, named by both days; with heavy rain it is the same event, not a second item", () => {
  let r = lead(rowsFrom((i) => (i >= 18 && i < 30 ? { cov: 3, qpf: 0.05 } : null)));
  assert.deepStrictEqual(r.hl.list.map((x) => x.short), ["Rain likely Thursday into Friday"]);
  assert.ok(/^Rain likely for about 12 hours, Thu 6 PM – Fri 6 AM/.test(r.hl.list[0].text), r.hl.list[0].text);
  assert.strictEqual(r.lead.text, "Rain likely Thursday into Friday");
  r = lead(rowsFrom((i) => (i >= 18 && i < 30 ? { cov: 4, qpf: 0.1 } : null)));
  assert.strictEqual(r.lead.text, "Heavy rain Thursday");
  assert.strictEqual(plain(r.lead.timing), "Rain likely from 6 PM Thursday through 6 AM Friday");
});

ok("RAIN HEADLINE: separate rounds with a dry gap stay separate; 'More rain Friday' only when Friday rain is supported", () => {
  // heavy Thursday 6 AM - 6 PM, dry Thursday night, rain likely Friday 10 AM - 6 PM
  let r = lead(rowsFrom((i) => (i >= 6 && i < 18 ? { cov: 4, qpf: 0.1 } : i >= 34 && i < 42 ? { cov: 3, qpf: 0.03 } : null)));
  assert.strictEqual(r.lead.text, "Heavy rain Thursday · More rain Friday");
  assert.strictEqual(plain(r.lead.timing), "Rain likely from 6 AM through 6 PM Thursday");
  // the dry gap hidden behind "rain likely" with only traces still separates the rounds
  r = lead(rowsFrom((i) => (i >= 6 && i < 18 ? { cov: 4, qpf: 0.1 } : i >= 18 && i < 34 ? { cov: 3, qpf: 0.0015 } : i >= 34 && i < 42 ? { cov: 3, qpf: 0.03 } : null)));
  assert.strictEqual(r.lead.text, "Heavy rain Thursday · More rain Friday");
  assert.ok(r.hl.list.every((x) => !/2[0-9]+ hours|3[0-9]+ hours/.test(x.text)), "no round spans the dry gap");
  // a 2-hour lull is not a dry gap: one round
  r = lead(rowsFrom((i) => (i >= 6 && i < 12 ? { cov: 3, qpf: 0.03 } : i >= 12 && i < 14 ? { cov: 3, qpf: 0 } : i >= 14 && i < 20 ? { cov: 3, qpf: 0.03 } : null)));
  assert.deepStrictEqual(r.hl.list.map((x) => x.short), ["Rain likely Thursday"]);
  assert.ok(/about 14 hours/.test(r.hl.list[0].text), r.hl.list[0].text);
  // Friday rain too short to be supported (4 h): no "More rain Friday"
  r = lead(rowsFrom((i) => (i >= 6 && i < 18 ? { cov: 4, qpf: 0.1 } : i >= 34 && i < 38 ? { cov: 3, qpf: 0.03 } : null)));
  assert.strictEqual(r.lead.text, "Heavy rain Thursday");
});

ok("RAIN HEADLINE: missing hourly guidance is never bridged, and missing amounts are said, not assumed", () => {
  // two wet stretches with 2 hours of no weather data between them: two rounds, not one
  let r = lead(rowsFrom((i) => (i >= 6 && i < 14 ? { cov: 3, qpf: 0.03 } : i >= 14 && i < 16 ? { wx: null, qpf: null } : i >= 16 && i < 24 ? { cov: 3, qpf: 0.03 } : null)));
  assert.strictEqual(r.hl.list.filter((x) => x.kind === "linger").length, 2);
  assert.ok(r.hl.list.every((x) => /about 8 hours/.test(x.text)), r.hl.list.map((x) => x.text).join(" | "));
  // rain likely with no amounts: kept on the weather type alone, and the text says the amounts are missing
  r = lead(rowsFrom((i) => (i >= 6 && i < 14 ? { cov: 3, qpf: null } : null)));
  assert.strictEqual(r.hl.list[0].short, "Rain likely Thursday");
  assert.ok(/about 8 hours, .*\(rain amounts not in the NWS forecast yet\)(;|$)/.test(r.hl.list[0].text), r.hl.list[0].text);
  assert.strictEqual(r.hl.list[0].source, "NWS forecast (precipitation type, chance)");
});
// NWS-style 6-hour amounts: each block's total spread evenly over its hours, with the block's edges on every row
const sixHour = (rows, totals) => rows.map((r, i) => { const k = Math.floor(i / 6), tot = totals(k); return tot === undefined ? r : { ...r, qpf: tot / 6, qpfFrom: new Date(THU + k * 6 * H1).toISOString(), qpfTo: new Date(THU + (k + 1) * 6 * H1).toISOString() }; });

ok("RAIN HEADLINE, real CVG forecast grid (ILN 30,35; 2026-11-25 21:45Z): the airport's forecast reads the same as downtown, Sunday is a separate round", () => {
  const g = F.parseGrid(JSON.parse(fs.readFileSync(FX("nws-gridpoints-ILN-30-35-20261125T2145Z.json"), "utf8")), NOW_W, 168);
  // the grid's amounts come in a 3-hour then 6-hour intervals; every row carries its interval
  const thu7 = g.rows.find((r) => r.t === "2026-11-26T12:00:00.000Z");
  assert.deepStrictEqual([thu7.qpfFrom, thu7.qpfTo], ["2026-11-26T12:00:00.000Z", "2026-11-26T18:00:00.000Z"]);
  const hl = O.highlights(g, TZ, NOW_W), L = O.highlightLead(hl.list, TZ);
  assert.strictEqual(L.text, "Heavy rain Thursday · More rain Sunday");
  assert.strictEqual(plain(L.timing), "Rain likely from 3 AM Thursday through 7 PM Friday, with light rain after 7 AM Friday");
  assert.ok(L.timing.includes("7\u00a0PM Friday"), "hour and AM/PM stay on one line");
  // the heavy-rain window and its wettest period start and end on the 6-hour interval edges
  assert.strictEqual(hl.list[0].text, "Heavy rain: about 1.2 in from Thu 1 AM – Fri 1 AM; heaviest Thu 7 AM – 1 PM (about 0.7 in)");
  const thu = hl.list.find((x) => x.kind === "linger" && x.day === "Thursday"), sun = hl.list.find((x) => x.kind === "linger" && x.day === "Sunday");
  assert.ok(/^Rain likely for about 40 hours, Thu 3 AM – Fri 7 PM \(about 1\.2 in\);.*; light after Fri 7 AM/.test(thu.text), thu.text);
  // 36 hours with no rain type (chance 0-9%) separate Friday from Sunday
  assert.strictEqual(sun.text, "Rain likely for about 12 hours, Sun 7 AM – 7 PM (rain amounts not in the NWS forecast yet)");
});

ok("RAIN HEADLINE: an edge set by 6-hour amounts is given as the interval it falls in, never as an hour the guidance doesn't resolve", () => {
  // rain likely Thu 6 AM - Fri 6 AM by weather type; the Thu 6 PM - midnight interval holds 0.06 in and the next none
  let rows = sixHour(rowsFrom((i) => (i >= 6 && i < 30 ? { cov: 3 } : null)), (k) => [0, 0.3, 0.3, 0.06, 0][k] ?? 0);
  let r = lead(rows), it = r.hl.list.find((x) => x.kind === "linger");
  assert.strictEqual(plain(r.lead.timing), "Rain likely from 6 AM Thursday, ending between 6 PM Thursday and 12 AM Friday");
  assert.ok(it.text.includes("Thu 6 AM until between Thu 6 PM and Fri 12 AM"), it.text);
  assert.ok(/^Rain likely for about 12–18 hours, /.test(it.text), it.text);
  // and the start: rain likely from midnight, but the first interval with rain is Thu 6 AM - noon
  rows = sixHour(rowsFrom((i) => (i < 18 ? { cov: 3 } : null)), (k) => [0, 0.3, 0.3][k] ?? 0);
  r = lead(rows);
  assert.strictEqual(plain(r.lead.timing), "Rain likely starting between 6 AM and 12 PM Thursday and lasting through 6 PM Thursday");
  // where the weather type sets both edges, they are to the hour
  rows = sixHour(rowsFrom((i) => (i >= 8 && i < 22 ? { cov: 3 } : null)), (k) => [0, 0.3, 0.3, 0.3][k] ?? 0);
  assert.strictEqual(plain(lead(rows).lead.timing), "Rain likely from 8 AM through 10 PM Thursday");
});

ok("RAIN HEADLINE: light rain (0.01 in per 6 hours) at the end of a round is said, and a zero-amount interval is a dry gap", () => {
  let rows = sixHour(rowsFrom((i) => (i >= 6 && i < 30 ? { cov: 3 } : null)), (k) => [0, 0.3, 0.3, 0.01, 0.01][k] ?? 0);
  let r = lead(rows);
  assert.strictEqual(plain(r.lead.timing), "Rain likely from 6 AM Thursday through 6 AM Friday, with light rain after 6 PM Thursday");
  // a whole 6-hour interval of zero amount, even under "rain likely", splits two rounds
  rows = sixHour(rowsFrom((i) => (i >= 6 && i < 36 ? { cov: 3 } : null)), (k) => [0, 0.3, 0, 0.3, 0.3][k] ?? 0);
  assert.deepStrictEqual(lead(rows).hl.list.filter((x) => x.kind === "linger").map((x) => x.short), ["Rain likely Thursday", "Rain likely Thursday into Friday"]);
});
ok("RAIN AMOUNT: Friday Dec 4 at CVG (the real ILN 35,38 grid, updated 2026-12-03 09Z): 'about 0.60 in' from the NWS 6-hour amounts over the local day; forecast information at level 0, never a threat; today's dry rest of day shows no amount", () => {
  const now = Date.parse("2026-12-03T16:00:00Z"), g = F.parseGrid(JSON.parse(fs.readFileSync(FX("nws-gridpoints-ILN-35-38-20261203.json"), "utf8")), now, 168);
  assert.ok(g.qpf.length > 0 && g.qpf.every((x) => x.t1 > x.t0 && x.in >= 0), "amounts kept as intervals in inches");
  const fri = g.qpf.find((x) => x.t0 === Date.parse("2026-12-04T12:00:00Z")); assert.ok(Math.abs(fri.in - 10.414 / 25.4) < 1e-9, "10.414 mm is 0.41 in");
  const i = { ...base(), now, grid: g }, r = O.build(i);
  assert.strictEqual(r.days[1].label, "Tomorrow"); assert.strictEqual(r.days[1].date, "2026-12-04");
  const p = r.days[1].items.find((x) => x.key === "precip");
  assert.strictEqual(p.text, "Peak precipitation chance 100% · about 0.60 in", "this saved grid carries no weather types: the type is not named"); assert.strictEqual(p.ptype, "unknown"); assert.strictEqual(p.level, 0); assert.strictEqual(p.source, "NWS forecast");
  assert.ok(Math.abs(p.amountIn - (2.54 + 10.414 + 2.54 + 0.254 * 5 / 6) / 25.4) < 1e-9, "05Z Fri to 05Z Sat: three full 6-hour amounts and 5 of the next 6 hours");
  assert.ok(r.days[1].items.every((x) => x.key !== "precip" || x.level === 0), "a forecast amount never raises the day's level");
  const t = r.days[0].items.find((x) => x.key === "precip"); assert.ok(!t || !/about/.test(t.text), "no amount for a dry rest of today");
});
ok("RAIN AMOUNT: amounts that stop part way through a day give no amount for that day (never a partial total read as the day's)", () => {
  const now = Date.parse("2026-12-03T16:00:00Z"), g = F.parseGrid(JSON.parse(fs.readFileSync(FX("nws-gridpoints-ILN-35-38-20261203.json"), "utf8")), now, 168);
  g.qpf = g.qpf.filter((x) => x.t0 < Date.parse("2026-12-04T18:00:00Z"));
  const p = O.build({ ...base(), now, grid: g }).days[1].items.find((x) => x.key === "precip");
  assert.strictEqual(p.text, "Peak precipitation chance 100%"); assert.strictEqual(p.amountIn, null);
  const old = O.build(base()).days.map((d) => (d.items.find((x) => x.key === "precip") || {}).text || "");
  assert.deepStrictEqual(old.slice(2, 5), ["Rain · peak precipitation chance 40% · about 0.05 in", "Rain · peak precipitation chance 99%", "Rain · peak precipitation chance 79%"], "Nov 23 grid: its amounts end on Nov 26, so Nov 26-27 show the chance without an amount");
});
/* ---------- precipitation type on the day cards (owner feedback, heads-up#76 7400991007) ---------- */
{
  const PT_NOW = Date.parse("2026-12-03T22:00:00Z"), PT_FX = () => JSON.parse(fs.readFileSync(FX("nws-gridpoints-ILN-35-38-20261203T2100Z.json"), "utf8"));
  /* Friday Dec 4 (local) at CVG is 05Z Dec 4 to 05Z Dec 5: the grid's weather types over those hours are rewritten, others kept */
  const FRI0 = Date.parse("2026-12-04T05:00:00Z"), HR = 3600e3, at = (h) => new Date(FRI0 + h * HR).toISOString().replace(".000Z", "+00:00");
  const withWx = (hours) => { const j = PT_FX(), t0 = (v) => Date.parse(v.validTime.split("/")[0]);
    const keep = j.properties.weather.values.filter((v) => { const s = t0(v), e = s + 6 * HR; return s >= FRI0 + 24 * HR || (s < FRI0 && e <= FRI0 + 1); }); // drop anything touching Friday (old values are at most 6 h)
    hours.forEach(([from, to, wx]) => keep.push({ validTime: at(from) + "/PT" + (to - from) + "H", value: wx.map(([weather, coverage]) => ({ weather, coverage, intensity: null })) }));
    j.properties.weather.values = keep.sort((a, b) => t0(a) - t0(b)); return j; };
  const fri = (j, extra = {}) => { const r = O.build({ ...base(), now: PT_NOW, grid: F.parseGrid(j, PT_NOW, 168), ...extra }); return { r, d: r.days[1], p: r.days[1].items.find((x) => x.key === "precip") }; };
  const name = (j) => fri(j).p.text.split(" · peak")[0];
  ok("PRECIP TYPE: CVG Friday Dec 4 (real ILN 35,38 grid, 21Z Dec 3): rain showers with a slight chance of thunder read 'Rain', never 'Rain or snow'; the liquid amount needs no label", () => {
    const { p, d } = fri(PT_FX());
    assert.strictEqual(p.text, "Rain · peak precipitation chance 100% · about 0.70 in"); assert.strictEqual(p.ptype, "rain"); assert.deepStrictEqual(p.phases, ["rain"]); assert.strictEqual(p.thunder, true); assert.strictEqual(p.liquid, false); assert.strictEqual(p.level, 0);
    assert.ok(!d.items.some((x) => /Rain or snow/.test(x.text)));
  });
  ok("PRECIP TYPE: snow all day reads 'Snow'; its amount is labelled liquid (melted) and the grid's snowfall is its own number", () => {
    const j = withWx([[0, 24, [["snow", "likely"]]]]); j.properties.snowfallAmount = { uom: "wmoUnit:mm", values: [0, 6, 12, 18].map((h) => ({ validTime: at(h) + "/PT6H", value: 25.4 })) };
    const { p } = fri(j); assert.strictEqual(p.ptype, "snow"); assert.strictEqual(p.text, "Snow · peak precipitation chance 100% · about 0.70 in liquid (melted) · snow about 4.0 in"); assert.strictEqual(p.liquid, true);
  });
  ok("PRECIP TYPE: rain then snow reads 'Rain changing to snow'; snow then rain 'Snow changing to rain'; both in the same hours 'Rain and snow'; back and forth 'Rain and snow at times'", () => {
    assert.strictEqual(name(withWx([[0, 12, [["rain", "definite"]]], [12, 24, [["snow", "likely"]]]])), "Rain changing to snow");
    assert.strictEqual(name(withWx([[0, 12, [["snow", "likely"]]], [12, 24, [["rain", "definite"]]]])), "Snow changing to rain");
    assert.strictEqual(name(withWx([[0, 24, [["rain", "likely"], ["snow", "likely"]]]])), "Rain and snow");
    assert.strictEqual(name(withWx([[0, 8, [["rain", "likely"]]], [8, 16, [["snow", "likely"]]], [16, 24, [["rain", "likely"]]]])), "Rain and snow at times");
    const ch = fri(withWx([[0, 12, [["rain", "definite"]]], [12, 24, [["snow", "likely"]]]])).p; assert.strictEqual(ch.ptype, "change"); assert.deepStrictEqual(ch.phases, ["rain", "snow"]); assert.match(ch.text, /liquid \(melted\)/);
  });
  ok("PRECIP TYPE: freezing rain only where the grid names it; several icy types read 'Wintry mix' with every type in order; rain to freezing rain is named as a change", () => {
    const z = fri(withWx([[0, 24, [["freezing_rain", "likely"]]]])).p; assert.strictEqual(z.text.split(" · peak")[0], "Freezing rain"); assert.strictEqual(z.ptype, "frz"); assert.match(z.text, /liquid \(melted\)/);
    const m = fri(withWx([[0, 8, [["rain", "likely"]]], [8, 16, [["sleet", "likely"], ["freezing_rain", "likely"]]], [16, 24, [["snow", "likely"]]]])).p;
    assert.strictEqual(m.text.split(" · peak")[0], "Wintry mix: rain, sleet, freezing rain, snow"); assert.strictEqual(m.ptype, "mix");
    const r2f = fri(withWx([[0, 12, [["rain", "likely"]]], [12, 24, [["freezing_rain", "likely"]]]])).p; assert.strictEqual(r2f.text.split(" · peak")[0], "Rain changing to freezing rain"); assert.strictEqual(r2f.ptype, "mix");
    assert.ok(!/freezing|sleet|mix|snow/i.test(fri(PT_FX()).p.text), "no other type without the grid naming it");
  });
  ok("PRECIP TYPE: a high chance with no type named, or the weather layer missing, reads 'Precipitation chance' and says why (never a guessed type); types missing for part of the day are noted", () => {
    const none = fri(withWx([[0, 24, []]])).p; assert.strictEqual(none.text, "Peak precipitation chance 100% · about 0.70 in"); assert.strictEqual(none.ptype, "unknown"); assert.match(none.typeNote, /names no precipitation type/);
    const j = PT_FX(); delete j.properties.weather; const gone = fri(j); assert.strictEqual(gone.p.ptype, "unknown"); assert.match(gone.p.typeNote, /not in the NWS forecast/); assert.strictEqual(gone.p.text, "Peak precipitation chance 100% · about 0.70 in");
    assert.ok(gone.r.unknown.some((u) => /no precipitation types/.test(u)), "the missing layer stays 'not fully checked'");
    const part = PT_FX(); part.properties.weather.values = part.properties.weather.values.filter((v) => Date.parse(v.validTime.split("/")[0]) < FRI0 + 10 * HR);
    const pp = fri(part).p; assert.strictEqual(pp.ptype, "rain"); assert.match(pp.typeNote, /part of this day/);
  });
  ok("PRECIP TYPE: the day card's lead: the overall peak never belongs to one phase; a single type given for the whole day reads '<Type> likely'; anything else keeps the type and sequence with the word on precipitation (ChatGPT review, heads-up#76 7421365504)", () => {
    const L = (o) => O.precipLead(o);
    assert.strictEqual(L({ ptype: "rain", typeText: "Rain", phases: ["rain"], pop: 100 }), "Rain likely"); assert.strictEqual(L({ ptype: "snow", typeText: "Snow", phases: ["snow"], pop: 50 }), "Snow possible");
    assert.strictEqual(L({ ptype: "change", typeText: "Rain changing to snow", phases: ["rain", "snow"], pop: 90 }), "Precipitation likely: rain changing to snow");
    assert.strictEqual(L({ ptype: "mix", typeText: "Freezing rain changing to snow", phases: ["frz", "snow"], pop: 90 }), "Precipitation likely: freezing rain changing to snow");
    assert.strictEqual(L({ ptype: "mix", typeText: "Wintry mix: rain, sleet", phases: ["rain", "sleet"], pop: 80 }), "Precipitation likely: wintry mix (rain, sleet)");
    assert.strictEqual(L({ ptype: "change", typeText: "Rain and snow at times", phases: ["rain", "snow"], pop: 80 }), "Precipitation likely: rain and snow at times");
    assert.strictEqual(L({ ptype: "change", typeText: "Rain and snow", phases: ["rain", "snow"], pop: 50 }), "Precipitation possible: rain and snow");
    assert.strictEqual(L({ ptype: "rain", typeText: "Rain", phases: ["rain"], typeNote: "precipitation type not in the NWS forecast for part of this day", pop: 90 }), "Precipitation likely: rain");
    assert.strictEqual(L({ ptype: "unknown", pop: 99 }), "Precipitation likely"); assert.strictEqual(L({ key: "precip", text: "Rain or snow chance 99%" }), "Precipitation likely");
  });
  /* the grid's hourly chance over Friday rewritten: [from, to, pop] in hours from Friday 05Z */
  const withPop = (j, spans) => { const t0 = (v) => Date.parse(v.validTime.split("/")[0]);
    const keep = j.properties.probabilityOfPrecipitation.values.filter((v) => { const s = t0(v); return s >= FRI0 + 24 * HR || s < FRI0; });
    spans.forEach(([from, to, v]) => keep.push({ validTime: at(from) + "/PT" + (to - from) + "H", value: v }));
    j.properties.probabilityOfPrecipitation.values = keep.sort((a, b) => t0(a) - t0(b)); return j; };
  ok("PEAK IN THE SECOND PHASE: rain at 40% then snow at 90% — the lead never says 'Rain likely'; the 90% is the day's peak, in the detail only", () => {
    const p = fri(withPop(withWx([[0, 12, [["rain", "chance"]]], [12, 24, [["snow", "likely"]]]]), [[0, 12, 40], [12, 24, 90]])).p;
    assert.strictEqual(p.pop, 90); assert.strictEqual(O.precipLead(p), "Precipitation likely: rain changing to snow");
    assert.match(p.text, /^Rain changing to snow · peak precipitation chance 90%/);
    const q = fri(withPop(withWx([[0, 12, [["rain", "likely"]]], [12, 24, [["snow", "chance"]]]]), [[0, 12, 90], [12, 24, 40]])).p;
    assert.strictEqual(O.precipLead(q), "Precipitation likely: rain changing to snow", "the same wording whichever phase holds the peak");
  });
  ok("PARTIAL TYPE COVERAGE: the type is given for only part of the day — the lead puts the word on precipitation; the type note (shown in the card's detail) says the type covers part of the day", () => {
    const part = PT_FX(); part.properties.weather.values = part.properties.weather.values.filter((v) => Date.parse(v.validTime.split("/")[0]) < FRI0 + 10 * HR);
    const pp = fri(part).p; assert.strictEqual(pp.ptype, "rain"); assert.match(pp.typeNote, /part of this day/);
    assert.strictEqual(O.precipLead(pp), "Precipitation likely: rain"); assert.match(pp.text, /^Rain · peak precipitation chance \d+%/);
  });
  ok("PRECIP TYPE: under a 40% chance (trace or none) there is no precipitation line; a failed NWS grid names no type and stays 'not confirmed'", () => {
    const { r } = fri(PT_FX()); assert.ok(!r.days[2].items.some((x) => x.key === "precip"), "Saturday 1%: nothing");
    const f = O.build({ ...base(), now: PT_NOW, grid: null, states: { ...base().states, grid: "failed" } });
    assert.ok(f.days.every((d) => !d.items.some((x) => x.key === "precip"))); assert.ok(f.unknown.includes("NWS forecast for the venue not confirmed"));
  });
}
/* ---------- amounts: coverage said, never implied; the chance is a peak (ChatGPT exact-head review, heads-up#76 7416689630) ---------- */
{
  const H = 3600e3, NOWC = Date.parse("2026-12-03T22:00:00Z"), FRI = Date.parse("2026-12-04T05:00:00Z"); // Thursday 5 PM at CVG; Friday 00:00 local
  /* synthetic grid: hourly rows from `t0` for `n` hours (skipping the hours in `skip`), snow likely, 0.1 in of snow and 0.01 in of
     liquid an hour, a peak chance of 80%; liquid amounts as 1-hour intervals */
  const grid = (t0, n, skip = []) => { const rows = [], qpf = []; for (let i = 0; i < n; i++) { if (skip.includes(i)) continue; const t = t0 + i * H;
    rows.push({ t: new Date(t).toISOString(), pop: i === 1 ? 80 : 60, wx: [{ type: "snow", coverage: "likely", cov: 3 }], snow: 0.5, ice: null, qpf: 0.04 }); qpf.push({ t0: t, t1: t + H, in: 0.04 }); }
    return { rows, qpf, updated: new Date(NOWC).toISOString() }; };
  const card = (g, now = NOWC, date = "2026-12-04") => { const r = O.build({ ...base(), now, grid: g }), d = r.days.find((x) => x.date === date); return d && d.items.find((x) => x.key === "precip"); };
  ok("COVERAGE: a future day whose hours stop at 6 AM names the cutoff on every amount (liquid and snow), never a whole-day total", () => {
    const p = card(grid(FRI, 6));
    assert.strictEqual(p.text, "Snow · peak precipitation chance 80% · about 0.25 in liquid (melted) · snow about 3.0 in through 6 AM");
    assert.strictEqual(p.amountsThrough, "2026-12-04T11:00:00.000Z"); assert.strictEqual(p.popIs, "peak");
  });
  ok("COVERAGE: the full day has no cutoff; today's hours that stop early say so; today running to midnight says 'for the rest of today'", () => {
    assert.strictEqual(card(grid(FRI, 24)).text, "Snow · peak precipitation chance 80% · about 0.95 in liquid (melted) · snow about 12.0 in");
    const today = card(grid(NOWC, 3), NOWC, "2026-12-03"); assert.strictEqual(today.text, "Snow · peak precipitation chance 80% · about 0.10 in liquid (melted) · snow about 1.5 in through 8 PM");
    const rest = card(grid(NOWC, 7), NOWC, "2026-12-03"); assert.match(rest.text, / for the rest of today$/);
  });
  ok("COVERAGE: a skipped hour, or hours that start after local midnight, give no amount at all; the chance and type stay, nothing is guessed", () => {
    const gap = card(grid(FRI, 24, [10])); assert.strictEqual(gap.text, "Snow · peak precipitation chance 80%"); assert.strictEqual(gap.amountIn, null); assert.strictEqual(gap.amountsThrough, null); assert.strictEqual(gap.liquid, false);
    const late = card(grid(FRI + 3 * H, 21)); assert.strictEqual(late.text, "Snow · peak precipitation chance 80%");
  });
  ok("COVERAGE: the 25-hour day when clocks fall back (Nov 1 2026) is whole: every hour counts, no cutoff", () => {
    const now = Date.parse("2026-10-31T20:00:00Z"), d0 = Date.parse("2026-11-01T04:00:00Z"); // Nov 1 00:00 EDT; 25 hours to Nov 2 00:00 EST
    const p = card(grid(d0, 25), now, "2026-11-01"); assert.strictEqual(p.text, "Snow · peak precipitation chance 80% · about 1.00 in liquid (melted) · snow about 12.5 in");
  });
  ok("PEAK CHANCE: the number is the highest hourly chance and is labelled a peak, apart from the type words (one chance, never per type)", () => {
    const p = card(grid(FRI, 24)); assert.strictEqual(p.pop, 80); assert.ok(!/Snow chance|Rain chance/.test(p.text)); assert.match(p.text, /^Snow · peak precipitation chance 80%/);
  });
}

/* compact line cues (owner, heads-up#76 7430774791): breezy and forecast fog, information only, never a level */
{ const D = "2026-11-24", h0 = Date.parse("2026-11-24T05:00:00Z"); // local midnight, Tomorrow
  const rows = (f) => Array.from({ length: 24 }, (_, k) => ({ t: new Date(h0 + k * 3600e3).toISOString(), gust: null, wind: null, temp: 45, heat: null, feels: 45, pop: 5, rh: 70, wx: [], ...f(k) }));
  const run = (f, extra = {}) => { const i = base(); i.grid = { rows: rows(f), qpf: [] }; Object.assign(i, extra); return O.build(i).days.find((d) => d.date === D); };
  const top = (d) => d.items.filter((x) => !x.near).reduce((m, x) => Math.max(m, x.level), 0);
  ok("CUES: off unless asked (the default page is unchanged)", () => {
    const d = run((k) => ({ wind: 18, gust: 22, wx: k >= 3 && k < 9 ? [{ type: "fog", coverage: "patchy", cov: 1 }] : [] }));
    assert.ok(!d.items.some((x) => x.cue), JSON.stringify(d.items));
  });
  ok("CUES: a breezy day (wind 18, gusts 22) gets a level-0 breezy line; the card's level stays 0", () => {
    const d = run(() => ({ wind: 18, gust: 22 }), { cues: true }), b = d.items.find((x) => x.cue === "breezy");
    assert.ok(b && b.key === "wind" && b.level === 0, JSON.stringify(d.items)); assert.strictEqual(b.text, "Breezy: wind to 18 mph, gusts to 22 mph"); assert.strictEqual(top(d), 0);
  });
  ok("CUES: gusts of 25+ keep the existing gust line, with no breezy line as well; a calm day has neither", () => {
    const d = run(() => ({ wind: 20, gust: 27 }), { cues: true });
    assert.ok(d.items.some((x) => x.text === "Gusts to 27 mph") && !d.items.some((x) => x.cue === "breezy"), JSON.stringify(d.items));
    const c = run(() => ({ wind: 8, gust: 14 }), { cues: true }); assert.ok(!c.items.some((x) => x.key === "wind"), JSON.stringify(c.items));
  });
  ok("CUES: explicit NWS fog (patchy, 3-9 AM) gets a level-0 fog line with its window; cloudy or rain-only days get none", () => {
    const d = run((k) => ({ wx: k >= 3 && k < 9 ? [{ type: "fog", coverage: "patchy", cov: 1 }] : [] }), { cues: true }), f = d.items.find((x) => x.key === "fog");
    assert.ok(f && f.level === 0, JSON.stringify(d.items)); assert.strictEqual(f.text, "Patchy fog 3 AM–9 AM"); assert.strictEqual(top(d), 0);
    assert.strictEqual(f.fogFrom, "2026-11-24T08:00:00.000Z"); assert.strictEqual(f.fogTo, "2026-11-24T14:00:00.000Z");
    const cloudy = run(() => ({ wx: [] }), { cues: true }); assert.ok(!cloudy.items.some((x) => x.key === "fog"));
    const rain = run(() => ({ pop: 30, wx: [{ type: "rain", coverage: "chance", cov: 2 }] }), { cues: true }); assert.ok(!rain.items.some((x) => x.key === "fog"));
  });
  ok("CUES: areas of fog with a break says 'at times'; hours without the grid's weather drop the window", () => {
    const d = run((k) => ({ wx: k === 2 || k === 3 || k === 6 ? [{ type: "fog", coverage: "areas", cov: 2 }] : [] }), { cues: true });
    assert.strictEqual(d.items.find((x) => x.key === "fog").text, "Areas of fog 2 AM–7 AM at times");
    const u = run((k) => ({ wx: k < 4 ? [{ type: "fog", coverage: "patchy", cov: 1 }] : k > 20 ? null : [] }), { cues: true });
    assert.strictEqual(u.items.find((x) => x.key === "fog").text, "Patchy fog (timing not in the NWS forecast for part of this day)");
  });
  ok("CUES: a Dense Fog Advisory and a High Wind Warning stay their own alert items, above the cues; the cues stay level 0", () => {
    const d = run((k) => ({ wind: 18, gust: 23, wx: k < 6 ? [{ type: "fog", coverage: "widespread", cov: 4 }] : [] }), { cues: true,
      alerts: [{ event: "Dense Fog Advisory", onset: "2026-11-24T05:00:00Z", ends: "2026-11-24T14:00:00Z", senderName: "NWS Wilmington OH" }, { event: "High Wind Warning", onset: "2026-11-24T15:00:00Z", ends: "2026-11-24T23:00:00Z", senderName: "NWS Wilmington OH" }] });
    const al = d.items.filter((x) => x.key === "alert").map((x) => x.text).join(" | ");
    assert.match(al, /Dense Fog Advisory/); assert.match(al, /High Wind Warning/);
    assert.strictEqual(d.items.find((x) => x.key === "fog").level, 0); assert.strictEqual(d.items.find((x) => x.cue === "breezy").level, 0);
    assert.strictEqual(d.items.find((x) => x.key === "fog").text, "Widespread fog 12 AM–6 AM");
  });
}
console.log(n + " passed");
