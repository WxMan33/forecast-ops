/* Mountain Operations view (prototype, forecast-ops #223, spec 8046943148): the "New snow & operations" mode of the Snowmaking
   page (?mode=operations). Leads with new snow by the operator's report cutoff, where conditions differ, and what needs a crew
   check, in Mountain Time. Forecast/replay first: frozen samples (assets/mountain-cases.js) until ws2's data layer is connected.
   Weather inputs only. No avalanche danger rating, safe/not-safe, routing, mitigation, closure call, or lift operating state;
   every limit is the operator's; crew entries and settings stay on this device; the daily snow report stays manual. */
(function () {
  "use strict";
  const q = new URLSearchParams(location.search);
  if (q.get("mode") !== "operations") return;
  const M = window.MountainCore, K = window.MountainCases;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const H = M.H, OPS_KEY = "mountain_ops_v1", OBS_KEY = "mountain_obs_v1", BOARD_KEY = "shift_board_v1", CAPS_KEY = "shift_board_caps_v1";
  /* real archived runs from ws2's data layer (assets/mountain-ops-data.js; served copies in assets/mountain-data), then the
     synthetic samples; the default is the archived storm */
  /* earlier: an archived earlier run of the same night, for the shift board's "What changed?" (set once its file is served) */
  const EARLIER = "quiet-2026-12-24-06z"; /* ws2's earlier HRRR run of the quiet night (a31c65f0) */
  const ARCHIVED = { "storm-2026-12-03": { title: "Archived storm, Dec 2–3" }, "quiet-2026-12-24": { title: "Archived quiet, Dec 24", earlier: q.get("earlier") === "off" ? null : EARLIER } };
  const known = (id) => !!(ARCHIVED[id] || K.CASES[id]);
  const caseId = known(q.get("case")) ? q.get("case") : "storm-2026-12-03", archived = !!ARCHIVED[caseId], unknownCase = !!q.get("case") && !known(q.get("case"));
  /* ws2's adapter output is already the band shape, with hour-starting hours; it marks HRRR ASNOW as model-native
     (prov.snowIn.native; snow-to-liquid only from that) and gives each station's last report (stations[].lastReportT) */
  function fromOpsData(v) {
    return v;
  }
  let earlier = null; /* { label, area } once loaded; "failed" when it couldn't be */
  const runLabel = (v) => (v && Number.isFinite(v.issued) ? `HRRR ${String(new Date(v.issued).getUTCHours()).padStart(2, "0")}Z run` : "earlier run");
  async function loadArchived(id) {
    /* served copies of ws2's fixtures (tests/fixtures/mountain is not served by Pages); a unit test keeps them byte-identical */
    const r = await fetch(`assets/mountain-data/${id}.json`); if (!r.ok) throw new Error(`HTTP ${r.status}`);
    if (!/json/.test(r.headers.get("content-type") || "")) throw new Error("not served as JSON");
    const j = await r.json(), D = window.MountainOpsData;
    return fromOpsData(D.toBands(D.build(j, { C: window.OpsCore }), j));
  }
  const load = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
  const save = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } };
  let ops = M.cleanOps(load(OPS_KEY, null)), data = null;
  const tz = () => data.area.tz;
  const f = (t, o) => new Intl.DateTimeFormat("en-US", { timeZone: tz(), ...o }).format(new Date(t));
  const tm = (t) => f(t, { hour: "numeric", minute: "2-digit" }).replace(":00", "");
  const tzn = (t) => f(t, { timeZoneName: "short" }).split(" ").pop();
  const day = (t) => f(t, { weekday: "short" });
  const dt = (t) => `${day(t)} ${tm(t)}`;
  const dtz = (t) => `${dt(t)} ${tzn(t)}`;
  const inch = (x) => `${x} in`;
  const ft = (x) => `${Math.round(x).toLocaleString("en-US")} ft`;
  const NA = (what) => `<span class="mt-na" data-na>${esc(what)}</span>`;
  const chg = (x) => (x == null ? "" : x === 0 ? " (no change in 24 h)" : ` (${x > 0 ? "+" : ""}${x} in in 24 h)`);
  const lvl = (L, allDown) => (!L ? NA("not available") : L.min == null ? esc(allDown) : `${L.min === L.max ? esc(ft(L.min)) : `${esc(ft(L.min))} – ${esc(ft(L.max))}`}${L.belowGround ? `, at times below the slopes` : ""}`);
  /* hours past the end of the model run are said as such, not as gaps */
  const gapText = (s) => (s.beyond && s.beyond === s.missing ? `forecast ends ${dt(s.end)}` : s.beyond ? `${s.missing - s.beyond} h missing; forecast ends ${dt(s.end)}` : `${s.missing} h missing`);
  const bandName = (id) => (data.area.bands.find((b) => b.id === id) || {}).name || id;

  function obsList() { return [...(data.obs || []), ...M.cleanObs(load(OBS_KEY, []))]; }
  function render() {
    const A = data.area, now = data.now, rep = M.report(A, now, ops), pat = M.patrol(A, now, ops, data.stations), gr = M.groom(A, now, ops), lf = M.lifts(A, now, ops, data.stations);
    const obs = Object.fromEntries(A.bands.map((b) => [b.id, M.observedFor(obsList(), b.id, rep.cut, now)]));
    const diff = M.differences(A, now, rep, pat), checks = M.crewChecks(gr, lf, rep, obs);
    $("smSource").textContent = `${unknownCase ? "Unknown case name. Showing: " : ""}${archived ? `${data.title}. Real archived data, replayed as of ${dtz(now)}; not a live forecast.` : `Sample: ${data.title}. Synthetic, not a forecast.`} · Times in Mountain Time (${tzn(now)})`;
    renderHead(rep, diff, checks); renderReport(rep, obs, pat); renderObsPath(); renderGroom(gr); renderLifts(lf); renderChecks(checks); renderBoard(); renderPatrol(pat, rep); renderOps(); renderDetails(rep);
    document.body.dataset.ready = "1";
  }

  function renderHead(rep, diff, checks) {
    const c = rep.cut, r = rep.range, order = [...rep.bands].sort((a, b) => b.elevFt - a.elevFt), max = Math.max(1, ...rep.bands.map((b) => b.byCutoff.sum));
    const inc = rep.bands.filter((b) => !b.byCutoff.complete);
    const lo = r ? Math.round(r.min) : 0, hi = r ? Math.round(r.max) : 0, big = !r ? "—" : lo === hi ? `${hi}` : `${lo}–${hi}`;
    $("mtHead").innerHTML = `<p class="sm-kicker">New snow by the report cutoff</p>
      <div class="sm-lead"><p class="sm-big"><b data-snow-range>${esc(big)}</b> <span>in</span>${inc.length ? ` <span class="mt-inc" data-range-incomplete>incomplete</span>` : ""}</p>
        <div><p class="sm-when" data-cutoff="${c.next}">by ${esc(dtz(c.next))}</p><p class="sm-facts">forecast, from ${archived ? esc(dt(data.now)) : "now"} · report period ${esc(dt(c.prev))} – ${esc(dt(c.next))} (${c.periodH} h${c.dst ? ", time change" : ""})</p>${inc.length ? `<p class="sm-facts" data-range-why>${esc(inc.map((b) => `${b.name} ${b.byCutoff.missing} h missing`).join(", "))}, so those totals are low</p>` : ""}</div></div>
      <ul class="mt-bands" role="list">${order.map((b) => `<li role="listitem" data-band="${b.id}"><span class="mt-bn">${esc(b.name)} <span class="sm-sub">${esc(ft(b.elevFt))}</span></span>
        <span class="mt-bar"><i style="width:${Math.round(b.byCutoff.sum / max * 100)}%"></i></span><b>${esc(inch(b.byCutoff.sum))}</b>${b.byCutoff.complete ? "" : ` <span class="mt-inc" data-incomplete>${b.byCutoff.missing} h missing</span>`}</li>`).join("")}</ul>
      <dl class="sm-keys">
        <div class="sm-key sm-key-lead"><dt>Differs</dt><dd data-diff="${diff.length}">${diff.length ? diff.map((d) => `<span class="mt-line" data-d="${d.key}">${esc(d.text)}</span>`).join("") : "Similar across the bands"}</dd></div>
        <div class="sm-key"><dt>Crew checks</dt><dd data-checks="${checks.length}">${checks.length ? `${checks.length} <span class="sm-kn">see the list below</span>` : "None from the forecast"}</dd></div></dl>
      ${rep.shared.length ? `<p class="sm-note" data-shared>${esc(rep.shared.map((ids) => ids.map(bandName).join(" and ")).join("; "))} share one model grid point, so their forecasts are the same.</p>` : ""}`;
  }

  function renderReport(rep, obs, pat) {
    const st = (data.stations || []).find((s) => s.kind === "snotel"), dep = st ? M.stationTrend(st, "depthIn", data.now, 6) : null, swe = st ? M.stationTrend(st, "sweIn", data.now, 6) : null;
    const rows = [...rep.bands].sort((a, b) => b.elevFt - a.elevFt).map((b) => { const o = obs[b.id];
      return `<tr data-band="${b.id}"><th>${esc(b.name)}<span class="sm-sub">${esc(ft(b.elevFt))}</span></th>
        <td data-obs>${o ? `${o.newIn != null ? esc(inch(o.newIn)) + " new" : "—"}${o.depthIn != null ? ` · depth ${esc(inch(o.depthIn))}` : ""}${o.sweIn != null ? ` · SWE ${esc(inch(o.sweIn))}` : ""}<span class="sm-kn">${esc(o.kind)}, ${esc(dtz(o.t))}, ${esc(o.by)}</span>` : NA("no entry")}</td>
        <td data-cut>${esc(inch(b.byCutoff.sum))}${b.byCutoff.complete ? "" : `<span class="mt-inc" data-incomplete>incomplete: ${b.byCutoff.missing} h missing</span>`}</td>
        <td data-roll>${esc(inch(b.roll24.sum))}</td>
        <td data-storm>${b.storm ? `${esc(inch(b.storm.snow))}<span class="sm-kn">${esc(dt(b.storm.start))} – ${esc(dt(b.storm.end))}</span>` : "—"}</td>
        <td data-rate>${b.peak ? `${b.peak.rate} in/h<span class="sm-kn">${esc(dt(b.peak.t))}</span>` : "—"}</td>
        <td data-liq>${esc(inch(b.liquid.sum))}${b.ratio ? `<span class="sm-kn" data-ratio>${b.ratio.value != null ? `${b.ratio.value}:1 implied by ${esc(/HRRR/.test(b.ratio.prov) ? "HRRR snow" : b.ratio.prov)}` : "snow-to-liquid not available"}</span>` : ""}</td></tr>`; }).join("");
    $("mtReport").innerHTML = `<h2 class="sm-h">Morning snow report <span class="sm-sub">cutoff ${esc(dtz(rep.cut.next))}</span></h2>
      <div class="sm-scroll" tabindex="0" role="region" aria-label="Morning snow report by zone"><table class="sm-mtable mt-rep"><thead><tr><th><span class="sr-only">Zone</span></th><th>Observed (stake or crew)</th><th>Forecast by cutoff</th><th>Next 24 h</th><th>Storm</th><th>Peak rate</th><th>Liquid by cutoff</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="sm-note">Observed new snow comes only from a timestamped stake or crew entry. Forecast amounts are model snowfall, not measured snow.</p>
      ${st ? `<p class="sm-note" data-station="${dep.state}"><b>${esc(st.name)}</b> (${esc(ft(st.elevFt))}): ${dep.state === "missing" ? NA("no reading") : `depth ${esc(inch(dep.last))}${chg(dep.change24)}, SWE ${swe.state === "missing" ? "—" : esc(inch(swe.last))}, as of ${esc(dtz(dep.t))}${dep.state === "stale" ? ` <span class="mt-inc" data-stale>${dep.agoH} h old</span>` : ""}. A station trend, not a new-snow or storm SWE total.`}</p>` : ""}
      <p class="sm-note" data-unsupported>Snow density ${NA("not available")} · Powder totals ${NA("not available")}</p>
      <details class="sm-crew" id="mtObsForm"><summary>Add a stake or crew reading</summary>${obsForm()}</details>
      <p class="sm-note">Publishing the daily snow report stays manual.</p>`;
    bindObs();
  }
  /* observation path: what was observed hour by hour up to a replay time (default: the run time); in an archived case the
     slider can move past the run time to see how the storm was observed, but the forecast above stays as of the run */
  let obsCursor = null;
  function renderObsPath() {
    const ts = (data.stations || []).flatMap((s) => (s.obs || []).map((o) => o.t));
    if (!ts.length) { $("mtObs").innerHTML = `<h2 class="sm-h">Observations</h2><p class="sm-note" data-obs-none>${NA("No observing stations in this case.")}</p>`; return; }
    const lo = Math.ceil(Math.min(...ts) / H) * H + 6 * H, hi = Math.floor(Math.max(...ts) / H) * H;
    if (obsCursor == null) obsCursor = Math.min(Math.max(data.now, lo), hi);
    const SM = window.SnowmakingCore, p = M.obsPath(data.stations, obsList(), obsCursor, { hours: 6, staleH: 3, wbF: SM && SM.wetBulbF }), after = obsCursor > data.now;
    const src = (s) => { const name = s.name ? `${esc(s.name)}${s.elevFt ? ` (${esc(ft(s.elevFt))})` : ""}` : "";
      const stt = s.state === "none" ? (s.id === "lift" ? "none connected" : "none entered") : s.state === "missing" ? "no reading" : s.state === "stale" ? `stale, last ${esc(dt(s.lastT))}` : `last ${esc(dt(s.lastT))}`;
      return `<li data-src="${s.id}" data-state="${s.state}"><span class="mt-kind" data-kind="${s.kind}">${s.kind === "public" ? "Public sensor" : "Resort"}</span> <b>${esc(s.what)}</b>${name ? `: ${name}` : ""} · ${s.state === "stale" || s.state === "missing" ? `<span class="mt-inc">${stt}</span>` : stt}</li>`; };
    const hasLift = p.sources.find((s) => s.id === "lift").state !== "none", wb = p.wetBulb === "observed";
    const hasEnt = p.rows.some((r) => r.entries.length);
    /* "SW 20 mph, gusts 37", or "gusts 37 mph" when only a gust was reported (no stray comma) */
    const windTxt = (w, dir) => { const v = w.windMph != null ? `${dir && w.dir ? esc(w.dir) + " " : ""}${w.windMph} mph` : "";
      return v + (w.gustMph != null ? (v ? `, gusts ${w.gustMph}` : `gusts ${w.gustMph} mph`) : ""); };
    const rows = p.rows.map((r) => { const cell = (x, f) => (x ? f(x) : NA(r.partial ? "none yet" : "no report")); return `<tr data-ohour="${r.t}"${r.partial ? " data-partial" : ""}><th>${esc(tm(r.t))}${r.partial ? ` <span class="sm-kn">so far</span>` : ""}</th>
      ${hasEnt ? `<td data-o-entry>${r.entries.length ? r.entries.map((e) => `${esc(e.kind === "stake" ? "Stake" : "Crew")} ${esc(bandName(e.band))}: ${e.newIn != null ? esc(inch(e.newIn)) + " new" : ""}${e.depthIn != null ? ` depth ${esc(inch(e.depthIn))}` : ""} <span class="sm-kn">${esc(tm(e.t))}, ${esc(e.by)}</span>`).join("<br>") : "—"}</td>` : ""}
      <td data-o-snow>${cell(r.snow, (s) => `${s.depthIn != null ? `depth ${esc(inch(s.depthIn))}` : ""}${s.tempF != null ? `${s.depthIn != null ? " · " : ""}${s.tempF}°F` : ""}`)}</td>
      ${wb ? `<td data-o-wb>${r.snow && r.snow.wbF != null ? `${r.snow.wbF}°F` : r.ridge && r.ridge.wbF != null ? `${r.ridge.wbF}°F` : NA("no humidity")}</td>` : ""}
      <td data-o-ridge>${cell(r.ridge, (w) => [windTxt(w, true), w.tempF != null ? `${w.tempF}°F` : ""].filter(Boolean).join(" · "))}</td>
      ${hasLift ? `<td data-o-lift>${cell(r.lift, (w) => windTxt(w, false))}</td>` : ""}</tr>`; }).join("");
    $("mtObs").innerHTML = `<h2 class="sm-h">Observations <span class="sm-sub">6 h to ${esc(dtz(obsCursor))}</span></h2>
      ${archived ? `<label class="mt-replay">Replay to <input type="range" id="mtObsT" min="${lo}" max="${hi}" step="${H}" value="${obsCursor}" aria-valuetext="${esc(dtz(obsCursor))}"> <output data-o-when>${esc(dt(obsCursor))}</output></label>
        <p class="sm-note" data-o-after="${after}">${after ? "After the forecast run: observations only. The forecast on this page is still from the run time." : "At or before the forecast run time."}</p>` : ""}
      <ul class="mt-src">${p.sources.map(src).join("")}</ul>
      <div class="sm-scroll" tabindex="0" role="region" aria-label="Observations by hour"><table class="sm-mtable mt-obs"><thead><tr><th><span class="sr-only">Time</span></th>${hasEnt ? "<th>Stake or crew</th>" : ""}<th>Snow sensor</th>${wb ? "<th>Wet bulb</th>" : ""}<th>Ridge wind</th>${hasLift ? "<th>Lift instrument</th>" : ""}</tr></thead><tbody>${rows}</tbody></table></div>
      <p class="sm-note" data-o-limits>${wb ? (p.wbPressure === "standard" ? "Wet bulb uses standard-atmosphere pressure for the station's elevation. " : "") : "Wet bulb: not observed. Neither station reports humidity. "}${hasLift ? "" : "No lift wind instrument is connected; the ridge sensor is a public airport-style station, not a lift anemometer. "}A snow sensor's depth change is a station trend, not a measured new-snow total.</p>`;
    const r = $("mtObsT"); if (r) r.addEventListener("input", () => { obsCursor = +r.value; renderObsPath(); const n = $("mtObsT"); if (n) n.focus(); });
  }
  function obsForm() {
    return `<div class="sm-zrow" data-obsform><label>Band<select data-o="band">${data.area.bands.map((b) => `<option value="${b.id}">${esc(b.name)}</option>`).join("")}</select></label>
      <label>Kind<select data-o="kind"><option value="stake">Snow stake</option><option value="crew">Crew report</option></select></label>
      <label>Time (${esc(tzn(data.now))})<input type="datetime-local" data-o="t"></label>
      <label>New snow (in)<input type="number" step="0.1" min="0" data-o="newIn"></label><label>Depth (in)<input type="number" step="1" min="0" data-o="depthIn"></label>
      <label>SWE (in)<input type="number" step="0.1" min="0" data-o="sweIn"></label><label>Entered by<input type="text" data-o="by" maxlength="40"></label>
      <button class="sm-btn" type="button" id="mtObsAdd">Save reading</button><span class="sm-copymsg" id="mtObsMsg" role="status"></span></div>
      <p class="sm-note">Saved on this device only. A reading needs a time and a name.</p>`;
  }
  function bindObs() {
    const v = (k) => document.querySelector(`[data-o="${k}"]`).value;
    $("mtObsAdd").addEventListener("click", () => {
      const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v("t")), t = m ? M.zoned(+m[1], +m[2], +m[3], +m[4], +m[5], tz()).t : null;
      const e = { id: "o" + Date.now().toString(36), band: v("band"), kind: v("kind"), t, newIn: v("newIn"), depthIn: v("depthIn"), sweIn: v("sweIn"), by: v("by") };
      if (!M.cleanObs([e]).length) { $("mtObsMsg").textContent = "Needs a time, a name and at least one value."; return; }
      if (t > data.now) { $("mtObsMsg").textContent = "That time is in the future."; return; }
      save(OBS_KEY, [...M.cleanObs(load(OBS_KEY, [])), ...M.cleanObs([e])].slice(-50)); render(); $("mtObsMsg").textContent = "Saved";
    });
  }

  function renderGroom(gr) {
    $("mtGroom").innerHTML = `<h2 class="sm-h">Grooming and maintenance <span class="sm-sub">your window ${esc(ops.workStart)}–${esc(ops.workEnd)}, opening ${esc(ops.openAt)}</span></h2>
      <div class="mt-cards">${gr.map((g) => { const why = g.reasons.map((x) => ({ gust: `gusts over ${ops.groomGustMph} mph`, snow: `snowfall over ${ops.groomSnowRate} in/h`, rain: "rain or mixed", data: "missing forecast hours" })[x]).filter(Boolean);
        return `<div class="mt-card" data-groom="${g.id}" data-full="${g.full}"><b>${esc(g.name)}</b>
          <p data-clean>${g.clean ? `${g.full ? "Whole window" : `Clean stretch ${esc(tm(g.clean.start))} – ${esc(tm(g.clean.end))}`}: ${g.clean.hours} of ${g.hours} h` : "No clean stretch tonight"}${g.clean && g.readyBeforeOpen != null ? `<span class="sm-kn">${g.readyBeforeOpen ? `settled by ${esc(tm(g.settleEnd))}, before opening` : `settle runs past opening (${esc(tm(g.settleEnd))})`}</span>` : ""}</p>
          ${why.length && !g.full ? `<p class="sm-note" data-why>Shortened by ${esc(why.join(", "))}.</p>` : ""}
          ${g.checks.length ? `<ul class="mt-checks">${g.checks.map((c) => `<li data-gcheck="${c.key}">Confirm: ${esc(c.text)}</li>`).join("")}</ul>` : ""}
          <p class="sm-note" data-alt>Next window ${esc(day(g.alternate.window.start))}: ${g.alternate.clean ? `${g.alternate.full ? "whole window" : `${g.alternate.clean.hours} of ${g.alternate.hours} h clean`}` : g.alternate.covered === 0 ? "beyond this forecast" : "no clean stretch"}</p></div>`; }).join("")}</div>
      <p class="sm-note">Uses your criteria only (settings below). Surface temperature and condition, cure and settle time, grooming vs packing and cat or winch staffing stay with the crew; nothing here picks a machine or a method.</p>`;
  }

  function renderLifts(lf) {
    $("mtLifts").innerHTML = `<h2 class="sm-h">Lift weather <span class="sm-sub">next 24 h</span></h2>
      <div class="mt-cards">${lf.map((l) => `<div class="mt-card" data-lift="${l.id}" data-check="${l.check ? "flag" : l.checkLevel == null ? "unset" : "none"}"><b>${esc(l.name)}</b> <span class="sm-sub">${esc(bandName(l.from))} to ${esc(bandName(l.to))}${l.exposure ? ", " + esc(l.exposure) : ""}</span>
        <p>Top (${esc(l.bandName)}, ${esc(ft(l.elevFt))}): wind to ${l.maxWind ? l.maxWind.v + " mph" : "—"}, gusts to ${l.maxGust ? `${l.maxGust.v} mph ${esc(l.maxGust.dir || "")} at ${esc(dt(l.maxGust.t))}` : "—"}${l.missing ? ` <span class="mt-inc" data-incomplete>${l.missing} h missing</span>` : ""}</p>
        <p data-liftcheck>${l.check ? `<b>Scheduled check:</b> gusts forecast to reach ${l.check.v} mph at ${esc(dt(l.check.t))} (your check level ${l.checkLevel} mph).` : l.checkLevel == null ? "No check level set by the lift operator." : `Below your check level (${l.checkLevel} mph).`}</p>
        <p class="sm-note">${esc(l.icing.text)}${l.icing.state === "unavailable" ? "" : ""} · Visibility ${l.vis.state === "ok" ? `to ${l.vis.min} mi` : NA("not available")}</p>
        ${l.anemometer ? `<p class="sm-note" data-anemo="${l.anemometer.state}"${l.anemometer.public ? " data-public" : ""}>${esc(l.anemometer.name)}${l.anemometer.public ? " (a public station, not a lift anemometer)" : ""}: ${l.anemometer.state === "missing" ? NA("no reading") : `${l.anemometer.last == null ? "no report since" : `gust ${l.anemometer.last} mph at`} ${esc(dtz(l.anemometer.t))}${l.anemometer.state === "stale" ? ` <span class="mt-inc" data-stale>${l.anemometer.agoH} h old</span>` : ""}`}</p>` : ""}</div>`).join("")}</div>
      <p class="sm-note">Model wind is the 10 m wind at the band's grid point, not a tower reading. Check levels come from each lift operator. Weather can only flag a scheduled check.</p>`;
  }

  /* shared shift board (#223 8049664087, item 2): a labelled sample team and plan on the archived quiet night; people set
     status, reason and actual start/stop (this device); the forecast adds notes and handoff flags only */
  function renderBoard() {
    const SB = window.ShiftBoard, el = $("mtBoard"), P = SB && SB.SAMPLE;
    if (!SB) { el.hidden = true; return; }
    if (caseId !== P.caseId) { el.innerHTML = `<h2 class="sm-h">Shift board</h2><p class="sm-note" data-board-elsewhere>The sample shift board is set on the archived quiet night. <a href="?mode=operations&case=${P.caseId}">Open it</a></p>`; return; }
    const SM = window.SnowmakingCore, entries = load(BOARD_KEY, {}) || {};
    const b = SB.board(P, data.area, entries, { limits: { ...(SM ? SM.DEMO_PROFILE : {}), ...ops }, wbF: SM && SM.wetBulbF });
    /* "What changed?": the same plan against the earlier run, in the app only (no notifications) */
    const ch = earlier && earlier !== "failed" && SB.changes ? SB.changes(P, earlier, { label: runLabel(data), area: data.area }, { limits: { ...(SM ? SM.DEMO_PROFILE : {}), ...ops }, wbF: SM && SM.wetBulbF, tz: tz() }) : null;
    const chOf = (id) => (ch ? ch.items.find((x) => x.id === id) : null);
    const chLine = (it) => { const c = chOf(it.id); if (!c || (!c.changed && !c.unknown)) return "";
      return `<ul class="mt-checks mt-changes" data-changes="${c.changed ? "changed" : "unknown"}">${c.zones.flatMap((z) => z.list.map((x) => `<li data-ch="${x.key}" data-trend="${x.trend}">${z.name ? `${esc(z.name)}: ` : ""}${esc(x.text)}</li>`)).join("")}</ul>`; };
    /* shared constraints: capacities are the operator's (saved here); until entered, the labelled sample figures */
    const savedCaps = load(CAPS_KEY, null), capsSample = !savedCaps, caps = SB.cleanCaps(savedCaps || P.sampleCaps, P.resources);
    const con = SB.constraints ? SB.constraints(P, b.items, caps) : { over: [], unset: [] };
    const nameOf = (id) => { const it = b.items.find((x) => x.id === id); return it ? `${it.zoneName} ${SB.KINDS[it.kind].toLowerCase()}` : id; };
    const num = (v) => Number(v).toLocaleString("en-US");
    const unitOf = (r, v) => (r.unit === "people" ? `${num(v)} crew` : r.unit === "pumps" ? `${num(v)} pump${v === 1 ? "" : "s"}` : `${num(v)} ${r.unit}`);
    const draws = (it) => (it.uses ? P.resources.filter((r) => Number.isFinite(it.uses[r.id])).map((r) => unitOf(r, it.uses[r.id])).join(" · ") : "");
    const conHead = con.over.length ? `<p class="mt-line" data-constraints="${con.over.length}"><span class="mt-inc">${con.over.length} over capacity</span>${capsSample ? ' <span class="sm-sub" data-caps-sample>(sample capacities)</span>' : ""}</p>${con.over.map((o) => `<p class="sm-note" data-over="${o.resource}">${esc(o.label)}: ${esc(num(o.peak))} ${esc(o.unit)} planned ${esc(dt(o.from))} – ${esc(dt(o.to))}, over the ${esc(num(o.capacity))} ${esc(o.unit)} entered · ${esc(o.items.map(nameOf).join(", "))}</p>`).join("")}` : "";
    const conCard = (it) => con.over.filter((o) => o.items.includes(it.id)).map((o) => `<li data-bflag="resource">${esc(o.label)} over the capacity entered with ${esc(o.items.filter((x) => x !== it.id).map(nameOf).join(", "))}</li>`).join("");
    const chHead = ch ? `<p class="mt-line" data-changed="${ch.changed}">What changed since the ${esc(ch.before)}: ${ch.changed ? `<span class="mt-inc">${ch.changed} item${ch.changed === 1 ? "" : "s"}</span>` : "nothing changed"}${ch.unknown ? ` · <span data-notcompared="${ch.unknown}">${ch.unknown} not compared</span>` : ""} <span class="sm-sub">compared with the ${esc(ch.after)}, over each item's own hours</span></p>`
      : earlier === "failed" ? `<p class="sm-note" data-changed="failed">What changed: the earlier run couldn't be loaded, so nothing is compared.</p>` : "";
    const span = (it) => (it.kind === "event" ? `Clear by ${esc(dt(it.clearBy))} · race ${esc(tm(it.start))} – ${esc(tm(it.stop))}` : `${esc(dt(it.start))} – ${esc(dt(it.stop))}`);
    const act = (it) => (it.actualStart != null && it.actualStop != null ? `${esc(dt(it.actualStart))} – ${esc(dt(it.actualStop))}` : it.actualStart != null ? `started ${esc(dt(it.actualStart))}` : it.actualStop != null ? `stopped ${esc(dt(it.actualStop))}` : "not recorded");
    const evLink = (() => { const E = window.SnowmakingEvents, BS = window.BetaStory; if (!E || !BS || !window.OpsCore || !window.EventPlanner) return "";
      const pt = data.area.bands[0] || {}, r = E.record({ ...P.event, site: { id: "sample-area", name: data.area.name, locName: data.area.name, lat: pt.lat, lon: pt.lon, tz: tz() } }, { C: window.OpsCore, P: window.EventPlanner });
      return r.record ? `<a href="event-beta.html?e=${encodeURIComponent(BS.eventToParam(r.record))}" target="_blank" rel="noopener" data-board-event>Event brief: ${esc(P.event.name)}</a>` : ""; })();
    const local = (t) => (t == null ? "" : (() => { const p = M.localParts(t, tz()); const z = (n) => String(n).padStart(2, "0"); return `${p.y}-${z(p.m)}-${z(p.d)}T${z(p.h)}:${z(p.mi)}`; })());
    el.innerHTML = `<h2 class="sm-h">Shift board <span class="sm-sub">snowmaking, grooming and the race</span></h2>
      <p class="sm-note mt-printonly" data-board-printed></p>
      <p class="sm-note" data-board-label>${esc(b.label)}. Statuses and actual times are entered by people and saved on this device only.</p>
      ${chHead}
      ${conHead}
      ${b.flagged ? `<p class="mt-line" data-board-flagged="${b.flagged}"><span class="mt-inc">${b.flagged} handoff${b.flagged === 1 ? "" : "s"} to check</span></p>` : ""}
      <ol class="mt-boardlist">${b.items.map((it, i) => `<li class="mt-card" data-item="${it.id}" data-status="${it.status}"${it.flags.length ? " data-flag" : ""}>
        <p class="mt-brow"><span class="sm-sub">${i + 1} · ${esc(SB.KINDS[it.kind])}</span> <b>${esc(it.zoneName)}</b> <span class="mt-status" data-st="${it.status}">${esc(SB.STATUSES[it.status])}</span></p>
        <p data-target>${span(it)}<span class="sm-kn">${esc(it.owner || "no owner")}</span></p>
        <p class="sm-note" data-actual>Actual: ${act(it)}${it.reason ? ` · ${esc(it.reason)}` : ""}</p>
        ${draws(it) ? `<p class="sm-note" data-draws>Draws: ${esc(draws(it))}</p>` : ""}
        ${it.flags.length || conCard(it) ? `<ul class="mt-checks">${it.flags.map((f) => `<li data-bflag="${f.key}">${esc(f.text)}${f.at && f.key === "settle" ? ` (ready ${esc(tm(f.at))})` : ""}</li>`).join("")}${conCard(it)}</ul>` : ""}
        <p class="sm-note" data-notes>Forecast: ${esc(it.notes.map((n) => n.text).join("; ") || "—")}</p>
        ${chLine(it)}
        <details class="sm-crew"><summary>Update</summary><div class="sm-zrow">
          <label>Status<select data-b="status">${Object.entries(SB.STATUSES).map(([k, v]) => `<option value="${k}"${k === it.status ? " selected" : ""}>${esc(v)}</option>`).join("")}</select></label>
          <label>Reason<input type="text" maxlength="120" data-b="reason" value="${esc(it.reason)}"></label>
          <label>Actual start<input type="datetime-local" data-b="actualStart" value="${local(it.actualStart)}"></label><label>Actual stop<input type="datetime-local" data-b="actualStop" value="${local(it.actualStop)}"></label>
          <button class="sm-btn" type="button" data-bsave>Save</button><span class="sm-copymsg" data-bmsg role="status"></span></div></details></li>`).join("")}</ol>
      <p class="sm-note">${evLink ? `${evLink} · ` : ""}Weather notes use the demo limits in this page's settings; every limit is the operator's. Forecast guidance only: no equipment commands, assignments or opening calls.</p>
      <details class="sm-crew" data-caps><summary>Capacities${capsSample ? " (sample figures)" : " (yours)"}</summary>
        <p class="sm-note">${capsSample ? "Illustrative figures, not this or any resort's. Enter your own approved capacities; they're saved on this device only." : "Your entered capacities, saved on this device only."} Overlaps are flagged only where a capacity is entered${con.unset.length ? `; none entered for ${esc(con.unset.map((u) => u.label.toLowerCase()).join(", "))}` : ""}.</p>
        <div class="sm-zrow">${P.resources.map((r) => `<label>${esc(r.label)} (${esc(r.unit)})<input type="number" min="0" step="any" inputmode="decimal" data-cap="${r.id}" value="${caps[r.id] != null ? caps[r.id] : ""}"></label>`).join("")}
        <button class="sm-btn" type="button" id="mtCapsSave">Save capacities</button>${capsSample ? "" : ' <button class="sm-btn" type="button" id="mtCapsSample">Use sample figures</button>'}</div></details>
      <button class="sm-btn" type="button" id="mtBoardPrint">Print shift board</button> <button class="sm-btn" type="button" id="mtBoardReset">Clear entries</button>`;
    el.querySelectorAll("[data-item]").forEach((li) => li.querySelector("[data-bsave]").addEventListener("click", () => {
      const v = (k) => li.querySelector(`[data-b="${k}"]`).value, t = (k) => { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v(k)); return m ? M.zoned(+m[1], +m[2], +m[3], +m[4], +m[5], tz()).t : null; };
      const e = SB.cleanEntry({ status: v("status"), reason: v("reason"), actualStart: t("actualStart"), actualStop: t("actualStop") });
      if (e.error) { li.querySelector("[data-bmsg]").textContent = e.error; return; }
      save(BOARD_KEY, { ...(load(BOARD_KEY, {}) || {}), [li.dataset.item]: e }); renderBoard(); }));
    $("mtBoardPrint").addEventListener("click", () => {
      el.querySelector("[data-board-printed]").textContent = `Printed ${new Date().toLocaleString("en-US", { timeZone: tz(), weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })} · ${runLabel(data)}`;
      document.body.classList.add("mt-printing"); window.print(); setTimeout(() => document.body.classList.remove("mt-printing"), 500); });
    $("mtBoardReset").addEventListener("click", () => { save(BOARD_KEY, null); renderBoard(); });
    $("mtCapsSave").addEventListener("click", () => { const v = {}; el.querySelectorAll("[data-cap]").forEach((i) => { if (i.value !== "") v[i.dataset.cap] = Number(i.value); });
      save(CAPS_KEY, SB.cleanCaps(v, P.resources)); renderBoard(); const d = el.querySelector("[data-caps]"); if (d) d.open = true; });
    if ($("mtCapsSample")) $("mtCapsSample").addEventListener("click", () => { save(CAPS_KEY, null); renderBoard(); });
  }
  function renderChecks(checks) {
    $("mtChecks").innerHTML = `<h2 class="sm-h">What needs a crew check <span class="sm-sub">${checks.length}</span></h2>
      ${checks.length ? `<ul class="mt-checks">${checks.map((c) => `<li data-ccheck="${esc(c.key)}"><span class="sm-sub">${esc(c.area)}</span> ${esc(c.text)}${c.t ? ` <span class="sm-kn">${esc(dt(c.t))}</span>` : ""}</li>`).join("")}</ul>` : `<p class="sm-note">Nothing flagged by the forecast.</p>`}`;
  }

  function renderPatrol(pat, rep) {
    const order = [...data.area.bands].sort((a, b) => b.elevFt - a.elevFt), b = data.bulletin;
    const per = pat.periods.map((p) => `<tr data-period="${p.h}"><th>${p.h} h</th>${order.map((band) => { const r = p.rows.find((x) => x.id === band.id);
      return `<td>${esc(inch(r.snow.sum))}${r.snow.complete ? "" : ` <span class="mt-inc" data-p-inc>${gapText(r.snow)}</span>`}<span class="sm-kn">${r.rate} in/h max · ${esc(inch(r.liquid.sum))} liquid</span></td>`; }).join("")}</tr>`).join("");
    const st = (data.stations || []).filter((s) => s.kind === "snotel" || s.kind === "anemometer");
    $("mtPatrol").innerHTML = `<h2 class="sm-h">Weather for patrol</h2>
      <p class="mt-copy" data-patrol-copy>Weather inputs for resort patrol. Use your patrol assessment and procedures for inbounds decisions.</p>
      <h3 class="sm-h3">Forecast <span class="sm-sub">from ${esc(dtz(data.now))}</span></h3>
      <div class="sm-scroll" tabindex="0" role="region" aria-label="Patrol forecast by zone"><table class="sm-mtable mt-pat"><thead><tr><th>Next</th>${order.map((x) => `<th>${esc(x.name)}<span class="sm-sub">${esc(ft(x.elevFt))}</span></th>`).join("")}</tr></thead><tbody>${per}</tbody></table></div>
      <ul class="mt-lines">
        <li data-ridge>Ridge wind (${esc(pat.ridge.name)}): gusts to ${pat.ridge.maxGust ? `${pat.ridge.maxGust.v} mph from the ${esc(pat.ridge.maxGust.dir)} at ${esc(dt(pat.ridge.maxGust.t))}` : "—"}${pat.ridge.shifts.length ? `; shifts ${pat.ridge.shifts.map((s) => `${esc(s.from)} to ${esc(s.to)} ${esc(dt(s.t))}`).join(", ")}` : "; no major direction shift"}</li>
        <li data-level>Snow level (NWS): ${lvl(pat.snowLevel, "snow to all elevations")} · Freezing level: ${lvl(pat.freezingLevel, "below freezing at all elevations")}</li>
        <li data-warm>Warming: ${pat.warming.map((w) => `${esc(w.name)} high ${w.maxF != null ? w.maxF + "°F" : "—"}${w.above ? ` (${w.above} h above freezing)` : ""}`).join(" · ")}</li>
        <li data-ros>Rain on snow: ${pat.ros.map((r) => `${esc(r.name)} ${r.state === "none" ? "no rain or mixed forecast" : r.state === "potential" ? `potential ${esc(dt(r.first))} – ${esc(dt(r.last))}` : r.state === "noCover" ? "rain or mixed, no snow cover reported" : `rain or mixed ${esc(dt(r.first))} – ${esc(dt(r.last))}, snow cover not available`}`).join(" · ")}</li></ul>
      <h3 class="sm-h3">Observed</h3>
      <ul class="mt-lines">${st.length ? st.map((s) => { const fld = s.kind === "snotel" ? "depthIn" : "gustMph", tr = M.stationTrend(s, fld, data.now, s.kind === "snotel" ? 6 : 2);
        return `<li data-pobs="${s.id}" data-state="${tr.state}">${esc(s.name)} (${esc(ft(s.elevFt))}): ${tr.state === "missing" ? NA("no reading") : tr.last == null ? "no report since" : s.kind === "snotel" ? `depth ${esc(inch(tr.last))}${chg(tr.change24)}` : `gust ${tr.last} mph`}${tr.state !== "missing" ? `${tr.last == null ? "" : " at"} ${esc(dtz(tr.t))}` : ""}${tr.state === "stale" ? ` <span class="mt-inc" data-stale>${tr.agoH} h old</span>` : ""}</li>`; }).join("") : `<li>${NA("No station readings")}</li>`}</ul>
      <p class="mt-bull" data-bulletin>${b ? `<a href="${esc(b.url)}" rel="noopener" target="_blank">${esc(b.center)}: ${esc(b.area)}, regional backcountry forecast</a>${b.issued ? ` · issued ${esc(dtz(b.issued))}, expires ${esc(dtz(b.expires))}` : " · issue and expiry times not available"}${b.sample ? " (sample times)" : ""}` : ""}</p>
      <p class="sm-note">Wind is a weather input only: no slope or aspect loading, stability or danger rating here. Inbounds decisions stay with resort patrol and its own observations.</p>`;
  }

  function renderOps() {
    const o = ops, open = $("mtOps").querySelector("details") && $("mtOps").querySelector("details").open;
    const fld = (k, label, type, unit) => `<label class="sm-field">${esc(label)}<span><input type="${type}" data-k="${k}" value="${esc(o[k] == null ? "" : o[k])}"${type === "number" ? ' step="any"' : ""}>${unit ? `<span class="sm-unit">${esc(unit)}</span>` : ""}</span></label>`;
    $("mtOps").innerHTML = `<details class="sm-prof"${open ? " open" : ""}><summary>Operator settings <span class="sm-sub">demo values, illustrative · cutoff ${esc(o.cutoff)} · window ${esc(o.workStart)}–${esc(o.workEnd)}</span></summary>
      <p class="sm-note">Every limit here is yours to set. The demo values are not recommendations.</p>
      <div class="sm-fields">${fld("cutoff", "Report cutoff", "time")}${fld("workStart", "Work window start", "time")}${fld("workEnd", "Work window end", "time")}${fld("openAt", "Opening", "time")}
        ${fld("settleH", "Settle time", "number", "h")}${fld("groomGustMph", "Grooming gust limit", "number", "mph")}${fld("groomSnowRate", "Grooming snowfall limit", "number", "in/h")}</div>
      <h3 class="sm-h3">Lift check levels <span class="sm-sub">from each lift operator</span></h3>
      <div class="sm-fields">${o.lifts.map((l, i) => `<label class="sm-field">${esc(l.name)} gust check<span><input type="number" step="any" data-lift="${i}" value="${l.checkGustMph == null ? "" : l.checkGustMph}" placeholder="not set"><span class="sm-unit">mph</span></span></label>`).join("")}</div>
      <button class="sm-btn" type="button" id="mtOpsReset">Reset to demo values</button></details>`;
    $("mtOps").querySelectorAll("input[data-k]").forEach((i) => i.addEventListener("change", () => { ops = M.cleanOps({ ...ops, [i.dataset.k]: i.value === "" && i.type === "number" ? null : i.value }); save(OPS_KEY, ops); render(); }));
    $("mtOps").querySelectorAll("input[data-lift]").forEach((i) => i.addEventListener("change", () => { const ls = ops.lifts.map((l, j) => (j === +i.dataset.lift ? { ...l, checkGustMph: i.value === "" ? null : i.value } : l)); ops = M.cleanOps({ ...ops, lifts: ls }); save(OPS_KEY, ops); render(); }));
    $("mtOpsReset").addEventListener("click", () => { ops = M.cleanOps(null); save(OPS_KEY, null); render(); });
  }

  function srcStatus() {
    const s = data.status || {}, rows = [];
    if (s.hrrr) rows.push(`HRRR ${s.hrrr.init || ""} ${s.hrrr.state}`);
    if (s.nws) { const st = [...new Set(Object.values(s.nws).map((x) => x.state))]; rows.push(`NWS ${st.join("/")}${st.includes("unavailable") ? ` (${(Object.values(s.nws).find((x) => x.reason) || {}).reason || ""})` : ""}`); }
    if (s.snotel) rows.push(`SNOTEL ${s.snotel.state}${s.snotel.lastAgeH != null ? `, last ${s.snotel.lastAgeH} h before` : ""}`);
    if (s.ridgeObs) rows.push(`ridge AWOS ${s.ridgeObs.state}${s.ridgeObs.lastReport ? `, last report ${s.ridgeObs.lastReport}` : ""}`);
    return rows.length ? `<p data-status><b>Sources.</b> ${esc(rows.join(" · "))}</p>` : "";
  }

  function renderDetails(rep) {
    const A = data.area, prov = (A.bands[0] && A.bands[0].prov) || {};
    $("mtDetails").innerHTML = `<details><summary>Details</summary>
      <p><b>Data.</b> ${archived ? "A real archived HRRR run with NWS where a snapshot exists, plus SNOTEL and AWOS observations via the Iowa Environmental Mesonet. Replayed as of the run time; live loading isn't connected yet." : "Synthetic sample hours in the data layer's shape; not an archive of a real storm."}</p>
      ${archived ? srcStatus() : ""}
      <p><b>Points.</b> ${A.bands.map((b) => `${esc(b.name)}${b.place ? `, ${esc(b.place)}` : ""}: ${esc(ft(b.elevFt))}, model ${b.modelElevFt != null ? esc(ft(b.modelElevFt)) : "—"}${b.gridId ? `, grid ${esc(b.gridId)}` : ""}`).join(" · ")}. ${A.bands.every((b) => b.verified === true) ? "Public points with published elevations" : "Approximate public points, not yet verified"}; no resort affiliation. A 3 km grid smooths mountain terrain, so target and model elevation differ.</p>
      ${archived && (data.comparisons || []).length ? `<p data-comparisons><b>Station vs forecast</b> (this run): ${data.comparisons.map((c) => `${esc(c.name)}: bias ${c.meanBias > 0 ? "+" : ""}${c.meanBias}, typical miss ${c.mae} (${c.n} h)`).join(" · ")}.</p>` : ""}
      <p><b>Sources by field.</b> ${Object.entries(prov).map(([k, v]) => `${esc(k)}: ${esc(v.source)}`).join(" · ")}.</p>
      <p><b>Hours.</b> Each hour runs from its start time; amounts are for that hour. Report cutoff and work windows are wall-clock Mountain Time, so a report period is 23 or 25 h across a time change.</p>
      <p><b>Crew checks.</b> Listed when tonight's grooming window has no full clean stretch under your limits; 0.5 in+ of new snow, air crossing freezing (or a thaw before the window), rain or mixed, or visibility under ½ mi during the window; a lift's forecast gusts reaching its operator check level, or freezing precipitation; a lift anemometer that is stale or silent; forecast hours missing before the cutoff; or 1 in+ forecast with no stake or crew reading entered.</p>
      <p><b>Not available.</b> Snow density, summit visibility and powder totals are not supplied by any source here. Snow-to-liquid is shown only from a model-native snow field (not a fixed conversion such as Open-Meteo's snowfall) and is not observed density.</p>
      <p><b>Limits.</b> Weather inputs only. No avalanche danger rating, safe or not-safe call, terrain routing, mitigation task, closure or reopening decision, and no lift is ever shown as operating, safe or cleared.</p></details>`;
  }

  function start() {
    document.querySelectorAll(".sm-page:not(#mtPage)").forEach((m) => { m.hidden = true; });
    const page = $("mtPage"); page.hidden = false;
    /* move the shared header and source line into this view */
    page.prepend(document.querySelector(".sm-top"), document.querySelector("#smSource"));
    document.querySelector(".sm-title").firstChild.textContent = "Mountain Operations ";
    document.title = "Mountain Operations (prototype)";
    $("smAddEv").hidden = true; $("smCopy").hidden = true;
    $("smSites").innerHTML = Object.entries({ ...ARCHIVED, ...K.CASES }).map(([id, c]) => `<a class="sm-tab" href="?mode=operations&case=${id}"${id === caseId ? ' aria-current="page"' : ""} data-case="${id}">${esc(c.title)}</a>`).join("");
    $("smSites").setAttribute("aria-label", "Case");
    const modes = $("smMode"); modes.hidden = false;
    modes.querySelectorAll("a").forEach((a) => { const m = a.dataset.mode; a.href = m === "snowmaking" ? "?" : `?mode=${m}`; if (m === "operations") a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    const go = () => { $("smSite").textContent = /Colorado/.test(data.area.name) ? data.area.name : `${data.area.name}, ${data.area.state}`;
      /* the area name may already say it has no resort affiliation: then drop the page's generic note so it reads once */
      const note = document.querySelector(".sm-site .sm-sub"); if (note) note.hidden = /affiliat/i.test(data.area.name); render(); };
    if (!archived) { data = K.load(caseId); go(); return; }
    if (ARCHIVED[caseId].earlier) loadArchived(ARCHIVED[caseId].earlier).then((v) => { earlier = { label: runLabel(v), area: v.area }; if (data) renderBoard(); }, () => { earlier = "failed"; if (data) renderBoard(); });
    loadArchived(caseId).then((v) => { data = v; go(); }).catch((e) => {
      $("smSource").textContent = `The archived case couldn't be loaded (${e.message}). Showing the storm sample instead.`;
      data = K.load("storm"); const keep = $("smSource").textContent; go(); $("smSource").textContent = keep + " · Times in Mountain Time"; });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
