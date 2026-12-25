/* Weather Threats: the venue's next 7 days, from official sources, as one row per local day.
   Pure logic (no fetching): ThreatsOutlook.build(input) -> { headline, alerts, days, sources }.
   Levels: 0 information, 1 low, 2 moderate, 3 high, 4 extreme. They order and colour what is shown; each item still names its
   source's own wording (SPC category, WPC risk, NWS product), and a source that did not answer makes that part "not confirmed",
   never quiet. SPC Days 6-8 often say "predictability too low": that is shown as unknown, not as no risk. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./threats-core.js"));
  else root.ThreatsOutlook = factory(root.ThreatsCore);
})(typeof self !== "undefined" ? self : this, function (T) {
  "use strict";
  const SPC_LEVEL = { TSTM: 0, MRGL: 1, SLGT: 2, ENH: 3, MDT: 4, HIGH: 4 }, SPC_NAME = { TSTM: "General thunderstorms", MRGL: "Marginal risk (1 of 5)", SLGT: "Slight risk (2 of 5)", ENH: "Enhanced risk (3 of 5)", MDT: "Moderate risk (4 of 5)", HIGH: "High risk (5 of 5)" };
  const ERO_LEVEL = { MRGL: 1, SLGT: 2, MDT: 3, HIGH: 4 }, ERO_NAME = { MRGL: "Marginal (1 of 4)", SLGT: "Slight (2 of 4)", MDT: "Moderate (3 of 4)", HIGH: "High (4 of 4)" };
  const FIRE_LEVEL = { ELEV: 1, CRIT: 2, EXTM: 3, IDRT: 1, SDRT: 2, P40: 1, P70: 2 }, FIRE_NAME = { ELEV: "Elevated", CRIT: "Critical", EXTM: "Extremely critical", IDRT: "Isolated dry thunderstorms", SDRT: "Scattered dry thunderstorms", P40: "40% chance of critical conditions", P70: "70% chance of critical conditions" };
  const WSSI_LEVELS = ["WWA", "MINOR", "MODERATE", "MAJOR", "EXTREME"], WSSI_NAME = { WWA: "winter weather", MINOR: "Minor", MODERATE: "Moderate", MAJOR: "Major", EXTREME: "Extreme" }, WSSI_LEVEL = { WWA: 0, MINOR: 1, MODERATE: 2, MAJOR: 3, EXTREME: 4 };
  const AQ_LEVEL = { "Unhealthy for Sensitive Groups": 1, Unhealthy: 2, "Very Unhealthy": 3, Hazardous: 4 };
  /* NWS alerts by kind: warnings 3 (tornado, extreme wind 4), watches 2, advisories 1, statements 0 */
  const alertLevel = (ev) => /^(Tornado|Extreme Wind|Hurricane|Storm Surge) Warning/.test(ev) ? 4 : / Warning$/.test(ev) ? 3 : / Watch$/.test(ev) ? 2 : / Advisory$/.test(ev) ? 1 : 0;
  /* the local calendar date (YYYY-MM-DD) of an instant in the venue's zone */
  // one formatter per zone (making a new one per call took over a second on a busy day)
  const fmts = new Map(), localDate = (ms, tz) => { let f = fmts.get(tz); if (!f) { f = new Intl.DateTimeFormat("sv-SE", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }); fmts.set(tz, f); } return f.format(new Date(ms)); };
  const dayLabel = (date, i, tz) => i === 0 ? "Today" : i === 1 ? "Tomorrow" : new Date(date + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

  /* ---------- the day's precipitation type, from the NWS grid's weather types (rows.wx) ----------
     Only what the grid names: rain (rain, showers, drizzle), snow (snow, snow showers), sleet, freezing rain or drizzle. Never
     from temperature, amounts or chance. Phases in the order the grid gives them: one phase ("Rain"), one phase giving way to
     another ("Rain changing to snow"), rain and snow in the same hours ("Rain and snow"), anything else with sleet or freezing
     rain ("Wintry mix: rain, sleet, freezing rain"). No types for the day's hours (missing layer, or past where the types
     reach) or none named: type unknown, and the chance stays "Precipitation chance" with why. Thunder is only noted. */
  const PHASE = [[/^freezing_rain$/, "frz"], [/^freezing_drizzle$/, "frzdz"], [/^sleet$/, "sleet"], [/^(snow|snow_showers)$/, "snow"], [/^(rain|rain_showers|drizzle)$/, "rain"]];
  const PHASE_WORD = { rain: "rain", snow: "snow", sleet: "sleet", frz: "freezing rain", frzdz: "freezing drizzle" };
  const phaseOf = (type) => { const m = PHASE.find(([re]) => re.test(type || "")); return m ? m[1] : null; };
  function precipType(rs) {
    const known = rs.filter((r) => Array.isArray(r.wx)), missing = rs.length - known.length;
    const hrs = known.map((r) => [...new Set(r.wx.map((x) => phaseOf(x.type)).filter(Boolean))]).filter((p) => p.length);
    const thunder = known.some((r) => r.wx.some((x) => /thunder/.test(x.type || "")));
    if (!known.length) return { type: "unknown", phases: [], thunder, note: "precipitation type not in the NWS forecast for this day" };
    if (!hrs.length) return { type: "unknown", phases: [], thunder, note: missing ? "precipitation type not in the NWS forecast for part of this day" : "the NWS forecast names no precipitation type for this day" };
    const order = []; for (const p of hrs) for (const x of p) if (!order.includes(x)) order.push(x);
    const runs = []; for (const p of hrs) { const k = p.slice().sort().join("+"); if (runs[runs.length - 1] !== k) runs.push(k); }
    const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1), word = (x) => PHASE_WORD[x];
    const icy = order.some((x) => x === "sleet" || x === "frz" || x === "frzdz");
    let type, text;
    if (order.length === 1) { type = order[0] === "frzdz" ? "frz" : order[0]; text = cap(word(order[0])); }
    else if (order.length === 2 && runs.length === 2 && !runs.some((k) => k.includes("+"))) { type = icy ? "mix" : "change"; text = cap(word(order[0])) + " changing to " + word(order[1]); }
    else if (!icy && order.length === 2) { type = "change"; text = runs.length > 2 && !runs.some((k) => k.includes("+")) ? "Rain and snow at times" : "Rain and snow"; }
    else { type = "mix"; text = "Wintry mix: " + order.map(word).join(", "); }
    return { type, phases: order, thunder, text, note: missing ? "precipitation type not in the NWS forecast for part of this day" : null };
  }
  /* the day card's lead for the chance. The chance is the day's overall peak, so it never belongs to one phase: a single type that
     the grid gives for all of the day's hours reads "Rain likely"; anything else keeps the type and its sequence but puts the
     word on precipitation as a whole ("Precipitation likely: rain changing to snow", "Precipitation likely: wintry mix (rain,
     sleet)", "Precipitation likely: rain" when the type is given for only part of the day, the card's detail then carrying the type
     note); type unknown "Precipitation
     possible". Likely at 70% or more. The number itself stays in the detail ("peak precipitation chance N%"). */
  function precipLead(p) {
    const pop = p.pop != null ? p.pop : +((String(p.text || "").match(/(\d+)%/) || [])[1] || 0), w = pop >= 70 ? "likely" : "possible"; // an item without its own chance: the one in its text
    if (p.ptype === "unknown" || !p.typeText) return "Precipitation " + w;
    const single = Array.isArray(p.phases) ? p.phases.length === 1 : !/ changing to |^Wintry mix: | and /.test(p.typeText);
    if (single && !p.typeNote) return p.typeText + " " + w;
    const t = p.typeText.replace(/^Wintry mix: (.+)$/, "wintry mix ($1)");
    return "Precipitation " + w + ": " + t.charAt(0).toLowerCase() + t.slice(1);
  }
  /* how the day goes, from the NWS hourly grid: the first and last hour at or near the day's peak chance (50%+, or 40%+ when the
     peak is under 50%), and whether those hours run most of the day. Hours, not a claimed arrival time: the grid's own hours. */
  function wetHours(rs, peak) {
    const cut = peak >= 50 ? 50 : 40, wet = rs.filter((r) => r.pop != null && r.pop >= cut).map((r) => Date.parse(r.t));
    if (!wet.length) return null;
    const s = wet[0], e = wet[wet.length - 1] + 3600e3, n = rs.length;
    return { start: s, end: e, most: wet.length >= Math.max(12, n * 0.7), hours: wet.length, of: n };
  }
  function thunderHours(rs) {
    const th = rs.filter((r) => Array.isArray(r.wx) && r.wx.some((x) => /thunder/.test(x.type || ""))).map((r) => Date.parse(r.t));
    return th.length ? { start: th[0], end: th[th.length - 1] + 3600e3 } : null;
  }
  const STALE48 = "SPC Days 4-8 outlook not current (SPC's latest file is past its valid period)";
  function build(inp) {
    const tz = inp.tz, now = inp.now, pt = [inp.venue.lon, inp.venue.lat], nDays = inp.days || 7;
    const dates = []; for (let i = 0; i < nDays; i++) dates.push(localDate(now + i * 864e5, tz));
    const days = dates.map((date, i) => ({ date, label: dayLabel(date, i, tz), items: [], unknown: [], limits: [] }));
    const at = (ms) => days.find((d) => d.date === localDate(ms, tz));
    /* one winter line per day: WSSI-P can have several windows starting the same day; keep the strongest (level, then chance) */
    const put = (ms, item) => { const d = at(ms); if (!d) return;
      if (item.key === "winter") { const i = d.items.findIndex((x) => x.key === "winter");
        if (i >= 0) { const o = d.items[i]; if (item.level > o.level || (item.level === o.level && (item.pct || 0) > (o.pct || 0))) d.items[i] = item; return; } }
      d.items.push(item); };
    const unknownOn = (ms, why) => { const d = at(ms); if (d && !d.unknown.includes(why)) d.unknown.push(why); };
    /* a failed source that covers the whole week (the NWS grid and alerts, WPC winter, SPC fire, river gauges) leaves every
       day unconfirmed, not just today: otherwise a later day reads as an all-clear it was never checked for */
    const unknownWeek = (why) => { for (const d of days) if (!d.unknown.includes(why)) d.unknown.push(why); };
    /* a known limit of a source (SPC can't say yet for Days 6-8): shown, but not a failure */
    const limitOn = (ms, why) => { const d = at(ms); if (d && !d.limits.includes(why)) d.limits.push(why); };
    const inside = (g) => g && T.contains(g, pt);
    /* approaching: the highest area within 100 miles that is higher than the venue's own (distance and direction from the venue) */
    const NEAR_KM = 161, nearHigher = (ps, levelOf, atLevel) => { let best = null; for (const p of ps) { if (!p.geometry || inside(p.geometry)) continue; const lv = levelOf(p); if (!(lv > atLevel)) continue; const r = T.relation({ kind: "outlook", geometry: p.geometry }, inp.venue, NEAR_KM); if (r.kind === "near" && (!best || lv > best.lv || (lv === best.lv && r.km < best.r.km))) best = { p, lv, r }; } return best; };
    const nearText = (b) => Math.max(1, Math.round(T.miles(b.r.km))) + " mi " + b.r.dir;
    /* a convective day's afternoon (12Z start + 6 h) decides which local day it belongs to */
    /* overnight (local midnight to 12Z) the convective day in progress started yesterday: still in force, it belongs on today,
       not on a date before the week where it would vanish (ws4, heads-up#76) */
    const today = (ms, endMs) => (localDate(ms, tz) < days[0].date && endMs > now ? now : ms);
    const mid = (p) => { const s = Date.parse(p.validStart), e = p.validEnd ? Date.parse(p.validEnd) : s + 864e5; return today(s + 6 * 3600e3, e); };
    /* SPC and WPC Day N start at 12Z, N-1 days after the convective day in progress: the afternoon of Day N from the clock alone.
       A failed product that never loaded has no date of its own; it is still marked on its day, never skipped (heads-up#76) */
    const u12 = new Date(now - 12 * 3600e3), day1 = Date.UTC(u12.getUTCFullYear(), u12.getUTCMonth(), u12.getUTCDate(), 12);
    const dayN = (n) => today(day1 + (n - 1) * 864e5 + 6 * 3600e3, day1 + n * 864e5);
    const failedOn = (o, n) => (o && o.validStart ? mid(o) : dayN(n));
    /* an official product's valid period, kept with its line so the card can say it (a period, not storm timing) */
    const span = (a, b) => { const s = typeof a === "number" ? a : Date.parse(a), e = typeof b === "number" ? b : Date.parse(b); return isFinite(s) && isFinite(e) ? [s, e] : null; };

    // SPC Days 1-3: the highest category over the venue
    for (const d of [1, 2, 3]) {
      const st = (inp.states.spc || {})[d], ps = (inp.spc || []).filter((p) => p.day === d);
      if (st !== "ok") { const ref = ps[0] || null; unknownOn(failedOn(ref || (inp.spcDayStart && inp.spcDayStart[d] ? { validStart: inp.spcDayStart[d] } : null), d), "SPC Day " + d + " outlook not confirmed"); continue; }
      const top = T.outlookAt(ps, pt); if (top) put(mid(top), { key: "severe", level: SPC_LEVEL[top.category] || 0, text: top.category === "TSTM" ? "Thunderstorms possible" : "Severe storms: " + SPC_NAME[top.category], source: "SPC Day " + d, link: "day" + d, valid: span(top.validStart, top.validEnd) });
      const nb = nearHigher(ps.filter((p) => p.category !== "TSTM"), (p) => SPC_LEVEL[p.category] || 0, top ? SPC_LEVEL[top.category] || 0 : 0);
      if (nb) put(mid(nb.p), { key: "severe", level: Math.max(0, nb.lv - 1), text: "Nearby: " + SPC_NAME[nb.p.category] + ", " + nearText(nb), source: "SPC Day " + d, link: "day" + d, near: true, valid: span(nb.p.validStart, nb.p.validEnd) });
    }
    // SPC Days 4-8: 15% / 30% areas; "predictability too low" is unknown
    /* SPC's Day 4-8 files can stop updating (on Dec 21, 2026 they still held the Dec 2 issuance, valid Dec 5-10). A file past
       its valid end is not current: it is never placed by its own old dates (it used to fall outside the week and vanish), and
       its Day 4-8 slots in this week say so instead of reading quiet. Same rule and wording as Blend and Severe
       (official-hazards.js): validEnd at or before now. SPC Day N starts at 12Z, N-1 days after the convective day in progress. */
    const old48 = (inp.spc48 || []).filter((o) => !o.failed && o.validEnd && Date.parse(o.validEnd) <= now);
    if (old48.length) {
      const fresh = new Set((inp.spc48 || []).filter((o) => !old48.includes(o) && o.validStart).map((o) => localDate(mid(o), tz)));
      for (let n = 4; n <= 8; n++) { const ms = dayN(n); if (!fresh.has(localDate(ms, tz))) unknownOn(ms, STALE48); } }
    for (const o of inp.spc48 || []) {
      if (old48.includes(o)) continue;
      if (o.failed) { unknownOn(failedOn(o, o.day), "SPC Day " + o.day + " outlook not confirmed"); continue; }
      const hit = o.products.filter((p) => inside(p.geometry)).sort((a, b) => b.prob - a.prob)[0];
      if (hit) put(mid(o), { key: "severe", level: hit.prob >= 30 ? 3 : 2, text: "Severe storms: " + hit.prob + "% chance within 25 miles", source: "SPC Day " + o.day, link: null, valid: span(o.validStart, o.validEnd) });
      const nb = nearHigher(o.products, (p) => (p.prob >= 30 ? 3 : 2), hit ? (hit.prob >= 30 ? 3 : 2) : 0);
      if (nb) put(mid(o), { key: "severe", level: Math.max(0, nb.lv - 1), text: "Nearby: " + nb.p.prob + "% severe area, " + nearText(nb), source: "SPC Day " + o.day, link: null, near: true, valid: span(o.validStart, o.validEnd) });
      else if (o.status === "predictability-too-low") limitOn(mid(o), "SPC can't say yet for severe storms (Day " + o.day + ": predictability too low)");
    }
    // WPC excessive rainfall Days 1-5
    for (const o of inp.ero || []) {
      if (o.failed) { unknownOn(failedOn(o, o.day), "WPC Day " + o.day + " rainfall outlook not confirmed"); continue; }
      const hit = (o.products || []).filter((p) => inside(p.geometry)).sort((a, b) => (ERO_LEVEL[b.category] || 0) - (ERO_LEVEL[a.category] || 0))[0];
      if (hit) put(mid(o), { key: "rain", level: ERO_LEVEL[hit.category] || 1, text: "Excessive rainfall: " + ERO_NAME[hit.category], source: "WPC Day " + o.day, link: o.day <= 3 ? "day" + o.day : null, valid: span(hit.validStart || o.validStart, hit.validEnd || o.validEnd) });
      const nb = nearHigher(o.products || [], (p) => ERO_LEVEL[p.category] || 0, hit ? ERO_LEVEL[hit.category] || 0 : 0);
      if (nb && o.validStart) put(mid(o), { key: "rain", level: Math.max(0, nb.lv - 1), text: "Nearby: excessive rainfall " + ERO_NAME[nb.p.category] + ", " + nearText(nb), source: "WPC Day " + o.day, link: o.day <= 3 ? "day" + o.day : null, near: true, valid: span(o.validStart, o.validEnd) });
    }
    // SPC fire weather Days 1-8 (the highest of the day's parts)
    if (inp.states.fire === "ok") {
      const byDay = new Map(); for (const p of inp.fire || []) if (inside(p.geometry)) { const k = p.day, cur = byDay.get(k); if (!cur || (FIRE_LEVEL[p.category] || 0) > (FIRE_LEVEL[cur.category] || 0)) byDay.set(k, p); }
      for (const p of byDay.values()) put(mid(p), { key: "fire", level: FIRE_LEVEL[p.category] || 1, text: "Fire weather: " + (FIRE_NAME[p.category] || p.category), source: "SPC fire Day " + p.day, link: "fire", valid: span(p.validStart, p.validEnd) });
    } else if (inp.states.fire && inp.states.fire !== "off") unknownWeek("SPC fire weather outlooks not confirmed");
    // WPC WSSI-P (winter): the highest impact level with at least a 30% chance, per window
    if (inp.states.wssi === "ok") for (const w of inp.wssi || []) {
      let top = null; for (const L of WSSI_LEVELS) if ((w.levels[L] || 0) >= 30) top = L;
      if (top && top !== "WWA") put(Date.parse(w.start) + 6 * 3600e3, { key: "winter", level: WSSI_LEVEL[top], text: "Winter storm impacts: " + w.levels[top] + "% chance of " + WSSI_NAME[top] + " or worse", pct: w.levels[top], source: "WPC WSSI-P", link: "winter", valid: span(w.start, w.end) });
      else if (top === "WWA") put(Date.parse(w.start) + 6 * 3600e3, { key: "winter", level: 0, text: "Winter weather possible (" + w.levels.WWA + "%)", pct: w.levels.WWA, source: "WPC WSSI-P", link: "winter", valid: span(w.start, w.end) });
    } else if (inp.states.wssi === "failed") unknownWeek("WPC winter outlook not confirmed");
    // NHC: the venue inside a forecast cone, or inside a 7-day formation area
    for (const p of inp.nhc || []) if (inside(p.geometry)) {
      if (p.kind === "tctrack" && p.part === "cone") put(now, { key: "tropical", level: 3, text: "Inside the forecast cone of " + (p.name || "a tropical system"), source: "NHC", link: "active" });
      else if (p.kind === "tcoutlook") put(now, { key: "tropical", level: (p.prob7 || 0) >= 60 ? 2 : 1, text: "In NHC's 7-day formation area (" + (p.prob7 || "?") + " chance)", source: "NHC", link: "active" });
    }
    // the NWS forecast grid: gusts, heat index, wind chill / feels-like, rain chance, per local day
    if (inp.grid && inp.grid.rows) {
      const by = new Map(); for (const r of inp.grid.rows) { const k = localDate(Date.parse(r.t), tz); if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
      for (const d of days) { const rs = by.get(d.date); if (!rs || !rs.length) continue; const max = (k) => rs.reduce((m, r) => (r[k] != null && (m == null || r[k] > m) ? r[k] : m), null), min = (k) => rs.reduce((m, r) => (r[k] != null && (m == null || r[k] < m) ? r[k] : m), null);
        const g = max("gust"), h = max("heat"), c = min("feels"), pop = max("pop");
        if (g != null && g >= 25) d.items.push({ key: "wind", level: g >= 58 ? 3 : g >= 40 ? 2 : g >= 30 ? 1 : 0, text: "Gusts to " + g + " mph", source: "NWS forecast", link: null });
        if (h != null && h >= 90) d.items.push({ key: "heat", level: h >= 125 ? 3 : h >= 103 ? 2 : 1, text: "Heat index to " + h + "°F", source: "NWS forecast", link: null });
        if (c != null && c <= 20) d.items.push({ key: "cold", level: c <= -30 ? 3 : c <= -15 ? 2 : c <= 10 ? 1 : 0, text: "Feels like " + c + "°F", source: "NWS forecast", link: null });
        /* the day's forecast amounts (NWS grid): liquid, and for snow, sleet or ice the grid's own snowfall and ice totals.
           Forecast information, never a threat level: official heavy-rain threats come from WPC's ERO and NWS flood alerts above.
           Coverage is said, never implied (as for the rain amount, claude/thr01-rain-amount-coverage): the hours we hold must start
           at local midnight (or now, on Today) and run without a gap; when they stop before the day ends, the amounts name the hour
           they run to ("through 6 AM"). Hours missing or skipped: no amount (the chance and type still show). */
        const Q = inp.grid.qpf || [], seg = (t) => Q.find((x) => t >= x.t0 && t < x.t1);
        const amt = Q.length && rs.every((r) => seg(Date.parse(r.t))) ? rs.reduce((s, r) => { const x = seg(Date.parse(r.t)); return s + x.in * 3600e3 / (x.t1 - x.t0); }, 0) : null;
        const t0s = rs.map((r) => Date.parse(r.t)), end = t0s[t0s.length - 1] + 3600e3;
        const whole = t0s.every((t, i) => !i || t - t0s[i - 1] === 3600e3) && (d === days[0] || localDate(t0s[0] - 3600e3, tz) !== d.date);
        const through = localDate(end, tz) === d.date ? "through " + new Date(end).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }).replace(":00", "") : "";
        const cover = through ? " " + through : d === days[0] ? " for the rest of today" : "";
        const pt = precipType(rs), frozen = pt.phases.some((x) => x !== "rain");
        const sumOf = (k) => (rs.every((r) => r[k] != null) ? rs.reduce((s, r) => s + r[k], 0) : null), sn = whole && frozen ? sumOf("snow") : null, ic = whole && frozen ? sumOf("ice") : null;
        const amounts = [whole && amt != null && amt >= 0.05 ? "about " + (Math.round(amt * 20) / 20).toFixed(2) + " in" + (frozen ? " liquid (melted)" : "") : null,
          sn != null && sn >= 0.1 ? "snow about " + sn.toFixed(1) + " in" : null, ic != null && ic >= 0.01 ? "ice about " + ic.toFixed(2) + " in" : null].filter(Boolean);
        /* the chance is the highest hourly NWS chance in the day's hours (a peak, not a chance for the whole day, and not one
           type's chance): said as such, apart from the type words */
        const chance = "peak precipitation chance " + pop + "%";
        if (pop != null && pop >= 40) d.items.push({ key: "precip", level: 0, text: (pt.type === "unknown" ? "Peak precipitation chance " + pop + "%" : pt.text + " · " + chance) + (amounts.length ? " · " + amounts.join(" · ") + cover : ""), source: "NWS forecast", link: null,
          amountIn: amounts.length && amt != null && amt >= 0.05 && whole ? amt : null, amountsThrough: amounts.length ? (through ? new Date(end).toISOString() : null) : null,
          hours: wetHours(rs, pop), thunderHours: thunderHours(rs),
          ptype: pt.type, phases: pt.phases, thunder: pt.thunder, typeNote: pt.note, typeText: pt.type === "unknown" ? null : pt.text, pop, popIs: "peak", liquid: frozen && amounts.length > 0 && amt != null && amt >= 0.05 && whole }); }
    } else if (inp.states.grid === "failed") unknownWeek("NWS forecast for the venue not confirmed");
    // NOAA river gauges within 25 miles: forecast (or observed) at or above action stage, on the day it is expected
    const GL = { action: 0, minor: 1, moderate: 2, major: 3 }, GW = { action: "action stage", minor: "minor flooding", moderate: "moderate flooding", major: "major flooding" };
    for (const g of inp.gauges || []) {
      const d = T.pointDistance(pt, g.point); if (T.miles(d.km) > 25) continue;
      if (g.obs && GL[g.obs.category] != null && g.obs.category !== "action") put(now, { key: "river", level: GL[g.obs.category], text: g.name + ": " + GW[g.obs.category] + " now (" + g.obs.value + " " + g.obs.unit + ")", source: "NOAA river gauge", link: null });
      if (g.fcst && GL[g.fcst.category] != null && g.fcst.time) put(Date.parse(g.fcst.time), { key: "river", level: GL[g.fcst.category], text: g.name + ": forecast " + GW[g.fcst.category] + " (" + g.fcst.value + " " + g.fcst.unit + ")", source: "NOAA river forecast", link: null });
    }
    if (inp.states.gauges === "failed") unknownWeek("NOAA river gauges not confirmed");
    // AirNow forecast for the venue's reporting area
    for (const p of inp.aq || []) { const lv = AQ_LEVEL[p.category]; if (lv) put(Date.parse(p.validDate + "T18:00:00Z"), { key: "air", level: lv, text: "Air quality: " + p.category + (p.aqi ? " (AQI " + p.aqi + ")" : "") + (p.pollutant ? ", " + p.pollutant : ""), source: "AirNow forecast", link: null }); }
    // NWS alerts covering the venue: listed on top, and on each day they cover
    const alerts = (inp.alerts || []).map((a) => ({ event: a.event, level: alertLevel(a.event), headline: a.headline || "", start: Date.parse(a.onset || a.effective), end: Date.parse(a.ends || a.expires), sender: a.senderName || "" }))
      .filter((a) => isFinite(a.end) && a.end > now).sort((a, b) => b.level - a.level || a.start - b.start);
    for (const a of alerts) for (const d of days) { const d0 = Date.parse(new Date(d.date + "T00:00:00Z").toISOString()), s = localDate(Math.max(a.start, now), tz), e = localDate(a.end - 1, tz); if (d.date >= s && d.date <= e) d.items.push({ key: "alert", level: a.level, text: a.event, source: "NWS", office: a.sender ? a.sender.replace(/^NWS\s+/, "") : "", link: "active", valid: span(a.start, a.end), inEffect: a.start <= now && d === days[0] }); }
    if (inp.states.alerts === "failed") unknownWeek("NWS alerts for the venue not confirmed");
    /* what leads a day (Brad, #76: "option A"): the most consequential hazard for the venue. An NWS warning in force that day
       always leads (a watch or advisory ranks by its level, ahead of others on a tie). Otherwise expected impact ("impact": the item's level, with a likely precipitation (70%+), winter weather
       possible and any feels-like at 20°F or below counting as at least Low), then this order on a tie: alerts, storms and
       tropical, heavy rain / snow / ice (the likelier first), cold and heat, wind, then the rest. Gusts lead only when wind is
       the main concern; otherwise they stay a detail. Levels are not changed: "impact" only orders and labels. */
    const RANK = { alert: 0, severe: 1, tropical: 1, rain: 2, river: 2, winter: 2, precip: 2, cold: 3, heat: 3, wind: 4 };
    const impactOf = (x) => x.key === "alert" ? (x.level >= 3 ? 10 + x.level : x.level) : x.key === "precip" ? (x.pop >= 70 ? Math.max(x.level, 1) : x.level)
      : x.key === "winter" || x.key === "cold" ? Math.max(x.level, 1) : x.level;
    const chanceOf = (x) => x.key === "precip" ? x.pop || 0 : x.key === "winter" ? x.pct || 0 : 100; // official outlooks and gauges: as given
    const order = (a, b) => b.impact - a.impact || (RANK[a.key] ?? 5) - (RANK[b.key] ?? 5) || chanceOf(b) - chanceOf(a) || b.level - a.level;
    for (const d of days) {
      for (const x of d.items) { x.impact = impactOf(x); if (x.key === "precip" && x.typeText !== undefined) x.leadText = precipLead(x) + " · peak precipitation chance " + x.pop + "%"; }
      d.items.sort(order); d.lead = d.items.find((x) => x.impact >= 1) || null;
    }
    // the headline: the most consequential day lead ahead (earliest on a tie)
    let best = null; days.forEach((d, i) => { const it = d.lead; if (it && (!best || order(it, best.it) < 0)) best = { it, d, i }; });
    const unknownAll = [...new Set(days.flatMap((d) => d.unknown))];
    const headline = best ? { level: Math.min(best.it.impact > 10 ? best.it.impact - 10 : best.it.impact, 4), text: best.it.leadText || best.it.text, when: best.d.label, source: best.it.source }
      : { level: 0, text: unknownAll.length ? "Outlook not fully confirmed" /* never an all-clear while a source is unknown (heads-up#76) */ : "No significant threats in the next " + nDays + " days", when: null, source: null };
    return { headline, alerts, days, unknown: unknownAll };
  }
  return { build, alertLevel, localDate, precipType, precipLead };
});
