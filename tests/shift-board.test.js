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
  A.deepEqual(t["ev-race"], ["gusts to 44 mph, no precipitation during the race", "1 h past the end of the forecast"]);
  A.ok(Math.abs(B.rhFrom(20, 10) - 64.6) < 1, "RH from dew point (Magnus)"); });

test("wording: no commands, assignments or decisions in the board's own text", () => {
  const b = B.board(B.SAMPLE, quiet.area, {}, { limits: lim, wbF: S.wetBulbF });
  const words = JSON.stringify(b.items.map((i) => [i.notes, i.flags]));
  A.ok(!/\b(turn on|turn off|start the|stop the|assign|must|should|safe|unsafe|open the|close the|cleared)\b/i.test(words)); });

console.log(`ok - ${n} shift board checks`);
