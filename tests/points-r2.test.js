/* assets/points-r2.js against an emulated R2: a local HTTP server over a folder that tools/points-r2-plan.py --apply
   built from the real feeds/points, plus a second server standing in for the GitHub copies. Cases: fresh, missing
   object, damaged object, stale pointer, R2 down or hanging, hostile pointer, second fallback, every source failing. */
"use strict";
const assert = require("assert"), fs = require("fs"), http = require("http"), os = require("os"), path = require("path");
const { execFileSync } = require("child_process");
const P = require("../assets/points-r2.js");

const ROOT = path.join(__dirname, ".."), FEEDS = path.join(ROOT, "feeds/points");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "points-r2-"));
const bucket = path.join(tmp, "bucket"), gh = path.join(tmp, "gh");
const NOW = "2026-12-29T02:00:00Z";
const plan = (feeds, now) => execFileSync("python3", [path.join(ROOT, "tools/points-r2-plan.py"), "--feeds", feeds, "--remote", bucket, "--now", now, "--apply"], { encoding: "utf8" });
plan(FEEDS, NOW);
fs.mkdirSync(path.join(gh, "feeds/points"), { recursive: true });
for (const f of fs.readdirSync(FEEDS)) fs.copyFileSync(path.join(FEEDS, f), path.join(gh, "feeds/points", f));

/* a static server over a folder; `faults` maps a path to "hang" or a status code */
function serve(dir, faults = {}) {
  const s = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    s.log.push(p);
    if (faults[p] === "hang") return;   // never answers
    if (typeof faults[p] === "number") { res.writeHead(faults[p]); return res.end(); }
    const f = path.join(dir, p);
    if (!f.startsWith(dir + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": "application/json" }); fs.createReadStream(f).pipe(res);
  });
  s.log = [];
  return new Promise((ok) => s.listen(0, "127.0.0.1", () => ok(s)));
}
const url = (s) => `http://127.0.0.1:${s.address().port}/`;
const nowMs = (iso) => Date.parse(iso);
const real = (file) => JSON.parse(fs.readFileSync(path.join(FEEDS, `${file}.json`), "utf8"));
const ptrPath = (file) => path.join(bucket, `data/keep/points/${file}/latest.json`);

