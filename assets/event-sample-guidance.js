/* Event Manager sample weather: the public samples (?sample=wedding, ?sample=festival, the first-run sample and a sample
   moved to another city) read this generated weather instead of the live model services, so showing a sample sends no
   request to Open-Meteo (whose free API is non-commercial only: https://open-meteo.com/en/terms). It is labelled on the
   page, in print and in the image export as sample weather, not a forecast.
   The same shape as a real briefing input (BetaUI.load): 7 days of hourly values from four model rows that differ a little,
   so every part of the page (spread, charts, decision, print) works. One shower band sits early in the main part of the
   event, so the sample shows how a concern reads. Your own events keep using BetaUI.load.
   BetaUI.sampleLoad(where, ev) → the briefing input; BetaUI.liveLoad is the original loader (a test fixture that replaces
   BetaUI.load is used as is, for samples too). */
(function (root) {
  "use strict";
  const U = root.BetaUI, C = root.OpsCore, S = root.BetaStory, H = 3600e3;
  if (!U || !C || !S) return;
  const IDS = ["gfs_seamless", "ecmwf_ifs025", "ncep_nbm_conus", "gfs_hrrr"], NAMES = ["GFS", "ECMWF IFS", "NBM", "HRRR"];
  const NOTE = "Sample weather to show how a briefing reads: not a forecast.";

  /* the shower: one hour after the main part starts (the main slot, or the event window), for two hours */
  function showerAt(ev) {
    const w = C.event.windows(ev), main = (ev.slots || []).find((s) => s.main), ms = main ? C.time.toUtc(main.start, ev.tz) : (w.find((x) => x.key === "event") || w[0]).startMs;
    return ms + H;
  }
  function build(where, ev, now) {
    const tz = ev.tz || "America/New_York", local = (ms) => C.time.toLocal(ms, tz), t0 = C.time.toUtc(local(now).slice(0, 10) + "T00:00", tz);
    const ms = Array.from({ length: 168 }, (_, i) => t0 + i * H), rain = showerAt(ev);
    const models = {};
    IDS.forEach((id, k) => {
      const h = {}; ["temperature_2m", "apparent_temperature", "precipitation_probability", "precipitation", "wind_speed_10m", "wind_gusts_10m", "snowfall"].forEach((v) => (h[v] = []));
      ms.forEach((m) => {
        const hr = +local(m).slice(11, 13), temp = 52 + 10 * Math.max(0, Math.sin(((hr - 9) / 14) * Math.PI)) + (k - 1.5) * 0.8;
        const d = (m - rain) / H, wet = d >= 0 && d < 2, near = d >= -1 && d < 3;
        h.temperature_2m.push(temp); h.apparent_temperature.push(temp - 2);
        h.precipitation_probability.push(wet ? 55 + k * 5 : near ? 25 : 8); h.precipitation.push(wet ? 0.06 + k * 0.01 : 0);
        h.wind_speed_10m.push(7 + (k % 2)); h.wind_gusts_10m.push(14 + k); h.snowfall.push(0);
      });
      models[id] = { h, d: {} };
    });
    const B = { ms, times: ms.map(local), tz, models, viewedAt: now };
    const NW = { ok: true, sample: true, office: "", hourly: [], periods: [] };
    const ctx = S.context({ C, T: root.ModelTrends, B, ws: Object.fromEntries(IDS.map((id) => [id, 1])), rules: null, nws: NW, now });
    ctx.th = { at: () => "normal", perModel: () => null, ids: [] };
    return { ctx, NW, RB: {}, problems: [], sample: true, feeds: { used: NAMES.slice(), missing: [] }, market: { tuned: false }, recipe: "Sample weather", verified: NOTE };
  }
  U.liveLoad = U.load;
  U.sampleLoad = async (where, ev) => build(where, ev, Date.now());
  U.SAMPLE_NOTE = NOTE;
  if (typeof module !== "undefined" && module.exports) module.exports = { build };
})(typeof window !== "undefined" ? window : globalThis);
