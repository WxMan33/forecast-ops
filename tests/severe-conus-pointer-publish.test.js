// Run with: node tests/severe-conus-pointer-publish.test.js   (offline; in-memory store)
// End-to-end check of the proposed pointer writer (tools/severe/conus-pointer-publish.js) with the prototype viewer
// (tools/severe/conus-snapshot.js, refSource 'pointer').
const assert = require("assert");
const W = require("../tools/severe/conus-pointer-publish.js");
const S = require("../tools/severe/conus-snapshot.js");
const {generation} = require("./severe-conus-snapshot-fixtures.js");
let n = 0;
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };
const CFG = {owner: "o", repo: "r", branch: "b", refSource: "pointer"};
const B = "assets/severe-conus/", D = "assets/severe-conus-display/";
const feed = g => { const ch = {}; for (const [p, b] of Object.entries(g.files)) ch[p] = b; return ch; };
// A publish replaces the whole feed directory set: delete files not in the new generation.
const replaceFeed = (store, g) => { const cur = store.commits[store.head()].files, ch = feed(g);
  for (const p of Object.keys(cur)) if ((p.startsWith(B) || p.startsWith(D)) && p !== W.POINTER && !(p in ch)) ch[p] = null; return ch; };
// Viewer over the same store: pointer from the branch head, everything else pinned.
const viewerEnv = (store, ptrOverride) => ({now: () => Date.parse("2026-12-05T16:00:00Z"), sha256: W.envFor(store).sha256,
  get: async url => { if (url.includes("/b/" + W.POINTER)) { const b = ptrOverride ? ptrOverride() : store.read(store.head(), W.POINTER);
      return b ? {status: 200, bytes: b} : {status: 404, bytes: new Uint8Array()}; } return W.envFor(store).get(url); }});

