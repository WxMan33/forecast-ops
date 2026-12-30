#!/usr/bin/env python3
"""Offline checks for the feeds/points publish decision: noaa-points.yml's own "Collect, check and stage each model on its
own" step, run as GitHub runs it (bash -eo pipefail), with the collector replaced by fixture feeds. The fixtures are copies
of the published feeds/points/gfs-sites.json (public sites only) with their cycle and stats changed. Also direct checks
of tools/points-publish.sh. Then the "Publish feeds/points" step in a throwaway git repo with a local remote (only
feeds/points is ever committed), and the evidence upload's paths against what the collect step writes. No network, no
eccodes.
  python tools/points-publish-test.py                 checks the workflow as it is
  POINTS_WORKFLOW=FILE python tools/points-publish-test.py   the same checks against another copy of noaa-points.yml
The checker is tools/point-feed-check.py, the same check_feed and publishable noaa-points-test.py runs."""
import ast, importlib.util, json, math, os, shutil, subprocess, sys, tempfile, datetime as dt
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent

if sys.argv[1:2] == ["--as-checker"]:   # stands in for `python tools/noaa-points-test.py --feed F | --publishable F`, which
    # an older noaa-points.yml calls: the same checks and exit codes, from tools/point-feed-check.py
    spec = importlib.util.spec_from_file_location("point_feed_check", HERE / "point-feed-check.py")
    fc = importlib.util.module_from_spec(spec); spec.loader.exec_module(fc)
    sys.exit(fc.main(sys.argv[2:]))

if sys.argv[1:2] == ["--as-collector"]:   # stands in for tools/noaa-points.py: writes this job's fixture, or fails
    a = sys.argv[2:]; out = Path(a[a.index("--out") + 1]); model = a[a.index("--model") + 1]
    spec = json.loads(Path(os.environ["FAKE_RUNS"]).read_text()).get(out.name)
    if spec is None or spec == "fail": sys.exit(1)
    (out / model).mkdir(parents=True, exist_ok=True)
    (out / model / "latest.json").write_text(json.dumps(spec))
    sys.exit(0)

fails = []
def check(ok, what):
    print(("ok   - " if ok else "FAIL - ") + what)
    if not ok: fails.append(what)

BASE = json.loads((ROOT / "feeds/points/gfs-sites.json").read_text())
def feed(cycle, **kw):
    f = json.loads(json.dumps(BASE)); f["cycle"] = cycle
    for k, v in kw.items():
        if k == "errors": f["stats"]["errorCount"] = v
        else: f[k] = v
    return f

WF = Path(os.environ.get("POINTS_WORKFLOW") or ROOT / ".github/workflows/noaa-points.yml").read_text()
def step_block(wf, name):
    """The run: | block of the named step, dedented."""
    lines = wf.splitlines(); i = next(n for n, l in enumerate(lines) if l.strip() == f"- name: {name}")
    j = next(n for n in range(i, len(lines)) if lines[n].strip() == "run: |")
    ind = len(lines[j + 1]) - len(lines[j + 1].lstrip()); body = []
    for l in lines[j + 1:]:
        if l.strip() and len(l) - len(l.lstrip()) < ind: break
        body.append(l[ind:])
    return "\n".join(body) + "\n"
STEP = step_block(WF, "Collect, check and stage each model on its own")
GFS_TIMES = "35 5,11,17,23 * * *"   # gfs-sites and gefs-sites
# the evidence upload: its paths, and that a missing file is an error, not a warning
_ev = WF[WF.index("- name: Keep this run's files as evidence"):]; _ev = _ev[:_ev.index("retention-days")]
EVIDENCE_PATHS = [l.strip() for l in _ev[_ev.index("path: |") + 7:_ev.index("if-no-files-found") if "if-no-files-found" in _ev else None].splitlines() if l.strip()]
EVIDENCE = []

