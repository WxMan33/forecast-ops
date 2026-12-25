/* The shared Model Blend path for pages that build on the blend (Snowmaking Outlook, forecast-ops #223; heads-up#76
   8036986898). One recipe and one set of loaders, used by blend.js and by other pages, so a page never forks the recipe,
   never fetches a run the blend already fetched for the same point (the tab's forecast cache shares identical requests),
   and never changes the user's saved weights.
   - profiles(store, sources, spec): the user's Blend weight profiles exactly as the Blend page starts with them. Read-only
     unless `write` is passed (only blend.js does, to save its first-visit defaults as before).
   - recipe(store, C): { preset, label, id, ws, rules } — the effective preset and weights. blend.js's W()/R() use this.
   - load(O, where): the Blend page's own model, ensemble and NWS requests, combined with C.blend.addSources.
   - wetBulbInputs(data, recipe, opts): per-source same-hour temperature, dew point, RH, pressure and wet bulb; the blended
     wet bulb; and a trace of the recipe, per-hour weights, renormalization, source-mix changes and coverage ends.
   Browser and Node (tests). */
(function (root) {
  "use strict";
  const HI_RES = ["gfs_hrrr", "ncep_rrfs_conus", "rrfs_ens"];
  const clone = (x) => JSON.parse(JSON.stringify(x));

  /* Effective preset, as the Blend page resolves it after its one-time settings migrations (without writing them). */
  function preset(store, C) {
    let p;
    if (store.get("ops_blend_cfg_v", 1) < 3) p = store.get("ops_scoped_default_version", null) ? "custom" : "near48";
    else p = store.get("ops_blend_preset", "preferred");
    return C.blend.PRESETS[p] ? p : "preferred";
  }
  function profiles(store, sources, spec, C, { write = false, presetId } = {}) {
    const pre = presetId || preset(store, C);
    let wp = store.get("ops_blend_period_weights_v1", null);
    if (!wp || !wp.near || !wp.far) {
      const legacy = store.get("ops_blend_models", {}) || {};
      const base = C.blend.presetWeights(pre, spec, Object.fromEntries(sources.map((m) => [m.id, legacy[m.id] ? (legacy[m.id].on ? legacy[m.id].w : 0) : m.on !== false ? m.w : 0])));
      const state = () => Object.fromEntries(sources.map((m) => [m.id, { on: (base[m.id] || 0) > 0, w: base[m.id] ?? m.w }]));
      wp = { near: state(), far: state() };
      if (pre === "near48") for (const id of HI_RES) { if (wp.near[id].on) wp.near[id].w *= id === "rrfs_ens" ? 2 : 3; }
      if (write) store.set("ops_blend_period_weights_v1", wp);
    } else wp = clone(wp);
    if (!wp.nearTemp) wp.nearTemp = clone(wp.near);
    return wp;
  }
  /* custom: picker weights only matter for presets presetWeights passes them through (none of the named ones) */
  function recipe(store, C, { sources, spec, presetId, profilesIn, custom } = {}) {
    spec = spec || C.config.blend; sources = sources || [...spec.extra, ...spec.models];
    const pre = presetId || preset(store, C), wp = profilesIn || profiles(store, sources, spec, C, { presetId: pre });
    const scoped = pre === "custom" ? C.blend.scopedWeights(wp) : null;
    const ws = scoped ? scoped.ws : C.blend.presetWeights(pre, spec, custom || {});
    const rules = scoped ? scoped.rules : C.blend.presetRules(pre);
    const id = pre === "preferred" || pre === "near48" ? C.blend.PREFERRED.id + (pre === "near48" ? "+near48" : "") : pre === "custom" ? C.blend.CUSTOM_DEFAULTS.id + ":user" : pre;
    return { preset: pre, label: C.blend.PRESETS[pre].label, id, ws, rules, profiles: wp };
  }
  /* The weights the Blend page uses for loaded data: recipe weights limited to sources present. */
  function present(r, data) { const w = {}; Object.keys(r.ws).forEach((id) => { if (data && data.models[id] && r.ws[id] > 0) w[id] = r.ws[id]; }); return w; }

  /* The Blend page's requests. where: { lat, lon, days, elevation? }. Returns { data|null, res, nws, ens }. */
  async function load(O, where) {
    const C = O.Core, SPEC = C.config.blend, loc = { lat: where.lat, lon: where.lon, days: where.days || SPEC.days, ...(where.elevation != null ? { elevation: where.elevation } : {}) };
    const [res, nw, en] = await Promise.all([O.Data.loadModels(SPEC, loc), O.Data.loadNWS({ lat: where.lat, lon: where.lon }),
      O.Data.loadEnsemble(C.config.blendEns, loc).catch(() => ({ empty: true, problems: ["ensembles unavailable"], status: {} }))]);
    if (!res.empty) { C.blend.addSources(res, en, nw && nw.ok ? C.nws.onAxis(nw, res.ms) : null); res.viewedAt = Date.now(); }
    return { data: res.empty ? null : res, res, nws: nw, ens: en };
  }

  /* ---------- wet-bulb inputs ---------- */
  const fToC = (f) => (f - 32) * 5 / 9;
  const es = (c) => 6.112 * Math.exp(17.62 * c / (c + 243.12));            // Magnus over water, hPa (same constants as snowmaking-core)
  const rhOf = (tF, tdF) => (tF == null || tdF == null || !isFinite(tF) || !isFinite(tdF) ? null : Math.min(100, 100 * es(fToC(tdF)) / es(fToC(tF))));
  const pStd = (z) => (z == null || !isFinite(z) ? null : 1013.25 * Math.pow(1 - 2.25577e-5 * z, 5.25588)); // ICAO standard atmosphere, hPa
  /* Pressure. Model Blend fetches no surface pressure, so each source uses the ICAO standard atmosphere at its own grid
     elevation (or the point elevation, see wetBulbInputs), or the model's own hourly surface_pressure if the data ever
     carries it. Measured sensitivity to a 30 hPa error for wet bulbs of 22-30 F (air 15-45 F; heads-up#76): it grows with
     altitude, because the psychrometric term scales with pressure. Every hour reports its own band (wbPressureBandF);
     PRESSURE_SENSITIVITY is the worst case by elevation, dry air (RH under 50%) and moist air (RH 50% or more). */
  const PRESSURE_SENSITIVITY = [
    { upToM: 600, dryF: 0.27, moistF: 0.12 }, { upToM: 1500, dryF: 0.31, moistF: 0.14 },
    { upToM: 2500, dryF: 0.37, moistF: 0.16 }, { upToM: 3500, dryF: 0.43, moistF: 0.19 }];
  const PRESSURE_BAND_HPA = 30;
  const HEAVY_SHARE = 0.25;
  /* sources "agree" on wind direction when every moving source is within 45 degrees of the blended direction (one compass
     octant either side) and the weighted unit vectors keep at least 0.8 of their length. Display and rule-gating only. */
  const DIR_AGREE = { spreadDeg: 45, minAgreement: 0.8 };   // a dropped source carrying at least this share of the hour's configured temperature weight is flagged
  const PRESSURE_METHOD = "Model Blend fetches no pressure: each source uses the standard atmosphere at its own grid elevation (or the point elevation; or the model's surface pressure if supplied). Each hour reports how far the wet bulb would move for a 30 hPa error (wbPressureBandF). Near snowmaking cutoffs that is up to about 0.27 °F in dry air and 0.12 °F in moist air up to 600 m, rising with altitude to about 0.43 °F and 0.19 °F at 3,500 m.";
  const BASIS = "Blended wet bulb: each source's own wet bulb from its same-hour temperature and dew point, combined at the user's Blend temperature weights, renormalized over the sources that have both fields that hour. Sources without dew point (the ensembles) do not enter it.";

  /* Blend's own hourly value for v, exactly as the Blend page computes it (weights per hour, sources with data). */
  function blendHourly(data, ws, rules, C, v) {
    const act = Object.keys(ws).filter((id) => C.blend.w(ws, rules, id, v) > 0 && data.models[id] && data.models[id].h[v] && C.stats.hasData(data.models[id].h[v]));
    return C.stats.blendSeries(act.map((id) => ({ w: (i) => C.blend.hourWeight(data, ws, rules, id, v, i), data: data.models[id].h[v] })), data.ms.length).mean;
  }
  const OTHER = { windMph: "wind_speed_10m", gustMph: "wind_gusts_10m", precipIn: "precipitation", snowIn: "snowfall" };
  function wetBulbInputs(data, r, { wetBulbF, C, now = data.viewedAt || Date.now(), names = {}, fallbackElevation = null, cycles = null } = {}) {
    if (typeof wetBulbF !== "function") throw Error("wetBulbInputs needs wetBulbF (assets/snowmaking-core.js)");
    const ws = present(r, data), rules = r.rules ? { ...r.rules, referenceMs: now } : { referenceMs: now }, n = data.ms.length;
    const wT = (id, i) => C.blend.hourWeight(data, ws, rules, id, "temperature_2m", i), wD = (id, i) => C.blend.hourWeight(data, ws, rules, id, "dew_point_2m", i);
    const ids = Object.keys(ws), sources = {};
    /* A source with no elevation of its own (the native RRFS feed, or Open-Meteo with height adjustment off) uses the
       point elevation the other sources report (their median), unless the caller gives one. The temperature such a
       source carries is at its own cell height. A 300-500 m mismatch between that height and the point is 25-57 hPa, which
       moves that source's wet bulb 0.11-0.23 F and the blend at most about 0.06 F (ws4 review, heads-up#76 8041796160). */
    const own = ids.map((id) => data.models[id] && data.models[id].elev).filter((z) => z != null && isFinite(z)).sort((a, b) => a - b);
    const pointElev = fallbackElevation != null ? fallbackElevation : own.length ? (own.length % 2 ? own[(own.length - 1) / 2] : (own[own.length / 2 - 1] + own[own.length / 2]) / 2) : null;
    for (const id of ids) {
      const md = data.models[id], T = md.h.temperature_2m || [], Td = md.h.dew_point_2m || null, hasOwn = md.elev != null && isFinite(md.elev), elev = hasOwn ? md.elev : pointElev, p = pStd(elev);
      const sp = md.h.surface_pressure || null, P = T.map((_, i) => (sp && sp[i] != null && isFinite(sp[i]) ? sp[i] : p));
      const RH = T.map((t, i) => (Td ? rhOf(t, Td[i]) : null)), Tw = T.map((t, i) => (RH[i] == null || P[i] == null ? null : wetBulbF(t, RH[i], P[i])));
      const band = T.map((t, i) => (Tw[i] == null ? null : Math.max(Math.abs(wetBulbF(t, RH[i], P[i] + PRESSURE_BAND_HPA) - Tw[i]), Math.abs(wetBulbF(t, RH[i], P[i] - PRESSURE_BAND_HPA) - Tw[i]))));
      sources[id] = { name: names[id] || id, kind: md.kind || "model", elevation_m: elev, pressureHpa: p, P, pressureSource: sp ? "model" : "standard", elevationSource: hasOwn ? "own" : elev != null ? "point (other sources' median)" : null, band, T: T.slice(0, n), Td: Td ? Td.slice(0, n) : null, RH, Tw, hasDewPoint: !!Td && Td.slice(0, n).some(Number.isFinite) /* ops-data fills unrequested-but-listed fields with aligned nulls */,
        lastHour: (() => { for (let i = n - 1; i >= 0; i--) if (T[i] != null) return data.ms[i]; return null; })(),
        lastPairHour: (() => { for (let i = n - 1; i >= 0; i--) if (Tw[i] != null) return data.ms[i]; return null; })() };
      /* counted once (heads-up#76 8070348525): where this source repeats another exactly, its blended values are blank
         (weight 0). countedOnce[i] marks those hours; own.{T,Td,Tw} are its delivered values for the per-source rows, so
         they read "same as HRRR · counted once", never as missing. Never blended. */
      if (md.sameAs) {
        const set = new Set(md.sameAs.hours), oT = C.blend.ownSeries(md, "temperature_2m") || [], oTd = C.blend.ownSeries(md, "dew_point_2m") || null;
        const oTw = oT.map((t, i) => { const rh = oTd ? rhOf(t, oTd[i]) : null; return rh == null || P[i] == null ? null : wetBulbF(t, rh, P[i]); });
        Object.assign(sources[id], { countedOnce: data.ms.map((_, i) => set.has(i)), sameAs: md.sameAs.of, own: { T: oT, Td: oTd, Tw: oTw } });
      }
    }
    const pick = (fn, valOf) => { let s = 0, w = 0; const parts = []; for (const id of ids) { const v = valOf(id), wi = fn(id); if (v == null || !isFinite(v) || !(wi > 0)) continue; s += wi * v; w += wi; parts.push([id, wi]); } return { v: w ? s / w : null, parts, w }; };
    const blended = { T: [], Td: [], Tw: [], TwFromBlendPair: [] }, hours = [];
    let prevMix = null; const changes = [];
    for (let i = 0; i < n; i++) {
      const t = pick((id) => wT(id, i), (id) => sources[id].T[i]), d = pick((id) => wD(id, i), (id) => sources[id].Td && sources[id].Td[i]);
      const tw = pick((id) => wT(id, i), (id) => sources[id].Tw[i]);
      blended.T.push(t.v); blended.Td.push(d.v); blended.Tw.push(tw.v);
      const pb = (() => { const rh = rhOf(t.v, d.v); const elevs = tw.parts.map(([id]) => sources[id].elevation_m).filter((z) => z != null); const z = elevs.length ? elevs.reduce((a, b) => a + b, 0) / elevs.length : pointElev; const p = pStd(z); return rh == null || p == null ? null : wetBulbF(t.v, rh, p); })();
      blended.TwFromBlendPair.push(pb);
      const once = ids.filter((id) => sources[id].countedOnce && sources[id].countedOnce[i]);
      const configured = ids.filter((id) => wT(id, i) > 0 && !once.includes(id)), used = tw.parts.map(([id]) => id);
      const wAll = configured.reduce((a, id) => a + wT(id, i), 0), retained = wAll ? tw.w / wAll : null;
      const heavy = configured.filter((id) => !used.includes(id) && wT(id, i) / wAll >= HEAVY_SHARE);
      const bandF = tw.w ? tw.parts.reduce((a, [id, w]) => a + w * sources[id].band[i], 0) / tw.w : null;
      const tIds = t.parts.map(([id]) => id).sort().join(), dIds = d.parts.map(([id]) => id).sort().join();
      hours.push({ ms: data.ms[i], weights: Object.fromEntries(tw.parts.map(([id, w]) => [id, +(w / tw.w).toFixed(4)])),
        dropped: configured.filter((id) => !used.includes(id)), renormalized: used.length > 0 && used.length < configured.length,
        mixedBlendPair: tIds !== dIds, lead: data.ms[i] < now + 48 * 3600e3 ? "near" : "far",
        eligible: used, countedOnce: once, retainedWeight: retained == null ? null : +retained.toFixed(4), heavyDropped: heavy, heavyDrop: heavy.length > 0,
        wbPressureBandF: bandF == null ? null : +bandF.toFixed(3) });
      const mix = used.slice().sort().join();
      if (prevMix !== null && mix !== prevMix) changes.push({ ms: data.ms[i], from: prevMix ? prevMix.split(",") : [], to: mix ? mix.split(",") : [] });
      prevMix = mix;
    }
    /* hour view for the resort screen (ws3): missing stays null; a source without a pair that hour is absent from it */
    const other = Object.fromEntries(Object.entries(OTHER).map(([k, v]) => [k, blendHourly(data, ws, rules, C, v)]));
    const val = (a, i) => (a && a[i] != null && isFinite(a[i]) ? a[i] : null);
    const hourList = data.ms.slice(0, n).map((t, i) => {
      const src = {};
      for (const id of ids) { const S = sources[id], md = data.models[id];
        /* counted once: the per-source row shows its delivered values, marked, with weight 0 in the blend */
        if (S.Tw[i] == null && S.countedOnce && S.countedOnce[i] && S.own.Tw[i] != null) {
          const ow = (v) => val(C.blend.ownSeries(md, v), i), rh = S.own.Td ? rhOf(S.own.T[i], S.own.Td[i]) : null;
          src[id] = { name: S.name, tempF: S.own.T[i], tdF: S.own.Td ? S.own.Td[i] : null, rh, pressureHpa: S.P[i], pressureSource: S.pressureSource, elevationSource: S.elevationSource, wbF: S.own.Tw[i], wbPressureBandF: null, elevM: S.elevation_m,
            windMph: ow("wind_speed_10m"), dirDeg: ow("wind_direction_10m"), gustMph: ow("wind_gusts_10m"), precipIn: ow("precipitation"), rainIn: null, snowIn: ow("snowfall"), countedOnce: true, sameAs: S.sameAs };
          continue; }
        if (S.Tw[i] == null) continue;
        src[id] = { name: S.name, tempF: S.T[i], tdF: S.Td[i], rh: S.RH[i], pressureHpa: S.P[i], pressureSource: S.pressureSource, elevationSource: S.elevationSource, wbF: S.Tw[i], wbPressureBandF: +S.band[i].toFixed(3), elevM: S.elevation_m,
          windMph: val(md.h.wind_speed_10m, i), dirDeg: val(md.h.wind_direction_10m, i), gustMph: val(md.h.wind_gusts_10m, i), precipIn: val(md.h.precipitation, i), rainIn: null, snowIn: val(md.h.snowfall, i) }; }
      /* direction the wind blows FROM: Blend's own C.blend.windDirection (vector mean at the hour's wind-speed weights;
         calm and variable have no direction; never a plain average of angles) */
      const wW = (id) => C.blend.hourWeight(data, ws, rules, id, "wind_speed_10m", i);
      const dir = C.blend.windDirection(data, ids, wW, [i]);
      /* agreement: how far the sources' directions spread. dirAgreement = length of the weighted mean unit vector (1 =
         all the same direction, 0 = evenly opposed); dirSpreadDeg = the widest angle between any source and the blended
         direction. A sector rule should resolve only when the sources agree (dirAgree, see DIR_AGREE). */
      let cu = 0, cv = 0, cw = 0; const ang = [];
      for (const id of ids) { const md = data.models[id], d = val(md && md.h.wind_direction_10m, i), sp = val(md && md.h.wind_speed_10m, i), w = wW(id);
        if (d == null || sp == null || !(sp > 0) || !(w > 0)) continue; const r = d * Math.PI / 180; cu += w * Math.sin(r); cv += w * Math.cos(r); cw += w; ang.push(d); }
      const agreement = cw ? Math.hypot(cu, cv) / cw : null;
      const spread = dir.deg == null || !ang.length ? null : Math.max(...ang.map((d) => { const x = Math.abs(((d - dir.deg) % 360 + 540) % 360 - 180); return x; }));
      return { t, blend: { dirDeg: dir.deg == null ? null : Math.round(dir.deg), dirCalm: dir.calm, dirVariable: dir.variable,
        dirAgreement: agreement == null ? null : +agreement.toFixed(3), dirSpreadDeg: spread == null ? null : Math.round(spread),
        dirAgree: dir.deg != null && spread != null && spread <= DIR_AGREE.spreadDeg && agreement >= DIR_AGREE.minAgreement, tempF: blended.T[i], tdF: blended.Td[i], rh: rhOf(blended.T[i], blended.Td[i]), wbF: blended.Tw[i], wbFromBlendPairF: blended.TwFromBlendPair[i], wbPressureBandF: hours[i].wbPressureBandF,
        retainedWeight: hours[i].retainedWeight, eligible: hours[i].eligible, heavyDrop: hours[i].heavyDrop, heavyDropped: hours[i].heavyDropped,
        windMph: other.windMph[i], gustMph: other.gustMph[i], precipIn: other.precipIn[i], rainIn: null, snowIn: other.snowIn[i] }, sources: src };
    });
    const segments = []; for (const h of hours) { const key = JSON.stringify([h.weights, h.dropped, h.renormalized, h.retainedWeight, h.heavyDropped]), last = segments[segments.length - 1];
      if (last && last.key === key) last.to = h.ms; else segments.push({ key, from: h.ms, to: h.ms, weights: h.weights, dropped: h.dropped, renormalized: h.renormalized, retainedWeight: h.retainedWeight, heavyDropped: h.heavyDropped }); }
    segments.forEach((x) => delete x.key);
    return { tz: data.tz, ms: data.ms.slice(0, n), sources, blended, hours: hourList,
      trace: { recipeId: r.id, recipe: { preset: r.preset, label: r.label, id: r.id, weights: { ...r.ws }, rules: r.rules ? clone(r.rules) : null }, referenceMs: now, basis: BASIS, pressure: PRESSURE_METHOD,
        rain: "Model Blend fetches no separate rain field: rainIn is null; precipIn and snowIn are Blend's own values.",
        hours, segments, mixChanges: changes, heavyShare: HEAVY_SHARE, pressureBandHpa: PRESSURE_BAND_HPA, pointElevationM: pointElev,
        elevationFallback: ids.filter((id) => sources[id].elevationSource && sources[id].elevationSource !== "own"),
        heavyDrops: hours.filter((h) => h.heavyDrop).map((h) => ({ ms: h.ms, dropped: h.heavyDropped, retainedWeight: h.retainedWeight })), lastHour: Object.fromEntries(ids.map((id) => [id, sources[id].lastPairHour])),
        cycles: cycles ? Object.fromEntries(Object.entries(cycles).map(([id, c]) => [id, c && c.lastRunInit || null])) : null, coverageEnds: Object.fromEntries(ids.map((id) => [id, { lastHour: sources[id].lastHour, lastPairHour: sources[id].lastPairHour, hasDewPoint: sources[id].hasDewPoint }])),
        noDewPoint: ids.filter((id) => !sources[id].hasDewPoint) } };
  }
  /* Hourly wet-bulb threshold crossings per source and for the blend (forecast-ops #223 ops research 8038074804), so a
     screen can show each model's earliest and latest start. limits: { startF, stopF } (operator settings; stopF defaults
     to startF). A crossing is between two consecutive hours that both have a value: "start" when the wet bulb falls to
     startF or below, "stop" when it rises above stopF. t is linearly interpolated between the hours (a planning
     estimate, not a forecast to the minute); hour is the first hour on the new side. A gap (missing hour) is never
     bridged: it ends any run and is reported as { kind: "gap" }. */
  function crossings(out, { startF, stopF = startF } = {}) {
    if (!isFinite(startF) || !isFinite(stopF)) throw Error("crossings needs startF (and optionally stopF)");
    const ms = out.ms;
    const scan = (series) => {
      const list = []; let on = false;
      for (let i = 0; i < series.length; i++) {
        const v = series[i];
        if (v == null) { if (i > 0 && series[i - 1] != null) list.push({ kind: "gap", hour: ms[i] }); on = false; continue; }
        const prev = i > 0 ? series[i - 1] : null;
        if (!on && v <= startF) {
          const t = prev == null ? ms[i] : ms[i - 1] + (ms[i] - ms[i - 1]) * (prev - startF) / (prev - v);
          list.push({ kind: "start", hour: ms[i], t: Math.round(t), from: prev, to: v, atStartOfData: prev == null }); on = true;
        } else if (on && v > stopF) {
          const t = ms[i - 1] + (ms[i] - ms[i - 1]) * (stopF - prev) / (v - prev);
          list.push({ kind: "stop", hour: ms[i], t: Math.round(t), from: prev, to: v }); on = false;
        }
      }
      return list;
    };
    const bySource = {};
    for (const id of Object.keys(out.sources)) if (out.sources[id].Tw.some((x) => x != null)) bySource[id] = scan(out.sources[id].Tw);
    const blend = scan(out.blended.Tw);
    const firstStart = (l) => (l.find((c) => c.kind === "start") || {}).t ?? null;
    const starts = Object.entries(bySource).map(([id, l]) => [id, firstStart(l)]).filter(([, t]) => t != null).sort((a, b) => a[1] - b[1]);
    return { limits: { startF, stopF }, blend, bySource,
      firstStart: { blend: firstStart(blend), earliest: starts[0] ? { id: starts[0][0], t: starts[0][1] } : null, latest: starts.length ? { id: starts.at(-1)[0], t: starts.at(-1)[1] } : null,
        noStart: Object.keys(bySource).filter((id) => firstStart(bySource[id]) == null) } };
  }

  /* Run cycles for the trace (provider-reported latest run per source); same metadata call the Blend page makes. */
  async function cycles(O, data) {
    const C = O.Core, ids = Object.fromEntries(Object.entries(C.config.metaIds).filter(([id]) => data && data.models[id] && !(data.models[id].provenance && data.models[id].provenance.provider === "NOAA native GRIB2")));
    try { return await O.Data.loadModelMeta(ids); } catch (e) { return {}; }
  }

  const api = { preset, profiles, recipe, present, load, wetBulbInputs, crossings, cycles, rhOf, pStd, BASIS, PRESSURE_METHOD, PRESSURE_BAND_HPA, PRESSURE_SENSITIVITY, HEAVY_SHARE, DIR_AGREE };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.BlendPath = api;
})(typeof self !== "undefined" ? self : globalThis);