(async () => {
  const store = W.memoryStore();
  const g4 = generation("04"), g5 = generation("05");

  // 1. Normal run: feed, read-back, pointer; viewer installs it.
  let r = await W.publish(store, replaceFeed(store, g4));
  eq([r.ok, W.readPointer(store, store.head()).feed_commit], [true, r.feed], "run 1: pointer names the read-back feed commit");
  let v = await S.refresh(CFG, viewerEnv(store), null);
  eq([v.outcome, v.snapshot.ref, v.snapshot.current.id], ["replaced", r.feed, "current-2026-12-04"], "viewer installs Dec 4 via the pointer");
  const v4 = v.snapshot, F4 = r.feed, P4 = W.readPointer(store, store.head());

  // 2. Read-back fails (feed committed but its contours read back wrong): pointer must NOT advance.
  store.faults.corrupt = {sha: null, path: D + "current-2026-12-05.json"};
  const realCommit = store.commit; store.commit = (p, c) => { const s = realCommit(p, c); if (c[B + "index.json"]) store.faults.corrupt.sha = s; return s; };
  r = await W.publish(store, replaceFeed(store, g5));
  store.commit = realCommit; store.faults.corrupt = null;
  eq([r.ok, r.stage, r.error], [false, "readback", "hash_mismatch"], "read-back of the pinned feed fails -> stop before the pointer");
  eq(W.readPointer(store, store.head()), P4, "pointer still names Dec 4");
  v = await S.refresh(CFG, viewerEnv(store), v4);
  eq([v.outcome, v.snapshot === v4], ["unchanged", true], "viewer keeps the coherent Dec 4 snapshot (feed head moved, pointer did not)");

  // 3. Pointer write fails every attempt: feed F5 exists on the branch, pointer stays on Dec 4; viewer lags coherently.
  store.faults.pushFail = 0;
  r = await W.publish(store, replaceFeed(store, g5), {beforePointer: () => { store.faults.pushFail = 1; }});
  eq([r.ok, r.stage, r.decision, r.log.length], [false, "pointer", "push_failed", 3], "pointer push fails 3 times -> reported, not advanced");
  eq(W.readPointer(store, store.head()).feed_commit, F4, "pointer unchanged after the failed write");
  v = await S.refresh(CFG, viewerEnv(store), v4);
  eq([v.outcome, v.snapshot.current.id], ["unchanged", "current-2026-12-04"], "viewer: unchanged, no mixed generation");
  // A retry of the same day then succeeds.
  r = await W.publish(store, replaceFeed(store, g5));
  v = await S.refresh(CFG, viewerEnv(store), v4);
  eq([r.ok, v.outcome, v.snapshot.current.id], [true, "replaced", "current-2026-12-05"], "retry succeeds; viewer installs Dec 5 whole");
  const v5 = v.snapshot;

  // 4. Two publishers finishing out of order: A (built 16:00) and B (built 16:10) for Dec 6.
  const gA = generation("06", {builtAt: "2026-12-06T16:00:00+00:00"}), gB = generation("06", {builtAt: "2026-12-06T16:10:00+00:00", fills: {b: 1}});
  // (a) B completes entirely first; A finishes later and must not replace B's pointer.
  const rB = await W.publish(store, replaceFeed(store, gB));
  const rA = await W.publish(store, replaceFeed(store, gA));
  eq([rB.ok, rA.ok, rA.decision], [true, false, "older_than_pointer"], "older run finishing last is refused");
  eq(W.readPointer(store, store.head()).feed_commit, rB.feed, "pointer still names B");
  // (b) Interleaved: A has read the (older) pointer and is about to push when C (newer) lands its pointer. A's CAS fails,
  //     it re-reads, sees the newer pointer, and refuses.
  const gC = generation("06", {builtAt: "2026-12-06T16:20:00+00:00", fills: {c: 1}}), gA2 = generation("06", {builtAt: "2026-12-06T16:15:00+00:00", fills: {a2: 1}});
  let cDone = null;
  const rA2 = await W.publish(store, replaceFeed(store, gA2), {beforePointer: async i => { if (i === 0) {
    const pending = store.push; store.push = (e, s) => { store.push = pending; return false; };   // A's first CAS loses
    cDone = await W.publish(store, replaceFeed(store, gC)); } }});
  eq([cDone.ok, rA2.ok, rA2.decision], [true, false, "older_than_pointer"], "interleaved: A loses the CAS, re-reads, refuses (C is newer)");
  eq(W.readPointer(store, store.head()).feed_commit, cDone.feed, "pointer names C");
  v = await S.refresh(CFG, viewerEnv(store), v5);
  eq([v.outcome, JSON.stringify(v.snapshot.contours.fills)], ["replaced", '{"c":1}'], "viewer installs C (its contours), never A");
  const vC = v.snapshot;

  // 5. Correction with the SAME forecast times but a new built_at: a distinct, newer generation.
  const gFix = generation("06", {builtAt: "2026-12-06T17:00:00+00:00", fills: {fix: 1}});
  r = await W.publish(store, replaceFeed(store, gFix));
  v = await S.refresh(CFG, viewerEnv(store), vC);
  eq([r.ok, v.outcome, v.snapshot.current.valid_start, JSON.stringify(v.snapshot.contours.fills)], [true, "replaced", vC.current.valid_start, '{"fix":1}'],
     "correction with identical forecast times but later built_at: published and installed");
  const vFix = v.snapshot;

  // 6. Equal-time rerun: stays a conflict (publisher refuses; viewer would refuse too).
  const gEq = generation("06", {builtAt: "2026-12-06T17:00:00+00:00", fills: {eq: 1}});
  r = await W.publish(store, replaceFeed(store, gEq));
  eq([r.ok, r.decision], [false, "equal_time_conflict"], "equal built_at: publisher refuses to move the pointer");
  const forced = (() => { const P = JSON.stringify({schema: "severe-conus-pointer/1", feed_commit: r.feed, built_at: "2026-12-06T17:00:00+00:00",
    index_sha256: require("crypto").createHash("sha256").update(store.read(r.feed, B + "index.json")).digest("hex")}); return () => new TextEncoder().encode(P); })();
  // Even if such a pointer were written by hand, the viewer controller keeps the installed generation.
  let useForced = false;
  const ctl = S.controller(CFG, viewerEnv(store, () => useForced ? forced() : store.read(store.head(), W.POINTER)),
    {render() {}, timers: {set: () => 0, clear() {}}});
  await ctl.start(); eq(ctl.state().shown.snapshot.ref, vFix.ref, "controller installs the correction");
  useForced = true; eq(await ctl.run("forced-equal"), "conflict", "hand-written equal-time pointer: controller reports conflict");
  eq(ctl.state().shown.snapshot.ref, vFix.ref, "installed correction kept");

  // 7. Pointer write lands but names a commit whose index differs from what it claims: viewer rejects.
  const bad = () => new TextEncoder().encode(JSON.stringify({schema: "severe-conus-pointer/1", feed_commit: vFix.ref,
    built_at: "2026-12-06T17:00:00+00:00", index_sha256: "4".repeat(64)}));
  v = await S.refresh(CFG, viewerEnv(store, bad), vFix);
  eq([v.outcome, v.reason.code, v.snapshot === vFix], ["retained", "pointer_mismatch", true], "pointer hash wrong for the installed SHA: mismatch reported, snapshot intact");

  console.log(`ok - ${n} checks`);
})().catch(e => { console.error(e); process.exit(1); });
