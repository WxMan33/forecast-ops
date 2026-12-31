/* Shared UI for the beta pages. The organizing idea: one selected time (the time bus) drives the map and the
   timeline; the map toolbar and valid-time readout are shared by both betas (and meant for Lightning Ops).
   Data loading requests exactly what Model Blend and the overview request (same specs, recipe and caches). */
(function (root) {
  "use strict";
  const O = root.Ops, C = O.Core, CFG = C.config, S = root.BetaStory, H = 3600e3;
  const esc = O.esc, fin = (x) => typeof x === "number" && Number.isFinite(x);
  const NAMES = Object.fromEntries([...CFG.blend.models, ...CFG.blend.extra, ...CFG.thunder.models].map((m) => [m.id, m.name.replace(/ \(\d+ members\)$/, "")]).concat([["gfs_native", "GFS"]]));

  /* ---------- time: weekday + clock + zone, with a relative hint ---------- */
  const fmt = {
    time(ms, tz) { const d = new Date(ms); return `${d.toLocaleString("en-US", { timeZone: tz, weekday: "short" })} ${d.toLocaleString("en-US", { timeZone: tz, hour: "numeric", minute: d.getUTCMinutes() ? "2-digit" : undefined })}`; }, // apart: older ICU adds a comma
    clock(ms, tz) { return new Date(ms).toLocaleString("en-US", { timeZone: tz, hour: "numeric", minute: new Date(ms).getUTCMinutes() ? "2-digit" : undefined }); },
    day(ms, tz) { return new Date(ms).toLocaleDateString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric" }); },
    zone(ms, tz) { return new Date(ms).toLocaleTimeString("en-US", { timeZone: tz, timeZoneName: "short" }).split(" ").pop(); },
    rel(ms, now = Date.now()) { const d = (ms - now) / H, a = Math.abs(d); const t = a < 1 ? `${Math.max(1, Math.round(a * 60))} min` : a < 36 ? `${Math.round(a)} h` : `${Math.round(a / 24)} days`; return d >= 0 ? `in ${t}` : `${t} ago`; },
    span(s, e, tz) { const sd = C.time.toLocal(s, tz).slice(0, 10), ed = C.time.toLocal(e - 1, tz).slice(0, 10); return sd === ed ? `${fmt.time(s, tz)} – ${fmt.clock(e, tz)}` : `${fmt.time(s, tz)} – ${fmt.time(e, tz)}`; },
    utc(ms) { const d = new Date(ms).toISOString(); return `${d.slice(11, 13)}Z ${d.slice(5, 10).replace("-", "/")}`; },
    age(h) { return h < 1 ? `${Math.round(h * 60)} min` : `${h.toFixed(h < 10 ? 1 : 0)} h`; },
  };
  /* the one valid-time treatment used everywhere: Wed 8 PM EST · in 2 days */
  const vt = (ms, tz, now = Date.now()) => (fin(ms) ? `<span class="bx-vt"><b>${esc(fmt.time(ms, tz))}</b><i>${esc(fmt.zone(ms, tz))}</i><em>${esc(fmt.rel(ms, now))}</em></span>` : "—");
  const st = (tier, text, extra = "") => `<span class="bx-st${tier ? "" : " quiet"}" style="--tier:var(--${tier || "nodata"})"${extra}>${esc(text)}</span>`;
  const deg = (x) => (fin(x) ? `${Math.round(x)}°` : "—");
  const inch = (x) => (fin(x) ? `${x < 0.005 ? "0" : x.toFixed(2)}″` : "—");
  const pct = S.formatPrecipPercent, pctNone = S.precipShowsNone;
  const mph = (x) => (fin(x) ? `${Math.round(x)} mph` : "—");

  /* ---------- the selected time: one value, many views ---------- */
  function timeBus(initial = null) {
    let ms = initial, src = null; const fns = [];
    return { get: () => ms, source: () => src, set(v, from) { if (!fin(v) || v === ms) return; ms = v; src = from || null; fns.slice().forEach((f) => f(ms, src)); }, on(f) { fns.push(f); return () => { const i = fns.indexOf(f); if (i >= 0) fns.splice(i, 1); }; } };
  }

  /* ---------- header: brand, page context, theme ---------- */
  function header({ audience, other, ctx = "", actions = "" }) {
    const el = document.createElement("header"); el.className = "bx-head";
    el.innerHTML = `<div class="bx-head-in"><a class="bx-brand" href="${esc(other.self)}" aria-label="${esc(`Forecast Ops ${audience === "Event" ? "Event Manager" : `${audience} beta`}`)}"><span class="bx-mark" aria-hidden="true">F</span><b>Forecast Ops</b><span class="tag">${esc(audience === "Event" ? "Event Manager" : `${audience} beta`)}</span></a>
      <div class="bx-ctx" id="bxCtx">${ctx}</div><span class="bx-upd" id="bxUpd"></span>${actions}
      <button class="bx-btn" type="button" id="bxRefresh" title="Reload guidance" aria-label="Reload guidance">↻</button>
      <button class="bx-btn" type="button" id="bxTheme" aria-label="Switch light or dark">Light</button>
      <a class="bx-btn" href="${esc(other.href)}">${esc(other.label)}</a></div>`;
    document.body.prepend(el);
    const apply = (t) => { document.documentElement.setAttribute("data-theme", t); O.$("bxTheme").textContent = t === "dark" ? "Light" : "Dark"; window.dispatchEvent(new CustomEvent("ops:theme")); };
    apply(O.store.get("ops_theme", "dark"));
    O.$("bxTheme").addEventListener("click", () => { const t = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark"; O.store.set("ops_theme", t); apply(t); });
    return { setUpdated(ms, { saved = false } = {}) { O.$("bxUpd").textContent = ms ? `${saved ? "Guidance from" : "Loaded"} ${new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}${saved ? " · saved copy" : ""}` : ""; }, onRefresh(f) { O.$("bxRefresh").addEventListener("click", f); } };
  }

  /* ---------- data: the same requests and recipe as Model Blend / overview ---------- */
  /* Cincinnati's tuned recipe where it was set (Cincinnati DMA); the site's default ten-source recipe elsewhere,
     labelled unverified for that market. Missing feeds are named; whatever loaded stays usable. */
  const FEED_NAMES = { nws_grid: "NWS forecast grid", gfs_native: "GFS", ...Object.fromEntries([...CFG.blend.models, ...CFG.blend.extra].map((m) => [m.id, m.name.replace(/ \(\d+ members\)$/, "")])) };
  function recipeFor(mk) {
    if (mk.tuned) { const RB = O.blendRecipe(); return { ...RB, label: "Cincinnati-tuned blend", verified: "Weights tuned for CVG; prospective verification at CVG is under way." }; }
    return { preset: "preferred", ws: C.blend.presetWeights("preferred", CFG.blend, {}), rules: C.blend.presetRules("preferred"), label: "Default blend recipe", verified: "Not verified for this market: weights were chosen for Cincinnati, not tested here." };
  }
  /* commercial profile: the sources present, each at today's preferred-preset weight (no new weighting) */
  const PRESET = C.blend.presetWeights("preferred", CFG.blend, {});
  const COMMERCIAL_RECIPE = { preset: "commercial", ws: { nws_grid: PRESET.nws, ncep_rrfs_conus: PRESET.ncep_rrfs_conus, rrfs_ens: PRESET.rrfs_ens, ncep_nbm_conus: PRESET.ncep_nbm_conus, gefs: PRESET.gefs,
    /* native GFS keeps the recipe's GFS weight at every hour, HRRR's 48 h included (owner decision (a), heads-up#84): it is a
       separate model from HRRR, so count-once (which drops only an exact repeat, Open-Meteo's GFS seamless) never applies */
    gfs_native: PRESET.gfs_seamless,
    /* ECMWF open data (CC BY 4.0) from our point files (Brad, heads-up#84: "just rewire where it comes from"): IFS, ENS and
       AIFS at the preferred preset's own weights, the same ids Model Blend uses */
    ecmwf_ifs025: PRESET.ecmwf_ifs025, ecmwf_ens: PRESET.ecmwf_ens, ecmwf_aifs025_single: PRESET.ecmwf_aifs025_single }, rules: null, label: "NWS forecast grid",
    verified: "Commercial profile (preview): National Weather Service and NOAA data only." };
  const COMMERCIAL_VERIFIED_ECMWF = "Commercial profile (preview): National Weather Service, NOAA and ECMWF open data only."; // only while an ECMWF file is in use
  /* our native RRFS point feed (NOAA, public domain) covers venues within 3 km of CVG; older than the direct reader allows: not used */
  const RRFS_PT = { lat: 39.04456, lon: -84.67229 }, nearRrfs = (w) => Math.hypot((w.lat - RRFS_PT.lat) * 111.2, (w.lon - RRFS_PT.lon) * 86.4) <= 3;
  /* our NOAA point files at fixed sites (feeds/points/<model>-sites.json, ws2's collector): used when a site is within 3 km of
     the venue and the run is recent. A checked-in sample run (docs/beta/points-sample/, marked "sample") is read and used only
     with ?points=sample, and the page then says it is sample data from that run */
  /* blend: false keeps a file out of the blend (HRRR here gives the winter box its precipitation type only) */
  const POINT_SOURCES = [{ file: "nbm", id: "ncep_nbm_conus", kind: "deterministic", name: "NBM", maxAgeH: 18 }, { file: "gefs", id: "gefs", kind: "ensemble", name: "GEFS", maxAgeH: 30 },
    { file: "gfs", id: "gfs_native", kind: "deterministic", name: "GFS", maxAgeH: 30 }, // same job and cadence as GEFS
    { file: "hrrr", id: "hrrr_point", kind: "deterministic", name: "HRRR", maxAgeH: 10, blend: false }, // HRRR files come 6-hourly, about 2 h 20 min after the cycle: up to ~8.5 h old
    /* ECMWF open data, as Model Blend reads it (assets/point-sources.js): all three files land from the 00/12Z runs only, so each
       is kept up to 24 h, allowing for ECMWF's posting delay (14 h for AIFS assumed 6-hourly collection) */
    { file: "ifs", id: "ecmwf_ifs025", kind: "deterministic", name: "ECMWF IFS", maxAgeH: 24, ecmwf: true },
    { file: "ens", id: "ecmwf_ens", kind: "ensemble", name: "ECMWF ENS", maxAgeH: 24, ecmwf: true },
    { file: "aifs", id: "ecmwf_aifs025_single", kind: "deterministic", name: "ECMWF AIFS", maxAgeH: 24, ecmwf: true }];
  /* lightning potential on the commercial profile: the NBM's own thunder chance, through the isolated tier mapping
     (assets/nbm-thunder-tiers.js, 10/25/50 by owner decision). An hour without an hourly value takes the window it falls in;
     win(m) gives that window's length in hours (3 or 6 past the first 36 h), null for an hourly value, so the page can say
     the chance is for the whole window, not that hour */
  const nbmThunder = (md, ms) => {
    const T = root.NbmThunderTiers, h = (md && md.h.thunder_probability) || [], iv = (md && md.iv && md.iv.thunder_probability) || [], ix = new Map(ms.map((m, i) => [m, i]));
    if (!T) return null;
    const winOf = (m) => iv.find((x) => x.s <= m - H && m <= x.e);
    const hourly = (m) => { const i = ix.get(m), v = i == null ? null : h[i]; return fin(v) ? v : null; };
    const pct = (m) => { const v = hourly(m); if (v != null) return v; const w = winOf(m); return w && fin(w.v) ? w.v : null; };
    const win = (m) => { if (hourly(m) != null) return null; const w = winOf(m); return w && fin(w.v) ? Math.round((w.e - w.s) / H) : null; };
    if (!ms.some((m) => pct(m) != null)) return null;
    const at = (m) => T.tierOf(pct(m));
    return { at, perModel: (id, m) => at(m), ids: ["ncep_nbm_conus"], pct, win, source: "NBM", placeholder: T.status !== "approved" };
  };
  /* commercial lightning potential: the NBM thunder chance at Brad's 10/25/50 tiers (heads-up #84 8195527006). Without an
     NBM thunder value the briefing still says lightning guidance is not available (item 1 wording) */
  const COMMERCIAL_LIGHTNING = true;
  /* the fields the hourly table explains when no source has a value (hourly-views.js QUALITY_FIELD) */
  const QUALITY_FIELDS = ["temperature_2m", "precipitation", "wind_gusts_10m"];
  const dqReady = () => (typeof document === "object" && document && document.readyState === "loading" ? new Promise((ok) => document.addEventListener("DOMContentLoaded", ok, { once: true })) : Promise.resolve());
  const pointsSample = (() => { try { return /[?&]points=sample(&|$)/.test(root.location.search); } catch (e) { return false; } })();
  const siteNear = (f, w) => (f && f.points || []).find((p) => Math.hypot((w.lat - p.lat) * 111.2, (w.lon - p.lon) * 111.2 * Math.cos((w.lat * Math.PI) / 180)) <= 3);
  const runFresh = (f, maxH, now = Date.now()) => { const i = Date.parse(f && f.cycle), g = Date.parse(f && f.generatedAt); return Number.isFinite(i) && Number.isFinite(g) && now - i <= maxH * 3600e3 && i <= now && g <= now + 5 * 60e3; };
  /* the end of the furthest point file this venue would use (a site within 3 km, a fresh run or the requested sample, in
     the blend): the commercial axis runs past the NWS grid's end to it, as Model Blend's does (blend.js runCommercial);
     hours past each file's own end stay empty */
  const fileReach = (PF, where) => (PF || []).reduce((end, f, k) => { const s = POINT_SOURCES[k];
    if (!f || f.error || !Array.isArray(f.points) || !Array.isArray(f.times) || !f.times.length || s.blend === false || !siteNear(f, where) || (f.sample ? !pointsSample : !runFresh(f, s.maxAgeH))) return end;
    const t = Date.parse(f.times[f.times.length - 1]); return Number.isFinite(t) && (end == null || t > end) ? t : end; }, null);
  /* with the NWS grid down (ws3's nwsAxis contract, heads-up#84 8224942600) the axis still runs over our point files, in the
     venue's own zone (where.tz, the event's; never guessed), marked partial; see assemble */
  const commercialAxis = (NW, days, PF, where) => { const until = fileReach(PF, where); return O.Data.nwsAxis(NW, days, Date.now(), until == null ? null : until + 1, where.tz || null); };
  /* the NOAA models a commercial briefing used: names for credits, a members note, and a sample run (if any) to say so */
  /* extra: read for one panel only (HRRR's precipitation type in the winter box), not blended. It is credited and its
     sample run named like the others, but the blend detail lists blended models only */
  /* ECMWF's credit (one string, in ops-data.js), so the Event Manager footer, printout and image read alike, and match the
     other pages that show ECMWF data; ECMWF's full terms (OpsData.ECMWF_TERMS) go under it */
  const ECMWF_CREDIT = root.OpsData.ECMWF_CREDIT;
  const noaaInfo = (list = []) => {
    const when = (c) => `${new Date(c).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", timeZone: "UTC" }).replace(/,? (\d+) ([AP]M)/, " $1 $2")} UTC`;
    const runs = [...new Set(list.map((x) => x.sample).filter(Boolean))].sort().reverse().map(when), blended = list.filter((x) => !x.extra), extra = list.filter((x) => x.extra);
    /* credits name ECMWF, and its CC BY 4.0 licence, only when an ECMWF file is in use; otherwise the wording is NOAA's alone */
    const isEc = (x) => /^ecmwf_/.test(x.id), mem = (x) => x.name + (x.members ? ` with ${x.members} members` : ""), ec = list.some(isEc);
    const two = (f, xs) => { const n = xs.filter((x) => !isEc(x)).map(f).join(", "), e = xs.filter(isEc).map(f).join(", "); return [n && `NOAA ${n}`, e].filter(Boolean).join(" and "); };
    return { names: list.map((x) => x.name).join(", "), detail: blended.map(mem).join(", "),
      credit: two((x) => x.name, list), creditDetail: two(mem, blended), ecmwf: ec,
      licence: ec ? `${list.some((x) => !isEc(x)) ? "NOAA: public domain; " : ""}${ECMWF_CREDIT}` : "public domain",
      licenceHtml: ec ? `${list.some((x) => !isEc(x)) ? "NOAA: public domain; " : ""}${root.OpsData.ecmwfCreditHtml()}` : "public domain",
      runsLabel: ec ? "Model runs" : "NOAA runs",
      extra: extra.map((x) => x.name).join(", "), ensemble: blended.some((x) => x.members), list: blended.map((x) => ({ name: x.name, id: x.id })),
      sample: runs.length ? `the ${runs.join(" and ")} run${runs.length > 1 ? "s" : ""}` : null,
      /* each current run and where its point file was read ("wxman33.github.io/forecast-ops", or "this site" locally) */
      runs: list.filter((x) => !x.sample && x.cycle).map((x) => `${x.name} ${when(x.cycle)}`).join(", ") || null,
      from: [...new Set(list.filter((x) => !x.sample && x.from).map((x) => /^https?:/.test(x.from) ? x.from.replace(/^https?:\/\/|\/feeds\/points\/.*$/g, "") : "this site"))].join(", ") || null }; };
  const rrfsFresh = (f, now = Date.now()) => { const i = Date.parse(f && f.cycle), g = Date.parse(f && f.generatedAt); return Number.isFinite(i) && Number.isFinite(g) && now - i <= 16 * 3600e3 && now - g <= 8 * 3600e3 && i <= now && g <= now + 5 * 60e3; };
  async function load(where, { days = 7, thunder = true } = {}) {
    /* a slow secondary feed (NWS, ensembles, thunder data, run metadata) must not hold the briefing hostage:
       after its cap the page renders without it and names it as missing */
    const capped = (p, ms, late) => Promise.race([p, new Promise((ok) => setTimeout(() => ok(late), ms))]);
    /* commercial profile (preview, ?data=commercial): the NWS forecast grid is the only source; no Open-Meteo model,
       ensemble, thunder or run-time request is made */
    if (O.Data.commercial) {
      await dqReady(); // the data-quality reader is a module script: it has run once the page has parsed
      const NW = await capped(O.Data.loadNWS(where).catch((e) => ({ ok: false, reason: `NWS unavailable (${e.message || e})` })), 15000, { ok: false, reason: "NWS did not respond within 15 s" });
      const [RF, ...PF] = await Promise.all([nearRrfs(where) ? capped(O.Data.getJSON(O.Data.RRFS_FEED, 2).catch(() => null), 10000, null) : null,
        ...POINT_SOURCES.map((s) => capped(O.Data.getJSON(O.Data.pointsUrl(s.file, undefined, pointsSample), 10).catch(() => null), 10000, null))]);
      return assemble(where, { B: commercialAxis(NW, days, PF, where), NW, BE: { empty: true }, TH: null, META: {}, days, RF, PF });
    }
    const [B, NW, BE, TH, META] = await Promise.all([
      O.Data.loadModels(CFG.blend, { ...where, days }),
      capped(O.Data.loadNWS(where).catch((e) => ({ ok: false, reason: `NWS unavailable (${e.message || e})` })), 15000, { ok: false, reason: "NWS did not respond within 15 s" }),
      capped(O.Data.loadEnsemble(CFG.blendEns, { ...where, days }).catch(() => ({ empty: true })), 20000, { empty: true }),
      thunder ? capped(O.Data.loadModels(CFG.thunder, { ...where, days: Math.max(3, O.savedDays(CFG.thunder)) }).catch(() => ({ empty: true })), 20000, { empty: true }) : Promise.resolve(null),
      capped(O.Data.loadModelMeta(CFG.metaIds).catch(() => ({})), 10000, {}),
    ]);
    return assemble(where, { B, NW, BE, TH, META, days });
  }
  /* Early weather outlook: the daily Forecast Blend over 10 days (Model Blend's daily table: same models, ensembles, NWS
     and recipe), for events the 7-day hourly briefing doesn't fully reach. Separate from the briefing's own load, so
     the hourly briefing is unchanged. Returns { rows } (blend.dailyRows) or { empty } when the models did not load. */
  async function outlook(where, { ws, rules, NW, days = 10 } = {}) {
    /* commercial profile: the same 10 days from the NWS grid and our point files (the briefing's own assembly and recipe),
       no Open-Meteo request. Days past every file's end have no row (missing stays missing); `through` is the last hour any
       file reaches, so the page can tell a venue with nothing past the hourly range */
    if (O.Data.commercial) {
      const [RF, ...PF] = await Promise.all([nearRrfs(where) ? O.Data.getJSON(O.Data.RRFS_FEED, 2).catch(() => null) : null,
        ...POINT_SOURCES.map((s) => O.Data.getJSON(O.Data.pointsUrl(s.file, undefined, pointsSample), 10).catch(() => null))]);
      const B = commercialAxis(NW, days, PF, where);
      if (B.empty) return { empty: true };
      const got = assemble(where, { B, NW, BE: { empty: true }, TH: null, META: {}, days, RF, PF });
      if (got.empty) return { empty: true };
      const w = {}; Object.keys(ws || {}).forEach((id) => { if (B.models[id] && ws[id] > 0) w[id] = ws[id]; });
      return { rows: C.blend.dailyRows(B, w, { rules }), tz: B.tz, days, through: fileReach(PF, where) };
    }
    const capped = (p, ms, late) => Promise.race([p, new Promise((ok) => setTimeout(() => ok(late), ms))]);
    const [B, BE] = await Promise.all([O.Data.loadModels(CFG.blend, { ...where, days }),
      capped(O.Data.loadEnsemble(CFG.blendEns, { ...where, days }).catch(() => ({ empty: true })), 20000, { empty: true })]);
    if (!B || B.empty) return { empty: true };
    C.blend.addSources(B, BE, NW && NW.ok ? C.nws.onAxis(NW, B.ms) : null);
    const w = {}; Object.keys(ws || {}).forEach((id) => { if (B.models[id] && ws[id] > 0) w[id] = ws[id]; });
    return { rows: C.blend.dailyRows(B, w, { rules }), tz: B.tz, days };
  }
  /* the briefing's inputs → the briefing's result. Recovery re-runs this with the sources that have since answered. */
  function assemble(where, parts) {
    const { B, BE, TH, META } = parts, mk = S.market(where.lat, where.lon), RB = B.commercial ? COMMERCIAL_RECIPE : recipeFor(mk);
    if (B.empty) return { empty: true, problems: B.problems || [], retryAfter: B.retryAfter ?? null, NW: parts.NW, market: mk, parts, ...(B.pointsOnly ? { pointsOnly: true } : {}) };
    /* the NWS grid down with our point files current (B.partial "nws"): every NWS-only part (periods, hourly, thunder, the
       grid's own columns) reads as unavailable, with the grid's reason, and the point files are assembled as usual */
    const nwsDown = B.partial === "nws", NW = nwsDown ? { ok: false, reason: (B.nwsReason && B.nwsReason !== "unavailable" ? B.nwsReason : parts.NW && (parts.NW.errors || []).join("; ")) || "unavailable" } : parts.NW;
    C.blend.addSources(B, BE, NW && NW.ok ? C.nws.onAxis(NW, B.ms) : null);
    /* the commercial profile's one source is the NWS grid, its own rain chance included (named as the NWS chance) */
    /* read through the shared point payload (fo-point/1): adapter -> licence check -> the page's units and axis */
    if (B.commercial && (B.models.nws || nwsDown)) {
      const P = root.OpsPoint, pay = nwsDown ? null : P.fromNwsGrid(NW.parts.grid, { lat: where.lat, lon: where.lon, from: B.ms[0], hours: B.ms.length }), bad = nwsDown ? [] : P.validate(pay, { commercial: true });
      if (nwsDown) { /* no grid: nothing NWS on the axis */ }
      else if (bad.length) (B.problems = B.problems || []).push(`NWS forecast grid: ${bad[0]}`);
      else { const M = P.toModel(pay, B.ms, CFG.blend.params), { ptype, ...h } = M.h; B.models.nws_grid = { ...M, kind: "nws", h, ptype, iv: { precipitation: M.iv.precipitation || [], snowfall: M.iv.snowfall || [], ice_accumulation: M.iv.ice_accumulation || [] }, payload: pay }; }
      delete B.models.nws; B.noaa = [];
      /* why each NOAA source isn't used here (feeds.missing reasons), and which ones this venue isn't covered by at all: no
         point site within 3 km (or, for RRFS, not at CVG). Those aren't missing, the NWS grid is the designed source there */
      B.whyNot = {}; B.notHere = [];
      const not = (ids, why) => ids.forEach((id) => (B.whyNot[id] = why));
      if (nwsDown) not(["nws_grid"], `NWS forecast unavailable (${NW.reason})`);
      /* at CVG: the RRFS deterministic run and its members, through the same payload and licence check */
      if (!nearRrfs(where)) B.notHere.push("ncep_rrfs_conus", "rrfs_ens");
      else if (!parts.RF || parts.RF.error) not(["ncep_rrfs_conus", "rrfs_ens"], parts.RF ? "RRFS point feed unavailable" : "RRFS point feed did not answer");
      if (parts.RF) {
        if (!rrfsFresh(parts.RF)) { (B.problems = B.problems || []).push("RRFS point feed: older than allowed, not used"); if (!parts.RF.error) not(["ncep_rrfs_conus", "rrfs_ens"], "run older than allowed"); }
        else [["ncep_rrfs_conus", "deterministic"], ["rrfs_ens", "ensemble"]].forEach(([id, kind]) => {
          const pay = P.fromNoaaPoints(parts.RF, { kind }), bad = pay.error ? [pay.error] : P.validate(pay, { commercial: true });
          if (bad.length) { (B.problems = B.problems || []).push(`RRFS ${kind}: ${bad[0]}`); not([id], bad[0]); return; }
          const M = P.toModel(pay, B.ms, CFG.blend.params), { ptype, ...h } = M.h;
          B.models[id] = { ...M, h, kind: kind === "ensemble" ? "ens" : "model", n: M.members ? M.members.length : undefined, retrievedAt: parts.RF.__retrievedAt || null, fromCache: !!parts.RF.__fromCache, payload: pay };
        });
        if (B.models.ncep_rrfs_conus) B.noaa.push({ name: "RRFS", id: "ncep_rrfs_conus", members: B.models.rrfs_ens ? B.models.rrfs_ens.n : 0 });
      }
      /* NBM, GEFS and GFS at our fixed sites, through the same payload and licence check */
      (parts.PF || []).forEach((f, k) => {
        const s = POINT_SOURCES[k];
        /* a file that came back but can't be read (a web page sent for it, or JSON without points) is named unreadable; a
           server error or a remembered 429/503 wait, unavailable; one not published yet (404) or not answering, left out quietly */
        if (f && (f.error ? f.httpStatus !== 404 : !Array.isArray(f.points))) { const w = f.error && (f.httpStatus || f.__notSent) ? "unavailable" : "unreadable"; (B.problems = B.problems || []).push(`${s.ecmwf ? "" : "NOAA "}${s.name} point file: ${w}, not used`); not([s.id], `point file ${w}`); return; }
        if (!f || f.error) { not([s.id], f ? "point file not published yet" : "point file did not answer"); return; }
        const site = siteNear(f, where);
        if (!site) { B.notHere.push(s.id); return; }
        if (f.sample && !pointsSample) { not([s.id], "only a sample run is available"); return; } // a checked-in sample run: only on request
        if (!f.sample && !runFresh(f, s.maxAgeH)) { (B.problems = B.problems || []).push(`${s.ecmwf ? "" : "NOAA "}${s.name} point file: older than allowed, not used`); not([s.id], "run older than allowed"); return; }
        const pay = P.fromNoaaPoints(f, { point: site.id, kind: s.kind }), bad = pay.error ? [pay.error] : [...(pay.problems || []), ...P.validate(pay, { commercial: true })];
        if (bad.length) { (B.problems = B.problems || []).push(`${s.ecmwf ? "" : "NOAA "}${s.name}: ${bad[0]}`); not([s.id], bad[0]); return; }
        const M = P.toModel(pay, B.ms, CFG.blend.params), { ptype, ...h } = M.h;
        if (!Object.values(h).some((a) => a.some((v) => v != null))) { (B.problems = B.problems || []).push(`${s.ecmwf ? "" : "NOAA "}${s.name}: this run doesn't reach these hours, not used`); not([s.id], "this run doesn't reach these hours"); return; }
        const md = { ...M, h, ptype, kind: s.kind === "ensemble" ? "ens" : "model", n: M.members ? M.members.length : undefined, retrievedAt: f.__retrievedAt || null, fromCache: !!f.__fromCache, payload: pay };
        if (s.blend === false) { (B.extra = B.extra || {})[s.id] = md; B.noaa.push({ name: s.name, id: s.id, extra: true, sample: f.sample ? f.cycle : null, cycle: f.cycle, from: O.Data.pointsUrl(s.file) }); return; }
        /* why an hour has no value (data-quality.js codes v1), per page hour, for the hourly table's hover; deterministic
           runs only (an ensemble's hourly nulls are its own members'); values are not touched */
        if (root.DataQuality && s.kind === "deterministic") md.quality = root.DataQuality.onAxis(f, B.ms, { point: site.id }, QUALITY_FIELDS);
        B.models[s.id] = md;
        B.noaa.push({ name: s.name, id: s.id, members: M.members ? M.members.length : 0, sample: f.sample ? f.cycle : null, cycle: f.cycle, from: O.Data.pointsUrl(s.file) });
      });
    }
    B.viewedAt = Date.now();
    const ws = {}; Object.keys(RB.ws).forEach((id) => { if (B.models[id] && RB.ws[id] > 0) ws[id] = RB.ws[id]; });
    /* commercial snow (owner decision, heads-up#84 8136347406): the snow amount is NOAA NBM's own snowfall, labelled model
       guidance, never blended with the official NWS forecast; without an NBM site in range it is the NWS grid's, labelled
       official. GEFS writes no snowfall; RRFS snowfall stays out of the amount. The winter box shows both side by side. */
    const snowSrc = !B.commercial ? null : ws.ncep_nbm_conus ? "ncep_nbm_conus" : ws.nws_grid ? "nws_grid" : null;
    const rules = snowSrc ? { ...(RB.rules || {}), absoluteByVar: { ...((RB.rules || {}).absoluteByVar || {}), snowfall: { [snowSrc]: 1 } } } : RB.rules;
    const ctx = S.context({ C, T: root.ModelTrends, B, ws, rules, TH, thWs: O.savedWeights(CFG.thunder), meta: META, nws: NW, now: Date.now() });
    ctx.thRecipe = O.savedWeights(CFG.thunder);
    if (B.commercial && COMMERCIAL_LIGHTNING) ctx.th = nbmThunder(B.models.ncep_nbm_conus, B.ms);
    /* a commercial source this venue has no site for isn't expected here, so it is neither used nor missing */
    const requested = Object.keys(RB.ws).filter((id) => RB.ws[id] > 0 && !(B.notHere || []).includes(id));
    const why = (id) => B.whyNot && B.whyNot[id] ? B.whyNot[id] : id === "nws" ? (NW && NW.reason) || "unavailable" : B.status && B.status[id] === "empty" ? "no coverage here" : B.status && B.status[id] === "failed" ? `request failed${B.failures && B.failures[id] ? ` (${B.failures[id].error})` : ""}` : BE && BE.status && Object.entries(BE.status).some(([e, st]) => st !== "ok" && (CFG.blendEns.models.find((m) => m.id === e) || {}).source === id) ? "ensemble unavailable" : BE && BE.empty ? "ensemble did not answer in time" : "no data returned";
    const feeds = { usedIds: requested.filter((id) => ws[id]), used: requested.filter((id) => ws[id]).map((id) => FEED_NAMES[id] || id), missing: requested.filter((id) => !ws[id]).map((id) => ({ id, name: FEED_NAMES[id] || id, why: why(id) })) };
    const problems = [...(B.problems || []).map((x) => (nwsDown && /^NWS: /.test(x) ? `NWS: ${NW.reason}` : x)), ...(NW && !NW.ok && !nwsDown ? [`NWS: ${NW.reason}`] : [])];  // partial: the axis already named it
    return { ctx, RB, weights: ws, NW, problems, feeds, ...(nwsDown ? { nwsDown: true } : {}), market: mk, recipe: RB.label, verified: B.commercial && B.noaa && B.noaa.some((x) => /^ecmwf_/.test(x.id) && !x.extra) ? COMMERCIAL_VERIFIED_ECMWF : RB.verified, parts, commercial: !!B.commercial, noaa: noaaInfo(B.noaa), notHere: [...new Set((B.notHere || []).map((id) => FEED_NAMES[id] || id))],
      snowFrom: snowSrc === "ncep_nbm_conus" ? "NBM" : snowSrc === "nws_grid" ? "NWS" : null };
  }

  /* ---------- rate-limited sources: one later try each, one at a time ----------
     A model or ensemble request the provider refused with HTTP 429 is asked once more, never twice, and never
     alongside another retry. The wait is the provider's Retry-After (so the page's stored cooldown for that request
     has expired) or a bounded default when it gave none; a Retry-After longer than the cap is not waited for.
     NWS, thunder data and run metadata keep their own paths. */
  const RETRY = { defaultMs: 8000, maxMs: 60000 };
  const ENS_FEED = Object.fromEntries(CFG.blendEns.models.map((m) => [m.id, m.source]));
  /* only sources this briefing's recipe uses: a refused model the blend gives no weight is not worth another request */
  function rateLimited(parts, where) {
    if (!parts || !where) return [];
    const RB = recipeFor(S.market(where.lat, where.lon)), used = (feed) => RB.ws[feed] > 0;
    const out = [], take = (kind, P, feed) => Object.entries((P && P.failures) || {}).forEach(([id, f]) => { if (f && f.status === 429 && used(feed(id))) out.push({ kind, id, feed: feed(id), retryAfter: f.retryAfter }); });
    take("model", parts.B, (id) => id);
    take("ens", parts.BE, (id) => ENS_FEED[id] || id);
    return out;
  }
  const pause = (ms, signal) => new Promise((ok, no) => { if (signal && signal.aborted) return no(new Error("aborted")); const t = setTimeout(ok, ms);
    if (signal) signal.addEventListener("abort", () => { clearTimeout(t); no(new Error("aborted")); }, { once: true }); });
  /* onUpdate(result, attempt) runs after each source that comes back; the caller decides whether it still applies */
  async function recover(where, res, { signal, onAttempt = () => {}, onUpdate = () => {} } = {}) {
    let parts = res.parts; const targets = rateLimited(parts, where), log = [];
    for (const t of targets) {
      const wait = t.retryAfter != null ? t.retryAfter * 1000 : RETRY.defaultMs;
      const entry = { kind: t.kind, id: t.id, feed: t.feed, name: FEED_NAMES[t.feed] || t.feed, retryAfter: t.retryAfter, waitMs: wait, outcome: null, at: null };
      log.push(entry);
      if (wait > RETRY.maxMs) { entry.outcome = "skipped: Retry-After too long"; onAttempt(entry); continue; }
      try { await pause(wait, signal); } catch (e) { entry.outcome = "cancelled"; return { log, cancelled: true }; }
      entry.at = Date.now();
      const one = t.kind === "model" ? await O.Data.loadModels(CFG.blend, { ...where, days: parts.days, ids: [t.id] }).catch(() => null)
        : await O.Data.loadEnsemble(CFG.blendEns, { ...where, days: parts.days, ids: [t.id] }).catch(() => null);
      if (signal && signal.aborted) { entry.outcome = "discarded: venue changed"; return { log, cancelled: true }; }
      const f = one && one.failures && one.failures[t.id];
      entry.outcome = one && one.status && one.status[t.id] === "ok" ? "recovered" : f && f.status ? `HTTP ${f.status}` : one && one.status && one.status[t.id] === "empty" ? "no coverage" : "failed";
      onAttempt(entry);
      if (entry.outcome !== "recovered") continue;
      /* rebuild from the answers this briefing already holds in memory plus the one that just came back, on one time
         axis: nothing else is requested again, whether or not this tab can store a forecast cache */
      const merge = (P, fresh) => ({ ...((P && P.outcomes) || {}), [t.id]: fresh.outcomes[t.id] });
      /* B is always rebuilt from its own held answers: the earlier briefing added ensemble and NWS columns into it */
      parts = { ...parts, B: O.Data.buildModels(CFG.blend, t.kind === "model" ? merge(parts.B, one) : { ...((parts.B && parts.B.outcomes) || {}) }),
        BE: t.kind === "ens" ? O.Data.buildEnsemble(CFG.blendEns, merge(parts.BE, one)) : parts.BE };
      const next = assemble(where, parts);
      if (!next.empty) onUpdate(next, entry);
    }
    return { log, parts };
  }
  /* "Model blend: default recipe · 9 of 13 sources · missing RRFS 3 km (no coverage here)" */
  const blendLine = (res) => res.commercial ? `${res.nwsDown ? `NWS forecast unavailable (${esc(res.NW.reason)})` : "NWS forecast grid"}${res.NW && res.NW.status && res.NW.status.ageH && Number.isFinite(res.NW.status.ageH.grid) ? `, updated ${fmt.age(res.NW.status.ageH.grid)} ago` : ""}${res.noaa && res.noaa.detail ? ` · ${res.noaa.creditDetail}` : ""}${res.noaa && res.noaa.extra ? ` · NOAA ${res.noaa.extra} for precipitation type` : ""}${res.noaa && res.noaa.sample ? ` · sample data from ${res.noaa.sample}, not current` : ""}` : `${res.recipe}${res.market.tuned ? "" : " · unverified for this market"} · ${res.feeds.used.length} of ${res.feeds.used.length + res.feeds.missing.length} sources${res.feeds.missing.length ? ` · missing ${res.feeds.missing.map((m) => `${m.name} (${m.why})`).join(", ")}` : ""}`;
  /* the official NWS point forecast, labelled as NWS and kept separate from the blend */
  function nwsBlock(res, tz, { from = null, to = null, max = 4 } = {}) {
    const NW = res.NW;
    if (!NW || !NW.ok) return `<p class="bx-note">Official NWS forecast unavailable${NW && NW.reason ? ` (${esc(NW.reason)})` : ""}. The blend above still uses every other source.</p>`;
    const per = (NW.periods || []).filter((p) => (from == null || p.e > from) && (to == null || p.s < to)).slice(0, max);
    return `<div class="bx-nws"><div class="bx-cap">Official NWS forecast · ${esc(NW.office)} office · grid ${NW.gridX},${NW.gridY}</div>${per.length ? `<ul>${per.map((p) => `<li><b>${esc(p.name)}</b> <span class="t">${p.temp == null ? "no temperature given" : Math.round(p.temp) + "°"}</span> <span>${esc(p.short)}${fin(p.pop) ? ` · ${pct(p.pop)} chance` : ""}</span></li>`).join("")}</ul>` : '<p class="bx-note">No NWS periods for this window yet.</p>'}<p class="bx-note">Issued by NWS ${esc(NW.office)} for this point. Shown alongside the model blend, not mixed into these lines.</p></div>`;
  }

  async function alerts(where) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 8000);
    try {
      const r = await fetch(`https://api.weather.gov/alerts/active?point=${(+where.lat).toFixed(4)},${(+where.lon).toFixed(4)}`, { headers: { Accept: "application/geo+json" }, signal: ctl.signal });
      if (!r.ok) throw new Error("Alerts unavailable");
      const j = await r.json(); if (!Array.isArray(j.features)) throw new Error("Invalid alert response"); const items = (j.features || []).map((f) => ({ event: f.properties.event, headline: f.properties.headline, starts: f.properties.onset || f.properties.effective || f.properties.sent, ends: f.properties.ends || f.properties.expires, url: f.properties["@id"] || f.id }));
      items.available = true; return items;
    } catch (e) { const items = []; items.available = false; return items; }
    finally { clearTimeout(timer); }
  }

  /* ---------- timeline chart (SVG), driven by and driving the selected time ---------- */
  function timeline(host, hours, { tz, now = Date.now(), bands = [], gustLine = null, height = null, bus = null, mark = null } = {}) {
    host.classList.add("bx-chart");
    if (host._dispose) host._dispose(); // a previous chart on this host (e.g. the last city) must not redraw over this one
    let sel = null;
    const draw = () => {
      const W = Math.max(260, host.clientWidth), small = W < 520, Ht = height || (small ? 230 : 250);
      if (!hours.length) { host.innerHTML = '<p class="bx-note">No hourly guidance for this window.</p>'; return; }
      const t0 = hours[0].ms, t1 = hours[hours.length - 1].ms + H, L = 30, R = 6, top = 22;
      const x = (ms) => L + ((ms - t0) / (t1 - t0)) * (W - L - R);
      const lanes = { temp: [top, top + Ht * 0.44], pcp: [top + Ht * 0.52, top + Ht * 0.74], gust: [top + Ht * 0.8, top + Ht * 0.96] };
      const tv = hours.flatMap((h) => [h.temp, h.tempR && h.tempR[0], h.tempR && h.tempR[1]]).filter(fin);
      const tmin = Math.floor(Math.min(...tv) - 2), tmax = Math.ceil(Math.max(...tv) + 2), ty = (v) => lanes.temp[1] - ((v - tmin) / Math.max(1, tmax - tmin)) * (lanes.temp[1] - lanes.temp[0]);
      const qmax = Math.max(0.1, ...hours.map((h) => h.qpf || 0)), qy = (v) => lanes.pcp[1] - (v / qmax) * (lanes.pcp[1] - lanes.pcp[0]);
      const gmax = Math.max(40, ...hours.map((h) => h.gust || 0)), gy = (v) => lanes.gust[1] - (v / gmax) * (lanes.gust[1] - lanes.gust[0]);
      const bw = Math.max(1, (W - L - R) / hours.length - (hours.length > 60 ? 0.4 : 1.2)), bottom = top + Ht * 0.96;
      let svg = "";
      bands.forEach((b) => { const a = x(Math.max(b.s, t0)), c = x(Math.min(b.e, t1)); if (c <= a) return; const fits = c - a >= b.label.length * 7 + 8;
        svg += `<rect x="${a}" y="${top - 2}" width="${c - a}" height="${bottom - top + 2}" fill="${b.fill || "var(--band)"}"/>${fits ? `<text x="${a + 4}" y="${bottom - 4}" class="lane">${esc(b.label)}</text>` : ""}`; });
      if (mark && mark.s != null) { const a = x(Math.max(mark.s, t0)), c = x(Math.min(mark.e, t1)); if (c > a) svg += `<rect x="${a}" y="${lanes.pcp[0] - 2}" width="${c - a}" height="${lanes.pcp[1] - lanes.pcp[0] + 2}" fill="color-mix(in srgb, var(--${mark.tier}) 18%, transparent)"/>`; }
      hours.forEach((h) => { const lw = C.time.toLocal(h.ms, tz), hr = +lw.slice(11, 13), px = x(h.ms);
        if (hr === 0 || h.ms === t0) svg += `<line x1="${px}" x2="${px}" y1="${top - 14}" y2="${bottom}" stroke="var(--line)" stroke-width="${hr === 0 ? 1 : 0}"/><text x="${px + 4}" y="${top - 6}" class="day">${esc(new Date(h.ms).toLocaleDateString("en-US", { timeZone: tz, weekday: "short", day: "numeric" }))}</text>`;
        const step = small ? 12 : hours.length > 48 ? 6 : 3;
        if (hr % step === 0 && hr !== 0) svg += `<text x="${px}" y="${bottom + 14}" text-anchor="middle">${hr === 12 ? "Noon" : `${hr % 12 || 12} ${hr < 12 ? "AM" : "PM"}`}</text>`; });
      const band = hours.filter((h) => h.tempR && fin(h.tempR[0]) && fin(h.tempR[1]));
      if (band.length) svg += `<path d="M${band.map((h) => `${x(h.ms + H / 2)},${ty(h.tempR[1])}`).join("L")}L${band.slice().reverse().map((h) => `${x(h.ms + H / 2)},${ty(h.tempR[0])}`).join("L")}Z" fill="color-mix(in srgb, var(--warm) 20%, transparent)"/>`;
      const tl = hours.filter((h) => fin(h.temp));
      svg += `<path d="M${tl.map((h) => `${x(h.ms + H / 2)},${ty(h.temp)}`).join("L")}" fill="none" stroke="var(--warm)" stroke-width="2.2" stroke-linejoin="round"/>`;
      const hiH = tl.reduce((a, b) => (b.temp > a.temp ? b : a), tl[0]), loH = tl.reduce((a, b) => (b.temp < a.temp ? b : a), tl[0]);
      [[hiH, -7], [loH, 15]].forEach(([h, dy]) => { if (h) svg += `<text x="${x(h.ms + H / 2)}" y="${ty(h.temp) + dy}" text-anchor="middle" class="tval">${Math.round(h.temp)}°</text>`; });
      svg += `<text x="0" y="${lanes.temp[0] + 4}" class="lane">TEMP</text><text x="0" y="${lanes.temp[1]}">${tmin}°</text>`;
      hours.forEach((h) => { const px = x(h.ms);
        if (fin(h.pop) && h.pop > 0) svg += `<rect x="${px}" y="${lanes.pcp[1] - (h.pop / 100) * (lanes.pcp[1] - lanes.pcp[0])}" width="${bw}" height="${(h.pop / 100) * (lanes.pcp[1] - lanes.pcp[0])}" fill="color-mix(in srgb, var(--accent) 14%, transparent)"/>`;
        if (fin(h.qpf) && h.qpf >= 0.005) svg += `<rect x="${px}" y="${qy(h.qpf)}" width="${bw}" height="${lanes.pcp[1] - qy(h.qpf)}" fill="var(--accent)"/>`;
        if (h.thunder && ["monitor", "prepare", "action"].includes(h.thunder)) svg += `<rect x="${px}" y="${lanes.pcp[0] - 6}" width="${bw}" height="4" fill="var(--${h.thunder})"/>`; });
      svg += `<line x1="${L}" x2="${W - R}" y1="${lanes.pcp[1]}" y2="${lanes.pcp[1]}" stroke="var(--line)"/><text x="0" y="${lanes.pcp[0] + 4}" class="lane">RAIN</text><text x="0" y="${lanes.pcp[0] + 16}">${qmax.toFixed(2)}″</text>`;
      const gl = hours.filter((h) => fin(h.gust));
      if (gustLine) svg += `<line x1="${L}" x2="${W - R}" y1="${gy(gustLine)}" y2="${gy(gustLine)}" stroke="var(--muted)" stroke-dasharray="3 4"/><text x="${W - R}" y="${gy(gustLine) - 3}" text-anchor="end">${gustLine} mph limit</text>`;
      if (gl.length) svg += `<path d="M${gl.map((h) => `${x(h.ms + H / 2)},${gy(h.gust)}`).join("L")}" fill="none" stroke="var(--muted)" stroke-width="1.6"/>`;
      svg += `<line x1="${L}" x2="${W - R}" y1="${lanes.gust[1]}" y2="${lanes.gust[1]}" stroke="var(--line)"/><text x="0" y="${lanes.gust[0] + 4}" class="lane">GUST</text>`;
      if (now > t0 && now < t1) svg += `<line x1="${x(now)}" x2="${x(now)}" y1="${top - 14}" y2="${bottom}" stroke="var(--muted)" stroke-dasharray="2 3"/><text x="${x(now) + 3}" y="${bottom - 3}" class="lane">NOW</text>`;
      host.innerHTML = `<svg viewBox="0 0 ${W} ${Ht + 40}" height="${Ht + 40}" role="img" aria-label="Hourly forecast chart; tap to select a time">${svg}<g id="bxSel" opacity="0"><line y1="${top - 14}" y2="${bottom}" stroke="var(--accent)" stroke-width="2"/><rect y="${top - 16}" width="8" height="8" rx="2" fill="var(--accent)"/></g></svg>
        <div class="bx-key"><span><i style="background:var(--warm)"></i>Blend temperature (shaded: guidance range)</span><span><i style="background:var(--accent)"></i>Hourly precipitation (faint: chance)</span><span><i style="background:var(--muted)"></i>Gust</span><span><i style="background:var(--monitor)"></i>Thunder signal</span></div><div class="bx-tip" hidden></div>`;
      const svgEl = host.querySelector("svg"), tip = host.querySelector(".bx-tip"), g = host.querySelector("#bxSel");
      const hourAt = (cx) => { const r = svgEl.getBoundingClientRect(), vx = ((cx - r.left) / r.width) * W, ms = t0 + ((vx - L) / (W - L - R)) * (t1 - t0); return hours[Math.max(0, Math.min(hours.length - 1, Math.floor((ms - t0) / H)))]; };
      const place = (ms) => { host.dataset.selected = fin(ms) ? ms : ""; if (!fin(ms) || ms < t0 || ms > t1) { g.setAttribute("opacity", "0"); return; } const px = x(ms); g.setAttribute("opacity", "1"); g.querySelector("line").setAttribute("x1", px); g.querySelector("line").setAttribute("x2", px); g.querySelector("rect").setAttribute("x", px - 4); };
      const show = (cx) => { const h = hourAt(cx); if (!h) return; const r = svgEl.getBoundingClientRect();
        tip.innerHTML = `<b>${esc(fmt.time(h.ms, tz))} ${esc(fmt.zone(h.ms, tz))}</b>${deg(h.temp)}${h.tempR && fin(h.tempR[0]) ? ` <span class="bx-note">(${Math.round(h.tempR[0])}–${Math.round(h.tempR[1])}°)</span>` : ""}<br>Precip ${inch(h.qpf)} · chance ${pct(h.pop)}<br>Gust ${mph(h.gust)}${h.thunder && !["normal", "nodata"].includes(h.thunder) ? `<br>Thunder signal: ${esc(C.TIERS[h.thunder].word.toLowerCase())}` : ""}`;
        tip.hidden = false; const px = (x(h.ms) / W) * r.width; tip.style.left = `${Math.min(r.width - 180, Math.max(0, px + 12))}px`; tip.style.top = "26px"; };
      svgEl.addEventListener("pointermove", (e) => show(e.clientX));
      svgEl.addEventListener("pointerleave", () => { tip.hidden = true; });
      svgEl.addEventListener("click", (e) => { const h = hourAt(e.clientX); if (h && bus) bus.set(h.ms, "timeline"); track("timeline_used"); });
      place(sel);
      host._place = place;
    };
    draw();
    const offBus = bus ? bus.on((ms) => { sel = ms; if (host._place) host._place(ms); }) : null;
    sel = bus ? bus.get() : null; if (host._place) host._place(sel);
    let t = null; const ro = new ResizeObserver(() => { clearTimeout(t); t = setTimeout(draw, 120); }); ro.observe(host);
    window.addEventListener("ops:theme", draw);
    host._dispose = () => { ro.disconnect(); clearTimeout(t); window.removeEventListener("ops:theme", draw); if (offBus) offBus(); host._dispose = null; };
  }

  /* ---------- the HRRR map with the shared toolbar (layer, run, step/play, valid time) ---------- */
  /* With parts (the Event Manager's setup/gates/event/teardown), the panel adds a time slider with the event shaded, an
     "Event | Full run" switch (Event: 2 h before the first part to the end of the last, clipped to the run), one jump chip
     per part, a plain coverage note when the model run ends before the event does, and a guidance disclaimer. */
  const MAP_FIELDS = ["refc", "refd1km", "precip", "t2m", "d2m", "gust", "w10m", "cloud"];
  const LEAD = 2 * H, HALF = 30 * 60e3;
  /* the event window and its parts against a run's valid times (pure, for tests): Event mode's hour indices, and each part's reach */
  function eventSpan(parts, valid) {
    if (!parts || !parts.length) return null;
    const s = parts[0].startMs - LEAD, e = Math.max(...parts.map((p) => p.endMs)), // slots can overlap: the window ends with the latest one
       a = valid.length ? valid[0] : null, b = valid.length ? valid[valid.length - 1] : null;
    const idx = valid.map((t, i) => (t > s - H && t <= e ? i : -1)).filter((i) => i >= 0); // from the hour holding the window's start to the last hour that starts by its end
    const hourOf = (ms) => { let k = -1; valid.forEach((t, i) => { if (t <= ms + 60e3) k = i; }); return k; }; // the hour holding ms (as the hourly charts do)
    const reach = parts.map((p) => {
      if (b == null || p.startMs > b + HALF) return { ...p, state: "beyond", at: null };
      if (p.endMs <= a - HALF) return { ...p, state: "before", at: null };
      const k = Math.max(0, hourOf(p.startMs)); return { ...p, state: "in", at: valid[k] };
    });
    return { s, e, first: parts[0].startMs, last: e, win: idx.length ? [idx[0], idx[idx.length - 1]] : null, end: b, start: a, covers: b != null && b >= e - HALF, reach };
  }
  function mapPanel(host, { view = "tristate", field = "refc", place = null, bus, tz = "America/New_York", now = Date.now(), want = null, autoRun = false, parts = null } = {}) {
    /* the venue travels in the fragment (#lat=…&name=…), never in an address a server sees (#84 8157404599) */
    const venueFrag = place ? `#${new URLSearchParams({ lat: place.lat, lon: place.lon, name: place.name })}` : "";
    const q = `${new URLSearchParams({ embed: "1", view, field })}${venueFrag}`, full = `${new URLSearchParams({ view, field })}${venueFrag}`;
    const EV = parts && parts.length ? parts.map((p) => ({ key: p.key, label: p.label, startMs: p.startMs, endMs: p.endMs })) : null;
    let mode = EV ? "event" : "full";
    host.classList.add("bx-mapwrap"); host.classList.toggle("ev", !!EV); host.dataset.mode = EV ? mode : "";
    host.innerHTML = `<div class="bx-mappanel"><div class="bx-maptool" role="toolbar" aria-label="Map controls">
        <label class="sr-only" for="mpField">Layer</label><select class="bx-sel" id="mpField" disabled><option>Loading map…</option></select>
        <label class="sr-only" for="mpRun">Model run</label><select class="bx-sel" id="mpRun" disabled></select>
        <span class="grp"><button type="button" id="mpBack" aria-label="Previous hour" disabled>‹</button><button type="button" id="mpPlay" aria-pressed="false" disabled>Play</button><button type="button" id="mpNext" aria-label="Next hour" disabled>›</button></span>
        <span class="vt" id="mpVt" aria-live="polite"></span><span class="bx-dev" title="The map is a feature in development">In development</span><a class="bx-btn" href="maps.html?${full}" title="Open the full map page">Full map ↗</a></div>
      ${EV ? `<div class="bx-mapslide">
        <div class="bx-mapmodes"><span class="bx-seg" role="group" aria-label="Map time span"><button type="button" data-mode="event" aria-pressed="true">Event</button><button type="button" data-mode="full" aria-pressed="false">Full run</button></span>
          <span class="bx-mapchips" id="mpChips" role="group" aria-label="Jump to a part of the event"></span></div>
        <p class="bx-slnow" id="mpNow" aria-hidden="true"></p>
        <div class="bx-slider"><div class="bx-sltrack" id="mpTrack" aria-hidden="true"></div>
          <label class="sr-only" for="mpSlider">Map time</label><input type="range" id="mpSlider" min="0" max="0" step="1" value="0" disabled aria-valuetext="Loading map">
          <div class="bx-slticks" id="mpTicks" aria-hidden="true"></div></div>
        <div class="bx-slends" id="mpEnds" aria-hidden="true"></div></div>
      <div class="bx-mapcover" id="mpCover" role="note" hidden></div>` : ""}
      <div class="bx-mapnote" id="mpNote" hidden></div>
      <div class="bx-mapframe"><iframe title="HRRR regional model map" src="maps.html?${q}"></iframe><div class="bx-mapflag" id="mpFlag" hidden></div></div>
      ${EV ? `<p class="bx-mapdisc" id="mpDisc">This is computer model guidance, not a forecast or a guarantee. Models can be wrong on timing, placement and strength. Use it alongside NWS forecasts and warnings and your own weather plan.</p>` : ""}</div>`;
    const $ = (id) => host.querySelector("#" + id), frame = host.querySelector("iframe");
    let M = null, last = null, wanted = want, spanSig = null;
    const runLabel = (r) => (EV ? `${fmt.time(r.cycle, tz)} model run · ${r.hours} h` : `HRRR ${String(new Date(r.cycle).getUTCHours()).padStart(2, "0")}Z · ${r.hours} h`);
    const at = (ms) => `${fmt.time(ms, tz)} ${fmt.zone(ms, tz)}`;
    /* the hours the slider and the ‹ › buttons move through: Event mode's window, or every hour of the run */
    const span = (s) => { if (!s || !s.valid.length) return null; if (mode === "event" && EV) { const w = eventSpan(EV, s.valid); return w && w.win; } return [0, s.valid.length - 1]; };
    const nearest = (s, ms) => { let k = 0; s.valid.forEach((t, i) => { if (Math.abs(t - ms) < Math.abs(s.valid[k] - ms)) k = i; }); return k; };
    const render = (s) => {
      last = s; if (!s || !s.runs.length) return;
      const fsel = $("mpField"), rsel = $("mpRun");
      const fl = MAP_FIELDS.map((k) => s.fields.find((f) => f.key === k)).filter((f) => f && f.ok);
      if (fsel.dataset.sig !== fl.map((f) => f.key).join()) { fsel.innerHTML = fl.map((f) => `<option value="${f.key}">${esc(f.label)}</option>`).join(""); fsel.dataset.sig = fl.map((f) => f.key).join(); }
      fsel.value = s.field; if (rsel.options.length !== s.runs.length) rsel.innerHTML = s.runs.map((r) => `<option value="${esc(r.id)}">${esc(runLabel(r))}</option>`).join(""); rsel.value = s.run || "";
      [fsel, rsel, $("mpBack"), $("mpPlay"), $("mpNext")].forEach((b) => { b.disabled = !s.ready && !s.playing; });
      $("mpPlay").textContent = s.playing ? "Pause" : "Play"; $("mpPlay").setAttribute("aria-pressed", String(s.playing));
      host.dataset.mapValid = s.validMs || ""; host.dataset.ready = String(!!s.ready);
      const cur = s.runs.find((r) => r.id === s.run) || s.runs[0];
      $("mpVt").innerHTML = s.validMs ? `${vt(s.validMs, tz, now)} <span class="run">· ${EV ? `model run ${esc(fmt.time(cur.cycle, tz))}` : `F${String(s.fh).padStart(2, "0")} of ${esc(runLabel(cur))}`}</span>` : "";
      if (EV && s.ready) syncSpan(s);
      /* the map leads only while playing (or before anything is selected); otherwise it follows the selected time */
      if (s.ready && s.validMs && bus) { if (s.playing || bus.get() == null) bus.set(s.validMs, "map"); else if (M) M.setTime(bus.get()); }
      rangeNote(); if (EV) drawSlider();
    };
    /* Event mode limits play and stepping in the map itself to the window (it loops there) */
    const syncSpan = (s) => { const w = eventSpan(EV, s.valid), sig = `${mode}|${s.run}|${w && w.win}`; if (sig === spanSig || !M || !M.setSpan) return; spanSig = sig;
      if (mode === "event" && w && w.win) M.setSpan(s.valid[w.win[0]], s.valid[w.win[1]]); else M.setSpan(null); };
    /* ---- slider, chips, coverage note (Event Manager) ---- */
    /* the map time readout right above the slider: day, hour and time zone, updated on every input and Play frame */
    const showNow = (ms, off = false) => { const el = $("mpNow"); if (!el) return;
      el.innerHTML = ms == null ? `<span>Your event is outside this model run</span>` : `<i>Map time</i> <b>${esc(fmt.time(ms, tz))} ${esc(fmt.zone(ms, tz))}</b>${off ? ` <i>not the selected time</i>` : ""}`;
      el.classList.toggle("oor", !!off); el.dataset.ms = ms == null ? "" : String(ms); };
    const drawSlider = () => {
      const s = last, sl = $("mpSlider"), trk = $("mpTrack"), ticks = $("mpTicks"), ends = $("mpEnds"), chips = $("mpChips"), cov = $("mpCover");
      if (!s || !s.valid.length) return;
      const w = eventSpan(EV, s.valid), r = span(s), ok = !!r && (s.ready || s.playing);
      host.dataset.mode = mode; host.querySelectorAll("[data-mode]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
      sl.disabled = !ok;
      if (r) { sl.min = String(r[0]); sl.max = String(r[1]); const sel = bus && bus.get() != null ? bus.get() : s.validMs, k = Math.min(r[1], Math.max(r[0], nearest(s, sel)));
        sl.value = String(k); sl.setAttribute("aria-valuetext", `${at(s.valid[k])}${Math.abs(s.valid[k] - sel) > HALF ? " (not the selected time)" : ""}`);
        showNow(s.valid[k], Math.abs(s.valid[k] - sel) > HALF);
        host.dataset.slider = `${s.valid[r[0]]}-${s.valid[r[1]]}`; }
      else { sl.min = "0"; sl.max = "0"; sl.value = "0"; sl.setAttribute("aria-valuetext", "Your event is outside this model run"); host.dataset.slider = ""; showNow(null); }
      /* the event shaded on the track, with a labelled tick at each part's start */
      const a = r ? s.valid[r[0]] : 0, b = r ? s.valid[r[1]] : 1, f = (ms) => (b > a ? Math.min(1, Math.max(0, (ms - a) / (b - a))) : 0), pos = (x) => `calc(var(--th) / 2 + ${(x * 100).toFixed(2)}% - ${(x).toFixed(4)} * var(--th))`;
      const inSpan = (ms) => r && ms >= a - HALF && ms <= b + HALF;
      const bandS = f(w.first), bandE = f(w.last);
      trk.innerHTML = r && w.last > a && w.first < b ? `<i class="band" style="left:${pos(bandS)};width:calc(${((bandE - bandS) * 100).toFixed(2)}% - ${(bandE - bandS).toFixed(4)} * var(--th))"></i>` : "";
      const tk = r ? (mode === "event" ? w.reach.filter((p) => inSpan(p.startMs)).map((p) => ({ x: f(p.startMs), t: p.label })) : (inSpan(w.first) ? [{ x: f(w.first), t: "Your event" }] : [])) : [];
      trk.innerHTML += tk.map((t) => `<b style="left:${pos(t.x)}"></b>`).join("");
      ticks.innerHTML = tk.map((t) => `<span style="left:${pos(t.x)}" class="${t.x > 0.85 ? "r" : t.x < 0.15 ? "l" : ""}">${esc(t.t)}</span>`).join("");
      ends.innerHTML = r ? `<span>${esc(at(a))}</span><span>${esc(at(b))}</span>` : "";
      declutter(ticks);
      /* one chip per part; a part the run does not reach is shown disabled */
      const sig = w.reach.map((p) => p.key + p.state + p.at).join();
      if (chips.dataset.sig !== sig) { chips.dataset.sig = sig;
        chips.innerHTML = w.reach.map((p) => p.state === "in" ? `<button type="button" class="bx-chip" data-jump="${p.at}" data-part="${esc(p.key)}">${esc(p.label)} <b>${esc(fmt.clock(p.startMs, tz))}</b></button>`
          : `<button type="button" class="bx-chip" data-part="${esc(p.key)}" data-state="${p.state}" disabled title="${esc(p.label)} ${esc(fmt.clock(p.startMs, tz))}: ${p.state === "beyond" ? "beyond this model run" : "before this model run"}">${esc(p.label)} <b>${esc(fmt.clock(p.startMs, tz))}</b> <i>${p.state === "beyond" ? "beyond model" : "before this run"}</i></button>`).join(""); }
      chips.querySelectorAll("[data-jump]").forEach((c) => c.setAttribute("aria-current", String(!!(bus && Math.abs(bus.get() - +c.dataset.jump) < HALF))));
      /* blunt coverage note whenever the selected run stops before the event does */
      if (w.covers) { cov.hidden = true; cov.innerHTML = ""; host.dataset.cover = "all"; }
      else { const rest = Math.max(w.end, w.first), endOf = (x) => x.cycle + x.hours * H, furthest = s.runs.slice().sort((x, y) => endOf(y) - endOf(x) || y.cycle - x.cycle)[0], curR = s.runs.find((x) => x.id === s.run);
        const better = furthest && curR && furthest.id !== curR.id && endOf(furthest) > endOf(curR) + HALF ? furthest : null;
        cov.hidden = false; host.dataset.cover = w.end < w.first ? "none" : "part";
        cov.innerHTML = `<b>This is as far as the HRRR model currently reaches: ${esc(at(w.end))}.</b> ${w.end < w.first ? `Your event (${esc(fmt.span(w.first, w.last, tz))})` : `The rest of your event (${esc(fmt.span(rest, w.last, tz))})`} is beyond this model run. Newer runs reach further; check back later.`
          + (better ? ` <button type="button" class="bx-btn" id="mpBetter" data-run="${esc(better.id)}">Show the run that reaches ${esc(fmt.time(endOf(better), tz))}</button>` : ""); }
    };
    /* hide a tick label that would overlap the one before it (phones, long runs) */
    const declutter = (box) => { let prev = null; box.querySelectorAll("span").forEach((el) => { el.style.visibility = ""; const r = el.getBoundingClientRect(); if (prev && r.left < prev.right + 4) el.style.visibility = "hidden"; else prev = r; }); };
    /* when the selected time is outside this run's hours, say so on and beside the map; never let another hour
       pass for the selected time. With autoRun, first switch to the newest published run that reaches it. */
    const covering = (s, ms) => s.runs.filter((r) => r.cycle <= ms + 30 * 60e3 && r.cycle + r.hours * H >= ms - 30 * 60e3).sort((a, b) => b.cycle - a.cycle)[0] || null;
    let switched = null;
    const rangeNote = () => { const s = last, n = $("mpNote"), flag = $("mpFlag"); if (!s || !s.valid.length || !bus || bus.get() == null) { n.hidden = true; flag.hidden = true; host.dataset.range = ""; return; }
      const ms = bus.get(), a = s.valid[0], b = s.valid[s.valid.length - 1], cur = s.runs.find((r) => r.id === s.run);
      const out = ms > b + 30 * 60e3 ? "beyond" : ms < a - 30 * 60e3 ? "before" : "in";
      const endOf = (r) => r.cycle + r.hours * H, furthest = s.runs.slice().sort((x, y) => endOf(y) - endOf(x) || y.cycle - x.cycle)[0];
      if (out !== "in" && autoRun && M && s.ready) {
        /* the newest run that reaches the selected time; failing that, the run that reaches furthest toward it */
        const r = covering(s, ms) || (out === "beyond" ? furthest : null);
        if (r && r.id !== s.run && switched !== r.id + ms) { switched = r.id + ms; M.setRun(r.id); n.hidden = false; n.innerHTML = `Switching to ${esc(runLabel(r))}, the HRRR run that ${covering(s, ms) ? "reaches" : "gets closest to"} ${esc(fmt.time(ms, tz))}…`; return; } }
      host.dataset.range = out;
      const later = furthest && cur && endOf(furthest) > endOf(cur) + 30 * 60e3 ? furthest : null;
      if (out === "beyond") { n.hidden = false; n.innerHTML = later
          ? `<b>This run ends ${esc(fmt.time(b, tz))} ${esc(fmt.zone(b, tz))}.</b> The selected time, ${esc(fmt.time(ms, tz))}, is beyond it, so the map is frozen on its last hour. ${esc(runLabel(later))} reaches ${esc(fmt.time(endOf(later), tz))}.`
          : `<b>HRRR coverage ends ${esc(fmt.time(b, tz))} ${esc(fmt.zone(b, tz))}.</b> The selected time, ${esc(fmt.time(ms, tz))}, is beyond every published run, so the map is frozen on its last hour. Use the timeline and briefing for that time.`; }
      else if (out === "before") { n.hidden = false; n.innerHTML = `<b>This run starts ${esc(fmt.time(a, tz))} ${esc(fmt.zone(a, tz))}.</b> The map shows its first hour, not ${esc(fmt.time(ms, tz))}.`; }
      else if (switched && cur && switched.startsWith(cur.id)) { n.hidden = false; n.innerHTML = `Showing ${esc(runLabel(cur))}, the newest run that reaches ${esc(fmt.time(ms, tz))}.`; }
      else n.hidden = true;
      flag.hidden = out === "in"; flag.innerHTML = out === "in" ? "" : `${out === "beyond" ? "Last HRRR hour" : "First HRRR hour"} · ${esc(fmt.time(out === "beyond" ? b : a, tz))}<span>not the selected time</span>`;
      $("mpVt").classList.toggle("oor", out !== "in"); };
    /* Event mode opens on the event: a selected time outside the window moves to the first part's start (its hour) */
    const toWindow = () => { if (!EV || mode !== "event" || !bus) return; const s0 = EV[0].startMs - LEAD, e0 = Math.max(...EV.map((p) => p.endMs)), ms = bus.get();
      if (ms == null || ms < s0 - HALF || ms > e0 + HALF) bus.set(Math.floor(EV[0].startMs / H) * H, "page"); };
    const attach = () => { const w = frame.contentWindow; if (!w || !w.MapEmbed) return false; M = w.MapEmbed;
      if (wanted != null && bus) bus.set(wanted, "page"); wanted = null; toWindow(); M.on(render); if (bus && bus.get() != null) M.setTime(bus.get()); return true; };
    const poll = setInterval(() => { if (attach()) clearInterval(poll); }, 300); setTimeout(() => clearInterval(poll), 60000);
    $("mpField").addEventListener("change", (e) => { if (M) M.setField(e.target.value); track("map_layer_changed", { layer: e.target.value }); });
    $("mpRun").addEventListener("change", (e) => M && M.setRun(e.target.value));
    /* stepping moves the selected time; the map (and the chart) follow it, so nothing can snap back */
    const stepBy = (d) => { if (!M) return; M.stop(); const s0 = M.state(); if (!s0.valid.length) return; const r = span(s0) || [0, s0.valid.length - 1], n = r[1] - r[0] + 1;
      const k = s0.h < r[0] || s0.h > r[1] ? r[0] : r[0] + (((s0.h - r[0] + d) % n) + n) % n;
      if (bus) bus.set(s0.valid[k], "step"); else M.step(d); };
    $("mpBack").addEventListener("click", () => stepBy(-1));
    $("mpNext").addEventListener("click", () => stepBy(1));
    $("mpPlay").addEventListener("click", () => { if (!M) return; if (M.state().playing) M.stop(); else { M.play(); track("playback_started"); } });
    let ro = null;
    if (EV) {
      /* the slider sets the selected time, exactly as the ‹ › buttons do */
      $("mpSlider").addEventListener("input", (e) => { if (!M || !last) return; const s0 = M.state(); if (s0.playing) M.stop(); const k = +e.target.value; if (s0.valid[k] != null) showNow(s0.valid[k]); if (s0.valid[k] != null && bus) bus.set(s0.valid[k], "slider"); });
      host.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => { if (mode === b.dataset.mode) return; mode = b.dataset.mode; if (M && M.state().playing) M.stop();
        if (last) syncSpan(last); toWindow(); drawSlider(); }));
      $("mpChips").addEventListener("click", (e) => { const c = e.target.closest("[data-jump]"); if (!c || !bus) return; if (M && M.state().playing) M.stop(); bus.set(+c.dataset.jump, "chip"); });
      $("mpCover").addEventListener("click", (e) => { const c = e.target.closest("#mpBetter"); if (c && M) M.setRun(c.dataset.run); });
      if (root.ResizeObserver) { ro = new ResizeObserver(() => declutter($("mpTicks"))); ro.observe($("mpTicks")); }
    }
    const offBus = bus ? bus.on((ms, src) => { if (M && src !== "map") { const r = M.setTime(ms); if (r && r.validMs && r.inRange === false) rangeNote(); } rangeNote(); if (EV) drawSlider(); }) : null;
    host._dispose = () => { clearInterval(poll); if (offBus) offBus(); if (ro) ro.disconnect(); M = null; host.classList.remove("ev"); host._dispose = null; };
    return { want(ms) { if (M && bus) bus.set(ms, "page"); else wanted = ms; }, mode: () => mode };
  }

  /* analytics hook (filled in by beta-analytics.js when it loads; a no-op otherwise) */
  const track = (type, ctx) => { try { if (root.BetaAnalytics) root.BetaAnalytics.track(type, ctx); } catch (e) { /* never break the page */ } };

  /* ---------- city search: the site's place search (U.S. Census places), results as "City, ST" ---------- */
  /* quick picks are fixed, known places: their own time zones (anything else comes from the lookup or the forecast) */
  const QUICK_TZ = { "Indianapolis, IN": "America/Indiana/Indianapolis", "Louisville, KY": "America/Kentucky/Louisville" };
  const QUICK = O.PRESETS.map(([name, lat, lon]) => ({ name, lat, lon, tz: QUICK_TZ[name] || (/(, (OH|KY)$|Cincinnati)/.test(name) ? "America/New_York" : null), quick: true }));
  let ppN = 0;
  function placePicker(host, { current, onPick, link, label = "Search a U.S. city" }) {
    const id = `pp${++ppN}`;
    host.innerHTML = `<div class="bx-pp"><label class="sr-only" for="${id}">${esc(label)}</label><input id="${id}" class="bx-sel bx-ppin" type="search" autocomplete="off" spellcheck="false" placeholder="${esc(label)}">
      <div class="bx-ppres" role="listbox" hidden></div></div><button class="bx-btn bx-ppcopy" type="button" title="Copy a link that opens this city">Copy link</button><span class="bx-note bx-ppmsg" role="status"></span>`;
    const inp = host.querySelector(".bx-ppin"), res = host.querySelector(".bx-ppres"), msg = host.querySelector(".bx-ppmsg");
    const show = (items, note) => { res.hidden = false; res.innerHTML = (note ? `<p class="bx-note">${esc(note)}</p>` : "") + items.map((x, i) => `<button type="button" role="option" data-i="${i}"><b>${esc(x.city ? `${x.city}${x.state ? ", " + x.state : ""}` : x.name)}</b>${x.county ? `<small>${esc(x.county)}</small>` : ""}</button>`).join("");
      res.querySelectorAll("button").forEach((b) => b.addEventListener("mousedown", (e) => { e.preventDefault(); pick(items[+b.dataset.i]); })); };
    const pick = (x) => { res.hidden = true; inp.value = ""; inp.placeholder = x.name; inp.blur(); onPick({ name: x.name, lat: +(+x.lat).toFixed(4), lon: +(+x.lon).toFixed(4), tz: x.tz || null }); };
    const setCurrent = (p) => { inp.placeholder = p ? p.name : label; inp.setAttribute("aria-label", `${label} (now ${p ? p.name : "none"})`); };
    setCurrent(current);
    let timer = null, seq = 0;
    inp.addEventListener("focus", () => { if (!inp.value.trim()) show(QUICK, "Quick picks, or type any U.S. city"); });
    inp.addEventListener("blur", () => setTimeout(() => { res.hidden = true; }, 150));
    inp.addEventListener("keydown", (e) => { if (e.key === "Escape") { res.hidden = true; inp.blur(); } if (e.key === "Enter") { const b = res.querySelector("button"); if (b) b.dispatchEvent(new MouseEvent("mousedown")); } });
    inp.addEventListener("input", () => { clearTimeout(timer); const q = inp.value.trim(), my = ++seq;
      if (q.length < 2) { show(QUICK, "Quick picks, or type any U.S. city"); return; }
      timer = setTimeout(async () => { try { const r = await O.searchPlaces(q, { count: 7 }); if (my !== seq) return; track("city_searched");
        if (!r.length) { track("search_no_results"); show([], /^\d{5}$/.test(q) ? "Type the city name. ZIP codes aren't searched here." : "No U.S. city matches. Try the city name without the state."); } else show(r, "Places: U.S. Census Bureau"); }
        catch (e) { if (my === seq) { track("search_failed"); show([], "City search is unavailable right now."); } } }, 250); });
    host.querySelector(".bx-ppcopy").addEventListener("click", async () => { const url = link(); host.dataset.link = url; track("link_copied");
      try { await navigator.clipboard.writeText(url); msg.textContent = "Link copied"; } catch (e) { msg.textContent = "Copy this link: " + url; }
      setTimeout(() => { msg.textContent = ""; }, 4000); });
    return { setCurrent };
  }
  /* outside the HRRR package's domain the map is replaced by a short note; the timeline and briefing stay usable */
  function mapUnavailable(host, place) {
    if (host._dispose) host._dispose();
    host.classList.add("bx-mapwrap");
    host.innerHTML = `<div class="bx-mapoff" role="note"><b>HRRR map available for Cincinnati Tri-State only</b><span>The regional map is in development and covers the Cincinnati Tri-State. ${esc(place.name.split(",")[0])} is outside it; the timeline, signals and briefing below are complete for this location.</span><span class="bx-dev">In development</span></div>`;
  }

  NAMES.nws_grid = NAMES.nws_grid || "NWS forecast grid"; // the commercial profile's grid source, by name in coverage lists
  root.BetaUI = { NAMES, fmt, vt, st, deg, inch, pct, pctNone, mph, fin, timeBus, header, load, outlook, assemble, recover, rateLimited, RETRY, alerts, timeline, mapPanel, eventSpan, mapUnavailable, placePicker, blendLine, nwsBlock, recipeFor, track };
})(typeof globalThis !== "undefined" ? globalThis : this);
