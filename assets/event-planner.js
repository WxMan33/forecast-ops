/* Event Manager: the planner's own limits, event-type starting points, the "decide by" time, and heat and cold for people.
   Pure functions (no DOM), shared by the event page, the printout and the Node tests.

   Honesty rules this module keeps:
   - a missing value is "no data", never "below your limit";
   - every event-type default is a starting point the planner edits, not official guidance; a source is cited only where
     a public guideline exists (SOURCES below), and wind limits for tents, stages and inflatables have none: they come from
     the supplier's rating, so the defaults say so;
   - heat is the NWS heat index only: wet-bulb globe temperature (WBGT) needs sun and radiation data this forecast does
     not have, so it is not estimated. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.EventPlanner = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const H = 3600e3, fin = Number.isFinite;

  /* Public guidelines the defaults lean on (cited in the editor's footnote and here). */
  const SOURCES = {
    lightning: { name: "NWS lightning safety", url: "https://www.weather.gov/safety/lightning",
      note: "If you can hear thunder you are within striking distance; lightning can strike about 10 miles from a storm." },
    heat: { name: "NWS heat index", url: "https://www.weather.gov/safety/heat-index",
      note: "Caution 80–90°F, extreme caution 90–103°F, danger 103–124°F; caution starts lower with strenuous activity." },
    chill: { name: "NWS wind chill chart", url: "https://www.weather.gov/safety/cold-wind-chill-chart",
      note: "Frostbite on exposed skin in about 30 minutes near −18°F wind chill." },
    rain: { name: "AMS Glossary of Meteorology, “rain”", url: "https://glossary.ametsoc.org/wiki/Rain",
      note: "Rain rates: light up to 0.10 in/hr, moderate 0.11–0.30 in/hr, heavy above 0.30 in/hr." },
    wbgt: { name: "ACSM position stand on exertional heat illness (2007)", url: "https://pubmed.ncbi.nlm.nih.gov/17473775/",
      note: "Endurance-event heat limits use WBGT, which this forecast cannot compute; heat index is shown instead." },
  };

  /* The limits a planner can set. gust is the event's existing gust limit (ev.gust); the rest live in ev.limits.
     A blank (null) limit is off. `src` names the public guideline behind the default, or null when there is none. */
  const LIMITS = [
    { key: "gust", label: "Gusts at or above", unit: "mph", min: 10, max: 60, step: 1, src: null },
    { key: "wind", label: "Sustained wind at or above", unit: "mph", min: 5, max: 60, step: 1, src: null },
    { key: "light", label: "Lightning within", unit: "mi", min: 1, max: 30, step: 1, src: "lightning" },
    { key: "rain", label: "Rain at or above", unit: "in/hr", min: 0.05, max: 2, step: 0.05, src: "rain" },
    { key: "heat", label: "Heat index at or above", unit: "°F", min: 80, max: 130, step: 1, src: "heat" },
    { key: "chill", label: "Wind chill at or below", unit: "°F", min: -40, max: 40, step: 1, src: "chill" },
  ];
  const LIMIT_KEYS = LIMITS.map((l) => l.key), OWN_KEYS = LIMIT_KEYS.filter((k) => k !== "gust");

  /* Event-type starting points. Each fills the limits and the schedule; the planner edits any of them.
     sched: "stadium" = the Setup / Gates / Event / Teardown form with these offsets (minutes); "wedding" = the wedding
     time-slot template. What each wind limit protects is named in the plain-words line (`gustWhat`, `windWhat`). */
  const KINDS = [
    { id: "concert", label: "Outdoor concert or stage", gustWhat: "stage and rigging", windWhat: "stage hold",
      limits: { gust: 30, wind: 25, light: 10, rain: 0.3, heat: 90, chill: 20 }, sched: { tpl: "stadium", setup: 360, gates: 90, teardown: 180 } },
    { id: "stadium", label: "Sports or stadium", gustWhat: "temporary structure", windWhat: "play",
      limits: { gust: 40, wind: null, light: 10, rain: 0.3, heat: 90, chill: 0 }, sched: { tpl: "stadium", setup: 240, gates: 90, teardown: 120 } },
    { id: "festival", label: "Festival, fair or tents", gustWhat: "tent", windWhat: "tent and booth",
      limits: { gust: 25, wind: 20, light: 10, rain: 0.3, heat: 90, chill: 20 }, sched: { tpl: "stadium", setup: 300, gates: 60, teardown: 180 } },
    { id: "wedding", label: "Wedding or private event", gustWhat: "tent", windWhat: "décor",
      limits: { gust: 25, wind: 20, light: 10, rain: 0.1, heat: 90, chill: 32 }, sched: { tpl: "wedding" } },
    { id: "race", label: "Race, run or endurance", gustWhat: "arch and signage", windWhat: "course",
      limits: { gust: 25, wind: 20, light: 10, rain: 0.3, heat: 80, chill: 0 }, sched: { tpl: "stadium", setup: 120, gates: 60, teardown: 90 } },
  ];
  const kindOf = (id) => KINDS.find((k) => k.id === id) || null;
  /* why each default is what it is, for the editor's footnote: a cited guideline or "your supplier's rating" */
  const BASIS = {
    gust: "Tent, stage and inflatable wind ratings come from the supplier; there is no single public limit.",
    wind: "No public standard; use your stage or supplier's wind plan.",
    light: SOURCES.lightning.note, rain: SOURCES.rain.note, heat: SOURCES.heat.note, chill: SOURCES.chill.note,
  };

  /* ---------- the limits on an event (stored with it) ---------- */
  function num(v, lo, hi) { const n = typeof v === "string" && v.trim() === "" ? NaN : +v; return v != null && fin(n) ? Math.min(hi, Math.max(lo, n)) : null; }
  /* ev.limits → clean { wind, light, rain, heat, chill } with nulls for off; unknown keys dropped */
  function cleanLimits(l) {
    if (!l || typeof l !== "object") return null;
    const out = {};
    OWN_KEYS.forEach((k) => { const d = LIMITS.find((x) => x.key === k), v = num(l[k], d.min, d.max); if (v != null) out[k] = k === "rain" ? Math.round(v * 100) / 100 : Math.round(v); });
    return Object.keys(out).length ? out : null;
  }
  const cleanKind = (k) => (kindOf(k) ? k : null);
  /* "YYYY-MM-DDTHH:MM" local to the venue, or null */
  const cleanDecide = (d) => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(d) ? d : null);
  /* every limit in force for an event: gust from ev.gust (25 mph standard when unset), the rest from ev.limits */
  function limitsOf(ev) {
    const l = cleanLimits(ev && ev.limits) || {};
    return { gust: ev && fin(+ev.gust) && +ev.gust > 0 ? +ev.gust : 25, wind: l.wind ?? null, light: l.light ?? null, rain: l.rain ?? null, heat: l.heat ?? null, chill: l.chill ?? null };
  }

  /* ---------- heat index and wind chill (NWS formulas, °F and mph) ---------- */
  /* relative humidity (%) from air temperature and dew point (°F), Magnus form */
  function rhOf(T, Td) {
    if (!fin(T) || !fin(Td)) return null;
    const c = (f) => (f - 32) * 5 / 9, es = (t) => 6.112 * Math.exp(17.67 * t / (t + 243.5));
    return Math.max(0, Math.min(100, 100 * es(c(Math.min(Td, T))) / es(c(T))));
  }
  /* NWS heat index (Rothfusz regression with the NWS adjustments; https://www.wpc.ncep.noaa.gov/html/heatindex_equation.shtml) */
  function heatIndexRH(T, RH) {
    if (!fin(T) || !fin(RH)) return null;
    const simple = 0.5 * (T + 61 + (T - 68) * 1.2 + RH * 0.094);
    if ((simple + T) / 2 < 80) return (simple + T) / 2;
    let hi = -42.379 + 2.04901523 * T + 10.14333127 * RH - 0.22475541 * T * RH - 0.00683783 * T * T - 0.05481717 * RH * RH
      + 0.00122874 * T * T * RH + 0.00085282 * T * RH * RH - 0.00000199 * T * T * RH * RH;
    if (RH < 13 && T >= 80 && T <= 112) hi -= ((13 - RH) / 4) * Math.sqrt((17 - Math.abs(T - 95)) / 17);
    else if (RH > 85 && T >= 80 && T <= 87) hi += ((RH - 85) / 10) * ((87 - T) / 5);
    return hi;
  }
  const heatIndex = (T, Td) => heatIndexRH(T, rhOf(T, Td));
  /* NWS wind chill (2001): defined for air temperature at or below 50°F and wind of at least 3 mph; otherwise null */
  function windChill(T, V) {
    if (!fin(T) || !fin(V) || T > 50 || V < 3) return null;
    const p = Math.pow(V, 0.16);
    return 35.74 + 0.6215 * T - 35.75 * p + 0.4275 * T * p;
  }

  /* ---------- one hour against one limit: "over", "ok" or "nodata" (missing is never "ok") ---------- */
  const THUNDER_ON = { monitor: 1, prepare: 1, action: 1 };
  function hourValue(key, h) {
    if (!h || h.state !== "ok") return { s: "nodata" };
    if (key === "gust") return fin(h.gust) ? { v: h.gust } : { s: "nodata" };
    if (key === "wind") return fin(h.wind) ? { v: h.wind } : { s: "nodata" };
    if (key === "rain") return fin(h.qpf) ? { v: h.qpf } : { s: "nodata" };
    if (key === "light") return h.thunder && h.thunder !== "nodata" ? { v: THUNDER_ON[h.thunder] ? 1 : 0, tier: h.thunder } : { s: "nodata" };
    if (key === "heat") {
      if (!fin(h.temp)) return { s: "nodata" };
      if (h.temp < 70) return { v: h.temp, cool: true }; // the heat index cannot reach 80°F below 70°F air temperature, at any humidity
      return fin(h.dew) ? { v: heatIndex(h.temp, h.dew) } : { s: "nodata" };
    }
    if (key === "chill") {
      if (!fin(h.temp)) return { s: "nodata" };
      if (h.temp > 50) return { v: h.temp, mild: true }; // wind chill is not defined above 50°F; no cold limit is reached
      if (!fin(h.wind)) return { s: "nodata" };
      const wc = windChill(h.temp, h.wind); return { v: wc == null ? h.temp : wc };
    }
    return { s: "nodata" };
  }
  const over = (key, v, lim) => (key === "chill" ? v <= lim : key === "light" ? v >= 1 : v >= lim);

  /* The event hours against every limit in force.
     hrs: HourlyModel.blendHours output; starts: each hour's start (ms); cover: HourlyModel.phaseCover (phases per hour).
     Only hours inside a part of the event count. Returns, per limit:
       { key, limit, state: "over" | "ok" | "nodata" | "off", runs: [{ from, to, peak, phases: [label] }], missing, of, peak }
     state "ok" only when every event hour has a value and none reaches the limit; "nodata" when no hour reaches it but
     some hours have no value (never shown as below the limit). */
  function evaluate({ hrs, starts, cover, limits }) {
    const idx = starts.map((_, i) => i).filter((i) => cover[i] && cover[i].length);
    return LIMITS.map(({ key }) => {
      const lim = limits[key];
      if (lim == null) return { key, limit: null, state: "off", runs: [], missing: 0, of: idx.length, peak: null };
      const runs = []; let missing = 0, peak = null, cur = null;
      idx.forEach((i) => {
        const r = hourValue(key, hrs[i]);
        if (r.s === "nodata") { missing++; cur = null; return; }
        if (!r.cool && !r.mild && (peak == null || (key === "chill" ? r.v < peak : r.v > peak))) peak = r.v;
        if (!over(key, r.v, lim)) { cur = null; return; }
        const labels = cover[i].map((c) => c.label);
        if (cur && cur.to === starts[i]) { cur.to = starts[i] + H; cur.peak = key === "chill" ? Math.min(cur.peak, r.v) : Math.max(cur.peak, r.v); labels.forEach((l) => { if (!cur.phases.includes(l)) cur.phases.push(l); }); if (r.tier) cur.tier = r.tier; }
        else { cur = { from: starts[i], to: starts[i] + H, peak: r.v, phases: labels.slice(), ...(r.tier ? { tier: r.tier } : {}) }; runs.push(cur); }
      });
      return { key, limit: lim, state: runs.length ? "over" : missing ? "nodata" : idx.length ? "ok" : "nodata", runs, missing, of: idx.length, peak };
    });
  }

  /* ---------- plain words ---------- */
  const lc = (s) => String(s).toLowerCase();
  const phaseList = (ps) => (ps.length > 1 ? `${ps.slice(0, -1).map(lc).join(", ")} and ${lc(ps[ps.length - 1])}` : lc(ps[0] || ""));
  const deg = (v) => `${Math.round(v)}°`;
  /* one sentence per crossed limit. span(from, to) formats a time range ("3–5 PM"); kind names what a wind limit protects */
  function sentence(r, span, kind) {
    const k = kindOf(kind), when = r.runs.map((x) => `${span(x.from, x.to)} (${phaseList(x.phases)})`).join(" and ");
    const L = r.limit;
    if (r.key === "gust") return `Gusts reach your ${L} mph ${k ? `${k.gustWhat} ` : ""}limit ${when}`;
    if (r.key === "wind") return `Sustained wind reaches your ${L} mph ${k && k.windWhat ? `${k.windWhat} ` : ""}limit ${when}`;
    if (r.key === "rain") return `Rain reaches your ${L.toFixed(2)} in/hr limit ${when}`;
    if (r.key === "light") return `Lightning possible ${when}; your ${L}-mile rule could pause activity`;
    if (r.key === "heat") return `Heat index reaches your ${deg(L)} limit ${when}, up to ${deg(Math.max(...r.runs.map((x) => x.peak)))}`;
    if (r.key === "chill") return `Wind chill reaches your ${deg(L)} limit ${when}, down to ${deg(Math.min(...r.runs.map((x) => x.peak)))}`;
    return "";
  }
  const CHIP = { gust: "gusts", wind: "wind", light: "lightning", rain: "rain", heat: "heat", chill: "cold" }; // short words for a part card's chip
  const NOUN = { gust: "gusts", wind: "sustained wind", light: "lightning", rain: "rain rate", heat: "heat index", chill: "wind chill" };
  /* the one-line summary for the screen and the printout:
     { state: "over" | "nodata" | "ok" | "none", lines: [sentence], note, chips: { [phaseLabel]: [noun] } } */
  function summary(results, span, kind) {
    const on = results.filter((r) => r.state !== "off");
    if (!on.length) return { state: "none", lines: [], note: "No limits set. Add yours in Edit event.", chips: {} };
    const hit = on.filter((r) => r.state === "over"), gaps = on.filter((r) => r.missing > 0);
    const chips = {};
    hit.forEach((r) => r.runs.forEach((x) => x.phases.forEach((p) => { (chips[p] = chips[p] || []); if (!chips[p].includes(CHIP[r.key])) chips[p].push(CHIP[r.key]); })));
    const most = gaps.reduce((m, r) => (!m || r.missing > m.missing ? r : m), null);
    const gapNote = most ? `No data for ${most.missing} of ${most.of} event hours${gaps.length > 1 || most.key !== "gust" ? ` (${gaps.map((r) => NOUN[r.key]).join(", ")})` : ""}; those hours are not checked, not clear.` : "";
    if (hit.length) return { state: "over", lines: hit.map((r) => sentence(r, span, kind)), note: gapNote, chips };
    if (gaps.length) return { state: "nodata", lines: [`No limit reached in the hours with data`], note: gapNote, chips };
    return { state: "ok", lines: [`The forecast stays inside all ${on.length} of your limits`], note: on.map((r) => `${NOUN[r.key]} ${r.key === "rain" ? `${r.limit.toFixed(2)} in/hr` : r.key === "light" ? `${r.limit} mi` : r.key === "heat" || r.key === "chill" ? deg(r.limit) : `${r.limit} mph`}`).join(" · "), chips };
  }

  /* ---------- heat and cold for people: shown only when relevant ---------- */
  /* relevant when any event hour has a heat index of 80°F or more (NWS caution) or a wind chill of 32°F or less, or when the
     planner's own heat or chill limit is reached. Returns null when neither applies. */
  function people(results, hrs, starts, cover) {
    const idx = starts.map((_, i) => i).filter((i) => cover[i] && cover[i].length);
    const hv = idx.map((i) => hourValue("heat", hrs[i])), cv = idx.map((i) => hourValue("chill", hrs[i]));
    const hot = hv.filter((r) => r.s !== "nodata" && !r.cool).map((r) => r.v), cold = cv.filter((r) => r.s !== "nodata" && !r.mild).map((r) => r.v);
    const hiMax = hot.length ? Math.max(...hot) : null, wcMin = cold.length ? Math.min(...cold) : null;
    const heatR = results.find((r) => r.key === "heat"), chillR = results.find((r) => r.key === "chill");
    const out = [];
    if ((fin(hiMax) && hiMax >= 80) || (heatR && heatR.state === "over")) {
      const cat = hiMax >= 125 ? "extreme danger" : hiMax >= 103 ? "danger" : hiMax >= 90 ? "extreme caution" : "caution";
      const tMissing = hv.filter((r) => r.s === "nodata").length;
      out.push({ key: "heat", text: `Heat index up to ${deg(hiMax)} (NWS ${cat})`, note: `Heat index only: wet-bulb globe temperature needs sun data this forecast doesn't have.${tMissing ? ` ${tMissing} event hour${tMissing > 1 ? "s have" : " has"} no humidity or temperature data.` : ""}`, over: !!(heatR && heatR.state === "over") });
    }
    else if (heatR && heatR.limit != null) { /* hot air with no dew point against the planner's own heat limit: unknown, said so, never read as fine
      (without a heat limit nothing is being checked, so no row is added) */
      const hotNoDew = idx.map((i) => hrs[i]).filter((h) => h && h.state === "ok" && fin(h.temp) && h.temp >= 80 && !fin(h.dew));
      if (hotNoDew.length) out.push({ key: "heat", unknown: true, text: `Heat index unknown; air temperature up to ${deg(Math.max(...hotNoDew.map((h) => h.temp)))}`, note: `No humidity (dew point) data for ${hotNoDew.length} hot event hour${hotNoDew.length > 1 ? "s" : ""}, so the heat index can't be worked out. That is not a pass.`, over: false });
    }
    if ((fin(wcMin) && wcMin <= 32) || (chillR && chillR.state === "over")) {
      const cMissing = cv.filter((r) => r.s === "nodata").length;
      out.push({ key: "chill", text: `Wind chill down to ${deg(wcMin)}${wcMin <= -18 ? " (frostbite in about 30 minutes)" : ""}`, note: `NWS wind chill, for air at or below 50°F with wind.${cMissing ? ` ${cMissing} event hour${cMissing > 1 ? "s have" : " has"} no wind or temperature data.` : ""}`, over: !!(chillR && chillR.state === "over") });
    }
    return out.length ? out : null;
  }

  /* ---------- decide by ---------- */
  /* deadlineMs: the go/no-go time; now; meta: per-model { lastRunAvailable, updateIntervalH } (BetaStory context meta);
     startMs: the event's first part. SOON_H: the final stretch before the deadline that the screen calls out. */
  const SOON_H = 6;
  function lastUpdateBefore(meta, deadlineMs, names = {}) {
    let best = null;
    Object.entries(meta || {}).forEach(([id, m]) => {
      if (!m || m.error || !m.lastRunAvailable || !m.updateIntervalH) return;
      const t0 = Date.parse(m.lastRunAvailable), every = m.updateIntervalH * H; if (!fin(t0)) return;
      if (t0 > deadlineMs) return;
      const t = t0 + Math.floor((deadlineMs - t0) / every) * every;
      if (!best || t > best.at) best = { id, name: names[id] || id, at: t, every: m.updateIntervalH };
    });
    return best;
  }
  function decide({ deadlineMs, now, meta, names, startMs, endMs }) {
    if (!fin(deadlineMs)) return null;
    const last = lastUpdateBefore(meta, deadlineMs, names);
    const state = now >= deadlineMs ? "passed" : deadlineMs - now <= SOON_H * H ? "soon" : "ahead";
    const afterStart = fin(startMs) && deadlineMs > startMs, afterEnd = fin(endMs) && deadlineMs >= endMs;
    return { at: deadlineMs, state, hoursLeft: Math.max(0, (deadlineMs - now) / H), last, afterStart, afterEnd };
  }

  return { H, SOURCES, LIMITS, LIMIT_KEYS, OWN_KEYS, KINDS, BASIS, kindOf, cleanLimits, cleanKind, cleanDecide, limitsOf, rhOf, heatIndexRH, heatIndex, windChill, hourValue, evaluate, sentence, summary, people, decide, lastUpdateBefore, SOON_H, NOUN };
});
