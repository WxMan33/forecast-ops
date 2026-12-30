/* Snowmaking Outlook page (prototype, forecast-ops #223): resort screens on the shared Model Blend path (BlendPath), a Region
   map (standalone GFS), or a frozen case with ?case=<id>. Forecast guidance against an editable demo profile and demo zones:
   no snow volume, capacity, equipment commands or opening declarations. Crew marks, overrides and handoffs stay on this device. */
(function () {
  "use strict";
  if (["operations", "resort"].includes(new URLSearchParams(location.search).get("mode"))) return; // Mountain Operations (assets/mountain.js), Resort map (assets/resort.js)
  const C = window.SnowmakingCore, K = window.SnowmakingCases, D = window.OpsData;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const H = C.H;
  /* public demo locations: approximate base-area coordinates, no affiliation */
  /* coordinates from OpenStreetMap features (tests/fixtures/snowmaking/sites.json, ws2) */
  const SITES = [{ id: "perfect-north", name: "Perfect North Slopes area", short: "Perfect North", state: "IN", lat: 39.14717, lon: -84.88726, tz: "America/New_York", elevM: 157.69 },
    { id: "snow-trails", name: "Snow Trails area", short: "Snow Trails", state: "OH", lat: 40.67253, lon: -82.50079, tz: "America/New_York", elevM: 375.45 }];
  /* elevM: USGS 3DEP elevation at the forecast point (EPQS, 1 m DEM, public domain; heads-up#84 8139027632). The ground at
     that exact point, which may be the base area rather than the slopes: about 1 hPa per 8 m higher up. Used only for
     the standard-atmosphere pressure of NBM hours (assets/snowmaking-noaa.js). */
  const SITE_KEY = "snowmaking_site_v1";
  const STATUS = { favorable: "Favorable", marginal: "Marginal", tooWarm: "Too warm", unavailable: "Data unavailable" };
  const SHORT = { favorable: "Fav", marginal: "Marg", tooWarm: "Warm", unavailable: "n/a" };
  const PROFILE_KEY = "snowmaking_profile_v1";
  const q = new URLSearchParams(location.search), caseId = q.get("case");
  const savedSite = (() => { try { return localStorage.getItem(SITE_KEY); } catch (e) { return null; } })();
  const REGION = { id: "region", name: "Region", short: "Region", state: "IN · OH · KY · MI", tz: "America/New_York" };
  const pick = q.get("site") || savedSite, isRegion = pick === "region";
  const site = isRegion ? REGION : SITES.find((x) => x.id === pick) || SITES[0], tz = site.tz;
  const ZONES_KEY = "snowmaking_zones_v1", OVERRIDE_KEY = "snowmaking_override_v1", HANDOFF_KEY = "snowmaking_handoff_v1";
  let data = null, profile = loadProfile(), zones = loadJSON(ZONES_KEY, null);
  let lastBand = null, lastUsable = false; // pressure sensitivity for Details
  function loadJSON(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function saveJSON(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } }

  function loadProfile() { try { return C.cleanProfile(JSON.parse(localStorage.getItem(PROFILE_KEY) || "null")); } catch (e) { return C.cleanProfile(null); } }
  function saveProfile() { try { localStorage.setItem(PROFILE_KEY, JSON.stringify(profile)); } catch (e) { /* private mode */ } }

  const fmt = (t, o) => new Intl.DateTimeFormat("en-US", { timeZone: tz, ...o }).format(new Date(t));
  const hourTxt = (t) => fmt(t, { hour: "numeric" }).replace(" ", "\u202f");
  const dayTxt = (t) => fmt(t, { weekday: "short", month: "short", day: "numeric" });
  const zone = (t) => fmt(t, { timeZoneName: "short" }).split(" ").pop();
  const ago = (iso) => { if (!iso) return "run time unknown"; const h = (Date.now() - Date.parse(iso)) / H; return h < 1 ? "under 1 h old" : `${Math.round(h)} h old`; };

  /* ---------- data: the shared Model Blend path (assets/blend-path.js, ws2) ---------- */
  /* The user's own Blend recipe, read-only (same localStorage keys as the Blend page), and the Blend page's own requests,
     so the tab's forecast cache serves both pages and the saved weights are never changed here. */
  const store = { get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set() { /* read-only here */ } };
  const O = { Core: window.OpsCore, Data: D, store };
  /* NOAA's own point files only (free and cleared for commercial use: HRRR to 48 h, then NBM; assets/snowmaking-noaa.js).
     If they can't be used, the page says the forecast is unavailable. Only an explicit private opt-in (?data=personal,
     never set by a shared link) falls back to the Blend path below, which asks Open-Meteo. */
  async function loadLive() {
    try { return await window.SnowmakingNoaa.load({ site, D, C }); }
    catch (e) {
      if (D.commercial === true || !window.SnowmakingRegion.personalOptIn()) throw e;
      const d = await loadBlend(); d.noaaWhy = String(e.message || e).replace(/^NOAA HRRR at this resort unavailable \((.*)\)$/, "$1"); return d;
    }
  }
  async function loadBlend() {
    const BP = window.BlendPath, recipe = BP.recipe(store, O.Core);
    const { data: bd, res } = await BP.load(O, { lat: site.lat, lon: site.lon, days: 7 });
    if (!bd) throw new Error((res && res.problems && res.problems[0]) || "no Blend data");
    const cycles = await BP.cycles(O, bd).catch(() => ({}));
    const spec = O.Core.config.blend, names = Object.fromEntries([...spec.extra, ...spec.models].map((m) => [m.id, m.name || m.id]));
    const out = BP.wetBulbInputs(bd, recipe, { wetBulbF: C.wetBulbF, C: O.Core, cycles, names });
    const now = Math.floor(Date.now() / H) * H, fb = C.fromBlend(C.hourStartingBlend(out)), cut = (hs) => hs.filter((x) => x.t >= now - 24 * H);
    fb.blend = cut(fb.blend); Object.values(fb.sources).forEach((s) => { s.hours = cut(s.hours); });
    return { now, hours: fb.blend, fb, models: Object.fromEntries(Object.entries(fb.sources).map(([id, s]) => [id, s.hours])), meta: cycles || {}, recipe,
      trace: out.trace, srcNames: Object.fromEntries(Object.entries(out.sources || {}).map(([id, s]) => [id, s.name || id])), retrievedAt: new Date(bd.viewedAt || Date.now()).toISOString(), live: true, blend: true };
  }
  function loadCase(id) {
    const c = K.CASES[id]; if (!c) throw new Error("unknown case " + id);
    const fb = C.fromBlend(K.blendInput(id)); // the frozen stand-in for the shared Blend path (BlendPath.wetBulbInputs shape)
    return { now: K.NOW, hours: fb.blend, fb, models: c.models, meta: {}, elevationFt: null, live: false, caseTitle: c.title, event: c.event || null };
  }

  /* ---------- render ---------- */
  function render() {
    if (isRegion) {
      window.SnowmakingRegion.render({ data, profile, tz, sites: SITES }).then(() => { document.body.dataset.ready = "1"; });
      renderProfile(); renderDetails(); return;
    }
    const cl = C.classify(data.hours, profile), u = C.nextUsable(cl, profile, { now: data.now, horizonH: 72, tz }), w = u.gross;
    const ns0 = C.nights(cl, profile, { tz, now: data.now, count: 7, models: data.models });
    const ns = data.noaa ? window.SnowmakingNoaa.beyondNights(ns0, { now: data.now, end: data.noaaInfo.end, tz, localParts: C.localParts }) : ns0;
    const cw = data.fb ? C.compareWindows(data.fb, profile, { now: data.now, horizonH: 72 }) : null;
    lastBand = data.live ? pressureBand(u) : null; lastUsable = !!u.usable;
    selParts = null; const evNow = eventList(), sel = evNow.find((e) => e.id === selId) || null; if (sel) selParts = E.parts(sel, OC);
    const sp = C.surfacePlan(cl, profile, { now: data.now, tz, usable: u.usable }), zp = C.zonePlan(cl, profile, u.usable, zones, { override: overrideFor(), now: data.now, tz });
    renderHead(w, u, cw); renderSurface(sp, u); renderZones(zp); renderModels(cw); renderNights(ns); renderTimeline(cl, u.usable ? { found: true, start: u.usable.run.start, end: u.usable.run.end } : u.first ? { found: true, start: u.first.run.start, end: u.first.run.end } : w); renderProfile(); renderDetails();
    renderEvents(evNow, sel, cl, u, sp); renderEquip();
    renderHandoff({ u, cw, sp, zp }); // after Details, so the sheet carries the same source line
    document.body.dataset.ready = "1";
  }
  const pill = (s) => `<span class="sm-pill sm-${s}">${STATUS[s]}</span>`;
  /* blended run next to each model's own run: one line by default, the table on demand */
  let modelTable = "";
  function renderModels(cw) {
    const el = $("smModels"); modelTable = ""; if (!cw) { el.hidden = true; return; } el.hidden = false;
    /* the day too when the models' times fall on different days (parity S2: GFS or IFS can find a run on another night) */
    const sameDay = (a, b) => dayTxt(a) === dayTxt(b), at = (t, d) => (d ? `${fmt(t, { weekday: "short" })} ${hourTxt(t)}` : hourTxt(t));
    const span = (a, b) => (a === b ? hourTxt(a) : `${at(a, !sameDay(a, b))} – ${at(b, !sameDay(a, b))}`), names = Object.values(cw.per).map((w) => w.name);
    let line;
    if (cw.agree) line = `Models agree within 1 h (${names.join(", ")})`;
    else if (cw.spread) line = `Models differ: start ${span(cw.spread.start.min, cw.spread.start.max)}, end ${span(cw.spread.end.min, cw.spread.end.max)}, ${cw.spread.hours.min === cw.spread.hours.max ? cw.spread.hours.min : cw.spread.hours.min + "–" + cw.spread.hours.max} h`;
    else if (cw.limited && Object.values(cw.per).some((w) => !w.missing)) line = `Limited guidance: only ${Object.values(cw.per).filter((w) => !w.missing).map((w) => w.name).join(", ")} has data`;
    else if (Object.values(cw.per).every((w) => !w.found)) line = cw.missing === names.length ? "No model data" : "No model shows a qualifying run";
    else line = `Only ${Object.values(cw.per).filter((w) => w.found).map((w) => w.name).join(", ")} shows a run`;
    const srcName = (id) => (cw.per[id] && cw.per[id].name) || (id === "gfs_hrrr" ? "HRRR" : id);
    const row = (label, w) => `<tr><th scope="row">${esc(label)}${w.sameAs ? `<div class="sm-note" data-counted-once>same as ${esc(srcName(w.sameAs))} for its first hours · counted once</div>` : ""}</th><td>${w.missing ? "No data" : w.found ? `${esc(dayTxt(w.start))} ${esc(span(w.start, w.end))}` : "No run"}</td>
      <td>${w.missing ? "–" : w.found ? w.hours + " h" : `0 h${w.longest ? ` (longest ${w.longest} h)` : ""}`}</td></tr>`;
    el.innerHTML = `<p class="sm-mline${cw.agree ? "" : " sm-mdiff"}" data-models="${cw.agree ? "agree" : cw.spread ? "differ" : "other"}">${esc(line)}</p>
      ${cw.hidden ? `<p class="sm-mwarn" data-hidden>The blended run is longer than any single model's. Treat its edges with care.</p>` : ""}
`;
    modelTable = `<div class="sm-mcomp"><p><b>Per-model timing.</b> Each model's own wet bulb, the same profile, the same run rules.</p><table class="sm-mtable"><thead><tr><th></th><th scope="col">Run</th><th scope="col">Length</th></tr></thead>
      <tbody>${row(data.noaa ? "NOAA (HRRR, then NBM)" : "Blend", cw.blend)}${Object.values(cw.per).map((w) => row(w.name, w)).join("")}</tbody></table>
      <p class="sm-note">Agreement between models is not a probability. Weather hours, before setup and clear-by.</p></div>`;
  }
  const tm = (t) => fmt(t, { hour: "numeric", minute: "2-digit" }).replace(":00", "").replace(" ", "\u202f");
  const range = (a, b) => `${dayTxt(a)} · ${tm(a)} – ${fmt(a, { day: "numeric" }) === fmt(b, { day: "numeric" }) ? "" : dayTxt(b) + " · "}${tm(b)} ${zone(a)}`; /* both dates take the " · " */
  const hrs = (h) => `${String(h).replace(/\.5$/, "½")} h`;
  /* what cut the weather window down to usable time, in one short line */
  function cutLine(n) {
    const parts = [];
    if (n.underway) parts.push("weather window already underway");
    if (n.cut.includes("setup")) parts.push(`${hrs(n.setupMin / 60)} setup`);
    if (n.clearAt) parts.push(`the ${tm(n.clearAt)} clear-by`);
    if (n.cut.includes("teardown")) parts.push(`${n.teardownMin} min teardown`);
    return parts.length ? "After " + parts.join(", ").replace(/, ([^,]*)$/, " and $1") : "";
  }
  /* Surface plan: 2-3 short lines from the same hours; crew marks are kept on this device only */
  const MARKS_KEY = "snowmaking_marks_v1";
  const MARKS = { after: { ready: "Ready", wet: "Too wet", inspect: "Needs inspection" }, rain: { monitor: "Monitor", hold: "Hold grooming", recheck: "Recheck after rain" } };
  const readMarks = () => { try { return JSON.parse(localStorage.getItem(MARKS_KEY) || "{}"); } catch (e) { return {}; } };
  function renderSurface(sp, u) {
    const el = $("smSurface"), lines = [];
    const key = `${site.id}|${caseId || "live"}|${u.usable ? fmt(u.usable.run.start, { year: "numeric", month: "2-digit", day: "2-digit" }) : "none"}`, mine = readMarks()[key] || {};
    if (sp.after) {
      const a = sp.after, act = a.groom ? ["Confirm snow is ready", `candidate groom ${tm(a.groom.start)} – ${tm(a.groom.end)}, before the ${tm(a.openAt)} opening`]
        : a.why === "rain" ? ["Hold grooming", sp.rain && !sp.rain.typed ? "precipitation of unresolved type before opening" : "rain before opening"]
        : a.why === "data" ? ["Check the forecast", "groom window unknown (data missing)"] : ["No groom window", `too little time before the ${tm(a.openAt)} opening`];
      lines.push(`<p data-surface="after" data-groom="${a.groom ? "candidate" : a.why}"><b>${act[0]}</b><span class="sm-sep"> · </span>${esc(act[1])} · guns off ${esc(tm(a.gunsOff))}</p>`);
    }
    if (sp.rain) {
      const r = sp.rain, amt = r.range ? `${r.range.min}–${r.range.max} in` : `${r.totalIn} in`;
      lines.push(`<p data-surface="rain"${r.conflict ? " data-conflict" : ""}${r.typed ? "" : " data-untyped"}><b>${r.typed ? "Monitor rain" : "Monitor precipitation (type unresolved)"}</b><span class="sm-sep"> · </span>${esc(dayTxt(r.start))} ${esc(tm(r.start))} – ${esc(tm(r.end))}, heaviest ${esc(tm(r.heaviest))}, ${esc(amt)} · ${r.hoursAboveFreezing} h above freezing${r.missing ? " · some hours missing" : ""}</p>`);
      lines.push(`<p data-surface="post" data-inspect="${r.inspectFrom ? "candidate" : r.inspectWhy}">${r.inspectFrom ? `<b>Inspect after rain</b><span class="sm-sep"> · </span>from ${esc(tm(r.inspectFrom))}, if it refreezes` : r.inspectWhy === "data" ? "<b>Check the forecast</b><span class='sm-sep'> · </span>inspection time unknown (data missing)" : "<b>Check for refreeze</b><span class='sm-sep'> · </span>none forecast in the next day"}${r.topUp ? ` · top-up ${esc(dayTxt(r.topUp.start))} ${esc(tm(r.topUp.start))}` : ""}</p>`);
    } else lines.push(`<p data-surface="dry"><b>${sp.dryUnknown ? "Check the forecast" : "No rain expected"}</b><span class="sm-sep"> · </span>${sp.dryUnknown ? "rain unknown (data missing)" : `through ${esc(dayTxt(sp.horizonEnd))} ${esc(tm(sp.horizonEnd))}`}${sp.thawHours ? ` · ${sp.thawHours} h above freezing` : ""}</p>`);
    const markRow = (grp, label) => `<div class="sm-marks" role="group" aria-label="${label}"><span>${label}</span>${Object.entries(MARKS[grp]).map(([k, v]) => `<button type="button" class="sm-mark" data-grp="${grp}" data-mark="${k}" aria-pressed="${mine[grp] === k}">${v}</button>`).join("")}</div>`;
    const status = ["after", "rain"].filter((g) => mine[g]).map((g) => MARKS[g][mine[g]]).join(" · ");
    el.innerHTML = `<h2 class="sm-h">Surface plan <span class="sm-sub">forecast only</span></h2>${lines.join("")}
      <details class="sm-crew"><summary data-crew="${status ? "marked" : "none"}">${status ? `Crew: ${esc(status)} (this device)` : "Not confirmed by crew"}</summary>
      ${sp.after ? markRow("after", "After the run") : ""}${sp.rain ? markRow("rain", "Rain") : ""}
      <p class="sm-note">Marks stay on this device. The forecast never confirms the surface; an air temperature below freezing does not mean the snow has refrozen.</p></details>
      <p class="sm-act"><button class="btn" type="button" id="smPrintTop">Print shift brief</button></p>`;
    el.querySelectorAll(".sm-mark").forEach((b) => b.addEventListener("click", () => {
      const all = readMarks(), cur = all[key] || {}; cur[b.dataset.grp] = cur[b.dataset.grp] === b.dataset.mark ? undefined : b.dataset.mark; cur.at = new Date().toISOString(); all[key] = cur;
      try { localStorage.setItem(MARKS_KEY, JSON.stringify(all)); } catch (e) { /* private mode */ }
      renderSurface(sp, u); $("smSurface").querySelector(".sm-crew").open = true; }));
    $("smPrintTop").addEventListener("click", () => { const b = $("smPrint"); if (b) b.click(); });
  }
  /* ---------- zones ---------- */
  const ZSTATE = { ready: "Ready", limited: "Limited", out: "Out", unknown: "Check", waiting: "Waiting", none: "No window" };
  const overrideKey = () => `${site.id}|${caseId || "live"}`;
  const overrideFor = () => (loadJSON(OVERRIDE_KEY, {}) || {})[overrideKey()] || null;
  function renderZones(zp) {
    const el = $("smZones"), span = (r) => (r.span ? `${tm(r.span.start)} – ${tm(r.span.end)}` : "");
    const rows = zp.rows.map((r, i) => `<li class="sm-zone" data-zone="${esc(r.zone.id)}" data-zstate="${r.state}"><span class="sm-zrank">${i + 1}</span>
      <span class="sm-zname"><b>${esc(r.zone.name)}</b>${r.zone.purpose ? ` · ${esc(r.zone.purpose)}` : ""}<span class="sm-zmeta" data-gun="${r.zone.gun}"> · ${r.zone.gun}${r.zone.band ? ` · ${r.zone.band}` : ""}${r.zone.elevFt != null ? ` ${r.zone.elevFt.toLocaleString("en-US")} ft` : ""}</span></span>
      <span class="sm-zst sm-z-${r.state}">${ZSTATE[r.state]}</span><span class="sm-zwhy">${esc(span(r) ? `${span(r)} · ${r.reason}` : r.reason)}</span></li>`).join("");
    const ov = zp.override, opts = zp.rows.map((r) => `<option value="${esc(r.zone.id)}">${esc(r.zone.name)}</option>`).join("");
    const attn = zp.rows.filter((r) => r.state !== "ready" && r.state !== "none");
    el.innerHTML = `<h2 class="sm-h">Zone priorities <span class="sm-sub">same forecast point · your zone rules</span></h2>
      <p class="sm-attn" data-attn="${attn.length}">${attn.length ? `Needs attention: ${attn.map((r) => `${esc(r.zone.name)} (${esc(r.reason)})`).join("; ")}` : zp.rows.every((r) => r.state === "none") ? "No usable window for any zone" : "All zones ready for the window"}</p><ol class="sm-zones">${rows}</ol>
      ${ov ? `<p class="sm-note" data-override>Supervisor order${ov.note ? `: ${esc(ov.note)}` : ""}</p>` : ""}
      <details class="sm-crew"><summary>Supervisor override</summary>
        <div class="sm-ovr"><label>Put first <select class="input" id="smOvZone">${opts}</select></label>
        <label>Note <input class="input" id="smOvNote" maxlength="120" placeholder="why"></label>
        <button class="btn" type="button" id="smOvSet">Apply</button>${ov ? '<button class="btn" type="button" id="smOvClear">Clear</button>' : ""}</div>
        <p class="sm-note">All zones read the same forecast point, so differences come only from the zone rules: gun type (its own wet-bulb limits), wind-from limits and order. Elevation is recorded but not yet applied. Overlap is not capacity: pumps and power are not modelled.</p></details>`;
    const save = (v) => { const all = loadJSON(OVERRIDE_KEY, {}) || {}; if (v) all[overrideKey()] = v; else delete all[overrideKey()]; saveJSON(OVERRIDE_KEY, all); render(); };
    $("smOvSet").addEventListener("click", () => { const id = $("smOvZone").value, rest = zp.rows.map((r) => r.zone.id).filter((x) => x !== id);
      save({ order: [id, ...rest], note: $("smOvNote").value.trim(), at: new Date().toISOString() }); });
    if (ov) $("smOvClear").addEventListener("click", () => save(null));
  }

  /* ---------- printable crew handoff ---------- */
  function renderHandoff({ u, cw, sp, zp }) {
    const el = $("smHandoff"), now = Date.now(), hk = `${site.id}|${caseId || "live"}`, prev = (loadJSON(HANDOFF_KEY, {}) || {})[hk] || null;
    const n = u.usable && u.usable.net, snap = { at: new Date().toISOString(), start: n ? n.start : null, end: n ? n.end : null, hours: n ? n.hours : 0, order: zp.rows.map((r) => `${r.zone.id}:${r.state}`) };
    const changes = [];
    if (!prev) changes.push("First handoff on this device.");
    else {
      if (prev.start !== snap.start || prev.end !== snap.end) changes.push(prev.start && snap.start ? `Window moved: was ${dayTxt(prev.start)} ${tm(prev.start)} – ${tm(prev.end)}.` : snap.start ? "A usable window appeared." : "The usable window is gone.");
      if (prev.hours !== snap.hours) changes.push(`Usable hours ${hrs(prev.hours)} → ${hrs(snap.hours)}.`);
      const pz = Object.fromEntries((prev.order || []).map((x) => x.split(":"))), zc = zp.rows.filter((r) => pz[r.zone.id] && pz[r.zone.id] !== r.state).map((r) => `${r.zone.name} ${ZSTATE[pz[r.zone.id]]} → ${ZSTATE[r.state]}`);
      if (zc.length) changes.push(zc.join(" · ") + ".");
      const po = (prev.order || []).map((x) => x.split(":")[0]).join(), no = zp.rows.map((r) => r.zone.id).join();
      if (po && po !== no) changes.push(`Zone order changed: ${zp.rows.map((r) => r.zone.name).join(", ")}${zp.override ? " (supervisor)" : ""}.`);
      if (!changes.length) changes.push(`No change since ${fmt(Date.parse(prev.at), { weekday: "short", hour: "numeric", minute: "2-digit" })}.`);
    }
    const watch = [];
    if (cw && cw.tentative) watch.push(`Tentative: no single model shows more than ${cw.maxModelH} h.`);
    if (cw && cw.limited) watch.push("Limited guidance: one model with data.");
    if (sp.rain) watch.push(`${sp.rain.typed ? "Rain" : "Precipitation (type unresolved)"} ${dayTxt(sp.rain.start)} ${tm(sp.rain.start)} – ${tm(sp.rain.end)}, heaviest ${tm(sp.rain.heaviest)}.`);
    if (sp.rain && sp.rain.inspectFrom) watch.push(`After rain: inspect from ${tm(sp.rain.inspectFrom)} if it refreezes (forecast only).`);
    if (sp.after && sp.after.groom) watch.push(`Candidate groom ${tm(sp.after.groom.start)} – ${tm(sp.after.groom.end)} (crew confirms the surface).`);
    zp.rows.filter((r) => r.state !== "ready" && r.state !== "none").forEach((r) => watch.push(`${r.zone.name}: ${r.reason}.`));
    const src = $("smSource").textContent || "";
    const zrows = zp.rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.zone.name)}${r.zone.purpose ? ` · ${esc(r.zone.purpose)}` : ""}</td><td>${ZSTATE[r.state]}</td><td>${r.span ? `${esc(tm(r.span.start))} – ${esc(tm(r.span.end))}` : "–"}</td><td>${esc(r.reason)}</td><td class="sm-fill"></td></tr>`).join("");
    el.innerHTML = `<details class="sm-hand"><summary>Shift brief <span class="sm-sub">printable crew handoff</span></summary>
      <div class="sm-sheet" id="smSheet">
        <h2>Snowmaking shift brief · ${esc(site.name)}${site.state ? `, ${esc(site.state)}` : ""}</h2>
        <p class="sm-note">Prepared ${esc(fmt(now, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }))} · ${esc(src)}</p>
        <h3>Next usable window</h3>
        <p data-hand-window>${n ? `${esc(range(n.start, n.end))} · ${hrs(n.hours)} usable (weather ${esc(tm(n.grossStart))} – ${esc(tm(n.grossEnd))}, ${n.grossHours} h)` : `Standby: ${esc($("smHead").querySelector(".sm-when") ? $("smHead").querySelector(".sm-when").textContent : "no usable window")}`}</p>
        <h3>Zone order</h3>${zp.override ? `<p class="sm-note">Supervisor order${zp.override.note ? `: ${esc(zp.override.note)}` : ""}</p>` : ""}
        <div class="sm-hscroll" role="region" aria-label="Zone hand-off table" tabindex="0"><table class="sm-htable"><thead><tr><th>#</th><th>Zone</th><th>Status</th><th>Usable</th><th>Why</th><th>Actual start / stop</th></tr></thead><tbody>${zrows}</tbody></table></div>
        <h3>Watch-outs</h3><ul data-hand-watch>${(watch.length ? watch : ["None from the forecast."]).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
        <h3>Changes since last handoff</h3><ul data-hand-changes>${changes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
        <h3>Crew notes</h3><p class="sm-lines">Stopped early or missed because: ______________________________</p><p class="sm-lines">Settings, gun checks, notes: ______________________________</p>
        <p class="sm-note">Forecast guidance only. The crew decides; no equipment commands and not an opening declaration. Zones share one forecast point.</p>
      </div>
      <button class="btn" type="button" id="smPrint">Print shift brief</button> <span class="sm-note" id="smHandSaved"></span></details>`;
    $("smPrint").addEventListener("click", () => { const all = loadJSON(HANDOFF_KEY, {}) || {}; all[hk] = snap; saveJSON(HANDOFF_KEY, all); $("smHandSaved").textContent = "Saved as the last handoff on this device.";
      el.querySelector("details").open = true; window.print(); });
  }

  /* one limiting factor for the headline: the clear-by when it cut the run, else what ends the weather */
  /* setup and teardown only (the clear-by has its own line) */
  const budget = (n) => [n.underway ? "already underway" : "", n.cut.includes("setup") ? `${hrs(n.setupMin / 60)} setup` : "", n.cut.includes("teardown") ? `${n.teardownMin} min teardown` : ""].filter(Boolean).join(", ");
  const limitLine = (n, r) => (n.clearAt ? `Cut short by the ${tm(n.clearAt)} clear-by` : `Weather ends: ${C.REASON_TEXT[r.endReason]}`);
  function renderHead(w, u, cw) {
    const el = $("smHead"), P = profile;
    if (u.usable) {
      const n = u.usable.net, r = u.usable.run, sk = u.skipped && u.skipped.net;
      /* a stitched blended run, longer than any one model's: tentative, with each model's own duration alongside */
      const tent = cw && cw.tentative && cw.blend.found && cw.blend.start === r.start, durs = tent ? Object.values(cw.per).map((m) => `${m.name} ${m.missing ? "no data" : m.found ? m.hours + " h" : "0 h"}`).join(" · ") : "";
      const call = n.underway ? "Crew now (window underway)" : `Call-out ${tm(n.grossStart)}`;
      el.innerHTML = `<p class="sm-kicker">Next usable window ${tent ? '<span class="sm-pill sm-marginal" data-tentative>Tentative</span>' : pill("favorable")}${n.underway ? ' <span class="sm-tagline" data-underway>Underway</span>' : ""}</p>
        <div class="sm-lead"><p class="sm-big"><b data-net-hours="${n.hours}">${hrs(n.hours)}</b> <span>usable</span></p>
          <div><p class="sm-when" data-window-start="${n.start}" data-window-end="${n.end}">${esc(range(n.start, n.end))}</p>
          ${tent ? `<p class="sm-tent" data-tentative-line>No single model shows more than ${cw.maxModelH} h: ${esc(durs)}.</p>` : ""}</div></div>
        <dl class="sm-keys">
          <div class="sm-key sm-key-lead"><dt>Limited by</dt><dd class="sm-limit" data-state="${n.state}" data-limit="${r.endReason}">${esc(limitLine(n, r))}</dd></div>
          <div class="sm-key"><dt>Crew</dt><dd>${esc(call)}${budget(n) ? `<span class="sm-kn">${esc(budget(n))}</span>` : ""}</dd></div>
          <div class="sm-key"><dt>Weather window</dt><dd class="sm-facts">${esc(tm(r.start))} – ${esc(tm(r.end))} <span class="sm-kn sm-kin">(<span data-hours>${r.hours}</span> h cold enough)</span></dd></div></dl>
        ${sk ? `<p class="sm-skip" data-skipped="${sk.state}">Skipped: ${esc(dayTxt(sk.grossStart))} ${esc(tm(sk.grossStart))} – ${esc(tm(sk.grossEnd))} has ${sk.grossHours} cold hours, ${sk.state === "none" ? "none" : "only " + hrs(sk.hours)} usable after setup${sk.clearAt ? " and the clear-by" : ""} (needs ${hrs(sk.minNetH)}).</p>` : ""}`;
    } else if (u.first) {
      const n = u.first.net;
      el.innerHTML = `<p class="sm-kicker">Next 72 hours ${pill("marginal")}</p>
        <p class="sm-when sm-state">No usable window of ${hrs(n.minNetH)}+</p>
        <p class="sm-limit" data-state="${n.state}" data-limit="short">Best: ${esc(dayTxt(n.grossStart))} ${esc(tm(n.grossStart))} – ${esc(tm(n.grossEnd))}, ${n.grossHours} cold hours, ${n.state === "none" ? "none" : "only " + hrs(n.hours)} usable. ${esc(cutLine(n))}.</p>`;
    } else {
      const why = w.limitedBy === "short" ? `${C.REASON_TEXT.short} (longest ${w.longest.hours} h, needs ${P.requiredHours})`
        : w.limitedBy === "data" ? "forecast data unavailable" : C.REASON_TEXT[w.limitedBy] || w.limitedBy;
      const st = w.limitedBy === "data" ? "unavailable" : w.limitedBy === "wb" || w.limitedBy === "short" || w.limitedBy === "wind" || w.limitedBy === "rain" ? "marginal" : "tooWarm";
      el.innerHTML = `<p class="sm-kicker">Next 72 hours ${pill(st)}</p>
        <p class="sm-when sm-state">${w.limitedBy === "data" ? "Forecast data unavailable" : `No weather window of ${P.requiredHours}+ hours`}</p>
        <p class="sm-limit" data-state="${w.limitedBy === "data" ? "missing" : "noWindow"}" data-limit="${w.limitedBy}">Limited by: ${esc(why)}</p>
        ${w.coldest ? `<p class="sm-facts">Coldest wet bulb ${C.wbText(w.coldest.wbF, profile)}°F, ${esc(dayTxt(w.coldest.t))} ${esc(hourTxt(w.coldest.t))}</p>` : ""}`;
    }
  }

  function renderNights(ns) {
    $("smNights").innerHTML = `<h2 class="sm-h">Seven-night run board <span class="sm-sub">6 PM – 9 AM · longest run</span></h2><ol class="sm-nights">${ns.map((n) => {
      const t = Date.parse(n.date + "T17:00:00Z"), label = n.n === 1 ? "Tonight" : new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" }).format(new Date(t));
      const note = n.status === "beyond" ? "no forecast" : n.status === "favorable" ? `${n.longest} h` : n.minWbF != null ? `min ${C.wbText(n.minWbF, profile)}°F` : "no data";
      const flags = [n.rain ? "rain" : "", n.wind ? "wind" : "", n.disagree ? "models differ" : "", n.partial ? "guidance ends overnight" : ""].filter(Boolean);
      return `<li class="sm-night sm-${n.status}${n.outlook ? " sm-outlook" : ""}" data-night="${n.date}" data-status="${n.status}">
        <span class="sm-nd">${esc(label)}</span><span class="sm-ns">${n.status === "beyond" ? "Beyond NOAA guidance" : STATUS[n.status]}</span><span class="sm-nn">${esc(note)}</span>
        ${flags.length ? `<span class="sm-nf">${esc(flags.join(" · "))}</span>` : ""}</li>`; }).join("")}</ol>
      <p class="sm-note">Nights 4–7: planning outlook, wider timing uncertainty.${data.noaa ? ` ${noaaReach()}` : ""}</p>`;
  }
  /* where NOAA's guidance stops for this resort (HRRR 48 h; NBM 7 days once the resort is on its site list) */
  function noaaReach() {
    const i = data.noaaInfo, end = i.end ? `${dayTxt(i.end)} ${tm(i.end)}` : "";
    return i.nbmEnd ? `NOAA guidance runs to ${end} (NBM, 7 days); nights after that have no forecast.`
      : `NOAA guidance runs to ${end} (HRRR, 48 h): ${i.nbmMissingPoint ? "this resort isn't on the NBM point list yet" : `NBM not used (${i.nbmWhy})`}.`;
  }
  function renderTimeline(cl, w) {
    const span = cl.filter((c) => c.t >= data.now && c.t < data.now + 72 * H);
    const inWin = (c) => w.found && c.t >= w.start && c.t < w.end;
    const days = []; span.forEach((c) => { const d = dayTxt(c.t); if (!days.length || days[days.length - 1].d !== d) days.push({ d, n: 0 }); days[days.length - 1].n++; });
    const cell = (c, body, cls = "") => `<td class="${cls}${inWin(c) ? " sm-in" : ""}">${body}</td>`;
    const src = (c) => (!data.live ? "sample" : data.noaa ? String(c.src || "").toUpperCase() : "Blend");
    const rows = [
      ["Status", (c) => cell(c, `<span class="sm-cell sm-${c.status}" title="${STATUS[c.status]}${c.reasons.length && c.status !== "tooWarm" ? ": " + c.reasons.join(", ") : ""}">${SHORT[c.status]}</span>`, "sm-st")],
      ["Wet bulb °F", (c) => cell(c, C.wbText(c.wbF, profile))],
      ["Wind / gust mph", (c) => cell(c, Number.isFinite(c.windMph) ? `${Math.round(c.windMph)}/${Math.round(c.gustMph)}` : "–", c.reasons.includes("wind") ? "sm-flag" : "")],
      ["Precip", (c) => cell(c, c.precip === "none" ? "" : c.precip === "snow" ? "snow" : c.precip, c.reasons.includes("rain") ? "sm-flag" : "")],
      ["Source", (c) => cell(c, src(c), "sm-src")],
    ];
    /* the selected event's parts, one marker per hour; the part's name where it starts */
    if (selParts) rows.unshift(["Event", (c) => { const starts = selParts.list.find((w) => c.t <= w.startMs && w.startMs < c.t + H), p = starts || E.partAt(selParts, c.t), st = !!starts;
      return cell(c, p ? (st ? `<span class="sm-evmark" title="${esc(p.label)}">${esc(p.label)}</span>` : "") : "", p ? `sm-ev sm-ev-${p.phase || "none"}` : ""); }]);
    const gaps = []; for (let i = 1; i < span.length; i++) if (span[i].t - span[i - 1].t > H * 1.01) gaps.push(span[i - 1].t);
    $("smTimeline").innerHTML = `<details class="sm-disc"><summary>Hourly detail <span class="sm-sub">next 72 h, ${esc(zone(data.now))}</span></summary>
      ${gaps.length ? `<p class="sm-note sm-gapnote" data-gaps="${gaps.length}">Some hours are missing from the forecast; they count as unavailable and break a run.</p>` : ""}
      <p class="sm-swipe" aria-hidden="true">Swipe for more hours →</p>
      <div class="sm-scroll" tabindex="0" role="region" aria-label="Next 72 hours, hour by hour"><table class="sm-tl">
      <thead><tr><th scope="col" class="sm-rh"></th>${days.map((d) => `<th scope="colgroup" colspan="${d.n}" class="sm-day">${esc(d.d)}</th>`).join("")}</tr>
      <tr><th scope="row" class="sm-rh">Hour</th>${span.map((c) => `<th scope="col" class="${inWin(c) ? "sm-in" : ""}">${esc(hourTxt(c.t))}</th>`).join("")}</tr></thead>
      <tbody>${rows.map(([label, f]) => `<tr><th scope="row" class="sm-rh">${label}</th>${span.map(f).join("")}</tr>`).join("")}</tbody></table></div>
      <p class="sm-legend">${Object.keys(STATUS).map((s) => `<span><span class="sm-cell sm-${s}">${SHORT[s]}</span> ${STATUS[s]}</span>`).join("")}</p></details>`;
  }
  /* ---------- optional resort events (#223 8040009356): Event Manager's record, store and links ---------- */
  const E = window.SnowmakingEvents, ES = window.EventStore, OC = window.OpsCore, EP = window.EventPlanner, SEL_KEY = "snowmaking_event_sel_v1";
  let selId = loadJSON(SEL_KEY, null), selParts = null, sample = null, editing = null;
  const zoneName = (id) => { const z = C.cleanZones(zones).find((x) => x.id === id); return z ? z.name : "Whole resort"; };
  const siteRec = () => ({ ...site, locName: `${site.name}, ${site.state}` });
  function eventList() {
    if (isRegion || !E || !ES) return [];
    if (caseId && data && data.event && !sample) { const r = E.record({ ...data.event, site: siteRec() }, { C: OC, P: EP }); if (r.record) { sample = { ...r.record, id: "sample" }; if (selId == null) selId = "sample"; } }
    return [...(sample ? [sample] : []), ...E.forResort(ES.events(), site.id, data.now, OC)];
  }
  const shareURL = (rec) => new URL(`event-beta.html?e=${encodeURIComponent(window.BetaStory.eventToParam(rec))}`, location.href).href;
  const briefURL = (rec) => (rec.id === "sample" ? shareURL(rec) : new URL(`event-beta.html?ev=${encodeURIComponent(rec.id)}`, location.href).href);
  function renderEvents(list, sel, cl, u, sp) {
    const el = $("smEvents"); document.body.dataset.event = sel ? sel.id : "";
    if (!list.length) { el.hidden = true; el.innerHTML = ""; return; } el.hidden = false;
    const span = (e) => { const p = E.parts(e, OC).all; return `${dayTxt(p.startMs)} · ${tm(p.startMs)} – ${tm(p.endMs)}`; };
    let watchHtml = "";
    if (sel) {
      const w = E.watch(sel, cl, { C: OC, S: C, usable: u.usable, plan: sp, fmt: { time: tm, range: (a, b) => `${dayTxt(a)} ${tm(a)} – ${tm(b)}`, gap: (ms) => (ms < H ? `${Math.round(ms / 60e3)} min` : hrs(Math.round(ms / H * 2) / 2)) } });
      const items = [...w.items.filter((x) => x.level === "monitor"), ...w.items.filter((x) => x.level !== "monitor")];
      watchHtml = `<div class="sm-evwatch" data-watch="${esc(sel.id)}">
        <h3 class="sm-evh">${esc(sel.name)} <span class="sm-sub">${esc(zoneName(sel.source && sel.source.zone))} · ${w.monitor ? `${w.monitor} to monitor` : "nothing flagged"}</span></h3>
        <ol class="sm-evparts">${w.parts.list.map((p) => `<li class="sm-evpart sm-ev-${p.phase || "none"}" data-part="${esc(p.id)}"><b>${esc(p.label)}</b><span class="sm-tagline">${esc(E.PHASE_LABEL[p.phase] || "Not set")}</span><span class="sm-evt">${esc(tm(p.startMs))} – ${esc(tm(p.endMs))}</span></li>`).join("")}</ol>
        <dl class="sm-keys sm-evitems">${items.map((x) => `<div class="sm-key${x.level === "monitor" ? " sm-key-mon" : ""}" data-item="${x.key}" data-level="${x.level}"><dt>${x.level === "monitor" ? "Monitor" : "OK"}</dt><dd>${esc(x.title)}<span class="sm-kn">${esc(x.text)}</span></dd></div>`).join("")}</dl>
        <p class="sm-note">Planning inputs: your event times and the race type's default limits, checked against the same forecast as the resort view. Not a go/no-go decision; no alerts are sent.</p></div>`;
    }
    el.innerHTML = `<h2 class="sm-h">Upcoming events <span class="sm-sub">${list.length} at this resort</span></h2>
      <ul class="sm-evlist">${list.map((e) => `<li class="sm-evitem${sel && sel.id === e.id ? " sm-evsel" : ""}"><button type="button" class="sm-evpick" data-ev="${esc(e.id)}" aria-pressed="${sel && sel.id === e.id}">
        <b>${esc(e.name)}</b><span>${esc(span(e))}</span></button>${e.id === "sample" ? '<span class="sm-tagline">Sample</span>' : ""}</li>`).join("")}</ul>
      ${sel ? `<div class="sm-evacts"><a class="sm-btn" id="smEvBrief" href="${esc(briefURL(sel))}">Open briefing</a><button class="sm-btn" type="button" id="smEvShare">Copy share link</button>
        ${sel.id === "sample" ? '<button class="sm-btn" type="button" id="smEvSave">Save to my events</button>' : '<button class="sm-btn" type="button" id="smEvEdit">Edit</button>'}<button class="sm-btn" type="button" id="smEvClear">Hide event</button>
        <span class="sm-copymsg" id="smEvMsg" role="status" aria-live="polite"></span></div>${watchHtml}` : ""}`;
    el.querySelectorAll(".sm-evpick").forEach((b) => b.addEventListener("click", () => { selId = b.dataset.ev === selId ? "" : b.dataset.ev; saveJSON(SEL_KEY, selId); render(); $("smEvents").querySelector(`[data-ev="${CSS.escape(b.dataset.ev)}"]`)?.focus(); }));
    if (!sel) return;
    $("smEvClear").addEventListener("click", () => { selId = ""; saveJSON(SEL_KEY, selId); render(); });
    $("smEvShare").addEventListener("click", async () => { const url = shareURL(sel); let ok = false; try { await navigator.clipboard.writeText(url); ok = true; } catch (e) { /* refused */ }
      $("smEvMsg").textContent = ok ? "Share link copied" : url; $("smEvShare").dataset.link = url; });
    if ($("smEvSave")) $("smEvSave").addEventListener("click", () => { const { id, ...rec } = sel; const saved = ES.saveEvent(rec); selId = saved.id; saveJSON(SEL_KEY, selId); render(); $("smEvMsg") && ($("smEvMsg").textContent = "Saved to your events"); });
    if ($("smEvEdit")) $("smEvEdit").addEventListener("click", () => openForm(sel));
  }
  /* Add / edit: name, zone, local date and time blocks with editable Setup / Public / Teardown tags */
  function openForm(rec) {
    editing = rec ? { id: rec.id, ...E.rows(rec) } : { name: "", zone: "", date: fmt(data ? data.now + 24 * H : Date.now(), { year: "numeric", month: "2-digit", day: "2-digit" }).replace(/(\d+)\/(\d+)\/(\d+)/, "$3-$1-$2"), rows: E.TEMPLATE.map((r) => ({ ...r })) };
    drawForm([]); $("smEvForm").hidden = false; $("smEvName").focus();
  }
  function drawForm(problems) {
    const f = editing, el = $("smEvForm"), zs = C.cleanZones(zones);
    el.innerHTML = `<h2 class="sm-h">${f.id ? "Edit event" : "Add event"} <span class="sm-sub">${esc(site.name)} · times ${esc(zone(data ? data.now : Date.now()))}</span></h2>
      <div class="sm-evf"><label>Name <input class="input" id="smEvName" maxlength="80" value="${esc(f.name)}"></label>
        <label>Zone <select class="input" id="smEvZone"><option value="">Whole resort</option>${zs.map((z) => `<option value="${esc(z.id)}"${z.id === f.zone ? " selected" : ""}>${esc(z.name)}</option>`).join("")}</select></label>
        <label>Date <input class="input" type="date" id="smEvDate" value="${esc(f.date)}"></label></div>
      <table class="sm-evrows"><thead><tr><th scope="col">Time block</th><th scope="col">Start</th><th scope="col">End</th><th scope="col">Type</th><th scope="col">Main</th><th scope="col"><span class="sr-only">Remove</span></th></tr></thead>
      <tbody>${f.rows.map((r, i) => `<tr data-i="${i}"><td><input class="input" data-r="name" maxlength="40" value="${esc(r.name)}" aria-label="Block ${i + 1} name"></td>
        <td><input class="input" type="time" data-r="start" value="${esc(r.start)}" aria-label="${esc(r.name || "Block " + (i + 1))} start"></td><td><input class="input" type="time" data-r="end" value="${esc(r.end)}" aria-label="${esc(r.name || "Block " + (i + 1))} end"></td>
        <td><select class="input" data-r="phase" aria-label="${esc(r.name || "Block " + (i + 1))} type">${E.PHASES.map((p) => `<option value="${p}"${p === r.phase ? " selected" : ""}>${E.PHASE_LABEL[p]}</option>`).join("")}</select></td>
        <td><input type="radio" name="smEvMain" data-r="main"${r.main ? " checked" : ""} aria-label="${esc(r.name || "Block " + (i + 1))} is the main part"></td>
        <td><button type="button" class="sm-btn" data-del="${i}" aria-label="Remove ${esc(r.name || "block " + (i + 1))}">Remove</button></td></tr>`).join("")}</tbody></table>
      <p class="sm-note">An end at or before its start runs into the next morning. Times are this resort's local time.</p>
      ${problems.length ? `<ul class="sm-evprob" role="alert">${problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}
      <p class="sm-evacts"><button type="button" class="sm-btn" id="smEvRow">Add block</button><button type="button" class="btn primary" id="smEvOk">Save event</button><button type="button" class="sm-btn" id="smEvCancel">Cancel</button></p>`;
    const read = () => { f.name = $("smEvName").value; f.zone = $("smEvZone").value; f.date = $("smEvDate").value;
      el.querySelectorAll("tbody tr").forEach((tr) => { const r = f.rows[+tr.dataset.i]; tr.querySelectorAll("[data-r]").forEach((i) => { r[i.dataset.r] = i.type === "radio" ? i.checked : i.value; }); }); };
    $("smEvRow").addEventListener("click", () => { read(); f.rows.push({ name: "", start: "", end: "", phase: "public" }); drawForm([]); });
    el.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => { read(); f.rows.splice(+b.dataset.del, 1); drawForm([]); }));
    $("smEvCancel").addEventListener("click", () => { el.hidden = true; editing = null; $("smAddEv").focus(); });
    $("smEvOk").addEventListener("click", () => { read();
      const r = E.record({ ...f, site: siteRec() }, { C: OC, P: EP }); if (!r.record) { drawForm(r.problems); return; }
      const prev = f.id ? ES.getEvent(f.id) : null, saved = ES.saveEvent(prev ? { ...prev, ...r.record, updated: Date.now() } : r.record);
      selId = saved.id; saveJSON(SEL_KEY, selId); el.hidden = true; editing = null; render(); $("smEvents").querySelector(".sm-evsel .sm-evpick")?.focus(); });
  }

  /* ---------- equipment and additive profiles (#223 8041044228): separate from the forecast, versioned, no automatic uplift ---------- */
  const Q = window.SnowmakingEquipment, EQ_KEY = "snowmaking_equipment_v1", AD_KEY = "snowmaking_additive_v1";
  const loadRec = (k, demo, clean) => { const v = loadJSON(k, null); return v && v.current ? { current: clean(v.current), history: (v.history || []).slice(-5).map(clean) } : { current: clean(demo), history: [] }; };
  let savedBy = "";
  let equip = loadRec(EQ_KEY, Q.DEMO_EQUIPMENT, Q.cleanEquipment), additive = loadRec(AD_KEY, Q.DEMO_ADDITIVE, Q.cleanAdditive);
  const today = () => fmt(Date.now(), { year: "numeric", month: "2-digit", day: "2-digit" }).replace(/(\d+)\/(\d+)\/(\d+)/, "$3-$1-$2");
  const verLine = (m, what) => `${what ? what + " " : ""}v${m.version}${m.date ? " · " + m.date : ""}${m.by ? " · " + m.by : ""}${m.illustrative ? " · illustrative" : ""}`;
  const winTxt = (u) => (u.usable ? `${range(u.usable.net.start, u.usable.net.end)} · ${hrs(u.usable.net.hours)} usable` : "no usable window in the next 72 hours");
  function renderEquip() {
    const el = $("smEquip"); if (isRegion || !Q || !data) { el.hidden = true; return; } el.hidden = false;
    const wasOpen = !!el.querySelector("details.sm-eq[open]"), openSub = [...el.querySelectorAll("details[data-sub][open]")].map((d) => d.dataset.sub);
    const E0 = equip.current, A0 = additive.current, st = Q.additiveStatus(A0), o = { now: data.now, horizonH: 72, tz };
    const humidEx = Q.compare(C.fromBlend(K.blendInput("humid")).blend, profile, Q.EXAMPLES.hypothetical, { now: K.NOW, horizonH: 72, tz: K.TZ }, C);
    const cmp = Q.compare(data.hours, profile, A0, o, C), ex = Object.fromEntries(Object.entries(Q.EXAMPLES).map(([k, a]) => [k, Q.compare(data.hours, profile, a, o, C)]));
    const zs = C.cleanZones(zones), zn = (id) => (zs.find((z) => z.id === id) || {}).name || id || "—";
    const n = (g, k, unit, step = 1) => `<input class="input sm-eqn" type="number" step="${step}" data-g="${k}" value="${g[k] == null ? "" : g[k]}" aria-label="${esc(g.id)} ${unit}">`;
    const t = (g, k, label, w = 8) => `<input class="input" data-g="${k}" value="${esc(g[k])}" style="width:${w}em" aria-label="${esc(g.id)} ${label}">`;
    el.innerHTML = `<details class="sm-disc sm-eq"${wasOpen ? " open" : ""}><summary>Equipment &amp; additives <span class="sm-sub">${esc(verLine(E0, "equipment"))} · ${esc(Q.MODE_LABEL[A0.mode].toLowerCase())}</span></summary>
      <p class="sm-note">Three separate records: the weather estimate above, this equipment profile, and the additive profile. The window above uses the demo profile only; nothing here changes it.</p>
      <h3 class="sm-h3">Equipment profile <span class="sm-sub" data-eqver>${esc(verLine(E0, ""))}</span></h3>
      <p class="sm-note">Operator-set conditions per gun or gun group, as each resort runs its own equipment. Wet bulb in °F; leave unknown values blank.</p>
      <div class="sm-scroll" tabindex="0" role="region" aria-label="Equipment profile"><table class="sm-eqt"><thead><tr><th scope="col">Gun</th><th scope="col">Zone</th><th scope="col">Make / model</th><th scope="col">Type</th><th scope="col">Nucleator</th>
        <th scope="col">Start ≤</th><th scope="col">Continue ≤</th><th scope="col">Stop &gt;</th><th scope="col">Water °F</th><th scope="col">psi</th><th scope="col">gpm</th><th scope="col">Air cfm</th><th scope="col">Wind sector</th><th scope="col">Quality target</th></tr></thead>
      <tbody>${E0.guns.map((g, i) => `<tr data-gi="${i}"><th scope="row">${esc(g.id)}</th><td><select class="input" data-g="zone" aria-label="${esc(g.id)} zone"><option value="">—</option>${zs.map((z) => `<option value="${esc(z.id)}"${z.id === g.zone ? " selected" : ""}>${esc(z.name)}</option>`).join("")}</select></td>
        <td>${t(g, "make", "make", 6)} ${t(g, "model", "model", 6)}</td><td><select class="input" data-g="type" aria-label="${esc(g.id)} type">${Q.TYPES.map((x) => `<option${x === g.type ? " selected" : ""}>${x}</option>`).join("")}</select></td>
        <td>${t(g, "nucleator", "nucleator", 10)}</td><td>${n(g, "startWbF", "start wet bulb", 0.5)}</td><td>${n(g, "continueWbF", "continue wet bulb", 0.5)}</td><td>${n(g, "stopWbF", "stop wet bulb", 0.5)}</td>
        <td>${n(g, "waterTempF", "water temperature")}</td><td>${n(g, "pressurePsi", "pressure")}</td><td>${n(g, "flowGpm", "flow")}</td><td>${n(g, "airCfm", "air")}</td><td>${t(g, "windSector", "wind sector", 6)}</td>
        <td><select class="input" data-g="quality" aria-label="${esc(g.id)} quality target">${Q.QUALITY.map((x) => `<option value="${x}"${x === g.quality ? " selected" : ""}>${x || "—"}</option>`).join("")}</select></td></tr>`).join("")}</tbody></table></div>
      <p class="sm-evacts"><button type="button" class="sm-btn" id="smEqAdd">Add gun</button><label class="sm-eqby">Saved by <input class="input" id="smEqBy" maxlength="60" value="${esc(savedBy)}" placeholder="name"></label><button type="button" class="sm-btn" id="smEqSave">Save equipment version</button>
        ${equip.history.length ? `<span class="sm-note">Earlier: ${equip.history.map((h) => esc(verLine(h, ""))).join("; ")}</span>` : ""}</p>
      <h3 class="sm-h3">Additive profile <span class="sm-sub" data-adver>${esc(verLine(A0, ""))}</span></h3>
      <p class="sm-note">Kept apart from the equipment profile. No offset, window extension, quality change, recommendation or dosage comes from this tool.</p>
      <div class="sm-evf sm-adf"><label>Mode <select class="input" data-a="mode">${Q.MODES.map((m) => `<option value="${m}"${m === A0.mode ? " selected" : ""}>${esc(Q.MODE_LABEL[m])}</option>`).join("")}</select></label>
        <label>Product or configuration <input class="input" data-a="product" maxlength="80" value="${esc(A0.product)}"></label>
        <label>Observed start ≤ °F wb <input class="input sm-eqn" type="number" step="0.5" data-a="startWbF" value="${A0.limits.startWbF == null ? "" : A0.limits.startWbF}"></label>
        <label>Observed stop &gt; °F wb <input class="input sm-eqn" type="number" step="0.5" data-a="stopWbF" value="${A0.limits.stopWbF == null ? "" : A0.limits.stopWbF}"></label>
        <label>Evidence <input class="input" data-a="evidence" maxlength="200" value="${esc(A0.evidence)}" placeholder="gun logs, matched runs"></label>
        <label>Validated by <input class="input" data-a="validatedBy" maxlength="60" value="${esc(A0.validatedBy)}"></label>
        <label>On <input class="input" type="date" data-a="validatedOn" value="${esc(A0.validatedOn)}"></label></div>
      <p class="sm-evacts"><button type="button" class="sm-btn" id="smAdSave">Save additive version</button>${additive.history.length ? `<span class="sm-note">Earlier: ${additive.history.map((h) => esc(verLine(h, ""))).join("; ")}</span>` : ""}</p>
      <p class="sm-adst" data-modeled="${st.modeled}" data-mode="${A0.mode}"><b>${esc(st.line)}</b>${st.missing.length ? ` Missing: ${esc(st.missing.join(", "))}.` : ""}</p>
      ${cmp.alt ? `<dl class="sm-keys sm-adcmp"><div class="sm-key"><dt>Demo profile</dt><dd data-cmp="base">${esc(winTxt(cmp.base))}</dd></div><div class="sm-key"><dt>Resort-entered limits</dt><dd data-cmp="alt">${esc(winTxt(cmp.alt))}<span class="sm-kn">Same forecast, only the start and stop limits the crew entered. Not a forecast of output or quality.</span></dd></div></dl>` : ""}
      <details class="sm-crew" data-sub="ex"${openSub.includes("ex") ? " open" : ""}><summary>Two worked examples (illustrative)</summary>
        <p class="sm-note"><b>A. Unverified additive.</b> ${esc(Q.EXAMPLES.unverified.product)}, no crew limits or evidence: <span data-ex="unverified">${esc(ex.unverified.status.line)} The window stays ${esc(winTxt(ex.unverified.base))}.</span></p>
        <p class="sm-note"><b>B. Hypothetical crew-entered limits.</b> ${esc(Q.EXAMPLES.hypothetical.product)}, start ≤ ${Q.EXAMPLES.hypothetical.limits.startWbF}°F and stop &gt; ${Q.EXAMPLES.hypothetical.limits.stopWbF}°F as a crew might enter from its own logs: <span data-ex="hypothetical">demo profile ${esc(winTxt(ex.hypothetical.base))}; with these limits ${esc(winTxt(ex.hypothetical.alt))}.</span> ${winTxt(ex.hypothetical.base) === winTxt(ex.hypothetical.alt) ? `No difference on this forecast: something other than the wet-bulb limits sets this window. On the frozen "humid" sample, where the wet bulb binds: demo profile ${winTxt(humidEx.base)}; with these limits ${winTxt(humidEx.alt)}.` : "Any difference comes only from the entered numbers; this tool adds no lift."}</p></details>
      <details class="sm-crew" data-sub="src"${openSub.includes("src") ? " open" : ""}><summary>Sources and assumptions</summary>
        <div class="sm-scroll"><table class="sm-srct"><thead><tr><th scope="col">Source</th><th scope="col">Supports</th><th scope="col">Does not establish</th></tr></thead>
        <tbody>${Q.SOURCES.map((x) => `<tr><th scope="row"><a href="${esc(x.url)}" rel="noopener" target="_blank">${esc(x.ref)}</a></th><td>${esc(x.supports)}</td><td>${esc(x.not)}</td></tr>`).join("")}</tbody></table></div>
        <p class="sm-note">Validation is a separate step: forecast wet bulb against time-matched resort observations, forecast windows against gun logs and crew decisions, and no-run reasons kept apart from forecast misses. A live pilot involving an additive needs the site's own authorization first.</p></details></details>`;
    const readGuns = () => { const list = equip.current.guns.map((g) => ({ ...g })); el.querySelectorAll("tr[data-gi]").forEach((tr) => { const g = list[+tr.dataset.gi]; tr.querySelectorAll("[data-g]").forEach((i) => { g[i.dataset.g] = i.value; }); }); return list; };
    $("smEqBy").addEventListener("input", (e) => { savedBy = e.target.value; });
    $("smEqAdd").addEventListener("click", () => { const g = readGuns(); g.push({ id: `g${g.length + 1}`, type: "fan" }); equip = { ...equip, current: Q.cleanEquipment({ ...equip.current, guns: g }) }; renderEquip(); });
    $("smEqSave").addEventListener("click", () => { const next = Q.bump(equip.current, Q.cleanEquipment({ ...equip.current, guns: readGuns() }), $("smEqBy").value || "this browser", today());
      equip = { current: next, history: [...equip.history, equip.current].slice(-5) }; saveJSON(EQ_KEY, equip); renderEquip(); $("smEqSave").focus(); });
    $("smAdSave").addEventListener("click", () => { const v = Object.fromEntries([...el.querySelectorAll("[data-a]")].map((i) => [i.dataset.a, i.value]));
      const next = Q.bump(additive.current, Q.cleanAdditive({ ...v, limits: { startWbF: v.startWbF, stopWbF: v.stopWbF } }), $("smEqBy").value || "this browser", today());
      additive = { current: next, history: [...additive.history, additive.current].slice(-5) }; saveJSON(AD_KEY, additive); renderEquip(); $("smAdSave").focus(); });
  }

  function renderProfile() {
    const P = profile, f = (k, label, unit, step = 1, type = "number") => `<label class="sm-field"><span>${label}</span><input class="input" type="${type}"${type === "number" ? ` step="${step}"` : ""} data-k="${k}" value="${P[k]}"> <span class="sm-unit">${unit}</span></label>`;
    $("smProfile").innerHTML = `<details class="sm-prof"><summary>Demo profile <span class="sm-sub">illustrative · start ≤ ${P.startWbF}°F wet bulb, ${hrs(P.setupMin / 60)} setup, clear by ${P.clearBy || "—"}, ${hrs(P.minNetH)} minimum</span></summary>
      <p class="sm-note">Example limits for this demo. Each resort sets its own for its own equipment.</p>
      <div class="sm-fields">${f("startWbF", "Start at or below", "°F wet bulb", 0.5)}${f("stopWbF", "Stop above", "°F wet bulb", 0.5)}${f("requiredHours", "Weather hours needed", "h")}
      ${f("maxWindMph", "Wind up to", "mph")}${f("maxGustMph", "Gusts up to", "mph")}
      ${f("setupMin", "Setup (call-out to guns on)", "min", 15)}${f("teardownMin", "Teardown (guns off to clear)", "min", 15)}
      ${f("clearBy", "Slopes clear by", "local", 1, "time")}${f("minNetH", "Shortest run worth a crew", "h", 0.5)}
      ${f("lanceStartWbF", "Lance guns: start at or below", "°F wet bulb", 0.5)}${f("lanceStopWbF", "Lance guns: stop above", "°F wet bulb", 0.5)}
      ${f("cureMin", "Staging / curing after guns off", "min", 15)}${f("openAt", "Guest opening", "local", 1, "time")}${f("groomMinH", "Shortest groom window", "h", 0.5)}</div>
      <h3 class="sm-h3">Zones <span class="sm-sub">demo, yours to rename</span></h3>
      <div class="sm-zedit">${C.cleanZones(zones).map((z, i) => `<div class="sm-zrow" data-i="${i}"><input class="input" data-z="name" value="${esc(z.name)}" aria-label="Zone name">
        <input class="input" data-z="purpose" value="${esc(z.purpose)}" aria-label="Purpose"><label>Order <input class="input" type="number" min="1" max="99" data-z="priority" value="${z.priority}"></label>
        <label>After <select class="input" data-z="after"><option value="">—</option>${C.cleanZones(zones).filter((x) => x.id !== z.id).map((x) => `<option value="${esc(x.id)}"${x.id === z.after ? " selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label>
        <label>Guns <select class="input" data-z="gun">${C.GUNS.map((g) => `<option${g === z.gun ? " selected" : ""}>${g}</option>`).join("")}</select></label>
        <label>Band <select class="input" data-z="band"><option value="">—</option>${C.BANDS.map((b) => `<option${b === z.band ? " selected" : ""}>${b}</option>`).join("")}</select></label>
        <label>Elevation <input class="input" type="number" step="10" data-z="elevFt" value="${z.elevFt == null ? "" : z.elevFt}" placeholder="ft"></label>
        <label>No wind from <select class="input" data-z="blockFrom"><option value="">—</option>${C.DIRS.map((d) => `<option${d === z.blockFrom ? " selected" : ""}>${d}</option>`).join("")}</select></label></div>`).join("")}</div>
      <button class="btn" type="button" id="smReset">Reset demo profile and zones</button></details>`;
    $("smProfile").querySelectorAll("[data-z]").forEach((i) => i.addEventListener("change", () => { const list = C.cleanZones(zones), r = list[+i.closest(".sm-zrow").dataset.i];
      r[i.dataset.z] = i.value; zones = C.cleanZones(list); saveJSON(ZONES_KEY, zones); render(); $("smProfile").querySelector("details").open = true; }));
    $("smProfile").querySelectorAll("input[data-k]").forEach((i) => i.addEventListener("change", () => { profile = C.cleanProfile({ ...profile, [i.dataset.k]: i.value }); saveProfile(); const open = true; render(); $("smProfile").querySelector("details").open = open; }));
    $("smReset").addEventListener("click", () => { profile = C.cleanProfile(null); saveProfile(); zones = null; saveJSON(ZONES_KEY, null); render(); $("smProfile").querySelector("details").open = true; });
  }
  /* the NOAA path's Data and Pressure paragraphs */
  function noaaData() {
    const i = data.noaaInfo, at = (ms) => esc(fmt(ms, { weekday: "short", hour: "numeric", timeZoneName: "short" }));
    return `NOAA's own model files (the shared point layer; public domain), at ${esc(site.lat.toFixed(3))}, ${esc(site.lon.toFixed(3))}. `
      + `Through ${i.hrrrEnd ? at(i.hrrrEnd) : "48 h"}: HRRR, with wet bulb from its temperature, dew point and surface pressure, and rain, snow, sleet and freezing rain from its own precipitation type (sleet counts as mixed). `
      + (i.nbmEnd ? `After that, to ${at(i.nbmEnd)}: NBM, with wet bulb from its temperature and dew point (pressure below). NBM gives a value every 3 hours here: temperature, dew point and wind for the two hours between are drawn straight from one to the next. Its precipitation is a 3-hour total and is never split into hours: an hour in a dry 3 hours is dry, and an hour in a wet one shows as "type unresolved" (NBM has no precipitation type), never as dry. `
        : `${i.nbmMissingPoint ? "This resort isn't on the NBM point list yet, so there is no NOAA guidance after HRRR." : `NBM wasn't usable (${esc(i.nbmWhy)}), so there is no NOAA guidance after HRRR.`} `)
      + compareText(i)
      + `Nights past the last NOAA hour read "Beyond NOAA guidance". Your Blend recipe isn't used.`
      + (i.ecmwf ? ` Licence: NOAA, public domain; ${esc(window.OpsData.ECMWF_CREDIT)}.` : "") + ` Retrieved ${esc(fmt(Date.parse(data.retrievedAt), { hour: "numeric", minute: "2-digit", timeZoneName: "short" }))}.`;
  }
  /* parity option C: which models' wind directions agreed, hour by hour over the next 72 h, in runs of the same answer */
  function dirAgreeText() {
    const N = window.SnowmakingNoaa, nm = (ids) => { const n = ids.map((id) => N.DIR_NAMES[id] || id); return n.length > 1 ? `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}` : n[0]; };
    /* runs of the same answer (agree, disagree, one model, none, calm); IFS has a direction every 3 h only, so a run lists
       every model that took part in it */
    const kind = (h) => { const n = Object.keys(h.dirModels || {}).length; return h.dirCalm === true ? "calm" : n >= 2 ? (h.dirAgree ? "agree" : "disagree") : n ? "one" : "none"; };
    const hs = data.hours.filter((h) => h.t >= data.now && h.t < data.now + 72 * H), runs = [];
    hs.forEach((h) => { const k = kind(h), r = runs[runs.length - 1], ids = Object.keys(h.dirModels || {});
      if (r && r.k === k && h.t === r.end) { r.end = h.t + H; ids.forEach((id) => r.ids.add(id)); if (h.dirSpreadDeg != null) r.sp = Math.max(r.sp ?? 0, h.dirSpreadDeg); }
      else runs.push({ k, start: h.t, end: h.t + H, ids: new Set(ids), sp: h.dirSpreadDeg ?? null }); });
    const order = (set) => N.DIR_MODELS.filter((id) => set.has(id));
    const txt = (r) => ({ calm: "calm, no direction needed", none: "no direction", one: `one model only (${nm(order(r.ids))}): never agreement`,
      agree: `${nm(order(r.ids))} agree (at most ${r.sp}° from their average)`, disagree: `${nm(order(r.ids))} disagree (up to ${r.sp}° from their average)` })[r.k];
    return `<p data-dir-agree><b>Wind direction.</b> Each hour's direction is the equal-weight average of the directions at that exact hour from ${esc(data.noaaInfo.nbmEnd ? "HRRR (then NBM)" : "HRRR")}, GFS and ECMWF IFS, as the Blend path averages its models. A model counts only with its own value at that hour (never one drawn between its steps) and wind above calm. They agree when none is more than ${N.DIR_AGREE.spreadDeg}° from the average and they mostly point the same way (Blend's rule). A zone's "no wind from" rule reads the agreed direction; one model alone, or models that disagree, leave it to the crew. Next 72 h:</p>
      <ul class="sm-dirlist" data-dir-runs>${runs.map((r) => `<li data-dir-run="${r.k}">${esc(range(r.start, r.end))}: ${esc(txt(r))}</li>`).join("")}</ul>`;
  }
  /* parity S2: GFS and ECMWF IFS compare with the screen (models table, run board), never feed its hours */
  function compareText(i) {
    /* GFS and IFS run 2 weeks ahead: the date as well as the weekday, so "to Tue" is never read as this Tuesday */
    const at = (ms) => esc(fmt(ms, { weekday: "short", month: "short", day: "numeric", hour: "numeric", timeZoneName: "short" }));
    const c = i.compare || {}, used = Object.values(c).filter((x) => x.end), not = Object.values(c).filter((x) => !x.end);
    return (used.length ? `For comparison only, not in these hours: ${used.map((x) => `${esc(x.name)} (to ${at(x.end)})`).join(" and ")}, each with wet bulb from its temperature and dew point at the standard-atmosphere pressure (below); they appear in the per-model timing and the run board's "models differ". ` : "")
      + (not.length ? `Not compared: ${not.map((x) => `${esc(x.name)} (${x.missingPoint ? "this resort isn't on its point list yet" : esc(x.why)})`).join("; ")}. ` : "");
  }
  function noaaPressure() {
    const i = data.noaaInfo;
    return `HRRR hours use HRRR's own surface pressure. ${i.nbmEnd ? `NBM carries no pressure, so NBM hours use the standard atmosphere ${i.elevSource === "site" ? `at ${esc(i.elevFt.toLocaleString("en-US"))} ft (${Math.round(i.pressureHpa)} hPa), the USGS 3DEP elevation at the forecast point (it may be the base area: about 1 hPa less per 8 m higher up)` : i.pressureHpa != null ? `at about ${esc(i.elevFt.toLocaleString("en-US"))} ft (${Math.round(i.pressureHpa)} hPa): the height HRRR's median surface pressure here corresponds to, so it is HRRR's pressure carried forward, this week's weather included` : "(height unknown)"}. Weather moves real pressure by a few hPa to about 30 hPa.` : "No standard-atmosphere hours: NBM isn't in use here."}` + (Object.values(i.compare || {}).some((x) => x.end) ? ` ${Object.values(i.compare).filter((x) => x.end).map((x) => esc(x.name)).join(" and ")}, compared only, ${i.pressureHpa != null ? `use the same standard-atmosphere pressure (${Math.round(i.pressureHpa)} hPa)` : "have no pressure (height unknown), so no wet bulb"}.` : "");
  }
  /* paired-input coverage over the next 72 h (BlendPath trace): the sources used, the least recipe temperature weight retained,
     and heavy drops (a source with 25%+ of that weight missing its dew point) */
  function retained() {
    const hs = ((data.trace && data.trace.hours) || []).filter((h) => h.ms >= data.now && h.ms < data.now + 72 * H); if (!hs.length) return "";
    const nm = (id) => ((data.fb && data.fb.sources[id]) || {}).name || (data.srcNames || {})[id] || id, used = [...new Set(hs.flatMap((h) => Object.keys(h.weights || {})))].map(nm);
    const rw = hs.map((h) => h.retainedWeight).filter(Number.isFinite), heavy = hs.filter((h) => h.heavyDrop), who = [...new Set(heavy.flatMap((h) => h.heavyDropped || []))].map(nm);
    const noTd = new Set((data.trace && data.trace.noDewPoint) || []); // BlendPath: a source whose feed has no dew point value at all (e.g. RRFS)
    const dropped = [...new Set(hs.flatMap((h) => h.dropped || []))].map((id) => (noTd.has(id) ? `${nm(id)} (no dew point)` : nm(id))), ren = hs.filter((h) => h.renormalized).length;
    return ` Sources with paired inputs: ${esc(used.join(", "))}.${rw.length ? ` At least ${Math.round(Math.min(...rw) * 100)}% of the recipe's temperature weight kept a paired dew point.` : ""}` +
      (dropped.length ? ` Weighted but without paired inputs: ${esc(dropped.join(", "))}; weights renormalized in ${ren} of ${hs.length} h.` : "") +
      (heavy.length ? ` Heavy drop (25%+ of the weight): ${esc(who.join(", "))} for ${heavy.length} h.` : "");
  }
  /* the wet-bulb change for a 30 hPa pressure error, largest in the usable window (or the next 24 h) */
  function pressureBand(u) {
    const a = u && u.usable ? u.usable.net.start : data.now, b = u && u.usable ? u.usable.net.end : data.now + 24 * H;
    const v = data.hours.filter((h) => h.t >= a - H && h.t < b && Number.isFinite(h.wbPressureBandF)).map((h) => h.wbPressureBandF);
    return v.length ? Math.max(...v) : null;
  }
  function renderDetails() {
    const m = data.meta || {}, run = (k, label) => (m[k] && m[k].lastRunInit ? `${label} run ${fmt(Date.parse(m[k].lastRunInit), { hour: "numeric", timeZoneName: "short" })} (${ago(m[k].lastRunInit)})` : `${label} run time unknown`);
    const runs = () => { const xs = Object.entries(m).filter(([, v]) => v && v.lastRunInit).sort((a, b) => Date.parse(a[1].lastRunInit) - Date.parse(b[1].lastRunInit));
      return xs.length ? `oldest run ${fmt(Date.parse(xs[0][1].lastRunInit), { hour: "numeric", timeZoneName: "short" })} (${ago(xs[0][1].lastRunInit)})` : "run times unknown"; };
    $("smSource").textContent = (!data.live ? `Frozen sample: ${data.caseTitle}. Not a forecast.` : isRegion ? (data.native ? `NOAA HRRR, read directly, not your Blend · run ${fmt(Date.parse(data.cycle), { hour: "numeric", timeZoneName: "short" })} (${ago(data.cycle)})` : `Open-Meteo GFS, not your Blend · ${run("hrrr", "HRRR")} · ${run("gfs", "GFS")}`) : data.noaa ? `NOAA HRRR${data.noaaInfo.nbmEnd ? " then NBM" : ""}, read directly, not your Blend · HRRR run ${fmt(Date.parse(data.noaaInfo.hrrrCycle), { hour: "numeric", timeZoneName: "short" })} (${ago(data.noaaInfo.hrrrCycle)})${data.noaaInfo.nbmCycle ? ` · NBM run ${fmt(Date.parse(data.noaaInfo.nbmCycle), { hour: "numeric", timeZoneName: "short" })} (${ago(data.noaaInfo.nbmCycle)})` : ""}` : `Snowmaking wet-bulb blend · your Blend recipe (${data.recipe ? data.recipe.label : "recipe"}) · ${runs()}`) + ` · times ${zone(data.now || Date.now())}`;
    $("smDetails").innerHTML = `<details><summary>Details</summary>
      <p><b>Data.</b> ${isRegion ? (data.live && data.native ? `NOAA's HRRR model, read from NOAA's own files (the shared point layer), for ${data.cells} cells on a 1° grid (37–46° N, 80–88° W) plus the two demo points; each cell is scored at its centre for tonight, 6 PM – 9 AM. Wet bulb from HRRR's temperature, dew point and surface pressure; rain, snow, sleet and freezing rain from HRRR's own precipitation type (sleet counts as mixed). Retrieved ${esc(fmt(Date.parse(data.retrievedAt), { hour: "numeric", minute: "2-digit", timeZoneName: "short" }))}.`
        : data.live ? `${data.nativeWhy ? `NOAA's HRRR file for this map wasn't usable (${esc(data.nativeWhy)}), so: ` : ""}Open-Meteo NOAA GFS seamless, one request for ${data.cells} cells on a 1° grid (37–46° N, 80–88° W) plus the two demo points; each cell is scored at its centre for tonight, 6 PM – 9 AM. Retrieved ${esc(fmt(Date.parse(data.retrievedAt), { hour: "numeric", minute: "2-digit", timeZoneName: "short" }))}.` : "Synthetic regional sample for review.")
        : data.live && data.noaa ? noaaData()
        : data.live ? `${data.noaaWhy ? `NOAA's point files weren't usable here (${esc(data.noaaWhy)}), so: ` : ""}The shared Model Blend path: your Blend recipe (${esc(data.recipe ? data.recipe.label : "")}) with its near and far weights, read-only, the same requests as the Blend page, at ${esc(site.lat.toFixed(3))}, ${esc(site.lon.toFixed(3))}. Each model's wet bulb comes from its own temperature and dew point, then the weights are applied${data.trace && data.trace.mixChanges && data.trace.mixChanges.length ? `; the model mix changes ${data.trace.mixChanges.length}×` : ""}. Ensembles are not in the wet bulb.${retained()} Blend has no rain field, so precipitation without snowfall shows as "type unresolved" and never as dry. Retrieved ${esc(fmt(Date.parse(data.retrievedAt), { hour: "numeric", minute: "2-digit", timeZoneName: "short" }))}.` : "Synthetic frozen case for review."}</p>
      ${data.live ? `<p data-hourconv><b>Hours.</b> Each hour runs from its start time. ${data.noaa ? "NOAA" : isRegion && data.native ? "HRRR" : "Open-Meteo"} reports rain and snow for the hour ending at a time, so they are moved back one hour here.</p>` : ""}
      ${modelTable}
      <p><b>Usable time.</b> The weather window minus setup, then cut at the clear-by time and minus teardown. A window shorter than the minimum is "shortened" and the next one is shown. A window already under way counts from now.</p>
      <p><b>Surface plan.</b> Guns off is the end of the usable window. A groom window is offered only from guns off plus staging/curing to the guest opening, when it is long enough, dry and every hour has data. Rain is liquid precipitation in the next 30 h (Blend has no rain field, so precipitation with a wet bulb above freezing counts). "Inspect from" is the first dry hour with the air at or below freezing: a forecast hint, not a surface check.</p>
      <p><b>Wet bulb.</b> ${esc(C.METHOD)}</p>
      ${data.live && data.noaa ? dirAgreeText() : ""}
      ${data.live && data.noaa ? `<p data-pressure><b>Pressure.</b> ${noaaPressure()}${lastBand != null ? ` For the ${lastUsable ? "usable window" : "next 24 h"} here, a 30 hPa error would move the wet bulb up to ${lastBand.toFixed(2)} °F.` : ""}</p>` : ""}
      ${data.live && !data.noaa && window.BlendPath && !isRegion ? `<p data-pressure><b>Pressure.</b> ${esc(window.BlendPath.PRESSURE_METHOD)}${lastBand != null ? ` For the ${lastUsable ? "usable window" : "next 24 h"} here: up to ${lastBand.toFixed(2)} °F.` : ""}</p>` : ""}
      <p><b>Status.</b> Favorable: wet bulb at or below the start limit, wind and gusts within limits, no rain or mixed precipitation. Marginal: wet bulb between the start and stop limits, or wind, gusts, rain or mixed precipitation over the limits. Too warm: wet bulb above the stop limit. Data unavailable: an input is missing.</p>
      <p><b>Run.</b> Starts on a Favorable hour and continues through hours below the stop limit. Any warm, windy, wet or missing hour ends it. Runs can cross midnight.</p>
      <p><b>Limits.</b> Forecast suitability only. It is not the crew's decision, and it doesn't estimate snow made or depth. No observations are scored yet.</p></details>`;
  }

  /* ---------- start ---------- */
  async function start() {
    $("smSite").textContent = `${site.name}, ${site.state}`;
    if (isRegion) { ["smHead", "smSurface", "smZones", "smHandoff", "smNights", "smTimeline", "smEquip"].forEach((id) => { $(id).hidden = true; }); document.querySelector(".sm-decide").hidden = true; $("smRegion").hidden = false;
      document.querySelector(".sm-site .sm-sub").textContent = "tonight's best run per grid cell"; }
    /* the tabs keep a frozen case, and the explicit private opt-in (so it never switches off silently); a copied link keeps neither */
    $("smSites").innerHTML = [...SITES, REGION].map((x) => `<a class="sm-tab" href="?site=${x.id}${caseId ? "&case=" + encodeURIComponent(caseId) : ""}${window.SnowmakingRegion.personalOptIn() ? "&data=personal" : ""}"${x.id === site.id ? ' aria-current="page"' : ""} data-site="${x.id}">${esc(x.short)}</a>`).join("");
    if (isRegion) $("smAddEv").hidden = true; else $("smAddEv").addEventListener("click", () => openForm(null));
    /* share: the same view (resort, or the frozen sample) as a link; nothing else is carried */
    $("smCopy").addEventListener("click", async () => { const u = new URL(location.href); u.search = ""; u.searchParams.set("site", site.id); if (caseId) u.searchParams.set("case", caseId);
      let ok = false; try { await navigator.clipboard.writeText(u.href); ok = true; } catch (e) { /* clipboard refused */ }
      $("smCopyMsg").textContent = ok ? "Link copied" : u.href; $("smCopy").dataset.link = u.href; });
    $("smSites").querySelectorAll("a").forEach((a) => a.addEventListener("click", () => { try { localStorage.setItem(SITE_KEY, a.dataset.site); } catch (e) { /* none */ } }));
    try { data = isRegion ? await window.SnowmakingRegion.load({ sites: SITES, caseId }) : caseId ? loadCase(caseId) : await loadLive(); render(); }
    catch (e) {
      if (isRegion) { $("smRegion").innerHTML = `<h2 class="sm-h">Tonight across the region</h2><p class="sm-when">Forecast unavailable</p><p class="sm-limit">${esc(String(e.message || e).replace(/\.+$/, ""))}. Try again later.</p>`;
        document.body.dataset.ready = "error"; return; }
      $("smHead").innerHTML = `<p class="sm-kicker">Next usable window ${pill("unavailable")}</p><p class="sm-when sm-state">Forecast unavailable</p><p class="sm-limit" data-state="error">The forecast couldn't be loaded. Try again in a few minutes.</p>
        <details class="sm-crew sm-why"><summary>What failed</summary><p class="sm-note" data-error>${esc(String(e.message || e).replace(/\.+$/, ""))}.</p></details>`;
      ["smSurface", "smZones", "smModels", "smNights", "smTimeline", "smHandoff", "smDetails", "smEquip"].forEach((id) => { $(id).hidden = true; }); $("smAddEv").hidden = true; $("smEvForm").hidden = true;
      $("smSource").textContent = "No forecast loaded."; renderProfile();
      document.body.dataset.ready = "error";
    }
  }
  start();
})();
