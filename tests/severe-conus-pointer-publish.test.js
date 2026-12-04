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
  eq([r.ok, r.stage, r.error, store.tagGet(r.tag), store.head(BR)], [false, "readback", "identity", null, head1], "failed read-back: stop, tag deleted, branch unchanged");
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

(async () => {
  // In-memory store.
  const mclock = {t: 0, set(x) { this.t = x; }, now: () => mclock.t};
  const mem = W.memoryStore(() => mclock.t);
  await scenario("memory", mem, mclock);
  await retention("memory", W.memoryStore(() => mclock.t), mclock);

  // Real git: a disposable bare remote (standing in for GitHub) and a writer clone.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "conus-pointer-git-"));
  try {
    for (const run of ["scenario", "retention"]) {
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
      } else await retention("git", gs, gclock);
    }
  } finally { fs.rmSync(tmp, {recursive: true, force: true}); }
  console.log(`ok - ${n} checks`);
})().catch(e => { console.error(e); process.exit(1); });
