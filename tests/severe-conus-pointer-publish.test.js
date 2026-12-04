// Run with: node tests/severe-conus-pointer-publish.test.js   (offline; in-memory store AND a disposable real git repo)
// End-to-end check of the proposed staged pointer writer (tools/severe/conus-pointer-publish.js) with the prototype
// viewer (tools/severe/conus-snapshot.js, refSource 'pointer'). The same scenario runs against both stores.
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const {execFileSync} = require("child_process");
const W = require("../tools/severe/conus-pointer-publish.js");
const S = require("../tools/severe/conus-snapshot.js");
const {generation} = require("./severe-conus-snapshot-fixtures.js");
let n = 0;
// The scenarios run on the trial target (explicit branch + tag namespace); a seeded production namespace is checked
// separately (isolation) to stay untouched.
const T = W.TRIAL, BR = T.branch, NS = T.ns, H = s => Date.parse(s), HOUR = 36e5;
const G = {...T, cleanup: "guarded"};   // the optional guarded-cleanup mode (not used by the trial plan)
const feedOf = g => Object.fromEntries(Object.entries(g.files).map(([p, b]) => [p, Buffer.from(b)]));
const idxOf = g => Buffer.from(g.files[W.INDEX]);

async function scenario(label, store, clock) {
  const eq = (a, b, m) => { assert.deepStrictEqual(a, b, `[${label}] ${m}`); n++; };
  const ok = (v, m) => { assert.ok(v, `[${label}] ${m}`); n++; };
  // Every commit reachable from the feed branch: the staging-isolation check reads the whole branch history.
  const branchHas = bytes => { for (let s = store.head(BR); s; s = store.parentOf(s)) { const b = store.read(s, W.INDEX); if (b && b.equals(bytes)) return true; } return false; };
  const PCFG = {owner: "o", repo: "r", branch: BR, refSource: "pointer"};
  const venv = () => ({now: clock.now, sha256: W.envFor(store).sha256, get: async url => {
    if (url.includes(`/${BR}/${W.POINTER}`)) { const b = store.read(store.head(BR), W.POINTER); return b ? {status: 200, bytes: new Uint8Array(b)} : {status: 404, bytes: new Uint8Array()}; }
    return W.envFor(store).get(url); }});
  const view = prev => S.refresh(PCFG, venv(), prev);

  // 1. First publish: staged on its tag, read back, then the branch gets the feed + pointer naming the tag commit.
  clock.set(H("2026-12-04T15:20:00Z"));
  const g4 = generation("04");
  let r = await W.publish(store, feedOf(g4), T);
  eq([r.ok, r.tag, store.tagGet(r.tag)], [true, "severe-conus-trial/gen/202612041200-r0", r.feed], "first publish: tag holds the validated candidate");
  const p = W.readPointer(store, store.head(BR));
  eq([p.feed_commit, p.cycle, p.revision], [r.feed, "2026-12-04T12:00:00+00:00", 0], "pointer names the tag commit, cycle and revision");
  ok(store.read(store.head(BR), W.INDEX).equals(idxOf(g4)), "branch carries the same validated index bytes for branch readers");
  let v = await view(null);
  eq([v.outcome, v.snapshot.ref, v.snapshot.current.id], ["replaced", r.feed, "current-2026-12-04"], "viewer installs it via the pointer");
  let installed = v.snapshot;

  // 2. Identical retry: success without republishing.
  const head1 = store.head(BR);
  r = await W.publish(store, feedOf(g4), T);
  eq([r.ok, r.noop, r.decision, store.head(BR)], [true, true, "identical_retry", head1], "identical retry: success, branch untouched");

  // 3. Read-back fails (contours belong to another case): default KEEP mode, so the tag stays (never pointed to; a
  //    retention matter), and the branch never saw it.
  clock.set(H("2026-12-05T15:20:00Z"));
  const bad5 = generation("05", {contourCaseSha: "d".repeat(64)});
  r = await W.publish(store, feedOf(bad5), T);
  eq([r.ok, r.stage, r.error, store.tagGet(r.tag) !== null, store.head(BR), r.cleanup.deleted], [false, "readback", "identity", true, head1, false], "failed read-back (keep mode): stop, tag kept, branch unchanged");
  eq(W.retentionPlan(store, T, clock.now()).keep.find(t => t.name === r.tag).why, "never pointed to", "kept failed candidate is a never-pointed tag for retention");
  ok(!branchHas(idxOf(bad5)), "staging isolation: the rejected payload never appears in branch history");

  // Keep mode consumes the failed candidate's revision: the corrected rebuild of the same cycle cannot reuse r0 ...
  r = await W.publish(store, feedOf(generation("05")), T);
  eq([r.ok, r.decision], [false, "revision_taken"], "keep mode: the failed r0 holds its revision; a corrected r0 is refused");
  // 4. ... so it is published as revision 1. Then a LATE run of the older Dec 4 cycle (revision 1, later built_at): refused.
  const g5 = generation("05", {revision: 1});
  r = await W.publish(store, feedOf(g5), T); ok(r.ok, "Dec 5 published");
  v = await view(installed); eq([v.outcome, v.snapshot.current.id], ["replaced", "current-2026-12-05"], "viewer installs Dec 5"); installed = v.snapshot;
  const head5 = store.head(BR);
  clock.set(H("2026-12-05T18:00:00Z"));
  const late4 = generation("04", {revision: 1, builtAt: "2026-12-05T17:59:00+00:00", fills: {late: 1}});
  r = await W.publish(store, feedOf(late4), T);
  eq([r.ok, r.decision, store.head(BR)], [false, "older_than_pointer", head5], "late older-cycle run with later built_at: refused");
  ok(!branchHas(idxOf(late4)), "staging isolation: refused older cycle never on the branch");

  // 5. Correction within the cycle: explicit revision 2 -> newer, published, installed.
  const fix5 = generation("05", {revision: 2, fills: {fix: 1}});
  r = await W.publish(store, feedOf(fix5), T);
  v = await view(installed);
  eq([r.ok, v.outcome, JSON.stringify(v.snapshot.contours.fills)], [true, "replaced", '{"fix":1}'], "same-cycle correction (revision 2): published and installed");
  installed = v.snapshot;
  // Revision 2 again with different bytes: the revision number is taken.
  const clash = generation("05", {revision: 2, fills: {other: 1}});
  r = await W.publish(store, feedOf(clash), T);
  eq([r.ok, r.stage, r.decision], [false, "stage", "revision_taken"], "same revision, different content: refused at staging");
  ok(!branchHas(idxOf(clash)) || idxOf(clash).equals(idxOf(fix5)), "staging isolation for the clash");

  // 6. Overlapping publishers: A (Dec 6 r0) is about to publish when B (Dec 6 r1) lands first. A's CAS fails, it
  //    re-reads, sees the newer generation and refuses.
  clock.set(H("2026-12-06T15:20:00Z"));
  const A = generation("06", {fills: {a: 1}}), Bg = generation("06", {revision: 1, fills: {b: 1}});
  let rB = null;
  r = await W.publish(store, feedOf(A), {...T, beforePointer: async i => { if (i === 0) rB = await W.publish(store, feedOf(Bg), T); }});
  eq([rB.ok, r.ok, r.decision], [true, false, "older_than_pointer"], "overlap: B lands, A re-reads and refuses");
  eq(W.readPointer(store, store.head(BR)).feed_commit, rB.feed, "pointer names B");
  ok(!branchHas(idxOf(A)), "staging isolation: A's payload never on the branch");
  v = await view(installed); eq(JSON.stringify(v.snapshot.contours.fills), '{"b":1}', "viewer installs B"); installed = v.snapshot;

  // 7. Failed pointer push: someone else moves the branch before every attempt -> push_failed, viewer coherent.
  clock.set(H("2026-12-07T15:20:00Z"));
  const g7 = generation("07");
  const foreign = () => { const h = store.head(BR); store.push(BR, h, store.commit(h, {"README.txt": Buffer.from(String(Math.random()))}, "foreign")); };
  // A foreign commit that lands BEFORE the writer reads the head is simply a newer base: the publish succeeds on it.
  r = await W.publish(store, feedOf(g7), {...T, beforePointer: async i => { if (i === 0) foreign(); }});
  eq([r.ok, store.read(store.head(BR), "README.txt") !== null], [true, true], "foreign commit before the read: publish rebases onto it");
  // Moving the branch between the writer's read and its compare-and-swap push, on every attempt: push_failed.
  const raceStore = Object.create(store); let races = 3;
  raceStore.push = (b, e, s) => { if (races-- > 0) { foreign(); return store.push(b, e, s); } return store.push(b, e, s); };
  const g7b = generation("07", {revision: 1, fills: {race: 1}});
  r = await W.publish(raceStore, feedOf(g7b), {...T, tries: 3});
  eq([r.ok, r.decision], [false, "push_failed"], "branch moves before each of 3 CAS pushes: push_failed, reported");
  ok(!branchHas(idxOf(g7b)), "failed pointer write: payload never on the branch");
  v = await view(installed); ok(v.outcome === "replaced" || v.outcome === "unchanged", "viewer stays on a coherent generation");
  installed = v.snapshot;

  // 8. Invalid existing pointer: STOP; with recovery, the last good generation is re-verified first.
  const hbad = store.head(BR); store.push(BR, hbad, store.commit(hbad, {[W.POINTER]: Buffer.from("{garbage")}, "corrupt pointer"));
  clock.set(H("2026-12-08T15:20:00Z"));
  const g8 = generation("08");
  r = await W.publish(store, feedOf(g8), T);
  eq([r.ok, r.decision], [false, "pointer_invalid"], "invalid pointer: advancement stops");
  ok(!branchHas(idxOf(g8)), "staging isolation while stopped");
  r = await W.publish(store, feedOf(g8), {...T, recover: true});
  eq([r.ok, /recovery/.test(r.log.join(" "))], [true, true], "documented recovery: last good generation re-verified, then publish");
  // Recovery refuses an OLDER candidate than the last good generation.
  const old3 = generation("03"); const hb2 = store.head(BR);
  store.push(BR, hb2, store.commit(hb2, {[W.POINTER]: Buffer.from("[]")}, "corrupt again"));
  r = await W.publish(store, feedOf(old3), {...T, recover: true});
  eq([r.ok, r.decision], [false, "older_than_pointer"], "recovery orders against the last good generation (Dec 8): Dec 3 refused");
  r = await W.publish(store, feedOf(g8), {...T, recover: true});
  eq([r.ok, r.noop || false], [true, false], "recovery republishes the last good generation's pointer");
  return {installed};
}

