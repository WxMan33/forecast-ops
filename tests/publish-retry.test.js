// Every scheduled workflow that publishes with `git push` retries the push: a bounded loop that rebases on the latest
// branch, pushes, and sleeps before the next try. Without it, one push race ("cannot lock ref", another job pushed
// between the pull and the push) drops a whole refresh: rrfs-point.yml's 22:28Z Dec 31 run left feeds/rrfs-cvg.json
// 8.3 h old and failed the live job's 8 h freshness check (heads-up #84, I-20).
// Run with: node tests/publish-retry.test.js
const A = require("node:assert/strict"), fs = require("fs"), path = require("path");
const uncomment = (text) => text.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
/* the shell lines of the workflow that push, each with the loop (if any) around it */
function pushOk(text) {
  const t = uncomment(text), lines = t.split("\n"), bad = [];
  lines.forEach((l, i) => {
    if (!/\bgit push\b/.test(l)) return;
    /* the loop: a `for x in 1 2 3` (or `seq`) line at most 4 lines above, or on the same line, through `done` */
    let s = -1;
    for (let k = i; k >= Math.max(0, i - 4); k--) if (/\bfor \w+ in (\d+ ){2,}\d+|\bfor \w+ in \$\(seq /.test(lines[k])) { s = k; break; }
    if (s < 0) { bad.push(`line ${i + 1}: push outside a retry loop`); return; }
    let e = s; while (e < lines.length && !/\bdone\b/.test(lines[e])) e++;
    const body = lines.slice(s, e + 1).join("\n");
    if (!/git (pull --rebase|rebase)/.test(body)) bad.push(`line ${i + 1}: the retry loop does not rebase before pushing`);
    if (!/\bsleep\b/.test(body)) bad.push(`line ${i + 1}: the retry loop has no backoff`);
    /* a failed `pull --rebase` can leave a rebase in progress; every later pull then fails at once and the tree keeps
       conflict markers (ws6's three-clone simulation, I-20 review), so the loop must abort it before retrying */
    if (/git pull --rebase|git rebase /.test(body) && !/git rebase --abort/.test(body)) bad.push(`line ${i + 1}: the retry loop does not abort a failed rebase`);
  });
  return bad;
}
// the rule itself
A.deepEqual(pushOk("        run: |\n          git pull --rebase\n          git push\n"), ["line 3: push outside a retry loop"], "a bare pull and push fails");
A.deepEqual(pushOk("          for try in 1 2 3; do\n            if git pull --rebase && git push; then exit 0; fi\n            git rebase --abort 2>/dev/null || true\n            sleep $((try * 15))\n          done\n"), [], "a loop that rebases, aborts a failed rebase and backs off passes");
A.deepEqual(pushOk("          for try in 1 2 3; do\n            if git pull --rebase && git push; then exit 0; fi\n            sleep $((try * 15))\n          done\n"), ["line 2: the retry loop does not abort a failed rebase"], "a loop without rebase --abort fails");
A.deepEqual(pushOk("          for i in 1 2 3; do git pull --rebase -q && git push && exit 0; git rebase --abort || true; sleep 5; done; exit 1\n"), [], "a one-line loop passes");
A.deepEqual(pushOk("          for i in 1 2 3; do git push && exit 0; sleep 5; done\n"), ["line 1: the retry loop does not rebase before pushing"], "a loop must rebase");
A.deepEqual(pushOk("          for i in 1 2 3; do git pull --rebase && git push && exit 0; git rebase --abort || true; done\n"), ["line 1: the retry loop has no backoff"], "and back off");
A.deepEqual(pushOk("        # git push\n"), [], "a commented-out push is not a push");
// this repository: every workflow with a schedule
const wf = path.resolve(__dirname, "../.github/workflows");
const sched = fs.readdirSync(wf).filter((f) => /\.ya?ml$/.test(f)).map((f) => [f, fs.readFileSync(path.join(wf, f), "utf8")]).filter(([, t]) => /^\s+- cron:/m.test(uncomment(t)));
const pushing = sched.filter(([, t]) => /\bgit push\b/.test(uncomment(t)));
A.ok(pushing.some(([f]) => f === "rrfs-point.yml") && pushing.some(([f]) => f === "astronomy.yml"), `scheduled publishers found: ${pushing.map(([f]) => f).join(", ")}`);
const bad = pushing.flatMap(([f, t]) => pushOk(t).map((m) => `${f} ${m}`));
A.deepEqual(bad, [], bad.join("; "));
console.log(`ok - ${pushing.length} scheduled publishing workflows retry their push (${pushing.map(([f]) => f).join(", ")})`);
