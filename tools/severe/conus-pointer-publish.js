/* PROTOTYPE (offline; not wired into any workflow). Writer side of the proposed published pointer
   (research/severe/conus-v1/snapshot/DESIGN.md). Runs against an injected git-like store so it can be tested with
   no network; a real writer would map these calls onto git commit / git push.

   store: {head() -> sha, read(sha, path) -> Uint8Array|null, commit(parent, changes{path: bytes|null}) -> sha,
           push(expectedHead, sha) -> bool  (compare-and-swap: fails if the branch moved, like a non-fast-forward)}

   Order of a run:
     1. feed commit F on the current head (retry on a moved head by re-creating F on the new head);
     2. READ BACK F pinned, with the viewer's own loadAt(): if it does not load and verify, stop, pointer untouched;
     3. pointer write: re-read the pointer at the CURRENT head; advance only if F's built_at is strictly later than the
        pointer's (an older or equal-time run never replaces it: equal times stay a conflict until the producer can
        order corrections); compare-and-swap push; on a moved head, re-read and re-decide (bounded attempts).
   A correction re-run with the same forecast times gets a new built_at and so is a distinct, newer generation. */
const crypto = require("crypto");
const S = require("./conus-snapshot.js");
const POINTER = "assets/severe-conus/latest-ref.json", INDEX = "assets/severe-conus/index.json";
const enc = s => new TextEncoder().encode(s), dec = b => new TextDecoder().decode(b);
const sha256 = b => crypto.createHash("sha256").update(b).digest("hex");

function envFor(store) {   // the viewer's env, reading pinned files straight from the store
  return {now: () => Date.now(), sha256: async b => sha256(b),
    get: async url => { const m = /^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/([0-9a-f]{40})\/(.+)$/.exec(url);
      const b = m && store.read(m[1], m[2]); return b ? {status: 200, bytes: b} : {status: 404, bytes: enc("")}; }};
}

function readPointer(store, sha) {
  const b = store.read(sha, POINTER);
  if (!b) return null;
  try { const j = JSON.parse(dec(b)); return Number.isFinite(S.isoMs(j.built_at)) ? j : {invalid: true}; } catch (e) { return {invalid: true}; }
}

async function publish(store, feedChanges, opts = {}) {
  const cfg = {owner: "o", repo: "r", branch: "b"}, tries = opts.tries || 3, log = [];
  // 1. Feed commit.
  let F = null;
  for (let i = 0; i < tries && !F; i++) {
    const h = store.head(), c = store.commit(h, feedChanges);
    if (store.push(h, c)) F = c; else log.push("feed push lost a race; re-creating on the new head");
  }
  if (!F) return {ok: false, stage: "feed", log};
  // 2. Pinned read-back with the viewer's checks.
  let snap;
  try { snap = await S.loadAt(cfg, envFor(store), F); }
  catch (e) { return {ok: false, stage: "readback", feed: F, error: e.code || e.message, log}; }
  const idx = store.read(F, INDEX), mine = {built_at: snap.index.built_at, index_sha256: sha256(idx)};
  // 3. Pointer: decide against the pointer at the CURRENT head, compare-and-swap, re-decide on a race.
  for (let i = 0; i < tries; i++) {
    if (opts.beforePointer) await opts.beforePointer(i);
    const h = store.head(), cur = readPointer(store, h);
    if (cur && !cur.invalid) {
      const a = S.isoMs(mine.built_at), b = S.isoMs(cur.built_at);
      if (a < b) return {ok: false, stage: "pointer", feed: F, decision: "older_than_pointer", log};
      if (a === b) return {ok: false, stage: "pointer", feed: F, decision: "equal_time_conflict", log};
    }
    const body = enc(JSON.stringify({schema: "severe-conus-pointer/1", feed_commit: F, ...mine}));
    const P = store.commit(h, {[POINTER]: body});
    if (store.push(h, P)) return {ok: true, feed: F, pointer: P, log};
    log.push(`pointer push failed (attempt ${i + 1} of ${tries}); re-reading the pointer`);
  }
  return {ok: false, stage: "pointer", feed: F, decision: "push_failed", log};
}

/* Minimal in-memory store with CAS pushes and fault hooks, for tests. */
function memoryStore(initialFiles = {}) {
  const commits = {}, faults = {pushFail: 0, corrupt: null};
  let n = 0;
  const mk = (parent, files) => { const sha = crypto.createHash("sha1").update(String(++n) + (parent || "")).digest("hex"); commits[sha] = {parent, files}; return sha; };
  let head = mk(null, initialFiles);
  return {
    commits, faults,
    head: () => head,
    read: (sha, path) => { const c = commits[sha]; if (!c) return null;
      if (faults.corrupt && faults.corrupt.sha === sha && faults.corrupt.path === path) return enc("{}");
      return c.files[path] || null; },
    commit: (parent, changes) => { const files = {...commits[parent].files};
      for (const [p, b] of Object.entries(changes)) { if (b === null) delete files[p]; else files[p] = b; } return mk(parent, files); },
    push: (expected, sha) => { if (faults.pushFail > 0) { faults.pushFail--; return false; }
      if (head !== expected || commits[sha].parent !== expected) return false; head = sha; return true; },
    setHead: sha => { head = sha; },
  };
}

module.exports = {publish, memoryStore, readPointer, envFor, POINTER};
