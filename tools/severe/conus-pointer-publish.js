/* PROTOTYPE (offline; not wired into any workflow). Writer side of the proposed published pointer
   (research/severe/conus-v1/snapshot/ROLLOUT.md). Runs against an injected store: an in-memory model for fast tests,
   or a real git repository (gitStore below) used with a disposable local remote in the tests.

   store: head(branch) -> sha|null          read(sha, path) -> Buffer|null (pushed objects only)
          list(sha, prefix) -> [path]       commit(parent, changes{path: bytes|null}, msg) -> sha (local, unpushed)
          push(branch, expected, sha) -> bool   compare-and-swap; expected null = branch must not exist
          tagGet(name) -> sha|null          tagCreate(name, sha) -> bool (create-only)
          tagDeleteIf(name, sha) -> bool    conditional: deletes only while the tag still names `sha`
          tags(prefix) -> [{name, sha}]     parentOf(sha) -> sha|null    timeOf(sha) -> ms

   A run (publish):
     1. STAGE: commit the candidate (feed directories replaced, pointer removed) and push it ONLY to its generation tag
        <ns><cycle>-r<revision>, in the run's EXPLICIT namespace (target.ns; production severe-conus/gen/, the trial
        severe-conus-trial/gen/). The feed branch is not touched, so no reader of the branch can see it.
        If the tag already exists: identical feed bytes = an identical retry (reuse it); different bytes = refused
        ('revision_taken'): a revision number is never reused for different content.
     2. READ BACK the tag commit pinned with the viewer's own loadAt(). Any failure: stop. Default cleanup "keep": the
        tag stays (a never-pointed tag is a retention matter). Optional "guarded": removed by guardedDelete() only.
     3. ORDER against the pointer at the CURRENT branch head, by forecast cycle then producer revision (never by
        built_at). Older or equal-but-different: refused. Equal and naming this very commit: an identical retry,
        success without republishing. A missing pointer: first publish. An INVALID pointer: STOP, unless run with
        {recover: true}, which re-verifies the newest generation tag that still loads and orders against that.
     4. PUBLISH: one commit on the branch with the validated feed bytes plus the pointer naming the tag commit,
        pushed with compare-and-swap; if the branch moved, go back to 3 (bounded). Immediately before and after the
        push the generation tag must name the target (ensureTag): if a concurrent cleanup removed it, it is re-created
        create-only at the same commit; if it names anything else, the run fails ('tag_moved'). If the pointer push
        succeeded but the tag check after it fails, the result is 'published_tag_check_failed' with branchChanged and
        recoveryNeeded set (audit() / repairTag()).

   Invariant (tested on both stores, including an identical retry racing a failed read-back's cleanup): when publish()
   returns ok, the generation tag names the pointer's target. Read-back cleanup never deletes a tag any pointer has
   named; the pruner never deletes the current target (it re-creates one re-pointed mid-delete). */
const crypto = require("crypto");
const S = require("./conus-snapshot.js");
const B = "assets/severe-conus/", D = "assets/severe-conus-display/";
const POINTER = B + "latest-ref.json", INDEX = B + "index.json";
const PROD = {branch: "claude/severe-conus-preview", ns: "severe-conus/gen/"};             // named, never a default
const TRIAL = {branch: "claude/severe-conus-pointer-trial", ns: "severe-conus-trial/gen/"};
/* Every entry point takes an EXPLICIT target {branch, ns}: the feed branch and the generation-tag namespace. There is
   no default, so a trial cannot fall back to production refs; staging, recovery, retention and audit all use t.ns. */
function target(t) {
  if (!t || typeof t.branch !== "string" || !/^[A-Za-z0-9._\/-]+$/.test(t.branch) || t.branch.startsWith("refs/"))
    throw new Error("explicit target.branch required");
  if (typeof t.ns !== "string" || !/^[a-z0-9-]+(\/[a-z0-9-]+)*\/gen\/$/.test(t.ns)) throw new Error("explicit target.ns required (…/gen/)");
  return {branch: t.branch, ns: t.ns};
}
const DAY = 864e5;
const sha256 = b => crypto.createHash("sha256").update(b).digest("hex");
const isFeed = p => (p.startsWith(B) || p.startsWith(D)) && p !== POINTER;

