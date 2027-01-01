/* Winter on the commercial data profile (preview, ?data=commercial): direct sources only, no Open-Meteo request.
   - Snow and ice amounts: the official NWS forecast grid (snow, ice) beside NOAA NBM's and the HRRR's own snowfall (each
     model's native ASNOW, model guidance; HRRR to the end of its run, about 48 h), from our point files (feeds/points/nbm-sites.json,
     hrrr-sites.json). Never blended, and precipitation is never turned into snow.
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
  const SOURCES = [{ file: "nbm", name: "NBM", maxAgeH: 18 }, { file: "hrrr", name: "HRRR", maxAgeH: 10 }];
  const TYPE = { rain: "Rain", snow: "Snow", sleet: "Sleet", freezing_rain: "Freezing rain", freezing: "Freezing rain", mix: "Mix" }; // NWS says "freezing"
  const NBM_TYPE = [["snow", "ptype_probability_snow"], ["sleet", "ptype_probability_ice_pellets"], ["freezing_rain", "ptype_probability_freezing_rain"], ["rain", "ptype_probability_rain"]];
  const fin = (v) => typeof v === "number" && isFinite(v);
  const FLAGS = ["rain_flag", "snow_flag", "freezing_rain_flag", "ice_pellets_flag"];
  const kmTo = (w, p) => Math.hypot((w.lat - p.lat) * 111.2, (w.lon - p.lon) * 111.2 * Math.cos((w.lat * Math.PI) / 180));
  const siteNear = (f, w) => (f && f.points || []).find((p) => kmTo(w, p) <= 3);
  /* The zone when the NWS gave none (its points lookup failed): never guessed (not the browser's, not Eastern by default).
     The picked venue's own zone, else our public site's zone when a loaded point file has the site within 3 km, else
     null: times then stay in UTC and say the zone is unknown (FOLD.tzUnknown). P12. */
  const SITE_ZONE = { cvg: "America/New_York", den: "America/Denver" };
  const zoneFor = (files, where, ownTz) => {
    if (ownTz) return ownTz;
    for (const f of files || []) { const p = siteNear(f, where); if (p && SITE_ZONE[p.id]) return SITE_ZONE[p.id]; }
    return null;
  };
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
    /* the collector's type flags (CRAIN, CSNOW, CFRZR, CICEP), which fromNoaaPoints leaves out: the page needs them to tell a
       dry hour (all four present and 0) from a missing one (any null), since the collector writes ptype null for both */
    const pt = f.points.find((x) => x.id === site.id), hh = pt && pt.members && pt.members.deterministic && pt.members.deterministic.hourly;
    const flags = hh && FLAGS.some((k) => Array.isArray(hh[k])) ? { at: new Map(f.times.map((t, i) => [Date.parse(t), i])), v: FLAGS.map((k) => hh[k] || []) } : null;
    return { pay, site, flags };
  }

  /* an accumulation as intervals in inches: each hourly value is the hour ending at its time; longer windows as given */
  function accum(pay, k) {
    const f = pay && pay.fields[k]; if (!f) return null;
    const out = [];
    (f.values || []).forEach((v, i) => { if (v != null) { const e = Date.parse(pay.times[i]); out.push({ s: e - H, e, v: v / CM_IN }); } });
    (f.intervals || []).forEach((x) => { if (x.v != null) out.push({ s: Date.parse(x.s), e: Date.parse(x.e), v: x.v / CM_IN }); });
    return out;
  }
  const valueAt = (pay, k, m) => { const f = pay && pay.fields[k], i = f && f.values ? pay.times.indexOf(new Date(m).toISOString()) : -1; return i < 0 ? null : f.values[i]; };

  /* 6-hour blocks on the UTC synoptic hours (00, 06, 12, 18), which NBM and NWS intervals both follow; the first starts now */
  function blocks(now, hours, step = 6) {
    const s0 = Math.floor(now / H) * H, end = s0 + hours * H, out = [];
    let s = s0;
    while (s < end) { const e = Math.min(end, (Math.floor(s / (step * H)) + 1) * step * H); out.push({ s, e }); s = e; }
    return out;
  }

  /* everything the page draws, from the NWS answer (OpsData.loadNWS), the two point files and the NWS axis helpers (OpsCore.nws) */
  function build({ nw, files, where, now, hours = 72, P, N }) {
    const used = {}, missing = [], notHere = [];
    SOURCES.forEach((s, k) => { const r = readSource(s, files[k], where, P, now); if (r.pay) used[s.file] = { ...r, name: s.name, cycle: files[k].cycle }; else (r.notHere ? notHere : missing).push({ name: s.name, why: r.why }); });
    const nwsOk = !!(nw && nw.ok), grid = nwsOk ? nw.parts.grid : null;
    const nwsIv = (k) => (grid && grid.properties[k] ? N.intervals(grid.properties[k]) : null);
    const nwsSnow = nwsIv("snowfallAmount"), nwsIce = nwsIv("iceAccumulation"), nbmSnow = used.nbm ? accum(used.nbm.pay, "snowfall") : null;
    /* the HRRR's own snowfall (ASNOW), only when its file carries it (files before the collector added it have no column) */
    const hrrrSnow = used.hrrr && used.hrrr.pay.fields.snowfall ? accum(used.hrrr.pay, "snowfall") : null;
    const tot = (ivs, s, e) => { if (!ivs) return null; const t = N.totalOver(ivs, s, e); return t.covers ? t : { covers: false }; };
    const amounts = blocks(now, hours).map((b) => ({ ...b, nbm: tot(nbmSnow, b.s, b.e), hrrr: tot(hrrrSnow, b.s, b.e), nwsSnow: tot(nwsSnow, b.s, b.e), nwsIce: tot(nwsIce, b.s, b.e) }));
    const s0 = amounts.length ? amounts[0].s : now, e0 = amounts.length ? amounts[amounts.length - 1].e : now;
    const total = { s: s0, e: e0, nbm: tot(nbmSnow, s0, e0), hrrr: tot(hrrrSnow, s0, e0), nwsSnow: tot(nwsSnow, s0, e0), nwsIce: tot(nwsIce, s0, e0) };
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
    /* type in 3-hour blocks over the next 48 h (the HRRR's reach): the most common type each source shows in the block */
    const ms = (b) => Array.from({ length: (b.e - b.s) / H }, (_, i) => b.s + (i + 1) * H); // model values: the hours ending inside the block
    const starts = (b) => Array.from({ length: (b.e - b.s) / H }, (_, i) => b.s + i * H); // NWS wording is a state over intervals: each hour's start
    const axMs = nwsOk ? blocks(now, 48, 3).flatMap(starts) : [], nwsAx = nwsOk ? N.onAxis(nw, axMs) : null;
    const mode = (xs) => { const c = {}; xs.filter(Boolean).forEach((x) => (c[x] = (c[x] || 0) + 1)); const k = Object.keys(c).sort((a, b) => c[b] - c[a]); return k.length ? k : null; };
    const ptype = blocks(now, 48, 3).map((b) => {
      const hrs = ms(b);
      const nws = nwsAx ? mode(starts(b).map((m) => nwsAx.ptype[axMs.indexOf(m)])) : null;
      /* HRRR: the most common type in the block's hours; with none, [] (DRY) only when every hour inside its run has all four
         flags present and 0. Any flag missing is no data (null), never DRY (ws13's QA) */
      let hrrr = null;
      if (used.hrrr) {
        const last = Date.parse(used.hrrr.pay.times[used.hrrr.pay.times.length - 1]), inRun = hrs.filter((m) => m <= last);
        hrrr = mode(inRun.map((m) => valueAt(used.hrrr.pay, "ptype", m)));
        if (!hrrr && inRun.length) { const F = used.hrrr.flags, dry = (m) => { const i = F ? F.at.get(m) : undefined; return i !== undefined && F.v.every((a) => a[i] === 0); };
          hrrr = inRun.every(dry) ? [] : null; }
      }
      /* NBM: each type's highest chance in the block (they need not sum to 100); 10% or more is listed, highest first */
      let nbm = null;
      if (used.nbm) {
        const pct = NBM_TYPE.map(([t, k]) => [t, Math.max(-1, ...hrs.map((m) => valueAt(used.nbm.pay, k, m)).filter(fin))]);
        const known = pct.filter(([, v]) => v >= 0);
        nbm = known.length ? known.filter(([, v]) => v >= 10).sort((a, b) => b[1] - a[1]) : null;
      }
      return { ...b, nws, hrrr, nbm };
    });
    return { iv: { nbm: nbmSnow, hrrr: hrrrSnow, nwsSnow, nwsIce }, used, missing, notHere, odds, nwsOk, nwsGridOk: !!grid, nwsReason: nw && !nw.ok ? nw.reason : null, amounts, total, ptype,
      reach: used.hrrr ? Date.parse(used.hrrr.pay.times[used.hrrr.pay.times.length - 1]) : null,
      nwsReach: nwsSnow && nwsSnow.length ? Math.max(...nwsSnow.map((x) => x.e)) : null,
      /* the end of the NWS grid's own validTimes: past it the NWS gives no weather wording at all, so no type is no data, not
         dry. Inside it, wording without precipitation is dry (ws13's review of #323) */
      nwsTypeEnd: grid && grid.properties.validTimes ? (N.interval(grid.properties.validTimes) || {}).e ?? null : null,
      nbmReach: nbmSnow && nbmSnow.length ? Math.max(...nbmSnow.map((x) => x.e)) : null };
  }

  /* the lead: what could stick, how much and when, from what the sources show; plain words on a dry window. Never a tier */
  const SNOW_SHOWN = 0.05, ICE_SHOWN = 0.005; // the table's own rounding: under these a block reads 0 or T
  function lead(r) {
    const hi = (t) => (t && t.covers ? t.upper : null);
    /* onset: the source's first value with any amount above 0 in the block, as { s, e, exact }. Only an hourly value (1 h or
       less) gives an exact start; a longer one (NWS 6 h intervals, NBM 6 h windows) is a forecast window, said as its start to
       end, never "from" its start (Brad, via ws0). With no value found, the block itself is the window */
    const onsetIn = (ivs, b) => { const x = (ivs || []).filter((y) => y.s < b.e && y.e > b.s && y.v > 0).sort((y, z) => y.s - z.s || (y.e - y.s) - (z.e - z.s))[0];
      return x ? { s: x.s, e: x.e, exact: x.e - x.s <= H } : { s: b.s, e: b.e, exact: false }; };
    const firstOf = (k, min) => { const b = r.amounts.find((x) => hi(x[k]) != null && hi(x[k]) >= min); return b ? onsetIn(r.iv && r.iv[k], b) : null; };
    /* the HRRR's own snowfall counts too: hourly, so its onset is an exact start (ws13, #84: an HRRR-only snow read as dry) */
    const when = { nwsSnow: firstOf("nwsSnow", SNOW_SHOWN), nwsIce: firstOf("nwsIce", ICE_SHOWN), nbm: null, nbmGap: null, hrrr: firstOf("hrrr", SNOW_SHOWN) };
    /* NBM: the first block whose snow shows; a block its values don't cover (a gap inside the run) still counts when its known
       hours alone show snow: then "snow from" is the first known snowy hour, and the missing span is named (ws4/ws13) */
    for (const b of r.amounts) {
      if (b.nbm && b.nbm.covers) { if (hi(b.nbm) >= SNOW_SHOWN) { when.nbm = onsetIn(r.iv && r.iv.nbm, b); break; } continue; }
      const known = (r.iv && r.iv.nbm ? r.iv.nbm : []).filter((x) => x.s >= b.s && x.e <= b.e && x.v != null).sort((x, y) => x.s - y.s);
      if (!known.length || known.reduce((a, x) => a + Math.max(0, x.v), 0) < SNOW_SHOWN) continue;
      when.nbm = onsetIn(known, b);
      const holes = []; let m = b.s; known.forEach((x) => { if (x.s > m) holes.push({ s: m, e: x.s }); m = Math.max(m, x.e); }); if (m < b.e) holes.push({ s: m, e: b.e });
      when.nbmGap = holes; break;
    }
    /* an hourly onset at the window's start whose previous hour also has snow was already under way when the window opened:
       onsetIn only sees values inside the block, so the start clips it; flag it so the lead marks it (ws13's QA, P12.5). Every
       onset onTxt words: the snow sources and NWS ice (ws4); the guidance ice lines (iceParts) are P27 */
    const started = (o, ivs) => (o && o.exact && o.s === r.total.s && (ivs || []).some((y) => y.e === o.s && y.e - y.s <= H && y.v > 0) ? { ...o, under: true } : o);
    when.nwsSnow = started(when.nwsSnow, r.iv && r.iv.nwsSnow); when.nwsIce = started(when.nwsIce, r.iv && r.iv.nwsIce); when.nbm = started(when.nbm, r.iv && r.iv.nbm); when.hrrr = started(when.hrrr, r.iv && r.iv.hrrr);
    const peak = (key) => { if (!r.odds) return null; let best = null;
      r.odds.rows.forEach((x) => { const v = !x.pastRun && x.v && x.v[key]; if (typeof v === "number" && (!best || v > best.v)) best = { v, s: x.s, e: x.e }; }); return best; };
    const oddsReach = r.odds ? Math.max(r.total.s, ...r.odds.rows.filter((x) => x.v && !x.pastRun).map((x) => x.e)) : null;
    /* any source with snow or ice makes the window wet: never "No snow or ice amounts" while one of them shows some */
    const wet = [when.nwsSnow, when.nwsIce, when.nbm, when.hrrr].some((x) => x != null);
    /* how far some amount source (the NWS grid, NBM snowfall, the HRRR's snowfall) reaches into the window: a dry headline
       is said only that far */
    const reaches = [r.nwsOk ? r.nwsReach : null, r.used.nbm ? r.nbmReach : null, r.iv && r.iv.hrrr ? r.reach : null].filter((x) => x != null && x > r.total.s);
    const amtReach = reaches.length ? Math.min(Math.max(...reaches), r.total.e) : null;
    /* with no amount to show, what still signals snow or ice (ws13, #84): a frozen type in a source's wording or guidance, or
       a trace (an amount above 0 under the table's rounding). Each source's first block with it; never read as an all-clear */
    const FROZEN = { snow: "snow", freezing_rain: "freezing rain", freezing: "freezing rain", sleet: "sleet", mix: "wintry mix" }, signs = [];
    const ICE_TYPE = { freezing_rain: "freezing rain", freezing: "freezing rain", sleet: "sleet" };
    if (!wet) {
      [["nws", "NWS forecast wording"], ["hrrr", "HRRR guidance"], ["nbm", "NBM guidance"]].forEach(([k, src]) => {
        const seen = new Set();
        (r.ptype || []).forEach((b) => { if (b.e <= r.total.s || b.s >= r.total.e || !Array.isArray(b[k])) return;
          b[k].map((t) => (Array.isArray(t) ? t[0] : t)).forEach((t) => { const w = FROZEN[t]; if (w && !seen.has(w)) { seen.add(w); signs.push({ kind: "type", what: w, src, s: b.s, e: b.e }); } }); }); });
      [["nwsSnow", "snow", "NWS"], ["nwsIce", "ice", "NWS"], ["nbm", "snow", "NBM guidance"], ["hrrr", "snow", "HRRR guidance"]].forEach(([k, what, src]) => {
        const b = r.amounts.find((x) => x[k] && x[k].covers && x[k].upper > 0); if (b) signs.push({ kind: "trace", what, src, s: b.s, e: b.e }); });
    }
    /* with snow showing, an ice type no NWS ice amount covers is named too (ws8's review of train A): freezing rain and sleet
       are the higher-impact hazard and never hide behind snow. Each source's first block with it */
    const ice = [];
    if (wet && when.nwsIce == null) {
      [["nws", "NWS forecast wording"], ["hrrr", "HRRR guidance"], ["nbm", "NBM guidance"]].forEach(([k, src]) => {
        const seen = new Set();
        (r.ptype || []).forEach((b) => { if (b.e <= r.total.s || b.s >= r.total.e || !Array.isArray(b[k])) return;
          b[k].map((t) => (Array.isArray(t) ? t[0] : t)).forEach((t) => { const w = ICE_TYPE[t]; if (w && !seen.has(w)) { seen.add(w); ice.push({ what: w, src, s: b.s, e: b.e }); } }); }); });
    }
    return { wet, when, amtReach, signs, ice, first: wet ? Math.min(...[when.nwsSnow, when.nwsIce, when.nbm, when.hrrr].filter((x) => x != null).map((x) => x.s)) : null,
      measurable: peak("snowfall_probability_gt_0p1in"), inch: peak("snowfall_probability_gt_1in"), oddsReach: oddsReach > r.total.s ? oddsReach : null };
  }

  /* ---- drawing (strings only) ---- */
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const amt = (t, d = 1) => { if (t == null) return "—"; if (!t.covers) return '<span class="msg" title="This run does not cover the whole block">n/a</span>'; const f = (v) => (v < 0.05 && d === 1 ? (v > 0 ? "T" : "0") : v.toFixed(d));
    return t.exact || Math.abs(t.upper - t.lower) < (d === 2 ? 0.005 : 0.05) ? f(t.lower) : `${f(t.lower)}–${f(t.upper)}`; };
  /* "Sun 1 AM" / "1 AM", built from the parts so every browser writes the same: older ICU (Chromium 130, CI's) puts a comma
     after the weekday ("Sun, 1 AM") and some put a narrow no-break space before AM */
  /* tz null: the location's zone is unknown; times are in UTC and labelled so */
  const when = (m, tz, withDay) => { const p = new Intl.DateTimeFormat("en-US", { timeZone: tz || "UTC", weekday: withDay ? "short" : undefined, hour: "numeric" }).formatToParts(new Date(m));
    const v = (t) => (p.find((x) => x.type === t) || {}).value || "";
    return [withDay ? v("weekday") : "", v("hour"), v("dayPeriod")].filter(Boolean).join(" "); };
  const day = (m, tz) => new Intl.DateTimeFormat("en-CA", { timeZone: tz || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(m));
  const zone = (m, tz) => { if (!tz) return FOLD.tzUnknown; try { return new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date(m)).find((x) => x.type === "timeZoneName").value; } catch (e) { return tz; } };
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
  /* the old footnote's first half stays at the bottom (ws0, ws9's review): its pavement-versus-grass clause is covered by LEAD_SCOPE */
  const LEAD_DEPTH = "Forecast snowfall before melting, not snow depth.";
  const LEAD_SCOPE = "These are forecast snowfall and ice amounts, not what will build up on the ground or on roads. Surface accumulation and travel impacts aren't assessed here.";
  /* the header in plain numbers (P1 restore, ws4: no tier), on ws3's shared pieces: one chip per source with its run, the
     official NWS totals in their own card (never beside guidance in one box), and one row per guidance number naming its
     source and period as the tables do. Not restored on commercial: the ensemble HIGH/ELEVATED snow signal (no ensemble
     snowfall source). Every state is said: an NWS answer without amounts, NWS down, a source past its run */
  function headHtml(r, tz, L) {
    const D = root.DashUI, at = (m) => `${when(m, tz, true)} ${zone(m, tz)}`, winTxt = `${span(r.total, tz)} ${zone(r.total.s, tz)}`;
    const run = (u) => (u && u.cycle ? `${new Date(u.cycle).toISOString().slice(11, 13)}Z` : "");
    const chips = [{ name: "NWS", label: "forecast", state: r.nwsOk ? "fresh" : "missing", title: r.nwsOk ? "" : r.nwsReason || "no answer" },
      ...SOURCES.map((s) => { const u = r.used[s.file], m = r.missing.find((x) => x.name === s.name);
        return u ? { name: s.name, label: run(u), state: "fresh" } : m ? { name: s.name, state: /older than allowed/.test(m.why) ? "stale" : "missing", title: m.why } : null; }).filter(Boolean)];
    const ns = inchTxt(r.total.nwsSnow), ni = inchTxt(r.total.nwsIce, 2);
    const official = D.officialCard({ title: "Official NWS forecast", state: r.nwsOk ? "ok" : "missing", stateText: `not available (${r.nwsReason || "no answer"})`,
      items: r.nwsOk && r.nwsReach != null ? [{ headline: `Snow ${ns || "not covered"}`, valid: winTxt }, { headline: `Ice ${ni || "not covered"}`, valid: winTxt }] : [],
      emptyText: "no snow or ice amounts came back for this window" });
    const rows = [];
    if (r.used.nbm) {
      const nb = inchTxt(r.total.nbm);
      rows.push(D.summaryRow(nb ? { what: "NOAA NBM snowfall (model guidance)", value: nb, when: winTxt } : { what: "NOAA NBM snowfall (model guidance)", state: "missing", stateText: "not covered for the whole window" }));
      const odd = (k, lab) => (k ? D.summaryRow({ what: `NBM chance of more than ${lab}`, value: pct(k.v), when: `highest single 6-hour period: ${span(k, tz)} ${zone(k.s, tz)}` }) : "");
      if (L.measurable || L.inch) rows.push(odd(L.measurable, '0.1"'), odd(L.inch, '1"'));
      else rows.push(D.summaryRow({ what: "NBM snow odds", state: "missing", stateText: "none in this run" }));
    }
    if (r.iv && r.iv.hrrr) { /* the HRRR's own snowfall from the window's start through its last whole block, the table's blocks */
      let lo = 0, hi = 0, end = null; for (const b of r.amounts) { if (!b.hrrr || !b.hrrr.covers) break; lo += b.hrrr.lower; hi += b.hrrr.upper; end = b.e; }
      rows.push(D.summaryRow(end ? { what: "HRRR snowfall (model guidance)", value: inchTxt({ covers: true, lower: lo, upper: hi }), when: `${span({ s: r.total.s, e: end }, tz)} ${zone(r.total.s, tz)}; its run ends ${at(r.reach)}` }
        : { what: "HRRR snowfall (model guidance)", state: "out", stateText: FOLD.ended("HRRR", at(r.reach)) }));
    }
    return `<div class="wc-head" data-wc-head>${D.freshnessChips(chips)}<div class="wc-head-grid">${official}<div class="wc-head-rows card">${rows.join("") || D.summaryRow({ what: "Model guidance", state: "missing" })}</div></div></div>`;
  }
  function leadHtml(r, tz) {
    const L = lead(r), at = (m) => `${when(m, tz, true)} ${esc(zone(m, tz))}`, out = [], cover = [];
    const ns = inchTxt(r.total.nwsSnow), ni = inchTxt(r.total.nwsIce, 2), nb = r.used.nbm ? inchTxt(r.total.nbm) : null;
    const winTxt = `${span(r.total, tz)} ${esc(zone(r.total.s, tz))}`;
    /* an hourly onset is a start ("snow from Sun 3 PM EST"); a block or window onset is that window, never "from" (Brad, via
       ws0): the official NWS grid's is "forecast" ("snow forecast Sun 1 AM - 7 AM EST"), model guidance's "possible" */
    /* the ice types named beside snow: "and freezing rain shows in HRRR guidance" in the headline, each with its block below */
    const iceWords = [...new Set(L.ice.map((x) => x.what))], iceSrcs = [...new Set(L.ice.map((x) => x.src))];
    const iceHead = iceWords.length ? `, and ${esc(iceWords.join(" and "))} ${iceWords.length > 1 ? "show" : "shows"} in ${esc(iceSrcs.join(" and "))}` : "";
    const iceParts = () => L.ice.map((x) => `${esc(x.what)} ${span(x, tz)} ${esc(zone(x.s, tz))} (${esc(x.src)}; no ice amount)`);
    /* src goes in the brackets after it, with any note; a window that began before the page's window opens is named in full and
       marked "already under way", never clipped (P10, ws3's note) */
    const onTxt = (what, o, official, src, note = "") => `${o.exact ? `${what} from ${at(o.s)}` : `${what} ${official ? "forecast" : "possible"} ${span(o, tz)} ${esc(zone(o.s, tz))}`} (${src}${o.s < r.total.s || o.under ? "; already under way" : ""}${note})`;
    const gapTxt = L.when.nbmGap && L.when.nbmGap.length ? `; no value for ${L.when.nbmGap.map((g) => span(g, tz)).join(", ")} ${esc(zone(L.when.nbmGap[0].s, tz))}` : "";
    /* never an all-clear past what the sources cover: dry is said only through the furthest amount source's reach */
    if (!L.wet && L.signs.length) {
      /* no amount to show, but a frozen type or a trace somewhere: said as that, in its window, never as "no snow or ice" */
      const words = [...new Set(L.signs.map((x) => (x.kind === "trace" ? `a trace of ${x.what}` : x.what)))];
      const list = words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words[0];
      /* the headline names where the signal is from ("in HRRR guidance"), as the wet-guidance leads do (ws8) */
      const from = [...new Set(L.signs.map((x) => (x.src === "NWS" ? "the NWS forecast" : x.src)))], fromTxt = from.length > 1 ? `${from.slice(0, -1).join(", ")} and ${from[from.length - 1]}` : from[0];
      const reach = L.amtReach != null && L.amtReach < r.total.e ? `; amounts are covered only through ${at(L.amtReach)}` : "";
      out.push(`<p class="wc-lead" data-lead="signal"><b>${L.amtReach == null ? "No source gives snow or ice amounts for this window" : "No measurable snow or ice is forecast"}, but ${esc(list)} ${words.length > 1 ? "show" : "shows"} in ${esc(fromTxt)} in this window</b> (${winTxt}): ${L.signs.map((x) => `${x.kind === "trace" ? `a trace of ${x.what}` : x.what} ${span(x, tz)} ${esc(zone(x.s, tz))} (${x.src})`).join("; ")}${reach}.</p>`);
    }
    else if (!L.wet && L.amtReach == null) out.push(`<p class="wc-lead" data-lead="none"><b>No source covers this window</b> (${winTxt}): there are no snow or ice amounts to read, so nothing is said either way.</p>`);
    else if (!L.wet && L.amtReach < r.total.e) out.push(`<p class="wc-lead" data-lead="dry-partial"><b>No snow or ice amounts are forecast through ${at(L.amtReach)}</b>; after that, no source covers this window (${winTxt}).</p>`);
    else if (!L.wet) out.push(`<p class="wc-lead" data-lead="dry"><b>No snow or ice amounts are forecast in this window</b> (${winTxt}).</p>`);
    else if (L.when.nwsSnow == null && L.when.nwsIce == null) {
      /* only model guidance shows snow (NBM, the HRRR or both): the headline names which, never as the forecast, and says
         what the others show ("HRRR shows snow; NBM none") */
      const nwsTxt = r.nwsOk && r.nwsReach ? `none in the official NWS forecast${r.nwsReach < r.total.e ? ` through ${at(r.nwsReach)}` : ""}` : "the official NWS forecast isn't available";
      const nb = L.when.nbm, hr = L.when.hrrr, who = [nb && "NBM", hr && "HRRR"].filter(Boolean).join(" and ");
      const parts = [nb ? onTxt("snow", nb, false, "NBM guidance", gapTxt) : r.used.nbm && r.nbmReach ? `none in NBM guidance${r.nbmReach < r.total.e ? ` through ${at(r.nbmReach)}` : ""}` : "",
        hr ? onTxt("snow", hr, false, "HRRR guidance") : r.iv && r.iv.hrrr && r.reach ? `none in HRRR guidance${r.reach < r.total.e ? ` through ${at(r.reach)}` : ""}` : ""].filter(Boolean);
      out.push(`<p class="wc-lead" data-lead="${nb ? "wet-nbm" : "wet-hrrr"}"><b>Snow shows in ${who} guidance in this window${iceHead}</b> (${winTxt}): ${[...parts, ...iceParts()].join("; ")}; ${nwsTxt}.</p>`);
    } else {
      const starts = [L.when.nwsSnow != null ? onTxt("snow", L.when.nwsSnow, true, "NWS") : "", L.when.nwsIce != null ? onTxt("ice", L.when.nwsIce, true, "NWS") : "", L.when.nbm != null && !(L.when.nwsSnow && L.when.nbm.s === L.when.nwsSnow.s && L.when.nbm.e === L.when.nwsSnow.e) ? onTxt("snow", L.when.nbm, false, "NBM guidance", gapTxt) : "", L.when.hrrr != null ? onTxt("snow", L.when.hrrr, false, "HRRR guidance") : ""].filter(Boolean);
      out.push(`<p class="wc-lead" data-lead="wet"><b>Snow or ice is forecast in this window${iceHead}</b> (${winTxt}): ${[...starts, ...iceParts()].join("; ")}.</p>`);
    }
    const amts = [!r.nwsOk ? `<li><b>Official NWS forecast:</b> not available (${esc(r.nwsReason || "no answer")}).</li>`
      : r.nwsReach == null ? `<li><b>Official NWS forecast:</b> no snow or ice amounts came back for this window.</li>` // the answer came, its amount grid didn't
      : `<li><b>Official NWS forecast:</b> snow ${ns || "not covered"}, ice ${ni || "not covered"}.</li>`];
    if (r.used.nbm) amts.push(`<li><b>NOAA NBM snowfall</b> (model guidance, its own snow): ${nb || "not covered for the whole window"}.</li>`);
    if (L.measurable || L.inch) amts.push(`<li><b>NBM snow odds</b>, highest single 6-hour period: ${[L.measurable ? `more than 0.1" ${pct(L.measurable.v)} ${span(L.measurable, tz)}` : "", L.inch ? `more than 1" ${pct(L.inch.v)} ${span(L.inch, tz)}` : ""].filter(Boolean).join("; ")}.</li>`);
    /* modelled and forecast amounts are not what builds up on the ground (Brad, heads-up#84): said right under the headline */
    out.push(`<p class="wr-note" data-lead-scope>${LEAD_SCOPE}</p>`);
    out.push(root.DashUI ? headHtml(r, tz, L) : `<ul class="wc-lead-amts">${amts.join("")}</ul>`);
    if (r.nwsOk) cover.push(r.nwsReach ? `NWS amounts through ${at(Math.min(r.nwsReach, r.total.e))}` : "NWS amounts: none came back");
    if (r.used.nbm) cover.push(`NBM snowfall through ${r.nbmReach ? at(Math.min(r.nbmReach, r.total.e)) : "—"}`, L.oddsReach ? `NBM snow odds through ${at(Math.min(L.oddsReach, r.total.e))}` : "NBM snow odds: none in this run");
    if (r.used.hrrr) cover.push(`HRRR ${r.iv && r.iv.hrrr ? "type and snowfall" : "type"} through ${at(Math.min(r.reach, r.total.e))}`);
    const gaps = [...r.missing.map((m) => `${m.name}: ${m.why}`), ...r.notHere.map((m) => `${m.name}: no site near here`)];
    out.push(`<p class="wr-note" data-lead-cover><b>Covered:</b> ${cover.length ? cover.join(" · ") : "nothing in this window"}.${gaps.length ? ` <b>Not used:</b> ${esc(gaps.join("; "))}.` : ""} Nothing past a source's reach is guessed.</p>`);
    out.push(`<p class="wr-note" data-lead-depth>${LEAD_DEPTH}</p>`);
    return out.join("");
  }

  /* the running-total chart (P1 restore): each source's own snowfall summed from the window's start to each block end, the
     same blocks and the same totalOver rule as the table (a range where an interval crosses the window's start). A source's
     line stops at its last covered block end; sources are never added to each other. Forecast and modeled snowfall, not
     what builds up on the ground. N: OpsCore.nws */
  function runTotals(r, N) {
    const ends = [r.total.s, ...r.amounts.map((b) => b.e)];
    const src = [r.iv.nwsSnow && r.nwsOk && { id: "nws", name: "NWS snow (official forecast)", official: true, ivs: r.iv.nwsSnow, reach: r.nwsReach },
      r.iv.nbm && { id: "nbm", name: "NOAA NBM snowfall (model guidance)", ivs: r.iv.nbm, reach: r.nbmReach },
      r.iv.hrrr && { id: "hrrr", name: "HRRR snowfall (model guidance)", ivs: r.iv.hrrr, reach: r.reach }].filter(Boolean);
    return { ends, lines: src.map((x) => {
      /* a block with no value stops the line there: past it the running total is unknown, never carried on as if the block
         were 0. A block missing before the source's last value is a gap (hollow marker), one past it is the run's end (●) */
      let stop = false, gap = null;
      const pts = ends.map((t, i) => { if (stop) return null; if (i === 0) return { lo: 0, hi: 0 };
        const v = N.totalOver(x.ivs, r.total.s, t); if (!v.covers) { stop = true; if (x.reach && t <= x.reach) gap = { s: ends[i - 1], e: t }; return null; } return { lo: v.lower, hi: v.upper }; });
      const lastI = pts.reduce((k, p, i) => (p ? i : k), -1);
      return { id: x.id, name: x.name, official: !!x.official, pts, end: lastI > 0 ? ends[lastI] : null, short: lastI < ends.length - 1, reach: x.reach, gap }; }) };
  }
  /* the chart's caption names only the sources it draws */
  const RUN_SUB = (nws, models) => `Each source's own forecast snowfall added up from the start of the window: ${[nws ? "the official NWS forecast" : "", models.length ? `${models.join(" and ")} modeled snowfall (model guidance)` : ""].filter(Boolean).join(", and ")}. ${nws && models.length || models.length > 1 ? "Each has its own line, never added together; a" : "A"} line stops where its source stops (●) or at a block it has no value for (○). A shaded band is a range where an interval crosses the window's start. Forecast snowfall, not what builds up on the ground or on roads.`;

  /* ---- folds (P1 restore): a run of rows that say the same true thing reads as one line, with its cutoff, and opens on
     click. Only measured zeros fold; n/a never becomes 0; a gap inside a source's reach never folds; nothing is said past a
     cutoff. Every user-facing fold string is here, so the approved wording drops in (drafts: heads-up#84, ws4) ---- */
  const listOr = (xs) => (xs.length < 3 ? xs.join(" or ") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`);
  const listAnd = (xs) => (xs.length < 3 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
  const FOLD = {
    oddsPast: (t) => `No NBM snow odds after ${t} (the last window this run publishes).`,
    zeros: (when, srcs) => `${when}: 0 from ${listAnd(srcs)}.`,
    ended: (name, t) => (name === "NWS" ? `NWS: no forecast after ${t}.` : `${name}: no data after ${t} (its run ends there).`),
    noType: (when, srcs) => `${when}: no precipitation type from ${listOr(srcs)}. That isn't a forecast of no precipitation; see amounts.`,
    nwsNa: "NWS forecast not available",
    tzUnknown: "UTC: the location's time zone is unknown",
    openOdds: "Show all 6-hour periods", openBlocks: "Show each block", close: "Hide them",
  };
  /* rows: [{ html, key }] in order; key null = never folds. A run of 2+ rows with the same key becomes one summary row
     (colspan) and the rows themselves, hidden, with a button that shows them; the page wires the button (winter.js) */
  let foldSeq = 0;
  function foldRows(rows, ncols, summary, openLabel) {
    const out = []; let i = 0;
    while (i < rows.length) {
      let j = i; while (rows[i].key != null && j + 1 < rows.length && rows[j + 1].key === rows[i].key) j++;
      if (rows[i].key == null || j === i) { out.push(rows[i].html); i++; continue; }
      const id = `wcf${++foldSeq}`, run = rows.slice(i, j + 1);
      out.push(`<tr class="wc-fold" data-fold="${id}"><td colspan="${ncols}"><span data-fold-text>${summary(run)}</span> <button class="btn ghost sm" type="button" data-fold-open="${id}" data-open-label="${esc(openLabel)}" data-close-label="${esc(FOLD.close)}" aria-expanded="false">${esc(openLabel)}</button></td></tr>`);
      run.forEach((x) => out.push(x.html.replace(/^<tr/, `<tr hidden data-fold-of="${id}"`)));
      i = j + 1;
    }
    return out.join("");
  }

  function amountsHtml(r, tz) {
    const anyNbm = !!r.used.nbm, anyHrrr = !!(r.total && r.total.hrrr), head = `<tr><th>Hours (${esc(zone(r.total.s, tz))})</th>${anyNbm ? '<th title="NOAA NBM snowfall: model guidance, not the official forecast">NBM snow (in)</th>' : ""}${anyHrrr ? '<th title="The HRRR\'s own snowfall: model guidance, not the official forecast. n/a past the end of its run">HRRR snow, 48 h (in)</th>' : ""}<th title="Official NWS forecast">NWS snow (in)</th><th title="Official NWS forecast">NWS ice (in)</th></tr>`;
    const row = (b, label) => `<tr${label ? ' class="total"' : ""}><td>${label || span(b, tz)}</td>${anyNbm ? `<td>${amt(b.nbm)}</td>` : ""}${anyHrrr ? `<td>${amt(b.hrrr)}</td>` : ""}<td>${amt(b.nwsSnow)}</td><td>${amt(b.nwsIce, 2)}</td></tr>`;
    const tableSub = `<p class="section-sub">The official NWS forecast${anyNbm || anyHrrr ? ` beside ${anyNbm && anyHrrr ? "NOAA NBM's and the HRRR's" : anyNbm ? "NOAA NBM's" : "the HRRR's"} own snowfall (model guidance, each shown separately and never blended)` : ""}.${anyHrrr ? " The HRRR runs about 48 hours: n/a past that." : ""} A range means an interval crosses the block's edge. T = a trace.</p>`;
    return `<div class="section-title">Snow and ice amounts</div>`
      /* the running-total chart (drawn by the page into #amtChart) leads; the exact table is its drilldown, closed under it */
      + `<div class="wc-run" data-wc-run><div class="wr-h">Modeled snowfall, running total</div><p class="section-sub" data-run-sub>${esc(RUN_SUB(!!(r.nwsOk && r.iv.nwsSnow), [anyNbm && r.iv.nbm ? "NOAA NBM's" : "", anyHrrr ? "the HRRR's" : ""].filter(Boolean)))}</p><div class="chartbox short"><canvas id="amtChart" role="img" aria-label="Running total of each source's own forecast snowfall"></canvas></div><div class="legend" id="amtLegend"></div></div>`
      + `<details class="wc-amt-fold"><summary>Every block, as a table (snow and ice)</summary>${tableSub}<div class="tablewrap"><table class="wc-amounts"><thead>${head}</thead><tbody>${amountRows(r, tz, row, anyNbm, anyHrrr)}${row(r.total, "<b>Whole window</b>")}</tbody></table></div></details>`;
  }
  /* a block folds when every source shown reads a measured 0 (snow under the table's 0, ice 0.00), or has ended: its reach is
     at or before the block's start. A source that covers only part of a block, or has a gap, keeps the block unfolded */
  function amountRows(r, tz, row, anyNbm, anyHrrr) {
    const cols = [anyNbm && { name: "NBM", k: "nbm", reach: r.nbmReach, min: SNOW_SHOWN }, anyHrrr && { name: "HRRR", k: "hrrr", reach: r.reach, min: SNOW_SHOWN },
      { name: "NWS", k: "nwsSnow", reach: r.nwsReach, min: SNOW_SHOWN, ice: true }].filter(Boolean);
    const state = (b) => { const z = [], ended = [];
      for (const c of cols) {
        const t = b[c.k], ti = c.ice ? b.nwsIce : null;
        if (t && t.covers && t.upper === 0 && (!c.ice || (ti && ti.covers && ti.upper === 0))) z.push(c.name);
        else if (c.reach != null && b.s >= c.reach && (!t || !t.covers)) ended.push(c.name);
        else return null; }
      return z.length ? `${z.join("+")}|${ended.join("+")}` : null; };
    const rows = r.amounts.map((b) => ({ html: row(b), key: state(b), b }));
    return foldRows(rows, 1 + cols.length + 1, (run) => {
      const [z, ended] = run[0].key.split("|"), win = `${span({ s: run[0].b.s, e: run[run.length - 1].b.e }, tz)} ${esc(zone(run[0].b.s, tz))}`;
      const reachOf = (n) => cols.find((c) => c.name === n).reach;
      return esc([FOLD.zeros(win, z.split("+").map((n) => (n === "NWS" ? "NWS snow and ice" : n))), ...(ended ? ended.split("+").map((n) => FOLD.ended(n, `${when(reachOf(n), tz, true)} ${zone(reachOf(n), tz)}`)) : [])].join(" "));
    }, FOLD.openBlocks);
  }
  /* the type grid (P1 restore): rows and axis for DashUI.sourceStrip, one row per source on the same 3-hour blocks as the
     table. Codes and colours are the personal page's (winter.js TYPE), so both profiles read alike. Each cell prints its code
     (cell.text, ws3's commit 1b), a block with two types is split (cell.colors). A source with no type in a block is DRY
     in a neutral colour, never blank. NBM with no values for a block is null (hatched: no data); the HRRR stops after its
     run, so later blocks get the strip's end marker with FOLD.ended, never a colour or DRY. The codes are short (S, R, FZRA,
     PL, MIX) to fit the strip's 34 px columns; the colours are the personal page's. The scrolling box is named for screen
     readers (axis.label, ws3's 1c: role region, the card's title) */
  const TYPE_CODE = { rain: ["R", "#2DD4BF"], snow: ["S", "#60A5FA"], freezing_rain: ["FZRA", "#F472B6"], freezing: ["FZRA", "#F472B6"], sleet: ["PL", "#FB923C"], mix: ["MIX", "#A78BFA"] };
  /* DRY is a fixed mid-grey, not a theme colour: the strip prints its codes in dark ink, which must read on it in both
     themes (about 7:1); solid, so it never looks like the hatched no-data cell (ws4's screenshot pass) */
  const DRY = { text: "DRY", color: "#94A3B8" };
  const UNDER10 = { text: "<10", color: "#E2E8F0" }; // NBM: no type at 10% or more; pale, apart from DRY and from no data
  /* a type the source didn't publish for a block (the strip's hatched no-data cell) prints "—" inside the hatch (dash-ui's
     ndText), so it never reads as blank or as DRY (ws0); the legend calls it "not available" */
  function typeStrip(r, tz) {
    const code = (k) => TYPE_CODE[k] || ["?", "var(--muted)"], zs = (b) => `${span(b, tz)} ${zone(b.s, tz)}`;
    const cellOf = (ks, src, b, pct) => { if (!ks.length) return { ...DRY, title: `${src}, ${zs(b)}: no precipitation type` };
      const two = ks.slice(0, 2), name = ks.map((k, i) => `${TYPE[k] || k}${pct ? ` ${Math.round(pct[i])}%` : ""}`).join(pct ? " · " : " / ");
      return two.length > 1 ? { text: two.map((k) => code(k)[0]).join("/"), colors: two.map((k) => code(k)[1]), title: `${src}, ${zs(b)}: ${name}` }
        : { text: code(two[0])[0], color: code(two[0])[1], title: `${src}, ${zs(b)}: ${name}` }; };
    const at = (m) => `${when(m, tz, true)} ${zone(m, tz)}`, rows = [];
    /* no NWS row when its grid failed (OpsData.loadNWS is ok when any part answers): no wording is no data, never DRY */
    if (r.nwsOk && r.nwsGridOk !== false) { const cut = r.nwsTypeEnd == null ? -1 : r.ptype.findIndex((b) => b.s >= r.nwsTypeEnd);
      rows.push({ name: "NWS", cells: (cut < 0 ? r.ptype : r.ptype.slice(0, cut)).map((b) => (r.nwsTypeEnd != null && b.e > r.nwsTypeEnd && !(b.nws && b.nws.length) ? null : cellOf(b.nws || [], "NWS (official)", b))), ...(r.nwsTypeEnd != null ? { endText: FOLD.ended("NWS", at(r.nwsTypeEnd)) } : {}) }); }
    if (r.used.hrrr) { const cut = r.ptype.findIndex((b) => r.reach && b.s >= r.reach);
      rows.push({ name: "HRRR", cells: (cut < 0 ? r.ptype : r.ptype.slice(0, cut)).map((b) => (b.hrrr == null ? null : cellOf(b.hrrr, "HRRR (model guidance)", b))), endText: FOLD.ended("HRRR", at(r.reach)) }); }
    /* NBM with no type at 10% or more is not DRY: its chances are unconditional and under 10%, so a neutral "<10" cell */
    if (r.used.nbm) rows.push({ name: "NBM", cells: r.ptype.map((b) => (b.nbm == null ? null : !b.nbm.length ? { ...UNDER10, title: `NBM chance (model guidance), ${zs(b)}: none 10%+` } : cellOf(b.nbm.map(([k]) => k), "NBM chance (model guidance)", b, b.nbm.map(([, v]) => v)))) });
    return { rows, axis: { labels: r.ptype.map((b) => when(b.s, tz, day(b.s, tz) !== day(b.s - 3 * H, tz))), now: 0 } };
  }
  function ptypeHtml(r, tz) {
    const t = (k) => (k ? k.map((x) => TYPE[x] || x).join(" / ") : "—");
    const nbm = (xs) => (xs == null ? "—" : xs.length ? xs.map(([k, v]) => `${TYPE[k]} ${Math.round(v)}%`).join(" · ") : '<span class="msg">none 10%+</span>');
    const nwsPast = (b) => r.nwsTypeEnd != null && b.s >= r.nwsTypeEnd;
    const nwsPart = (b) => r.nwsTypeEnd != null && b.s < r.nwsTypeEnd && b.e > r.nwsTypeEnd && !(b.nws && b.nws.length); // straddles the end with no type: a gap, never dry
    const html = (b) => `<tr><td>${span(b, tz)}</td><td>${!r.nwsGridOk ? `<span class="msg">${esc(FOLD.nwsNa)}</span>` : nwsPast(b) ? '<span class="msg">past the forecast</span>' : nwsPart(b) ? '<span class="msg" title="the NWS forecast ends inside this block">—</span>' : t(b.nws)}</td>${r.used.hrrr ? `<td>${r.reach && b.s >= r.reach ? '<span class="msg">past the run</span>' : b.hrrr == null ? '<span class="msg" title="a type flag is missing for this block">—</span>' : b.hrrr.length ? t(b.hrrr) : '<span class="msg">none</span>'}</td>` : ""}${r.used.nbm ? `<td>${nbm(b.nbm)}</td>` : ""}</tr>`;
    /* a block folds when no source shown gives a type: NWS wording without one, the HRRR's type empty (or its run ended), NBM
       with no type at 10% or more. NBM with no values for the block, or the HRRR with a type flag missing, is a gap, never folded */
    const key = (b) => { const none = [], ended = [];
      /* the NWS is named only when its grid answered: a failed NWS is never "no type from NWS" (ws13's review, ws0). b.nws null
         with the grid present is NWS wording with no precipitation (dry), which does fold; past the grid's validTimes the NWS has
         ended, and a block straddling that end with no type is a gap */
      if (r.nwsGridOk) { if (nwsPart(b)) return null; if (nwsPast(b)) ended.push("NWS"); else if (b.nws && b.nws.length) return null; else none.push("NWS"); }
      if (r.used.hrrr) { if (r.reach && b.s >= r.reach) ended.push("HRRR"); else if (b.hrrr == null || b.hrrr.length) return null; else none.push("HRRR"); } // a missing flag is a gap, never folded
      if (r.used.nbm) { if (b.nbm == null || b.nbm.length) return null; none.push("NBM (none at 10% or more)"); }
      if (!none.length) return null; // no source shown says "no type": nothing to fold on
      return `${none.join("+")}|${ended.join("+")}`; };
    const ncols = 2 + (r.used.hrrr ? 1 : 0) + (r.used.nbm ? 1 : 0);
    const rows = foldRows(r.ptype.map((b) => ({ html: html(b), key: key(b), b })), ncols, (run) => {
      const [none, ended] = run[0].key.split("|"), win = `${span({ s: run[0].b.s, e: run[run.length - 1].b.e }, tz)} ${esc(zone(run[0].b.s, tz))}`;
      const endAt = { NWS: r.nwsTypeEnd, HRRR: r.reach };
      return esc([...(none ? [FOLD.noType(win, none.split("+"))] : []), ...(ended ? ended.split("+").map((n) => FOLD.ended(n, `${when(endAt[n], tz, true)} ${zone(endAt[n], tz)}`)) : [])].join(" "));
    }, FOLD.openBlocks);
    /* with the grid drawn (DashUI loaded and a source row), the exact table is its drilldown, closed under it */
    const g = root.DashUI && r.ptype.length ? typeStrip(r, tz) : null;
    const seen = g ? [...new Set(r.ptype.flatMap((b) => [...(b.nws || []), ...(b.hrrr || []), ...(b.nbm || []).map(([k]) => k)]).values())].filter((k) => TYPE_CODE[k]) : [];
    const legend = `<div class="legend wc-tlegend">${[...new Map(seen.map((k) => [TYPE_CODE[k][0], [TYPE_CODE[k][1], TYPE[k] || k]])).entries()].map(([c, [col, name]]) => `<span><i class="sw" style="background:${col};height:10px"></i>${c} ${esc(c === "PL" ? "sleet (ice pellets)" : name.toLowerCase())}</span>`).join("")}<span><i class="sw" style="background:${DRY.color};height:10px"></i>DRY no type</span>${r.ptype.some((b) => b.nbm && !b.nbm.length) ? `<span><i class="sw" style="background:${UNDER10.color};height:10px"></i>&lt;10 NBM: none 10%+</span>` : ""}<span><i class="sw wc-tnd">—</i>not available</span><span><i class="sw wc-tend"></i>past the end of a run</span></div>`;
    const gridOpen = g && g.rows.length ? `<div class="wc-tgrid" data-wc-tgrid>${root.DashUI.sourceStrip(g.rows, { ...g.axis, label: "Precipitation type", ndText: "—" })}${legend}</div><details class="wc-pt-fold"><summary>Every block, as a table (type)</summary>` : "";
    return `<div class="section-title">Precipitation type</div><p class="section-sub">Next 48 hours in 3-hour blocks: NWS wording, the HRRR's own type${r.used.nbm ? " and the NBM's chance of each type falling (they need not add to 100)" : ""}.</p>`
      + gridOpen
      + `<div class="tablewrap"><table class="wc-ptype"><thead><tr><th>Hours (${esc(zone(r.total.s, tz))})</th><th>NWS</th>${r.used.hrrr ? "<th>HRRR type</th>" : ""}${r.used.nbm ? "<th>NBM chance</th>" : ""}</tr></thead><tbody>${rows}</tbody></table></div>${gridOpen ? "</details>" : ""}`;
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
    const rowHtml = (w) => `<tr><td>${span(w, tz)}${w.underway ? ' <span class="msg">(under way)</span>' : ""}</td>${whole(w) ? `<td class="msg" colspan="${keys.length}"${w.pastRun ? "" : ' title="NBM did not publish this window"'}>${whole(w)}</td>` : keys.map((o) => cell(w, o.key)).join("")}</tr>`;
    /* windows after the last one this run publishes fold into one line with that cutoff; a gap inside it stays its own row */
    const lastPub = r.odds.rows.reduce((k, w, i) => (whole(w) ? k : i), -1), cut = lastPub >= 0 ? r.odds.rows[lastPub].e : null;
    const rows = foldRows(r.odds.rows.map((w, i) => ({ html: rowHtml(w), key: cut != null && i > lastPub ? "past" : null })), keys.length + 1,
      () => esc(FOLD.oddsPast(`${when(cut, tz, true)} ${zone(cut, tz)}`)), FOLD.openOdds);
    /* rows for the page's own <table id="odds"> (already in a .tablewrap) */
    return `<thead><tr><th>6-hour window (${esc(zone(r.odds.rows[0].s, tz))})</th>${keys.map((o) => `<th>More than ${ODDS_LABEL[o.key.replace("snowfall_probability_gt_", "")]}</th>`).join("")}</tr></thead><tbody>${rows}</tbody>`;
  }
  /* the odds heatmap (P1 restore): thresholds down, NBM's own 6-hour windows across, the published percentage printed in every
     cell. Colour is a secondary visual scale from ODDS_BINS (one constant: the edges are a draft with ws4/Brad, never our
     thresholds). A window NBM skipped is hatched "—"; windows after the last one published are not drawn, and the line under
     the grid gives that cutoff (FOLD.oddsPast) */
  const ODDS_BINS = [10, 30, 60];
  const binOf = (v) => (v <= 0 ? 0 : 1 + ODDS_BINS.filter((e) => v >= e).length);
  const binLabel = (k) => (k === 0 ? "0%" : k === 1 ? `under ${ODDS_BINS[0]}%` : k <= ODDS_BINS.length ? `${ODDS_BINS[k - 2]}–${ODDS_BINS[k - 1]}%` : `${ODDS_BINS[ODDS_BINS.length - 1]}% or more`);
  function oddsHeatHtml(r, tz) {
    if (!r.odds || !r.odds.rows.length) return null;
    const big = new Set(["snowfall_probability_gt_8in", "snowfall_probability_gt_10in", "snowfall_probability_gt_12in"]);
    const keys = r.odds.keys.filter((o) => !big.has(o.key) || r.odds.rows.some((w) => w.v && w.v[o.key] > 0));
    const has = (w) => !w.pastRun && w.v && keys.some((o) => w.v[o.key] != null);
    const last = r.odds.rows.reduce((k, w, i) => (has(w) ? i : k), -1);
    if (last < 0) return null;
    const cols = r.odds.rows.slice(0, last + 1), z = esc(zone(cols[0].s, tz));
    const head = cols.map((w) => `<th scope="col" title="${esc(span(w, tz))} ${z}">${esc(when(w.s, tz, true))}${w.underway ? '<br><span class="msg wc-heat-now">under way</span>' : ""}</th>`).join("");
    const cell = (w, k) => { const v = w.v ? w.v[k] : null;
      return v == null ? `<td class="hx" title="NBM did not publish this window">—</td>` : `<td class="h${binOf(v)}" title="${esc(span(w, tz))} ${z}: ${v > 0 && v < 1 ? "under 1" : Math.round(v)}%">${v > 0 && v < 1 ? "&lt;1" : Math.round(v)}%</td>`; };
    const body = keys.map((o) => `<tr><th scope="row">More than ${ODDS_LABEL[o.key.replace("snowfall_probability_gt_", "")]}</th>${cols.map((w) => cell(w, o.key)).join("")}</tr>`).join("");
    const cut = cols[last].e, ends = last < r.odds.rows.length - 1 ? `<p class="msg wc-heat-end" data-heat-end>${esc(FOLD.oddsPast(`${when(cut, tz, true)} ${zone(cut, tz)}`))}</p>` : "";
    const legend = `<div class="legend wc-heat-legend">${[0, 1, 2, 3, 4].slice(0, ODDS_BINS.length + 2).map((k) => `<span><i class="h${k}"></i>${binLabel(k)}</span>`).join("")}<span><i class="hx"></i>not published</span></div>`;
    return `<div class="wc-heat-wrap" tabindex="0" role="region" aria-label="Snow odds heatmap; scrolls sideways on a narrow screen"><table class="wc-heat" aria-label="NOAA NBM chance of more than each snow amount in each 6-hour window"><thead><tr><th scope="col">6-hour window starting (${z})</th>${head}</tr></thead><tbody>${body}</tbody></table></div>${ends}${legend}`;
  }
  const ODDS_SUB = "NOAA NBM's own published chance of more than each amount of snow in each 6-hour window: model guidance, not the official forecast. 0% is NBM's own zero; \"not published\" means NBM gave no value for that window.";

  function sourcesHtml(r) {
    const iso = (c) => `${String(c).slice(0, 13).replace("T", " ")}Z`;
    const used = [r.nwsOk ? "<li><b>NWS forecast grid</b> · official · NOAA/NWS (public domain)</li>" : `<li><b>NWS forecast grid</b>: not available (${esc(r.nwsReason || "no answer")})</li>`,
      ...Object.values(r.used).map((u) => `<li><b>${u.name}</b> run ${iso(u.cycle)} · site ${esc(u.site.name || u.site.id)} · NOAA (public domain)</li>`)];
    const not = r.missing.map((m) => `<li><b>${m.name}</b>: not used (${esc(m.why)})</li>`);
    const here = r.notHere.length ? [`<li class="msg">${r.notHere.map((m) => m.name).join(", ")}: no site near this location, so no chip for ${r.notHere.length > 1 ? "them" : "it"} above; the NWS forecast covers it.</li>`] : [];
    return `<div class="section-title">Sources (commercial profile)</div><ul class="wc-sources">${[...used, ...not, ...here].join("")}</ul>`
      + `<p class="msg" style="margin:6px 0 0">No Open-Meteo request is made on this profile. A source that isn't available is named, never replaced from another provider.</p>`;
  }

  const WinterCommercial = { SOURCES, siteNear, zoneFor, runFresh, readSource, accum, blocks, build, amountsHtml, ptypeHtml, oddsHtml, ODDS_SUB, ODDS_BINS, oddsHeatHtml, runTotals, RUN_SUB, span, typeStrip, TYPE_CODE, when, FOLD, lead, leadHtml, LEAD_SCOPE, LEAD_DEPTH, sourcesHtml, NOT_AVAILABLE };
  if (typeof module !== "undefined" && module.exports) module.exports = WinterCommercial;
  root.WinterCommercial = WinterCommercial;
})(typeof window !== "undefined" ? window : globalThis);
