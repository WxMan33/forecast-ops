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
     view [--prev-out F] [--prev F]   one refresh of the prototype viewer (pointer mode) against raw.githubusercontent.com
     watch --duration S [--interval S] --out F
                                      ONE viewer controller instance (S.controller, pointer mode) for S seconds; every
                                      paint is a JSON line {t, ref, outcome, state, notices}; poll interval and backoff
                                      both S (default 60) so the hosted timing is predictable
     evaluate h4 --samples F --from SHA --to SHA --push-start MS --pushed-at MS [--max-install S]
     evaluate h6 --samples F --good SHA --corrupt-at MS --recovered SHA --recover-start MS --recovered-at MS [--max-install S]
                                      pass/fail of a recorded watch (pure functions, negative-tested offline)
     freshness --expect-commit SHA [--timeout S]   poll the branch-raw pointer until it names SHA (H7)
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
    let pushStart = null, pushedAt = null;
    const res = await W.publish(st, feed, {...TRIAL, cleanup: "keep", recover: !!o.recover,
      beforePointer: async i => { if (i === 0 && hold) await new Promise(r => setTimeout(r, hold * 1000)); },
      beforePush: async () => { if (foreign > 0) { foreign--; const h = second.head(TRIAL.branch);
        second.push(TRIAL.branch, h, second.commit(h, {"trial-foreign.txt": Buffer.from(new Date().toISOString())}, "trial: foreign push (H2)")); }
        pushStart = Date.now(); },
      afterPush: async () => { pushedAt = Date.now(); }});
    return out(o, {...res, source, pushStart, pushedAt, mutations: st.mutations(), denied: st.denied});
  }
  if (cmd === "corrupt-pointer") {
    const h = st.head(TRIAL.branch);
    const c = st.commit(h, {[W.POINTER]: Buffer.from("{not json")}, "trial: invalid pointer (H6 setup)"), at = Date.now();
    const ok = st.push(TRIAL.branch, h, c);
    return out(o, {ok, head: st.head(TRIAL.branch), at});
  }
  if (cmd === "audit") return out(o, W.audit(st, TRIAL));
  if (cmd === "plan") {
    const now = o.at ? Date.parse(o.at) : Date.now();
    const p = W.retentionPlan(st, TRIAL, now);
    return out(o, {ok: true, deleted: 0, wouldDelete: p.delete.map(t => t.name), keep: p.keep.map(t => `${t.name} (${t.why})`)});
  }
  if (cmd === "evaluate") {
    const samples = fs.readFileSync(o.samples, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)).filter(x => x.t !== undefined);
    const maxInstallMs = Number(o["max-install"] || 900) * 1000;
    const r = o._[1] === "h4" ? evaluateH4(samples, {from: o.from, to: o.to, pushStart: Number(o["push-start"]), pushedAt: Number(o["pushed-at"]), maxInstallMs})
      : o._[1] === "h6" ? evaluateH6(samples, {good: o.good, corruptAt: Number(o["corrupt-at"]), recovered: o.recovered,
                                               recoverStart: Number(o["recover-start"]), recoveredAt: Number(o["recovered-at"]), maxInstallMs})
      : (() => { throw new Error("evaluate h4|h6"); })();
    return out(o, {ok: r.pass, ...r});
  }
  if (cmd === "view" || cmd === "freshness" || cmd === "watch") {
    const [owner, repo] = (process.env.GITHUB_REPOSITORY || "WxMan33/forecast-ops").split("/");
    const cfg = {owner, repo, branch: TRIAL.branch, refSource: "pointer"};
    const env = rawEnv();
    if (cmd === "watch") {
      const sec = Number(o.interval || 60) * 1000, stream = fs.createWriteStream(o.out);
      const r = await watch(cfg, env, {intervalMs: sec, backoffMs: [sec], durationMs: Number(o.duration) * 1000,
                                       onSample: x => stream.write(JSON.stringify(x) + "\n")});
      await new Promise(res => stream.end(JSON.stringify({log: r.log}) + "\n", res));
      return out(o, {ok: true, samples: r.samples.length, polls: r.log.length, last: r.samples[r.samples.length - 1]});
    }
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
/* Node env for the prototype viewer: real fetch, no caching on our side. */
function rawEnv() {
  return {now: () => Date.now(), sha256: async b => sha256(Buffer.from(b)),
    get: async (url, headers) => { const r = await fetch(url, {headers, cache: "no-store"});
      return {status: r.status, bytes: new Uint8Array(await r.arrayBuffer()), headers: Object.fromEntries([...r.headers].map(([k, v]) => [k.toLowerCase(), v]))}; }};
}

/* ONE controller instance for the whole observation window. Every paint becomes a sample. Timers are unref'd so the
   process ends when the window closes (the controller has no stop(); hiding it clears its poll timer). */
async function watch(cfg, env, {intervalMs = 60e3, backoffMs = [60e3], durationMs, onSample = () => {}}) {
  const samples = [];
  const timers = {set: (f, ms) => { const t = setTimeout(f, ms); if (t.unref) t.unref(); return t; }, clear: t => clearTimeout(t)};
  const ctl = S.controller(cfg, env, {intervalMs, backoffMs, timers,
    render: (p, shown, notices) => { const x = {t: env.now(), ref: shown.snapshot ? shown.snapshot.ref : null, outcome: shown.outcome,
      state: p.state, notices: notices.map(n => n.kind === "feed_invalid" ? {kind: n.kind, attempts: n.attempts, since: n.since} : {kind: n.kind})};
      samples.push(x); onSample(x); }});
  ctl.start();
  await new Promise(r => setTimeout(r, durationMs));
  ctl.visibility(true);
  return {samples, log: ctl.state().log};
}

/* H4 pass: samples with no target are allowed only while the viewer is first loading (before it shows anything).
   From the first shown sample on, EVERY sample must show `from` or `to` in state `current` (an empty, unavailable,
   stale, expired or retained sample fails); the first shown target is `from`; `to` is installed no earlier than the
   pointer push started and at most maxInstallMs after the push; after that every sample stays on `to`, with at least
   minAfter samples observed. An r4 that is never installed FAILS. */
function evaluateH4(samples, {from, to, pushStart, pushedAt, maxInstallMs = 900e3, minAfter = 3}) {
  const fails = [];
  if (!samples.length) return {pass: false, fails: ["no samples"]};
  const k = samples.findIndex(s => s.ref !== null);
  if (k < 0) return {pass: false, fails: ["viewer never showed a target"]};
  const loading = samples.slice(0, k), shown = samples.slice(k);
  if (loading.some(s => s.state === "current" || s.state === "stale" || s.state === "expired")) fails.push("viewer reported a forecast state with no target while loading");
  if (shown[0].ref !== from) fails.push("viewer did not start on the r3 target");
  const bad = shown.find(s => s.ref !== null && s.ref !== from && s.ref !== to);
  if (bad) fails.push(`viewer showed an unexpected target ${bad.ref}`);
  const gone = shown.find(s => s.ref === null);
  if (gone) fails.push(`viewer showed no target at t=${gone.t} after the r3 target was visible (state ${gone.state})`);
  const notCurrent = shown.find(s => s.ref !== null && s.state !== "current");
  if (notCurrent) fails.push(`viewer was not current at t=${notCurrent.t} (state ${notCurrent.state})`);
  const i = shown.findIndex(s => s.ref === to);
  let installedAfterMs = null;
  if (i < 0) fails.push("viewer never installed the r4 target");
  else {
    const t = shown[i].t; installedAfterMs = t - pushedAt;
    if (t < pushStart) fails.push("viewer installed r4 before its pointer push started");
    if (t - pushedAt > maxInstallMs) fails.push(`viewer installed r4 ${Math.round((t - pushedAt) / 1000)} s after the push (bound ${maxInstallMs / 1000} s)`);
    const after = shown.slice(i);
    if (after.some(s => s.ref !== to)) fails.push("viewer left r4 after installing it");
    if (after.length - 1 < minAfter) fails.push(`only ${after.length - 1} samples after the r4 install (need ${minAfter})`);
  }
  return {pass: fails.length === 0, fails, installedAfterMs};
}
/* H6 pass (one controller across the sequence): the last good target stays on screen through the invalid period
   (never unavailable); the feed_invalid notice appears during it, only once at least invalidAfter consecutive invalid
   polls have happened; after recovery the recovered target is installed within maxInstallMs, stays, and the notice is
   gone. Expiry of the last good forecast is NOT evaluated here (offline evidence only). */
function evaluateH6(samples, {good, corruptAt, recovered, recoverStart, recoveredAt, maxInstallMs = 900e3, invalidAfter = 3}) {
  const fails = [], during = samples.filter(s => s.t >= corruptAt && s.t < recoverStart), after = samples.filter(s => s.t >= recoverStart);
  if (!samples.some(s => s.t < corruptAt && s.ref === good)) fails.push("viewer was not showing the last good target before the corruption");
  if (during.some(s => s.ref !== good)) fails.push("last good target not kept on screen through the invalid period");
  if (during.some(s => s.state === "unavailable")) fails.push("viewer showed unavailable during the invalid period");
  const fi = during.filter(s => s.notices.some(n => n.kind === "feed_invalid"));
  if (!fi.length) fails.push("feed_invalid notice never shown during the invalid period");
  if (samples.some(s => s.notices.some(n => n.kind === "feed_invalid" && n.attempts < invalidAfter))) fails.push(`feed_invalid shown before ${invalidAfter} invalid polls`);
  if (samples.some(s => s.t < corruptAt && s.notices.some(n => n.kind === "feed_invalid"))) fails.push("feed_invalid shown before the corruption");
  const j = after.findIndex(s => s.ref === recovered);
  let installedAfterMs = null;
  if (j < 0) fails.push("viewer never installed the recovered target");
  else {
    installedAfterMs = after[j].t - recoveredAt;
    if (after[j].t - recoveredAt > maxInstallMs) fails.push("recovered target installed too late");
    if (after.slice(j).some(s => s.ref !== recovered)) fails.push("viewer left the recovered target");
    if (after.slice(j).some(s => s.notices.some(n => n.kind === "feed_invalid"))) fails.push("feed_invalid notice still shown after recovery");
  }
  return {pass: fails.length === 0, fails, installedAfterMs, invalidNoticeAttempts: fi.length ? fi[0].notices.find(n => n.kind === "feed_invalid").attempts : null,
          expiry: "not evaluated hosted; offline evidence only (Chromium fake-clock test)"};
}

module.exports = {watch, evaluateH4, evaluateH6, rawEnv};
if (require.main === module) main().catch(e => { console.error("::error::" + (e.message || e)); process.exit(2); });
