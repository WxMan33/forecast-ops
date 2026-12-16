/* SYNTHETIC guidance for the TV export and hourly-header check (tools/event-tv-check.js): invented weather at TQL
   Stadium, Cincinnati, OH. Not a forecast. Same layout as event-planner-data.js. The event travels in the link (?e=);
   the weather is always for TOMORROW (venue time). Hourly values are for the hour ending at their label.
   It mirrors the owner's screenshot of Wed, Dec 16, 1–8 PM EST: 35°F, feels like 27–29°F, a light evening rain
   chance, and sunset inside the hours shown (about 5:17 PM in Cincinnati in mid-December).
     ?neg=1  one source (ECMWF IFS) carries -0.001 in for the 8 PM hour, the kind of small negative hourly
             accumulation Open-Meteo sometimes serves (an upstream multi-hour total spread over hours). The blend of
             that hour is then a little below zero; the page must show it as 0, never "-0.00".
     ?case=tasting  the owner's printed "Wedding Food Tasting" (Wed, Dec 16, setup 1:30 PM, event 5:30–6:30 PM, teardown
             to 8:30 PM): cold before setup and getting colder after sunset (34°F / feels 29°F at 2 PM, 31° / 27° during the
             event, 29° / 25° by teardown), rain chance under 5% (0% for two evening hours), light wind
     ?fail=1  no guidance at all: the service fails and asks for a wait over two minutes */
(function () {
  const C = OpsCore, S = BetaStory, H = 3600e3, tz = "America/New_York", q = new URLSearchParams(location.search), neg = q.get("neg") === "1", tasting = q.get("case") === "tasting";
  const now = Date.now(), local = (ms) => C.time.toLocal(ms, tz), day0 = local(now).slice(0, 10);
  const t0 = C.time.toUtc(day0 + "T00:00", tz), tomorrow = local(t0 + 30 * H).slice(0, 10);
  const ms = Array.from({ length: 96 }, (_, i) => t0 + i * H);
  const KEYS = ["temperature_2m", "dew_point_2m", "apparent_temperature", "precipitation_probability", "precipitation", "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m", "snowfall"];
  const series = (ecmwf) => {
    const h = Object.fromEntries(KEYS.map((k) => [k, []]));
    ms.forEach((m) => {
      const d = local(m).slice(0, 10), hr = +local(m).slice(11, 13), tm = d === tomorrow;
      /* a cold December day: 31°F at dawn, 35°F through the afternoon and evening; feels like 27–29°F in a 9–12 mph wind */
      let temp = tm ? (hr < 10 ? 31 + hr * 0.3 : 35) : 33, feel = tm ? 27 + (hr % 3) : 26, pop = 10, qpf = 0, wind = 9 + (hr % 4), gust = wind + 7;
      if (tm && hr >= 18 && hr <= 22) { pop = 20 + (hr - 18) * 5; qpf = hr === 19 ? 0.01 : 0; }
      if (neg && ecmwf && tm && hr === 20) qpf = -0.001;
      /* the tasting: hour-ending values, cooling through the afternoon and faster after sunset */
      if (tasting && tm) { const T = { 13: [35, 30], 14: [34, 29], 15: [34, 29], 16: [33, 28], 17: [32, 28], 18: [31, 27], 19: [31, 27], 20: [30, 26], 21: [29, 25], 22: [28, 24] }[hr] || [hr < 13 ? 33 : 28, hr < 13 ? 28 : 24];
        [temp, feel] = T; pop = hr === 19 || hr === 20 ? 0 : 2; qpf = 0; wind = 6 + (hr % 2); gust = wind + 5; }
      const v = { temperature_2m: temp, dew_point_2m: 24, apparent_temperature: feel, precipitation_probability: pop, precipitation: qpf, wind_speed_10m: wind, wind_direction_10m: 300, wind_gusts_10m: gust, snowfall: 0 };
      KEYS.forEach((k) => h[k].push(v[k]));
    });
    return h;
  };
  const ids = ["gfs_seamless", "ecmwf_ifs025", "ncep_nbm_conus", "gfs_hrrr"], base = series(false);
  const models = Object.fromEntries(ids.map((id) => [id, { h: id === "ecmwf_ifs025" ? series(true) : base, d: {} }]));
  const B = { ms, times: ms.map(local), tz, models, viewedAt: now };
  const NW = { ok: true, office: "ILN", gridX: 37, gridY: 38, hourly: [], periods: [{ s: t0 + 30 * H, e: t0 + 42 * H, name: "Tomorrow", short: "Mostly cloudy", temp: 36, pop: 10 },
    { s: t0 + 42 * H, e: t0 + 54 * H, name: "Tomorrow night", short: "Slight chance of rain", temp: 31, pop: 20 }] };
  const meta = Object.fromEntries(["gfs_seamless", "ecmwf_ifs025", "gfs_hrrr"].map((id) => [id, { lastRunInit: new Date(now - 5 * H).toISOString(), lastRunAvailable: new Date(now - H).toISOString(), updateIntervalH: id === "gfs_hrrr" ? 1 : 6 }]));
  const ctx = S.context({ C, T: ModelTrends, B, ws: Object.fromEntries(ids.map((id) => [id, 1])), rules: null, nws: NW, meta, now });
  ctx.th = { at: () => "normal", perModel: () => null, ids: [] };
  window.TV_FIXTURE = { tomorrow, now };
  BetaUI.load = async () => ({ ctx, NW, RB: {}, problems: [], feeds: { used: ["GFS", "ECMWF IFS", "NBM", "HRRR"], missing: [] }, market: { tuned: false }, recipe: "Default blend recipe", verified: "Synthetic weather for a TV export check: not a forecast." });
  /* ?fail=1: the guidance service fails and asks for a wait over two minutes, so the page stops at "could not be loaded" */
  if (q.get("fail") === "1") BetaUI.load = async () => ({ empty: true, retryAfter: 300, parts: [] });
  BetaUI.alerts = async () => [];
  BetaUI.mapPanel = (el) => { el.innerHTML = '<p class="bx-note">Forecast radar omitted from this synthetic check.</p>'; };
  document.addEventListener("DOMContentLoaded", () => { const b = document.createElement("p"); b.className = "ev-sample-banner"; b.setAttribute("role", "note");
    b.textContent = "TV export check · synthetic weather, not a forecast"; const host = document.getElementById("briefView"); if (host) host.prepend(b); });
})();