def run_step(published, runs, now="2026-12-30T18:00:00Z", schedule=GFS_TIMES):
    """Runs the step in a fresh folder. published: {job: feed} already in feeds/points; runs: {job: feed | "fail"}.
    Returns (exit code, stdout, {job: published feed after}, status.txt, step summary)."""
    d = Path(tempfile.mkdtemp()); (d / "tools").symlink_to(HERE); (d / "feeds/points").mkdir(parents=True)
    for j, f in published.items():
        (d / f"feeds/points/{j}.json").write_text(f if isinstance(f, str) else json.dumps(f))
    (d / "runs.json").write_text(json.dumps(runs)); (d / "bin").mkdir()
    (d / "bin/python").write_text(f"""#!/usr/bin/env bash
case "$1" in
  tools/noaa-points.py) shift; exec {sys.executable} {HERE / 'points-publish-test.py'} --as-collector "$@" ;;
  tools/noaa-points-test.py) shift; exec {sys.executable} {HERE / 'points-publish-test.py'} --as-checker "$@" ;;
  *) exec {sys.executable} "$@" ;;
esac
""")
    (d / "bin/python").chmod(0o755); (d / "step.sh").write_text(STEP); (d / "summary.md").write_text("")
    env = {**os.environ, "PATH": f"{d / 'bin'}:{os.environ['PATH']}", "SCHEDULE": schedule, "ECMWF_ENS": "on",
           "FAKE_RUNS": str(d / "runs.json"), "NOW": now, "GITHUB_STEP_SUMMARY": str(d / "summary.md")}
    env.pop("POINTS_CHECK", None)
    r = subprocess.run(["bash", "--noprofile", "--norc", "-eo", "pipefail", str(d / "step.sh")], cwd=d, env=env,
                       capture_output=True, text=True, timeout=300)
    after = {}
    for p in (d / "feeds/points").glob("*.json"):
        try: after[p.stem] = json.loads(p.read_text())
        except ValueError: after[p.stem] = p.read_text()
    status = (d / "out/status.txt").read_text() if (d / "out/status.txt").exists() else ""
    global EVIDENCE   # what the evidence step's paths match in this run's folder
    EVIDENCE = sorted(str(x.relative_to(d)) for pat in EVIDENCE_PATHS for x in d.glob(pat) if x.is_file())
    res = (r.returncode, r.stdout, after, status, (d / "summary.md").read_text())
    shutil.rmtree(d, ignore_errors=True)
    return res

C12, C18 = "2026-12-30T12:00:00Z", "2026-12-30T18:00:00Z"

# ---- through the workflow step ----
rc, out, after, st, summ = run_step({"gfs-sites": feed(C12), "gefs-sites": feed(C18)}, {"gfs-sites": feed(C18), "gefs-sites": feed(C12)})
check(rc == 0 and after["gfs-sites"]["cycle"] == C18 and "gfs-sites: updated to 2026-12-30T18:00:00Z" in st, "a newer cycle replaces the published file")
check(after["gefs-sites"]["cycle"] == C18 and "gefs-sites: unchanged" in st, "an older cycle never replaces a newer one")
check("gfs-sites: updated" in summ, "the status lines reach the step summary")

rc, out, after, st, _ = run_step({"gfs-sites": feed(C18), "gefs-sites": feed(C18)}, {"gfs-sites": feed(C18), "gefs-sites": "fail"})
check(rc == 0 and "gfs-sites: unchanged" in st and "gefs-sites: FAILED (collector error)" in st, "the same cycle: unchanged; a failed collector: FAILED, the other model still counts")

# the published file says 12Z in the collector's usual form; the new run is 18Z written as str(datetime) would write it
# ("2026-12-30 18:00:00+00:00"). As strings " " sorts before "T", so a string compare calls it older, forever
rc, out, after, st, _ = run_step({"gfs-sites": feed(C12)}, {"gfs-sites": feed("2026-12-30 18:00:00+00:00"), "gefs-sites": "fail"})
check(rc == 0 and after["gfs-sites"]["cycle"] == "2026-12-30 18:00:00+00:00", f"cycles compare as times, not strings: a newer cycle in another ISO form replaces ({st.splitlines()[:1]})")

rc, out, after, st, _ = run_step({"gfs-sites": feed(C12)}, {"gfs-sites": feed("soon"), "gefs-sites": "fail"})
check(after["gfs-sites"]["cycle"] == C12 and "KEPT" in st, f"a new file whose cycle isn't a time never replaces the published one ({st.splitlines()[:1]})")

