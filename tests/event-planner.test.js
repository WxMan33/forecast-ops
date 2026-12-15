"use strict";
/* The planner's own limits, event-type starting points, the decide-by time and heat and cold for people (EventPlanner).
   Weather here is SYNTHETIC (invented hourly values for a test venue), run through the real engines (Core blend,
   BetaStory, HourlyModel, HourlyViews). Not a forecast. Formula checks use the NWS chart values. */
const assert = require("node:assert/strict");
let mem = {}; global.localStorage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
const C = require("../assets/ops-core.js"), S = require("../assets/beta-story.js"), T = require("../assets/model-trends.js");
const M = require("../assets/hourly-model.js"), HV = require("../assets/hourly-views.js"), E = require("../assets/event-store.js"), P = require("../assets/event-planner.js");
let n = 0; const check = (name, f) => { f(); n++; console.log("PASS " + name); };
const H = 3600e3, tz = "America/New_York", day = "2026-07-11", loc = { name: "Test field (synthetic)", lat: 39.1, lon: -84.5 };
const at = (hhmm, d = day) => C.time.toUtc(`${d}T${hhmm}`, tz);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

/* ---- formulas: NWS chart values ---- */
check("heat index matches the NWS chart (90°F/70% → 106, 96°F/40% → 101, 80°F/40% → 80)", () => {
  near(P.heatIndexRH(90, 70), 106, 0.6, "90/70"); near(P.heatIndexRH(96, 40), 101, 0.6, "96/40"); near(P.heatIndexRH(80, 40), 80, 0.6, "80/40");
  near(P.heatIndex(90, 79), 106, 1, "from dew point"); assert.equal(P.heatIndex(90, null), null); assert.equal(P.heatIndex(null, 70), null);
});
check("wind chill matches the NWS chart (0°F/15 mph → −19, 30°F/10 mph → 21) and is undefined above 50°F or under 3 mph", () => {
  near(P.windChill(0, 15), -19, 0.6, "0/15"); near(P.windChill(30, 10), 21, 0.6, "30/10"); near(P.windChill(-20, 30), -53, 0.6, "-20/30");
  assert.equal(P.windChill(55, 20), null); assert.equal(P.windChill(30, 2), null); assert.equal(P.windChill(null, 10), null);
});

