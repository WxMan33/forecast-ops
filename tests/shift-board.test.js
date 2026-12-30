/* Shared shift board (assets/shift-board-core.js): labelled sample plan, entries people make (held needs a reason), handoff
   flags (grooming before snowmaking stops plus settle; work past the event's clear-by), forecast notes against the demo
   limits, and no command or decision wording. node tests/shift-board.test.js */
const A = require("assert"), B = require("../assets/shift-board-core.js"), M = require("../assets/mountain-core.js"), S = require("../assets/snowmaking-core.js");
const D = require("../assets/mountain-ops-data.js"), C = require("../assets/ops-core.js");
let n = 0; const test = (name, fn) => { fn(); n++; console.log("PASS " + name); };
const H = 3600e3, mst = (d, hm) => Date.parse(`2026-12-${d}T${hm}:00-07:00`), lim = { ...S.DEMO_PROFILE, ...M.DEMO_OPS };
const quiet = (() => { const j = require("./fixtures/mountain/quiet-2026-12-24.json"); return D.toBands(D.build(j, { C }), j); })();

test("sample plan: labelled sample team, set on the archived quiet night, four items in time order", () => {
  const b = B.board(B.SAMPLE, null, {}, { limits: lim });
  A.match(b.label, /^Sample team and plan \(illustrative, not a real crew\)$/); A.ok(B.SAMPLE.team.every((p) => /^Sample: /.test(p.name)));
  A.deepEqual(b.items.map((i) => i.id), ["sm-upper", "sm-lower", "gr-race", "ev-race"]); A.equal(B.SAMPLE.caseId, "quiet-2026-12-24");
  A.equal(b.items[0].owner, "Sample: snowmaking lead A"); A.equal(b.items[2].zoneName, "Race hill, both zones"); });

test("handoff: grooming at 4:30 AM is flagged until lower snowmaking stops early enough; a done item uses its actual stop", () => {
  let g = B.board(B.SAMPLE, null, {}, { limits: lim }).items.find((i) => i.id === "gr-race");
  A.deepEqual(g.flags.map((f) => [f.key, f.after, f.at]), [["settle", "sm-lower", mst(25, "05:00")]]);
  g = B.board(B.SAMPLE, null, { "sm-lower": { status: "done", actualStart: mst(24, "18:05"), actualStop: mst(25, "03:00") } }, { limits: lim }).items.find((i) => i.id === "gr-race");
  A.deepEqual(g.flags, [], "stopped 3 AM + 1 h settle = 4 AM, before the 4:30 AM start");
  g = B.board(B.SAMPLE, null, { "sm-lower": { status: "progress", actualStop: mst(25, "03:00") } }, { limits: lim }).items.find((i) => i.id === "gr-race");
  A.equal(g.flags.length, 1, "an actual stop on an item that isn't done doesn't move the handoff");
  g = B.board(B.SAMPLE, null, {}, { limits: { ...lim, settleH: 0 } }).items.find((i) => i.id === "gr-race");
  A.equal(g.flags.length, 0, "with no settle time, 4 AM stop and 4:30 AM start fit"); });

test("handoff: work that ends after the event's clear-by is flagged on the event", () => {
  const ev = B.board(B.SAMPLE, null, { "gr-race": { status: "done", actualStart: mst(25, "05:00"), actualStop: mst(25, "08:20") } }, { limits: lim }).items.find((i) => i.id === "ev-race");
  A.deepEqual(ev.flags.map((f) => f.key), ["clearby"]); A.equal(ev.flags[0].text, "Grooming ends after the clear-by"); });

