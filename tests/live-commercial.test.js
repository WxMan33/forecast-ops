// The daily live check asks Open-Meteo nothing (I-5; ws0's decision on heads-up#84, ws11's ruling: no Open-Meteo
// request from our CI). Offline: tests/live.test.js is run with the network refused (every request fails at once and
// its address is logged), as on a day NWS is down, on a clock pinned to the checked-out files (LIVE_NOW). Then:
//   - no request to Open-Meteo was even attempted (the old live check asked it for every block);
//   - the commercial blocks still ran on our own point files from this checkout (blend, ensembles, thunder, winter),
//     with only the NWS blocks skipped as "provider unavailable";
//   - everything the commercial data can't check yet is listed as port pending, by name, in the summary.
// The run is pinned (LIVE_PINNED=1): a stale feed in this checkout is named, never a core-CI failure; the same files on the
// daily clock (no LIVE_PINNED) fail. And an ensemble chance left blank everywhere (ensChance always "open") fails.
// Run: node tests/live-commercial.test.js
const A = require("node:assert/strict"), fs = require("fs"), os = require("os"), path = require("path"), { spawnSync } = require("child_process");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "live-commercial-")), log = path.join(dir, "asked.txt"), pre = path.join(dir, "no-network.js");
/* every request refused at once, as a network outage; each address written down */
fs.writeFileSync(pre, `const fs = require("fs");
globalThis.fetch = async (url) => { fs.appendFileSync(${JSON.stringify(log)}, String(url && url.url || url) + "\\n"); throw new TypeError("fetch failed (no network in this test)"); };\n`);
const summary = path.join(__dirname, "out", "live-summary.json");
try { fs.rmSync(summary); } catch (e) { /* none yet */ }
const live = process.env.LIVE_TEST || path.join(__dirname, "live.test.js");
/* the clock: 10 minutes after the newest of the checked-out point files was written, so the result depends on the commit,
   never on the day this runs (a file stale against the others in the same commit still fails, as it should) */
const gen = fs.readdirSync(path.join(__dirname, "..", "feeds", "points")).filter((f) => /-sites\.json$/.test(f)).concat(["../rrfs-cvg.json"])
  .map((f) => { try { return Date.parse(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "feeds", "points", f), "utf8")).generatedAt); } catch (e) { return NaN; } }).filter(Number.isFinite);
const LIVE_NOW = new Date(Math.max(...gen) + 10 * 60e3).toISOString();
const run = (env, extra) => { try { fs.rmSync(summary); } catch (e) { /* none */ }
  const r = spawnSync(process.execPath, ["--require", pre, ...(extra ? ["--require", extra] : []), live], { encoding: "utf8", timeout: 240e3, cwd: path.join(__dirname, ".."), env: { ...process.env, LIVE_PINNED: "", ...env } });
  return { r, S: fs.existsSync(summary) ? JSON.parse(fs.readFileSync(summary, "utf8")) : null, fails: String(r.stdout).split("\n").filter((l) => /^\s*FAIL /.test(l)) }; };
