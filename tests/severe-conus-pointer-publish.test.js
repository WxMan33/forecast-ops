// Run with: node tests/severe-conus-pointer-publish.test.js   (offline; in-memory store AND a disposable real git repo)
// End-to-end check of the proposed staged pointer writer (tools/severe/conus-pointer-publish.js) with the prototype
// viewer (tools/severe/conus-snapshot.js, refSource 'pointer'). The same scenario runs against both stores.
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const {execFileSync} = require("child_process");
const W = require("../tools/severe/conus-pointer-publish.js");
const S = require("../tools/severe/conus-snapshot.js");
const {generation} = require("./severe-conus-snapshot-fixtures.js");
let n = 0;
const BR = "claude/severe-conus-preview", H = s => Date.parse(s), HOUR = 36e5;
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
  let r = await W.publish(store, feedOf(g4), {branch: BR});
  eq([r.ok, r.tag, store.tagGet(r.tag)], [true, "severe-conus/gen/202612041200-r0", r.feed], "first publish: tag holds the validated candidate");
  const p = W.readPointer(store, store.head(BR));
  eq([p.feed_commit, p.cycle, p.revision], [r.feed, "2026-12-04T12:00:00+00:00", 0], "pointer names the tag commit, cycle and revision");
  ok(store.read(store.head(BR), W.INDEX).equals(idxOf(g4)), "branch carries the same validated index bytes for branch readers");
  let v = await view(null);
  eq([v.outcome, v.snapshot.ref, v.snapshot.current.id], ["replaced", r.feed, "current-2026-12-04"], "viewer installs it via the pointer");
  let installed = v.snapshot;

  // 2. Identical retry: success without republishing.
  const head1 = store.head(BR);
  r = await W.publish(store, feedOf(g4), {branch: BR});
  eq([r.ok, r.noop, r.decision, store.head(BR)], [true, true, "identical_retry", head1], "identical retry: success, branch untouched");

  // 3. Read-back fails (contours belong to another case): tag removed, branch never saw it.
  clock.set(H("2026-12-05T15:20:00Z"));
  const bad5 = generation("05", {contourCaseSha: "d".repeat(64)});
  r = await W.publish(store, feedOf(bad5), {branch: BR});
  eq([r.ok, r.stage, r.error, store.tagGet(r.tag), store.head(BR), r.cleanup.deleted], [false, "readback", "identity", null, head1, true], "failed read-back: stop, tag deleted (guarded), branch unchanged");
  ok(!branchHas(idxOf(bad5)), "staging isolation: the rejected payload never appears in branch history");

  // 4. Good Dec 5, then a LATE run of the older Dec 4 cycle (revision 1, later built_at): refused, branch unchanged.
  const g5 = generation("05");
  r = await W.publish(store, feedOf(g5), {branch: BR}); ok(r.ok, "Dec 5 published");
  v = await view(installed); eq([v.outcome, v.snapshot.current.id], ["replaced", "current-2026-12-05"], "viewer installs Dec 5"); installed = v.snapshot;
  const head5 = store.head(BR);
  clock.set(H("2026-12-05T18:00:00Z"));
  const late4 = generation("04", {revision: 1, builtAt: "2026-12-05T17:59:00+00:00", fills: {late: 1}});
  r = await W.publish(store, feedOf(late4), {branch: BR});
  eq([r.ok, r.decision, store.head(BR)], [false, "older_than_pointer", head5], "late older-cycle run with later built_at: refused");
  ok(!branchHas(idxOf(late4)), "staging isolation: refused older cycle never on the branch");

  // 5. Correction within the cycle: explicit revision 1 -> newer, published, installed.
  const fix5 = generation("05", {revision: 1, fills: {fix: 1}});
  r = await W.publish(store, feedOf(fix5), {branch: BR});
  v = await view(installed);
  eq([r.ok, v.outcome, JSON.stringify(v.snapshot.contours.fills)], [true, "replaced", '{"fix":1}'], "same-cycle correction (revision 1): published and installed");
  installed = v.snapshot;
  // Revision 1 again with different bytes: the revision number is taken.
  const clash = generation("05", {revision: 1, fills: {other: 1}});
  r = await W.publish(store, feedOf(clash), {branch: BR});
  eq([r.ok, r.stage, r.decision], [false, "stage", "revision_taken"], "same revision, different content: refused at staging");
  ok(!branchHas(idxOf(clash)) || idxOf(clash).equals(idxOf(fix5)), "staging isolation for the clash");

  // 6. Overlapping publishers: A (Dec 6 r0) is about to publish when B (Dec 6 r1) lands first. A's CAS fails, it
  //    re-reads, sees the newer generation and refuses.
  clock.set(H("2026-12-06T15:20:00Z"));
  const A = generation("06", {fills: {a: 1}}), Bg = generation("06", {revision: 1, fills: {b: 1}});
  let rB = null;
  r = await W.publish(store, feedOf(A), {branch: BR, beforePointer: async i => { if (i === 0) rB = await W.publish(store, feedOf(Bg), {branch: BR}); }});
  eq([rB.ok, r.ok, r.decision], [true, false, "older_than_pointer"], "overlap: B lands, A re-reads and refuses");
  eq(W.readPointer(store, store.head(BR)).feed_commit, rB.feed, "pointer names B");
  ok(!branchHas(idxOf(A)), "staging isolation: A's payload never on the branch");
  v = await view(installed); eq(JSON.stringify(v.snapshot.contours.fills), '{"b":1}', "viewer installs B"); installed = v.snapshot;

  // 7. Failed pointer push: someone else moves the branch before every attempt -> push_failed, viewer coherent.
  clock.set(H("2026-12-07T15:20:00Z"));
  const g7 = generation("07");
  const foreign = () => { const h = store.head(BR); store.push(BR, h, store.commit(h, {"README.txt": Buffer.from(String(Math.random()))}, "foreign")); };
  // A foreign commit that lands BEFORE the writer reads the head is simply a newer base: the publish succeeds on it.
  r = await W.publish(store, feedOf(g7), {branch: BR, beforePointer: async i => { if (i === 0) foreign(); }});
  eq([r.ok, store.read(store.head(BR), "README.txt") !== null], [true, true], "foreign commit before the read: publish rebases onto it");
  // Moving the branch between the writer's read and its compare-and-swap push, on every attempt: push_failed.
  const raceStore = Object.create(store); let races = 3;
  raceStore.push = (b, e, s) => { if (races-- > 0) { foreign(); return store.push(b, e, s); } return store.push(b, e, s); };
  const g7b = generation("07", {revision: 1, fills: {race: 1}});
  r = await W.publish(raceStore, feedOf(g7b), {branch: BR, tries: 3});
  eq([r.ok, r.decision], [false, "push_failed"], "branch moves before each of 3 CAS pushes: push_failed, reported");
  ok(!branchHas(idxOf(g7b)), "failed pointer write: payload never on the branch");
  v = await view(installed); ok(v.outcome === "replaced" || v.outcome === "unchanged", "viewer stays on a coherent generation");
  installed = v.snapshot;

  // 8. Invalid existing pointer: STOP; with recovery, the last good generation is re-verified first.
  const hbad = store.head(BR); store.push(BR, hbad, store.commit(hbad, {[W.POINTER]: Buffer.from("{garbage")}, "corrupt pointer"));
  clock.set(H("2026-12-08T15:20:00Z"));
  const g8 = generation("08");
  r = await W.publish(store, feedOf(g8), {branch: BR});
  eq([r.ok, r.decision], [false, "pointer_invalid"], "invalid pointer: advancement stops");
  ok(!branchHas(idxOf(g8)), "staging isolation while stopped");
  r = await W.publish(store, feedOf(g8), {branch: BR, recover: true});
  eq([r.ok, /recovery/.test(r.log.join(" "))], [true, true], "documented recovery: last good generation re-verified, then publish");
  // Recovery refuses an OLDER candidate than the last good generation.
  const old3 = generation("03"); const hb2 = store.head(BR);
  store.push(BR, hb2, store.commit(hb2, {[W.POINTER]: Buffer.from("[]")}, "corrupt again"));
  r = await W.publish(store, feedOf(old3), {branch: BR, recover: true});
  eq([r.ok, r.decision], [false, "older_than_pointer"], "recovery orders against the last good generation (Dec 8): Dec 3 refused");
  r = await W.publish(store, feedOf(g8), {branch: BR, recover: true});
  eq([r.ok, r.noop || false], [true, false], "recovery republishes the last good generation's pointer");
  return {installed};
}

