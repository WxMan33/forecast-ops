/* Beta weather story (assets/beta-story.js): synthetic guidance only. Checks that the betas reuse the
   Model Blend aggregation, locate short phases like Model Blend's event table, rank concerns, judge timing
   from per-source spread and never invent check times. */
"use strict";
const assert = require("assert");
const C = require("../assets/ops-core.js"), T = require("../assets/model-trends.js"), S = require("../assets/beta-story.js");
let n = 0; const ok = (c, m) => { assert(c, m); n++; }, eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };
const H = 3600e3, TZ = "America/New_York";
/* 96 h from 2026-11-10 05Z (00 EST) */
const t0 = Date.UTC(2026, 10, 10, 5), ms = Array.from({ length: 96 }, (_, i) => t0 + i * H);
const times = ms.map((m) => C.time.toLocal(m, TZ));
const wet = (from, to, amt) => ms.map((m) => (m > from && m <= to ? amt : 0));
const det = (rainFrom, rainTo, gust = 12) => ({ h: { temperature_2m: ms.map((_, i) => 50 + 10 * Math.sin(i / 24 * 2 * Math.PI)), precipitation: wet(rainFrom, rainTo, 0.05), precipitation_probability: ms.map((m) => (m > rainFrom && m <= rainTo ? 70 : 5)),
  wind_gusts_10m: ms.map(() => gust), apparent_temperature: ms.map(() => 45), snowfall: ms.map(() => 0) }, d: {} });
/* day 2 (Nov 11) evening: three sources start rain at 17, 18 and 20 EST */
const at = (d, h) => C.time.toUtc(`2026-11-1${d}T${String(h).padStart(2, "0")}:00`, TZ);
const B = { times, ms, tz: TZ, dtimes: [], models: { a: det(at(1, 17), at(1, 22)), b: det(at(1, 18), at(1, 23)), c: det(at(1, 20), at(1, 23), 30) } };
const ws = { a: 1, b: 1, c: 1 }, now = at(0, 10);
const meta = { a: { lastRunInit: new Date(now - 5 * H).toISOString(), lastRunAvailable: new Date(now - H).toISOString(), updateIntervalH: 6 }, b: { lastRunInit: new Date(now - 5000 * H).toISOString(), updateIntervalH: 6 } };
const ctx = S.context({ C, T, B, ws, rules: null, meta, now });

