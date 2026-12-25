/* Mountain Operations core (prototype, forecast-ops #223, spec 8046943148): new snow by the operator's report cutoff, per band
   (base / mid / summit), grooming against operator work windows, lift weather against operator-set check levels, and weather
   inputs for patrol. Pure functions over hour-starting records; no DOM.
   Hard limits (spec): no avalanche danger rating, safe/not-safe, routing, mitigation, closure or lift operating call; no
   universal thresholds (every limit is the operator's, the demo values are illustrative); unsupported fields stay unavailable. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.MountainCore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const H = 3600e3;
  const fin = (x) => typeof x === "number" && Number.isFinite(x);
  const r1 = (x) => Math.round(x * 10) / 10;

  /* ---------- Mountain Time ---------- */
  const PARTS = {};
  function fmtr(tz) { return PARTS[tz] || (PARTS[tz] = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })); }
  function localParts(t, tz) {
    const o = {}; fmtr(tz).formatToParts(new Date(t)).forEach((p) => { if (p.type !== "literal") o[p.type] = +p.value; });
    return { y: o.year, m: o.month, d: o.day, h: o.hour % 24, mi: o.minute };
  }
  const offsetMin = (t, tz) => { const p = localParts(t, tz); return Math.round((Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - Math.floor(t / 60000) * 60000) / 60000); };
  /* a local wall time → UTC ms. A time skipped by the spring change (e.g. 2:30 AM) moves to the first instant after the gap
     (gap: true); a repeated time in the fall takes its first occurrence. */
  function zoned(y, m, d, h, mi, tz) {
    const want = Date.UTC(y, m - 1, d, h, mi);
    const cands = [want - offsetMin(want, tz) * 60000];
    cands.push(want - offsetMin(cands[0], tz) * 60000);
    const ok = cands.filter((t) => { const p = localParts(t, tz); return p.y === y && p.m === m && p.d === d && p.h === h && p.mi === mi; }).sort((a, b) => a - b);
    if (ok.length) return { t: ok[0], gap: false };
    return { t: Math.max(...cands) - mi * 60000, gap: true }; // the gap starts on the hour
  }
  const hhmm = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || "")); return m && +m[1] < 24 && +m[2] < 60 ? { h: +m[1], mi: +m[2] } : null; };
  /* the next report cutoff at or after now (a wall time in Mountain Time), the one before it, and the report period between
     them (23 h or 25 h across a time change) */
  function cutoffs(now, at, tz) {
    const c = hhmm(at) || { h: 5, mi: 0 }, p = localParts(now, tz);
    const day = (dd) => { const u = new Date(Date.UTC(p.y, p.m - 1, p.d + dd)); return zoned(u.getUTCFullYear(), u.getUTCMonth() + 1, u.getUTCDate(), c.h, c.mi, tz); };
    let next = day(0); if (next.t <= now) next = day(1);
    const nd = localParts(next.t, tz), prev = (() => { const u = new Date(Date.UTC(nd.y, nd.m - 1, nd.d - 1)); return zoned(u.getUTCFullYear(), u.getUTCMonth() + 1, u.getUTCDate(), c.h, c.mi, tz); })();
    const periodH = Math.round((next.t - prev.t) / H * 10) / 10; // 23.5 h when a cutoff falls in the spring gap
    return { next: next.t, prev: prev.t, periodH, gap: next.gap, dst: periodH !== 24 };
  }

  /* ---------- operator settings (demo values are illustrative; every limit belongs to the operator) ---------- */
  const DEMO_OPS = { cutoff: "05:00", workStart: "21:00", workEnd: "05:00", openAt: "09:00", settleH: 1, groomGustMph: 40, groomSnowRate: 1.5,
    lifts: [{ id: "a", name: "Lift A", from: "base", to: "mid", exposure: "sheltered, below treeline", checkGustMph: null },
      { id: "b", name: "Lift B", from: "mid", to: "summit", exposure: "ridge, above treeline", checkGustMph: null }] };
  const num = (v, lo, hi, d) => { const x = typeof v === "string" && v.trim() === "" ? NaN : +v; return v === null ? null : fin(x) ? Math.min(hi, Math.max(lo, x)) : d; };
  function cleanOps(o) {
    const s = o && typeof o === "object" ? o : {}, D = DEMO_OPS;
    const t = (v, d) => (hhmm(v) ? String(v).padStart(5, "0") : d);
    const lifts = (Array.isArray(s.lifts) && s.lifts.length ? s.lifts : D.lifts).slice(0, 8).map((l, i) => ({
      id: String((l && l.id) || "l" + (i + 1)).slice(0, 12), name: String((l && l.name) || "Lift " + (i + 1)).slice(0, 40),
      from: ["base", "mid", "summit"].includes(l && l.from) ? l.from : "base", to: ["base", "mid", "summit"].includes(l && l.to) ? l.to : "mid",
      exposure: String((l && l.exposure) || "").slice(0, 60), checkGustMph: l && l.checkGustMph != null && l.checkGustMph !== "" ? num(l.checkGustMph, 5, 120, null) : null }));
    return { cutoff: t(s.cutoff, D.cutoff), workStart: t(s.workStart, D.workStart), workEnd: t(s.workEnd, D.workEnd), openAt: t(s.openAt, D.openAt),
      settleH: num(s.settleH, 0, 12, D.settleH), groomGustMph: s.groomGustMph === null ? null : num(s.groomGustMph, 5, 120, D.groomGustMph),
      groomSnowRate: s.groomSnowRate === null ? null : num(s.groomSnowRate, 0.1, 10, D.groomSnowRate), lifts };
  }

  /* ---------- sums ---------- */
  /* hours in [a, b): the sum of a field, how many hours had it, and how many hours the interval should have */
  function sumOver(hours, a, b, key) {
    const want = Math.round((b - a) / H), inn = hours.filter((h) => h.t >= a && h.t < b), have = inn.filter((h) => fin(h[key]));
    const lastT = (hours || []).reduce((m, h) => (fin(h.t) && h.t > m ? h.t : m), -Infinity), beyond = Math.max(0, Math.min(want, Math.ceil((b - Math.max(a, lastT + H)) / H)));
    return { sum: r1(have.reduce((s, h) => s + h[key], 0)), n: have.length, expected: want, missing: want - have.length, beyond, end: beyond ? lastT + H : null, complete: have.length === want, from: a, to: b };
  }
  /* wet precipitation: the model's own precipitation type when it names one (ws2's HRRR ptype). The type is instantaneous at
     the hour's start while the amount covers the hour, so "none" (or no type) with precipitation falls back to the air temperature */
  const WET_PTYPES = new Set(["rain", "mix", "freezing", "sleet"]);
  const isWetPrecip = (h) => fin(h.precipIn) && h.precipIn > 0.004 && (typeof h.ptype === "string" && h.ptype !== "none" ? WET_PTYPES.has(h.ptype) : fin(h.wbF) ? h.wbF > 32 : fin(h.tempF) && h.tempF > 33);
  const FREEZING_CODES = new Set([56, 57, 66, 67]);

  /* the next storm (snow hours, gaps of up to 6 h bridged) starting within the next 72 h or under way now */
  function storm(hours, now) {
    const sn = hours.filter((h) => h.t >= now - 24 * H && h.t < now + 72 * H && fin(h.snowIn) && h.snowIn >= 0.05).map((h) => h.t);
    if (!sn.length) return null;
    const runs = []; let cur = null;
    for (const t of sn) { if (cur && t - cur.end <= 7 * H) cur.end = t; else { cur = { start: t, end: t }; runs.push(cur); } }
    const r = runs.find((x) => x.end >= now - H) || null; if (!r) return null;
    const end = r.end + H, snow = sumOver(hours, r.start, end, "snowIn"), liq = sumOver(hours, r.start, end, "precipIn");
    return { start: r.start, end, snow: snow.sum, liquid: liq.sum, complete: snow.complete, missing: snow.missing };
  }

  /* ---------- morning snow report, per band ---------- */
  function reportBand(band, now, ops, cut) {
    const hs = band.hours || [], byCutoff = sumOver(hs, now, cut.next, "snowIn"), period = sumOver(hs, cut.prev, cut.next, "snowIn");
    const roll24 = sumOver(hs, now, now + 24 * H, "snowIn"), liquid = sumOver(hs, now, cut.next, "precipIn");
    const ahead = hs.filter((h) => h.t >= now && h.t < now + 72 * H && fin(h.snowIn)), peak = ahead.reduce((a, h) => (!a || h.snowIn > a.snowIn ? h : a), null);
    const st = storm(hs, now);
    /* snow-to-liquid: only from a model-native snow field (prov.snowIn.native), never from a fixed conversion such as
       Open-Meteo's snowfall; shown only with 0.10 in+ of liquid */
    const sp = (band.prov && band.prov.snowIn) || {}, enough = liquid.sum >= 0.1 && byCutoff.sum > 0;
    const ratio = !enough ? null : sp.native === true ? { value: Math.round(byCutoff.sum / liquid.sum), prov: sp.source || "model-native snowfall" } : { value: null, prov: sp.source || "model snowfall" };
    return { id: band.id, name: band.name, elevFt: band.elevFt, modelElevFt: band.modelElevFt ?? null, gridId: band.gridId || null,
      byCutoff, period, roll24, liquid, peak: peak && peak.snowIn > 0 ? { rate: r1(peak.snowIn), t: peak.t } : null, storm: st, ratio };
  }
  /* bands that share one model grid point carry identical forecasts: say so */
  function sharedGrid(bands) {
    const by = {}; bands.forEach((b) => { if (b.gridId) (by[b.gridId] = by[b.gridId] || []).push(b.id); });
    return Object.values(by).filter((ids) => ids.length > 1);
  }
  function report(area, now, opsIn) {
    const ops = cleanOps(opsIn), cut = cutoffs(now, ops.cutoff, area.tz), bands = (area.bands || []).map((b) => reportBand(b, now, ops, cut));
    const vals = bands.filter((b) => b.byCutoff.n > 0).map((b) => b.byCutoff.sum);
    return { cut, bands, range: vals.length ? { min: Math.min(...vals), max: Math.max(...vals) } : null, shared: sharedGrid(area.bands || []) };
  }

  /* ---------- observed (crew / stake entries) ---------- */
  /* observed new snow only from a timestamped entry with an author; measured new snow, depth and SWE stay separate fields */
  function cleanObs(list) {
    return (Array.isArray(list) ? list : []).map((e) => ({ id: String((e && e.id) || "").slice(0, 20), band: ["base", "mid", "summit"].includes(e && e.band) ? e.band : null,
      kind: e && e.kind === "crew" ? "crew" : "stake", t: fin(e && e.t) ? e.t : null, newIn: num(e && e.newIn, 0, 200, null), depthIn: num(e && e.depthIn, 0, 1000, null),
      sweIn: num(e && e.sweIn, 0, 200, null), by: String((e && e.by) || "").trim().slice(0, 40) }))
      .filter((e) => e.band && e.t && e.by && (e.newIn != null || e.depthIn != null || e.sweIn != null));
  }
  /* the latest entry per band within the report period that ends at or before now's cutoff window */
  function observedFor(list, bandId, cut, now) {
    const xs = cleanObs(list).filter((e) => e.band === bandId && e.t <= now && e.t > cut.prev - 24 * H).sort((a, b) => b.t - a.t);
    return xs[0] || null;
  }
  /* a station's depth or SWE change over 24 h: a trend, never an exact new-snow or storm SWE total */
  function stationTrend(st, field, now, staleH = 6) {
    const xs = ((st && st.obs) || []).filter((o) => o.field === field && fin(o.value) && o.t <= now).sort((a, b) => a.t - b.t);
    /* no reading in this window, but the source says when it last reported (ws2's lastReportT): stale, with that time */
    if (!xs.length) return fin(st && st.lastReportT) && st.lastReportT <= now ? { state: "stale", last: null, t: st.lastReportT, agoH: Math.round((now - st.lastReportT) / H) } : { state: "missing" };
    /* the 24 h change needs a reading 23-25 h before the latest one; otherwise there is no 24 h change */
    const last = xs[xs.length - 1], ago = (now - last.t) / H;
    const base = xs.filter((o) => Math.abs(last.t - o.t - 24 * H) <= H).sort((a, b) => Math.abs(last.t - a.t - 24 * H) - Math.abs(last.t - b.t - 24 * H))[0];
    return { state: ago > staleH ? "stale" : "ok", last: last.value, t: last.t, agoH: Math.round(ago), change24: base ? r1(last.value - base.value) : null };
  }

  /* ---------- observation path (forecast-ops #223 8049664087, item 1) ----------
     What was observed, hour by hour, up to a replay time: resort stake/crew entries, a nearby snow sensor (SNOTEL depth and
     air temperature), wet bulb only where a station reports humidity, and ridge wind. Each source says whether it's a
     nearby public sensor or a resort lift instrument; none of the public stations is a lift instrument. Nothing after the
     replay time is used, and each source's state (ok, stale, missing) is judged as of that time. wbF(tempF, rh, pressureHpa)
     is passed in (SnowmakingCore.wetBulbF in the page) so this file stays standalone. Pressure is the station's own reading
     in that hour when it reports one, else the standard atmosphere at the station's elevation (labelled); with neither,
     or when wbF gives no value, the wet bulb is left blank, never 0. */
  function obsPath(stations, entries, cursor, opt = {}) {
    const hours = opt.hours || 6, staleH = opt.staleH || 3, wbF = typeof opt.wbF === "function" ? opt.wbF : null;
    const st = Array.isArray(stations) ? stations : [], snow = st.find((s) => s.kind === "snotel"), ridge = st.find((s) => s.kind === "anemometer" && s.public);
    const lift = st.find((s) => s.kind === "anemometer" && !s.public);
    const upTo = (s, field) => ((s && s.obs) || []).filter((o) => o.field === field && fin(o.value) && o.t <= cursor);
    const inHour = (xs, t) => xs.filter((o) => o.t >= t && o.t < t + H);
    const lastIn = (xs, t) => { const v = inHour(xs, t); return v.length ? v.reduce((a, b) => (b.t > a.t ? b : a)) : null; };
    const state = (s, fields) => { if (!s) return { state: "none" };
      const ts = fields.flatMap((f) => upTo(s, f).map((o) => o.t)); if (fin(s.lastReportT) && s.lastReportT <= cursor) ts.push(s.lastReportT);
      if (!ts.length) return { state: "missing" }; const last = Math.max(...ts), agoH = Math.round((cursor - last) / H * 10) / 10;
      return { state: agoH > staleH ? "stale" : "ok", lastT: last, agoH }; };
    const end = Math.floor(cursor / H) * H, sd = upTo(snow, "depthIn"), stf = upTo(snow, "tempF"), srh = upTo(snow, "rhPct");
    const rw = upTo(ridge, "windMph"), rg = upTo(ridge, "gustMph"), rdir = upTo(ridge, "dirDeg"), rtf = upTo(ridge, "tempF"), rrh = upTo(ridge, "rhPct");
    const lw = upTo(lift, "windMph"), lg = upTo(lift, "gustMph");
    const ent = cleanObs(entries).filter((e) => e.t <= cursor);
    const stdP = (s) => (s && fin(s.elevFt) ? 1013.25 * Math.pow(1 - 2.25577e-5 * s.elevFt * 0.3048, 5.25588) : null);
    const pUsed = new Set();
    const wb = (s, t, tf, rh) => { const a = lastIn(tf, t), b = lastIn(rh, t); if (!a || !b || !wbF) return null;
      const own = lastIn(upTo(s, "pressureHpa"), t), p = own ? own.value : stdP(s); if (!fin(p)) return null;
      const v = wbF(a.value, b.value, p); if (!fin(v)) return null; pUsed.add(own ? "station" : "standard"); return r1(v); };
    const rows = [];
    for (let t = end; t > end - hours * H; t -= H) {
      const d = lastIn(sd, t), tf = lastIn(stf, t), w = lastIn(rw, t), g = inHour(rg, t), dir = lastIn(rdir, t), rt = lastIn(rtf, t), lwv = lastIn(lw, t), lgv = inHour(lg, t);
      rows.push({ t, partial: t + H > cursor,
        entries: ent.filter((e) => e.t >= t && e.t < t + H).sort((a, b) => a.t - b.t),
        snow: d || tf ? { depthIn: d ? d.value : null, tempF: tf ? Math.round(tf.value) : null, wbF: wb(snow, t, stf, srh) } : null,
        ridge: w || g.length || rt ? { windMph: w ? Math.round(w.value) : null, gustMph: g.length ? Math.round(Math.max(...g.map((o) => o.value))) : null, dir: dir ? compass(dir.value) : null,
          tempF: rt ? Math.round(rt.value) : null, wbF: wb(ridge, t, rtf, rrh) } : null,
        lift: lwv || lgv.length ? { windMph: lwv ? Math.round(lwv.value) : null, gustMph: lgv.length ? Math.round(Math.max(...lgv.map((o) => o.value))) : null } : null });
    }
    const humid = rows.some((r) => (r.snow && fin(r.snow.wbF)) || (r.ridge && fin(r.ridge.wbF)));
    return { cursor, hours, rows,
      sources: [
        { id: "entries", kind: "resort", what: "Snow stake or crew entry", name: "Resort entries (this device)", ...(ent.length ? { state: "ok", lastT: Math.max(...ent.map((e) => e.t)) } : { state: "none" }) },
        { id: "snow", kind: "public", what: "Nearby snow sensor", name: snow ? snow.name : null, elevFt: snow ? snow.elevFt : null, ...state(snow, ["depthIn", "tempF"]) },
        { id: "ridge", kind: "public", what: "Nearby ridge wind sensor, not a lift instrument", name: ridge ? ridge.name : null, elevFt: ridge ? ridge.elevFt : null, ...state(ridge, ["windMph", "gustMph"]) },
        { id: "lift", kind: "resort", what: "Lift wind instrument", name: lift ? lift.name : null, elevFt: lift ? lift.elevFt : null, ...state(lift, ["windMph", "gustMph"]) }],
      wetBulb: humid ? "observed" : "none",
      wbPressure: !humid ? null : pUsed.has("standard") ? "standard" : "station" };
  }

  /* ---------- grooming against the operator's work window ---------- */
  function workWindow(now, ops, tz, dayOffset = 0) {
    const s = hhmm(ops.workStart), e = hhmm(ops.workEnd), o = hhmm(ops.openAt), p = localParts(now, tz);
    const at = (dd, x) => { const u = new Date(Date.UTC(p.y, p.m - 1, p.d + dd)); return zoned(u.getUTCFullYear(), u.getUTCMonth() + 1, u.getUTCDate(), x.h, x.mi, tz).t; };
    let start = at(dayOffset, s), end = at(dayOffset, e); if (end <= start) end = at(dayOffset + 1, e);
    let open = at(dayOffset, o); while (open < end) open += 24 * H; open = (() => { const q = localParts(open, tz); return zoned(q.y, q.m, q.d, o.h, o.mi, tz).t; })();
    return { start, end, open };
  }
  /* one band over one work window: hours that break the operator's own criteria, the longest clean stretch, why it shortened,
     and what the crew should confirm. Nothing here recommends a machine or a method. */
  function groomBand(band, w, ops) {
    const hs = (band.hours || []).filter((h) => h.t >= w.start && h.t < w.end), want = Math.round((w.end - w.start) / H);
    const bad = (h) => { const why = [];
      if (!fin(h.gustMph) || !fin(h.snowIn) || !fin(h.tempF)) why.push("data");
      if (ops.groomGustMph != null && fin(h.gustMph) && h.gustMph > ops.groomGustMph) why.push("gust");
      if (ops.groomSnowRate != null && fin(h.snowIn) && h.snowIn > ops.groomSnowRate) why.push("snow");
      if (isWetPrecip(h)) why.push("rain");
      return why; };
    const marks = []; for (let t = w.start; t < w.end; t += H) { const h = hs.find((x) => x.t === t); marks.push({ t, why: h ? bad(h) : ["data"] }); }
    let best = null, cur = null;
    for (const m of marks) { if (!m.why.length) { if (!cur) cur = { start: m.t, end: m.t + H }; else cur.end = m.t + H; if (!best || cur.end - cur.start > best.end - best.start) best = { ...cur }; } else cur = null; }
    const reasons = [...new Set(marks.flatMap((m) => m.why))];
    const settleEnd = best ? best.end + ops.settleH * H : null;
    const checks = [];
    const snowIn = sumOver(band.hours || [], w.start, w.end, "snowIn");
    if (snowIn.sum >= 0.5) checks.push({ key: "snow", text: `${snowIn.sum} in of new snow forecast during the window` });
    const temps = hs.filter((h) => fin(h.tempF)).map((h) => h.tempF), crossed = temps.length > 1 && Math.min(...temps) <= 32 && Math.max(...temps) > 32;
    const before = (band.hours || []).filter((h) => h.t >= w.start - 12 * H && h.t < w.start && fin(h.tempF)), thawed = before.filter((h) => h.tempF > 32).length;
    if (crossed) checks.push({ key: "refreeze", text: "Air crosses freezing during the window: check the surface for thaw or refreeze" });
    else if (thawed && temps.length && Math.min(...temps) <= 32) checks.push({ key: "refreeze", text: `Above freezing for ${thawed} h before the window, then below: check the surface for refreeze` });
    if (hs.some(isWetPrecip)) checks.push({ key: "rain", text: "Rain or mixed precipitation forecast: check the surface" });
    const vis = hs.filter((h) => fin(h.visMi)); if (vis.some((h) => h.visMi < 0.5)) checks.push({ key: "vis", text: "Low visibility forecast (under ½ mi)" });
    return { id: band.id, name: band.name, window: w, hours: want, clean: best ? { start: best.start, end: best.end, hours: Math.round((best.end - best.start) / H) } : null,
      full: !!best && best.start === w.start && best.end === w.end, covered: hs.length, reasons, settleEnd, readyBeforeOpen: settleEnd != null ? settleEnd <= w.open : null, checks };
  }
  function groom(area, now, opsIn) {
    const ops = cleanOps(opsIn), tz = area.tz;
    /* tonight's window (or the one under way), then the next one as the alternate */
    let w0 = workWindow(now, ops, tz, -1); if (w0.end <= now) w0 = workWindow(now, ops, tz, 0);
    if (w0.end <= now) w0 = workWindow(now, ops, tz, 1);
    const w1 = workWindow(w0.start + 24 * H + H, ops, tz, 0);
    const alt = w1.start > w0.start ? w1 : workWindow(now, ops, tz, 1);
    return (area.bands || []).map((b) => ({ ...groomBand(b, w0, ops), alternate: groomBand(b, alt, ops) }));
  }

  /* ---------- lift weather: a scheduled check, never a lift state ---------- */
  const DIRS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  const compass = (d) => (fin(d) ? DIRS[Math.round(((d % 360) + 360) % 360 / 22.5) % 16] : null);
  function lifts(area, now, opsIn, stations, horizonH = 24) {
    const ops = cleanOps(opsIn), band = (id) => (area.bands || []).find((b) => b.id === id);
    return ops.lifts.map((l) => {
      const top = band(l.to) || band(l.from), hs = ((top && top.hours) || []).filter((h) => h.t >= now && h.t < now + horizonH * H);
      const g = hs.filter((h) => fin(h.gustMph)), maxG = g.reduce((a, h) => (!a || h.gustMph > a.gustMph ? h : a), null);
      const w = hs.filter((h) => fin(h.windMph)), maxW = w.reduce((a, h) => (!a || h.windMph > a.windMph ? h : a), null);
      const over = l.checkGustMph != null ? g.find((h) => h.gustMph >= l.checkGustMph) : null;
      const codes = hs.filter((h) => fin(h.code)), pts = hs.filter((h) => typeof h.ptype === "string");
      const icing = pts.length ? (pts.some((h) => h.ptype === "freezing") ? { state: "flag", text: "Freezing rain in the forecast", t: pts.find((h) => h.ptype === "freezing").t } : { state: "none", text: "No freezing rain forecast" })
        : !codes.length ? { state: "unavailable", text: "Icing: no weather code from this source" }
        : codes.some((h) => FREEZING_CODES.has(h.code)) ? { state: "flag", text: "Freezing precipitation in the forecast", t: codes.find((h) => FREEZING_CODES.has(h.code)).t } : { state: "none", text: "No freezing precipitation forecast" };
      const vis = hs.some((h) => fin(h.visMi)) ? { state: "ok", min: Math.min(...hs.filter((h) => fin(h.visMi)).map((h) => h.visMi)) } : { state: "unavailable" };
      const an = (stations || []).find((s) => s.kind === "anemometer" && s.band === (top && top.id));
      const anemo = an ? stationTrend(an, "gustMph", now, 2) : { state: "none" };
      return { id: l.id, name: l.name, from: l.from, to: l.to, exposure: l.exposure, band: top ? top.id : null, bandName: top ? top.name : null, elevFt: top ? top.elevFt : null,
        missing: horizonH - g.length, maxGust: maxG ? { v: Math.round(maxG.gustMph), t: maxG.t, dir: compass(maxG.dirDeg) } : null, maxWind: maxW ? { v: Math.round(maxW.windMph), t: maxW.t } : null,
        checkLevel: l.checkGustMph, check: over ? { t: over.t, v: Math.round(over.gustMph) } : null, icing, vis, anemometer: an ? { name: an.name, public: !!an.public, note: an.note || null, ...anemo } : null };
    });
  }

  /* ---------- weather inputs for patrol (no rating, no routing, no decision) ---------- */
  function shifts(hours, now, horizonH = 72) {
    const hs = hours.filter((h) => h.t >= now && h.t < now + horizonH * H && fin(h.dirDeg) && fin(h.windMph) && h.windMph >= 5), out = [];
    let ref = hs[0];
    for (const h of hs.slice(1)) { const dd = Math.abs(((h.dirDeg - ref.dirDeg) % 360 + 540) % 360 - 180); if (dd >= 67.5) { out.push({ t: h.t, from: compass(ref.dirDeg), to: compass(h.dirDeg) }); ref = h; } }
    return out;
  }
  function patrol(area, now, opsIn, stations) {
    const ops = cleanOps(opsIn), bands = area.bands || [], top = bands.find((b) => b.id === "summit") || bands[bands.length - 1];
    const periods = [12, 24, 48, 72].map((n) => ({ h: n, rows: bands.map((b) => {
      const hs = b.hours || [], s = sumOver(hs, now, now + n * H, "snowIn"), l = sumOver(hs, now, now + n * H, "precipIn");
      const ahead = hs.filter((h) => h.t >= now && h.t < now + n * H), rate = ahead.filter((h) => fin(h.snowIn)).reduce((a, h) => Math.max(a, h.snowIn), 0);
      return { id: b.id, snow: s, liquid: l, rate: r1(rate) }; }) }));
    const ridge = top ? (top.hours || []).filter((h) => h.t >= now && h.t < now + 72 * H) : [];
    const g = ridge.filter((h) => fin(h.gustMph)), maxG = g.reduce((a, h) => (!a || h.gustMph > a.gustMph ? h : a), null);
    /* levels: heights at or below a band's model ground (ws2 flags them) mean snow, or below-freezing air, all the way down */
    const level = (key, below) => { const hs = bands.flatMap((b) => (b.hours || []).filter((h) => h.t >= now && h.t < now + 72 * H));
      const up = hs.filter((h) => fin(h[key]) && !h[below]), down = hs.filter((h) => h[below]).length;
      return up.length ? { min: Math.min(...up.map((h) => h[key])), max: Math.max(...up.map((h) => h[key])), belowGround: down > 0 } : down ? { min: null, max: null, belowGround: true } : null; };
    const snowLevel = level("snowLevelFt", "snowLevelBelowGround"), freezingLevel = level("freezingLevelFt", "freezingBelowGround");
    const warming = bands.map((b) => { const hs = (b.hours || []).filter((h) => h.t >= now && h.t < now + 72 * H && fin(h.tempF));
      const mx = hs.reduce((a, h) => (!a || h.tempF > a.tempF ? h : a), null); return { id: b.id, name: b.name, maxF: mx ? Math.round(mx.tempF) : null, t: mx ? mx.t : null, above: hs.filter((h) => h.tempF > 32).length }; });
    /* rain-on-snow potential: wet precipitation at a band whose snow cover is known; without snow-cover data, say so */
    const snotel = (stations || []).find((s) => s.kind === "snotel");
    const cover = (b) => { const hs = b.hours || []; if (hs.some((h) => fin(h.snowDepthIn) && h.snowDepthIn > 0)) return true; if (snotel && snotel.band === b.id) { const d = stationTrend(snotel, "depthIn", now, 48); return d.state !== "missing" ? d.last > 0 : null; } return null; };
    const ros = bands.map((b) => { const wet = (b.hours || []).filter((h) => h.t >= now && h.t < now + 72 * H && isWetPrecip(h)), c = cover(b);
      return { id: b.id, name: b.name, wetHours: wet.length, first: wet.length ? wet[0].t : null, last: wet.length ? wet[wet.length - 1].t + H : null, cover: c, state: !wet.length ? "none" : c === true ? "potential" : c === false ? "noCover" : "unknownCover" }; });
    return { periods, ridge: top ? { id: top.id, name: top.name, maxGust: maxG ? { v: Math.round(maxG.gustMph), t: maxG.t, dir: compass(maxG.dirDeg) } : null, shifts: shifts(top.hours || [], now) } : null,
      snowLevel, freezingLevel, warming, ros };
  }

  /* ---------- where conditions differ, and what needs a crew check ---------- */
  function differences(area, now, rep, pat) {
    const out = [], bands = area.bands || [];
    if (rep.range && rep.range.max - rep.range.min >= 2) {
      const hi = rep.bands.reduce((a, b) => (b.byCutoff.sum > a.byCutoff.sum ? b : a)), lo = rep.bands.reduce((a, b) => (b.byCutoff.sum < a.byCutoff.sum ? b : a));
      out.push({ key: "snow", text: `${hi.name} ${hi.byCutoff.sum} in vs ${lo.name} ${lo.byCutoff.sum} in by the cutoff` });
    }
    const wet = pat.ros.filter((r) => r.wetHours > 0); if (wet.length && wet.length < bands.length) out.push({ key: "phase", text: `Rain or mixed at ${wet.map((r) => r.name).join(" and ")}, snow above` });
    const gusts = bands.map((b) => { const g = (b.hours || []).filter((h) => h.t >= now && h.t < now + 24 * H && fin(h.gustMph)).map((h) => h.gustMph); return { name: b.name, v: g.length ? Math.round(Math.max(...g)) : null }; }).filter((x) => x.v != null);
    if (gusts.length > 1) { const hi = gusts.reduce((a, b) => (b.v > a.v ? b : a)), lo = gusts.reduce((a, b) => (b.v < a.v ? b : a)); if (hi.v - lo.v >= 15) out.push({ key: "wind", text: `Gusts ${hi.v} mph at ${hi.name} vs ${lo.v} mph at ${lo.name} (next 24 h)` }); }
    if (pat.snowLevel && pat.snowLevel.min != null) out.push({ key: "level", text: `NWS snow level ${Math.round(pat.snowLevel.min / 100) * 100}–${Math.round(pat.snowLevel.max / 100) * 100} ft` });
    return out;
  }
  function crewChecks(gr, lf, rep, obs) {
    const out = [];
    gr.forEach((g) => { if (!g.full) out.push({ key: "groom-" + g.id, area: "Grooming", text: `${g.name}: ${g.clean ? `clean stretch ${g.clean.hours} of ${g.hours} h` : "no clean stretch"} in tonight's window` });
      g.checks.forEach((c) => out.push({ key: c.key + "-" + g.id, area: "Grooming", text: `${g.name}: ${c.text}` })); });
    lf.forEach((l) => { if (l.check) out.push({ key: "lift-" + l.id, area: "Lifts", text: `${l.name}: scheduled check, gusts forecast to reach ${l.check.v} mph (your check level ${l.checkLevel} mph)`, t: l.check.t });
      if (l.icing.state === "flag") out.push({ key: "ice-" + l.id, area: "Lifts", text: `${l.name}: freezing precipitation in the forecast`, t: l.icing.t });
      if (l.anemometer && l.anemometer.state !== "ok") out.push({ key: "anemo-" + l.id, area: "Lifts", text: `${l.name}: ${l.anemometer.public ? "public ridge station " : ""}${l.anemometer.name} ${l.anemometer.state === "stale" ? "reading is stale" : "has no reading"}` }); });
    rep.bands.forEach((b) => { if (!b.byCutoff.complete) out.push({ key: "data-" + b.id, area: "Snow report", text: `${b.name}: ${b.byCutoff.missing} forecast hour${b.byCutoff.missing === 1 ? "" : "s"} missing before the cutoff` });
      if (!obs[b.id] && b.byCutoff.sum >= 1) out.push({ key: "stake-" + b.id, area: "Snow report", text: `${b.name}: no stake or crew reading entered yet` }); });
    /* the same check at several bands (e.g. bands that share one grid point) reads once: "Lower and Mid: ..." */
    const merged = [];
    for (const c of out) { const m = /^([^:]+): (.*)$/.exec(c.text), body = m ? m[2] : c.text, prev = m && merged.find((x) => x.area === c.area && x.body === body && x.t === c.t);
      if (prev) { prev.names.push(m[1]); prev.text = `${prev.names.length > 2 ? prev.names.slice(0, -1).join(", ") + " and " + prev.names.at(-1) : prev.names.join(" and ")}: ${body}`; prev.key += "+" + c.key; } else merged.push({ ...c, body, names: m ? [m[1]] : [] }); }
    return merged.map(({ body, names, ...c }) => c);
  }

  return { H, DEMO_OPS, cleanOps, localParts, offsetMin, zoned, cutoffs, sumOver, storm, reportBand, report, sharedGrid, cleanObs, observedFor, stationTrend, obsPath,
    workWindow, groomBand, groom, compass, lifts, shifts, patrol, differences, crewChecks, isWetPrecip };
});
