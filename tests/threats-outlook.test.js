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

ok("SPC Day 4-8: reads SPC's current product (the old exper/day4-8 files froze on Dec 2), and its real Dec 19 Day 4 file gives a 15% area", () => {
  assert.strictEqual(F.DAY48_URL(4), "https://www.spc.noaa.gov/products/outlook/day4otlk_prob.nolyr.geojson");
  for (let d = 4; d <= 8; d++) assert.ok(!/exper\/day4-8/.test(F.DAY48_URL(d)), "Day " + d + " still on the frozen path");
  const d4 = F.parseDay48(JSON.parse(fs.readFileSync(FX("spc-day4otlk-prob-20261219.json"), "utf8")), 4);
  assert.strictEqual(d4.status, "areas"); assert.strictEqual(d4.products[0].prob, 15);
  assert.strictEqual(d4.validStart, "2026-12-22T12:00:00.000Z"); assert.strictEqual(d4.issued, "2026-12-19T09:58:00.000Z");
  assert.ok(!/exper/.test(d4.products[0].source.url));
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
  assert.ok(r.headline.text === "Outlook not fully confirmed" || r.headline.level >= 1, r.headline.text);
});

ok("DASHBOARD: a product that failed before it ever loaded (no date of its own) is still 'not confirmed' on its Day N, never a quiet week: WPC ERO Day 2, SPC Day 4-8, SPC Day 1-3 with no products (heads-up#76, ws4)", () => {
  const quiet = () => { const i = base(); i.grid = null; return i; }; // every source answered, nothing at the venue
  assert.strictEqual(O.build(quiet()).headline.text, "No significant threats in the next 7 days", "the quiet week itself");
  const one = (f) => { const i = quiet(); f(i); return O.build(i); };
  // live: eroDay() for a product that never loaded is { failed: true, validStart: null }
  let r = one((i) => { i.ero = [{ day: 2, failed: true, validStart: null }]; });
  assert.deepStrictEqual(r.days[1].unknown, ["WPC Day 2 rainfall outlook not confirmed"]); assert.strictEqual(r.headline.text, "Outlook not fully confirmed");
  // live: a Day 4-8 fetch failure is { day, failed: true, error } with no dates
  r = one((i) => { i.spc48 = [{ day: 4, failed: true, error: "HTTP 503" }]; });
  assert.deepStrictEqual(r.days[3].unknown, ["SPC Day 4 outlook not confirmed"]); assert.strictEqual(r.headline.text, "Outlook not fully confirmed");
  // live: SPC Day 1 not ok with no products, so spcDayStart[1] is undefined
  r = one((i) => { i.states.spc[1] = "failed"; i.spcDayStart = { 1: undefined, 2: undefined, 3: undefined }; });
  assert.deepStrictEqual(r.days[0].unknown, ["SPC Day 1 outlook not confirmed"]); assert.strictEqual(r.headline.text, "Outlook not fully confirmed");
  // late evening (10:30 PM EST, already the next UTC date): Day 1 is still today and Day 3 two days on
  r = one((i) => { i.now = Date.parse("2026-11-24T03:30:00Z"); i.states.spc[3] = "failed"; i.ero = [{ day: 1, failed: true, validStart: null }]; });
  assert.deepStrictEqual(r.days[0].unknown, ["WPC Day 1 rainfall outlook not confirmed"]); assert.deepStrictEqual(r.days[2].unknown, ["SPC Day 3 outlook not confirmed"]);
});

ok("DASHBOARD overnight (local midnight to 12Z): Day 1 started yesterday but is still in force, so it shows on today, risk or failure, never a quiet week (ws4, heads-up#76)", () => {
  const night = () => { const i = base(); i.grid = null; i.now = Date.parse("2026-11-24T07:00:00Z"); return i; }; // 2 AM EST Tue
  const enh = (extra) => ({ day: 1, category: "ENH", geometry: box(V.lon, V.lat, 1), validStart: "2026-11-23T12:00:00Z", ...extra });
  for (const p of [enh({ validEnd: "2026-11-24T12:00:00Z" }), enh({})]) { // with its valid end, and without (a convective day is 24 h)
    const i = night(); i.spc = [p]; const r = O.build(i);
    assert.strictEqual(r.headline.level, 3, r.headline.text); assert.strictEqual(r.headline.when, "Today");
    assert.ok(r.days[0].items.some((x) => x.key === "severe" && /Enhanced/.test(x.text)), JSON.stringify(r.days[0].items)); }
  let i = night(); i.states.spc[1] = "failed"; i.spcDayStart = {}; let r = O.build(i);
  assert.deepStrictEqual(r.days[0].unknown, ["SPC Day 1 outlook not confirmed"]); assert.strictEqual(r.headline.text, "Outlook not fully confirmed");
  i = night(); i.ero = [{ day: 1, failed: true, validStart: null }]; r = O.build(i);
  assert.deepStrictEqual(r.days[0].unknown, ["WPC Day 1 rainfall outlook not confirmed"]);
  i = night(); i.ero = [{ day: 2, failed: true, validStart: null }]; r = O.build(i); // Day 2 is today's 12Z-12Z: also today
  assert.deepStrictEqual(r.days[0].unknown, ["WPC Day 2 rainfall outlook not confirmed"]);
  // a product that has ended is not moved onto today
  i = night(); i.spc = [enh({ validStart: "2026-11-22T12:00:00Z", validEnd: "2026-11-23T12:00:00Z" })]; r = O.build(i);
  assert.strictEqual(r.headline.text, "No significant threats in the next 7 days");
});