function envFor(store) {   // the viewer's env, reading pinned files straight from the store
  return {now: () => Date.now(), sha256: async b => sha256(b),
    get: async url => { const m = /^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/([0-9a-f]{40})\/(.+)$/.exec(url);
      const b = m && store.read(m[1], m[2]); return b ? {status: 200, bytes: new Uint8Array(b)} : {status: 404, bytes: new Uint8Array()}; }};
}
const CFG = {owner: "o", repo: "r", branch: "b"};
const loadAt = (store, sha) => S.loadAt(CFG, envFor(store), sha);

function keyOfIndex(ix) {
  const cur = (ix.cases || []).find(c => c.kind === "current");
  return {cycle: cur ? cur.model_init_time : null, revision: ix.revision || 0};
}
const cycleMs = c => c === null ? -Infinity : S.isoMs(c);
function order(a, b) {               // a vs b by (cycle, revision)
  const x = cycleMs(a.cycle), y = cycleMs(b.cycle);
  if (x !== y) return x > y ? "newer" : "older";
  return a.revision > b.revision ? "newer" : a.revision < b.revision ? "older" : "equal";
}
const tagName = (k, ns) => target({branch: "x", ns}).ns + (k.cycle ? k.cycle.replace(/[^0-9]/g, "").slice(0, 12) : "none") + "-r" + k.revision;
function feedDigest(store, sha) {
  const paths = [...store.list(sha, B), ...store.list(sha, D)].filter(isFeed).sort();
  return sha256(paths.map(p => p + "\0" + sha256(store.read(sha, p))).join("\n"));
}
function readPointer(store, sha) {
  const b = sha && store.read(sha, POINTER);
  if (!b) return null;
  let j; try { j = JSON.parse(b.toString()); } catch (e) { return {invalid: "not JSON"}; }
  const keys = j && typeof j === "object" ? Object.keys(j).sort().join() : "";
  if (keys !== "built_at,cycle,feed_commit,index_sha256,revision,schema" || j.schema !== "severe-conus-pointer/2"
      || !/^[0-9a-f]{40}$/.test(j.feed_commit) || !Number.isSafeInteger(j.revision) || j.revision < 0
      || !(j.cycle === null || Number.isFinite(S.isoMs(j.cycle))) || !Number.isFinite(S.isoMs(j.built_at)))
    return {invalid: "fails the pointer schema"};
  return j;
}
/* Every feed_commit a valid pointer has ever named on the branch (current head included). */
function namedTargets(store, branch, limit = 500) {
  const s = new Set();
  for (let sha = store.head(branch), i = 0; sha && i < limit; i++, sha = store.parentOf(sha)) {
    const p = readPointer(store, sha); if (p && !p.invalid) s.add(p.feed_commit);
  }
  return s;
}
/* The only way a generation tag is ever removed (read-back cleanup and the retention pruner alike):
   - never while the CURRENT pointer is invalid, and never while it names the commit;
   - read-back cleanup (default): never if ANY pointer in branch history has named it. The pruner passes
     {retired: true}, because deleting retired targets after their window is its job (retentionPlan decides when);
   - conditional on the tag still naming `sha` (a moved or re-created tag is left alone);
   - afterwards the pointer is re-read; if one now names `sha` (a writer published between check and delete), the tag
     is re-created create-only at `sha` at once. Returns {deleted, kept?, restored?}. */
function guardedDelete(store, tgt, tag, sha, opts = {}) {
  const {branch, ns} = target(tgt);
  if (!tag.startsWith(ns)) throw new Error(`tag ${tag} outside namespace ${ns}`);
  const named = () => { const cur = readPointer(store, store.head(branch));
    if (cur && cur.invalid) return "current pointer invalid";
    if (cur && cur.feed_commit === sha) return "named by the current pointer";
    return !opts.retired && namedTargets(store, branch).has(sha) ? "named by a pointer" : null; };
  const why = named();
  if (why) return {deleted: false, kept: why};
  if (!store.tagDeleteIf(tag, sha)) return {deleted: false, kept: "tag no longer names this commit"};
  const after = named();
  if (after) { const restored = store.tagCreate(tag, sha); return {deleted: false, restored, kept: after + " (after delete): restored"}; }
  return {deleted: true};
}
function ensureTag(store, tag, sha) {    // the generation tag must name the target we are about to (or just did) publish
  const g = store.tagGet(tag);
  if (g === sha) return "present";
  if (g === null && store.tagCreate(tag, sha)) return "restored";
  return store.tagGet(tag) === sha ? "present" : "moved";
}

