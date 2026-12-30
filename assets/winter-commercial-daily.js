/* Winter on the commercial data profile: the day-by-day temperatures and the temperature chart from our own ensemble
   point files (feeds/points/gefs-sites.json, NOAA GEFS, 31 members; feeds/points/ens-sites.json, ECMWF ENS, 50 members),
   in place of the Open-Meteo ensembles the personal profile uses. No Open-Meteo request and no other provider.
   - Weights: each system at today's Winter weight (assets/ops-core.js config.winter; the page passes them in), shared
     equally by its members, as on the personal profile, so member count never decides. No new weighting.
   - Times: the files' own steps (3-hourly here; ECMWF ENS goes 6-hourly after 144 h). Nothing is filled between steps, so
     a day's low or high is the lowest or highest of those samples and can miss the true one by a degree or two; the page
     says so.
   - Missing values stay missing: a member with no value at a step is left out of that step (and out of the denominator),
     and a member with a gap inside a day is left out of that day's low and high, counted, never filled.
   - A file is used only when one of its sites is within 3 km of the location and its run is fresh enough, as everywhere
     on the commercial profile (assets/point-sources.js has the same ages); otherwise it is named with the reason.
   Snowfall is not here: the free ensemble files carry none, and it is never made from precipitation.
   Pure: no DOM, no fetch, so tests/winter-commercial-daily.test.js runs it in Node. */