/* the beta value for a window is Model Blend's windowRow for the same hours */
const idx = [], acc = []; ms.forEach((m, i) => { if (m >= at(1, 12) && m < at(1, 18)) idx.push(i); if (m > at(1, 12) && m <= at(1, 18)) acc.push(i); });
eq(S.windowRow(ctx, at(1, 12), at(1, 18)).qpf, C.blend.windowRow(B, ws, idx, acc, {}).qpf, "window value equals Model Blend's aggregation");
const ensB = { ...B, models: { e: { kind: "ens", members: [det(at(1, 12), at(1, 18)), det(0, 0)] } } };
const ensCtx = S.context({ C, T, B: ensB, ws: { e: 1 }, rules: null, now });
eq(S.windowRow(ensCtx, at(1, 12), at(1, 18)).chanceV, 0.5, "50 percent ensemble chance is a fraction in the beta story");
/* a 30-minute gates window still has values (Model Blend event-table locate), not "beyond guidance" */
const ev = { id: "t", name: "Test", loc: { lat: 39.1, lon: -84.5 }, tz: TZ, times: { setup: "2026-11-11T12:00", gates: "2026-11-11T16:30", start: "2026-11-11T17:00", end: "2026-11-11T22:00", teardown: "2026-11-12T00:00" } };
eq(C.event.validate(ev), [], "sample-shaped event is valid");
const b = S.eventBrief(ctx, ev, { gust: 25 });
ok(b.phases.find((p) => p.key === "gates").r, "30-minute gates phase gets the covering hour");
eq(b.phases.map((p) => p.label), ["Setup", "Gates", "Event", "Teardown"], "phases in order");
/* concerns: rain during event and teardown; wind from one source only stays below the blend threshold */
eq(b.top && b.top.key, "rain", "rain is the biggest concern");
ok(b.top.phases.includes("Event"), "rain matters during the event");
ok(b.top.from >= at(1, 17) && b.top.from <= at(1, 18), "rain starts near 5–6 PM in the blend");
eq(Math.round(b.top.timing.spreadH), 3, "timing spread = first-hour spread across sources (17 → 20 EST)");
eq(b.top.certainty.level, "medium", "a 3-hour spread is 'could shift'");
ok(!b.concerns.some((c) => c.key === "wind"), "a single gusty source does not make the blended gust a concern");
/* certainty wording */
eq(S.certainty({ show: 1, of: 4, spreadH: 0 }).level, "low", "only a minority of sources: low");
eq(S.certainty({ show: 4, of: 4, spreadH: 1 }).level, "high", "sources within 2 h: fairly consistent");
eq(S.certainty({ show: 4, of: 4, spreadH: 8 }).level, "low", "8 h apart: uncertain");
/* sub-hour slots (a 4:00–4:30 ceremony): sources are compared hour by hour, so none can read such a slot. A source that
   couldn't evaluate it is "unread", never counted with sources that read every slot and showed no rain. SYNTHETIC timing. */
{ const Hh = 3600e3, d0 = Date.UTC(2026, 10, 26, 18), sl = (a, z) => ({ s: d0 + a * Hh, e: d0 + z * Hh });
  const setup = sl(0, 2), cer = sl(3, 3.5), rec = sl(4, 9), cerHour = sl(3, 4);
  const mk = (wet) => ({ B: { ms: [], models: Object.fromEntries(["gfs", "ecmwf", "nbm", "hrrr"].map((id) => [id, { wet: wet.includes(id) }])) },
    T: { timing: (md, ms, s0, e0) => ((e0 - s0) % Hh || s0 % Hh ? { status: "limited" } : md.wet && s0 >= rec.s ? { status: "wet", onset: s0 } : { status: "dry" }) } });
  const none = S.precipTimingIn(mk([]), [setup, cer, rec], setup.s, rec.e);
  eq([none.wet, none.dry, none.unread, none.limitedSpans.length], [0, 0, 4, 1], "half-hour slot, no source wet elsewhere: all 4 couldn't evaluate it (unread), none counted as dry");
  const mixed = S.precipTimingIn(mk(["gfs"]), [setup, cer, rec], setup.s, rec.e);
  eq([mixed.wet, mixed.dry, mixed.unread], [1, 0, 3], "mixed: 1 source wet in the reception, 3 couldn't evaluate the half-hour ceremony (not dry)");
  const hour = S.precipTimingIn(mk(["gfs", "ecmwf"]), [setup, cerHour, rec], setup.s, rec.e);
  eq([hour.wet, hour.dry, hour.unread], [2, 2, 0], "control: with an on-the-hour ceremony, the other 2 sources read every slot and predict no rain (dry)");
  const one = S.precipTimingIn(mk([]), [cer], cer.s, cer.e);
  eq([one.usable, one.unread], [0, 4], "a single 30-minute event: no source can evaluate it");
  /* wording: none can evaluate → guidance is limited for that window; mixed → the unread sources are named apart */
  const tOf = (p) => ({ show: p.wet, of: p.usable, spreadH: 0, first: null, unread: p.unread, limitedSpans: p.limitedSpans });
  const phases = [{ key: "setup", label: "Vendor setup", startMs: setup.s, endMs: setup.e }, { key: "event", label: "Outdoor ceremony", startMs: cer.s, endMs: cer.e }, { key: "event2", label: "Reception", startMs: rec.s, endMs: rec.e }];
  const brief = (p) => ({ phases, concerns: [{ key: "rain", timing: tOf(p) }] }), fmt = (m) => new Date(m).toISOString();
  ok(/^Limited guidance/.test(S.certainty(tOf(none)).word) && S.certainty(tOf(none)).level === null, "none can evaluate the slot: certainty says guidance is limited, not 'only 0 of 4'");
  ok(S.certainty(tOf(one)).word.startsWith("Limited guidance"), "single 30-minute event: guidance is limited");
  eq(S.certainty(tOf(mixed)).level, "low", "mixed: one source showing rain is still a low-confidence minority");
  const cNone = S.planChanges(brief(none), fmt).join(" "), cMixed = S.planChanges(brief(mixed), fmt).join(" "), cHour = S.planChanges(brief(hour), fmt).join(" ");
  ok(/Model guidance is limited for the Outdoor ceremony slot/.test(cNone) && !/0 of 4/.test(cNone), "none can evaluate: 'guidance is limited for the Outdoor ceremony slot', never '0 of 4 model sources'");
  ok(/Rain is in only 1 of 4 model sources; 3 couldn't evaluate the Outdoor ceremony slot/.test(cMixed) && /not counted as dry/.test(cMixed), "mixed: sources that couldn't evaluate the slot are named apart from the count");
  eq(S.planChanges(brief(hour), fmt).filter((x) => /model sources/.test(x)), [], "control: 2 of 4 wet is not a minority, so no minority line; nothing about unread sources");
  ok(!/couldn't evaluate|guidance is limited/i.test(cHour), "control: on-the-hour slots never mention limited guidance"); }
/* what could change: the early end of the spread is named, nothing invented */
const changes = S.planChanges(b, (m) => C.time.toLocal(m, TZ));
ok(changes.some((t) => /early end/.test(t)), "early-arrival consequence listed");
/* guidance age: a source whose metadata stopped updating is 'unknown', not 'late' */
const ages = S.guidanceAge(ctx, {});
eq(ages.find((a) => a.id === "a").late, false, "a 5-h-old 6-hourly run is on time");
eq(ages.find((a) => a.id === "b").unknown, true, "metadata thousands of hours old is reported as unknown");
eq(ages.find((a) => a.id === "b").late, false, "…and not as a late run");
/* check-again: model publication time comes from metadata; lead-time checkpoints only in the future */
const checks = S.checkAgain(ctx, b, {});
ok(checks.every((c) => c.at > now), "every check time is in the future");
ok(checks.every((c, i) => !i || checks[i - 1].at <= c.at), "check times are in order");
/* the operational check: 30 min before gates when there is a Gates time, else before the main slot or the start; from
   the schedule and the clock only (synthetic schedules; times in America/New_York) */
{
  const D = "2026-11-11", L = (h, m = 0) => `${D}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`, ctxAt = (t, m = meta) => S.context({ C, T, B, ws, rules: null, meta: m, now: t });
  const op = (ev, t, m) => { const c = ctxAt(t, m); return S.opCheck(c, S.eventBrief(c, { id: "x", name: "x", tz: TZ, loc: { lat: 39.1, lon: -84.5 }, ...ev })); };
  const clockAt = (h, m = 0) => C.time.toUtc(L(h, m), TZ);
  /* Bill's example: setup noon, gates 4:30 PM, show 5 PM */
  const bill = { times: { setup: L(12), gates: L(16, 30), start: L(17), end: L(22) } };
  const b1 = op(bill, clockAt(10));
  eq([b1.state, b1.what, b1.at, b1.opens], ["upcoming", "Before gates open", clockAt(16), "Gates open"], "Bill: 4:00 PM, 30 minutes before gates open at 4:30 PM, not before the 5 PM start");
  /* the same schedule in two browsers with different model metadata: the same operational check */
  const otherMeta = { a: { lastRunInit: new Date(now - 2 * H).toISOString(), lastRunAvailable: new Date(now - 0.5 * H).toISOString(), updateIntervalH: 1 } };
  eq(op(bill, clockAt(10), otherMeta), b1, "Bill and Michael: same event and schedule, different forecast updates, same operational check");
  /* missed checkpoint: past 4:00 PM with gates still closed -> check now; once gates open -> underway */
  eq(op(bill, clockAt(16, 10)).state, "now", "4:10 PM, gates still closed: check now");
  eq(op(bill, clockAt(16, 30)).state, "underway", "gates open at 4:30 PM: the checkpoint gives way to live monitoring");
  /* no gates: a single-window reception and a custom ceremony slot, by their own names */
  const rec = op({ times: { start: L(18), end: L(22) }, slots: [{ id: "s1", name: "Reception", start: L(18), end: L(22) }] }, clockAt(10));
  eq([rec.what, rec.at, rec.opens], ["Before Reception", clockAt(17, 30), "Reception starts"], "single-window reception: Before Reception at 5:30 PM");
  const plain = op({ times: { start: L(18), end: L(22) } }, clockAt(10));
  eq([plain.what, plain.at], ["Before the event starts", clockAt(17, 30)], "a plain start with no gates: Before the event starts");
  const cer = op({ times: { start: L(15), end: L(22) }, slots: [{ id: "s1", name: "Setup", start: L(13), end: L(15) }, { id: "s2", name: "Outdoor ceremony", start: L(16), end: L(17), main: true }, { id: "s3", name: "Reception", start: L(17), end: L(22) }] }, clockAt(10));
  eq([cer.what, cer.at, cer.gates], ["Before Outdoor ceremony", clockAt(15, 30), false], "custom main slot: Before Outdoor ceremony at 3:30 PM");
  const slotGates = op({ times: { start: L(13), end: L(22) }, slots: [{ id: "s1", name: "Setup", start: L(13), end: L(16) }, { id: "s2", name: "Gates", start: L(16), end: L(17) }, { id: "s3", name: "Outdoor ceremony", start: L(17), end: L(22), main: true }] }, clockAt(10));
  eq([slotGates.what, slotGates.at], ["Before gates open", clockAt(15, 30)], "a slot named Gates counts as the saved Gates time");
  /* the check-again list carries the same operational checkpoint and no "Before gates / start" */
  const c1 = ctxAt(clockAt(10)), list = S.checkAgain(c1, S.eventBrief(c1, { id: "x", name: "x", tz: TZ, loc: { lat: 39.1, lon: -84.5 }, ...bill }), {});
  ok(list.some((x) => x.op && x.at === clockAt(16) && x.what === "Before gates open") && !list.some((x) => /gates \/ start/.test(x.what)), "check-again list: Before gates open at 4:00 PM");
}
/* sample event opens without any account or saved data; the picker prefers the active evening */
const s1 = S.sampleEvent(C, now, TZ, 1); eq(C.event.validate(s1), [], "sample event is valid");
eq(s1.times.start.slice(0, 10), "2026-11-11", "sample defaults to tomorrow");
eq(S.pickSample(ctx, C, TZ).times.start.slice(0, 10), "2026-11-11", "picker chooses the evening with rain");
/* wedding sample (?sample=wedding): the coming Saturday, inside the 7-day guidance; a Saturday rolls to Sunday */
{
  const noonOn = (d) => Date.parse(`${d}T17:00:00Z`); // noon EST
  [["2026-11-10", "2026-11-14"], ["2026-11-13", "2026-11-14"], ["2026-11-14", "2026-11-15"], ["2026-11-15", "2026-11-21"], ["2026-12-21", "2026-12-26"]].forEach(([today, want]) => {
    const w = S.weddingSample(C, noonOn(today), TZ);
    eq(w.times.start, `${want}T13:00`, `wedding sample from ${today}: ${want}`);
    eq(C.event.validate(w), [], `wedding sample from ${today} is valid`);
  });
  const w = S.weddingSample(C, noonOn("2026-12-21"), TZ);
  eq([w.sample, w.picked, w.kind, w.loc.name, w.slots.map((x) => x.name).join("/"), w.slots.filter((x) => x.main).map((x) => x.name)[0]],
    [true, true, "wedding", "Ault Park, Cincinnati, OH", "Vendor setup/Outdoor ceremony/Reception", "Outdoor ceremony"], "wedding sample: public park, wedding slots, ceremony leads");
  const link = S.eventFromParam(S.eventToParam(w), C);
  eq([link.slots.length, link.kind, link.limits.rain], [3, "wedding", 0.1], "wedding sample survives a share link");
}
/* festival sample (?sample=festival): load-in the day before, Gates + Show on two public days (day 1 past midnight),
   next-morning teardown; four briefing days; overnight gaps unscheduled; everything inside the 7-day guidance */
{
  const DY = require("../assets/event-days.js");
  const noonOn = (d) => Date.parse(`${d}T17:00:00Z`);
  // today -> first public day: Saturday when 2-4 days ahead, otherwise three days out
  [["2026-12-22", "2026-12-26"], ["2026-12-24", "2026-12-26"], ["2026-12-25", "2026-12-28"], ["2026-12-26", "2026-12-29"], ["2026-12-27", "2026-12-30"]].forEach(([today, d1]) => {
    const f = S.festivalSample(C, noonOn(today), TZ), last = f.slots[f.slots.length - 1].end.slice(0, 10);
    eq(f.slots[1].start, `${d1}T11:00`, `festival sample from ${today}: first public day ${d1}`);
    eq(C.event.validate(f), [], `festival sample from ${today} is valid`);
    ok((Date.parse(last) - Date.parse(today)) / 864e5 <= 6, `festival sample from ${today}: teardown within 6 days`);
  });
  const f = S.festivalSample(C, noonOn("2026-12-22"), TZ), days = DY.days(C, f);
  eq(days.map((d) => d.date), ["2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28"], "festival: load-in, two public days, teardown");
  eq(DY.pieces(C, f).filter((p) => p.date === "2026-12-26").map((p) => p.name), ["Gates", "Show"], "festival day 1: Gates then Show (past midnight)");
  eq(f.slots[2].end, "2026-12-27T01:00", "festival day 1 finishes overnight");
  const sched = C.event.slotList({ ...f, slots: C.event.slotsOf(f) }).reduce((h, x) => h + (x.endMs - x.startMs) / 36e5, 0);
  eq(sched, 10 + 1 + 13 + 1 + 10 + 6, "festival: only scheduled hours (41 h of 78) count; the overnight gaps are not scheduled");
  eq([f.loc.name, f.kind, f.limits.rain], ["Washington Park, Cincinnati, OH", "festival", 0.3], "festival sample: public park, festival limits");
  const link = S.eventFromParam(S.eventToParam(f), C);
  eq([link.slots.length, link.slots.map((x) => x[0] || x.name).join("/")], [6, "Load-in/Gates/Show/Gates/Show/Teardown"], "festival sample survives a share link");
  eq(Object.keys(S.SAMPLES).sort(), ["festival", "overnight", "wedding"], "sample kinds offered by ?sample=");
}
/* overnight sample (?sample=overnight): setup, one public night past midnight, next-morning teardown; two briefing days;
   the overnight gap unscheduled; everything inside the 7-day guidance */
{
  const DY = require("../assets/event-days.js");
  const noonOn = (d) => Date.parse(`${d}T17:00:00Z`);
  // today -> the public night: Saturday when 2-5 days ahead, otherwise three days out
  [["2026-12-21", "2026-12-26"], ["2026-12-24", "2026-12-26"], ["2026-12-25", "2026-12-28"], ["2026-12-26", "2026-12-29"], ["2026-12-27", "2026-12-30"], ["2026-12-28", "2027-01-02"]].forEach(([today, d1]) => {
    const n = S.overnightSample(C, noonOn(today), TZ), last = n.slots[n.slots.length - 1].end.slice(0, 10);
    eq(n.slots[1].start, `${d1}T19:00`, `overnight sample from ${today}: the public night is ${d1}`);
    eq(C.event.validate(n), [], `overnight sample from ${today} is valid`);
    ok((Date.parse(last) - Date.parse(today)) / 864e5 <= 6, `overnight sample from ${today}: teardown within 6 days`);
  });
  const n = S.overnightSample(C, noonOn("2026-12-24"), TZ), days = DY.days(C, n);
  eq(days.map((d) => d.date), ["2026-12-26", "2026-12-27"], "overnight: the party night, then the teardown day");
  eq(DY.pieces(C, n).filter((p) => p.date === "2026-12-26").map((p) => p.name), ["Setup", "Block party"], "overnight night: setup, then the party (past midnight)");
  eq([n.slots[1].end, n.slots[1].main, n.slots[2].phase], ["2026-12-27T01:00", true, "teardown"], "the party ends at 1 AM and leads; teardown the next morning");
  const sched = C.event.slotList({ ...n, slots: C.event.slotsOf(n) }).reduce((h, x) => h + (x.endMs - x.startMs) / 36e5, 0);
  eq(sched, 4 + 6 + 4, "overnight: only scheduled hours (14 h of 22) count; the gap before teardown is not scheduled");
  eq([n.loc.name, n.kind, n.limits.rain], ["Fountain Square, Cincinnati, OH", "festival", 0.3], "overnight sample: public plaza, festival limits");
  const link = S.eventFromParam(S.eventToParam(n), C);
  eq([link.slots.length, link.slots.map((x) => x[0] || x.name).join("/")], [3, "Setup/Block party/Teardown"], "overnight sample survives a share link");
}
/* disagreement: the quick read reports split timing */
const d = S.disagreement(ctx, at(1, 12), at(2, 0));
eq(d.precip.wet, 3, "all three sources wet"); eq(d.timing.level, "some", "3-hour onset spread is 'some disagreement'");
/* strongest signal first; decision sentence */
const sig = S.signals(ctx, at(1, 12), at(2, 0), (m) => C.time.toLocal(m, TZ).slice(11, 16));
eq(sig[0].key, "timing", "the 3-hour onset spread is the strongest signal");
eq(sig[0].title, "Rain onset differs by 3 hours", "plain-language strongest signal");
ok(sig.some((x) => x.title === "All 3 sources show rain"), "precipitation agreement worded by count");
eq(S.decision(b).text, "Plan for rain for most of the event.", "decision: rain from 6 PM through the end of a 5–10 PM event covers most of it");
const late = { ...b, top: { ...b.top, from: at(1, 20), to: at(2, 0) } };
eq(S.decision(late).text, "Plan for rain late in the event.", "decision: rain from 8 PM in a 5–10 PM event is late");
const setupOnly = { ...b, top: { ...b.top, level: 1, phases: ["Setup"], from: at(1, 13), to: at(1, 15) } };
eq(S.decision(setupOnly).text, "Watch for rain during setup.", "decision: a watch-level setup-only concern");
eq(S.decision({ top: null, phases: [] }).text, "No weather concern for this event right now.", "quiet decision");
/* markets: tuned blend inside the Cincinnati DMA; HRRR map inside the Tri-State crop */
eq(S.market(39.0446, -84.6723), { tuned: true, map: true }, "CVG: tuned blend and map");
eq(S.market(39.7684, -86.1581), { tuned: false, map: true }, "Indianapolis: default blend, inside the map");
eq(S.market(39.7392, -104.9903), { tuned: false, map: false }, "Denver: default blend, no map");
/* a Denver event crossing midnight keeps the venue's clock */
const den = { id: "d", name: "Late show", loc: { name: "Red Rocks", lat: 39.6654, lon: -105.2057 }, tz: "America/Denver", times: { setup: "2026-11-12T17:00", start: "2026-11-12T20:00", end: "2026-11-13T01:00", teardown: "2026-11-13T02:30" } };
eq(C.event.validate(den), [], "overnight Denver event is valid");
const dw = C.event.windows(den), dEv = dw.find((w) => w.key === "event");
eq(dEv.startMs, Date.UTC(2026, 10, 13, 3), "8 PM MST is 03Z");
eq(dEv.endMs, Date.UTC(2026, 10, 13, 8), "1 AM MST the next day is 08Z");
eq(dw.find((w) => w.key === "teardown").endLocal.slice(0, 16), "2026-11-13T02:30", "teardown ends 2:30 AM local, after midnight");
/* events travel in links */
const back = S.eventFromParam(S.eventToParam(den), C);
eq([back.tz, back.times.end, back.loc.name], ["America/Denver", "2026-11-13T01:00", "Red Rocks"], "event survives a link round trip");
eq(S.eventFromParam("{not json", C), null, "a broken link is ignored");
{ const noG = S.eventFromParam(JSON.stringify({ n: "No limit", v: den.loc, z: den.tz, t: den.times }), C), withG = S.eventFromParam(S.eventToParam({ ...den, gust: 30 }), C);
  eq([noG.gust, noG.gustStd, withG.gust, withG.gustStd], [25, true, 30, undefined], "a link without a gust limit uses the 25 mph standard, flagged; a shared limit is kept as the venue's");
  eq(S.eventFromParam(S.eventToParam(noG), C).gustStd, true, "the standard stays flagged through another link round trip"); }
const s2 = S.sampleEvent(C, now, "America/Denver", 1, { name: "Denver, CO", lat: 39.74, lon: -104.98 });
eq([s2.loc.name, s2.tz, C.event.validate(s2).length], ["Denver, CO", "America/Denver", 0], "sample event at another city uses its venue and time zone");

/* ---------- readiness: pending, partly covered and ready events (guidance reaches 85 h ahead here) ---------- */
{
  const lead = ms[ms.length - 1] - now, mkEv = (day, t) => ({ id: "r", name: "Match, Test; FC", loc: { name: "TQL Stadium", lat: 39.11, lon: -84.52 }, tz: TZ, times: t });
  const far = mkEv(0, { setup: "2026-11-20T15:00", gates: "2026-11-20T18:00", start: "2026-11-20T19:30", end: "2026-11-20T21:30", teardown: "2026-11-20T23:30" });
  const bf = S.eventBrief(ctx, far), rf = S.readiness(bf, ctx);
  eq(rf.state, "pending", "an event weeks out is pending");
  eq([rf.firstAt, rf.readyAt], [C.time.toUtc("2026-11-20T15:00", TZ) - lead, C.time.toUtc("2026-11-20T23:30", TZ) - lead], "reminder times follow the guidance's actual reach: setup and teardown come into range one lead time before they happen");
  eq(rf.all, "setup, gates, the event and teardown", "pending message names every phase");
  ok(!S.planChanges(bf, String).some((x) => /planning threshold/.test(x)), "no 'no phase reaches a planning threshold' while coverage is missing");
  const edge = mkEv(0, { setup: "2026-11-13T18:00", gates: "2026-11-13T21:00", start: "2026-11-13T22:00", end: "2026-11-13T23:30", teardown: "2026-11-14T01:00" });
  const be = S.eventBrief(ctx, edge), re = S.readiness(be, ctx);
  eq([re.state, re.covered, re.partly, re.pending], ["partial", ["setup", "gates"], ["event"], ["teardown"]], "an event at the edge of the guidance is partly covered, phase by phase");
  eq(re.line, "Setup and gates covered · the event partly covered · teardown pending", "coverage says exactly what the guidance reaches");
  eq(re.readyAt, C.time.toUtc("2026-11-14T01:00", TZ) - lead, "full briefing expected when guidance reaches the end of teardown");
  const near = mkEv(0, { setup: "2026-11-11T15:00", gates: "2026-11-11T18:00", start: "2026-11-11T19:30", end: "2026-11-11T21:30", teardown: "2026-11-11T23:30" });
  const rn = S.readiness(S.eventBrief(ctx, near), ctx);
  eq([rn.state, rn.readyAt, rn.line], ["ready", null, "Setup, gates, the event and teardown covered"], "a covered event is ready, with no reminder");
  const rem = S.reminder(far, rf.readyAt, "https://example.test/event-beta.html?e=1");
  ok(/BEGIN:VALARM/.test(rem.ics) && /SUMMARY:Weather briefing ready: Match\\, Test\\; FC/.test(rem.ics) && /URL:https:\/\/example\.test/.test(rem.ics), "calendar reminder: alarm, escaped title, link back");
  ok(new URL(rem.google).searchParams.get("dates").startsWith(new Date(rf.readyAt).toISOString().replace(/[-:]/g, "").slice(0, 13)), "Google Calendar reminder at the ready time");
}
console.log(`ok - ${n} beta story checks passed`);

/* share links: exact times across a fall-back night; older links without "f" still open */
{
  const S2 = require("../assets/beta-story.js"), C2 = require("../assets/ops-core.js"), assert2 = require("assert");
  const ev = { name: "Fall-back night", loc: { name: "TQL Stadium", lat: 39.11, lon: -84.52 }, tz: "America/New_York", times: { setup: "2027-11-07T00:30", start: "2027-11-07T01:30", end: "2027-11-07T03:00" }, fold: { start: 1 }, gust: 25 };
  const back = S2.eventFromParam(S2.eventToParam(ev), C2), w = (e) => JSON.stringify(C2.event.windows(e).map((x) => [x.key, x.startMs, x.endMs]));
  assert2.deepStrictEqual(Object.keys(JSON.parse(S2.eventToParam(ev))), ["n", "v", "z", "t", "g", "f"], "a link carries only the event, plus the fall-back choice");
  assert2.strictEqual(w(back), w(ev), "the second 1:30 AM survives the link");
  assert2.ok(!("f" in JSON.parse(S2.eventToParam({ ...ev, times: { start: "2027-11-20T19:30", end: "2027-11-20T21:30" }, fold: {} }))), "no fall-back field for an ordinary night");
  assert2.ok(S2.eventFromParam(JSON.stringify({ n: "Old", v: ev.loc, z: ev.tz, t: { start: "2027-11-20T19:30", end: "2027-11-20T21:30" }, g: 25 }), C2), "a link made before the field existed still opens");
  assert2.strictEqual(S2.eventFromParam(JSON.stringify({ n: "Bad", v: ev.loc, z: ev.tz, t: ev.times, g: 25, f: { start: 7, nope: 1 } }), C2), null, "an invalid fall-back value is ignored, and the ambiguous time is then refused as before");
  console.log("ok - share link checks passed");
}