function changesFor(store, base, feed) {      // replace the feed directories of `base` with `feed`
  const ch = {};
  for (const p of [...store.list(base, B), ...store.list(base, D)]) if (isFeed(p)) ch[p] = null;
  for (const [p, b] of Object.entries(feed)) ch[p] = b;
  return ch;
}

async function lastGoodGeneration(store, ns, exclude) {
  const cands = [];
  for (const t of store.tags(ns)) {
    if (t.sha === exclude) continue;
    try { const s = await loadAt(store, t.sha); cands.push({tag: t.name, sha: t.sha, key: keyOfIndex(s.index)}); } catch (e) { /* not good */ }
  }
  cands.sort((a, b) => order(a.key, b.key) === "newer" ? -1 : order(a.key, b.key) === "older" ? 1 : 0);
  return cands[0] || null;
}

async function publish(store, feed, opts = {}) {
  const {branch, ns} = target(opts), tries = opts.tries || 3, log = [];
  const cleanupMode = opts.cleanup || "keep";                 // "keep": a failed read-back never deletes anything
  if (!["keep", "guarded"].includes(cleanupMode)) throw new Error("cleanup must be keep or guarded");
  const ix = JSON.parse(Buffer.from(feed[INDEX]).toString()), key = keyOfIndex(ix), tag = tagName(key, ns);
  // 1. Stage on the generation tag only.
  const head0 = store.head(branch);
  const C = store.commit(head0, {...changesFor(store, head0, feed), [POINTER]: null}, `CONUS candidate ${tag}`);
  let F = store.tagGet(tag), created = false;
  if (!F) { if (store.tagCreate(tag, C)) { F = C; created = true; } else F = store.tagGet(tag); }
  if (!created) {
    if (!F || feedDigest(store, F) !== sha256(Object.keys(feed).filter(isFeed).sort().map(p => p + "\0" + sha256(feed[p])).join("\n")))
      return {ok: false, stage: "stage", decision: "revision_taken", tag, log};
    log.push(`identical candidate already staged at ${tag}`);
  }
  // 2. Read back pinned.
  try { await loadAt(store, F); }
  catch (e) {
    if (opts.beforeCleanup) await opts.beforeCleanup();
    const cleanup = !created ? {deleted: false, kept: "not created by this run"}
      : cleanupMode === "keep" ? {deleted: false, kept: "keep mode: failed candidates stay for audit; the pruner decides"}
      : guardedDelete(store, {branch, ns}, tag, F);
    if (!cleanup.deleted) log.push(`read-back failed; tag ${tag} kept (${cleanup.kept})`);
    return {ok: false, stage: "readback", error: e.code || e.message, tag, cleanup, log};
  }
  const idxBytes = store.read(F, INDEX);
  const body = Buffer.from(JSON.stringify({schema: "severe-conus-pointer/2", feed_commit: F, cycle: key.cycle,
    revision: key.revision, built_at: ix.built_at, index_sha256: sha256(idxBytes)}));
  // 3 + 4. Order against the current pointer, publish with CAS, re-decide on a race.
  for (let i = 0; i < tries; i++) {
    if (opts.beforePointer) await opts.beforePointer(i);
    const h = store.head(branch);
    let cur = readPointer(store, h);
    if (cur && cur.invalid) {
      if (!opts.recover) return {ok: false, stage: "pointer", decision: "pointer_invalid", why: cur.invalid, feed: F, tag, log};
      const good = await lastGoodGeneration(store, ns, F);
      if (!good) return {ok: false, stage: "pointer", decision: "no_good_generation", feed: F, tag, log};
      log.push(`recovery: existing pointer ${cur.invalid}; ordering against last good generation ${good.tag}`);
      cur = {feed_commit: good.sha, ...good.key};
    }
    if (cur) {
      const o = order(key, cur);
      if (o === "older") return {ok: false, stage: "pointer", decision: "older_than_pointer", feed: F, tag, log};
      if (o === "equal") return cur.feed_commit === F
        ? {ok: true, noop: true, decision: "identical_retry", feed: F, tag, log}
        : {ok: false, stage: "pointer", decision: "equal_generation_conflict", feed: F, tag, log};
    }
    const pre = ensureTag(store, tag, F);
    if (pre === "moved") return {ok: false, stage: "pointer", decision: "tag_moved", feed: F, tag, log};
    if (pre === "restored") log.push(`generation tag ${tag} was removed concurrently; re-created at ${F} before publishing`);
    const P = store.commit(h, {...changesFor(store, h, feed), [POINTER]: body}, `CONUS research preview feed ${tag}`);
    if (opts.beforePush) await opts.beforePush(i);
    if (store.push(branch, h, P)) {
      // The branch HAS changed from here on: every outcome below says so.
      let post;
      try { if (opts.afterPush) await opts.afterPush(i); post = ensureTag(store, tag, F); } catch (e) { post = "error: " + (e.message || e); }
      if (post === "restored") log.push(`generation tag ${tag} was removed between check and push; re-created at ${F}`);
      if (post === "present" || post === "restored") return {ok: true, branchChanged: true, feed: F, tag, pointer: P, tagCheck: post, log};
      log.push(`::error::pointer published at ${P} but the generation tag check failed (${post}); run audit/repairTag`);
      return {ok: false, stage: "post_publish", decision: "published_tag_check_failed", branchChanged: true, recoveryNeeded: true,
              feed: F, tag, pointer: P, tagCheck: post, log};
    }
    log.push(`pointer push failed (attempt ${i + 1} of ${tries}); re-reading the pointer`);
  }
  return {ok: false, stage: "pointer", decision: "push_failed", feed: F, tag, log};
}

