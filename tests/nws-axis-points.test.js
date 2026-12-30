/* O.Data.nwsAxis without the NWS grid (heads-up#84 8224476606 item 2): with our point files current and a known time zone
   the commercial briefing keeps a time axis, marked partial with the NWS reason, instead of disappearing as NO DATA.
   No zone is ever guessed: without one the result stays empty, with pointsOnly. With the grid, nothing changes. */
const assert = require("node:assert/strict"), D = require("../assets/ops-data.js");
const NOW = Date.UTC(2026, 11, 30, 14, 37), H = 3600e3, START = Date.UTC(2026, 11, 30, 14), NY = "America/New_York";
const until = START + 120 * H; // the furthest fresh point file ends 5 days out
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

// NWS grid down, points lookup fine (its zone known): an axis from the current hour to the file's end
const gridDown = { ok: true, reason: "", tz: NY, parts: { forecast: null, hourly: null, grid: null } };
let a = D.nwsAxis(gridDown, 7, NOW, until);
ok(!a.empty && a.ms.length === 120 && a.ms[0] === START && a.ms[119] === until - H, `grid down: 120 hourly steps from the current hour (${a.ms && a.ms.length})`);
ok(a.tz === NY && a.times[0] === "2026-12-30T09:00" && a.dtimes[0] === "2026-12-30", "grid down: local labels in the NWS point's zone");
ok(a.partial === "nws" && a.status.nws === "failed" && a.commercial === true && Object.keys(a.models).length === 0, "grid down: partial, NWS failed, no model yet");
ok(a.problems.length === 1 && /^NWS: /.test(a.problems[0]) && typeof a.nwsReason === "string", "grid down: the NWS failure is named");

// all of NWS down, the caller's own zone (an event's venue zone)
const allDown = { ok: false, reason: "NWS points lookup failed" };
a = D.nwsAxis(allDown, 7, NOW, until, NY);
ok(!a.empty && a.tz === NY && a.ms.length === 120 && a.nwsReason === "NWS points lookup failed" && a.problems[0] === "NWS: NWS points lookup failed", "all down + venue zone: partial axis, reason kept");
// capped at `days`
ok(D.nwsAxis(allDown, 3, NOW, START + 300 * H, NY).ms.length === 72, "never past the picker's days");

// never guessed: no zone (or a bad one) stays empty, with pointsOnly and an honest line
for (const z of [null, "", "Eastern", "Not/AZone", "EST", "UTC", "Etc/GMT+5", "EST5EDT", "US/Eastern"]) {  // fixed offsets and aliases too (ws2)
  a = D.nwsAxis(allDown, 7, NOW, until, z);
  ok(a.empty === true && a.pointsOnly === true && a.tz === null && a.times.length === 0, `no usable zone (${JSON.stringify(z)}): empty, pointsOnly`);
  ok(a.problems[0] === "NWS: NWS points lookup failed" && /time zone couldn't be looked up/.test(a.problems[1]), "no zone: says why");
}
// no point file reaching (no until), or one that already ended: empty as before, no pointsOnly
for (const u of [null, undefined, NaN, START - H, START]) {
  a = D.nwsAxis(allDown, 7, NOW, u, NY);
  ok(a.empty === true && !("pointsOnly" in a) && a.problems.length === 1, `no usable file end (${u}): empty as before`);
}
ok(D.nwsAxis(null, 7, NOW).empty === true && D.nwsAxis(undefined).problems[0] === "NWS: unavailable", "no NWS object at all: empty as before");

// with the grid: unchanged (not partial, NWS ok, runs to the grid's end)
const grid = { ok: true, tz: NY, parts: { grid: { properties: { validTimes: "2026-12-30T12:00:00+00:00/P7DT12H" } } } };
a = D.nwsAxis(grid, 7, NOW);
ok(!a.empty && !a.partial && a.status.nws === "ok" && a.problems.length === 0 && !("nwsReason" in a), "grid: not partial");
ok(a.ms[0] === START && a.ms.length === 7 * 24, "grid: from the current hour, at most the picker's days");
console.log(`ok - nws-axis-points (${n} checks)`);
