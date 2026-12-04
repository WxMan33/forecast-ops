// Run with: node tests/severe-conus-pointer-hosted.test.js   (offline; a disposable file:// remote + two clones)
// Hosted-adapter and trial entry-point check. The runner side uses ONLY hostedGitStore / conus-pointer-trial.js
// against its own clone (as on GitHub Actions); a SECOND, independent clone plays the competing writer and the
// verifier. The production preview branch is seeded with the real feed when REAL_FEED_GIT (a forecast-ops clone)
// and REAL_FEED_SHA are set, else with a fixture generation.
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const {execFileSync, spawnSync} = require("child_process");
const W = require("../tools/severe/conus-pointer-publish.js");
const S = require("../tools/severe/conus-snapshot.js");
const {generation} = require("./severe-conus-snapshot-fixtures.js");
const CLI = path.join(__dirname, "../tools/severe/conus-pointer-trial.js");
const T = W.TRIAL, P = W.PROD;
let n = 0;
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };
const ok = (v, m) => { assert.ok(v, m); n++; };
const ident = {GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid"};
const sh = (cwd, ...a) => execFileSync("git", a, {cwd, env: {...process.env, ...ident}, stdio: ["pipe", "pipe", "pipe"]}).toString().trim();

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "conus-hosted-"));
const R = path.join(tmp, "remote.git"), URL = "file://" + R, A = path.join(tmp, "runner"), C = path.join(tmp, "second");
function cli(...a) {
  const r = spawnSync(process.execPath, [CLI, ...a, "--work", A], {encoding: "utf8", env: {...process.env, GITHUB_STEP_SUMMARY: ""}});
  const line = (r.stdout || "").trim().split("\n").pop();
  let j = null; try { j = JSON.parse(line); } catch (e) {}
  return {code: r.status, j, err: r.stderr};
}
// The verifier reads the second clone only (fetch all, then local objects).
function verify() {
  sh(C, "fetch", "-q", "--prune", "origin", "+refs/heads/*:refs/remotes/origin/*", "+refs/tags/*:refs/tags/*");
  const head = sh(C, "rev-parse", "refs/remotes/origin/" + T.branch);
  const ptr = JSON.parse(sh(C, "show", `${head}:${W.POINTER}`));
  const tag = W.tagName({cycle: ptr.cycle, revision: ptr.revision}, T.ns);
  const tagSha = (() => { try { return sh(C, "rev-parse", "refs/tags/" + tag); } catch (e) { return null; } })();
  const local = {read: (sha, p) => { try { return execFileSync("git", ["cat-file", "blob", `${sha}:${p}`], {cwd: C}); } catch (e) { return null; } }};
  return {head, ptr, tag, tagSha, load: () => S.loadAt({owner: "o", repo: "r", branch: T.branch}, W.envFor(local), ptr.feed_commit)};
}
const allRefs = () => sh(R, "for-each-ref", "--format=%(refname) %(objectname)").split("\n").filter(Boolean);
const nonTrial = () => allRefs().filter(l => !l.startsWith("refs/heads/" + T.branch + " ") && !l.startsWith("refs/tags/" + T.ns)).sort();

