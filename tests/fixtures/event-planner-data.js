/* SYNTHETIC guidance for the planner features check (tools/event-planner-check.js): invented weather at Bank of America
   Stadium, Charlotte, NC. Not a forecast. Same layout as event-print-brief-data.js, plus dew point (for the heat index).
   The event travels in the link (?e=, with its type, limits and decide-by time); ?wx= picks the weather, always for
   TOMORROW (venue time). Hourly values are for the hour ending at their label.
     game       the print-brief game day: showers 12–3 PM, moderate lightning potential 1–3 PM, gusts to 24 mph
     quiet      dry, mild, light wind all day; lightning potential low
     windy      the game day with sustained 26 mph 2–4 PM and gusts to 38 mph 4–6 PM
     heat       a hot, humid day: 88–97°F with a 72°F dew point (heat index past 100°F in the afternoon)
     heatnodew  the same temperatures with no dew point from any source: the heat index is unknown, never "below"
     cold       a cold, windy day: 18–26°F, 14–18 mph wind (wind chill near 5°F)
     missing    the game day with no guidance at all for 11 AM–1 PM and no lightning guidance for 3–5 PM */
(function () {
  const C = OpsCore, S = BetaStory, H = 3600e3, tz = "America/New_York", q = new URLSearchParams(location.search), wx = q.get("wx") || "game";
  const now = Date.now(), local = (ms) => C.time.toLocal(ms, tz), day0 = local(now).slice(0, 10);
  const t0 = C.time.toUtc(day0 + "T00:00", tz), tomorrow = local(t0 + 30 * H).slice(0, 10);
  const ms = Array.from({ length: 96 }, (_, i) => t0 + i * H), h = {};
  ["temperature_2m", "dew_point_2m", "apparent_temperature", "precipitation_probability", "precipitation", "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m", "snowfall"].forEach((k) => (h[k] = []));
  /* the game day, hour-ending label → [temp °F, feels like, rain chance %, rain in., sustained mph, gust mph] */
  const GAME = { 9: [47, 44, 5, 0, 6, 12], 10: [50, 47, 10, 0, 7, 14], 11: [53, 51, 15, 0, 8, 16], 12: [55, 53, 30, 0.01, 9, 18], 13: [56, 54, 60, 0.08, 11, 21],
    14: [55, 52, 70, 0.17, 12, 24], 15: [54, 51, 50, 0.06, 11, 22], 16: [55, 53, 20, 0, 9, 19], 17: [54, 52, 10, 0, 8, 17] };
  ms.forEach((m) => {
    const d = local(m).slice(0, 10), hr = +local(m).slice(11, 13), tm = d === tomorrow;
    let temp = 46 + 9 * Math.max(0, Math.sin(((hr - 9) / 14) * Math.PI)), feel = temp - 3, pop = 5, qpf = 0, wind = 6, gust = 12;
    if ((wx === "game" || wx === "missing" || wx === "windy") && tm && GAME[hr]) [temp, feel, pop, qpf, wind, gust] = GAME[hr];
    let dew = temp - 8;
    if (wx === "windy" && tm && hr >= 15 && hr <= 16) { wind = 26; gust = 33; }
    if (wx === "windy" && tm && hr >= 17 && hr <= 18) { wind = 22; gust = 38; }
    if ((wx === "heat" || wx === "heatnodew") && tm) { temp = 80 + 17 * Math.max(0, Math.sin(((hr - 6) / 16) * Math.PI)); feel = temp + 4; dew = wx === "heat" ? 72 : null; pop = 5; wind = 6; gust = 12; }
    if (wx === "cold" && tm) { temp = 18 + 8 * Math.max(0, Math.sin(((hr - 8) / 12) * Math.PI)); wind = 14 + (hr % 3) * 2; gust = wind + 9; feel = temp - 14; dew = 8; pop = 5; }
    if (wx === "long" && tm && hr >= 14 && hr <= 16) { pop = 60; qpf = 0.07; }
    if (wx === "long" && tm && hr >= 18 && hr <= 21) { wind = 16; gust = 31; }
    const gone = wx === "missing" && tm && (hr === 12 || hr === 13);
    const v = { temperature_2m: temp, dew_point_2m: dew, apparent_temperature: feel, precipitation_probability: pop, precipitation: qpf, wind_speed_10m: wind, wind_direction_10m: 225, wind_gusts_10m: gust, snowfall: 0 };
    Object.keys(h).forEach((k) => h[k].push(gone ? null : v[k]));
  });
  const ids = ["gfs_seamless", "ecmwf_ifs025", "ncep_nbm_conus", "gfs_hrrr"], models = Object.fromEntries(ids.map((id) => [id, { h, d: {} }]));
  const B = { ms, times: ms.map(local), tz, models, viewedAt: now };
  const NW = { ok: true, office: "GSP", gridX: 118, gridY: 65, hourly: [], periods: [{ s: t0 + 30 * H, e: t0 + 42 * H, name: "Tomorrow", short: wx === "quiet" ? "Sunny" : "Showers and thunderstorms likely", temp: 56, pop: wx === "quiet" ? 5 : 70 },
    { s: t0 + 42 * H, e: t0 + 54 * H, name: "Tomorrow night", short: "Mostly cloudy", temp: 44, pop: 20 }] };
  const runAgo = 1, meta = Object.fromEntries(["gfs_seamless", "ecmwf_ifs025", "gfs_hrrr"].map((id) => [id, { lastRunInit: new Date(now - (runAgo + 4) * H).toISOString(), lastRunAvailable: new Date(now - runAgo * H).toISOString(), updateIntervalH: id === "gfs_hrrr" ? 1 : 6 }]));
  const ctx = S.context({ C, T: ModelTrends, B, ws: Object.fromEntries(ids.map((id) => [id, 1])), rules: null, nws: NW, meta, now });
  /* lightning potential per hour (the Thunder page's tiers): moderate 1–3 PM on the game day */
  ctx.th = { at: (t) => { const d = local(t).slice(0, 10), hr = +local(t).slice(11, 13); if (d !== tomorrow) return "normal";
    if (wx === "missing" && hr >= 15 && hr <= 16) return "nodata";
    if ((wx === "game" || wx === "missing" || wx === "windy") && hr >= 13 && hr <= 14) return "monitor"; if (wx === "long" && hr >= 14 && hr <= 15) return "monitor"; return "normal"; }, perModel: () => null, ids: [] };
  window.PRINT_FIXTURE = { tomorrow, now };
  BetaUI.load = async () => ({ ctx, NW, RB: {}, problems: [], feeds: { used: ["GFS", "ECMWF IFS", "NBM", "HRRR"], missing: [] }, market: { tuned: false }, recipe: "Default blend recipe", verified: "Synthetic weather for a planner check: not a forecast." });
  BetaUI.alerts = async () => (q.get("alerts") === "warn"
    ? [{ event: "Severe Thunderstorm Warning", headline: "Severe Thunderstorm Warning (synthetic sample, not a real alert)", starts: new Date(now - 20 * 60e3).toISOString(), ends: new Date(now + 2 * 3600e3).toISOString(), url: "sample" }] : []);
  BetaUI.mapPanel = (el) => { el.innerHTML = '<p class="bx-note">Forecast radar omitted from this synthetic check.</p>'; };
  document.addEventListener("DOMContentLoaded", () => { const b = document.createElement("p"); b.className = "ev-sample-banner"; b.setAttribute("role", "note");
    b.textContent = "Planner check · synthetic weather, not a forecast"; const host = document.getElementById("briefView"); if (host) host.prepend(b); });
})();