async function retention(label, store, clock) {
  const eq = (a, b, m) => { assert.deepStrictEqual(a, b, `[${label}] ${m}`); n++; };
  // More than 2 publishes within 24 h: four revisions of the Dec 10 cycle 3 h apart.
  const gens = [0, 1, 2, 3].map(rv => generation("10", {revision: rv, fills: {rv}}));
  const tags = [];
  for (const [i, g] of gens.entries()) { clock.set(H("2026-12-10T15:00:00Z") + i * 3 * HOUR); const r = await W.publish(store, feedOf(g), T); tags.push(r.tag); }
  clock.set(H("2026-12-10T15:00:00Z") + 10 * HOUR);
  let plan = W.retentionPlan(store, T, clock.now());
  const keep = new Set(plan.keep.map(t => t.name));
  eq(tags.every(t => keep.has(t)), true, "4 publishes in 12 h: current + all 3 retired targets kept (not just the previous one)");
  eq(plan.keep.find(t => t.name === tags[3]).why, "current target", "current target identified");
  // Retired targets stay until the later of retired+24 h and their own valid_end (Dec 12 12Z for the Dec 10 cycle).
  plan = W.retentionPlan(store, T, H("2026-12-12T11:59:00Z"));
  eq(tags.slice(0, 3).every(t => plan.keep.some(k => k.name === t)), true, "retired targets kept through their valid_end");
  plan = W.retentionPlan(store, T, H("2026-12-12T12:00:00Z"));
  const del = new Set(plan.delete.map(t => t.name));
  eq([tags.slice(0, 3).every(t => del.has(t)), del.has(tags[3])], [true, false], "after valid_end and 24 h: retired deleted, current never");
  // An invalid pointer deletes nothing.
  const h = store.head(BR); store.push(BR, h, store.commit(h, {[W.POINTER]: Buffer.from("x")}, "bad"));
  eq(W.retentionPlan(store, T, H("2027-01-01T00:00:00Z")).delete, [], "invalid current pointer: retention deletes nothing");
}

