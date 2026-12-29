/* Hourly views: turn HourlyModel data into HourlyGrid rows for each page. Shared by Model Blend, the Event Manager
   briefing and the fixture harness, so all three draw exactly the same thing from the same data.
   Formatting and wording only; values, levels and tiers come from HourlyModel (the blend and the briefing engine). */
(function (root) {
  "use strict";
  const H = 3600e3, fin = (x) => typeof x === "number" && Number.isFinite(x);
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  /* the site's 5-point precipitation steps; a small but real chance reads <5%, never 0% */
  const pct = (x) => { if (!fin(x)) return "—"; const r = Math.round(x / 5) * 5; return r === 0 && x > 0 ? "<5%" : `${r}%`; };
  /* never a negative amount or "-0.00": anything at or below zero is "0" */
  const rainAmount = (x) => (!(x > 0) ? "0" : x < 0.01 ? "<0.01" : x.toFixed(2));
  const amt0 = (x) => (fin(x) ? Math.max(0, x) : x), amtR = (r) => (Array.isArray(r) ? r.map(amt0) : r);
  const LIGHTNING_WORD = { normal: "Low", monitor: "Moderate", prepare: "Moderate", action: "High" };
  const day = (ms, tz) => new Date(ms).toLocaleDateString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric" });
  const HZ_ICON = { lightning: "ϟ", wind: "≋", rain: "☂", snow: "❄", heat: "☀", cold: "❆" };
  const SHORT = { "Plan for it": "Plan", "Likely disruptive": "Likely" };
  const PROB_NOTE = "Precip chance is the models' own hourly probability of precipitation (PoP), blended. Ensemble ≥0.01″ is a different number: the weighted share of ensemble members with at least 0.01″ in that hour.";

  /* sustained wind with the direction it blows from, e.g. "NW 12" (16-point compass). No direction in the guidance:
     the speed alone, with the reason; never north by default. Calm: "Calm". Winds that cancel between sources: "VRB". */
  const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  const compass = (deg) => (fin(deg) ? COMPASS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16] : null);
  function windCells(hrs, now, none = "—") {
    return hrs.map((h) => {
      if (h.state !== "ok") return { state: "missing", text: none, why: h.state === "beyond" ? "Beyond the hourly guidance" : "No guidance for this hour" };
      const past = now != null && h.ms + H <= now, note = past ? "Earlier hour: model guidance, not an observation" : "";
      if (!fin(h.wind)) return { state: "missing", text: none, why: "Not in the guidance for this hour", past };
      const spd = Math.round(h.wind);
      if (h.windCalm || spd === 0) return { state: "ok", text: "Calm", past, why: note };
      const dir = h.windVariable ? "VRB" : compass(h.windDir);
      const why = [note, h.windVariable ? "Direction varies between sources" : dir ? `From ${Math.round(h.windDir)}°` : "Direction not in the guidance for this hour"].filter(Boolean).join(" · ");
      return { state: "ok", text: dir ? `${dir} ${spd}` : `${spd}`, wind: { dir, spd: String(spd) }, past, why };
    });
  }

  /* the value rows both pages share: same order, same definitions. `none` is the missing-value label: Event Manager
     writes it out ("No data"); Model Blend keeps its compact mark */
  /* explain(key, ms): optional words for why a row has no value at an hour (eventView's data-quality reasons) */
  function valueRows(hrs, now, none = "—", explain = null) {
    const miss = (h) => ({ state: "missing", text: none, why: h.state === "beyond" ? "Beyond the hourly guidance" : "No guidance for this hour" });
    const val = (k, f) => hrs.map((h) => {
      if (h.state !== "ok") return miss(h);
      const past = now != null && h.ms + H <= now;
      const why = () => ["Not in the guidance for this hour", explain ? explain(k, h.ms) : ""].filter(Boolean).join(" · ");
      return fin(h[k]) ? { state: "ok", text: f(h[k]), past, why: past ? "Earlier hour: model guidance, not an observation" : "" } : { state: "missing", text: none, why: why(), past };
    });
    return [
      { key: "temp", label: "Temperature", sub: "°F", cells: val("temp", (x) => `${Math.round(x)}°`) },
      { key: "feel", label: "Feels like", sub: "°F", cells: val("feel", (x) => `${Math.round(x)}°`) },
      { key: "pop", label: "Precip chance", sub: "hourly PoP", cells: val("pop", (x) => pct(x)) },
      { key: "chance", label: "Ensemble ≥0.01″", sub: "share of members", cells: val("chance", (x) => pct(x * 100)) },
      { key: "qpf", label: "Precip amount", sub: "inches", cells: val("qpf", (x) => rainAmount(x)) },
      { key: "wind", label: "Wind", sub: "direction · sustained mph", cells: windCells(hrs, now, none) },
      { key: "gust", label: "Gusts", sub: "mph", cells: val("gust", (x) => `${Math.round(x)}`) },
    ];
  }

  /* why no source had a value at an hour, in each point source's own words (DataQuality codes v1 on the page axis,
     beta-ui.js md.quality): "NBM: Not published by the source (no VIS surface record at this hour)". Wording only;
     nothing is filled. Sources without quality (the NWS grid, ensembles) are not described. */
  const QUALITY_FIELD = { temp: "temperature_2m", qpf: "precipitation", gust: "wind_gusts_10m" };
  const SOURCE_NAME = { ncep_nbm_conus: "NBM", gfs_native: "GFS", hrrr_point: "HRRR" };
  function qualityWhy(ctx) {
    const DQ = root.DataQuality, B = ctx && ctx.B;
    if (!DQ || !B || !B.models || !Array.isArray(B.ms)) return null;
    const ix = new Map(B.ms.map((m, i) => [m, i]));
    const used = Object.keys(B.models).filter((id) => B.models[id] && B.models[id].quality && (!ctx.ws || ctx.ws[id] > 0));
    if (!used.length) return null;
    return (key, ms) => {
      const f = QUALITY_FIELD[key], i = ix.get(ms);
      if (!f || i == null) return "";
      return used.map((id) => { const q = (B.models[id].quality[f] || [])[i]; return q ? `${SOURCE_NAME[id] || id}: ${DQ.describe(q)}` : ""; }).filter(Boolean).join(" · ");
    };
  }

  /* ---------- Event Manager: setup through teardown ---------- */
  function eventView({ C, S, M, ctx, brief, thr, tz, now }) {
    /* planner-defined slots (brief.custom): the columns run to the hour ending at the last end, and each column's part
       of the schedule is read for the hour its rain, chance and gusts cover (the hour ending at its time, Core.event.KIND);
       hourStart[i] is that hour's start. The fixed parts keep the columns and coverage they always had. */
    const custom = !!brief.custom, all = brief.all, H0 = custom ? H : 0;
    const span = custom ? M.spanHours(all.startMs, all.endMs + H) : M.eventSpan(brief), hrs = M.blendHours(C, ctx.B, ctx.ws, ctx.opts, span, ctx.th), axis = M.axis(C, span, tz);
    const hourStart = span.map((L) => L - H0), cover = M.phaseCover(hourStart, brief.phases), con = M.eventConcerns(S, C, brief, hrs, thr);
    const coverAt = custom ? span.map((L) => C.event.holding(brief.phases, L, "at")) : null;
    const partial = custom ? C.event.partialHours(brief.phases) : [];
    const hhmm = (ms) => new Date(ms).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).replace(":00", "");
    const hourOf = (L) => { const a = hhmm(L - H), b = hhmm(L), ma = a.match(/^(.*) (AM|PM)$/), mb = b.match(/^(.*) (AM|PM)$/); return ma && mb && ma[2] === mb[2] ? `${ma[1]}–${b}` : `${a}–${b}`; }; // "3–4 PM"
    const inside = (i) => hourStart[i] >= all.startMs && span[i] <= all.endMs;
    const clock = (min) => `:${String(Math.round(min)).padStart(2, "0")}`;
    const phaseCells = cover.map((ps, ci) => {
      if (custom && !ps.length && inside(ci)) return { state: "clear", text: "Between slots", title: `Between slots: rain, chance and gusts here are for ${hourOf(span[ci])} (the hour ending ${hhmm(span[ci])}), outside your time slots; left out of the event totals and concerns` };
      if (custom && !ps.length) return { state: "clear", text: "", title: `Outside the schedule: rain, chance and gusts here are for ${hourOf(span[ci])}` };
      if (!ps.length) return { state: "clear", text: "" };
      const main = ps.reduce((a, c) => (c.fraction > a.fraction ? c : a));
      const text = ps.length > 1 ? ps.map((p, i) => (i && p.starts ? `${p.label} ${clock(p.from)}` : p.label)).join(" → ") : main.starts ? `${main.label} ${clock(main.from)}` : main.ends ? `${main.label} to ${clock(main.to)}` : main.label;
      const pt = custom ? partial.find((x) => x.e === span[ci]) : null;
      if (pt) return { state: "ok", text, split: ps.length === 1 && main.fraction < 1 ? { from: main.from, to: main.to } : null, title: `Hourly data: ${hourOf(span[ci])} counted with ${pt.labels.join(" and ")}; the forecast can't separate parts of an hour` };
      return { state: "ok", text, split: ps.length === 1 && main.fraction < 1 ? { from: main.from, to: main.to } : null, title: ps.map((p) => `${p.label} ${clock(p.from)}–${p.to === 60 ? ":00 next hour" : clock(p.to)}`).join(" · ") };
    });
    const cellOf = (c, icon) => c.state === "concern" ? { state: "concern", tier: c.tier, icon, text: SHORT[c.word] || c.word, why: c.why }
      : c.state === "flag" ? { state: "flag", icon, text: "Low", why: c.why } : c.state === "missing" ? { state: "missing", text: "n/a", why: c.why }
      : c.state === "partial" ? { state: "partial", text: "Limited", why: c.why }
      : c.state === "rated" ? { state: "flag", icon: HZ_ICON[c.key] || "", text: "–", why: c.why } : { state: "clear", text: "–", why: c.why || "No concern identified" };
    const summary = con.summary.map((c) => { const x = cellOf(c, c.keys ? c.keys.map((k) => HZ_ICON[k]).join("") : ""); if (c.count > 1) x.text += ` ×${c.count}`; return x; });
    /* lightning potential for every hour, in plain words (the Thunder page's tiers; colour only where it is raised) */
    const nbmTh = ctx.th && ctx.th.source === "NBM" && ctx.th.win ? ctx.th : null;
    const lightningCells = hrs.map((h) => {
      if (h.state !== "ok") return { state: "missing", text: "n/a", why: h.state === "beyond" ? "Beyond the hourly guidance" : "No guidance for this hour" };
      if (!h.thunder || h.thunder === "nodata") return { state: "missing", text: "Unavail.", why: "Lightning guidance unavailable for this hour" };
      const w = LIGHTNING_WORD[h.thunder] || "Unavailable", raised = h.thunder !== "normal";
      /* commercial: the NBM's chance for this hour, or for the 3 or 6 h window the hour falls in past its first 36 h */
      const nv = nbmTh ? nbmTh.pct(h.ms) : null, nw = nv != null ? nbmTh.win(h.ms) : null;
      const nbm = nv != null ? ` · NBM thunder chance ${Math.round(nv)}%${nw ? ` in this ${nw} h window` : " this hour"}` : "";
      return raised ? { state: "concern", tier: h.thunder, icon: "ϟ", text: w, why: `Lightning potential ${w.toLowerCase()} (forecast signal, not detected lightning)${nbm}` } : { state: "clear", text: "Low", why: `Lightning potential low, not zero (forecast signal, not detected lightning)${nbm}` };
    });
    const values = valueRows(hrs, now, "No data", qualityWhy(ctx)).filter((r) => r.key !== "chance").map((r) => (r.key === "pop" ? { ...r, label: "Rain chance", sub: "" } : r.key === "qpf" ? { ...r, label: "Rain amount", sub: "inches" } : r));
    /* fixed parts (no slots): the columns are times, and an amount at a time is the hour ending then, so each rain amount
       is labelled with the hour it covers ("12–1 PM"). The first column's hour falls before the event: it is shown grey and
       is not in the totals; the last hour the totals count ends after the last column, so the key names it (#84 8157567316) */
    const counted = custom ? null : new Set(span.map((L) => L + H)), amountOut = span.map((L) => !custom && !counted.has(L));
    const tailHour = !custom && span.length ? hourOf(span[span.length - 1] + H) : null;
    if (!custom) values.forEach((r) => { if (r.key !== "qpf") return; r.sub = "inches, prev. hour";
      r.cells = r.cells.map((c, i) => ({ ...c, out: amountOut[i], unit: c.state === "ok" ? "in." : "", sr: `Rain ${hourOf(span[i])}${amountOut[i] ? ", before the event, not in its totals" : ""}`,
        why: [c.why, `Rain ${hourOf(span[i])}${amountOut[i] ? ": before the event, not in its totals" : ""}`].filter(Boolean).join(" · ") })); });
    /* planner-defined slots: say which hour each column's hour-ending values cover */
    if (custom) values.forEach((r) => { if (r.key === "pop") r.sub = "hour ending at the time shown"; if (r.key === "qpf") r.sub = "inches, hour ending at the time shown"; if (r.key === "gust") r.sub = "mph, hour ending at the time shown"; });
    const rows = [
      { key: "phase", kind: "phase", label: "Phase", cells: phaseCells },
      { key: "concern", kind: "summary", label: "Hourly signal", sub: summary.every((c) => c.state === "clear") ? "none in these hours" : "", cells: summary },
      ...con.rows.filter((r) => r.key !== "lightning").map((r) => ({ key: `hz-${r.key}`, kind: "concern", label: `${HZ_ICON[r.key]} ${r.label}`, cells: r.cells.map((c) => cellOf(c, "")) })),
      { key: "lightning", kind: "concern", label: "ϟ Lightning", sub: "potential", cells: lightningCells },
      ...values,
    ];
    const tiers = [...new Set(con.rows.flatMap((r) => r.cells.filter((c) => c.state === "concern").map((c) => c.tier)))];
    const legend = [
      ...["monitor", "prepare", "action"].filter((t) => tiers.includes(t)).map((t) => ({ state: "concern", tier: t, text: { monitor: "Watch: the lowest planning rating", prepare: "Plan for it: the middle rating", action: "Likely disruptive: the highest rating" }[t] })),
      { state: "flag", text: "Low: a signal below the phase planning threshold" }, { state: "clear", text: "– no specific hourly signal; see phase plan above" },
      { state: "partial", text: "Limited: some guidance missing" }, { state: "missing", text: "n/a or No data: no guidance (not an all-clear)" },
      { state: "out", icon: "0.0", text: "Grey amount: before the event, not in its totals" }]
      /* Brad 8009494317: the key lists only what this table draws; "No data" always stays (missing is never an all-clear) */
      .filter((k) => k.state === "concern" || k.state === "missing" || (k.state === "out" ? amountOut.some(Boolean) : rows.some((r) => (r.cells || []).some((c) => c && c.state === k.state && k.state !== "clear"))));
    if (tailHour) legend.push({ state: "note", text: `Rain totals also count ${tailHour}, after the last column.` });
    const note = "Shading marks hours with an identified signal; its colour uses the existing phase rating. A phase plan does not mean every hour has that threat. Rain chance is the blended hourly chance at the venue. Lightning potential is forecast guidance, not detected lightning.";
    function detail(i) {
      const h = hrs[i], a = axis[i], hits = con.rows.map((r) => ({ r, c: r.cells[i] })).filter((x) => x.c.state === "concern" || x.c.state === "flag");
      const head = custom ? `<h3>${esc(day(h.ms, tz))}, ${esc(a.hourText)} ${esc(a.zone)}</h3><p class="hg-note" data-interval>Rain, rain chance and gusts: ${esc(hourOf(h.ms))} (the hour ending ${esc(hhmm(h.ms))})${cover[i].length ? `, ${esc(cover[i].map((p) => p.label).join(" and "))}` : inside(i) ? ", between slots: not in the event totals" : ", outside the schedule"}. Temperature and wind: at ${esc(hhmm(h.ms))}${coverAt[i].length ? `, ${esc(coverAt[i].map((p) => p.label).join(" and "))}` : ""}.${partial.some((x) => x.e === h.ms) ? ` Hourly data: ${esc(hourOf(h.ms))} counted with ${esc(partial.find((x) => x.e === h.ms).labels.join(" and "))}; the forecast can't separate parts of an hour.` : ""}</p>`
        : `<h3>${esc(day(h.ms, tz))}, ${esc(a.hourText)} ${esc(a.zone)}${cover[i].length ? ` · ${esc(cover[i].map((p) => p.label).join(", "))}` : ""}</h3><p class="hg-note" data-interval>Rain amount in this column: ${esc(hourOf(h.ms))}${amountOut[i] ? ", before the event (not in its totals)" : ""}.</p>`;
      if (h.state !== "ok") return head + `<p>${esc(h.state === "beyond" ? "Beyond the hourly guidance: this hour fills in as the date gets closer." : "No guidance source has values for this hour.")} This is missing guidance, not an all-clear.</p>`;
      return head + `<p>${hits.length ? hits.map((x) => `<b>${esc(x.r.label)}</b>: ${esc(x.c.word || "low")}. ${esc(x.c.why)}`).join("<br>") : esc(con.summary[i].why || "No concern identified")}</p>
        <p>Rain chance ${fin(h.pop) ? pct(h.pop) : "no data"} · lightning potential ${h.thunder && h.thunder !== "nodata" ? esc((LIGHTNING_WORD[h.thunder] || "unavailable").toLowerCase()) : "unavailable"} · temperature ${fin(h.temp) ? Math.round(h.temp) + "°" : "no data"} · gusts ${fin(h.gust) ? Math.round(h.gust) + " mph" : "no data"}</p>
        <p class="hg-note">Forecast from ${h.n} model source${h.n === 1 ? "" : "s"} at the venue; not observed weather.</p>`;
    }
    /* event totals: one blend call over every covered hour (the same windowRow the briefing's totals use), the spread
       across sources (10th-90th percentile of the contributing sources' totals), and the heaviest blend hour. Precip type
       per wet hour from blend snowfall vs liquid at Open-Meteo's 7:1 (>= 0.8 snow, <= 0.2 rain, else mix). */
    /* planner-defined slots: amounts are summed over the hours whose own hour (ending at the label) overlaps a slot, each
       hour once however many slots it touches (the union); an hour that only partly overlaps a slot counts whole with it;
       instantaneous values come from the labels inside a slot. Same windowRow call; nothing per hour changes. */
    /* event hours (no slots): the rows are times (each hour's start); an amount at a time is the hour ending then, so the
       event's amounts are the hours ending after its start through its end: a 4-8 PM event sums 4-5 ... 7-8 PM, never
       3-4 PM (the instantaneous values, rain chance and gusts, stay on the rows' own times) */
    const G = custom ? brief.spans : null, evH = G ? hrs.filter((h) => C.event.covers(G, h.ms, "end")) : M.blendHours(C, ctx.B, ctx.ws, ctx.opts, span.map((L) => L + H), ctx.th);
    const okH = evH.filter((h) => h.state === "ok" && fin(h.i)), idxs = okH.map((h) => h.i);
    const atI = G ? hrs.filter((h) => h.state === "ok" && fin(h.i) && C.event.covers(G, h.ms, "at")).map((h) => h.i) : hrs.filter((h) => h.state === "ok" && fin(h.i)).map((h) => h.i);
    const T = idxs.length ? C.blend.windowRow(ctx.B, ctx.ws, atI.length ? atI : idxs, idxs, ctx.opts) : null;
    const peak = (k) => okH.reduce((a, h) => (fin(h[k]) && h[k] > 0 && (!a || h[k] > a.v) ? { v: h[k], ms: h.ms } : a), null);
    const kinds = okH.map((h) => { if (!fin(h.qpf) || h.qpf < 0.005 || !fin(h.sn)) return null; const f = Math.min(1, Math.max(0, h.sn / (7 * h.qpf))); return f >= 0.8 ? "snow" : f <= 0.2 ? "rain" : "mix"; })
      .filter(Boolean).filter((k, i, a) => i === 0 || a[i - 1] !== k);
    const totals = { hours: evH.length, gap: evH.length - idxs.length, spans: G && G.length > 1 ? G : null, custom, partial, qpf: T ? amt0(T.qpf) : null, qpfR: T ? amtR(T.qpfR) : null, sn: T ? amt0(T.sn) : null, snR: T ? amtR(T.snR) : null,
      peakQ: peak("qpf"), peakSn: peak("sn"), types: kinds };
    return { span, hrs, axis, cover, coverAt, hourStart, custom, con, rows, legend, note, detail, totals, amountOut, tailHour, hourOf };
  }

  /* ---------- Model Blend: next 24/48/72 hours or a custom window ---------- */
  function blendView({ C, M, B, ws, opts, span, tz, names = {}, nwsAxis = null, now }) {
    const hrs = M.blendHours(C, B, ws, opts, span), axis = M.axis(C, span, tz), rows = valueRows(hrs, now);
    const legend = [{ state: "ok", text: "Blend value" }, { state: "missing", text: "— no guidance for this hour (not zero)" }];
    const note = `${PROB_NOTE} Values are the blend's own hourly calculation (same recipe and weights as the daily table). Earlier hours, if shown, are model guidance, not observations.`;
    function detail(i) {
      const h = hrs[i], a = axis[i], past = now != null && h.ms + H <= now;
      const head = `<h3>${esc(day(h.ms, tz))}, ${esc(a.hourText)} ${esc(a.zone)}${past ? " · earlier hour (guidance, not observed)" : ""}</h3>`;
      if (h.state !== "ok") return head + `<p>${esc(h.state === "beyond" ? "Beyond the loaded forecast. Fetch more days to reach this hour." : "No source in the blend has values for this hour.")}</p>`;
      const parts = (h.parts && h.parts.hi) || [], wsum = parts.reduce((t, p) => t + (p.w || 0), 0) || 1;
      const qp = new Map(((h.parts && h.parts.qpf) || []).map((p) => [p.id, p.v]));
      const srcRows = parts.slice().sort((a2, b2) => (b2.w || 0) - (a2.w || 0)).map((p) => `<tr><td>${esc(names[p.id] || p.id)}${p.n > 1 && !/members\)/.test(names[p.id] || "") ? ` <span class="hg-note">(${p.n} members)</span>` : ""}</td><td class="n">${fin(p.v) ? Math.round(p.v) + "°" : "—"}</td><td class="n">${fin(qp.get(p.id)) ? qp.get(p.id).toFixed(2) + "″" : "—"}</td><td class="n">${Math.round((100 * (p.w || 0)) / wsum)}%</td></tr>`).join("");
      const ens = h.chanceInfo ? `${pct(h.chanceInfo.v)} of ${h.chanceInfo.members} ensemble members with ≥0.01″` : "no ensemble members this hour";
      const nw = nwsAxis && h.i != null ? { t: nwsAxis.temperature_2m && nwsAxis.temperature_2m[h.i], p: nwsAxis.precipitation_probability && nwsAxis.precipitation_probability[h.i] } : null;
      return head + `<p>Blend ${fin(h.temp) ? Math.round(h.temp) + "°" : "—"}${fin(h.tempR && h.tempR[0]) && fin(h.tempR[1]) ? ` <span class="hg-note">(sources ${Math.round(h.tempR[0])}–${Math.round(h.tempR[1])}°, 10th–90th weighted)</span>` : ""} · hourly PoP ${pct(h.pop)} · ${esc(ens)}</p>
        <table><thead><tr><th>Source (${h.n})</th><th class="n">Temp</th><th class="n">Precip</th><th class="n">Weight</th></tr></thead><tbody>${srcRows}</tbody></table>
        ${nw && (fin(nw.t) || fin(nw.p)) ? `<p class="hg-note">NWS grid this hour: ${fin(nw.t) ? Math.round(nw.t) + "°" : "—"}, ${fin(nw.p) ? pct(nw.p) + " chance" : "chance —"} (shown for comparison; in the blend at its own weight).</p>` : ""}
        <p class="hg-note">Weights are shares of the temperature blend this hour. A source missing from the table has no value for this hour.</p>`;
    }
    return { hrs, axis, rows, legend, note, detail };
  }

  const api = { pct, rainAmount, LIGHTNING_WORD, eventView, blendView, valueRows, HZ_ICON, PROB_NOTE };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.HourlyViews = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
