// Run with: node tests/severe-conus-pointer-viewer-evidence.test.js   (offline)
// H4/H6 viewer evidence for the hosted trial: the pass/fail evaluators the harness uses, with NEGATIVE controls that
// must fail (an H4 run that never installs r4; each H6 viewer outcome the plan claims), and end-to-end runs of ONE
// viewer controller (tools/severe/conus-pointer-trial.js watch) against a disposable file:// remote while the hosted
// adapter publishes. Raw URLs are served from a separate clone that fetches on every pointer request.
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path"), crypto = require("crypto");
const {execFileSync} = require("child_process");
const W = require("../tools/severe/conus-pointer-publish.js");
const TR = require("../tools/severe/conus-pointer-trial.js");
const {generation} = require("./severe-conus-snapshot-fixtures.js");
const T = W.TRIAL;
let n = 0;
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };
const ok = (v, m) => { assert.ok(v, m); n++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---- 1. Evaluator negative controls (synthetic samples) ----
const s = (t, ref, extra = {}) => ({t, ref, outcome: "replaced", state: "current", notices: [], ...extra});
const R3 = "3".repeat(40), R4 = "4".repeat(40), X = "9".repeat(40);
const h4 = (samples, o = {}) => TR.evaluateH4(samples, {from: R3, to: R4, pushStart: 1000, pushedAt: 1100, maxInstallMs: 500, ...o});
const good4 = [s(0, null, {state: "unavailable"}), s(10, R3), s(600, R3), s(1300, R4), s(1400, R4), s(1500, R4), s(1600, R4)];
eq(h4(good4).pass, true, "H4 positive: r3, then r4 after the push, then stays");
const neg4 = {
  "never installs r4 (only r3)": [s(10, R3), s(600, R3), s(1300, R3), s(1400, R3), s(1500, R3), s(1600, R3)],
  "installs r4 before the push": [s(10, R3), s(900, R4), s(1300, R4), s(1400, R4), s(1500, R4)],
  "installs r4 too late": [s(10, R3), s(1300, R3), s(1700, R4), s(1800, R4), s(1900, R4), s(2000, R4)],
  "goes back to r3": [s(10, R3), s(1300, R4), s(1400, R3), s(1500, R4), s(1600, R4)],
  "shows another target": [s(10, R3), s(600, X), s(1300, R4), s(1400, R4), s(1500, R4), s(1600, R4)],
  "failure state during H4": [s(10, R3), s(600, R3, {state: "retained"}), s(1300, R4), s(1400, R4), s(1500, R4), s(1600, R4)],
  "too few samples after install": [s(10, R3), s(1300, R4), s(1400, R4)],
  "does not start on r3": [s(10, R4), s(1300, R4), s(1400, R4), s(1500, R4), s(1600, R4)],
  "no samples": [],
  "r4 briefly disappears after installation": [s(10, R3), s(1300, R4), s(1400, null, {state: "unavailable"}), s(1500, R4), s(1600, R4), s(1700, R4)],
  "r4 installed but shown as expired": [s(10, R3), s(1300, R4), s(1400, R4, {state: "expired"}), s(1500, R4), s(1600, R4)],
  "r4 installed but shown as stale": [s(10, R3), s(1300, R4, {state: "stale"}), s(1400, R4), s(1500, R4), s(1600, R4)],
  "r3 disappears before the push": [s(10, R3), s(600, null, {state: "unavailable"}), s(1300, R4), s(1400, R4), s(1500, R4), s(1600, R4)],
};
for (const [name, smp] of Object.entries(neg4)) { const r = h4(smp); eq(r.pass, false, "H4 negative control must FAIL: " + name); }
eq(h4(neg4["never installs r4 (only r3)"]).fails, ["viewer never installed the r4 target"], "H4 never-installs reason");
eq(h4(neg4["r4 briefly disappears after installation"]).fails, ["viewer showed no target at t=1400 after the r3 target was visible (state unavailable)", "viewer left r4 after installing it"], "H4 disappearance reason");
eq(h4(neg4["r4 installed but shown as expired"]).fails, ["viewer was not current at t=1400 (state expired)"], "H4 expired reason");
eq(h4([s(0, null, {state: "unavailable"}), s(5, null, {state: "unavailable"}), ...good4.slice(1)]).pass, true, "H4: empty samples allowed during initial loading only");

const G = "6".repeat(40), RC = "7".repeat(40);
const fi = a => ({notices: [{kind: "feed_invalid", attempts: a, since: 1000}]});
const h6 = (samples, o = {}) => TR.evaluateH6(samples, {good: G, corruptAt: 1000, recovered: RC, recoverStart: 2000, recoveredAt: 2100, maxInstallMs: 500, ...o});
const good6 = [s(10, G), s(1100, G, {state: "retained"}), s(1200, G, {state: "retained"}), s(1300, G, {state: "retained", ...fi(3)}),
               s(1500, G, {state: "retained", ...fi(4)}), s(2200, RC), s(2300, RC)];
const r6 = h6(good6);
eq([r6.pass, r6.invalidNoticeAttempts, /offline evidence only/.test(r6.expiry)], [true, 3, true], "H6 positive; expiry explicitly not evaluated hosted");
const neg6 = {
  "notice never shown": [s(10, G), s(1100, G, {state: "retained"}), s(1500, G, {state: "retained"}), s(2200, RC), s(2300, RC)],
  "notice before 3 invalid polls": [s(10, G), s(1100, G, {state: "retained", ...fi(1)}), s(1300, G, {state: "retained", ...fi(3)}), s(2200, RC)],
  "last good not kept (unavailable)": [s(10, G), s(1100, null, {state: "unavailable"}), s(1300, G, {state: "retained", ...fi(3)}), s(2200, RC)],
  "last good replaced by another target": [s(10, G), s(1100, X), s(1300, X, fi(3)), s(2200, RC)],
  "recovered target never installed": [s(10, G), s(1300, G, {state: "retained", ...fi(3)}), s(2200, G, {state: "retained", ...fi(5)})],
  "recovered too late": [s(10, G), s(1300, G, {state: "retained", ...fi(3)}), s(2700, RC), s(2800, RC)],
  "notice persists after recovery": [s(10, G), s(1300, G, {state: "retained", ...fi(3)}), s(2200, RC, fi(3)), s(2300, RC)],
  "not showing last good before corruption": [s(10, X), s(1300, X, {state: "retained", ...fi(3)}), s(2200, RC)],
};
for (const [name, smp] of Object.entries(neg6)) eq(h6(smp).pass, false, "H6 negative control must FAIL: " + name);

// The CLI form the workflow calls (`evaluate h4|h6 ... --expect ok`) exits 0 only on a pass.
{
  const {spawnSync} = require("child_process"), d = fs.mkdtempSync(path.join(os.tmpdir(), "conus-eval-"));
  const cliEval = (smp, args) => { const f = path.join(d, "s.jsonl"); fs.writeFileSync(f, smp.map(x => JSON.stringify(x)).join("\n") + "\n" + JSON.stringify({log: []}) + "\n");
    return spawnSync(process.execPath, [path.join(__dirname, "../tools/severe/conus-pointer-trial.js"), "evaluate", ...args, "--samples", f, "--expect", "ok"], {encoding: "utf8"}).status; };
  const a4 = ["h4", "--from", R3, "--to", R4, "--push-start", "1000", "--pushed-at", "1100", "--max-install", "0.5"];
  eq([cliEval(good4, a4), cliEval(neg4["never installs r4 (only r3)"], a4)], [0, 1], "CLI evaluate h4: exit 0 on pass, 1 when r4 is never installed");
  const a6 = ["h6", "--good", G, "--corrupt-at", "1000", "--recovered", RC, "--recover-start", "2000", "--recovered-at", "2100", "--max-install", "0.5"];
  eq([cliEval(good6, a6), cliEval(neg6["notice never shown"], a6), cliEval(neg6["recovered target never installed"], a6)], [0, 1, 1], "CLI evaluate h6: exit 0 on pass, 1 on each negative");
  fs.rmSync(d, {recursive: true, force: true});
}

// ---- 2. End to end: one controller watching a disposable remote while the hosted adapter publishes ----
const ident = {GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid"};
const git = (cwd, ...a) => execFileSync("git", a, {cwd, env: {...process.env, ...ident}, stdio: ["pipe", "pipe", "pipe"]});
function fileRawEnv(clone) {   // raw.githubusercontent.com stand-in: branch paths re-fetch; SHA paths read objects
  return {now: () => Date.now(), sha256: async b => crypto.createHash("sha256").update(Buffer.from(b)).digest("hex"),
    get: async url => {
      const m = /^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/(.+?)\/(assets\/.+)$/.exec(url);
      if (!m) return {status: 404, bytes: new Uint8Array(), headers: {}};
      let [, ref, p] = m, spec;
      if (/^[0-9a-f]{40}$/.test(ref)) { try { git(clone, "cat-file", "-e", ref); } catch (e) { try { git(clone, "fetch", "-q", "origin", ref); } catch (e2) {} } spec = `${ref}:${p}`; }
      else { try { git(clone, "fetch", "-q", "--prune", "origin", `+refs/heads/${ref}:refs/remotes/origin/${ref}`); } catch (e) { return {status: 404, bytes: new Uint8Array(), headers: {}}; } spec = `refs/remotes/origin/${ref}:${p}`; }
      try { return {status: 200, bytes: new Uint8Array(git(clone, "cat-file", "blob", spec)), headers: {}}; } catch (e) { return {status: 404, bytes: new Uint8Array(), headers: {}}; }
    }};
}
const feedOf = g => Object.fromEntries(Object.entries(g.files).map(([p, b]) => [p, Buffer.from(b)]));
const rev = (g, r) => { const f = feedOf(g); const ix = JSON.parse(f[W.INDEX].toString()); ix.revision = r; f[W.INDEX] = Buffer.from(JSON.stringify(ix)); return f; };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "conus-viewer-evidence-"));
  try {
    const R = path.join(tmp, "remote.git"), URL = "file://" + R;
    execFileSync("git", ["init", "-q", "--bare", R]);
    const clone = d => { git(tmp, "clone", "-q", URL, path.join(tmp, d)); return path.join(tmp, d); };
    const runner = clone("runner"), rawClone = clone("raw"), other = clone("other");
    const st = W.hostedGitStore({work: runner, target: T});
    const cfg = {owner: "o", repo: "r", branch: T.branch, refSource: "pointer"};
    const env = fileRawEnv(rawClone);
    const timed = () => { const t = {}; return {t, hooks: {beforePush: async () => { t.pushStart = Date.now(); }, afterPush: async () => { t.pushedAt = Date.now(); }}}; };
    const g = generation("04");
    eq((await W.publish(st, rev(g, 0), T)).ok, true, "e2e: r0 published");
    let r = await W.publish(st, rev(g, 3), T); const r3 = r.feed; ok(r.ok, "e2e: r3 published (the H4 starting point)");

    // H4 positive: viewer on r3; r4 staged, pointer held 1 s; installed after the push and stays.
    let w = TR.watch(cfg, env, {intervalMs: 150, backoffMs: [150], durationMs: 4000});
    await sleep(500);
    let k = timed();
    r = await W.publish(st, rev(g, 4), {...T, ...k.hooks, beforePointer: async i => { if (i === 0) await sleep(1000); }});
    let res = await w;
    let e = TR.evaluateH4(res.samples, {from: r3, to: r.feed, ...k.t, maxInstallMs: 2000});
    eq([r.ok, e.pass, e.fails], [true, true, []], "e2e H4 positive: one controller installs r4 after its pointer lands and stays");
    const r4 = r.feed;

    // H4 negative: r5 is staged but its pointer never lands (3 competing pushes -> push_failed); the same evaluator FAILS.
    w = TR.watch(cfg, env, {intervalMs: 150, backoffMs: [150], durationMs: 2500});
    await sleep(400);
    k = timed(); const ost = W.hostedGitStore({work: other, target: T});
    r = await W.publish(st, rev(g, 5), {...T, ...k.hooks, beforePush: async () => { k.t.pushStart = Date.now(); const h = ost.head(T.branch); ost.push(T.branch, h, ost.commit(h, {"f.txt": Buffer.from(String(Math.random()))}, "foreign")); }});
    res = await w;
    e = TR.evaluateH4(res.samples, {from: r4, to: r.feed, pushStart: k.t.pushStart || 0, pushedAt: k.t.pushStart || 0, maxInstallMs: 2000});
    eq([r.decision, e.pass, e.fails.includes("viewer never installed the r4 target")], ["push_failed", false, true], "e2e H4 negative control: pointer never lands -> evaluator FAILS");

    // H6 positive: ONE controller across corruption, 3+ invalid polls, recovery.
    w = TR.watch(cfg, env, {intervalMs: 150, backoffMs: [150], durationMs: 4000});
    await sleep(400);
    let h = st.head(T.branch); const corruptAt = Date.now();
    st.push(T.branch, h, st.commit(h, {[W.POINTER]: Buffer.from("{not json")}, "invalid pointer"));
    await sleep(1500);
    eq((await W.publish(st, rev(g, 6), T)).decision, "pointer_invalid", "e2e H6: normal run stops on the invalid pointer");
    k = timed(); const recoverStart = Date.now();
    r = await W.publish(st, rev(g, 6), {...T, ...k.hooks, recover: true});
    res = await w;
    e = TR.evaluateH6(res.samples, {good: r4, corruptAt, recovered: r.feed, recoverStart, recoveredAt: k.t.pushedAt, maxInstallMs: 2000});
    eq([r.ok, e.pass, e.fails], [true, true, []], "e2e H6 positive: last good kept, feed_invalid after >= 3 polls, recovery installed, notice cleared");
    ok(e.invalidNoticeAttempts >= 3, "e2e H6: notice first shown at attempt " + e.invalidNoticeAttempts);
    const r6 = r.feed;

    // H6 negative controls end to end: (a) no recovery -> FAILS; (b) no corruption -> notice never shown -> FAILS.
    w = TR.watch(cfg, env, {intervalMs: 150, backoffMs: [150], durationMs: 2000});
    await sleep(300); h = st.head(T.branch); const c2 = Date.now();
    st.push(T.branch, h, st.commit(h, {[W.POINTER]: Buffer.from("[]")}, "invalid pointer again"));
    res = await w;
    e = TR.evaluateH6(res.samples, {good: r6, corruptAt: c2, recovered: "8".repeat(40), recoverStart: Date.now(), recoveredAt: Date.now(), maxInstallMs: 2000});
    eq([e.pass, e.fails.includes("viewer never installed the recovered target")], [false, true], "e2e H6 negative control: no recovery -> FAILS");
    k = timed(); r = await W.publish(st, rev(g, 7), {...T, ...k.hooks, recover: true}); ok(r.ok, "recovered for the next control");
    w = TR.watch(cfg, env, {intervalMs: 150, backoffMs: [150], durationMs: 1500});
    res = await w;
    e = TR.evaluateH6(res.samples, {good: r.feed, corruptAt: Date.now() - 1000, recovered: r.feed, recoverStart: Date.now(), recoveredAt: Date.now(), maxInstallMs: 2000});
    eq([e.pass, e.fails.includes("feed_invalid notice never shown during the invalid period")], [false, true], "e2e H6 negative control: no invalid polls -> notice never shown -> FAILS");
    console.log(`ok - ${n} checks`);
  } finally { fs.rmSync(tmp, {recursive: true, force: true}); }
})().catch(e => { console.error(e); process.exit(1); });