/* A second producer (the reports job, R4) joins the same ordering: it never edits the branch tip. It reads the files
   of the generation the CURRENT pointer names, applies `transform(files, {cycle, revision})`, which must return the
   same cycle with revision + 1, and publishes that through publish(). If the pointer moves meanwhile (a new cycle or
   another revision lands), the candidate is refused there, and derive() re-reads the pointer and re-applies the
   transform to the new generation (bounded). Its candidate can therefore never replace a newer generation. */
async function derive(store, transform, opts = {}) {
  const {branch} = target(opts), rounds = opts.rounds || 3, log = [];
  for (let i = 0; i < rounds; i++) {
    const cur = readPointer(store, store.head(branch));
    if (!cur) return {ok: false, stage: "derive", decision: "no_pointer", log};
    if (cur.invalid) return {ok: false, stage: "derive", decision: "pointer_invalid", why: cur.invalid, log};
    const base = {};
    for (const q of [...store.list(cur.feed_commit, B), ...store.list(cur.feed_commit, D)].filter(isFeed)) base[q] = store.read(cur.feed_commit, q);
    const out = await transform(base, {cycle: cur.cycle, revision: cur.revision});
    const k = keyOfIndex(JSON.parse(Buffer.from(out[INDEX]).toString()));
    if (k.cycle !== cur.cycle || k.revision !== cur.revision + 1)
      return {ok: false, stage: "derive", decision: "not_a_successor", want: {cycle: cur.cycle, revision: cur.revision + 1}, got: k, log};
    const r = await publish(store, out, opts);
    r.base = cur.feed_commit; r.log = [...log, ...r.log];
    if (r.ok || !["older_than_pointer", "equal_generation_conflict", "revision_taken"].includes(r.decision)) return r;
    log.push(`derived ${r.tag} refused (${r.decision}): the pointer moved; re-deriving from the new generation`);
  }
  return {ok: false, stage: "derive", decision: "pointer_kept_moving", log};
}

/* Pointer history, newest first: [{feed_commit, since}] where `since` is the time of the branch commit that first
   named it. A target's retirement time is the `since` of the next newer entry. */
function history(store, branch, limit = 500) {
  const out = [];
  let sha = store.head(branch);
  for (let i = 0; sha && i < limit; i++, sha = store.parentOf(sha)) {
    const p = readPointer(store, sha), t = p && !p.invalid ? p.feed_commit : null;
    if (!t) continue;
    if (out.length && out[out.length - 1].feed_commit === t) out[out.length - 1].since = store.timeOf(sha);
    else out.push({feed_commit: t, since: store.timeOf(sha)});
  }
  return out;
}

/* Retention (DRAFT rule): every generation tag that can still be referenced stays.
   - the current pointer target: always kept;
   - every RETIRED target (any number, not just the previous one): kept until the later of retired_at + minMs and
     the end of its own forecast's valid window;
   - a tag never pointed to (refused or abandoned candidate): kept minMs after its commit for audit, then deleted.
   An invalid or missing current pointer deletes nothing. */
