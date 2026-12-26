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
bad((q) => (q.fields.temperature_2m = { units: "degC", intervals: [] }), /only accumulations may use intervals/, "intervals on a state field");
bad((q) => (q.fields.ptype.values[0] = "hail"), /ptype: a value/, "an unknown precipitation type");
bad((q) => (q.source.license = "non-commercial"), /not cleared for commercial use/, "a non-commercial licence on a commercial page");

/* 4. the dormant Open-Meteo adapter: correct SI, but its payloads are refused on a commercial page */
const OM = { latitude: 39.1, longitude: -84.5, elevation: 150, utc_offset_seconds: 0, hourly_units: { temperature_2m: "°F", wind_speed_10m: "mp/h", precipitation: "inch", snowfall: "inch", visibility: "ft" },
  hourly: { time: ["2026-12-27T00:00", "2026-12-27T01:00"], temperature_2m: [41, 32], wind_speed_10m: [11.18468, null], precipitation: [0.1, 0], snowfall: [1, 0], visibility: [32808.4, 1000] } };
const om = P.fromOpenMeteo(OM, { model: "gfs_seamless", now: T0 });
ok(near(om.fields.temperature_2m.values[0], 5) && near(om.fields.temperature_2m.values[1], 0), "OM °F -> °C");
ok(near(om.fields.wind_speed_10m.values[0], 5, 1e-5) && om.fields.wind_speed_10m.values[1] === null, "OM mph -> m/s; null kept");
ok(near(om.fields.precipitation.values[0], 2.54) && near(om.fields.snowfall.values[0], 2.54) && near(om.fields.visibility.values[0], 10000, 1e-3), "OM inch -> mm, snow inch -> cm, ft -> m");
ok(om.times[0] === "2026-12-27T00:00:00.000Z" && om.source.license === "non-commercial", "OM times in UTC; licence non-commercial");
ok(P.validate(om).length === 0 && P.validate(om, { commercial: true }).some((x) => /not cleared/.test(x)), "an OM payload is valid for the personal profile and refused for a commercial page");

console.log(`ok - ${n} point payload checks passed`);
