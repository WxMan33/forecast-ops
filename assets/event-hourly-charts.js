/* Event Manager "Hour by hour": four aligned charts on one timeline (precipitation chance, temperature, wind & gusts,
   lightning potential). Presentation only: the hourly values, concern tiers and missing hours come unchanged from the
   briefing (HourlyViews / BetaStory); nothing here changes a forecast number.

   Readable from across a room: large hour labels and selected values; each chart explains itself in its own legend.
   - Precipitation chance: a line with a dot at each forecast hour on a fixed 0-100% scale, straight segments (no
     smoothing), broken where guidance is missing. The selected hour's amount is shown separately from the chance.
   - Precipitation type: when the guidance shows a meaningful type change (any mix or snow among the wet hours), lightly
     tinted, directly labelled bands behind the chance line: green rain, pink mix, blue snow, each with its word and
     symbol. Hours where the type is uncertain (blend and NWS disagree) or unknown stay unshaded and are labelled.
     An all-rain event just says "Type: rain".
   - Hours the briefing flags are labelled directly over those hours (no unlabelled wash). Red is used only for the
     briefing's highest level ("Likely disruptive"), and always with its words.
   - Temperature coral (dashed: feels like); wind teal (solid sustained, dashed gusts, dotted venue limit); lightning
     potential as Low / Moderate / High blocks, labelled as forecast potential, not detected lightning or a warning.
   The same file draws the event dashboard ("At a glance", below the briefing's callouts): the event totals as large
   tiles and a window bar of the hours each flagged hazard covers (see dashModel). */
