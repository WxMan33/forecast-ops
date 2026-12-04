// Run with: node tests/severe-conus-snapshot.test.js   (no dependencies; offline fixtures only)
// Prototype check for tools/severe/conus-snapshot.js (heads-up#76 review 7416788401): load the CONUS feed from ONE
// immutable commit, verify it, and replace the snapshot whole or not at all.
const S = require("../tools/severe/conus-snapshot.js");
const crypto = require("crypto");
const assert = require("assert");
let n = 0;
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };
const ok = (v, m) => { assert.ok(v, m); n++; };
const enc = o => new TextEncoder().encode(typeof o === "string" ? o : JSON.stringify(o));
const sha = b => crypto.createHash("sha256").update(b).digest("hex");
const H = h => Date.parse(h);
const CFG = {owner: "WxMan33", repo: "forecast-ops", branch: "claude/severe-conus-preview"};
const B = "assets/severe-conus/", D = "assets/severe-conus-display/";

const {generation} = require("./severe-conus-snapshot-fixtures.js");

/* Fake network: api.github.com ref + raw by commit (immutable) + raw by BRANCH with a per-path CDN cache
   (max-age 300 s, each path cached from whenever it was first requested). */
function network(state) {
  const cache = new Map(); let log = [];
  const get = async (url, headers) => {
    log.push(url);
    if (url.startsWith("https://api.github.com/")) {
      if (state.refStatus) return {status: state.refStatus, bytes: enc("{}")};
      eq(headers.Accept, "application/vnd.github.sha", "ref request asks for the bare SHA");
      return {status: 200, bytes: enc(state.head.sha + "\n")};
    }
    const rest = url.slice(`https://raw.githubusercontent.com/${CFG.owner}/${CFG.repo}/`.length);
    if (rest.startsWith(CFG.branch + "/")) {               // branch URL: per-path cache, independent expiry
      const p = rest.slice(CFG.branch.length + 1), c = cache.get(p);
      if (c && state.now - c.at < (state.ttl[p] ?? 300e3)) return c.r;
      const b = state.head.files[p], r = b ? {status: 200, bytes: b} : {status: 404, bytes: enc("")};
      cache.set(p, {at: state.now, r}); return r;
    }
    const i = rest.indexOf("/"), c = rest.slice(0, i), p = rest.slice(i + 1), g = state.commits[c];
    if (state.rawDown) return {status: 503, bytes: enc("")};
    const b = g && g.files[p];
    return b ? {status: 200, bytes: b} : {status: 404, bytes: enc("")};
  };
  return {cache, get, log: () => log, reset: () => { log = []; }};
}
const envOf = (net, state) => ({get: net.get, sha256: async b => sha(b), now: () => state.now});

