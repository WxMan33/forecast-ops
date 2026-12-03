#!/usr/bin/env python3
"""Offline rehearsal of the LIVE NAD-01a blocker and fallback paths (workflow at the branch head; nothing run on Actions).
Runs the exact `current` step script and the commit step's ledger command from .github/workflows/severe-conus-preview.yml
in a temp copy of tools/severe and the real prospective archive, with:
  - a fake clock (sitecustomize: datetime.now starts at D 15:23Z; time.sleep advances it, so the 30-min retry is instant);
  - a stub HRRR listing (conus_hrrr_lag.listing) that never lists the 12Z objects for D;
  - a stub conus_preview_build.py that fails for D (HRRR 404) and builds the previous date, writing an archive record
    whenever it is given --prospective (what the real builder does).
Checks: blocker saved with reason/ended_by; previous-date preview built; NO archive record written (bound date or
previous date); ledger row for D 'pending' with the reason, then 'missed' with the same reason after the cutoff; every
other ledger row unchanged; RRFS date expression is the plan's bound date."""
import json, os, re, shutil, subprocess, sys, tempfile
from pathlib import Path
import yaml

REPO = Path(sys.argv[1]).resolve()
D, PREV = "2026-12-04", "2026-12-03"
WF = yaml.safe_load((REPO / ".github/workflows/severe-conus-preview.yml").read_text())
cur = {s.get("name"): s for s in WF["jobs"]["current"]["steps"]}
step = cur["Current audited HRRR extraction + frozen model (no labels)"]["run"]
commit = cur["Commit the prospective record and ledger to the research branch"]["run"]
ledger_cmd = next(l.strip() for l in commit.splitlines() if "conus_prospective.py ledger" in l)
rrfs_run = next(s["run"] for s in WF["jobs"]["rrfs-collect"]["steps"] if s.get("id") == "c")

STUB_BUILD = r'''
import argparse, json, os, sys
from pathlib import Path
p = argparse.ArgumentParser(); sub = p.add_subparsers(dest="cmd"); c = sub.add_parser("current")
c.add_argument("--issue-date"); c.add_argument("--prospective", type=Path, default=None); c.add_argument("--work"); c.add_argument("--output")
a = p.parse_args()
if a.issue_date == os.environ["REHEARSE_D"]:
    print("HTTP Error 404: Not Found (hrrr.t12z.wrfsfcf36.grib2)"); sys.exit(1)
Path(a.output).parent.mkdir(parents=True, exist_ok=True); Path(a.output).write_text("{}")
if a.prospective is not None:
    f = a.prospective / "forecasts" / f"{a.issue_date}.json"
    if not f.exists(): f.parent.mkdir(parents=True, exist_ok=True); f.write_text(json.dumps({"issue_date": a.issue_date, "REHEARSAL": True}))
'''
STUB_LAG = "def listing(day, cycle):\n    return {}\n"
SITE = r'''
import datetime as _dt, time as _t, os
_off = [0.0]
_start = _dt.datetime.fromisoformat(os.environ["REHEARSE_START"])
_real = _dt.datetime
class _F(_real):
    @classmethod
    def now(cls, tz=None):
        v = _start + _dt.timedelta(seconds=_off[0])
        return v if tz else v.replace(tzinfo=None)
_dt.datetime = _F
_t.sleep = lambda s: _off.__setitem__(0, _off[0] + s)
'''

