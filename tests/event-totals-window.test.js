"use strict";
/* Event totals cover the event's own hours: a 4–8 PM event sums the hours ending 5, 6, 7 and 8 PM (4–5 … 7–8 PM), never
   the 3–4 PM hour, with or without planner slots, and the same on the standard recipe and the commercial profile (NWS grid
   and NBM, snow from NBM alone). Weather is SYNTHETIC: each hour's amount is distinct, so an hour too early or too late
   changes the total. Run through the real engines: Core, BetaStory, HourlyModel, HourlyViews. Not a forecast. */
const assert = require("node:assert/strict");
const C = require("../assets/ops-core.js"), S = require("../assets/beta-story.js"), T = require("../assets/model-trends.js");
const M = require("../assets/hourly-model.js"), HV = require("../assets/hourly-views.js");
let n = 0; const check = (name, f) => { f(); n++; console.log("PASS " + name); };
const H = 3600e3, tz = "America/New_York", day = "2026-12-05", loc = { name: "Test field (synthetic)", lat: 39.1, lon: -84.5 };
const at = (hhmm, d = day) => C.time.toUtc(`${d}T${hhmm}`, tz);

/* the amount in the hour ending at local hour hr: rain hr/100 in, snow hr/10 in (unique per hour) */
const rainEnding = (hr) => hr / 100, snowEnding = (hr) => hr / 10;
function data(profile) {
  const now = at("06:00"), t0 = at("00:00"), ms = Array.from({ length: 48 }, (_, i) => t0 + i * H), h = {};
  ["temperature_2m", "apparent_temperature", "precipitation_probability", "precipitation", "wind_speed_10m", "wind_gusts_10m", "snowfall"].forEach((k) => (h[k] = []));
  ms.forEach((m) => { const l = C.time.toLocal(m, tz), hr = +l.slice(11, 13), today = l.slice(0, 10) === day;
    const v = { temperature_2m: 30, apparent_temperature: 25, precipitation_probability: 60, precipitation: today ? rainEnding(hr) : 0, wind_speed_10m: 6, wind_gusts_10m: 12, snowfall: today ? snowEnding(hr) : 0 };
    Object.keys(h).forEach((k) => h[k].push(v[k])); });
  const ids = profile === "commercial" ? ["nws_grid", "ncep_nbm_conus"] : ["gfs_seamless", "ecmwf_ifs025", "ncep_nbm_conus"];
  const models = Object.fromEntries(ids.map((id) => [id, { h, d: {}, ...(id === "nws_grid" ? { kind: "nws" } : {}) }]));
  const B = { ms, times: ms.map((m) => C.time.toLocal(m, tz)), tz, models, viewedAt: now };
  /* the commercial profile's rules: snowfall from NBM alone (beta-ui.js assemble) */
  const rules = profile === "commercial" ? { absoluteByVar: { snowfall: { ncep_nbm_conus: 1 } } } : null;
  const ctx = S.context({ C, T, B, ws: Object.fromEntries(ids.map((id) => [id, 1])), rules, nws: null, now });
  ctx.th = { at: () => "normal", perModel: () => null, ids: [] };
  return ctx;
}
const totals = (ev, profile) => { const ctx = data(profile), b = S.eventBrief(ctx, ev); return HV.eventView({ C, S, M, ctx, brief: b, thr: { gust: 25 }, tz, now: ctx.now }).totals; };
const plain = { id: "ev_plain", name: "Evening show", loc, tz, times: { start: `${day}T16:00`, end: `${day}T20:00` } };
const slotted = { ...plain, id: "ev_slot", slots: [{ id: "a", name: "Show", start: `${day}T16:00`, end: `${day}T20:00` }] };
const want = { qpf: [17, 18, 19, 20].reduce((a, hr) => a + rainEnding(hr), 0), sn: [17, 18, 19, 20].reduce((a, hr) => a + snowEnding(hr), 0) };
const early = { qpf: [16, 17, 18, 19].reduce((a, hr) => a + rainEnding(hr), 0), sn: [16, 17, 18, 19].reduce((a, hr) => a + snowEnding(hr), 0) };