ok("DASHBOARD: a failed source that covers the whole week (NWS grid and alerts, WPC winter, SPC fire, river gauges) leaves every day 'not confirmed', so no later day reads as an all-clear (contractor demo check, heads-up#76)", () => {
  const i = base(); Object.assign(i.states, { grid: "failed", alerts: "failed", wssi: "failed", fire: "failed", gauges: "failed" }); i.grid = null;
  const r = O.build(i), want = ["SPC fire weather outlooks not confirmed", "WPC winter outlook not confirmed", "NWS forecast for the venue not confirmed", "NOAA river gauges not confirmed", "NWS alerts for the venue not confirmed"];
  assert.strictEqual(r.days.length, 7);
  r.days.forEach((d, k) => assert.deepStrictEqual(d.unknown, want, "day " + k));
  assert.strictEqual(r.headline.text, "Outlook not fully confirmed"); // not "no significant threat": the main sources never answered
  const ok1 = base(); assert.ok(O.build(ok1).days.every((d) => !d.unknown.length), "with every source answering, nothing is marked");
});

ok("DASHBOARD: NWS alerts at the venue are listed and placed on every local day they cover; the NWS grid adds gusts and rain chance by day", () => {
  const i = base(); i.alerts = [{ event: "Wind Advisory", onset: "2026-11-24T15:00:00Z", ends: "2026-11-25T23:00:00Z", senderName: "NWS Wilmington OH" }, { event: "Special Weather Statement", onset: "2026-11-23T20:00:00Z", ends: "2026-11-23T23:00:00Z" }];
  const r = O.build(i);
  assert.deepStrictEqual(r.alerts.map((a) => [a.event, a.level]), [["Wind Advisory", 1], ["Special Weather Statement", 0]]);
  assert.ok(r.days[1].items.some((x) => x.text === "Wind Advisory") && r.days[2].items.some((x) => x.text === "Wind Advisory") && !r.days[3].items.some((x) => x.text === "Wind Advisory"));
  const g = grid.rows.filter((x) => O.localDate(Date.parse(x.t), TZ) === "2026-11-24").reduce((m, x) => Math.max(m, x.gust || 0), 0);
  const gi = r.days[1].items.find((x) => x.key === "wind"); assert.ok(g >= 25 ? gi && gi.text === "Gusts to " + g + " mph" : !gi, JSON.stringify({ g, gi }));
});

ok("WINTER: several WSSI-P windows starting the same day give one winter line, the strongest (level, then chance)", () => {
  const i = base(), w = (h, lv) => ({ start: "2026-11-25T" + h + ":00:00Z", end: "2026-11-26T" + h + ":00:00Z", levels: lv });
  i.wssi = [w("06", { WWA: 40 }), w("12", { WWA: 30 }), w("18", { WWA: 45 }), w("09", { WWA: 40 })];
  let r = O.build(i), ws = r.days[2].items.filter((x) => x.key === "winter");
  assert.strictEqual(ws.length, 1, JSON.stringify(ws)); assert.strictEqual(ws[0].text, "Winter weather possible (45%)");
  i.wssi = [w("06", { WWA: 90 }), w("12", { WWA: 80, MINOR: 35 })];
  r = O.build(i); ws = r.days[2].items.filter((x) => x.key === "winter");
  assert.strictEqual(ws.length, 1); assert.strictEqual(ws[0].text, "Winter storm impacts: 35% chance of Minor or worse");
});