test("entries: status, reason and actual times override the plan; held needs a reason; stop before start is refused", () => {
  A.deepEqual(B.cleanEntry({ status: "held" }), { error: "A held item needs a reason." });
  A.deepEqual(B.cleanEntry({ status: "done", actualStart: 10, actualStop: 5 }), { error: "The actual stop is before the start." });
  A.equal(B.cleanEntry({ status: "bogus" }).status, null);
  const it = B.board(B.SAMPLE, null, { "sm-upper": { status: "held", reason: "Pump house check" } }, { limits: lim }).items.find((i) => i.id === "sm-upper");
  A.equal(it.status, "held"); A.equal(it.reason, "Pump house check"); A.equal(it.actualStart, mst(24, "14:15"), "the plan's actual start stays"); A.ok(it.edited);
  A.deepEqual(it.flags.map((f) => f.text), ["Held: Pump house check"]);
  const bad = B.board(B.SAMPLE, null, { "sm-upper": { status: "held" } }, { limits: lim }).items.find((i) => i.id === "sm-upper");
  A.equal(bad.status, "progress", "an invalid entry is ignored"); });

test("forecast notes on the real quiet night: wet bulb hours against the demo start limit, gusts, both zones said once, run end said", () => {
  const b = B.board(B.SAMPLE, quiet.area, {}, { limits: lim, wbF: S.wetBulbF }), t = Object.fromEntries(b.items.map((i) => [i.id, i.notes.map((x) => x.text)]));
  A.deepEqual(t["sm-upper"], ["wet bulb at or below 27°F for 11 of 11 h", "gusts over 30 mph for 11 h"]);
  A.deepEqual(t["sm-lower"], ["wet bulb at or below 27°F for 10 of 10 h"]);
  A.deepEqual(t["gr-race"], ["within your grooming limits"]);
  /* the race starts 9:30, so the 9 AM hour counts; the run reaches 5 PM, so nothing is past its end */
  A.deepEqual(t["ev-race"], ["gusts to 44 mph, no precipitation during the race"]);
  const cut = { ...quiet.area, bands: quiet.area.bands.map((bd) => ({ ...bd, hours: bd.hours.filter((h) => h.t < mst(25, "11:00")) })) };
  A.deepEqual(B.board(B.SAMPLE, cut, {}, { limits: lim, wbF: S.wetBulbF }).items.find((i) => i.id === "ev-race").notes.map((x) => x.text).slice(-1), ["1 h past the end of the forecast"]);
  A.ok(Math.abs(B.rhFrom(20, 10) - 64.6) < 1, "RH from dew point (Magnus)"); });

test("wording: no commands, assignments or decisions in the board's own text", () => {
  const b = B.board(B.SAMPLE, quiet.area, {}, { limits: lim, wbF: S.wetBulbF });
  const words = JSON.stringify(b.items.map((i) => [i.notes, i.flags]));
  A.ok(!/\b(turn on|turn off|start the|stop the|assign|must|should|safe|unsafe|open the|close the|cleared)\b/i.test(words)); });

/* "What changed?": a synthetic earlier and later run over the sample plan's night, hour by hour */
const run = (label, f) => { const hrs = []; for (let t = mst(24, "12:00"); t < mst(25, "14:00"); t += H) hrs.push({ t, tempF: 22, wbF: 20, gustMph: 10, precipIn: 0, ptype: "none", snowIn: 0, ...f(t) });
  return { label, area: { bands: [{ id: "mid", hours: hrs.map((h) => ({ ...h })) }, { id: "base", hours: hrs.map((h) => ({ ...h })) }] } }; };
const same = () => ({}), base = run("HRRR 06Z", same);
test("what changed: identical runs report nothing; the earlier and later run are named", () => {
  const c = B.changes(B.SAMPLE, base, run("HRRR 12Z", same), { limits: lim });
  A.equal(c.changed, 0); A.equal(c.before, "HRRR 06Z"); A.equal(c.after, "HRRR 12Z"); A.ok(c.items.every((i) => !i.unknown && i.zones.every((z) => !z.list.length))); });