t = Path(tempfile.mkdtemp())
try:
    shutil.copytree(REPO / "tools/severe", t / "tools/severe", ignore=shutil.ignore_patterns("__pycache__"))
    (t / "tools/severe/conus_preview_build.py").write_text(STUB_BUILD)
    (t / "tools/severe/conus_hrrr_lag.py").write_text(STUB_LAG)
    (t / "site").mkdir(); (t / "site/sitecustomize.py").write_text(SITE)
    (t / "tools/severe/sitecustomize.py").write_text(SITE)  # the step sets PYTHONPATH=tools/severe itself
    arch = t / "research/severe/conus-v1/prospective"
    shutil.copytree(REPO / "research/severe/conus-v1/prospective", arch)
    shutil.copytree(REPO / "research/severe/conus-v1/frozen", t / "research/severe/conus-v1/frozen")
    (t / "research/severe/conus-preview").mkdir(parents=True)
    shutil.copy(REPO / "research/severe/conus-preview/request.json", t / "research/severe/conus-preview/request.json")
    before_fc = {p.name: p.read_bytes() for p in (arch / "forecasts").iterdir()}
    before_ledger = {r["issue_date"]: r for r in json.loads((arch / "ledger.json").read_text())}
    script = step.replace("${{ needs.plan.outputs.issue_date }}", D)
    env = {"PATH": os.environ["PATH"], "HOME": os.environ.get("HOME", "/root"), "PYTHONPATH": str(t / "site"),
           "REHEARSE_D": D, "REHEARSE_START": f"{D}T15:23:00+00:00"}
    r = subprocess.run(["bash", "-e", "-c", script], cwd=t, env=env, capture_output=True, text=True)
    out = r.stdout + r.stderr
    print("--- current step output (tail)\n" + "\n".join(out.strip().splitlines()[-6:]))
    res = {"current_step_exit": r.returncode}
    blk = arch / "blockers" / f"{D}.json"
    res["blocker_saved"] = blk.exists()
    b = json.loads(blk.read_text()) if blk.exists() else {}
    res["blocker"] = {k: b.get(k) for k in ("status", "ended_by", "reason")}
    res["polls"] = len(b.get("retry", {}).get("polls", []))
    res["previous_date_preview_built"] = (t / f"tests/out/current/current-{PREV}.json").exists()
    after_fc = {p.name: p.read_bytes() for p in (arch / "forecasts").iterdir()}
    res["archive_forecasts_unchanged"] = after_fc == before_fc
    def led(now, clock):
        cmd = ledger_cmd.replace("PYTHONPATH=tools/severe ", "") + f" --now {now}"
        e = {**env, "PYTHONPATH": f"{t}/tools/severe:{t}/site", "REHEARSE_START": clock}  # ledger reads the clock for missed vs pending
        p = subprocess.run(["bash", "-c", cmd], cwd=t, env=e, capture_output=True, text=True)
        assert p.returncode == 0, p.stderr
        return {x["issue_date"]: x for x in json.loads((arch / "ledger.json").read_text())}
    l1 = led(D, f"{D}T15:40:00+00:00")
    l2 = led("2026-12-05", "2026-12-05T12:00:01+00:00")  # just past the record cutoff, 12Z D+1
    res["ledger_D_same_day"] = {k: l1.get(D, {}).get(k) for k in ("status", "reason", "ended_by")}
    res["ledger_D_after_cutoff"] = {k: l2.get(D, {}).get(k) for k in ("status", "reason", "ended_by")}
    res["reason_parity"] = l1.get(D, {}).get("reason") == l2.get(D, {}).get("reason") == b.get("reason") and b.get("reason") is not None
    res["other_rows_unchanged"] = all(l2[k] == v for k, v in before_ledger.items())
    res["rrfs_date_expression"] = re.search(r'd="([^"]+)"', rrfs_run).group(1)
    res["rrfs_independent_of_current"] = WF["jobs"]["rrfs-collect"]["needs"] == "plan"
    print(json.dumps(res, indent=1))
    ok = (r.returncode == 0 and res["blocker_saved"] and b.get("ended_by") == "retry_window" and res["previous_date_preview_built"]
          and res["archive_forecasts_unchanged"] and res["ledger_D_same_day"]["status"] == "pending"
          and res["ledger_D_after_cutoff"]["status"] == "missed" and res["reason_parity"] and res["other_rows_unchanged"]
          and res["rrfs_date_expression"] == "${{ needs.plan.outputs.issue_date }}" and res["rrfs_independent_of_current"])
    print("REHEARSAL", "PASS" if ok else "FAIL")
    sys.exit(0 if ok else 1)
finally:
    shutil.rmtree(t, ignore_errors=True)
