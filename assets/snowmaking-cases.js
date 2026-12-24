/* Snowmaking Outlook frozen cases (forecast-ops #223), SYNTHETIC hourly series for the screen and tests: not a forecast.
   Open with snowmaking.html?case=<id>. Every case starts Thu Dec 24 2026, 3 PM EST, and runs 7 days hourly.
   sustained   a long cold night: one run from early evening into the morning
   humid       temperatures near 30 °F with high humidity: wet bulb sits at or just above the limits, no run
   warmgap     a cold evening, a two-hour warm gap, then a cold overnight: the gap breaks the run
   windrain    a cold night cut short by gusts, then rain the next afternoon (after-run cue)
   missing     a cold night with three hours missing and one hour without humidity: unavailable, never bridged
   midnight    a run from 10 PM to 5 AM, crossing midnight
   Nights 4-7 carry two extra model series so the screen can show model disagreement. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SnowmakingCases = factory();
})(typeof self !== "undefined" ? self : globalThis, function () {
  "use strict";
  const H = 3600e3, NOW = Date.parse("2026-12-24T20:00:00Z"), TZ = "America/New_York";
  const localHour = (t) => +new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(new Date(t));
  const nightCold = (t, cold, warm) => { const h = localHour(t); return h >= 19 || h < 8 ? cold : warm; };
  /* one hour: temperature, humidity and pressure set the wet bulb; wind, gust and precipitation as given */
  const hr = (t, o) => ({ t, tempF: 34, rh: 70, pressureHpa: 985, windMph: 8, gustMph: 14, dirDeg: 300, precipIn: 0, rainIn: 0, showersIn: 0, snowIn: 0, code: 3, ...o });
  function series(fn, days = 7) {
    const out = [];
    for (let i = 0; i < days * 24; i++) { const t = NOW + i * H, o = fn(t, i); if (o !== null) out.push(hr(t, o || {})); }
    return out;
  }
  /* a gently varying background for later days so nights 4-7 differ */
  const later = (t, i) => { const d = Math.floor(i / 24); return { tempF: nightCold(t, [24, 30, 27, 33, 26, 31, 25][d % 7], 38), rh: 72 }; };
  const CASES = {
    sustained: { title: "Long cold night", hours: series((t, i) => (i < 72 ? { tempF: nightCold(t, 22, 36), rh: 68 } : later(t, i))) },
    humid: { title: "Humid, near 30 °F", hours: series((t, i) => (i < 72 ? { tempF: nightCold(t, 29.2, 33), rh: 95, code: 45 } : later(t, i))) },
    warmgap: { title: "Warm gap overnight", hours: series((t, i) => {
      if (i >= 72) return later(t, i); const h = localHour(t);
      if (i < 24 && (h === 21 || h === 22)) return { tempF: 35, rh: 75 };          // the gap: 9-11 PM
      return { tempF: nightCold(t, 23, 37), rh: 66 }; }) },
    windrain: { title: "Gusts, then rain", hours: series((t, i) => {
      if (i >= 72) return later(t, i); const h = localHour(t);
      if (i < 24 && h >= 1 && h < 8) return { tempF: 22, rh: 65, windMph: 24, gustMph: 38 }; // gusts from 1 AM
      if (i >= 20 && i < 30 && h >= 13 && h < 18) return { tempF: 38, rh: 95, rainIn: 0.06, precipIn: 0.06, code: 61 }; // rain next afternoon
      return { tempF: nightCold(t, 22, 36), rh: 66 }; }) },
    missing: { title: "Missing hours", hours: series((t, i) => {
      if (i >= 72) return later(t, i); const h = localHour(t);
      if (i < 24 && h >= 2 && h < 5) return null;                                   // three hours absent from the answer
      if (i < 24 && h === 23) return { tempF: 22, rh: null };                       // humidity missing
      return { tempF: nightCold(t, 22, 36), rh: 66 }; }) },
    midnight: { title: "Run across midnight", hours: series((t, i) => {
      if (i >= 72) return later(t, i); const h = localHour(t);
      return { tempF: h >= 22 || h < 5 ? 23 : 34, rh: 66 }; }) },
  };
  /* nights 4-7: two model series that agree on some nights and split on night 5 */
  for (const c of Object.values(CASES)) {
    c.models = {
      gfs_seamless: c.hours.map((x, i) => ({ ...x, tempF: x.tempF + (Math.floor(i / 24) === 4 ? -4 : 0.5) })),
      ecmwf_ifs025: c.hours.map((x, i) => ({ ...x, tempF: x.tempF + (Math.floor(i / 24) === 4 ? 3 : -0.5) })),
    };
  }
  /* Region tab sample: the "sustained" night at every point, warmer to the south and colder to the north (about 4 °F per
     degree of latitude from 40° N), with gusty hours over the lake-shore cells; returned as an Open-Meteo multi-point answer */
  function region(points) {
    const base = CASES.sustained.hours;
    return points.map((p) => {
      const dT = (40 - p.lat) * 4, windy = p.lat >= 44 && p.lon <= -86;
      return { latitude: p.lat, longitude: p.lon, hourly: { time: base.map((h) => h.t / 1000), temperature_2m: base.map((h) => +(h.tempF + dT).toFixed(1)),
        relative_humidity_2m: base.map((h) => h.rh), surface_pressure: base.map((h) => h.pressureHpa), wind_speed_10m: base.map((h) => (windy ? 24 : h.windMph)),
        wind_gusts_10m: base.map((h) => (windy ? 36 : h.gustMph)), precipitation: base.map(() => 0), rain: base.map(() => 0), showers: base.map(() => 0),
        snowfall: base.map(() => 0), weather_code: base.map((h) => h.code) } };
    });
  }
  /* clearby: Brad's acceptance fixture. Five qualifying weather hours, 1 AM - 6 AM; with the demo profile's 90 min setup,
     5 AM clear-by and 30 min teardown only 2:30 - 4:30 AM is usable (2 h, under the 3 h minimum): shortened. A second,
     longer cold night follows (Fri 7 PM - Sat 8 AM), which becomes the next usable window. */
  CASES.clearby = { title: "Short window before the clear-by time", hours: series((t, i) => { if (i >= 72) return later(t, i); const h = localHour(t);
    if (i < 24) return { tempF: h >= 1 && h < 6 ? 22 : 36, rh: 66 }; return { tempF: nightCold(t, 22, 36), rh: 66 }; }) };
  /* rainmorning: Brad's surface acceptance case. A late run (cold 7 PM - 2 AM), rain 3 - 6 AM with the air at 37 °F, then a
     drop below freezing before the 9 AM opening (31 °F at 7 AM, 29 °F 8 - 11 AM, then milder). Expect: guns off, no groom window before the
     rain, rain onset/heaviest/end, a candidate inspection from 7 AM with a refreeze caveat, and a separate top-up window. */
  CASES.rainmorning = { title: "Late run, morning rain, cooling before opening", hours: series((t, i) => { if (i >= 72) return later(t, i); const h = localHour(t);
    if (i < 24) {
      if (h >= 19 || h < 2) return { tempF: 22, rh: 66 };
      if (h >= 3 && h < 6) return { tempF: 37, rh: 96, precipIn: h === 4 ? 0.18 : 0.07, rainIn: h === 4 ? 0.18 : 0.07, code: h === 4 ? 63 : 61 };
      if (h === 2) return { tempF: 33, rh: 90 };
      if (h === 6) return { tempF: 33, rh: 92 };
      if (h === 7) return { tempF: 31, rh: 85 };
      if (h >= 8 && h < 11) return { tempF: 29, rh: 75 };
      return { tempF: 33, rh: 70 };
    }
    return { tempF: nightCold(t, 22, 36), rh: 66 }; }) };
  /* race: the resort-events demo (#223 8040009356). The rainmorning forecast with a sample morning race on Fri, Dec 25:
     course prep 6:30 - 8 AM, warmups 8 - 9, race 9 - 11:30, teardown 11:30 - 12:30. Rain 3 - 6 AM at 37 °F, then 31 °F at 7 AM:
     wet conditions turning to a possible refreeze before the starts. The sample is not saved unless the planner saves it. */
  CASES.race = { title: "Morning race after overnight rain", hours: CASES.rainmorning.hours,
    event: { name: "Sample: Christmas morning slalom", date: "2026-12-25", zone: "a", rows: [
      { name: "Course prep", start: "06:30", end: "08:00", phase: "setup" }, { name: "Warmups", start: "08:00", end: "09:00", phase: "public" },
      { name: "Race", start: "09:00", end: "11:30", phase: "public", main: true }, { name: "Teardown", start: "11:30", end: "12:30", phase: "teardown" }] } };
  /* windshift: a cold night (7 PM - 8 AM) with light wind turning from W to SE at 11 PM. Zone B's SE drift rule leaves it
     2½ h (out), while Zone A stays ready for the whole window and Zone C (after A) follows A. */
  CASES.windshift = { title: "Wind turns SE at 11 PM", hours: series((t, i) => { if (i >= 72) return later(t, i); const h = localHour(t);
    if (i < 24 && (h >= 19 || h < 8)) return { tempF: 22, rh: 66, windMph: 9, gustMph: 16, dirDeg: h >= 19 && h < 23 ? 270 : 135 };
    return { tempF: nightCold(t, 24, 36), rh: 66 }; }) };
  /* split: two model families disagree on timing. HRRR and GFS turn cold 7 PM - 3 AM; ECMWF stays mild until 1 AM, then
     turns cold until 9 AM. Each has an 8 h run, but averaging their wet bulbs gives one long run that no model shows. */
  CASES.split = { title: "Models split on timing", hours: series((t, i) => (i < 72 ? { tempF: nightCold(t, 22, 36), rh: 66 } : later(t, i))) };
  /* A stand-in for ws2's BlendPath.wetBulbInputs answer, built from a case: three sources, HRRR for the first 48 h only,
     temperature weights HRRR 2, GFS 1, ECMWF 2, blended wet bulb = weighted mean of each source's own wet bulb. */
  const SRC = [{ id: "hrrr", name: "HRRR", w: 2, hours: 48 }, { id: "gfs", name: "GFS", w: 1 }, { id: "ecmwf", name: "ECMWF IFS", w: 2 }];
  function sourceTemp(id, caseId, h, i) {
    if (caseId === "split" && i < 24) { const lh = localHour(h.t), cold = (a, b) => (a <= b ? lh >= a && lh < b : lh >= a || lh < b);
      return id === "ecmwf" ? (cold(1, 9) ? 22 : 34.5) : (cold(19, 3) ? 22 : 34.5); }
    return h.tempF + ({ hrrr: -0.4, gfs: 0.6, ecmwf: 0 })[id] + (Math.floor(i / 24) === 4 ? ({ hrrr: 0, gfs: -4, ecmwf: 3 })[id] : 0);
  }
  function blendInput(caseId) {
    const c = CASES[caseId]; if (!c) return null;
    const Core = (typeof self !== "undefined" && self.SnowmakingCore) || (typeof require !== "undefined" ? require("./snowmaking-core.js") : null);
    const hours = c.hours.map((h, i) => {
      const sources = {};
      SRC.forEach((s) => { if (s.hours && i >= s.hours) return;
        const tempF = h.tempF == null ? null : +sourceTemp(s.id, caseId, h, i).toFixed(1), wbF = Core.wetBulbF(tempF, h.rh, h.pressureHpa);
        sources[s.id] = { name: s.name, tempF, tdF: null, rh: h.rh, pressureHpa: h.pressureHpa, wbF: wbF == null ? null : +wbF.toFixed(2), elevM: 160,
          windMph: s.id === "ecmwf" ? null : h.windMph, gustMph: s.id === "ecmwf" ? null : h.gustMph }; });
      const ok = SRC.filter((s) => sources[s.id] && sources[s.id].wbF != null), W = ok.reduce((a, s) => a + s.w, 0);
      const mean = (k) => (W ? +(ok.reduce((a, s) => a + s.w * sources[s.id][k], 0) / W).toFixed(2) : null);
      return { t: h.t, sources, blend: { tempF: mean("tempF"), tdF: null, rh: h.rh, pressureHpa: h.pressureHpa, wbF: mean("wbF"), windMph: h.windMph, gustMph: h.gustMph,
        dirDeg: h.dirDeg, dirAgree: Number.isFinite(h.dirDeg) ? true : null, precipIn: h.precipIn, rainIn: h.rainIn, showersIn: h.showersIn, snowIn: h.snowIn, code: h.code } };
    });
    const cut = c.hours[48] ? c.hours[48].t : null;
    return { hours, trace: { recipeId: "stand-in (frozen sample)", segments: [{ from: c.hours[0].t, to: cut, weights: { hrrr: 0.4, gfs: 0.2, ecmwf: 0.4 }, dropped: [], renormalized: false },
      { from: cut, to: null, weights: { gfs: 1 / 3, ecmwf: 2 / 3 }, dropped: ["hrrr"], renormalized: true }], mixChanges: cut ? [cut] : [], lastHour: { hrrr: c.hours[47] && c.hours[47].t },
      cycles: {}, notes: ["Sample weights, not the user's Blend recipe.", "ECMWF wind not supplied; its window uses the blended wind."] } };
  }
  return { NOW, TZ, CASES, region, blendInput };
});
