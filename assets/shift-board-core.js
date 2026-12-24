/* Shared shift board (forecast-ops #223 comment 8049664087, item 2): one board across snowmaking, grooming and the selected
   event, in zone order, with owner, target start/stop or clear-by, status, reason and actual start/stop for the handoff.
   The sample team and plan are labelled samples, set on the archived quiet night (Dec 24-25, 2026) until authenticated
   access and privacy are ready. Statuses and actual times are entered by people (kept on this device); the forecast only
   adds notes against the demo limits and flags handoffs that don't fit (grooming before snowmaking stops plus settle time,
   or after the event's clear-by). No equipment commands, assignments or opening decisions. Browser global ShiftBoard. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ShiftBoard = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const H = 3600e3, fin = Number.isFinite;
  const KINDS = { snowmaking: "Snowmaking", grooming: "Grooming", event: "Event" };
  const STATUSES = { planned: "Planned", progress: "In progress", done: "Done", held: "Held" };
  /* sample plan: Mountain Time wall clock on Dec 24-25, 2026 (MST, UTC-7) */
  const mst = (d, hm) => Date.parse(`2026-12-${d}T${hm}:00-07:00`);
  const SAMPLE = {
    label: "Sample team and plan (illustrative, not a real crew)",
    caseId: "quiet-2026-12-24",
    team: [{ id: "a", name: "Sample: snowmaking lead A" }, { id: "b", name: "Sample: groomer B" }, { id: "c", name: "Sample: race crew lead C" }],
    zones: [{ id: "upper", name: "Race hill upper", band: "mid" }, { id: "lower", name: "Race hill lower and finish", band: "base" }],
    event: { name: "Sample: Christmas morning slalom", date: "2026-12-25", zone: "upper",
      rows: [{ name: "Course set", start: "07:00", end: "08:00", phase: "setup" }, { name: "Inspection", start: "08:30", end: "09:15", phase: "public" },
        { name: "Race", start: "09:30", end: "12:00", phase: "public", main: true }] },
    items: [
      { id: "sm-upper", kind: "snowmaking", zone: "upper", owner: "a", start: mst(24, "14:00"), stop: mst(25, "01:00"), status: "progress", actualStart: mst(24, "14:15") },
      { id: "sm-lower", kind: "snowmaking", zone: "lower", owner: "a", start: mst(24, "18:00"), stop: mst(25, "04:00"), status: "planned" },
      { id: "gr-race", kind: "grooming", name: "Race hill, both zones", zone: "upper", zones: ["upper", "lower"], owner: "b", start: mst(25, "04:30"), stop: mst(25, "06:30"), status: "planned", after: ["sm-upper", "sm-lower"] },
      { id: "ev-race", kind: "event", zone: "upper", owner: "c", clearBy: mst(25, "08:00"), start: mst(25, "09:30"), stop: mst(25, "12:00"), status: "planned", after: ["gr-race"] }] };

  /* entries people make on the board: status, reason, actual start/stop (validated; held needs a reason) */
  function cleanEntry(e) {
    if (!e || typeof e !== "object") return null;
    const status = STATUSES[e.status] ? e.status : null, reason = String(e.reason || "").trim().slice(0, 120);
    const t = (x) => (fin(x) ? x : null), actualStart = t(e.actualStart), actualStop = t(e.actualStop);
    if (status === "held" && !reason) return { error: "A held item needs a reason." };
    if (actualStart != null && actualStop != null && actualStop < actualStart) return { error: "The actual stop is before the start." };
    return { status, reason, actualStart, actualStop };
  }
  /* RH from air and dew point (Magnus), for wet bulb when the source gives a dew point but no RH */
  const rhFrom = (tF, tdF) => { if (!fin(tF) || !fin(tdF)) return null; const c = (f) => (f - 32) * 5 / 9, g = (x) => Math.exp(17.625 * x / (243.04 + x));
    return Math.max(1, Math.min(100, 100 * g(c(tdF)) / g(c(tF)))); };
  const hoursIn = (band, a, b) => ((band && band.hours) || []).filter((h) => h.t >= a && h.t < b);
  function weather(item, area, plan, lim, wbF) {
    const zone = (id) => plan.zones.find((z) => z.id === id), band = (id) => (area.bands || []).find((b) => b.id === (zone(id) || {}).band);
    const ids = item.zones || [item.zone], a = item.start, b = item.stop, notes = [];
    for (const zid of ids) {
      const bd = band(zid), hs = hoursIn(bd, a, b), want = Math.round((b - a) / H), name = (zone(zid) || {}).name || zid;
      if (!hs.length) { notes.push({ zone: zid, key: "data", text: `${name}: no forecast hours for this window` }); continue; }
      const short = want - hs.length, pre = ids.length > 1 ? `${name}: ` : "", n0 = notes.length;
      if (item.kind === "snowmaking") {
        const wb = hs.map((h) => (fin(h.wbF) ? h.wbF : wbF ? wbF(h.tempF, fin(h.rh) ? h.rh : rhFrom(h.tempF, h.tdF), h.pressureHpa) : null));
        const ok = wb.filter((x) => fin(x) && x <= lim.startWbF).length, gusty = hs.filter((h) => fin(h.gustMph) && h.gustMph > lim.maxGustMph).length;
        notes.push({ zone: zid, key: "wb", text: wb.some(fin) ? `${pre}wet bulb at or below ${lim.startWbF}°F for ${ok} of ${hs.length} h` : `${pre}wet bulb not available` });
        if (gusty) notes.push({ zone: zid, key: "gust", text: `${pre}gusts over ${lim.maxGustMph} mph for ${gusty} h` });
      } else if (item.kind === "grooming") {
        const gusty = hs.filter((h) => fin(h.gustMph) && h.gustMph > lim.groomGustMph).length, snowy = hs.filter((h) => fin(h.snowIn) && h.snowIn > lim.groomSnowRate).length;
        const wet = hs.filter((h) => fin(h.precipIn) && h.precipIn > 0 && (h.ptype === "rain" || h.ptype === "mixed")).length;
        notes.push({ zone: zid, key: "groom", text: gusty || snowy || wet ? `${pre}${[gusty ? `gusts over ${lim.groomGustMph} mph for ${gusty} h` : "", snowy ? `snowfall over ${lim.groomSnowRate} in/h for ${snowy} h` : "", wet ? `rain or mixed for ${wet} h` : ""].filter(Boolean).join(", ")}` : `${pre}within your grooming limits` });
      } else {
        const g = hs.filter((h) => fin(h.gustMph)).map((h) => h.gustMph), p = hs.filter((h) => fin(h.precipIn) && h.precipIn > 0).length;
        notes.push({ zone: zid, key: "event", text: `${pre}gusts to ${g.length ? Math.round(Math.max(...g)) : "—"} mph${p ? `, precipitation ${p} h` : ", no precipitation"} during the race` });
      }
      if (short > 0) notes.push({ zone: zid, key: "short", text: `${pre}${short} h past the end of the forecast` });
      notes.slice(n0).forEach((x) => { x.bare = pre ? x.text.slice(pre.length) : x.text; });
    }
    /* zones that say the same thing are said once */
    const per = ids.map((z) => notes.filter((x) => x.zone === z).map((x) => x.bare || x.text).join("|"));
    if (ids.length > 1 && per.every((x) => x === per[0])) return notes.filter((x) => x.zone === ids[0]).map((x) => ({ ...x, zone: null, text: x.bare || x.text }));
    return notes;
  }
  /* the board: items in zone order and time order, each with its effective status/actuals (people's entries override the
     plan), forecast notes, and handoff flags from the items it follows */
  function board(plan, area, entries, opt = {}) {
    const lim = { ...opt.limits }, settleH = fin(lim.settleH) ? lim.settleH : 1, wbF = opt.wbF || null, byId = {};
    const order = plan.zones.map((z) => z.id);
    const items = plan.items.map((it) => { const e = cleanEntry((entries || {})[it.id]), ok = e && !e.error ? e : null;
      const eff = { ...it, status: (ok && ok.status) || it.status, reason: (ok && ok.reason) || it.reason || "", actualStart: ok && ok.actualStart != null ? ok.actualStart : it.actualStart ?? null,
        actualStop: ok && ok.actualStop != null ? ok.actualStop : it.actualStop ?? null, edited: !!ok, owner: (plan.team.find((p) => p.id === it.owner) || {}).name || null,
        zoneName: it.name || (it.zones || [it.zone]).map((z) => (plan.zones.find((x) => x.id === z) || {}).name || z).join(" and ") };
      byId[it.id] = eff; return eff; });
    const endOf = (x) => (x.status === "done" && fin(x.actualStop) ? x.actualStop : x.stop);
    for (const it of items) {
      it.flags = [];
      for (const pid of it.after || []) { const p = byId[pid]; if (!p) continue;
        if (it.kind === "grooming" && p.kind === "snowmaking") { const ready = endOf(p) + settleH * H;
          if (it.start < ready) it.flags.push({ key: "settle", after: pid, at: ready, text: `Starts before ${p.zoneName} snowmaking stops plus ${settleH} h settle time` }); }
        if (it.kind === "event" && fin(it.clearBy) && endOf(p) > it.clearBy) it.flags.push({ key: "clearby", after: pid, at: endOf(p), text: `${KINDS[p.kind]} ends after the clear-by` });
      }
      if (it.status === "held") it.flags.push({ key: "held", text: `Held${it.reason ? `: ${it.reason}` : ""}` });
      it.notes = area ? weather(it, area, plan, lim, wbF) : [];
    }
    /* the order of work through the night: by target start (an event by its clear-by), then zone order */
    items.sort((a, b) => (a.clearBy || a.start) - (b.clearBy || b.start) || order.indexOf(a.zone) - order.indexOf(b.zone));
    return { label: plan.label, items, flagged: items.filter((x) => x.flags.length).length };
  }
  return { H, KINDS, STATUSES, SAMPLE, cleanEntry, rhFrom, board };
});