rc, out, after, st, _ = run_step({"gfs-sites": feed(C12), "gefs-sites": feed(C12)},
                                 {"gfs-sites": feed(C18, errors=2), "gefs-sites": feed(C18, schema=1)})
check(after["gfs-sites"]["cycle"] == C12 and "gfs-sites: KEPT last good file (not publishable: 2 decode errors)" in st, "decode errors: KEPT, the last good file stays")
check(after["gefs-sites"]["cycle"] == C12 and "gefs-sites: FAILED (feed validation)" in st, "a file that fails the feed checks: FAILED, the last good file stays")
check(rc == 1 and "every model failed" in out, "every model failed or kept: the step fails")

rc, out, after, st, _ = run_step({}, {"gfs-sites": "fail", "gefs-sites": "fail"})
check(rc == 1 and "every model failed" in out, "every collector failed: the step fails")
check(EVIDENCE == ["out/status.txt"], f"and the evidence upload still finds the status file ({EVIDENCE})")

rc, out, after, st, _ = run_step({}, {"gfs-sites": feed(C18), "gefs-sites": "fail"})
check(rc == 0 and after["gfs-sites"]["cycle"] == C18, "nothing published yet: the first good file is published")
check(EVIDENCE == ["out/gfs-sites/gfs/latest.json", "out/status.txt"], f"the evidence paths match what the step writes ({EVIDENCE})")
check("if-no-files-found: error" in _ev and "if: always() && steps.collect.outcome != 'skipped'" in _ev
      and "        id: collect\n" in WF[WF.index("- name: Collect, check and stage"):][:120],
      "evidence: a missing file fails the upload, which runs whenever the collect step ran (not for the GEM probe)")

# stale: the model keeps running but never moves (here gefs's new run is always the cycle it has). The job is green; only
# a warning says so. Twice the cadence: GFS and GEFS 6 h, ECMWF 12 h
rc, out, after, st, _ = run_step({"gfs-sites": feed(C12), "gefs-sites": feed("2026-12-29T12:00:00Z"), "ifs-sites": feed("2026-12-29T18:00:00Z"),
                                  "aifs-sites": feed("2026-12-29T17:00:00Z"), "notes": {"cycle": "x"}},
                                 {"gfs-sites": feed(C18), "gefs-sites": feed("2026-12-29T12:00:00Z")}, now="2026-12-30T18:00:00Z")
warn = [l for l in out.splitlines() if l.startswith("::warning")]
check(rc == 0, "stale files warn, never fail the step (alerting is Brad's call)")
check(any("gefs-sites" in l and "30 h old" in l for l in warn) and "gefs-sites: WARNING: stale" in st,
      f"a model stuck on an old cycle while its run says unchanged: a warning on the run and in the status ({len(warn)} warnings)")
check(any("aifs-sites" in l and "25 h old" in l for l in warn) and not any("ifs-sites:" in l and "aifs" not in l for l in warn),
      "ECMWF: 25 h is past twice its 12 h cadence, exactly 24 h is not")
check(not any("gfs-sites:" in l and "gefs" not in l for l in warn) and not any("notes" in l for l in warn), "a fresh file, or a file that isn't a point job's, never warns")

# ---- (C) Brad's venue rule on the output: a feed carries only reviewed sites from its job's points file, exactly as listed ----
UNLISTED_NAME, UNLISTED_ID = "Unlisted Private Site", "zz-unlisted"   # made up; stands for any point not on the list
def with_points(f, fn):
    f["points"] = fn(json.loads(json.dumps(f["points"]))); return f
def add_unlisted(pts):
    x = json.loads(json.dumps(pts[0])); x.update(id=UNLISTED_ID, name=UNLISTED_NAME, lat=39.1, lon=-84.4); return pts + [x]
