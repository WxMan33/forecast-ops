/* Mountain Operations frozen samples (prototype): a Colorado test area on the Berthoud Pass corridor, built forecast/replay
   first (spec 8046943148). Synthetic hour records in the shape ws2's data layer is to supply; not a forecast, not an archive
   of a real storm, no resort affiliation. Points and elevations are approximate until ws2's layer supplies verified ones.
   Lower and Mid share one model grid point on purpose: the shared-grid check. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.MountainCases = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const H = 3600e3, TZ = "America/Denver";
  const AREA = { id: "berthoud", name: "Berthoud Pass corridor (test area)", state: "CO", tz: TZ,
    bands: [{ id: "base", name: "Lower", elevFt: 9900, modelElevFt: 10180, gridId: "hrrr-a", lat: 39.775, lon: -105.808, verified: false },
      { id: "mid", name: "Mid", elevFt: 10600, modelElevFt: 10180, gridId: "hrrr-a", lat: 39.789, lon: -105.790, verified: false },
      { id: "summit", name: "Summit", elevFt: 11307, modelElevFt: 11050, gridId: "hrrr-b", lat: 39.798, lon: -105.777, verified: false }] };
  const r2 = (x) => Math.round(x * 100) / 100, r1 = (x) => Math.round(x * 10) / 10;
  /* wet bulb from temperature and dew point (a small, documented stand-in for the sample only; live hours carry BlendPath's) */
  const wb = (t, td) => r1(t - (t - td) / 3);
  const PROV = { snowIn: { source: "model-native snowfall (sample)", native: true }, precipIn: { source: "model precipitation, hour-starting (sample)" }, windMph: { source: "model 10 m wind at the grid point (sample)" },
    snowLevelFt: { source: "NWS snow level (sample)" } };
  function build(now, fn, { from = -24, to = 96 } = {}) {
    const lower = [], summit = [];
    for (let k = from; k < to; k++) { const t = now + k * H, x = fn(k, t); lower.push({ t, ...x.lower }); summit.push({ t, ...x.summit }); }
    return { lower, summit };
  }
  const fin = (h) => { const o = { ...h }; if (o.tempF != null && o.tdF != null) o.wbF = wb(o.tempF, o.tdF); return o; };

  /* storm: snow from mid-afternoon to the next morning; rain-snow line near the lower band at first; ridge wind SW then NW */
  function storm(now) {
    return build(now, (k) => {
      const on = k >= 1 && k <= 18, peak = k >= 8 && k <= 11, liq = on ? (peak ? 0.12 : k <= 3 ? 0.04 : k >= 15 ? 0.02 : 0.07) : 0;
      const lt = k < 0 ? 36 - k * 0.1 : k <= 3 ? 34.5 - k * 0.2 : Math.max(24, 34 - (k - 3) * 1.1), st = k <= 3 ? 25 : Math.max(13, 25 - (k - 3) * 1.2);
      const front = k >= 10 && k <= 22, dir = k < 10 ? 225 : 315;
      const lSnow = on && lt <= 33 ? r2(liq * (lt < 28 ? 13 : 10)) : 0, sSnow = on ? r2(liq * (st < 20 ? 16 : 14)) : 0;
      const level = on ? Math.max(8500, 10300 - Math.max(0, k - 3) * 360) : null;
      return { lower: fin({ tempF: r1(lt), tdF: r1(lt - (on ? 1 : 6)), windMph: front ? 12 : 8, gustMph: front ? 25 : 18, dirDeg: dir, precipIn: r2(liq * 0.85), snowIn: lSnow, snowLevelFt: level }),
        summit: fin({ tempF: r1(st), tdF: r1(st - (on ? 1 : 5)), windMph: front ? 32 : 24, gustMph: front ? 58 : k >= 1 ? 46 : 38, dirDeg: dir, precipIn: r2(liq), snowIn: sSnow, snowLevelFt: level }) };
    });
  }
  /* quiet: dry, sunny days that thaw the lower slopes and refreeze at night; light wind */
  function quiet(now) {
    return build(now, (k, t) => {
      const hr = new Date(t).getUTCHours(), day = Math.cos(((hr - 21 + 24) % 24) / 24 * 2 * Math.PI); // warmest at 21Z (2 PM MST)
      return { lower: fin({ tempF: r1(31 + 10 * day), tdF: r1(14 + 2 * day), windMph: 6, gustMph: 14, dirDeg: 270, precipIn: 0, snowIn: 0 }),
        summit: fin({ tempF: r1(22 + 5 * day), tdF: r1(6 + day), windMph: 15, gustMph: 28, dirDeg: 290, precipIn: 0, snowIn: 0 }) };
    });
  }
  /* the spring time change inside the report period: light snow overnight, 23 h report day */
  function dst(now) {
    return build(now, (k) => {
      const on = k >= 8 && k <= 15, liq = on ? 0.025 : 0;
      return { lower: fin({ tempF: on ? 27 : 33 - Math.min(k, 8) * 0.5, tdF: on ? 26 : 22, windMph: 7, gustMph: 15, dirDeg: 250, precipIn: liq, snowIn: on ? r2(liq * 12) : 0 }),
        summit: fin({ tempF: on ? 19 : 24, tdF: on ? 18 : 14, windMph: 18, gustMph: 32, dirDeg: 260, precipIn: liq, snowIn: on ? r2(liq * 15) : 0 }) };
    });
  }
  /* missing sensor: the storm with model gaps (summit wind for 6 h, two lower hours absent), no summit anemometer reading and
     a stale SNOTEL report */
  function missing(now) {
    const s = storm(now);
    s.summit = s.summit.map((h, i) => { const k = i - 24; return k >= 4 && k <= 9 ? { ...h, windMph: null, gustMph: null } : h; });
    s.lower = s.lower.filter((h, i) => { const k = i - 24; return k !== 6 && k !== 7; });
    return s;
  }
  function stations(now, { stale = false, anemoMissing = false, depth = 48, swe = 12.1 } = {}) {
    const last = stale ? now - 30 * H : now - H, sn = [], an = [];
    for (let k = 48; k >= 0; k--) { const t = last - k * H; sn.push({ t, field: "depthIn", value: depth - (k > 24 ? 1 : 0) }, { t, field: "sweIn", value: r1(swe - (k > 24 ? 0.2 : 0)) }); }
    if (!anemoMissing) for (let k = 6; k >= 1; k--) an.push({ t: now - k * H, field: "gustMph", value: 36 + k });
    return [{ id: "snotel-335", name: "Berthoud Summit SNOTEL (NRCS 335)", kind: "snotel", band: "summit", elevFt: 11300, obs: sn, note: "sample values; snowpack context and trend only" },
      { id: "anemo-ridge", name: "Example ridge anemometer", kind: "anemometer", band: "summit", elevFt: 11307, obs: an, note: "sample; a resort sensor needs the resort's consent" }];
  }
  const bulletin = (now) => ({ label: "regional backcountry forecast", center: "Colorado Avalanche Information Center (CAIC)", area: "Front Range", url: "https://avalanche.state.co.us/",
    issued: now - 6 * H, expires: now + 18 * H, sample: true });

  const CASES = {
    storm: { title: "Storm sample", now: Date.UTC(2026, 11, 26, 21), make: storm, st: {}, obs: [{ id: "s1", band: "summit", kind: "stake", t: Date.UTC(2026, 11, 26, 12), newIn: 2, depthIn: 46, sweIn: null, by: "Sample crew" }] },
    quiet: { title: "Quiet, warm days", now: Date.UTC(2027, 0, 15, 21), make: quiet, st: {}, obs: [] },
    dst: { title: "Time change overnight", now: Date.UTC(2027, 2, 13, 20), make: dst, st: {}, obs: [] },
    missing: { title: "Missing sensor and model gaps", now: Date.UTC(2026, 11, 26, 21), make: missing, st: { stale: true, anemoMissing: true }, obs: [] },
  };
  /* the area with this case's hours, stations, sample entries and bulletin */
  function load(id) {
    const c = CASES[id]; if (!c) return null;
    const hs = c.make(c.now);
    const bands = AREA.bands.map((b) => ({ ...b, hours: b.id === "summit" ? hs.summit : hs.lower, prov: PROV }));
    return { area: { ...AREA, bands }, now: c.now, stations: stations(c.now, c.st), obs: c.obs, bulletin: bulletin(c.now), title: c.title, issued: c.now - 2 * H };
  }
  return { TZ, AREA, CASES, load };
});
