/* Snowmaking Outlook page (prototype, forecast-ops #223): one resort screen. Live data from Open-Meteo (NOAA GFS seamless,
   which uses HRRR for the first two days; ECMWF IFS for the nights 4-7 spread), or a frozen case with ?case=<id>.
   Forecast suitability against an editable demo profile only: no crew decisions, snow volume or equipment. */
(function () {
  "use strict";
  const C = window.SnowmakingCore, K = window.SnowmakingCases, D = window.OpsData;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const H = C.H;
  /* public demo locations: approximate base-area coordinates, no affiliation */
  /* coordinates from OpenStreetMap features (tests/fixtures/snowmaking/sites.json, ws2) */
  const SITES = [{ id: "perfect-north", name: "Perfect North Slopes area", short: "Perfect North", state: "IN", lat: 39.14717, lon: -84.88726, tz: "America/New_York" },
    { id: "snow-trails", name: "Snow Trails area", short: "Snow Trails", state: "OH", lat: 40.67253, lon: -82.50079, tz: "America/New_York" }];
  const SITE_KEY = "snowmaking_site_v1";
  const STATUS = { favorable: "Favorable", marginal: "Marginal", tooWarm: "Too warm", unavailable: "Data unavailable" };
  const SHORT = { favorable: "Fav", marginal: "Marg", tooWarm: "Warm", unavailable: "n/a" };
  const PROFILE_KEY = "snowmaking_profile_v1";
  const q = new URLSearchParams(location.search), caseId = q.get("case");
  const savedSite = (() => { try { return localStorage.getItem(SITE_KEY); } catch (e) { return null; } })();
  const REGION = { id: "region", name: "Region", short: "Region", state: "IN · OH · KY · MI", tz: "America/New_York" };
  const pick = q.get("site") || savedSite, isRegion = pick === "region";
  const site = isRegion ? REGION : SITES.find((x) => x.id === pick) || SITES[0], tz = site.tz;
  let data = null, profile = loadProfile();

  function loadProfile() { try { return C.cleanProfile(JSON.parse(localStorage.getItem(PROFILE_KEY) || "null")); } catch (e) { return C.cleanProfile(null); } }
  function saveProfile() { try { localStorage.setItem(PROFILE_KEY, JSON.stringify(profile)); } catch (e) { /* private mode */ } }

  const fmt = (t, o) => new Intl.DateTimeFormat("en-US", { timeZone: tz, ...o }).format(new Date(t));
  const hourTxt = (t) => fmt(t, { hour: "numeric" }).replace(" ", "\u202f");
  const dayTxt = (t) => fmt(t, { weekday: "short", month: "short", day: "numeric" });
  const zone = (t) => fmt(t, { timeZoneName: "short" }).split(" ").pop();
  const ago = (iso) => { if (!iso) return "run time unknown"; const h = (Date.now() - Date.parse(iso)) / H; return h < 1 ? "under 1 h old" : `${Math.round(h)} h old`; };

  /* ---------- data ---------- */
  const VARS = ["temperature_2m", "relative_humidity_2m", "surface_pressure", "wind_speed_10m", "wind_gusts_10m", "wind_direction_10m", "precipitation", "rain", "showers", "snowfall", "weather_code"];
  const MODELS = ["gfs_seamless", "ecmwf_ifs025"];
  function hoursFrom(j, model) {
    const h = j.hourly || {}, get = (v) => h[v + "_" + model] || (model === MODELS[0] ? h[v] : null) || [];
    return (h.time || []).map((t, i) => ({ t: t * 1000, tempF: get("temperature_2m")[i], rh: get("relative_humidity_2m")[i], pressureHpa: get("surface_pressure")[i],
      windMph: get("wind_speed_10m")[i], gustMph: get("wind_gusts_10m")[i], dirDeg: get("wind_direction_10m")[i], precipIn: get("precipitation")[i],
      rainIn: get("rain")[i], showersIn: get("showers")[i], snowIn: get("snowfall")[i], code: get("weather_code")[i] }))
      .map((x) => { for (const k of Object.keys(x)) if (x[k] === null || x[k] === undefined) x[k] = k === "t" ? x[k] : null; return x; });
  }
  async function loadLive() {
    const url = "https://api.open-meteo.com/v1/forecast?" + new URLSearchParams({ latitude: site.lat, longitude: site.lon, hourly: VARS.join(","),
      models: MODELS.join(","), temperature_unit: "fahrenheit", wind_speed_unit: "mph", precipitation_unit: "inch", timezone: "GMT", timeformat: "unixtime", forecast_days: 8 });
    const [j, meta] = await Promise.all([D.getJSON(url, 15), D.loadModelMeta({ hrrr: "ncep_hrrr_conus", gfs: "ncep_gfs013", ecmwf: "ecmwf_ifs025" }).catch(() => ({}))]);
    if (!j || !j.hourly) throw new Error((j && j.reason) || "no hourly data");
    const now = Math.floor(Date.now() / H) * H, primary = hoursFrom(j, MODELS[0]).filter((x) => x.t >= now);
    return { now, hours: primary, models: Object.fromEntries(MODELS.map((m) => [m, hoursFrom(j, m).filter((x) => x.t >= now)])), meta,
      elevationFt: Number.isFinite(j.elevation) ? Math.round(j.elevation * 3.28084) : null, retrievedAt: j.__retrievedAt || new Date().toISOString(), live: true };
  }
  function loadCase(id) {
    const c = K.CASES[id]; if (!c) throw new Error("unknown case " + id);
    const fb = C.fromBlend(K.blendInput(id)); // the frozen stand-in for the shared Blend path (BlendPath.wetBulbInputs shape)
    return { now: K.NOW, hours: fb.blend, fb, models: c.models, meta: {}, elevationFt: null, live: false, caseTitle: c.title };
  }

  /* ---------- render ---------- */
  function render() {
    if (isRegion) {
      window.SnowmakingRegion.render({ data, profile, tz, sites: SITES }).then(() => { document.body.dataset.ready = "1"; });
      renderProfile(); renderDetails(); return;
    }
    const cl = C.classify(data.hours, profile), u = C.nextUsable(cl, profile, { now: data.now, horizonH: 72, tz }), w = u.gross;
    const ns = C.nights(cl, profile, { tz, now: data.now, count: 7, models: data.models });
    renderHead(w, u); renderSurface(C.surfacePlan(cl, profile, { now: data.now, tz, usable: u.usable }), u); renderModels(data.fb ? C.compareWindows(data.fb, profile, { now: data.now, horizonH: 72 }) : null); renderNights(ns); renderTimeline(cl, u.usable ? { found: true, start: u.usable.run.start, end: u.usable.run.end } : u.first ? { found: true, start: u.first.run.start, end: u.first.run.end } : w); renderProfile(); renderDetails();
    document.body.dataset.ready = "1";
  }
  const pill = (s) => `<span class="sm-pill sm-${s}">${STATUS[s]}</span>`;
  /* blended run next to each model's own run: one line by default, the table on demand */
  let modelTable = "";
  function renderModels(cw) {
    const el = $("smModels"); modelTable = ""; if (!cw) { el.hidden = true; return; } el.hidden = false;
    const span = (a, b) => (a === b ? hourTxt(a) : `${hourTxt(a)} – ${hourTxt(b)}`), names = Object.values(cw.per).map((w) => w.name);
    let line;
    if (cw.agree) line = `Models agree within 1 h (${names.join(", ")})`;
    else if (cw.spread) line = `Models differ: start ${span(cw.spread.start.min, cw.spread.start.max)}, end ${span(cw.spread.end.min, cw.spread.end.max)}, ${cw.spread.hours.min === cw.spread.hours.max ? cw.spread.hours.min : cw.spread.hours.min + "–" + cw.spread.hours.max} h`;
    else if (Object.values(cw.per).every((w) => !w.found)) line = cw.missing === names.length ? "No model data" : "No model shows a qualifying run";
    else line = `Only ${Object.values(cw.per).filter((w) => w.found).map((w) => w.name).join(", ")} shows a run`;
    const row = (label, w) => `<tr><th scope="row">${esc(label)}</th><td>${w.missing ? "No data" : w.found ? `${esc(dayTxt(w.start))} ${esc(span(w.start, w.end))}` : "No run"}</td>
      <td>${w.missing ? "–" : w.found ? w.hours + " h" : `0 h${w.longest ? ` (longest ${w.longest} h)` : ""}`}</td></tr>`;
    el.innerHTML = `<p class="sm-mline${cw.agree ? "" : " sm-mdiff"}" data-models="${cw.agree ? "agree" : cw.spread ? "differ" : "other"}">${esc(line)}</p>
      ${cw.hidden ? `<p class="sm-mwarn" data-hidden>The blended run is longer than any single model's. Treat its edges with care.</p>` : ""}
`;
    modelTable = `<div class="sm-mcomp"><p><b>Per-model timing.</b> Each model's own wet bulb, the same profile, the same run rules.</p><table class="sm-mtable"><thead><tr><th></th><th scope="col">Run</th><th scope="col">Length</th></tr></thead>
      <tbody>${row("Blend", cw.blend)}${Object.values(cw.per).map((w) => row(w.name, w)).join("")}</tbody></table>
      <p class="sm-note">Agreement between models is not a probability. Weather hours, before setup and clear-by.</p></div>`;
  }
  const tm = (t) => fmt(t, { hour: "numeric", minute: "2-digit" }).replace(":00", "").replace(" ", "\u202f");
  const range = (a, b) => `${dayTxt(a)} · ${tm(a)} – ${fmt(a, { day: "numeric" }) === fmt(b, { day: "numeric" }) ? "" : dayTxt(b) + " "}${tm(b)} ${zone(a)}`;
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
      const a = sp.after, g = a.groom ? `candidate groom ${tm(a.groom.start)} – ${tm(a.groom.end)} opening` : a.why === "rain" ? "no groom window before the rain" : a.why === "data" ? "groom window unknown (forecast data missing)" : `no time to groom before the ${tm(a.openAt)} opening`;
      lines.push(`<p data-surface="after" data-groom="${a.groom ? "candidate" : a.why}"><b>After the run</b> · guns off ${esc(tm(a.gunsOff))} · ${esc(g)}</p>`);
    }
    if (sp.rain) {
      const r = sp.rain, amt = r.range ? `${r.range.min}–${r.range.max} in` : `${r.totalIn} in`;
      lines.push(`<p data-surface="rain"${r.conflict ? " data-conflict" : ""}><b>Rain</b> · ${esc(dayTxt(r.start))} ${esc(tm(r.start))} – ${esc(tm(r.end))}, heaviest ${esc(tm(r.heaviest))}, ${esc(amt)} · above freezing ${r.hoursAboveFreezing} h${r.missing ? " · some hours missing" : ""}</p>`);
      lines.push(`<p data-surface="post" data-inspect="${r.inspectFrom ? "candidate" : r.inspectWhy}"><b>After rain</b> · ${r.inspectFrom ? `inspect from ${esc(tm(r.inspectFrom))} if it refreezes` : r.inspectWhy === "data" ? "inspection time unknown (data missing)" : "no refreeze in the next day"}${r.topUp ? ` · top-up ${esc(dayTxt(r.topUp.start))} ${esc(tm(r.topUp.start))}` : ""}</p>`);
    } else lines.push(`<p data-surface="dry"><b>${sp.dryUnknown ? "Rain unknown" : "Dry"}</b> · ${sp.dryUnknown ? "forecast data missing" : `no rain through ${esc(dayTxt(sp.horizonEnd))} ${esc(tm(sp.horizonEnd))}`}${sp.thawHours ? ` · above freezing ${sp.thawHours} h` : ""}</p>`);
    const markRow = (grp, label) => `<div class="sm-marks" role="group" aria-label="${label}"><span>${label}</span>${Object.entries(MARKS[grp]).map(([k, v]) => `<button type="button" class="sm-mark" data-grp="${grp}" data-mark="${k}" aria-pressed="${mine[grp] === k}">${v}</button>`).join("")}</div>`;
    const status = ["after", "rain"].filter((g) => mine[g]).map((g) => MARKS[g][mine[g]]).join(" · ");
    el.innerHTML = `<h2 class="sm-h">Surface plan <span class="sm-sub">forecast only</span></h2>${lines.join("")}
      <details class="sm-crew"><summary data-crew="${status ? "marked" : "none"}">${status ? `Crew: ${esc(status)} (this device)` : "Not confirmed by crew"}</summary>
      ${sp.after ? markRow("after", "After the run") : ""}${sp.rain ? markRow("rain", "Rain") : ""}
      <p class="sm-note">Marks stay on this device. The forecast never confirms the surface; an air temperature below freezing does not mean the snow has refrozen.</p></details>`;
    el.querySelectorAll(".sm-mark").forEach((b) => b.addEventListener("click", () => {
      const all = readMarks(), cur = all[key] || {}; cur[b.dataset.grp] = cur[b.dataset.grp] === b.dataset.mark ? undefined : b.dataset.mark; cur.at = new Date().toISOString(); all[key] = cur;
      try { localStorage.setItem(MARKS_KEY, JSON.stringify(all)); } catch (e) { /* private mode */ }
      renderSurface(sp, u); $("smSurface").querySelector(".sm-crew").open = true; }));
  }
  function renderHead(w, u) {
    const el = $("smHead"), P = profile;
    if (u.usable) {
      const n = u.usable.net, r = u.usable.run; // rain and thaw after the run: the Surface plan below
      const sk = u.skipped && u.skipped.net;
      el.innerHTML = `<p class="sm-kicker">Next usable window ${pill("favorable")}${n.underway ? ' <span class="sm-tagline" data-underway>Underway</span>' : ""}</p>
        <p class="sm-when" data-window-start="${n.start}" data-window-end="${n.end}">${esc(range(n.start, n.end))}</p>
        <p class="sm-facts"><b data-net-hours="${n.hours}">${hrs(n.hours)} usable</b> · weather window ${esc(tm(r.start))} – ${esc(tm(r.end))} (<span data-hours>${r.hours}</span> h)</p>
        <p class="sm-limit" data-state="${n.state}" data-limit="${r.endReason}">${esc(cutLine(n))}${n.clearAt ? "" : `${cutLine(n) ? ". " : ""}Weather ends: ${esc(C.REASON_TEXT[r.endReason])}`}</p>
        ${sk ? `<p class="sm-skip" data-skipped="${sk.state}">Earlier ${esc(dayTxt(sk.grossStart))} ${esc(tm(sk.grossStart))} – ${esc(tm(sk.grossEnd))}: ${sk.grossHours} cold hours, ${sk.state === "none" ? "none" : "only " + hrs(sk.hours)} usable (needs ${hrs(sk.minNetH)}).</p>` : ""}
`;
    } else if (u.first) {
      const n = u.first.net;
      el.innerHTML = `<p class="sm-kicker">Next 72 hours ${pill("marginal")}</p>
        <p class="sm-when">No usable window of ${hrs(n.minNetH)}+</p>
        <p class="sm-limit" data-state="${n.state}" data-limit="short">Best: ${esc(dayTxt(n.grossStart))} ${esc(tm(n.grossStart))} – ${esc(tm(n.grossEnd))}, ${n.grossHours} cold hours, ${n.state === "none" ? "none" : "only " + hrs(n.hours)} usable. ${esc(cutLine(n))}.</p>`;
    } else {
      const why = w.limitedBy === "short" ? `${C.REASON_TEXT.short} (longest ${w.longest.hours} h, needs ${P.requiredHours})`
        : w.limitedBy === "data" ? "forecast data unavailable" : C.REASON_TEXT[w.limitedBy] || w.limitedBy;
      const st = w.limitedBy === "data" ? "unavailable" : w.limitedBy === "wb" || w.limitedBy === "short" || w.limitedBy === "wind" || w.limitedBy === "rain" ? "marginal" : "tooWarm";
      el.innerHTML = `<p class="sm-kicker">Next 72 hours ${pill(st)}</p>
        <p class="sm-when">No weather window of ${P.requiredHours}+ hours</p>
        <p class="sm-limit" data-state="${w.limitedBy === "data" ? "missing" : "noWindow"}" data-limit="${w.limitedBy}">Limited by: ${esc(why)}</p>
        ${w.coldest ? `<p class="sm-facts">Coldest wet bulb ${Math.round(w.coldest.wbF)}°F, ${esc(dayTxt(w.coldest.t))} ${esc(hourTxt(w.coldest.t))}</p>` : ""}`;
    }
  }

  function renderNights(ns) {
    $("smNights").innerHTML = `<h2 class="sm-h">Next 7 nights <span class="sm-sub">6 PM – 9 AM</span></h2><ol class="sm-nights">${ns.map((n) => {
      const t = Date.parse(n.date + "T17:00:00Z"), label = n.n === 1 ? "Tonight" : new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" }).format(new Date(t));
      const note = n.status === "favorable" ? `${n.longest} h run` : n.minWbF != null ? `min ${Math.round(n.minWbF)}°F` : "no data";
      const flags = [n.rain ? "rain" : "", n.wind ? "wind" : "", n.disagree ? "models differ" : ""].filter(Boolean);
      return `<li class="sm-night sm-${n.status}${n.outlook ? " sm-outlook" : ""}" data-night="${n.date}" data-status="${n.status}">
        <span class="sm-nd">${esc(label)}</span><span class="sm-ns">${STATUS[n.status]}</span><span class="sm-nn">${esc(note)}</span>
        ${flags.length ? `<span class="sm-nf">${esc(flags.join(" · "))}</span>` : ""}</li>`; }).join("")}</ol>
      <p class="sm-note">Nights 4–7: planning outlook, wider timing uncertainty.</p>`;
  }
  function renderTimeline(cl, w) {
    const span = cl.filter((c) => c.t >= data.now && c.t < data.now + 72 * H);
    const inWin = (c) => w.found && c.t >= w.start && c.t < w.end;
    const days = []; span.forEach((c) => { const d = dayTxt(c.t); if (!days.length || days[days.length - 1].d !== d) days.push({ d, n: 0 }); days[days.length - 1].n++; });
    const cell = (c, body, cls = "") => `<td class="${cls}${inWin(c) ? " sm-in" : ""}">${body}</td>`;
    const src = (c) => (!data.live ? "sample" : c.t - data.now < 48 * H ? "HRRR" : "GFS");
    const rows = [
      ["Status", (c) => cell(c, `<span class="sm-cell sm-${c.status}" title="${STATUS[c.status]}${c.reasons.length && c.status !== "tooWarm" ? ": " + c.reasons.join(", ") : ""}">${SHORT[c.status]}</span>`, "sm-st")],
      ["Wet bulb °F", (c) => cell(c, Number.isFinite(c.wbF) ? Math.round(c.wbF) : "–")],
      ["Wind / gust mph", (c) => cell(c, Number.isFinite(c.windMph) ? `${Math.round(c.windMph)}/${Math.round(c.gustMph)}` : "–", c.reasons.includes("wind") ? "sm-flag" : "")],
      ["Precip", (c) => cell(c, c.precip === "none" ? "" : c.precip === "snow" ? "snow" : c.precip, c.reasons.includes("rain") ? "sm-flag" : "")],
      ["Source", (c) => cell(c, src(c), "sm-src")],
    ];
    const gaps = []; for (let i = 1; i < span.length; i++) if (span[i].t - span[i - 1].t > H * 1.01) gaps.push(span[i - 1].t);
    $("smTimeline").innerHTML = `<h2 class="sm-h">Next 72 hours <span class="sm-sub">hourly, ${esc(zone(data.now))}</span></h2>
      ${gaps.length ? `<p class="sm-note sm-gapnote" data-gaps="${gaps.length}">Some hours are missing from the forecast; they count as unavailable and break a run.</p>` : ""}
      <p class="sm-swipe" aria-hidden="true">Swipe for more hours →</p>
      <div class="sm-scroll" tabindex="0" role="region" aria-label="Next 72 hours, hour by hour"><table class="sm-tl">
      <thead><tr><th scope="col" class="sm-rh"></th>${days.map((d) => `<th scope="colgroup" colspan="${d.n}" class="sm-day">${esc(d.d)}</th>`).join("")}</tr>
      <tr><th scope="row" class="sm-rh">Hour</th>${span.map((c) => `<th scope="col" class="${inWin(c) ? "sm-in" : ""}">${esc(hourTxt(c.t))}</th>`).join("")}</tr></thead>
      <tbody>${rows.map(([label, f]) => `<tr><th scope="row" class="sm-rh">${label}</th>${span.map(f).join("")}</tr>`).join("")}</tbody></table></div>
      <p class="sm-legend">${Object.keys(STATUS).map((s) => `<span><span class="sm-cell sm-${s}">${SHORT[s]}</span> ${STATUS[s]}</span>`).join("")}</p>`;
  }
  function renderProfile() {
    const P = profile, f = (k, label, unit, step = 1, type = "number") => `<label class="sm-field"><span>${label}</span><input class="input" type="${type}"${type === "number" ? ` step="${step}"` : ""} data-k="${k}" value="${P[k]}"> <span class="sm-unit">${unit}</span></label>`;
    $("smProfile").innerHTML = `<details class="sm-prof"><summary>Demo profile <span class="sm-sub">illustrative · start ≤ ${P.startWbF}°F wet bulb, ${hrs(P.setupMin / 60)} setup, clear by ${P.clearBy || "—"}, ${hrs(P.minNetH)} minimum</span></summary>
      <p class="sm-note">Example limits for this demo. Each resort sets its own for its own equipment.</p>
      <div class="sm-fields">${f("startWbF", "Start at or below", "°F wet bulb", 0.5)}${f("stopWbF", "Stop above", "°F wet bulb", 0.5)}${f("requiredHours", "Weather hours needed", "h")}
      ${f("maxWindMph", "Wind up to", "mph")}${f("maxGustMph", "Gusts up to", "mph")}
      ${f("setupMin", "Setup (call-out to guns on)", "min", 15)}${f("teardownMin", "Teardown (guns off to clear)", "min", 15)}
      ${f("clearBy", "Slopes clear by", "local", 1, "time")}${f("minNetH", "Shortest run worth a crew", "h", 0.5)}
      ${f("cureMin", "Staging / curing after guns off", "min", 15)}${f("openAt", "Guest opening", "local", 1, "time")}${f("groomMinH", "Shortest groom window", "h", 0.5)}</div>
      <button class="btn" type="button" id="smReset">Reset demo profile</button></details>`;
    $("smProfile").querySelectorAll("input").forEach((i) => i.addEventListener("change", () => { profile = C.cleanProfile({ ...profile, [i.dataset.k]: i.value }); saveProfile(); const open = true; render(); $("smProfile").querySelector("details").open = open; }));
    $("smReset").addEventListener("click", () => { profile = C.cleanProfile(null); saveProfile(); render(); $("smProfile").querySelector("details").open = true; });
  }
  function renderDetails() {
    const m = data.meta || {}, run = (k, label) => (m[k] && m[k].lastRunInit ? `${label} run ${fmt(Date.parse(m[k].lastRunInit), { hour: "numeric", timeZoneName: "short" })} (${ago(m[k].lastRunInit)})` : `${label} run time unknown`);
    $("smSource").textContent = data.live ? `${run("hrrr", "HRRR")} · ${run("gfs", "GFS")}` : `Frozen sample: ${data.caseTitle}. Not a forecast.`;
    $("smDetails").innerHTML = `<details><summary>Details</summary>
      <p><b>Data.</b> ${isRegion ? (data.live ? `Open-Meteo NOAA GFS seamless, one request for ${data.cells} cells on a 1° grid (37–46° N, 80–88° W) plus the two demo points; each cell is scored at its centre for tonight, 6 PM – 9 AM. Retrieved ${esc(fmt(Date.parse(data.retrievedAt), { hour: "numeric", minute: "2-digit", timeZoneName: "short" }))}.` : "Synthetic regional sample for review.")
        : data.live ? `Open-Meteo NOAA GFS seamless (HRRR for the first 48 h, then GFS), hourly at one grid point near ${esc(site.lat.toFixed(3))}, ${esc(site.lon.toFixed(3))}${data.elevationFt ? `, grid elevation ${data.elevationFt} ft` : ""}. Nights 4–7 compare ECMWF IFS. ${esc(run("ecmwf", "ECMWF"))}. Retrieved ${esc(fmt(Date.parse(data.retrievedAt), { hour: "numeric", minute: "2-digit", timeZoneName: "short" }))}.` : "Synthetic frozen case for review."}</p>
      ${modelTable}
      <p><b>Usable time.</b> The weather window minus setup, then cut at the clear-by time and minus teardown. A window shorter than the minimum is "shortened" and the next one is shown. A window already under way counts from now.</p>
      <p><b>Surface plan.</b> Guns off is the end of the usable window. A groom window is offered only from guns off plus staging/curing to the guest opening, when it is long enough, dry and every hour has data. Rain is liquid precipitation in the next 30 h (Blend has no rain field, so precipitation with a wet bulb above freezing counts). "Inspect from" is the first dry hour with the air at or below freezing: a forecast hint, not a surface check.</p>
      <p><b>Wet bulb.</b> ${esc(C.METHOD)}</p>
      <p><b>Status.</b> Favorable: wet bulb at or below the start limit, wind and gusts within limits, no rain or mixed precipitation. Marginal: wet bulb between the start and stop limits, or wind, gusts, rain or mixed precipitation over the limits. Too warm: wet bulb above the stop limit. Data unavailable: an input is missing.</p>
      <p><b>Run.</b> Starts on a Favorable hour and continues through hours below the stop limit. Any warm, windy, wet or missing hour ends it. Runs can cross midnight.</p>
      <p><b>Limits.</b> Forecast suitability only. It is not the crew's decision, and it doesn't estimate snow made or depth. No observations are scored yet.</p></details>`;
  }

  /* ---------- start ---------- */
  async function start() {
    $("smSite").textContent = `${site.name}, ${site.state}`;
    if (isRegion) { ["smHead", "smSurface", "smNights", "smTimeline"].forEach((id) => { $(id).hidden = true; }); $("smRegion").hidden = false;
      document.querySelector(".sm-site .sm-sub").textContent = "tonight's best run per grid cell"; }
    $("smSites").innerHTML = [...SITES, REGION].map((x) => `<a class="sm-tab" href="?site=${x.id}${caseId ? "&case=" + encodeURIComponent(caseId) : ""}"${x.id === site.id ? ' aria-current="page"' : ""} data-site="${x.id}">${esc(x.short)}</a>`).join("");
    $("smSites").querySelectorAll("a").forEach((a) => a.addEventListener("click", () => { try { localStorage.setItem(SITE_KEY, a.dataset.site); } catch (e) { /* none */ } }));
    try { data = isRegion ? await window.SnowmakingRegion.load({ sites: SITES, caseId }) : caseId ? loadCase(caseId) : await loadLive(); render(); }
    catch (e) {
      if (isRegion) { $("smRegion").innerHTML = `<h2 class="sm-h">Tonight across the region</h2><p class="sm-when">Forecast unavailable</p><p class="sm-limit">${esc(String(e.message || e).replace(/\.+$/, ""))}. Try again later.</p>`;
        document.body.dataset.ready = "error"; return; }
      $("smHead").innerHTML = `<p class="sm-kicker">Next potential run ${pill("unavailable")}</p><p class="sm-when">Forecast unavailable</p><p class="sm-limit">${esc(String(e.message || e).replace(/\.+$/, ""))}. Try again later.</p>`;
      document.body.dataset.ready = "error";
    }
  }
  start();
})();
