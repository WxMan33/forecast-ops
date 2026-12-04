#!/usr/bin/env node
/* PROPOSED hosted-trial entry point (not run anywhere yet; needs approval with the harness push).
   Every write goes through hostedGitStore with the fixed TRIAL target, so the only refs it can write are
     refs/heads/claude/severe-conus-pointer-trial   and   refs/tags/severe-conus-trial/gen/*
   It never deletes or moves a tag (the adapter refuses before issuing a command), cleanup is "keep", and retention
   is plan-only. Each command prints one JSON line and, with --expect, exits non-zero unless the outcome matches.

   node tools/severe/conus-pointer-trial.js <command> [options]
     refs-snapshot --out F            every ref on the remote (ls-remote), for H0/H10
     refs-compare --before F          exit 1 if any NON-trial ref differs from the snapshot
     publish --from-ref R             copy the feed at the tip of R (read-only allowlist: the preview branch),
             [--at-sha SHA]           use this commit of R (recorded in H0) instead of its tip
             [--revision N]           set index.revision (a new producer field; absent = 0)
             [--break contours]       make the display contours name another case (read-back failure, H5)
             [--foreign-before-push N]  before each of the first N CAS pushes, a SECOND clone pushes a dummy commit
                                        to the trial branch (H2: real CAS rejections)
             [--hold-pointer S]       wait S seconds between read-back and the pointer step (H4)
             [--fault tag-read-after-push]  the tag read after a successful pointer push fails (H9)
             [--recover]              documented recovery run (H6)
     corrupt-pointer                  commit an invalid latest-ref.json to the trial branch (H6 setup)
     audit                            current target has its tag (exit 1 if not)
     plan [--at ISO]                  retention plan for the trial namespace; prints only, never deletes (H8)
     view [--prev-out F] [--prev F]   the prototype viewer (pointer mode) against raw.githubusercontent.com, in Node
     freshness --expect-commit SHA [--timeout S]   poll the branch-raw pointer until it names SHA (H4/H7)
   Options for all: --work DIR (a clone whose origin is the hosted repo; default cwd), --expect VALUE. */
const fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto");
const {execFileSync} = require("child_process");
const W = require("./conus-pointer-publish.js");
const S = require("./conus-snapshot.js");
const TRIAL = W.TRIAL, SOURCES = ["claude/severe-conus-preview"];
const B = "assets/severe-conus/", D = "assets/severe-conus-display/";

function args(argv) {
  const o = {_: []};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) { const k = argv[i].slice(2); o[k] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true; }
    else o._.push(argv[i]);
  }
  return o;
}
function out(o, res) {
  const line = JSON.stringify(res);
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, "```json\n" + line + "\n```\n");
  if (o.expect !== undefined) {
    const got = res.decision || (res.ok ? "ok" : res.stage || "failed");
    if (String(o.expect) !== got) { console.error(`::error::expected ${o.expect}, got ${got}`); process.exit(1); }
  } else if (res.ok === false) process.exit(1);
}
const sha256 = b => crypto.createHash("sha256").update(b).digest("hex");

/* Feed files at the tip of a read-only source branch, optionally modified for a fixture. */
function sourceFeed(st, ref, o) {
  let tip = st.fetchSource(ref);
  if (o["at-sha"]) {   // pin every job of a run to the source commit recorded in H0 (must be the tip or an ancestor)
    const want = String(o["at-sha"]);
    if (!st.ensure(want)) throw new Error("source sha not readable: " + want);
    try { execFileSync("git", ["merge-base", "--is-ancestor", want, tip], {cwd: st.work}); } catch (e) { throw new Error(`${want} is not on ${ref}`); }
    tip = want;
  }
  const feed = {};
  for (const p of [...st.list(tip, B), ...st.list(tip, D)]) if (p !== W.POINTER) feed[p] = st.read(tip, p);
  const ix = JSON.parse(feed[W.INDEX].toString());
  if (o.revision !== undefined) ix.revision = Number(o.revision);
  if (o.break === "contours") {
    const cur = ix.cases.find(c => c.kind === "current");
    const f = D + cur.id + ".json", c = JSON.parse(feed[f].toString());
    c.case_sha256 = "d".repeat(64); feed[f] = Buffer.from(JSON.stringify(c));
  }
  feed[W.INDEX] = Buffer.from(JSON.stringify(ix, null, 1) + "\n");
  return {feed, source: tip};
}

