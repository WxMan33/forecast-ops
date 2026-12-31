/* Event Manager daylight: the Almanac's NOAA calculation at the venue, venue-local dates, and the one schedule note.
   NOAA reference: tests/fixtures/almanac/noaa-solcalc-2026.html (NOAA GML's 2026 table, downtown Cincinnati,
   about 2 km from TQL Stadium). Event records here are synthetic. Run: node tests/event-daylight.test.js */
"use strict";
const assert = require("assert"), fs = require("fs"), path = require("path");
const A = require("../assets/almanac-core.js"), C = require("../assets/ops-core.js"), D = require("../assets/event-daylight.js");
let n = 0; const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; }, ok = (c, m) => { assert(c, m); n++; };
const tz = "America/New_York", TQL = { lat: 39.1113, lon: -84.5222 };
const day = (times, at = TQL, zone = tz, fold) => D.compute({ A, C, windows: C.event.windows({ tz: zone, times, fold }), lat: at.lat, lon: at.lon, tz: zone });
const times = (r) => r.shown.map((d) => [d.date, r.hm(d.rise), r.hm(d.set)]);

/* ---- the same numbers as NOAA's own table, through the Event Manager path (sunOn), on the review dates ---- */
{
  const html = fs.readFileSync(path.join(__dirname, "fixtures/almanac/noaa-solcalc-2026.html"), "utf8");
  const tables = html.split(/Sunrise Table|Sunset Table/).slice(1, 3).map((t) => t.split(/<tr/i).map((r) => [...r.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1].replace(/<[^>]+>/g, "").trim())).filter((r) => r.length >= 13 && /^\d+$/.test(r[0])));
  const noaa = (k, ymd) => tables[k].find((x) => +x[0] === +ymd.slice(8))[+ymd.slice(5, 7)];
  const pt = { lat: 39.124556, lon: -84.50386 }, hhmm = (ms) => C.time.toLocal(ms, tz).slice(11, 16);
  ["2026-11-26", "2026-11-21", "2026-11-01", "2026-10-31", "2026-03-08", "2026-03-07", "2026-12-31", "2026-06-21"].forEach((d) => {
    const s = D.sunOn(A, C, d, pt.lat, pt.lon, tz);
    eq([hhmm(s.rise), hhmm(s.set)], [noaa(0, d), noaa(1, d)], `${d}: sunrise and sunset equal NOAA's table`);
  });
  /* TQL Stadium is 0.018° west and 0.013° south of that point: the same minute on Thanksgiving */
  const t = D.sunOn(A, C, "2026-11-26", TQL.lat, TQL.lon, tz);
  eq([hhmm(t.rise), hhmm(t.set)], [noaa(0, "2026-11-26"), noaa(1, "2026-11-26")], "TQL Stadium, Nov 26: the same minute as NOAA's downtown table");
}

/* ---- Thanksgiving Day Race at TQL Stadium: the public 10K start (9:00 AM) with SAMPLE crew times (setup 5:00, gates 6:30, end 10:30, teardown 12:00 are placeholders, not confirmed race-day times) ---- */
const race = day({ setup: "2026-11-26T05:00", gates: "2026-11-26T06:30", start: "2026-11-26T09:00", end: "2026-11-26T10:30", teardown: "2026-11-26T12:00" });
eq(times(race), [["2026-11-26", "7:33 AM", "5:17 PM"]], "race: Thu Nov 26 sunrise 7:33 AM, sunset 5:17 PM");
eq([race.zone, race.note], ["EST", "Setup starts before sunrise (7:33 AM)."], "race: EST; setup starts before sunrise");
ok(/Daylight/.test(D.rowHtml(race)) && /Thu, Nov 26/.test(D.rowHtml(race)) && /data-sunrise="2026-11-26">7:33 AM/.test(D.rowHtml(race)) && /times EST/.test(D.rowHtml(race)), "race: the row has the Almanac's labels, the date, the times and the zone once");
eq(D.printLine(race).replace(/<[^>]+>/g, ""), "Daylight Thu, Nov 26: Sunrise 7:33 AM · Sunset 5:17 PM EST · Setup starts before sunrise (7:33 AM).", "race: one compact print line");