/* ---- event types ---- */
check("each event type has a label, limits within the editor's ranges, a schedule and a plain-words wind target", () => {
  assert.deepEqual(P.KINDS.map((k) => k.id), ["concert", "stadium", "festival", "wedding", "race"]);
  P.KINDS.forEach((k) => {
    assert.ok(k.label && k.gustWhat && k.windWhat, k.id);
    P.LIMITS.forEach((d) => { const v = k.limits[d.key]; if (v != null) assert.ok(v >= d.min && v <= d.max, `${k.id} ${d.key} ${v}`); });
    assert.ok(k.limits.gust != null, `${k.id} has a gust limit (the event's gust limit is required)`);
    assert.ok(k.sched.tpl === "wedding" || (k.sched.tpl === "stadium" && [k.sched.setup, k.sched.gates, k.sched.teardown].every(Number.isFinite)), k.id);
  });
  /* cited guidelines exist only where a public one does; wind ratings have none and say so */
  P.LIMITS.forEach((d) => { if (d.src) assert.ok(P.SOURCES[d.src] && /^https:\/\//.test(P.SOURCES[d.src].url), d.key); });
  assert.equal(P.LIMITS.find((d) => d.key === "gust").src, null); assert.equal(P.LIMITS.find((d) => d.key === "wind").src, null);
  assert.match(P.BASIS.gust, /supplier/); assert.match(P.SOURCES.lightning.note, /10 miles/); assert.match(P.SOURCES.rain.note, /0\.30 in\/hr/);
  /* race heat starts at the NWS caution line because runners work hard; WBGT is named as not computed */
  assert.equal(P.kindOf("race").limits.heat, 80); assert.match(P.SOURCES.wbgt.note, /cannot compute/);
});

/* ---- stored and shared ---- */
check("limits, type and decide-by are cleaned, stored with the event, backed up and carried in a share link", () => {
  assert.deepEqual(P.cleanLimits({ wind: "22", light: 10, rain: 0.333, heat: 200, chill: "", junk: 5 }), { wind: 22, light: 10, rain: 0.33, heat: 130 });
  assert.equal(P.cleanLimits({}), null); assert.equal(P.cleanKind("concert"), "concert"); assert.equal(P.cleanKind("rodeo"), null);
  assert.equal(P.cleanDecide("2026-07-11T14:00"), "2026-07-11T14:00"); assert.equal(P.cleanDecide("2 PM"), null);
  const ev = { id: "ev_x", name: "Concert", loc, tz, times: { start: `${day}T19:00`, end: `${day}T22:00` }, gust: 30, kind: "concert", limits: { wind: 25, light: 10, rain: 0.3, heat: 90, chill: 20 }, decide: `${day}T14:00` };
  const link = S.eventFromParam(S.eventToParam(ev), C);
  assert.equal(link.kind, "concert"); assert.deepEqual(link.limits, ev.limits); assert.equal(link.decide, ev.decide); assert.equal(link.gust, 30);
  const bad = S.eventFromParam(JSON.stringify({ n: "x", v: loc, z: tz, t: ev.times, k: "Rodeo!", l: { wind: "x", heat: 95 }, d: "soon" }), C);
  assert.equal(bad.kind, undefined); assert.deepEqual(bad.limits, { heat: 95 }); assert.equal(bad.decide, undefined);
  /* an event without the new fields round-trips exactly as before (no keys added) */
  const plain = S.eventFromParam(S.eventToParam({ ...ev, kind: undefined, limits: undefined, decide: undefined }), C);
  assert.ok(!("kind" in plain) && !("limits" in plain) && !("decide" in plain));
  assert.deepEqual(P.limitsOf(ev), { gust: 30, wind: 25, light: 10, rain: 0.3, heat: 90, chill: 20 });
  assert.deepEqual(P.limitsOf({}), { gust: 25, wind: null, light: null, rain: null, heat: null, chill: null });
});

check("a saved event keeps its type, limits and decide-by through a backup and restore; junk is dropped", () => {
  const rec = E.saveEvent({ name: "Synthetic wedding", loc, tz, times: { start: `${day}T13:00`, end: `${day}T22:00` }, gust: 25, kind: "wedding", limits: { wind: 20, heat: 90, chill: 32, light: 10, rain: 0.1, junk: 3 }, decide: `${day}T09:00`, overrides: [] });
  const bk = E.backup(Date.parse("2026-07-01T12:00:00Z")), got = bk.events.find((e) => e.id === rec.id);
  assert.equal(got.kind, "wedding"); assert.deepEqual(got.limits, { wind: 20, light: 10, rain: 0.1, heat: 90, chill: 32 }); assert.equal(got.decide, `${day}T09:00`);
  const R = E.readBackup(JSON.stringify(bk)); assert.ok(R.ok); const back = R.events ? R.events.find((e) => e.id === rec.id) : got;
  assert.equal(back.kind, "wedding");
  /* an event saved before these fields existed exports exactly as before */
  const old = E.saveEvent({ name: "Old event", loc, tz, times: { start: `${day}T13:00`, end: `${day}T15:00` }, gust: 25, overrides: [] });
  const o = E.backup().events.find((e) => e.id === old.id); assert.ok(!("kind" in o) && !("limits" in o) && !("decide" in o));
});
/* ---- synthetic guidance through the real blend: dew point included ---- */
function data({ now = at("06:00"), wx = () => ({}) } = {}) {
  const t0 = at("00:00"), ms = Array.from({ length: 48 }, (_, i) => t0 + i * H), h = {};
  ["temperature_2m", "dew_point_2m", "apparent_temperature", "precipitation_probability", "precipitation", "wind_speed_10m", "wind_gusts_10m", "snowfall"].forEach((k) => (h[k] = []));
  ms.forEach((m) => { const hr = +C.time.toLocal(m, tz).slice(11, 13), d = C.time.toLocal(m, tz).slice(0, 10);
    const v = { temperature_2m: 72, dew_point_2m: 60, apparent_temperature: 72, precipitation_probability: 5, precipitation: 0, wind_speed_10m: 6, wind_gusts_10m: 12, snowfall: 0, ...(d === day ? wx(hr) : {}) };
    Object.keys(h).forEach((k) => h[k].push(v[k])); });
  const ids = ["gfs_seamless", "ecmwf_ifs025", "ncep_nbm_conus"], models = Object.fromEntries(ids.map((id) => [id, { h, d: {} }]));
  const B = { ms, times: ms.map((m) => C.time.toLocal(m, tz)), tz, models, viewedAt: now };
  const meta = { gfs_hrrr: { lastRunAvailable: new Date(now - H).toISOString(), lastRunInit: new Date(now - 3 * H).toISOString(), updateIntervalH: 1 }, gfs_seamless: { lastRunAvailable: new Date(now - 2 * H).toISOString(), lastRunInit: new Date(now - 6 * H).toISOString(), updateIntervalH: 6 } };
  const ctx = S.context({ C, T, B, ws: Object.fromEntries(ids.map((id) => [id, 1])), rules: null, nws: null, meta, now });
  ctx.th = { at: (t) => { const hr = +C.time.toLocal(t, tz).slice(11, 13); return C.time.toLocal(t, tz).slice(0, 10) === day && wx(hr).thunder ? wx(hr).thunder : "normal"; }, perModel: () => null, ids: [] };
  return ctx;
}
const race = { id: "ev_race", name: "Summer 10K", loc, tz, gust: 25, kind: "race", limits: { ...P.kindOf("race").limits },
  times: { setup: `${day}T05:00`, gates: `${day}T06:00`, start: `${day}T07:00`, end: `${day}T12:00`, teardown: `${day}T13:30` } };
delete race.limits.gust;
function run(ev, ctx) {
  const thr = { gust: ev.gust || 25 }, b = S.eventBrief(ctx, ev, thr), V = HV.eventView({ C, S, M, ctx, brief: b, thr, tz, now: ctx.now });
  const res = P.evaluate({ hrs: V.hrs, starts: V.hourStart || V.span, cover: V.cover, limits: P.limitsOf(ev) });
  const span = (a, z) => `${C.time.toLocal(a, tz).slice(11, 16)}–${C.time.toLocal(z, tz).slice(11, 16)}`;
  return { b, V, res, sum: P.summary(res, span, ev.kind), ppl: P.people(res, V.hrs, V.hourStart || V.span, V.cover), r: (k) => res.find((x) => x.key === k) };
}

check("the blend carries dew point to each hour (the heat index's input)", () => {
  const { V } = run(race, data());
  assert.ok(V.hrs.filter((h) => h.state === "ok").every((h) => h.dew === 60));
});
check("limits not crossed: every event hour has data and none reaches a limit → inside your limits", () => {
  const { sum, r, ppl } = run(race, data());
  ["gust", "wind", "light", "rain", "heat", "chill"].forEach((k) => assert.equal(r(k).state, "ok", k));
  assert.equal(sum.state, "ok"); assert.match(sum.lines[0], /inside all 6 of your limits/); assert.deepEqual(sum.chips, {});
  assert.equal(ppl, null, "no heat or cold row on a mild day");
});
check("limits crossed: gusts, sustained wind, rain rate and lightning name their hours and the parts of the event", () => {
  const wx = (hr) => (hr >= 10 && hr < 12 ? { wind_speed_10m: 22, wind_gusts_10m: 31 } : hr === 8 ? { precipitation: 0.4, precipitation_probability: 80, thunder: "prepare" } : {});
  const { sum, r } = run(race, data({ wx }));
  assert.equal(r("gust").state, "over"); assert.equal(r("wind").state, "over"); assert.equal(r("rain").state, "over"); assert.equal(r("light").state, "over");
  assert.equal(r("heat").state, "ok"); assert.equal(r("chill").state, "ok");
  const g = r("gust").runs[0]; assert.equal(C.time.toLocal(g.from, tz).slice(11, 16), "10:00"); assert.equal(C.time.toLocal(g.to, tz).slice(11, 16), "12:00");
  assert.deepEqual(g.phases, ["Event"]);
  assert.equal(sum.state, "over");
  assert.ok(sum.lines.some((l) => /^Gusts reach your 25 mph arch and signage limit 10:00–12:00 \(event\)$/.test(l)), sum.lines.join(" | "));
  assert.ok(sum.lines.some((l) => /^Sustained wind reaches your 20 mph course limit/.test(l)));
  assert.ok(sum.lines.some((l) => /^Rain reaches your 0\.30 in\/hr limit 08:00–09:00/.test(l)), sum.lines.join(" | "));
  assert.ok(sum.lines.some((l) => /^Lightning possible .*; your 10-mile rule could pause activity$/.test(l)));
  assert.deepEqual(sum.chips.Event.sort(), ["gusts", "lightning", "rain", "wind"]);
});
check("missing data is never below a limit: hours without guidance are counted and named, not passed", () => {
  const wx = (hr) => (hr >= 8 && hr < 10 ? { temperature_2m: null, dew_point_2m: null, apparent_temperature: null, precipitation_probability: null, precipitation: null, wind_speed_10m: null, wind_gusts_10m: null } : {});
  const { sum, r } = run(race, data({ wx }));
  assert.equal(r("gust").state, "nodata"); assert.equal(r("gust").missing, 2);
  assert.equal(sum.state, "nodata"); assert.doesNotMatch(sum.lines.join(" "), /inside|below|within/i);
  assert.match(sum.note, /No data for 2 of \d+ event hours/); assert.match(sum.note, /not checked, not clear/);
  /* one value missing (no gusts), the others present: only gusts are unknown */
  const g = run(race, data({ wx: () => ({ wind_gusts_10m: null }) }));
  assert.equal(g.r("gust").state, "nodata"); assert.equal(g.r("wind").state, "ok");
  /* no limits at all set: nothing claimed */
  assert.equal(P.summary(P.evaluate({ hrs: [], starts: [], cover: [], limits: { gust: null } }), String).state, "none");
});
check("heat case: heat index over the limit with its peak, the NWS category, and 'heat index only'", () => {
  const wx = (hr) => (hr >= 9 && hr < 13 ? { temperature_2m: 94, dew_point_2m: 74 } : { temperature_2m: 84, dew_point_2m: 70 });
  const { sum, r, ppl } = run(race, data({ wx }));
  assert.equal(r("heat").state, "over"); assert.ok(r("heat").peak > 103 && r("heat").peak < 110, String(r("heat").peak));
  assert.ok(sum.lines.some((l) => /^Heat index reaches your 80° limit .* up to 1\d\d°$/.test(l)), sum.lines.join(" | "));
  assert.equal(ppl.length, 1); assert.equal(ppl[0].key, "heat"); assert.match(ppl[0].text, /^Heat index up to 1\d\d° \(NWS danger\)$/); assert.match(ppl[0].note, /Heat index only/);
  /* the same heat with no dew point: unknown, never below, and the person row says so */
  const nd = run(race, data({ wx: (hr) => ({ ...wx(hr), dew_point_2m: null }) }));
  assert.equal(nd.r("heat").state, "nodata"); assert.equal(nd.ppl[0].unknown, true); assert.match(nd.ppl[0].text, /Heat index unknown; air temperature up to 94°/); assert.match(nd.ppl[0].note, /not a pass/);
});
check("cold case: wind chill reaches the limit; the cold row shows only when wind chill is 32°F or lower", () => {
  const fest = { ...race, kind: "festival", limits: { ...P.kindOf("festival").limits } }; delete fest.limits.gust;
  const wx = () => ({ temperature_2m: 20, dew_point_2m: 5, wind_speed_10m: 15, wind_gusts_10m: 22 });
  const { sum, r, ppl } = run(fest, data({ wx }));
  assert.equal(r("chill").state, "over"); near(r("chill").peak, P.windChill(20, 15), 0.01, "peak");
  assert.ok(sum.lines.some((l) => /^Wind chill reaches your 20° limit .* down to 6°$/.test(l)), sum.lines.join(" | "));
  assert.deepEqual(ppl.map((x) => x.key), ["chill"]); assert.match(ppl[0].text, /^Wind chill down to 6°$/);
  const mild = run(fest, data({ wx: () => ({ temperature_2m: 40, wind_speed_10m: 5 }) }));
  assert.equal(mild.r("chill").state, "ok"); assert.equal(mild.ppl, null);
});
check("decide by: ahead, in the final stretch and passed, with the last forecast update before the deadline", () => {
  const now = at("06:00"), meta = { gfs_hrrr: { lastRunAvailable: new Date(now - 0.5 * H).toISOString(), updateIntervalH: 1 }, gfs_seamless: { lastRunAvailable: new Date(now - 2 * H).toISOString(), updateIntervalH: 6 } };
  const names = { gfs_hrrr: "HRRR (3 km)" }, startMs = at("07:00"), endMs = at("12:00");
  const ahead = P.decide({ deadlineMs: now + 20 * H, now, meta, names, startMs, endMs });
  assert.equal(ahead.state, "ahead"); assert.equal(ahead.last.id, "gfs_hrrr"); assert.ok(ahead.last.at <= now + 20 * H && ahead.last.at > now + 19 * H); assert.equal(ahead.afterStart, true);
  const soon = P.decide({ deadlineMs: now + 3 * H, now, meta, names, startMs: now + 10 * H, endMs });
  assert.equal(soon.state, "soon"); near(soon.hoursLeft, 3, 1e-9, "hours left"); assert.equal(soon.afterStart, false);
  const passed = P.decide({ deadlineMs: now - H, now, meta, names, startMs, endMs });
  assert.equal(passed.state, "passed"); assert.equal(passed.hoursLeft, 0);
  assert.equal(P.decide({ deadlineMs: null, now, meta }), null);
  /* no model metadata: no invented update time */
  assert.equal(P.decide({ deadlineMs: now + 5 * H, now, meta: {} }).last, null);
  /* a deadline before every known run: none */
  assert.equal(P.lastUpdateBefore(meta, now - 10 * H), null);
});
console.log(`${n} event planner checks passed`);
