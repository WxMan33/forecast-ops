/* Shared point payload fo-point/1 (assets/ops-point.js): the validator, the NWS-grid adapter (SI units, the grid's
   own intervals for rain/snow/ice), toModel's unit conversion onto a page axis, the same values as the engine's own
   NWS reader, and the dormant Open-Meteo adapter whose payloads a commercial page refuses.
   Run: node tests/ops-point.test.js */
"use strict";
const assert = require("assert"), P = require("../assets/ops-point.js"), C = require("../assets/ops-core.js");
let n = 0; const ok = (c, msg) => { assert.ok(c, msg); n++; };
const near = (a, b, tol = 1e-6) => a != null && b != null && Math.abs(a - b) <= tol;
const H = 3600e3, T0 = Date.parse("2026-12-27T00:00:00Z"), iso = (m) => new Date(m).toISOString().replace(".000Z", "+00:00");
const vals = (k, f, dur = "PT1H", step = 1) => Array.from({ length: 12 / step }, (_, i) => ({ validTime: `${iso(T0 + i * step * H)}/${dur}`, value: f(i) }));
/* a small synthetic grid in the NWS's own units and shapes: 1-h state fields, 6-h QPF/snow, a 3-h wind, an unlabelled thunder % */
const GRID = { properties: { updateTime: "2026-12-26T21:00:29+00:00", validTimes: `${iso(T0)}/PT12H`, elevation: { unitCode: "wmoUnit:m", value: 150 },
  temperature: { uom: "wmoUnit:degC", values: vals("t", (i) => 5 - i * 0.5) }, dewpoint: { uom: "wmoUnit:degC", values: vals("d", () => 1) },
  apparentTemperature: { uom: "wmoUnit:degC", values: vals("a", (i) => 3 - i * 0.5) }, skyCover: { uom: "wmoUnit:percent", values: vals("c", (i) => i * 8) },
  probabilityOfPrecipitation: { uom: "wmoUnit:percent", values: vals("p", (i) => (i ? 60 : 10), "PT6H", 6) },
  probabilityOfThunder: { values: vals("x", (i) => (i ? 20 : 0), "PT6H", 6) },
  windSpeed: { uom: "wmoUnit:km_h-1", values: vals("w", (i) => 18, "PT3H", 3) }, windGust: { uom: "wmoUnit:km_h-1", values: vals("g", () => 36) },
  windDirection: { uom: "wmoUnit:degree_(angle)", values: vals("dir", () => 270) }, visibility: { uom: "wmoUnit:m", values: vals("v", () => 16093.44) },
  quantitativePrecipitation: { uom: "wmoUnit:mm", values: vals("q", (i) => (i ? 5.08 : 0), "PT6H", 6) },
  snowfallAmount: { uom: "wmoUnit:mm", values: vals("s", (i) => (i ? 25.4 : 0), "PT6H", 6) }, iceAccumulation: { uom: "wmoUnit:mm", values: vals("i", () => 0, "PT6H", 6) },
  weather: { values: [{ validTime: `${iso(T0)}/PT6H`, value: [{ weather: null }] }, { validTime: `${iso(T0 + 6 * H)}/PT6H`, value: [{ coverage: "chance", weather: "snow" }, { weather: "sleet" }] }] } } };