function retentionPlan(store, tgt, now, minMs = DAY) {
  const {branch, ns} = target(tgt);
  const cur = readPointer(store, store.head(branch));
  if (!cur || cur.invalid) return {keep: store.tags(ns).map(t => ({...t, why: "no valid pointer: nothing deleted"})), delete: []};
  const hist = history(store, branch), keep = [], del = [];
  for (const t of store.tags(ns)) {
    if (t.sha === cur.feed_commit) { keep.push({...t, why: "current target"}); continue; }
    const i = hist.findIndex(h => h.feed_commit === t.sha);
    let until;
    if (i > 0) {
      const retired = hist[i - 1].since;
      let end = -Infinity;
      try { const ix = JSON.parse(store.read(t.sha, INDEX).toString()), c = ix.cases.find(x => x.kind === "current"); if (c) end = S.isoMs(c.valid_end); } catch (e) {}
      until = Math.max(retired + minMs, end);
    } else until = store.timeOf(t.sha) + minMs;
    (now < until ? keep : del).push({...t, until, why: i > 0 ? "retired target" : "never pointed to"});
  }
  return {keep, delete: del};
}

/* Applies a retention plan through guardedDelete (each deletion re-checks the pointer and is conditional). */
function prune(store, tgt, now, minMs = DAY) {        // NOT part of the trial (retention there is plan-only)
  const plan = retentionPlan(store, tgt, now, minMs);
  return plan.delete.map(t => ({name: t.name, ...guardedDelete(store, tgt, t.name, t.sha, {retired: true})}));
}

/* Audit: is the current pointer's target reachable through its own generation tag in this namespace? A process that
   stops between a delete and its repair, or a failed post-publish tag check, leaves exactly this defect. */
function audit(store, tgt) {
  const {branch, ns} = target(tgt);
  const cur = readPointer(store, store.head(branch));
  if (!cur) return {ok: true, issues: [], note: "no pointer"};
  if (cur.invalid) return {ok: false, issues: ["pointer_invalid"]};
  const tag = tagName({cycle: cur.cycle, revision: cur.revision}, ns), sha = store.tagGet(tag);
  if (sha === cur.feed_commit) return {ok: true, issues: [], tag};
  return {ok: false, issues: [sha === null ? "current_target_untagged" : "current_tag_names_other_commit"], tag, tagSha: sha, target: cur.feed_commit};
}
/* Repair: re-create the current target's tag, create-only. Never moves or deletes an existing tag. */
function repairTag(store, tgt) {
  const a = audit(store, tgt);
  if (a.ok || a.issues[0] !== "current_target_untagged") return {repaired: false, audit: a};
  return {repaired: store.tagCreate(a.tag, a.target), audit: a, after: audit(store, tgt)};
}

/* Write scope: wraps a store so that every ref write outside {branch, ns} throws before it reaches the remote. The
   trial runs only through this, so it can write exactly refs/heads/<branch> and refs/tags/<ns>*. */
function scoped(store, tgt) {
  const {branch, ns} = target(tgt), deny = what => { throw new Error(`write outside trial scope refused: ${what}`); };
  const s = Object.create(store);
  s.push = (b, e, sha) => b === branch ? store.push(b, e, sha) : deny("refs/heads/" + b);
  s.tagCreate = (n, sha) => n.startsWith(ns) ? store.tagCreate(n, sha) : deny("refs/tags/" + n);
  s.tagDeleteIf = (n, sha) => n.startsWith(ns) ? store.tagDeleteIf(n, sha) : deny("refs/tags/" + n);
  s.writes = () => ["refs/heads/" + branch, "refs/tags/" + ns + "*"];
  return s;
}