(async () => {
  const g3 = generation("03"), g4 = generation("04");
  const state = {commits: {[g3.sha]: g3, [g4.sha]: g4}, head: g3, now: H("2026-12-03T15:25:00Z"), ttl: {}};
  const net = network(state), env = envOf(net, state);

  /* 1. First load: whole snapshot from one commit; request overhead 1 ref + 5 files. */
  let r = await S.refresh(CFG, env, null);
  eq([r.outcome, r.snapshot.ref, r.snapshot.current.id, r.requests], ["replaced", g3.sha, "current-2026-12-03", 6], "first load");
  ok(net.log().slice(1).every(u => u.includes("/" + g3.sha + "/")), "every file read from the resolved commit");
  eq(S.presentation(r, state.now).state, "current", "fresh Dec 3 run is current");
  let snap = r.snapshot;

  /* 2. Unchanged ref: one request, same object. */
  net.reset(); state.now = H("2026-12-03T16:00:00Z");
  r = await S.refresh(CFG, env, snap);
  eq([r.outcome, r.requests, r.snapshot === snap], ["unchanged", 1, true], "unchanged ref short-circuits");

  /* 3. Skewed cache expiry, BOTH directions, branch-raw baseline vs pinned. Dec 4 publish lands 2 min after an edge cached Dec 3. */
  state.now = H("2026-12-04T15:20:00Z");
  const base = () => S.loadAt(CFG, env, CFG.branch).then(s => ({ok: true, s}), e => ({ok: false, code: e.code, msg: e.message}));
  for (const p of [B + "index.json", D + "manifest.json", B + "grid.json", B + g3.id + ".json", D + g3.id + ".json"]) net.cache.delete(p);
  eq((await base()).ok, true, "baseline fine before publish (warms the per-path cache with Dec 3)");
  state.head = g4; state.now = H("2026-12-04T15:22:00Z");   // published 2 min after the warm-up
  // (a) index expires first -> new index, cached old manifest: Dec 4 case not in the old manifest
  state.ttl = {[B + "index.json"]: 0};
  let b = await base(); eq([b.ok, b.code], [false, "missing"], "skew A: new index + old manifest breaks branch-raw");
  // (b) manifest + contours expire first, index still old -> old index names the Dec 3 case, new manifest lacks it
  net.cache.delete(B + "index.json"); state.head = g3; await base(); state.head = g4;      // re-cache the OLD index
  state.ttl = {[D + "manifest.json"]: 0};
  b = await base(); eq([b.ok, b.code], [false, "missing"], "skew B: old index + new manifest breaks branch-raw");
  // (c) old index cached, Dec 3 case path never cached by this edge -> 404 (deleted in the new commit)
  net.cache.delete(B + g3.id + ".json"); state.ttl = {};
  b = await base(); eq([b.ok, b.code, b.msg.startsWith(B + g3.id + ".json is missing")], [false, "missing", true], "skew C: old index names a file the new commit deleted");
  // Pinned path under the same skews: ref says g4 -> coherent Dec 4 snapshot, replaced whole.
  net.reset(); r = await S.refresh(CFG, env, snap);
  eq([r.outcome, r.snapshot.ref, r.snapshot.current.id, r.requests], ["replaced", g4.sha, "current-2026-12-04", 6], "pinned: whole Dec 4 snapshot");
  ok(r.snapshot.contours.case_sha256 === r.snapshot.current.sha256 && r.snapshot.payload.id === r.snapshot.current.id, "parts agree");
  ok(snap.current.id === "current-2026-12-03" && snap.ref === g3.sha, "old snapshot object untouched (atomic swap by reference)");
  // Ref lagging (API max-age 60 s still says g3): pinned keeps the coherent Dec 3 snapshot; nothing mixed.
  state.head = g3; r = await S.refresh(CFG, env, snap); eq(r.outcome, "unchanged", "stale ref -> still coherent old snapshot");
  state.head = g4; snap = (await S.refresh(CFG, env, snap)).snapshot;

  /* 4. Broken publishes: each keeps the prior snapshot, explicitly labelled as retained. */
  const broken = {
    missing_case: generation("05", {dropCase: true}),
    missing_contours: generation("05", {dropContours: true}),
    no_manifest_entry: generation("05", {dropManifestEntry: true}),
    manifest_case_hash: generation("05", {manifestCaseSha: "b".repeat(64)}),
    index_case_hash: generation("05", {indexCaseSha: "c".repeat(64)}),
    contours_other_case: generation("05", {contourCaseSha: "d".repeat(64)}),
    payload_times: generation("05", {payload: {id: "current-2026-12-05", day: 2, model_init_time: "2026-12-04T12:00:00+00:00",
      valid_start: "2026-12-06T12:00:00+00:00", valid_end: "2026-12-07T12:00:00+00:00"}}),
  };
  const want = {missing_case: "missing", missing_contours: "missing", no_manifest_entry: "missing", manifest_case_hash: "hash_mismatch",
    index_case_hash: "hash_mismatch", contours_other_case: "identity", payload_times: "identity"};
  state.now = H("2026-12-05T15:30:00Z");
  for (const [k, g] of Object.entries(broken)) {
    state.commits[g.sha] = g; state.head = g;
    r = await S.refresh(CFG, env, snap);
    eq([k, r.outcome, r.reason.code, r.snapshot === snap], [k, "retained", want[k], true], `broken publish: ${k}`);
    const p = S.presentation(r, state.now);
    eq([p.state, p.draw], ["retained", true], `${k}: unexpired prior shown but labelled`);
    ok(p.label.includes("PREVIOUS SNAPSHOT") && p.detail.includes(g4.sha.slice(0, 8)), `${k}: label names the retained commit`);
  }
  // Ref failures retain too (rate limit, garbage body), and a failure with nothing loaded shows nothing.
  state.refStatus = 403; r = await S.refresh(CFG, env, snap); eq([r.outcome, r.reason.code], ["retained", "ref_rate_limited"], "403 ref");
  eq((await S.refresh(CFG, env, null)).outcome, "none", "no prior snapshot -> none");
  eq(S.presentation(await S.refresh(CFG, env, null), state.now).draw, false, "nothing drawn without a snapshot");
  state.refStatus = 0;

  /* 5. Stale, then failed refresh after the old valid window ends: never current, never drawn as a forecast. */
  state.head = broken.missing_case;
  state.now = H("2026-12-05T19:15:00Z"); r = await S.refresh(CFG, env, snap);
  eq(S.presentation(r, state.now).state, "retained_stale", "past 19:15Z next day: retained + stale");
  state.now = H("2026-12-06T12:00:00Z"); r = await S.refresh(CFG, env, snap);
  let p = S.presentation(r, state.now);
  eq([p.state, p.draw], ["expired", false], "valid_end reached: expired, probabilities not drawn");
  ok(p.detail.includes("refresh failed"), "expired detail says the refresh failed");
  state.rawDown = true; state.head = generation("06"); state.commits[state.head.sha] = state.head;
  r = await S.refresh(CFG, env, snap); eq([r.outcome, r.reason.code], ["retained", "fetch_failed"], "raw outage");
  eq(S.presentation(r, H("2026-12-09T00:00:00Z")).state, "expired", "still expired days later"); state.rawDown = false;
  // Expired even when the refresh 'succeeds' but the feed still carries only an old current case.
  eq(S.presentation({snapshot: snap, outcome: "unchanged"}, H("2026-12-06T12:00:01Z")).state, "expired", "unchanged but expired");

  /* 6. Replay-only feed and replays: never 'current'. */
  const g7 = generation("07", {noCurrent: true}); state.commits[g7.sha] = g7; state.head = g7;
  r = await S.refresh(CFG, env, snap);
  eq([r.outcome, S.presentation(r, state.now).state], ["replaced", "no_saved_forecast"], "replay-only feed");
  eq(r.requests, 4, "replay-only refresh: ref + index + grid + manifest");
  const rp = S.replayPresentation(r.snapshot.index.cases[0]);
  eq([rp.state, rp.label.startsWith("REPLAY")], ["replay", true], "replay labelled as replay");

  /* 7. Every presentation state ever returned for a past-valid_end snapshot is non-current. */
  for (const t of ["2026-12-06T12:00:00Z", "2026-12-10T00:00:00Z"])
    for (const o of ["replaced", "unchanged", "retained"])
      ok(!["current", "stale", "retained", "retained_stale"].includes(
        S.presentation({snapshot: snap, outcome: o, reason: {message: "x"}}, H(t)).state), `expired never current (${o} @ ${t})`);

  /* 8. Server retry deadline: numeric and HTTP-date Retry-After, X-RateLimit-Reset, later wins, junk ignored. */
  const now0 = H("2026-12-04T16:00:00Z"), R = h => S.retryDeadline(h, now0);
  eq(R({"retry-after": "7200"}), now0 + 7200e3, "Retry-After delta-seconds");
  eq(R({"retry-after": "Fri, 04 Dec 2026 18:30:00 GMT"}), H("2026-12-04T18:30:00Z"), "Retry-After HTTP-date");
  eq(R({"x-ratelimit-reset": String(now0 / 1e3 + 900)}), now0 + 900e3, "X-RateLimit-Reset epoch seconds");
  eq(R({"retry-after": "120", "x-ratelimit-reset": String(now0 / 1e3 + 900)}), now0 + 900e3, "both: later reset wins");
  eq(R({"retry-after": "7200", "x-ratelimit-reset": String(now0 / 1e3 + 900)}), now0 + 7200e3, "both: later Retry-After wins");
  for (const h of [{}, {"retry-after": "-5"}, {"retry-after": "1.5"}, {"retry-after": "soon"}, {"retry-after": "0"},
                   {"x-ratelimit-reset": String(now0 / 1e3 - 10)}, {"x-ratelimit-reset": "abc"}, {"retry-after": "Thu, 01 Jan 1970 00:00:00 GMT"},
                   {"retry-after": "9".repeat(400)}, {"x-ratelimit-reset": "9".repeat(400)}, {"retry-after": "Fri, 04 Dec 275760 18:30:00 GMT"}])
    eq(R(h), null, `unusable deadline ignored: ${JSON.stringify(h)}`);

  /* 9. Generation metadata: missing/invalid built_at makes the candidate invalid; equal built_at decided by index bytes. */
  for (const [k, v] of [["missing", undefined], ["null", null], ["no offset", "2026-12-08T15:20:00"], ["garbage", "yesterday"],
                        ["number", 1765000000]]) {
    const g = generation("08", {builtAt: v}); state.commits[g.sha] = g; state.head = g;
    r = await S.refresh(CFG, env, snap);
    eq([r.outcome, r.reason && r.reason.code, r.snapshot === snap], ["retained", "invalid", true], `built_at ${k}: candidate rejected, prior kept`);
  }
  const ga = generation("08"), gNew = generation("08", {builtAt: "2026-12-08T15:20:00.000001+00:00"});
  const la = await S.loadAt(CFG, env, (state.commits[ga.sha] = ga).sha);
  const copy = {...ga, sha: "f".repeat(40)}; state.commits[copy.sha] = copy;
  const lc = await S.loadAt(CFG, env, copy.sha);
  const gDiff = generation("08", {builtAt: "2026-12-08T15:20:00+00:00", payload: undefined, dropManifestEntry: false, x: 1});
  state.commits[gDiff.sha] = gDiff; const ld = await S.loadAt(CFG, env, gDiff.sha);
  const gOld = generation("08", {builtAt: "2026-12-08T15:19:59+00:00"}); state.commits[gOld.sha] = gOld;
  const lo = await S.loadAt(CFG, env, gOld.sha);
  eq(S.compareGeneration(lc, la), "conflict", "equal built_at, identical index bytes, other ref -> conflict (index does not cover contours)");
  const ldMod = {...ld, index: ld.index, index_sha256: "e".repeat(64)};
  eq(S.compareGeneration(ldMod, la), "conflict", "equal built_at, different index -> conflict");
  eq(S.compareGeneration(lo, la), "conflict", "same cycle and revision, earlier built_at -> still conflict (built_at never orders)");
  const g9 = generation("09", {builtAt: "2026-12-01T00:00:00+00:00"}); state.commits[g9.sha] = g9; const l9 = await S.loadAt(CFG, env, g9.sha);
  eq(S.compareGeneration(l9, la), "newer", "later cycle with an EARLIER built_at -> newer");
  eq(S.compareGeneration(la, l9), "older", "late run of an older cycle with a later built_at -> older");
  const gR1 = generation("08", {revision: 1, fills: {fix: 1}}); state.commits[gR1.sha] = gR1; const lr1 = await S.loadAt(CFG, env, gR1.sha);
  eq(S.compareGeneration(lr1, la), "newer", "same cycle, revision 1 vs 0 -> newer (explicit producer revision)");
  eq(S.compareGeneration(la, lr1), "older", "same cycle, revision 0 vs 1 -> older");
  const gNo = generation("08", {noCurrent: true}); state.commits[gNo.sha] = gNo; const lno = await S.loadAt(CFG, env, gNo.sha);
  eq([S.compareGeneration(lno, la), S.compareGeneration(la, lno)], ["older", "newer"], "a feed with no saved forecast never replaces one that has a cycle");
  for (const bad of [-1, 1.5, "1", null]) { const g = generation("08", {revision: bad, v: String(bad)}); state.commits[g.sha] = g; state.head = g;
    r = await S.refresh(CFG, env, snap); eq([r.outcome, r.reason.code], ["retained", "invalid"], `index revision ${JSON.stringify(bad)} -> invalid`); }
  eq(S.compareGeneration(la, null), "newer", "nothing installed -> newer");

  eq(R({"retry-after": "9".repeat(9)}), now0 + 999999999e3, "finite far deadline honoured in full (not clipped)");
  eq(R({"retry-after": String(48 * 3600)}), now0 + 48 * 3600e3, "48 h Retry-After honoured in full");
  eq(R({"retry-after": "9".repeat(400), "x-ratelimit-reset": String(now0 / 1e3 + 900)}), now0 + 900e3, "Infinity ignored, finite reset kept");

  /* 10. Strict ISO: impossible calendar dates and other normalised forms are rejected. */
  for (const v of ["2026-02-30T12:00:00+00:00", "2026-02-29T00:00:00Z", "2026-04-31T00:00:00Z", "2026-13-01T00:00:00Z",
                   "2026-12-04T24:00:00Z", "2026-12-04T23:60:00Z", "2026-12-04T23:59:60Z", "2026-12-04T12:00:00+15:00",
                   "2026-12-04T12:00:00", "2026-12-04", " 2026-12-04T12:00:00Z", 1796428800000, null])
    eq(S.isoMs(v), NaN, `isoMs rejects ${JSON.stringify(v)}`);
  eq(S.isoMs("2028-02-29T00:00:00Z"), Date.parse("2028-02-29T00:00:00Z"), "leap day accepted");
  eq(S.isoMs("2026-12-04T15:24:32.043313+00:00"), Date.parse("2026-12-04T15:24:32.043Z"), "real feed built_at accepted");
  const gImp = generation("08", {builtAt: "2026-02-30T15:20:00+00:00"}); state.commits[gImp.sha] = gImp; state.head = gImp;
  r = await S.refresh(CFG, env, snap); eq([r.outcome, r.reason.code], ["retained", "invalid"], "built_at 2026-02-30 -> invalid");
  const gImpCase = generation("08", {payload: {id: "current-2026-12-08", day: 2, model_init_time: "2026-02-30T12:00:00+00:00",
    valid_start: "2026-12-09T12:00:00+00:00", valid_end: "2026-12-10T12:00:00+00:00"}});
  state.commits[gImpCase.sha] = gImpCase; state.head = gImpCase;
  r = await S.refresh(CFG, env, snap); eq([r.outcome, r.reason.code], ["retained", "identity"], "payload init 2026-02-30 -> rejected");

  /* 11. Pointer source (proposed): pinned reads at the named commit, index must match the pointer. */
  const PCFG = {...CFG, refSource: "pointer"}, PTR = B + "latest-ref.json";
  const ptr = (g, o = {}) => { const ix = JSON.parse(new TextDecoder().decode(g.files[B + "index.json"]));
    const cur = ix.cases.find(c => c.kind === "current"); return enc({schema: "severe-conus-pointer/2", feed_commit: g.sha,
    cycle: cur ? cur.model_init_time : null, revision: ix.revision || 0, built_at: ix.built_at,
    index_sha256: require("crypto").createHash("sha256").update(g.files[B + "index.json"]).digest("hex"), ...o}); };
  const pstate = {now: H("2026-12-04T15:30:00Z"), files: {}, commits: state.commits, cacheAt: null};
  const pget = async (url, h) => {
    const pre = `https://raw.githubusercontent.com/${CFG.owner}/${CFG.repo}/`, rest = url.slice(pre.length);
    if (rest === `${CFG.branch}/${PTR}`) return pstate.ptr === undefined ? {status: 404, bytes: enc("")} : {status: pstate.ptrStatus || 200, bytes: pstate.ptr};
    ok(!rest.startsWith(CFG.branch + "/"), "pointer mode reads only the pointer from the branch");
    const i = rest.indexOf("/"), g = state.commits[rest.slice(0, i)], b = g && g.files[rest.slice(i + 1)];
    return b ? {status: 200, bytes: b} : {status: 404, bytes: enc("")};
  };
  const penv = {get: pget, sha256: async b => sha(b), now: () => pstate.now};
  state.commits[g4.sha] = g4;
  pstate.ptr = ptr(g4); r = await S.refresh(PCFG, penv, null);
  eq([r.outcome, r.snapshot.ref, r.requests], ["replaced", g4.sha, 6], "pointer: pinned load of the named feed commit");
  const p4 = r.snapshot;
  // Pointer lags: a newer feed commit exists but the pointer still names Dec 4 -> unchanged, coherent.
  const g5 = generation("05"); state.commits[g5.sha] = g5;
  r = await S.refresh(PCFG, penv, p4); eq([r.outcome, r.requests], ["unchanged", 1], "pointer lagging after a new feed commit: unchanged, 1 request");
  // Pointer fails: 404, 503, malformed variants -> retained, nothing else fetched.
  for (const [k, body, status] of [["404", undefined, 0], ["503", ptr(g5), 503], ["not json", enc("<html>"), 0],
      ["extra key", ptr(g5, {x: 1}), 0], ["bad sha", ptr(g5, {feed_commit: "XYZ"}), 0], ["bad hash", ptr(g5, {index_sha256: "0"}), 0],
      ["impossible date", ptr(g5, {built_at: "2026-02-30T00:00:00Z"}), 0], ["oversized", enc(" ".repeat(1100)), 0],
      ["schema v1", ptr(g5, {schema: "severe-conus-pointer/1"}), 0], ["negative revision", ptr(g5, {revision: -1}), 0],
      ["bad cycle", ptr(g5, {cycle: "2026-02-30T12:00:00Z"}), 0]]) {
    pstate.ptr = body; pstate.ptrStatus = status;
    r = await S.refresh(PCFG, penv, p4);
    eq([r.outcome, r.requests, r.snapshot === p4], ["retained", 1, true], `pointer ${k}: retained, nothing else fetched`);
  }
  pstate.ptrStatus = 0;
  // Pointer names a commit whose index is not the one it describes -> pointer_mismatch, retained.
  pstate.ptr = ptr(g5, {index_sha256: "1".repeat(64)}); r = await S.refresh(PCFG, penv, p4);
  eq([r.outcome, r.reason.code], ["retained", "pointer_mismatch"], "pointer hash != index at that commit: rejected");
  for (const [k, o] of [["built_at", {built_at: "2026-12-05T15:20:01+00:00"}], ["revision", {revision: 2}], ["cycle", {cycle: null}]]) {
    pstate.ptr = ptr(g5, o); r = await S.refresh(PCFG, penv, p4);
    eq([r.outcome, r.reason.code], ["retained", "pointer_mismatch"], `pointer ${k} != index at that commit: rejected`); }
  pstate.ptr = ptr({sha: "9".repeat(40), files: g5.files}); r = await S.refresh(PCFG, penv, p4);
  eq([r.outcome, r.reason.code], ["retained", "missing"], "pointer names a commit that does not exist: rejected");
  pstate.ptr = ptr(g5); r = await S.refresh(PCFG, penv, p4);
  eq([r.outcome, r.snapshot.ref], ["replaced", g5.sha], "pointer advances: Dec 5 installed");
  // Same SHA already installed, but the pointer now claims a different hash or built_at: reported, snapshot intact.
  const p5 = r.snapshot;
  for (const [k, o] of [["hash", {index_sha256: "3".repeat(64)}], ["built_at", {built_at: "2026-12-05T15:20:01+00:00"}],
                        ["revision", {revision: 1}], ["cycle", {cycle: "2026-12-04T12:00:00+00:00"}]]) {
    pstate.ptr = ptr(g5, o); r = await S.refresh(PCFG, penv, p5);
    eq([r.outcome, r.reason.code, r.requests, r.snapshot === p5], ["retained", "pointer_mismatch", 1, true], `same SHA, pointer ${k} changed: mismatch reported, installed intact`);
  }
  pstate.ptr = ptr(g5); r = await S.refresh(PCFG, penv, p5); eq(r.outcome, "unchanged", "same SHA, pointer consistent: unchanged");
  // Expiry is the same in pointer mode: a pointer stuck on Dec 4 past valid_end -> expired.
  pstate.ptr = ptr(g4); r = await S.refresh(PCFG, penv, p4);
  eq(S.presentation(r, H("2026-12-06T12:00:00Z")).state, "expired", "pointer stuck past valid_end: expired");

  /* 12. Surfacing: a long server deadline and a persistently invalid pointer are reported as notices while the
         forecast state still expires exactly on time. Fake timers; nothing fires on its own. */
  {
    let clock = H("2026-12-05T16:00:00Z"); const paints = [];
    const T = {set: () => 1, clear() {}};
    const cstate = {ptr: ptr(g5), status: 0, headers: {}};
    const cget = async (url, h) => url.includes("latest-ref.json")
      ? (cstate.status ? {status: cstate.status, bytes: enc("{}"), headers: cstate.headers} : {status: 200, bytes: cstate.ptr}) : pget(url, h);
    const c = S.controller(PCFG, {get: cget, sha256: async b => sha(b), now: () => clock},
      {render: (p, sh, nt) => paints.push({state: p.state, notices: nt}), timers: T});
    await c.start(); eq(paints.at(-1).state, "current", "controller: Dec 5 current");
    cstate.ptr = enc("<html>");
    for (let i = 0; i < 3; i++) await c.run("bad" + i);
    let nt = paints.at(-1).notices.find(x => x.kind === "feed_invalid");
    eq([paints.at(-1).state, nt && nt.attempts, nt && nt.since], ["retained", 3, clock], "3 invalid pointers in a row: feed_invalid notice, forecast still shown labelled");
    cstate.status = 429; cstate.headers = {"retry-after": String(30 * 24 * 3600)};
    await c.run("rl");
    nt = paints.at(-1).notices.find(x => x.kind === "server_wait");
    eq([nt.long, nt.until], [true, clock + 30 * 24 * 3600e3], "30-day Retry-After honoured and surfaced as a long server wait");
    clock = H("2026-12-07T12:00:00Z"); c.paint();          // Dec 5 run's valid_end; no request can happen
    eq([paints.at(-1).state, paints.at(-1).notices.map(x => x.kind).sort()], ["expired", ["feed_invalid", "server_wait"]],
       "at valid_end: EXPIRED on time while both notices stay visible");
  }

  console.log(`ok - ${n} checks`);
})().catch(e => { console.error(e); process.exit(1); });