const { r, S } = run({ LIVE_NOW, LIVE_PINNED: "1" });
const asked = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
const om = asked.filter((u) => { try { return /(^|\.)open-meteo\.com\.?$/i.test(new URL(u).hostname); } catch (e) { return false; } });
let n = 0; const t = (name, f) => { f(); n++; console.log(`ok - ${name}`); };
try {
  t("no Open-Meteo request is attempted by the live check", () => {
    A.deepEqual(om.slice(0, 3), [], `${om.length} Open-Meteo request(s) attempted, e.g. ${om[0]}`);
    A.ok(S && S.openMeteoRequests === 0, "the summary records zero Open-Meteo requests");
  });
  t("the only hosts asked are NWS (everything else comes from this checkout's point files)", () => {
    const hosts = [...new Set(asked.map((u) => { try { return new URL(u).hostname; } catch (e) { return u; } }))];
    A.deepEqual(hosts.filter((h) => h !== "api.weather.gov"), [], `other hosts: ${hosts.join(", ")}`);
  });
  t("with NWS down, only the NWS blocks are skipped; the commercial blocks run on our files and pass", () => {
    A.ok(S, `a summary was written (exit ${r.status}; ${String(r.stderr).slice(0, 300)})`);
    A.equal(S.profile, "commercial");
    A.equal(S.clock, LIVE_NOW, "the live check used the pinned clock");
    A.equal(S.pinned, true, "a pinned run");
    if (S.stale.length) console.log(`  (this checkout has stale feeds, reported: ${S.stale.map((x) => `${x.feed}: ${x.why}`).join(" | ")})`);
    A.ok(S.skipped.length === 2 && S.skipped.every((s) => /^NWS at /.test(s)), `skipped: ${S.skipped.join(" | ")}`);
    A.equal(S.places.length, 2);
    S.places.forEach((p) => {
      A.ok(p.blend && p.blend.used.length >= 6, `${p.place}: blend used ${p.blend && p.blend.used.map((u) => u.id).join(",")}`);
      A.ok(p.blend.partial === "nws", `${p.place}: the blend is marked partial (NWS down), not silently whole`);
      A.ok(p.thunder && p.winter && p.winter.used.includes("nbm"), `${p.place}: thunder and winter ran`);
    });
    A.equal(S.fails, 0, `live check failures with NWS down: see ${summary}`);
    A.equal(r.status, 0, `live check exit ${r.status}: ${String(r.stdout).split("\n").filter((l) => /FAIL/.test(l)).slice(0, 5).join(" / ")}`);
  });
  t("what can't be ported yet is named in the summary, never skipped silently", () => {
    A.ok(Array.isArray(S.portPending) && S.portPending.length >= 5, `port pending: ${S.portPending && S.portPending.length}`);
    ["severe model guidance", "winter ensemble snowfall", "winter upper-air profiles", "thunder missing-CAPE", "DST"].forEach((k) => A.ok(S.portPending.some((p) => p.startsWith(k)), `"${k}" listed`));
    A.ok(String(r.stdout).split("\n").filter((l) => l.startsWith("PORT PENDING: ")).length === S.portPending.length, "each is printed in the log too");
    A.ok(Array.isArray(S.retired) && S.retired.some((p) => p.startsWith("sparse-field check")), "the retired sparse-field check is named, with its reason");
    A.ok(String(r.stdout).split("\n").filter((l) => l.startsWith("RETIRED: ")).length === S.retired.length, "retired checks are printed too");
  });
  /* the same files three days on: every feed past its limit */
  const LATER = new Date(Date.parse(LIVE_NOW) + 72 * 3600e3).toISOString();
  t("core CI (pinned): stale feeds are named and the code checks still run and pass on them", () => {
    const p = run({ LIVE_NOW: LATER, LIVE_PINNED: "1" });
    A.ok(p.S && p.S.stale.length === 8, `all 8 feeds reported stale (${p.S && p.S.stale.map((x) => x.feed).join(", ")})`);
    A.ok(String(p.r.stdout).split("\n").filter((l) => l.startsWith("STALE FEED (pinned run")).length === 8, "each stale feed is printed");
    A.equal(p.r.status, 0, `exit ${p.r.status}: ${p.fails.slice(0, 4).join(" / ")}`);
    A.ok(p.S.checks >= S.checks, `every assertion ran (${p.S.checks} checks; ${S.checks} on fresh files)`);
  });
  t("the daily live run (real clock, not pinned) fails loudly on each stale feed", () => {
    const d = run({ LIVE_NOW: LATER });
    A.equal(d.r.status, 1);
    A.equal(d.fails.filter((l) => /feed \S+ is within its limit \(STALE FEED: /.test(l)).length, 8, d.fails.slice(0, 3).join(" / "));
    A.ok(/::error title=stale feed::/.test(d.r.stdout), "and as a workflow error annotation");
  });
  t("an ensemble chance left blank on every day fails (ensChance always open)", () => {
    const numeric = S.places.flatMap((p) => p.chance || []).filter((c) => !c.open);
    if (!numeric.length) { console.log("  (not exercised: every full day in this checkout is legitimately blank)"); return; }
    const mut = path.join(dir, "always-open.js");
    fs.writeFileSync(mut, `const C = require(${JSON.stringify(path.join(__dirname, "..", "assets", "ops-core.js"))}); C.blend.ensChance = () => ({ v: null, open: true });\n`);
    const m = run({ LIVE_NOW, LIVE_PINNED: "1" }, mut);
    A.equal(m.r.status, 1, "the mutant run fails");
    A.ok(m.fails.some((l) => /a day is blank only where a member's precipitation window crosses its midnight/.test(l)), m.fails.slice(0, 3).join(" / "));
  });
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
console.log(`ok - ${n} live-commercial checks passed`);