ok("DASHBOARD: an SPC Day 4-8 file past its valid period is 'not current' on Days 4-8 of this week, never placed by its old dates or read as quiet", () => {
  const old = (d) => ({ day: d, status: "areas", products: [{ prob: 30, geometry: box(V.lon, V.lat) }], validStart: `2026-11-0${d + 1}T12:00:00Z`, validEnd: `2026-11-0${d + 2}T12:00:00Z`, issued: "2026-11-02T08:41:00Z" });
  const NC = "SPC Days 4-8 outlook not current (SPC's latest file is past its valid period)";
  let i = base(); i.spc48 = [4, 5, 6, 7, 8].map(old);
  let r = O.build(i);
  assert.ok(!r.days.some((d) => d.items.some((x) => /SPC Day [4-8]/.test(x.source))), "nothing from the old file is shown as a risk");
  assert.deepStrictEqual(r.days.map((d) => d.unknown.includes(NC)), [false, false, false, true, true, true, true], "Day 4 = Thu Nov 26 through Day 7 = Sun Nov 29");
  assert.ok(r.unknown.includes(NC));
  // a current file: nothing changes (its Day 4 area is read as before)
  i = base(); i.spc48 = [{ day: 4, status: "areas", products: [{ prob: 15, geometry: box(V.lon, V.lat) }], validStart: "2026-11-26T12:00:00Z", validEnd: "2026-11-27T12:00:00Z" }];
  r = O.build(i);
  assert.ok(!r.unknown.includes(NC)); assert.strictEqual(r.days[3].items.find((x) => x.key === "severe").text, "Severe storms: 15% chance within 25 miles");
  // ends exactly now: not current (the same "at or before now" rule as Blend and Severe)
  i = base(); i.spc48 = [{ ...old(4), validEnd: new Date(NOW).toISOString() }];
  assert.ok(O.build(i).days[3].unknown.includes(NC));
  // a failed file stays "not confirmed" on its own day, not "not current"
  i = base(); i.spc48 = [{ day: 5, failed: true, validStart: "2026-11-27T12:00:00Z" }];
  r = O.build(i); assert.deepStrictEqual(r.days[4].unknown, ["SPC Day 5 outlook not confirmed"]); assert.ok(!r.unknown.includes(NC));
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
    // (beta also lists the missing layer under "not fully checked" through its forecast highlights, which main doesn't have)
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
/* ---------- what leads a day and the headline (Brad's option A, heads-up#76): the most consequential hazard, gusts a detail ---------- */
{
  const H = 3600e3, NOWD = Date.parse("2026-12-18T19:00:00Z"), WED = Date.parse("2026-12-23T05:00:00Z"); // Wed, Dec 23 00:00 EST
  const day = (f) => { const rows = []; for (let i = 0; i < 24; i++) rows.push({ t: new Date(WED + i * H).toISOString(), wx: [{ type: "rain", coverage: "likely", cov: 3 }], snow: null, ice: null, qpf: null, ...f(i) }); return { rows, qpf: [], updated: new Date(NOWD).toISOString() }; };
  const build = (g, extra = {}) => { const r = O.build({ ...base(), now: NOWD, grid: g, ...extra }); return { r, d: r.days.find((x) => x.date === "2026-12-23") }; };
  ok("LEAD: a 94% rain day with feels-like 16°F and gusts to 30 leads with rain, then cold; gusts stay a detail; the headline says rain", () => {
    const { r, d } = build(day((i) => ({ pop: i === 12 ? 94 : 70, gust: i === 15 ? 30 : 20, feels: i === 6 ? 16 : 25, heat: null })));
    assert.deepStrictEqual(d.items.map((x) => x.key), ["precip", "cold", "wind"]);
    assert.strictEqual(d.lead.key, "precip"); assert.match(d.lead.leadText, /^Rain likely · peak precipitation chance 94%$/);
    assert.strictEqual(r.headline.text, "Rain likely · peak precipitation chance 94%"); assert.strictEqual(r.headline.level, 1);
  });
  ok("LEAD: a windy day (gusts to 45, rain chance 50%, no cold) leads with wind and the headline says gusts", () => {
    const { r, d } = build(day((i) => ({ pop: i === 12 ? 50 : 30, gust: i === 15 ? 45 : 30, feels: 40, heat: null })));
    assert.strictEqual(d.lead.key, "wind"); assert.strictEqual(d.lead.text, "Gusts to 45 mph");
    assert.strictEqual(r.headline.text, "Gusts to 45 mph"); assert.strictEqual(r.headline.level, 2);
  });
  ok("LEAD: an NWS warning in force leads its day over a likelier hazard; an advisory only ranks by its level", () => {
    const g = day((i) => ({ pop: 94, gust: 30, feels: 16, heat: null }));
    const w = { event: "Wind Advisory", onset: "2026-12-23T10:00:00Z", ends: "2026-12-23T22:00:00Z" };
    let { d } = build(g, { alerts: [w] }); assert.strictEqual(d.lead.key, "alert", "advisory (level 1) wins the tie on rank"); 
    ({ d } = build(g, { alerts: [{ ...w, event: "Winter Storm Warning" }] })); assert.strictEqual(d.lead.key, "alert"); assert.strictEqual(d.lead.impact, 13);
  });
}
console.log(n + " passed");