def renamed(pts): pts[0]["name"] = "CVG Airport Hotel"; return pts
def venue_unlisted(pts): pts[1].update(id="v999", name="v999"); return pts
def moved(pts): pts[0]["lat"] = round(pts[0]["lat"] + 0.02, 5); return pts
def extra_key(pts): pts[0]["address"] = "1 Example Way"; return pts
for why, fn in (("a point that isn't on the list", add_unlisted), ("a listed id under another name", renamed),
                ("a venue-shaped id that isn't listed", venue_unlisted), ("a listed site moved", moved), ("a point with an extra key", extra_key)):
    rc, out, after, st, summ = run_step({"gfs-sites": feed(C12)}, {"gfs-sites": with_points(feed(C18), fn), "gefs-sites": "fail"})
    check(after["gfs-sites"]["cycle"] == C12 and "gfs-sites: FAILED (feed validation)" in st, f"sites: {why}: never published, the last good file stays")
    leak = [x for x in (UNLISTED_ID, UNLISTED_NAME, "CVG Airport Hotel", "1 Example Way") if x in out + st + summ]
    if leak: check(False, f"sites: {why}: the run's output names it {leak}")
check(True, "and no run output ever names the refused point")
REGION = json.loads((ROOT / "feeds/points/hrrr-snowmaking-region.json").read_text())
def region(cycle): f = json.loads(json.dumps(REGION)); f["cycle"] = cycle; return f
HRRR_TIMES = "20 2,8,14,20 * * *"   # hrrr-sites, nbm-sites, hrrr-snowmaking-region
rc, out, after, st, _ = run_step({}, {"hrrr-sites": "fail", "nbm-sites": "fail", "hrrr-snowmaking-region": region(C18)}, schedule=HRRR_TIMES)
check(after.get("hrrr-snowmaking-region", {}).get("cycle") == C18, "the Snowmaking region job: its sites come from region-snowmaking.json")
hr = feed(C18); hr["model"] = "hrrr"
rc, out, after, st, _ = run_step({}, {"hrrr-sites": hr, "nbm-sites": "fail", "hrrr-snowmaking-region": hr}, schedule=HRRR_TIMES)
check(after.get("hrrr-sites", {}).get("cycle") == C18 and "hrrr-snowmaking-region" not in after and "hrrr-snowmaking-region: FAILED (feed validation)" in st,
      "points.json's sites under the region job: refused there, published as hrrr-sites")

# every job the workflow can run has a cadence, so none can go stale without a warning: all of them, from the step's own
# job selection (the catch-all list, plus ens-sites from the ENS switch), published 100 h ago
import re as _re
ALL_JOBS = _re.search(r'\*\) jobs="([^"]+)"', STEP).group(1).split() + ["ens-sites"]
rc, out, after, st, _ = run_step({j: feed("2026-12-26T14:00:00Z") for j in ALL_JOBS}, {"gfs-sites": feed(C18), "gefs-sites": "fail"})
silent = [j for j in ALL_JOBS if j != "gfs-sites" and not any(l.startswith("::warning") and f"::{j}:" in l for l in out.splitlines())]
check(not silent and len(ALL_JOBS) >= 10, f"every job the workflow runs warns when its file is stale ({len(ALL_JOBS)} jobs; silent: {silent})")

# ---- the script on its own ----
SH = ["bash", str(HERE / "points-publish.sh")]
CHK = f"{sys.executable} {HERE / 'points-publish-test.py'} --as-checker"
def decide(new, dest_text=None):
    d = Path(tempfile.mkdtemp()); n = d / "new.json"; n.write_text(json.dumps(new)); dest = d / "dest.json"
    if dest_text is not None: dest.write_text(dest_text)
    r = subprocess.run(SH + ["decide", "gfs-sites", str(n), str(dest), str(d / "st.txt")], env={**os.environ, "POINTS_CHECK": CHK},
                       capture_output=True, text=True, cwd=ROOT)
    res = (r.returncode, dest.read_text() if dest.exists() else None, (d / "st.txt").read_text() if (d / "st.txt").exists() else "")
    shutil.rmtree(d, ignore_errors=True); return res