/* Identical-retry races against a failed read-back's cleanup, and the reports job (R4) as a second producer. */
async function races(label, store, clock) {
  const eq = (a, b, m) => { assert.deepStrictEqual(a, b, `[${label}] ${m}`); n++; };
  const ok = (v, m) => { assert.ok(v, `[${label}] ${m}`); n++; };
  // Writer A sees a transient failure reading the candidate back (every pinned index read fails); writer B, the
  // identical retry of the same generation, reads it fine. Only reads go through `flaky`; all writes are A's own.
  const flaky = Object.create(store); flaky.read = (sha, p) => p === W.INDEX ? null : store.read(sha, p);
  const deferred = () => { let f; const pr = new Promise(r => { f = r; }); return {pr, go: f}; };
  const current = () => W.readPointer(store, store.head(BR));
  const loads = async sha => { try { await S.loadAt({owner: "o", repo: "r", branch: BR}, W.envFor(store), sha); return true; } catch (e) { return false; } };
  const cycles = () => { const out = []; for (let s = store.head(BR); s; s = store.parentOf(s)) { const q = W.readPointer(store, s); if (q && !q.invalid) out.unshift(q.cycle + "/r" + q.revision); } return out; };
  const monotone = list => list.every((x, i) => i === 0 || x >= list[i - 1]);
  clock.set(H("2026-12-13T15:20:00Z"));
  await W.publish(store, feedOf(generation("13")), T);

  // C1. B makes the generation current BEFORE A's cleanup runs: the cleanup sees it named and keeps the tag.
  clock.set(H("2026-12-14T15:20:00Z"));
  const g14 = generation("14"); let rB;
  let rA = await W.publish(flaky, feedOf(g14), {...G, beforeCleanup: async () => { rB = await W.publish(store, feedOf(g14), T); }});
  eq([rA.ok, rA.stage, rA.cleanup], [false, "readback", {deleted: false, kept: "named by the current pointer"}], "C1: A's read-back fails; cleanup keeps the tag B made current");
  eq([rB.ok, current().feed_commit, store.tagGet(rB.tag)], [true, rB.feed, rB.feed], "C1: B's generation is current and its tag still names it");
  ok(await loads(current().feed_commit), "C1: the current pointer target still loads pinned");
  ok(/reuse|identical candidate already staged/.test(rB.log.join(" ")), "C1: B reused A's staged tag (identical retry)");

  // C2. A's cleanup runs AFTER B's read-back but BEFORE B's pointer push: A may delete (nothing names it yet), and
  //     B's pre-push check re-creates the tag at the same commit before publishing.
  clock.set(H("2026-12-15T15:20:00Z"));
  const g15 = generation("15"), gateA = deferred();
  const pA = W.publish(flaky, feedOf(g15), {...G, beforeCleanup: () => gateA.pr});
  rB = await W.publish(store, feedOf(g15), {...T, beforePointer: async i => { if (i === 0) { gateA.go(); rA = await pA; } }});
  eq([rA.stage, rA.cleanup.deleted], ["readback", true], "C2: A's cleanup deleted the tag while nothing named it");
  eq([rB.ok, store.tagGet(rB.tag), current().feed_commit], [true, rB.feed, rB.feed], "C2: B re-created the tag before its push; pointer and tag agree");
  ok(/re-created .* before publishing/.test(rB.log.join(" ")), "C2: re-creation logged");
  ok(await loads(current().feed_commit), "C2: current target loads pinned");

  // C3. A's cleanup lands between B's pre-push check and B's push: B's post-push check re-creates it.
  clock.set(H("2026-12-16T15:20:00Z"));
  const g16 = generation("16"), gate3 = deferred();
  const pA3 = W.publish(flaky, feedOf(g16), {...G, beforeCleanup: () => gate3.pr});
  rB = await W.publish(store, feedOf(g16), {...T, beforePush: async i => { if (i === 0) { gate3.go(); rA = await pA3; } }});
  eq([rA.cleanup.deleted, rB.ok, rB.tagCheck, store.tagGet(rB.tag), current().feed_commit], [true, true, "restored", rB.feed, rB.feed],
     "C3: deleted between check and push; B's post-push check re-creates the tag");

  // C4. The tag was moved by someone else before A's cleanup: the conditional delete refuses; the foreign tag stays.
  clock.set(H("2026-12-17T15:20:00Z"));
  const g17 = generation("17"); let other;
  rA = await W.publish(flaky, feedOf(g17), {...G, beforeCleanup: async () => {
    other = store.head(BR); const t = W.tagName(W.keyOfIndex(JSON.parse(idxOf(g17).toString())), NS);
    assert.ok(store.tagDeleteIf(t, store.tagGet(t)) && store.tagCreate(t, other)); }});
  eq([rA.cleanup, store.tagGet(rA.tag)], [{deleted: false, kept: "tag no longer names this commit"}, other], "C4: moved tag: conditional delete refused, tag left alone");
  store.tagDeleteIf(rA.tag, other);

  // C5. An invalid current pointer: cleanup deletes nothing (it cannot tell what is named).
  const hv = store.head(BR); store.push(BR, hv, store.commit(hv, {[W.POINTER]: Buffer.from("{")}, "corrupt"));
  rA = await W.publish(flaky, feedOf(generation("18")), G);
  eq([rA.stage, rA.cleanup, store.tagGet(rA.tag) !== null], ["readback", {deleted: false, kept: "current pointer invalid"}, true], "C5: invalid pointer: cleanup keeps the tag");
  const hv2 = store.head(BR); store.push(BR, hv2, store.commit(hv2, {[W.POINTER]: store.read(hv, W.POINTER)}, "restore pointer"));

  // Reports job (R4 reader) as a producer: derive revision+1 from the CURRENT pointer target, publish via the writer.
  const addReports = async (files, k) => {
    const out = {...files}, ix = JSON.parse(Buffer.from(files[W.INDEX]).toString());
    const rec = Buffer.from(JSON.stringify({case_id: "replay-2024-05-25", count: 3}));
    out["assets/severe-conus/reports-2024-05-25.json"] = rec;
    ix.revision = k.revision + 1; ix.reports_source = {file: "fixture", sha256: "e".repeat(64)};
    ix.cases.find(c => c.kind === "replay").reports = {status: "available", file: "reports-2024-05-25.json", count: 3};
    out[W.INDEX] = Buffer.from(JSON.stringify(ix));
    return out;
  };
  let d = await W.derive(store, addReports, T);
  eq([d.ok, current().cycle, current().revision], [true, "2026-12-16T12:00:00+00:00", 1], "reports: published as revision 1 of the current cycle");
  ok(store.read(current().feed_commit, "assets/severe-conus/reports-2024-05-25.json") !== null && await loads(current().feed_commit), "reports: records in the pinned target, which loads");
  // A new cycle lands while the reports job is working: its Dec 16 r2 candidate is refused, it re-derives on Dec 19.
  clock.set(H("2026-12-19T15:20:00Z"));
  let landed = false;
  d = await W.derive(store, async (files, k) => { if (!landed) { landed = true; ok((await W.publish(store, feedOf(generation("19")), T)).ok, "new cycle lands mid-job"); } return addReports(files, k); }, T);
  eq([d.ok, current().cycle, current().revision], [true, "2026-12-19T12:00:00+00:00", 1], "reports: refused on the old cycle, re-derived as Dec 19 r1");
  ok(/re-deriving/.test(d.log.join(" ")), "reports: re-derivation logged");
  ok(monotone(cycles()), "pointer history never goes back in (cycle, revision): " + cycles().slice(-4).join(" "));
  // Without re-derivation the stale candidate is simply refused; the branch never carries it.
  clock.set(H("2026-12-20T15:20:00Z"));
  let staleIdx = null;
  d = await W.derive(store, async (files, k) => { const o = await addReports(files, k); staleIdx = o[W.INDEX];
    await W.publish(store, feedOf(generation("20")), T); return o; }, {...T, rounds: 1});
  eq([d.ok, d.decision, current().cycle], [false, "pointer_kept_moving", "2026-12-20T12:00:00+00:00"], "reports with no rounds left: stale candidate refused, newer cycle stays");
  let onBranch = false; for (let s = store.head(BR); s; s = store.parentOf(s)) { const b = store.read(s, W.INDEX); if (b && b.equals(Buffer.from(staleIdx))) onBranch = true; }
  ok(!onBranch, "stale reports candidate never on the branch");
  // A transform that does not produce revision+1 of the same cycle is refused before staging.
  d = await W.derive(store, async (files, k) => { const o = await addReports(files, k); const ix = JSON.parse(o[W.INDEX].toString()); ix.revision = 7; o[W.INDEX] = Buffer.from(JSON.stringify(ix)); return o; }, T);
  eq([d.ok, d.decision], [false, "not_a_successor"], "reports: a non-successor revision is refused");
  // Pruning goes through the same guard: the current target is never deleted.
  const pr = W.prune(store, T, H("2027-02-01T00:00:00Z"));
  eq([pr.length > 5, pr.every(x => x.deleted), store.tags(NS).map(t => t.sha)], [true, true, [current().feed_commit]], "prune: retired/abandoned tags deleted via guard, only the current target kept");
  // A retired generation pointed to again (e.g. the documented recovery) between the pruner's check and its delete:
  // the post-delete re-check re-creates the tag at once.
  const p20 = store.read(store.head(BR), W.POINTER), t20 = current();
  clock.set(H("2026-12-21T15:20:00Z")); ok((await W.publish(store, feedOf(generation("21")), T)).ok, "Dec 21 retires Dec 20");
  const tag20 = W.tagName(t20, NS), wrap = Object.create(store);
  wrap.tagDeleteIf = (name, sha) => { const r = store.tagDeleteIf(name, sha); const h = store.head(BR); store.push(BR, h, store.commit(h, {[W.POINTER]: p20}, "repoint")); return r; };
  const gd = W.guardedDelete(wrap, T, tag20, t20.feed_commit, {retired: true});
  eq([gd.deleted, gd.restored, store.tagGet(tag20)], [false, true, t20.feed_commit], "pruner: target re-pointed mid-delete is restored at once");
}

