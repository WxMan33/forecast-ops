// Collector run check (assets/collector-runs.js): synthetic GitHub API answers, no network.
"use strict";
const assert = require("assert"), R = require("../assets/collector-runs.js");
let n = 0; const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; }, ok = (c, m) => { assert.ok(c, m); n++; };
const BILL = "The job was not started because recent account payments have failed or your spending limit needs to be increased. Please check the 'Billing & plans' section in your settings";
function api(map) { const calls = []; const f = async (p) => { calls.push(p); const k = Object.keys(map).find((x) => p.includes(x)); return k ? map[k] : { ok: false, status: 404, json: null }; }; f.calls = calls; return f; }
const runs = (...rs) => ({ ok: true, status: 200, json: { workflow_runs: rs } }), fail = (id) => ({ id, status: "completed", conclusion: "failure" });
(async () => {
  { const a = api({ "/workflows/": runs(fail(1)), "/runs/1/jobs": { ok: true, json: { jobs: [{ id: 9, steps: [], runner_name: null, conclusion: "failure" }] } }, "/check-runs/9/annotations": { ok: true, json: [{ message: BILL }] } });
    const r = await R.check(a, "o/r"); eq(r.alert.kind, "billing-refusal", "refused for billing: alerts"); ok(/Billing & plans/.test(r.alert.text) && /nobody is notified/.test(r.alert.text), "points to billing; claims no notification");
    ok(a.calls[0].includes("event=schedule") && a.calls[0].includes("per_page=5"), "reads only a few scheduled runs"); }
  { const a = api({ "/workflows/": runs(fail(1)), "/runs/1/jobs": { ok: true, json: { jobs: [{ id: 9, steps: [], runner_name: null, conclusion: "failure" }] } }, "/check-runs/9/annotations": { ok: false, status: 403 } });
    const r = await R.check(a, "o/r"); eq([r.alert.kind, r.classified[0].billing], ["rejected-before-start", null], "without Checks: read: refused, reason unknown (not guessed)");
    ok(/can't read GitHub's reason/.test(r.alert.text) && !/Checks: read/.test(r.alert.text), "says the reason is unreadable without asking for more token scope"); }
  { const r = await R.check(api({ "/workflows/": { ok: false, status: 403 } }), "o/r"); eq(r.alert.kind, "unreadable", "without Actions: read: says the check is unavailable");
    ok(/cannot read workflow runs/.test(r.alert.text) && !/Actions: read/.test(r.alert.text), "says the check is unavailable without asking for more token scope"); }
  { const r = await R.check(api({ "/workflows/": runs(fail(1)), "/runs/1/jobs": { ok: false, status: 403 } }), "o/r"); eq(r.alert.kind, "unreadable", "jobs unreadable: unavailable, not ok"); }
  { const r = await R.check(api({ "/workflows/": runs({ id: 1, status: "completed", conclusion: "success" }) }), "o/r"); eq(r.alert, null, "latest run succeeded: no banner"); }
  { const ran = { ok: true, json: { jobs: [{ id: 9, steps: [{ name: "x" }], runner_name: "GitHub Actions 3" }] } };
    const a = api({ "/workflows/": runs(fail(1), fail(2)), "/runs/1/jobs": ran, "/runs/2/jobs": ran, "/annotations": { ok: true, json: [{ message: "Process completed with exit code 1." }] } });
    eq((await R.check(a, "o/r")).alert.kind, "runtime-failure", "two runtime failures in a row: warning");
    const b = api({ "/workflows/": runs(fail(1), { id: 2, status: "completed", conclusion: "success" }), "/runs/1/jobs": ran, "/annotations": { ok: true, json: [] } });
    eq((await R.check(b, "o/r")).alert, null, "one runtime failure: no banner"); }
  /* several jobs: the billing message is in the second job's annotations */
  { const nr = (id) => ({ id, steps: [], runner_name: null, conclusion: "failure" });
    const a = api({ "/workflows/": runs(fail(1)), "/runs/1/jobs": { ok: true, json: { jobs: [nr(8), nr(9)] } }, "/check-runs/8/annotations": { ok: true, json: [{ message: "other" }] }, "/check-runs/9/annotations": { ok: true, json: [{ message: BILL }] } });
    const r = await R.check(a, "o/r"); eq(r.alert.kind, "billing-refusal", "two jobs: billing found in the second job"); ok(a.calls.some((c) => c.includes("/check-runs/9/")), "every unstarted job's message is read");
    const b = api({ "/workflows/": runs(fail(1)), "/runs/1/jobs": { ok: true, json: { jobs: [nr(8), nr(9)] } }, "/check-runs/8/annotations": { ok: false, status: 403 }, "/check-runs/9/annotations": { ok: true, json: [{ message: BILL }] } });
    eq((await R.check(b, "o/r")).alert.kind, "billing-refusal", "one job's message unreadable, the other's read: still recognised");
    const c = api({ "/workflows/": runs(fail(1)), "/runs/1/jobs": { ok: true, json: { jobs: [nr(8), { id: 9, steps: [{ name: "x" }], runner_name: "r", conclusion: "failure" }] } }, "/annotations": { ok: true, json: [{ message: BILL }] } });
    eq((await R.check(c, "o/r")).alert, null, "one of two jobs ran: a single runtime failure, no refusal banner"); }
  /* incomplete evidence: billing stays UNKNOWN unless a marker was actually found */
  { const nr = (id) => ({ id, steps: [], runner_name: null, conclusion: "failure" }), jobs = (...j) => ({ ok: true, json: { jobs: j } });
    const a = api({ "/workflows/": runs(fail(1)), "/runs/1/jobs": jobs(nr(8), nr(9)), "/check-runs/8/annotations": { ok: true, json: [{ message: "Process completed with exit code 1." }] }, "/check-runs/9/annotations": { ok: false, status: 403 } });
    const ra = await R.check(a, "o/r");
    eq([ra.classified[0].kind, ra.classified[0].billing, ra.alert.kind], ["rejected-before-start", null, "rejected-before-start"], "one job unreadable, the readable one has no marker: billing unknown, not 'not billing'");
    ok(/can't read GitHub's reason for every job/.test(ra.alert.text), "the banner says the reason is incomplete");
    const b = api({ "/workflows/": runs(fail(1)), "/runs/1/jobs": jobs(nr(5), nr(6), nr(7), nr(8)), "/annotations": { ok: true, json: [{ message: "other" }] } });
    const rb = await R.check(b, "o/r");
    eq([rb.classified[0].billing, b.calls.filter((c) => c.includes("/annotations")).length], [null, 3], "four unstarted jobs, three read (cap), no marker: billing unknown");
    const c = api({ "/workflows/": runs(fail(1)), "/runs/1/jobs": jobs(nr(8), nr(9)), "/check-runs/8/annotations": { ok: true, json: [{ message: BILL }] }, "/check-runs/9/annotations": { ok: false, status: 403 } });
    const rc = await R.check(c, "o/r");
    eq([rc.classified[0].billing, rc.alert.kind], [true, "billing-refusal"], "a confirmed billing marker stays confirmed when another job is unreadable");
    const d = api({ "/workflows/": runs(fail(1)), "/runs/1/jobs": jobs(nr(8), nr(9)), "/annotations": { ok: true, json: [{ message: "other" }] } });
    eq((await R.check(d, "o/r")).classified[0].billing, false, "every job read and no marker: known not billing"); }
  /* cancelled and skipped are not refusals, and are passed over */
  { const can = { id: 3, status: "completed", conclusion: "cancelled" }, skp = { id: 4, status: "completed", conclusion: "skipped" };
    const a = api({ "/workflows/": runs(can, skp) }); eq((await R.check(a, "o/r")).alert, null, "cancelled and skipped runs: no banner"); eq(a.calls.length, 1, "their jobs aren't even read");
    const b = api({ "/workflows/": runs(can, fail(1)), "/runs/1/jobs": { ok: true, json: { jobs: [{ id: 9, steps: [], runner_name: null, conclusion: "failure" }] } }, "/annotations": { ok: true, json: [{ message: BILL }] } });
    eq((await R.check(b, "o/r")).alert.kind, "billing-refusal", "a newer cancelled run doesn't hide the refusal before it");
    const c = api({ "/workflows/": runs(fail(1)), "/runs/1/jobs": { ok: true, json: { jobs: [{ id: 9, steps: [], runner_name: null, conclusion: "cancelled" }] } }, "/annotations": { ok: true, json: [{ message: BILL }] } });
    eq((await R.check(c, "o/r")).classified[0].kind, "cancelled", "a job cancelled before it started is not a refusal"); }
  /* request budget: at most 3 failed runs' jobs are read */
  { const ran = { ok: true, json: { jobs: [{ id: 9, steps: [{ name: "x" }], runner_name: "r", conclusion: "failure" }] } };
    const a = api({ "/workflows/": runs(fail(1), fail(2), fail(3), fail(4), fail(5)), "/jobs": ran });
    const r = await R.check(a, "o/r"); eq(a.calls.filter((c) => c.endsWith("/jobs")).length, 3, "jobs read for 3 runs at most"); eq(r.classified.slice(3).map((x) => x.kind), ["not-checked", "not-checked"], "the rest are marked not checked, not guessed"); }
  /* stale answers: a check started for one repo or token never draws after either changed, or after a newer check */
  { let key = "o/r\ntok1"; const g = R.latestOnly(() => key), drawn = [];
    const d1 = g.start(); key = "o/r\ntok2"; d1((v) => drawn.push(v))("old-token"); eq(drawn, [], "token changed while waiting: the answer is dropped");
    const d2 = g.start(); key = "x/y\ntok2"; d2((v) => drawn.push(v))("old-repo"); eq(drawn, [], "repository changed while waiting: dropped");
    const d3 = g.start(), d4 = g.start(); d3((v) => drawn.push(v))("older"); d4((v) => drawn.push(v))("newest"); eq(drawn, ["newest"], "an older check finishing late is dropped; the newest draws");
    const d5 = g.start(); g.invalidate(); d5((v) => drawn.push(v))("cleared"); eq(drawn, ["newest"], "after the page clears the banner, a pending answer is dropped"); }
  console.log(`ok - ${n} collector run checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
