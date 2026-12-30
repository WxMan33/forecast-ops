/* tools/live-skip-streak.js: the scheduled live test fails once the same block has been skipped ("provider
   unavailable") on 3 scheduled runs in a row. Unit cases, a chain of synthetic scheduled runs through the real CLI
   (each run reading the previous run's summary, as the workflow does), and the workflow wiring. */
const fs = require("fs"), os = require("os"), path = require("path"), cp = require("child_process");
const { LIMIT, nextStreak, atLimit } = require("../tools/live-skip-streak.js");
let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log("FAIL " + m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);
const A = "Open-Meteo thunder at Denver, CO (high terrain): every request refused (network error or HTTP 429)", B = "NWS at Denver, CO (high terrain)";
ok(LIMIT === 3, "limit is 3 consecutive scheduled runs");
eq(nextStreak({ skipped: [A] }, null), { [A]: 1 }, "first skip, no previous run: 1");
eq(nextStreak({ skipped: [A] }, { skipStreak: { [A]: 2 } }), { [A]: 3 }, "counts on from the previous run");
eq(nextStreak({ skipped: [] }, { skipStreak: { [A]: 2 } }), {}, "a block that ran drops out (back to 0)");
eq(nextStreak({ skipped: [B] }, { skipStreak: { [A]: 2 } }), { [B]: 1 }, "blocks count separately: another block skipping doesn't carry A's count");
eq(nextStreak({ skipped: [A, A] }, { skipStreak: { [A]: 1 } }), { [A]: 2 }, "one block skipped twice in a run counts once");
eq(nextStreak({ status: "crashed" }, { skipStreak: { [A]: 2 } }), { [A]: 2 }, "a run with no skip list (crashed) keeps the previous counts, neither resets nor adds");
eq(nextStreak({ skipped: [A] }, { skipStreak: { [A]: -4 } }), { [A]: 1 }, "an invalid previous count starts over");
eq(nextStreak({ skipped: [A] }, { skipStreak: "junk" }), { [A]: 1 }, "an unreadable previous streak starts over");
eq(atLimit({ [A]: 3, [B]: 2 }).map(([k]) => k), [A], "at the limit: only blocks with 3 or more");
/* the CLI over a chain of scheduled runs */
const T = fs.mkdtempSync(path.join(os.tmpdir(), "skip-streak-")), tool = path.join(__dirname, "../tools/live-skip-streak.js");
const runChain = (skipsPerRun) => {
  let prev = null; const codes = [];
  skipsPerRun.forEach((sk, i) => {
    const cur = path.join(T, `run${i}.json`); fs.writeFileSync(cur, JSON.stringify({ at: `run ${i}`, status: "passed", skipped: sk }));
    const r = cp.spawnSync(process.execPath, [tool, cur, ...(prev ? [prev] : [path.join(T, "none.json")])], { encoding: "utf8" });
    codes.push(r.status); ok(i === 0 || JSON.parse(fs.readFileSync(cur, "utf8")).skipStreakFrom === `run ${i - 1}`, `run ${i} records which run it counted on`);
    if (r.status && !/::error::Skipped on \d+ consecutive scheduled runs \(limit 3\)/.test(r.stdout)) ok(false, `run ${i}: the failure names the block and the limit (${r.stdout.trim()})`);
    prev = cur;
  });
  return codes;
};
eq(runChain([[A], [A], [A], [A], [], [A]]), [0, 0, 1, 1, 0, 0], "A skipped 3 runs in a row fails the 3rd (and 4th); a normal run resets it");
eq(runChain([[A], [B], [A], [B], [A]]), [0, 0, 0, 0, 0], "different blocks alternating never reach the limit");
eq(runChain([[A], [A, B], [B], [B]]), [0, 0, 0, 1], "B fails on its own 3rd consecutive skip");
const r0 = cp.spawnSync(process.execPath, [tool, path.join(T, "missing.json")], { encoding: "utf8" });
ok(r0.status === 1 && /live summary missing/.test(r0.stdout), "a missing summary fails, never passes silently");
fs.rmSync(T, { recursive: true, force: true });
/* wiring */
const WF = fs.readFileSync(path.join(__dirname, "../.github/workflows/tests.yml"), "utf8");
const live = WF.slice(WF.indexOf("\n  live:\n"), WF.indexOf("\n  upp:\n"));
ok(/\n    permissions:\n      contents: read\n      actions: read /.test(live), "the live job (only) may read Actions artifacts");
ok(/^permissions:\n  contents: read\n/m.test(WF) && !/^permissions:[\s\S]{0,40}actions: read/m.test(WF.slice(0, WF.indexOf("\njobs:"))), "the workflow-wide token stays contents: read");
ok(!/secrets\./.test(live) && /GH_TOKEN: \$\{\{ github\.token \}\}/.test(live), "uses this run's own token, no secret");
const iPrev = live.indexOf("- name: Previous scheduled run's live summary"), iGuard = live.indexOf("- name: Fail after 3 consecutive scheduled skips of the same block"), iUp = live.indexOf("actions/upload-artifact");
ok(iPrev > live.indexOf("node tests/live.test.js") && iPrev < iGuard && iGuard < iUp, "order: live test, previous summary, guard, then upload (so the stored summary carries the count)");
ok((live.match(/if: always\(\) && github\.event_name == 'schedule'/g) || []).length === 2, "both streak steps run on scheduled runs only, and even when the live test failed");
ok(/run: node tools\/live-skip-streak\.js tests\/out\/live-summary\.json tests\/out\/prev\/live-summary\.json/.test(live), "the guard reads this run's and the previous run's summary");
ok(/runs\?event=schedule&branch=main/.test(live) && /select\(\.id != \$GITHUB_RUN_ID\)/.test(live) && /\.name == "live-summary"/.test(live) && /name: live-summary\n\s+path: tests\/out\/live-summary\.json/.test(live), "the previous run is the last other scheduled run on main, and its artifact is the one this job uploads");
/* the previous-summary step itself, run as the workflow runs it, with a stub gh: a run that is found but whose summary can't
   be read warns (the count would otherwise start over silently, ws3's note); no previous run says so without a warning;
   a readable summary is unpacked */
{
  const m = /- name: Previous scheduled run's live summary\n[\s\S]*?\n        run: \|\n([\s\S]*?)\n      - name: /.exec(live);
  ok(!!m, "the previous-summary step's script is found");
  const script = m ? m[1].replace(/^ {10}/gm, "") : "exit 9";
  const D = fs.mkdtempSync(path.join(os.tmpdir(), "skip-prev-")), bin = path.join(D, "bin"); fs.mkdirSync(bin);
  /* stub gh: GH_RUNS answers the runs lookup, GH_ART the artifacts lookup, GH_ZIP=1 serves a zip holding a summary */
  fs.writeFileSync(path.join(bin, "gh"), `#!/bin/bash
case "$*" in
  *"/runs?"*) [ -n "$GH_RUNS" ] && echo "$GH_RUNS"; exit 0 ;;
  *"/artifacts --jq"*|*"/artifacts "*) [ "$GH_ART" = fail ] && exit 1; [ -n "$GH_ART" ] && echo "$GH_ART"; exit 0 ;;
  *"/zip"*) [ "$GH_ZIP" = 1 ] || exit 1; cat "$ZIPFILE"; exit 0 ;;
esac
exit 1
`, { mode: 0o755 });
  const zdir = path.join(D, "z"); fs.mkdirSync(zdir); fs.writeFileSync(path.join(zdir, "live-summary.json"), JSON.stringify({ at: "prev", skipped: [] }));
  const zip = path.join(D, "s.zip"); const hasZip = cp.spawnSync("zip", ["-q", "-j", zip, path.join(zdir, "live-summary.json")]).status === 0;
  const step = (env) => { const w = fs.mkdtempSync(path.join(D, "w-")); const r = cp.spawnSync("bash", ["-e", "-c", script], { cwd: w, encoding: "utf8",
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r", GITHUB_RUN_ID: "1", RUNNER_TEMP: w, ZIPFILE: zip, GH_RUNS: "", GH_ART: "", GH_ZIP: "", ...env } });
    return { ...r, have: fs.existsSync(path.join(w, "tests/out/prev/live-summary.json")) }; };
  const warn = /::warning::Previous scheduled run 42 was found but its live-summary could not be read/;
  let r = step({});
  ok(r.status === 0 && !/::warning::/.test(r.stdout) && /no previous scheduled run/.test(r.stdout), `no previous run: no warning, says counts start (${r.stdout.trim()})`);
  r = step({ GH_RUNS: "42" });
  ok(r.status === 0 && warn.test(r.stdout), `run found, no live-summary artifact (expired or missing): warns (${r.stdout.trim()})`);
  r = step({ GH_RUNS: "42", GH_ART: "fail" });
  ok(r.status === 0 && warn.test(r.stdout), `run found, artifact lookup fails: warns, and the step itself still passes (${r.stdout.trim()})`);
  r = step({ GH_RUNS: "42", GH_ART: "7" });
  ok(r.status === 0 && warn.test(r.stdout), `run found, artifact download fails: warns (${r.stdout.trim()})`);
  if (hasZip) { r = step({ GH_RUNS: "42", GH_ART: "7", GH_ZIP: "1" });
    ok(r.status === 0 && r.have && !/::warning::/.test(r.stdout), `run found and its summary unpacked: no warning (${r.stdout.trim()} ${r.stderr.trim()})`); }
  else ok(false, "zip is available to build the test artifact");
  fs.rmSync(D, { recursive: true, force: true });
}
const LT = fs.readFileSync(path.join(__dirname, "live.test.js"), "utf8");
ok(/skipped\.push\(what\)/.test(LT) && /skips, skipped,/.test(LT), "live.test.js records every skipped block in its summary");
console.log(fails ? `${fails}/${checks} skip-streak checks failed` : `ok - ${checks} skip-streak checks passed`);
process.exit(fails ? 1 : 0);