test("what changed: lost snowmaking hours, a later start and an earlier end, said once when both zones share the change", () => {
  const warm = run("HRRR 12Z", (t) => (t < mst(24, "17:00") || t >= mst(24, "23:00") ? { wbF: 30 } : {}));
  const up = B.changes(B.SAMPLE, base, warm, { limits: lim }).items.find((i) => i.id === "sm-upper");
  const keys = up.zones[0].list.map((x) => x.key); A.deepEqual(keys, ["lost", "start", "end"]);
  A.match(up.zones[0].list[0].text, /^5 fewer h within your snowmaking limits \(6 of 11, was 11\)$/);
  A.match(up.zones[0].list[1].text, /now start 5 PM \(was 2 PM\)/); A.match(up.zones[0].list[2].text, /now end 11 PM \(was 1 AM\)/);
  const gr = B.changes(B.SAMPLE, base, run("x", (t) => (t >= mst(25, "05:00") && t < mst(25, "06:00") ? { gustMph: 45 } : {})), { limits: lim }).items.find((i) => i.id === "gr-race");
  A.equal(gr.zones.length, 1); A.equal(gr.zones[0].zone, null, "both zones say the same: said once"); A.match(gr.zones[0].list[0].text, /^New: 1 h over your grooming limits$/); });
test("what changed: new rain, then refreeze; the race's gusts and precipitation", () => {
  const wet = run("HRRR 12Z", (t) => (t >= mst(24, "20:00") && t < mst(24, "22:00") ? { precipIn: 0.05, ptype: "rain", tempF: 34, wbF: 33 } : t >= mst(24, "22:00") ? { tempF: 28 } : {}));
  const up = B.changes(B.SAMPLE, base, wet, { limits: lim }).items.find((i) => i.id === "sm-upper").zones[0].list;
  A.ok(up.some((x) => x.key === "rain" && /^New: rain or mixed for 2 h from 8 PM$/.test(x.text)), JSON.stringify(up));
  A.ok(up.some((x) => x.key === "refreeze" && /from 10 PM \(refreeze\)$/.test(x.text)));
  const ev = B.changes(B.SAMPLE, base, run("x", (t) => (t >= mst(25, "10:00") && t < mst(25, "11:00") ? { gustMph: 28, precipIn: 0.02, ptype: "snow" } : {})), { limits: lim }).items.find((i) => i.id === "ev-race").zones[0].list;
  A.deepEqual(ev.map((x) => x.text), ["Gusts to 28 mph (was 10)", "New: precipitation for 1 h"]); });
test("what changed: missing hours are 'not compared', never better; an improvement needs the same hours", () => {
  const short = run("HRRR 12Z", same); short.area.bands.forEach((b) => { b.hours = b.hours.filter((h) => h.t < mst(25, "03:00")); });
  const c = B.changes(B.SAMPLE, base, short, { limits: lim }), lo = c.items.find((i) => i.id === "sm-lower");
  A.equal(lo.zones[0].list[0].key, "notcompared"); A.match(lo.zones[0].list[0].text, /^Not compared: 1 of 10 h missing from HRRR 12Z$/); A.equal(lo.changed, false); A.equal(lo.unknown, true);
  const better = B.changes(B.SAMPLE, run("a", (t) => (t >= mst(24, "20:00") && t < mst(24, "22:00") ? { wbF: 30 } : {})), run("b", same), { limits: lim }).items.find((i) => i.id === "sm-upper").zones[0].list;
  A.equal(better[0].key, "gained"); A.equal(better[0].trend, "better");
  const words = JSON.stringify(c); A.ok(!/\b(turn on|turn off|start the|stop the|assign|must|should|safe|unsafe|open the|close the|cleared)\b/i.test(words)); });