rc, dest, st = decide(feed(C18)); check(rc == 0 and json.loads(dest)["cycle"] == C18, "decide: exit 0 when it updates")
rc, dest, st = decide(feed(C12), json.dumps(feed(C18))); check(rc == 3 and json.loads(dest)["cycle"] == C18, "decide: exit 3 when unchanged")
rc, dest, st = decide(feed("2026-12-30T18:00:00"), json.dumps(feed(C12))); check(rc == 1 and json.loads(dest)["cycle"] == C12, "decide: a time with no zone is never compared: KEPT")
rc, dest, st = decide(feed(C18), "{not json"); check(rc == 0 and json.loads(dest)["cycle"] == C18, "decide: an unreadable published file is replaced by a good one")
rc, dest, st = decide(feed("2026-12-30T13:00:00+01:00"), json.dumps(feed(C12))); check(rc == 3, "decide: 13:00+01:00 is 12Z, the same cycle: unchanged")
r = subprocess.run(SH + ["bogus"], capture_output=True, text=True); check(r.returncode == 2, "an unknown command: usage, exit 2")

# item 6: the default checker runs the feed checks on their own, so an unrelated failing assertion anywhere in
# noaa-points-test.py's suite (here, injected into a copy of tools/) never stops a valid feed from being published
t = Path(tempfile.mkdtemp()); shutil.copytree(HERE, t / "tools", ignore=shutil.ignore_patterns("__pycache__"))
suite = t / "tools/noaa-points-test.py"
suite.write_text(suite.read_text().replace("\nrows = m.inventory(idx)\n", "\nrows = m.inventory(idx)\nassert False, 'an unrelated suite assertion'\n", 1))
broken = subprocess.run([sys.executable, str(suite)], capture_output=True, text=True, cwd=t)
(t / "new.json").write_text(json.dumps(feed(C18))); (t / "dest.json").write_text(json.dumps(feed(C12)))
env = {k: v for k, v in os.environ.items() if k != "POINTS_CHECK"}
env["PATH"] = f"{t}:{env['PATH']}"; (t / "python").write_text(f"#!/bin/sh\nexec {sys.executable} \"$@\"\n"); (t / "python").chmod(0o755)
r = subprocess.run(["bash", "tools/points-publish.sh", "decide", "gfs-sites", "new.json", "dest.json", "st.txt"], cwd=t, env=env, capture_output=True, text=True)
check(broken.returncode != 0 and r.returncode == 0 and json.loads((t / "dest.json").read_text())["cycle"] == C18,
      f"an unrelated failing assertion in noaa-points-test's suite doesn't block a valid feed ({(t / 'st.txt').read_text().strip() if (t / 'st.txt').exists() else r.stderr[-120:]})")
(t / "bad.json").write_text(json.dumps(feed(C18, errors=1)))
r = subprocess.run(["bash", "tools/points-publish.sh", "decide", "gfs-sites", "bad.json", "dest.json", "st2.txt"], cwd=t, env=env, capture_output=True, text=True)
check(r.returncode == 1 and "KEPT" in (t / "st2.txt").read_text(), "and the default checker still keeps a feed with decode errors out")
shutil.rmtree(t, ignore_errors=True)

# ---- the workflow calls the script, and nothing else decides ----
check('bash tools/points-publish.sh decide "$j" "$dir/$model/latest.json" "feeds/points/$j.json" out/status.txt' in STEP
      and "bash tools/points-publish.sh finish \"$ok\" feeds/points out/status.txt" in STEP and '[[ "$newc" > "$oldc" ]]' not in STEP,
      "noaa-points.yml publishes through tools/points-publish.sh")

# ---- "Publish feeds/points": only feeds/points is ever committed, in a throwaway repo with a local remote ----
PUB = step_block(WF, "Publish feeds/points (same-origin, read by Event Manager and Snowmaking)")
def git(d, *a, check_=True):
    return subprocess.run(["git", "-C", str(d), *a], capture_output=True, text=True, check=check_)