async function main() {
  const o = args(process.argv.slice(2)), cmd = o._[0], work = path.resolve(o.work || process.cwd());
  const faults = {};
  if (o.fault === "tag-read-after-push") faults.tagReadFailAfterPush = 1;
  else if (o.fault) throw new Error("unknown fault " + o.fault);
  const st = W.hostedGitStore({work, target: TRIAL, readOnly: SOURCES, faults});
  const lsAll = () => execFileSync("git", ["ls-remote", "origin"], {cwd: work}).toString().trim().split("\n").filter(Boolean).sort();
  const isTrial = l => { const ref = l.split(/\s+/)[1]; return ref === "refs/heads/" + TRIAL.branch || ref.startsWith("refs/tags/" + TRIAL.ns); };

  if (cmd === "refs-snapshot") { const refs = lsAll(); fs.writeFileSync(o.out, refs.join("\n") + "\n");
    const src = refs.find(l => l.endsWith("\trefs/heads/" + SOURCES[0]) || l.endsWith(" refs/heads/" + SOURCES[0]));
    return out(o, {ok: true, refs: refs.length, source: src ? src.split(/\s+/)[0] : null}); }
  if (cmd === "refs-compare") {
    const before = fs.readFileSync(o.before, "utf8").trim().split("\n").filter(l => l && !isTrial(l));
    const after = lsAll().filter(l => !isTrial(l));
    const changed = [...before.filter(l => !after.includes(l)), ...after.filter(l => !before.includes(l))];
    return out(o, {ok: changed.length === 0, nonTrialRefs: after.length, changed, trialRefs: lsAll().filter(isTrial)});
  }
  if (cmd === "publish") {
    if (!o["from-ref"]) throw new Error("--from-ref required");
    const {feed, source} = sourceFeed(st, o["from-ref"], o);
    let foreign = Number(o["foreign-before-push"] || 0), second = null;
    if (foreign) {   // a second, independent clone of the same remote: its pushes are genuinely external
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trial-second-"));
      const url = execFileSync("git", ["remote", "get-url", "origin"], {cwd: work}).toString().trim();
      execFileSync("git", ["init", "-q", dir]); execFileSync("git", ["remote", "add", "origin", url], {cwd: dir});
      // Same credentials as the runner's checkout, if any (actions/checkout stores an extraheader locally).
      const hdr = (() => { try { return execFileSync("git", ["config", "--get-regexp", "^http\\..*\\.extraheader$"], {cwd: work}).toString().trim(); } catch (e) { return ""; } })();
      for (const l of hdr.split("\n").filter(Boolean)) { const [k, ...v] = l.split(" "); execFileSync("git", ["config", k, v.join(" ")], {cwd: dir}); }
      second = W.hostedGitStore({work: dir, target: TRIAL});
    }
    const hold = Number(o["hold-pointer"] || 0);
    const res = await W.publish(st, feed, {...TRIAL, cleanup: "keep", recover: !!o.recover,
      beforePointer: async i => { if (i === 0 && hold) await new Promise(r => setTimeout(r, hold * 1000)); },
      beforePush: async () => { if (foreign > 0) { foreign--; const h = second.head(TRIAL.branch);
        second.push(TRIAL.branch, h, second.commit(h, {"trial-foreign.txt": Buffer.from(new Date().toISOString())}, "trial: foreign push (H2)")); } }});
    return out(o, {...res, source, mutations: st.mutations(), denied: st.denied});
  }
  if (cmd === "corrupt-pointer") {
    const h = st.head(TRIAL.branch);
    const ok = st.push(TRIAL.branch, h, st.commit(h, {[W.POINTER]: Buffer.from("{not json")}, "trial: invalid pointer (H6 setup)"));
    return out(o, {ok, head: st.head(TRIAL.branch)});
  }
  if (cmd === "audit") return out(o, W.audit(st, TRIAL));
  if (cmd === "plan") {
    const now = o.at ? Date.parse(o.at) : Date.now();
    const p = W.retentionPlan(st, TRIAL, now);
    return out(o, {ok: true, deleted: 0, wouldDelete: p.delete.map(t => t.name), keep: p.keep.map(t => `${t.name} (${t.why})`)});
  }
  if (cmd === "view" || cmd === "freshness") {
    const [owner, repo] = (process.env.GITHUB_REPOSITORY || "WxMan33/forecast-ops").split("/");
    const cfg = {owner, repo, branch: TRIAL.branch, refSource: "pointer"};
    const env = {now: () => Date.now(), sha256: async b => sha256(Buffer.from(b)),
      get: async (url, headers) => { const r = await fetch(url, {headers, cache: "no-store"});
        return {status: r.status, bytes: new Uint8Array(await r.arrayBuffer()), headers: Object.fromEntries([...r.headers].map(([k, v]) => [k.toLowerCase(), v]))}; }};
    if (cmd === "view") {
      const prev = o.prev ? JSON.parse(fs.readFileSync(o.prev, "utf8")) : null;
      const r = await S.refresh(cfg, env, prev);
      if (o["prev-out"] && r.snapshot) fs.writeFileSync(o["prev-out"], JSON.stringify(r.snapshot));
      return out(o, {ok: r.outcome === "replaced" || r.outcome === "unchanged", decision: r.outcome, ref: r.snapshot && r.snapshot.ref,
                     requests: r.requests, reason: r.reason && r.reason.code});
    }
    const t0 = Date.now(), until = t0 + Number(o.timeout || 900) * 1000, samples = [];
    while (Date.now() < until) {
      const r = await env.get(S.urls(cfg).pointer, {}); let named = null;
      try { named = JSON.parse(Buffer.from(r.bytes).toString()).feed_commit; } catch (e) {}
      samples.push({t: Date.now() - t0, status: r.status, named, age: r.headers.age || null, cache: r.headers["x-cache"] || null});
      if (named === o["expect-commit"]) return out(o, {ok: true, seconds: (Date.now() - t0) / 1000, samples: samples.length, last: samples.slice(-3)});
      await new Promise(r => setTimeout(r, 15000));
    }
    return out(o, {ok: false, decision: "timeout", samples});
  }
  throw new Error("unknown command " + cmd);
}
main().catch(e => { console.error("::error::" + (e.message || e)); process.exit(2); });