(async () => {
  try {
    // Seed: bare remote with main, the production preview branch (real feed if available) and a production tag.
    execFileSync("git", ["init", "-q", "--bare", R]);
    const seed = path.join(tmp, "seed"); sh(tmp, "init", "-q", seed); sh(seed, "remote", "add", "origin", URL);
    fs.writeFileSync(path.join(seed, "README"), "main\n"); sh(seed, "add", "-A"); sh(seed, "commit", "-qm", "main"); sh(seed, "push", "-q", "origin", "HEAD:refs/heads/main");
    let files, real = false;
    if (process.env.REAL_FEED_GIT && process.env.REAL_FEED_SHA) {
      const g = (...a) => execFileSync("git", a, {cwd: process.env.REAL_FEED_GIT, maxBuffer: 1 << 28});
      files = {};
      for (const p of g("ls-tree", "-r", "--name-only", process.env.REAL_FEED_SHA, "--", "assets/severe-conus", "assets/severe-conus-display").toString().split("\n").filter(Boolean))
        files[p] = g("cat-file", "blob", `${process.env.REAL_FEED_SHA}:${p}`);
      real = true;
    } else files = Object.fromEntries(Object.entries(generation("04").files).map(([p, b]) => [p, Buffer.from(b)]));
    for (const [p, b] of Object.entries(files)) { fs.mkdirSync(path.join(seed, path.dirname(p)), {recursive: true}); fs.writeFileSync(path.join(seed, p), b); }
    sh(seed, "add", "-A"); sh(seed, "commit", "-qm", "preview feed"); sh(seed, "push", "-q", "origin", "HEAD:refs/heads/" + P.branch);
    sh(seed, "push", "-q", "origin", "HEAD:refs/tags/" + P.ns + "seeded-r0");
    sh(tmp, "clone", "-q", URL, A); sh(tmp, "clone", "-q", URL, C);
    console.log(`# seeded preview feed: ${real ? "REAL " + process.env.REAL_FEED_SHA : "fixture"} (${Object.keys(files).length} files)`);

    // H0
    const snap = path.join(tmp, "refs-before.txt");
    let r = cli("refs-snapshot", "--out", snap); eq([r.code, r.j.ok, r.j.source], [0, true, sh(R, "rev-parse", "refs/heads/" + P.branch)], "H0 snapshot records the source sha");
    const SRC = r.j.source;
    const prodBefore = nonTrial();

    // H1: publish the preview feed into the trial; mutations are exactly one tag push and one branch push.
    r = cli("publish", "--from-ref", P.branch, "--at-sha", SRC, "--expect", "ok");
    eq([r.code, r.j.source], [0, SRC], "H1 publish (pinned to the H0 source sha) exit 0: " + r.err);
    ok(r.j.mutations.length === 2 && r.j.mutations[0].includes(`:refs/tags/${T.ns}`) && r.j.mutations[1].includes(`:refs/heads/${T.branch}`), "H1 mutations: one trial tag + one trial branch push: " + JSON.stringify(r.j.mutations));
    let v = verify(); eq([v.ptr.feed_commit, v.tagSha], [r.j.feed, r.j.feed], "H1 second clone: pointer and tag name the same commit");
    ok((await v.load()).index, "H1 second clone: pinned load of the target passes the viewer's checks");
    const cycle = v.ptr.cycle;
    r = cli("publish", "--from-ref", P.branch, "--at-sha", sh(R, "rev-parse", "refs/heads/" + T.branch));
    ok(r.code === 2 && /is not on/.test(r.err), "a source sha not on the source branch is refused");
    // Identical retry from the runner: no mutation at all.
    r = cli("publish", "--from-ref", P.branch, "--expect", "identical_retry");
    eq([r.code, r.j.mutations], [0, []], "identical retry: success, zero mutations");

    // External ref change: the second clone pushes to the trial branch with plain git; the runner picks it up.
    sh(C, "fetch", "-q", "origin"); sh(C, "checkout", "-q", "-B", "x", "origin/" + T.branch);
    fs.writeFileSync(path.join(C, "external.txt"), "pushed by the second clone\n"); sh(C, "add", "external.txt"); sh(C, "commit", "-qm", "external change");
    sh(C, "push", "-q", "origin", "HEAD:refs/heads/" + T.branch); const ext = sh(C, "rev-parse", "HEAD");
    r = cli("publish", "--from-ref", P.branch, "--revision", "1", "--expect", "ok");
    v = verify();
    eq([r.code, sh(C, "rev-parse", v.head + "^"), sh(C, "show", `${v.head}:external.txt`)], [0, ext, "pushed by the second clone"], "external push picked up: new pointer commit builds on it");

    // Competing pushes between read and CAS, from a real second clone: 2 rejections then success; 3 -> push_failed.
    r = cli("publish", "--from-ref", P.branch, "--revision", "2", "--foreign-before-push", "2", "--expect", "ok");
    eq([r.code, r.j.log.filter(l => /pointer push failed/.test(l)).length], [0, 2], "refresh after each competing push: 2 CAS rejections, then published");
    v = verify(); eq(v.ptr.revision, 2, "pointer at r2 after the race");
    r = cli("publish", "--from-ref", P.branch, "--revision", "3", "--foreign-before-push", "3", "--expect", "push_failed");
    eq(r.code, 0, "H2: push_failed after 3 competing pushes");
    v = verify(); eq(v.ptr.revision, 2, "H2: pointer stays at r2");
    let onBranch = false; for (let s = v.head; s; s = (() => { try { return sh(C, "rev-parse", s + "^"); } catch (e) { return null; } })()) {
      try { if (JSON.parse(sh(C, "show", `${s}:${W.INDEX}`)).revision === 3) onBranch = true; } catch (e) {} }
    ok(!onBranch, "H2: r3 index never on the branch");

    // An external TAG: the second clone stages r4 (identical bytes) through its own store; the runner reuses it,
    // which needs the commit only reachable through that tag (fetched by the adapter's read path).
    const st = W.hostedGitStore({work: A, target: T, readOnly: [P.branch]});
    const tip = st.fetchSource(P.branch), feed4 = {};
    for (const p of [...st.list(tip, "assets/severe-conus/"), ...st.list(tip, "assets/severe-conus-display/")]) feed4[p] = st.read(tip, p);
    const ix4 = JSON.parse(feed4[W.INDEX].toString()); ix4.revision = 4; feed4[W.INDEX] = Buffer.from(JSON.stringify(ix4));
    const other = W.hostedGitStore({work: C, target: T});
    const hC = other.head(T.branch), staged = other.commit(hC, {...feed4, [W.POINTER]: null}, "staged by the second clone");
    const tag4 = W.tagName({cycle, revision: 4}, T.ns);
    ok(other.tagCreate(tag4, staged), "second clone staged r4 tag");
    let haveBefore = true; try { execFileSync("git", ["cat-file", "-e", staged], {cwd: A, stdio: "ignore"}); } catch (e) { haveBefore = false; }
    let res = await W.publish(st, feed4, {...T});
    eq([haveBefore, res.ok, res.feed, /identical candidate already staged/.test(res.log.join(" "))], [false, true, staged, true],
       "external tag picked up: runner did not have the object, fetched it, reused the tag and published it");

    // Denied mutations: refused BEFORE any git command that could mutate (mutation log unchanged).
    const m0 = st.mutations().length, c0 = st.cmds.length;
    const refused = f => { try { f(); return "allowed"; } catch (e) { return /denied before any mutation/.test(e.message) ? "denied" : e.message; } };
    eq(refused(() => st.tagDeleteIf(tag4, staged)), "denied", "tag deletion denied");
    eq(st.cmds.length, c0, "tag deletion: no git command issued at all");
    eq(refused(() => st.tagCreate(P.ns + "evil", staged)), "denied", "production-namespace tag denied");
    eq(refused(() => st.push(P.branch, st.head(P.branch), staged)), "denied", "production branch push denied");
    eq(refused(() => st.push("main", st.head("main"), staged)), "denied", "main push denied");
    const h = st.head(T.branch), rewind = st.commit(st.parentOf(h), {"x": Buffer.from("rewrite")}, "rewrite");
    eq(refused(() => st.push(T.branch, h, rewind)), "denied", "non-fast-forward push on the trial branch denied");
    eq(refused(() => st.fetchSource("main")), "denied", "unlisted source ref denied");
    eq([st.tagCreate(tag4, h), st.tagGet(tag4)], [false, staged], "existing tag cannot be moved (create-only, no push sent)");
    eq(st.mutations().length, m0, "no mutation issued by any denied or refused call");
    // A guarded cleanup on the hosted adapter is refused outright (keep-only), and the tag stays.
    const bad = {...feed4}; const ixb = JSON.parse(bad[W.INDEX].toString()); ixb.revision = 9; bad[W.INDEX] = Buffer.from(JSON.stringify(ixb));
    const cur = ixb.cases.find(c => c.kind === "current"), cf = "assets/severe-conus-display/" + cur.id + ".json";
    const cj = JSON.parse(bad[cf].toString()); cj.case_sha256 = "d".repeat(64); bad[cf] = Buffer.from(JSON.stringify(cj));
    const why = await W.publish(st, bad, {...T, cleanup: "guarded"}).then(() => "resolved", e => e.message);
    ok(/denied before any mutation: tag deletion/.test(why), "guarded cleanup on the hosted adapter: deletion denied");
    ok(st.tagGet(W.tagName({cycle, revision: 9}, T.ns)) !== null, "...and the r9 tag is still there");

    // H5: read-back failure through the CLI (keep): tag kept, branch unchanged, only the tag push issued.
    const headBefore5 = verify().head;
    r = cli("publish", "--from-ref", P.branch, "--revision", "5", "--break", "contours", "--expect", "readback");
    eq([r.code, r.j.cleanup.deleted, r.j.mutations.length, verify().head], [0, false, 1, headBefore5], "H5: read-back failure, tag kept, branch unchanged");
    ok(sh(C, "ls-remote", "origin", "refs/tags/" + W.tagName({cycle, revision: 5}, T.ns)).length > 0, "H5: r5 tag still on the remote");

    // H9 (hosted form): the tag read after a successful pointer push fails (injected); no tag is moved.
    r = cli("publish", "--from-ref", P.branch, "--revision", "6", "--fault", "tag-read-after-push", "--expect", "published_tag_check_failed");
    eq([r.code, r.j.branchChanged, r.j.recoveryNeeded, /^error: injected/.test(r.j.tagCheck)], [0, true, true, true], "H9: post-push tag read failed: branchChanged + recoveryNeeded");
    v = verify(); eq([v.ptr.revision, v.tagSha], [6, v.ptr.feed_commit], "H9: second clone sees r6 published and its tag intact");
    r = cli("audit", "--expect", "ok"); eq(r.code, 0, "H9: audit clean afterwards");

    // H6: invalid pointer, normal run stops, recovery publishes.
    r = cli("corrupt-pointer"); eq(r.code, 0, "H6 setup");
    r = cli("publish", "--from-ref", P.branch, "--revision", "7", "--expect", "pointer_invalid"); eq(r.code, 0, "H6: pointer_invalid");
    r = cli("publish", "--from-ref", P.branch, "--revision", "7", "--recover", "--expect", "ok");
    eq([r.code, /recovery: existing pointer/.test(r.j.log.join(" "))], [0, true], "H6: recovery publishes r7");
    eq(verify().ptr.revision, 7, "H6: second clone sees r7");

    // H8: plan only.
    const tagsBefore = sh(C, "ls-remote", "--tags", "origin");
    r = cli("plan", "--at", "2030-01-01T00:00:00Z", "--expect", "ok");
    eq([r.code, r.j.deleted, r.j.wouldDelete.length > 0, sh(C, "ls-remote", "--tags", "origin")], [0, 0, true, tagsBefore], "H8: plan lists deletions, deletes nothing");

    // H10 and the negative control.
    r = cli("refs-compare", "--before", snap, "--expect", "ok"); eq(r.code, 0, "H10: every non-trial ref unchanged");
    eq(nonTrial(), prodBefore, "H10 (remote for-each-ref): production, main and production tags byte-identical");
    sh(seed, "commit", "-q", "--allow-empty", "-m", "someone else"); sh(seed, "push", "-q", "origin", "HEAD:refs/heads/main");
    r = cli("refs-compare", "--before", snap); eq([r.code, r.j.changed.length], [1, 2], "negative control: an outside change to main is reported (exit 1)");

    execFileSync("git", ["--git-dir", R, "fsck", "--no-progress"], {stdio: "ignore"}); n++;
    console.log(`ok - ${n} checks`);
  } finally { fs.rmSync(tmp, {recursive: true, force: true}); }
})().catch(e => { console.error(e); process.exit(1); });
