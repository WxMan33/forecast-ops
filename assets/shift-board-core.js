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
      { id: "sm-upper", kind: "snowmaking", zone: "upper", owner: "a", start: mst(24, "14:00"), stop: mst(25, "01:00"), status: "progress", actualStart: mst(24, "14:15"), uses: { crew: 2, pumps: 1, water: 900 } },
      { id: "sm-lower", kind: "snowmaking", zone: "lower", owner: "a", start: mst(24, "18:00"), stop: mst(25, "04:00"), status: "planned", uses: { crew: 2, pumps: 1, water: 700 } },
      { id: "gr-race", kind: "grooming", name: "Race hill, both zones", zone: "upper", zones: ["upper", "lower"], owner: "b", start: mst(25, "04:30"), stop: mst(25, "06:30"), status: "planned", after: ["sm-upper", "sm-lower"], uses: { crew: 1 } },
      { id: "ev-race", kind: "event", zone: "upper", owner: "c", clearBy: mst(25, "08:00"), start: mst(25, "09:30"), stop: mst(25, "12:00"), status: "planned", after: ["gr-race"] }],
    /* shared resources: what each item draws (sample figures) and the capacities, which are the operator's own inputs.
       The sample capacities are illustrative, not this or any resort's; nothing here infers a real capacity. */
    resources: [{ id: "crew", label: "Crew on shift", unit: "people" }, { id: "pumps", label: "Pumps", unit: "pumps" },
      { id: "water", label: "Water", unit: "gpm" }, { id: "power", label: "Power", unit: "kW" }],
    sampleCaps: { crew: 5, pumps: 2, water: 1200 } };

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
  /* every clock hour [a, b) overlaps: a 9:30 start includes the 9 AM hour */
  const hoursIn = (band, a, b) => ((band && band.hours) || []).filter((h) => h.t < b && h.t + H > a);
  const slots = (a, b) => Math.ceil(b / H) - Math.floor(a / H);
  function weather(item, area, plan, lim, wbF) {
    const zone = (id) => plan.zones.find((z) => z.id === id), band = (id) => (area.bands || []).find((b) => b.id === (zone(id) || {}).band);
    const ids = item.zones || [item.zone], a = item.start, b = item.stop, notes = [];
    for (const zid of ids) {
      const bd = band(zid), hs = hoursIn(bd, a, b), want = slots(a, b), name = (zone(zid) || {}).name || zid;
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
  /* "What changed?" between two forecast runs (forecast-ops #223 8049664087, item 3), per board item and zone, over the
     item's own hours. Only hours both runs have are compared; a zone short of hours in either run says "not compared",
     never better or worse. The 1 h shift is a display filter, not a new limit; the limits are the demo profile's.
     Nothing here sends a notification: this is the in-app review. */
  const WET = new Set(["rain", "mixed", "freezing rain", "freezing_rain", "sleet"]);
  function zoneHours(item, zid, area, plan) {
    const z = plan.zones.find((x) => x.id === zid), band = (area.bands || []).find((b) => b.id === (z || {}).band);
    return band ? hoursIn(band, item.start, item.stop) : [];
  }
  function metrics(item, hs, lim, wbF) {
    const wb = (h) => (fin(h.wbF) ? h.wbF : wbF ? wbF(h.tempF, fin(h.rh) ? h.rh : rhFrom(h.tempF, h.tdF), h.pressureHpa) : null);
    const wet = hs.filter((h) => fin(h.precipIn) && h.precipIn > 0.004 && WET.has(String(h.ptype || "").toLowerCase())).map((h) => h.t);
    const refreeze = wet.length ? hs.find((h) => h.t > wet[0] && fin(h.tempF) && h.tempF <= 32) : null;
    const m = { n: hs.length, wet, refreezeT: refreeze ? refreeze.t : null };
    if (item.kind === "snowmaking") {
      const use = hs.filter((h) => { const w = wb(h); return fin(w) && w <= lim.startWbF && !(fin(h.gustMph) && h.gustMph > lim.maxGustMph); }).map((h) => h.t);
      Object.assign(m, { use, wbHours: hs.filter((h) => fin(wb(h))).map((h) => h.t), gusty: hs.filter((h) => fin(h.gustMph) && h.gustMph > lim.maxGustMph).length });
    } else if (item.kind === "grooming") {
      m.over = hs.filter((h) => (fin(h.gustMph) && h.gustMph > lim.groomGustMph) || (fin(h.snowIn) && h.snowIn > lim.groomSnowRate)).length;
    } else {
      const g = hs.map((h) => h.gustMph).filter(fin); m.gustMax = g.length ? Math.round(Math.max(...g)) : null;
      m.precipH = hs.filter((h) => fin(h.precipIn) && h.precipIn > 0.004).length;
    }
    return m;
  }
  function changes(plan, before, after, opt = {}) {
    const lim = { ...opt.limits }, wbF = opt.wbF || null, tz = opt.tz || "America/Denver";
    const clock = (t) => new Date(t).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).replace(":00", "");
    const out = [];
    for (const it of plan.items) {
      const ids = it.zones || [it.zone], want = slots(it.start, it.stop), per = [];
      for (const zid of ids) {
        const name = ids.length > 1 ? (plan.zones.find((z) => z.id === zid) || {}).name || zid : null; /* one zone: the card already names it */
        const a0 = zoneHours(it, zid, before.area, plan), b0 = zoneHours(it, zid, after.area, plan);
        const both = new Set(a0.map((h) => h.t).filter((t) => b0.some((h) => h.t === t)));
        const res = { zone: zid, name, list: [] };
        if (both.size < want) { res.list.push({ key: "notcompared", trend: "none", text: `Not compared: ${want - both.size} of ${want} h missing from ${a0.length < b0.length ? before.label : b0.length < a0.length ? after.label : "both runs"}` });
          per.push(res); continue; }
        let A = metrics(it, a0.filter((h) => both.has(h.t)), lim, wbF), B = metrics(it, b0.filter((h) => both.has(h.t)), lim, wbF);
        /* snowmaking hours count only where both runs give a wet bulb: a gap is not a lost or gained hour */
        if (it.kind === "snowmaking") { const wbBoth = new Set(A.wbHours.filter((t) => B.wbHours.includes(t)));
          if (wbBoth.size < both.size && wbBoth.size) { const keep = (h) => wbBoth.has(h.t); A = metrics(it, a0.filter(keep), lim, wbF); B = metrics(it, b0.filter(keep), lim, wbF); res.gap = both.size - wbBoth.size; }
          if (!wbBoth.size) A.wbHours = []; }
        const add = (key, trend, text) => res.list.push({ key, trend, text });
        if (it.kind === "snowmaking") {
          if (!A.wbHours.length || !B.wbHours.length) add("notcompared", "none", "Not compared: wet bulb not available in one run");
          else {
            if (res.gap) add("partial", "none", `${res.gap} h not compared: wet bulb missing in one run`);
            const d = B.use.length - A.use.length;
            if (d <= -1) add("lost", "worse", `${-d} fewer h within your snowmaking limits (${B.use.length} of ${want}, was ${A.use.length})`);
            if (d >= 1) add("gained", "better", `${d} more h within your snowmaking limits (${B.use.length} of ${want}, was ${A.use.length})`);
            if (A.use.length && B.use.length) {
              if (Math.abs(B.use[0] - A.use[0]) >= H) add("start", "timing", `Usable hours now start ${clock(B.use[0])} (was ${clock(A.use[0])})`);
              const ae = A.use[A.use.length - 1] + H, be = B.use[B.use.length - 1] + H;
              if (Math.abs(be - ae) >= H) add("end", "timing", `Usable hours now end ${clock(be)} (was ${clock(ae)})`);
            }
            if (B.gusty && !A.gusty) add("monitor", "worse", `New: gusts over ${lim.maxGustMph} mph for ${B.gusty} h`);
          }
        } else if (it.kind === "grooming") {
          if (B.over && !A.over) add("monitor", "worse", `New: ${B.over} h over your grooming limits`);
          else if (B.over > A.over) add("monitor", "worse", `${B.over} h over your grooming limits (was ${A.over})`);
          else if (A.over && !B.over) add("clear", "better", "Now within your grooming limits");
        } else {
          if (fin(A.gustMax) !== fin(B.gustMax)) add("notcompared", "none", `Gusts not compared: none in the ${fin(A.gustMax) ? after.label : before.label}`);
          else if (fin(A.gustMax) && Math.abs(B.gustMax - A.gustMax) >= 5) add("gust", B.gustMax > A.gustMax ? "worse" : "better", `Gusts to ${B.gustMax} mph (was ${A.gustMax})`);
          if (B.precipH && !A.precipH) add("monitor", "worse", `New: precipitation for ${B.precipH} h`);
          else if (A.precipH && !B.precipH) add("clear", "better", "No precipitation now");
        }
        if (B.wet.length && !A.wet.length) add("rain", "worse", `New: rain or mixed for ${B.wet.length} h from ${clock(B.wet[0])}`);
        else if (A.wet.length && !B.wet.length) add("rain", "better", "No rain or mixed now");
        if (B.refreezeT && !A.refreezeT) add("refreeze", "worse", `New: rain then 32°F or below from ${clock(B.refreezeT)} (refreeze)`);
        per.push(res);
      }
      /* zones that say the same thing (a shared model cell) are said once */
      const sig = per.map((r) => JSON.stringify(r.list));
      const zones = ids.length > 1 && sig.every((s) => s === sig[0]) ? [{ ...per[0], zone: null, name: null }] : per;
      out.push({ id: it.id, kind: it.kind, zones, changed: zones.some((z) => z.list.some((x) => x.trend !== "none")), unknown: zones.some((z) => z.list.some((x) => x.trend === "none")) });
    }
    return { before: before.label, after: after.label, items: out, changed: out.filter((x) => x.changed).length, unknown: out.filter((x) => x.unknown).length };
  }
  /* Shared constraints (#223 8049664087, item 4): where items running at the same time draw more of a resource than the
     capacity the operator entered. Times are the effective ones (actual start/stop when recorded); held items draw
     nothing. A resource with no capacity entered is never flagged, only listed as "no capacity entered". */
  function cleanCaps(caps, resources) {
    const out = {}; for (const r of resources || []) { const v = Number((caps || {})[r.id]); if (fin(v) && v > 0 && v < 1e7) out[r.id] = v; } return out;
  }
  function constraints(plan, items, caps) {
    const res = plan.resources || [], cap = cleanCaps(caps, res), span = (it) => [fin(it.actualStart) ? it.actualStart : it.start, it.status === "done" && fin(it.actualStop) ? it.actualStop : it.stop];
    const live = items.filter((it) => it.status !== "held" && it.uses);
    const over = [], unset = [];
    for (const r of res) {
      if (!live.some((it) => fin(it.uses[r.id]) && it.uses[r.id] > 0)) continue;
      if (!(r.id in cap)) { unset.push({ resource: r.id, label: r.label }); continue; }
      const cuts = [...new Set(live.flatMap((it) => span(it)))].sort((a, b) => a - b);
      let cur = null;
      for (let i = 0; i < cuts.length - 1; i++) {
        const a = cuts[i], b = cuts[i + 1], on = live.filter((it) => { const [s, e] = span(it); return fin(it.uses[r.id]) && s < b && e > a; });
        const total = on.reduce((t, it) => t + it.uses[r.id], 0);
        if (total > cap[r.id]) {
          if (cur && cur.to === a) { cur.to = b; cur.peak = Math.max(cur.peak, total); on.forEach((it) => { if (!cur.items.includes(it.id)) cur.items.push(it.id); }); }
          else { cur = { resource: r.id, label: r.label, unit: r.unit, capacity: cap[r.id], peak: total, from: a, to: b, items: on.map((it) => it.id) }; over.push(cur); }
        }
      }
    }
    return { over, unset, caps: cap };
  }
  return { H, KINDS, STATUSES, SAMPLE, cleanEntry, rhFrom, board, changes, cleanCaps, constraints };
});
