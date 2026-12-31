/* Severe: model severe-weather environment from pressure-level soundings.
   All sounding math is in ops-core.js (OpsCore.severe). */
(function () {
  "use strict";
  /* read before O.shell(), which rewrites the address to the shared lat/lon/name form (as ops-data reads ?data=) */
  const MODELS_ON = (() => { try { return /[?&]data=personal(&|$)/.test(location.search); } catch (e) { return false; } })();
  if (!MODELS_ON) document.body.dataset.credit = "Official outlooks: NOAA Storm Prediction Center and National Weather Service · Research guidance: NOAA HRRR (public domain)";
  const O = window.Ops, $ = O.$, C = O.Core, S = C.severe;
  /* keepProfile: false: the private opt-in is read above and dropped from the address, so a shared or copied link opens the
     public page (#257); other pages keep ?data= in their own address so a reload stays on it (#261) */
  O.shell("severe", "Severe ingredients", { keepProfile: false }); O.severeViews($("severeViews"), "severe");

  /* Models, variables and request settings: OpsCore.config.severe */
  const SPEC = C.config.severe, MODELS = SPEC.models;
  const NAMES = Object.fromEntries(MODELS.map((m) => [m.id, m.name]));
  const TABS = [
    { id: "scp", label: "SCP ≈", k: "scp", unit: "", dec: 1, zero: true, thr: [1, 4], sub: "Supercell composite, fixed-layer estimate: (CAPE/1000) × (0–3 km SRH/50) × (0–6 km shear term). Around 1 means supercells are possible. 4 or more strongly favors them." },
    { id: "stp", label: "STP ≈", k: "stp", unit: "", dec: 1, zero: true, thr: [1], sub: "Significant tornado parameter, fixed-layer estimate: (CAPE/1500) × LCL term × (0–1 km SRH/150) × 0–6 km shear term. 1 or more is where most significant-tornado environments sit." },
    { id: "srh1", label: "0–1 km SRH", k: "srh1", unit: "m²/s²", zero: true, thr: [100], sub: "Storm-relative helicity in the lowest kilometer, relative to the Bunkers right-mover." },
    { id: "srh3", label: "0–3 km SRH", k: "srh3", unit: "m²/s²", zero: true, thr: [150], sub: "Storm-relative helicity, 0–3 km, relative to the Bunkers right-mover." },
    { id: "bs6", label: "0–6 km shear", k: "bs6", unit: "kt", zero: true, thr: [40], sub: "Bulk wind difference, 10 m to 6 km. 40 kt or more favors supercells. 25–40 kt supports organized multicells." },
    { id: "bs1", label: "0–1 km shear", k: "bs1", unit: "kt", zero: true, thr: [20], sub: "Bulk wind difference, 10 m to 1 km. Strong low-level shear supports tornadoes when other ingredients are there." },
    { id: "lr75", label: "700–500 lapse", k: "lr75", unit: "°C/km", dec: 1, thr: [7], sub: "Mid-level lapse rate. 7 °C/km or more is steep and helps large hail." },
    { id: "lr03", label: "0–3 km lapse", k: "lr03", unit: "°C/km", dec: 1, thr: [8], sub: "Low-level lapse rate. 8 °C/km or more means a well-mixed boundary layer that favors damaging downbursts." },
    { id: "lcl", label: "LCL", k: "lcl", unit: "m", zero: true, thr: [1000], sub: "Estimated cloud-base height above ground, 125 m × (T − Td). Below about 1000 m favors tornadoes." },
    { id: "frz", label: "Freezing level", k: "frz", unit: "ft", zero: true, sub: "Height of the 0 °C level above sea level. Lower freezing levels let more hail reach the ground." },
    { id: "cape", label: "CAPE", k: "cape", unit: "J/kg", zero: true, thr: [1000], sub: "Model CAPE as Open-Meteo reports it." },
    { id: "cin", label: "CIN", k: "cin", unit: "J/kg", zero: true, sub: "Convective inhibition (the cap). The sign convention depends on the model; larger values mean a stronger cap." },
  ];
  const KEYS = S.KEYS;

  /* Model guidance (CAPE, shear, SRH, STP, SCP) comes only from Open-Meteo today, which isn't cleared for public use
     (owner decision, heads-up #84 8189447422). The public page shows none of it and asks Open-Meteo nothing; only the
     explicit private opt-in (?data=personal) shows it, until a NOAA source is built. Official SPC/NWS and research
     panels are separate scripts and unaffected. */
  document.querySelectorAll("[data-models]").forEach((el) => { el.hidden = !MODELS_ON; });
  $("modelsOff").hidden = MODELS_ON; $("nbmSevere").hidden = MODELS_ON;
  /* Dashboard layout (P1 restore, heads-up#84 8241141249; shared pieces in assets/dash-ui.js): a freshness chip, the official
     SPC card beside the guidance summary, and the NBM thunder chance over the next 72 hours. Layout only: the values are the
     NBM card's own (NbmThunder.read / peak / tierOf) and the official card is unchanged. */
  const D = window.DashUI;
  if (D) { D.ensureStyle(); $("dashFresh").hidden = MODELS_ON; }
  /* NOAA NBM thunder chance over the next 24 h (owner approval, heads-up #84 8195527006): the peak and its tier, model
     guidance only; the hours are on Storm timing. Where no point file covers the venue, it says so; never an all-clear */
  let nbmGen = 0;
  async function nbmLine() {
    const my = ++nbmGen, N = window.NbmThunder, where = { lat: O.location.lat, lon: O.location.lon };
    $("nbmSevereLine").textContent = "Loading the NOAA NBM point file…";
    const f = await O.Data.getJSON(O.Data.pointsUrl("nbm"), 10).catch(() => null);
    if (my !== nbmGen) return;
    const NB = N.read(f, where), now = Date.now(), p = NB.state === "ok" ? N.peak(NB, now, now + 24 * 3600e3) : null;
    const link = ' <a href="thunder.html">Hour by hour on Storm timing</a>.';
    if (D && !MODELS_ON) {
      const tz = await O.zoneFor(where.lat, where.lon).catch(() => null) || Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (my !== nbmGen) return;
      nbmDash(N, NB, now, p, tz);
    }
    $("nbmSevereLine").innerHTML = p
      ? (D && !MODELS_ON ? "" : `Next 24 h: up to <b>${Math.round(p.v)}%</b> ${O.badge(N.tierOf(p.v))}${p.window ? ` <span class="msg">(${O.esc(N.spanNote(p))})</span>` : ""} · `) + `${O.esc(N.LABEL)}, site ${O.esc(NB.site.id.toUpperCase())}. ${O.esc(N.NOT_ALL_CLEAR)}${link}`
      : `NBM thunder chance: ${NB.state === "not-covered" ? "not covered here" : "not available"} (${O.esc(NB.state === "ok" ? "this NBM run doesn't reach the next 24 h" : NB.why)}). Not an all-clear.${link}`;
  }

  /* A: the NBM point file's chip; C: the next-24-h peak (the model-guidance note card below says that panel isn't shown); D: 12 six-hour columns over 72 h, each the
     peak chance in it (NbmThunder.peak, as the card does for 24 h). Columns past the NBM's last step are marked as ended, never
     drawn as zero. Where no point file covers the venue, or it is stale or missing, every piece says so */
  function nbmDash(N, NB, now, p, tz) {
    const H = 3600e3, H6 = 6 * H, at = (ms, o) => new Date(ms).toLocaleString("en-US", { timeZone: tz, ...o });
    /* columns on the NBM windows' own edges (00, 06, 12, 18 UTC; its 3 h windows end on 3-hourly UTC times), so each column
       holds whole rows and no NBM value is shown in two columns. A row that would cross a column edge ends that column at the
       row's own end instead. Labels are local; a day name marks each local day's first column */
    const cyc = NB.cycle ? at(Date.parse(NB.cycle), { timeZone: "UTC", hour: "2-digit", hourCycle: "h23" }) + "Z" : "";
    $("dashFresh").innerHTML = D.freshnessChips([{ name: "NBM", label: cyc, state: NB.state === "ok" ? "fresh" : NB.state === "stale" ? "stale" : "missing", title: NB.why || N.LABEL }]);
    const word = (v) => { const t = N.tierOf(v); return t && O.TIER[t] ? O.TIER[t].word : ""; };
    $("nbmSevereRows").innerHTML = D.summaryRow(p
      ? { what: "Next 24 h", value: `up to ${Math.round(p.v)}% · ${word(p.v)}`, when: `${at(p.s, { weekday: "short" })} ${at(p.s, { hour: "numeric" })}` /* "Thu 5 PM" in every browser: older ICU joins the two with a comma */ + (p.window ? ` (${N.spanNote(p)})` : "") }
      : { what: "Next 24 h", state: NB.state === "ok" ? "out" : "missing", stateText: NB.state === "not-covered" ? "not covered here" : "not available" });
    const rows = NB.state === "ok" ? NB.rows : [], lastE = rows.length ? rows[rows.length - 1].e : -Infinity;
    const cells = [], labels = [], cols = [];
    let s = Math.floor(now / H6) * H6, prevDay = null;
    for (let k = 0; k < 12; k++) {
      let e = s + H6; const cross = rows.find((x) => x.s < e && x.e > e); if (cross) e = cross.e;
      const day = at(s, { weekday: "short" }), h = at(s, { hour: "numeric" }).replace(" ", "").toLowerCase();
      labels.push(prevDay !== null && day !== prevDay ? { text: day, day: true } : h); prevDay = day;
      cols.push({ s, e });
      /* the first column counts only from now, the same window as "Next 24 h", so an hour already past never colours it
         (ws13's review of #323) */
      if (s < lastE) { const x = N.peak(NB, k === 0 ? Math.max(s, now) : s, e); cells[k] = x ? { color: O.TIER[N.tierOf(x.v)] ? O.TIER[N.tierOf(x.v)].color : null, title: `up to ${Math.round(x.v)}% (${N.spanNote(x)})` } : null; }
      s = e;
    }
    window.__severeDash = { cols }; // test hook: the column spans (ms)
    const used = cells.length; // cells past the last step stay ended
    const endText = NB.state === "ok" ? "NBM run ends here" : NB.state === "not-covered" ? "not covered here" : "not available";
    $("dashStripBody").innerHTML = D.sourceStrip([{ name: "NBM", cells: cells.slice(0, used), endText }], { labels, now: 0 });
    /* legend: the page's own tier words and colours; the hatched and ended states spelled out (not only a tooltip) */
    const sw = (cls, text, bg) => `<span><i class="sw ${cls}"${bg ? ` style="background:${bg};height:10px"` : ""}></i>${O.esc(text)}</span>`;
    $("dashStripLegend").innerHTML = (NB.state === "ok"
      ? ["normal", "monitor", "prepare", "action"].map((k) => sw("", O.TIER[k].word, O.TIER[k].color)).join("") + sw("dash-nd", "not available") + (used < cols.length ? sw("dash-end", endText) : "")
      : sw("dash-end", endText));
    $("dashStrip").hidden = false;
  }

  let data = null, chart = null, fresh = false, tab = O.store.get("ops_severe_tab", "scp");
  const picker = O.modelPicker($("models"), "ops_severe_models", MODELS, render);
  const showLines = O.linesToggle($("linesBtn"), "ops_severe_lines", () => renderChart());
  O.locationCard($("locCard"), () => { window.dispatchEvent(new Event("ops:research-location")); if (MODELS_ON) run(); else nbmLine(); });
  O.eventCard($("evCard"));
  O.onEvent(() => render());
  $("runBtn").addEventListener("click", () => run());
  $("days").value = String(O.store.get("ops_severe_days", 3));
  $("days").addEventListener("change", () => { O.store.set("ops_severe_days", +$("days").value); run(); });
  TABS.forEach((t) => {
    const b = document.createElement("button");
    b.className = "tab"; b.type = "button"; b.setAttribute("role", "tab"); b.textContent = t.label; b.setAttribute("aria-selected", t.id === tab);
    b.addEventListener("click", () => { tab = t.id; O.store.set("ops_severe_tab", tab); document.querySelectorAll("#tabs .tab").forEach((x) => x.setAttribute("aria-selected", x === b)); renderChart(); });
    $("tabs").appendChild(b);
  });
  window.addEventListener("ops:theme", () => { picker.redraw(); render(); });
  $("hModel").addEventListener("change", drawHodo);
  $("hHour").addEventListener("input", () => { drawStrip(); drawHodo(); renderChart(); });
  $("hPeak").addEventListener("click", () => { if (data) { $("hHour").value = peakIndex(); drawStrip(); drawHodo(); renderChart(); } });

  /* ===================== fetch ===================== */
  /* each load captures its point and forecast length; only the newest load may draw anything */
  let runGen = 0, hModelChoice = null;
  const restorePanels = O.pristine(["chartTitle", "chartSub", "legend", "strip", "daily", "changes", "eventCard", "hModel", "hWhen", "hodo", "hTiles"]);
  async function run() {
    if (!MODELS_ON) return;
    const my = ++runGen, where = { lat: O.location.lat, lon: O.location.lon }, days = +$("days").value;
    $("runBtn").disabled = true; O.beginLoad(picker, MODELS.map((m) => m.id));
    hModelChoice = $("hModel").value || hModelChoice; data = null; restorePanels(); render(); // the previous point's soundings leave the page as soon as a new load starts
    $("runMsg").className = "msg"; $("runMsg").textContent = `Requesting ${MODELS.length} model soundings…`;
    const res = await O.Data.loadModels(SPEC, { ...where, days });
    if (my !== runGen) return;
    $("runBtn").disabled = false;
    MODELS.forEach((m) => picker.setStatus(m.id, res.status[m.id] === "ok" ? "ok" : "none"));
    picker.redraw();
    if (res.empty) {
      data = null; O.setChip("NO DATA", "err");
      /* rate limited: say so (not "check your connection") and try once more on its own after the requested wait */
      const fail = O.loadFailText(res), again = O.retryWhenLimited(fail, () => { if (my === runGen) run(); });
      O.headline({ tier: "nodata", word: fail.limited ? "BUSY" : "NO DATA" });
      $("runMsg").className = "msg err"; $("runMsg").textContent = fail.text + (again ? ` Trying again automatically in ${again} s.` : fail.limited ? " Try again in a minute." : "");
      render(); return;
    }
    data = res;
    const thin = [];
    Object.keys(data.models).forEach((id) => {
      const md = data.models[id];
      md.a = md.h;
      md.series = S.series(md.h, data.times.length, md.elev);
      if (!O.hasData(md.series.srh1)) thin.push(NAMES[id]);
    });
    O.dataStatus([...res.problems, ...thin.map((n) => `${n}: no upper-air winds, so no shear, SRH, STP or SCP from it`)], data.tz);
    /* Summary first; the per-model reasons sit behind Details so the box stays short. */
    const notes = [...thin.map((n) => `${n}: no upper-air winds`), ...res.problems];
    const nLoaded = Object.keys(data.models).length;
    $("runMsg").innerHTML = `${nLoaded} ${nLoaded === 1 ? "model" : "models"} loaded` + (thin.length ? ` · ${thin.length} without upper-air winds` : "") +
      (res.problems.length ? ` · ${res.problems.length} unavailable or incomplete` : "") + ` · times in ${O.esc(O.tzShort(data.tz))}` + O.msgDetails(notes);
    $("hHour").max = data.times.length - 1;
    $("hHour").value = peakIndex();
    fresh = true;
    render();
  }

  /* ===================== blend + render ===================== */
  const activeModels = () => (data ? MODELS.filter((m) => data.models[m.id] && picker.on(m.id)) : []);
  const activeFor = (k) => activeModels().filter((m) => O.hasData(data.models[m.id].series[k]));
  function blendKey(k) { const ms = activeFor(k); return O.blendSeries(ms.map((m) => ({ w: picker.w(m.id), data: data.models[m.id].series[k] })), data.times.length); }
  function blended() {
    const B = {}; KEYS.forEach((k) => (B[k] = blendKey(k)));
    return data.times.map((_, i) => { const x = {}; KEYS.forEach((k) => (x[k] = B[k].mean[i])); x.max = {}; KEYS.forEach((k) => (x.max[k] = B[k].max[i])); return x; });
  }
  const modelAt = (id, i) => { const s = data.models[id].series, x = {}; KEYS.forEach((k) => (x[k] = s[k][i])); return x; };
  function peakIndex() {
    const B = blendKey("scp").mean, now = Math.max(0, O.nowIdx(data));
    let best = now, bv = -1;
    B.forEach((v, i) => { if (i >= now && v != null && v > bv) { bv = v; best = i; } });
    return best;
  }
  const fmt = (x, d = 0, u = "") => (x == null ? "—" : x.toFixed(d) + u);
  const pair = (b, m, d = 0, u = "") => (b == null && m == null ? "—" : `${fmt(b, d, u)}${m != null && b != null && m - b >= (d ? 0.5 : 1) ? ` <span class="msg">(${fmt(m, d)})</span>` : ""}`);

  function render() {
    if (!data) {
      $("strip").innerHTML = '<p class="msg">No forecast loaded yet.</p>';
      $("daily").innerHTML = ""; $("hodo").innerHTML = ""; $("hTiles").innerHTML = "";
      if (chart) { chart.destroy(); chart = null; }
      return;
    }
    const bl = blended(), tiers = bl.map(S.assess);
    data.bl = bl; data.tiers = tiers;
    const ctx = O.eventContext(data); data.ctx = ctx;
    const mxP = (w, k, src) => { const v = w.L.idx.map((i) => (src ? bl[i].max[k] : bl[i][k])).filter((x) => x != null); return v.length ? Math.max(...v) : null; };
    O.eventTable($("eventCard"), ctx, [
      { label: "Environment", cell: (w) => { const a = w.L.idx.map((i) => tiers[i]), lim = a.filter((x) => x.limited && x.tier !== "nodata"); return O.badge({ tier: O.maxTier(a.map((x) => x.tier)), limited: lim.length > 0, missing: [...new Set(lim.flatMap((x) => x.missing))] }); } },
      { label: "SCP ≈ blend (max)", cell: (w) => pair(mxP(w, "scp"), mxP(w, "scp", 1), 1) },
      { label: "STP ≈ blend (max)", cell: (w) => pair(mxP(w, "stp"), mxP(w, "stp", 1), 1) },
      { label: "0–6 km shear", cell: (w) => pair(mxP(w, "bs6"), mxP(w, "bs6", 1), 0, " kt") },
      { label: "CAPE", cell: (w) => pair(mxP(w, "cape"), mxP(w, "cape", 1)) },
      { label: "Flags", cell: (w) => { const fl = new Set(); w.L.idx.forEach((i) => S.flags(bl[i]).forEach((x) => fl.add(x))); return fl.size ? [...fl].map((x) => `<span class="flag">${x}</span>`).join("") : "—"; } },
    ], { note: "Severe environment during each phase, not whether storms form. Blend first, highest single model in brackets." });
    drawStrip();

    /* headline */
    const now = Math.max(0, O.nowIdx(data)), end = Math.min(data.times.length, now + 24);
    const win = tiers.slice(now, end).map((a) => a.tier), worst = O.maxTier(win), first = win.findIndex((t) => t === worst);
    const ltd = tiers.slice(now, end).filter((a) => a.limited && a.tier !== "nodata").length;
    const mx = (k, s, e, src = "mean") => { const v = bl.slice(s, e).map((x) => (src === "max" ? x.max[k] : x[k])).filter((x) => x != null); return v.length ? Math.max(...v) : null; };
    O.headline({
      tier: worst, note: `Severe environment only · next 24 h${ltd ? ` · limited data ${ltd} h` : ""}`,
      stats: [
        { num: O.TIER[worst].rank >= 1 ? O.fmtWhen(data.times[now + first]) : "—", unit: O.TIER[worst].rank >= 1 ? "first" : "no signal" },
        /* thin spaces keep the pair compact in the phone header's narrow columns (heads-up#76 7960829537) */
        { num: `${fmt(mx("scp", now, end), 1)}\u2009/\u2009${fmt(mx("scp", now, end, "max"), 1)}`, unit: "SCP ≈ blend / max model" },
        { num: `${fmt(mx("stp", now, end), 1)}\u2009/\u2009${fmt(mx("stp", now, end, "max"), 1)}`, unit: "STP ≈ blend / max model" },
      ],
    });

    /* daily table */
    const dmax = (k, idx, src) => { const v = idx.map((i) => (src ? bl[i].max[k] : bl[i][k])).filter((x) => x != null); return v.length ? Math.max(...v) : null; };
    const dmin = (k, idx) => { const v = idx.map((i) => bl[i][k]).filter((x) => x != null); return v.length ? Math.min(...v) : null; };
    const rows = O.dayGroups(data.times).filter((d) => d.idx.length >= 6).map((d) => {
      const fl = new Set(); d.idx.forEach((i) => S.flags(bl[i]).forEach((f) => fl.add(f)));
      /* also flag when any single model meets a flag on its own */
      const mfl = new Set(); activeModels().forEach((m) => d.idx.forEach((i) => S.flags(modelAt(m.id, i)).forEach((f) => { if (!fl.has(f)) mfl.add(f); })));
      const unstable = d.idx.filter((i) => (bl[i].cape || 0) >= 250);
      const lim = d.idx.filter((i) => tiers[i].limited && tiers[i].tier !== "nodata");
      return { d, t: O.maxTier(d.idx.map((i) => tiers[i].tier)), lim, miss: [...new Set(lim.flatMap((i) => tiers[i].missing))], win: C.time.windowKey(data.times, d.idx), fl, mfl, th: dmax("thunder", d.idx), cape: [dmax("cape", d.idx), dmax("cape", d.idx, 1)], bs6: [dmax("bs6", d.idx), dmax("bs6", d.idx, 1)],
        srh1: [dmax("srh1", d.idx), dmax("srh1", d.idx, 1)], srh3: [dmax("srh3", d.idx), dmax("srh3", d.idx, 1)], scp: [dmax("scp", d.idx), dmax("scp", d.idx, 1)], stp: [dmax("stp", d.idx), dmax("stp", d.idx, 1)],
        lr75: dmax("lr75", d.idx), lcl: dmin("lcl", unstable.length ? unstable : d.idx) };
    });
    $("daily").innerHTML = `<thead><tr><th>Day</th><th>Signal</th><th title="Share of the models selected on this page (Severe weights) that show thunderstorms in their weather code on that day. Storm timing has the full thunder signal, with its own models and weights.">Thunder share · these models</th><th>CAPE</th><th>0–6 km shear</th><th>0–1 km SRH</th><th>0–3 km SRH</th><th>SCP ≈</th><th>STP ≈</th><th>700–500 LR</th><th>Min LCL</th><th>Flags</th></tr></thead><tbody>` +
      rows.map((r) => `<tr><td class="display" style="font-size:12px">${O.fmtDay(r.d.k)}</td><td>${O.badge({ tier: r.t, limited: r.lim.length > 0, missing: r.miss })}</td>` +
        `<td class="num">${r.th == null ? "—" : Math.round(r.th * 100) + "%"}</td><td class="num">${pair(...r.cape)}</td><td class="num">${pair(...r.bs6, 0, " kt")}</td>` +
        `<td class="num">${pair(...r.srh1)}</td><td class="num">${pair(...r.srh3)}</td><td class="num">${pair(...r.scp, 1)}</td><td class="num">${pair(...r.stp, 1)}</td>` +
        `<td class="num">${fmt(r.lr75, 1)}</td><td class="num">${fmt(r.lcl, 0, " m")}</td>` +
        `<td style="white-space:normal;min-width:120px;text-align:left">${r.fl.size || r.mfl.size ? [...r.fl].map((f) => `<span class="flag">${f}</span>`).join("") + [...r.mfl].map((f) => `<span class="flag dim" title="Met by at least one model, not by the blend">${f}?</span>`).join("") : '<span class="msg">—</span>'}</td></tr>`).join("") + "</tbody>";

    if (fresh) {
      const snap = { cfg: C.config.fingerprint(picker.weights()), rows: {} };
      rows.forEach((r) => (snap.rows[r.d.k] = { label: O.fmtDay(r.d.k), win: r.win, contrib: activeModels().map((m) => m.id), t: r.t, scp: r.scp[0], stp: r.stp[0], bs6: r.bs6[0], cape: r.cape[0] }));
      data.snapPair = O.trackChanges("severe", snap); fresh = false;
    }
    O.renderChanges($("changes"), data.snapPair, [
      { k: "t", label: "signal", tier: true },
      { k: "scp", label: "SCP", min: 1, fmt: (v) => v.toFixed(1) },
      { k: "stp", label: "STP", min: 0.5, fmt: (v) => v.toFixed(1) },
      { k: "bs6", label: "0–6 km shear", min: 10, fmt: (v) => `${Math.round(v)} kt` },
      { k: "cape", label: "CAPE", min: 500, fmt: (v) => `${Math.round(v)}` },
    ], NAMES);

    /* hodograph model list */
    const sel = $("hModel"), cur = sel.value || hModelChoice || "blend"; // the planner's chosen profile survives a new load
    sel.innerHTML = `<option value="blend">Blend (weighted mean profile)</option>` + activeModels().map((m) => `<option value="${m.id}">${O.esc(m.name)}</option>`).join("");
    sel.value = [...sel.options].some((o) => o.value === cur) ? cur : "blend";
    drawHodo();
    renderChart();
  }

  function drawStrip() {
    if (!data || !data.tiers) return;
    const rows = [{ name: "BLEND", color: O.css("--text"), tiers: data.tiers, bold: true }]
      .concat(activeModels().map((m) => ({ name: m.name, color: O.modelColor(MODELS.indexOf(m)), tiers: data.times.map((_, i) => S.assess(modelAt(m.id, i))) })));
    O.tierStrip($("strip"), data.times, rows, { nowIdx: O.nowIdx(data), sel: +$("hHour").value, bands: O.eventBands(data.ctx), dense: true,
      onPick: (i) => { $("hHour").value = i; drawStrip(); drawHodo(); renderChart(); $("strip").querySelector(".strip-scroll").focus(); } });
  }

  /* ===================== hodograph ===================== */
  function profileFor(id, i) {
    const one = (m) => { const d = data.models[m]; return S.sounding(d.a, i, d.elev); };
    if (id !== "blend") return one(id);
    const ms = activeModels(); if (!ms.length) return null;
    /* weighted mean wind on a fixed height grid, so different models' levels line up */
    const pts = [];
    for (let h = 0; h <= 9000; h += 250) {
      let u = 0, v = 0, t = 0, w = 0, wt = 0;
      ms.forEach((m) => { const p = one(m.id); if (!p) return; const x = S.windAt(p, h), y = S.at(p, "t", h), ww = picker.w(m.id);
        if (x) { u += ww * x.u; v += ww * x.v; w += ww; } if (y != null) { t += ww * y; wt += ww; } });
      pts.push({ h: h || 10, u: w ? u / w : null, v: w ? v / w : null, t: wt ? t / wt : null });
    }
    return pts;
  }

  function drawHodo() {
    if (!data) return;
    const i = +$("hHour").value, id = $("hModel").value || "blend";
    $("hWhen").textContent = `${O.fmtDay(O.dayOf(data.times[i]))} ${O.fmtHour(O.hourOf(data.times[i]))} ${O.tzShort(data.tz)}`;
    const pts = profileFor(id, i);
    const trace = []; if (pts) for (let h = 0; h <= 9000; h += 250) { const w = S.windAt(pts, h); if (w) trace.push({ h, ...w }); }
    const bk = pts ? S.bunkers(pts) : null;
    const Z = 420, c = Z / 2;
    const maxKt = Math.min(120, Math.max(40, Math.ceil((Math.max(0, ...trace.map(S.mag), ...(bk ? [S.mag(bk.rm), S.mag(bk.lm)] : [])) + 5) / 10) * 10));
    const sc = (c - 18) / maxKt, X = (u) => c + u * sc, Y = (v) => c - v * sc;
    const col = { line: O.css("--line"), muted: O.css("--muted"), faint: O.css("--faint"), text: O.css("--text"), mono: O.css("--font-mono") };
    let svg = `<svg viewBox="0 0 ${Z} ${Z}" xmlns="http://www.w3.org/2000/svg" font-family="${col.mono}">`;
    for (let r = 10; r <= maxKt; r += 10) svg += `<circle cx="${c}" cy="${c}" r="${r * sc}" fill="none" stroke="${col.line}" stroke-width="${r % 20 === 0 ? 1 : 0.6}"/>` +
      (r % 20 === 0 ? `<text x="${c + r * sc * 0.707 + 2}" y="${c - r * sc * 0.707 - 2}" font-size="10" fill="${col.faint}">${r}</text>` : "");
    svg += `<line x1="${c}" y1="8" x2="${c}" y2="${Z - 8}" stroke="${col.line}"/><line x1="8" y1="${c}" x2="${Z - 8}" y2="${c}" stroke="${col.line}"/>`;
    if (!trace.length) svg += `<text x="${c}" y="${c - 12}" text-anchor="middle" font-size="12" fill="${col.muted}">No upper-air winds for this model/hour</text>`;
    [[0, 1000, "--h01"], [1000, 3000, "--h13"], [3000, 6000, "--h36"], [6000, 9000, "--h69"]].forEach(([a, b, v]) => {
      const seg = trace.filter((p) => p.h >= a && p.h <= b);
      if (seg.length > 1) svg += `<polyline points="${seg.map((p) => `${X(p.u).toFixed(1)},${Y(p.v).toFixed(1)}`).join(" ")}" fill="none" stroke="${O.css(v)}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`;
    });
    [1000, 3000, 6000, 9000].forEach((h) => { const p = trace.find((q) => q.h === h); if (p) svg += `<circle cx="${X(p.u)}" cy="${Y(p.v)}" r="2.5" fill="${col.text}"/><text x="${X(p.u) + 5}" y="${Y(p.v) - 4}" font-size="11" fill="${col.text}">${h / 1000}</text>`; });
    if (bk) {
      svg += `<rect x="${X(bk.mean.u) - 3.5}" y="${Y(bk.mean.v) - 3.5}" width="7" height="7" fill="${col.muted}"/>`;
      [["RM", bk.rm], ["LM", bk.lm]].forEach(([l, p]) => (svg += `<circle cx="${X(p.u)}" cy="${Y(p.v)}" r="4.5" fill="none" stroke="${col.text}" stroke-width="1.75"/><text x="${X(p.u) + 7}" y="${Y(p.v) + 4}" font-size="11" font-weight="700" fill="${col.text}">${l}</text>`));
    }
    svg += `<text x="12" y="20" font-size="11" fill="${col.muted}">kt</text></svg>`;
    $("hodo").innerHTML = svg;

    const x = id === "blend" ? data.bl[i] : modelAt(id, i), t = S.assess(x);
    const rmTxt = bk ? `${String(Math.round(S.fromDir(bk.rm) / 5) * 5).padStart(3, "0")}°/${Math.round(S.mag(bk.rm))} kt` : "—";
    const fl = S.flags(x);
    $("hTiles").innerHTML = [
      ["Environment", O.badge(t), fl.length ? fl.join(" · ") : "no ingredient flags"],
      ["SCP ≈ / STP ≈", `${fmt(x.scp, 1)} / ${fmt(x.stp, 1)}`, "fixed-layer estimates"],
      ["CAPE", fmt(x.cape, 0), "J/kg"],
      ["0–1 / 0–3 km SRH", `${fmt(x.srh1, 0)} / ${fmt(x.srh3, 0)}`, "m²/s², right-mover"],
      ["0–1 / 0–6 km shear", `${fmt(x.bs1, 0)} / ${fmt(x.bs6, 0)}`, "kt"],
      ["Bunkers RM", rmTxt, "storm motion (from)"],
      ["LCL", fmt(x.lcl, 0, " m"), "above ground"],
      ["700–500 lapse", fmt(x.lr75, 1), "°C/km"],
    ].map(([k, v, s]) => `<div class="tile"><span class="k">${k}</span><span class="v">${v}</span><span class="s">${s}</span></div>`).join("");
  }

  /* ===================== chart ===================== */
  function renderChart() {
    if (!data) return;
    const t = TABS.find((x) => x.id === tab) || TABS[0];
    $("chartTitle").textContent = t.label; $("chartSub").textContent = t.sub;
    const ms = activeFor(t.k), B = blendKey(t.k), labels = O.hourLabels(data.times, data.ms, data.tz), hours = data.times.map(O.hourOf), fg = O.css("--text");
    const ds = [];
    if (ms.length > 1) {
      ds.push({ label: "min", data: B.min, borderWidth: 0, pointRadius: 0, fill: false, spanGaps: true, hideTip: true, order: 5 });
      ds.push({ label: "spread", data: B.max, borderWidth: 0, pointRadius: 0, fill: "-1", backgroundColor: O.css("--band"), spanGaps: true, hideTip: true, order: 5 });
    }
    if (showLines() || ms.length === 1) ms.forEach((m) => ds.push(O.modelLine(m.name, data.models[m.id].series[t.k], O.modelColor(MODELS.indexOf(m)), { tension: 0.2 })));
    if (ms.length > 1) ds.push({ label: "BLEND", data: B.mean, borderColor: fg, borderWidth: 3.25, pointRadius: 0, tension: 0.2, spanGaps: true, order: 1 });
    (t.thr || []).forEach((v) => ds.push({ label: `${v}`, data: data.times.map(() => v), borderColor: O.css("--prepare"), borderWidth: 1.25, borderDash: [5, 4], pointRadius: 0, hideTip: true, order: 2 }));
    const base = O.chartBase({ labels, hours, nowIdx: O.nowIdx(data), selIdx: +$("hHour").value, bands: O.eventBands(data.ctx), unit: t.unit, dec: t.dec || 0, yTitle: t.unit || t.label, beginAtZero: t.zero });
    if (chart) chart.destroy();
    chart = new Chart($("chart"), { type: "line", data: { labels, datasets: ds }, options: base.options, plugins: base.plugins });
    $("legend").innerHTML = (showLines() ? ms.map((m) => `<span><i class="sw" style="background:${O.modelColor(MODELS.indexOf(m))}"></i>${O.esc(m.name)}</span>`).join("") : "") +
      (ms.length > 1 ? `<span><i class="sw" style="background:${fg};height:4px"></i>Weighted blend</span><span><i class="sw" style="background:var(--band);height:10px"></i>Model range</span>` : "") +
      (t.thr ? `<span><i class="sw" style="background:var(--prepare)"></i>Reference: ${t.thr.join(", ")}</span>` : "") +
      (!ms.length ? "<span>None of the checked models carry this field here.</span>" : "") + `<span>Dotted line: selected hour</span>`;
  }

  render();
  if (MODELS_ON) run();
  else nbmLine(), O.setChip("NO MODEL PANEL", "", "The hour-by-hour model panel isn't shown on the public page; the NOAA NBM thunder chance below it is.");
})();