/* 1. the adapter makes a valid, commercially cleared payload in canonical units */
const pay = P.fromNwsGrid(GRID, { lat: 39.1, lon: -84.5, now: T0 });
ok(P.validate(pay, { commercial: true }).length === 0, "NWS payload validates for commercial use: " + P.validate(pay, { commercial: true }).join("; "));
ok(pay.source.license === "public-domain" && pay.source.id === "nws_grid" && pay.run === "2026-12-26T21:00:29+00:00", "source, licence and run (the grid's updateTime)");
ok(pay.times.length === 12 && pay.times[0] === "2026-12-27T00:00:00.000Z" && pay.point.elev_m === 150, "12 hourly UTC times from the grid's valid start; elevation kept");
ok(near(pay.fields.wind_speed_10m.values[4], 5) && near(pay.fields.wind_gusts_10m.values[0], 10), "km/h -> m/s, a 3-h wind held across its hours");
ok(pay.fields.precipitation_probability.values[5] === 10 && pay.fields.precipitation_probability.values[6] === 60, "a 6-h PoP held across its own hours");
ok(pay.fields.thunder_probability && pay.fields.thunder_probability.values[7] === 20, "a percentage sent with no unit (thunder) is read as %");
ok(pay.fields.precipitation.intervals.length === 2 && pay.fields.precipitation.intervals[1].v === 5.08, "rain stays on the grid's 6-h intervals, never split into hours");
ok(near(pay.fields.snowfall.intervals[1].v, 2.54) && pay.fields.snowfall.units === "cm", "snow mm -> cm");
ok(pay.fields.ptype.values[0] === null && pay.fields.ptype.values[6] === "mix", "NWS weather wording -> ptype (snow + sleet = mix)");
ok(!("cape" in pay.fields), "a field the source lacks is absent, not zero-filled");

/* 2. toModel: the page's axis and units; same numbers as the engine's own NWS reader */
const ms = pay.times.map(Date.parse), US = C.config.blend.params, SI = C.config.severe ? C.config.severe.params : { temperature_unit: "celsius", wind_speed_unit: "kn", precipitation_unit: "mm" };
const M = P.toModel(pay, ms, US), A = C.nws.onAxis({ parts: { grid: GRID } }, ms);
for (const k of ["temperature_2m", "dew_point_2m", "apparent_temperature", "precipitation_probability", "wind_direction_10m", "cloud_cover"]) ok(ms.every((_, i) => near(M.h[k][i], A[k][i])), `${k} equals the engine's NWS reader (US units)`);
for (const k of ["wind_speed_10m", "wind_gusts_10m"]) ok(ms.every((_, i) => near(M.h[k][i], A[k][i], 1e-4)), `${k} equals the engine's NWS reader within 1e-4 mph`);
ok(M.iv.precipitation.every((x, i) => near(x.v, A.qpf[i].v) && x.s === A.qpf[i].s && x.e === A.qpf[i].e), "rain intervals equal the engine's (inches)");
ok(near(M.iv.snowfall[1].v, 1), "snow 2.54 cm -> 1 inch on a US page");
const K = P.toModel(pay, ms, SI);
ok(near(K.h.temperature_2m[0], 5) && near(K.h.wind_speed_10m[0], 18 / 3.6 * 1.943844), "a °C/knot page gets °C and knots");
ok(near(K.h.visibility[0], 16093.44) && near(M.h.visibility[0], 16093.44), "visibility stays in metres on every page");
const later = P.toModel(pay, [T0 + 10 * H, T0 + 11 * H, T0 + 12 * H], US);
ok(later.h.temperature_2m[2] === null && later.h.temperature_2m[0] != null, "an axis hour the payload doesn't reach is null");
ok(M.provenance.cycle === pay.run && M.provenance.license === "public-domain" && M.schema === P.SCHEMA, "provenance carries run and licence");

/* 3. the validator catches what a producer can get wrong */
const bad = (f, re, msg) => { const q = JSON.parse(JSON.stringify(pay)); f(q); const v = P.validate(q, { commercial: true }); ok(v.some((x) => re.test(x)), `${msg} (${v.join("; ") || "no problem found"})`); };
bad((q) => (q.schema = "fo-point/0"), /schema/, "wrong schema version");
bad((q) => (q.fields.temperature_2m.units = "degF"), /units degF, expected degC/, "non-canonical units");
bad((q) => q.times.splice(3, 1), /hourly with no gaps/, "a gap in the times");
bad((q) => (q.fields.temperature_2m.values = q.fields.temperature_2m.values.slice(1)), /11 values for 12 times/, "values not matching times");
bad((q) => (q.fields.made_up = { units: "x", values: [] }), /unknown field made_up/, "an unknown field name");
bad((q) => (q.fields.temperature_2m = { units: "degC", intervals: [] }), /only accumulations and window probabilities may use intervals/, "intervals on a state field");
bad((q) => (q.fields.ptype.values[0] = "hail"), /ptype: a value/, "an unknown precipitation type");
bad((q) => (q.source.license = "non-commercial"), /not cleared for commercial use/, "a non-commercial licence on a commercial page");

