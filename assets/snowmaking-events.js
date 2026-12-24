/* Snowmaking Outlook: optional resort events (forecast-ops #223 8040009356).
   Uses Event Manager's own record, store and share path, not a copy:
     record = { name, loc: { name, lat, lon }, tz, kind: "race", gust, limits, times (EventCore outer span), slots: [{ id, name, start, end, phase, main? }],
                source: { kind: "snowmaking", resort, zone } }   (saved with EventStore.saveEvent, opened in Event Manager by ?ev= or ?e=)
   Event times and the race type's default limits are planning inputs. Nothing here decides go/no-go or raises an alert.
   Pure functions (no DOM); the page passes OpsCore (C), EventPlanner (P) and the Snowmaking core (S). */
(function (root) {
  "use strict";
  const H = 3600e3;
  const TEMPLATE = [
    { name: "Course prep", start: "06:30", end: "08:00", phase: "setup" },
    { name: "Warmups", start: "08:00", end: "09:00", phase: "public" },
    { name: "Race", start: "09:00", end: "11:30", phase: "public", main: true },
    { name: "Teardown", start: "11:30", end: "12:30", phase: "teardown" },
  ];
  const PHASES = ["setup", "public", "teardown"];
  const PHASE_LABEL = { setup: "Setup", public: "Public", teardown: "Teardown" };
  const okDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || "")), okTime = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(t || ""));
  const nextDay = (d) => new Date(Date.parse(d + "T12:00:00Z") + 86400e3).toISOString().slice(0, 10);

  /* the planner's rows (local date, HH:MM times; an end at or before its start is the next morning) as an Event Manager record */
  function record(o, deps) {
    const { C, P } = deps, k = P.kindOf("race"), problems = [];
    const name = String(o.name || "").trim().slice(0, 80);
    if (!name) problems.push("Give the event a name.");
    if (!okDate(o.date)) problems.push("Pick a date.");
    const rows = (o.rows || []).filter((r) => r && (String(r.name || "").trim() || r.start || r.end));
    if (!rows.length) problems.push("Add at least one time block.");
    rows.forEach((r, i) => { if (!okTime(r.start) || !okTime(r.end)) problems.push(`${String(r.name || "").trim() || "Block " + (i + 1)}: start and end need a time.`); });
    if (problems.length) return { record: null, problems };
    const main = rows.findIndex((r) => r.main === true);
    const slots = rows.map((r, i) => ({ id: `s${i + 1}`, name: String(r.name || "").trim().slice(0, 40), start: `${o.date}T${r.start}`,
      end: `${r.end <= r.start ? nextDay(o.date) : o.date}T${r.end}`, phase: PHASES.includes(r.phase) ? r.phase : "public", ...(i === (main >= 0 ? main : -1) ? { main: true } : {}) }));
    const rec = { ...(o.id ? { id: o.id } : {}), name, loc: { name: o.site.locName || o.site.name, lat: o.site.lat, lon: o.site.lon }, tz: o.site.tz, kind: "race",
      gust: k.limits.gust, limits: { wind: k.limits.wind, light: k.limits.light, rain: k.limits.rain, heat: k.limits.heat, chill: k.limits.chill },
      slots, source: { kind: "snowmaking", resort: o.site.id, zone: o.zone || null } };
    const v = C.event.validate(rec); if (v.length) return { record: null, problems: v };
    rec.times = C.event.outerTimes(slots, rec.tz);
    return { record: rec, problems: [] };
  }
  /* back to editable rows (for "Edit") */
  function rows(rec) { return { name: rec.name, date: rec.slots[0].start.slice(0, 10), zone: (rec.source && rec.source.zone) || "",
    rows: rec.slots.map((x) => ({ name: x.name, start: x.start.slice(11, 16), end: x.end.slice(11, 16), phase: x.phase || "public", main: x.main === true })) }; }

  /* this resort's saved events that haven't ended, soonest first */
  function forResort(list, siteId, now, C) {
    return (list || []).filter((e) => e && e.source && e.source.kind === "snowmaking" && e.source.resort === siteId && C.event.hasSlots(e) && !C.event.validate(e).length)
      .map((e) => ({ e, w: C.event.windows(e).find((x) => x.key === "all") })).filter((x) => x.w && x.w.endMs > now).sort((a, b) => a.w.startMs - b.w.startMs).map((x) => x.e);
  }
  /* the parts of the event as instants, with each part's planner-set type */
  function parts(ev, C) {
    const ws = C.event.windows(ev), byId = Object.fromEntries(ev.slots.map((x) => [x.id, x]));
    return { list: ws.filter((w) => w.key !== "all").map((w) => ({ ...w, phase: (byId[w.id] && byId[w.id].phase) || null })), all: ws.find((w) => w.key === "all") };
  }
  /* which part covers an hour [t, t+1h) (for the timeline row) */
  function partAt(pp, t) { return pp.list.find((w) => w.startMs < t + H && w.endMs > t) || null; }

  /* what to monitor around the event, from the forecast hours and the snowmaking and grooming plan already on the page.
     items: { key, level: "monitor" | "clear", title, text }. Thresholds are the race type's defaults and the profile's freezing line (32 °F). */
  function watch(ev, cl, o) {
    const { C, S, fmt } = o, pp = parts(ev, C), first = pp.list[0], main = pp.list.find((w) => w.main) || first, end = pp.all.endMs, items = [];
    const lead = first.startMs - 12 * H, near = cl.filter((h) => h.t >= lead && h.t < end), during = cl.filter((h) => pp.list.some((w) => h.t + H > w.startMs && h.t < w.endMs));
    const names = (t0, t1) => pp.list.filter((w) => t0 < w.endMs && t1 > w.startMs).map((w) => w.label);
    const rel = (t0, t1) => { const n = names(t0, t1); return n.length ? `during ${n.join(", ")}` : t1 <= first.startMs ? `${fmt.gap(first.startMs - t1)} before ${first.label}` : "after the event"; };
    const expected = Math.round((end - lead) / H), have = near.filter((h) => h.status !== "unavailable").length;
    if (have < expected) items.push({ key: "data", level: "monitor", title: "Forecast incomplete", text: have ? `${expected - have} of ${expected} hours around the event have no forecast data.` : "No forecast covers the event yet." });
    /* snowmaking and grooming deadlines against the first part */
    const u = o.usable, a = o.plan && o.plan.after;
    if (u && u.net.end > first.startMs - 24 * H && u.net.start < end) {
      if (u.net.end > first.startMs) items.push({ key: "guns", level: "monitor", title: "Snowmaking overlaps the event", text: `Guns run until ${fmt.time(u.net.end)}, ${rel(Math.max(u.net.start, first.startMs), u.net.end)}.` });
      else items.push({ key: "guns", level: "clear", title: "Snowmaking ends before the event", text: `Guns off ${fmt.time(u.net.end)}, ${fmt.gap(first.startMs - u.net.end)} before ${first.label}.` });
    }
    if (a && a.gunsOff > first.startMs - 24 * H && a.gunsOff < end) {
      if (a.groom && a.groom.end > first.startMs) items.push({ key: "groom", level: "monitor", title: "Grooming runs into the event", text: `Candidate groom ${fmt.time(a.groom.start)} – ${fmt.time(a.groom.end)} overlaps ${names(a.groom.start, a.groom.end).join(", ") || first.label}.` });
      else if (a.groom) items.push({ key: "groom", level: "clear", title: "Groom window before the event", text: `Candidate groom ${fmt.time(a.groom.start)} – ${fmt.time(a.groom.end)}, done before ${first.label}.` });
      else items.push({ key: "groom", level: "monitor", title: "No groom window before the event", text: a.why === "rain" ? "Rain before the opening leaves no candidate groom window." : a.why === "time" ? "Too little time between guns off and the opening." : "Forecast data is missing." });
    }
    /* rain or untyped precipitation from 12 h before the first part to the end */
    const wet = near.filter((h) => S.isWet(h));
    if (wet.length) { const t0 = wet[0].t, t1 = wet[wet.length - 1].t + H, typed = wet.every((h) => h.precip !== "unresolved");
      items.push({ key: "rain", level: "monitor", title: typed ? "Rain around the event" : "Precipitation, type unresolved", text: `${fmt.range(t0, t1)}, ${rel(t0, t1)}.` }); }
    /* refreeze: wet or above freezing, then at or below 32 °F before the main part starts */
    const pre = cl.filter((h) => h.t >= lead && h.t < main.startMs && Number.isFinite(h.tempF));
    let lastThaw = -1; pre.forEach((h, i) => { if (h.tempF > 32 || S.isWet(h)) lastThaw = i; });
    const freeze = lastThaw >= 0 ? pre.slice(lastThaw + 1).find((h) => h.tempF <= 32) : null;
    if (freeze) items.push({ key: "refreeze", level: "monitor", title: "Possible refreeze before the start", text: `Wet or above freezing through ${fmt.time(pre[lastThaw].t)}, then ${Math.round(freeze.tempF)}°F at ${fmt.time(freeze.t)}, before ${main.label} at ${fmt.time(main.startMs)}. Check the surface.` });
    else if (lastThaw >= 0) items.push({ key: "refreeze", level: "monitor", title: "Soft or wet surface at the start", text: `Above freezing or wet up to ${main.label}; no refreeze forecast before it.` });
    /* wind against the race type's defaults */
    const gl = ev.gust, wl = ev.limits && ev.limits.wind, gusts = during.filter((h) => Number.isFinite(h.gustMph)), winds = during.filter((h) => Number.isFinite(h.windMph));
    const gMax = gusts.length ? Math.max(...gusts.map((h) => h.gustMph)) : null, wMax = winds.length ? Math.max(...winds.map((h) => h.windMph)) : null;
    if (gMax == null) items.push({ key: "wind", level: "monitor", title: "Wind unknown", text: "No wind forecast for the event hours." });
    else if (gMax >= gl || (wl && wMax >= wl)) { const hit = during.find((h) => h.gustMph >= gl || (wl && h.windMph >= wl));
      items.push({ key: "wind", level: "monitor", title: "Wind near the race defaults", text: `Gusts to ${Math.round(gMax)} mph, wind ${Math.round(wMax)} mph, from ${fmt.time(hit.t)} ${rel(hit.t, hit.t + H)} (race defaults: gusts ${gl}, wind ${wl} mph).` }); }
    else items.push({ key: "wind", level: "clear", title: "Wind below the race defaults", text: `Gusts up to ${Math.round(gMax)} mph (default ${gl}).` });
    /* visibility: no direct forecast here; near-saturated air with light wind, or precipitation, during the event */
    const fog = during.filter((h) => (Number.isFinite(h.rh) && h.rh >= 97 && Number.isFinite(h.windMph) && h.windMph < 6) || S.isWet(h) || h.precip === "snow");
    if (fog.length) items.push({ key: "vis", level: "monitor", title: "Visibility may drop", text: `Precipitation or near-saturated air ${rel(fog[0].t, fog[fog.length - 1].t + H)}. This forecast has no visibility value; check on the hill.` });
    /* new snow */
    const snow = near.reduce((s, h) => s + (Number.isFinite(h.snowIn) ? h.snowIn : 0), 0);
    if (snow >= 0.1) { const f = near.find((h) => h.snowIn > 0); items.push({ key: "snow", level: "monitor", title: "New snow", text: `About ${snow.toFixed(1)} in from ${fmt.time(f.t)}, ${rel(f.t, f.t + H)}.` }); }
    return { parts: pp, items, monitor: items.filter((x) => x.level === "monitor").length };
  }

  const api = { TEMPLATE, PHASES, PHASE_LABEL, record, rows, forResort, parts, partAt, watch };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.SnowmakingEvents = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