(function (root) {
  "use strict";
  const H = 3600e3;
  /* the systems, by their Winter config ids (weights come from config.winter, not from here) */
  const SOURCES = [
    { file: "gefs", id: "gfs025", name: "GEFS", maxAgeH: 30 },
    { file: "ens", id: "ecmwf_ifs025", name: "ECMWF ENS", maxAgeH: 24 },
  ];
  const fin = (x) => typeof x === "number" && Number.isFinite(x);
  const km = (a, b) => Math.hypot((a.lat - b.lat) * 111.2, (a.lon - b.lon) * 111.2 * Math.cos((a.lat * Math.PI) / 180));
  const siteNear = (f, w) => (f && Array.isArray(f.points) ? f.points : []).find((p) => fin(p.lat) && fin(p.lon) && km(w, p) <= 3) || null;
  const runFresh = (f, maxH, now) => { const i = Date.parse(f && f.cycle), g = Date.parse(f && f.generatedAt); return Number.isFinite(i) && Number.isFinite(g) && now - i <= maxH * H && i <= now && g <= now + 5 * 60e3; };
  const toF = { "°C": (c) => c * 9 / 5 + 32, C: (c) => c * 9 / 5 + 32, degC: (c) => c * 9 / 5 + 32, "°F": (f) => f, F: (f) => f, degF: (f) => f, K: (k) => (k - 273.15) * 9 / 5 + 32 };

  /* the personal profile's own weighted quantile (assets/ops-core.js stats.weightedQuantile: missing values left out, no
     interpolation), so both profiles read members the same way */
  const core = () => root.OpsCore || (typeof require === "function" ? require("./ops-core.js") : null);
  const wq = (vals, ws, q) => core().stats.weightedQuantile(vals, ws, q);

  /* one system's file -> { members: [{ key, w, v: Map(ms -> °F) }], cycle } or { why }. weight: the system's Winter weight */
  function readSystem(s, f, where, weight, now) {
    if (!f) return { why: "point file did not answer" };
    if (f.error) return { why: f.httpStatus === 404 ? "point file not published yet" : "point file unavailable" };
    if (!Array.isArray(f.points) || !Array.isArray(f.times)) return { why: "point file unreadable" };
    const site = siteNear(f, where);
    if (!site) return { why: "no site within 3 km of this location", notHere: true };
    if (f.sample) return { why: "sample run, not current" }; // as assets/point-sources.js: a sample file is never shown as a forecast
    if (!runFresh(f, s.maxAgeH, now)) return { why: "run older than allowed" };
    const conv = toF[(f.units && f.units.temperature_2m) || ""];
    if (!conv) return { why: `temperature in unexpected units (${(f.units && f.units.temperature_2m) || "none given"})` };
    if (!(weight > 0)) return { why: "not weighted in Winter" };
    const ms = f.times.map(Date.parse), keys = Object.keys(site.members || {}).filter((k) => site.members[k] && site.members[k].hourly && Array.isArray(site.members[k].hourly.temperature_2m));
    if (!keys.length) return { why: "no member temperatures in this run" };
    const members = keys.map((key) => { const a = site.members[key].hourly.temperature_2m, v = new Map();
      ms.forEach((m, i) => { if (Number.isFinite(m) && fin(a[i])) v.set(m, conv(a[i])); }); return { key, w: weight / keys.length, v }; });
    return { members, cycle: f.cycle, steps: ms.filter(Number.isFinite) };
  }

  /* files: one per SOURCES entry (null = no answer); weights: { [config id]: weight }. Returns
     { used: { [file]: { name, cycle, members } }, missing: [{ name, why }], notHere: [...], members: [...], steps: [ms…] } */
  function read({ files = [], where, weights = {}, now = Date.now() }) {
    const used = {}, missing = [], notHere = [], members = [], steps = new Set();
    SOURCES.forEach((s, k) => {
      const r = readSystem(s, files[k], where, weights[s.id], now);
      if (r.why) { (r.notHere ? notHere : missing).push({ name: s.name, why: r.why }); return; }
      /* each system keeps its own steps: ECMWF ENS goes 6-hourly after 144 h while GEFS stays 3-hourly, and a step one
         system doesn't have is not a missing value for its members */
      used[s.file] = { name: s.name, cycle: r.cycle, members: r.members.length, steps: [...r.steps].sort((a, b) => a - b) };
      r.members.forEach((m) => members.push({ ...m, sys: s.file }));
      r.steps.forEach((m) => steps.add(m));
    });
    return { used, missing, notHere, members, steps: [...steps].sort((a, b) => a - b) };
  }
  const has = (R, sys, m) => R.used[sys].steps.includes(m);
  const covers = (R, sys, m) => { const st = R.used[sys].steps; return st.length && m >= st[0] && m <= st[st.length - 1]; };

  /* the temperature chart over [s, e): only at steps every system that runs to that time has on its own grid (so the
     chart goes 6-hourly where ECMWF ENS does, instead of switching members in and out every 3 h); at each, the weighted
     10th, 50th and 90th percentile of the members with a value there, and how many did */
  function series(R, s, e) {
    const ws = R.members.map((m) => m.w), sys = Object.keys(R.used);
    return R.steps.filter((m) => m >= s && m < e && sys.every((k) => !covers(R, k, m) || has(R, k, m))).map((m) => {
      const live = R.members.filter((x) => covers(R, x.sys, m)), lw = live.map((x) => x.w);
      const vals = live.map((x) => (x.v.has(m) ? x.v.get(m) : null)), n = vals.filter(fin).length;
      return { ms: m, p10: wq(vals, lw, 0.1), p50: wq(vals, lw, 0.5), p90: wq(vals, lw, 0.9), used: n, total: live.length };
    });
  }

  /* the local calendar day of an instant, in the location's time zone */
  const dayKey = (m, tz) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(m));
  /* day by day over [s, e): each member's lowest and highest value over its OWN system's steps in the day (a member is
     left out, and counted in gaps, only when one of its own steps has no value), then the weighted median low and high
     across them. A system with fewer than MIN_STEPS steps in the day takes no part in it (one or two samples are not a
     range); if no system has enough, the day gets no low or high (few: true). sys: each system's samples that day. */
  const MIN_STEPS = 3;
  function days(R, s, e, tz) {
    const groups = [];
    R.steps.filter((m) => m >= s && m < e).forEach((m) => { const k = dayKey(m, tz), g = groups[groups.length - 1]; if (g && g.k === k) g.ms.push(m); else groups.push({ k, ms: [m] }); });
    return groups.map((g) => {
      const sys = Object.keys(R.used).map((k) => { const ms = g.ms.filter((m) => has(R, k, m));
        const gaps = [...new Set(ms.slice(1).map((m, i) => Math.round((m - ms[i]) / H)))]; // the day's spacings, in order (ENS goes 3 h to 6 h within one day)
        return { file: k, name: R.used[k].name, steps: ms.length, stepH: gaps.length ? gaps[0] : null, spacing: gaps, first: ms[0], last: ms[ms.length - 1], ms, ok: ms.length >= MIN_STEPS }; });
      const okSys = sys.filter((x) => x.ok), base = { k: g.k, first: g.ms[0], last: g.ms[g.ms.length - 1], sys, out: sys.filter((x) => !x.ok).map((x) => x.name) };
      if (!okSys.length) return { ...base, lo: null, hi: null, used: 0, total: 0, gaps: 0, few: true };
      const lows = [], highs = [], ws = [], byFile = Object.fromEntries(okSys.map((x) => [x.file, x.ms]));
      let total = 0;
      R.members.forEach((x) => { const ms = byFile[x.sys]; if (!ms) return; total++;
        const vals = ms.map((m) => (x.v.has(m) ? x.v.get(m) : null));
        if (!vals.every(fin)) return; // one of its own steps has no value: left out of the day, never filled
        lows.push(Math.min(...vals)); highs.push(Math.max(...vals)); ws.push(x.w); });
      return { ...base, lo: wq(lows, ws, 0.5), hi: wq(highs, ws, 0.5), used: lows.length, total, gaps: total - lows.length, few: false };
    });
  }

  /* the Samples cell for a day: when (ms -> "SAT 10p") formats a time. One model's spacing, or each model's when they differ */
  function samples(d, when) {
    if (d.few) { const x = d.sys.reduce((a, b) => (b.steps > a.steps ? b : a)); return `only ${x.steps} sample${x.steps === 1 ? "" : "s"} (${when(x.first)}${x.steps > 1 ? `, ${when(x.last)}` : ""})`; }
    const every = (x) => `every ${x.spacing.join(" h, then ")} h`;
    const one = (x) => (x.spacing.length === 1 && x.steps * x.stepH === 24 ? `all day, ${every(x)}` : `${when(x.first)}–${when(x.last)}, ${every(x)}`);
    const ok = d.sys.filter((x) => x.ok), txt = ok.map(one);
    const main = txt.every((t) => t === txt[0]) ? txt[0] : ok.map((x, i) => `${x.name} ${txt[i]}`).join(" · ");
    return main + (d.out.length ? ` · ${d.out.join(", ")}: too few samples, left out` : "");
  }

  const SUB = {
    daily: "Median low and high across the GEFS and ECMWF ENS members (model guidance, not the official forecast). Each member's low and high come from its own model's steps (GEFS every 3 hours; ECMWF ENS every 3 hours, then every 6 hours after 6 days), so a sampled low or high can miss the true one by a degree or two. A member with a missing value that day is left out, not filled; a model with fewer than 3 samples in a day is left out of that day, and a day with none shows no low or high.",
    chart: "Weighted 10th, 50th and 90th percentile 2 m temperature across the GEFS and ECMWF ENS members, at the steps both models share (every 3 hours, every 6 hours once ECMWF ENS is); a member with no value at a step is left out of it. The dashed line is 32°F.",
  };
  const WinterCommercialDaily = { samples, MIN_STEPS, SOURCES, siteNear, runFresh, wq, read, series, days, dayKey, SUB };
  root.WinterCommercialDaily = WinterCommercialDaily;
  if (typeof module !== "undefined" && module.exports) module.exports = WinterCommercialDaily;
})(typeof window !== "undefined" ? window : globalThis);
