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
ok(/<svg class="ask-mascot"/.test(A.MASCOT) && !/animate/.test(A.MASCOT), "the mascot is a still inline SVG");
console.log(`ok - ${n} ask checks passed`);