/* ---- a daytime match: no note ---- */
const noon = day({ setup: "2026-11-21T09:00", gates: "2026-11-21T11:30", start: "2026-11-21T13:00", end: "2026-11-21T15:00", teardown: "2026-11-21T16:30" });
eq([noon.note, noon.days.length, /ev-dl-note/.test(D.rowHtml(noon))], ["", 1, false], "daytime match: times only, no note");

/* ---- crosses sunset ---- */
const dusk = day({ setup: "2026-11-21T14:00", gates: "2026-11-21T16:30", start: "2026-11-21T17:30", end: "2026-11-21T19:30", teardown: "2026-11-21T21:30" });
eq([times(dusk), dusk.note], [[["2026-11-21", "7:28 AM", "5:20 PM"]], "Sunset during gates (5:20 PM)."], "crosses sunset: names the phase");

/* ---- overnight: both dates labelled; starts after sunset, sunrise during teardown ---- */
const night = day({ setup: "2026-12-31T18:00", start: "2026-12-31T21:00", end: "2027-01-01T01:00", teardown: "2027-01-01T08:30" });
eq(times(night).map((x) => x[0]), ["2026-12-31", "2027-01-01"], "overnight: both venue-local dates");
eq(night.note, "Setup starts after sunset (5:25 PM); then sunrise during teardown (7:57 AM).", "overnight: one line with both");
ok((D.rowHtml(night).match(/ev-dl-date/g) || []).length === 2 && /Thu, Dec 31/.test(D.rowHtml(night)) && /Fri, Jan 1/.test(D.rowHtml(night)), "overnight: each date is labelled on the row");
/* an end at midnight doesn't add the next date */
eq(day({ start: "2026-11-21T19:00", end: "2026-11-22T00:00" }).days.length, 1, "an end at midnight stays on one date");

/* ---- daylight-saving change dates ---- */
const fall = day({ setup: "2026-11-01T05:30", start: "2026-11-01T07:00", end: "2026-11-01T10:00", teardown: "2026-11-01T11:00" });
eq([times(fall), fall.zone, fall.note], [[["2026-11-01", "7:06 AM", "5:37 PM"]], "EST", "Setup starts before sunrise (7:06 AM)."], "fall-back day (Nov 1): EST times");
const spring = day({ setup: "2026-03-08T06:00", start: "2026-03-08T08:00", end: "2026-03-08T11:00", teardown: "2026-03-08T12:00" });
eq([times(spring), spring.zone], [[["2026-03-08", "8:00 AM", "7:38 PM"]], "EDT"], "spring-forward day (Mar 8): EDT times");
const across = day({ setup: "2026-10-31T20:00", start: "2026-10-31T22:00", end: "2026-11-01T02:00", teardown: "2026-11-01T03:00" }, TQL, tz, { end: 1 });
eq([times(across), across.zones, across.note], [[["2026-10-31", "8:05 AM", "6:38 PM"], ["2026-11-01", "7:06 AM", "5:37 PM"]], ["EDT", "EST"], "The whole event is after sunset (6:38 PM)."], "overnight across the fall-back change: each date in its own zone");
ok(/EDT<\/span>.*EST<\/span>/.test(D.rowHtml(across)) && !/times EDT\/EST/.test(D.rowHtml(across)), "across a change: the zone is shown per date");

/* ---- multi-day: first and last dates, nothing flagged for phases that span nights ---- */
const fair = day({ setup: "2026-11-25T08:00", start: "2026-11-25T10:00", end: "2026-11-29T18:00", teardown: "2026-11-29T20:00" });
eq([fair.days.length, fair.shown.map((d) => d.date), fair.skipped, fair.note], [5, ["2026-11-25", "2026-11-29"], 3, ""], "multi-day: five dates, first and last shown, 3 more noted");
ok(/3 more days/.test(D.rowHtml(fair)), "multi-day: says how many dates are between");
eq(day({ setup: "2026-11-25T08:00", start: "2026-11-25T10:00", end: "2026-11-27T18:00" }).shown.length, 3, "a three-day event lists all three dates");