/* 4. our NOAA point files: schema 1 (today's RRFS CVG feed) and ws2's schema 2 */
const F1 = { schema: 1, method: "rrfs-cvg-native-v1", cycle: "2026-12-27T00:00:00Z", generatedAt: "2026-12-27T02:00:00Z", source: "https://noaa-rrfs-ops-pds.s3.amazonaws.com/",
  point: { name: "CVG", lat: 39.04456, lon: -84.67229 }, units: { temperature_2m: "°C", precipitation: "mm", snowfall: "cm", visibility: "m" }, snowMethod: "fixed 7:1",
  members: { deterministic: { hourly: { temperature_2m: [1, 2, null], precipitation: [0, 0.5, 1], snowfall: [0, 0, 0.7], visibility: [9000, 8000, 7000] }, grid: { distance: 1 } },
    member01: { hourly: { temperature_2m: [0, 2], precipitation: [0, 1], snowfall: [0, 0] } }, member02: { hourly: { temperature_2m: [2, null], precipitation: [0, 0], snowfall: [0, 0] } } } };
const d1 = P.fromNoaaPoints(F1), e1 = P.fromNoaaPoints(F1, { kind: "ensemble" });
ok(P.validate(d1, { commercial: true }).length === 0 && d1.source.license === "public-domain" && d1.run === F1.cycle, "schema 1 deterministic: valid, public domain, run = cycle");
ok(d1.times.length === 3 && d1.times[1] === "2026-12-27T01:00:00.000Z" && d1.fields.temperature_2m.values[2] === null, "schema 1: times from the cycle, nulls kept");
ok(e1.members.temperature_2m.length === 2 && e1.fields.temperature_2m.values[0] === 1 && e1.fields.temperature_2m.values[1] === 2 && e1.times.length === 2, "schema 1 ensemble: members kept; fields are the member mean, ignoring nulls");
ok(P.toModel(e1, e1.times.map(Date.parse), US).members[1].h.temperature_2m[0] === 2 * 9 / 5 + 32, "ensemble members convert to the page's units");
const F2 = { schema: 2, method: "noaa-points-v1", model: "nbm", cycle: "2026-12-27T00:00:00Z", generatedAt: "2026-12-27T01:10:00Z", license: "public-domain", accumulation: "hour-ending",
  times: ["2026-12-27T01:00Z", "2026-12-27T02:00Z"], units: { temperature_2m: "°C", wind_speed_10m: "kn", precipitation: "mm", cape: "J/kg" },
  points: [{ id: "a", lat: 1, lon: 2, members: { deterministic: { hourly: { temperature_2m: [0, 1], wind_speed_10m: [10, null], ptype: ["snow", "hail"] } } } },
    { id: "cvg", lat: 39.1, lon: -84.5, members: { deterministic: { hourly: { temperature_2m: [3, 4], wind_speed_10m: [19.43844, 0] }, intervals: { precipitation: [{ s: "2026-12-27T00:00Z", e: "2026-12-27T06:00Z", v: 5 }] } } } }],
  missing: { cape: "NBM has no CAPE" } };
