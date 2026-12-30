/* Snowmaking Outlook core (prototype, forecast-ops #223): wet-bulb temperature, hourly suitability against an operator
   profile, the next contiguous run, the after-run melt/rain cue and the seven-night summary. Pure functions, no DOM.
   Browser (window.SnowmakingCore) or Node (require).
   Forecast suitability only: it never says what a crew will do, how much snow it makes, or anything about equipment. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SnowmakingCore = factory();
})(typeof self !== "undefined" ? self : globalThis, function () {
  "use strict";
  const H = 3600e3;

  /* ---------- wet bulb ---------- */
  const METHOD = "Wet bulb from same-hour 2 m temperature, relative humidity and surface pressure: the psychrometric equation " +
    "e = es(Tw) − A·p·(T − Tw), A = 6.6×10⁻⁴·(1 + 0.00115·Tw) per °C (ventilated psychrometer), with Magnus saturation vapour " +
    "pressure over water (6.112·exp(17.62·T / (243.12 + T)) hPa), solved for Tw by bisection to 0.001 °C. Missing input → no value. " +
    "Saturation over liquid water at all temperatures, including below 32 °F, as snowmaking wet-bulb charts use; inputs are same-hour 2 m temperature, RH and surface pressure (not sea-level). " +
    "Checked against 150 isobaric reference cases (tests/fixtures/snowmaking/wetbulb-ref.json) within 0.3 °F.";
  const es = (c) => 6.112 * Math.exp((17.62 * c) / (243.12 + c));
  const fToC = (f) => ((f - 32) * 5) / 9, cToF = (c) => (c * 9) / 5 + 32;
  function wetBulbC(tC, rh, pHpa) {
    if ([tC, rh, pHpa].some((v) => !Number.isFinite(v)) || rh <= 0 || rh > 100.5 || pHpa < 500 || pHpa > 1100) return null;
    const e = (Math.min(rh, 100) / 100) * es(tC);
    let lo = tC - 40, hi = tC;
    const f = (tw) => es(tw) - 6.6e-4 * (1 + 0.00115 * tw) * pHpa * (tC - tw) - e; // rises with tw
    for (let i = 0; i < 60 && hi - lo > 1e-4; i++) { const mid = (lo + hi) / 2; if (f(mid) > 0) hi = mid; else lo = mid; }
    return (lo + hi) / 2;
  }
  const wetBulbF = (tF, rh, pHpa) => { const c = wetBulbC(Number.isFinite(tF) ? fToC(tF) : NaN, rh, pHpa); return c == null ? null : cToF(c); };
  /* Stull (2011) empirical wet bulb at 1013.25 hPa: an independent cross-check, valid roughly RH 5–99 %, −20 to 50 °C */
  function stullC(tC, rh) {
    return tC * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) + Math.atan(tC + rh) - Math.atan(rh - 1.676331) +
      0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh) - 4.686035;
  }

  /* ---------- profile ---------- */
  /* ILLUSTRATIVE demo values only: every resort sets its own limits for its own equipment and terrain */
  /* setupMin: crew call-out to guns running; teardownMin: guns off to clear; clearBy: local time the slopes must be clear
     (grooming / opening prep), "" for none; minNetH: shortest production run worth calling a crew for */
  const DEMO_PROFILE = { name: "Demo profile", startWbF: 27, stopWbF: 29, requiredHours: 4, maxWindMph: 20, maxGustMph: 30, setupMin: 90, teardownMin: 30, clearBy: "05:00", minNetH: 3, cureMin: 120, openAt: "09:00", groomMinH: 1,
    /* gun types: the main start/stop above are the fan-gun limits; lances get their own (illustrative demo values) */
    lanceStartWbF: 25, lanceStopWbF: 27 };
  function cleanProfile(p) {
    const n = (v, d, lo, hi) => (Number.isFinite(+v) && v !== "" && v !== null ? Math.min(hi, Math.max(lo, +v)) : d);
    const q = { ...DEMO_PROFILE, ...(p || {}) };
    const out = { name: q.name || DEMO_PROFILE.name, startWbF: n(q.startWbF, 27, -10, 32), stopWbF: n(q.stopWbF, 29, -10, 34),
      requiredHours: Math.round(n(q.requiredHours, 4, 1, 24)), maxWindMph: n(q.maxWindMph, 20, 0, 80), maxGustMph: n(q.maxGustMph, 30, 0, 100),
      setupMin: Math.round(n(q.setupMin, 90, 0, 600)), teardownMin: Math.round(n(q.teardownMin, 30, 0, 600)),
      clearBy: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(q.clearBy || "")) ? q.clearBy : q.clearBy === "" ? "" : DEMO_PROFILE.clearBy, minNetH: n(q.minNetH, 3, 0.5, 24),
      cureMin: Math.round(n(q.cureMin, 120, 0, 1440)), openAt: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(q.openAt || "")) ? q.openAt : DEMO_PROFILE.openAt, groomMinH: n(q.groomMinH, 1, 0.5, 12),
      lanceStartWbF: n(q.lanceStartWbF, 25, -10, 32), lanceStopWbF: n(q.lanceStopWbF, 27, -10, 34) };
    if (out.stopWbF < out.startWbF) out.stopWbF = out.startWbF; // stop can't be colder than start
    if (out.lanceStopWbF < out.lanceStartWbF) out.lanceStopWbF = out.lanceStartWbF;
    return out;
  }

  /* ---------- hourly ---------- */
  const WET_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82]); // drizzle, rain, freezing rain, showers
  const FREEZING = new Set([56, 57, 66, 67]);
  /* NOAA's own precipitation type (HRRR CRAIN/CSNOW/CFRZR/CICEP as fo-point/1 "ptype"). Sleet counts as mixed: it is not
     dry and not snow guns can work through (conservative, like a mixed hour from Open-Meteo's codes) */
  const PTYPE_KIND = { rain: "rain", snow: "snow", freezing_rain: "freezing", mix: "mixed", sleet: "mixed" };
  function precipKind(h) {
    /* a missing amount is unknown, never dry (like Blend's untyped precipitation); a known zero with no flag is dry */
    if (h.ptype !== undefined) return h.ptype == null ? (h.precipIn == null || h.precipIn > 0.004 ? "unresolved" : "none") : PTYPE_KIND[h.ptype] || "unresolved";
    const liquid = (h.rainIn || 0) + (h.showersIn || 0), wetCode = WET_CODES.has(h.code);
    if (FREEZING.has(h.code)) return "freezing";
    if ((liquid > 0.004 || wetCode) && ((h.snowIn || 0) > 0.004 || [71, 73, 75, 77, 85, 86].includes(h.code))) return "mixed";
    if (liquid > 0.004 || wetCode) return "rain";
    if ((h.snowIn || 0) > 0.004) return "snow";
    return "none";
  }
  /* one hour → { status: favorable | marginal | tooWarm | unavailable, reasons[], wbF, precip } */
  function classifyHour(h, profile) {
    const P = cleanProfile(profile), wbF = Number.isFinite(h.wbF) ? h.wbF : wetBulbF(h.tempF, h.rh, h.pressureHpa);
    if (!Number.isFinite(wbF)) return { ...h, wbF: null, status: "unavailable", reasons: ["data"], precip: precipKind(h) };
    let precip = precipKind(h); const reasons = [];
    /* Blend carries precipitation and snowfall but no rain field or weather code: precipitation without snowfall has an unresolved type
       (no rain is inferred from temperature; it never counts as dry either) */
    if (precip === "none" && h.rainIn == null && h.code == null && (h.precipIn || 0) > 0.004) precip = "unresolved";
    if (wbF > P.stopWbF) return { ...h, wbF, status: "tooWarm", reasons: ["warm"], precip };
    if (wbF > P.startWbF) reasons.push("wb");
    if (!Number.isFinite(h.windMph) || !Number.isFinite(h.gustMph)) reasons.push("windData");
    else if (h.windMph > P.maxWindMph || h.gustMph > P.maxGustMph) reasons.push("wind");
    if (precip === "rain" || precip === "mixed" || precip === "freezing") reasons.push("rain");
    return { ...h, wbF, status: reasons.length ? "marginal" : "favorable", reasons, precip };
  }
  const classify = (hours, profile) => hours.map((h) => classifyHour(h, profile));

  /* an hour that keeps a run going: favorable, or only between the start and stop limits (the stop limit ends a run) */
  const keeps = (c) => c.status === "favorable" || (c.status === "marginal" && c.reasons.length === 1 && c.reasons[0] === "wb");
  /* why a run ended, from the hour that broke it (or the gap / horizon) */
  function endReason(next, gap) {
    if (gap) return "data";
    if (!next) return "horizon";
    if (next.status === "unavailable" || next.reasons.includes("windData")) return "data";
    if (next.status === "tooWarm") return "warm";
    if (next.reasons.includes("rain")) return "rain";
    if (next.reasons.includes("wind")) return "wind";
    return "warm";
  }
  /* contiguous runs: start on a favorable hour, continue while the hour keeps the run, break on any gap in time (a missing
     hour is unavailable; no gap rule bridges it). Midnight is just another hour boundary. */
  function runs(classified) {
    const out = []; let cur = null;
    for (let i = 0; i < classified.length; i++) {
      const c = classified[i], prev = classified[i - 1], gap = prev && c.t - prev.t > H * 1.01;
      if (cur && (gap || !keeps(c))) { cur.end = prev.t + H; cur.endReason = endReason(gap ? null : c, gap); out.push(cur); cur = null; }
      if (!cur && c.status === "favorable") cur = { start: c.t, hours: 0, i0: i, minWbF: Infinity };
      if (cur) { cur.hours++; cur.i1 = i; cur.minWbF = Math.min(cur.minWbF, c.wbF); }
    }
    if (cur) { const last = classified[classified.length - 1]; cur.end = last.t + H; cur.endReason = "horizon"; out.push(cur); }
    return out;
  }
  const REASON_TEXT = { warm: "wet bulb rises above the stop limit", wind: "wind or gusts over the limit", rain: "rain or mixed precipitation",
    data: "forecast data missing", horizon: "end of the hourly forecast",
    wb: "wet bulb stays between the start and stop limits", short: "no run lasts the required hours" };

  /* the next usable run within the horizon, or why there is none */
  function nextWindow(classified, profile, { now = classified.length ? classified[0].t : 0, horizonH = 72 } = {}) {
    const P = cleanProfile(profile), end = now + horizonH * H;
    const span = classified.filter((c) => c.t >= now - H + 1 && c.t < end);
    const all = runs(span), ok = all.filter((r) => r.hours >= P.requiredHours);
    if (ok.length) { const w = ok[0]; return { found: true, ...w, limitedBy: w.endReason, limitText: REASON_TEXT[w.endReason], after: afterCue(classified, w.end), others: ok.length - 1 }; }
    // no run long enough: say what limits it
    const counts = { warm: 0, wb: 0, wind: 0, rain: 0, data: 0 };
    span.forEach((c) => { if (c.status === "tooWarm") counts.warm++; else if (c.status === "unavailable") counts.data++;
      else if (c.reasons.includes("rain")) counts.rain++; else if (c.reasons.includes("wind")) counts.wind++; else if (c.reasons.includes("wb")) counts.wb++; });
    const longest = all.reduce((a, r) => (r.hours > (a ? a.hours : 0) ? r : a), null);
    const coldest = span.filter((c) => Number.isFinite(c.wbF)).reduce((a, c) => (!a || c.wbF < a.wbF ? c : a), null);
    let limitedBy = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
    if (longest) limitedBy = "short";
    if (!span.length || counts.data === span.length) limitedBy = "data";
    return { found: false, limitedBy, longest, coldest, counts, hoursChecked: span.length };
  }
  /* melt or rain after a run (a planning cue, not a snow-depth prediction): first liquid precipitation, and first wet bulb at
     or above freezing, within 24 h of the run's end */
  function afterCue(classified, endT) {
    const next = classified.filter((c) => c.t >= endT && c.t < endT + 24 * H);
    const rain = next.find((c) => c.precip === "rain" || c.precip === "mixed" || c.precip === "freezing");
    const melt = next.find((c) => Number.isFinite(c.wbF) && c.wbF >= 32);
    return { rainAt: rain ? rain.t : null, rainKind: rain ? rain.precip : null, meltAt: melt ? melt.t : null };
  }

  /* ---------- usable production time (net) ---------- */
  /* the first moment after t whose local clock reads HH:MM (DST-safe: walks real hours, then adds minutes) */
  function nextLocal(t, hhmm, tz) {
    const [hh, mm] = hhmm.split(":").map(Number), t0 = Math.floor(t / H) * H;
    for (let k = 0; k <= 49; k++) { const tt = t0 + k * H; if (localParts(tt, tz).hour === hh && tt + mm * 60e3 > t) return tt + mm * 60e3; }
    return null;
  }
  /* a gross weather run → the usable production window after setup, teardown and the clear-by deadline.
     state: ok | shortened (less than minNetH) | none (setup and deadlines leave nothing). underway: the weather window began before now. */
  function netWindow(run, profile, { now, tz = "America/New_York" } = {}) {
    const P = cleanProfile(profile), underway = run.start < now, from = Math.max(run.start, now);
    const clear = P.clearBy ? nextLocal(from, P.clearBy, tz) : null, hard = clear != null && clear < run.end ? clear : run.end;
    const start = from + P.setupMin * 60e3, end = hard - P.teardownMin * 60e3, hours = Math.max(0, (end - start) / H);
    const cut = []; if (P.setupMin) cut.push("setup"); if (clear != null && clear < run.end) cut.push("clearBy"); if (P.teardownMin) cut.push("teardown"); if (underway) cut.push("underway");
    const state = hours <= 0 ? "none" : hours + 1e-9 < P.minNetH ? "shortened" : "ok";
    return { start: hours > 0 ? start : null, end: hours > 0 ? end : null, hours: Math.round(hours * 2) / 2, grossStart: run.start, grossEnd: run.end, grossHours: run.hours,
      underway, clearAt: clear != null && clear < run.end ? clear : null, cut, state, minNetH: P.minNetH, setupMin: P.setupMin, teardownMin: P.teardownMin };
  }
  /* the next usable window: the first weather run (at least requiredHours) whose net time reaches minNetH. Also returns the first
     weather run when it is shortened, so the screen can say why the earlier window doesn't count. */
  function nextUsable(classified, profile, { now = classified.length ? classified[0].t : 0, horizonH = 72, tz = "America/New_York" } = {}) {
    const P = cleanProfile(profile), end = now + horizonH * H;
    // look back a day so a window already under way keeps its real start (and its real weather length)
    const span = classified.filter((c) => c.t >= now - 24 * H && c.t < end), all = runs(span).filter((r) => r.hours >= P.requiredHours && r.end > now);
    const nets = all.map((r) => ({ run: r, net: netWindow(r, P, { now, tz }) })), first = nets[0] || null, ok = nets.find((x) => x.net.state === "ok") || null;
    return { usable: ok, first, skipped: ok && first && ok !== first ? first : null, gross: nextWindow(classified, P, { now, horizonH }) };
  }

  /* ---------- surface plan (forecast only; the crew confirms the surface) ---------- */
  /* liquid precipitation this hour: rain, mixed or freezing rain by code, or (Blend has no rain field) precipitation with a wet bulb above freezing */
  /* liquid precipitation, or precipitation of unresolved type (never treated as dry) */
  const isWet = (c) => c.precip === "rain" || c.precip === "mixed" || c.precip === "freezing" || c.precip === "unresolved";
  /* after a run: guns off, the candidate groom window (guns off + staging/curing to the guest opening), rain or thaw in the next
     day, the first plausible inspection after rain (dry and air at or below freezing: a forecast hint, not a refreeze check)
     and the next top-up window. Any missing hour in a span makes that answer "unknown", never a positive cue. */
  function surfacePlan(classified, profile, { now, tz = "America/New_York", usable, modelsPrecip = null } = {}) {
    const P = cleanProfile(profile);
    const from = usable ? usable.net.end : now, horizon = from + 30 * H, hourAt = new Map(classified.map((c) => [c.t, c]));
    const span = (a, b) => { const out = []; for (let t = Math.floor(a / H) * H; t < b; t += H) out.push(hourAt.get(t) || { t, status: "unavailable", missing: true }); return out; };
    const unknown = (hs) => hs.some((c) => c.missing || c.status === "unavailable");
    /* after the run */
    let after = null;
    if (usable) {
      const gunsOff = usable.net.end, readyAt = gunsOff + P.cureMin * 60e3, openAt = nextLocal(gunsOff, P.openAt, tz), hs = span(readyAt, openAt);
      const wet = hs.find(isWet), len = (openAt - readyAt) / H;
      let groom = null, why;
      if (unknown(span(gunsOff, openAt))) why = "data";
      else if (len < P.groomMinH) why = "time";
      else if (wet) why = "rain";
      else { groom = { start: readyAt, end: openAt, hours: Math.round(len * 2) / 2 }; why = null; }
      after = { gunsOff, readyAt, openAt, groom, why };
    }
    /* rain or thaw ahead */
    const ahead = span(from, horizon), wetH = ahead.filter((c) => !c.missing && isWet(c));
    let rain = null;
    if (wetH.length) {
      const first = wetH[0]; let last = first; for (const c of ahead.slice(ahead.indexOf(first))) { if (isWet(c)) last = c; else if (!c.missing && c.t > last.t + 2 * H) break; }
      const inEvent = ahead.filter((c) => c.t >= first.t && c.t <= last.t), heavy = inEvent.reduce((a, c) => ((c.precipIn || 0) > (a.precipIn || 0) ? c : a), first);
      const total = inEvent.reduce((a, c) => a + (c.precipIn || 0), 0);
      const range = modelsPrecip ? modelsPrecip(first.t, last.t + H) : null;
      rain = { start: first.t, end: last.t + H, heaviest: heavy.t, totalIn: Math.round(total * 100) / 100, range, hoursAboveFreezing: 0, missing: unknown(inEvent), typed: !inEvent.some((c) => c.precip === "unresolved"),
        conflict: !!(after && after.groom && first.t < after.groom.end && last.t + H > after.groom.start) };
      /* after the rain: first dry hour with air at or below freezing, before the horizon */
      const post = span(rain.end, rain.end + 24 * H), cold = post.find((c) => !c.missing && !isWet(c) && Number.isFinite(c.tempF) && c.tempF <= 32);
      rain.inspectFrom = cold && !unknown(post.slice(0, post.indexOf(cold) + 1)) ? cold.t : null;
      rain.inspectWhy = rain.inspectFrom ? null : unknown(post) ? "data" : "warm";
      // thaw: hours with the air above freezing from the run's end (or now) until the first refreeze hint
      rain.hoursAboveFreezing = span(from, rain.inspectFrom || rain.end + 24 * H).filter((c) => Number.isFinite(c.tempF) && c.tempF > 32).length;
      const next = nextUsable(classified, P, { now: rain.end, horizonH: 72, tz });
      rain.topUp = next.usable ? { start: next.usable.net.start, end: next.usable.net.end, hours: next.usable.net.hours } : null;
    }
    const thawOnly = !rain && ahead.some((c) => Number.isFinite(c.tempF) && c.tempF > 32) ? ahead.filter((c) => Number.isFinite(c.tempF) && c.tempF > 32).length : 0;
    return { after, rain, thawHours: thawOnly, dryUnknown: !rain && unknown(ahead), horizonEnd: horizon };
  }

  /* ---------- zones (resort-defined; every zone reads the same forecast point) ---------- */
  const DIRS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  /* demo zones: generic purposes, no real trail names */
  const DEMO_ZONES = [
    { id: "a", name: "Zone A", purpose: "Beginner area", priority: 1, after: "", blockFrom: "", gun: "fan", band: "base", elevFt: null },
    { id: "b", name: "Zone B", purpose: "Main connector", priority: 2, after: "", blockFrom: "SE", gun: "fan", band: "mid", elevFt: null },
    { id: "c", name: "Zone C", purpose: "Tubing lane", priority: 3, after: "a", blockFrom: "", gun: "lance", band: "base", elevFt: null }];
  const BANDS = ["base", "mid", "summit"], GUNS = ["fan", "lance"];
  function cleanZones(z) {
    const list = Array.isArray(z) && z.length ? z : DEMO_ZONES;
    return list.slice(0, 8).map((x, i) => ({ id: String(x.id || "z" + i).replace(/[^\w-]/g, "").slice(0, 12) || "z" + i, name: String(x.name || `Zone ${i + 1}`).slice(0, 40),
      purpose: String(x.purpose || "").slice(0, 40), priority: Number.isFinite(+x.priority) ? Math.max(1, Math.min(99, Math.round(+x.priority))) : i + 1,
      after: String(x.after || ""), blockFrom: DIRS.includes(x.blockFrom) ? x.blockFrom : "",
      gun: GUNS.includes(x.gun) ? x.gun : "fan", band: BANDS.includes(x.band) ? x.band : "",
      /* elevation is recorded for later use; every zone still reads the one forecast point */
      elevFt: Number.isFinite(+x.elevFt) && x.elevFt !== "" && x.elevFt !== null ? Math.max(-500, Math.min(15000, Math.round(+x.elevFt))) : null }));
  }
  /* wind FROM a 45° sector centred on a compass point (e.g. NW = 292.5–337.5°) */
  const inSector = (deg, dir) => { const c = DIRS.indexOf(dir) * 45, d = ((deg - c + 540) % 360) - 180; return Math.abs(d) <= 22.5; };
  /* each zone's usable hours inside the next usable window, in priority order (or the supervisor's override), with one short reason.
     No sequencing or capacity: zones can overlap; pumps and power are not modelled. Missing wind direction never clears a zone. */
  function zonePlan(classified, profile, usable, zones, { override = null, now = null, tz = "America/New_York" } = {}) {
    const P = cleanProfile(profile), Z = cleanZones(zones), byT = new Map(classified.map((c) => [c.t, c]));
    /* lance zones get their own usable window from the lance wet-bulb limits (same hours, same setup/clear-by) */
    let lance;
    const lanceUsable = () => { if (lance === undefined) { const PL = { ...P, startWbF: P.lanceStartWbF, stopWbF: P.lanceStopWbF }, cl = classify(classified, PL);
      lance = nextUsable(cl, PL, { now: now == null ? (classified.length ? classified[0].t : 0) : now, horizonH: 72, tz }); lance.byT = new Map(cl.map((c) => [c.t, c])); } return lance; };
    let order = Z.slice().sort((a, b) => a.priority - b.priority || Z.indexOf(a) - Z.indexOf(b));
    if (override && Array.isArray(override.order)) { const rank = (z) => { const i = override.order.indexOf(z.id); return i < 0 ? 99 + order.indexOf(z) : i; }; order = order.slice().sort((a, b) => rank(a) - rank(b)); }
    const rows = order.map((z) => {
      const L = z.gun === "lance" ? lanceUsable() : null, zu = L ? L.usable : usable, src = L ? L.byT : byT;
      if (!zu) return { zone: z, state: "none", reason: L ? `no usable lance window (start ≤ ${P.lanceStartWbF}°F)` : "no usable window" };
      const n = zu.net, hs = []; for (let t = Math.floor(n.start / H) * H; t < n.end; t += H) hs.push(src.get(t) || { t, missing: true });
      /* calm: no wind from any sector. A direction resolves a rule only when the models agree on it (BlendPath dirAgree);
         variable, missing or disputed direction is unknown and never clears a zone with a wind rule. */
      const known = (c) => c.dirCalm === true || (Number.isFinite(c.dirDeg) && c.dirAgree === true);
      const ok = (c) => !c.missing && (!z.blockFrom || c.dirCalm === true || (known(c) && !inSector(c.dirDeg, z.blockFrom)));
      const unsure = z.blockFrom ? hs.filter((c) => !c.missing && !known(c)) : [], unknownDir = unsure.length > 0, disputed = unsure.some((c) => Number.isFinite(c.dirDeg) && c.dirAgree !== true && !c.dirOneModel),
        oneModel = unsure.some((c) => c.dirOneModel && Number.isFinite(c.dirDeg)); // NOAA files: one model per hour is never agreement (parity S1)
      let best = null, cur = null; for (const c of hs) { if (ok(c)) { if (!cur) cur = { start: Math.max(c.t, n.start), end: Math.min(c.t + H, n.end) }; else cur.end = Math.min(c.t + H, n.end); if (!best || cur.end - cur.start > best.end - best.start) best = { ...cur }; } else cur = null; }
      const blocked = z.blockFrom ? hs.filter((c) => !c.missing && known(c) && c.dirCalm !== true && inSector(c.dirDeg, z.blockFrom)).length : 0;
      const h = best ? Math.round(((best.end - best.start) / H) * 2) / 2 : 0;
      let state, reason;
      const own = L && usable && (n.start !== usable.net.start || n.end !== usable.net.end) ? "lance window; " : "";
      if (unknownDir) { state = "unknown"; reason = `${disputed ? "models disagree on wind direction" : oneModel ? "wind direction from one model only" : "wind direction not available"}; check the ${z.blockFrom} drift rule`; }
      else if (!blocked) { state = "ready"; reason = own ? "lance window" : "whole window"; }
      else if (h >= P.minNetH) { state = "limited"; reason = `wind from ${z.blockFrom} blocks ${blocked} h`; }
      else { state = "out"; reason = `wind from ${z.blockFrom} leaves ${h} h (needs ${P.minNetH} h)`; }
      if (own && state !== "ready" && reason.indexOf(own) !== 0) reason = own + reason;
      return { zone: z, state, reason, span: state === "ready" ? { start: n.start, end: n.end } : state === "limited" ? best : null, hours: state === "ready" ? n.hours : state === "limited" ? h : 0 };
    });
    rows.forEach((r) => { const dep = r.zone.after && rows.find((x) => x.zone.id === r.zone.after);
      if (dep) { r.after = dep.zone.name; if (r.state !== "none" && (dep.state === "out" || dep.state === "none" || dep.state === "unknown")) { r.state = "waiting"; r.reason = `waits on ${dep.zone.name} (${dep.state === "unknown" ? "unconfirmed" : "out"})`; r.span = null; r.hours = 0; } } });
    return { rows, override: override && override.order ? { note: String(override.note || ""), at: override.at || null } : null, sameGrid: true };
  }

  /* ---------- nights ---------- */
  /* local hour and local calendar date for a time in a time zone */
  function localParts(t, tz) {
    const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
    const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return { ymd: `${p.year}-${p.month}-${p.day}`, hour: +p.hour };
  }
  /* night n: 6 PM local on a date to 9 AM local the next day, labelled by the evening's date */
  function nights(classified, profile, { tz = "America/New_York", count = 7, now = classified.length ? classified[0].t : 0, models = null } = {}) {
    const P = cleanProfile(profile), byNight = new Map();
    for (const c of classified) {
      const lp = localParts(c.t, tz); let key = null;
      if (lp.hour >= 18) key = lp.ymd; else if (lp.hour < 9) key = localParts(c.t - 12 * H, tz).ymd;
      if (!key) continue;
      if (!byNight.has(key)) byNight.set(key, []);
      byNight.get(key).push(c);
    }
    const tonight = (() => { const lp = localParts(now, tz); return lp.hour < 9 ? localParts(now - 12 * H, tz).ymd : lp.ymd; })();
    const keys = [...byNight.keys()].filter((k) => k >= tonight).sort().slice(0, count);
    return keys.map((k, n) => {
      const hs = byNight.get(k).filter((c) => c.t + H > now), ok = hs.filter((c) => c.status !== "unavailable");
      const rs = runs(hs), longest = rs.reduce((a, r) => Math.max(a, r.hours), 0);
      const minWb = ok.length ? Math.min(...ok.map((c) => c.wbF)) : null;
      const rain = hs.some((c) => c.reasons && c.reasons.includes("rain")), wind = hs.some((c) => c.reasons && c.reasons.includes("wind"));
      let status = "unavailable";
      if (hs.length && ok.length >= hs.length / 2) status = longest >= P.requiredHours ? "favorable" : minWb != null && minWb <= P.stopWbF ? "marginal" : "tooWarm";
      const out = { date: k, n: n + 1, hours: hs.length, longest, minWbF: minWb, rain, wind, status, outlook: n >= 3 };
      if (models && n >= 3) {
        const mins = Object.entries(models).map(([id, series]) => {
          const v = series.filter((x) => byNight.get(k).some((c) => c.t === x.t)).map((x) => (Number.isFinite(x.wbF) ? x.wbF : wetBulbF(x.tempF, x.rh, x.pressureHpa))).filter(Number.isFinite);
          return v.length ? [id, Math.min(...v)] : null; }).filter(Boolean);
        if (mins.length >= 2) { const vals = mins.map((m) => m[1]); out.models = Object.fromEntries(mins); out.spreadF = Math.max(...vals) - Math.min(...vals); out.disagree = out.spreadF >= 3; }
      }
      return out;
    });
  }

  /* ---------- hour convention ---------- */
  /* Open-Meteo's precipitation, rain, showers and snowfall at hour t are totals for the hour ENDING at t (ws2, #76). This page reads
     every hour as the one STARTING at t, so live hours take those four amounts from hour t + 1; an hour with no next hour gets none
     (null, never 0). Temperature and wind are left as they are. The weather code is "instant for clouds and fog, preceding hour for
     precipitation" (Open-Meteo docs): a precipitation code (WMO 50-99) moves back with the amounts, a cloud or fog code stays.
     The frozen samples are already hour-starting. */
  const ACCUM = ["precipIn", "rainIn", "showersIn", "snowIn"];
  const wetCode = (c) => Number.isFinite(c) && c >= 50;
  const shiftOne = (h, nx) => { const o = { ...h }; ACCUM.forEach((k) => { if (k in o) o[k] = nx && nx[k] != null ? nx[k] : null; });
    if ("ptype" in o) o.ptype = nx ? nx.ptype : null;
    if ("code" in o) { const next = nx ? nx.code : null; o.code = wetCode(next) ? next : wetCode(h.code) ? (Number.isFinite(next) ? next : null) : h.code; }
    return o; };
  function hourStarting(hours) {
    const at = new Map((hours || []).map((h) => [h.t, h]));
    return (hours || []).map((h) => shiftOne(h, at.get(h.t + H)));
  }
  /* the same for BlendPath.wetBulbInputs output: the blend and each source (a source absent next hour gets null here, and
     fromBlend then borrows the blend's shifted value, flagged) */
  function hourStartingBlend(input) {
    const hours = (input && input.hours) || [], at = new Map(hours.map((h) => [h.t, h]));
    return { ...input, hours: hours.map((h) => { const nx = at.get(h.t + H);
      return { ...h, blend: h.blend ? shiftOne(h.blend, nx && nx.blend) : h.blend,
        sources: Object.fromEntries(Object.entries(h.sources || {}).map(([id, v]) => [id, shiftOne(v, nx && nx.sources && nx.sources[id])])) }; }) };
  }

  /* ---------- shared Blend path (ws2's BlendPath.wetBulbInputs shape) ---------- */
  /* { hours: [{ t, blend: {...}, sources: { id: {...} } }], trace } → my hour records: the blend series and one per source.
     A source's missing wind or precipitation falls back to the blended value (flagged), never to 0. */
  const HOUR_KEYS = ["tempF", "tdF", "rh", "pressureHpa", "wbF", "wbPressureBandF", "windMph", "gustMph", "dirDeg", "dirCalm", "dirVariable", "dirAgree", "dirOneModel", "dirSpreadDeg", "precipIn", "rainIn", "showersIn", "snowIn", "code"];
  function fromBlend(input) {
    const hours = (input && input.hours) || [], ids = [], names = {};
    hours.forEach((h) => Object.entries(h.sources || {}).forEach(([id, v]) => { if (!names[id]) { ids.push(id); names[id] = (v && v.name) || id; } }));
    const pickH = (t, v, fb) => { const o = { t }; HOUR_KEYS.forEach((k) => { o[k] = v && v[k] != null ? v[k] : null; }); o.borrowed = [];
      if (fb) ["windMph", "gustMph", "precipIn", "rainIn", "showersIn", "snowIn", "code"].forEach((k) => { if (o[k] == null && fb[k] != null) { o[k] = fb[k]; o.borrowed.push(k); } });
      if (v && v.countedOnce) { o.countedOnce = true; o.sameAs = v.sameAs || null; } /* repeats another source exactly here: weight 0 in the blend (heads-up#76 8070348525) */
      return o; };
    const blend = hours.map((h) => pickH(h.t, h.blend, null));
    const sources = Object.fromEntries(ids.map((id) => [id, { name: names[id], hours: hours.filter((h) => h.sources && h.sources[id]).map((h) => pickH(h.t, h.sources[id], h.blend)) }]));
    return { blend, sources, trace: (input && input.trace) || null };
  }
  /* the next window for the blend and for each source, with the spread of start, end and duration among sources that have one.
     A source with hours but no qualifying run says so (found: false); a source with no hours is "missing". */
  function compareWindows(fb, profile, { now, horizonH = 72 } = {}) {
    const one = (hours) => { if (!hours.length) return { missing: true }; const cl = classify(hours, profile), w = nextWindow(cl, profile, { now, horizonH });
      return w.found ? { found: true, start: w.start, end: w.end, hours: w.hours, limitedBy: w.limitedBy } : { found: false, limitedBy: w.limitedBy, longest: w.longest ? w.longest.hours : 0 }; };
    const sameAsOf = (hours) => { const h = hours.find((x) => x.countedOnce); return h ? h.sameAs || true : null; };
    const blend = one(fb.blend), per = Object.fromEntries(Object.entries(fb.sources).map(([id, s]) => [id, { name: s.name, ...one(s.hours), sameAs: sameAsOf(s.hours) }]));
    const got = Object.values(per).filter((w) => w.found), span = (k) => (got.length ? { min: Math.min(...got.map((w) => w[k])), max: Math.max(...got.map((w) => w[k])) } : null);
    const spread = got.length >= 2 ? { start: span("start"), end: span("end"), hours: span("hours"), n: got.length } : null;
    const startH = spread ? (spread.start.max - spread.start.min) / H : 0, endH = spread ? (spread.end.max - spread.end.min) / H : 0;
    const none = Object.values(per).filter((w) => w.found === false).length, missing = Object.values(per).filter((w) => w.missing).length;
    /* a blended window none of the sources shares closely: some source starts or ends 3+ h away from it */
    const hidden = blend.found && got.some((w) => Math.abs(w.start - blend.start) >= 3 * H || Math.abs(w.end - blend.end) >= 3 * H);
    /* tentative: the blended run is longer than every model's own run (stitched, not continuous support in any one model) */
    const maxModelH = got.length ? Math.max(...got.map((w) => w.hours)) : 0, tentative = blend.found && got.length > 0 && blend.hours > maxModelH;
    const withData = Object.values(per).filter((w) => !w.missing).length;
    return { blend, per, spread, startH, endH, agree: !!spread && startH <= 1 && endH <= 1 && none === 0, none, missing, hidden, tentative, maxModelH, limited: withData < 2 };
  }

  /* ---------- region ---------- */
  /* a lat/lon grid over a box, south-west to north-east, at a fixed step (degrees) */
  function grid({ south, north, west, east, step }) {
    const pts = [];
    for (let la = south; la <= north + 1e-9; la += step) for (let lo = west; lo <= east + 1e-9; lo += step) pts.push({ lat: +la.toFixed(3), lon: +lo.toFixed(3) });
    return pts;
  }
  /* Open-Meteo answers a multi-point request with an array (one object per point, same order); one point is a plain object */
  function hoursFromAnswer(j) {
    const h = (j && j.hourly) || {};
    return (h.time || []).map((t, i) => ({ t: t * 1000, tempF: h.temperature_2m?.[i] ?? null, rh: h.relative_humidity_2m?.[i] ?? null, pressureHpa: h.surface_pressure?.[i] ?? null,
      windMph: h.wind_speed_10m?.[i] ?? null, gustMph: h.wind_gusts_10m?.[i] ?? null, precipIn: h.precipitation?.[i] ?? null, rainIn: h.rain?.[i] ?? null,
      showersIn: h.showers?.[i] ?? null, snowIn: h.snowfall?.[i] ?? null, code: h.weather_code?.[i] ?? null }));
  }
  /* a fo-point/1 payload (canonical SI; the shared point layer) -> hour records. Relative humidity from temperature and dew
     point (Magnus, Alduchov-Eskridge constants), the same humidity the wet bulb would get from any source. A field the
     payload lacks stays null (never 0); with no ptype field the precipitation type is left to the amounts, as before. */
  const magnusRh = (tC, tdC) => (Number.isFinite(tC) && Number.isFinite(tdC) ? Math.min(100, 100 * Math.exp((17.625 * tdC) / (243.04 + tdC) - (17.625 * tC) / (243.04 + tC))) : null);
  function hoursFromPoint(p) {
    const f = (p && p.fields) || {}, v = (k, i) => (f[k] && f[k].values ? f[k].values[i] ?? null : null), num = (x, g) => (Number.isFinite(x) ? g(x) : null);
    return ((p && p.times) || []).map((t, i) => {
      const tC = v("temperature_2m", i), tdC = v("dew_point_2m", i);
      const h = { t: Date.parse(t), tempF: num(tC, cToF), tdF: num(tdC, cToF), rh: magnusRh(tC, tdC), pressureHpa: v("surface_pressure", i),
        windMph: num(v("wind_speed_10m", i), (x) => x * 2.236936), gustMph: num(v("wind_gusts_10m", i), (x) => x * 2.236936), precipIn: num(v("precipitation", i), (x) => x / 25.4) };
      if (f.ptype) h.ptype = v("ptype", i);
      return h;
    });
  }
  /* tonight (6 PM - 9 AM local) at each point: status, longest run, coldest wet bulb */
  function regionTonight(points, answers, profile, { tz = "America/New_York", now, hourEnding = false } = {}) {
    const list = Array.isArray(answers) ? answers : [answers];
    return points.map((p, i) => {
      const raw = list[i] && list[i].schema === "fo-point/1" ? hoursFromPoint(list[i]) : hoursFromAnswer(list[i]);
      const hs = hourEnding ? hourStarting(raw) : raw; if (!hs.length) return { ...p, status: "unavailable", longest: 0, minWbF: null };
      const n = nights(classify(hs, profile), profile, { tz, now: now ?? hs[0].t, count: 1 })[0];
      return n ? { ...p, status: n.status, longest: n.longest, minWbF: n.minWbF, rain: n.rain, wind: n.wind } : { ...p, status: "unavailable", longest: 0, minWbF: null };
    });
  }

  /* a wet bulb for display: whole degrees, except when rounding would land on the start or stop limit from the other side
     (29.4 would read "29", the stop limit, yet counts as too warm), then one decimal rounded away from the limit */
  const wbText = (v, P) => {
    if (!Number.isFinite(v)) return "–";
    const r = Math.round(v);
    for (const L of [P.startWbF, P.stopWbF]) if (r === L && v !== L) return ((v > L ? Math.ceil(v * 10 - 1e-9) : Math.floor(v * 10 + 1e-9)) / 10).toFixed(1);
    return String(r);
  };
  /* parity S7: a partly failed wind run in NOAA's point files. The collector (data-quality contract v1) derives wind speed
     from u and v and records a wind gap only in each point's own quality, never in unavailableHours (tools/noaa-points.py
     drops u and v there). The resort screen and the Region tab both use this. "na" (by design) never counts */
  const GAP_CODES = ["upstream_unavailable", "missing", "stale", "error"];
  function windGaps(member) {
    const q = (member && member.quality) || {}, ix = new Set();
    ["wind_speed_10m", "wind_gusts_10m"].forEach((f) => GAP_CODES.forEach((c) => ((q[f] || {})[c] || []).forEach((i) => ix.add(i))));
    return ix.size;
  }
  return { H, METHOD, windGaps, wbText, wetBulbC, wetBulbF, stullC, fToC, cToF, DEMO_PROFILE, cleanProfile, precipKind, classifyHour, classify, runs, nextWindow, afterCue, nights, localParts, REASON_TEXT, grid, hoursFromAnswer, hoursFromPoint, magnusRh, regionTonight, hourStarting, hourStartingBlend, fromBlend, compareWindows, nextLocal, netWindow, nextUsable, isWet, surfacePlan, DIRS, BANDS, GUNS, DEMO_ZONES, cleanZones, inSector, zonePlan };
});
