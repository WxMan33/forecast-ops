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
  return { NOW, TZ, CASES, region };
});