def publish(prep):
    """A remote with one commit, a clone that is the runner's checkout; prep(clone) sets up the run's state. Returns
    (exit code, stdout, the remote's commits, the files the remote's newest commit changed)."""
    t = Path(tempfile.mkdtemp()); remote, w = t / "remote.git", t / "work"
    genv = {**os.environ, "GIT_CONFIG_GLOBAL": str(t / "gitconfig"), "GIT_CONFIG_NOSYSTEM": "1", "HOME": str(t)}
    (t / "gitconfig").write_text("[init]\n\tdefaultBranch = main\n[pull]\n\trebase = false\n")
    subprocess.run(["git", "init", "-q", "--bare", str(remote)], env=genv, check=True)
    subprocess.run(["git", "clone", "-q", str(remote), str(w)], env=genv, check=True, capture_output=True)
    (w / "feeds/points").mkdir(parents=True); (w / "feeds/points/gfs-sites.json").write_text(json.dumps(feed(C12)))
    (w / "README.md").write_text("x\n")
    for c in (["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "start"], ["push", "-q", "-u", "origin", "main"]):
        subprocess.run(["git", "-C", str(w), *c], env=genv, check=True, capture_output=True)
    prep(w, t, genv)
    (t / "pub.sh").write_text(PUB)
    r = subprocess.run(["bash", "--noprofile", "--norc", "-eo", "pipefail", str(t / "pub.sh")], cwd=w, env=genv, capture_output=True, text=True, timeout=120)
    log = subprocess.run(["git", "-C", str(remote), "log", "--format=%s", "main"], env=genv, capture_output=True, text=True).stdout.split("\n")[:-1]
    changed = subprocess.run(["git", "-C", str(remote), "show", "--name-only", "--format=", "main"], env=genv, capture_output=True, text=True).stdout.split()
    shutil.rmtree(t, ignore_errors=True)
    return r.returncode, r.stdout + r.stderr, log, changed
def new_feed(w, t, e): (w / "feeds/points/gfs-sites.json").write_text(json.dumps(feed(C18)))
rc, out, log, changed = publish(new_feed)
check(rc == 0 and log[0] == "data: refresh NOAA point files (feeds/points)" and changed == ["feeds/points/gfs-sites.json"], f"a new point file: committed and pushed, nothing else ({changed})")
def strays(w, t, e):
    new_feed(w, t, e); (w / "out/gfs-sites").mkdir(parents=True); (w / "out/status.txt").write_text("s"); (w / "secret.json").write_text("{}")
rc, out, log, changed = publish(strays)
check(rc == 0 and changed == ["feeds/points/gfs-sites.json"], f"run evidence and other untracked files next to it are never committed ({changed})")
def staged_outside(w, t, e):
    new_feed(w, t, e); (w / "out").mkdir(); (w / "out/status.txt").write_text("s"); subprocess.run(["git", "-C", str(w), "add", "out/status.txt"], env=e, check=True)
rc, out, log, changed = publish(staged_outside)
check(rc == 1 and "refusing: staged outside feeds/points: out/status.txt" in out and log == ["start"], f"a file an earlier step staged outside feeds/points: refused, nothing committed or pushed ({log})")
def deleted_outside(w, t, e):
    new_feed(w, t, e); subprocess.run(["git", "-C", str(w), "rm", "-q", "README.md"], env=e, check=True)
rc, out, log, changed = publish(deleted_outside)
check(rc == 1 and "README.md" in out and log == ["start"], "a deletion staged outside feeds/points: refused too")
rc, out, log, changed = publish(lambda w, t, e: None)
check(rc == 0 and "nothing new" in out and log == ["start"], "nothing new: no commit")
def remote_moved(w, t, e):
    new_feed(w, t, e); o = t / "other"
    subprocess.run(["git", "clone", "-q", str(t / "remote.git"), str(o)], env=e, check=True, capture_output=True)
    (o / "docs.md").write_text("d\n")
    for c in (["add", "-A"], ["-c", "user.name=o", "-c", "user.email=o@o", "commit", "-qm", "someone else"], ["push", "-q"]):
        subprocess.run(["git", "-C", str(o), *c], env=e, check=True, capture_output=True)
rc, out, log, changed = publish(remote_moved)
check(rc == 0 and log[:2] == ["data: refresh NOAA point files (feeds/points)", "someone else"] and changed == ["feeds/points/gfs-sites.json"],
      f"the remote moved on meanwhile: rebased onto it and pushed ({log})")

print(f"{'FAILED' if fails else 'passed'}: {len(fails)} failure(s)")
sys.exit(1 if fails else 0)
