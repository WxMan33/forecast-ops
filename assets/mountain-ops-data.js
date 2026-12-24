/* Mountain Operations preview: data layer (Berthoud Pass corridor test area). Pure functions, no fetching and no DOM.
   Inputs are a case object (tests/fixtures/mountain/*.json, built by tools/mountain/build_fixtures.py):
     points (base/mid/summit with public elevations), hrrr (point series from NOAA's HRRR archive),
     nws (gridpoint forecast per point, or {unavailable}), obs (SNOTEL via IEM, AWOS via IEM).
   Everything here is a weather input. Nothing declares a lift open, a slope safe or a closure; no thresholds are built in.
   Operator settings (report cutoff, rate bands) are inputs. No production weights change: this module does not blend. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.MountainOpsData = factory();
})(typeof self !== "undefined" ? self : globalThis, function () {
  "use strict";
  const H = 3600e3, MPS_MPH = 2.23694, KT_MPH = 1.15078, M_FT = 3.28084, MM_IN = 1 / 25.4, M_IN = 39.3701;
  const RATIO_MIN_LIQ_IN = 0.10;
  const STALE = { nwsH: 12, obsH: 3, trendEdgeH: 1 };
  const round = (v, d = 1) => (v == null || !isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
  const kToF = (k) => (k == null ? null : (k - 273.15) * 9 / 5 + 32);
  const speed = (u, v) => (u == null || v == null ? null : Math.hypot(u, v));
  /* meteorological direction the wind blows FROM, degrees */
  const dirFrom = (u, v) => (u == null || v == null || (u === 0 && v === 0) ? null : (Math.atan2(-u, -v) * 180 / Math.PI + 360) % 360);

  /* Labels the page must use: the wording is part of the data contract so the screen cannot drift into stronger claims. */
  const LABELS = {
    snowLevel: "NWS snow level (forecast height where snow turns to rain), ft above sea level",
    freezingLevel: "HRRR freezing level (0 °C height), ft above sea level. Not the snow level",
    zoneWind: "Forecast wind at 10 m above the model ground for this point's grid cell",
    ridgeWind700: "HRRR wind at the 700 hPa pressure level (about 10,000 ft), a fixed level. Not a ridge or lift-tower reading",
    transportWind: "NWS transport wind (mean wind through the mixed layer). Technical detail only",
    ridgeObs: "Observed at Berthoud Pass AWOS on Colorado Mines Peak (12,441 ft). A public airport-style station, not a lift anemometer",
    /* ASNOW: "Total Snowfall [m]" in NOAA's HRRR GRIB2 inventory, accumulated from the RUC land-surface model's snow, whose
       fresh-snow density varies with temperature (Smirnova et al. 2016, Mon. Wea. Rev. 144, 1851-1865), not a fixed ratio */
    snowModel: "HRRR model snowfall (ASNOW, the model's own variable-density snow)",
    snowNws: "NWS forecast snowfall (official grid)",
    liquid: "Liquid equivalent (forecast precipitation, rain and melted snow)",
    impliedRatio: "Implied snow-to-liquid ratio = model snow ÷ model liquid. Derived from the forecast, not an observed density",
    snotelTrend: "Berthoud Summit SNOTEL snow depth and SWE change. A station trend, not a measured new-snow or storm total",
    patrol: "Weather inputs for resort patrol. Use your patrol assessment and procedures for inbounds decisions.",
    gridShared: "These points share one forecast grid cell, so the forecast is identical for them",
  };
  /* Visibly unavailable in this preview (spec: never fill with a guess) */
  const UNAVAILABLE = [
    { field: "observedNewSnow", why: "No authorized snow stake or crew report is connected. Observed new snow needs a timestamped resort report." },
    { field: "snowDensity", why: "No measured density. The implied ratio is derived from the forecast only." },
    { field: "summitVisibilityForecast", why: "Grid visibility forecasts are not validated for the summit." },
    { field: "powderTotals", why: "Not a supported product." },
    { field: "liftAnemometer", why: "No resort sensors are connected (they need the resort's consent)." },
    { field: "avalancheBulletinTimes", why: "The regional bulletin is linked, but its issue and expiry times are not read in this preview." },
  ];
  const LINKS = { regionalAvalanche: { url: "https://avalanche.state.co.us/", label: "Regional backcountry forecast (CAIC)", area: "Front Range zone" } };

  /* ---------- time: local cutoffs that survive DST ---------- */
  const fmtCache = {};
  function wallAsUTC(ms, tz) {
    const f = fmtCache[tz] || (fmtCache[tz] = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }));
    const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  }
  const offsetMs = (ms, tz) => wallAsUTC(ms, tz) - Math.floor(ms / 1000) * 1000;
  const localDate = (ms, tz) => { const w = new Date(wallAsUTC(ms, tz)); return { y: w.getUTCFullYear(), m: w.getUTCMonth() + 1, d: w.getUTCDate() }; };
  /* The instant a local wall time happens. Repeated hour (fall back): the first one. Skipped hour (spring forward):
     the first instant after the gap, so a 2:30 AM cutoff falls at 3:00 AM that one night. */
  function localInstant(y, m, d, hh, mm, tz) {
    const L = Date.UTC(y, m - 1, d, hh, mm);
    const cands = [L - offsetMs(L - 12 * H, tz), L - offsetMs(L + 12 * H, tz)].filter((t) => wallAsUTC(t, tz) === L);
    if (cands.length) return Math.min(...cands);
    let lo = L - offsetMs(L + 12 * H, tz), hi = L - offsetMs(L - 12 * H, tz);
    const o0 = offsetMs(lo, tz);
    while (hi - lo > 60e3) { const mid = Math.floor((lo + hi) / 2 / 60e3) * 60e3; if (offsetMs(mid, tz) === o0) lo = mid; else hi = mid; }
    return hi;
  }
  /* Report periods ending at the operator's cutoff each local day, covering [fromMs, toMs]. A period is 23, 24 or 25 h
     long across a DST change; its real length is returned, never assumed. */
  function cutoffPeriods(fromMs, toMs, { tz, hour, minute = 0 }) {
    const out = [];
    let { y, m, d } = localDate(fromMs - 26 * H, tz);
    let prev = null;
    for (let k = 0; k < 400; k++) {
      const t = localInstant(y, m, d, hour, minute, tz);
      if (prev != null && t > fromMs) out.push({ startMs: prev, endMs: t, hours: (t - prev) / H, endLocal: { y, m, d, hour, minute } });
      if (t >= toMs) break;
      prev = t;
      const n = new Date(Date.UTC(y, m - 1, d + 1)); y = n.getUTCFullYear(); m = n.getUTCMonth() + 1; d = n.getUTCDate();
    }
    return out;
  }

  /* ---------- accumulations ---------- */
  /* hourly hour-ending series {ms[], v[]} (v[i] covers (ms[i]-1h, ms[i]]) over (s, e]. Incomplete when any hour is
     missing or outside the series; the covered hours and the missing ones are returned. */
  function sumHourly(series, s, e) {
    const want = []; for (let t = s + H; t <= e; t += H) want.push(t);
    const idx = new Map(series.ms.map((t, i) => [t, i]));
    let total = 0, have = 0, peak = null, peakMs = null; const missing = [];
    for (const t of want) {
      const i = idx.get(t), v = i == null ? null : series.v[i];
      if (v == null || !isFinite(v)) { missing.push(t); continue; }
      total += v; have++;
      if (peak == null || v > peak) { peak = v; peakMs = t; }
    }
    const first = series.ms.find((t, i) => series.v[i] != null), last = [...series.ms].reverse().find((t) => series.v[series.ms.indexOf(t)] != null);
    const why = !have ? "no forecast hours in this period" : missing.length ? (first != null && missing[0] < first ? "forecast starts after this period begins" : last != null && missing[missing.length - 1] > last ? "forecast ends before this period ends" : `${missing.length} hour(s) missing`) : null;
    return { total: have ? total : null, hoursCovered: have, hoursExpected: want.length, complete: have === want.length, incompleteReason: why, peakPerHour: peak, peakMs, missing };
  }
  function rolling(series, hours) {
    let best = null;
    series.ms.forEach((t) => { const r = sumHourly(series, t - hours * H, t); if (r.complete && (best == null || r.total > best.total)) best = { total: r.total, endMs: t }; });
    return best;
  }

  /* ---------- sources ---------- */
  function hrrrSeries(hrrr, pid) {
    const hrs = (hrrr && hrrr.hours) || [];
    const ms = hrs.map((h) => Date.parse(h.valid)), V = (k) => hrs.map((h) => (h.values[pid] || {})[k]);
    /* ASNOW is accumulated since the run started, so it is zero at the start (the archive has no f00 accumulation) */
    const as0 = V("asnow0").map((v, i) => (v == null && hrs[i].f === 0 ? 0 : v));
    const snowIn = as0.map((v, i) => (i === 0 ? null : v == null || as0[i - 1] == null ? null : Math.max(0, v - as0[i - 1]) * M_IN));
    const liqIn = V("apcp1").map((v, i) => (i === 0 || v == null ? null : v * MM_IN));
    const u = V("u10"), v = V("v10"), u7 = V("u700"), v7 = V("v700"), terr = V("terrain");
    const ptype = hrs.map((h) => { const x = h.values[pid] || {}; return x.cfrzr ? "freezing" : x.cicep ? "sleet" : x.csnow && x.crain ? "mix" : x.csnow ? "snow" : x.crain ? "rain" : x.csnow == null ? null : "none"; });
    return {
      ms, tempF: V("t2mK").map(kToF), tdF: V("td2mK").map(kToF),
      windMph: u.map((x, i) => (speed(x, v[i]) == null ? null : speed(x, v[i]) * MPS_MPH)), dirDeg: u.map((x, i) => dirFrom(x, v[i])), gustMph: V("gust").map((g) => (g == null ? null : g * MPS_MPH)),
      wind700Mph: u7.map((x, i) => (speed(x, v7[i]) == null ? null : speed(x, v7[i]) * MPS_MPH)), dir700Deg: u7.map((x, i) => dirFrom(x, v7[i])),
      /* a 0 °C height below the model ground means the whole column there is below freezing: no freezing level, flagged */
      snowIn, liquidIn: liqIn, freezingLevelFt: V("frzlvl").map((x, i) => (x == null || terr[i] == null || x < terr[i] ? null : x * M_FT)), freezingBelowGround: V("frzlvl").map((x, i) => x != null && terr[i] != null && x < terr[i]), ptype,
      missing: hrs.flatMap((h) => h.missing.map((k) => ({ ms: Date.parse(h.valid), field: k }))),
    };
  }
  function nwsSeries(n, ms, C) {
    if (!n || n.unavailable) return { available: false, reason: (n && n.unavailable) || "NWS gridpoint forecast not loaded" };
    const g = n.properties, st = (k) => (g[k] ? C.nws.stateAt(g[k], ms) : ms.map(() => null));
    const want = ["temperature", "windSpeed", "windGust", "windDirection", "snowLevel", "snowfallAmount", "quantitativePrecipitation"];
    const gridFt = n.elevation ? C.nws.convert(n.elevation.unitCode, n.elevation.value) : null, sl = st("snowLevel");
    return {
      available: true, updateTime: n.updateTime, fetchedAt: n.fetchedAt, grid: `${n.gridId}/${n.gridX},${n.gridY}`, gridElevFt: n.elevation ? C.nws.convert(n.elevation.unitCode, n.elevation.value) : null,
      tempF: st("temperature"), windMph: st("windSpeed"), gustMph: st("windGust"), dirDeg: st("windDirection"), snowLevelFt: sl,
      /* NWS writes a snow level at or below the grid ground when it is snow all the way down; kept, and flagged */
      snowLevelBelowGround: sl.map((x) => x != null && gridFt != null && x < gridFt),
      transportWindMph: st("transportWindSpeed"), snowIv: C.nws.intervals(g.snowfallAmount), qpfIv: C.nws.intervals(g.quantitativePrecipitation),
      missingFields: want.filter((k) => !g[k] || !(g[k].values || []).length),
    };
  }
  /* NWS accumulations are interval totals (often 6 h); a cutoff that splits an interval is prorated and says so */
  function nwsOver(ivs, s, e, C) {
    const t = C.nws.totalOver(ivs, s, e);
    if (!t.covers) return { total: null, complete: false, incompleteReason: "NWS forecast does not cover this period", prorated: false };
    return t.exact ? { total: t.lower, complete: true, prorated: false } : { total: C.nws.prorate(ivs, s, e), complete: true, prorated: true, range: [t.lower, t.upper] };
  }

  /* ---------- the whole case ---------- */
  function build(cs, { C, asOfMs, cutoff = { hour: 6, minute: 0 }, tz } = {}) {
    tz = tz || cs.tz;
    const hr = cs.hrrr, initMs = Date.parse(hr.init);
    /* "now" for the case: the caller's, else when the fixture's live sources were fetched, else an hour after the run */
    const asOf = asOfMs != null ? asOfMs : cs.asOf ? Date.parse(cs.asOf) : initMs + H;
    const points = cs.points.map((p) => {
      const cell = hr.points[p.id] || null, h0 = hr.hours.find((h) => h.values[p.id] && h.values[p.id].terrain != null);
      const modelElevM = h0 ? h0.values[p.id].terrain : null, n = cs.nws[p.id] || {};
      const nwsElevM = n.elevation ? n.elevation.value : null;
      return { id: p.id, label: p.label, name: p.name, lat: p.lat, lon: p.lon, elevFt: round(p.elevM * M_FT, 0), elevSource: p.elevSource,
        hrrr: { cell: cell && cell.cell, distKm: cell && cell.distKm, modelElevFt: round(modelElevM * M_FT, 0), diffFt: modelElevM == null ? null : round((modelElevM - p.elevM) * M_FT, 0) },
        nws: n.unavailable ? { unavailable: n.unavailable } : { grid: `${n.gridId}/${n.gridX},${n.gridY}`, modelElevFt: round(nwsElevM * M_FT, 0), diffFt: nwsElevM == null ? null : round((nwsElevM - p.elevM) * M_FT, 0) } };
    });
    const shared = (key) => { const by = {}; points.forEach((p) => { const k = key(p); if (k) (by[k] = by[k] || []).push(p.id); }); return Object.values(by).filter((g) => g.length > 1); };
    const sharedCells = { hrrr: shared((p) => p.hrrr.cell && p.hrrr.cell.join(",")), nws: shared((p) => p.nws.grid) };

    const series = {}, periodsOut = {};
    const ms = hr.hours.map((h) => Date.parse(h.valid));
    const periods = cutoffPeriods(ms[0], ms[ms.length - 1], { tz, ...cutoff });
    for (const p of cs.points) {
      const s = hrrrSeries(hr, p.id), n = nwsSeries(cs.nws[p.id], ms, C);
      const snow = { ms: s.ms, v: s.snowIn }, liq = { ms: s.ms, v: s.liquidIn };
      series[p.id] = { hrrr: s, nws: n };
      periodsOut[p.id] = periods.map((q) => {
        const sn = sumHourly(snow, q.startMs, q.endMs), lq = sumHourly(liq, q.startMs, q.endMs);
        return { ...q, snowModelIn: round(sn.total, 1), liquidIn: round(lq.total, 2), complete: sn.complete && lq.complete, incompleteReason: sn.incompleteReason || lq.incompleteReason,
          hoursCovered: sn.hoursCovered, peakRateInPerH: round(sn.peakPerHour, 2), peakMs: sn.peakMs,
          /* the same 0.10 in liquid floor the view uses: below it a ratio is noise */
          impliedRatio: lq.total >= RATIO_MIN_LIQ_IN && sn.total != null ? round(sn.total / lq.total, 0) : null,
          nwsSnow: n.available ? (({ total, ...r }) => ({ ...r, totalIn: round(total, 1) }))(nwsOver(n.snowIv, q.startMs, q.endMs, C)) : null };
      });
      /* the operator's question: new snow from now to the next cutoff */
      const nowH = Math.floor(asOf / H) * H, next = cutoffPeriods(nowH, nowH + 1, { tz, ...cutoff }).find((q) => q.endMs > nowH);
      if (next) { const a = sumHourly(snow, nowH, next.endMs), b = sumHourly(liq, nowH, next.endMs);
        periodsOut[p.id].toCutoff = { startMs: nowH, endMs: next.endMs, hours: (next.endMs - nowH) / H, snowModelIn: round(a.total, 1), liquidIn: round(b.total, 2), complete: a.complete && b.complete, incompleteReason: a.incompleteReason || b.incompleteReason, peakRateInPerH: round(a.peakPerHour, 2), peakMs: a.peakMs,
          nwsSnow: n.available ? (({ total, ...r }) => ({ ...r, totalIn: round(total, 1) }))(nwsOver(n.snowIv, nowH, next.endMs, C)) : null }; }
      const st = sumHourly(snow, ms[0], ms[ms.length - 1]);
      series[p.id].totals = { stormModelIn: round(st.total, 1), stormComplete: st.complete, stormLiquidIn: round(sumHourly(liq, ms[0], ms[ms.length - 1]).total, 2), rolling24: (({ total, endMs } = {}) => (total == null ? null : { totalIn: round(total, 1), endMs }))(rolling(snow, 24) || {}), forecastHours: st.hoursExpected };
    }

    /* snow level vs each point: where the forecast line crosses a point */
    const crossings = {};
    for (const p of cs.points) {
      const lv = series[p.id].nws.available ? series[p.id].nws.snowLevelFt : null, elevFt = p.elevM * M_FT, ev = [];
      if (lv) lv.forEach((x, i) => { if (i && x != null && lv[i - 1] != null && (x > elevFt) !== (lv[i - 1] > elevFt)) ev.push({ ms: ms[i], to: x > elevFt ? "above point" : "below point", levelFt: round(x, 0) }); });
      crossings[p.id] = lv ? ev : null;
    }
    /* the HRRR freezing level against each point (below the model ground counts as below the point) */
    const freezingCrossings = {};
    for (const p of cs.points) {
      const s = series[p.id].hrrr, elevFt = p.elevM * M_FT, above = s.freezingLevelFt.map((x, i) => (x != null ? x > elevFt : s.freezingBelowGround[i] ? false : null)), ev = [];
      above.forEach((a, i) => { const b = above.slice(0, i).reverse().find((x) => x != null); if (i && a != null && b != null && a !== b) ev.push({ ms: ms[i], to: a ? "above point" : "below point", levelFt: round(s.freezingLevelFt[i], 0) }); });
      freezingCrossings[p.id] = ev;
    }

    /* observations: kept apart from forecasts */
    const ob = cs.obs || {}, sn = ob.BTSC2, aw = ob["0CO"];
    /* a row with no values is a placeholder for a report not yet received, not a report */
    const snotelRows = sn ? sn.rows.filter((r) => r.depthIn != null || r.sweIn != null || r.tempF != null).map((r) => ({ ms: Date.parse(r.t), ...r })) : [];
    /* gap-safe change: the readings nearest each end, each within STALE.trendEdgeH of it. If an end has no reading that
       close, the nearest one inside the period is used and the trend is marked partial with the gap; no reading from
       outside the period is ever stretched across it. */
    const trend = (a, b) => { const ok = snotelRows.filter((r) => r.depthIn != null && r.sweIn != null), edge = STALE.trendEdgeH * H;
      const near = (t) => ok.filter((r) => Math.abs(r.ms - t) <= edge).sort((x, y) => Math.abs(x.ms - t) - Math.abs(y.ms - t))[0];
      const inside = ok.filter((r) => r.ms >= a && r.ms <= b);
      const A = near(a) || inside[0], B = near(b) || inside[inside.length - 1];
      if (!A || !B || B.ms <= A.ms) return null;
      const gapStartH = round((A.ms - a) / H, 1), gapEndH = round((b - B.ms) / H, 1);
      return { fromMs: A.ms, toMs: B.ms, depthChangeIn: round(B.depthIn - A.depthIn, 0), sweChangeIn: round(B.sweIn - A.sweIn, 1),
        partial: Math.abs(A.ms - a) > edge || Math.abs(b - B.ms) > edge, gapStartH, gapEndH, coveredH: round((B.ms - A.ms) / H, 1), label: LABELS.snotelTrend }; };
    const awRows = aw ? aw.rows.map((r) => ({ ms: Date.parse(r.t), tempF: r.tempF, windMph: r.windKt == null ? null : r.windKt * KT_MPH, gustMph: r.gustKt == null ? null : r.gustKt * KT_MPH, dirDeg: r.dirDeg, visMi: r.visMi, wx: r.wx })) : [];
    /* hours since the last report at or before "now"; a station silent through the whole window falls back to the last
       report the fixture recorded before it */
    const lastAge = (rows, lastReport) => { const ts = rows.filter((r) => r.ms <= asOf).map((r) => r.ms); if (lastReport && Date.parse(lastReport) <= asOf) ts.push(Date.parse(lastReport));
      return ts.length ? (asOf - Math.max(...ts)) / H : null; };
    const obs = {
      snotel: sn ? { station: "BTSC2", name: sn.name, elevFt: round(sn.elevM * M_FT, 0), via: sn.via, rows: snotelRows, periods: periods.map((q) => ({ startMs: q.startMs, endMs: q.endMs, trend: trend(q.startMs, q.endMs) })), lastAgeH: round(lastAge(snotelRows), 1) } : null,
      ridge: aw ? { station: "0CO", name: aw.name, elevFt: round(aw.elevM * M_FT, 0), via: aw.via, label: LABELS.ridgeObs, rows: awRows, lastReport: aw.lastReport || null, lastAgeH: round(lastAge(awRows, aw.lastReport), 1), silentInWindow: !awRows.length } : null,
    };

    /* station vs forecast, only for fields that exist at both */
    const nearestObs = (rows, t, k) => { let b = null; rows.forEach((r) => { if (r[k] != null && Math.abs(r.ms - t) <= 10 * 60e3 && (!b || Math.abs(r.ms - t) < Math.abs(b.ms - t))) b = r; }); return b; };
    const maxInHour = (rows, t, k) => { const xs = rows.filter((r) => r.ms > t - H && r.ms <= t && r[k] != null).map((r) => r[k]); return xs.length ? Math.max(...xs) : null; };
    const cmp = (name, fc, getObs) => { const pairs = ms.map((t, i) => [fc[i], getObs(t)]).filter(([f, o]) => f != null && o != null && isFinite(f) && isFinite(o));
      return { name, n: pairs.length, meanBias: pairs.length ? round(pairs.reduce((a, [f, o]) => a + f - o, 0) / pairs.length, 1) : null, mae: pairs.length ? round(pairs.reduce((a, [f, o]) => a + Math.abs(f - o), 0) / pairs.length, 1) : null }; };
    let comparisons = [];
    if (awRows.length) {
      const s = series.summit.hrrr;
      comparisons.push(cmp("Ridge temperature: HRRR summit cell vs AWOS (°F)", s.tempF, (t) => { const r = nearestObs(awRows, t, "tempF"); return r && r.tempF; }));
      comparisons.push(cmp("Ridge wind: HRRR 10 m summit cell vs AWOS (mph)", s.windMph, (t) => { const r = nearestObs(awRows, t, "windMph"); return r && r.windMph; }));
      comparisons.push(cmp("Ridge wind: HRRR 700 hPa vs AWOS (mph)", s.wind700Mph, (t) => { const r = nearestObs(awRows, t, "windMph"); return r && r.windMph; }));
      comparisons.push(cmp("Ridge gust: HRRR summit cell vs AWOS peak gust in the hour (mph)", s.gustMph, (t) => maxInHour(awRows, t, "gustMph")));
      if (series.summit.nws.available) comparisons.push(cmp("Ridge wind: NWS summit cell vs AWOS (mph)", series.summit.nws.windMph, (t) => { const r = nearestObs(awRows, t, "windMph"); return r && r.windMph; }));
    }
    if (snotelRows.length) comparisons.push(cmp("Mid temperature: HRRR mid cell vs SNOTEL (°F)", series.mid.hrrr.tempF, (t) => { const r = snotelRows.find((x) => x.ms === t); return r && r.tempF; }));

    /* a comparison with no paired hours is listed as unavailable, not shown as a number */
    const comparisonsUnavailable = comparisons.filter((c) => !c.n).map((c) => ({ name: c.name, why: "no hours where both the forecast and the station have a value" }));
    comparisons = comparisons.filter((c) => c.n);
    /* source status: explicit, never guessed */
    const nwsAge = (n) => (n.available && n.updateTime ? (asOf - Date.parse(n.updateTime)) / H : null);
    const status = {
      hrrr: { state: "ok", init: hr.init, ageH: round((asOf - initMs) / H, 1), missingFields: [...new Set(series.base.hrrr.missing.map((m) => m.field))] },
      nws: Object.fromEntries(cs.points.map((p) => { const n = series[p.id].nws, a = nwsAge(n);
        return [p.id, !n.available ? { state: "unavailable", reason: n.reason } : a > STALE.nwsH ? { state: "stale", ageH: round(a, 1) } : { state: n.missingFields.length ? "partial" : "ok", ageH: round(a, 1), missingFields: n.missingFields }]; })),
      snotel: !sn ? { state: "unavailable" } : obs.snotel.lastAgeH == null ? { state: "missing" } : obs.snotel.lastAgeH > STALE.obsH ? { state: "stale", lastAgeH: obs.snotel.lastAgeH } : { state: "ok", lastAgeH: obs.snotel.lastAgeH },
      ridgeObs: !aw ? { state: "unavailable" } : obs.ridge.lastAgeH == null ? { state: "missing", reason: "no reports" } : obs.ridge.lastAgeH > STALE.obsH ? { state: "stale", lastAgeH: obs.ridge.lastAgeH, lastReport: obs.ridge.lastReport, reason: obs.ridge.silentInWindow ? "no reports in this window" : "reports stopped" } : { state: "ok", lastAgeH: obs.ridge.lastAgeH },
    };
    return { id: cs.id, title: cs.title, area: cs.area, tz, asOfMs: asOf, cutoff, points, sharedCells, ms, series, periods: periodsOut, crossings, freezingCrossings, obs, comparisons, comparisonsUnavailable, status, labels: LABELS, unavailable: UNAVAILABLE, links: LINKS };
  }

  /* ---------- adapter for the Mountain Operations view (ws3's band shape, assets/mountain-cases.js) ----------
     Hours are hour-STARTING: a record at t covers [t, t+1h). HRRR accumulations are hour-ending, so precipitation and snow
     move back one hour here (the value valid at t+1h covers [t, t+1h)). State fields (temperature, wind, levels) stay at t. */
  function toBands(o, cs) {
    const ix = new Map(o.ms.map((t, i) => [t, i]));
    const shared = (id, key) => (o.sharedCells[key].find((g) => g.includes(id)) || []).filter((x) => x !== id);
    const prov = {
      tempF: { source: "HRRR 2 m temperature (grid cell)" }, tdF: { source: "HRRR 2 m dew point (grid cell)" }, pressureHpa: { source: "HRRR surface pressure, for the wet bulb" },
      windMph: { source: "HRRR 10 m wind (grid cell)", note: LABELS.zoneWind }, gustMph: { source: "HRRR surface gust (grid cell)" },
      wind700Mph: { source: "HRRR 700 hPa wind", note: LABELS.ridgeWind700 },
      precipIn: { source: "HRRR precipitation, hour-starting (shifted from hour-ending)", note: LABELS.liquid }, snowIn: { source: "HRRR ASNOW, hour-starting (shifted)", note: LABELS.snowModel, native: true },
      snowLevelFt: { source: "NWS gridpoint snowLevel", note: LABELS.snowLevel }, freezingLevelFt: { source: "HRRR 0 °C height", note: LABELS.freezingLevel },
    };
    const r = (v, d) => round(v, d);
    const bands = cs.points.map((p) => {
      const pt = o.points.find((x) => x.id === p.id), s = o.series[p.id].hrrr, n = o.series[p.id].nws;
      const hours = o.ms.slice(0, -1).map((t, i) => { const j = ix.get(t + H);
        return { t, tempF: r(s.tempF[i], 1), tdF: r(s.tdF[i], 1), pressureHpa: r((cs.hrrr.hours[i].values[p.id] || {}).psfc / 100, 1), windMph: r(s.windMph[i], 0), gustMph: r(s.gustMph[i], 0), dirDeg: r(s.dirDeg[i], 0),
          wind700Mph: r(s.wind700Mph[i], 0), dir700Deg: r(s.dir700Deg[i], 0), precipIn: j == null ? null : r(s.liquidIn[j], 3), snowIn: j == null ? null : r(s.snowIn[j], 2), ptype: s.ptype[i],
          freezingLevelFt: r(s.freezingLevelFt[i], 0), freezingBelowGround: s.freezingBelowGround[i] || undefined,
          snowLevelFt: n.available ? r(n.snowLevelFt[i], 0) : undefined, snowLevelBelowGround: n.available ? n.snowLevelBelowGround[i] || undefined : undefined,
          nws: n.available ? { tempF: r(n.tempF[i], 0), windMph: r(n.windMph[i], 0), gustMph: r(n.gustMph[i], 0), dirDeg: r(n.dirDeg[i], 0) } : undefined }; });
      return { id: p.id, name: p.label, place: p.name, lat: p.lat, lon: p.lon, elevFt: pt.elevFt, elevSource: p.elevSource, verified: true,
        modelElevFt: pt.hrrr.modelElevFt, gridId: pt.hrrr.cell ? `hrrr:${pt.hrrr.cell.join(",")}` : null, sharedWith: shared(p.id, "hrrr"),
        nwsGrid: pt.nws.grid || null, nwsModelElevFt: pt.nws.modelElevFt == null ? null : pt.nws.modelElevFt, nwsUnavailable: pt.nws.unavailable || null,
        hours, prov, toCutoff: o.periods[p.id].toCutoff || null, periods: o.periods[p.id], totals: o.series[p.id].totals };
    });
    /* ms of the station's last report at or before "now" (the window's rows, or the recorded report before a silent window) */
    const lastT = (rows, last, now) => { const ts = rows.filter((x) => x.ms <= now).map((x) => x.ms); if (last && Date.parse(last) <= now) ts.push(Date.parse(last)); return ts.length ? Math.max(...ts) : null; };
    const st = [];
    if (o.obs.snotel) st.push({ id: "snotel-335", name: "Berthoud Summit SNOTEL (NRCS 335)", kind: "snotel", band: "mid", elevFt: o.obs.snotel.elevFt, via: o.obs.snotel.via,
      obs: o.obs.snotel.rows.flatMap((x) => ["depthIn", "sweIn", "tempF"].filter((k) => x[k] != null).map((k) => ({ t: x.ms, field: k, value: x[k] }))),
      stale: o.status.snotel.state !== "ok", lastAgeH: o.obs.snotel.lastAgeH, lastReportT: lastT(o.obs.snotel.rows, null, o.asOfMs), trends: o.obs.snotel.periods, note: LABELS.snotelTrend });
    if (o.obs.ridge) st.push({ id: "awos-0CO", name: o.obs.ridge.name, kind: "anemometer", public: true, band: "summit", elevFt: o.obs.ridge.elevFt, via: o.obs.ridge.via,
      obs: o.obs.ridge.rows.flatMap((x) => ["windMph", "gustMph", "dirDeg", "tempF"].filter((k) => x[k] != null).map((k) => ({ t: x.ms, field: k, value: round(x[k], 0) }))),
      stale: o.status.ridgeObs.state !== "ok", lastAgeH: o.obs.ridge.lastAgeH, lastReport: o.obs.ridge.lastReport, lastReportT: lastT(o.obs.ridge.rows, o.obs.ridge.lastReport, o.asOfMs), note: LABELS.ridgeObs });
    return { area: { id: "berthoud", name: o.area, state: "CO", tz: o.tz, bands }, now: o.asOfMs, issued: Date.parse(cs.hrrr.init), title: o.title,
      stations: st, obs: [], bulletin: { label: "regional backcountry forecast", center: "Colorado Avalanche Information Center (CAIC)", area: LINKS.regionalAvalanche.area, url: LINKS.regionalAvalanche.url, issued: null, expires: null, unavailable: UNAVAILABLE.find((u) => u.field === "avalancheBulletinTimes").why },
      sources: [{ id: "hrrr", name: "NOAA HRRR", cycle: cs.hrrr.init }, { id: "nws", name: "NWS gridpoint forecast", cycle: (Object.values(cs.nws).find((x) => x.updateTime) || {}).updateTime || null }],
      sharedCells: o.sharedCells, comparisons: o.comparisons, comparisonsUnavailable: o.comparisonsUnavailable, status: o.status, crossings: o.crossings, freezingCrossings: o.freezingCrossings,
      unavailable: UNAVAILABLE, labels: LABELS, patrolCopy: LABELS.patrol };
  }

  return { RATIO_MIN_LIQ_IN, build, toBands, cutoffPeriods, localInstant, sumHourly, rolling, hrrrSeries, nwsSeries, dirFrom, LABELS, UNAVAILABLE, LINKS, STALE };
});
