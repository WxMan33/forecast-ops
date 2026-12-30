/* Winter on the commercial data profile (preview, ?data=commercial): direct sources only, no Open-Meteo request.
   - Snow and ice amounts: the official NWS forecast grid (snow, ice) beside NOAA NBM's own snowfall (native ASNOW, model
     guidance), from our point file (feeds/points/nbm-sites.json). Never blended, and precipitation is never turned into snow.
   - Precipitation type: NWS wording, the HRRR's own type (feeds/points/hrrr-sites.json, 48 h) and the NBM's chance of each type.
   - Snow odds from ensembles and the upper-air profiles are not in our data yet: the free ensemble files carry no
     snowfall, and our point files carry surface fields only.
   - The lead card says what the sources show, where they reach and where they stop; nothing past their reach is guessed.
   Sites: a point file is used only when one of its sites is within 3 km and its run is fresh enough, as on the Event Manager's
   commercial profile (assets/beta-ui.js); otherwise it is named as not used, with the reason, and nothing replaces it.
   Pure functions here (no DOM, no network) so tools/winter-commercial-check.js can run them in Node. */
(function (root) {
  "use strict";
  const H = 3600e3, CM_IN = 2.54;
  /* ECMWF IFS (open data, CC BY 4.0, credited on the page) gives its own precipitation type; same age limit as point-sources.js */
  const SOURCES = [{ file: "nbm", name: "NBM", maxAgeH: 18 }, { file: "hrrr", name: "HRRR", maxAgeH: 10 }, { file: "ifs", name: "ECMWF IFS", maxAgeH: 24 }];
  /* ensemble files, read for their members' 2 m temperature only (parity G2, G2b): NOAA GEFS (31 members, public domain) and
     ECMWF ENS (50 members, CC BY 4.0). `id` is the ensemble's id in the old Temperature tab's recipe (OpsCore.config.winter),
     whose weight it takes. GEFS publishes no snowfall, and none is inferred from precipitation. Not collected, so not pooled:
     ICON EPS, GEM ENS (licences pending) and the RRFS ensemble (off by default in the old recipe) */
  const ENS_SOURCES = [{ file: "gefs", name: "NOAA GEFS", maxAgeH: 18, id: "gfs025" }, { file: "ens", name: "ECMWF ENS", maxAgeH: 24, id: "ecmwf_ifs025" }];
  /* ECMWF type code 12 is freezing drizzle: named apart from freezing rain (ws2, #84), never merged into it */
  const TYPE = { rain: "Rain", snow: "Snow", sleet: "Sleet", freezing_rain: "Freezing rain", freezing: "Freezing rain", mix: "Mix", freezing_drizzle: "Freezing rain/drizzle" }; // NWS says "freezing"
  const NBM_TYPE = [["snow", "ptype_probability_snow"], ["sleet", "ptype_probability_ice_pellets"], ["freezing_rain", "ptype_probability_freezing_rain"], ["rain", "ptype_probability_rain"]];
  const fin = (v) => typeof v === "number" && isFinite(v);
  const kmTo = (w, p) => Math.hypot((w.lat - p.lat) * 111.2, (w.lon - p.lon) * 111.2 * Math.cos((w.lat * Math.PI) / 180));
  const siteNear = (f, w) => (f && f.points || []).find((p) => kmTo(w, p) <= 3);
  const runFresh = (f, maxH, now) => { const i = Date.parse(f && f.cycle), g = Date.parse(f && f.generatedAt); return Number.isFinite(i) && Number.isFinite(g) && now - i <= maxH * H && i <= now && g <= now + 5 * 60e3; };

  /* one point file -> { pay } or { why }. A file not published yet (404) or not answering is "not published yet" / "did not answer" */
  function readSource(s, f, where, P, now) {
    if (!f) return { why: "point file did not answer" };
    if (f.error) return { why: f.httpStatus === 404 ? "point file not published yet" : "point file unavailable" };
    if (!Array.isArray(f.points)) return { why: "point file unreadable" };
    const site = siteNear(f, where);
    if (!site) return { why: "no site within 3 km of this location", notHere: true };
    if (!runFresh(f, s.maxAgeH, now)) return { why: "run older than allowed" };
    const pay = P.fromNoaaPoints(f, { point: site.id, kind: "deterministic" }), bad = pay.error ? [pay.error] : [...(pay.problems || []), ...P.validate(pay, { commercial: true })];
    if (bad.length) return { why: bad[0] };
    return { pay, site };
  }

  /* an ensemble file at the nearest site: its members' values as published (missing members stay missing) */
  function readEns(s, f, where, P, now) {
    if (!f) return { why: "point file did not answer" };
    if (f.error) return { why: f.httpStatus === 404 ? "point file not published yet" : "point file unavailable" };
    if (!Array.isArray(f.points)) return { why: "point file unreadable" };
    const site = siteNear(f, where);
    if (!site) return { why: "no site within 3 km of this location", notHere: true };
    if (!runFresh(f, s.maxAgeH, now)) return { why: "run older than allowed" };
    const pay = P.fromNoaaPoints(f, { point: site.id, kind: "ensemble" });
    if (pay.error) return { why: pay.error };
    if (!pay.members || !pay.members.temperature_2m) return { why: "no member temperatures in the file" };
    return { pay, site };
  }
  /* the old Temperature tab's weighted percentile, as written in OpsCore.stats.weightedQuantile (assets/ops-core.js): members
     without a value are skipped with their weight; the first value whose running weight reaches q (no interpolation) */
  const wq = (vals, ws, q) => { const idx = vals.map((v, i) => i).filter((i) => vals[i] != null).sort((a, b) => vals[a] - vals[b]);
    const tot = idx.reduce((t, i) => t + ws[i], 0); if (!tot) return null; let acc = 0; for (const i of idx) { acc += ws[i]; if (acc / tot >= q) return vals[i]; } return vals[idx[idx.length - 1]]; };

  /* an accumulation as intervals in inches: each hourly value is the hour ending at its time; longer windows as given.
     Snowfall comes in cm, liquid amounts (ice, freezing rain, snow water) in mm */
  function accum(pay, k, per = CM_IN) {
    const f = pay && pay.fields[k]; if (!f) return null;
    const out = [];
    (f.values || []).forEach((v, i) => { if (v != null) { const e = Date.parse(pay.times[i]); out.push({ s: e - H, e, v: v / per }); } });
    (f.intervals || []).forEach((x) => { if (x.v != null) out.push({ s: Date.parse(x.s), e: Date.parse(x.e), v: x.v / per }); });
    return out;
  }
  const MM_IN = 25.4;
  const lastE = (ivs) => (ivs && ivs.length ? Math.max(...ivs.map((x) => x.e)) : null);
  const valueAt = (pay, k, m) => { const f = pay && pay.fields[k], i = f && f.values ? pay.times.indexOf(new Date(m).toISOString()) : -1; return i < 0 ? null : f.values[i]; };

  /* 6-hour blocks on the UTC synoptic hours (00, 06, 12, 18), which NBM and NWS intervals both follow; the first starts now */
  function blocks(now, hours, step = 6) {
    const s0 = Math.floor(now / H) * H, end = s0 + hours * H, out = [];
    let s = s0;
    while (s < end) { const e = Math.min(end, (Math.floor(s / (step * H)) + 1) * step * H); out.push({ s, e }); s = e; }
    return out;
  }

  /* everything the page draws, from the NWS answer (OpsData.loadNWS), the two point files and the NWS axis helpers (OpsCore.nws) */
  function build({ nw, files, where, now, hours = 72, P, N, tz = "UTC", ensFiles = [], ensWeights = { gfs025: 1, ecmwf_ifs025: 1.25 } }) {
    const used = {}, missing = [], notHere = [];
    SOURCES.forEach((s, k) => { const r = readSource(s, files[k], where, P, now); if (r.pay) used[s.file] = { ...r, name: s.name, cycle: files[k].cycle }; else (r.notHere ? notHere : missing).push({ name: s.name, why: r.why }); });
    const nwsOk = !!(nw && nw.ok), grid = nwsOk ? nw.parts.grid : null;
    const nwsIv = (k) => (grid && grid.properties[k] ? N.intervals(grid.properties[k]) : null);
    const nwsSnow = nwsIv("snowfallAmount"), nwsIce = nwsIv("iceAccumulation"), nbmSnow = used.nbm ? accum(used.nbm.pay, "snowfall") : null;
    /* each model's own snow and ice records, only where its file has them (never computed from precipitation): the HRRR's
       ASNOW and FRZR (48 h, high resolution: it leads the first two days), its snow water (WEASD windows), NBM's ice */
    const own = (u, k, per) => (u && u.pay.fields[k] ? accum(u.pay, k, per) : null);
    const hrrrSnow = own(used.hrrr, "snowfall"), hrrrIce = own(used.hrrr, "freezing_rain", MM_IN), hrrrSwe = own(used.hrrr, "snow_water_equivalent", MM_IN), nbmIce = own(used.nbm, "ice_accumulation", MM_IN);
    const tot = (ivs, s, e) => { if (!ivs) return null; const t = N.totalOver(ivs, s, e); return t.covers ? t : { covers: false }; };
    const amounts = blocks(now, hours).map((b) => ({ ...b, nbm: tot(nbmSnow, b.s, b.e), nwsSnow: tot(nwsSnow, b.s, b.e), nwsIce: tot(nwsIce, b.s, b.e),
      hrrrSnow: tot(hrrrSnow, b.s, b.e), hrrrIce: tot(hrrrIce, b.s, b.e), nbmIce: tot(nbmIce, b.s, b.e) }));
    const s0 = amounts.length ? amounts[0].s : now, e0 = amounts.length ? amounts[amounts.length - 1].e : now;
    const total = { s: s0, e: e0, nbm: tot(nbmSnow, s0, e0), nwsSnow: tot(nwsSnow, s0, e0), nwsIce: tot(nwsIce, s0, e0),
      hrrrSnow: tot(hrrrSnow, s0, e0), hrrrIce: tot(hrrrIce, s0, e0), nbmIce: tot(nbmIce, s0, e0) };
    /* the HRRR's own totals from now to the end of its run (or the window), for the lead */
    const hrrrEnd = used.hrrr ? Math.min(e0, Date.parse(used.hrrr.pay.times[used.hrrr.pay.times.length - 1])) : null;
    /* snow by model over the window (D2's parity-safe step, ws0): each model's own snowfall where it publishes one, and its snow
       water where it publishes one. No ratio turns water into depth here: a model that gives only water reads "depth not
       estimated" (heads-up#84 8199694854, pending ChatGPT's answer) */
    const ifsSwe = own(used.ifs, "snow_water_equivalent", MM_IN);
    const hrrrTotal = hrrrEnd && hrrrEnd > s0 ? { s: s0, e: hrrrEnd, snow: tot(hrrrSnow, s0, hrrrEnd), ice: tot(hrrrIce, s0, hrrrEnd), swe: tot(hrrrSwe, s0, hrrrEnd) } : null;
    /* NBM's snowfall percentiles per published 6 h window, as published (never added across windows) */
    const range = (() => {
      if (!used.nbm) return null;
      const f = used.nbm.pay.fields, ks = P.SNOW_PCT.filter((o) => f[o.key] && f[o.key].intervals);
      if (!ks.length) return null;
      const by = new Map();
      ks.forEach((o) => f[o.key].intervals.forEach((x) => { const a = Date.parse(x.s), b = Date.parse(x.e); if (b <= s0 || a >= e0) return;
        const w = by.get(a) || by.set(a, { s: a, e: b, v: {} }).get(a); w.v[o.q] = x.v == null ? null : x.v / CM_IN; }));
      const rows = [...by.values()].sort((x, y) => x.s - y.s);
      return rows.length ? { qs: ks.map((o) => o.q), rows } : null;
    })();
    /* NBM's own published snow odds: the chance of more than 0.1" to 12" of snow in each 6-hour window (00/06/12/18 UTC),
       read exactly as published (OpsPoint.snowOdds: one record per window, never split, summed or averaged). Each cell keeps
       its state apart: a published chance (0% is a real zero), not published for that window, past the end of the run, and
       the window already under way */
    const odds = (() => {
      if (!used.nbm) return null;
      const f = used.nbm.pay.fields, iv = {};
      P.SNOW_ODDS.forEach((o) => { if (f[o.key] && f[o.key].intervals) iv[o.key] = f[o.key].intervals.map((x) => ({ s: Date.parse(x.s), e: Date.parse(x.e), v: x.v })); });
      const r = P.snowOdds(iv, s0, e0); if (!r) return null;
      const last = Date.parse(used.nbm.pay.times[used.nbm.pay.times.length - 1]);
      return { keys: r.keys, rows: r.rows.map((w) => ({ ...w, underway: w.s < now, pastRun: w.s >= last })) };
    })();
    /* day by day (Winter parity G1, heads-up#84 8204094257): the window cut at local midnights. Each source's own snowfall
       (and ice) over the day, never computed from precipitation; a source that doesn't cover the whole day reads n/a. Lows and
       highs: NBM's and the NWS's hourly 2 m temperature over the day's hours, only when every hour is there */
    const days = (() => {
      const key = (m) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(m));
      const out = [];
      for (let m = s0; m < e0; m += H) { const k = key(m), d = out[out.length - 1]; if (d && d.k === k) d.e = m + H; else out.push({ k, s: m, e: m + H }); }
      const nAx = nwsOk ? N.onAxis(nw, Array.from({ length: (e0 - s0) / H }, (_, i) => s0 + i * H)) : null;
      const lohi = (xs) => (xs.length && xs.every(fin) ? { lo: Math.min(...xs), hi: Math.max(...xs) } : null);
      return out.map((d) => {
        const hrs = Array.from({ length: (d.e - d.s) / H }, (_, i) => d.s + i * H);
        const nbmT = used.nbm ? lohi(hrs.map((m) => { const c = valueAt(used.nbm.pay, "temperature_2m", m); return fin(c) ? c * 9 / 5 + 32 : null; })) : null; // instantaneous: the day's own hours, 00:00 to 23:00, like the NWS (ws4, 8204365524)
        const nwsT = nAx && nAx.temperature_2m ? lohi(hrs.map((m) => nAx.temperature_2m[(m - s0) / H])) : null; // state at each hour's start
        return { ...d, whole: key(d.s - H) !== d.k && key(d.e) !== d.k, hrrrSnow: hrrrEnd != null && d.s >= hrrrEnd ? "past" : tot(hrrrSnow, d.s, d.e),
          nbm: tot(nbmSnow, d.s, d.e), nwsSnow: tot(nwsSnow, d.s, d.e), nwsIce: tot(nwsIce, d.s, d.e), nbmT, nwsT };
      });
    })();
    /* temperature spread (parity G2, G2b; heads-up#84 8204094257): the old tab's pool (winter.js pool("temp")): every member of
       every ensemble, each weighted by its ensemble's weight over that ensemble's member count, and at each step the weighted
       10th, 50th and 90th percentile of the members with a value there (missing members are skipped, and counted) */
    const ens = ENS_SOURCES.map((src, k) => {
      const r = readEns(src, ensFiles[k], where, P, now);
      if (!r.pay) return { name: src.name, why: r.why };
      const w = ensWeights[src.id]; if (!(w > 0)) return { name: src.name, why: "not in the recipe" };
      const M = r.pay.members.temperature_2m, at = new Map(r.pay.times.map((t, i) => [Date.parse(t), i]));
      return { name: src.name, cycle: ensFiles[k].cycle, site: r.site, license: r.pay.source.license, attribution: r.pay.source.attribution, total: M.length, w, M, at };
    });
    const pool = (() => {
      const E = ens.filter((x) => x.M), steps = [...new Set(E.flatMap((x) => [...x.at.keys()]))].filter((m) => m > s0 && m <= e0).sort((a, b) => a - b), rows = [];
      steps.forEach((m) => { const vals = [], ws = [], srcs = [];
        E.forEach((x) => { const i = x.at.get(m); if (i == null) return; let any = false;
          x.M.forEach((a) => { const c = a[i]; vals.push(fin(c) ? c * 9 / 5 + 32 : null); ws.push(x.w / x.total); any = any || fin(c); }); if (any) srcs.push(x.name); });
        const n = vals.filter((v) => v != null).length; if (!n) return;
        rows.push({ m, n, total: vals.length, srcs, p10: wq(vals, ws, 0.1), p50: wq(vals, ws, 0.5), p90: wq(vals, ws, 0.9) }); });
      return rows.length ? { rows, used: E.map(({ name, total, w }) => ({ name, total, w })) } : null;
    })();
    ens.forEach((x) => { delete x.M; delete x.at; });
    /* surface temperatures (parity G4): the old "Surface T / Td / wet-bulb" tab blended the deterministic models with equal
       weight (OpsCore.stats.blendSeries' mean). Here the hourly models (HRRR, NBM) are blended the same way at each hour, each
       only where it has a value; ECMWF IFS, 3-hourly, is drawn as its own points rather than joining the mean every third hour;
       the NWS temperature as before. Wet-bulb: the old line was the old provider's derived field, which our files don't carry */
    const sfc = (() => {
      const ms = Array.from({ length: (e0 - s0) / H + 1 }, (_, i) => s0 + i * H), F = (v) => (fin(v) ? v * 9 / 5 + 32 : null);
      const mean = (k) => ms.map((m) => { const xs = [used.hrrr, used.nbm].filter(Boolean).map((u) => F(valueAt(u.pay, k, m))).filter(fin); return xs.length ? xs.reduce((a, c) => a + c, 0) / xs.length : null; });
      const t = mean("temperature_2m"), td = mean("dew_point_2m"), ifs = used.ifs ? ms.map((m) => F(valueAt(used.ifs.pay, "temperature_2m", m))) : null;
      const nAx = nwsOk ? N.onAxis(nw, ms) : null;
      if (!t.some(fin) && !(ifs && ifs.some(fin)) && !(nAx && nAx.temperature_2m.some(fin))) return null;
      const hr = (u) => (u ? Date.parse(u.pay.times[u.pay.times.length - 1]) : null);
      return { ms, t, td, ifs, nws: nAx ? nAx.temperature_2m : null, models: [used.hrrr && { name: "HRRR", e: hr(used.hrrr) }, used.nbm && { name: "NBM", e: hr(used.nbm) }].filter(Boolean) };
    })();
    /* snow per hour (G3): one-hour values only, on the window's hours (hour ending) */
    const rate = (() => {
      const hrs = Array.from({ length: (e0 - s0) / H }, (_, i) => s0 + (i + 1) * H);
      const one = (ivs) => { if (!ivs) return null; const by = new Map(ivs.filter((x) => x.e - x.s === H).map((x) => [x.e, x.v])); return hrs.map((m) => (by.has(m) ? by.get(m) : null)); };
      const series = [hrrrSnow && { name: "HRRR", data: one(hrrrSnow) }, nbmSnow && { name: "NBM", data: one(nbmSnow) }].filter(Boolean);
      return series.length ? { ms: hrs, series } : null;
    })();
    /* type in 3-hour blocks over the next 48 h (the HRRR's reach): the most common type each source shows in the block */
    const ms = (b) => Array.from({ length: (b.e - b.s) / H }, (_, i) => b.s + (i + 1) * H); // model values: the hours ending inside the block
    const starts = (b) => Array.from({ length: (b.e - b.s) / H }, (_, i) => b.s + i * H); // NWS wording is a state over intervals: each hour's start
    const axMs = nwsOk ? blocks(now, 48, 3).flatMap(starts) : [], nwsAx = nwsOk ? N.onAxis(nw, axMs) : null;
    const mode = (xs) => { const c = {}; xs.filter(Boolean).forEach((x) => (c[x] = (c[x] || 0) + 1)); const k = Object.keys(c).sort((a, b) => c[b] - c[a]); return k.length ? k : null; };
    const ptype = blocks(now, 48, 3).map((b) => {
      const hrs = ms(b);
      const nws = nwsAx ? mode(starts(b).map((m) => nwsAx.ptype[axMs.indexOf(m)])) : null;
      const hrrr = used.hrrr ? mode(hrs.map((m) => valueAt(used.hrrr.pay, "ptype", m))) : null;
      /* ECMWF: its type at each step in the block; raw code 12 (freezing drizzle) keeps its own name */
      const ifs = used.ifs ? mode(hrs.map((m) => (valueAt(used.ifs.pay, "ptype_code", m) === 12 ? "freezing_drizzle" : valueAt(used.ifs.pay, "ptype", m)))) : null;
      /* NBM: each type's highest chance in the block (they need not sum to 100); 10% or more is listed, highest first */
      let nbm = null;
      if (used.nbm) {
        const pct = NBM_TYPE.map(([t, k]) => [t, Math.max(-1, ...hrs.map((m) => valueAt(used.nbm.pay, k, m)).filter(fin))]);
        const known = pct.filter(([, v]) => v >= 0);
        nbm = known.length ? known.filter(([, v]) => v >= 10).sort((a, b) => b[1] - a[1]) : null;
      }
      return { ...b, nws, hrrr, ifs, nbm };
    });
    return { used, missing, notHere, odds, nwsOk, nwsReason: nw && !nw.ok ? nw.reason : null, amounts, total, ptype,
      reach: used.hrrr ? Date.parse(used.hrrr.pay.times[used.hrrr.pay.times.length - 1]) : null,
      nwsReach: nwsSnow && nwsSnow.length ? Math.max(...nwsSnow.map((x) => x.e)) : null,
      nbmReach: nbmSnow && nbmSnow.length ? Math.max(...nbmSnow.map((x) => x.e)) : null,
      /* how far each source's snow and its ice amounts reach: a dry headline says no snow, or no ice, only that far (ws4) */
      reachOf: { snow: { nws: lastE(nwsSnow), nbm: lastE(nbmSnow), hrrr: hrrrSnow ? hrrrEnd : null }, ice: { nws: lastE(nwsIce), nbm: lastE(nbmIce), hrrr: hrrrIce ? hrrrEnd : null } },
      hrrrTotal, range, hrrrEnd, days, ens, pool, rate, sfc, ecmwf: !!used.ifs || ens.some((x) => x.total && x.license === "CC-BY-4.0"),
      byModel: [
        used.hrrr && (hrrrSnow || hrrrSwe) && { name: "NOAA HRRR", e: hrrrEnd, snow: hrrrSnow ? (hrrrTotal ? hrrrTotal.snow : null) : undefined, swe: hrrrSwe ? (hrrrTotal ? hrrrTotal.swe : null) : undefined },
        used.nbm && { name: "NOAA NBM", e: e0, snow: total.nbm, swe: undefined },
        used.ifs && ifsSwe && { name: "ECMWF IFS", e: e0, snow: undefined, swe: tot(ifsSwe, s0, e0) }].filter(Boolean) };
  }

  /* the lead: what could stick, how much and when, from what the sources show; plain words on a dry window. Never a tier */
  const SNOW_SHOWN = 0.05, ICE_SHOWN = 0.005; // the table's own rounding: under these a block reads 0 or T
  function lead(r) {
    const hi = (t) => (t && t.covers ? t.upper : null);
    const firstOf = (k, min) => { const b = r.amounts.find((x) => hi(x[k]) != null && hi(x[k]) >= min); return b ? b.s : null; };
    const when = { nwsSnow: firstOf("nwsSnow", SNOW_SHOWN), nwsIce: firstOf("nwsIce", ICE_SHOWN), nbm: firstOf("nbm", SNOW_SHOWN),
      nbmIce: firstOf("nbmIce", ICE_SHOWN), hrrrSnow: firstOf("hrrrSnow", SNOW_SHOWN), hrrrIce: firstOf("hrrrIce", ICE_SHOWN) };
    const peak = (key) => { if (!r.odds) return null; let best = null;
      r.odds.rows.forEach((x) => { const v = !x.pastRun && x.v && x.v[key]; if (typeof v === "number" && (!best || v > best.v)) best = { v, s: x.s, e: x.e }; }); return best; };
    const oddsReach = r.odds ? Math.max(r.total.s, ...r.odds.rows.filter((x) => x.v && !x.pastRun).map((x) => x.e)) : null;
    const all = Object.values(when).filter((x) => x != null), wet = all.length > 0;
    /* how far some source's snow amounts, and some source's ice amounts, reach into the window: "no snow" and "no ice" are said
       only that far, each for its own kind (an NBM snowfall run past the NWS grid says nothing about ice) */
    const far = (o) => { const xs = Object.values(o || {}).filter((x) => x != null && x > r.total.s); return xs.length ? Math.min(Math.max(...xs), r.total.e) : null; };
    const ro = r.reachOf || {}, snowReach = far(ro.snow), iceReach = far(ro.ice);
    const amtReach = snowReach == null && iceReach == null ? null : Math.max(snowReach || 0, iceReach || 0);
    return { wet, when, snowReach, iceReach, amtReach, first: wet ? Math.min(...all) : null,
      measurable: peak("snowfall_probability_gt_0p1in"), inch: peak("snowfall_probability_gt_1in"), oddsReach: oddsReach > r.total.s ? oddsReach : null };
  }

  /* ---- drawing (strings only) ---- */
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const amt = (t, d = 1) => { if (t == null) return "—"; if (!t.covers) return '<span class="msg" title="This run does not cover the whole block">n/a</span>'; const f = (v) => (v < 0.05 && d === 1 ? (v > 0 ? "T" : "0") : v.toFixed(d));
    return t.exact || Math.abs(t.upper - t.lower) < (d === 2 ? 0.005 : 0.05) ? f(t.lower) : `${f(t.lower)}–${f(t.upper)}`; };
  const when = (m, tz, withDay) => new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: withDay ? "short" : undefined, hour: "numeric" }).format(new Date(m));
  const day = (m, tz) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(m));
  const zone = (m, tz) => { try { return new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date(m)).find((x) => x.type === "timeZoneName").value; } catch (e) { return tz; } };
  const span = (b, tz) => `${when(b.s, tz, true)} – ${when(b.e, tz, day(b.s, tz) !== day(b.e, tz))}`;
  const NA = (what, why, head = "Not in our data yet.") => /* a plain data-availability label (Brad, #261 preview), never "plan" */ `<p class="msg unavail"><b>${head}</b> ${esc(what)} ${esc(why)}</p>`;
  const NOT_AVAILABLE = {
    odds: NA("Snow odds (chance of 1\", 4\" and more).", "NOAA NBM's own snow odds are being added to our point files. The free ensemble files carry no snowfall, and we never turn rain amounts into snow.", "Not available yet."),
    profiles: NA("Upper-air temperature profiles and the profile type.", "Our point files carry surface fields only."),
  };
  const pct = (v) => (v == null ? "—" : v > 0 && v < 1 ? "<1%" : `${Math.round(v)}%`);
  const inchTxt = (t, d = 1) => { if (!t || !t.covers) return null; const f = (v) => (v < SNOW_SHOWN && d === 1 ? (v > 0 ? "a trace" : "0") : v.toFixed(d) + '"');
    return t.exact || Math.abs(t.upper - t.lower) < (d === 2 ? 0.005 : 0.05) ? f(t.lower) : `${f(t.lower)}–${f(t.upper)}`; };

  /* the lead card: what could stick, how much and when; then what each source covers. Model guidance and the official NWS
     forecast are named separately, never blended */
  function leadHtml(r, tz) {
    const L = lead(r), at = (m) => `${when(m, tz, true)} ${esc(zone(m, tz))}`, out = [], cover = [];
    const ns = inchTxt(r.total.nwsSnow), ni = inchTxt(r.total.nwsIce, 2), nb = r.used.nbm ? inchTxt(r.total.nbm) : null;
    const winTxt = `${span(r.total, tz)} ${esc(zone(r.total.s, tz))}`;
    /* never an all-clear past what the sources cover: "no snow" and "no ice" are each said only through the furthest reach of a
       source with amounts of that kind (ws4, #84 8198526761 and 8198725944) */
    const W = L.when, e = r.total.e;
    /* when each kind starts, by source: sources starting in the same block share one entry, each still named (ws4, 8199470130),
       the official NWS apart from model guidance. In time order, the HRRR first at a tie */
    const st = [["snow", W.hrrrSnow, "HRRR"], ["freezing rain", W.hrrrIce, "HRRR"], ["snow", W.nwsSnow, "NWS"], ["ice", W.nwsIce, "NWS"], ["snow", W.nbm, "NBM"], ["ice", W.nbmIce, "NBM"]]
      .filter(([, t]) => t != null).reduce((acc, [k, t, n]) => { const g = acc.find((x) => x.k === k && x.t === t) || (acc.push({ k, t, n: [] }), acc[acc.length - 1]); g.n.push(n); return acc; }, []).sort((x, y) => x.t - y.t); // by time; at the same time the HRRR stays first
    const starts = st.map((g) => { const off = g.n.includes("NWS"), gd = g.n.filter((n) => n !== "NWS");
      return `${g.k} from ${at(g.t)} (${[off ? "NWS" : "", gd.length ? `${gd.join(" and ")} guidance` : ""].filter(Boolean).join("; ")})`; });
    if (!L.wet) {
      const S = L.snowReach, I = L.iceReach;
      if (S == null && I == null) out.push(`<p class="wc-lead" data-lead="none"><b>No source covers this window</b> (${winTxt}): there are no snow or ice amounts to read, so nothing is said either way.</p>`);
      else if (S >= e && I >= e) out.push(`<p class="wc-lead" data-lead="dry"><b>No snow or ice amounts are forecast in this window</b> (${winTxt}).</p>`);
      else {
        let txt;
        if (S != null && I != null) {
          const lo = Math.min(S, I), hi = Math.max(S, I), hk = S > I ? "snow" : "ice", lk = S > I ? "ice" : "snow";
          txt = `<b>No snow or ice amounts are forecast ${lo >= e ? "in this window" : `through ${at(lo)}`}</b>`
            + (hi === lo ? "; after that, no source covers this window"
              : hi >= e ? `; after that, no ${hk} through the end of the window, and no source has ${lk} amounts`
              : `; after that, no ${hk} through ${at(hi)}, and no source has ${lk} amounts; after ${at(hi)}, no source covers this window`);
        } else {
          const k = S != null ? "snow" : "ice", o = S != null ? "ice" : "snow", R = S != null ? S : I;
          txt = `<b>No ${k} amounts are forecast ${R >= e ? "in this window" : `through ${at(R)}`}</b>; no source has ${o} amounts${R < e ? `, and after ${at(R)} no source covers this window` : ""}`;
        }
        out.push(`<p class="wc-lead" data-lead="dry-partial">${txt} (${winTxt}).</p>`);
      }
    } else if (W.nwsSnow == null && W.nwsIce == null) {
      /* only model guidance shows snow or ice: the headline names the models, never the forecast */
      const g = [["HRRR", W.hrrrSnow, W.hrrrIce], ["NBM", W.nbm, W.nbmIce]].filter(([, a, b]) => a != null || b != null);
      const sn = g.some(([, a]) => a != null), ic = g.some(([, , b]) => b != null), kinds = sn && ic ? "Snow and ice show" : sn ? "Snow shows" : "Ice shows";
      const nwsTxt = r.nwsOk && r.nwsReach ? `none in the official NWS forecast${r.nwsReach < e ? ` through ${at(r.nwsReach)}` : ""}` : "the official NWS forecast isn't available";
      out.push(`<p class="wc-lead" data-lead="wet-guidance"><b>${kinds} in ${g.map(([n]) => n).join(" and ")} guidance in this window</b> (${winTxt}): ${starts.join("; ")}; ${nwsTxt}.</p>`);
    } else out.push(`<p class="wc-lead" data-lead="wet"><b>Snow or ice is forecast in this window</b> (${winTxt}): ${starts.join("; ")}.</p>`);
    /* the HRRR (3 km) leads the first 48 hours (Brad): its own snowfall, freezing rain and snow water, through its run */
    const T = r.hrrrTotal, hu = r.used.hrrr && r.used.hrrr.pay.fields;
    const hl = T && hu ? [hu.snowfall ? `snow ${inchTxt(T.snow) || "not covered"}` : "", hu.freezing_rain ? `freezing rain ${inchTxt(T.ice, 2) || "not covered"}` : "",
      hu.snow_water_equivalent ? `snow water ${inchTxt(T.swe, 2) || "not covered"} (melted)` : ""].filter(Boolean) : [];
    const amts = hl.length ? [`<li><b>NOAA HRRR</b> (3 km, high-resolution guidance; leads the first 48 hours) through ${at(T.e)}: ${hl.join(", ")}.</li>`] : [];
    amts.push(!r.nwsOk ? `<li><b>Official NWS forecast:</b> not available (${esc(r.nwsReason || "no answer")}).</li>`
      : r.nwsReach == null ? `<li><b>Official NWS forecast:</b> no snow or ice amounts came back for this window.</li>` // the answer came, its amount grid didn't
      : `<li><b>Official NWS forecast:</b> snow ${ns || "not covered"}, ice ${ni || "not covered"}.</li>`);
    if (r.used.nbm) amts.push(`<li><b>NOAA NBM snowfall</b> (model guidance, its own snow): ${nb || "not covered for the whole window"}${r.used.nbm.pay.fields.ice_accumulation ? `; NBM ice ${inchTxt(r.total.nbmIce, 2) || "not covered for the whole window"}` : ""}.</li>`);
    const ifsM = (r.byModel || []).find((m) => m.name === "ECMWF IFS");
    if (ifsM) amts.push(`<li><b>ECMWF IFS snow water</b> (model guidance, melted): ${inchTxt(ifsM.swe, 2) || "not covered for the whole window"}; snowfall not estimated from snow water.</li>`);
    /* no chance anywhere: said once for every period, not pinned to the first one */
    if (L.measurable && !L.measurable.v && (!L.inch || !L.inch.v)) amts.push(`<li><b>NBM snow odds:</b> 0% for more than 0.1" in every published period.</li>`);
    else if (L.measurable || L.inch) amts.push(`<li><b>NBM snow odds</b>, highest single 6-hour period: ${[L.measurable ? `more than 0.1" ${pct(L.measurable.v)} ${span(L.measurable, tz)}` : "", L.inch ? `more than 1" ${pct(L.inch.v)} ${span(L.inch, tz)}` : ""].filter(Boolean).join("; ")}.</li>`);
    out.push(`<ul class="wc-lead-amts">${amts.join("")}</ul>`);
    if (r.nwsOk) cover.push(r.nwsReach ? `NWS amounts through ${at(Math.min(r.nwsReach, r.total.e))}` : "NWS amounts: none came back");
    if (r.used.nbm) cover.push(`NBM snowfall through ${r.nbmReach ? at(Math.min(r.nbmReach, r.total.e)) : "—"}`, L.oddsReach ? `NBM snow odds through ${at(Math.min(L.oddsReach, r.total.e))}` : "NBM snow odds: none in this run");
    if (r.used.hrrr) cover.push(`HRRR ${hl.length ? "amounts and type" : "type"} through ${at(Math.min(r.reach, r.total.e))}`);
    if (r.used.ifs) cover.push(`ECMWF type through ${at(Math.min(Date.parse(r.used.ifs.pay.times[r.used.ifs.pay.times.length - 1]), r.ptype.length ? r.ptype[r.ptype.length - 1].e : r.total.e))}`);
    const gaps = [...r.missing.map((m) => `${m.name}: ${m.why}`), ...r.notHere.map((m) => `${m.name}: no site near here`)];
    out.push(`<p class="wr-note" data-lead-cover><b>Covered:</b> ${cover.length ? cover.join(" · ") : "nothing in this window"}.${gaps.length ? ` <b>Not used:</b> ${esc(gaps.join("; "))}.` : ""} Nothing past a source's reach is guessed.</p>`);
    out.push(`<p class="wr-note">Forecast snowfall before melting, not snow depth. Whether it sticks on pavement versus grass isn't judged yet: surface and ground temperatures are still being wired.</p>`);
    return out.join("");
  }

  /* snow columns, then ice columns, each with the HRRR (high resolution, 48 h) first, then the NBM, then the official NWS. A model
     column appears only when its file carries that record; blocks past the HRRR run say so */
  function amountsHtml(r, tz, opt = {}) {
    const hu = r.used.hrrr ? r.used.hrrr.pay.fields : {}, nu = r.used.nbm ? r.used.nbm.pay.fields : {};
    const past = (b) => r.hrrrEnd != null && b.s >= r.hrrrEnd;
    const G = "model guidance, not the official forecast", O = "Official NWS forecast";
    const cols = [
      hu.snowfall && { th: `<th title="NOAA HRRR snowfall (3 km): ${G}">HRRR snow (in)</th>`, td: (b) => (past(b) ? '<span class="msg">past the run</span>' : amt(b.hrrrSnow)) },
      r.used.nbm && { th: `<th title="NOAA NBM snowfall: ${G}">NBM snow (in)</th>`, td: (b) => amt(b.nbm) },
      { th: `<th title="${O}">NWS snow (in)</th>`, td: (b) => amt(b.nwsSnow) },
      hu.freezing_rain && { th: `<th title="NOAA HRRR freezing rain (3 km): ${G}">HRRR freezing rain (in)</th>`, td: (b) => (past(b) ? '<span class="msg">past the run</span>' : amt(b.hrrrIce, 2)) },
      nu.ice_accumulation && { th: `<th title="NOAA NBM ice accumulation: ${G}">NBM ice (in)</th>`, td: (b) => amt(b.nbmIce, 2) },
      { th: `<th title="${O}">NWS ice (in)</th>`, td: (b) => amt(b.nwsIce, 2) }].filter(Boolean);
    const row = (b, label) => `<tr${label ? ' class="total"' : ""}><td>${label || span(b, tz)}</td>${cols.map((c) => `<td>${c.td(b)}</td>`).join("")}</tr>`;
    const models = [hu.snowfall || hu.freezing_rain ? "the HRRR's own snowfall and freezing rain (high resolution, its 48-hour run)" : "", r.used.nbm ? "NOAA NBM's own snowfall" + (nu.ice_accumulation ? " and ice" : "") : ""].filter(Boolean);
    return `<div class="section-title">Snow and ice amounts</div><p class="section-sub">The official NWS forecast${models.length ? ` beside ${models.join(" and ")} (model guidance, shown separately and never blended)` : ""}. A range means an interval crosses the block's edge. T = a trace.</p>`
      + `<div class="tablewrap"><table class="wc-amounts"><thead><tr><th>Hours (${esc(zone(r.total.s, tz))})</th>${cols.map((c) => c.th).join("")}</tr></thead><tbody>${r.amounts.map((b) => row(b)).join("")}${row(r.total, "<b>Whole window</b>")}</tbody></table></div>`
      + snowWaterHtml(r, tz, opt) + rangeHtml(r, tz);
  }
  /* each model's own snowfall beside its snow water (melted), for the window or the model's run. undefined = the model
     publishes no such record; a model with water but no snowfall of its own gets no depth from it.
     D2 (owner decision, heads-up#84 8203621153; science 8203591979): published snowfall and odds lead; 10:1 is an optional, labelled scenario
     only, off until the reader turns it on (opt.ten), never a headline or a default; no 7:1 on this profile; Kuchera waits
     for the HRRR profiles */
  const TEN = 10, scale = (t, k) => ({ ...t, lower: t.lower * k, upper: t.upper * k });
  function snowWaterHtml(r, tz, opt = {}) {
    const B = r.byModel || []; if (!B.length || !B.some((m) => m.swe !== undefined)) return "";
    const thru = (m) => (m.e < r.total.e ? ` <span class="msg">(through ${when(m.e, tz, true)} ${esc(zone(m.e, tz))})</span>` : "");
    const snow = (m) => (m.snow === undefined ? (m.swe !== undefined ? '<span class="msg">none published; not estimated from snow water</span>' : '<span class="msg">not published</span>') : amt(m.snow));
    const swe = (m) => (m.swe === undefined ? '<span class="msg">not published</span>' : amt(m.swe, 2));
    const ten = (m) => (m.swe === undefined ? '<span class="msg">no snow water</span>' : m.swe == null || !m.swe.covers ? amt(m.swe) : amt(scale(m.swe, TEN)));
    const on = !!opt.ten;
    const toggle = `<p class="wc-ten-opt"><label><input type="checkbox" class="wc-ten"${on ? " checked" : ""}> Show a 10:1 scenario from snow water (optional)</label></p>`;
    const tenNote = on ? `<p class="msg wc-ten-note">10:1 scenario: snow water × ${TEN}, a fixed what-if, not a forecast of snow depth. Real snow-to-liquid ratios vary a lot from storm to storm; the published snowfall above and the NBM odds are the forecast. Not ground or road accumulation.</p>` : "";
    return `<div class="section-title" style="margin-top:14px">Snow by model: its own snowfall and snow water</div><p class="section-sub">Each model's own snowfall where it publishes one, beside its snow water (melted), for this window or to the end of its run. Model guidance, not the official forecast. Snowfall is shown only where a model publishes its own; snow water is never made into a snowfall forecast.</p>`
      + `<div class="tablewrap strip-scroll"><table class="wc-swe"><thead><tr><th>Model</th><th>Its own snowfall (in)</th><th>Snow water, melted (in)</th>${on ? "<th>10:1 scenario (in)</th>" : ""}</tr></thead><tbody>${B.map((m) => `<tr><td>${m.name}${thru(m)}</td><td>${snow(m)}</td><td>${swe(m)}</td>${on ? `<td>${ten(m)}</td>` : ""}</tr>`).join("")}</tbody></table></div>` + toggle + tenNote;
  }
  /* day by day: the personal page's daily table, from each source's own amounts (G1) */
  function dailyHtml(r, tz) {
    const D = r.days || []; if (!D.length) return "";
    const hu = r.used.hrrr ? r.used.hrrr.pay.fields : {};
    const day = (d) => new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric" }).format(new Date(d.s));
    const hrs = (d) => (d.whole ? "All day" : `${when(d.s, tz)}–${when(d.e, tz)}`);
    const deg = (t, k) => (t ? `${Math.round(t[k])}°` : '<span class="msg">—</span>');
    const cols = [
      hu.snowfall && ["HRRR snow (in)", (d) => (d.hrrrSnow === "past" ? '<span class="msg">past the run</span>' : amt(d.hrrrSnow))],
      r.used.nbm && ["NBM snow (in)", (d) => amt(d.nbm)],
      ["NWS snow (in)", (d) => amt(d.nwsSnow)], ["NWS ice (in)", (d) => amt(d.nwsIce, 2)],
      r.used.nbm && ["NBM low · high", (d) => `<span class="lo">${deg(d.nbmT, "lo")}</span> · <span class="hi">${deg(d.nbmT, "hi")}</span>`],
      r.nwsOk && ["NWS low · high", (d) => `<span class="lo">${deg(d.nwsT, "lo")}</span> · <span class="hi">${deg(d.nwsT, "hi")}</span>`]].filter(Boolean);
    return `<thead><tr><th>Day</th><th>Hours (${esc(zone(D[0].s, tz))})</th>${cols.map(([h]) => `<th>${h}</th>`).join("")}</tr></thead><tbody>`
      + D.map((d) => `<tr><td>${day(d)}</td><td>${hrs(d)}</td>${cols.map(([, f]) => `<td>${f(d)}</td>`).join("")}</tr>`).join("") + "</tbody>";
  }
  /* the temperature chart's datasets and labels (drawn by winter.js with Chart.js), or null with no ensemble */
  function tempChart(r, tz) {
    const X = r.pool; if (!X) return null;
    const hr = (m) => +new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(new Date(m)) % 24;
    const all = X.used.map((u) => u.name), name = all.join(" + ");
    /* which ensembles reach which steps: one that stops early is said, never hidden */
    const thin = X.rows.filter((w) => w.srcs.length < all.length), last = X.rows[X.rows.length - 1];
    const reach = thin.length ? ` From ${when(thin[0].m, tz, true)} only ${thin[0].srcs.join(" + ")} ${thin[0].srcs.length === 1 ? "has" : "have"} values.` : "";
    const wts = X.used.map((u) => `${u.name} ${u.total} members, weight ${u.w}`).join("; ");
    return { name, members: X.used.map((u) => `${u.name} (${u.total})`).join(" + "), labels: X.rows.map((w) => when(w.m, tz, true)), hours: X.rows.map((w) => hr(w.m)),
      p10: X.rows.map((w) => w.p10), p50: X.rows.map((w) => w.p50), p90: X.rows.map((w) => w.p90), n: X.rows.map((w) => w.n),
      sub: `The 10th, 50th and 90th percentile of 2 m temperature at each step, pooled across ${name} (${wts}; each member weighs its ensemble's weight over its member count, the recipe the earlier page used), from the members with a value at that step. The dashed line is 32°F. Model guidance, not the official forecast.${reach} ICON and GEM ensembles aren't in our data.`,
      short: X.rows.filter((w) => w.n < w.total && w.srcs.length === all.length).length, last: last && last.m };
  }
  /* "Snow per hour" (parity G3): each model's own snowfall in each hour it publishes as a one-hour value (HRRR ASNOW, NBM
     ASNOW), never a longer window split into hours and never computed from precipitation; a line stops where hourly values
     stop. The personal tab showed the ensemble median and 90th percentile; these are deterministic models, side by side */
  function rateChart(r, tz) {
    const R = r.rate; if (!R || !R.series.some((x) => x.data.some(fin))) return null;
    const hr = (m) => +new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(new Date(m)) % 24;
    const ends = R.series.map((x) => { let j = -1; x.data.forEach((v, i) => { if (fin(v)) j = i; }); return j < 0 ? null : `${x.name} through ${when(R.ms[j], tz, true)}`; }).filter(Boolean);
    return { labels: R.ms.map((m) => when(m, tz, true)), hours: R.ms.map((m) => hr(m)), series: R.series.filter((x) => x.data.some(fin)),
      sub: `Each model's own snowfall in each hour (the hour ending at the time shown), where it publishes one-hour values: ${ends.join("; ")}. Longer windows aren't split into hours, and nothing is computed from precipitation. Model guidance, side by side and never blended; the official NWS amounts are in the table below. (The earlier page showed the ensemble median and 90th percentile here; no ensemble snowfall is in our data.)` };
  }
  /* the surface chart (G4): datasets and labels for winter.js */
  function sfcChart(r, tz) {
    const S = r.sfc; if (!S) return null;
    const hr = (m) => +new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(new Date(m)) % 24;
    const thru = S.models.filter((x) => x.e != null && x.e < S.ms[S.ms.length - 1]).map((x) => `${x.name} through ${when(x.e, tz, true)}`);
    const names = S.models.map((x) => x.name).join(" and ");
    return { labels: S.ms.map((m) => when(m, tz, true)), hours: S.ms.map((m) => hr(m)), t: S.t, td: S.td, ifs: S.ifs && S.ifs.some(fin) ? S.ifs : null, nws: S.nws && S.nws.some(fin) ? S.nws : null,
      sub: `${names ? `Temperature and dew point: the mean of ${names} at each hour (equal weight, each where it has a value${thru.length ? `; ${thru.join(", ")}` : ""}), as the earlier page blended its models.` : ""}${S.ifs ? " ECMWF IFS temperature as its own points (3-hourly)." : ""}${S.nws ? " The NWS temperature dashed." : ""} The dashed blue line is 32°F. Wet-bulb isn't drawn yet: our files carry no wet-bulb, and how to compute one hasn't been decided. Model guidance beside the official forecast, never blended with it.` };
  }
  /* changes since the last load (parity G5): the earlier page snapshotted whole calendar days only (a sliding "next 72 hours"
     covers different hours every load) and compared them with OpsCore.changes.diff. Here each whole local day keeps each
     source's own snowfall when it is a single figure (a range, where an interval crosses midnight, isn't compared); the
     reporting step is the earlier page's 0.5" for snowfall amounts (its "median" row). Stored apart from the personal page's */
  const CHANGE_SPEC = [["nws", "NWS snow"], ["nbm", "NBM snow"], ["hrrr", "HRRR snow"]].map(([k, label]) => ({ k, label, min: 0.5, fmt: (v) => `${v.toFixed(1)}"` }));
  function changeSnap(r, tz) {
    const one = (t) => (t && t.covers && (t.exact || Math.abs(t.upper - t.lower) < 1e-9) ? t.lower : null), rows = {};
    (r.days || []).filter((d) => d.whole).forEach((d) => {
      const v = { nws: one(d.nwsSnow), nbm: one(d.nbm), hrrr: d.hrrrSnow === "past" ? null : one(d.hrrrSnow) };
      rows[d.k] = { label: new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric" }).format(new Date(d.s)), win: `${d.s}-${d.e}`,
        contrib: Object.keys(v).filter((k) => v[k] != null), ...v };
    });
    return { cfg: "winter-commercial-1", rows };
  }
  const CHANGE_NAMES = { nws: "the NWS forecast", nbm: "NOAA NBM", hrrr: "NOAA HRRR" };
  const DAILY_SUB = "Each source's own snowfall and ice for each day of the window (or the part of it inside the window), never computed from precipitation; model guidance beside the official NWS forecast, never blended. n/a: the source doesn't cover the whole day. Lows and highs from the hourly 2 m temperature, shown only when every hour is there.";
  /* NBM's snowfall range: its own 10th, 50th and 90th percentile in each published 6-hour period, as published */
  function rangeHtml(r, tz) {
    const R = r.range; if (!R) return "";
    const q = (v) => (v == null ? '<span class="msg">not published</span>' : v < SNOW_SHOWN ? (v > 0 ? "T" : "0") : v.toFixed(1));
    const ord = { 10: "10th", 50: "50th", 90: "90th" };
    return `<div class="section-title" style="margin-top:14px">NBM snowfall range per 6-hour period</div><p class="section-sub">NOAA NBM's own 10th, 50th and 90th percentile of its snowfall in each period, as published (model guidance, through its 54-hour mark). Each period stands alone: never added together. T = a trace.</p>`
      + `<div class="tablewrap strip-scroll"><table class="wc-range"><thead><tr><th>6-hour period (${esc(zone(R.rows[0].s, tz))})</th>${R.qs.map((x) => `<th>${ord[x]} (in)</th>`).join("")}</tr></thead><tbody>${R.rows.map((w) => `<tr><td>${span(w, tz)}</td>${R.qs.map((x) => `<td>${q(w.v[x])}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  }
  function ptypeHtml(r, tz) {
    const t = (k) => (k ? k.map((x) => TYPE[x] || x).join(" / ") : "—");
    const nbm = (xs) => (xs == null ? "—" : xs.length ? xs.map(([k, v]) => `${TYPE[k]} ${Math.round(v)}%`).join(" · ") : '<span class="msg">none 10%+</span>');
    const rows = r.ptype.map((b) => `<tr><td>${span(b, tz)}</td><td>${t(b.nws)}</td>${r.used.hrrr ? `<td>${r.reach && b.s >= r.reach ? '<span class="msg">past the run</span>' : t(b.hrrr)}</td>` : ""}${r.used.ifs ? `<td>${t(b.ifs)}</td>` : ""}${r.used.nbm ? `<td>${nbm(b.nbm)}</td>` : ""}</tr>`).join("");
    const what = [r.used.hrrr ? "the HRRR's own type" : "", r.used.ifs ? "ECMWF's own type (its code 12, freezing drizzle, reads \"Freezing rain/drizzle\")" : "", r.used.nbm ? "the NBM's chance of each type falling (they need not add to 100)" : ""].filter(Boolean);
    return `<div class="section-title">Precipitation type</div><p class="section-sub">Next 48 hours in 3-hour blocks: NWS wording${what.length ? `, ${what.join(", ")}` : ""}.</p>`
      + `<div class="tablewrap"><table class="wc-ptype"><thead><tr><th>Hours (${esc(zone(r.total.s, tz))})</th><th>NWS</th>${r.used.hrrr ? "<th>HRRR type</th>" : ""}${r.used.ifs ? "<th>ECMWF type</th>" : ""}${r.used.nbm ? "<th>NBM chance</th>" : ""}</tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  /* the snow odds card: null when the NBM file has none (the page keeps its "not available yet" note). Columns: more than
     0.1", 1", 2", 4" and 6"; 8" to 12" only when a window gives one of them a chance */
  const ODDS_LABEL = { "0p1in": '0.1"', "1in": '1"', "2in": '2"', "4in": '4"', "6in": '6"', "8in": '8"', "10in": '10"', "12in": '12"' };
  function oddsHtml(r, tz) {
    if (!r.odds || !r.odds.rows.length) return null;
    const big = new Set(["snowfall_probability_gt_8in", "snowfall_probability_gt_10in", "snowfall_probability_gt_12in"]);
    const keys = r.odds.keys.filter((o) => !big.has(o.key) || r.odds.rows.some((w) => w.v && w.v[o.key] > 0));
    const cell = (w, k) => w.pastRun ? '<td class="msg">past the run</td>' : !w.v || w.v[k] == null ? '<td class="msg" title="NBM did not publish this window">not published</td>' : `<td>${Math.round(w.v[k])}%</td>`;
    /* a window with nothing published in any column (or past the run) says so once across the row, so the words don't set
       every column's width on a phone; a window with some values keeps each cell's own state */
    const whole = (w) => w.pastRun ? "past the run" : !w.v || keys.every((o) => w.v[o.key] == null) ? "not published" : null;
    const rows = r.odds.rows.map((w) => `<tr><td>${span(w, tz)}${w.underway ? ' <span class="msg">(under way)</span>' : ""}</td>${whole(w) ? `<td class="msg" colspan="${keys.length}"${w.pastRun ? "" : ' title="NBM did not publish this window"'}>${whole(w)}</td>` : keys.map((o) => cell(w, o.key)).join("")}</tr>`).join("");
    /* rows for the page's own <table id="odds"> (already in a .tablewrap) */
    return `<thead><tr><th>6-hour window (${esc(zone(r.odds.rows[0].s, tz))})</th>${keys.map((o) => `<th>More than ${ODDS_LABEL[o.key.replace("snowfall_probability_gt_", "")]}</th>`).join("")}</tr></thead><tbody>${rows}</tbody>`;
  }
  const ODDS_SUB = "NOAA NBM's own published chance of more than each amount of snow in each 6-hour window: model guidance, not the official forecast. 0% is NBM's own zero; \"not published\" means NBM gave no value for that window.";

  function sourcesHtml(r) {
    const iso = (c) => `${String(c).slice(0, 13).replace("T", " ")}Z`;
    const used = [r.nwsOk ? "<li><b>NWS forecast grid</b> · official · NOAA/NWS (public domain)</li>" : `<li><b>NWS forecast grid</b>: not available (${esc(r.nwsReason || "no answer")})</li>`,
      /* each file's own licence: NOAA public domain; ECMWF open data under CC BY 4.0, credited with its attribution */
      ...Object.values(r.used).map((u) => `<li><b>${u.name}</b> run ${iso(u.cycle)} · site ${esc(u.site.name || u.site.id)} · ${u.pay.source.license === "CC-BY-4.0" ? `${esc(u.pay.source.attribution || "© ECMWF")} · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">licence</a>` : "NOAA (public domain)"}</li>`)];
    const not = r.missing.map((m) => `<li><b>${m.name}</b>: not used (${esc(m.why)})</li>`);
    (r.ens || []).forEach((x) => used.push(x.total ? `<li><b>${x.name}</b> run ${iso(x.cycle)} · site ${esc(x.site.name || x.site.id)} · ${x.total} members, 2 m temperature only · ${x.license === "CC-BY-4.0" ? `${esc(x.attribution || "© ECMWF")} · <a href="https://creativecommons.org/licenses/by/4.0/" rel="noopener">licence</a>` : "NOAA (public domain)"}</li>` : `<li><b>${x.name}</b>: not used (${esc(x.why)})</li>`));
    const here = r.notHere.length ? [`<li class="msg">${r.notHere.map((m) => m.name).join(", ")}: no site near this location; the NWS forecast covers it.</li>`] : [];
    return `<div class="section-title">Sources (commercial profile)</div><ul class="wc-sources">${[...used, ...not, ...here].join("")}</ul>`
      + `<p class="msg" style="margin:6px 0 0">No Open-Meteo request is made on this profile. A source that isn't available is named, never replaced from another provider.</p>`;
  }

  const WinterCommercial = { SOURCES, siteNear, runFresh, readSource, accum, blocks, build, ENS_SOURCES, amountsHtml, dailyHtml, DAILY_SUB, tempChart, rateChart, sfcChart, changeSnap, CHANGE_SPEC, CHANGE_NAMES, ptypeHtml, oddsHtml, ODDS_SUB, lead, leadHtml, sourcesHtml, NOT_AVAILABLE };
  if (typeof module !== "undefined" && module.exports) module.exports = WinterCommercial;
  root.WinterCommercial = WinterCommercial;
})(typeof window !== "undefined" ? window : globalThis);