(async () => {
  const files = fs.readdirSync(FEEDS).map((f) => f.replace(/\.json$/, ""));
  assert.ok(files.length >= 8, files);
  const r2 = await serve(bucket), ghs = await serve(gh);
  const FB = (file) => [`${url(ghs)}feeds/points/${file}.json`, `${url(ghs)}raw/${file}.json`];
  const opts = (file, extra = {}) => ({ base: url(r2), fallbacks: FB(file), now: nowMs("2026-12-29T03:00:00Z"), timeoutMs: 1500, ...extra });
  let checks = 0;
  const ok = (c, m) => { assert.ok(c, m); checks++; };

  // 1. fresh: every real file comes from R2, byte-identical in content, with the pointer's cycle
  for (const f of files) {
    const r = await P.load(f, opts(f));
    ok(r.source === "r2" && r.cycle === real(f).cycle, `${f}: ${r.source} ${r.notes}`);
    assert.deepStrictEqual(r.doc, real(f)); checks++;
  }
  ok(!ghs.log.length, "fresh R2 never touches the fallback");

  // 2. runs/ object missing -> last-good copy (still R2)
  const f = "hrrr-sites", ptr = JSON.parse(fs.readFileSync(ptrPath(f), "utf8"));
  const runFile = path.join(bucket, ptr.key), runBytes = fs.readFileSync(runFile);
  fs.unlinkSync(runFile);
  let r = await P.load(f, opts(f));
  ok(r.source === "r2-last-good" && /HTTP 404/.test(r.notes.join()), `${r.source} ${r.notes}`);
  assert.deepStrictEqual(r.doc, real(f)); checks++;

  // 3. damaged object (same size, one byte changed) -> SHA mismatch -> last-good
  const bad = Buffer.from(runBytes); bad[bad.length - 3] = bad[bad.length - 3] === 0x31 ? 0x32 : 0x31;
  fs.writeFileSync(runFile, bad);
  r = await P.load(f, opts(f));
  ok(r.source === "r2-last-good" && /SHA-256/.test(r.notes.join()), `${r.source} ${r.notes}`);
  fs.writeFileSync(runFile, runBytes);

  // 4. runs/ and last-good both missing -> GitHub copy
  const lg = path.join(bucket, ptr.lastGood.key), lgBytes = fs.readFileSync(lg);
  fs.unlinkSync(runFile); fs.unlinkSync(lg);
  r = await P.load(f, opts(f));
  ok(r.source === "fallback" && r.url === FB(f)[0] && r.notes.length === 2, `${r.source} ${r.notes}`);
  fs.writeFileSync(runFile, runBytes); fs.writeFileSync(lg, lgBytes);

  // 5. pointer missing (404) -> GitHub copy
  const ptrBytes = fs.readFileSync(ptrPath(f)); fs.unlinkSync(ptrPath(f));
  r = await P.load(f, opts(f));
  ok(r.source === "fallback" && /R2 pointer: HTTP 404/.test(r.notes[0]), `${r.notes}`);
  fs.writeFileSync(ptrPath(f), ptrBytes);

  // 6. stale pointer (sync stopped 10 h ago) -> GitHub first; R2 only if GitHub fails too, labelled stale
  r = await P.load(f, opts(f, { now: nowMs("2026-12-29T12:00:00Z") }));
  ok(r.source === "fallback" && /stale/.test(r.notes[0]), `${r.source} ${r.notes}`);
  r = await P.load(f, opts(f, { now: nowMs("2026-12-29T12:00:00Z"), fallbacks: [`${url(ghs)}nope/${f}.json`] }));
  ok(r.source === "r2-stale" && r.cycle === real(f).cycle, `${r.source} ${r.notes}`);
  r = await P.load(f, opts(f, { now: nowMs("2026-12-29T10:30:00Z") }));
  ok(r.source === "r2", "8.5 h is inside the 9 h default");

  // 7. a new cycle synced: the pointer moves and the loader follows it; the old run file is still there (retention)
  const newer = path.join(tmp, "feeds2"); fs.mkdirSync(newer);
  // the "new" cycle is 6 h after whatever the live file holds, so this never collides with a real later cycle
  const iso = (ms) => new Date(ms).toISOString().replace(/\.000Z$/, "Z"), c2 = Date.parse(real(f).cycle) + 6 * 36e5;
  const d2 = { ...real(f), cycle: iso(c2) };
  fs.writeFileSync(path.join(newer, `${f}.json`), JSON.stringify(d2));
  plan(newer, iso(c2 + 4 * 36e5));
  r = await P.load(f, opts(f, { now: c2 + 4.5 * 36e5 }));
  ok(r.source === "r2" && r.cycle === d2.cycle && fs.existsSync(runFile), `${r.source} ${r.cycle}`);
  ok(r.ageH === 4.5, `age ${r.ageH}`);

  // 8. hostile or broken pointers are refused, never followed
  for (const key of ["../../etc/passwd", "data/runs/points/ens-sites/20261228T1200Z.json", "https://evil.example/x.json", "data/keep/points/hrrr-sites/latest.json"]) {
    const p2 = { ...JSON.parse(fs.readFileSync(ptrPath(f), "utf8")), key };
    fs.writeFileSync(ptrPath(f), JSON.stringify(p2));
    const before = r2.log.length;
    r = await P.load(f, opts(f, { now: c2 + 4.5 * 36e5 }));
    ok(r.source === "fallback" && /outside/.test(r.notes[0]) && r2.log.length === before + 1, `${key}: ${r.source} ${r.notes}`);
  }
  fs.writeFileSync(ptrPath(f), "{not json");
  r = await P.load(f, opts(f)); ok(r.source === "fallback", "an unreadable pointer falls back");
  plan(newer, iso(c2 + 4 * 36e5));   // repair

  // 9. R2 down (nothing listening) and R2 hanging -> GitHub copy, within the timeout
  const dead = await serve(bucket); const deadUrl = url(dead); await new Promise((k) => dead.close(k));
  r = await P.load(f, opts(f, { base: deadUrl })); ok(r.source === "fallback", `down: ${r.notes}`);
  const hang = await serve(bucket, { [`/data/keep/points/${f}/latest.json`]: "hang" });
  let t = Date.now(); r = await P.load(f, opts(f, { base: url(hang), timeoutMs: 400 }));
  ok(r.source === "fallback" && /timed out/.test(r.notes[0]) && Date.now() - t < 3000, `hang: ${r.notes} ${Date.now() - t} ms`);
  hang.closeAllConnections(); hang.close();

  // 10. first fallback fails -> second (raw); every source failing -> one clear error naming each reason
  fs.mkdirSync(path.join(gh, "raw")); fs.copyFileSync(path.join(FEEDS, `${f}.json`), path.join(gh, "raw", `${f}.json`));
  r = await P.load(f, opts(f, { base: "", fallbacks: [`${url(ghs)}gone/${f}.json`, FB(f)[1]] }));
  ok(r.source === "fallback" && r.url === FB(f)[1] && /HTTP 404/.test(r.notes[0]), `${r.url}`);
  await assert.rejects(P.load(f, opts(f, { base: deadUrl, fallbacks: [`${url(ghs)}gone/${f}.json`] })), (e) => /No source for hrrr-sites: R2 pointer: .*gone.*HTTP 404/.test(e.message)); checks++;
  await assert.rejects(P.load("../x", opts("x")), /not a point file id/); checks++;

  // 11. defaults: the GitHub copies, github.io first
  assert.deepStrictEqual(P.fallbacks("nbm-sites"), ["https://wxman33.github.io/forecast-ops/feeds/points/nbm-sites.json",
    "https://raw.githubusercontent.com/WxMan33/forecast-ops/main/feeds/points/nbm-sites.json"]); checks++;
  ok(P.safeKey("data/runs/points/nbm-sites/20261228T1800Z.json", "nbm-sites", "run") && !P.safeKey("data/runs/points/nbm-sites/../x.json", "nbm-sites", "run"), "safeKey");

  r2.close(); ghs.close(); fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`ok - ${checks} points-r2 checks`);
})().catch((e) => { console.error(e); process.exit(1); });
