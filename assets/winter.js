/* Winter: ensemble snowfall odds and plume for one point. Math in OpsCore.winter. */
(function () {
  "use strict";
  const O = window.Ops, $ = O.$, C = O.Core, W = C.winter;
  /* the commercial profile credits only what it uses (the footer is drawn by O.shell) */
  if (O.Data.commercial) document.body.dataset.credit = "Data: NWS forecast and NOAA NBM, HRRR and GEFS point files (public domain), processed by Forecast Ops";
  O.shell("winter", "Winter");

  /* Ensembles and request settings are shared with the overview: OpsCore.config.winter */
  const SPEC = C.config.winter, ENS = SPEC.models;
  const NAMES = Object.fromEntries(ENS.map((m) => [m.id, m.name]));
  const TABS = [
    { id: "plume", label: "Accumulation plume", sub: "Every member's running snowfall total from the start of the window; a line stops where that member's data stops. Thick lines are the weighted 10th, 50th and 90th percentiles of members with data at that hour." },
    { id: "rate", label: "Snow per hour", sub: "Weighted median and 90th percentile of hourly snowfall across members." },
    { id: "temp", label: "Temperature", sub: "Weighted 10th, 50th and 90th percentile 2 m temperature across members. The dashed line is 32°F." },
  ];

  let data = null, chart = null, fresh = false, tab = O.store.get("ops_winter_tab", "plume");
  const picker = O.modelPicker($("models"), "ops_winter_models", ENS, render, { title: "Ensembles & weights" });
  O.locationCard($("locCard"), () => run());
  O.eventCard($("evCard"));
  O.onEvent(() => render());
  $("runBtn").addEventListener("click", () => run());
  $("win").insertAdjacentHTML("beforeend", '<option value="event">Active event</option>');
  $("win").value = String(O.store.get("ops_winter_win", 72));
  if (!$("win").value) $("win").value = "72";
  $("win").addEventListener("change", () => { O.store.set("ops_winter_win", $("win").value); render(); });
  TABS.forEach((t) => {
    const b = document.createElement("button");
    b.className = "tab"; b.type = "button"; b.setAttribute("role", "tab"); b.textContent = t.label; b.setAttribute("aria-selected", t.id === tab);
    b.addEventListener("click", () => { tab = t.id; O.store.set("ops_winter_tab", tab); document.querySelectorAll("#tabs .tab").forEach((x) => x.setAttribute("aria-selected", x === b)); renderChart(); });
    $("tabs").appendChild(b);
  });
  window.addEventListener("ops:theme", () => { picker.redraw(); render(); });

  /* each load captures its point; only the newest load may draw anything */
  let runGen = 0;
  const restorePanels = O.pristine(["chartTitle", "chartSub", "legend", "oddsSub", "odds", "dailyTitle", "daily", "changes", "eventCard", "amtCard", "ptCard", "tTitle", "tSub", "tChart", "tLegend"]);
  async function run() {
    const my = ++runGen;
    if (O.Data.commercial) return runCommercial(my);
    $("runBtn").disabled = true; O.beginLoad(picker, ENS.map((e) => e.id));
    data = null; det = null; nwsW = null; selH = null; delete $("ptCard").dataset.stripPage; if (tChart) { tChart.destroy(); tChart = null; } restorePanels(); $("tlCard").hidden = true; $("tlCard").innerHTML = ""; render(); // the previous point's ensembles and profiles leave the page now
    $("runMsg").className = "msg"; $("runMsg").textContent = `Requesting ${ENS.length} ensembles…`;
    const where = { lat: O.location.lat, lon: O.location.lon };
    const [res, dt, nw] = await Promise.all([O.Data.loadEnsemble(SPEC, where), O.Data.loadModels(C.config.winterDet, { ...where, days: 5 }), O.Data.loadNWS(where)]);
    if (my !== runGen) return;
    prepDet(dt, nw);
    $("runBtn").disabled = false;
    ENS.forEach((e) => picker.setStatus(e.id, res.status[e.id] === "ok" ? "ok" : "none"));
    picker.redraw();
    if (res.empty) {
      data = null; O.setChip("NO DATA", "err");
      /* rate limited: say so (not "check your connection") and try once more on its own after the requested wait */
      const fail = O.loadFailText(res, "Couldn't reach the Open-Meteo ensemble API. Check your connection and try again."), again = O.retryWhenLimited(fail, () => { if (my === runGen) run(); });
      O.headline({ tier: "nodata", word: fail.limited ? "BUSY" : "NO DATA" });
      $("runMsg").className = "msg err"; $("runMsg").textContent = fail.text + (again ? ` Trying again automatically in ${again} s.` : fail.limited ? " Try again in a minute." : "");
      render(); return;
    }
    data = res;
    O.dataStatus([...res.problems, ...(det ? det.problems.map((x) => `Profiles · ${x}`) : ["Profiles: deterministic models unavailable"]), ...(nwsW && nwsW.ok ? [] : [`NWS: ${nwsW ? nwsW.reason : "unavailable"}`])], data.tz);
    /* Source names may already say "(5 members)"; show each once with its loaded count, reasons behind Details. */
    const loaded = Object.keys(res.ens).map((id) => `${String(NAMES[id]).replace(/\s*\(\d+ members\)$/, "")} (${res.ens[id].snowfall.length} members)`);
    $("runMsg").innerHTML = O.esc(`Loaded ${loaded.join(", ")}`) + (res.problems.length ? ` · ${res.problems.length} unavailable or incomplete` : "") + ` · times in ${O.esc(O.tzShort(data.tz))}` + O.msgDetails(res.problems);
    fresh = true;
    render();
  }

  /* Flatten checked ensembles into weighted members. */
  function pool(kind) {
    const out = [];
    ENS.forEach((e, ei) => {
      const d = data.ens[e.id]; if (!d || !picker.on(e.id)) return;
      const arrs = d[kind === "snow" ? "snowfall" : "temperature_2m"] || []; if (!arrs.length) return;
      arrs.forEach((a) => out.push({ e, ei, w: picker.w(e.id) / arrs.length, a }));
    });
    return out;
  }
  /* The window: N hours from now, or the active event's exact accumulation hours. */
  const windowIdx = () => {
    if ($("win").value === "event") {
      const w = data.ctx && data.ctx.wins && data.ctx.wins.find((x) => x.key === "all");
      if (w && w.L.acc.length) return { s: w.L.acc[0], e: w.L.acc[w.L.acc.length - 1] + 1, event: true };
    }
    const s = Math.max(0, O.nowIdx(data) + 1), e = Math.min(data.times.length, s + (+$("win").value || 72)); return { s, e };
  };
  const pct = (p) => O.pct5(p == null ? null : p * 100);
  const inch = (x) => (x == null ? "—" : (x < 10 ? x.toFixed(1) : x.toFixed(0)) + '"');
  const winText = () => ($("win").value === "event" ? "event" : $("win").selectedOptions[0].text);

  function render() {
    if (O.Data.commercial) return renderCommercial();
    if (!data) {
      $("odds").innerHTML = '<tbody><tr><td class="msg">No ensemble loaded yet.</td></tr></tbody>';
      /* nothing loaded: say so in each place, rather than leaving a blank table and an empty chart area (heads-up#76 7960829537) */
      $("daily").innerHTML = '<tbody><tr><td class="msg">No ensemble loaded yet.</td></tr></tbody>'; if (chart) { chart.destroy(); chart = null; }
      $("chart").parentElement.hidden = true; $("legend").innerHTML = '<p class="msg" style="margin:0">No ensemble loaded yet.</p>';
      $("ptCard").innerHTML = '<div class="section-title">Precipitation type &amp; transitions</div><p class="msg unavail">Needs the ensemble window; nothing loaded yet. Use FETCH ENSEMBLES to try again.</p>'; $("amtCard").innerHTML = ""; renderRead(null); return;
    }
    data.ctx = O.eventContext(data);
    const mem = pool("snow"), { s, e } = windowIdx();
    const short = $("win").value !== "event" && e - s < +$("win").value;
    /* event phases: odds over each phase's exact hours, from complete members only */
    const ph = (w) => (w._st = w._st || W.windowStats(mem, w.L.acc[0], w.L.acc[w.L.acc.length - 1] + 1));
    O.eventTable($("eventCard"), data.ctx, [
      { label: "Any snow", cell: (w) => pct(ph(w).P[0.1]) },
      { label: '1"+', cell: (w) => pct(ph(w).P[1]) },
      { label: '2"+', cell: (w) => pct(ph(w).P[2]) },
      { label: "Median", cell: (w) => inch(ph(w).p50) },
      { label: "10–90%", cell: (w) => `${inch(ph(w).p10)}–${inch(ph(w).p90)}` },
      { label: "Members", cell: (w) => `${ph(w).used}/${ph(w).total}` },
      { label: "Model precip types", cell: (w) => {
        if (!det) return "—";
        const ii = det.ms.map((m, i) => (m >= w.startMs && m <= w.endMs ? i : -1)).filter((i) => i >= 0), cnt = {};
        Object.keys(det.rows).forEach((id) => { const ts = new Set(ii.map((i) => det.rows[id][i]).filter((r) => r.wet).map((r) => r.codeType || r.split).filter((t) => t && t !== "none")); ts.forEach((t) => (cnt[t] = (cnt[t] || 0) + 1)); });
        const k = Object.keys(cnt); return k.length ? `<span title="Number of models showing each type at least once in this phase. Not a probability.">${k.map((t) => `${TYPE[t][0]} ${cnt[t]}`).join(" · ")}</span>` : '<span class="msg">no precip</span>';
      } },
      { label: "NWS snow · ice", cell: (w) => {
        const A = det && det.nwsAxis; if (!A) return "—";
        const r = (t, d) => (!t.covers ? "n/c" : t.exact ? t.lower.toFixed(d) + '"' : `${t.lower.toFixed(d)}–${t.upper.toFixed(d)}"`);
        return `${r(C.nws.totalOver(A.snow, w.startMs, w.endMs), 1)} · ${r(C.nws.totalOver(A.ice, w.startMs, w.endMs), 2)}`;
      } },
    ], { note: "Snow that falls during each phase, from members covering every hour of it." });
    if (!mem.length) { $("odds").innerHTML = '<tbody><tr><td class="msg">Check at least one ensemble.</td></tr></tbody>'; O.headline({ tier: "nodata" }); renderRead(null, s, e); renderChart(); return; }
    const st = W.windowStats(mem, s, e);
    renderRead(st, s, e);
    const tier = W.tier(st);
    const problems = [...data.problems];
    if (st.used < st.total) problems.push(`${st.total - st.used} of ${st.total} members don't cover every hour of the window and were left out of the odds`);
    if (short) problems.push(`Ensemble data ends before the full ${winText()} window`);
    O.dataStatus(problems, data.tz);
    $("oddsSub").innerHTML = `${O.fmtWhen(data.times[s])} to ${O.fmtWhen(data.times[e - 1])} ${O.tzShort(data.tz)} · <b>${st.used} of ${st.total} members</b> cover every hour and decide the odds. Median ${inch(st.p50)}, 10–90% range ${inch(st.p10)} to ${inch(st.p90)}.` +
      (st.partial ? ` <span style="color:var(--monitor-ink)">${st.partial} more ${st.partial === 1 ? "member has" : "members have"} gaps; ${st.partialAtLeast[1]} of them already reach at least 1" (lower bounds, not counted).</span>` : "") +
      (short ? ` <span style="color:var(--monitor-ink)">Data ends before the end of the ${O.esc(winText())} window.</span>` : "");
    O.headline({
      tier, note: `Ensemble snow signal · next ${winText()}`,
      stats: [
        { num: pct(st.P[1]), unit: 'chance of 1"+' },
        { num: inch(st.p50), unit: "median total" },
        { num: `${st.used}/${st.total}`, unit: "members used" },
      ],
    });

    /* odds table: blend + each ensemble, with member coverage in the header */
    const per = ENS.filter((x) => data.ens[x.id] && picker.on(x.id)).map((x) => ({ x, st: W.windowStats(mem.filter((m) => m.e === x), s, e) }));
    const bar = (p) => `<div style="height:6px;border-radius:3px;background:var(--snow-stick);width:${Math.round((p || 0) * 100)}%;min-width:${p ? 2 : 0}px"></div>`;
    $("odds").innerHTML = `<thead><tr><th>Total</th><th>Blend</th><th style="width:26%"></th>${per.map((p) => `<th>${O.esc(p.x.name)}<br><span style="font-weight:600">${p.st.used}/${p.st.total} members</span></th>`).join("")}</tr></thead><tbody>` +
      W.THRESH.map((t) => `<tr><td class="num">${t === 0.1 ? 'Any (0.1"+)' : t + '"+'}</td><td class="num" style="font-weight:800">${pct(st.P[t])}</td><td>${bar(st.P[t])}</td>${per.map((p) => `<td class="num">${pct(p.st.P[t])}</td>`).join("")}</tr>`).join("") + "</tbody>";

    /* daily table: only the days inside the window, clipped to it */
    const ws = mem.map((m) => m.w), tm = pool("temp"), tw = tm.map((m) => m.w);
    $("dailyTitle").textContent = `Day by day, within the ${winText()} window`;
    const days = O.dayGroups(data.times, s, e);
    $("daily").innerHTML = `<thead><tr><th>Day</th><th>Hours</th><th>Median snow</th><th>90th pct</th><th>Any snow</th><th>1"+</th><th>Members</th><th>Median low</th><th>Median high</th></tr></thead><tbody>` +
      days.map((d) => {
        const ds = W.windowStats(mem, d.idx[0], d.idx[d.idx.length - 1] + 1);
        const lows = tm.map((m) => { const v = d.idx.map((i) => m.a[i]).filter((x) => x != null); return v.length ? Math.min(...v) : null; });
        const highs = tm.map((m) => { const v = d.idx.map((i) => m.a[i]).filter((x) => x != null); return v.length ? Math.max(...v) : null; });
        const lo = O.weightedQuantile(lows, tw, 0.5), hi = O.weightedQuantile(highs, tw, 0.5), part = d.idx.length < 24;
        return `<tr><td class="display" style="font-size:12px">${O.fmtDay(d.k)}</td><td class="num">${part ? `${O.fmtHour(O.hourOf(data.times[d.idx[0]]))}–${O.fmtHour((O.hourOf(data.times[d.idx[d.idx.length - 1]]) + 1) % 24)}` : "all day"}</td>` +
          `<td class="num">${inch(ds.p50)}</td><td class="num">${inch(ds.p90)}</td><td class="num">${pct(ds.P[0.1])}</td><td class="num">${pct(ds.P[1])}</td><td class="num" title="${ds.partial ? `${ds.partial} members with gaps left out` : "all members complete"}">${ds.used}/${ds.total}</td>` +
          `<td class="num"><span class="lo">${lo == null ? "—" : Math.round(lo) + "°"}</span></td><td class="num"><span class="hi">${hi == null ? "—" : Math.round(hi) + "°"}</span></td></tr>`;
      }).join("") + "</tbody>";

    /* Compare full calendar days only: a sliding "next 72 hours" covers a different window every hour. */
    if (fresh) {
      const ws = picker.weights(), snap = { cfg: C.config.fingerprint(ws), rows: {} };
      W.dayRows(data.times, mem).filter((r) => r.hours === 24 && r.st.used).forEach((r) => (snap.rows[r.k] = {
        label: O.fmtDay(r.k), win: r.win, contrib: Object.keys(ws).filter((id) => data.ens[id]),
        t: W.tier(r.st), p01: r.st.P[0.1] * 100, p1: r.st.P[1] * 100, p4: r.st.P[4] * 100, p50: r.st.p50, p90: r.st.p90 }));
      data.snapPair = O.trackChanges("winter", snap); fresh = false;
    }
    O.renderChanges($("changes"), data.snapPair, [
      { k: "t", label: "signal", tier: true },
      { k: "p01", label: "any snow", min: 10, fmt: (v) => O.pct5(v) },
      { k: "p1", label: '1"+', min: 10, fmt: (v) => O.pct5(v) },
      { k: "p4", label: '4"+', min: 10, fmt: (v) => O.pct5(v) },
      { k: "p50", label: "median", min: 0.5, fmt: (v) => `${v.toFixed(1)}"` },
      { k: "p90", label: "90th pct", min: 1, fmt: (v) => `${v.toFixed(1)}"` },
    ], NAMES);
    renderChart();
    renderDiag(data.ms[s], data.ms[e - 1]);
  }

  /* ===================== interpreted read (top of page) =====================
     Snowfall potential from the ensemble window stats; what could stick and when from W.stickRead, which combines the
     ensemble median hourly snow and temperature with each deterministic model's type, wet-bulb and ground temperature. */
  const LEAD_H = 12;   // hours before the window that feed "how long has it been at or below 32°F"
  function readHours(s, e) {
    return W.readHours({ ms: data.ms, snow: pool("snow"), temp: pool("temp"), det, ids: DET.map((m) => m.id), s, e, lead: LEAD_H });
  }
  const LVL = { favored: ["Favored", "var(--prepare)"], possible: ["Possible", "var(--monitor)"], unlikely: ["Unlikely", "var(--normal)"], none: ["No snow", "var(--nodata)"] };
  function renderRead(st, s, e) {
    const box = $("wrBody").parentNode;
    if (!data || s == null) { box.innerHTML = `<div class="section-title" id="wrTitle">How much could stick, and when</div><p class="msg">${data ? "Check at least one ensemble to build the read." : "No guidance loaded yet. Use FETCH ENSEMBLES to try again."}</p><p id="wrBody" hidden></p>`; return; }
    const R = W.stickRead(readHours(s, e), st && st.used ? st : null), A = R.amount, tz = O.tzShort(data.tz);
    const at = (ms) => { const i = data.ms.indexOf(ms); return i < 0 ? "" : O.fmtWhen(data.times[i]); };
    const span = (r) => { if (r.s === r.e) return at(r.s); const a = at(r.s), b = at(r.e + 3600e3) || at(r.e), d = a.split(" ")[0]; return `${a}–${b.startsWith(d + " ") ? b.slice(d.length + 1) : b}`; };
    const winLbl = `${O.fmtWhen(data.times[s])} to ${O.fmtWhen(data.times[e - 1])} ${tz}`;
    const lvl = (k) => `<span class="badge" style="--b:${LVL[k][1]}">${LVL[k][0].toUpperCase()}</span>`;
    const CONF = { high: "var(--normal)", moderate: "var(--monitor)", low: "var(--prepare)" };
    let amt;
    if (!A) amt = `<p class="msg">Ensemble snowfall is unavailable, so there is no amount to show.</p>`;
    else amt = `<div class="wr-nums"><div><b>${inch(A.p50)}</b><span>typical (median)</span></div><div><b>${inch(A.p90)}</b><span>higher outcome (1 in 10)</span></div></div>
      <p class="wr-line">${pct(A.pAny)} of members give measurable snow (0.1"+), ${pct(A.p1)} give 1"+.</p>
      <p class="wr-line"><span class="badge" style="--b:${CONF[A.conf]}">${A.conf.toUpperCase()} CONFIDENCE</span> ${O.esc(A.why)} · ${A.used}/${A.total} members.</p>`;
    const snowfallNote = `<p class="wr-note">Modeled snowfall, at a 7:1 ratio, before melting. Not snow depth.</p>`;
    let stick, when;
    if (R.status === "nodata") {
      stick = `<p class="wr-line">Not enough guidance to judge what could stick. Missing: ${O.esc(R.missing.join(", ") || "temperatures")}.</p>`; when = `<p class="wr-line">Can't tell without snowfall guidance.</p>`;
    } else if (R.status === "dry" || !R.snowyHours) {
      stick = `<div class="wr-surf"><div><span>Grass &amp; elevated</span>${lvl("none")}</div><div><span>Paved roads</span>${lvl("none")}</div></div><p class="wr-line">Little or no snow in the guidance for this window, so there is nothing to stick.${A ? "" : " Only part of the guidance loaded (no ensemble snowfall), so treat this as low confidence."}</p>`;
      when = `<p class="wr-line">No snow window.</p>`;
    } else {
      stick = `<div class="wr-surf"><div><span>Grass &amp; elevated surfaces</span>${lvl(R.grass.level)}</div><div><span>Paved roads &amp; sidewalks</span>${lvl(R.paved.level)}</div></div>
        <p class="wr-note">Bridges and untreated roads: not assessed (no pavement or bridge-deck temperature guidance).</p>
        <details class="wr-why"${matchMedia("(min-width: 901px)").matches ? " open" : ""}><summary>What's driving it</summary><ul class="wr-drivers">${R.drivers.map((d) => `<li>${O.esc(d)}</li>`).join("")}</ul></details>`;
      when = (R.ranges.length ? `<p class="wr-line"><b>${R.ranges.map(span).join(", ")}</b> ${tz}</p><p class="wr-note">Hours with snow falling where sticking on grass is at least possible.</p>` : `<p class="wr-line">Snow falls ${O.esc(at(R.snowyHours ? R.ranges[0]?.s : null) || "in the window")} but sticking looks unlikely in every hour.</p>`) +
        (R.callouts.length ? `<ul class="wr-call">${R.callouts.map((c) => `<li><b>${O.esc(at(c.ms))}</b> · ${O.esc(c.text)}</li>`).join("")}</ul>` : "");
    }
    const warn = [R.conflict ? `<b>Conflicting guidance.</b> ${O.esc(R.conflict)}. Treat the sticking read as low confidence.` : "", R.missing.length ? `<b>Missing:</b> ${O.esc(R.missing.join(", "))}. The read uses what remains.` : ""].filter(Boolean);
    const K = W.STICK;
    box.innerHTML = `<div class="section-title" id="wrTitle">How much could stick, and when</div>
      <p class="section-sub">${winLbl} · selected window<span class="wr-disc"> · an interpretation of the guidance below, not an official forecast</span></p>
      ${warn.length ? `<div class="wr-warn" role="note">${warn.map((w) => `<p>${w}</p>`).join("")}</div>` : ""}
      <div class="wr-grid">
        <div class="wr-cell"><div class="wr-h">Snowfall potential</div>${amt}${snowfallNote}</div>
        <div class="wr-cell"><div class="wr-h">What could stick</div>${stick}</div>
        <div class="wr-cell"><div class="wr-h">When it could stick</div>${when}</div>
      </div>
      <details class="wr-how"><summary>How this read is made</summary><div class="stack">
        <div><b>Amounts</b> are the weighted median and 90th percentile of ensemble members that cover every hour of the window. Confidence is low when fewer than 60% of members cover the window or members split on whether any snow falls; high when 80%+ agree and the 10–90% spread is no wider than the median (or 1").</div>
        <div><b>Grass and elevated surfaces</b> hour by hour: favored when air and wet-bulb are at or below 32°F, or air is ${K.grassMildT}°F or colder with ${K.burstRate}"+ per hour; unlikely above ${K.grassWarmT}°F, or above ${K.grassMildT}°F in light snow with wet-bulb above 32°F; possible between. Modeled ground above ${Math.round(K.warmSoilC * 9 / 5 + 32)}°F knocks light snow (under 0.3"/h) down a level.</div>
        <div><b>Paved surfaces</b> need longer cold or heavier rates: favored at ${K.pavedColdT}°F or colder after ${K.pavedSoakH}+ hours at or below 32°F (ground not above freezing), or at 32°F or colder with ${K.heavyRate}"+ per hour after ${K.pavedShortSoakH}+ cold hours; possible at 32°F or colder with ${K.burstRate}"+ per hour or ${K.pavedSoakH}+ cold hours. No amount is given for pavement.</div>
        <div>A surface is <i>favored</i> when 2+ snowy hours (${K.snowyRate}"+/h) or 0.3"+ of snow fall in favored hours; <i>possible</i> when 0.1"+ falls in possible-or-better hours. Hourly snow and temperature are ensemble medians; type, wet-bulb and ground come from the deterministic models (ground: ECMWF, ICON, UKMO only).</div>
        <div><b>Limits.</b> These are rules of thumb, not a calibrated model. There are no observations, pavement or bridge temperatures, treatment or snow-depth data here. Modeled snowfall, snow depth and what sticks are different things.</div>
      </div></details>
      <p id="wrBody" hidden></p>`;
  }

  function quantileSeries(mem, arrs, n, qs) {
    const ws = mem.map((m) => m.w);
    return qs.map((qq) => { const out = []; for (let i = 0; i < n; i++) out.push(O.weightedQuantile(arrs.map((a) => a[i]), ws, qq)); return out; });
  }

  function renderChart() {
    if (!data) return;
    const t = TABS.find((x) => x.id === tab) || TABS[0];
    $("chartTitle").textContent = t.label; $("chartSub").textContent = t.sub;
    const { s, e } = windowIdx(), times = data.times.slice(s, e), n = times.length, labels = O.hourLabels(times, data.ms.slice(s, e), data.tz), hours = times.map(O.hourOf), fg = O.css("--text");
    const ds = []; let base;
    const ens = ENS.filter((x) => data.ens[x.id] && picker.on(x.id));
    if (t.id === "plume" || t.id === "rate") {
      const mem = pool("snow");
      const raw = mem.map((m) => m.a.slice(s, e));
      if (t.id === "plume") {
        const cum = raw.map(C.stats.cumulativeStrict);
        mem.forEach((m, i) => ds.push({ label: `${m.e.name}`, data: cum[i], borderColor: O.modelColor(m.ei) + "55", borderWidth: 1, pointRadius: 0, hideTip: true, spanGaps: false, order: 4 }));
        const [p10, p50, p90] = quantileSeries(mem, cum, n, [0.1, 0.5, 0.9]);
        ds.push({ label: "90th pct", data: p90, borderColor: fg, borderWidth: 2, borderDash: [6, 4], pointRadius: 0, order: 1, dec: 1 });
        ds.push({ label: "Median", data: p50, borderColor: fg, borderWidth: 3.5, pointRadius: 0, order: 1, dec: 1 });
        ds.push({ label: "10th pct", data: p10, borderColor: fg, borderWidth: 2, borderDash: [2, 3], pointRadius: 0, order: 1, dec: 1 });
        base = O.chartBase({ labels, hours, nowIdx: -1, unit: "in", dec: 1, yTitle: "Snow since window start (in)", beginAtZero: true, bands: O.eventBands(data.ctx, s) });
      } else {
        const [p50, p90] = quantileSeries(mem, raw, n, [0.5, 0.9]);
        ds.push({ type: "bar", label: "90th pct", data: p90, backgroundColor: O.css("--snow") + "88", order: 2, barPercentage: 1, categoryPercentage: 1, dec: 2, grouped: false });
        ds.push({ type: "bar", label: "Median", data: p50, backgroundColor: O.css("--snow-stick"), order: 1, barPercentage: 1, categoryPercentage: 1, dec: 2, grouped: false });
        base = O.chartBase({ labels, hours, nowIdx: -1, unit: "in", dec: 2, yTitle: "Snow per hour (in)", beginAtZero: true, bands: O.eventBands(data.ctx, s) });
      }
      $("legend").innerHTML = ens.map((x) => `<span><i class="sw" style="background:${O.modelColor(ENS.indexOf(x))}"></i>${O.esc(x.name)} members</span>`).join("") +
        (t.id === "plume" ? `<span><i class="sw" style="background:${fg};height:4px"></i>Median</span><span>Dashed: 10th / 90th pct</span>` : `<span><i class="sw" style="background:var(--snow-stick);height:10px"></i>Median</span><span><i class="sw" style="background:var(--snow);height:10px"></i>90th pct</span>`);
    } else {
      const mem = pool("temp"), raw = mem.map((m) => m.a.slice(s, e));
      const [p10, p50, p90] = quantileSeries(mem, raw, n, [0.1, 0.5, 0.9]);
      ds.push({ label: "10th pct", data: p10, borderWidth: 0, pointRadius: 0, fill: false, order: 3 });
      ds.push({ label: "90th pct", data: p90, borderWidth: 0, pointRadius: 0, fill: "-1", backgroundColor: O.css("--band"), order: 3 });
      ds.push({ label: "Median", data: p50, borderColor: fg, borderWidth: 3, pointRadius: 0, tension: 0.25, order: 1 });
      ds.push({ label: "32°F", data: times.map(() => 32), borderColor: O.css("--cold"), borderWidth: 1.5, borderDash: [5, 4], pointRadius: 0, hideTip: true, order: 2 });
      base = O.chartBase({ labels, hours, nowIdx: -1, unit: "°F", yTitle: "°F", bands: O.eventBands(data.ctx, s) });
      $("legend").innerHTML = `<span><i class="sw" style="background:${fg};height:4px"></i>Median</span><span><i class="sw" style="background:var(--band);height:10px"></i>10–90% range</span><span><i class="sw" style="background:var(--cold)"></i>Freezing</span>`;
    }
    if (chart) chart.destroy();
    $("chart").parentElement.hidden = false;
    chart = new Chart($("chart"), { type: "line", data: { labels, datasets: ds }, options: base.options, plugins: base.plugins });
  }

  /* ===================== precipitation type, profiles, amounts ===================== */
  const DET = C.config.winterDet.models, DNAMES = Object.fromEntries(DET.map((m) => [m.id, m.name]));
  const TYPE = { rain: ["RAIN", "#2DD4BF"], snow: ["SNOW", "#60A5FA"], freezing: ["FZRA", "#F472B6"], sleet: ["SLEET", "#FB923C"], mix: ["MIX", "#A78BFA"], none: ["DRY", null] };
  const T_TABS = [
    { id: "sfc", label: "Surface T / Td / wet-bulb", sub: "Blended across deterministic models (equal weight). Wet-bulb near or below 32°F with precipitation favors snow or sleet reaching the ground; dew point well below air temperature means evaporative cooling is possible." },
    { id: "lvl", label: "925 / 850 hPa", sub: "Each model's temperature at 925 and 850 hPa (solid / dashed). Above 0 °C (dotted line) aloft over a sub-freezing surface signals a melting layer." },
    { id: "nose", label: "Warm nose", sub: "Each model's warmest temperature more than 300 m above ground (below 500 hPa). Above 0 °C means a melting layer exists aloft." },
  ];
  let det = null, nwsW = null, tChart = null, selH = null, tTab = O.store.get("ops_winter_ttab", "sfc");
  T_TABS.forEach((t) => {
    const b = document.createElement("button");
    b.className = "tab"; b.type = "button"; b.setAttribute("role", "tab"); b.textContent = t.label; b.setAttribute("aria-selected", t.id === tTab);
    b.addEventListener("click", () => { tTab = t.id; O.store.set("ops_winter_ttab", tTab); document.querySelectorAll("#tTabs .tab").forEach((x) => x.setAttribute("aria-selected", x === b)); if (data) renderDiag(...lastWin); });
    $("tTabs").appendChild(b);
  });
  let lastWin = [0, 0];

  /* Per-model hourly diagnostics, computed once per load. */
  let diagLogged = false;
  function prepDet(dt, nw) {
    nwsW = nw; diagLogged = false;
    if (!dt || dt.empty) { det = null; return; }
    det = dt;
    det.rows = {};
    Object.keys(det.models).forEach((id) => { const md = det.models[id]; det.rows[id] = W.series(md.h, det.times.length, md.elev); });
    det.nwsAxis = nw && nw.ok ? C.nws.onAxis(nw, det.ms) : null;
  }

  function renderDiag(msStart, msEnd) {
    lastWin = [msStart, msEnd];
    if (!det) tlNote("The deterministic models are unavailable, so the site timeline can't be built. Ensemble snow odds above are unaffected.");
    if (!det) { $("ptCard").innerHTML = '<div class="section-title">Precipitation type &amp; transitions</div><p class="msg">Deterministic models are unavailable, so precipitation type and profiles can\'t be shown. Ensemble snow odds above are unaffected.</p>'; $("amtCard").innerHTML = ""; return; }
    const idx = det.ms.map((m, i) => (m >= msStart && m <= msEnd ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) tlNote("The deterministic models don't reach this window (they run 2–5 days), so there is no site timeline for it.");
    if (!idx.length) { $("ptCard").innerHTML = '<div class="section-title">Precipitation type &amp; transitions</div><p class="msg">The deterministic models don\'t reach this window (they run 2–5 days).</p>'; $("amtCard").innerHTML = ""; return; }
    const s = idx[0], e = idx[idx.length - 1] + 1, ids = DET.map((m) => m.id).filter((id) => det.models[id]);
    if (selH == null || selH < s || selH >= e) selH = (() => { for (const id of ids) { const k = det.rows[id].findIndex((r, i) => i >= s && i < e && r.wet); if (k >= 0) return k; } return s; })();
    renderPtype(ids, s, e);
    if (!diagLogged) { logPtype(ids, s, e); diagLogged = true; }
    renderAmounts(ids, s, e);
    renderTemps(ids, s, e);
    renderTimeline(ids, s, e);
  }

  /* timeline rows: model type, NWS wording type, experimental profile type */
  function renderPtype(ids, s, e) {
    const times = det.times.slice(s, e), n = times.length, A = det.nwsAxis;
    const tpl = `grid-template-columns:150px repeat(${n},minmax(5px,1fr))`;
    const cell = (t, i, title, sens) => { const c = t && TYPE[t] ? TYPE[t][1] : null; return `<div class="strip-cell${O.hourOf(times[i]) === 0 ? " d0" : ""}${s + i === selH ? " sel" : ""}${sens ? " rs" : ""}" data-i="${s + i}" style="background:${c || "var(--raised)"}" title="${O.esc(title)}"></div>`; };
    const diag = (b) => `${lab(b.type)}${b.detail ? ` (${b.detail})` : ""} · PA ${b.PA.toFixed(1)}, NA ${b.NA.toFixed(1)}, surface ${b.sfcWarm.toFixed(1)} J/kg`;
    const lab = (t) => (t ? TYPE[t][0] : "no precip");
    const head = `<div class="strip-row" style="${tpl}"><div></div>${times.map((t, i) => `<div class="strip-lab day">${O.hourOf(t) === 0 || i === 0 ? O.fmtDay(O.dayOf(t)).slice(0, 3) : ""}</div>`).join("")}</div>` +
      `<div class="strip-row" style="${tpl}"><div></div>${times.map((t) => `<div class="strip-lab">${O.hourOf(t) % 6 === 0 && O.hourOf(t) ? O.fmtHour(O.hourOf(t)) : ""}</div>`).join("")}</div>`;
    const grp = (title) => `<div class="strip-row" style="grid-template-columns:1fr"><div class="kicker" style="margin-top:6px">${title}</div></div>`;
    const modelRows = ids.map((id) => `<div class="strip-row" style="${tpl}"><div class="strip-name">${O.esc(DNAMES[id])}</div>${times.map((t, i) => { const r = det.rows[id][s + i]; const ty = r.wet ? r.codeType || r.split : null; return cell(ty === "none" ? null : ty, i, `${DNAMES[id]} · ${O.fmtWhen(t)} · ${lab(ty === "none" ? null : ty)}${r.wet ? ` · ${r.precipIn.toFixed(2)}"/h` : ""}`); }).join("")}</div>`).join("");
    const nwsRow = A ? `<div class="strip-row" style="${tpl}"><div class="strip-name bold" style="color:var(--ev)">NWS wording</div>${times.map((t, i) => { const ty = A.ptype[s + i]; const w = A.weather[s + i]; return cell(ty, i, `NWS · ${O.fmtWhen(t)} · ${w && w.length ? w.map((c) => `${c.coverage || ""} ${c.intensity || ""} ${c.weather}`.trim()).join(", ").replace(/_/g, " ") : "none"}`); }).join("")}</div>` : "";
    const profIds = ids.filter((id) => det.rows[id].some((r) => r.bour));
    const profRows = profIds.map((id) => `<div class="strip-row" style="${tpl}"><div class="strip-name">${O.esc(DNAMES[id])}${(() => { const g = Math.max(0, ...det.rows[id].map((r) => (r.covP && r.covP.lowGap) || 0)); return g > W.COVERAGE.coarseGap ? ` <span class="ltd" title="Largest gap between levels overlapping the lowest 3 km: ${Math.round(g)} m. Provisional threshold ${W.COVERAGE.coarseGap} m.">COARSE</span>` : ""; })()}</div>${times.map((t, i) => { const r = det.rows[id][s + i]; const ty = r.bour ? r.bour.type : null;
      return cell(ty, i, `${DNAMES[id]} profile · ${O.fmtWhen(t)} · ${ty ? `${r.bour.repSensitive ? "REPRESENTATION SENSITIVE · linear: " : ""}${diag(r.bour)}${r.bour.repSensitive ? ` · step layers: ${diag(r.bour.alt)}` : ""}${r.covP && r.covP.lowGapSpan ? ` · largest gap ${Math.round(r.covP.lowGap)} m (${Math.round(r.covP.lowGapSpan[0])}–${Math.round(r.covP.lowGapSpan[1])} m)` : ""}` : r.wet ? `fails coverage checks: ${(r.bour && r.bour.unavailable ? r.bour.unavailable : (r.covP && r.covP.why) || ["no profile"]).join("; ")}` : "no precip"}`, r.bour && r.bour.type && r.bour.repSensitive); }).join("")}</div>`).join("");
    const nSens = profIds.reduce((a, id) => a + det.rows[id].slice(s, e).filter((r) => r.bour && r.bour.type && r.bour.repSensitive).length, 0);
    /* transitions per model, by model type; and the spread of each transition across models */
    const tr = ids.map((id) => { const types = det.rows[id].map((r) => (r.wet ? r.codeType || r.split : null)); return { id, first: types.findIndex((x, i) => i >= s && i < e && x && x !== "none"), list: W.transitions(types, s, e) }; });
    const firstWet = Math.min(...tr.map((m) => (m.first < 0 ? Infinity : m.first))), firstWetOk = isFinite(firstWet); // earliest hour any model has precipitation
    const byKind = {};
    tr.forEach((m) => m.list.forEach((x) => { const k = `${TYPE[x.from][0]} → ${TYPE[x.to][0]}`; (byKind[k] = byKind[k] || []).push({ id: m.id, ms: det.ms[x.i] }); }));
    const loc = (ms) => O.fmtLocal(C.time.toLocal(ms, det.tz));
    /* models whose type changes read the same, hour for hour, share one row (model order kept) */
    const trGroups = [];
    tr.forEach((m) => { const html = m.first < 0 ? '<span class="msg">no precipitation in window</span>' : m.list.length ? m.list.map((x) => `${TYPE[x.from][0]} → ${TYPE[x.to][0]} <span class="mono">${loc(det.ms[x.i])}</span>`).join(" · ") : `${TYPE[(det.rows[m.id][m.first].codeType || det.rows[m.id][m.first].split)][0]} throughout`;
      const g = trGroups.find((x) => x.html === html); if (g) g.ids.push(m.id); else trGroups.push({ html, ids: [m.id] }); });
    const nwsTr = A ? (() => { const types = A.ptype.map((x) => x || null); return W.transitions(types, s, e).map((x) => `${TYPE[x.from][0]} → ${TYPE[x.to][0]} ${loc(det.ms[x.i])}`); })() : [];
    $("ptCard").innerHTML = `<div class="section-title">Precipitation type &amp; transitions</div>
      <p class="section-sub">Hours with precipitation (≥ 0.1 mm/h) only. Model type is each model's own weather code; the profile rows are an experimental reading of each model's temperature profile (Bourgouin method, see "Precip type methods"). <b>Click an hour</b> for the profiles. Counts of models are not probabilities.</p>
      <div class="tablewrap strip-scroll" id="ptStrip"><div class="strip">${head}${grp("Model weather code")}${modelRows}${nwsRow ? grp("NWS (official wording; can include sleet)") + nwsRow : ""}${profRows ? grp("Profile type · experimental") + profRows : ""}</div></div>
      ${profRows ? `<p class="msg" style="margin-top:6px">${nSens ? `<span class="repsens">REP-SENSITIVE</span> ${nSens} model-hour${nSens > 1 ? "s" : ""} (dashed outline): the two ways of turning the model's levels into layers give different profile types. Hover or click for both diagnoses.` : "No representation-sensitive hours: both layer representations give the same profile type in this window."}</p>` : ""}
      <div class="legend">${Object.entries(TYPE).filter(([k]) => k !== "none").map(([k, [w, c]]) => `<span><i class="sw" style="background:${c};height:10px"></i>${w}</span>`).join("")}<span><i class="sw" style="background:var(--raised);height:10px;border:1px solid var(--line)"></i>No precip / not available</span></div>
      <div class="tablewrap" style="margin-top:10px"><table><thead><tr><th>Model</th><th style="text-align:left">Type changes (model weather code)</th></tr></thead><tbody>${trGroups.map((g) => `<tr><td style="white-space:normal">${g.ids.length > 1 ? `<b>${g.ids.length} models</b><br><span class="msg">${O.esc(g.ids.map((id) => DNAMES[id]).join(", "))}</span>` : O.esc(DNAMES[g.ids[0]])}</td><td style="text-align:left;white-space:normal">${g.html}</td></tr>`).join("")}
      ${A ? `<tr class="nwscol"><td><span class="src-nws">NWS</span></td><td style="text-align:left;white-space:normal">${nwsTr.length ? O.esc(nwsTr.join(" · ")) : '<span class="msg">no type change in NWS wording</span>'}</td></tr>` : ""}</tbody></table></div>
      ${Object.keys(byKind).length ? `<p class="msg" style="margin-top:8px">Transition timing across models: ${Object.entries(byKind).map(([k, v]) => { const t = v.map((x) => x.ms).sort((a, b) => a - b); return `<b style="color:var(--text)">${O.esc(k)}</b> ${loc(t[0])}${t.length > 1 ? ` – ${loc(t[t.length - 1])}` : ""} (${v.length} model${v.length > 1 ? "s" : ""})`; }).join(" · ")}.</p>` : ""}
      <div id="profPanel"></div>`;
    O.stripPager($("ptStrip"), times, { sel: selH == null ? null : selH - s, dense: true, start: !firstWetOk ? null : Math.max(0, firstWet - s - 1) }); // hour pages: no sideways drag on a phone; about 48 h at once on a wide desktop
    $("ptStrip").addEventListener("click", (ev) => { const c = ev.target.closest("[data-i]"); if (!c) return; selH = +c.dataset.i; renderPtype(ids, s, e); });
    renderProfile(ids);
  }

  /* temperature profiles of every model at the selected hour */
  /* ---------- Site timeline (PROTOTYPE, heads-up#76 8007524812) ----------
     One site, one hourly row per lane (precipitation type from the models and from NWS wording, snow per hour, ice,
     wind gust, visibility, and what the observation log recorded), the times that matter in local time, and one line on
     the top impact. A short list of nearby preset sites uses the NWS point forecast alone. Nothing new is fetched for
     the selected site: models, NWS grid and log are what this page already loads. Shown on preview deployments and with
     #timeline only, until the owner decides. */
  /* on with #timeline in the address (the location card's share link keeps the hash, not other parameters), with
     ?timeline=1 where the browser still reports the address the page was opened with, and on pages.dev previews */
  const TL_ON = (() => { const nav = (performance.getEntriesByType && performance.getEntriesByType("navigation")[0]) || {}, has = (u) => { try { return new URL(u, location.href).searchParams.get("timeline") === "1"; } catch (e) { return false; } };
    return /(^#|[#&])timeline(&|=|$)/.test(location.hash) || has(nav.name || "") || /\.pages\.dev$/.test(location.hostname); })();
  const TL_HEAD = '<div class="section-title" id="tlTitle">Site timeline <span class="flag">PROTOTYPE</span></div>';
  const OBS_T = { snow: "snow", graupel: "snow", sleet: "sleet", freezing_rain: "freezing", freezing_drizzle: "freezing", rain: "rain", drizzle: "rain", none: "none" };
  const tlRegion = { key: null, rows: null, busy: false };
  function tlNote(text) { if (!TL_ON) return; const c = $("tlCard"); c.hidden = false; c.innerHTML = `${TL_HEAD}<p class="msg unavail">${O.esc(text)}</p>`; }
  function tlObs() {
    const L = O.location;
    return O.store.get(O.LOG_KEYS.observations, []).filter((o) => o && o.location && Math.abs(o.location.lat - L.lat) < 0.3 && Math.abs(o.location.lon - L.lon) < 0.3)
      .map((o) => ({ ms: Date.parse(o.validUtc), types: o.types || [], certainty: o.certainty, source: o.source })).filter((o) => isFinite(o.ms));
  }
  function renderTimeline(ids, s1, e) {
    if (!TL_ON) return;
    const nowMs = Date.now();
    /* the rows also show the last 12 hours, where the observation log can sit beside what was forecast */
    const back = det.ms.findIndex((m) => m + 3600e3 > nowMs - 12 * 3600e3), s = back >= 0 && back < s1 ? back : s1;
    const t = tlDraw({ card: $("tlCard"), tz: det.tz, ms: det.ms, times: det.times, s, e, nowMs, name: O.location.name || "This site",
      models: ids.map((id) => ({ id, rows: det.rows[id] })), nws: det.nwsAxis, obs: tlObs() });
    tlRegional(t, s, e);
  }
  /* One site's timeline into a card, kept short: headline, an optional line under it, the forecast grid (rows with
     nothing to show for the whole window are left out), the observed block on the same hours, one legend of the states
     actually drawn, and everything else behind one closed Details toggle.
     Top-impact wording, in order: freezing rain, sleet, heavy snow (1"/h or 4" total), snow, gusts of 40+ mph, then
     visibility under 1 mi (winter.TL); it chooses words only and changes no forecast.
     ctx: {card, idp?, head?, tz, ms, times?, s, e, nowMs, name, models: [{id, rows}], nws, obs, top?, headline?, badge?,
     snowRows?: [{name, note, cell, has}], obsRow?, obsTitle?, details?: html, detailsLead?: html} */
  function tlDraw(ctx) {
    const { card, ms, s, e, nowMs } = ctx, A = ctx.nws, id = ctx.idp || "tl", { loc, span } = tlFmt(ctx.tz);
    const t = W.siteTimeline({ ms, s, e, models: ctx.models, nws: A, obs: ctx.obs || [], nowMs, fmt: loc, range: span });
    const times = (ctx.times || ms.map((m) => C.time.toLocal(m, ctx.tz))).slice(s, e), n = times.length, tpl = `grid-template-columns:150px repeat(${n},minmax(5px,1fr))`;
    const nowI = t.hours.findIndex((h) => nowMs >= h.ms && nowMs < h.ms + 3600e3);
    const used = new Set();
    const cls = (i, extra) => `strip-cell tl${O.hourOf(times[i]) === 0 ? " d0" : ""}${i === nowI ? " now" : ""}${extra ? " " + extra : ""}`;
    const miss = (i, what) => (used.add("miss"), `<div class="${cls(i, "tl-miss")}" title="${O.esc(`${O.fmtWhen(times[i])} · ${what}: no data`)}"></div>`);
    const fill = (i, bg, title, extra) => `<div class="${cls(i, extra)}" style="background:${bg}" title="${O.esc(`${O.fmtWhen(times[i])} · ${title}`)}"></div>`;
    const tyName = (k) => (k && TYPE[k] ? TYPE[k][0] : "no precip");
    const mix = (c, p) => `color-mix(in srgb, ${c} ${Math.round(p)}%, var(--raised))`;
    const snowBg = (v) => (v >= 0.05 ? (used.add("snow"), mix(TYPE.snow[1], 25 + Math.min(1, v) * 75)) : "var(--raised)");
    const ty = (k) => (k ? (used.add(k), TYPE[k][1]) : "var(--raised)");
    const lvl = (v, cuts, tag) => { const k = cuts.findIndex((c) => v >= c); if (k < 0) return "var(--raised)"; used.add(tag + k); return ["var(--action)", "var(--prepare)", "var(--monitor)"][k]; };
    const H = { miss, fill, mix, snowBg, tyName, times, cls, ty, used };
    /* a lane is drawn unless it has nothing to show all window: no notable hour, and not wholly missing (a wholly missing
       lane stays, hatched, so missing data is never hidden) */
    const lane = (name, f, note, has, extra) => ({ html: `<div class="strip-row${extra ? " " + extra : ""}" style="${tpl}"><div class="strip-name"${note ? ` title="${O.esc(note)}"` : ""}>${name}</div>${t.hours.map((h, i) => f(h, i)).join("")}</div>`,
      keep: !has || t.hours.some((h, i) => has(h, i) === true) || t.hours.every((h, i) => has(h, i) === null) });
    const gustV = (h) => (h.nws.gustMph == null ? null : h.nws.gustMph), visV = (h) => h.nws.visMi;
    const snowLanes = ctx.snowRows ? ctx.snowRows.map((r) => ({ ...r, f: (h, i) => r.cell(h, i, H) })) : [{ name: "Snow · models", note: "Median hourly snowfall across the models (as each model reports it)",
      has: (h) => (h.model.snowIn == null ? null : h.model.snowIn >= 0.05),
      f: (h, i) => (h.model.snowIn == null ? (h.nws.snowIn != null && h.nws.type === "snow" ? fill(i, snowBg(h.nws.snowIn), `NWS snow about ${h.nws.snowIn.toFixed(2)}"/h (its interval total spread evenly)`, "tl-alt") : miss(i, "snow per hour"))
        : fill(i, snowBg(h.model.snowIn), `models (median): ${h.model.snowIn.toFixed(2)}" snow`)) }];
    /* lanes are rendered after the keep test so the legend lists only what is drawn */
    const specs = [
      { name: "Type · models", note: "Most common type when at least half the models with data have precipitation", always: true,
        f: (h, i) => (h.model.type === undefined ? miss(i, "models") : fill(i, ty(h.model.type), `models: ${tyName(h.model.type)} (${h.model.wet} of ${h.model.n} with data wet)`)) },
      { name: "Type · NWS", note: "NWS forecast wording; the only source that names sleet", always: true,
        f: (h, i) => (h.nws.type === undefined ? miss(i, "NWS") : fill(i, ty(h.nws.type), `NWS wording: ${tyName(h.nws.type)}`)) },
      ...snowLanes,
      { name: "Ice · NWS", has: (h) => (h.nws.type === undefined ? null : h.nws.type === "freezing" || h.nws.type === "sleet"),
        f: (h, i) => (h.nws.type === undefined ? miss(i, "NWS ice") : h.nws.type === "freezing" || h.nws.type === "sleet" ? fill(i, ty(h.nws.type), `NWS: ${tyName(h.nws.type)}${h.nws.iceIn ? ` · ice about ${h.nws.iceIn.toFixed(3)}"/h (interval total spread evenly)` : ""}`) : fill(i, "var(--raised)", "NWS: no sleet or freezing rain")) },
      { name: "Gust · NWS", has: (h) => (gustV(h) == null ? null : gustV(h) >= 25),
        f: (h, i) => (gustV(h) == null ? miss(i, "NWS gust") : fill(i, lvl(gustV(h), [58, 40, 25], "g"), `NWS gust ${Math.round(gustV(h))} mph`)) },
      { name: "Vis · NWS", has: (h) => (visV(h) == null ? null : visV(h) < 1),
        f: (h, i) => (visV(h) == null ? miss(i, "NWS visibility") : fill(i, lvl(-visV(h), [-0.25, -0.5, -1 + 1e-9], "v"), `NWS visibility ${visV(h) < 10 ? visV(h).toFixed(2) : Math.round(visV(h))} mi`)) },
    ].map((x) => ({ x, keep: x.always || lane(x.name, () => "", x.note, x.has).keep }));
    const rows = specs.filter((y) => y.keep).map((y) => lane(y.x.name, y.x.f, y.x.note).html);
    const hidden = specs.filter((y) => !y.keep).map((y) => y.x.name);
    const obsRow = ctx.obsRow ? lane(ctx.obsRow.name, (h, i) => ctx.obsRow.cell(h, i, H), ctx.obsRow.note, null, "tl-obs-row").html
      : lane("Observed", (h, i) => { if (!h.obs.length) return `<div class="${cls(i, "tl-none")}" title="${O.esc(`${O.fmtWhen(times[i])} · ${h.ms > nowMs ? "not yet" : "no report in your observation log"}`)}"></div>`;
        const k = h.obs.map((o) => o.types.map((x) => OBS_T[x]).find((x) => x && x !== "none")).find(Boolean) || "none"; used.add(k === "none" ? "obsdry" : "obs"); if (k !== "none" && !used.obsK) used.obsK = k;
        return fill(i, k === "none" ? "var(--bg)" : TYPE[k][1], `observed (your log): ${h.obs.map((o) => o.types.join(" + ").replace(/_/g, " ")).join("; ")}`, "tl-obs"); }, "Reports saved in the observation log below; never a forecast", null, "tl-obs-row").html;
    const labs = `<div class="strip-row" style="${tpl}"><div></div>${times.map((x) => `<div class="strip-lab">${O.hourOf(x) % 6 === 0 && O.hourOf(x) ? O.fmtHour(O.hourOf(x)) : ""}</div>`).join("")}</div>`;
    const head = `<div class="strip-row" style="${tpl}"><div></div>${times.map((x, i) => `<div class="strip-lab day">${O.hourOf(x) === 0 || i === 0 ? O.fmtDay(O.dayOf(x)).slice(0, 3) : ""}</div>`).join("")}</div>${labs}`;
    /* observations sit in their own block under the forecast grid: a heading, the hour labels again, then the observed
       lane, on the same columns (the pager leaves the one-child heading row alone) */
    const obsBlock = `<div class="strip-row tl-obs-head" id="${id}ObsHead"><div class="tl-obs-title">${O.esc(ctx.obsTitle || "What was observed · your log")}</div></div>${labs}${obsRow}`;
    const src = (a) => (a && a.length ? ` <span class="msg">(${a.join(" + ")})</span>` : "");
    const chg = (l) => (l.length ? l.map((x) => `${TYPE[x.from][0]} → ${TYPE[x.to][0]} <span class="mono">${O.esc(loc(x.ms))}</span>`).join(" · ") : '<span class="msg">none</span>');
    const kv = [
      ["Starts", t.onset ? `<span class="mono">${O.esc(loc(t.onset.ms))}</span>${src(t.onset.src)}` : '<span class="msg">no snow, sleet or freezing rain in this window</span>'],
      ["Ends", t.end ? `<span class="mono">${O.esc(loc(t.end.ms))}</span>${src(t.end.src)}` : '<span class="msg">none</span>'],
      ["Heaviest snow", t.peak && t.peak.src === "models" ? `${t.peak.in.toFixed(2)}"/h at <span class="mono">${O.esc(loc(t.peak.ms))}</span>${src([t.peak.src])}` : t.peak ? '<span class="msg">NWS gives 6-hour totals only</span>' : '<span class="msg">none</span>'],
      ["Snow total", t.snowTotal && t.snowTotal.in < 0.05 ? '<span class="msg">none</span>' : t.snowTotal ? `about ${t.snowTotal.in.toFixed(1)}"${src([t.snowTotal.src + (t.snowTotal.hours < t.snowTotal.of ? `, ${t.snowTotal.of - t.snowTotal.hours} of ${t.snowTotal.of} h missing` : "")])}` : '<span class="msg">no data</span>'],
      ["Type changes · models", chg(t.modelChanges)], ["Type changes · NWS", A ? chg(t.nwsChanges) : '<span class="msg">NWS unavailable</span>'],
      ["Sleet / freezing rain", t.ice ? `<span class="mono">${O.esc(span(t.ice.s, t.ice.e))}</span>${t.ice.iceIn >= 0.01 ? ` · NWS ice about ${t.ice.iceIn.toFixed(2)}"` : ""}` : '<span class="msg">none</span>'],
      ["Strongest gust", t.gust ? `${Math.round(t.gust.mph)} mph at <span class="mono">${O.esc(loc(t.gust.ms))}</span>${src(["NWS"])}` : '<span class="msg">no data</span>'],
      ["Lowest visibility", t.lowVis ? `${t.lowVis.minMi < 0.25 ? "under 1/4" : t.lowVis.minMi.toFixed(2)} mi, under 1 mi <span class="mono">${O.esc(span(t.lowVis.s, t.lowVis.e))}</span>${src(["NWS"])}` : A && t.hours.some((h) => h.nws.visMi != null) ? '<span class="msg">1 mi or more throughout</span>' : '<span class="msg">no data</span>'],
    ];
    const sw = (st, label) => `<span><i class="sw tl-key${st}"></i>${label}</span>`;
    const legend = [
      ...[["snow", "Snow"], ["sleet", "Sleet"], ["freezing", "Freezing rain"], ["rain", "Rain"], ["mix", "Mix"]].filter(([k]) => used.has(k)).map(([k, l]) => `<span><i class="sw" style="background:${TYPE[k][1]}"></i>${l}</span>`),
      ...[["g2", "Gust 25+"], ["g1", "Gust 40+"], ["g0", "Gust 58+"], ["v2", "Vis < 1 mi"], ["v1", "Vis < 1/2"], ["v0", "Vis < 1/4"]].filter(([k]) => used.has(k)).map(([k, l]) => `<span><i class="sw" style="background:${["var(--action)", "var(--prepare)", "var(--monitor)"][+k[1]]}"></i>${l}</span>`),
      ...(used.has("obs") ? [`<span><i class="sw tl-key tl-obs" style="background:${TYPE[used.obsK || "snow"][1]}"></i>Observed</span>`] : []), ...(used.has("obsdry") ? [`<span><i class="sw tl-key tl-obs" style="background:var(--bg)"></i>Observed dry</span>`] : []),
      ...(used.has("miss") ? [sw(" tl-miss", "No data")] : []), ...(nowI >= 0 ? [sw(" tl-now", "Now")] : []),
    ];
    card.hidden = false;
    card.innerHTML = `${ctx.head || TL_HEAD}${ctx.top || ""}
      <div class="tl-impact" id="${id}Impact">${ctx.headline || `<span class="kicker">Top impact</span> ${O.esc(t.impact.text)}`}</div>
      ${ctx.badge || ""}
      <div class="tablewrap strip-scroll" id="${id}Strip"><div class="strip">${head}${rows.join("")}${obsBlock}</div></div>
      <div class="legend tl-legend" id="${id}Legend">${legend.join("")}</div>
      <details class="tl-details" id="${id}Details"><summary>Details</summary>
        ${ctx.detailsLead || ""}
        <p class="msg">${O.esc(ctx.sub || `${ctx.name}: one column an hour from 12 hours ago, times in ${O.tzShort(ctx.tz)}. Forecast rows above (models and NWS kept apart), what was observed below; hatched means no data.`)}${hidden.length ? ` Not shown (nothing all window): ${O.esc(hidden.join(", "))}.` : ""}</p>
        <dl class="tl-kv">${kv.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
        ${ctx.details || ""}
      </details>
      <div id="${id}Region"></div>`;
    const first = t.onset ? t.hours.findIndex((h) => h.ms === t.onset.ms) : -1;
    O.stripPager($(`${id}Strip`), times, { dense: true, nowIdx: nowI, start: nowI >= 0 ? Math.max(0, nowI - 3) : first < 0 ? null : Math.max(0, first - 1) });
    return t;
  }
  /* local times: the day once, and a span on one day names it once ("THU DEC 24 4a – 1p") */
  function tlFmt(tz = det.tz) {
    const L = (ms) => C.time.toLocal(ms, tz), loc = (ms) => O.fmtLocal(L(ms));
    return { loc, span: (a, b) => { const x = L(a), y = L(b); return `${O.fmtLocal(x)} – ${O.fmtLocal(y, x.slice(0, 10) !== y.slice(0, 10))}`; } };
  }
  /* nearby preset sites: the NWS point forecast only (the models stay with the selected site) */
  function tlRegional(self, s, e) {
    const L = O.location, rad = Math.PI / 180, { loc, span } = tlFmt();
    const km = (a, b, c, d) => 12742 * Math.asin(Math.sqrt(Math.sin((c - a) * rad / 2) ** 2 + Math.cos(a * rad) * Math.cos(c * rad) * Math.sin((d - b) * rad / 2) ** 2));
    const near = O.PRESETS.map(([name, lat, lon]) => ({ name, lat, lon, km: km(L.lat, L.lon, lat, lon) })).filter((x) => x.km > 10 && x.km < 250).sort((a, b) => a.km - b.km).slice(0, 5);
    const key = `${L.lat},${L.lon}|${det.ms[s]}|${det.ms[e - 1]}`, host = $("tlRegion");
    const draw = () => {
      if (!host.isConnected) return;
      const rs = tlRegion.key === key && tlRegion.rows ? tlRegion.rows : near.map((x) => ({ ...x, loading: true }));
      const item = (name, sub, text, starts, k, self) => `<li class="tl-site${self ? " tl-self" : ""}"><div class="tl-site-h"><div><b>${O.esc(name)}</b> <span class="msg">${O.esc(sub)}</span></div>${k == null ? "" : `<button class="btn ghost sm" type="button" data-tl-open="${k}">OPEN</button>`}</div><p class="tl-site-t">${text}</p></li>`;
      host.innerHTML = `<div class="kicker" style="margin-top:12px">Nearby sites · NWS point forecast only</div>
        <ul class="tl-sites">${item(L.name || "This site", "this site · models + NWS", O.esc(self.impact.text), self.onset ? loc(self.onset.ms) : "", null, true)}
        ${rs.map((r, k) => item(r.name, `${Math.round(r.km * 0.621371)} mi away`, r.loading ? '<span class="msg">Loading NWS…</span>' : r.fail ? `<span class="msg unavail">${O.esc(r.fail)}</span>` : O.esc(r.t.impact.text), r.t && r.t.onset ? loc(r.t.onset.ms) : "", k)).join("")}</ul>
        ${near.length ? "" : '<p class="msg">No preset sites within 150 miles of this point.</p>'}`;
      host.querySelectorAll("[data-tl-open]").forEach((b) => b.addEventListener("click", () => { const r = near[+b.dataset.tlOpen]; O.setLocation({ name: r.name, lat: r.lat, lon: r.lon }); }));
    };
    draw();
    if (tlRegion.key === key || !near.length) return;
    tlRegion.key = key; tlRegion.rows = null; const my = runGen, out = near.map((x) => ({ ...x, loading: true }));
    let next = 0;
    const one = async () => { while (next < near.length) { const k = next++, x = near[k];
      const nw = await O.Data.loadNWS({ lat: x.lat, lon: x.lon }).catch(() => null);
      if (my !== runGen || tlRegion.key !== key) return;
      const ax = nw && nw.ok ? C.nws.onAxis(nw, det.ms) : null;
      out[k] = ax ? { ...x, t: W.siteTimeline({ ms: det.ms, s, e, models: [], nws: ax, nowMs: Date.now(), fmt: loc, range: span }) } : { ...x, fail: nw && nw.reason ? nw.reason : "NWS unavailable" };
      tlRegion.rows = out.slice(); draw(); } };
    Promise.all([one(), one()]).catch(() => {});
  }

  /* ---------- Replay (preview only; heads-up#76, ChatGPT 8007757376) ----------
     #replay in the address shows a second timeline card at the top of the page, built ONLY from fixed inputs kept in
     the repository (docs/beta/winter-replay/): an archived Dec 24 snapshot (HRRR and RRFS 12Z Dec 23, the NWS grid,
     METARs) and a clearly labelled SYNTHETIC snow-to-ice night. Nothing live is read for it and nothing live changes.
     It adds, from those inputs only: snow per model (HRRR, RRFS at the production 7:1 baseline, RRFS ASNOW side by
     side), which model carries each stretch of snow, and the replay-only "HRRR and RRFS show snow" agreement badge
     (rule A2 from the offline test). */
  const RP_ON = /(^#|[#&])replay(&|=|$)/.test(location.hash);
  /* the 4th field says how a case's model rows are timed: the archive's rows are hour-ending (APCP/ASNOW over the hour
     before their valid time), so they move one column to sit with the observed report from the same hour */
  const RP_CASES = [["dec24", "dec24-snapshot.json", "Dec 24 snapshot", "hour-ending"], ["snowice", "snow-ice-synthetic.json", "Snow-to-ice (synthetic)", "column"]];
  const RP_NAMES = { hrrr: "HRRR", rrfs: "RRFS" };
  const rp = { data: {}, busy: null };
  const rpState = () => { const q = new URLSearchParams(location.hash.slice(1)); const c = RP_CASES.find((x) => x[0] === q.get("replay")) || RP_CASES[0]; return { cs: c[0], site: q.get("site") || "cvg" }; };
  function rpGo(cs, site) {
    const q = new URLSearchParams(location.hash.slice(1)); q.set("replay", cs); q.set("site", site);
    try { history.replaceState(null, "", `${location.pathname}${location.search}#${q.toString().replace(/=(&|$)/g, "$1")}`); } catch (e) { location.hash = q.toString(); }
    rpRender();
  }
  /* commercial profile (preview, ?data=commercial): the NWS forecast and our NOAA NBM and HRRR point files only, through
     assets/winter-commercial.js; no Open-Meteo request of any kind. The ensemble odds and the profiles say plainly that they
     are not in our data yet. */
  let com = null;
  async function runCommercial(my) {
    const WC = window.WinterCommercial, where = { lat: O.location.lat, lon: O.location.lon };
    $("runBtn").disabled = true; O.beginLoad(null); com = null; renderCommercial();
    $("runMsg").className = "msg"; $("runMsg").textContent = "Requesting the NWS forecast and our NOAA point files (commercial profile, no Open-Meteo)…";
    const [nw, ...files] = await Promise.all([O.Data.loadNWS(where), ...WC.SOURCES.map((s) => O.Data.getJSON(O.Data.pointsUrl(s.file), 10).catch(() => null))]);
    /* no NWS zone: the venue's or our site's own zone, else null (UTC, labelled unknown), never a guess (P12) */
    let tz = null; try { tz = await O.Data.nwsZone(where.lat, where.lon); } catch (e) { tz = WC.zoneFor(files, where, O.Data.validZone(O.location.tz)); /* the point's own zone, as Model Blend */ }
    if (my !== runGen) return;
    $("runBtn").disabled = false;
    com = { inputs: { nw, files, where, now: Date.now() }, tz };
    const r = comBuild(), n = Object.keys(r.used).length + (r.nwsOk ? 1 : 0);
    const problems = [...(r.nwsOk ? [] : [`NWS: ${r.nwsReason || "no answer"}`]), ...r.missing.map((m) => `${m.name}: ${m.why}`)];
    /* nothing loaded is NO DATA, never "partial" (dataStatus would say PARTIAL DATA for any problem list) */
    if (n) O.dataStatus(problems, tz); else O.setChip("NO DATA", "err", problems.join("\n") || "No source answered.");
    /* outside every point site (Brad's Dec 29 line, item 3): said first, in plain words */
    const notCovered = !Object.keys(r.used).length && r.notHere.length > 0;
    $("runMsg").textContent = !n ? "No source is available here on the commercial profile."
      : (notCovered ? "Not covered: no point site near this location, so this is the NWS forecast only · " : `Loaded ${n} source${n === 1 ? "" : "s"} on the commercial profile · `) + `times in ${tz}`;
    renderCommercial();
  }
  /* the window picker (24, 48 or 72 h; "Active event" is not offered on this profile) decides how far the amounts run */
  const comBuild = () => window.WinterCommercial.build({ ...com.inputs, hours: +$("win").value || 72, P: window.OpsPoint, N: C.nws });
  /* the day-by-day and chart cards as the page first draws them: a new load (another location, the button) puts them back
     exactly, so nothing of the last location's table or chart stays behind, hidden or not, while the next one loads */
  const DAILY0 = { title: $("dailyTitle").textContent, daily: $("daily").innerHTML, chartTitle: $("chartTitle").textContent, chartSub: $("chartSub").innerHTML, legend: $("legend").innerHTML, tabs: $("tabs").hidden };
  function comReset() {
    $("dailyTitle").closest(".card").hidden = true; $("chartTitle").closest(".card").hidden = true;
    if (chart) { chart.destroy(); chart = null; }
    $("dailyTitle").textContent = DAILY0.title; $("daily").innerHTML = DAILY0.daily; $("chartTitle").textContent = DAILY0.chartTitle;
    $("chartSub").innerHTML = DAILY0.chartSub; $("legend").innerHTML = DAILY0.legend; $("tabs").hidden = DAILY0.tabs;
  }
  /* the lead card is block content (paragraphs and a list), so it replaces the card's body, as the personal read does. Its title
     names forecast snow and ice, not what sticks: this profile does not judge surface accumulation (Brad, heads-up#84) */
  const comLead = (html) => { $("winterRead").innerHTML = `<div class="section-title" id="wrTitle">Forecast snow and ice, and when</div><div id="wrBody" class="wc-leadbox">${html}</div>`; };
  /* with the heatmap drawn, the exact odds table is the drilldown: closed under it, every window still there; without it
     (a new load, no odds in the file) the table stands where it was */
  function oddsFold(on) {
    const tw = $("odds").closest(".tablewrap"); let fold = tw.closest("details.wc-odds-fold");
    if (on && !fold) { fold = document.createElement("details"); fold.className = "wc-odds-fold"; fold.innerHTML = "<summary>Every 6-hour window, as a table</summary>"; tw.before(fold); fold.append(tw); }
    if (!on && fold) { fold.before(tw); fold.remove(); }
  }
  /* the running-total chart in the amounts card: one line per source (WinterCommercial.runTotals), each stopping where its
     source stops with a dot there; a range where an interval crosses the window's start is a thin band. Never summed */
  let amtChart = null;
  function amtRunChart(r, tz) {
    /* tz null: the zone is unknown, so times in UTC say so (never O.tzShort(null), which would show the browser's zone) */
    const zl = tz ? O.tzShort(tz) : window.WinterCommercial.FOLD.tzUnknown; tz = tz || "UTC";
    if (amtChart) { amtChart.destroy(); amtChart = null; }
    const cv = $("amtChart"); if (!cv) return;
    const RT = window.WinterCommercial.runTotals(r, C.nws), box = cv.closest("[data-wc-run]");
    if (!RT.lines.length) { box.hidden = true; return; }
    const loc = (m) => C.time.toLocal(m, tz), times = RT.ends.map(loc), labels = O.hourLabels(times, RT.ends, tz);
    const col = { nws: O.css("--text"), nbm: O.css("--snow-stick"), hrrr: O.css("--warm") } /* NWS in the text colour, apart from the HRRR's warm line */, ds = [];
    RT.lines.forEach((L) => {
      const last = L.pts.reduce((k, p, i) => (p ? i : k), -1), c = col[L.id];
      ds.push({ label: L.name, data: L.pts.map((p) => (p ? +p.lo.toFixed(2) : null)), borderColor: c, backgroundColor: c, borderWidth: L.official ? 3 : 2, borderDash: L.official ? [] : [6, 3],
        pointRadius: L.pts.map((p, i) => (i === last && L.short ? 4 : 0)), pointBorderWidth: 2, pointBackgroundColor: L.gap ? O.css("--panel") : c, spanGaps: false, tension: 0, order: 1 });
      if (L.pts.some((p) => p && p.hi - p.lo > 0.005))
        ds.push({ label: `${L.name}, upper end of range`, data: L.pts.map((p) => (p ? +p.hi.toFixed(2) : null)), borderWidth: 0, pointRadius: 0, fill: "-1", backgroundColor: c + "33", spanGaps: false, order: 2, hideTip: true });
    });
    const base = O.chartBase({ labels, hours: times.map(O.hourOf), nowIdx: -1, unit: '"', dec: 1, yTitle: "in", beginAtZero: true });
    const at = (m) => `${window.WinterCommercial.when(m, tz, true)} ${zl}`;
    $("amtLegend").innerHTML = RT.lines.map((L) => `<span data-run-line="${L.id}"><i class="sw" style="background:${col[L.id]}${L.official ? ";height:4px" : ""}"></i>${O.esc(L.name)}${L.gap ? ` · no value for ${O.esc(window.WinterCommercial.span(L.gap, tz))} ${O.esc(zl)}, so no running total past ${O.esc(at(L.gap.s))} ○` : L.short && L.end ? ` · its run ends ${O.esc(at(L.reach && L.reach > L.end ? L.reach : L.end))}; the line stops at ${O.esc(at(L.end))}, the last whole block ●` : ""}</span>`).join("");
    amtChart = new Chart(cv, { type: "line", data: { labels, datasets: ds }, options: base.options, plugins: base.plugins });
  }
  function renderCommercial() {
    const WC = window.WinterCommercial;
    ["changes", "tlCard"].forEach((id) => { const el = $(id); if (el) el.hidden = true; });
    $("winterRead").hidden = false;
    $("runBtn").textContent = "Load forecast";
    const evOpt = $("win").querySelector('option[value="event"]');  // an event window has no meaning here: offer 24, 48 or 72 h only
    if (evOpt) { evOpt.hidden = evOpt.disabled = true; if ($("win").value === "event") $("win").value = "72"; }
    document.querySelectorAll(".side-extra details.fold").forEach((d) => { d.hidden = true; }); // ensemble signals, model-type methods, Open-Meteo snow notes
    oddsFold(false);
    const heat = $("oddsHeat") || (() => { const d = document.createElement("div"); d.id = "oddsHeat"; $("odds").parentElement.before(d); return d; })(); heat.innerHTML = "";
    $("oddsSub").innerHTML = WC.NOT_AVAILABLE.odds; $("odds").innerHTML = ""; $("odds").classList.remove("wc-odds"); $("odds").parentElement.classList.remove("strip-scroll");
    $("tTitle").textContent = "Upper-air profiles"; $("tTabs").hidden = true; $("tChart").parentElement.hidden = true; $("tLegend").innerHTML = ""; $("tSub").innerHTML = WC.NOT_AVAILABLE.profiles;
    if (!com) { comReset(); const w = '<p class="msg">Loading the NWS forecast and our NOAA point files…</p>';
      $("amtCard").innerHTML = `<div class="section-title">Snow and ice amounts</div>${w}`; $("ptCard").innerHTML = `<div class="section-title">Precipitation type</div>${w}`; $("models").innerHTML = ""; comLead(w); return; }
    const r = comBuild();
    const oh = WC.oddsHtml(r, com.tz); if (oh) { $("oddsSub").textContent = WC.ODDS_SUB; $("odds").innerHTML = oh; $("odds").classList.add("wc-odds"); heat.innerHTML = WC.oddsHeatHtml(r, com.tz) || ""; }
    oddsFold(!!heat.innerHTML); // else the "not available yet" note stays
    /* up to five short percentage columns fit a phone whole, so they skip the column pager (table-pages.js leaves a
       .strip-scroll wrapper alone); with the 8, 10 and 12 in columns it pages like the other detailed tables */
    $("odds").parentElement.classList.toggle("strip-scroll", !!oh && $("odds").rows[0].cells.length - 1 <= 5);
    if (window.DashUI) window.DashUI.ensureStyle(document);
    comLead(WC.leadHtml(r, com.tz));
    $("amtCard").innerHTML = WC.amountsHtml(r, com.tz); amtRunChart(r, com.tz);
    $("ptCard").innerHTML = WC.ptypeHtml(r, com.tz);
    /* the sources list and what each covers: the details section (ws3's E), folded on a phone, open on a wide screen */
    $("models").innerHTML = window.DashUI ? window.DashUI.detailsSection("Sources and what each covers", WC.sourcesHtml(r)) : WC.sourcesHtml(r);
    if (window.DashUI) window.DashUI.applyDetails($("models"));
    comDaily(r);
  }
  /* commercial: day-by-day temperatures and the temperature chart from our GEFS and ECMWF ENS point files, at today's
     Winter weights (assets/winter-commercial-daily.js). The files load once per forecast load; nothing is filled between
     their steps and a missing value stays missing. Snow by day is NOAA NBM's alone (one model), from the forecast load's
     NBM file: its own snowfall total and its own published 6-hour chances, never from the ensembles or rain amounts. */
  let comEns = null;
  function comDaily(r) {
    const WD = window.WinterCommercialDaily, key = com.inputs.now, dCard = $("dailyTitle").closest(".card"), cCard = $("chartTitle").closest(".card");
    if (!comEns || comEns.key !== key) {
      const mine = (comEns = { key, files: null });
      Promise.all(WD.SOURCES.map((s) => O.Data.getJSON(O.Data.pointsUrl(s.file), 10).catch(() => null))).then((files) => {
        if (comEns !== mine || !com || com.inputs.now !== key) return; mine.files = files; renderCommercial(); });
      comReset(); return;
    }
    O.creditEcmwf(false);
    if (!comEns.files) { comReset(); return; }
    const R = WD.read({ files: comEns.files, where: com.inputs.where, weights: Object.fromEntries(C.config.winter.models.map((m) => [m.id, m.w])), now: com.inputs.now });
    O.creditEcmwf(!!R.used.ens); // ECMWF's credit and terms show in the footer while the ECMWF ENS file is used
    const tz = com.tz || "UTC", s = Math.floor(com.inputs.now / 3600e3) * 3600e3, e = s + (+$("win").value || 72) * 3600e3;
    const loc = (m) => C.time.toLocal(m, tz), when = (m) => O.fmtWhen(loc(m)), esc = O.esc;
    const notUsed = [...R.missing, ...R.notHere].map((m) => `${esc(m.name)}: ${esc(m.why)}`).join(" · ");
    dCard.hidden = false;
    $("dailyTitle").textContent = `Day by day, within the ${+$("win").value || 72}-hour window`;
    /* NBM snow by day: rows are the window's local days, whatever the ensembles reach */
    const WCm = window.WinterCommercial, nbmWhy = r.used.nbm ? "" : ([...r.missing, ...r.notHere].find((m) => m.name === "NBM") || { why: "not used" }).why;
    const snow = WD.snowDays({ bounds: WD.dayBounds(s, e, tz), nbm: r.used.nbm ? WCm.accum(r.used.nbm.pay, "snowfall") : null, odds: r.odds, totalOver: C.nws.totalOver });
    const have = R.members.length > 0, used = Object.values(R.used).map((u) => `${esc(u.name)} (${u.members})`).join(" and ");
    const days = have ? WD.days(R, s, e, tz) : [], deg = (v, c) => (v == null ? "—" : `<span class="${c}">${Math.round(v)}°</span>`);
    const tempNote = have ? `${esc(WD.SUB.daily)} Members: ${used}${notUsed ? ` · not used: ${notUsed}` : ""}.` : `Ensemble temperatures aren't available here (${notUsed || "no ensemble point file"}). Not in our data for this location.`;
    const tempCells = (d) => !have ? `<td class="num msg" colspan="4">—</td>` : !d ? `<td class="num msg" colspan="4">no ensemble values for this day</td>` :
      `<td class="num">${esc(WD.samples(d, when))}</td>` + (d.few ? `<td class="num msg">too few samples for a low or high</td><td class="num msg">—</td><td class="num msg">—</td>` : /* one cell per column (no colspan), so table-pages.js pages this row with the rest */
        `<td class="num">${deg(d.lo, "lo")}</td><td class="num">${deg(d.hi, "hi")}</td><td class="num" title="${d.gaps ? `${d.gaps} members with a missing value that day left out` : "every member complete"}">${d.used}/${d.total}</td>`);
    /* NBM's own 12 h low and high, beside the ensemble medians, never mixed into them */
    const nbmT = r.used.nbm ? WD.nbmTemps({ bounds: WD.dayBounds(s, e, tz), hi: (r.used.nbm.pay.fields.temperature_2m_max || {}).intervals, lo: (r.used.nbm.pay.fields.temperature_2m_min || {}).intervals, tz }) : null;
    const anyNbmT = !!(nbmT && nbmT.some((x) => x.hi || x.lo));
    const nbmTCell = (k) => { const x = nbmT && nbmT.find((y) => y.k === k); return anyNbmT ? `<td class="num" data-wcd-nbmt${x && (x.lo || x.hi) ? ` title="${esc([x.lo && `low ${when(x.lo.s)} – ${when(x.lo.e)}`, x.hi && `high ${when(x.hi.s)} – ${when(x.hi.e)}`].filter(Boolean).join(" · "))}"` : ""}>${WD.nbmTempCell(x)}</td>` : ""; };
    const snowCells = (x) => `<td class="num" data-wcd-snow${x.total && !x.total.covers ? ' title="NBM does not cover the whole day"' : ""}>${WD.snowCell(x)}</td><td class="num" data-wcd-chance>${esc(WD.chanceCell(x))}</td>`;
    $("daily").innerHTML = `<caption class="section-sub" data-wcd-sub>${tempNote} ${anyNbmT ? `<span data-wcd-nbmtsub>${esc(WD.nbmTempSub(tz))}</span> ` : ""}<span data-wcd-snowsub>${esc(WD.SUB.snow)}${nbmWhy ? ` NBM: ${esc(nbmWhy)}.` : ""}</span></caption>` +
      `<thead><tr><th>Day</th><th>Samples</th><th>Median low</th><th>Median high</th><th>Members</th>${anyNbmT ? "<th>NBM 12 h low / high</th>" : ""}<th>NBM snow, one model (in)</th><th>NBM chance of 1"+ in a 6 h window</th></tr></thead><tbody>` +
      snow.map((x) => `<tr data-k="${x.k}"><td class="display" style="font-size:12px">${O.fmtDay(x.k)}</td>${tempCells(days.find((d) => d.k === x.k))}${nbmTCell(x.k)}${snowCells(x)}</tr>`).join("") + "</tbody>";
    if (!have) { cCard.hidden = true; if (chart) { chart.destroy(); chart = null; } return; }
    /* the temperature chart: the members' 10th, 50th and 90th percentile at their own steps */
    const S = WD.series(R, s, e);
    cCard.hidden = !S.length; if (!S.length) return;
    $("chartTitle").textContent = "Temperature"; $("tabs").hidden = true; $("chartSub").textContent = WD.SUB.chart;
    const times = S.map((x) => loc(x.ms)), labels = O.hourLabels(times, S.map((x) => x.ms), tz), fg = O.css("--text");
    const ds = [
      { label: "10th pct", data: S.map((x) => x.p10), borderWidth: 0, pointRadius: 0, fill: false, order: 3 },
      { label: "90th pct", data: S.map((x) => x.p90), borderWidth: 0, pointRadius: 0, fill: "-1", backgroundColor: O.css("--band"), order: 3 },
      { label: "Median", data: S.map((x) => x.p50), borderColor: fg, borderWidth: 3, pointRadius: 0, tension: 0.25, spanGaps: false, order: 1 },
      { label: "32°F", data: S.map(() => 32), borderColor: O.css("--cold"), borderWidth: 1.5, borderDash: [5, 4], pointRadius: 0, hideTip: true, order: 2 },
    ];
    const base = O.chartBase({ labels, hours: times.map(O.hourOf), nowIdx: -1, unit: "°F", yTitle: "°F" });
    $("legend").innerHTML = `<span><i class="sw" style="background:${fg};height:4px"></i>Median</span><span><i class="sw" style="background:var(--band);height:10px"></i>10–90% range</span><span><i class="sw" style="background:var(--cold)"></i>Freezing</span><span>${used} members</span>`;
    if (chart) chart.destroy();
    $("chart").parentElement.hidden = false; $("chart").setAttribute("aria-label", "Ensemble temperature chart");
    chart = new Chart($("chart"), { type: "line", data: { labels, datasets: ds }, options: base.options, plugins: base.plugins });
  }
  async function rpLoad(cs) {
    if (rp.data[cs]) return rp.data[cs];
    const c = RP_CASES.find((x) => x[0] === cs), f = c[1];
    const r = await fetch(`docs/beta/winter-replay/${f}`, { cache: "no-store" });
    if (!r.ok) throw new Error(`replay inputs unavailable (${r.status})`);
    const d = await r.json();
    if (c[3] === "hour-ending") d.sites.forEach((x) => Object.keys(x.models).forEach((k) => { x.models[k] = W.hourEndingToColumns(x.models[k]); }));
    return (rp.data[cs] = d);
  }
  /* one fixture site on the page's own model-row and NWS-axis shapes (RRFS snow at 7:1, the production baseline) */
  function rpSite(F, S) {
    const H = 3600e3, t0 = Date.parse(F.startUtc), ms = Array.from({ length: F.hours }, (_, i) => t0 + i * H);
    const rows = (k, snowKey) => S.models[k].map((r) => (r == null ? null : { precipIn: r.p, wet: r.p >= 0.004, codeType: r.ty || "none", snowIn: r[snowKey] == null ? null : r[snowKey] }));
    const nws = C.nws.onAxis({ parts: { grid: { properties: S.grid } } }, ms);
    const obsH = S.obs ? S.obs.hours : null;
    const obs = obsH ? obsH.map((o, i) => (o ? { ms: ms[i] + 1800e3, types: o.types, source: `METAR ${S.obs.station}`, raw: o.raw } : null)).filter(Boolean) : [];
    return { ms, nws, obs, obsH, models: [{ id: "hrrr", rows: rows("hrrr", "sn") }, { id: "rrfs", rows: rows("rrfs", "s7") }] };
  }
  /* plain local times for the replay's own lines: "Thu 7a", and "Thu 7a – 1p" / "Thu 7a – Fri 8a" */
  function rpTimes(tz) {
    const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], L = (ms) => C.time.toLocal(ms, tz);
    const hr = (l) => { const h = +l.slice(11, 13); return `${h % 12 || 12}${h < 12 ? "a" : "p"}`; }, wd = (l) => WD[new Date(`${l.slice(0, 10)}T12:00:00Z`).getUTCDay()];
    return { at: (ms) => { const l = L(ms); return `${wd(l)} ${hr(l)}`; }, span: (a, b) => { const x = L(a), y = L(b); return `${wd(x)} ${hr(x)} – ${x.slice(0, 10) === y.slice(0, 10) ? "" : wd(y) + " "}${hr(y)}`; } };
  }
  /* a model's type in a cell's title: a snow signal with no precipitation is left out (dry flag-only, heads-up#76 8073766950) */
  const rpType = (r, Hp) => {
    if (!r.ty) return "";
    if (r.ty !== "snow") return ` · type ${Hp.tyName(r.ty)}`;
    if (r.p == null) return " · model type signal: snow · precipitation missing";
    if (r.p >= 0.01 - 1e-9) return ` · model type signal: snow · ${r.p.toFixed(2)}" precip`;
    return r.p > 0 || (r.sn || 0) > 0 ? " · flurries possible (model type signal: snow, under 0.01\" precip)" : "";
  };
  const rpIn = (x) => (x < 0.1 ? "0" : String(+x.toFixed(1)));
  /* one line for a site, from the timeline summary and the two models' snow still to come (HRRR ASNOW, RRFS at 7:1).
     When the models disagree it gives their range, never a middle value (owner decision on #76). */
  function rpLine(t, snow, T, short) {
    const lo = Math.min(snow.hrrr, snow.rrfs), hi = Math.max(snow.hrrr, snow.rrfs), split = hi - lo >= 0.5 && hi >= 2 * lo;
    const range = split ? (short ? `Snow possible · ${rpIn(lo)}–${rpIn(hi)} in` : `Snow possible · models range from ${rpIn(lo)} to ${rpIn(hi)} inches`)
      : `Snow ${t.onset && t.end ? T.span(t.onset.ms, t.end.ms) + " · " : ""}${rpIn(lo) === rpIn(hi) ? `about ${rpIn(hi)} in` : `${rpIn(lo)}–${rpIn(hi)} in`}`;
    const before = hi >= 0.1 ? `Snow before it · ${rpIn(lo) === rpIn(hi) ? `about ${rpIn(hi)} in` : `${rpIn(lo)}–${rpIn(hi)} in`}` : null;
    const k = t.impact.kind;
    if (k === "ice") return { text: `Freezing rain ${T.span(t.ice.s, t.ice.e)}${t.ice.iceIn >= 0.01 ? ` · ice about ${t.ice.iceIn.toFixed(2)} in` : ""}`, also: before };
    if (k === "sleet") return { text: `Sleet ${T.span(t.ice.s, t.ice.e)}`, also: before };
    if (k === "heavy" || k === "snow" || hi >= 0.1) return { text: range, model: true };
    if (k === "wind") return { text: `Gusts to ${Math.round(t.gust.mph)} mph · ${T.at(t.gust.ms)}` };
    if (k === "vis") return { text: `Visibility under 1 mi · ${T.span(t.lowVis.s, t.lowVis.e)}` };
    if (k === "nodata") return { text: "No forecast data for this site" };
    return { text: "No snow or ice in this window" };
  }
  async function rpRender() {
    if (!RP_ON) return;
    document.body.classList.add("tl-replay");
    const card = $("rpCard"), st = rpState(), my = (rp.busy = {});
    card.hidden = false;
    let F;
    try { F = await rpLoad(st.cs); } catch (e) { if (rp.busy === my) card.innerHTML = `${RP_HEAD}<p class="msg unavail">${O.esc(e.message)}</p>`; return; }
    if (rp.busy !== my) return;
    const S = F.sites.find((x) => x.key === st.site) || F.sites[0], X = rpSite(F, S), nowMs = Date.parse(F.nowUtc), { loc, span } = tlFmt(F.tz), T = rpTimes(F.tz);
    const futOf = (ms) => (i) => ms[i] + 3600e3 > nowMs, fut = futOf(X.ms);
    const sumOf = (site, k, key) => site.models[k].reduce((a, r, i) => a + (r && fut(i) && r[key] != null ? r[key] : 0), 0);
    const snowOf = (site) => ({ hrrr: sumOf(site, "hrrr", "sn"), rrfs: sumOf(site, "rrfs", "s7"), asnow: sumOf(site, "rrfs", "sn") });
    /* which model carries each stretch of snow still to come (candidate, heads-up#76 8073766950): measurable precipitation
       with the model's snow signal (score A), or 0.1" or more of new snow (score B). A dry type flag alone is not snow. */
    const SH = { hrrr: W.snowHours(S.models.hrrr), rrfs: W.snowHours(S.models.rrfs) };
    const snowAt = (k, i) => { const h = SH[k].hours[i]; return h.missing ? null : h.a === true || h.b === true; };
    const segs = []; X.ms.forEach((m, i) => { if (!fut(i)) return; const h = snowAt("hrrr", i), r = snowAt("rrfs", i);
      const who = h && r ? "HRRR and RRFS" : h ? (r === null ? "HRRR only (no RRFS data)" : "HRRR only (RRFS dry)") : r ? (h === null ? "RRFS only (HRRR run has ended)" : "RRFS only (HRRR dry)") : null;
      const last = segs[segs.length - 1]; if (who && last && last.who === who && last.e === m) last.e = m + 3600e3; else if (who) segs.push({ who, s: m, e: m + 3600e3 }); });
    const hEnd = S.models.hrrr.reduce((b, r, i) => (r ? i : b), -1), rEnd = S.models.rrfs.reduce((b, r, i) => (r ? i : b), -1);
    const a2 = W.agreeA2({ ms: X.ms, nowMs, systems: ["hrrr", "rrfs"].map((k) => ({ id: k, rows: S.models[k].map((r) => (r ? { sn: r.sn, t: r.t, ty: r.ty } : null)) })) });
    const badge = a2.status === "both" ? `<p class="tl-a2 on" id="rpA2"><b>HRRR and RRFS show snow</b> · ${O.esc(T.span(a2.both.s, a2.both.e))}</p>`
      : `<p class="tl-a2 off" id="rpA2">${a2.status === "unavailable" ? "Model agreement can't be judged" : "No model agreement on snow"} · not an all-clear</p>`;
    const sr = (name, k, key, note) => ({ name, note, has: (h, i) => { const r = S.models[k][i]; return r == null || r[key] == null ? null : r[key] >= 0.05; },
      cell: (h, i, Hp) => { const r = S.models[k][i];
        return r == null ? Hp.miss(i, name) : r[key] == null ? Hp.miss(i, `${name} (record missing)`) : Hp.fill(i, Hp.snowBg(r[key]), `${name}: ${r[key].toFixed(2)}" snow${rpType(r, Hp)} · ${Math.round(r.t)} °F`); } });
    const obsRow = { name: "Observed", note: "Hourly METAR weather; a missing report is hatched, never dry", cell: (h, i, Hp) => {
      if (!S.obs) return Hp.miss(i, "observed (no station near this site)");
      if (X.ms[i] >= nowMs) return `<div class="${Hp.cls(i, "tl-none")}" title="${O.esc(`${O.fmtWhen(Hp.times[i])} · not yet`)}"></div>`;
      const o = X.obsH[i]; if (!o) return Hp.miss(i, `observed (no ${S.obs.station} report this hour)`);
      const k = o.types.map((x) => OBS_T[x]).find((x) => x && x !== "none") || "none"; Hp.used.add(k === "none" ? "obsdry" : "obs"); if (k !== "none" && !Hp.used.obsK) Hp.used.obsK = k;
      return Hp.fill(i, k === "none" ? "var(--bg)" : TYPE[k][1], `observed (METAR ${S.obs.station}): ${o.raw === "M" ? "no precipitation reported" : o.raw}`, "tl-obs"); } };
    const sw = (items, cur, attr) => `<div class="tl-switch" role="group">${items.map(([k, label]) => `<button class="btn ghost sm" type="button" ${attr}="${k}" aria-pressed="${k === cur}">${O.esc(label)}</button>`).join("")}</div>`;
    const top = `<p class="tl-banner ${F.kind}" id="rpBanner">${F.kind === "synthetic" ? "<b>SYNTHETIC</b> · invented values to test the layout, not a forecast" : `<b>REPLAY</b> · ${O.esc(F.short)} · not the live forecast`}</p>
      ${sw(RP_CASES.map((c) => [c[0], c[2]]), st.cs, "data-rp-case")}${sw(F.sites.map((x) => [x.key, x.name]), S.key, "data-rp-site")}`;
    const sn = snowOf(S);
    const shc = (k) => { const h = SH[k].hours.filter((x, i) => fut(i)), c = (f) => h.filter((x) => x[f] === true).length;
      return `${RP_NAMES[k]}: measurable with snow signal ${c("a")} h · flurries possible ${c("flurries")} h · new snow 0.1" or more ${c("b")} h · dry type flag, not shown ${c("dryFlag")} h${h.some((x) => x.missing) ? ` · no data ${h.filter((x) => x.missing).length} h` : ""}`; };
    const details = `<p class="tl-dsub"><b>Snow by model</b> (hours still to come): HRRR ${rpIn(sn.hrrr)} in · RRFS ${rpIn(sn.rrfs)} in at 7:1, the production baseline · RRFS ASNOW ${rpIn(sn.asnow)} in</p>
      <p class="tl-dsub"><b>Sources</b></p><ul class="tl-src" id="rpSrc">
      ${segs.length ? segs.map((x) => `<li><span class="mono">${O.esc(span(x.s, x.e))}</span> snow: ${O.esc(x.who)}</li>`).join("") : "<li>No model snow in the hours still to come.</li>"}
      <li>HRRR: ${O.esc(F.sources.hrrr)}${hEnd >= 0 ? ` · last hour <span class="mono">${O.esc(loc(X.ms[hEnd]))}</span>` : ""}</li><li>RRFS: ${O.esc(F.sources.rrfs)}${rEnd >= 0 ? ` · last hour <span class="mono">${O.esc(loc(X.ms[rEnd]))}</span>` : ""}</li>
      <li>NWS: ${O.esc(F.sources.nws)}${S.office && S.office !== "synthetic" ? ` (grid ${O.esc(S.office)})` : ""}</li><li>Observed: ${O.esc(F.sources.obs)}</li><li>${O.esc(F.label)} ${O.esc(F.validate)}</li></ul>
      <p class="tl-dsub"><b>Snow hours</b> (candidate scoring, replay only)</p><ul class="tl-src" id="rpSH">
      <li>${O.esc(shc("hrrr"))}</li><li>${O.esc(shc("rrfs"))}</li>
      <li>Measurable means 0.01" or more of liquid in the hour. Each column is one hour: the model's precipitation and snow for that hour and the observed report from it sit together. A model's type flag is for the end of the hour only.</li></ul>
      <p class="tl-dsub"><b>Model agreement</b> (replay only)</p><ul class="tl-src" id="rpA2d">
      <li>Rule (A2): a model shows snow when 3 hours of snow-capable snowfall (33 °F or colder, or its own snow type) add up to 0.2" or more; both must, within 3 hours of each other, over the hours both have.</li>
      <li>Either model: ${a2.either.length ? a2.either.map((x) => `${RP_NAMES[x.id]} <span class="mono">${O.esc(span(x.s, x.e))}</span>`).join(" · ") : "neither"}</li>
      <li>Unavailable: ${a2.missing.length ? a2.missing.map((x) => `${RP_NAMES[x.id]} ${x.all ? "has no data" : `no data <span class="mono">${O.esc(span(x.s, x.e))}</span> (${x.hours} h)`}`).join(" · ") : "none"}</li>
      <li>Offline test (heads-up#76, 1,156 station-days): when both showed snow it was usually right (FAR 0.05) but it caught under half the snow days (POD 0.46). No badge is not a forecast of no snow; the official NWS forecast stays the default.</li></ul>`;
    const t = tlDraw({ card, idp: "rp", head: RP_HEAD, tz: F.tz, ms: X.ms, s: 0, e: X.ms.length, nowMs, name: S.name, models: X.models, nws: X.nws, obs: X.obs, top, badge, obsRow,
      obsTitle: S.obs ? `What was observed · ${S.obs.station}` : "What was observed · no station nearby", details,
      sub: `${S.name}: one column an hour from 12 hours before the replay's "now", times in ${O.tzShort(F.tz)}. Forecast rows above (models and NWS kept apart), what was observed below; hatched means no data.`,
      snowRows: [sr("Snow · HRRR", "hrrr", "sn", "HRRR ASNOW, hourly"), sr("Snow · RRFS", "rrfs", "s7", "RRFS at the fixed 7:1 ratio: the production baseline"), sr("ASNOW · RRFS", "rrfs", "sn", "RRFS ASNOW, side by side with 7:1 (evaluation only)")] });
    /* the headline needs the summary, so it is written after the draw */
    const line = rpLine(t, sn, T, false);
    $("rpImpact").innerHTML = `${line.model ? '<span class="tl-tag">Model guidance</span> ' : ""}<b>${O.esc(line.text)}</b>${line.also ? `<span class="tl-also"><span class="tl-tag">Model guidance</span> ${O.esc(line.also)}</span>` : ""}`;
    /* the other replay sites: one short line each, from the same fixed inputs */
    const list = F.sites.map((x) => { const Y = rpSite(F, x); const u = x.key === S.key ? t : W.siteTimeline({ ms: Y.ms, s: 0, e: Y.ms.length, models: Y.models, nws: Y.nws, obs: Y.obs, nowMs, fmt: loc, range: span }); return { x, l: rpLine(u, snowOf(x), T, true) }; });
    $("rpRegion").innerHTML = `<ul class="tl-sites tl-sites-short">${list.map(({ x, l }) => `<li class="tl-site${x.key === S.key ? " tl-self" : ""}"${x.key === S.key ? ' aria-current="true"' : ""}><button class="tl-site-b" type="button" data-rp-site="${x.key}"${x.key === S.key ? " disabled" : ""}><b>${O.esc(x.name)}</b><span class="tl-site-t">${O.esc(l.text)}</span></button></li>`).join("")}</ul>`;
    card.querySelectorAll("[data-rp-case]").forEach((b) => b.addEventListener("click", () => rpGo(b.dataset.rpCase, st.site)));
    card.querySelectorAll("[data-rp-site]").forEach((b) => b.addEventListener("click", () => rpGo(st.cs, b.dataset.rpSite)));
  }
  const RP_HEAD = '<div class="section-title" id="rpTitle">Site timeline replay <span class="flag">PROTOTYPE</span></div>';

  function renderProfile(ids) {
    const i = selH, Z = 300, H = 280, top = 4000, fg = O.css("--text"), line = O.css("--line"), muted = O.css("--muted"), mono = O.css("--font-mono");
    const profs = ids.map((id) => ({ id, pts: W.profile(det.models[id].h, i, det.models[id].elev), r: det.rows[id][i] })).filter((p) => p.pts.length >= 3);
    const tmin = Math.min(-15, ...profs.flatMap((p) => p.pts.filter((q) => q.z <= top).map((q) => q.t))), tmax = Math.max(8, ...profs.flatMap((p) => p.pts.filter((q) => q.z <= top).map((q) => q.t)));
    const X = (t) => 36 + ((t - tmin) / (tmax - tmin)) * (Z - 46), Y = (z) => H - 22 - (Math.min(z, top) / top) * (H - 34);
    let svg = `<svg viewBox="0 0 ${Z} ${H}" xmlns="http://www.w3.org/2000/svg" font-family="${mono}">`;
    for (let z = 0; z <= top; z += 1000) svg += `<line x1="36" x2="${Z - 10}" y1="${Y(z)}" y2="${Y(z)}" stroke="${line}"/><text x="4" y="${Y(z) + 3}" font-size="9" fill="${muted}">${z / 1000}km</text>`;
    for (let t = Math.ceil(tmin / 5) * 5; t <= tmax; t += 5) svg += `<text x="${X(t) - 6}" y="${H - 6}" font-size="9" fill="${muted}">${t}°</text>`;
    svg += `<line x1="${X(0)}" x2="${X(0)}" y1="${Y(top)}" y2="${Y(0)}" stroke="#60A5FA" stroke-dasharray="4 3" stroke-width="1.5"/>`;
    profs.forEach((p) => { const k = ids.indexOf(p.id); svg += `<polyline points="${p.pts.filter((q) => q.z <= top + 400).map((q) => `${X(q.t).toFixed(1)},${Y(q.z).toFixed(1)}`).join(" ")}" fill="none" stroke="${O.modelColor(k)}" stroke-width="2"/>`; });
    svg += `<text x="40" y="12" font-size="9" fill="${muted}">°C vs height above ground · 0 °C dashed</text></svg>`;
    const f1 = (x, d = 0, u = "") => (x == null ? "—" : x.toFixed(d) + u);
    $("profPanel").innerHTML = `<div class="detail"><div class="detail-head"><span class="kick selk">Selected hour</span><span class="when">${O.fmtDay(O.dayOf(det.times[i]))} · ${O.fmtHour(O.hourOf(det.times[i]))} ${C.time.abbr(det.ms[i], det.tz)}</span><span class="msg">temperature profiles, deterministic models</span></div>
      <div class="hodo-wrap"><div class="hodo" style="aspect-ratio:auto;height:${H}px">${svg}</div>
      <div class="tablewrap"><table><thead><tr><th>Model</th><th>Sfc T</th><th>Wet-bulb</th><th>Dew pt</th><th>Warm nose</th><th>Warm layer</th><th>Cold layer</th><th>Model type</th><th>Profile type</th><th>Kuchera</th></tr></thead><tbody>${ids.map((id, k) => { const r = det.rows[id][i], st = r.st || {};
        return `<tr><td><span class="sw" style="background:${O.modelColor(k)};margin-right:6px"></span>${O.esc(DNAMES[id])}</td><td class="num">${f1(r.t2F, 0, "°")}</td><td class="num">${f1(r.twF, 0, "°")}</td><td class="num">${f1(r.tdF, 0, "°")}</td>` +
          `<td class="num">${st.maxAloftT == null ? "—" : `${st.maxAloftT.toFixed(1)}°C`}</td><td class="num">${st.warmDepth == null ? "—" : `${Math.round(st.warmDepth)} m`}</td><td class="num">${st.coldDepth == null ? "—" : `${Math.round(st.coldDepth)} m`}</td>` +
          `<td>${r.wet && r.codeType && r.codeType !== "none" ? `<span class="pt" style="--c:${TYPE[r.codeType][1]}">${TYPE[r.codeType][0]}</span>` : '<span class="msg">no precip</span>'}</td><td>${r.bour && r.bour.type ? `<span class="pt" style="--c:${TYPE[r.bour.type][1]}" title="${O.esc(`linear layers: ${r.bour.detail || r.bour.type} · PA ${r.bour.PA.toFixed(1)}, NA ${r.bour.NA.toFixed(1)} J/kg`)}">${TYPE[r.bour.type][0]}</span>${r.bour.repSensitive && r.bour.alt.type ? ` <span class="repsens" title="${O.esc(`Representation sensitive. Linear layers: ${r.bour.detail || r.bour.type}, PA ${r.bour.PA.toFixed(1)}, NA ${r.bour.NA.toFixed(1)} J/kg. Step layers: ${r.bour.alt.detail || r.bour.alt.type}, PA ${r.bour.alt.PA.toFixed(1)}, NA ${r.bour.alt.NA.toFixed(1)} J/kg.`)}">REP-SENSITIVE · step: ${TYPE[r.bour.alt.type][0]}</span>` : ""}${r.bour.coarse ? ` <span class="ltd" title="Largest gap overlapping the lowest 3 km (provisional threshold ${W.COVERAGE.coarseGap} m)">COARSE ${Math.round(r.covP.lowGap)} m</span>` : ""}` : `<span class="msg" title="${O.esc(((r.covP && r.covP.why) || []).join("; "))}">${r.covP && !r.covP.pass && r.covP.why.length ? "fails checks" : "—"}</span>`}</td><td class="num">${r.kuchera == null ? `<span class="msg" title="${O.esc(((r.covK && r.covK.why) || []).join("; ") || "needs a profile that passes the Kuchera coverage checks")}">—</span>` : `${r.kuchera.toFixed(0)}:1${r.covK && r.covK.coarse ? ` <span class="ltd" title="Largest low-level gap ${Math.round(r.covK.lowGap)} m">COARSE</span>` : ""}`}</td></tr>`; }).join("")}</tbody></table></div></div>
      <p class="msg">Warm nose: warmest temperature more than 300 m above ground. Warm layer: depth of the above-freezing layer aloft. Cold layer: depth of the sub-freezing layer beneath it. Models without levels (NBM) show surface values only. REP-SENSITIVE: the profile type changes between linear-in-height layers (primary) and step layers between level midpoints; both diagnoses are in the hover text and in the log. It is a property of the sparse levels, not a probability.</p></div>`;
  }

  /* Reconstructable p-type log: one record per source per hour with precipitation, holding the exact
     input profile, method versions, coverage flags and both layer representations. These are forecasts
     only; observations are logged separately, and NWS wording is another forecast, not truth. */
  function logPtype(ids, s, e) {
    const at = new Date().toISOString(), loc = { lat: O.location.lat, lon: O.location.lon, name: O.location.name }, recs = [], A = det.nwsAxis;
    const r1 = (x, d) => (x == null || !isFinite(x) ? null : +x.toFixed(d));
    const dg = (b) => (b && b.type !== undefined ? { type: b.type, detail: b.detail || null, PA: r1(b.PA, 2), NA: r1(b.NA, 2), sfcWarm: r1(b.sfcWarm, 2) } : null);
    const cv = (c) => (c ? { pass: c.pass, coarse: !!c.coarse, lowGap: r1(c.lowGap, 0), maxGap: r1(c.maxGap, 0), why: c.why || [] } : null);
    for (let i = s; i < e; i++) {
      const validUtc = new Date(det.ms[i]).toISOString();
      ids.forEach((id) => {
        const r = det.rows[id][i]; if (!r.wet) return; const m = det.models[id];
        const pts = W.profile(m.h, i, m.elev).map((q) => [r1(q.z, 0), q.p, r1(q.t, 2), r1(q.rh, 0)]);
        recs.push({ schema: 2, kind: "ptype-model-hour", validUtc, retrievedAt: at, source: id, model: DNAMES[id], location: loc, tz: det.tz, elevation: m.elev ?? null,
          method: W.METHOD_ID, input: { t2F: r1(r.t2F, 1), twF: r1(r.twF, 1), precipIn: r1(r.precipIn, 3), sweIn: r1(r.swe, 3), profileFields: ["z_m_agl", "p_hPa", "t_C", "rh_pct"], profile: pts },
          modelCode: r.codeType || null, split: r.split || null, coverage: { ptype: cv(r.covP), kuchera: cv(r.covK) },
          primary: r.bour && r.bour.type ? dg(r.bour) : null, alternate: r.bour && r.bour.alt ? dg(r.bour.alt) : null,
          repSensitive: !!(r.bour && r.bour.repSensitive), unavailable: r.bour && r.bour.unavailable ? r.bour.unavailable : null, kuchera: r1(r.kuchera, 1) });
      });
      if (A && A.weather[i] && A.weather[i].length) recs.push({ schema: 2, kind: "ptype-nws-hour", validUtc, retrievedAt: at, source: "nws", location: loc, tz: det.tz,
        gridUpdated: nwsW && nwsW.ok && nwsW.status.updated.grid ? new Date(nwsW.status.updated.grid).toISOString() : null,
        type: A.ptype[i] || null, weather: A.weather[i], note: "NWS forecast wording: a comparison source, not an observation" });
    }
    const res = O.appendLog(O.LOG_KEYS.ptype, recs, 3000, (x) => `${x.source}|${x.validUtc}|${x.retrievedAt.slice(0, 13)}`);
    if (res.dropped) console.warn(`p-type log trimmed ${res.dropped} oldest records; export the logs to keep them`);
  }

  /* snow amounts kept distinct: as reported, water, 10:1, Kuchera; NWS separately */
  function renderAmounts(ids, s, e) {
    const A = det.nwsAxis, msS = det.ms[s] - 3600e3, msE = det.ms[e - 1];
    const f2 = (x, d = 1) => (x == null ? "—" : x.toFixed(d) + '"');
    const rows = ids.map((id) => {
      const t = W.scenarioTotals(det.rows[id], s, e);
      if (t) { const snowRows = det.rows[id].slice(s, e).filter((r) => r.swe > 0); t.coarse = snowRows.some((r) => r.covK && r.covK.coarse); const bad = snowRows.find((r) => r.covK && !r.covK.pass); t.kWhy = bad ? bad.covK.why.join("; ") : ""; }
      return { id, t };
    });
    const ns = A ? C.nws.totalOver(A.snow, msS, msE) : null, ni = A ? C.nws.totalOver(A.ice, msS, msE) : null;
    const rng = (t, d) => (!t || !t.covers ? '<span class="msg">not covered</span>' : t.exact ? `${t.lower.toFixed(d)}"` : `${t.lower.toFixed(d)}–${t.upper.toFixed(d)}"`);
    $("amtCard").innerHTML = `<div class="section-title">Snow amounts: kept separate on purpose</div>
      <p class="section-sub">${O.fmtWhen(det.times[s])} to ${O.fmtWhen(det.times[e - 1])}, deterministic models. <b>As reported</b> is the model's snowfall at Open-Meteo's fixed 7:1 depth-to-water ratio. <b>10:1</b> and <b>Kuchera</b> (experimental) re-scale the same snow water; neither turns the model's rain into snow. None of these is ground or road accumulation: melting, compaction and warm pavement are not modelled.</p>
      <div class="tablewrap"><table><thead><tr><th>Source</th><th>As reported (7:1)</th><th>Snow water</th><th>10:1</th><th>Kuchera (exp.)</th><th>Snow hours on warm ground</th></tr></thead><tbody>
      ${rows.map(({ id, t }) => `<tr><td>${O.esc(DNAMES[id])}</td>${t ? `<td class="num">${f2(t.reported)}</td><td class="num">${f2(t.swe, 2)}</td><td class="num">${f2(t.ten)}</td><td class="num">${t.kuchera != null ? `${f2(t.kuchera)}${t.coarse ? ' <span class="ltd" title="Some snow hours used profiles with a gap over ${W.COVERAGE.coarseGap} m overlapping the lowest 3 km (provisional threshold)">COARSE</span>' : ""}` : `<span class="msg" title="${O.esc(t.kWhy || "")}">${t.kWhy ? "fails coverage checks" : "no profile"}</span>`}</td><td class="num">${t.warmHours || "—"}</td>` : '<td colspan="5" class="msg" style="text-align:left">data doesn\'t cover the whole window</td>'}</tr>`).join("")}
      ${A ? `<tr class="nwscol"><td><span class="src-nws">NWS</span> snowfall / ice</td><td class="num" colspan="2">snow ${rng(ns, 1)}</td><td class="num" colspan="3">ice accretion ${rng(ni, 2)}</td></tr>` : ""}
      </tbody></table></div>
      <p class="msg">Kuchera is shown only when the profile passes its own coverage checks (surface, first level within 1500 m, through 500 hPa, no gap over 1800 m). Passing does not mean every warm layer was resolved. COARSE marks a gap over 1000 m overlapping the lowest 3 km (provisional threshold), where a warm layer could be smoothed out. Warm-ground hours: hours with model snow while the 2 m temperature is above 33°F or the model's 0 cm soil temperature is above freezing (soil temperature only from ECMWF, ICON and UKMO). Expect less accumulation in those hours. NWS amounts are its own interval totals: a range when an interval straddles the window edge. For snow odds and the spread of totals, use the ensemble table above.</p>`;
  }

  /* surface / level / warm-nose charts */
  function renderTemps(ids, s, e) {
    const t = T_TABS.find((x) => x.id === tTab) || T_TABS[0];
    $("tTitle").textContent = t.label; $("tSub").textContent = t.sub;
    const times = det.times.slice(s, e), labels = O.hourLabels(times, det.ms.slice(s, e), det.tz), hours = times.map(O.hourOf), fg = O.css("--text");
    const ds = []; let unit = "°F";
    const sl = (a) => a.slice(s, e);
    if (t.id === "sfc") {
      const B = (k) => O.blendSeries(ids.map((id) => ({ w: 1, data: det.rows[id].map((r) => r[k]) })), det.times.length).mean;
      ds.push({ label: "Temperature", data: sl(B("t2F")), borderColor: O.css("--warm"), borderWidth: 2.5, pointRadius: 0, tension: 0.2 });
      ds.push({ label: "Wet-bulb", data: sl(B("twF")), borderColor: fg, borderWidth: 2.5, pointRadius: 0, tension: 0.2 });
      ds.push({ label: "Dew point", data: sl(B("tdF")), borderColor: O.css("--cold"), borderWidth: 2, pointRadius: 0, tension: 0.2 });
      if (det.nwsAxis) ds.push({ label: "NWS temperature", data: sl(det.nwsAxis.temperature_2m), borderColor: O.css("--ev"), borderWidth: 2, borderDash: [7, 4], pointRadius: 0 });
      ds.push({ label: "32°F", data: times.map(() => 32), borderColor: "#60A5FA", borderWidth: 1.25, borderDash: [3, 3], pointRadius: 0, hideTip: true });
    } else if (t.id === "lvl") {
      unit = "°C";
      ids.forEach((id, k) => { const h = det.models[id].h; if (O.hasData(h.temperature_925hPa)) ds.push(O.modelLine(`${DNAMES[id]} 925`, sl(h.temperature_925hPa), O.modelColor(k))); if (O.hasData(h.temperature_850hPa)) ds.push(O.modelLine(`${DNAMES[id]} 850`, sl(h.temperature_850hPa), O.modelColor(k), { borderDash: [5, 3] })); });
      ds.push({ label: "0 °C", data: times.map(() => 0), borderColor: "#60A5FA", borderWidth: 1.25, borderDash: [3, 3], pointRadius: 0, hideTip: true });
    } else {
      unit = "°C";
      ids.forEach((id, k) => { const v = sl(det.rows[id].map((r) => (r.st ? r.st.maxAloftT : null))); if (v.some((x) => x != null)) ds.push(O.modelLine(DNAMES[id], v, O.modelColor(k))); });
      ds.push({ label: "0 °C", data: times.map(() => 0), borderColor: "#60A5FA", borderWidth: 1.25, borderDash: [3, 3], pointRadius: 0, hideTip: true });
    }
    const base = O.chartBase({ labels, hours, nowIdx: O.nowIdx(det) - s, selIdx: selH - s, unit, dec: unit === "°C" ? 1 : 0, yTitle: unit });
    if (tChart) tChart.destroy();
    tChart = new Chart($("tChart"), { type: "line", data: { labels, datasets: ds }, options: base.options, plugins: base.plugins });
    $("tLegend").innerHTML = ds.filter((d) => !d.hideTip).slice(0, 14).map((d) => `<span><i class="sw" style="background:${d.borderColor}"></i>${O.esc(d.label)}</span>`).join("") + (t.id === "sfc" ? "<span>Equal-weight blend of deterministic models</span>" : "");
  }

  render();
  /* folded table rows (winter-commercial.js foldRows): the button shows or hides the rows it stands for; nothing is lost */
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-fold-open]"); if (!b) return;
    const open = b.getAttribute("aria-expanded") !== "true", tb = b.closest("tbody");
    tb.querySelectorAll(`tr[data-fold-of="${b.dataset.foldOpen}"]`).forEach((tr) => { tr.hidden = !open; });
    b.setAttribute("aria-expanded", String(open)); b.textContent = open ? b.dataset.closeLabel : b.dataset.openLabel;
  });
  O.obsCard($("obsCard"), { collapsed: true }); // lower down and closed, never lost: it opens on click and says what is saved
  rpRender();
  run();
})();