const d2 = P.fromNoaaPoints(F2, { point: "cvg" });
ok(P.validate(d2, { commercial: true }).length === 0 && d2.point.lat === 39.1 && d2.source.id === "nbm", "schema 2: picks the named point; valid for commercial use");
ok(near(d2.fields.wind_speed_10m.values[0], 10) && d2.fields.precipitation.intervals[0].v === 5 && d2.missing.cape === "NBM has no CAPE", "schema 2: kn -> m/s; a 6-h total stays an interval; the exact blocker travels");
ok(P.fromNoaaPoints(F2, { point: "a" }).fields.ptype.values.join() === "snow,", "schema 2: an unknown ptype becomes null");
ok(/not in the file/.test(P.fromNoaaPoints(F2, { point: "zzz" }).error) && /schema 1 or 2/.test(P.fromNoaaPoints({ schema: 9 }).error), "unknown point or schema: an error, never a guess");
const typo = P.fromNoaaPoints({ ...F2, units: { ...F2.units, temperature_2m: "C" } }, { point: "cvg" });
ok(!typo.fields.temperature_2m && typo.problems.some((x) => /temperature_2m: unit "C" not accepted/.test(x)), "a unit outside the closed list is refused, not guessed");
ok(P.validate(P.fromNoaaPoints({ ...F2, license: undefined }, { point: "cvg" }), { commercial: true }).some((x) => /license missing/.test(x)), "a schema 2 file without a licence fails the commercial check");

/* 4b. real collector files (tests/fixtures/points/: tools/noaa-points.py output, trimmed to CVG and a few members).
   Every model validates for commercial use; every source value lands at its time and none is invented between steps;
   precipitation (hour-ending values plus longer windows) is conserved member by member; the control member is kept */