/* Round 8: namespace isolation (trial vs production), stop-before-repair, failed post-publish tag check.
   `refs()` lists every ref on the remote as "name sha" lines. */
async function round8(label, store, clock, refs) {
  const eq = (a, b, m) => { assert.deepStrictEqual(a, b, `[${label}] ${m}`); n++; };
  const ok = (v, m) => { assert.ok(v, `[${label}] ${m}`); n++; };
  const P = W.PROD, TR = W.TRIAL;
  const throwsMsg = f => { try { f(); return null; } catch (e) { return e.message; } };
  // Explicit namespace is required everywhere; no production default exists.
  ok(/explicit target/.test(await W.publish(store, feedOf(generation("01")), {branch: TR.branch}).catch(e => e.message)), "publish without ns refused");
  ok(/explicit target/.test(throwsMsg(() => W.retentionPlan(store, {branch: TR.branch}, 0))), "retentionPlan without ns refused");
  ok(/explicit target/.test(throwsMsg(() => W.audit(store, {ns: TR.ns}))), "audit without branch refused");
  // Seed PRODUCTION: two publishes on the production branch and namespace, plus a NEWER production generation (Dec 9)
  // that a namespace leak in recovery would pick up.
  clock.set(H("2026-12-01T15:20:00Z")); ok((await W.publish(store, feedOf(generation("01")), P)).ok, "seed prod Dec 1");
  clock.set(H("2026-12-02T15:20:00Z")); ok((await W.publish(store, feedOf(generation("02")), P)).ok, "seed prod Dec 2");
  clock.set(H("2026-12-09T15:20:00Z")); ok((await W.publish(store, feedOf(generation("09")), P)).ok, "seed prod Dec 9");
  const prodRefs = () => refs().filter(l => !l.startsWith("refs/heads/" + TR.branch + " ") && !l.startsWith("refs/tags/" + TR.ns)).sort();
  const before = prodRefs();
  ok(before.length >= 4 && before.some(l => l.startsWith("refs/heads/" + P.branch + " ")), "production refs seeded: " + before.length);
  // The trial runs ONLY through a write-scoped store.
  const ts = W.scoped(store, TR);
  ok(/outside trial scope/.test(throwsMsg(() => ts.push(P.branch, store.head(P.branch), store.head(P.branch)))), "scoped store refuses the production branch");
  ok(/outside trial scope/.test(throwsMsg(() => ts.tagCreate(P.ns + "x", store.head(P.branch)))), "scoped store refuses a production tag");
  eq(ts.writes(), ["refs/heads/claude/severe-conus-pointer-trial", "refs/tags/severe-conus-trial/gen/*"], "exact refs the trial can write");
  // Trial publication, a failed read-back (keep mode), recovery, retention plan, audit.
  clock.set(H("2026-12-04T15:20:00Z"));
  let r = await W.publish(ts, feedOf(generation("04")), TR); ok(r.ok && r.tag.startsWith(TR.ns), "trial publish into trial namespace");
  r = await W.publish(ts, feedOf(generation("05", {contourCaseSha: "d".repeat(64)})), TR);
  eq([r.stage, r.cleanup.deleted, ts.tagGet(r.tag) !== null], ["readback", false, true], "trial failed read-back: tag KEPT (no cleanup)");
  const h = ts.head(TR.branch); ts.push(TR.branch, h, ts.commit(h, {[W.POINTER]: Buffer.from("{")}, "corrupt trial pointer"));
  r = await W.publish(ts, feedOf(generation("06")), {...TR, recover: true});
  ok(r.ok && /last good generation severe-conus-trial\/gen\/202612041200-r0/.test(r.log.join(" ")), "recovery orders against the TRIAL last good generation (Dec 4), not production's newer Dec 9");
  const plan = W.retentionPlan(ts, TR, H("2027-01-01T00:00:00Z"));
  ok([...plan.keep, ...plan.delete].every(t => t.name.startsWith(TR.ns)), "retention plan lists trial tags only");
  ok(W.audit(ts, TR).ok, "trial audit clean");
  eq(prodRefs(), before, "every production ref (branch and tags) is byte-identical after trial publish, recovery and planning");
  ok(W.audit(store, P).ok, "production audit still clean");

  // Stop-before-repair (why the trial uses keep mode). S1: guarded cleanup; between A's check and its delete, B
  // publishes the same generation; A deletes and the process dies before its re-check/restore.
  clock.set(H("2026-12-07T15:20:00Z"));
  const g7 = generation("07"), flaky = Object.create(ts); flaky.read = (sha, p) => p === W.INDEX ? null : ts.read(sha, p);
  let deletes = 0;
  flaky.tagDeleteIf = (name, sha) => { deletes++; const d = ts.tagDeleteIf(name, sha);
    // B's pointer lands just before the delete (B's own tag checks passed while the tag still existed).
    const hh = ts.head(TR.branch), ix = idxOf(g7);
    ts.push(TR.branch, hh, ts.commit(hh, {...feedOf(g7), [W.POINTER]: Buffer.from(JSON.stringify({schema: "severe-conus-pointer/2", feed_commit: sha,
      cycle: "2026-12-07T12:00:00+00:00", revision: 0, built_at: "2026-12-07T15:20:00+00:00", index_sha256: require("crypto").createHash("sha256").update(ix).digest("hex")}))}, "B"));
    throw new Error("process died"); };
  let died = await W.publish(flaky, feedOf(g7), {...TR, cleanup: "guarded"}).catch(e => e.message);
  eq([died, deletes], ["process died", 1], "S1: guarded cleanup died after its delete");
  let a = W.audit(ts, TR);
  eq([a.ok, a.issues], [false, ["current_target_untagged"]], "S1: audit detects the current target without its tag");
  let rp = W.repairTag(ts, TR); eq([rp.repaired, rp.after.ok], [true, true], "S1: repairTag re-creates it (create-only)");
  // Same interleaving in KEEP mode: the cleanup never deletes, so the defect cannot arise.
  clock.set(H("2026-12-08T15:20:00Z"));
  deletes = 0; const g8 = generation("08"), flaky8 = Object.create(flaky); flaky8.tagDeleteIf = (x, y) => { deletes++; return false; };
  r = await W.publish(flaky8, feedOf(g8), TR);
  eq([r.stage, deletes, ts.tagGet(r.tag) !== null], ["readback", 0, true], "keep mode: no delete is ever attempted");
  r = await W.publish(ts, feedOf(g8), TR); ok(r.ok && W.audit(ts, TR).ok, "keep mode: identical retry publishes, audit clean");

  // S2: the publishing process dies after its pointer push, before the post-push tag check (after a concurrent
  // guarded delete between its pre-check and its push). It never returns.
  clock.set(H("2026-12-10T15:20:00Z"));
  const g10 = generation("10"), t10 = W.tagName(W.keyOfIndex(JSON.parse(idxOf(g10).toString())), TR.ns);
  let resolved = false;
  W.publish(ts, feedOf(g10), {...TR, beforePush: () => { ts.tagDeleteIf(t10, ts.tagGet(t10)); }, afterPush: () => new Promise(() => {})}).then(() => { resolved = true; });
  for (let i = 0; i < 50 && W.readPointer(ts, ts.head(TR.branch)).cycle !== "2026-12-10T12:00:00+00:00"; i++) await new Promise(r => setImmediate(r));
  a = W.audit(ts, TR);
  eq([resolved, a.issues], [false, ["current_target_untagged"]], "S2: died after the pointer push: pointer names an untagged target, detected");
  rp = W.repairTag(ts, TR); eq([rp.repaired, W.audit(ts, TR).ok], [true, true], "S2: repairTag restores it");

  // F3: the pointer push succeeds, the tag check after it fails. (a) the tag now names another commit;
  // (b) the check itself errors. Both report branchChanged + recoveryNeeded; repair never moves a foreign tag.
  clock.set(H("2026-12-11T15:20:00Z"));
  const g11 = generation("11"), t11 = W.tagName(W.keyOfIndex(JSON.parse(idxOf(g11).toString())), TR.ns), headBefore = ts.head(TR.branch);
  r = await W.publish(ts, feedOf(g11), {...TR, afterPush: () => { const x = ts.tagGet(t11); ts.tagDeleteIf(t11, x); ts.tagCreate(t11, headBefore); }});
  eq([r.ok, r.decision, r.branchChanged, r.recoveryNeeded, r.pointer === ts.head(TR.branch), /::error::/.test(r.log.join(" "))],
     [false, "published_tag_check_failed", true, true, true, true], "F3a: pointer published, tag moved: reported with branchChanged + recoveryNeeded");
  a = W.audit(ts, TR); rp = W.repairTag(ts, TR);
  eq([a.issues, rp.repaired, ts.tagGet(t11)], [["current_tag_names_other_commit"], false, headBefore], "F3a: audit flags it; repairTag refuses to move a tag");
  ts.tagDeleteIf(t11, headBefore); W.repairTag(ts, TR); ok(W.audit(ts, TR).ok, "F3a: after manual review (foreign tag removed) repair restores");
  clock.set(H("2026-12-12T15:20:00Z"));
  r = await W.publish(ts, feedOf(generation("12")), {...TR, afterPush: () => { throw new Error("ls-remote timed out"); }});
  eq([r.ok, r.decision, r.branchChanged, r.recoveryNeeded, r.tagCheck], [false, "published_tag_check_failed", true, true, "error: ls-remote timed out"], "F3b: tag check errored after publish: same report");
  ok(W.audit(ts, TR).ok, "F3b: audit shows the tag actually present (check failed, not the tag)");
  eq(prodRefs(), before, "production refs still byte-identical after all round-8 fixtures");
}

