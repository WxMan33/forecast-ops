/* Model Blend: weighted point forecast from deterministic models, ensembles (ECMWF ENS, GEFS) and the
   NWS point forecast, each with its own adjustable weight; source comparison shows what drives it. */
(function () {
  "use strict";
  const O = window.Ops, $ = O.$, C = O.Core, N = C.nws;
  const initialBrief = new URLSearchParams(location.search).get("view") === "brief";
  O.shell("blend", "Model Blend");
  const focus = window.ForecastFocus.mount({ O, C, initialBrief });

  /* Models, variables and request settings are shared with the overview: OpsCore.config.blend */
  const SPEC = C.config.blend, MODELS = SPEC.models, SOURCES = [...SPEC.extra, ...MODELS];
  /* precipitation with 3- or 6-hourly model windows crossing a period's edge (#84): a separate, labelled range (qpfWin),
     never mixed into the number or its NWS bounds; nothing prorated */
  const qpfRangeText = (b) => { const a = b[0].toFixed(2), z = b[1].toFixed(2); return a === z ? `${a}"` : `${a}–${z}"`; };
  const qpfRangeWide = (b) => b[0].toFixed(2) !== b[1].toFixed(2);
  const qpfRangeTip = "Some models give precipitation in 3- or 6-hourly windows that cross midnight. Windows inside the day count fully; a window crossing midnight could fall on either day, so it counts from none to all of it. This range is the blend with every source, those models included, at its low and high end; the number beside it uses the sources with a whole total only. Nothing is prorated.";
  const TABS = [
    { id: "temp", label: "Temperature", v: "temperature_2m", unit: "°F", nws: true },
    { id: "dew", label: "Dew point", v: "dew_point_2m", unit: "°F", nws: true },
    { id: "feel", label: "Feels like", v: "apparent_temperature", unit: "°F", nws: true },
    /* commercial: the only hourly precipitation probability is NBM's own (NBM PoP, first 48 h), so it says so */
    { id: "pop", label: O.Data.commercial ? "Precip chance (NBM)" : "Precip chance", v: "precipitation_probability", unit: "%", min: 0, max: 100, nws: true },
    { id: "qpf", label: "Precip (accum.)", v: "precipitation", unit: "in", accum: true, dec: 2, nwsAcc: "qpf" },
    { id: "snow", label: "Snow (accum.)", v: "snowfall", unit: "in", accum: true, dec: 1, nwsAcc: "snow" },
    { id: "wind", label: "Wind", v: "wind_speed_10m", unit: "mph", zero: true, nws: true },
    { id: "gust", label: "Gusts", v: "wind_gusts_10m", unit: "mph", zero: true, nws: true },
    { id: "cloud", label: "Cloud cover", v: "cloud_cover", unit: "%", min: 0, max: 100, nws: true },
  ];
  const NAMES = Object.fromEntries(SOURCES.map((m) => [m.id, m.name]));
  const RANGES = [["event", "EVENT"], ["48", "48 H"], ["72", "72 H"], ["168", "7 D"], ["all", "ALL"]];
  const NWS_COLOR = () => (O.css("--ev") || "#FDE68A");

  /* Settings migration: existing saved weights become the "Custom weights" preset, untouched. */
  if (O.store.get("ops_blend_cfg_v", 1) < 2) {
    const had = O.store.get("ops_blend_models", null);
    O.store.set("ops_blend_cfg_v", 2);
    if (had) O.store.set("ops_blend_migrated", new Date().toISOString());
  }
  /* v3: ensembles and NWS join the blend; the stated preference becomes the default view once. */
  if (O.store.get("ops_blend_cfg_v", 1) < 3) { O.store.set("ops_blend_cfg_v", 3); O.store.set("ops_blend_preset", O.store.get("ops_scoped_default_version",null)?"custom":"near48"); O.store.set("ops_blend_v3", new Date().toISOString()); }
  let preset = O.store.get("ops_blend_preset", "preferred");
  if (!C.blend.PRESETS[preset]) preset = "preferred";

  let data = null, nws = null, chart = null, viewDay = null, fresh = false, showElapsedToday = false, displayClockKey = null;
  let tab = O.store.get("ops_blend_tab", "temp"), range = O.store.get("ops_blend_range", "168");

  let weightScope=O.store.get("ops_blend_weight_scope","near");
  if(!["near","nearTemp","far","all"].includes(weightScope))weightScope="near";
  let weightProfiles=O.store.get("ops_blend_period_weights_v1",null);
  /* JMA is no longer a source (rights unconfirmed); a saved recipe that had it on is noted when nothing else is left */
  const jmaSaved=[weightProfiles?.near,weightProfiles?.far,weightProfiles?.nearTemp,O.store.get("ops_blend_models",null)].some(p=>p&&p.jma_seamless&&p.jma_seamless.on);
  if(!weightProfiles?.near||!weightProfiles?.far){
    const legacy=O.store.get("ops_blend_models",{}),base=C.blend.presetWeights(preset,SPEC,Object.fromEntries(SOURCES.map(m=>[m.id,legacy[m.id]?legacy[m.id].on?legacy[m.id].w:0:m.on!==false?m.w:0])));
    const state=()=>Object.fromEntries(SOURCES.map(m=>[m.id,{on:(base[m.id]||0)>0,w:base[m.id]??m.w}]));
    weightProfiles={near:state(),far:state()};
    if(preset==="near48")for(const id of ["gfs_hrrr","ncep_rrfs_conus","rrfs_ens"]){if(weightProfiles.near[id].on)weightProfiles.near[id].w*=id==="rrfs_ens"?2:3;}
    O.store.set("ops_blend_period_weights_v1",weightProfiles);
  }
  if(!weightProfiles.nearTemp)weightProfiles.nearTemp=JSON.parse(JSON.stringify(weightProfiles.near));
  const picker = O.modelPicker($("models"), "ops_blend_models", SOURCES, (id)=>{
    const edited=picker.state(),scopes=weightScope==="all"?["near","nearTemp","far"]:[weightScope];
    for(const scope of scopes){if(id)weightProfiles[scope][id]={...edited[id]};else weightProfiles[scope]=JSON.parse(JSON.stringify(edited));}
    saveWeightProfiles();
  }, { title: "Custom weights", max: 10, persist:false, initial:weightProfiles[weightScope==="all"?"far":weightScope],onReset:()=>{const defaults=C.blend.defaultProfiles(SOURCES);for(const scope of weightScope==="all"?["near","nearTemp","far"]:[weightScope])weightProfiles[scope]=defaults[scope];picker.setState(weightProfiles[weightScope==="all"?"far":weightScope]);saveWeightProfiles();} });
  const weightBox=document.createElement("div");weightBox.className="weight-scope";
  weightBox.innerHTML='<label class="kick" for="weightScope">Edit weights for</label><select id="weightScope" class="input"><option value="nearTemp">First 48 h · temperature</option><option value="near">First 48 h · other fields</option><option value="far">Days 3–14 (after 48 h)</option><option value="all">Entire forecast</option></select><p id="weightScopeHelp" class="msg"></p>';
  $("models").querySelector(".models").before(weightBox);$("weightScope").value=weightScope;
  $("weightScope").onchange=e=>{weightScope=e.target.value;O.store.set("ops_blend_weight_scope",weightScope);picker.setState(weightProfiles[weightScope==="all"?"far":weightScope]);updateWeightHelp();};
  function saveWeightProfiles(){
    O.store.set("ops_blend_period_weights_v1",weightProfiles);preset="custom";O.store.set("ops_blend_preset",preset);
    $("presetTabs").querySelectorAll(".tab").forEach(b=>b.setAttribute("aria-selected",String(b.textContent===C.blend.PRESETS.custom.label.toUpperCase())));
    fresh=true;updateWeightHelp();render();
  }
  function updateWeightHelp(){$("weightScopeHelp").textContent=(weightScope==="all"?"Sliders show days 3–14. Editing a source applies it to all three profiles. ":weightScope==="nearTemp"?"Only 2-m temperature in the first 48 hours changes. ":weightScope==="near"?"First 48 hours: precipitation, wind, dew point and other fields; temperature has its own profile. ":"All variables after 48 hours change. ")+"Direct weights; Reset affects the selected profile. Editing activates Custom weights.";}

  updateWeightHelp();
  const showLines = O.linesToggle($("linesBtn"), "ops_blend_lines", () => renderChart());
  O.locationCard($("locCard"), () => run());
  O.eventCard($("evCard"));
  O.onEvent(() => render());
  $("runBtn").addEventListener("click", () => run());
  $("days").value = String(O.store.get("ops_blend_days", 7));
  $("days").addEventListener("change", () => { O.store.set("ops_blend_days", +$("days").value); run(); });

  const mkTabs = (el, items, cur, onPick) => {
    el.innerHTML = "";
    items.forEach(([id, label]) => {
      const b = document.createElement("button");
      b.className = "tab"; b.type = "button"; b.setAttribute("role", "tab"); b.textContent = label; b.setAttribute("aria-selected", id === cur);
      b.addEventListener("click", () => { el.querySelectorAll(".tab").forEach((x) => x.setAttribute("aria-selected", x === b)); onPick(id); });
      el.appendChild(b);
    });
  };
  mkTabs($("tabs"), TABS.map((t) => [t.id, t.label]), tab, (id) => { tab = id; O.store.set("ops_blend_tab", tab); renderChart(); });
  mkTabs($("range"), RANGES, range, (id) => { range = id; viewDay = null; O.store.set("ops_blend_range", range); renderDaily(); renderChart(); if (data) { renderDrivers(); renderScenarios(); } });
  mkTabs($("presetTabs"), Object.entries(C.blend.PRESETS).map(([k, p]) => [k, p.label.toUpperCase()]), preset, (id) => { preset = id; O.store.set("ops_blend_preset", id); fresh = true; render(); });
  window.addEventListener("ops:theme", () => { picker.redraw(); render(); });

  /* only the latest request may draw: a slow answer for the previous point (or day count) is dropped */
  let runGen = 0;
  /* the run message sits in a folded panel: say the outcome to screen readers too (cleared first so a repeat is read again) */
  function announce(text) { const s = $("runStatus"); if (!s) return; s.textContent = ""; setTimeout(() => { s.textContent = text; }, 60); }
  async function run() {
    const myRun = ++runGen;
    $("runBtn").disabled = true;
    $("next48HeadsUp").hidden=true;
    O.setChip("FETCHING…");
    $("runMsg").className = "msg"; $("runMsg").textContent = `Requesting ${MODELS.length} models, ECMWF ENS, GEFS, RRFS ensemble and the NWS point forecast…`;
    announce("Fetching models…");
    const where = { lat: O.location.lat, lon: O.location.lon }, days = +$("days").value, here = { name: O.location.name, ...where };
    /* a new point: the previous point's forecast leaves the page now, never shown (or briefed, printed or recorded) under
       the new name while this one loads; a refresh at the same point keeps it on screen (as thunder.js clears on load) */
    if (data && data.pointKey !== `${Number(where.lat).toFixed(4)},${Number(where.lon).toFixed(4)}`) { data = null; nws = null; meta = null; refreshHeadsUp(); render(); }
    if (O.Data.commercial) return runCommercial(myRun, where, days, here);
    // Native IFS 9 km visibility is a separate diagnostic; never add it to blend sources or weights.
    const visibilitySpec = { id: "visibility", base: SPEC.base, params: SPEC.params, days: 3, require: ["visibility"], models: [{ id: "ecmwf_ifs", name: "ECMWF IFS 9 km visibility" }], hourly: ["visibility", "temperature_2m", "dew_point_2m", "precipitation", "snowfall", "weather_code"], daily: [] };
    const [res, nw, en, vis, airports] = await Promise.all([O.Data.loadModels(SPEC, { ...where, days }), O.Data.loadNWS(where),
      O.Data.loadEnsemble(C.config.blendEns, { ...where, days }).catch(() => ({ empty: true, problems: ["ensembles unavailable"], status: {} })),
      O.Data.loadModels(visibilitySpec, { ...where, days: Math.min(days, 7) }).catch(() => ({ empty: true })),
      window.AirportVisibility.load(where, days, O.Data, C).catch(() => [])]);
    if (myRun !== runGen) return;
    $("runBtn").disabled = false;
    if (!res.empty) C.blend.addSources(res, en, nw && nw.ok ? N.onAxis(nw, res.ms) : null);
    SOURCES.forEach((m) => picker.setStatus(m.id, !res.empty && res.models[m.id] ? "ok" : "none"));
    picker.redraw();
    nws = nw;
    if (res.empty) {
      data = null;
      refreshHeadsUp();
      O.setChip("NO DATA", "err");
      $("runMsg").className = "msg err";
      /* say what actually happened: provider rate limiting or errors are not a problem with the planner's connection */
      const fails = Object.values(res.failures || {}), statuses = [...new Set(fails.map((f) => f.status).filter(Boolean))];
      const wait = Number.isFinite(res.retryAfter) && res.retryAfter > 0 ? ` Open-Meteo asked to wait ${res.retryAfter < 120 ? `${res.retryAfter} s` : `about ${Math.ceil(res.retryAfter / 60)} min`}.` : "";
      $("runMsg").textContent = fails.length && statuses.length === 1 && statuses[0] === 429 ? `Open-Meteo is limiting requests right now (HTTP 429 for every model).${wait} Try ↻ again in a minute.`
        : fails.length && statuses.length && fails.every((f) => f.status) ? `Open-Meteo answered with an error for every model (HTTP ${statuses.join(", ")}).${wait} Try again in a minute.`
        : "Couldn't reach Open-Meteo. Check your connection and try again.";
      announce($("runMsg").textContent.replace(/ ↻ /g, " ")); /* the ↻ points sighted users at the button; read without it */
      O.headline({ tier: "nodata", word: "NO DATA" });
      render();
      return;
    }
    data = res;
    data.pointKey=`${Number(where.lat).toFixed(4)},${Number(where.lon).toFixed(4)}`;
    data.loc = here; // the point this forecast is for: the briefing and the verification records name it, not the location card
    data.visibilityPoint = window.AirportVisibility.identify(where);
    data.visibilitySites = airports;
    data.visibilitySources = vis.empty || !vis.models.ecmwf_ifs ? {} : { ecmwf_ifs: { ...vis.models.ecmwf_ifs, h: Object.fromEntries(Object.entries(vis.models.ecmwf_ifs.h).map(([v, a]) => [v, C.stats.align(data.ms, vis.ms, a)])) } };
    data.viewedAt = Date.now();
    const regionalData=data;data.broadcast=null;
    window.BroadcastPoP.load(where,days,O.Data).then(area=>{if(data!==regionalData)return;area.tz=data.tz;data.broadcast=area;renderDaily();}).catch(()=>{if(data===regionalData){data.broadcast={status:'unavailable',systems:[]};renderDaily();}});
    data.nwsAxis = nws && nws.ok ? N.onAxis(nws, data.ms) : null;
    const ensProb = C.config.blendEns.models.filter((m) => !data.models[m.source]).map((m) => (en.problems || []).find((x) => x.startsWith(m.name + ":")) || `${m.name}: unavailable`);
    O.dataStatus([...res.problems, ...ensProb, ...(nws && !nws.ok ? [`NWS: ${nws.reason}`] : nws && nws.errors && nws.errors.length ? nws.errors.map((x) => `NWS ${x}`) : [])], data.tz);
    const ensTxt = C.config.blendEns.models.filter((m) => data.models[m.source]).map((m) => `${m.name.replace(/ \(\d+ members\)$/, "")} ${data.models[m.source].n}`).join(", ");
    $("runMsg").textContent = `${MODELS.filter((m) => res.models[m.id]).length} models` + (ensTxt ? ` · ensembles ${ensTxt} members` : " · ensembles unavailable") + (res.problems.length ? ` · ${res.problems.join(" · ")}` : "") +
      ` · NWS ${nws && nws.ok ? `${nws.office} grid ${nws.gridX},${nws.gridY}` : "unavailable"} · times in ${O.tzShort(data.tz)}`;
    const native = Object.entries(data.models).filter(([,m]) => m.provenance && m.provenance.provider === "NOAA native GRIB2");
    announce(`Forecast loaded: ${MODELS.filter((m) => res.models[m.id]).length} models${res.problems.length ? `, ${res.problems.length} with problems` : ""}.`);
    if (native.length) $("runMsg").textContent += ` · RRFS: NOAA native CVG grid, ${native[0][1].provenance.cycle.slice(0,16).replace("T"," ")} UTC; temperature/precip/snow and visibility where available; no elevation adjustment`;
    fresh = true; meta = null; loadMeta();
    render();
  }

  /* commercial profile (preview, ?data=commercial): the NWS forecast and our own NOAA and ECMWF point files
     (assets/point-sources.js), no Open-Meteo request of any kind: no model, ensemble, visibility, airport, area-chance or
     run-time call. A source the files don't cover here is named as not used, never replaced from another provider. */
  /* when point files run past the NWS grid: " Forecast through Fri, Jan 8; after Mon, Jan 4 only GFS and NBM; after Thu, Jan 7
     only NBM." Each stage starts after the local day a source (or the NWS grid) ends */
  function horizonLine(d) {
    const h = d && d.horizon; if (!h) return "";
    const key = (m) => C.time.toLocal(m, d.tz || "UTC").slice(0, 10);
    const day = (m) => new Date(m).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: d.tz || "UTC" });
    const words = (a) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
    const cuts = [h.gridEnd, ...h.late.map((r) => r.end)].sort((a, b) => a - b), stages = []; let prev = "";
    cuts.forEach((c) => { const names = h.late.filter((r) => key(r.end) > key(c)).map((r) => r.name), sig = names.join("|");
      if (names.length && sig !== prev && !stages.some((s) => s.k === key(c))) { stages.push({ k: key(c), text: `after ${day(c)} only ${words(names)}` }); prev = sig; } });
    return stages.length ? ` Forecast through ${day(h.through)}; ${stages.map((s) => s.text).join("; ")}.` : "";
  }
  async function runCommercial(myRun, where, days, here) {
    const PS = window.PointSources;
    $("runMsg").className = "msg"; $("runMsg").textContent = "Requesting the NWS forecast and our NOAA and ECMWF point files (commercial profile, no Open-Meteo)…";
    const [nw, RF, HF, ...files] = await Promise.all([O.Data.loadNWS(where),
      PS.nearRrfs(where) ? O.Data.getJSON(O.Data.RRFS_FEED, 2).catch(() => null) : null,
      O.Data.getJSON(O.Data.pointsUrl("hrrr"), 10).catch(() => null),
      ...PS.SOURCES.map((s) => O.Data.getJSON(O.Data.pointsUrl(s.file), 10).catch(() => null))]);
    if (myRun !== runGen) return;
    $("runBtn").disabled = false;
    nws = nw;
    /* the axis runs to the furthest fresh point file (at most the picker's days), not only to the NWS grid's ~7-day end
       (Brad's #261 preview); days past a file's own end stay empty, never padded */
    /* NWS down (heads-up #84): with the grid missing, the axis still runs over our own point files, in the zone NWS gave
       (its points lookup) or the saved location's own IANA zone; nwsAxis refuses anything else. Then the grid is not used,
       not named as used, and the forecast reads PARTIAL DATA with the reason (res.problems). */
    const R = PS.reach(files, where), until = R.length ? Math.max(...R.map((r) => r.end)) + 1 : null;
    const grid = O.Data.nwsAxis(nw, days), res = until != null ? O.Data.nwsAxis(nw, days, Date.now(), until, O.location.tz || null) : grid;
    const gridOk = !grid.empty && !res.partial, nwOk = !!(nw && nw.ok && gridOk);
    if (res.empty) {
      data = null; refreshHeadsUp(); O.setChip("NO DATA", "err"); $("runMsg").className = "msg err";
      $("runMsg").textContent = res.pointsOnly
        ? `The NWS forecast isn't available here (${(nw && nw.reason) || "no answer"}), and without it the local time zone couldn't be looked up, so our point files aren't shown. The commercial profile uses no other provider.`
        : `The NWS forecast isn't available here (${(nw && nw.reason) || "no answer"}). The commercial profile uses no other provider.`;
      announce($("runMsg").textContent); O.headline({ tier: "nodata", word: "NO DATA" }); render(); return;
    }
    C.blend.addSources(res, { empty: true }, nwOk ? N.onAxis(nw, res.ms) : null);
    const got = PS.assemble(res, { files, RF, where, params: SPEC.params });
    res.commercialSources = got;
    res.horizon = gridOk ? PS.horizon(R.filter((r) => got.used.some((u) => u.id === r.id)), grid.ms[grid.ms.length - 1], res.ms[res.ms.length - 1]) : null;
    SOURCES.forEach((m) => picker.setStatus(m.id, res.models[m.id] ? "ok" : "none"));
    picker.redraw();
    data = res;
    data.pointKey = `${Number(where.lat).toFixed(4)},${Number(where.lon).toFixed(4)}`;
    data.loc = here;
    data.visibilityPoint = window.AirportVisibility.identify(where);
    /* airport visibility from our own HRRR file (a diagnostic beside the blend, never in it) */
    const vis = PS.airports(data, { file: HF, where, params: SPEC.params });
    data.visibilitySites = vis.sites; data.visibilitySources = vis.point;
    got.missing.push(...vis.missing);
    /* Broadcast PoP (preview) from our own GEFS and ENS files: the site and its 80 km ring, 3-6 h windows ending in each day */
    const byFile = Object.fromEntries(PS.SOURCES.map((s, k) => [s.file, files[k]]));
    data.broadcast = window.BroadcastPoP.fromFiles(where, { gefs: byFile.gefs, ens: byFile.ens });
    data.broadcast.tz = data.tz;
    if (data.broadcast.missing.some((m) => m.why !== "no site within 3 km")) got.missing.push(...data.broadcast.missing);
    /* ECMWF's credit while any ECMWF value is on screen: a blended ECMWF file, or the ECMWF ENS behind Broadcast PoP, which
       accepts its file on its own age rule and can show ENS when the blend does not use it */
    O.creditEcmwf(got.used.some((u) => /^ecmwf_/.test(u.id)) || (data.broadcast.systems || []).some((s) => s.source === "ecmwf_ens"));
    data.viewedAt = Date.now();
    data.nwsAxis = nwOk ? N.onAxis(nws, data.ms) : null;
    O.dataStatus([...(res.problems || []), ...got.missing.map((m) => `${m.name}: ${m.why}`)], data.tz);
    $("runMsg").textContent = PS.summary(got, nwOk) + ` · times in ${O.tzShort(data.tz)}`;
    announce(`Forecast loaded on the commercial profile: ${got.used.length + (nwOk ? 1 : 0)} sources, ${got.missing.length} not used.`);
    fresh = true; meta = {};
    render();
  }

  /* ---------- source contributions by forecast day (point blend transparency) ---------- */
  let meta = null, covVar = O.store.get("ops_cov_var", "hi"), covMode = O.store.get("ops_cov_mode", "share");
  async function loadMeta() {
    const ids = Object.fromEntries(Object.entries(C.config.metaIds).filter(([id]) => data && data.models[id] && !(data.models[id].provenance && data.models[id].provenance.provider === "NOAA native GRIB2")));
    const forData = data; let got;
    try { got = await O.Data.loadModelMeta(ids); } catch (e) { got = {}; }
    if (data !== forData) return; // run metadata for an earlier point never lands on a newer one
    meta = got; if (data) { renderCoverage(); renderHourly(); }
  }
  const SEAMLESS = new Set(["gfs_seamless", "icon_seamless", "gem_seamless", "ukmo_seamless", "meteofrance_seamless", "jma_seamless"]);
  const utc = (iso) => (iso ? `${iso.slice(5, 10).replace("-", "/")} ${iso.slice(11, 13)}Z` : "—");
  function runCell(id) {
    const md = data.models[id];
    if (!md) return '<span class="msg">—</span>';
    if (md.payload && md.provenance && md.provenance.cycle)
      return `<b>${utc(md.provenance.cycle)}</b> <span class="cyc conf">from the file</span><div class="msg">${O.esc(md.payload.source.provider)} point file${md.provenance.attribution ? ` · ${O.esc(md.provenance.attribution)}` : ""}</div>`;
    if (md.provenance && md.provenance.provider === "NOAA native GRIB2")
      return `<b>${utc(md.provenance.cycle)}</b> <span class="cyc conf">confirmed</span><div class="msg">NOAA GRIB2 init; feed built ${utc(md.provenance.generatedAt)}</div>`;
    if (id === "nws") { const u = nws && nws.status && nws.status.updated && nws.status.updated.grid; return u ? `updated ${O.esc(local(u))} <span class="cyc conf">from NWS</span><div class="msg">issuance, not a model run</div>` : '<span class="msg">update time unavailable</span>'; }
    const m = meta && meta[id];
    if (!(id in C.config.metaIds)) return '<span class="msg">run time not reported by provider</span>';
    if (!meta) return '<span class="msg">checking…</span>';
    if (!m || m.error) return '<span class="msg">no run information</span>';
    return `${utc(m.lastRunInit)} <span class="cyc rep">provider-reported</span>${SEAMLESS.has(id) ? '<div class="msg">global run (seamless: combines runs)</div>' : ""}`;
  }
  /* option B (heads-up#76 8070348525): where a source repeats another one exactly, it is counted once */
  function sameAsNote(id) {
    const c = data && data.countedOnce && data.countedOnce[id]; if (!c) return "";
    return `<div class="msg" data-counted-once="${O.esc(id)}">same as ${O.esc(NAMES[c.of] || c.of)} through ${O.esc(local(c.lastMs))}: counted once</div>`;
  }
  function renderCoverage() {
    const el = $("covCard"); if (!el) return;
    if (!data) { el.innerHTML = ""; return; }
    const req = (preset==="custom"?C.blend.scopedWeights(weightProfiles).ws:C.blend.presetWeights(preset, SPEC, picker.weights()));
    const cov = C.blend.coverage(data, req, W(), OPTS());
    const V = C.blend.VARS.find((v) => v.key === covVar) || C.blend.VARS[1];
    const ids = SOURCES.map((m) => m.id).filter((id) => C.blend.w(req, R(), id, V.hv) > 0);
    const unit = V.key === "qpf" ? '"' : "°", dec = V.key === "qpf" ? 2 : 1;
    const sgn = (x) => (x > 0 ? "+" : x < 0 ? "−" : "±") + Math.abs(x).toFixed(dec) + unit;
    const REASON = { "same-as": "same as HRRR", unavailable: "unavailable", "beyond-horizon": "past horizon", partial: "partial", "no-data": "no data", excluded: "not used" };
    const cell = (day, id) => {
      const v = day.vars[V.key], c = v.contributors.find((x) => x.id === id), miss = v.missing.find((x) => x.id === id);
      const left = day.changes[V.key] && day.changes[V.key].left.includes(id), joined = day.changes[V.key] && day.changes[V.key].joined.includes(id);
      if (c && c.ranged) {
        const tip = `${NAMES[id] || id}: its windows (3- or 6-hourly) cross this day's edge, so its total is a range, ${c.range[0].toFixed(dec)}–${c.range[1].toFixed(dec)}${unit} (windows inside the day counted fully, the edge windows from none to all of them); it widens the blend's range and is not in the blend's own number`;
        return `<td class="num" title="${O.esc(tip)}"><span class="msg">range</span><div class="msg">${c.range[0].toFixed(dec)}–${c.range[1].toFixed(dec)}</div></td>`;
      }
      if (c) {
        const main = covMode === "effect" ? (c.effect == null ? '<span class="msg">n/a</span>' : sgn(c.effect)) : `${Math.round(c.share * 100)}%`;
        const tip = `${NAMES[id] || id}: ${(c.share * 100).toFixed(1)}% of the ${V.label.toLowerCase()} weight; its own value ${c.v.toFixed(dec)}${unit}` + (c.effect != null ? `; blend ${sgn(c.effect)} versus the same blend without it (${c.withoutValue.toFixed(dec)}${unit})` : c.onlySource ? "; only source, no comparison possible" : "");
        return `<td class="num${joined ? " cjoin" : ""}" title="${O.esc(tip)}">${main}${c.prorated ? "*" : ""}${c.members ? `<div class="msg">${c.members.usable}/${c.members.total} mem</div>` : ""}${joined ? '<div class="msg">joined</div>' : ""}</td>`;
      }
      if (miss) return `<td class="num cmiss${left ? " cleft" : ""}" title="${O.esc(`${NAMES[id] || id}: ${miss.detail}`)}"><span class="msg">${REASON[miss.reason] || miss.reason}${miss.reason === "partial" && miss.hours ? ` ${miss.hours}/${miss.of} h` : ""}</span>${left ? '<div class="cl">left</div>' : ""}</td>`;
      return '<td class="num"><span class="msg">—</span></td>';
    };
    const chg = (day) => { const c = day.changes[V.key]; if (!c) return '<span class="msg">first day</span>';
      if (!c.changed) return c.shifts.length ? '<span class="msg">same sources</span>' : '<span class="msg">no change</span>';
      return [c.left.length ? `left: ${c.left.map((id) => O.esc(NAMES[id] || id)).join(", ")}` : "", c.joined.length ? `joined: ${c.joined.map((id) => O.esc(NAMES[id] || id)).join(", ")}` : ""].filter(Boolean).join("; ") + (c.shifts.length ? '<div class="msg">other shares rescaled</div>' : ""); };
    const fmtH = (x) => (x ? O.esc(local(x)) : "—");
    el.innerHTML = `<div class="section-title" id="covTitle">Source contributions by day</div>
      <p class="section-sub">Which sources make up each day's blend at this point, using the same calculation as the daily table (${O.esc(C.blend.PRESETS[preset].label)}). This describes the point blend only, not coverage across an area.</p>
      <div class="row" style="justify-content:space-between;align-items:center;gap:10px;margin-bottom:8px">
        <div class="tabs" role="group" aria-label="Variable" style="margin:0">${C.blend.VARS.map((v) => `<button type="button" class="tab" data-cv="${v.key}" aria-pressed="${v.key === covVar}" aria-selected="${v.key === covVar}">${v.label}s</button>`).join("").replace("Precips", "Precipitation")}</div>
        <div class="tabs" role="group" aria-label="Cell value" style="margin:0"><button type="button" class="tab" data-cm="share" aria-pressed="${covMode === "share"}" aria-selected="${covMode === "share"}">Share of weight</button><button type="button" class="tab" data-cm="effect" aria-pressed="${covMode === "effect"}" aria-selected="${covMode === "effect"}">Effect on blend</button></div>
      </div>
      <p class="table-scroll-note">Use Previous and Next columns for later forecast days.</p><div class="tablewrap" tabindex="0" role="region" aria-label="Forecast detail table; use Previous and Next columns for additional fields"><table class="covtab"><caption class="sr-only">${V.label} contributions by source and day</caption>
        <thead><tr><th scope="col" style="text-align:left">Source</th>${cov.days.map((d) => `<th scope="col">${O.esc(O.fmtDay(d.k))}</th>`).join("")}</tr></thead>
        <tbody>${ids.map((id) => `<tr><th scope="row" style="text-align:left;font-weight:600">${O.esc(NAMES[id] || id)}</th>${cov.days.map((d) => cell(d, id)).join("")}</tr>`).join("")}
          <tr class="covsum"><th scope="row" style="text-align:left">Blend ${V.label.toLowerCase()}</th>${cov.days.map((d) => `<td class="num"><b>${d.vars[V.key].value == null ? "—" : d.vars[V.key].value.toFixed(dec) + unit}</b><div class="msg">${d.vars[V.key].contributors.length} sources</div></td>`).join("")}</tr>
          <tr><th scope="row" style="text-align:left">Change from previous day</th>${cov.days.map((d) => `<td class="covchg">${chg(d)}</td>`).join("")}</tr></tbody></table></div>
      <p class="msg" style="margin-top:6px"><b>Share of weight</b>: each source's part of this variable's total weight among sources with a complete day (preset rules applied). <b>Effect on blend</b>: the displayed blend minus the same blend recomputed without that source for that day, all else fixed. A source that left the blend has no value that day, so no effect is calculated or claimed for it; the shares of the remaining sources are rescaled. <b>Partial</b>: some hours or members missing, so the day is not used (no partial highs, lows or totals). Ensembles show usable/total members. * NWS total prorated across interval edges.</p>
      <details class="fold" style="margin-top:8px"><summary>Retrieval, model runs and forecast horizons</summary>
        <div class="tablewrap" tabindex="0" role="region" aria-label="Forecast detail table; use Previous and Next columns for additional fields"><table class="provtab"><thead><tr><th style="text-align:left">Source</th><th>Retrieved</th><th style="text-align:left">Run</th><th>Temperature to</th><th>Precipitation to</th><th>Members</th></tr></thead><tbody>
        ${ids.map((id) => { const md = data.models[id], h = cov.horizons[id] || {};
          return `<tr><td style="text-align:left">${O.esc(NAMES[id] || id)}</td><td class="num">${md && md.retrievedAt ? `${O.esc(local(Date.parse(md.retrievedAt)))}${md.fromCache ? '<div class="msg">from this browser\'s cache</div>' : ""}` : '<span class="msg">—</span>'}</td><td style="text-align:left">${md ? runCell(id) + sameAsNote(id) : '<span class="msg">unavailable this run</span>'}</td><td class="num">${fmtH(h.temperature)}</td><td class="num">${id === "nws" ? '<span class="msg">intervals</span>' : fmtH(h.precipitation)}</td><td class="num">${md && md.kind === "ens" ? md.members.length : "—"}</td></tr>`; }).join("")}
        </tbody></table></div>
        <p class="msg"><span class="cyc conf">confirmed</span> = stated by the data itself (NOAA GRIB2 initialization; NWS update time). <span class="personal-only"><span class="cyc rep">provider-reported</span> = the latest run Open-Meteo's metadata reports when checked; Open-Meteo responses do not say which run produced them, so the forecast may come from that run or an earlier one. </span>Horizon = last hour with a value.</p>
      </details>`;
    el.querySelectorAll("[data-cv]").forEach((b) => b.addEventListener("click", () => { covVar = b.dataset.cv; O.store.set("ops_cov_var", covVar); renderCoverage(); }));
    el.querySelectorAll("[data-cm]").forEach((b) => b.addEventListener("click", () => { covMode = b.dataset.cm; O.store.set("ops_cov_mode", covMode); renderCoverage(); }));
  }

  /* Current weights: the chosen preset applied to sources that returned data; rules = per-variable factors. */
  const recipeWs = () => (preset==="custom"?C.blend.scopedWeights(weightProfiles).ws:C.blend.presetWeights(preset, SPEC, picker.weights()));
  const W = () => {
    const base = recipeWs(), w = {};
    Object.keys(base).forEach((id) => { if (data && data.models[id] && base[id] > 0) w[id] = base[id]; });
    return w;
  };
  const R = () => preset==="custom"?C.blend.scopedWeights(weightProfiles).rules:C.blend.presetRules(preset);
  /* recipe: the weights before unloaded sources drop out, so a missing ensemble can be named (daily "models only") */
  const OPTS = () => ({ rules: R(), recipe: recipeWs() });
  const wv = (id, v) => C.blend.w(W(), R(), id, v);
  const active = (v) => (data ? SOURCES.filter((m) => wv(m.id, v) > 0 && data.models[m.id] && O.hasData(data.models[m.id].h[v])) : []);
  const series = (v, ms) => ms.map((m) => ({ w: (i) => C.blend.hourWeight(data, W(), R(), m.id, v, i), data: data.models[m.id].h[v] }));
  const colorOf = (m) => O.modelColor(SOURCES.indexOf(m));

  const f = (x, d = 0, u = "") => (x == null ? "—" : x.toFixed(d).replace(/^-0(?=\.0+$|$)/, "0") + u);
  /* a day total the guidance can't make because it ends before the day's last hour: said, never a blank or a dash */
  const clock = (t) => { const h = +t.slice(11, 13); return h === 0 ? "midnight" : h === 12 ? "noon" : `${h % 12} ${h < 12 ? "AM" : "PM"}`; };
  const endsAt = (r) => clock(r.accGap.ends);
  /* a day that starts after midnight (today, from the current hour) says where it starts; one the guidance stops inside, where it ends */
  const gapCell = (r) => !r.accGap.ends
    ? `<td class="num"><span class="msg acc-gap" style="display:inline-block;line-height:1.2;font-size:12px" title="Day totals add the hours ending 1 AM through midnight; this day's forecast starts at ${clock(r.accGap.starts)}, so the earlier hours are not in it.">n/a<br><small>from ${clock(r.accGap.starts).replace(" ", "\u00a0")}</small></span></td>`
    : `<td class="num"><span class="msg acc-gap" style="display:inline-block;line-height:1.2;font-size:12px" title="Day totals add the hours ending 1 AM through midnight; this forecast ends at ${endsAt(r)}, so the last hour of the day is not in it.">n/a<br><small>ends ${endsAt(r).replace(" ", "\u00a0")}</small></span></td>`;
  const gapTxt = (r) => (!r.accGap.ends ? `unavailable (forecast from ${clock(r.accGap.starts)})` : `unavailable (forecast ends ${endsAt(r)})`);
  /* no single number: a forecast window crosses midnight (ensemble chance), or the hourly gusts end inside the day */
  /* P12.2: an ensemble chance over the span of windows ending this day (their edges miss local midnight): the span's real local
     times by the number, its dates in the title; n of N members when some had a window missing */
  const spanFmt = (sp, tz) => { const z = tz || "UTC", f = (m, o) => new Intl.DateTimeFormat("en-US", { timeZone: z, ...o }).format(new Date(m)),
      wh = (m) => `${f(m, { weekday: "short" })} ${f(m, { hour: "numeric" })}`, // apart: an older ICU writes one call as "Thu, 5 PM" (ws4)
      zn = new Intl.DateTimeFormat("en-US", { timeZone: z, timeZoneName: "short" }).formatToParts(new Date(sp.e)).find((x) => x.type === "timeZoneName").value;
    return { short: `${f(sp.s, { hour: "numeric" })}–${f(sp.e, { hour: "numeric" })} ${zn}`, long: `the windows ending this day (${wh(sp.s)} to ${wh(sp.e)} ${zn})` }; };
  const nOf = (c) => (c.total && c.members < c.total ? `${c.members} of ${c.total}` : `${c.members}`);
  /* the systems actually counted (ws8): a day where one is dropped (ended, or a short-range one past its end) isn't read as the same blend */
  const sysOf = (c) => { const n = (c.systems || []).map((id) => NAMES[id] || id); return n.length ? ` (${n.length > 1 ? n.join(" + ") : `${n[0]} only`})` : ""; };
  /* the span is in the title and the row's details (touch), never a second line in the cell: Brad's dense table (3161d691), as
     Broadcast PoP; data-chance-span carries it for checks */
  const chanceCell = (c, tz) => { const sp = c.span ? spanFmt(c.span, tz) : null;
    return `<span${sp ? ` data-chance-span="${O.esc(sp.short)}"` : ""} title="${O.esc(`Share of ${nOf(c)} ensemble members${sysOf(c)} with 0.01 in. or more ${sp ? `in ${sp.long}` : "this calendar day"}, weighted by system`)}">${O.pct5(c.v)}</span>`; };
  const chanceTxt = (c, tz) => { const sp = c.span ? spanFmt(c.span, tz) : null; return `${O.pct5(c.v)} (${nOf(c)} members${sysOf(c)}${sp ? `; ${sp.long}` : ""})`; };
  const fewWhy = (f, tz) => `Only ${f.members} of ${f.total} members have every window ${f.span ? `in ${spanFmt(f.span, tz).long}` : "this day"}: under half, so no chance is shown`;
  const openCell = `<span class="msg" data-chance-open title="A forecast window crosses midnight, so some members can't be counted for this day">—</span>`;
  /* P12: a day the hourly chances stop inside: the highest before the end, marked "to <hour>" (a lower bound for the day) */
  const popEnd = (r, tz) => { const z = tz || "UTC", h = (o) => new Intl.DateTimeFormat("en-US", { timeZone: z, ...o }).format(new Date(r.popPart.end));
    return { short: `to ${h({ hour: "numeric" })}`, long: `${O.Data.commercial ? "NBM hourly chances" : "Hourly chances"} end ${h({ weekday: "short" })} ${h({ hour: "numeric" })} ${O.tzShort(z)}; the highest over the hours before that` }; };
  const popCell = (r, tz) => { if (r.pop != null || !r.popPart) return O.pct5(r.pop); const e = popEnd(r, tz);
    return `<span data-pop-partial title="${O.esc(e.long)}">${O.pct5(r.popPart.v)} <small class="msg">${O.esc(e.short)}</small></span>`; };
  const popTxt = (r, tz) => { if (r.pop != null || !r.popPart) return O.pct5(r.pop); const e = popEnd(r, tz); return `${O.pct5(r.popPart.v)} (${e.short}: ${e.long})`; };
  const gustEndsCell = `<span class="msg" data-gust-ends title="Hourly data ends here: past it the models give gusts only every 3 or 6 hours, too coarse for a peak">—</span>`;
  const meter = (lvl) => `<span class="meter" aria-hidden="true">${[1, 2, 3].map((k) => `<i class="${k <= lvl ? "on" : ""}"></i>`).join("")}</span>`;
  const tz = () => data.tz;
  const local = (ms) => O.fmtLocal(C.time.toLocal(ms, tz()));
  const nwsTag = '<span class="src-nws">NWS</span>';

  function render() {
    renderRecipe();
    if (!data) {
      $("guidanceSupport").innerHTML = "";
      renderHourly();
      $("daily").innerHTML = '<tbody><tr><td class="msg">No forecast loaded yet.</td></tr></tbody>';
      if (chart) { chart.destroy(); chart = null; }
      $("legend").innerHTML = "";
      focus.clear($("dataChip").textContent !== "NO DATA");
      return;
    }
    renderDaily();
    renderNow();
    renderNWS();
    renderScenarios();
    renderEvent();
    renderDrivers();
    renderCoverage();
    document.querySelectorAll(".technical .tablewrap").forEach((wrap) => {
      wrap.tabIndex = 0; wrap.setAttribute("role", "region");
      wrap.setAttribute("aria-label", "Detailed forecast table. Use Previous and Next columns for additional fields.");
    });
    renderChart();
    renderHourly();
    focus.update(data, { record: fresh, names: NAMES, rows: data.rows, ctx: { weights: W(), rules: R() } });
    if (fresh) { logRecords(); fresh = false; }
  }

  function renderRecipe() {
    const p = C.blend.PRESETS[preset], w = data ? W() : null, rules = R();
    const mig = O.store.get("ops_blend_migrated", null), v3 = O.store.get("ops_blend_v3", null);
    const tw = (id) => { const t = C.blend.w(w, rules, id, "temperature_2m"); return t !== w[id] ? ` (temps ×${t})` : ""; };
    $("jmaGone").hidden = !(jmaSaved && w && !Object.keys(w).length);
    $("recipeNote").innerHTML = `${O.esc(p.note)}${w ? ` In use: ${Object.keys(w).map((id) => `${O.esc(NAMES[id])} ×${w[id]}${tw(id)}`).join(", ") || "none"}.` : ""}` +
      ` <span class="msg" data-source-policy="${O.esc(C.blend.SOURCE_POLICY.id)}">${O.esc(C.blend.SOURCE_POLICY.label)}: ${O.esc(C.blend.SOURCE_POLICY.note)}${preset === "preferred" ? ` Recipe ${O.esc(C.blend.PREFERRED.appliedId)}.` : ""}</span>` +
      (preset !== "custom" ? ' <span class="msg">The Custom weights list below edits your own preset.</span>' : "") +
      (mig ? ` <span class="msg">Your weights saved before presets existed were kept as Custom weights.</span>` : "") +
      (v3 ? ` <span class="msg">Ensembles and NWS are now blend sources; this page switched once to "Your preferred weighting".</span>` : "") +
      (w ? (() => { const sh = (v) => { const x = C.blend.shares(w, rules, v), top = x.slice(0, 2); return `${top.map((p) => `${O.esc(NAMES[p.id])} ${Math.round(p.share * 100)}%`).join(", ")}, everything else ${Math.round(100 * (1 - top.reduce((t, p) => t + p.share, 0)))}%`; };
        return ` <b>Base/maximum shares with every loaded source present</b>: temperatures ${sh("temperature_2m")}; precip ${sh("precipitation")}. Custom range weights and the hi-res preset change shares by valid hour; shares also rescale when sources drop out; see "What's driving the blend" for each day.`; })() : "") +
      ` <span class="msg">Each ensemble's weight is shared by its members. NWS precip uses its interval totals; NWS hourly chance is not mixed with model chances (different threshold and period).</span>`;
  }

  /* Event windows: the same aggregation as the daily table, over each phase's exact hours, plus NWS. */
  function renderEvent() {
    const ctx = O.eventContext(data); data.ctx = ctx;
    const ws = W(), row = (w) => (w._r = w._r || C.blend.windowRow(data, ws, w.L.idx, w.L.acc, OPTS()));
    const A = data.nwsAxis;
    const nwsCols = A ? [
      { label: "NWS temp", cell: (w) => { const v = w.L.idx.map((i) => A.temperature_2m[i]); return v.some((x) => x == null) ? "—" : `<span class="lo">${Math.min(...v).toFixed(0)}°</span>–<span class="hi">${Math.max(...v).toFixed(0)}°</span>`; } },
      { label: "NWS hourly PoP", cell: (w) => { const v = w.L.idx.map((i) => A.precipitation_probability[i]); return v.some((x) => x == null) ? "—" : `<span title="Range of NWS hourly probabilities in this phase. Not a probability for the whole phase.">${O.pct5(Math.min(...v))}–${O.pct5(Math.max(...v))} <span class="msg">hourly</span></span>`; } },
      { label: "NWS precip", cell: (w) => qpfText(N.totalOver(A.qpf, w.startMs, w.endMs)) },
      { label: "NWS wording", cell: (w) => O.esc(wording(w.startMs, w.endMs)) },
    ] : [];
    O.eventTable($("eventCard"), ctx, [
      { label: "Temp", cell: (w) => { const r = row(w); return r.lo == null ? "—" : `<span class="lo">${r.lo.toFixed(0)}°</span>–<span class="hi">${r.hi.toFixed(0)}°</span>`; } },
      { label: "Feels like (min)", cell: (w) => f(row(w).feel, 0, "°") },
      { label: "Precip", cell: (w) => { const r = row(w); return `${r.qpf == null && r.qpfWin ? `<span data-qpf-range title="${O.esc(qpfRangeTip)}">${qpfRangeText(r.qpfWin)}</span>` : f(r.qpf, 2, '"')}${r.qpf != null && r.qpfWin && qpfRangeWide(r.qpfWin) ? ` <span class="msg" data-qpf-range title="${O.esc(qpfRangeTip)}">counting the 3/6-h window models: ${qpfRangeText(r.qpfWin)}</span>` : ""}${r.qpfBounds ? ` <span class="msg" title="NWS intervals cross this phase's edges. Its share was prorated assuming a uniform rate; with NWS at its lower or upper bound the blend is this range.">(${r.qpfBounds[0].toFixed(2)}–${r.qpfBounds[1].toFixed(2)})</span>` : ""}`; } },
      { label: O.Data.commercial ? "Max hourly NBM PoP" : "Max hourly chance", cell: (w) => O.pct5(row(w).pop) },
      { label: "Snow", cell: (w) => { const v = row(w).sn; return v != null && v >= 0.05 ? f(v, 1, '"') : "—"; } },
      { label: "Peak gust", cell: (w) => row(w).gust == null && row(w).gustEnds ? gustEndsCell : f(row(w).gust, 0, " mph") },
      { label: "Temp agreement", cell: (w) => { const a = row(w).ag; return `${meter(a.level)}${a.word}`; } },
      { label: "Chance ≥0.01\" (ens.)", cell: (w) => { const c = row(w).chance; return c ? `<span title="Share of ${c.members} ECMWF ENS / GEFS members with at least 0.01 in. over this phase, weighted by system">${O.pct5(c.v)}</span>` : "—"; } },
      { label: "Sources", cell: (w) => `<span title="${O.esc(row(w).contrib.map((id) => NAMES[id]).join(", "))}">${row(w).contrib.length}</span>` },
      ...nwsCols,
    ], { note: `Blend: ${O.esc(C.blend.PRESETS[preset].label)}. A source counts for a phase only if it has every hour of it (an ensemble member likewise). NWS is inside the blend at its weight; the NWS columns are NWS values alone for the same hours; NWS precip is from its interval totals (a range when an interval straddles the phase edge).` });
  }
  /* NWS interval total text: exact, a range when intervals straddle the window, or unavailable */
  const qpfText = (t, dec = 2) => (!t || !t.covers ? '<span class="msg">not covered</span>' : t.exact ? `${t.lower.toFixed(dec)}"` : `<span title="NWS reports precip in multi-hour intervals that cross this window's edge. The window total lies between these.">${t.lower.toFixed(dec)}–${t.upper.toFixed(dec)}"</span>`);
  /* distinct NWS hourly wording during [s, e) */
  const wording = (s, e) => { if (!nws || !nws.hourly || !nws.hourly.length) return "—"; const w = [...new Set(nws.hourly.filter((h) => h.s < e && h.e > s).map((h) => h.short).filter(Boolean))]; return w.length ? w.slice(0, 3).join(" → ") : "—"; };

  /* Pair the preceding night's low with this date's daytime high. */
  const nwsDayNight = k => window.ForecastClock.nwsMorning(C, tz(), nws?.periods || [], k);
  const temperatureCues = (r, values) => window.ForecastClock.temperaturePattern(C, data.tz, data.ms, values, r.k);
  const cueHtml = (cues, source) => cues.map(c => `<span class="temp-timing" title="${O.esc(source + ': ' + c.text)}">${O.esc(c.label)}</span>`).join('');

  O.onLocation(() => { const h = $("recordPotential"); if (h) { h.hidden = true; h.innerHTML = ""; } }); // a new market clears the card at once
  const recordWatch = window.RecordWatch.mount({ O, C, rerender: () => { if (data) renderDaily(); } });
  const impactFlags = window.ImpactFlags.mount({ O, C });
  const ohWinter = (k) => (window.OfficialHazardsUI && window.OfficialHazardsUI.winterFlags ? window.OfficialHazardsUI.winterFlags(k) : []);
  const winterSig = (rows) => JSON.stringify((rows || []).map((r) => ohWinter(r.k).map((f) => f.label + "|" + f.period)));
  let ohRows = null, ohSig = "";
  /* NWS point-forecast snow (heads-up#76 7996239685): the hours whose official hourly wording names snow, grouped into windows.
     Display only: no threshold of ours; NWS's own words, hours and hourly chance. Labelled as the NWS point forecast, never
     model guidance, and kept apart from district discussions. */
  const SNOW_WORD = /snow|flurr/i;
  const snowWords = (short) => { const s = String(short).toLowerCase();
    const type = /rain and snow|snow and rain|wintry mix|sleet/.test(s) ? "Wintry mix" : /snow showers/.test(s) ? "Snow showers" : /flurr/.test(s) ? "Flurries" : /heavy snow/.test(s) ? "Heavy snow" : /light snow/.test(s) ? "Light snow" : "Snow";
    const cov = /likely/.test(s) ? "likely" : /chance/.test(s) ? "possible" : ""; return cov ? type + " " + cov : type; };
  function nwsSnowFlags(k) {
    if (!data || !nws || !nws.ok || !nws.hourly || !nws.hourly.length) return [];
    const tz = data.tz, d0 = C.time.toUtc(k + "T00:00", tz), d1 = C.time.toUtc(new Date(Date.parse(k + "T12:00:00Z") + 86400000).toISOString().slice(0, 10) + "T00:00", tz);
    const groups = [];
    for (const h of nws.hourly) { if (h.s < d0 || h.s >= d1 || !SNOW_WORD.test(h.short)) continue; const g = groups.at(-1); if (g && g.at(-1).e === h.s) g.push(h); else groups.push([h]); }
    const t = (ms) => new Date(ms).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).replace(":00", "");
    const upd = nws.status && nws.status.updated && nws.status.updated.hourly;
    return groups.map((g) => {
      const top = g.reduce((a, b) => ((b.pop || 0) > (a.pop || 0) ? b : a)), words = snowWords(top.short), part = t(g[0].s) + "–" + t(g.at(-1).e); // NWS's own hours, never a daypart guess (ws3)
      const said = [...new Set(g.map((h) => h.short))], pop = Math.max(...g.map((h) => h.pop || 0)), period = t(g[0].s) + "–" + t(g.at(-1).e) + " " + C.time.abbr(g[0].s, tz);
      // the closed day line names the hazard only (a desktop cap must never cut its words); hours go in the title, details and Next 48
      return { kind: "snow", origin: "nws-point", agency: "NWS", label: words, chipLabel: words, part, start: g[0].s, end: g.at(-1).e, pop, sources: [],
        criteria: `NWS hourly point forecast for this location: ${said.join("; ")}, ${period}${pop ? `, hourly chance up to ${pop}%` : ""}${upd ? `. Updated ${new Date(upd).toLocaleString("en-US", { timeZone: tz, weekday: "short" })} ${new Date(upd).toLocaleString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" })}` : ""}. Official point forecast, not model guidance; the forecast office's discussion is separate context.` };
    });
  }
  // official hazards load on their own clock: redraw the daily table only when its winter flags change
  window.addEventListener("ops:official-hazards", () => { if (ohRows && winterSig(ohRows) !== ohSig) renderDaily(); });
  const headsUp=window.Next48HeadsUp.mount({O,C,host:$("next48HeadsUp"),details:item=>impactFlags.content(item.day,[item.flag],NAMES,data?.tz||O.alertState.tz,false)});
  O.onAlerts(state=>{if(state.status!=="loading"){if(data)renderDaily();else refreshHeadsUp();}});

  function refreshHeadsUp(now=Date.now()){
    if(!data?.headsUpInput){
      const state=O.alertState,zone=state.tz||'UTC',start=C.time.toLocal(now,zone).slice(0,10),rows=Array.from({length:3},(_,i)=>({k:new Date(Date.parse(start+'T12:00Z')+i*86400000).toISOString().slice(0,10)}));
      const key=`${Number(O.location.lat).toFixed(4)},${Number(O.location.lon).toFixed(4)}`,alerts=state.locationKey===key?state.items:[];
      const impacts=new Map(rows.map(r=>[r.k,window.ImpactFlags.officialCold(alerts,r.k,C,zone,now)]));
      headsUp.render({data:{tz:zone},rows,impacts,now,alertStatus:state.status,modelStatus:'unavailable'});return;
    }
    if(data.pointKey!==`${Number(O.location.lat).toFixed(4)},${Number(O.location.lon).toFixed(4)}`){$("next48HeadsUp").hidden=true;return;}
    const {rows,impacts,temps}=data.headsUpInput;
    const horizon=now+48*3600000,gusts={};
    for(const r of rows){const idx=data.ms.map((ms,i)=>({ms,i})).filter(p=>p.ms>=now&&p.ms<horizon&&C.time.toLocal(p.ms,data.tz).slice(0,10)===r.k).map(p=>p.i);if(idx.length){const clipped=C.blend.windowRow(data,W(),idx,idx,OPTS());gusts[r.k]={value:clipped.gust,times:idx.map(i=>data.ms[i])};}}
    const records=recordWatch.summary(rows,O.location,data.tz,now,horizon,data.ms,temps);
    headsUp.render({data,rows,impacts,records,gusts,now:now,alertStatus:O.alertState.locationKey===data.pointKey?O.alertState.status:'loading',recordStatus:recordWatch.status(rows,O.location,data.tz,now,horizon)});
  }

  /* Forecast record potential: the same records as the daily-table badges, as a card near the top; hidden when no full
     forecast day is near a record. Snowfall uses NWS's gridded snowfall forecast only (see record-watch.js). */
  function renderPotential(rows) {
    const host = $("recordPotential"); if (!host) return;
    if (data.pointKey !== `${Number(O.location.lat).toFixed(4)},${Number(O.location.lon).toFixed(4)}`) { host.hidden = true; host.innerHTML = ""; return; } // another point's forecast never meets this point's records
    const A = data.nwsAxis, dayMs = (k) => [C.time.toUtc(k + "T00:00", data.tz), C.time.toUtc(new Date(Date.parse(k + "T12:00:00Z") + 86400000).toISOString().slice(0, 10) + "T00:00", data.tz)];
    const snowFor = A && A.snow && A.snow.length ? (k) => { const [s, e] = dayMs(k); return N.totalOver(A.snow, s, e); } : null;
    const c = recordWatch.candidates(rows, O.location, data.tz, Date.now(), snowFor);
    const html = c.station ? window.RecordWatch.card(c.items, { esc: O.esc, station: c.station, approxDays: c.approx }) : "";
    host.innerHTML = html; host.hidden = !html; host.dataset.items = String(c.items.length);
  }
  function renderDaily() {
    if (!data) return;
    const expandedDays=new Set([...$("daily").querySelectorAll('tr.detrow:not([hidden])')].map(r=>r.dataset.for));
    const expandedImpacts=new Set([...$("daily").querySelectorAll('tr.impact-detail:not([hidden])')].map(r=>r.id));
    const rows = C.blend.dailyRows(data, W(), { ...OPTS(), daySpan: true }); // daySpan: the ens. chance over the windows ending each day (P12.2), labelled below
    data.rows = rows;
    const clock = window.ForecastClock.focus(C, data.tz, Date.now());
    displayClockKey = `${clock.day}|${clock.dayLead}|${clock.forward}|${clock.evening}`;
    const visibleRows = rows.filter(r => !clock.evening || showElapsedToday || r.k !== clock.day);
    const elapsedButton = $("elapsedToday");
    elapsedButton.hidden = !clock.evening || !rows.some(r=>r.k===clock.day);
    elapsedButton.textContent = showElapsedToday ? "Hide earlier today" : "Show earlier today";
    elapsedButton.setAttribute("aria-pressed", String(showElapsedToday));
    elapsedButton.onclick = () => { showElapsedToday = !showElapsedToday; renderDaily(); };
    const temps = O.blendSeries(series("temperature_2m", active("temperature_2m")), data.times.length).mean;
    const patterns = new Map(rows.map(r=>[r.k, temperatureCues(r, temps)]));
    recordWatch.prepare(rows, O.location, data.tz);
    renderPotential(rows);
    const impactNow = Date.now(), futureStart = Math.floor(impactNow / 3600000) * 3600000, impactToday = C.time.toLocal(impactNow, data.tz).slice(0, 10);
    const impacts = new Map(rows.map(r => {
      const idx = data.ms.map((ms, i) => ({ ms, i })).filter(p => p.ms >= futureStart && C.time.toLocal(p.ms, data.tz).slice(0, 10) === r.k).map(p => p.i);
      // Reuse the displayed forecast's aggregation and weights for the remaining-day wind cue.
      const remaining = r.k === impactToday && idx.length ? C.blend.windowRow(data, W(), idx, idx, OPTS()) : null;
      return [r.k, window.ImpactFlags.assess(data, r.k, C, impactNow, r.k === impactToday ? remaining?.gust : r.gust, O.alertState.locationKey===data.pointKey?O.alertState.items:[], { point: nws && nws.office ? { office: nws.office, zone: nws.zone, county: nws.county } : null })];
    }));
    const snowByDay = new Map(rows.map(r => [r.k, nwsSnowFlags(r.k)]));
    data.headsUpInput={rows,impacts:new Map(rows.map(r => [r.k, [...(impacts.get(r.k) || []), ...snowByDay.get(r.k)]])),temps};refreshHeadsUp(impactNow);
    /* WPC winter outlook chances join the day flags in this table only (heads-up#76 7995874514); the next-48 summary is unchanged */
    const dayFlags = new Map(rows.map(r => [r.k, [...(impacts.get(r.k) || []), ...snowByDay.get(r.k), ...ohWinter(r.k)]]));
    ohRows = rows; ohSig = winterSig(rows);
    const hasN = nws && nws.periods && nws.periods.length;
    /* Columns. tier: 1 always shown; 2 moves into the day's details when the table is narrow (< 880 px);
       3 also moves there on phone widths (< 600 px). Breakpoints follow the table's own width. */
    /* a day whose model totals come from 3- or 6-hourly windows crossing midnight: the range, never a prorated number (#84) */
    const COLS = [
      { l: ["Day"], def: "Calendar day (midnight to midnight local time). Click a row to zoom the chart and see that day's source breakdown. Small impact flags open supporting guidance below the day.", tier: 1, cell: (r) => `<td class="display day"><button type="button" class="detbtn" aria-expanded="false" aria-label="Show details for ${O.fmtDay(r.k)}">▸</button>${O.fmtDay(r.k).replace(/ (\d+)$/, "\u00a0$1")}${cueHtml(patterns.get(r.k), "Hourly blend")}${impactFlags.badges(r.k, dayFlags.get(r.k))}</td>` },
      { l: ["Low"], def: "Blended daily low for the calendar day (midnight to midnight), usually the morning low. Small numbers: weighted guidance spread (10th–90th percentile across all sources; not a calibrated probability).", tier: 1, cell: (r) => r.k === clock.day && (clock.dayLead || clock.forward) ? `<td class="num" title="Morning low elapsed; focus is on upcoming hours">—</td>` : `<td class="num"><span class="lo">${f(r.lo, 0, "°")}</span>${rng(r.loR, 0, r.ensR.lo, moWhy(r, r.modelsOnly && r.modelsOnly.lo))}${recordWatch.badge(r, "lo", O.location, data.tz)}</td>`, txt: (r) => f(r.lo, 0, "°") },
      { l: ["High"], def: "Blended daily high for the calendar day. Small numbers: weighted guidance spread (10th–90th percentile across all sources; not a calibrated probability). Hover a range for the ensembles-only range.", tier: 1, cell: (r) => `<td class="num"><span class="hi">${f(r.hi, 0, "°")}</span>${rng(r.hiR, 0, r.ensR.hi, moWhy(r, r.modelsOnly && r.modelsOnly.hi))}${recordWatch.badge(r, "hi", O.location, data.tz)}</td>`, txt: (r) => f(r.hi, 0, "°") },
      { l: ["Precip"], def: "Blended liquid-equivalent precipitation for the calendar day, with its guidance spread. † marks the range counting models whose 3- or 6-hourly windows cross midnight; the day's details (▸) say so.", tier: 1,
        cell: (r) => r.qpf == null && r.accGap ? gapCell(r) : r.qpf == null && r.qpfWin ? `<td class="num" data-qpf-range title="${O.esc(qpfRangeTip)}">${qpfRangeText(r.qpfWin)}</td>`
          : `<td class="num">${f(r.qpf, 2, '"')}${rng(r.qpfR, 2, r.ensR.qpf, moWhy(r, r.modelsOnly && r.modelsOnly.qpf))}${r.qpfWin && qpfRangeWide(r.qpfWin) ? ` <span class="msg rng" data-qpf-range title="${O.esc(qpfRangeTip)}">${qpfRangeText(r.qpfWin)}†</span>` : ""}</td>`,
        txt: (r) => r.qpf == null && r.accGap ? gapTxt(r) : r.qpf == null && r.qpfWin ? qpfRangeText(r.qpfWin) : f(r.qpf, 2, '"'),
        /* dense table (Brad, #84 8256215539): the † range's meaning is said here, in the day's details, never in the cell */
        more: (r) => (r.qpf != null && r.qpfWin && qpfRangeWide(r.qpfWin) ? `${f(r.qpf, 2, '"')}; † counting the 3/6-h window models: ${qpfRangeText(r.qpfWin)}` : null) },
      { l: ["Snow"], def: O.Data.commercial ? "Blended snowfall (each model's own published snowfall, never converted from rain amounts; not ground accumulation). Shown from 0.05\"." : "Blended snowfall (model snow at Open-Meteo's 7:1 ratio; not ground accumulation). Shown from 0.05\".", tier: 3, cell: (r) => r.sn == null && r.accGap ? gapCell(r) : `<td class="num">${r.sn != null && r.sn >= 0.05 ? f(r.sn, 1, '"') : "—"}</td>`, txt: (r) => r.sn == null && r.accGap ? gapTxt(r) : (r.sn != null && r.sn >= 0.05 ? f(r.sn, 1, '"') : "—") },
      { l: ["Ens. chance", "≥0.01″"], def: "Ensemble threshold chance: the weighted share of ECMWF ENS and GEFS members with at least 0.01 in. over this calendar day. Not the same as the maximum hourly PoP.", tier: 1,
        cell: (r) => !r.chance && r.accGap ? gapCell(r) : `<td class="num">${r.chance ? chanceCell(r.chance, data.tz) : r.chanceFew ? `<span class="msg" data-chance-few title="${O.esc(fewWhy(r.chanceFew, data.tz))}">—</span>` : r.chanceOpen ? openCell : "—"}</td>`, txt: (r) => !r.chance && r.accGap ? gapTxt(r) : (r.chance ? chanceTxt(r.chance, data.tz) : r.chanceFew ? `— (${fewWhy(r.chanceFew, data.tz)})` : r.chanceOpen ? "— (a forecast window crosses midnight)" : "—"),
        /* the span in the row's details (a title isn't reachable by touch), capped in width so its one-line length never widens the
           dense table (rows stay at 40 px) */
        more: (r) => (r.chance && r.chance.span ? `<span style="display:inline-block;max-width:44ch;white-space:normal">${O.esc(chanceTxt(r.chance, data.tz))}</span>` : null) },
      { l: ["Max hourly", O.Data.commercial ? "NBM PoP" : "PoP"], def: O.Data.commercial ? "Highest hourly NBM PoP during the day: NBM's own chance of at least 0.01 in. in each hour. NBM gives hourly chances for the first 48 hours only: the day they stop in shows the highest before the end, marked “to” that hour (a lower bound for the day), and later days show —. An hourly figure, not a chance for the whole day, and not comparable to the ensemble threshold chance." : "Highest hourly precipitation probability from the deterministic models during the day (blended). An hourly figure, not a chance for the whole day, and not comparable to the ensemble threshold chance.", tier: 3, cell: (r) => `<td class="num">${popCell(r, data.tz)}</td>`, txt: (r) => popTxt(r, data.tz) },
      { l: ["Broadcast", "PoP"], def: "Experimental regional planning guidance: ensemble chance of ≥0.01 inch at a typical sampled location during this calendar day (remaining hours for today). Equal average of nine points spanning roughly 160 km, weighted between Euro ENS and GEFS. Not the chance of rain anywhere in the region. Timing and ≥0.5 inch/3 h heavier-burst signals are separate annotations. Partial data are labeled; no missing hour becomes dry.", tier: 2,
        cell:r=>{const b=window.BroadcastPoP.assess(data.broadcast,r.k,C,W(),R(),data.viewedAt);return `<td class="num" title="${O.esc(b?`${b.areaLabel}; ${b.points} points; ${b.systems.join(' + ')}${b.spanLabel?`; windows ${b.spanLabel}`:''}${b.heavyShare>=.2?'; heavier burst signal':''}; model guidance, not calibrated probability`:data.broadcast?'Regional ensemble guidance unavailable':'Regional ensemble guidance loading')}">${b?`<strong>${O.pct5(b.probability)}</strong><div class="msg bp-note">${[C.stats.roundProbability(b.probability)===0?"Mostly dry":b.timing,b.heavyShare>=.2?"burst":"",b.partial?`${b.systems[0]} only`:""].filter(Boolean).map((x)=>`<span>${O.esc(x)}</span>`).join(" · ")}</div>`:'<span class="msg">'+(data.broadcast?'n/a':'Loading…')+'</span>'}</td>`;},
        txt:r=>{const b=window.BroadcastPoP.assess(data.broadcast,r.k,C,W(),R(),data.viewedAt);return b?O.pct5(b.probability)+' · '+(C.stats.roundProbability(b.probability)===0?'Mostly dry':b.timing)+(b.heavyShare>=.2?' · heavier burst signal':'')+(b.partial?' · '+b.systems[0]+' only':'')+(b.spanLabel?' · '+b.spanLabel:''):'Regional guidance unavailable';}, more: true },
      { l: ["Peak", "gust"], def: "Blended highest hourly wind gust during the day.", tier: 3, cell: (r) => `<td class="num">${r.gust == null && r.gustEnds ? gustEndsCell : f(r.gust, 0, " mph")}</td>`, txt: (r) => r.gust == null && r.gustEnds ? "— (hourly data ends here)" : f(r.gust, 0, " mph") },
      { l: ["Temp", "agreement"], def: "How close the sources' daily highs are: TIGHT ≤ 3°F apart, FAIR ≤ 6°F, WIDE more. Says nothing about rain or timing.", tier: 2,
        cell: (r) => `<td title="${r.contrib.length} sources with a complete day: ${r.contrib.map((id) => NAMES[id]).join(", ")}">${meter(r.ag.level)}<span class="msg" style="color:var(--text);font-weight:700">${r.ag.word}</span></td>`, txt: (r) => `${r.ag.word} (${r.contrib.length} sources)` },
      ...(hasN ? [
        { l: [nwsTag, "LOW"], def: "NWS official low for the night leading into this date's morning (usually the preceding 6 PM through 6 AM). Not tonight's low. Unavailable when the issued forecast no longer contains that period.", tier: 2, nws: true,
          cell: (r) => { const dn=r.k===clock.day&&(clock.dayLead||clock.forward)?{}:nwsDayNight(r.k); return `<td class="num nwscol" title="${dn.morning ? O.esc(`${dn.morning.name}: ${local(dn.morning.s)}–${local(dn.morning.e)}`) : "Morning period no longer in this NWS forecast"}">${dn.morning ? `<span class="lo">${dn.morning.temp}°</span>` : "—"}</td>`; }, txt: r => { const p=nwsDayNight(r.k).morning;return p?`${p.temp}° (${p.name})`:"—"; } },
        { l: [nwsTag, "HIGH"], def: "NWS official daytime period high (usually 6 AM–6 PM), not a calendar-day high; it can differ from the blend's midnight-to-midnight high.", tier: 2, nws: true,
          cell: (r) => { const dn = nwsDayNight(r.k); return `<td class="num nwscol" title="${dn.day ? O.esc(`${dn.day.name}: ${local(dn.day.s)}–${local(dn.day.e)}`) : "No NWS daytime period starts this day"}">${dn.day ? `<span class="hi">${dn.day.temp}°</span>` : "—"}</td>`; }, txt: (r) => { const dn = nwsDayNight(r.k); return dn.day ? `${dn.day.temp}° (${dn.day.name})` : "—"; } },
      ] : []),
    ];
    const tcls = (c) => `t${c.tier}${c.nws ? " nwscol" : ""}`;
    { /* ensembles down: said once, not on every row, naming the ensembles in this recipe that did not load */
      const m = $("modelsOnlyNote"), on = visibleRows.some((r) => r.modelsOnlyWhy === "down");
      if (m) { m.hidden = !on; if (on) m.innerHTML = modelsOnlyNote(SPEC.extra.filter((e) => e.kind === "ens" && (recipeWs()[e.id] || 0) > 0), (id) => !!(data && data.models[id])); } }
    { const w = $("dailyWindow"); if (w) w.textContent = `Each row is a calendar day, midnight to midnight, ${O.tzShort(data.tz)} at the forecast point.${hasN ? " NWS columns follow NWS's own night and daytime periods." : ""}${horizonLine(data)}`; } // heads-up#76 7960829537
    $("daily").innerHTML = `<thead><tr>${COLS.map((c, i) => `<th class="${tcls(c)}" scope="col"><button type="button" class="thd" data-i="${i}" aria-describedby="thd${i}">${c.l.map((x, k) => (k ? "<br>" : "") + (/<span/.test(x) ? x : O.esc(x))).join("")}</button><span class="sr" id="thd${i}">${O.esc(c.def)}</span></th>`).join("")}</tr></thead><tbody>` +
      visibleRows.map((r) => `<tr data-k="${r.k}" class="${viewDay === r.k ? "sel" : ""}${r.k === clock.day ? " is-today" : ""}" tabindex="0">${COLS.map((c) => c.cell(r).replace(/^<td( class="([^"]*)")?/, (m, a, cl) => `<td class="${[cl || "", tcls(c)].join(" ").trim()}"`)).join("")}</tr>` +
        `<tr class="detrow" data-for="${r.k}" hidden><td colspan="${COLS.length}"><dl class="detlist">${COLS.filter((c) => c.tier > 1 || (typeof c.more === "function" ? c.more(r) : c.more)).map((c) => { const m = typeof c.more === "function" ? c.more(r) : null;
          return `<div class="${tcls(c)}d${c.more && (m || c.more === true) ? " xd" : ""}"><dt>${c.l.join(" ").replace(/<[^>]+>/g, "")}</dt><dd>${m || c.txt(r)}</dd></div>`; }).join("")}</dl></td></tr>` + impactFlags.details(r.k, dayFlags.get(r.k), NAMES, data.tz, COLS.length)).join("") + "</tbody>";
    wireHeaders(COLS);
    $("dailyNote").innerHTML = `Small numbers under each value: <b>weighted guidance spread</b>, the 10th–90th percentile across all sources (ensemble members share their system's weight; NWS, NBM and each model count once). It mixes ensembles with single forecasts, so it is not a calibrated probability; hover for the ensembles-only range. Ensemble highs and lows are each member's own daily extreme, then combined. NWS enters highs and lows through its hourly temperatures over the calendar day, not its official day-high / night-low. Click a day for its source breakdown. ` + (hasN ? `${nwsTag} columns show the preceding night’s morning low first, then the daytime high (usually 6a–6p), not calendar days, so they can differ from the blend's midnight-to-midnight high and low. See <b>NWS vs blend</b> for a same-hours comparison.` : "");
    $("daily").querySelectorAll("tr[data-k]").forEach((tr) => {
      const pickDay = () => { viewDay = viewDay === tr.dataset.k ? null : tr.dataset.k; renderDaily(); renderChart(); renderDrivers(); renderScenarios(); focus.selectDay(tr.dataset.k); };
      const det = tr.querySelector(".detbtn");
      det.addEventListener("click", (e) => { e.stopPropagation(); const row = $("daily").querySelector(`tr.detrow[data-for="${tr.dataset.k}"]`); row.hidden = !row.hidden; det.setAttribute("aria-expanded", String(!row.hidden)); det.textContent = row.hidden ? "▸" : "▾"; });
      tr.addEventListener("click", pickDay);
      tr.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickDay(); } });
    });
    recordWatch.wire($("daily"));
    impactFlags.wire($("daily"));
    for(const row of $("daily").querySelectorAll('tr.detrow'))if(expandedDays.has(row.dataset.for)){row.hidden=false;const b=$("daily").querySelector(`tr[data-k="${row.dataset.for}"] .detbtn`);if(b){b.setAttribute('aria-expanded','true');b.textContent='▾';}}
    for(const row of $("daily").querySelectorAll('tr.impact-detail'))if(expandedImpacts.has(row.id)){row.hidden=false;$("daily").querySelectorAll(`[aria-controls="${row.id}"]`).forEach(b=>b.setAttribute('aria-expanded','true'));}
    $("dailyNote").append(document.createTextNode(' Precipitation chances are displayed to the nearest 5%; underlying values and verification are unchanged. Broadcast PoP is experimental regional ensemble guidance over nine points, not the chance of rain somewhere. Its timing/heavier-burst cues do not increase the percentage. Arrows and timing labels describe the weighted hourly temperature curve, which may differ from the daily-extrema blend. After 9 AM, today’s elapsed morning low is hidden; after 5 PM, earlier today is collapsed. Daily flags: AM fog?, Frost?/Freeze? and G:20+ (mph bands). Tap for sources, hours and screening limits. NWS-labeled tags are official point alerts; other flags are investigation cues. No flag is not an all-clear.'));
    $("dailyNote").append(document.createTextNode(recordWatch.note(rows, O.location, data.tz)));
    if (fresh) {
      const snap = { cfg: `${preset}|${C.config.fingerprint(W())}|${JSON.stringify(R())}`, rows: {} };
      rows.forEach((r) => (snap.rows[r.k] = { label: O.fmtDay(r.k), win: r.win, contrib: r.contrib, hi: r.hi, lo: r.lo, qpf: r.qpf, pop: r.pop, sn: r.sn, gust: r.gust }));
      data.snapPair = O.trackChanges("blend", snap);
    }

  }

  const agTxt = (r) => (r.ag.lo == null ? "—" : r.ag.n > 1 ? `${r.ag.lo.toFixed(0)}–${r.ag.hi.toFixed(0)}°` : `${r.ag.lo.toFixed(0)}°`);
  /* Column definitions on hover, keyboard focus and tap (one shared popover). */
  function wireHeaders(COLS) {
    const pop = $("thPop");
    const show = (b) => { const c = COLS[+b.dataset.i]; pop.textContent = c.def; pop.hidden = false; const r = b.getBoundingClientRect(), host = pop.offsetParent ? pop.offsetParent.getBoundingClientRect() : { left: 0, top: 0 };
      pop.style.left = `${Math.max(0, Math.min(r.left - host.left, (pop.offsetParent ? pop.offsetParent.clientWidth : innerWidth) - 290))}px`; pop.style.top = `${r.bottom - host.top + 4}px`; b.setAttribute("aria-expanded", "true"); };
    const hide = (b) => { pop.hidden = true; if (b) b.setAttribute("aria-expanded", "false"); };
    $("daily").querySelectorAll(".thd").forEach((b) => {
      b.setAttribute("aria-expanded", "false");
      b.addEventListener("mouseenter", () => show(b)); b.addEventListener("mouseleave", () => hide(b));
      let shownAt = 0;
      b.addEventListener("focus", () => { show(b); shownAt = Date.now(); }); b.addEventListener("blur", () => hide(b));
      /* a tap fires focus then click: keep it open; a later click on an open definition closes it */
      b.addEventListener("click", (e) => { e.stopPropagation(); if (pop.hidden) { show(b); shownAt = Date.now(); } else if (Date.now() - shownAt > 400) hide(b); });
      b.addEventListener("keydown", (e) => { if (e.key === "Escape") hide(b); });
    });
  }
  /* Expand table: give the main column the full width (sidebars hide); remembered per browser. */
  const applyWide = (on) => { document.body.classList.toggle("wide-main", on); $("wideBtn").setAttribute("aria-pressed", String(on)); $("wideBtn").textContent = on ? "SHOW SIDEBAR" : "EXPAND TABLE"; };
  applyWide(O.store.get("ops_blend_wide", false));
  $("wideBtn").addEventListener("click", () => { const on = !document.body.classList.contains("wide-main"); O.store.set("ops_blend_wide", on); applyWide(on); renderChart(); });

  /* modelsOnly: no ensemble value for this field and day although the recipe weights one, so the spread is models only.
     "down" (no weighted ensemble loaded) is said once above the table; "range" (past an ensemble's forecast length) only here */
  const MODELS_ONLY = { down: "Models only, ensembles unavailable: this range covers the deterministic models (and NWS) alone, so it can look narrower than usual.",
    range: "Beyond the ensembles' forecast range: this range covers the deterministic models (and NWS) only." };
  const moWhy = (r, on) => (on ? r.modelsOnlyWhy : null);
  /* the line above the table: which of the recipe's ensembles did not load ("RRFS ensemble (5 members)" → "RRFS ensemble") */
  const modelsOnlyNote = (wanted, loaded) => {
    const down = wanted.filter((e) => !loaded(e.id)).map((e) => O.esc(e.name.replace(/\s*\(.*\)$/, ""))), some = down.length < wanted.length;
    const list = down.length > 2 ? down.slice(0, -1).join(", ") + " and " + down[down.length - 1] : down.join(" and ");
    return `<b>Spread: models only.</b> ${list || "The ensembles"} didn't load, so ${some ? "on days no other ensemble covers, " : ""}the small ranges cover the deterministic models (and NWS) alone and can look narrower than usual.`;
  };
  const rng = (a, d = 0, ens, modelsOnly) => (a && a[0] != null && a[1] != null && a[1] - a[0] >= (d ? 0.005 : 0.5) ? ` <span class="msg rng" title="Weighted guidance spread (10th–90th percentile across all sources; ensemble members share their system's weight). Not a calibrated probability.${ens ? ` Ensembles alone: ${ens[0].toFixed(d)}–${ens[1].toFixed(d)}.` : ""}${modelsOnly && MODELS_ONLY[modelsOnly] ? " " + MODELS_ONLY[modelsOnly] : ""}">${a[0].toFixed(d)}–${a[1].toFixed(d)}</span>` : "");


  const sp = (a, d) => (a && a[0] != null ? `${a[0].toFixed(d)}–${a[1].toFixed(d)}` : "—");
  /* Source comparison for the selected day (or the first day): what is driving the blend. */
  function renderDrivers() {
    const el = $("driverCard"); if (!el) return;
    const clock=window.ForecastClock.focus(C,data.tz,Date.now());
    const r = (data.rows || []).find(x=>x.k===(viewDay || (clock.evening?clock.tomorrow:clock.day))) || (data.rows || [])[0];
    if (!r) { el.innerHTML = ""; return; }
    const ids = [...new Set([...r.parts.hi, ...r.parts.lo, ...r.parts.qpf].map((p) => p.id))].sort((a, b) => SOURCES.findIndex((m) => m.id === a) - SOURCES.findIndex((m) => m.id === b));
    const get = (k, id) => r.parts[k].find((p) => p.id === id);
    const cell = (k, id, d, u) => { const p = get(k, id); return !p ? '<span class="msg">—</span>' : p.ranged ? `${p.range[0].toFixed(d)}–${p.range[1].toFixed(d)}${u}† <span class="msg">range</span>` : `${p.v.toFixed(d)}${u}${p.prorated ? "*" : ""} <span class="msg">${Math.round(p.share * 100)}%</span>`; };
    el.innerHTML = `<div class="section-title">What's driving the blend · ${O.fmtDay(r.k)}</div>
      <p class="section-sub">Each source's own value for this calendar day and its share of the weight for that variable (${O.esc(C.blend.PRESETS[preset].label)}). Ensembles show the mean of their members' own highs, lows and totals.</p>
      <div class="tablewrap" tabindex="0" role="region" aria-label="Forecast detail table; use Previous and Next columns for additional fields"><table><thead><tr><th style="text-align:left">Source</th><th>High · share</th><th>Low · share</th><th>Precip · share</th><th>Members</th></tr></thead><tbody>
      ${ids.map((id) => { const p = get("hi", id) || get("qpf", id) || get("lo", id); return `<tr><td style="text-align:left">${O.esc(NAMES[id] || id)}</td><td class="num">${cell("hi", id, 0, "°")}</td><td class="num">${cell("lo", id, 0, "°")}</td><td class="num">${cell("qpf", id, 2, '"')}</td><td class="num">${p && p.n > 1 ? p.n : "—"}</td></tr>`; }).join("")}
      <tr><td style="text-align:left" class="msg">Weighted guidance spread (10–90%)</td><td class="num msg">${sp(r.hiR, 0)}</td><td class="num msg">${sp(r.loR, 0)}</td><td class="num msg">${sp(r.qpfR, 2)}</td><td></td></tr>
      <tr><td style="text-align:left" class="msg">Ensembles only (10–90%)</td><td class="num msg">${sp(r.ensR.hi, 0)}</td><td class="num msg">${sp(r.ensR.lo, 0)}</td><td class="num msg">${sp(r.ensR.qpf, 2)}</td><td></td></tr>
      <tr><td style="text-align:left"><b>Blend</b></td><td class="num"><b>${f(r.hi, 0, "°")}</b></td><td class="num"><b>${f(r.lo, 0, "°")}</b></td><td class="num"><b>${f(r.qpf, 2, '"')}</b>${r.qpfBounds ? `<div class="msg" style="font-size:10.5px">${r.qpfBounds[0].toFixed(2)}–${r.qpfBounds[1].toFixed(2)} with NWS at its bounds</div>` : ""}${r.qpfWin ? `<div class="msg" style="font-size:10.5px" data-qpf-range>${r.qpf == null ? "" : "counting the 3/6-h window models: "}${qpfRangeText(r.qpfWin)}†</div>` : ""}</td><td></td></tr></tbody></table></div>
      <p class="msg">* NWS total prorated assuming a uniform rate inside intervals that cross the day's edges.</p>${r.parts.qpf.some((p) => p.ranged) ? `
      <p class="msg">† 3- or 6-hourly model windows cross the day's edges, so that source's total is a range (windows inside the day counted fully, the edge windows from none to all of them), never prorated. It is not in the blend's number; the line marked † counts it, with every source at its low and high end.</p>` : ""}`;
  }

  /* NWS vs blend over each official NWS period's own hours. */
  function renderNWS() {
    const el = $("nwsCard");
    if (!nws || !nws.ok) { el.innerHTML = `<div class="section-title">NWS vs blend</div><p class="msg">${O.esc(nws ? nws.reason : "Loading…")}. The model blend above is unaffected.</p>`; return; }
    const A = data.nwsAxis, ws = W(), meaningful = [];
    const st = nws.status, upd = st.updated.forecast ? `${local(st.updated.forecast)} ${C.time.abbr(st.updated.forecast, tz())}` : "—";
    const rows = nws.periods.slice(0, 10).map((p) => {
      const idx = data.ms.map((m, i) => (m >= p.s && m < p.e ? i : -1)).filter((i) => i >= 0);
      const acc = data.ms.map((m, i) => (m > p.s && m <= p.e ? i : -1)).filter((i) => i >= 0);
      const covered = idx.length > 0 && data.ms[idx[0]] <= p.s + 3599e3 && data.ms[idx[idx.length - 1]] >= p.e - 3600e3;
      const r = covered ? C.blend.windowRow(data, ws, idx, acc, OPTS()) : null;
      const bT = r ? (p.isDaytime ? r.hi : r.lo) : null, d = bT != null && p.temp != null ? p.temp - bT : null;
      const nq = A ? N.totalOver(A.qpf, p.s, p.e) : null, bq = r ? r.qpf : null;
      const qOff = nq && nq.covers && bq != null ? (bq < nq.lower - 0.1 ? bq - nq.lower : bq > nq.upper + 0.1 ? bq - nq.upper : 0) : null;
      if (d != null && Math.abs(d) >= 4) meaningful.push(`${p.name}: NWS ${p.isDaytime ? "high" : "low"} ${p.temp}° vs blend ${bT.toFixed(0)}° over the same hours (${d > 0 ? "+" : ""}${d.toFixed(0)}°)`);
      if (qOff) meaningful.push(`${p.name}: blend precip ${bq.toFixed(2)}" vs NWS ${nq.exact ? nq.lower.toFixed(2) : `${nq.lower.toFixed(2)}–${nq.upper.toFixed(2)}`}"`);
      return `<tr><td class="display" style="font-size:12px">${O.esc(p.name)}</td><td class="num">${local(p.s)}–${O.fmtLocal(C.time.toLocal(p.e, tz()), false)}</td>` +
        `<td class="num nwscol"><span class="${p.isDaytime ? "hi" : "lo"}">${p.temp}°</span></td><td class="num">${bT == null ? "—" : `${bT.toFixed(0)}°`}</td><td class="num${d != null && Math.abs(d) >= 4 ? " diff" : ""}">${d == null ? "—" : `${d > 0 ? "+" : ""}${d.toFixed(0)}°`}</td>` +
        `<td class="num nwscol">${p.pop == null ? "—" : O.pct5(p.pop)}</td><td class="num nwscol">${nq ? qpfText(nq) : "—"}</td><td class="num">${f(bq, 2, '"')}</td>` +
        `<td style="white-space:normal;min-width:180px;text-align:left" title="${O.esc(p.detailed)}">${O.esc(p.short)}</td></tr>`;
    }).join("");
    el.innerHTML = `<div class="row" style="justify-content:space-between;align-items:baseline;margin-bottom:6px"><div class="section-title" style="margin:0">${nwsTag} NWS vs blend</div><span class="msg">NWS ${O.esc(nws.office)} · forecast updated ${upd}</span></div>` +
      `<p class="section-sub">Each row is an official NWS day or night period. The blend column is ${O.esc(C.blend.PRESETS[preset].label.toLowerCase())} over exactly that period's hours (high for day, low for night)${ws.nws ? `, and includes NWS at ×${ws.nws}, so differences are smaller than NWS vs the other sources` : ""}. NWS chance is the official period probability; the blend has no comparable period probability, so none is shown.</p>` +
      (meaningful.length ? `<div class="changes" style="margin-bottom:10px">${meaningful.slice(0, 8).map((x) => `<span class="change diffchip">${O.esc(x)}</span>`).join("")}</div>` : '<p class="msg" style="margin-bottom:8px">No meaningful differences (temps within 4°F; precip inside the NWS range ±0.10").</p>') +
      `<div class="tablewrap" tabindex="0" role="region" aria-label="Forecast detail table; use Previous and Next columns for additional fields"><table><thead><tr><th>Period</th><th>Local time</th><th class="nwscol">NWS temp</th><th>Blend, same hours</th><th>Δ NWS−blend</th><th class="nwscol">NWS chance</th><th class="nwscol">NWS precip</th><th>Blend precip</th><th style="text-align:left">NWS wording</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  /* Precipitation timing scenarios over the chart window: different storm timings kept apart. */
  function renderScenarios() {
    const [s, e] = viewRange(), P = C.blend.precipScenarios(data, W(), s, e, { minAmt: 0.01 });
    const nm = (ids) => ids.map((id) => NAMES[id]).join(", ");
    const span = (a) => (a[0] === a[1] ? local(a[0]) : `${local(a[0])} – ${local(a[1])}`);
    $("scenCard").innerHTML = `<div class="section-title">Precip timing scenarios</div>` +
      `<p class="section-sub">${O.fmtLocal(data.times[s])} to ${O.fmtLocal(data.times[e - 1])}. Models are grouped by when their precipitation starts (0.01"/h or more), so early and late timings stay separate instead of averaging into a long, light event. Totals are each model's own.</p>` +
      (P.scenarios.length ? `<div class="tablewrap" tabindex="0" role="region" aria-label="Forecast detail table; use Previous and Next columns for additional fields"><table><thead><tr><th>Scenario</th><th>Models</th><th>Starts</th><th>Ends</th><th>Total</th></tr></thead><tbody>${P.scenarios.map((sc, k) => `<tr><td class="display" style="font-size:12px">${String.fromCharCode(65 + k)}</td><td style="text-align:left">${O.esc(nm(sc.ids))}</td><td class="num">${span(sc.onset)}</td><td class="num">${span(sc.end)}</td><td class="num">${sc.total[0].toFixed(2)}–${sc.total[1].toFixed(2)}"</td></tr>`).join("")}</tbody></table></div>` : '<p class="msg">No model has measurable precipitation in this window.</p>') +
      (P.dry.length ? `<p class="msg" style="margin-top:6px">Dry in this window: ${O.esc(nm(P.dry))}.</p>` : "") +
      (P.incomplete.length ? `<p class="msg">Left out (data doesn't cover the whole window): ${O.esc(nm(P.incomplete))}.</p>` : "");
  }

  function renderNow() {
    const now = Math.max(0, O.nowIdx(data)), end = Math.min(data.times.length, now + 24);
    const win = (v, how) => {
      const ms = active(v); if (!ms.length) return null;
      const b = O.blendSeries(series(v, ms), data.times.length).mean.slice(now, end).filter((x) => x != null);
      if (!b.length) return null;
      return how === "max" ? Math.max(...b) : how === "min" ? Math.min(...b) : how === "sum" ? b.reduce((s, x) => s + x, 0) : b[0];
    };
    const tNow = win("temperature_2m"), hi = win("temperature_2m", "max"), lo = win("temperature_2m", "min");
    const qpf = win("precipitation", "sum"), pop = win("precipitation_probability", "max"), gust = win("wind_gusts_10m", "max"), sn = win("snowfall", "sum");
    const tm = active("temperature_2m");
    const spreadNow = (() => { const v = tm.map((m) => data.models[m.id].h.temperature_2m[now]).filter((x) => x != null); return v.length > 1 ? [Math.min(...v), Math.max(...v)] : null; })();
    const word = sn != null && sn >= 0.5 ? "SNOW LIKELY" : sn != null && sn >= 0.1 ? "SOME SNOW" :
      (pop != null && pop >= 60) || (qpf != null && qpf >= 0.25) ? "WET" : (pop != null && pop >= 30) || (qpf != null && qpf >= 0.05) ? "CHANCE OF PRECIP" : "MOSTLY DRY";
    O.headline({
      word, note: `${C.blend.PRESETS[preset].label} · next 24 h`,
      stats: [
        { num: `${f(lo, 0, "°")} / ${f(hi, 0, "°")}`, unit: "lo / hi" },
        { num: f(qpf, 2, '"'), unit: `precip · max hourly ${O.Data.commercial ? "NBM PoP " : ""}${O.pct5(pop)}` },
        { num: f(gust, 0, " mph"), unit: "peak gust" },
      ],
    });
    const clock=window.ForecastClock.focus(C, data.tz, Date.now());
    const today = data.rows?.find(r=>r.k===(clock.forward?clock.tomorrow:clock.day));
    const planning=window.ForecastClock.periods(C,data.tz,Date.now());
    const periodValue=p=>{const ix=data.ms.map((ms,i)=>({ms,i})).filter(x=>x.ms>=p.s&&x.ms<p.e).map(x=>x.i);return ix.length===(p.e-p.s)/3600000?C.blend.windowRow(data,W(),ix,ix,OPTS()):null;};
    const night=planning.primary.find(p=>p.label==='Tonight'),day=planning.primary.find(p=>p.label==='Tomorrow');
    const nightRow=night?periodValue(night):null,dayRow=day?periodValue(day):null,todayRow=clock.dayLead?periodValue(planning.primary[0]):null;
    $("tiles").innerHTML = [
      [clock.forward ? "Tonight low" : clock.dayLead ? "Today high" : "Blend now", f(clock.forward ? nightRow?.lo : clock.dayLead ? todayRow?.hi : tNow, 0, "°F"), clock.forward ? "Upcoming night hours · through 6 AM" : clock.dayLead ? "Upcoming daytime hours · through 6 PM" : spreadNow ? `sources ${spreadNow[0].toFixed(0)}–${spreadNow[1].toFixed(0)}° · not an observation` : "not an observation"],
      [clock.forward ? "Tomorrow high" : clock.dayLead ? "Tonight low" : "24 h low / high", clock.forward ? f(dayRow?.hi,0,"°F") : clock.dayLead ? f(nightRow?.lo,0,"°F") : `${f(lo, 0, "°")} / ${f(hi, 0, "°")}`, clock.forward ? "6 AM–6 PM local" : clock.dayLead ? "6 PM–6 AM local" : `${tm.length} sources in blend`],
      ["24 h precip", f(qpf, 2, '"'), `max hourly ${O.Data.commercial ? "NBM PoP" : "chance"} ${O.pct5(pop)}`],
      ["24 h snow", sn != null && sn >= 0.05 ? f(sn, 1, '"') : "—", "blended snow"],
      ["Peak gust", f(gust, 0, " mph"), "blended, next 24 h"],
      [clock.forward ? "Tomorrow's temp agreement" : "Today's temp agreement", today ? today.ag.word : "—", today && today.ag.n > 1 ? `highs ${today.ag.lo.toFixed(0)}–${today.ag.hi.toFixed(0)}°` : "needs 2+ models"],
    ].map(([k, v, s]) => `<div class="tile"><span class="k">${k}</span><span class="v">${v}</span><span class="s">${s}</span></div>`).join("");
  }

  function viewRange() {
    if (range === "event" && !viewDay) {
      const w = data.ctx && data.ctx.wins && data.ctx.wins.find((x) => x.key === "all");
      if (w && w.L.idx.length) return [Math.max(0, w.L.idx[0] - 3), Math.min(data.times.length, w.L.idx[w.L.idx.length - 1] + 4)];
    }
    if (viewDay) { const d = O.dayGroups(data.times).find((x) => x.k === viewDay); if (d) return [d.idx[0], d.idx[d.idx.length - 1] + 1]; }
    const s = Math.max(0, O.nowIdx(data));
    return [s, range === "all" ? data.times.length : Math.min(data.times.length, s + (range === "event" ? 48 : +range))];
  }

  function renderChart() {
    if (!data) return;
    const t = TABS.find((x) => x.id === tab) || TABS[0];
    const [s, e] = viewRange(), times = data.times.slice(s, e), sl = (a) => a.slice(s, e);
    $("chartTitle").textContent = t.label + (viewDay ? ` · ${O.fmtDay(viewDay)}` : "");
    $("chartSub").textContent = t.accum ? `Running total from ${O.fmtWhen(data.times[s])} ${O.tzShort(data.tz)}. A model's line ends where its data ends. NWS reports precip and snow as multi-hour interval totals; its line is drawn only at interval ends.` : viewDay ? "Showing one day. Click the day again in the table to go back." : "";
    const ms = active(t.v), B = O.blendSeries(series(t.v, ms).map((x) => ({ w: (i) => x.w(i + s), data: sl(x.data) })), times.length);
    const labels = O.hourLabels(times, data.ms.slice(s, e), data.tz), hours = times.map(O.hourOf), fg = O.css("--text");
    const ds = [];
    if (!t.accum && ms.length > 1) {
      ds.push({ label: "min", data: B.min, borderWidth: 0, pointRadius: 0, fill: false, spanGaps: true, hideTip: true, order: 5 });
      ds.push({ label: "spread", data: B.max, borderWidth: 0, pointRadius: 0, fill: "-1", backgroundColor: O.css("--band"), spanGaps: true, hideTip: true, order: 5 });
    }
    if (showLines() || ms.length === 1) ms.forEach((m) => {
      const raw = sl(C.blend.ownSeries(data.models[m.id], t.v)); /* a source counted once still draws its own line */
      ds.push(O.modelLine(m.kind === "ens" ? `${m.name} (member mean)` : m.name, t.accum ? C.stats.cumulativeStrict(raw) : raw, colorOf(m)));
    });
    if (ms.length > 1 || t.accum) ds.push({ label: preset === "nbm" ? "NBM" : "BLEND", data: t.accum ? C.stats.cumulativeStrict(B.mean) : B.mean, borderColor: fg, borderWidth: 3.25, pointRadius: 0, tension: 0.25, spanGaps: true, order: 1 });
    if (t.accum) ds.push({ type: "bar", label: "Blend per hour", data: B.mean, backgroundColor: O.css("--band"), yAxisID: "y2", order: 6, barPercentage: 1, categoryPercentage: 1, dec: 2 });
    /* NWS: its own dashed line, never part of the blend */
    let nwsNote = "", nwsStart = null;
    const A = data.nwsAxis;
    if (A && t.nws && A[t.v]) {
      const v = sl(A[t.v]);
      if (v.some((x) => x != null)) { ds.push({ label: "NWS (grid)", data: v, borderColor: NWS_COLOR(), borderWidth: 2.5, borderDash: [7, 4], pointRadius: 0, stepped: false, spanGaps: false, order: 0 }); nwsNote = "NWS"; }
    } else if (A && t.nwsAcc) {
      /* cumulative interval totals from the window start, plotted only at interval ends */
      /* starts at the first NWS interval boundary inside the view; stops at the first gap or missing value */
      const ivs = A[t.nwsAcc].filter((x) => x.s >= data.ms[s]).sort((a, b) => a.s - b.s);
      const pts = sl(data.ms).map(() => null); let acc = 0, okRun = true, prevEnd = ivs.length ? ivs[0].s : null;
      const i0 = prevEnd == null ? -1 : data.ms.indexOf(prevEnd) - s;
      if (i0 >= 0 && i0 < pts.length) pts[i0] = 0;
      ivs.forEach((x) => { if (!okRun || x.s !== prevEnd || x.v == null) { okRun = false; return; } acc += x.v; prevEnd = x.e; const i = data.ms.indexOf(x.e) - s; if (i >= 0 && i < pts.length) pts[i] = acc; });
      if (i0 >= 0) nwsStart = data.ms[s + i0];
      if (pts.filter((x) => x != null).length > 1) { ds.push({ label: "NWS (interval totals)", data: pts, borderColor: NWS_COLOR(), backgroundColor: NWS_COLOR(), borderWidth: 2.5, borderDash: [7, 4], pointRadius: 4, pointStyle: "rectRot", spanGaps: true, order: 0, dec: 2 }); nwsNote = "NWS"; }
    }
    if (nwsStart != null && t.accum) $("chartSub").textContent += ` NWS running total starts at its first interval boundary, ${local(nwsStart)}.`;
    const nowIdx = O.nowIdx(data) - s;
    const base = O.chartBase({ labels, hours, nowIdx, unit: t.unit, probability: t.v === "precipitation_probability", dec: t.dec || 0, yTitle: t.accum ? `Accumulated (${t.unit})` : t.unit,
      y2Title: t.accum ? "Per hour (in)" : null, beginAtZero: t.accum || t.zero, yMin: t.min, yMax: t.max, bands: O.eventBands(data.ctx, s) });
    base.options.plugins.tooltip.callbacks.footer = (items) => items.length ? `${B.count[items[0].dataIndex]} source${B.count[items[0].dataIndex] === 1 ? "" : "s"} in the blend at this hour` : "";
    if (chart) chart.destroy();
    chart = new Chart($("chart"), { type: "line", data: { labels, datasets: ds }, options: base.options, plugins: base.plugins });
    const nMin = Math.min(...B.count.filter((x) => x > 0)), nMax = Math.max(0, ...B.count);
    $("legend").innerHTML = (showLines() ? ms.map((m) => `<span><i class="sw" style="background:${colorOf(m)}"></i>${O.esc(m.name)}</span>`).join("") : "") +
      (ms.length > 1 || t.accum ? `<span><i class="sw" style="background:${fg};height:4px"></i>${O.esc(C.blend.PRESETS[preset].label)}</span>` : "") +
      (!t.accum && ms.length > 1 ? `<span><i class="sw" style="background:var(--band);height:10px"></i>Source range (min–max; ensembles as member means)</span>` : "") +
      (nwsNote ? `<span><i class="sw" style="background:repeating-linear-gradient(90deg,${NWS_COLOR()} 0 6px,transparent 6px 9px);height:3px"></i>NWS ${wv("nws", t.v) > 0 ? (t.accum ? "(interval totals; in daily and phase totals, not the hourly line)" : `(in blend ×${wv("nws", t.v)})`) : "(comparison only for this field)"}</span>` : (data.nwsAxis ? "" : "<span>NWS unavailable</span>")) +
      (ms.length ? `<span>${nMin === nMax ? `${nMax} sources` : `${nMin}–${nMax} sources, varies by hour`}</span>` : "<span>None of the checked sources carry this field here.</span>");
  }

  /* ---------- hourly forecast: the shared hourly grid over the blend's own hourly values ---------- */
  const HG_RANGES = [["24", "24 H"], ["48", "48 H"], ["72", "72 H"], ["custom", "CUSTOM"]];
  let hgRange = O.store.get("ops_blend_hg_range", "24"), hgCustom = null, hgSel = null;
  if (!HG_RANGES.some(([k]) => k === hgRange)) hgRange = "24";
  const wallOf = (ms) => C.time.toLocal(ms, data.tz); // "YYYY-MM-DDTHH:MM" in the forecast point's zone, for datetime-local
  mkTabs($("hgRange"), HG_RANGES, hgRange, (id) => { hgRange = id; O.store.set("ops_blend_hg_range", id); $("hgCustom").hidden = id !== "custom"; if (id === "custom" && data && !hgCustom) seedCustom(); renderHourly(); });
  $("hgCustom").hidden = hgRange !== "custom";
  function seedCustom() { const s = Math.floor(Date.now() / 3600e3) * 3600e3; $("hgFrom").value = wallOf(s); $("hgTo").value = wallOf(s + 24 * 3600e3); hgCustom = { s, e: s + 24 * 3600e3 }; }
  $("hgApply").addEventListener("click", () => {
    if (!data) return;
    const f = $("hgFrom").value, t = $("hgTo").value, err = (m) => { $("hgErr").textContent = m; };
    if (!f || !t) return err("Choose a start and an end.");
    const s = C.time.toUtc(f.slice(0, 16), data.tz), e = C.time.toUtc(t.slice(0, 16), data.tz);
    if (!(e > s)) return err("The end must be after the start.");
    if (e - s > 14 * 864e5) return err("Choose 14 days or less.");
    err(""); hgCustom = { s, e }; renderHourly();
  });
  let supportSpan=null;
  function renderSupport(span=null,now=Date.now()) {
    if(!data)return;
    if(span)supportSpan=span;
    else span=supportSpan;
    if(!span?.length)return;
    const requested=preset==='custom'?C.blend.scopedWeights(weightProfiles).ws:C.blend.presetWeights(preset,SPEC,picker.weights());
    const open=$("guidanceSupport").querySelector('details')?.open;
    $("guidanceSupport").innerHTML=window.ForecastSupport.html(window.ForecastSupport.analyze({C,B:data,requested,rules:R(),start:span[0],end:span.at(-1)+3600e3,now,names:NAMES,meta:meta||{},nws}),{level:2});
    if(open)$("guidanceSupport").querySelector('details').open=true;
  }
  function renderHourly() {
    if (!data) { $("hgGrid").innerHTML = '<p class="msg">Fetch models to load the hourly forecast.</p>'; $("hgLegend").innerHTML = ""; $("hgDetail").hidden = true; $("hgSub").textContent = ""; return; }
    if (hgRange === "custom" && !hgCustom) seedCustom();
    const M = window.HourlyModel, now = Date.now(), span = M.blendSpan(now, hgRange === "custom" ? 24 : +hgRange, hgRange === "custom" ? hgCustom : null);
    const V = window.HourlyViews.blendView({ C, M, B: data, ws: W(), opts: OPTS(), span, tz: data.tz, names: NAMES, nwsAxis: data.nwsAxis, now });
    renderSupport(span,now);
    const last = data.ms[data.ms.length - 1], beyond = V.hrs.filter((h) => h.state === "beyond").length;
    $("hgSub").textContent = `${C.blend.PRESETS[preset].label} · times in ${O.tzShort(data.tz)} at the forecast point · tap an hour for its sources${beyond ? ` · ${beyond} hour${beyond === 1 ? "" : "s"} beyond the loaded forecast (through ${O.fmtWhen(wallOf(last))})` : ""}`;
    if (!span.includes(hgSel)) hgSel = span.find((m) => m + 3600e3 > now) ?? span[0];
    const show = (ms) => { const i = span.indexOf(ms); if (i < 0) return; hgSel = ms; $("hgDetail").hidden = false; $("hgDetail").innerHTML = V.detail(i); };
    window.HourlyGrid.render($("hgGrid"), { axis: V.axis, rows: V.rows, selected: hgSel, now, label: "Hourly forecast", caption: "Model blend hour by hour", onSelect: show });
    $("hgLegend").innerHTML = window.HourlyGrid.legend(V.legend) + `<p class="msg" style="margin:6px 0 0">${O.esc(V.note)}</p>`;
    show(hgSel);
  }

  /* Verification records: what each source said for each window, for later scoring. */
  function logRecords() {
    const at = new Date().toISOString(), src = data.loc || O.location, loc = { lat: src.lat, lon: src.lon, name: src.name }, recs = [];
    const presets = ["near48", "preferred", "custom", "equal", "nbm"];
    presets.forEach((p) => {
      const base = p==="custom"?C.blend.scopedWeights(weightProfiles).ws:C.blend.presetWeights(p, SPEC, picker.weights()), ws = {}; Object.keys(base).forEach((id) => { if (data.models[id]) ws[id] = base[id]; });
      if (!Object.keys(ws).length) return;
      const rules = p==="custom"?C.blend.scopedWeights(weightProfiles).rules:C.blend.presetRules(p);
      C.blend.dailyRows(data, ws, { rules }).forEach((r) => recs.push(C.verify.record({ kind: "calendar-day", source: `blend:${p}`, location: loc, retrievedAt: at, cycle: null,
        window: { key: r.win, tz: data.tz }, contributors: r.contrib, weights: rules ? { ...ws, rules: {...rules,referenceMs:data.viewedAt} } : ws,
        values: { hi: r.hi, lo: r.lo, qpf: r.qpf, snow: r.sn, gust: r.gust, hiP10P90: r.hiR, loP10P90: r.loR, chance01: r.chance ? r.chance.v : null, nwsPrecipProrated: r.prorated,
          parts: { hi: r.parts.hi.map((x) => [x.id, x.v, x.w]), lo: r.parts.lo.map((x) => [x.id, x.v, x.w]), qpf: r.parts.qpf.map((x) => (x.ranged ? [x.id, null, x.w, x.range] : [x.id, x.v, x.w])) } } })));
    });
    if (nws && nws.ok) nws.periods.forEach((p) => recs.push(C.verify.record({ kind: p.isDaytime ? "nws-day" : "nws-night", source: "nws", location: loc, retrievedAt: at,
      cycle: nws.status.updated.forecast ? new Date(nws.status.updated.forecast).toISOString() : null, window: { key: `${p.startTime}/${p.endTime}` }, contributors: [`NWS ${nws.office}`],
      values: { temp: p.temp, pop: p.pop, short: p.short } })));
    O.logVerify(recs);
  }

  render();
  run();
  const displayTimer=setInterval(()=>{if(!document.hidden){if(!data){refreshHeadsUp();return;}const c=window.ForecastClock.focus(C,data.tz,Date.now());if(`${c.day}|${c.dayLead}|${c.forward}|${c.evening}`!==displayClockKey)render();else {renderNow();refreshHeadsUp();renderSupport();}}},60000);
  window.addEventListener('pagehide',()=>clearInterval(displayTimer),{once:true});
})();

