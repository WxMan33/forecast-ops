/* Snowmaking resort screens on NOAA's own point files (the shared point layer, feeds/points/; free and cleared for
   commercial use), in place of the Open-Meteo Model Blend path. Preview for heads-up#84 (ws0, the "full option"):
   - Hours 0-48: HRRR at the resort's point, from the Region map's file (hrrr-snowmaking-region.json carries both demo
     resorts). Wet bulb from HRRR's temperature, dew point and its own surface pressure; precipitation type from HRRR's
     own categorical flags.
   - After HRRR, to 168 h: NBM at the resort's point (nbm-sites.json, once the resort is on the collector's site list;
     every 3 h past 48 h, filled hour by hour as nbmHours says). NBM has no
     pressure, so its wet bulb uses the ICAO standard-atmosphere pressure at the resort's elevation when the site gives one
     (site.elevM); otherwise at the height HRRR's median surface pressure over its run corresponds to, which is HRRR's
     pressure carried forward, this week's weather included. Labelled in Details. NBM has no
     precipitation type: precipitation without snowfall is "type unresolved", as on the Blend path.
   - Past the last NOAA hour: no forecast. Those nights read "Beyond NOAA guidance".
   No live collector is changed; nothing here fetches anything but the two same-origin files. */
(function () {
  "use strict";
  const H = 3600e3, KN_MPH = 1.150779, MM_IN = 1 / 25.4, CM_IN = 1 / 2.54, M_FT = 3.28084;
  const Core = (typeof window !== "undefined" && window.SnowmakingCore) || (typeof require === "function" ? require("./snowmaking-core.js") : null);
  /* where a feed is read: OpsData.pointsUrl (the main Pages site from a preview host, which carries no feeds/; a local
     server's own copy), else the relative path */
  const feedUrl = (D, path) => (D && typeof D.pointsUrl === "function" ? D.pointsUrl(null, undefined, false, { file: path.replace(/^feeds\/points\//, "") }) : path);
  const HRRR_FILE = "feeds/points/hrrr-snowmaking-region.json", NBM_FILE = "feeds/points/nbm-sites.json";
  const FRESH_H = 12;       // a cycle older than this is not used (the Region map's rule)
  /* parity S2: GFS and ECMWF IFS, for comparison only (the models table and the run board's "models differ"), never in the
     screen's hours. Their age limits are the site's own (assets/point-sources.js; tests/snowmaking-noaa.test.js checks
     they match): both run less often than HRRR and NBM and publish later */
  const MAX_AGE_H = { hrrr: FRESH_H, nbm: FRESH_H, gfs: 30, ifs: 24 };
  const COMPARE = [{ id: "gfs", file: "feeds/points/gfs-sites.json", name: "GFS" }, { id: "ifs", file: "feeds/points/ifs-sites.json", name: "ECMWF IFS" }];
  const DRY_MM = 0.1;       // a 3 h or 6 h NBM window at or under this is dry (0.004 in, the page's own "no precipitation")
  const BAND_HPA = 30;      // how far the standard-atmosphere pressure could be off (the Blend path's band)
  const NEAR_DEG = 0.01;    // a file entry within this of the resort's point is that point
  const COMMERCIAL_OK = new Set(["public-domain", "CC-BY-4.0"]);
  /* ICAO standard atmosphere (the Blend path's formula) and its inverse */
  const pStd = (z) => (Number.isFinite(z) ? 1013.25 * Math.pow(1 - 2.25577e-5 * z, 5.25588) : null);
  const zStd = (p) => (Number.isFinite(p) && p > 0 ? (1 - Math.pow(p / 1013.25, 1 / 5.25588)) / 2.25577e-5 : null);
  const cToF = (c) => (Number.isFinite(c) ? c * 9 / 5 + 32 : null);
  const rhOf = (tC, tdC) => (Number.isFinite(tC) && Number.isFinite(tdC) ? Math.min(100, 100 * Math.exp((17.625 * tdC) / (243.04 + tdC) - (17.625 * tC) / (243.04 + tC))) : null);
  const median = (xs) => { const v = xs.filter(Number.isFinite).sort((a, b) => a - b); return v.length ? (v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2) : null; };
  const PTYPES = new Set(["rain", "snow", "sleet", "freezing_rain", "mix"]);
  /* the collector's names behind what this page reads, per model (a gap in any other field doesn't matter here) */
  const USED = { hrrr: ["temperature_2m", "dew_point_2m", "surface_pressure", "wind_speed_10m", "wind_gusts_10m", "precipitation", "rain_flag", "snow_flag", "freezing_rain_flag", "ice_pellets_flag"],
    nbm: ["temperature_2m", "dew_point_2m", "wind_speed_10m", "wind_gusts_10m"], gfs: ["temperature_2m", "dew_point_2m", "wind_speed_10m", "wind_gusts_10m"],
    ifs: ["temperature_2m", "dew_point_2m", "wind_speed_10m", "wind_gusts_10m"] }; // NBM precipitation and snowfall gaps past 48 h are by design (3 h and 6 h windows), handled per hour
  const UNITS = { temperature_2m: "°C", dew_point_2m: "°C", surface_pressure: "hPa", wind_speed_10m: "kn", wind_gusts_10m: "kn", precipitation: "mm", snowfall: "cm" };

  /* the file's entry for the point, or why the file can't be used (never assumed: a wrong model, unit, licence, an old or
     partly failed run all refuse it) */
  function entry(file, model, site, now, { commercial = false } = {}) {
    if (!file || file.schema !== 2 || !Array.isArray(file.times) || !Array.isArray(file.points)) return { why: "not a point-layer file" };
    if (file.model !== model) return { why: `the file is ${file.model ? String(file.model).toUpperCase() : "an unnamed model"}, not ${model.toUpperCase()}` };
    if (commercial && !COMMERCIAL_OK.has(file.license)) return { why: file.license ? `its licence (${file.license}) isn't cleared for commercial use` : "it states no licence" };
    const age = (now - Date.parse(file.cycle)) / H;
    if (!(age >= 0 && age <= MAX_AGE_H[model])) return { why: `${model.toUpperCase()} run ${Number.isFinite(age) ? Math.round(age) + " h old" : "time unknown"}` };
    const errs = file.stats && Number.isFinite(file.stats.errorCount) ? file.stats.errorCount : 0;
    const gaps = Object.keys(file.unavailableHours || {}).filter((k) => USED[model].includes(k.split("@")[0])).length;
    if (errs || gaps) return { why: `part of the ${model.toUpperCase()} run failed to download (${errs ? errs + " file errors" : gaps + (gaps === 1 ? " field" : " fields") + " with missing hours"})` };
    const bad = Object.keys(UNITS).filter((k) => (file.units || {})[k] && file.units[k] !== UNITS[k]);
    if (bad.length) return { why: `unexpected units for ${bad.join(", ")}` };
    const pt = file.points.find((x) => Math.abs(x.lat - site.lat) < NEAR_DEG && Math.abs(x.lon - site.lon) < NEAR_DEG);
    if (!pt) return { why: `this resort isn't in the ${model.toUpperCase()} file yet`, missingPoint: true };
    const hr = pt.members && pt.members.deterministic && pt.members.deterministic.hourly;
    if (!hr || !Array.isArray(hr.temperature_2m)) return { why: `the ${model.toUpperCase()} entry has no hourly values` };
    const wg = Core.windGaps(pt.members.deterministic);
    if (wg) return { why: `part of the ${model.toUpperCase()} run failed to download (wind missing at ${wg} ${wg === 1 ? "hour" : "hours"})` };
    return { file, pt, hr, iv: (pt.members.deterministic.intervals || {}) };
  }

  /* parity S1 (ws0's option B, heads-up#84): the wind direction from the one model at each hour (HRRR's earth-relative
     wind_direction_10m, NBM's own). One model is never "agreed" (dirAgree false, dirOneModel true), so a zone's drift rule
     stays a check; a calm hour (speed 0) clears it, as on the Blend path. A direction between NBM's 3-hour steps is not
     interpolated (unknown) */
  /* Blend's own agreement rule (BlendPath.DIR_AGREE: spread <= 45 deg and agreement >= 0.8), unchanged */
  const DIR_AGREE = ((typeof window !== "undefined" && window.BlendPath) || require("./blend-path.js")).DIR_AGREE;
  const DIR_MODELS = ["hrrr", "nbm", "gfs", "ifs"], DIR_NAMES = { hrrr: "HRRR", nbm: "NBM", gfs: "GFS", ifs: "ECMWF IFS" };
  /* parity option C (heads-up#84, coordinator's decision): a screen hour's wind direction is the equal-weight vector mean of
     the directions that exist at that exact hour, from the screen's own model (HRRR, then NBM) and GFS and IFS, as Blend
     does with its recipe's weights. A model counts only with its own value at that hour (never a drawn-between hour) and
     wind above calm. Agreement as Blend: dirAgree when the widest gap from the mean is within DIR_AGREE.spreadDeg and the
     mean vector's length is at least DIR_AGREE.minAgreement. One direction alone is still one model (dirOneModel, never
     agreement); calm comes from the screen's own model only. dirModels keeps each model's own direction for Details. */
  function agreeDirs(blend, sources) {
    const at = Object.fromEntries(DIR_MODELS.filter((id) => sources[id]).map((id) => [id, new Map(sources[id].hours.map((h) => [h.t, h]))]));
    return blend.map((h) => {
      if (h.dirCalm === true) return h;
      const got = [], screen = h.src;
      for (const id of DIR_MODELS) {
        if (id !== screen && (id === "hrrr" || id === "nbm")) continue; // the screen's own model, then the two compared ones
        const x = id === screen ? h : at[id] && at[id].get(h.t);
        if (x && !x.interp && Number.isFinite(x.dirDeg)) got.push({ id, deg: x.dirDeg });
      }
      /* one direction, whichever model it is from (on an NBM between-step hour it can be GFS's): that model's, one model,
         never agreement, so the zone and Details both say "one model only" */
      if (got.length === 1) return { ...h, dirDeg: got[0].deg, dirOwnDeg: Number.isFinite(h.dirDeg) ? h.dirDeg : null, dirModels: { [got[0].id]: got[0].deg }, dirAgree: false, dirOneModel: true };
      if (!got.length) return h;
      let u = 0, v = 0; got.forEach((g) => { const r = g.deg * Math.PI / 180; u += Math.sin(r); v += Math.cos(r); });
      const mean = ((Math.atan2(u, v) * 180 / Math.PI) + 360) % 360, agreement = Math.hypot(u, v) / got.length;
      const gap = (d) => Math.abs(((d - mean) % 360 + 540) % 360 - 180), spread = Math.max(...got.map((g) => gap(g.deg)));
      return { ...h, dirDeg: Math.round(mean) % 360, dirOwnDeg: Number.isFinite(h.dirDeg) ? h.dirDeg : null, dirModels: Object.fromEntries(got.map((g) => [g.id, g.deg])),
        dirAgreement: +agreement.toFixed(3), dirSpreadDeg: Math.round(spread), dirAgree: spread <= DIR_AGREE.spreadDeg && agreement >= DIR_AGREE.minAgreement, dirOneModel: false };
    });
  }
  const dirFields = (speedKn, deg) => ({ dirDeg: Number.isFinite(speedKn) && speedKn > 0 && Number.isFinite(deg) ? deg : null, dirCalm: speedKn === 0,
    dirVariable: false, dirAgree: false, dirOneModel: true });
  /* hour-ending records (precipitation is the total for the hour ENDING at t; temperature, wind and HRRR's type flags are
     instantaneous at t), shifted to the page's hour-starting convention with SnowmakingCore.hourStarting */
  function hrrrHours(e, C) {
    const { file, hr } = e, v = (k, i) => (Array.isArray(hr[k]) && Number.isFinite(hr[k][i]) ? hr[k][i] : null);
    const raw = file.times.map((t, i) => {
      const tC = v("temperature_2m", i), tdC = v("dew_point_2m", i), rh = rhOf(tC, tdC), p = v("surface_pressure", i), tF = cToF(tC);
      const wbF = rh == null || p == null ? null : C.wetBulbF(tF, rh, p);
      const pr = v("precipitation", i), pt = Array.isArray(hr.ptype) && PTYPES.has(hr.ptype[i]) ? hr.ptype[i] : null;
      return { t: Date.parse(t), src: "hrrr", tempF: tF, tdF: cToF(tdC), rh, pressureHpa: p, pressureSource: "model", wbF, wbPressureBandF: null,
        windMph: v("wind_speed_10m", i) == null ? null : v("wind_speed_10m", i) * KN_MPH, gustMph: v("wind_gusts_10m", i) == null ? null : v("wind_gusts_10m", i) * KN_MPH,
        precipIn: pr == null ? null : pr * MM_IN, ptype: pt, ...dirFields(v("wind_speed_10m", i), v("wind_direction_10m", i)), borrowed: [] };
    });
    return C.hourStarting(raw).filter((h) => h.precipIn != null || h.ptype != null); // the last hour has no next hour: no amount, not used
  }
  /* NBM steps are hourly to 48 h, then every 3 h to 168 h. Each value at a time is instantaneous (temperature, dew point,
     wind) or the total over the step ending there (precipitation, snowfall). The page needs hours, so:
     - between steps, temperature, dew point and wind are drawn straight from one step to the next (interp: true);
     - precipitation stays at the step's resolution and is never split: an hour in a dry step (or a dry 6 h window when the
       step has no total) is dry; an hour in a wet or unknown one has an unknown amount and type (ptype null, "type
       unresolved", never dry). A one-hour step keeps its amount, with snowfall, and no type, as on the Blend path. */
  function nbmHours(e, C, pHpa) { return stepHours(e, C, pHpa, "nbm"); }
  /* NBM, GFS and IFS share one layout: hourly values, then 3 h or 6 h steps with the longer precipitation windows under
     intervals. Pressure: the standard atmosphere at the forecast point (none of the three carries surface pressure) */
  function stepHours(e, C, pHpa, src) {
    const { file, hr, iv } = e, v = (k, i) => (Array.isArray(hr[k]) && Number.isFinite(hr[k][i]) ? hr[k][i] : null);
    const ts = file.times.map((t) => Date.parse(t)), out = [];
    const wins = (iv.precipitation || []).map((w) => ({ s: Date.parse(w.s), e: Date.parse(w.e), v: w.v })).filter((w) => Number.isFinite(w.s) && Number.isFinite(w.e) && Number.isFinite(w.v));
    const lerp = (k, i, f) => { const a = v(k, i), b = v(k, i + 1); return a == null || b == null ? null : a + (b - a) * f; };
    for (let i = 0; i < ts.length - 1; i++) {
      const stepH = Math.round((ts[i + 1] - ts[i]) / H), pr = v("precipitation", i + 1), sn = v("snowfall", i + 1); // totals for the step ending at ts[i + 1]
      for (let k = 0; k < stepH; k++) {
        const t = ts[i] + k * H, f = k / stepH, tC = lerp("temperature_2m", i, f), tdC = lerp("dew_point_2m", i, f), rh = rhOf(tC, tdC), tF = cToF(tC);
        const wbF = rh == null || pHpa == null ? null : C.wetBulbF(tF, rh, pHpa);
        const band = wbF == null ? null : Math.max(Math.abs(C.wetBulbF(tF, rh, pHpa + BAND_HPA) - wbF), Math.abs(C.wetBulbF(tF, rh, pHpa - BAND_HPA) - wbF));
        const ws = lerp("wind_speed_10m", i, f), wg = lerp("wind_gusts_10m", i, f);
        const h = { t, src, tempF: tF, tdF: cToF(tdC), rh, pressureHpa: pHpa, pressureSource: "standard", wbF, wbPressureBandF: band == null ? null : +band.toFixed(3),
          windMph: ws == null ? null : ws * KN_MPH, gustMph: wg == null ? null : wg * KN_MPH, interp: k > 0, stepH,
          ...dirFields(ws, k === 0 ? v("wind_direction_10m", i) : null), borrowed: [] };
        if (stepH === 1 && pr != null) Object.assign(h, { precipIn: pr * MM_IN, snowIn: sn == null ? null : sn * CM_IN });
        else {
          const tot = pr != null ? pr : (wins.find((w) => w.s <= t && w.e >= t + H) || {}).v;
          if (Number.isFinite(tot) && tot <= DRY_MM) Object.assign(h, { precipIn: 0, snowIn: 0, fromWindow: stepH > 1 || pr == null });
          else Object.assign(h, { precipIn: null, ptype: null, fromWindow: true });
        }
        out.push(h);
      }
    }
    return out;
  }

  /* the page's data from the two files (either may be missing or refused; HRRR is required, since NBM's pressure comes
     from it). Blend hour = HRRR where it has an hour, else NBM. */
  function build({ hrrr, nbm, gfs = null, ifs = null, site, now, C, commercial = false }) {
    const he = entry(hrrr, "hrrr", site, now, { commercial });
    if (!he.hr) throw new Error(`NOAA HRRR at this resort unavailable (${he.why})`);
    const hH = hrrrHours(he, C);
    const own = Number.isFinite(site.elevM), elevM = own ? site.elevM : zStd(median(hH.map((h) => h.pressureHpa))), pN = pStd(elevM);
    const ne = nbm ? entry(nbm, "nbm", site, now, { commercial }) : { why: "the NBM file didn't load" };
    const nH = ne.hr ? nbmHours(ne, C, pN) : [];
    const hEnd = hH.length ? hH[hH.length - 1].t + H : null, nEnd = nH.length ? nH[nH.length - 1].t + H : null;
    const byT = new Map(hH.map((h) => [h.t, h])), ts = [...new Set([...hH, ...nH].map((h) => h.t))].sort((a, b) => a - b);
    const blend = ts.map((t) => byT.get(t) || nH.find((h) => h.t === t)).filter(Boolean);
    const sources = { hrrr: { name: "HRRR", hours: hH } };
    if (nH.length) sources.nbm = { name: "NBM", hours: nH };
    const compare = {};
    COMPARE.forEach((c) => { const f = c.id === "gfs" ? gfs : ifs, ce = f && !f.error ? entry(f, c.id, site, now, { commercial }) : { why: `the ${c.name} file didn't load${f && f.reason ? ` (${f.reason})` : ""}` };
      const hs = ce.hr ? stepHours(ce, C, pN, c.id) : [];
      compare[c.id] = { name: c.name, cycle: ce.hr ? f.cycle : null, why: ce.hr ? null : ce.why, missingPoint: !!ce.missingPoint, license: ce.hr ? f.license : null, end: hs.length ? hs[hs.length - 1].t + H : null };
      if (hs.length) sources[c.id] = { name: c.name, hours: hs, compareOnly: true }; });
    return { blend: agreeDirs(blend, sources), sources, trace: null, elevM, elevSource: own ? "site" : "hrrr", elevFt: elevM == null ? null : Math.round(elevM * M_FT / 10) * 10, pressureHpa: pN,
      hrrrCycle: hrrr.cycle, nbmCycle: ne.hr ? nbm.cycle : null, nbmWhy: ne.hr ? null : ne.why, nbmMissingPoint: !!ne.missingPoint,
      compare, ecmwf: !!sources.ifs, hrrrEnd: hEnd, nbmEnd: nEnd, end: Math.max(hEnd || 0, nEnd || 0) || null };
  }

  /* nights past the last NOAA hour, as run-board entries (C.nights lists only nights that have hours) */
  function beyondNights(ns, { now, end, tz, count = 7, localParts }) {
    const out = ns.slice(0, count), have = new Set(out.map((n) => n.date));
    const lp = localParts(now, tz), first = lp.hour < 9 ? localParts(now - 12 * H, tz).ymd : lp.ymd;
    for (let d = 0; out.length < count && d < 14; d++) {
      const ymd = localParts(Date.parse(first + "T17:00:00Z") + d * 24 * H, "UTC").ymd;
      if (have.has(ymd)) continue;
      out.push({ date: ymd, n: 0, hours: 0, longest: 0, minWbF: null, rain: false, wind: false, status: "beyond", outlook: true });
    }
    out.sort((a, b) => (a.date < b.date ? -1 : 1)).forEach((n, i) => { n.n = i + 1; n.outlook = i >= 3; });
    /* a night the guidance stops part-way through: under half its 15 hours left is no forecast; otherwise it is marked */
    const nightEnd = (ymd) => { let t = Date.parse(ymd + "T12:00:00Z") + 12 * H; while (localParts(t, tz).hour !== 9 && t < Date.parse(ymd + "T12:00:00Z") + 36 * H) t += H; return t; };
    out.forEach((n) => { if (n.status === "beyond" || end == null || end >= nightEnd(n.date)) return;
      if (n.hours < 8) Object.assign(n, { status: "beyond", longest: 0, minWbF: null, rain: false, wind: false, cut: true }); else n.partial = true; });
    return out;
  }

  async function load({ site, D, C, now = Date.now() }) {
    const commercial = D.commercial === true;
    const [hrrr, nbm, gfs, ifs] = await Promise.all([HRRR_FILE, NBM_FILE, ...COMPARE.map((c) => c.file)].map((f) => D.getJSON(feedUrl(D, f), 15).catch(() => null)));
    const b = build({ hrrr, nbm, gfs, ifs, site, now, C, commercial });
    const hr = Math.floor(now / H) * H, cut = (hs) => hs.filter((x) => x.t >= hr - 24 * H);
    b.blend = cut(b.blend); Object.values(b.sources).forEach((s) => { s.hours = cut(s.hours); });
    return { now: hr, hours: b.blend, fb: b, models: Object.fromEntries(Object.entries(b.sources).map(([id, s]) => [id, s.hours])), meta: {}, srcNames: { hrrr: "HRRR", nbm: "NBM", gfs: "GFS", ifs: "ECMWF IFS" },
      retrievedAt: (hrrr && hrrr.__retrievedAt) || new Date(now).toISOString(), live: true, noaa: true, noaaInfo: b };
  }

  const api = { HRRR_FILE, NBM_FILE, COMPARE, MAX_AGE_H, DIR_AGREE, DIR_MODELS, DIR_NAMES, agreeDirs, feedUrl, FRESH_H, stepHours, DRY_MM, BAND_HPA, pStd, zStd, entry, hrrrHours, nbmHours, build, beyondNights, load };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.SnowmakingNoaa = api;
})();