(async () => {
  // In-memory store.
  const mclock = {t: 0, set(x) { this.t = x; }, now: () => mclock.t};
  const mem = W.memoryStore(() => mclock.t);
  await scenario("memory", mem, mclock);
  await retention("memory", W.memoryStore(() => mclock.t), mclock);
  await races("memory", W.memoryStore(() => mclock.t), mclock);
  { const m8 = W.memoryStore(() => mclock.t);
    await round8("memory", m8, mclock, () => [...Object.entries(m8.refs).map(([b, s]) => `refs/heads/${b} ${s}`), ...Object.entries(m8.tagsMap).map(([t, s]) => `refs/tags/${t} ${s}`)]); }

  // Real git: a disposable bare remote (standing in for GitHub) and a writer clone.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "conus-pointer-git-"));
  try {
    for (const run of ["scenario", "retention", "races", "round8"]) {
      const remote = path.join(tmp, run + "-remote.git"), work = path.join(tmp, run + "-work");
      execFileSync("git", ["init", "-q", "--bare", remote]);
      execFileSync("git", ["clone", "-q", remote, work], {stdio: "ignore"});
      const gclock = {t: 0, set(x) { this.t = x; }, now: () => gclock.t};
      const gs = W.gitStore(remote, work, () => gclock.t);
      if (run === "scenario") {
        await scenario("git", gs, gclock);
        // Plumbing sanity: the branch is a real linear history whose every commit has a valid tree.
        const log = execFileSync("git", ["--git-dir", remote, "log", "--format=%H %s", BR]).toString().trim().split("\n");
        assert.ok(log.length >= 5 && log.some(l => / foreign$/.test(l))); n++;
        execFileSync("git", ["--git-dir", remote, "fsck", "--no-progress"], {stdio: "ignore"}); n++;
      } else if (run === "retention") await retention("git", gs, gclock);
      else if (run === "round8") { await round8("git", gs, gclock, () => execFileSync("git", ["--git-dir", remote, "for-each-ref", "--format=%(refname) %(objectname)"]).toString().trim().split("\n").filter(Boolean));
        execFileSync("git", ["--git-dir", remote, "fsck", "--no-progress"], {stdio: "ignore"}); n++; }
      else { await races("git", gs, gclock); execFileSync("git", ["--git-dir", remote, "fsck", "--no-progress"], {stdio: "ignore"}); n++; }
    }
  } finally { fs.rmSync(tmp, {recursive: true, force: true}); }
  console.log(`ok - ${n} checks`);
})().catch(e => { console.error(e); process.exit(1); });