/* ---- another time zone and an unknown venue ---- */
const den = day({ start: "2026-11-26T17:00", end: "2026-11-26T19:00" }, { lat: 39.7439, lon: -105.0201 }, "America/Denver");
eq([den.zone, /^4:\d\d PM$/.test(den.hm(den.days[0].set)), den.note], ["MST", true, "The whole event is after sunset (" + den.hm(den.days[0].set) + ")."], "Denver: venue-local MST");
eq(D.compute({ A, C, windows: C.event.windows({ tz, times: { start: "2026-11-26T17:00", end: "2026-11-26T19:00" } }), lat: NaN, lon: NaN, tz }), null, "no venue coordinates: no row");
/* ---- each part's tag in "By part of the event" (Brad, heads-up #84 8231473365): the shared daylight row keeps the exact
   sunrise and sunset with their dates; a card names only its own transition, by time ("Sunset 5:20 PM"), and otherwise
   just "Daylight", "After dark" or "Before sunrise", with no date and no repeated sunset time. Event records are synthetic. ---- */
{
  const tagsOf = (times, zone = tz, fold) => { const w = C.event.windows({ tz: zone, times, fold }); return D.phaseTags(D.compute({ A, C, windows: w, lat: TQL.lat, lon: TQL.lon, tz: zone }), w).map((T) => T.map((t) => t.text).join(" · ")); };
  const kinds = (times) => { const w = C.event.windows({ tz, times }); return D.phaseTags(D.compute({ A, C, windows: w, lat: TQL.lat, lon: TQL.lon, tz }), w).map((T) => T.map((t) => t.kind).join(" ")); };
  /* parts: setup, gates, event, teardown, whole event (the last is not shown as a card) */
  eq(tagsOf({ setup: "2026-11-26T05:00", gates: "2026-11-26T06:30", start: "2026-11-26T09:00", end: "2026-11-26T10:30", teardown: "2026-11-26T12:00" }),
    ["Before sunrise", "Sunrise 7:33 AM", "Daylight", "Daylight", "Sunrise 7:33 AM"], "race: dark setup before sunrise; gates span the sunrise (its time); the rest is daylight");
  eq(tagsOf({ setup: "2026-11-21T14:00", gates: "2026-11-21T16:30", start: "2026-11-21T17:30", end: "2026-11-21T19:30", teardown: "2026-11-21T21:30" }),
    ["Daylight", "Sunset 5:20 PM", "After dark", "After dark", "Sunset 5:20 PM"], "dusk: the part the sun sets in has its time; later parts just 'After dark'");
  eq(kinds({ setup: "2026-11-21T14:00", gates: "2026-11-21T16:30", start: "2026-11-21T17:30", end: "2026-11-21T19:30", teardown: "2026-11-21T21:30" }),
    ["day", "set", "afterDark", "afterDark", "set"], "dusk: the tag kinds (for the card's marker)");
  eq(tagsOf({ setup: "2026-11-21T09:00", gates: "2026-11-21T11:30", start: "2026-11-21T13:00", end: "2026-11-21T15:00", teardown: "2026-11-21T16:30" }),
    ["Daylight", "Daylight", "Daylight", "Daylight", "Daylight"], "daytime match: every part 'Daylight'");
  /* overnight across midnight: no date in any card (the row has both dates); the sunrise inside teardown by its time only */
  const ov = tagsOf({ setup: "2026-12-31T18:00", start: "2026-12-31T21:00", end: "2027-01-01T01:00", teardown: "2027-01-01T08:30" });
  eq(ov, ["After dark", "After dark", "Sunrise 7:57 AM", "Sunrise 7:57 AM"], "overnight: dark parts 'After dark', the sunrise by its time, no date");
  ok(ov.every((t) => !/Dec|Jan|Thu|Fri|\(|then dark/.test(t)), "overnight: no date, no repeated sunset, no 'then dark'");
  /* a part spanning both a sunset and the next sunrise names both, in order */
  eq(tagsOf({ setup: "2026-12-31T16:00", start: "2026-12-31T16:30", end: "2027-01-01T08:30" }).slice(0, 2), ["Daylight", "Sunset 5:25 PM · Sunrise 7:57 AM"], "a part over a whole night: its sunset, then its sunrise");
  /* starts exactly at sunset: dark from the start */
  const set = D.sunOn(A, C, "2026-11-21", TQL.lat, TQL.lon, tz).set, loc = (ms) => C.time.toLocal(ms, tz).slice(0, 16);
  eq(tagsOf({ start: loc(set + 60e3), end: loc(set + 2 * 3600e3) })[0], "After dark", "a part that starts just after sunset: 'After dark'");
  /* daylight-saving: across the fall-back night each part's time is in its own zone, still without a date */
  eq(tagsOf({ setup: "2026-10-31T20:00", start: "2026-10-31T22:00", end: "2026-11-01T02:00", teardown: "2026-11-01T08:00" }, tz, { end: 1 }), ["After dark", "After dark", "Sunrise 7:06 AM", "Sunrise 7:06 AM"], "across the fall-back change: the sunrise in EST, no date");
  /* missing daylight data: no tag, never a guess */
  eq(D.phaseTags(null, [{ startMs: 0, endMs: 3600e3 }]), [[]], "no daylight data: no tag");
  eq(D.phaseTags({ marks: [] }, [{ startMs: 0, endMs: 3600e3 }]), [[]], "no sunrise or sunset known: no tag");
  /* parts longer than 18 h (multi-day): no tag, as before; the row has the dates */
  eq(tagsOf({ setup: "2026-11-25T08:00", start: "2026-11-25T10:00", end: "2026-11-29T18:00", teardown: "2026-11-29T20:00" })[1], "", "a multi-day part: no tag");
}


/* ---- the hour-by-hour table's sunrise/sunset tick (Brad, #84 8256476765): each hour label marks its column's time at the
   column's centre, so a tick goes by its real fraction between adjacent label centres, never from a column's left edge ---- */
{ const G = require("../assets/hourly-grid.js"), H = 3600e3, at = (s) => Date.parse(s);
  const hours = (from, n) => Array.from({ length: n }, (_, i) => at(from) + i * H);
  const ax = hours("2026-12-13T15:00:00-05:00", 4); // 3, 4, 5, 6 PM EST
  ok(typeof G.markPlace === "function", "HourlyGrid.markPlace exists");
  const p = (t, a = ax) => G.markPlace(a, t), r6 = (q) => q && { ms: q.ms, at: +q.at.toFixed(6) };
  eq(p(at("2026-12-13T17:25:00-05:00")), r6({ ms: ax[2], at: 0.5 + 25 / 60 }), "5:25 PM sits 25/60 of the way from the 5 PM label to the 6 PM label, in the 5 PM column");
  eq(p(at("2026-12-13T17:00:00-05:00")), r6({ ms: ax[2], at: 0.5 }), "an exact 5:00 PM sits on the 5 PM label");
  eq(p(at("2026-12-13T16:45:00-05:00")), r6({ ms: ax[2], at: 0.25 }), "4:45 PM crosses into the 5 PM column, a quarter before its label");
  eq(p(at("2026-12-13T14:40:00-05:00")), r6({ ms: ax[0], at: 0.5 - 20 / 60 }), "before the first label, within half an hour: the first column, left of its label");
  eq(p(at("2026-12-13T14:20:00-05:00")), null, "more than half an hour before the first label: not on this table");
  eq(p(at("2026-12-13T18:20:00-05:00")), r6({ ms: ax[3], at: 0.5 + 20 / 60 }), "past the last label, within half an hour: the last column, right of its label");
  eq(p(at("2026-12-13T18:40:00-05:00")), null, "more than half an hour past the last label: not on this table");
  /* DST: the labels are instants, so the fraction is by real time; the repeated 1 AM hour (Nov 1) is two columns an hour apart */
  const fall = hours("2026-11-01T00:00:00-04:00", 4); // 12 AM EDT, 1 AM EDT, 1 AM EST, 2 AM EST
  eq(p(at("2026-11-01T01:30:00-05:00"), fall), r6({ ms: fall[3], at: 0 }), "fall back: 1:30 AM EST is halfway from the second 1 AM label to 2 AM");
  const spring = hours("2026-03-08T00:00:00-05:00", 4); // 12 AM EST, 1 AM EST, 3 AM EDT, 4 AM EDT
  eq(p(at("2026-03-08T03:15:00-04:00"), spring), r6({ ms: spring[2], at: 0.75 }), "spring forward: 3:15 AM EDT is 15/60 past the 3 AM label");
  /* a gap in the columns (hours between slots left out): the fraction is of the real time between the two labels */
  const gap = [at("2026-12-13T16:00:00-05:00"), at("2026-12-13T18:00:00-05:00")];
  eq(p(at("2026-12-13T17:00:00-05:00"), gap), r6({ ms: gap[1], at: 0 }), "two hours between labels: 5 PM is halfway between the 4 PM and 6 PM labels");
}

console.log(`event daylight: ${n} checks passed`);