/* In-memory store (CAS pushes, tags, injectable clock, fault hooks). */
function memoryStore(clock = () => Date.now()) {
  const commits = {}, refs = {}, tags = {}, faults = {pushFail: 0};
  let n = 0;
  const mk = (parent, files) => { const sha = crypto.createHash("sha1").update(String(++n)).digest("hex"); commits[sha] = {parent, files, time: clock(), pushed: false}; return sha; };
  const root = mk(null, {}); commits[root].pushed = true;
  const markPushed = sha => { for (let s = sha; s && !commits[s].pushed; s = commits[s].parent) commits[s].pushed = true; };
  return {
    commits, faults, refs, tagsMap: tags,
    head: b => refs[b] || null,
    read: (sha, path) => { const c = commits[sha]; return c && c.pushed && c.files[path] ? Buffer.from(c.files[path]) : null; },
    list: (sha, prefix) => sha && commits[sha] ? Object.keys(commits[sha].files).filter(p => p.startsWith(prefix)) : [],
    commit: (parent, changes) => { const files = {...(parent ? commits[parent].files : {})};
      for (const [p, b] of Object.entries(changes)) { if (b === null) delete files[p]; else files[p] = b; } return mk(parent || root, files); },
    push: (b, expected, sha) => { if (faults.pushFail > 0) { faults.pushFail--; return false; }
      if ((refs[b] || null) !== expected) return false; refs[b] = sha; markPushed(sha); return true; },
    tagGet: name => tags[name] || null,
    tagCreate: (name, sha) => { if (tags[name]) return false; tags[name] = sha; markPushed(sha); return true; },
    tagDeleteIf: (name, sha) => { if (tags[name] !== sha) return false; delete tags[name]; return true; },
    tags: prefix => Object.entries(tags).filter(([k]) => k.startsWith(prefix)).map(([name, sha]) => ({name, sha})),
    parentOf: sha => commits[sha] ? commits[sha].parent : null,
    timeOf: sha => commits[sha].time,
  };
}

/* Real git store: `remote` is a bare repository standing in for GitHub (reads of pushed objects stand in for pinned
   raw URLs); `work` is the writer's clone. Plumbing only; nothing touches a working tree. */
function gitStore(remote, work, clock = () => Date.now()) {
  const {execFileSync} = require("child_process");
  const git = (args, o = {}) => execFileSync("git", args, {cwd: work, stdio: ["pipe", "pipe", "pipe"], ...o});
  const rgit = args => execFileSync("git", ["--git-dir", remote, ...args], {stdio: ["pipe", "pipe", "pipe"]});
  const ok = f => { try { return f(); } catch (e) { return null; } };
  const env = () => { const d = `${Math.floor(clock() / 1000)} +0000`;
    return {...process.env, GIT_AUTHOR_DATE: d, GIT_COMMITTER_DATE: d, GIT_AUTHOR_NAME: "writer", GIT_AUTHOR_EMAIL: "w@example.invalid",
            GIT_COMMITTER_NAME: "writer", GIT_COMMITTER_EMAIL: "w@example.invalid"}; };
  const lsRemote = ref => { const o = git(["ls-remote", "origin", ref]).toString().trim(); return o ? o.split(/\s+/)[0] : null; };
  return {
    head: b => lsRemote("refs/heads/" + b),
    read: (sha, path) => ok(() => rgit(["cat-file", "blob", `${sha}:${path}`])),
    list: (sha, prefix) => sha ? (ok(() => rgit(["ls-tree", "-r", "--name-only", sha, "--", prefix]).toString().split("\n").filter(Boolean)) || []) : [],
    commit: (parent, changes, msg = "commit") => {
      git(["fetch", "-q", "origin", "+refs/heads/*:refs/remotes/origin/*", "+refs/tags/*:refs/tags/*", "--prune", "--prune-tags"]);
      const idx = require("path").join(work, ".git", "writer-index-" + process.pid);
      const e = {...env(), GIT_INDEX_FILE: idx};
      if (parent) git(["read-tree", parent], {env: e}); else git(["read-tree", "--empty"], {env: e});
      for (const [p, b] of Object.entries(changes)) {
        if (b === null) git(["update-index", "--force-remove", "--", p], {env: e});
        else { const blob = git(["hash-object", "-w", "--stdin"], {input: Buffer.from(b)}).toString().trim();
               git(["update-index", "--add", "--cacheinfo", `100644,${blob},${p}`], {env: e}); }
      }
      const tree = git(["write-tree"], {env: e}).toString().trim();
      return git(["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", msg], {env: e}).toString().trim();
    },
    push: (b, expected, sha) => ok(() => (git(["push", "-q", "--porcelain", `--force-with-lease=refs/heads/${b}:${expected || ""}`,
      "origin", `${sha}:refs/heads/${b}`]), true)) || false,
    tagGet: name => lsRemote("refs/tags/" + name),
    tagCreate: (name, sha) => ok(() => (git(["push", "-q", "origin", `${sha}:refs/tags/${name}`]), true)) || false,
    // Conditional delete: the remote refuses unless the tag still names `sha` (compare-and-swap on the tag ref).
    tagDeleteIf: (name, sha) => ok(() => (git(["push", "-q", "--porcelain", `--force-with-lease=refs/tags/${name}:${sha}`,
      "origin", `:refs/tags/${name}`]), true)) || false,
    tags: prefix => git(["ls-remote", "--tags", "origin", `refs/tags/${prefix}*`]).toString().trim().split("\n").filter(Boolean)
      .map(l => { const [sha, ref] = l.split(/\s+/); return {name: ref.replace("refs/tags/", ""), sha}; }),
    parentOf: sha => ok(() => rgit(["rev-parse", "-q", "--verify", `${sha}^`]).toString().trim()) || null,
    timeOf: sha => Number(rgit(["show", "-s", "--format=%ct", sha]).toString().trim()) * 1000,
  };
}

