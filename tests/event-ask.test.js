/* Ask Forecast Ops (assets/event-ask.js): question matching, slot names, "which day?", warnings first, unchecked alerts,
   and questions it can't answer. Synthetic schedules; the full answers run on the real engines in
   tools/event-ask-check.js. */
"use strict";
const assert = require("assert"), A = require("../assets/event-ask.js");
let n = 0; const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; }, ok = (c, m) => { assert(c, m); n++; };
const I = (q) => A.intent(q);
eq(I("How much rain during the event?"), "rain-amount", "amount");
eq(I("How wet will it be?"), "rain-amount", "ordinary phrasing: how wet");
eq(I("When will rain likely arrive?"), "rain-timing", "timing");
eq(I("Is it going to rain before gates?"), "rain-timing", "before gates");
eq(I("Will it rain during the ceremony?"), "rain-timing", "slot");
eq(I("Will wind be a problem?"), "wind", "wind");
eq(I("Should I move the wedding indoors?"), "decision", "move indoors");
eq(I("Do we need the tent?"), "decision", "tent");
eq(I("Is it safe with lightning around?"), "safety", "safety first, never a decision");
eq(I("What should I wear?"), null, "out of scope, even with 'should I'");
const T = (h) => Date.UTC(2026, 10, 26, h + 5), ph = [{ key: "s1", label: "Vendor setup", startMs: T(13), endMs: T(15) }, { key: "event", label: "Outdoor ceremony", startMs: T(16), endMs: T(16.5) }, { key: "s3", label: "Reception", startMs: T(17), endMs: T(22) }];
eq(A.slotsNamed("Will it rain during the ceremony?", ph).map((p) => p.label), ["Outdoor ceremony"], "a distinctive word names the slot");
eq(A.slotsNamed("rain between the setup and the ceremony", ph).map((p) => p.label), ["Vendor setup", "Outdoor ceremony"], "two slots for a gap question");
eq(A.slotsNamed("How much rain?", ph), [], "no slot named");
/* All days of a multi-day event, a slot name on two days: ask which day, without a number */
const dup = [{ key: "a", label: "Ceremony", startMs: T(16), endMs: T(17) }, { key: "b", label: "Ceremony", startMs: T(16) + 86400e3, endMs: T(17) + 86400e3 }];
const w = A.answer("Will it rain during the ceremony?", { b: { phases: dup, concerns: [] }, multiDayAll: true, tz: "America/New_York", alerts: [] });
eq(w.kind, "which-day", "the same slot on two days: which day?"); ok(!/\d+(\.\d+)? in|\d+%/.test(w.lead), "no forecast number before the day is known"); eq(w.ask.length, 2, "both days offered");
/* an active warning goes first; a failed alert check is said; an unknown question suggests what it can answer */
const sx = { b: { phases: ph, concerns: [] }, tz: "America/New_York", ev: { loc: { lat: 39.1, lon: -84.5 } }, alerts: [{ event: "Flash Flood Warning", ends: "2026-11-26T20:00:00Z" }, { event: "Wind Advisory" }], alertsAvailable: true, lightning: "Low" };
const s1 = A.answer("Is it safe with lightning?", sx);
eq(s1.warning.map((x) => x.event), ["Flash Flood Warning"], "warnings (not advisories) lead the answer"); ok(/^https:\/\/forecast\.weather\.gov\/MapClick\.php\?lat=39\.1&lon=-84\.5$/.test(s1.warning[0].url), "bulletin link for the venue");
ok(/can't give an all-clear/.test(s1.why) && /forecast potential, not detected lightning/.test(s1.why), "safety: no all-clear, forecast is not detection");
const s2 = A.answer("Is it safe with lightning?", { ...sx, alerts: [], alertsAvailable: false });
ok(/Official alerts could not be checked just now/.test(s2.why) && !s2.warning, "a failed alert check is said, never read as no alerts");
const f = A.answer("What should I wear?", sx);
eq(f.kind, "fallback", "out of scope"); eq(f.suggest, A.SUGGEST, "it suggests the questions it can answer");
eq(A.answer("   ", sx), null, "an empty question gets no answer");
eq(I("What should we watch for?"), "priorities", "planning priorities are their own question");
eq(I("What should I wear?"), null, "priorities need 'watch'; other 'should I' questions stay out of scope");
const hello = A.answer("Hey Neil!", sx);
eq(hello.kind, "greeting", "friendly greeting");
ok(/^Hi, I’m Neil!/.test(hello.lead), "the greeting introduces Neil by name");
ok(A.html(hello, sx.tz).indexOf("Flash Flood Warning") < A.html(hello, sx.tz).indexOf("Hi, I’m Neil"), "official warning stays above friendly text");
for (const q of ["What's your name?", "what is your name", "Who are you?", "What do I call you?", "Are you Neil?", "who am I talking to"]) { const a = A.answer(q, sx); eq(a.kind, "name", `"${q}" asks the helper's name`); ok(/^I’m Neil,/.test(a.lead), `"${q}": the answer is Neil`); }
ok(A.html(A.answer("What's your name?", sx), sx.tz).indexOf("Flash Flood Warning") < A.html(A.answer("What's your name?", sx), sx.tz).indexOf("I’m Neil"), "the name answer also keeps the official warning above it");
ok(I("What is the name of the storm?") !== "name", "a weather question that mentions a name is not the name question");
eq(A.answer("Thanks Neil", sx).kind, "thanks", "thanks gets a short reply");
const priorities = A.answer("What should I watch?", { ...sx, b: { coverage: "partial", concerns: [{ label: "Gusts", phases: ["Setup"], why: "Gusts reach the venue limit." }] }, op: { state: "upcoming", at: T(13) } });
ok(/Gusts during setup/.test(priorities.lead) && /Some scheduled hours/.test(priorities.why) && /Next weather check/.test(priorities.why), "priorities use briefing concerns, coverage and next weather check");
ok(/enough forecast coverage/.test(A.answer("What should I watch?", sx).lead), "missing priorities and coverage are never an all-clear");
ok(/^Peak gust near 31 mph\. Next weather check/.test(A.answer("What should I watch?", { ...sx, b: { coverage: "full", concerns: [{ label: "Wind", phases: [], why: "Peak gust near 31 mph" }] }, op: { state: "upcoming", at: T(13) } }).why), "a concern reason without a period still reads as its own sentence");
eq(A.SUGGEST[0], "What should I watch?", "the first suggestion asks for priorities");
ok(/<svg class="ask-mascot"/.test(A.MASCOT) && !/animate/.test(A.MASCOT), "the mascot is a still inline SVG");
/* the weather buddies: five originals with default names; a planner's name never carries markup */
ok(Object.keys(A.BUDDIES).join(",") === "cloud,bolt,drop,flake,tornado" && Object.values(A.BUDDIES).map((b) => b.name).join(",") === "Neil,Carl,Larry,Fran,Gus", "five buddies: Neil the cloud, Carl the bolt, Larry the drop, Fran the snowflake, Gus the tornado");
ok(Object.keys(A.BUDDIES).every((k) => /^<svg class="ask-mascot"/.test(A.buddyArt(k)) && !/animate|<script/i.test(A.buddyArt(k))), "every buddy is a still inline SVG");
ok(A.cleanName("  Twister <b>Tess</b>  ") === "Twister bTess/b" && A.cleanName("x".repeat(40)).length === 20 && A.cleanName("") === "", "names are trimmed, capped at 20 characters and carry no markup");
/* ---------- regressions from review (synthetic hours; the real Core.event.covers, a summing stand-in for the blend) ---------- */
const Core = require("../assets/ops-core.js"), H = 3600e3, tz = "America/New_York", U = (h) => Date.UTC(2026, 10, 26, 5) + h * H;
const wed = [{ key: "s1", label: "Vendor setup", startMs: U(13), endMs: U(15) }, { key: "event", label: "Outdoor ceremony", startMs: U(16), endMs: U(16.5) }, { key: "s3", label: "Reception", startMs: U(17), endMs: U(22) }];
const Cx = { event: Core.event, blend: { windowRow: (B, ws, idx, acc) => ({ qpf: acc.reduce((t, i) => t + B.q[i], 0), qpfR: null }) } };
/* hours ending at each label from 12 PM to 10 PM; o: { [label hour]: { qpf, pop } } overrides, null = not in the guidance */
function mk(o = {}) { const hrs = [], q = []; for (let k = 12; k <= 22; k++) { const v = { qpf: 0, pop: 10, ...(o[k] || {}) }; q.push(v.qpf); hrs.push({ ms: U(k), i: hrs.length, state: "ok", temp: 60, gust: v.gust ?? 12, qpf: v.qpf, pop: v.pop }); } return { hrs, q }; }
function X(phases, o, extra = {}) { const { hrs, q } = mk(o), spans = phases.map((p) => ({ s: p.startMs, e: p.endMs }));
  return { C: Cx, S: { precipTimingIn: () => ({}) }, ctx: { B: { q } }, b: { custom: true, phases, spans, all: { startMs: phases[0].startMs, endMs: phases[phases.length - 1].endMs, spans, gaps: 1 }, concerns: [], coverage: "full" }, V: { hrs, totals: { qpf: q.reduce((t, x) => t + (x || 0), 0), gap: 0 } }, tz, alerts: [], ...extra }; }
const DRY = /No measurable rain|isn.t expected|Little or no rain|\b0%/;
/* 1. an hour with other guidance but no rain amount or chance is never read as dry; each missing value is named */
{ const x = X(wed, { 17: { qpf: null, pop: null }, 16: { pop: null } });
  const a = A.answer("Will it rain during the ceremony?", x), m = A.answer("How much rain during the ceremony?", x), e = A.answer("How much rain during the event?", x), d = A.answer("Should we move the ceremony indoors?", x);
  ok(!DRY.test(a.lead + a.why) && /Rain amount and rain chance aren't available for 4–5 PM\./.test(a.lead), `ceremony without rain values: not dry (${a.lead})`);
  ok(!DRY.test(m.lead + m.why) && /can't give a rain amount for Outdoor ceremony yet/.test(m.lead), `ceremony amount without a rain amount: says so (${m.lead})`);
  ok(!DRY.test(e.lead) && /Rain amount and rain chance aren't available for 4–5 PM\./.test(e.why), `event amount: the unavailable hours are named (${e.lead} ${e.why})`);
  eq(d.kind, "decision"); ok(/can't make a call/.test(d.lead), "no recommendation without rain values");
  const x2 = X(wed, { 17: { qpf: 0.12, pop: null } }), c2 = A.answer("Will it rain during the ceremony?", x2);
  ok(/about 0\.12 in/.test(c2.lead) && !/\d+% in the likeliest/.test(c2.lead) && /rain chance isn't available for 4–5 PM/i.test(c2.why), `amount without a chance: amount given, chance named as unavailable, never 0% (${c2.lead} ${c2.why})`);
  const x3 = X(wed, { 17: { qpf: null, pop: 70 } }), c3 = A.answer("Will it rain during the ceremony?", x3);
  ok(/up to 70%/.test(c3.lead) && !/about \d/.test(c3.lead) && /Rain amount isn't available for 4–5 PM/.test(c3.why), `chance without an amount: the amount is named as unavailable (${c3.lead} ${c3.why})`); }
/* 2. "before gates" says whether the hours are scheduled: scheduled setup counts; a gap does not */
{ const g = (setupEnd) => [{ key: "s1", label: "Setup", startMs: U(13), endMs: U(setupEnd) }, { key: "s2", label: "Gates", startMs: U(16), endMs: U(16.5) }, { key: "event", label: "Show", startMs: U(17), endMs: U(21) }];
  const full = A.answer("Is it going to rain before gates?", X(g(16)));
  ok(/before gates open, during setup \(1–4 PM\)/.test(full.lead) && /part of your schedule \(setup\) and count in the event totals/.test(full.why) && !/outside|not in the event totals/.test(full.why), `setup up to gates: scheduled (${full.lead} ${full.why})`);
  const mixed = A.answer("Is it going to rain before gates?", X(g(15)));
  ok(!/during setup/.test(mixed.lead) && /1–3 PM is during setup and counts in the event totals; 3–4 PM is outside your slots and is not counted/.test(mixed.why), `setup, then a gap before gates: each part labelled (${mixed.lead} ${mixed.why})`); }
/* 3. the warning link says what it opens: the bulletin when the alert carries one, otherwise the venue's NWS forecast */
{ const base = { ...sx, alerts: [{ event: "Flash Flood Warning", ends: "2026-11-26T20:00:00Z" }] };
  const noUrl = A.answer("Is it safe?", base), withUrl = A.answer("Is it safe?", { ...base, alerts: [{ event: "Flash Flood Warning", url: "https://api.weather.gov/alerts/urn:oid:sample" }] }), noLoc = A.answer("Is it safe?", { ...base, ev: null });
  eq(noUrl.warning[0].label, "NWS forecast for this venue", "fallback link labelled as the venue forecast");
  ok(/>NWS forecast for this venue ↗</.test(A.html(noUrl, tz)) && !/NWS bulletin/.test(A.html(noUrl, tz)), "the rendered fallback link never says bulletin");
  eq([withUrl.warning[0].label, withUrl.warning[0].url], ["NWS bulletin", "https://api.weather.gov/alerts/urn:oid:sample"], "the alert's own link is the bulletin");
  eq(noLoc.warning[0].label, "weather.gov", "no venue: weather.gov, labelled as such"); }
{
  const phases = [{ key: "setup", label: "Setup", startMs: U(9), endMs: U(11.5) }, { key: "event", label: "Event", startMs: U(13), endMs: U(17) }];
  const g = (hour, dur, value) => ({ validTime: `${new Date(U(hour)).toISOString()}/PT${dur}H`, value });
  const nw = { parts: { grid: { properties: { probabilityOfThunder: { values: [g(9, 3, 90), g(12, 3, 20), g(15, 1, 0), g(16, 1, null)] } } } } };
  const x = { ...sx, b: { phases }, C: Core, ctx: { nws: nw }, tz };
  const a = A.answer("Could there be lightning during the game?", x);
  eq(a.forecast, [{ time: "12–3 PM", value: "20%" }, { time: "3–4 PM", value: "0%" }], "game odds preserve the source interval and verified zero; setup and missing values are excluded");
  ok(/Some scheduled hours have no NWS thunder probability/.test(a.why), "partial coverage is called out");
  ok(/no live strike feed/.test(a.observed) && a.links.some((l) => l.href === '#opsHandoff'), "the forecast has a separate observed status and live monitoring link");
  ok(A.html(a, tz).indexOf("Flash Flood Warning") < A.html(a, tz).indexOf("NWS thunder chance"), "the active warning still comes first");
  const missing = A.answer("Could there be lightning during the game?", { ...x, ctx: {} });
  ok(!missing.forecast.length && /No NWS thunder probabilities/.test(missing.lead), "missing grids give no fabricated odds");
  eq(A.answer("Lightning this weekend?", { ...x, multiDayAll: true }).kind, "which-day", "choose a day for a broad multi-day lightning question");
  /* the helper rounds NWS thunder chances as the Lightning potential chart does: nearest 5, "<5%" for a small real chance */
  const odd = A.answer("Could there be lightning during the game?", { ...x, ctx: { nws: { parts: { grid: { properties: { probabilityOfThunder: { values: [g(13, 1, 2), g(14, 1, 7), g(15, 1, 13), g(16, 1, 0)] } } } } } } });
  eq(odd.forecast.map((f) => f.value), ["<5%", "5%", "15%", "0%"], "thunder chances: <5% for a small chance, nearest 5 otherwise, a verified zero stays 0%");
  ok(!/\b0%/.test(A.answer("Will it rain during the ceremony?", X(wed, { 17: { qpf: 0.12, pop: 2 } })).lead), "a small rain chance reads <5%, never 0%");
}
/* ---------- "What if I move the ceremony from 4 to 5 PM?": read-only comparison (synthetic hours) ---------- */
{ for (const [q, k] of [["What if I move the ceremony from 4 to 5 PM?", "what-if"], ["What if we push the ceremony an hour later?", "what-if"], ["Move the reception to 6:30", "what-if"],
    ["What if the game started 30 minutes earlier?", "what-if"], ["Should I move the wedding indoors?", "decision"], ["Can we move it to the tent?", "decision"], ["How much rain in 2 hours?", "rain-amount"]]) eq(A.intent(q), k, `intent: ${q}`);
  /* the slot's hours through any window: a stand-in for HourlyModel.blendHours that serves the synthetic hours, and
     reports hours outside them as beyond the loaded guidance */
  const W = (o, extra = {}) => { const x = X(wed, o, extra); x.C = { ...x.C, time: Core.time, nws: Core.nws }; x.M = { blendHours: (C, B, ws, opts, list) => list.map((L) => x.V.hrs.find((h) => h.ms === L) || { ms: L, state: "beyond" }) }; x.thr = { gust: 25 }; return x; };
  const wx = W({ 17: { qpf: 0.12, pop: 70 } });
  const m = A.answer("What if I move the ceremony from 4 to 5 PM?", wx), r = (w) => Object.fromEntries(w.compare.rows.map((x) => [x.label, [x.now, x.moved]]));
  eq(m.kind, "what-if"); ok(/^Outdoor ceremony at 4–4:30 PM compared with 5–5:30 PM\. Your schedule isn't changed\.$/.test(m.lead), `side by side, schedule untouched (${m.lead})`);
  eq(m.compare.head, ["Now, 4–4:30 PM", "If moved, 5–5:30 PM"], "column heads name both windows");
  eq(r(m)["Rain chance, likeliest hour"], ["up to 70%", "up to 10%"], "rain chance now and moved");
  eq(r(m)["Rain amount"], ["0.12 in", "less than 0.01 in"], "rain amount now and moved");
  ok(/overlap Reception \(5–10 PM\)/.test(m.why), `the move's overlap with another slot is said (${m.why})`);
  ok(!/better|safer|recommend|should/i.test(m.lead + m.why), "a comparison, not a recommendation");
  eq(A.answer("What if we push the ceremony an hour later?", wx).compare.head, m.compare.head, "an hour later: the same comparison");
  eq(A.answer("What if I move the ceremony to 5?", wx).compare.head[1], "If moved, 5–5:30 PM", "no AM/PM: the reading nearest the slot's own start");
  eq(A.answer("What if the ceremony started 30 minutes earlier?", wx).compare.head[1], "If moved, 3:30–4 PM", "minutes earlier");
  /* missing values at the new time are "not available", never zero; a time beyond the loaded hours says so */
  const gap = A.answer("What if I move the ceremony to 5 PM?", W({ 18: { qpf: null, pop: null } }));
  eq(r(gap)["Rain chance, likeliest hour"][1], "not available"); eq(r(gap)["Rain amount"][1], "not available"); ok(/"not available" is not zero/.test(gap.why), "missing values named");
  const late = A.answer("What if I move the ceremony to 11 PM?", wx);
  ok(r(late)["Peak gust"][1] === "not available" && /outside the loaded forecast hours/.test(late.why), `beyond the loaded hours (${late.why})`);
  /* gusts against the venue limit, and NWS thunder chances from the grid intervals that overlap each window */
  const gx = W({ 18: { gust: 31 } }); gx.ctx.nws = { parts: { grid: { properties: { probabilityOfThunder: { values: [{ validTime: `${new Date(U(15)).toISOString()}/PT2H`, value: 60 }, { validTime: `${new Date(U(17)).toISOString()}/PT1H`, value: 20 }] } } } } };
  const g = A.answer("What if I move the ceremony to 5 PM?", gx);
  eq(r(g)["Peak gust"], ["up to 12 mph", "up to 31 mph (at or above your 25 mph limit)"], "gusts against the venue limit");
  eq(r(g)["NWS thunder chance"], ["up to 60%", "up to 20%"], "NWS thunder chance over each window");
  eq(r(m)["NWS thunder chance"], ["not available", "not available"], "no grid: not available");
  /* questions it can't place */
  ok(/What time would you move Outdoor ceremony to/.test(A.answer("What if I move the ceremony earlier?", wx).lead) || A.intent("What if I move the ceremony earlier?") !== "what-if", "no new time: asks for one");
  eq(A.answer("What if I move the ceremony to 4 PM?", wx).lead, "Outdoor ceremony already starts at 4 PM.", "same time: says so");
  const am = A.answer("What if we move it to 5 PM?", wx); ok(/Which part of your schedule/.test(am.lead), "no slot named among several: asks which");
  eq(A.answer("What if I move the ceremony to 5 PM?", { b: { phases: dup, concerns: [] }, multiDayAll: true, tz, alerts: [] }).kind, "which-day", "a slot on two days: which day?");
  /* the rendered answer: the warning first, then a real table */
  const h = A.html(A.answer("What if I move the ceremony to 5 PM?", { ...wx, alerts: [{ event: "Flash Flood Warning" }] }), tz);
  ok(h.indexOf("Flash Flood Warning") < h.indexOf("<table class=\"ask-compare\"") && /<th scope="col">If moved, 5–5:30 PM<\/th>/.test(h), "warning above the comparison table"); }
/* time windows: read on the event's day in the venue's zone; AM/PM follows the other end, or the event's hours */
{ const Core = require("../assets/ops-core.js"), tz = "America/New_York", s0 = Core.time.toUtc("2026-11-26T13:00", tz), e0 = Core.time.toUtc("2026-11-26T22:00", tz);
  const X = { C: Core, tz, b: { all: { startMs: s0, endMs: e0 } } }, W = (q) => { const w = A.windowIn(q, X); return w && [Core.time.toLocal(w.s, tz).slice(11, 16), Core.time.toLocal(w.e, tz).slice(11, 16)].join("-"); };
  eq(W("How much rain between 6p and 9p?"), "18:00-21:00", "6p-9p");
  eq(W("How much rain between 6 and 9?"), "18:00-21:00", "bare 6 and 9: both PM, the reading inside the event");
  eq(W("How windy from 5 to 8 pm?"), "17:00-20:00", "the PM carries to the start");
  eq(W("Rain from 11 to 2 pm?"), "11:00-14:00", "11 to 2 PM starts in the morning");
  eq(W("Will it rain after 7?"), "19:00-22:00", "after 7: to the end of the event");
  eq(W("Any rain before 3 pm?"), "13:00-15:00", "before 3 PM: from the start of the event");
  eq(W("How much rain in 2 hours?"), null, "a duration is not a window");
  eq(W("How much rain during the event?"), null, "no times named"); }
/* activities: a general question about the tee box or the pitching game reads the whole picture; an element question keeps its own answer */
eq(I("How will this impact the tee box?"), "activity", "golf, general");
eq(I("Will this impact the pitching game?"), "activity", "baseball, general");
eq(I("Is the stage okay tonight?"), "activity", "stage, general");
eq(I("Will rain affect the tee box?"), "rain-timing", "golf, but a rain question stays a rain question");
eq(I("Is it too windy for the stage?"), "wind", "stage, but a wind question stays a wind question");
eq(I("Should we move the ceremony inside?"), "decision", "the indoor call stays the decision answer");
eq([A.activityOf("tee box").key, A.activityOf("pitching").key, A.activityOf("the band").key, A.activityOf("the arch and chairs").key, A.activityOf("the reception")], ["golf", "ball", "stage", "ceremony", null], "activity words");
/* broader questions, each to the part of the briefing that holds its answer; typing slips still land */
for (const [q, k] of [["How cold will it be during the reception?", "temperature"], ["Do we need jackets?", "temperature"], ["Will it freeze tonight?", "temperature"],
  ["Any chance of snow?", "snow"], ["Will the walkways be icy?", "snow"], ["When is the best time for photos?", "best-time"], ["What's the forecast?", "summary"],
  ["Anything I should worry about?", "summary"], ["How sure are you about the rain timing?", "confidence"], ["When does the forecast update next?", "update"],
  ["When is sunset?", "daylight"], ["Any warnings?", "alerts"], ["Is there lightening risk?", "lightning-forecast"], ["Will it rian during the ceremony?", "rain-timing"],
  ["What's the tempature at 9 pm?", "temperature"], ["Watch for what?", null], ["What is the meaning of life?", null]]) eq(I(q), k, `"${q}" -> ${k}`);
console.log(`ok - ${n} ask checks passed`);