(function (root) {
  "use strict";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fin = Number.isFinite, H = 3600e3;
  const windowFor = (axis, selected, count) => { const i = Math.max(0, axis.findIndex((a) => a.ms === selected)); return Math.min(Math.max(0, axis.length - count), Math.max(0, i - Math.floor(count / 2))); };

  /* ---------- precipitation type per hour, from guidance the page already has ----------
     Blend: snowfall vs liquid precipitation in the same hour. Open-Meteo snowfall is 7 cm per 10 mm of water, i.e.
     7 in of snow per inch of liquid, so snowFraction = sn / (7 * qpf): >= 0.8 snow, <= 0.2 rain, otherwise mix.
     NWS hourly weather wording (rain / snow / mix / freezing / sleet), when the page has it, is a second opinion:
     where it disagrees with the blend the hour is "uncertain". Freezing rain and sleet count as mix and are named.
     Returns per hour { kind: "rain" | "mix" | "snow" | "uncertain" | "dry" | "missing", word, why }. */
  const WET_QPF = 0.005, WET_POP = 30;
  function precipTypes(hrs, nws = []) {
    return hrs.map((h, i) => {
      const n = nws[i] || null, nk = n === "snow" ? "snow" : n === "rain" ? "rain" : n ? "mix" : null, nWord = n === "freezing" ? "Freezing rain" : n === "sleet" ? "Sleet" : null;
      if (!h || h.state !== "ok") return { kind: "missing", word: "No data", why: "No guidance for this hour" };
      /* no chance for this hour and no measurable amount: the type is unknown, not "dry" */
      if (!fin(h.pop) && !(fin(h.qpf) && h.qpf >= WET_QPF)) return { kind: "missing", word: "No data", why: "No precipitation guidance for this hour" };
      const wetQ = fin(h.qpf) && h.qpf >= WET_QPF, wetP = fin(h.pop) && h.pop >= WET_POP;
      if (!wetQ && !wetP) return { kind: "dry", word: "", why: "" };
      let mk = null;
      if (wetQ) { const f = fin(h.sn) ? Math.min(1, Math.max(0, h.sn / (7 * h.qpf))) : null; mk = f == null ? null : f >= 0.8 ? "snow" : f <= 0.2 ? "rain" : "mix"; }
      if (mk && nk && mk !== nk) return { kind: "uncertain", word: "Type uncertain", why: `Blend: ${mk}; NWS: ${nWord || n}` };
      const k = mk || nk;
      if (!k) return { kind: "uncertain", word: "Type uncertain", why: "The guidance does not say which type" };
      return { kind: k, word: nWord || { rain: "Rain", mix: "Mix", snow: "Snow" }[k], why: mk && nk ? "Blend and NWS agree" : mk ? "Blend snowfall vs precipitation" : "NWS hourly wording" };
    });
  }
  /* bands are shown only when the type is worth reading: any mix, snow or uncertain hour among the wet hours */
  function typeSummary(types) {
    const wet = types.filter((t) => !["dry", "missing"].includes(t.kind));
    if (!wet.length) return types.length && types.every((t) => t.kind === "missing") ? { mode: "none", text: "No precipitation data" } : { mode: "none", text: "No precipitation expected" };
    if (wet.every((t) => t.kind === "rain")) return { mode: "rain", text: "Type: rain" };
    return { mode: "bands", text: "Type changes: see the labelled bands" };
  }
  const TYPE = { rain: { sym: "☂", cls: "rain" }, mix: { sym: "✱", cls: "mix" }, snow: { sym: "❄", cls: "snow" } };

  /* sun: sunrises and sunsets inside these hours ([{ kind, ms, label }], EventDaylight.sunMarks), marked at their exact time */
  function render(host, { view: V, selected, onSelect, gustLimit = 25, tz, nwsTypes = [], nwsThunder = [], sun = [], hourNav = "primary", enter = null, onWindow = null }) {
    let sel = selected, start = 0, width = 0, first = true, edge = { atStart: true, atEnd: true };
    const rows = Object.fromEntries(V.rows.map((r) => [r.key, r]));
    const types = precipTypes(V.hrs, nwsTypes), tsum = typeSummary(types);
    const specs = [
      { key: "pop", name: "Precipitation chance", unit: "%", color: "rain", type: "dots", hazard: "hz-rain", hazardWord: "Precip", max: 100 },
      { key: "temp", name: "Temperature", unit: "°F", color: "temp", second: "feel", secondLabel: "Feels like" },
      { key: "wind", name: "Wind & gusts", unit: "mph", color: "wind", second: "gust", secondLabel: "Gusts", hazard: "hz-wind", hazardWord: "Wind", limit: gustLimit },
      { key: "lightning", name: "Lightning potential", unit: "", color: "lightning", type: "tier", max: 3 },
    ];
    const text = (key, i) => rows[key]?.cells[i]?.text ?? "No data";
    const thunder = V.span.map((ms) => nwsThunder.find((v) => ms >= v.s && ms < v.e && fin(v.v) && v.v >= 0 && v.v <= 100));
    const thunderPct = (i) => thunder[i] ? root.HourlyViews.pct(thunder[i].v) : "";
    const thunderDetail = (i) => {
      const v = thunder[i];
      return v ? `NWS thunder chance · ${root.EventBriefingUI.dateSpan(v.s, v.e, tz)}` : "NWS thunder chance unavailable";
    };
    const hasBetween = !!(rows.phase && rows.phase.cells.some((c) => c && c.text === "Between slots"));
    /* planner-defined slots: "3–4 PM" for the hour ending at a column's time */
    const hhmm = (ms) => new Date(ms).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).replace(":00", ""), hourText = (L) => { const a = hhmm(L - H), b = hhmm(L), ma = a.match(/^(.*) (AM|PM)$/), mb = b.match(/^(.*) (AM|PM)$/); return ma && mb && ma[2] === mb[2] ? `${ma[1]}–${b}` : `${a}–${b}`; };
    const value = (spec, i) => {
      if (!V.hrs[i] || V.hrs[i].state !== "ok") return null;
      if (spec.type === "tier") { const c = rows.lightning?.cells[i]; return !c || c.state === "missing" ? null : { Low: 1, Moderate: 2, High: 3 }[c.text] ?? null; }
      return fin(V.hrs[i][spec.key]) ? V.hrs[i][spec.key] : null;
    };
    function draw(recenter = false) {
      const phone = host.clientWidth < 600, count = phone ? 6 : 12, w = Math.max(280, host.clientWidth), endMax = Math.max(0, V.axis.length - count);
      /* arriving from the neighbouring day: its first hours, or its last ones with the last hour selected (so a redraw that
         re-centres on the selection keeps the same window) */
      if (first && enter) { start = enter === "end" ? endMax : 0; sel = V.span[Math.min(V.span.length - 1, enter === "end" ? start + count - 1 : start)]; }
      else if (first || recenter) start = windowFor(V.axis, sel, count);
      start = Math.max(0, Math.min(start, endMax)); first = false; width = w;
      const ids = V.axis.map((_, i) => i).slice(start, start + count), a = V.axis[start], z = V.axis[ids[ids.length - 1]]; if (!a) return;
      const iSel = V.span.indexOf(sel), dayLabel = (d) => new Date(d + "T12:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
      /* a multi-day event (hourNav "none"): the day control's Earlier / Later pair (above and below the charts) pages
         these hours and carries on into the next or previous day, so the charts draw no pair of their own */
      const own = hourNav !== "none", win = esc(root.EventBriefingUI.dateSpan(a.ms, z.ms + H, tz));
      host.innerHTML = (!own ? `<p class="evc-window">${win}</p>`
        : `<div class="evc-tools"><div></div><div class="evc-nav"><button class="bx-btn" data-move="-1" aria-label="Earlier forecast hours" ${start === 0 ? "disabled" : ""}>← Earlier</button><button class="bx-btn" data-move="1" aria-label="Later forecast hours" ${start === endMax ? "disabled" : ""}>Later →</button></div></div>` +
        `<p class="evc-window">${win}</p>`) +
        `<p class="evc-selected">Selected <b>${esc(dayLabel(V.axis[iSel]?.date))} · ${esc(V.axis[iSel]?.hourText)} ${esc(V.axis[iSel]?.zone)}</b><span> · ${esc(text("phase", iSel))}</span></p>` +
        `<div class="evc-stack">${specs.map((s) => card(s, ids, w, iSel, phone)).join("")}</div>`;
      host.querySelectorAll("[data-move]").forEach((b) => (b.onclick = () => { start = Math.max(0, Math.min(endMax, start + Number(b.dataset.move) * count)); sel = V.span[start]; draw(); onSelect(sel); }));
      edge = { atStart: start === 0, atEnd: start >= endMax }; if (onWindow) onWindow(edge);
      host.querySelectorAll("[data-hour]").forEach((g) => { const choose = () => { sel = +g.dataset.hour; draw(); onSelect(sel); }; g.onclick = choose; g.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(); } }; });
    }
    /* runs of consecutive chart columns with the same key: [{key, a, b}] (column indexes, inclusive) */
    const runs = (keys) => keys.reduce((o, k, j) => { const r = o[o.length - 1]; if (k != null && r && r.key === k && r.b === j - 1) r.b = j; else if (k != null) o.push({ key: k, a: j, b: j }); return o; }, []);
    function card(s, ids, w, iSel, phone) {
      const flags = s.hazard ? ids.map((i) => { const c = rows[s.hazard]?.cells[i]; return c && c.state === "concern" ? `${c.tier}|${c.text}` : null; }) : [];
      const hasFlags = flags.some(Boolean), bands = s.key === "pop" && tsum.mode === "bands";
      const left = phone ? 40 : 46, right = 12, top = hasFlags ? 34 : 14, base = top + (phone ? 104 : 120), height0 = base + 40, bw = (w - left - right) / ids.length, x = (j) => left + (j + 0.5) * bw;
      let vals = ids.flatMap((i) => [value(s, i), s.second && V.hrs[i]?.state === "ok" ? V.hrs[i][s.second] : null]).filter(fin);
      let lo = s.key === "temp" ? Math.floor((Math.min(...vals) - 3) / 5) * 5 : 0, hi = s.max || (s.key === "temp" ? Math.ceil((Math.max(...vals) + 3) / 5) * 5 : Math.ceil(Math.max(10, ...vals, s.limit || 0) / 10) * 10);
      if (!vals.length) { lo = 0; hi = s.max || 10; } if (hi <= lo) hi = lo + 10;
      const y = (v) => base - ((v - lo) / (hi - lo)) * (base - top);
      let under = "", marks = "", over = "";
      /* precipitation type bands (behind everything), labelled in the band */
      if (bands) runs(ids.map((i) => types[i].kind === "dry" ? null : types[i].kind === "missing" ? null : types[i].kind + "|" + types[i].word)).forEach((r) => {
        const [kind, word] = r.key.split("|"), x0 = left + r.a * bw, wd = (r.b - r.a + 1) * bw, T = TYPE[kind];
        if (T) under += `<rect x="${x0}" y="${top}" width="${wd}" height="${base - top}" class="evc-band evc-band-${T.cls}" data-type="${kind}"/>`;
        const label = T ? `${T.sym} ${word}` : `? ${word}`, fit = wd >= label.length * 7.2 + 8;
        under += `<text x="${x0 + 5}" y="${base - 7}" class="evc-bandlabel${T ? "" : " evc-bandlabel-unc"}" data-type-label="${kind}">${esc(fit ? label : T ? T.sym : "?")}</text>`;
      });
      /* hours between a planner's slots: shown with their values, shaded and labelled as outside the schedule (they are
         left out of the event totals and concerns, never out of the chart) */
      /* (only on the charts of hour-ending values: precipitation chance and amount, and wind with its gusts) */
      runs(ids.map((i) => ((s.key === "pop" || s.key === "wind") && rows.phase && rows.phase.cells[i] && rows.phase.cells[i].text === "Between slots" ? "g" : null))).forEach((r) => { const x0 = left + r.a * bw, wd = (r.b - r.a + 1) * bw;
        /* the label goes to the band's foot when the venue limit's words would cross it at the top */
        const lt = s.limit && s.limit <= hi ? { y: y(s.limit) - 6, x0: w - right - `${s.limit} mph venue limit`.length * 6.4, x1: w - right } : null, lx = x0 + wd / 2, lw = (wd >= 90 ? 13 : 3) * 6.4;
        const ty = lt && Math.abs(top + 14 - lt.y) < 16 && lx + lw / 2 > lt.x0 && lx - lw / 2 < lt.x1 ? base - 7 : top + 14;
        under += `<rect x="${x0}" y="${top}" width="${wd}" height="${base - top}" class="evc-between" data-between="${r.b - r.a + 1}"><title>Between slots: not part of the schedule</title></rect>${wd >= 36 ? `<text x="${x0 + wd / 2}" y="${ty}" text-anchor="middle" class="evc-betweentext">${wd >= 90 ? "Between slots" : "Gap"}</text>` : ""}`; });
      /* missing hours: a light gap, "No data" when there is room */
      ids.forEach((i, j) => { if (value(s, i) === null && V.hrs[i]?.state !== "beyond") marks += `<rect x="${left + j * bw + 2}" y="${top}" width="${bw - 4}" height="${base - top}" class="evc-gap"><title>No data</title></rect>${bw >= 58 ? `<text x="${x(j)}" y="${(top + base) / 2 + 5}" text-anchor="middle" class="evc-gaptext">No data</text>` : ""}`; }); /* a narrow bar keeps its hatching and a "No data" title; the label is written out where it fits */
      /* hours the hourly guidance doesn't reach yet: left blank, with one label over them */
      runs(ids.map((i) => (V.hrs[i]?.state === "beyond" ? "b" : null))).forEach((r) => { const x0 = left + r.a * bw, wd = (r.b - r.a + 1) * bw;
        marks += `<text x="${x0 + wd / 2}" y="${(top + base) / 2 + 5}" text-anchor="middle" class="evc-beyond" data-beyond="${r.b - r.a + 1}">${wd >= 150 ? "Not in hourly range yet" : wd >= 60 ? "Not yet" : ""}</text>`; });
      /* flagged hours: a labelled bracket over those hours; red only for the highest level */
      runs(flags).forEach((r) => { const [tier, word] = r.key.split("|"), x0 = left + r.a * bw + 3, x1 = left + (r.b + 1) * bw - 3, label = `${s.hazardWord}: ${word}`;
        over += `<g class="evc-flag evc-flag-${tier === "action" ? "high" : "watch"}" data-flag="${esc(tier)}"><path d="M${x0},${top - 6} V${top - 12} H${x1} V${top - 6}"/><text x="${x0}" y="${top - 16}">${esc(x1 - x0 >= label.length * 6.8 ? label : word)}</text></g>`; });
      /* sunrise and sunset: no line through the plot (owner direction, #76). The time is in the line over the charts
         (#hourlyDaylight); here, only when it fits cleanly, a small ☀↓ 5:17 in its own row under the hour labels, on the
         labels' time scale: each hour label marks that time (the hour a slot column ends, the hour a fixed part's column
         starts), so a 5:17 PM sunset sits just after the 5 PM label. The time goes after the icon, or before it when the
         icon is near the right edge; the mark is left out when its spot is not on this page of hours. The full label
         stays on the mark for hover and screen readers. */
      const zoneRow = V.axis.some((a) => a.repeated || a.zoneChange), sunY = base + (zoneRow ? 52 : 38), CH = 6.6, GL = 16;
      sun.forEach((m) => { if (!fin(m.ms)) return;
        const sx = x(0) + ((m.ms - V.span[ids[0]]) / H) * bw, icon = m.kind === "rise" ? "☀↑" : "☀↓", tm = m.time || "", label = `${icon} ${m.label}`;
        if (sx < left || sx + GL > w - 2) return;
        const after = sx + GL + 4 + tm.length * CH <= w - 2;
        over += `<g class="evc-sun evc-sun-${m.kind === "rise" ? "rise" : "set"}" data-sun="${m.kind}" data-sun-at="${m.ms}" data-sun-x="${sx.toFixed(1)}" data-label="${esc(label)}" role="img" aria-label="${esc(label)}"><title>${esc(label)}</title>${after
          ? `<text x="${sx}" y="${sunY}" text-anchor="start" aria-hidden="true">${esc(`${icon} ${tm}`.trim())}</text>`
          : `<text x="${sx}" y="${sunY}" text-anchor="start" aria-hidden="true">${icon}</text><text x="${sx - 3}" y="${sunY}" text-anchor="end" aria-hidden="true">${esc(tm)}</text>`}</g>`; });
      /* the row is kept on every page of hours when the event has a sunrise or sunset in them, so paging never moves the page */
      const height = height0 + (sun.length ? (zoneRow ? 28 : 14) : 0);
      /* the series */
      if (s.type === "tier") ids.forEach((i, j) => {
        const v = value(s, i), prob = thunderPct(i);
        if (v !== null) marks += `<rect x="${x(j) - bw * 0.36}" y="${y(v)}" width="${bw * 0.72}" height="${base - y(v)}" rx="3" class="evc-tier evc-tier-${v}"/>`;
        const label = prob || (v === null ? "" : bw >= 64 ? text(s.key, i) : text(s.key, i)[0]);
        if (label) marks += `<text x="${x(j)}" y="${base - 7}" text-anchor="middle" class="${v === null ? "evc-gaptext" : "evc-tiertext"}"${prob ? ' data-thunder-pct' : ''}>${esc(label)}</text>`;
      });
      const line = (key, secondary) => { let path = "", open = false;
        ids.forEach((i, j) => { const v = key === s.key ? value(s, i) : V.hrs[i]?.state === "ok" && fin(V.hrs[i][key]) ? V.hrs[i][key] : null; if (v === null) { open = false; return; } path += (open ? " L" : " M") + x(j) + "," + y(v); open = true; });
        return `<path d="${path}" class="evc-line${secondary ? " evc-second" : ""}"/>`; };
      if (s.type !== "tier") marks += line(s.key, false) + (s.second ? line(s.second, true) : "");
      if (s.type === "dots") ids.forEach((i, j) => { const v = value(s, i); if (v !== null) marks += `<circle cx="${x(j)}" cy="${y(v)}" r="${V.span[i] === sel ? 6.5 : 4.5}" class="evc-dot${V.span[i] === sel ? " evc-dot-sel" : ""}"/>`; });
      if (s.limit && s.limit <= hi) marks += `<line x1="${left}" x2="${w - right}" y1="${y(s.limit)}" y2="${y(s.limit)}" class="evc-limit"/><text x="${w - right}" y="${y(s.limit) - 6}" text-anchor="end" class="evc-axis evc-limittext">${s.limit} mph venue limit</text>`;
      const ticks = s.type === "tier" ? [1, 2, 3] : s.key === "pop" ? [0, 50, 100] : [lo, (lo + hi) / 2, hi];
      const axes = (s.key === "pop" ? [25, 75].map((v) => `<line x1="${left}" x2="${w - right}" y1="${y(v)}" y2="${y(v)}" class="evc-rule evc-rule-minor"/>`).join("") : "") +
        ticks.map((v) => `<line x1="${left}" x2="${w - right}" y1="${y(v)}" y2="${y(v)}" class="evc-rule"/><text x="${left - 7}" y="${y(v) + 5}" text-anchor="end" class="evc-axis">${s.type === "tier" ? ["", "Low", "Mod", "High"][v] : Math.round(v) + (s.unit === "%" ? "%" : "")}</text>`).join("");
      const every = phone ? 1 : bw >= 52 ? 1 : 2;
      const buttons = ids.map((i, j) => { const a = V.axis[i], on = V.span[i] === sel, show = j % every === 0 || on;
        const odds = s.type === "tier" ? `; ${thunderPct(i) ? `${thunderPct(i)} ${thunderDetail(i)}` : thunderDetail(i)}` : "";
        return `<g role="button" tabindex="0" aria-label="${esc(`${a.date} ${a.hourText} ${a.zone}, ${s.name}: ${text(s.key, i)}${odds}`)}" aria-pressed="${on}" data-hour="${a.ms}"><rect x="${left + j * bw}" y="${top - 4}" width="${bw}" height="${base - top + 36}" fill="transparent"/>${on ? `<rect x="${left + j * bw + 1}" y="${top}" width="${bw - 2}" height="${base - top}" class="evc-selcol"/>` : ""}${show ? `<text x="${x(j)}" y="${base + 22}" text-anchor="middle" class="evc-hour${on ? " evc-hour-sel" : ""}">${esc(a.hourText)}${a.repeated || a.zoneChange ? `<tspan x="${x(j)}" dy="14" class="evc-zone">${esc(a.zone)}</tspan>` : ""}</text>` : ""}</g>`; }).join("");
      /* the header: the selected hour's value, large; amount separate from chance */
      const amount = s.key === "pop" ? `<span>${V.custom && V.span[iSel] != null ? `Rain ${esc(hourText(V.span[iSel]))}` : "This hour"} <b data-amount>${esc(text("qpf", iSel))}${text("qpf", iSel) === "No data" ? "" : " in."}</b>${tsum.mode !== "none" && types[iSel] && !["dry"].includes(types[iSel].kind) ? ` · <b data-sel-type>${esc(types[iSel].word || "")}</b>` : ""}</span>` : "";
      const head = s.type === "tier" ? `<b data-value="${s.key}">${esc(thunderPct(iSel) || text(s.key, iSel))}</b><span>${esc(thunderDetail(iSel))}${thunderPct(iSel) ? ` · Model tier: ${esc(text(s.key, iSel))}` : ""}</span><span>Forecast potential, not detected lightning or a warning</span>`
        : `<b data-value="${s.key}">${esc(text(s.key, iSel))}${s.unit === "°F" ? "F" : s.unit && s.unit !== "%" ? " " + esc(s.unit) : ""}</b>${s.second ? `<span>${esc(s.secondLabel)} <b>${esc(text(s.second, iSel))}${s.unit === "mph" ? " mph" : s.unit === "°F" ? "F" : ""}</b></span>` : amount}`;
      return `<section class="evc-card evc-${s.color}" data-variable="${s.key}"><header><h3>${esc(s.name)}</h3><div class="evc-val">${head}</div></header>${legend(s)}<svg viewBox="0 0 ${w} ${height}" role="group" aria-label="${esc(s.name)} by hour">${under}${axes}${marks}${over}${buttons}</svg></section>`;
    }
    /* each chart's own key */
    function legend(s) {
      const sw = (cls, t) => `<span class="evc-key"><i class="${cls}"></i>${esc(t)}</span>`;
      if (s.key === "pop") return `<p class="evc-legend">${sw("k-line k-dots", "Chance of precipitation each hour (0–100%)")}${tsum.mode === "bands" ? sw("k-band k-rain", "☂ Rain") + sw("k-band k-mix", "✱ Mix") + sw("k-band k-snow", "❄ Snow") + sw("k-band k-unc", "? Type uncertain (unshaded)") : `<span class="evc-key evc-type" data-type-summary="${tsum.mode}">${esc(tsum.text)}</span>`}${sw("k-gap", "No data: guidance missing, not 0%")}${hasBetween ? sw("k-between", "Gap: between your time slots, not in the event totals") : ""}${V.custom ? `<span class="evc-key" data-interval-note>Chance, amount and gusts: the hour ending at each time</span>` : ""}</p>`;
      if (s.key === "temp") return `<p class="evc-legend">${sw("k-line", "Temperature")}${sw("k-line k-dash", "Feels like")}</p>`;
      if (s.key === "wind") return `<p class="evc-legend">${sw("k-line", "Sustained wind")}${sw("k-line k-dash", "Gusts")}${sw("k-limit", "Venue gust limit")}</p>`;
      return `<p class="evc-legend"><span class="evc-key">Model tier</span>${sw("k-tier k-t1", "Low")}${sw("k-tier k-t2", "Moderate")}${sw("k-tier k-t3", "High")}</p>`;
    }
    draw();
    let frame = null;
    const observer = new ResizeObserver(() => { const next = host.clientWidth; if (next > 0 && Math.abs(width - next) > 1) { if (frame !== null) cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { frame = null; if (host.clientWidth > 0) draw(true); }); } });
    observer.observe(host);
    return {
      setSelected(ms) { if (sel === ms) return; sel = ms; const i = V.span.indexOf(ms), count = host.clientWidth < 600 ? 6 : 12; draw(i < start || i >= start + count); },
      /* page by one screen of hours; false at the first or last hours (the caller then moves to the neighbouring day) */
      move(dir) { if (dir < 0 ? edge.atStart : edge.atEnd) return false; const count = host.clientWidth < 600 ? 6 : 12; start = Math.max(0, Math.min(Math.max(0, V.axis.length - count), start + dir * count)); sel = V.span[start]; draw(); onSelect(sel); return true; },
      edge: () => edge,
      destroy() { observer.disconnect(); if (frame !== null) cancelAnimationFrame(frame); },
    };
  }

  /* ---------- the event dashboard: the most impactful totals and when the flagged conditions are possible ----------
     Presentation only, from the same briefing view as the charts: V.totals (blend event totals, the spread across
     sources, the heaviest hour, type sequence), the hourly rows' concern cells (the briefing engine's tiers, the same
     ones the charts label and the attention outline uses) and the hourly gusts the wind chart draws. No new thresholds:
     a tile or a window row is coloured only where the briefing already flags that hazard, always with its level word. */
  const RANK = { monitor: 1, prepare: 2, action: 3 };
  const LEVEL_FULL = { Watch: "Watch", Plan: "Plan for it", Likely: "Likely disruptive" };
  const HAZ = { "hz-rain": { key: "rain", label: "Rain", order: 0 }, "hz-wind": { key: "wind", label: "Gusts", order: 1 }, lightning: { key: "lightning", label: "Lightning potential", order: 2 }, "hz-snow": { key: "snow", label: "Snow", order: 3 } };
  /* the same test the winter read uses: modeled snow, or measurable precipitation at 35°F or colder */
  const wintry = (V) => !!((V.totals && fin(V.totals.sn) && V.totals.sn >= 0.05) || V.hrs.some((h) => h && h.state === "ok" && fin(h.temp) && h.temp <= 35 && fin(h.qpf) && h.qpf >= 0.005));
  /* what the totals cover, in the planner's own words: the fixed parts as before ("Setup through teardown"); slots by
     name ("Reception", "Vendor setup through Reception"), and "your slots only" when there are gaps between them */
  const FIXED = ["Setup", "Gates", "Event", "Teardown"];
  function windowWords(V) {
    const seen = []; (V.cover || []).forEach((ps) => ps.forEach((p) => { if (!seen.includes(p.label)) seen.push(p.label); }));
    if (!seen.length || seen.every((l) => FIXED.includes(l))) return "Setup through teardown";
    if (V.totals && V.totals.spans) return "Your slots only, not the gaps between them";
    return seen.length === 1 ? `Over the ${seen[0]}` : `${seen[0]} through ${seen[seen.length - 1]}`;
  }
  function dashModel(V, { tz, gustLimit = 25 } = {}) {
    const n = V.span.length, T = V.totals || {}, ok = V.hrs.filter((h) => h && h.state === "ok");
    const clock = (ms) => new Intl.DateTimeFormat("en-US", { timeZone: tz || undefined, hour: "numeric", minute: "2-digit" }).format(new Date(ms)).replace(":00", "");
    const dayOf = (ms) => new Intl.DateTimeFormat("en-US", { timeZone: tz || undefined, weekday: "short" }).format(new Date(ms));
    const multiDay = new Set(V.axis.map((a) => a.date)).size > 1;
    /* the event's own edges inside its first and last hours (setup at 1:30 starts the window at 1:30) */
    const cov = (i) => (V.cover && V.cover[i]) || [];
    /* planner-defined slots: a column's rain, chance and gusts are for the hour ending at its time (V.hourStart) */
    const hs = (i, k) => (V.hourStart && k !== "lightning" ? V.hourStart[i] : V.span[i]); // lightning is read at its time
    const fromOf = (i, k) => (V.custom && k === "lightning" ? V.span[i] : hs(i, k) + (cov(i).length ? Math.min(...cov(i).map((p) => p.from)) : 0) * 60e3);
    const toOf = (i, k) => (V.custom && k === "lightning" ? V.span[i] + H : hs(i, k) + (cov(i).length ? Math.max(...cov(i).map((p) => p.to)) : 60) * 60e3);
    const s = fromOf(0), e = toOf(n - 1);
    const when = (a, b) => { const da = dayOf(a), db = dayOf(b - 1); return multiDay ? `${da} ${clock(a)}–${db !== da ? db + " " : ""}${clock(b)}` : `${clock(a)}–${clock(b)}`; };
    const around = (ms) => { const a = V.axis[V.span.indexOf(ms)]; return a ? `${multiDay ? dayOf(ms) + " " : ""}${a.hourText}` : clock(ms); };
    /* flagged hazards: hours whose cell is a concern (Watch or higher), in runs of consecutive hours */
    const flags = V.rows.filter((r) => HAZ[r.key] || /^hz-/.test(r.key)).map((r) => {
      const idx = r.cells.map((c, i) => (c && c.state === "concern" ? i : -1)).filter((i) => i >= 0);
      if (!idx.length) return null;
      const top = idx.reduce((a, i) => ((RANK[r.cells[i].tier] || 0) > (RANK[r.cells[a].tier] || 0) ? i : a), idx[0]), c = r.cells[top];
      const runs = idx.reduce((o, i) => { const l = o[o.length - 1]; if (l && l.b === i - 1) l.b = i; else o.push({ a: i, b: i }); return o; }, []).map((x) => ({ ...x, from: fromOf(x.a, r.key), to: toOf(x.b, r.key), text: when(fromOf(x.a, r.key), toOf(x.b, r.key)),
        /* parts of the run by level, so a run that steps up from Watch to Plan for it shows both colours */
        parts: Array.from({ length: x.b - x.a + 1 }, (_, k) => x.a + k).reduce((o, i) => { const t = r.cells[i].tier || "monitor", l = o[o.length - 1]; if (l && l.tier === t) { l.b = i; l.to = toOf(i, r.key); } else o.push({ tier: t, word: r.key === "lightning" ? r.cells[i].text : LEVEL_FULL[r.cells[i].text] || r.cells[i].text, a: i, b: i, from: fromOf(i, r.key), to: toOf(i, r.key) }); return o; }, []) }));
      const meta = HAZ[r.key] || { key: r.key.replace(/^hz-/, ""), label: String(r.label || r.key).replace(/^[^A-Za-z]+/, ""), order: 9 };
      return { ...meta, row: r.key, tier: c.tier || "monitor", word: r.key === "lightning" ? c.text : LEVEL_FULL[c.text] || c.text, why: c.why || "", peakMs: V.span[top], runs, hours: runs.map((x) => x.text).join(", ") };
    }).filter(Boolean).sort((a, b) => a.order - b.order);
    const by = Object.fromEntries(flags.map((f) => [f.key, f]));
    const f2 = (v) => Math.max(0, v).toFixed(2), f1 = (v) => Math.max(0, v).toFixed(1), lb = T.gap ? "at least" : "";
    const range = (r, f) => (r && fin(r[0]) && fin(r[1]) && r[1] - r[0] >= 0.01 ? `Range across models ${f(r[0])}–${f(r[1])} in` : "");
    /* coverage of the setup → teardown window by a tile's own data (no new calculation): the totals use the blend hours
       that have guidance (V.totals.gap counts the rest); gusts use the hours with a gust value. Full coverage: no note.
       Missing hours only at the end: "through" the last covered hour's end; only at the start: "from"; else N of M. The
       HRRR map's reach is never used here: the blend can cover the whole event when the HRRR run ends early. */
    const zoneOf = (i) => (V.axis[i] && V.axis[i].zone ? " " + V.axis[i].zone : "");
    const coverage = (has) => {
      const k = has.filter(Boolean).length; if (k === n) return null; if (!k) return { state: "none", text: "No data" };
      const a = has.indexOf(true), b = has.lastIndexOf(true), solid = b - a + 1 === k;
      const text = solid && a === 0 ? `Partial coverage: through ${clock(toOf(b))}${zoneOf(b)}` : solid && b === n - 1 ? `Partial coverage: from ${clock(fromOf(a))}${zoneOf(a)}` : `Partial coverage · ${k} of ${n} hours`;
      return { state: "part", text };
    };
    const okHour = V.hrs.map((h) => !!(h && h.state === "ok"));
    /* with gaps between slots the totals count only the hours inside the slots (T.hours of them), so coverage is told against those */
    const totCov = T.gap ? (T.spans ? { state: "part", text: `Partial coverage · ${T.hours - T.gap} of ${T.hours} slot hours` } : coverage(okHour) || { state: "part", text: `Partial coverage · ${n - T.gap} of ${n} hours` }) : null;
    const tiles = [];
    const rain = by.rain || null;
    tiles.push(fin(T.qpf) ? { key: "rain", label: "Rain total", value: f2(T.qpf), pre: lb, unit: "in", unitWord: "inches", sub: [range(T.qpfR, f2) || (T.gap ? "" : windowWords(V))], cover: totCov, flag: rain }
      : { key: "rain", label: "Rain total", value: null, sub: ["No data (not zero)"], flag: null });
    if (T.peakQ) tiles.push({ key: "rate", label: "Heaviest rain rate", value: f2(T.peakQ.v), unit: "in/hr", unitWord: "inches per hour", sub: [V.custom ? `${clock(T.peakQ.ms - H)}–${clock(T.peakQ.ms)}` : `Around ${around(T.peakQ.ms)}`], cover: totCov, flag: null, at: T.peakQ.ms }); // a number only: the rain rating is named once, on the Rain total tile
    /* gusts: the highest hourly gust the wind chart shows; a full tile only when the briefing flags wind */
    const g = ok.filter((h) => fin(h.gust)).reduce((a, h) => (!a || h.gust > a.v ? { v: h.gust, ms: h.ms } : a), null), wind = by.wind || null;
    /* "not a concern" only when every event hour has a gust value; otherwise the line says partial coverage */
    const gustCov = coverage(V.span.map((ms, i) => !!(V.hrs[i] && V.hrs[i].state === "ok" && fin(V.hrs[i].gust))));
    let gustLine = null;
    if (wind && g) tiles.push({ key: "gust", label: "Peak gusts", value: String(Math.round(g.v)), unit: "mph", unitWord: "miles per hour", sub: [`${V.custom ? `${clock(g.ms - H)}–${clock(g.ms)}` : `Around ${around(g.ms)}`} · your limit ${gustLimit} mph`], cover: gustCov, flag: wind, at: g.ms });
    else gustLine = !g ? { text: "Gusts: no data for these hours (not zero)", state: "missing", cover: "none" }
      : gustCov ? { text: `Gusts up to ${Math.round(g.v)} mph in the hours with data · ${g.v >= gustLimit ? `reach your ${gustLimit} mph limit around ${around(g.ms)}, rated low for this plan · ` : ""}partial coverage`, state: g.v >= gustLimit ? "low" : "partial", cover: "part", v: Math.round(g.v) }
      : { text: `Gusts up to ${Math.round(g.v)} mph · ${g.v >= gustLimit ? `reach your ${gustLimit} mph limit around ${around(g.ms)}, rated low for this plan` : `below your ${gustLimit} mph limit, not a concern`}`, state: g.v >= gustLimit ? "low" : "clear", cover: "all", v: Math.round(g.v) };
    if (wintry(V)) {
      const snow = by.snow || null, sub = [range(T.snR, f1), "7:1, before melting"].filter(Boolean).join(" · ");
      tiles.push(fin(T.sn) ? { key: "snow", label: "Snow total", value: f1(T.sn), pre: lb, unit: "in", unitWord: "inches", sub: [sub, ...(T.peakSn && f1(T.peakSn.v) !== "0.0" ? [`Heaviest ${f1(T.peakSn.v)} in/hr around ${around(T.peakSn.ms)}`] : [])], cover: totCov, flag: snow }
        : { key: "snow", label: "Snow total", value: null, sub: ["No data (not zero)"], flag: null });
    }
    if (by.lightning) tiles.push({ key: "lightning", label: "Lightning potential", value: by.lightning.word, unit: "", sub: [`Peaks around ${around(by.lightning.peakMs)} · forecast potential, not detected lightning`], flag: by.lightning, at: by.lightning.peakMs });
    /* event parts on the window axis, from the hours each part covers */
    const parts = []; (V.cover || []).forEach((ps, i) => ps.forEach((p) => { let x = parts.find((q) => q.key === p.key); if (!x) parts.push(x = { key: p.key, label: p.label, from: hs(i) + p.from * 60e3, to: 0 }); x.to = hs(i) + p.to * 60e3; }));
    const missing = V.hrs.filter((h) => !h || h.state !== "ok").length;
    return { s, e, flags, tiles, gustLine, types: (T.types || []).slice(), parts, missing, gap: T.gap || 0, when, around, clock, dayOf, multiDay };
  }
  const TYPE_WORD = { rain: "Rain", mix: "Mix", snow: "Snow" };
  function dashboardHtml(V, M, { tz, sel = null, gapText = "", schedule = null } = {}) {
    const pos = (ms) => (100 * (Math.max(M.s, Math.min(M.e, ms)) - M.s)) / (M.e - M.s);
    const box = (a, b) => `--l:${pos(a).toFixed(3)}%;--w:${Math.max(0, pos(b) - pos(a)).toFixed(3)}%`;
    const tier = (f) => (f ? ` data-tier="${esc(f.tier)}" style="--tier:var(--${esc(f.tier)})"` : "");
    const tile = (t) => `<li class="evd-tile" data-tile="${t.key}" data-coverage="${t.value == null ? "none" : t.cover ? esc(t.cover.state) : "all"}"${tier(t.flag)}><span class="evd-lab">${esc(t.label)}</span>` +
      `<span class="evd-val">${t.value == null ? `<b data-value>No data</b>` : `${t.pre ? `<small>${esc(t.pre)}</small> ` : ""}<b data-value>${esc(t.value)}</b>${t.unit ? ` <span class="evd-unit"><span aria-hidden="true">${esc(t.unit)}</span><span class="sr-only">${esc(t.unitWord)}</span></span>` : ""}`}</span>` +
      t.sub.filter(Boolean).map((x) => `<span class="evd-sub">${esc(x)}</span>`).join("") +
      (t.value != null && t.cover ? `<span class="evd-cov" data-coverage="${esc(t.cover.state)}">${esc(t.cover.text)}</span>` : "") +
      /* the rating names its subject ("Rain rating: likely disruptive") on its own line, so a number and a tier word don't
         read as one claim ("0.92 in · Likely disruptive"); colour is never the only signal */
      (t.flag && t.key !== "lightning" ? `<span class="evd-badge" data-level>${esc(`${t.flag.label} rating: ${t.flag.word.toLowerCase()}`)}</span>` : "") /* lightning's value is its level word */ + `</li>`;
    const types = M.types.length ? `<p class="evd-types" data-types><span class="evd-note-lab">Precipitation type</span> ${M.types.map((k) => `<span class="evd-chip evd-chip-${esc(k)}">${TYPE[k] ? TYPE[k].sym + " " : ""}${esc(TYPE_WORD[k] || k)}</span>`).join('<span class="evd-arrow" aria-label="then">→</span>')}</p>` : "";
    const gust = M.gustLine ? `<p class="evd-gust" data-gust-line="${esc(M.gustLine.state)}" data-coverage="${esc(M.gustLine.cover)}">${esc(M.gustLine.text)}</p>` : "";
    /* the window: event parts, one row per flagged hazard, then time ticks */
    const cur = sel != null && V.span.includes(sel) ? `<span class="evd-cur" style="left:${pos(sel + 1800e3).toFixed(3)}%"></span>` : `<span class="evd-cur" hidden></span>`;
    const partsLane = `<div class="evd-parts" aria-hidden="true">${M.parts.map((p) => { const w = pos(p.to) - pos(p.from); return `<span class="evd-part${p.key === "event" ? " evd-main" : ""}" style="${box(p.from, p.to)}" title="${esc(p.label)} ${esc(M.when(p.from, p.to))}">${w >= 11 ? `<span>${esc(p.label)}</span>` : ""}</span>`; }).join("")}${cur}</div>`;
    const rows = M.flags.map((f) => `<div class="evd-row" data-hazard="${esc(f.key)}"${tier(f)}><p class="evd-rowlab"><b>${esc(f.label)}: ${esc(f.word.toLowerCase())}</b> <span data-hours>${esc(f.hours)}</span></p>` +
      `<div class="evd-track">${f.runs.flatMap((r) => r.parts).map((p) => `<i class="evd-fill" data-from="${p.from}" data-to="${p.to}" data-tier="${esc(p.tier)}" style="${box(p.from, p.to)};--tier:var(--${esc(p.tier)})"><span>${esc(p.word)}</span></i>`).join("")}` +
      f.runs.map((r) => `<button type="button" class="evd-seg" data-a="${r.a}" data-b="${r.b}" style="${box(r.from, r.to)}" aria-label="${esc(`${f.label}: ${f.word}, ${r.text}. Show this time in the hourly forecast`)}"></button>`).join("") + `${cur}</div></div>`).join("");
    const cand = [...M.parts.map((p) => ({ ms: p.from, pri: 2 })), { ms: M.e, pri: 3 }].sort((a, b) => a.ms - b.ms || b.pri - a.pri), kept = [];
    cand.forEach((c) => { const prev = kept[kept.length - 1]; if (prev && pos(c.ms) - pos(prev.ms) < 13) { if (c.pri > prev.pri && kept.length > 1) kept[kept.length - 1] = c; return; } kept.push(c); });
    const ticks = kept.map((c, k) => { const p = pos(c.ms), cls = k === kept.length - 1 || p >= 90 ? "end" : k === 0 || p <= 8 ? "start" : "mid";
      const day = M.multiDay && (k === 0 || M.dayOf(c.ms - 1) !== M.dayOf(kept[k - 1].ms)) ? M.dayOf(c.ms - (c.ms === M.e ? 1 : 0)) + " " : "";
      return `<span class="${cls}" style="left:${p.toFixed(3)}%">${esc(day + M.clock(c.ms))}</span>`; }).join("");
    /* gapText (Event Manager): the briefing's own wording for event hours without guidance, so the page says it one way */
    const none = gapText ? `<p class="evd-none" data-none data-incomplete>${esc(gapText)}. No weather concerns flagged in the hours that have guidance; the missing hours are not an all-clear.</p>`
      : `<p class="evd-none" data-none>No weather concerns flagged for your event window.${M.missing ? ` ${M.missing} hour${M.missing > 1 ? "s have" : " has"} no forecast data, so that part is not an all-clear.` : ""}</p>`;
    /* planner-defined slots: the header names the planner's schedule ("Your slots", or the one slot's name) with the saved
       slot times, not the forecast hours behind it (whose first hour starts before the first slot) */
    const ds = (a, z) => (root.EventBriefingUI && root.EventBriefingUI.dateSpan ? root.EventBriefingUI.dateSpan(a, z, tz) : M.when(a, z));
    const head = schedule ? `${schedule.label} · ${slotRange(schedule.s, schedule.e, tz)}` : `Setup through teardown · ${ds(M.s, M.e)}`;
    return `<section class="evd" aria-labelledby="evdTitle"><div class="evd-head"><h2 id="evdTitle">At a glance</h2><span class="evd-span"${schedule ? " data-schedule" : ""}>${esc(head)}</span></div>` +
      `<ul class="evd-tiles" aria-label="Event weather totals">${M.tiles.map(tile).join("")}</ul>` +
      (types || gust ? `<div class="evd-notes">${types}${gust}</div>` : "") +
      `<div class="evd-when" data-window><h3>When conditions could affect the event</h3>${M.flags.length ? `<p class="evd-cue" data-cue>Tap a row to jump to that time.</p><div class="evd-lanes">${partsLane}${rows}<div class="evd-axis" aria-hidden="true">${ticks}</div></div>` +
        `<p class="evd-sel" data-sel aria-live="polite"></p>` : none}</div></section>`;
  }
  /* render into host; tapping a flagged window selects that hour on the page's shared timeline, like the charts */
  function dashboard(host, { view: V, tz, gustLimit = 25, selected = null, onSelect = () => {}, onOpenHourly = null, gapText = "", schedule = null }) {
    const M = dashModel(V, { tz, gustLimit });
    let sel = selected;
    host.innerHTML = dashboardHtml(V, M, { tz, sel, gapText, schedule });
    const readout = () => {
      const pos = (ms) => (100 * (Math.max(M.s, Math.min(M.e, ms)) - M.s)) / (M.e - M.s), on = sel != null && V.span.includes(sel);
      host.querySelectorAll(".evd-cur").forEach((c) => { c.hidden = !on; if (on) c.style.left = pos(sel + 1800e3).toFixed(3) + "%"; });
      const p = host.querySelector("[data-sel]"); if (!p) return;
      const hits = on ? M.flags.filter((f) => f.runs.some((r) => V.span.indexOf(sel) >= r.a && V.span.indexOf(sel) <= r.b)).map((f) => `${f.label.toLowerCase()} ${f.word.toLowerCase()}`) : [];
      p.innerHTML = on ? `<span>Selected <b>${esc(M.around(sel))}</b>${hits.length ? ` · ${esc(hits.join(", "))}` : ""}</span>${onOpenHourly ? `<button type="button" class="bx-link evd-open">See this hour ↓</button>` : ""}` : "<span>Tap a coloured bar to choose an hour.</span>";
      const o = p.querySelector(".evd-open"); if (o) o.onclick = () => onOpenHourly(sel);
    };
    host.querySelectorAll(".evd-seg").forEach((b) => (b.onclick = (ev) => {
      const a = +b.dataset.a, z = +b.dataset.b, cur = V.span.indexOf(sel); let i;
      if (!ev.detail) i = cur >= a && cur < z ? cur + 1 : a; // keyboard: the window's first hour, then step through it
      else { const r = b.parentElement.getBoundingClientRect(), t = M.s + ((ev.clientX - r.left) / r.width) * (M.e - M.s); i = Math.floor((t - V.span[0]) / H); }
      sel = V.span[Math.min(z, Math.max(a, i))]; readout(); onSelect(sel);
    }));
    /* time labels that would touch at this width are dropped (the first and the end stay), measured, not guessed */
    /* a level word or part name that doesn't fit its bar is hidden, never cut off (the row label and the title still say it) */
    const thin = () => { host.querySelectorAll(".evd-fill span").forEach((t) => { t.hidden = false; t.hidden = t.scrollWidth > t.parentElement.clientWidth - 8; });
      host.querySelectorAll(".evd-part>span").forEach((t) => { t.hidden = false; t.hidden = t.scrollWidth > t.clientWidth + 0.5 || t.offsetWidth > t.parentElement.clientWidth - 6; });
      const ts = [...host.querySelectorAll(".evd-axis span")]; ts.forEach((t) => (t.hidden = false)); let prev = null;
      ts.forEach((t, k) => { const r = t.getBoundingClientRect(); if (prev && r.left < prev.r.right + 8) { if (k === ts.length - 1 && prev.k > 0) { prev.t.hidden = true; } else { t.hidden = true; return; } } prev = { t, r, k }; }); };
    readout(); thin();
    let width = host.clientWidth; const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => { if (Math.abs(host.clientWidth - width) > 1) { width = host.clientWidth; thin(); } }) : null;
    if (observer) observer.observe(host);
    return { model: M, setSelected(ms) { if (ms === sel) return; sel = ms; readout(); }, destroy() { if (observer) observer.disconnect(); } };
  }
  /* "1–10 PM", "11 AM–2 PM", "Sat 9 PM–Sun 3 AM"; the zone only when it changes inside the schedule (a fall-back night) */
  function slotRange(a, b, tz) {
    const f = (ms, o) => new Intl.DateTimeFormat("en-US", { timeZone: tz || undefined, ...o }).format(new Date(ms));
    const parts = (ms) => { const t = f(ms, { hour: "numeric", minute: "2-digit" }).replace(":00", "").split(" "); return { t: t[0], ap: t[1], day: f(ms, { weekday: "short" }), date: f(ms, { year: "numeric", month: "2-digit", day: "2-digit" }), zone: f(ms, { timeZoneName: "short" }).split(" ").pop() }; };
    const x = parts(a), y = parts(b), zs = x.zone !== y.zone;
    if (x.date !== y.date) return `${x.day} ${x.t} ${x.ap}${zs ? " " + x.zone : ""}–${y.day} ${y.t} ${y.ap}${zs ? " " + y.zone : ""}`;
    return x.ap === y.ap && !zs ? `${x.t}–${y.t} ${y.ap}` : `${x.t} ${x.ap}${zs ? " " + x.zone : ""}–${y.t} ${y.ap}${zs ? " " + y.zone : ""}`;
  }
  /* At a glance header for planner-defined slots, from Core.event.windows(ev): the saved slot times, named by the one
     slot or "Your slots" for several. Stadium events (no slots) keep "Setup through teardown" over the window. */
  function glanceSchedule(windows) {
    const all = (windows || []).find((x) => x.key === "all"), parts = (windows || []).filter((x) => x.key !== "all");
    return all && parts.length ? { label: parts.length === 1 ? parts[0].label : "Your slots", s: all.startMs, e: all.endMs } : null;
  }
  const api = { render, windowFor, precipTypes, typeSummary, dashboard, dashModel, dashboardHtml, glanceSchedule, wintry };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.EventHourlyCharts = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