/* HOSTED git adapter (for a runner against GitHub; tested against a disposable file:// remote and a second clone).
   Unlike gitStore it never touches the remote's object store: it reads only its OWN clone (`work`, whose `origin` is
   the hosted repository) and fetches before every decision.
   - Live ref reads: head / tagGet / tags use `git ls-remote origin` every call, so an external push or tag is seen
     at once. tags() is limited to the target namespace.
   - Object reads: read / list / parentOf / timeOf / commit first check the object locally; if it is missing they
     refresh (fetch the target branch and the target tag namespace, nothing else) and, failing that, fetch the one
     commit by id. Then they read locally.
   - Refresh after each competing push: every head() refreshes when the remote tip is not yet local, and a failed CAS
     is followed by head() in publish(), so the next attempt builds on the competitor's commit.
   - Mutations are checked BEFORE any git command is issued (and logged in `cmds`):
       push: only refs/heads/<target.branch>; only a fast-forward (sha's parent == expected); lease = expected;
       tagCreate: only refs/tags/<target.ns>*; create-only (an existing name returns false; no push is sent; never
         --force), so a tag can never be moved;
       tagDeleteIf: always refused (keep-only trial).
   - Fault injection (hosted H9): faults.tagReadFailAfterPush = n makes the next n tagGet calls after a successful
     branch push throw, as a failed ls-remote would. Nothing on the remote is changed by it.
   `readOnly` lists extra refs (e.g. the production preview branch) that may be fetched to read a source feed. */
