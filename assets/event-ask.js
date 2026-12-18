/* Ask Forecast Ops: a small helper in the Event Manager briefing that answers planners' questions from the event that is
   already loaded. Browser: window.EventAsk; Node: require().
   It never fetches weather, never invents a value, threshold or deadline, and never gives an all-clear. Every number comes
   from what the briefing already computed: the brief (BetaStory.eventBrief: phases, spans, concerns), the hourly view
   (HourlyViews.eventView: blend hours and event totals), precipitation timing across sources (BetaStory.precipTimingIn),
   the operational check (BetaStory.opCheck), the venue's gust limit and the official alerts. Amounts follow the hourly
   interval rules (Core.event.KIND: rain, chance and gusts are hour-ending values) and leave gaps between slots out of
   scheduled totals; a question about a gap reads the hourly chart's values for that interval.
   answer(question, X) -> { kind, warning?, lead, why, links: [{ href, label }], ask?: [...] }
   X: { C, S, ctx, b, V, op, alerts, alertsAvailable, thr, ev, tz, now, multiDayAll, days }. */
(function (root) {
  "use strict";
  const H = 3600e3, fin = Number.isFinite;
  const URGENT = /Warning$/i;
  const LINKS = { hourly: { href: "#secHourly", label: "Hourly chart" }, rain: { href: "#keys", label: "Rain summary" }, phases: { href: "#secTimeline", label: "By part of the event" },
    alerts: { href: "#secBrief", label: "Official alerts" }, monitoring: { href: "#opsHandoff", label: "Live lightning monitoring in OPE" }, next: { href: "#keys", label: "Next check" }, schedule: { href: "#secTimeline", label: "Schedule" } };
  const clock = (ms, tz) => new Date(ms).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: new Date(ms).getUTCMinutes() ? "2-digit" : undefined });
  const span = (a, z, tz) => { const x = clock(a, tz), y = clock(z, tz), ax = x.split(" "), ay = y.split(" "); return ax[1] && ax[1] === ay[1] ? `${ax[0]}–${y}` : `${x}–${y}`; };
  const day = (ms, tz) => new Date(ms).toLocaleDateString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric" });
  const inch = (v) => (v < 0.005 ? "less than 0.01 in" : `${v.toFixed(2)} in`);
  /* percentages read as everywhere else in the briefing (BetaStory.formatPrecipPercent, the same rule as the hourly
     charts): nearest 5 points, a small real chance "<5%", a verified zero "0%" */
  const BS = root.BetaStory || (typeof module !== "undefined" && module.exports ? require("./beta-story.js") : null);
  const pct = (v) => BS.formatPrecipPercent(v);
  const norm = (s) => String(s || "").toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9: ]+/g, " ").replace(/\s+/g, " ").trim();
  const words = (s) => norm(s).split(" ").filter((w) => w.length >= 4 && !["event", "time", "slot", "with", "from", "into", "that", "this"].includes(w));

  /* the slots (phases) of the brief a question names: the full label, or a distinctive word of it ("ceremony") */
  function slotsNamed(q, phases) {
    const n = norm(q);
    const full = phases.filter((p) => p.label && n.includes(norm(p.label)));
    if (full.length) return full;
    return phases.filter((p) => words(p.label).some((w) => new RegExp(`\\b${w}`).test(n)));
  }
  /* hours of the hourly view whose own hour (ending at the label) overlaps [s, e) */
  const hoursIn = (X, s, e) => X.V.hrs.filter((h) => X.C.event.covers([{ s, e }], h.ms, "end"));
  /* the blend over a set of hours: the same windowRow the briefing's totals use; missing hours named, never zero */
  function amountOver(X, hrs) {
    const ok = hrs.filter((h) => h.state === "ok" && fin(h.i)), miss = hrs.filter((h) => !(h.state === "ok" && fin(h.i)));
    /* an hour can carry other guidance (temperature, wind) without a rain amount or a rain chance: each rain value has
       its own coverage, and an hour without it is never read as dry or 0% */
    const qOk = ok.filter((h) => fin(h.qpf)), qMiss = ok.filter((h) => !fin(h.qpf)), pOk = ok.filter((h) => fin(h.pop)), pMiss = ok.filter((h) => !fin(h.pop));
    const T = qOk.length ? X.C.blend.windowRow(X.ctx.B, X.ctx.ws, qOk.map((h) => h.i), qOk.map((h) => h.i), X.ctx.opts) : null;
    const pop = pOk.reduce((m, h) => (m == null || h.pop > m.v ? { v: h.pop, ms: h.ms } : m), null);
    const gust = ok.reduce((m, h) => (fin(h.gust) && (m == null || h.gust > m.v) ? { v: h.gust, ms: h.ms } : m), null);
    return { qpf: T && fin(T.qpf) ? T.qpf : null, qpfR: T ? T.qpfR : null, pop, gust, ok, miss, qOk, qMiss, pOk, pMiss };
  }
  /* hours as their own intervals, contiguous runs joined: "3–5 PM" or "1–2 PM and 4–5 PM" */
  function runsText(X, hs) {
    const rs = [];
    hs.slice().sort((a, z) => a.ms - z.ms).forEach((h) => { const r = rs[rs.length - 1]; if (r && h.ms - r.z === H) r.z = h.ms; else rs.push({ a: h.ms - H, z: h.ms }); });
    return rs.map((r) => span(r.a, r.z, X.tz)).join(" and ");
  }
  /* which rain values are unavailable, and for which hours: "Rain amount isn't available for 4–5 PM; rain chance isn't
     available for 3–5 PM." Empty when both are there for every hour that has guidance. */
  function rainUnavailable(X, A) {
    const q = A.qMiss.length ? runsText(X, A.qMiss) : "", p = A.pMiss.length ? runsText(X, A.pMiss) : "";
    if (q && q === p) return `Rain amount and rain chance aren't available for ${q}.`;
    return [q && `Rain amount isn't available for ${q}`, p && `rain chance isn't available for ${p}`].filter(Boolean).join("; ").replace(/^r/, "R") + (q || p ? "." : "");
  }
  const rainGap = (A) => A.qMiss.length > 0 || A.pMiss.length > 0;
  /* "the 4–6 PM hours have no guidance yet": missing hours by their own interval (hour ending at the label) */
  function missingText(X, miss) {
    if (!miss.length) return "";
    const a = miss[0].ms - H, z = miss[miss.length - 1].ms;
    return `The ${span(a, z, X.tz)} hour${miss.length > 1 ? "s have" : " has"} no forecast data yet`;
  }
  const rainConcern = (b) => (b.concerns || []).find((c) => c.key === "rain");
  const slotTime = (p, tz) => clock(p.startMs, tz);
  const mainOf = (b) => b.phases.find((p) => p.key === "event") || b.phases[0] || b.all;
  /* the fixed parts read as the briefing writes them ("the event", "gates", "setup"); a planner's slot by its own name */
  const LEGACY = { Event: "the event", Setup: "setup", Gates: "gates", Teardown: "teardown" };
  const named = (p) => LEGACY[p.label] || p.label;
  const partName = (l) => LEGACY[l] || l;
  const dayNote = (X) => (X.ev && X.ev.day && X.ev.day.count > 1 ? `${X.ev.day.label}: ` : "");

  /* ---------- answers ---------- */
  function rainAmount(X, q) {
    const slots = slotsNamed(q, X.b.phases);
    if (slots.length > 1 && X.multiDayAll) return whichDay(X, slots);
    if (slots.length) {
      const p = slots[0], hrs = hoursIn(X, p.startMs, p.endMs), A = amountOver(X, hrs), mt = missingText(X, A.miss);
      if (!A.ok.length) return { kind: "rain-amount", lead: `${dayNote(X)}I can't give a rain amount for ${named(p)} yet. ${mt || "There is no forecast data for those hours yet"}.`, why: "Forecast data fills in as the date gets closer; missing hours are not counted as dry.", links: [LINKS.hourly] };
      const ua = rainUnavailable(X, A);
      if (!A.qOk.length || A.qpf == null) return { kind: "rain-amount", lead: `${dayNote(X)}I can't give a rain amount for ${named(p)} yet. ${ua || "Rain amount isn't available for those hours."}`, why: `${A.pop ? `Highest hourly rain chance where it's available: ${pct(A.pop.v)}. ` : ""}Hours without a rain amount are not counted as dry.`, links: [LINKS.hourly] };
      const rng = A.qpfR && fin(A.qpfR[0]) && fin(A.qpfR[1]) && A.qpfR[1] - A.qpfR[0] >= 0.01 ? ` (forecast range ${Math.max(0, A.qpfR[0]).toFixed(2)}–${Math.max(0, A.qpfR[1]).toFixed(2)} in)` : "", short = A.miss.length || A.qMiss.length;
      return { kind: "rain-amount", lead: A.qpf < 0.005 && !short ? `${dayNote(X)}No measurable rain in the forecast during ${named(p)} (${span(p.startMs, p.endMs, X.tz)}).` : short && A.qpf < 0.005 ? `${dayNote(X)}Less than 0.01 in of rain during ${named(p)} (${span(p.startMs, p.endMs, X.tz)}) in the hours that have a rain amount; the rest isn't known yet.` : `${dayNote(X)}${short ? "At least " : "About "}${inch(A.qpf)} of rain during ${named(p)} (${span(p.startMs, p.endMs, X.tz)})${rng}.`,
        why: `${A.pop ? `Highest hourly rain chance${A.pMiss.length ? " where it's available" : ""} ${pct(A.pop.v)}. ` : ""}${ua ? `${ua} ` : ""}${mt ? `${mt}, so the amount could be higher.` : A.qMiss.length ? "The amount could be higher." : "Totals use the hours your slot covers."}`, links: [LINKS.hourly, LINKS.rain] };
    }
    const T = X.V.totals, evA = amountOver(X, X.b.custom ? X.V.hrs.filter((h) => X.C.event.covers(X.b.spans, h.ms, "end")) : X.V.hrs), evUa = rainUnavailable(X, evA);
    if (evA.ok.length && (!evA.qOk.length || evA.qpf == null)) return { kind: "rain-amount", lead: `${dayNote(X)}I can't give a rain amount for your scheduled hours yet. ${evUa}`, why: `${evA.pop ? `Highest hourly rain chance where it's available: ${pct(evA.pop.v)}. ` : ""}Hours without a rain amount are not counted as dry.`, links: [LINKS.hourly] };
    if (evA.qMiss.length) {
      /* the briefing's total would count an hour without a rain amount as none; give the hours that have one, as a floor */
      return { kind: "rain-amount", lead: evA.qpf < 0.005 ? `${dayNote(X)}Less than 0.01 in of rain during your scheduled hours that have a rain amount; the rest isn't known yet.` : `${dayNote(X)}At least ${inch(evA.qpf)} of rain during your scheduled hours.`, why: `${evUa} The total could be higher.${X.b.all.gaps ? " Gaps between your slots are left out." : ""}`, links: [LINKS.rain, LINKS.hourly] };
    }
    if (!T || !fin(T.qpf)) return { kind: "rain-amount", lead: `${dayNote(X)}I can't give a rain amount yet: the forecast doesn't cover your scheduled hours.`, why: "Forecast data fills in as the date gets closer; missing hours are not counted as dry.", links: [LINKS.hourly] };
    const evHrs = X.b.custom ? X.V.hrs.filter((h) => X.C.event.covers(X.b.spans, h.ms, "end")) : X.V.hrs, mt = missingText(X, evHrs.filter((h) => !(h.state === "ok" && fin(h.i))));
    const rng = T.qpfR && fin(T.qpfR[0]) && fin(T.qpfR[1]) && T.qpfR[1] - T.qpfR[0] >= 0.01 ? ` (forecast range ${Math.max(0, T.qpfR[0]).toFixed(2)}–${Math.max(0, T.qpfR[1]).toFixed(2)} in)` : "";
    return { kind: "rain-amount", lead: T.qpf < 0.005 && !T.gap ? `${dayNote(X)}No measurable rain in the forecast during your scheduled hours.` : `${dayNote(X)}${T.gap ? "At least " : "About "}${inch(T.qpf)} of rain during your scheduled hours${rng}.`,
      why: `${T.peakQ ? `Heaviest around ${clock(T.peakQ.ms - H, X.tz)}–${clock(T.peakQ.ms, X.tz)}. ` : ""}${X.b.all.gaps ? "Gaps between your slots are left out. " : ""}${evUa ? `${evUa} ` : ""}${mt ? `${mt}, so the total could be higher.` : ""}`.trim(), links: [LINKS.rain, LINKS.hourly] };
  }
  function rainTiming(X, q) {
    const slots = slotsNamed(q, X.b.phases), n = norm(q);
    if (slots.length > 1 && X.multiDayAll) return whichDay(X, slots);
    /* a gap between two named slots, or "before gates": the hourly chart's values for that interval */
    if (/\bbetween\b/.test(n) && slots.length >= 2) { const [p1, p2] = slots.slice().sort((a, z) => a.startMs - z.startMs); return intervalRain(X, p1.endMs, p2.startMs, `between ${named(p1)} and ${named(p2)}`); }
    if (/before (the )?gates?/.test(n)) { const g = X.b.phases.find((p) => p.key === "gates" || /^gates?$/i.test(String(p.label).trim())); if (g) { const first = X.b.phases[0]; return g === first ? intervalRain(X, g.startMs - 3 * H, g.startMs, "in the three hours before gates open") : intervalRain(X, first.startMs, g.startMs, "before gates open"); } }
    if (slots.length) return slotRain(X, slots[0]);
    const all = X.b.all, spans = all.spans || [{ s: all.startMs, e: all.endMs }];
    const t = X.S.precipTimingIn(X.ctx, spans, all.startMs, all.endMs), c = rainConcern(X.b);
    if (c && fin(c.from)) {
      const spread = t.spreadH >= 2 && fin(t.first) && fin(t.last) ? ` Sources differ on the start, from about ${clock(t.first, X.tz)} to ${clock(t.last, X.tz)}.` : "";
      return { kind: "rain-timing", lead: `${dayNote(X)}Rain is most likely ${span(c.from, c.to, X.tz)}, during ${c.phases.map(partName).join(" and ")}.`, why: `${c.word} by the briefing's rain rule.${spread}`, links: [LINKS.hourly, LINKS.phases] };
    }
    /* a slot shorter than an hour can't be read by any source: say so, and never count those sources as dry there */
    const unreadSlots = () => { const ps = (t.limitedSpans || []).map((x) => X.b.phases.find((p) => p.startMs === x.s && p.endMs === x.e)).filter(Boolean);
      return ps.length ? ps.map((p) => partName(p.label)).join(" and ") : "a slot shorter than an hour"; };
    const unreadNote = t.unread ? ` ${t.unread} other ${t.unread === 1 ? "source" : "sources"} couldn't evaluate ${unreadSlots()} (shorter than an hour), so ${t.unread === 1 ? "it is" : "they are"} not counted as dry there.` : "";
    if (t.active) return { kind: "rain-timing", lead: `${dayNote(X)}Some sources already have rain falling as your schedule starts.`, why: "It stays below the briefing's planning threshold for now.", links: [LINKS.hourly] };
    if (t.wet && fin(t.first)) return { kind: "rain-timing", lead: `${dayNote(X)}${t.wet} of ${t.usable} sources bring some rain, starting between ${clock(t.first, X.tz)} and ${clock(t.last, X.tz)}.${unreadNote}`, why: "That is below the briefing's planning threshold for rain right now. A shift in the next update would change that.", links: [LINKS.hourly] };
    if (X.b.coverage !== "full") return { kind: "rain-timing", lead: `${dayNote(X)}I can't time the rain yet: the forecast doesn't cover all of your scheduled hours.`, why: "Hours without forecast data are not counted as dry.", links: [LINKS.hourly] };
    { const evA = amountOver(X, X.b.custom ? X.V.hrs.filter((h) => X.C.event.covers(X.b.spans, h.ms, "end")) : X.V.hrs);
      if (rainGap(evA)) return { kind: "rain-timing", lead: `${dayNote(X)}No rain signal in the hours with rain data, but I can't rule rain out yet. ${rainUnavailable(X, evA)}`, why: "Hours without rain data are not counted as dry.", links: [LINKS.hourly] }; }
    if (t.unread) return { kind: "rain-timing", lead: `${dayNote(X)}Guidance is limited for ${unreadSlots()}: it is shorter than an hour, and sources are compared hour by hour, so none could evaluate it.`, why: "No rain signal in the hours the sources could read. A slot no source could evaluate is not counted as dry.", links: [LINKS.hourly] };
    return { kind: "rain-timing", lead: `${dayNote(X)}No rain signal during your scheduled hours in the current forecast.`, why: "This is a forecast, not a guarantee; a new signal in the next update would change it.", links: [LINKS.hourly] };
  }
  function slotRain(X, p) {
    const A = amountOver(X, hoursIn(X, p.startMs, p.endMs)), mt = missingText(X, A.miss), c = rainConcern(X.b), hit = c && (c.phases || []).includes(p.label);
    if (!A.ok.length) return { kind: "rain-slot", lead: `${dayNote(X)}I can't say yet whether it will rain during ${named(p)}. ${mt || "There is no forecast data for those hours yet"}.`, why: "Missing hours are not counted as dry.", links: [LINKS.hourly] };
    const ua = rainUnavailable(X, A), hasQ = A.qOk.length && A.qpf != null;
    if (!hasQ && !A.pop) return { kind: "rain-slot", lead: `${dayNote(X)}I can't say yet whether it will rain during ${named(p)}. ${ua}`, why: "Hours without rain data are not counted as dry.", links: [LINKS.hourly] };
    /* only the values that exist: "up to 70% in the likeliest hour, about 0.12 in"; a missing one is named in why */
    const vals = [A.pop && `up to ${pct(A.pop.v)} in the likeliest hour`, hasQ && `about ${inch(A.qpf)}`].filter(Boolean).join(", ");
    const lead = hit ? `${dayNote(X)}Rain is likely during ${named(p)} (${span(p.startMs, p.endMs, X.tz)}): ${vals}.`
      : hasQ && A.qpf >= 0.01 ? `${dayNote(X)}Some rain is possible during ${named(p)}: ${vals}.`
      : rainGap(A) && A.pop ? `${dayNote(X)}During ${named(p)} (${span(p.startMs, p.endMs, X.tz)}): ${vals}, but part of the rain guidance is missing, so I can't rule rain out.`
      : rainGap(A) ? `${dayNote(X)}No rain shows during ${named(p)} (${span(p.startMs, p.endMs, X.tz)}) in the hours with a rain amount, but I can't rule it out yet.`
      : `${dayNote(X)}Rain isn't expected during ${named(p)} (${span(p.startMs, p.endMs, X.tz)}) in the current forecast: the highest hourly chance is ${pct(A.pop.v)}.`;
    return { kind: "rain-slot", lead, why: `${hit ? `${c.word} by the briefing's rain rule. ` : ""}${ua ? `${ua} ` : ""}${mt ? `${mt}.` : ""}`.trim() || "This is a forecast, not a guarantee.", links: [LINKS.hourly, LINKS.phases] };
  }
  function intervalRain(X, s, e, what) {
    const hrs = X.V.hrs.filter((h) => h.ms > s && h.ms <= e);
    if (!hrs.length) return { kind: "rain-gap", lead: `${dayNote(X)}There's less than an hour ${what}, so the hourly chart has no separate value for it.`, why: "Rain and chance are hourly values.", links: [LINKS.hourly] };
    const A = amountOver(X, hrs), mt = missingText(X, A.miss), ua = rainUnavailable(X, A), hasQ = A.qOk.length && A.qpf != null;
    if (!A.ok.length) return { kind: "rain-gap", lead: `${dayNote(X)}No forecast data yet ${what}.`, why: "Missing hours are not counted as dry.", links: [LINKS.hourly] };
    /* whether these hours are part of the schedule is read the way the event totals read it: every hour for the fixed
       parts, the hours whose own interval overlaps a slot for a planner's slots */
    const spans = X.b.spans || (X.b.all && X.b.all.spans), inSched = (h) => !X.b.custom || X.C.event.covers(spans, h.ms, "end");
    const inH = hrs.filter(inSched), outH = hrs.filter((h) => !inSched(h));
    const slotsOf = (hs) => X.b.phases.filter((p) => hs.some((h) => X.C.event.covers([{ s: p.startMs, e: p.endMs }], h.ms, "end")));
    const touched = slotsOf(inH), names = touched.map(named).join(" and ");
    const where = inH.length && !outH.length && touched.length === 1 ? `${what}, during ${names}` : what;
    const amt = hasQ && A.qpf >= 0.01 ? `About ${inch(A.qpf)} of rain` : hasQ && !A.qMiss.length ? "Little or no rain" : hasQ ? "No measurable rain in the hours with a rain amount" : "No rain amount yet";
    const sched = !inH.length ? "this interval is outside your scheduled slots and is not in the event totals."
      : !outH.length ? `these hours are part of your schedule (${names}) and count in the event totals.`
      : `${runsText(X, inH)} is during ${names} and counts in the event totals; ${runsText(X, outH)} is outside your slots and is not counted.`;
    return { kind: "rain-gap", lead: `${dayNote(X)}${amt} ${where} (${span(hrs[0].ms - H, hrs[hrs.length - 1].ms, X.tz)})${A.pop ? `, up to ${pct(A.pop.v)} in the likeliest hour` : ""}.`,
      why: `From the hourly chart; ${sched}${ua ? ` ${ua}` : ""}${mt ? ` ${mt}.` : ""}`, links: [LINKS.hourly] };
  }
  function wind(X, q) {
    const slots = slotsNamed(q, X.b.phases); if (slots.length > 1 && X.multiDayAll) return whichDay(X, slots);
    const p = slots[0], s = p ? p.startMs : X.b.all.startMs, e = p ? p.endMs : X.b.all.endMs, hrs = p ? hoursIn(X, s, e) : (X.b.custom ? X.V.hrs.filter((h) => X.C.event.covers(X.b.spans, h.ms, "end")) : X.V.hrs);
    const A = amountOver(X, hrs), lim = X.thr && X.thr.gust, where = p ? `during ${named(p)}` : "during your scheduled hours", mt = missingText(X, A.miss);
    if (!A.gust) return { kind: "wind", lead: `${dayNote(X)}I can't give gusts ${where} yet: there is no forecast data for those hours.`, why: "Missing hours are not counted as calm.", links: [LINKS.hourly] };
    const over = A.ok.filter((h) => fin(h.gust) && lim && h.gust >= lim);
    if (over.length) return { kind: "wind", lead: `${dayNote(X)}Gusts reach your ${lim} mph limit ${where}, ${span(over[0].ms - H, over[over.length - 1].ms, X.tz)}, up to ${Math.round(A.gust.v)} mph.`, why: "Check tents, banners and staging against their own limits; the venue limit comes from your event settings.", links: [LINKS.hourly] };
    return { kind: "wind", lead: `${dayNote(X)}Gusts up to about ${Math.round(A.gust.v)} mph ${where}, around ${clock(A.gust.ms, X.tz)}${lim ? `, below your ${lim} mph limit` : ""}.`, why: mt ? `${mt}, so gusts there aren't known.` : "Gusts are the blend's highest hourly values.", links: [LINKS.hourly] };
  }
  function decision(X, q) {
    const slots = slotsNamed(q, X.b.phases); if (slots.length > 1 && X.multiDayAll) return whichDay(X, slots);
    const p = slots[0] || mainOf(X.b), A = amountOver(X, hoursIn(X, p.startMs, p.endMs)), c = rainConcern(X.b), others = (X.b.concerns || []).filter((x) => x.key !== "rain");
    const lc1 = (t) => t.charAt(0).toLowerCase() + t.slice(1);
    const op = X.op && X.op.state === "upcoming" ? ` Check the hourly chart again at your ${clock(X.op.at, X.tz)} check, ${lc1(X.op.what)}.` : X.op && X.op.state === "now" ? " Check the latest radar and alerts now." : "";
    if (!A.ok.length || A.miss.length) return { kind: "decision", lead: `${dayNote(X)}I can't make a call on ${named(p)} yet: ${lc1(missingText(X, A.miss)) || "the forecast doesn't cover it"}.`, why: "Missing hours are not counted as dry. Plan for the indoor backup until the forecast fills in if your setup needs a decision sooner.", links: [LINKS.hourly] };
    if (rainGap(A)) return { kind: "decision", lead: `${dayNote(X)}I can't make a call on ${named(p)} yet: ${lc1(rainUnavailable(X, A))}`, why: "Hours without rain data are not counted as dry. Plan for the indoor backup until the forecast fills in if your setup needs a decision sooner.", links: [LINKS.hourly] };
    const hit = c && (c.phases || []).includes(p.label);
    if (hit) return { kind: "decision", lead: `${dayNote(X)}I'd get the indoor backup ready. The most likely rain window, ${span(c.from, c.to, X.tz)}, overlaps your ${slotTime(p, X.tz)} ${p.label === "Event" ? "start" : partName(p.label)}.${op}`, why: `${c.word} by the briefing's rain rule: up to ${pct(A.pop ? A.pop.v : 0)} in the likeliest hour, about ${inch(A.qpf || 0)}. What would change this: the rain window moving away from ${named(p)} in the next update.`, links: [LINKS.hourly, LINKS.phases] };
    if (c) return { kind: "decision", lead: `${dayNote(X)}The forecast rain, ${span(c.from, c.to, X.tz)}, misses ${named(p)}; it affects ${c.phases.map(partName).join(" and ")}. Keep the plan for ${named(p)} for now.${op}`, why: `What would change this: the rain window shifting toward ${named(p)}. Your venue's own policy and live conditions decide on the day.`, links: [LINKS.hourly, LINKS.phases] };
    if (others.length) return { kind: "decision", lead: `${dayNote(X)}Rain isn't the issue for ${named(p)}; ${others[0].label.toLowerCase()} is (${others[0].word.toLowerCase()}).${op}`, why: "Weigh that against your venue's own policy and equipment limits.", links: [LINKS.phases] };
    return { kind: "decision", lead: `${dayNote(X)}No need to move ${named(p)} on the current forecast: no rain, wind or lightning concern in its hours.${op}`, why: "This is a forecast, not an all-clear. What would change it: a new rain, wind or thunder signal in the next update.", links: [LINKS.hourly] };
  }
  function safety(X) {
    const L = X.lightning;
    return { kind: "safety", lead: `${dayNote(X)}For lightning and other safety calls, follow your venue's weather policy, live lightning detection and NWS warnings on the day.`, why: `${L ? `Forecast lightning potential for your event is ${L.toLowerCase()}; that is forecast potential, not detected lightning. ` : ""}I can't give an all-clear.`, links: [LINKS.alerts, LINKS.hourly] };
  }
  function lightningForecast(X, q) {
    const slots = slotsNamed(q, X.b.phases);
    if (X.multiDayAll && slots.length !== 1) return slots.length > 1 ? whichDay(X, slots)
      : { kind: "which-day", lead: "Which day do you want the lightning forecast for?", why: "Pick a day above, then ask again.", links: [] };
    const game = /\bgame\b/.test(norm(q)), slot = slots[0] || (game ? mainOf(X.b) : null);
    const windows = slot ? [slot] : X.b.phases;
    const where = slot ? (game && slot.label === "Event" ? "the game" : named(slot)) : "your scheduled hours";
    const grid = X.C.nws.onAxis(X.ctx.nws, []);
    const available = (grid?.thunderIv || []).filter((v) => fin(v.v) && v.v >= 0 && v.v <= 100 && v.e > v.s).sort((a, b) => a.s - b.s);
    const matches = available.filter((v) => windows.some((p) => v.s < p.endMs && v.e > p.startMs));
    const incomplete = windows.some(({ startMs, endMs }) => {
      let through = startMs;
      for (const v of matches) if (v.s <= through && v.e > through) through = v.e;
      return through < endMs;
    });
    const forecast = matches.map(({ s, e, v }) => ({ value: pct(v), time: day(s, X.tz) === day(e, X.tz) ? span(s, e, X.tz)
      : `${day(s, X.tz)} at ${clock(s, X.tz)} to ${day(e, X.tz)} at ${clock(e, X.tz)}` }));
    const status = X.ctx.nws?.status;
    const availability = [matches.length && "NWS publishes these values in forecast intervals. Multi-hour values are listed once.",
      matches.length && incomplete && "Some scheduled hours have no NWS thunder probability.",
      matches.length && status?.stale?.grid && "The NWS grid may be stale."].filter(Boolean).join(" ");
    return { kind: "lightning-forecast", lead: matches.length ? `${dayNote(X)}NWS thunder chance for ${where}` : `${dayNote(X)}No NWS thunder probabilities are available for ${where}.`,
      forecast, observed: "Observed lightning: this briefing has no live strike feed, so it can’t verify a count within 25 miles.",
      why: `${availability ? availability + " " : ""}Use live lightning detection and your venue’s weather policy for decisions on site.`,
      links: [LINKS.hourly, LINKS.alerts, ...(X.ev?.loc && !X.ev.loc.approximate ? [LINKS.monitoring] : [])] };
  }
  /* ---------- "What if I move the ceremony from 4 to 5 PM?": read-only, side by side ---------- */
  /* the new start a question asks for: "to 5 PM", "to 5:30", "to noon", "an hour later", "30 minutes earlier".
     A time without AM/PM takes the reading nearest the slot's own start. null when the question gives none. */
  function movedStart(q, p, X) {
    const n = norm(q).replace(/\b([ap]) m\b/g, "$1m");
    const W = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, half: 0.5 };
    const rel = n.match(/\b(\d+(?:\.\d+)?|an?|one|two|three|four|half an?)\s*(hours?|hrs?|minutes?|mins?)\s*(later|earlier|sooner|back|forward)\b/);
    if (rel) { const k = rel[1].startsWith("half") ? 0.5 : W[rel[1]] ?? +rel[1], unit = /^h/.test(rel[2]) ? H : 60e3, sign = /later|back/.test(rel[3]) ? 1 : -1;
      return fin(k) && k > 0 ? p.startMs + sign * k * unit : null; }
    const m = n.match(/\bto\s+(noon|midnight|(\d{1,2})(?::(\d{2}))?\s*(am|pm)?)\b(?!\s*(?:hours?|minutes?))/);
    if (!m) return null;
    const hm = m[1] === "noon" ? [12, 0] : m[1] === "midnight" ? [0, 0] : [+m[2], +(m[3] || 0)];
    if (hm[0] > 23 || hm[1] > 59) return null;
    const date = X.C.time.toLocal(p.startMs, X.tz).slice(0, 10), at = (h) => X.C.time.toUtc(`${date}T${String(h).padStart(2, "0")}:${String(hm[1]).padStart(2, "0")}`, X.tz);
    if (m[4] && hm[0] >= 1 && hm[0] <= 12) return at((hm[0] % 12) + (m[4] === "pm" ? 12 : 0));
    if (m[1] === "noon" || m[1] === "midnight" || hm[0] > 12 || hm[0] === 0) return at(hm[0]);
    const cands = [hm[0] % 12, (hm[0] % 12) + 12].map(at);
    return cands.reduce((a, c) => (Math.abs(c - p.startMs) < Math.abs(a - p.startMs) ? c : a));
  }
  /* the hourly values for any window, the same hour-ending reading as the hourly chart: each hour whose own interval
     overlaps [s, e). Hours outside the loaded guidance come back missing, never dry or calm. */
  function hoursAny(X, s, e) {
    const M = X.M || root.HourlyModel, list = [];
    for (let L = Math.floor(s / H) * H + H; L - H < e; L += H) if (X.C.event.covers([{ s, e }], L, "end")) list.push(L);
    return M.blendHours(X.C, X.ctx.B, X.ctx.ws, X.ctx.opts, list, X.ctx.th);
  }
  /* NWS thunder chance over [s, e): the highest of the grid intervals that overlap it, and whether any hour is uncovered */
  function thunderOver(X, s, e) {
    let grid = null; try { grid = X.ctx.nws ? X.C.nws.onAxis(X.ctx.nws, []) : null; } catch (err) { grid = null; }
    const iv = ((grid && grid.thunderIv) || []).filter((v) => fin(v.v) && v.v >= 0 && v.v <= 100 && v.e > v.s && v.s < e && v.e > s).sort((a, b) => a.s - b.s);
    let through = s; for (const v of iv) if (v.s <= through && v.e > through) through = v.e;
    return { max: iv.length ? Math.max(...iv.map((v) => v.v)) : null, gap: through < e };
  }
  function whatIf(X, q) {
    const slots = slotsNamed(q, X.b.phases);
    if (slots.length > 1 && X.multiDayAll) return whichDay(X, slots);
    const p = slots[0] || (X.b.phases.length === 1 ? X.b.phases[0] : null);
    if (!p) return { kind: "what-if", lead: "Which part of your schedule would you move?", why: "Name it and the new time, for example: “What if I move the ceremony to 5 PM?”", links: [LINKS.schedule] };
    const ns = movedStart(q, p, X);
    if (ns == null) return { kind: "what-if", lead: `What time would you move ${named(p)} to?`, why: `Ask with the new start, for example: “What if I move ${named(p)} to ${clock(p.startMs + H, X.tz)}?” or “an hour later”.`, links: [LINKS.schedule] };
    const dur = p.endMs - p.startMs, ne = ns + dur;
    if (ns === p.startMs) return { kind: "what-if", lead: `${named(p)} already starts at ${clock(p.startMs, X.tz)}.`, why: "Ask with a different start time to compare.", links: [LINKS.schedule] };
    const win = (s, e) => { const A = amountOver(X, hoursAny(X, s, e)); return { s, e, A, T: thunderOver(X, s, e) }; };
    const a = win(p.startMs, p.endMs), b = win(ns, ne), lim = X.thr && X.thr.gust;
    const cell = {
      pop: (w) => (w.A.pop ? `up to ${pct(w.A.pop.v)}` : "not available"),
      qpf: (w) => (w.A.qOk.length && w.A.qpf != null ? `${w.A.qMiss.length || w.A.miss.length ? "at least " : ""}${inch(w.A.qpf)}` : "not available"),
      gust: (w) => (w.A.gust ? `up to ${Math.round(w.A.gust.v)} mph${lim && w.A.gust.v >= lim ? ` (at or above your ${lim} mph limit)` : ""}` : "not available"),
      thunder: (w) => (w.T.max != null ? `up to ${pct(w.T.max)}${w.T.gap ? " (some hours not covered)" : ""}` : "not available"),
    };
    const rows = [["Rain chance, likeliest hour", "pop"], ["Rain amount", "qpf"], ["Peak gust", "gust"], ["NWS thunder chance", "thunder"]]
      .map(([label, k]) => ({ label, now: cell[k](a), moved: cell[k](b) }));
    const when = (w) => (day(w.s, X.tz) === day(p.startMs, X.tz) ? span(w.s, w.e, X.tz) : `${day(w.s, X.tz)}, ${span(w.s, w.e, X.tz)}`);
    /* what the move would run into: the other parts of the schedule it would overlap */
    const clash = X.b.phases.filter((o) => o !== p && o.startMs < ne && o.endMs > ns).map((o) => `${named(o)} (${span(o.startMs, o.endMs, X.tz)})`);
    const missing = [a, b].some((w) => w.A.miss.length || rainGap(w.A)), outside = b.A.miss.length && b.A.miss.length === hoursAny(X, ns, ne).length;
    const notes = [clash.length ? `At the new time it would overlap ${clash.join(" and ")}.` : "",
      outside ? "The new time is outside the loaded forecast hours, so there are no values for it yet." : missing ? "Some hours have no forecast value; \"not available\" is not zero." : "",
      "Values are the hourly chart's (each hour ending at its label), the highest over each window; this is a forecast, not a guarantee."].filter(Boolean).join(" ");
    return { kind: "what-if", lead: `${dayNote(X)}${named(p).charAt(0).toUpperCase() + named(p).slice(1)} at ${when(a)} compared with ${when(b)}. Your schedule isn't changed.`,
      compare: { head: [`Now, ${when(a)}`, `If moved, ${when(b)}`], rows }, why: notes, links: [LINKS.hourly, LINKS.schedule] };
  }
  function whichDay(X, slots) {
    return { kind: "which-day", lead: `${slots[0].label} is on more than one day. Which day do you mean?`, why: "Pick a day above, then ask again.", ask: slots.map((p) => day(p.startMs, X.tz)), links: [] };
  }
  function priorities(X) {
    const [first, second] = X.b.concerns || [];
    const coverage = X.b.coverage;
    const op = X.op;
    const concernText = (c) => `${c.label}${c.phases?.length ? " during " + c.phases.map(partName).join(" and ") : ""}`;
    const lead = first ? `First thing I'd watch: ${concernText(first)}.` : coverage === "full"
      ? "Nothing crosses your briefing's planning limits right now." : "I don't have enough forecast coverage to pick a priority yet.";
    const sentence = (t) => (t && !/[.!?]$/.test(t.trim()) ? `${t.trim()}.` : t); // concern reasons arrive without a closing period
    const why = [sentence(first?.why), second && `Also watch ${concernText(second)}.`,
      first && coverage !== "full" && "Some scheduled hours are outside the available forecast.",
      op?.state === "upcoming" && fin(op.at) && `Next weather check: ${clock(op.at, X.tz)}.`].filter(Boolean).join(" ");
    return { kind: "priorities", lead: dayNote(X) + lead, why, links: [LINKS.phases, LINKS.next] };
  }
  function fallback() {
    return { kind: "fallback", lead: "I can answer questions about rain, wind and your schedule for this event.", why: "Try one of the examples below, or ask about a slot by name.", links: [] };
  }
  const SUGGEST = ["What should I watch?", "When will rain likely arrive?", "Could there be lightning during the event?", "Will wind be a problem?", "Should we move indoors?"];

  /* ---------- the question ---------- */
  function intent(q) {
    const n = norm(q);
    /* "what if I move the ceremony to 5 PM / an hour later": a read-only comparison, not a recommendation */
    if (/\b(move|moved|moving|shift|push|pushed|start|started|bump)\b/.test(n) && (/\bto (noon|midnight|\d{1,2}(:\d{2})?( ?[ap] ?m)?\b)(?! ?(hours?|minutes?))/.test(n) || /\b(\d+|an?|one|two|three|four|half an?) ?(hours?|hrs?|minutes?|mins?) (later|earlier|sooner|back|forward)\b/.test(n))) return "what-if";
    if (/\b(safe|unsafe|safety|tornado|evacuat|all clear|resume|stop play)/.test(n)) return "safety";
    if (/\b(lightning|thunder(?:storms?)?|strikes?)\b/.test(n)) return "lightning-forecast";
    if (/^(?:hi|hey|hello|good morning|good afternoon|good evening)(?: neil)?$/.test(n)) return "greeting";
    if (/^(?:thanks|thank you)(?: neil)?$/.test(n)) return "thanks";
    /* the helper's name: "what's your name?", "who are you?", "what do I call you?", "are you Neil?" */
    if (/\b(?:what(?:'| i)?s your name|your name|who are you|who am i (?:talking|speaking) (?:to|with)|what (?:do|should|can) (?:i|we) call you|are you neil)\b/.test(n)) return "name";
    if (/\b(?:what (?:should|do) (?:i|we) watch(?: for)?|biggest (?:weather )?(?:concerns?|risks?)|top (?:weather )?(?:concerns?|priorities|risks?))\b/.test(n)) return "priorities";
    if (/\b(move|moving|indoors|inside|tent|tents|cancel|postpone|backup|plan b|relocate)\b/.test(n)) return "decision";
    if (/\b(wind|windy|gust|gusts|breez)/.test(n)) return "wind";
    if (/\b(how much|how wet|total|amount|inches|accumulat)/.test(n) && /\b(rain|wet|precip|water)/.test(n)) return "rain-amount";
    if (/\b(rain|wet|shower|storm|precip|drizzle|dry)/.test(n)) return "rain-timing";
    return null;
  }
  function answer(question, X) {
    const q = String(question || "").trim(); if (!q) return null;
    const kind = intent(q), urgent = (X.alerts || []).filter((a) => URGENT.test(a.event || ""));
    const chat = kind === "greeting" || kind === "thanks" || kind === "name";
    const out = chat ? { kind, lead: kind === "greeting" ? "Hi, I’m Neil! I’ve got your event brief. Ask me what to watch or pick a time on your schedule."
      : kind === "name" ? "I’m Neil, your event weather helper. I answer from this briefing’s forecast and schedule." : "Anytime. I’m here if the plan changes.", why: "", links: [] }
      : kind === "priorities" ? priorities(X)
      : !kind ? fallback() : kind === "safety" ? safety(X) : kind === "lightning-forecast" ? lightningForecast(X, q) : kind === "what-if" ? whatIf(X, q) : kind === "decision" ? decision(X, q) : kind === "wind" ? wind(X, q) : kind === "rain-amount" ? rainAmount(X, q) : rainTiming(X, q);
    /* the bulletin itself when the alert carries its link; otherwise say what the link opens instead */
    if (urgent.length) out.warning = urgent.map((a) => { const own = a.url && /^https?:/.test(a.url), loc = X.ev && X.ev.loc;
      return { event: a.event, ends: a.ends ? Date.parse(a.ends) : null, url: own ? a.url : loc ? `https://forecast.weather.gov/MapClick.php?lat=${loc.lat}&lon=${loc.lon}` : "https://www.weather.gov",
        label: own ? "NWS bulletin" : loc ? "NWS forecast for this venue" : "weather.gov" }; });
    if (X.alertsAvailable === false && kind && kind !== "fallback") out.why = `${out.why} Official alerts could not be checked just now; check weather.gov.`.trim();
    if (!kind) out.suggest = SUGGEST;
    return out;
  }
  /* ---------- the panel: a still mascot on a floating launcher plus a toolbar button; the panel floats (it never moves the briefing) ---------- */
  const esc = (x) => String(x == null ? "" : x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  /* an original mascot: a small rain cloud wearing a headset (inline SVG, follows the text colour for the outline) */
  const MASCOT = `<svg class="ask-mascot" viewBox="0 0 48 40" width="40" height="34" aria-hidden="true" focusable="false"><path d="M14 31h22a8 8 0 0 0 1-15.9A11 11 0 0 0 16 12a7.5 7.5 0 0 0-2 19z" fill="#dbe8f6" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>` +
    `<path d="M10 20a14 14 0 0 1 28 0" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><rect x="7" y="18" width="5" height="8" rx="2.5" fill="currentColor"/><rect x="36" y="18" width="5" height="8" rx="2.5" fill="currentColor"/>` +
    `<path d="M38.5 25.5c0 4-3 6-7 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="30.5" cy="31.5" r="1.8" fill="currentColor"/>` +
    `<circle cx="20" cy="22" r="1.6" fill="#1f2937"/><circle cx="28" cy="22" r="1.6" fill="#1f2937"/><path d="M21 26q3 2.4 6 0" fill="none" stroke="#1f2937" stroke-width="1.6" stroke-linecap="round"/>` +
    `<path d="M17 35l-1.5 3M24 35l-1.5 3M31 35l-1.5 3" stroke="#2f80d0" stroke-width="2" stroke-linecap="round"/></svg>`;
  function html(a, tz) {
    if (!a) return "";
    const warn = (a.warning || []).map((w) => `<p class="ask-warn" role="alert"><b>${esc(w.event)} in effect</b>${w.ends ? ` until ${esc(clock(w.ends, tz))}` : ""}. Follow it first. <a href="${esc(w.url)}" target="_blank" rel="noopener">${esc(w.label || "NWS bulletin")} ↗</a></p>`).join("");
    const links = (a.links || []).map((l) => `<a href="${esc(l.href)}" data-ask-link>${esc(l.label)}</a>`).join(" · ");
    const compare = a.compare ? `<table class="ask-compare"><thead><tr><th scope="col"><span class="sr-only">Forecast</span></th>${a.compare.head.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${a.compare.rows.map((r) => `<tr><th scope="row">${esc(r.label)}</th><td>${esc(r.now)}</td><td>${esc(r.moved)}</td></tr>`).join("")}</tbody></table>` : "";
    const forecast = a.forecast?.length ? `<ul class="ask-forecast">${a.forecast.map((x) => `<li><b>${esc(x.value)}</b> · ${esc(x.time)}</li>`).join("")}</ul>` : "";
    return `${warn}<p class="ask-lead">${esc(a.lead)}</p>${compare}${forecast}${a.observed ? `<p class="ask-why">${esc(a.observed)}</p>` : ""}${a.why ? `<p class="ask-why">${esc(a.why)}</p>` : ""}${a.ask && a.ask.length ? `<p class="ask-why">${a.ask.map(esc).join(" · ")}</p>` : ""}${links ? `<p class="ask-links">${links}</p>` : ""}`;
  }
  /* the helper's on/off choice, remembered in this browser (same key and "hidden" field the beta buddy uses) */
  const HELPER_KEY = "fo_ask_buddy", HELPER = "Neil", ASK_NAME = "Ask about this event's weather", ASK_TOP = "Ask", ENABLE = "Enable helper";
  const prefs = () => { try { const p = JSON.parse(localStorage.getItem(HELPER_KEY) || "null"); return p && typeof p === "object" ? p : {}; } catch (e) { return {}; } };
  const savePrefs = (p) => { try { localStorage.setItem(HELPER_KEY, JSON.stringify(p)); } catch (e) { /* no storage: the choice lasts this visit */ } };
  /* mount(host, { getX, onLink, topButton }) -> { update(key), ask(q), open(), close() }
     Two ways in, one panel: "Ask" in the toolbar (topButton) and a compact launcher fixed at the bottom corner, the cloud
     with one "?" (a bottom sheet on a phone). Both are named "Ask about this event's weather" for screen readers and as a
     tooltip, so a new visitor recognizes the helper without knowing its name. The helper is Neil: the opened panel
     introduces him ("Hi, I'm Neil"), and asked its name he answers Neil; the launchers never carry the name. It floats over the page and never moves the briefing. Settings -> "Turn off helper" closes
     the panel, removes the floating launcher and is remembered here; the toolbar then reads "Enable helper" and brings
     both back.
     Esc or Close returns focus to the launcher that opened the panel. update(key) clears the answer on a new event/day. */
  function mount(host, { getX, onLink, topButton } = {}) {
    if (!host) return null;
    let P = prefs();
    const off = () => P.hidden === true;
    host.classList.add("ask-float");
    host.innerHTML = `<button type="button" class="ask-open" aria-expanded="false" aria-controls="askPanel" aria-label="${ASK_NAME}" title="${ASK_NAME}">${MASCOT}<span class="ask-badge" aria-hidden="true">?</span></button>` +
      `<div class="ask-panel" id="askPanel" role="dialog" aria-label="Ask ${HELPER}" hidden>` +
      `<div class="ask-head"><span class="ask-who">${MASCOT.replace('class="ask-mascot"', 'class="ask-mascot sm"')}<b>${HELPER}</b></span><button type="button" class="ask-gear" aria-expanded="false" aria-controls="askSettings">Settings</button><button type="button" class="ask-x" aria-label="Close">×</button></div>` +
      `<p class="ask-intro">Hi, I’m ${HELPER}. I read this briefing’s forecast and schedule, so ask me what to watch or about a time on your schedule.</p>` +
      `<div class="ask-settings" id="askSettings" hidden><button type="button" class="ask-hide">Turn off helper</button><p class="ask-foot">This browser remembers your choice. Turn the helper back on from the top menu.</p></div>` +
      `<form class="ask-form" autocomplete="off"><label class="ask-label" for="askQ">Ask about this event's weather</label>` +
      `<div class="ask-row"><input id="askQ" class="input" type="text" maxlength="160" placeholder="e.g. Will it rain during the ceremony?"><button class="btn sm" type="submit">Ask</button></div></form>` +
      `<div class="ask-chips" role="group" aria-label="Example questions">${SUGGEST.map((s) => `<button type="button" class="ask-chip" data-q="${esc(s)}">${esc(s)}</button>`).join("")}</div>` +
      `<div class="ask-answer" aria-live="polite"></div><p class="ask-foot">Answers come from this briefing's forecast and schedule. Official warnings and your venue's policy govern safety decisions.</p></div>`;
    const $q = (s) => host.querySelector(s), btn = $q(".ask-open"), panel = $q(".ask-panel"), out = $q(".ask-answer"), input = $q("#askQ"), settings = $q(".ask-settings"), gear = $q(".ask-gear");
    const topLabel = topButton && topButton.querySelector("span");
    let launcher = btn;
    const paint = () => {
      const label = off() ? ENABLE : ASK_TOP, name = off() ? ENABLE : ASK_NAME;
      if (topLabel) topLabel.textContent = label;
      if (topButton) { topButton.setAttribute("aria-label", name); topButton.title = name; }
      host.classList.toggle("ask-hidden", off());
    };
    const setOpen = (open) => {
      open = open && !off();
      if (!open) { settings.hidden = true; gear.setAttribute("aria-expanded", "false"); }
      panel.hidden = !open;
      btn.setAttribute("aria-expanded", String(open));
      host.classList.toggle("ask-on", open);
      if (topButton) topButton.setAttribute("aria-expanded", String(open));
      paint();
      if (open) input.focus();
    };
    const toggleFrom = (from) => { if (panel.hidden) launcher = from; setOpen(panel.hidden); };
    const dismiss = () => { setOpen(false); (launcher && launcher.isConnected && launcher.offsetParent !== null ? launcher : topButton || btn).focus(); };
    let last = "", key = null;
    const show = (q) => { last = q; const X = getX && getX(); const a = X ? answer(q, X) : null; out.innerHTML = a ? `<p class="ask-q">“${esc(q)}”</p>${html(a, X.tz)}` : ""; host.dataset.answer = a ? a.kind : ""; };
    btn.addEventListener("click", () => toggleFrom(btn));
    $q(".ask-x").addEventListener("click", dismiss);
    host.addEventListener("keydown", (e) => { if (e.key === "Escape" && !panel.hidden) dismiss(); });
    gear.addEventListener("click", () => { settings.hidden = !settings.hidden; gear.setAttribute("aria-expanded", String(!settings.hidden)); });
    $q(".ask-hide").addEventListener("click", () => { P = { ...prefs(), hidden: true }; savePrefs(P); setOpen(false); if (topButton) topButton.focus(); });
    if (topButton) topButton.addEventListener("click", () => { if (off()) { P = { ...prefs(), hidden: false }; savePrefs(P); } toggleFrom(topButton); });
    $q(".ask-form").addEventListener("submit", (e) => { e.preventDefault(); if (input.value.trim()) show(input.value.trim()); });
    host.querySelectorAll(".ask-chip").forEach((c) => c.addEventListener("click", () => { input.value = c.dataset.q; show(c.dataset.q); }));
    out.addEventListener("click", (e) => { const a = e.target.closest("a[data-ask-link]"); if (a && onLink) { e.preventDefault(); onLink(a.getAttribute("href")); } });
    paint();
    return { update(k) { if (k !== key) { key = k; last = ""; out.innerHTML = ""; input.value = ""; host.dataset.answer = ""; } else if (last) show(last); },
      ask: (q) => { if (off()) return; setOpen(true); input.value = q; show(q); }, open: () => setOpen(true), close: () => setOpen(false) };
  }
  const api = { answer, intent, movedStart, slotsNamed, SUGGEST, URGENT, mount, html, MASCOT };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.EventAsk = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