const fs = require("fs"), path = require("path"), KN = 1.943844;
for (const model of ["hrrr", "gfs", "nbm", "gefs", "ifs", "ens"]) {
  const file = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/points", model + ".json"), "utf8")), pt = file.points[0];
  const kind = pt.members.deterministic ? "deterministic" : "ensemble", p = P.fromNoaaPoints(file, { kind });
  const blocks = kind === "ensemble" ? p.memberNames.map((k) => pt.members[k]) : [pt.members.deterministic];
  ok(!p.problems && P.validate(p, { commercial: true }).length === 0, `${model}: a real file validates for commercial use`);
  const at = new Map(p.times.map((t, i) => [Date.parse(t), i])), src = new Set(file.times.map(Date.parse));
  let placed = 0, wrong = 0, invented = 0;
  Object.entries(p.fields).forEach(([k, f]) => { if (!f.values) return; const rows = kind === "ensemble" ? p.members[k] : [f.values];
    blocks.forEach((b, j) => (b.hourly[k] || []).forEach((v, i) => { if (v == null) return; const want = /wind_(speed|gusts)/.test(k) ? v / KN : v; near(rows[j][at.get(Date.parse(file.times[i]))], want) ? placed++ : wrong++; }));
    /* between steps, only an instantaneous field may be filled, and only at an hour the payload lists as interpolated */
    const flagged = new Set((p.interpolated || {})[k] || []);
    rows.forEach((r) => r.forEach((v, i) => { if (v != null && !src.has(Date.parse(p.times[i])) && !(P.INTERP.has(k) && flagged.has(i))) invented++; })); });
  ok(placed > 0 && !wrong && !invented, `${model}: ${placed} source values at their times, none moved; nothing invented beyond flagged instantaneous hours`);
  ok(!p.interpolated || Object.keys(p.interpolated).every((k) => P.INTERP.has(k)), `${model}: only instantaneous fields are interpolated (${Object.keys(p.interpolated || {})})`);
  const sum = (a) => a.reduce((x, v) => x + ((v && v.v != null ? v.v : v) || 0), 0);
  ok(blocks.every((b, j) => { const vals = kind === "ensemble" ? (p.members.precipitation || [])[j] || [] : (p.fields.precipitation || {}).values || [];
    const ivs = kind === "ensemble" ? ((p.memberIntervals || {}).precipitation || [])[j] || [] : (p.fields.precipitation || {}).intervals || [];
    return near(sum(b.hourly.precipitation || []) + sum((b.intervals || {}).precipitation || []), sum(vals) + sum(ivs), 1e-9); }), `${model}: precipitation conserved (hour-ending values and longer windows)`);
}
{ const gfs = P.fromNoaaPoints(JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/points/gfs.json"), "utf8")));
  ok(gfs.fields.precipitation.values.slice(1, 121).some((v) => v != null) && gfs.fields.precipitation.intervals.length > 0, "GFS: hourly precipitation to f120 kept beside the 3-hourly windows after it");
  { const T = gfs.fields.temperature_2m.values;   // the hours between 3-hourly steps: temperature filled linearly and flagged, precipitation never (#84 8196405068)
    ok(gfs.times.length === 169 && near(T[121], T[120] + (T[123] - T[120]) / 3) && gfs.interpolated.temperature_2m.includes(121) && !gfs.interpolated.temperature_2m.includes(123) && gfs.fields.precipitation.values[121] === null,
      "GFS: 3-hourly steps on an hourly axis, temperature between them linear and flagged, precipitation left to its windows"); }
  const g = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/points/gefs.json"), "utf8")), e = P.fromNoaaPoints(g, { kind: "ensemble" });
  ok(e.memberNames[0] === "control" && e.members.temperature_2m.length === 4 && e.memberIntervals.precipitation.length === 4, "GEFS: the control member is kept (first), each member with its own windows");
  ok(P.toModel(e, e.times.map(Date.parse), US).members[0].iv.precipitation.length > 0, "GEFS: toModel gives each member its windows in the page's units");
  const ifs = P.fromNoaaPoints(JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/points/ifs.json"), "utf8")));
  ok(ifs.source.provider === "ECMWF" && ifs.source.license === "CC-BY-4.0" && /© ECMWF/.test(ifs.source.attribution) && /© ECMWF/.test(P.toModel(ifs, ifs.times.map(Date.parse), US).provenance.attribution), "ECMWF IFS: provider ECMWF, CC BY 4.0, attribution carried to provenance");
  ok(P.validate({ ...ifs, source: { ...ifs.source, attribution: undefined } }, { commercial: true }).some((x) => /needs source.attribution/.test(x)), "a CC BY source without its attribution fails validation");
}

/* 4c. surface pressure (wet bulb for Snowmaking): Pa or hPa in a file -> hPa, passed through unchanged by toModel */
{ const F = { schema: 2, method: "noaa-points-v1", model: "hrrr", cycle: "2026-12-27T00:00:00Z", generatedAt: "2026-12-27T01:00:00Z", license: "public-domain", times: ["2026-12-27T01:00Z", "2026-12-27T02:00Z"],
    units: { temperature_2m: "°C", surface_pressure: "Pa" }, points: [{ id: "a", lat: 1, lon: 2, members: { deterministic: { hourly: { temperature_2m: [0, 1], surface_pressure: [101325, null] } } } }] };
  const p = P.fromNoaaPoints(F), M = P.toModel(p, p.times.map(Date.parse), US);
  ok(P.validate(p, { commercial: true }).length === 0 && p.fields.surface_pressure.units === "hPa" && near(p.fields.surface_pressure.values[0], 1013.25) && p.fields.surface_pressure.values[1] === null, "surface pressure: Pa in the file becomes hPa; a null stays null");
  ok(near(M.h.surface_pressure[0], 1013.25), "surface pressure: toModel passes hPa through unchanged");
  ok(near(P.fromNoaaPoints({ ...F, units: { ...F.units, surface_pressure: "hPa" }, points: [{ ...F.points[0], members: { deterministic: { hourly: { temperature_2m: [0, 1], surface_pressure: [1000, 990] } } } }] }).fields.surface_pressure.values[1], 990), "surface pressure: hPa in the file is kept");
}

/* 4d. ws2's NBM file with native thunder, snowfall and type chances; HRRR with native type (real runs, sample) */
{ const fx = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/points", n), "utf8"));
  const N = fx("nbm-sites-thunder.json"), p = P.fromNoaaPoints(N, { point: "cvg" });
  ok(!p.problems && P.validate(p, { commercial: true }).length === 0, `NBM with thunder: valid for commercial use (${(p.problems || []).concat(P.validate(p, { commercial: true })).join("; ")})`);
  const raw = N.points.find((x) => x.id === "cvg").members.deterministic, th = p.fields.thunder_probability;
  ok(th.intervals && th.intervals.length === raw.intervals.thunder_probability.length && th.intervals.every((x, i) => x.v === raw.intervals.thunder_probability[i].v), "NBM thunder: every window kept as is, never split or summed");
  ok(th.values.filter((v) => v != null).length === raw.hourly.thunder_probability.filter((v) => v != null).length, "NBM thunder: hourly chances kept one for one");
  const M = P.toModel(p, p.times.map(Date.parse), US);
  ok(M.iv.thunder_probability.length === th.intervals.length && M.iv.thunder_probability.every((x, i) => x.v === th.intervals[i].v), "NBM thunder: toModel keeps the windows in percent");
  ["rain", "freezing_rain", "snow", "ice_pellets"].forEach((k) => ok(p.fields["ptype_probability_" + k] && p.fields["ptype_probability_" + k].units === "%", `NBM type chance ${k}: read in %`));
  ok(p.fields.snowfall && p.fields.snowfall.values.some((v) => v != null) && p.fields.snowfall.intervals.length > 0, "NBM snowfall: hourly values and 6-h windows");
  bad((q) => { q.fields.thunder_probability = { units: "%", intervals: [{ s: "2026-11-11T00:00Z", e: "2026-11-11T03:00Z", v: 20 }] }; q.fields.cape = { units: "J/kg", intervals: [{ s: "2026-11-11T00:00Z", e: "2026-11-11T03:00Z", v: 1 }] }; }, /cape: only accumulations and window probabilities/, "windows: allowed on thunder chance, refused on CAPE");
  const R = P.fromNoaaPoints(fx("hrrr-sites-ptype.json"), { point: "den" });
  ok(!R.problems && P.validate(R, { commercial: true }).length === 0 && R.fields.ptype && R.fields.surface_pressure.units === "hPa" && !R.fields.snow_flag, "HRRR with native type: valid; ptype and pressure read; the raw 0/1 flags are not fields");
  const T = require("../assets/nbm-thunder-tiers.js");
  ok(T.status === "approved" && T.thresholds.monitor === 10 && T.thresholds.prepare === 25 && T.thresholds.action === 50 && T.tierOf(9.9) === "normal" && T.tierOf(10) === "monitor" && T.tierOf(24.9) === "monitor" && T.tierOf(25) === "prepare" && T.tierOf(49.9) === "prepare" && T.tierOf(50) === "action" && T.tierOf(null) === null && T.tierOf(0) === "normal" && T.tierOf(T.thresholds.monitor) === "monitor" && T.tierOf(T.thresholds.action) === "action", "thunder tiers: one isolated mapping, marked placeholder; no data stays no data");
}

/* 5. the dormant Open-Meteo adapter: correct SI, but its payloads are refused on a commercial page */
const OM = { latitude: 39.1, longitude: -84.5, elevation: 150, utc_offset_seconds: 0, hourly_units: { temperature_2m: "°F", wind_speed_10m: "mp/h", precipitation: "inch", snowfall: "inch", visibility: "ft" },
  hourly: { time: ["2026-12-27T00:00", "2026-12-27T01:00"], temperature_2m: [41, 32], wind_speed_10m: [11.18468, null], precipitation: [0.1, 0], snowfall: [1, 0], visibility: [32808.4, 1000] } };
const om = P.fromOpenMeteo(OM, { model: "gfs_seamless", now: T0 });
ok(near(om.fields.temperature_2m.values[0], 5) && near(om.fields.temperature_2m.values[1], 0), "OM °F -> °C");
ok(near(om.fields.wind_speed_10m.values[0], 5, 1e-5) && om.fields.wind_speed_10m.values[1] === null, "OM mph -> m/s; null kept");
ok(near(om.fields.precipitation.values[0], 2.54) && near(om.fields.snowfall.values[0], 2.54) && near(om.fields.visibility.values[0], 10000, 1e-3), "OM inch -> mm, snow inch -> cm, ft -> m");
ok(om.times[0] === "2026-12-27T00:00:00.000Z" && om.source.license === "non-commercial", "OM times in UTC; licence non-commercial");
ok(P.validate(om).length === 0 && P.validate(om, { commercial: true }).some((x) => /not cleared/.test(x)), "an OM payload is valid for the personal profile and refused for a commercial page");

/* 4c. hours between 3- and 6-hourly steps (heads-up#84 8196405068, Option A): instantaneous fields only, linear between two
   real samples at most 6 h apart, wind direction along the shorter arc; never accumulations, gusts or cloud; never past the
   last sample or across a missing one; every filled hour flagged and carried to the page axis */
{ const T0 = Date.parse("2026-12-28T12:00Z"), t = (h) => new Date(T0 + h * 3600e3).toISOString().slice(0, 16) + "Z", hrs = [0, 3, 6, 12, 18, 30];
  const blk = { hourly: { temperature_2m: [0, 3, 9, 3, null, 10], wind_direction_10m: [350, 10, 90, 250, 0, 0], wind_speed_10m: [2, 5, 2, 2, 2, 2], wind_gusts_10m: [5, 8, 5, 5, 5, 5], cloud_cover: [0, 30, 60, 60, 60, 60], precipitation: [null, 3, 3, 6, 6, 12] } };
  const file = { schema: 2, model: "ifs", cycle: "2026-12-28T12:00:00Z", generatedAt: "2026-12-28T20:00:00Z", license: "CC-BY-4.0", attribution: "© ECMWF (synthetic test values)", times: hrs.map(t),
    units: { temperature_2m: "°C", wind_direction_10m: "°", wind_speed_10m: "kn", wind_gusts_10m: "kn", cloud_cover: "%", precipitation: "mm" }, points: [{ id: "cvg", lat: 39.04456, lon: -84.67229, members: { deterministic: blk } }] };
  const p = P.fromNoaaPoints(file), T = p.fields.temperature_2m.values, D = p.fields.wind_direction_10m.values;
  ok(near(T[1], 1) && near(T[2], 2) && near(T[4], 5) && near(T[5], 7) && near(T[7], 8) && near(T[11], 4), "3- and 6-hourly steps: temperature linear between real samples");
  ok(T.slice(13, 18).every((v) => v === null) && T.slice(19, 30).every((v) => v === null), "a missing sample stays missing on both sides; a 12 h gap is not filled");
  ok(T.length === 31 && T[30] === 10 && near(D[1], 356.667, 1e-3) && near(D[2], 3.333, 1e-3) && near(D[9], 170), "never past the last sample; wind direction along the shorter arc (350° → 10° passes 0°)");
  ok(p.fields.wind_gusts_10m.values[1] === null && p.fields.cloud_cover.values[1] === null && p.fields.precipitation.values[1] === null, "gusts, cloud cover and precipitation are never filled");
  ok(JSON.stringify(p.interpolated.temperature_2m) === JSON.stringify([1, 2, 4, 5, 7, 8, 9, 10, 11]) && !p.interpolated.precipitation && p.notes.some((x) => /interpolated linearly/.test(x)), "every filled hour is flagged, with a note");
  const ms = Array.from({ length: 31 }, (_, i) => T0 + i * 3600e3), M = P.toModel(p, ms, {});
  ok(M.interpolated.temperature_2m.length === 9 && M.interpolated.temperature_2m[0] === T0 + 3600e3 && M.provenance.interpolated.includes("temperature_2m"), "toModel carries the flags onto the page axis");
  const ens = P.fromNoaaPoints({ ...file, points: [{ ...file.points[0], members: { member01: blk, member02: { hourly: { ...blk.hourly, temperature_2m: [2, 5, 11, 5, null, 12] } } } }] }, { kind: "ensemble" });
  ok(near(ens.members.temperature_2m[0][1], 1) && near(ens.members.temperature_2m[1][1], 3) && near(ens.fields.temperature_2m.values[1], 2), "ensemble members are filled member by member; the mean follows"); }

/* NBM's own 12 h max/min (#306): window values under intervals only. An hourly array beside them is not read (a window
   extreme is no hour's value), never interpolated, and an ensemble file's are left out (a mean of members' extremes is not one) */
{ const times = ["2026-12-31T12:00Z", "2026-12-31T13:00Z", "2026-12-31T14:00Z"];
  const blk = { hourly: { temperature_2m: [1, 2, 3], temperature_2m_max: [null, 9, null] }, intervals: { temperature_2m_max: [{ s: "2026-12-31T12:00Z", e: "2027-01-01T00:00Z", v: 6.3 }],
    temperature_2m_min: [{ s: "2026-12-31T00:00Z", e: "2026-12-31T12:00Z", v: -5.6 }] } };
  const nbm = { schema: 2, model: "nbm", cycle: "2026-12-31T12:00:00Z", generatedAt: "2026-12-31T13:30:00Z", source: "https://noaa-nbm-grib2-pds.s3.amazonaws.com/", license: "public-domain",
    attribution: "NOAA/NWS NBM", times, units: { temperature_2m: "°C", temperature_2m_max: "°C", temperature_2m_min: "°C" }, points: [{ id: "x", lat: 39, lon: -84, members: { deterministic: blk } }] };
  const p1 = P.fromNoaaPoints(nbm, { point: "x", kind: "deterministic" }), mx = p1.fields.temperature_2m_max;
  ok(mx && !mx.values && mx.intervals.length === 1 && near(mx.intervals[0].v, 6.3) && mx.units === "degC" && near(p1.fields.temperature_2m_min.intervals[0].v, -5.6), "NBM 12 h max/min: window values under intervals only, in degC; the hourly array is not read");
  ok(P.validate(p1, { commercial: true }).length === 0, "NBM 12 h max/min validate: " + P.validate(p1, { commercial: true }).join("; "));
  ok(P.validate({ ...p1, fields: { ...p1.fields, temperature_2m_max: { units: "degC", values: [null, 9, null] } } }).some((m) => /window extreme has intervals only/.test(m)), "an hourly array on a window extreme is refused");
  const ens = P.fromNoaaPoints({ ...nbm, points: [{ ...nbm.points[0], members: { member01: blk, member02: blk } }] }, { kind: "ensemble" });
  ok(!("temperature_2m_max" in ens.fields) && !("temperature_2m_min" in ens.fields), "an ensemble file's window extremes are left out, never averaged");
  /* and validate refuses them in an ensemble payload as main does (ws2's review, #84 8237023135): as members or member intervals */
  const ensBad = (extra) => P.validate({ ...ens, ...extra });
  ok(ensBad({ members: { ...(ens.members || {}), temperature_2m_max: [[null, null, null], [null, null, null]] } }).some((m) => /members: temperature_2m_max is a window extreme/.test(m)), "validate refuses window extremes as ensemble members");
  ok(ensBad({ memberIntervals: { temperature_2m_min: [[{ s: "2026-12-31T00:00Z", e: "2026-12-31T12:00Z", v: -5 }], []] } }).some((m) => /memberIntervals: temperature_2m_min is a window extreme/.test(m)), "validate refuses window extremes as ensemble member intervals"); }

console.log(`ok - ${n} point payload checks passed`);