function hostedGitStore({work, remote = "origin", target: tgt, readOnly = [], clock = () => Date.now(), faults = {}}) {
  const {branch, ns} = target(tgt);
  const {execFileSync} = require("child_process");
  const cmds = [], denied = [];
  const git = (args, o = {}) => { cmds.push(args.join(" ")); return execFileSync("git", args, {cwd: work, stdio: ["pipe", "pipe", "pipe"], ...o}); };
  const ok = f => { try { return f(); } catch (e) { return null; } };
  const deny = what => { denied.push(what); throw new Error("denied before any mutation: " + what); };
  let pushedOnce = false;
  const lsRemote = pattern => git(["ls-remote", remote, pattern]).toString().trim().split("\n").filter(Boolean)
    .map(l => { const [sha, ref] = l.split(/\s+/); return {sha, ref}; });
  const have = sha => ok(() => (git(["cat-file", "-e", sha + "^{commit}"]), true)) === true;
  function refresh() {
    const specs = [];
    for (const r of lsRemote("refs/heads/" + branch)) specs.push(`+${r.ref}:refs/remotes/${remote}/${branch}`);
    if (lsRemote(`refs/tags/${ns}*`).length) specs.push(`+refs/tags/${ns}*:refs/tags/${ns}*`);
    if (specs.length) git(["fetch", "-q", "--no-tags", remote, ...specs]);
  }
  function ensure(sha) {
    if (!sha || !/^[0-9a-f]{40}$/.test(sha)) return false;
    if (have(sha)) return true;
    refresh(); if (have(sha)) return true;
    ok(() => git(["fetch", "-q", "--no-tags", remote, sha])); return have(sha);
  }
  const env = () => { const d = `${Math.floor(clock() / 1000)} +0000`;
    return {...process.env, GIT_AUTHOR_DATE: d, GIT_COMMITTER_DATE: d, GIT_AUTHOR_NAME: "conus-pointer-trial", GIT_AUTHOR_EMAIL: "trial@example.invalid",
            GIT_COMMITTER_NAME: "conus-pointer-trial", GIT_COMMITTER_EMAIL: "trial@example.invalid"}; };
  const store = {
    work, cmds, denied, faults, refresh, ensure,
    head: b => { const r = lsRemote("refs/heads/" + b)[0]; const sha = r ? r.sha : null; if (sha && b === branch && !have(sha)) refresh(); return sha; },
    read: (sha, path) => ensure(sha) ? ok(() => git(["cat-file", "blob", `${sha}:${path}`])) : null,
    list: (sha, prefix) => ensure(sha) ? (ok(() => git(["ls-tree", "-r", "--name-only", sha, "--", prefix]).toString().split("\n").filter(Boolean)) || []) : [],
    commit: (parent, changes, msg = "commit") => {
      if (parent && !ensure(parent)) throw new Error("parent not readable: " + parent);
      const idx = require("path").join(work, ".git", "trial-index-" + process.pid), e = {...env(), GIT_INDEX_FILE: idx};
      if (parent) git(["read-tree", parent], {env: e}); else git(["read-tree", "--empty"], {env: e});
      for (const [p, b] of Object.entries(changes)) {
        if (b === null) git(["update-index", "--force-remove", "--", p], {env: e});
        else { const blob = git(["hash-object", "-w", "--stdin"], {input: Buffer.from(b)}).toString().trim();
               git(["update-index", "--add", "--cacheinfo", `100644,${blob},${p}`], {env: e}); }
      }
      const tree = git(["write-tree"], {env: e}).toString().trim();
      return git(["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", msg], {env: e}).toString().trim();
    },
    push: (b, expected, sha) => {
      if (b !== branch) deny("push refs/heads/" + b);
      const parent = ok(() => git(["rev-parse", "-q", "--verify", sha + "^"]).toString().trim()) || null;
      if ((expected || null) !== parent) deny(`non-fast-forward push of ${sha} over ${expected}`);
      const done = ok(() => (git(["push", "-q", "--porcelain", `--force-with-lease=refs/heads/${b}:${expected || ""}`, remote, `${sha}:refs/heads/${b}`]), true)) || false;
      if (done) pushedOnce = true;
      return done;
    },
    tagGet: name => {
      if (pushedOnce && faults.tagReadFailAfterPush > 0) { faults.tagReadFailAfterPush--; throw new Error("injected: tag read failed after push"); }
      const r = lsRemote("refs/tags/" + name).find(x => x.ref === "refs/tags/" + name); return r ? r.sha : null;
    },
    tagCreate: (name, sha) => {
      if (!name.startsWith(ns)) deny("tag outside namespace refs/tags/" + name);
      if (!ensure(sha)) deny("tag target not a readable commit: " + sha);
      if (lsRemote("refs/tags/" + name).some(x => x.ref === "refs/tags/" + name)) return false;   // create-only: never moved
      return ok(() => (git(["push", "-q", "--porcelain", remote, `${sha}:refs/tags/${name}`]), true)) || false;
    },
    tagDeleteIf: name => deny("tag deletion refs/tags/" + name + " (keep-only trial)"),
    tags: prefix => { if (!prefix.startsWith(ns)) deny("tag listing outside namespace " + prefix);
      return lsRemote(`refs/tags/${prefix}*`).map(x => ({name: x.ref.replace("refs/tags/", ""), sha: x.sha})); },
    parentOf: sha => ensure(sha) ? ok(() => git(["rev-parse", "-q", "--verify", `${sha}^`]).toString().trim()) || null : null,
    timeOf: sha => { ensure(sha); return Number(git(["show", "-s", "--format=%ct", sha]).toString().trim()) * 1000; },
    // Read-only source fetch (e.g. the production preview branch, to copy its feed). Never pushed to.
    fetchSource: ref => { if (!readOnly.includes(ref)) deny("source ref not allowlisted: " + ref);
      git(["fetch", "-q", "--no-tags", remote, `+refs/heads/${ref}:refs/remotes/source/${ref}`]);
      return git(["rev-parse", `refs/remotes/source/${ref}`]).toString().trim(); },
    mutations: () => cmds.filter(c => /^push /.test(c)),
  };
  return store;
}

module.exports = {publish, derive, guardedDelete, namedTargets, prune, audit, repairTag, scoped, target, history, retentionPlan,
                  readPointer, memoryStore, gitStore, hostedGitStore, envFor, keyOfIndex, order, tagName, POINTER, INDEX, PROD, TRIAL};