async function retention(label, store, clock) {
  const eq = (a, b, m) => { assert.deepStrictEqual(a, b, `[${label}] ${m}`); n++; };
  // More than 2 publishes within 24 h: four revisions of the Dec 10 cycle 3 h apart.
  const gens = [0, 1, 2, 3].map(rv => generation("10", {revision: rv, fills: {rv}}));
  const tags = [];
  for (const [i, g] of gens.entries()) { clock.set(H("2026-12-10T15:00:00Z") + i * 3 * HOUR); const r = await W.publish(store, feedOf(g), {branch: BR}); tags.push(r.tag); }
  clock.set(H("2026-12-10T15:00:00Z") + 10 * HOUR);
  let plan = W.retentionPlan(store, BR, clock.now());
  const keep = new Set(plan.keep.map(t => t.name));
  eq(tags.every(t => keep.has(t)), true, "4 publishes in 12 h: current + all 3 retired targets kept (not just the previous one)");
  eq(plan.keep.find(t => t.name === tags[3]).why, "current target", "current target identified");
  // Retired targets stay until the later of retired+24 h and their own valid_end (Dec 12 12Z for the Dec 10 cycle).
  plan = W.retentionPlan(store, BR, H("2026-12-12T11:59:00Z"));
  eq(tags.slice(0, 3).every(t => plan.keep.some(k => k.name === t)), true, "retired targets kept through their valid_end");
  plan = W.retentionPlan(store, BR, H("2026-12-12T12:00:00Z"));
  const del = new Set(plan.delete.map(t => t.name));
  eq([tags.slice(0, 3).every(t => del.has(t)), del.has(tags[3])], [true, false], "after valid_end and 24 h: retired deleted, current never");
  // An invalid pointer deletes nothing.
  const h = store.head(BR); store.push(BR, h, store.commit(h, {[W.POINTER]: Buffer.from("x")}, "bad"));
  eq(W.retentionPlan(store, BR, H("2027-01-01T00:00:00Z")).delete, [], "invalid current pointer: retention deletes nothing");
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
  await W.publish(store, feedOf(generation("13")), {branch: BR});

  // C1. B makes the generation current BEFORE A's cleanup runs: the cleanup sees it named and keeps the tag.
  clock.set(H("2026-12-14T15:20:00Z"));
  const g14 = generation("14"); let rB;
  let rA = await W.publish(flaky, feedOf(g14), {branch: BR, beforeCleanup: async () => { rB = await W.publish(store, feedOf(g14), {branch: BR}); }});
  eq([rA.ok, rA.stage, rA.cleanup], [false, "readback", {deleted: false, kept: "named by the current pointer"}], "C1: A's read-back fails; cleanup keeps the tag B made current");
  eq([rB.ok, current().feed_commit, store.tagGet(rB.tag)], [true, rB.feed, rB.feed], "C1: B's generation is current and its tag still names it");
  ok(await loads(current().feed_commit), "C1: the current pointer target still loads pinned");
  ok(/reuse|identical candidate already staged/.test(rB.log.join(" ")), "C1: B reused A's staged tag (identical retry)");

  // C2. A's cleanup runs AFTER B's read-back but BEFORE B's pointer push: A may delete (nothing names it yet), and
  //     B's pre-push check re-creates the tag at the same commit before publishing.
  clock.set(H("2026-12-15T15:20:00Z"));
  const g15 = generation("15"), gateA = deferred();
  const pA = W.publish(flaky, feedOf(g15), {branch: BR, beforeCleanup: () => gateA.pr});
  rB = await W.publish(store, feedOf(g15), {branch: BR, beforePointer: async i => { if (i === 0) { gateA.go(); rA = await pA; } }});
  eq([rA.stage, rA.cleanup.deleted], ["readback", true], "C2: A's cleanup deleted the tag while nothing named it");
  eq([rB.ok, store.tagGet(rB.tag), current().feed_commit], [true, rB.feed, rB.feed], "C2: B re-created the tag before its push; pointer and tag agree");
  ok(/re-created .* before publishing/.test(rB.log.join(" ")), "C2: re-creation logged");
  ok(await loads(current().feed_commit), "C2: current target loads pinned");

  // C3. A's cleanup lands between B's pre-push check and B's push: B's post-push check re-creates it.
  clock.set(H("2026-12-16T15:20:00Z"));
  const g16 = generation("16"), gate3 = deferred();
  const pA3 = W.publish(flaky, feedOf(g16), {branch: BR, beforeCleanup: () => gate3.pr});
  rB = await W.publish(store, feedOf(g16), {branch: BR, beforePush: async i => { if (i === 0) { gate3.go(); rA = await pA3; } }});
  eq([rA.cleanup.deleted, rB.ok, rB.tagCheck, store.tagGet(rB.tag), current().feed_commit], [true, true, "restored", rB.feed, rB.feed],
     "C3: deleted between check and push; B's post-push check re-creates the tag");

  // C4. The tag was moved by someone else before A's cleanup: the conditional delete refuses; the foreign tag stays.
  clock.set(H("2026-12-17T15:20:00Z"));
  const g17 = generation("17"); let other;
  rA = await W.publish(flaky, feedOf(g17), {branch: BR, beforeCleanup: async () => {
    other = store.head(BR); const t = W.tagName(W.keyOfIndex(JSON.parse(idxOf(g17).toString())));
    assert.ok(store.tagDeleteIf(t, store.tagGet(t)) && store.tagCreate(t, other)); }});
  eq([rA.cleanup, store.tagGet(rA.tag)], [{deleted: false, kept: "tag no longer names this commit"}, other], "C4: moved tag: conditional delete refused, tag left alone");
  store.tagDeleteIf(rA.tag, other);

  // C5. An invalid current pointer: cleanup deletes nothing (it cannot tell what is named).
  const hv = store.head(BR); store.push(BR, hv, store.commit(hv, {[W.POINTER]: Buffer.from("{")}, "corrupt"));
  rA = await W.publish(flaky, feedOf(generation("18")), {branch: BR});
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
  let d = await W.derive(store, addReports, {branch: BR});
  eq([d.ok, current().cycle, current().revision], [true, "2026-12-16T12:00:00+00:00", 1], "reports: published as revision 1 of the current cycle");
  ok(store.read(current().feed_commit, "assets/severe-conus/reports-2024-05-25.json") !== null && await loads(current().feed_commit), "reports: records in the pinned target, which loads");
  // A new cycle lands while the reports job is working: its Dec 16 r2 candidate is refused, it re-derives on Dec 19.
  clock.set(H("2026-12-19T15:20:00Z"));
  let landed = false;
  d = await W.derive(store, async (files, k) => { if (!landed) { landed = true; ok((await W.publish(store, feedOf(generation("19")), {branch: BR})).ok, "new cycle lands mid-job"); } return addReports(files, k); }, {branch: BR});
  eq([d.ok, current().cycle, current().revision], [true, "2026-12-19T12:00:00+00:00", 1], "reports: refused on the old cycle, re-derived as Dec 19 r1");
  ok(/re-deriving/.test(d.log.join(" ")), "reports: re-derivation logged");
  ok(monotone(cycles()), "pointer history never goes back in (cycle, revision): " + cycles().slice(-4).join(" "));
  // Without re-derivation the stale candidate is simply refused; the branch never carries it.
  clock.set(H("2026-12-20T15:20:00Z"));
  let staleIdx = null;
  d = await W.derive(store, async (files, k) => { const o = await addReports(files, k); staleIdx = o[W.INDEX];
    await W.publish(store, feedOf(generation("20")), {branch: BR}); return o; }, {branch: BR, rounds: 1});
  eq([d.ok, d.decision, current().cycle], [false, "pointer_kept_moving", "2026-12-20T12:00:00+00:00"], "reports with no rounds left: stale candidate refused, newer cycle stays");
  let onBranch = false; for (let s = store.head(BR); s; s = store.parentOf(s)) { const b = store.read(s, W.INDEX); if (b && b.equals(Buffer.from(staleIdx))) onBranch = true; }
  ok(!onBranch, "stale reports candidate never on the branch");
  // A transform that does not produce revision+1 of the same cycle is refused before staging.
  d = await W.derive(store, async (files, k) => { const o = await addReports(files, k); const ix = JSON.parse(o[W.INDEX].toString()); ix.revision = 7; o[W.INDEX] = Buffer.from(JSON.stringify(ix)); return o; }, {branch: BR});
  eq([d.ok, d.decision], [false, "not_a_successor"], "reports: a non-successor revision is refused");
  // Pruning goes through the same guard: the current target is never deleted.
  const pr = W.prune(store, BR, H("2027-02-01T00:00:00Z"));
  eq([pr.length > 5, pr.every(x => x.deleted), store.tags(W.TAGS).map(t => t.sha)], [true, true, [current().feed_commit]], "prune: retired/abandoned tags deleted via guard, only the current target kept");
  // A retired generation pointed to again (e.g. the documented recovery) between the pruner's check and its delete:
  // the post-delete re-check re-creates the tag at once.
  const p20 = store.read(store.head(BR), W.POINTER), t20 = current();
  clock.set(H("2026-12-21T15:20:00Z")); ok((await W.publish(store, feedOf(generation("21")), {branch: BR})).ok, "Dec 21 retires Dec 20");
  const tag20 = W.tagName(t20), wrap = Object.create(store);
  wrap.tagDeleteIf = (name, sha) => { const r = store.tagDeleteIf(name, sha); const h = store.head(BR); store.push(BR, h, store.commit(h, {[W.POINTER]: p20}, "repoint")); return r; };
  const gd = W.guardedDelete(wrap, BR, tag20, t20.feed_commit, {retired: true});
  eq([gd.deleted, gd.restored, store.tagGet(tag20)], [false, true, t20.feed_commit], "pruner: target re-pointed mid-delete is restored at once");
}

(async () => {
  // In-memory store.
  const mclock = {t: 0, set(x) { this.t = x; }, now: () => mclock.t};
  const mem = W.memoryStore(() => mclock.t);
  await scenario("memory", mem, mclock);
  await retention("memory", W.memoryStore(() => mclock.t), mclock);
  await races("memory", W.memoryStore(() => mclock.t), mclock);

  // Real git: a disposable bare remote (standing in for GitHub) and a writer clone.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "conus-pointer-git-"));
  try {
    for (const run of ["scenario", "retention", "races"]) {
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
      else { await races("git", gs, gclock); execFileSync("git", ["--git-dir", remote, "fsck", "--no-progress"], {stdio: "ignore"}); n++; }
    }
  } finally { fs.rmSync(tmp, {recursive: true, force: true}); }
  console.log(`ok - ${n} checks`);
})().catch(e => { console.error(e); process.exit(1); });