test("what changed (ws4): items not compared are counted; a wet-bulb gap isn't a lost hour; race gusts missing in one run say so", () => {
  const short = run("HRRR 12Z", same); short.area.bands.forEach((b) => { b.hours = b.hours.filter((h) => h.t < mst(25, "03:00")); });
  const c = B.changes(B.SAMPLE, base, short, { limits: lim }); A.equal(c.changed, 0); A.equal(c.unknown, 3, "sm-lower, gr-race and ev-race not compared");
  const gap = B.changes(B.SAMPLE, base, run("b", (t) => (t >= mst(24, "20:00") && t < mst(24, "22:00") ? { wbF: NaN, tempF: NaN } : {})), { limits: lim }).items.find((i) => i.id === "sm-upper");
  A.deepEqual(gap.zones[0].list.map((x) => [x.key, x.text]), [["partial", "2 h not compared: wet bulb missing in one run"]]); A.equal(gap.changed, false);
  const ev = B.changes(B.SAMPLE, base, run("HRRR 12Z", (t) => (t >= mst(25, "09:00") ? { gustMph: NaN } : {})), { limits: lim }).items.find((i) => i.id === "ev-race").zones[0].list;
  A.deepEqual(ev.map((x) => x.text), ["Gusts not compared: none in the HRRR 12Z"]); });
test("what changed: the real HRRR 06Z and 12Z runs of the quiet night (ws2's archive)", () => {
  const early = (() => { const j = require("./fixtures/mountain/quiet-2026-12-24-06z.json"); return D.toBands(D.build(j, { C }), j); })();
  const c = B.changes(B.SAMPLE, { label: "HRRR 06Z run", area: early.area }, { label: "HRRR 12Z run", area: quiet.area }, { limits: lim, wbF: S.wetBulbF });
  A.equal(c.unknown, 0, "the 06Z run covers the whole shift window");
  /* the runs differ (mid gust 54 vs 44 mph at 2 PM), but not on this plan's terms: upper is over the gust limit in both,
     the race gusts move by less than 5 mph. Locked so a change in either file shows here. */
  A.equal(c.changed, 0);
  A.ok(c.items.every((i) => i.zones.every((z) => z.list.every((x) => typeof x.text === "string" && x.text.length))));
  console.log("   06Z → 12Z: " + c.items.map((i) => `${i.id} ${i.zones.flatMap((z) => z.list.map((x) => x.text)).join("; ") || "no change"}`).join(" | ")); });
test("shared constraints: overlap over the entered capacity names the resource, the window and the competing items", () => {
  const items = (e) => B.board(B.SAMPLE, null, e || {}, { limits: lim }).items;
  const c = B.constraints(B.SAMPLE, items(), B.SAMPLE.sampleCaps);
  A.equal(c.over.length, 1); A.deepEqual({ ...c.over[0] }, { resource: "water", label: "Water", unit: "gpm", capacity: 1200, peak: 1600, from: mst(24, "18:00"), to: mst(25, "01:00"), items: ["sm-upper", "sm-lower"] });
  A.equal(B.constraints(B.SAMPLE, items(), { ...B.SAMPLE.sampleCaps, water: 1600 }).over.length, 0, "at capacity is not over");
  A.deepEqual(B.constraints(B.SAMPLE, items(), { crew: 3 }).over.map((o) => [o.resource, o.peak, o.items.join()]), [["crew", 4, "sm-upper,sm-lower"]]);
  A.deepEqual(B.constraints(B.SAMPLE, items(), { crew: 3 }).unset.map((u) => u.resource), ["pumps", "water"], "no capacity entered: listed, never flagged"); });
test("shared constraints: actual times and held items change the overlap; bad capacities are ignored", () => {
  const items = (e) => B.board(B.SAMPLE, null, e, { limits: lim }).items;
  const held = B.constraints(B.SAMPLE, items({ "sm-lower": { status: "held", reason: "pump repair" } }), B.SAMPLE.sampleCaps);
  A.equal(held.over.length, 0, "a held item draws nothing");
  const early = B.constraints(B.SAMPLE, items({ "sm-upper": { status: "done", actualStop: mst(24, "20:00") } }), B.SAMPLE.sampleCaps);
  A.equal(early.over[0].to, mst(24, "20:00"), "done early: the overlap ends at the actual stop");
  A.deepEqual(B.cleanCaps({ crew: "4", pumps: -1, water: "lots", power: 0 }, B.SAMPLE.resources), { crew: 4 }); });

console.log(`ok - ${n} shift board checks`);