for (const profile of ["standard", "commercial"]) {
  check(`${profile}: a 4–8 PM event's rain and snow totals are the hours ending 5–8 PM, not 3–7 PM`, () => {
    const t = totals(plain, profile);
    assert.ok(Math.abs(t.qpf - want.qpf) < 1e-9, `rain ${t.qpf} (want ${want.qpf}; one hour early would be ${early.qpf})`);
    assert.ok(Math.abs(t.sn - want.sn) < 1e-9, `snow ${t.sn} (want ${want.sn}; one hour early would be ${early.sn})`);
    assert.equal(t.gap, 0, "every event hour has guidance");
    assert.ok(t.peakQ && C.time.toLocal(t.peakQ.ms, tz).slice(11, 16) === "20:00", "the heaviest hour is 7–8 PM (labelled by its end), inside the event");
  });
  check(`${profile}: the same event with one planner slot, 4–8 PM, gives the same totals`, () => {
    const a = totals(plain, profile), b = totals(slotted, profile);
    assert.ok(Math.abs(a.qpf - b.qpf) < 1e-9 && Math.abs(a.sn - b.sn) < 1e-9, `plain ${a.qpf}/${a.sn}, slotted ${b.qpf}/${b.sn}`);
  });
}
/* the table labels each rain amount with the hour it covers (#84 8157567316): its columns are times and an amount is the
   hour ending then, so the first column's hour (3–4 PM) is grey, before the event, and the last counted hour (7–8 PM)
   ends after the last column and is named in the key; the grey-free amounts plus that hour are the total */
check("the hourly table: 3–4 PM grey and outside the totals, 7–8 PM named in the key, the rest adds up to the total", () => {
  const ctx = data("standard"), b = S.eventBrief(ctx, plain), V = HV.eventView({ C, S, M, ctx, brief: b, thr: { gust: 25 }, tz, now: ctx.now });
  const row = V.rows.find((r) => r.key === "qpf"), hrsOf = V.span.map((L) => +C.time.toLocal(L, tz).slice(11, 13));
  assert.deepEqual(hrsOf, [16, 17, 18, 19], "columns 4, 5, 6, 7 PM");
  assert.deepEqual(V.amountOut, [true, false, false, false], "only the first column's amount (3–4 PM) is outside the event");
  assert.equal(row.sub, "inches, prev. hour");
  assert.ok(row.cells[0].out && /^Rain 3–4 PM, before the event, not in its totals$/.test(row.cells[0].sr) && row.cells[1].sr === "Rain 4–5 PM", `${row.cells[0].sr} | ${row.cells[1].sr}`);
  assert.equal(V.tailHour, "7–8 PM");
  assert.ok(V.legend.some((k) => k.state === "out") && V.legend.some((k) => k.state === "note" && k.text === "Rain totals also count 7–8 PM, after the last column."));
  const shown = V.hrs.filter((h, i) => !V.amountOut[i]).reduce((a, h) => a + h.qpf, 0) + rainEnding(20);
  assert.ok(Math.abs(shown - V.totals.qpf) < 1e-9, `shown ${shown}, total ${V.totals.qpf}`);
  assert.ok(/Rain amount in this column: 3–4 PM, before the event \(not in its totals\)\./.test(V.detail(0)), "the selected-hour detail names the interval");
});
check("an event whose last hour is past the loaded guidance counts that hour as a gap, not as dry", () => {
  const late = { ...plain, id: "ev_late", times: { start: "2026-12-06T21:00", end: "2026-12-07T01:00" } };
  const t = totals(late, "standard"); assert.ok(t.gap >= 1, `gap ${t.gap}`);
});
console.log(n + " event-totals checks passed");
