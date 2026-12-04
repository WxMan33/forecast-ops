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

/* A publish generation shaped like the real feed (952e6bf4): the new commit deletes yesterday's case + contours. */
function generation(day, opts = {}) {
  const init = `2026-12-${day}T12:00:00+00:00`, d1 = String(+day + 1).padStart(2, "0"), d2 = String(+day + 2).padStart(2, "0");
  const id = `current-2026-12-${day}`, files = {};
  const grid = enc({coords: [[-95, 35]]}); files[B + "grid.json"] = grid;
  const payload = enc(opts.payload || {id, kind: "current", day: 2, hazard: "wind", model_init_time: init,
    valid_start: `2026-12-${d1}T12:00:00+00:00`, valid_end: `2026-12-${d2}T12:00:00+00:00`, probabilities: {wind: [0.1]}});
  const psha = sha(payload);
  if (!opts.dropCase) files[B + id + ".json"] = payload;
  const contours = enc({case_id: id, case_sha256: opts.contourCaseSha || psha, fills: {}, lines: {}});
  if (!opts.dropContours) files[D + id + ".json"] = contours;
  const entry = {id, file: id + ".json", sha256: opts.indexCaseSha || psha, kind: "current", label: `Current run · 2026-12-${day} 12Z`,
    model_init_time: init, valid_start: `2026-12-${d1}T12:00:00+00:00`, valid_end: `2026-12-${d2}T12:00:00+00:00`};
  const replay = {id: "replay-2024-05-25", file: "replay-2024-05-25.json", sha256: "a".repeat(64), kind: "replay",
    label: "Active · May 25, 2024", model_init_time: "2024-05-24T12:00:00+00:00", valid_start: "2024-05-25T12:00:00+00:00",
    valid_end: "2024-05-26T12:00:00+00:00"};
  files[B + "index.json"] = enc({schema_version: 1, status: "research_preview", operational_forecast_eligible: false,
    grid: {file: "grid.json", sha256: sha(grid)}, cases: opts.noCurrent ? [replay] : [entry, replay]});
  const mcases = opts.noCurrent ? {} : {[id]: {file: id + ".json", sha256: sha(contours), case_sha256: opts.manifestCaseSha || psha}};
  if (opts.dropManifestEntry) delete mcases[id];
  files[D + "manifest.json"] = enc({description: "fixture", cases: mcases});
  return {sha: sha(enc(day + JSON.stringify(opts))).slice(0, 40), files, id};
}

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

  console.log(`ok - ${n} checks`);
})().catch(e => { console.error(e); process.exit(1); });
