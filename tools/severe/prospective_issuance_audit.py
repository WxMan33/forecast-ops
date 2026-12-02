#!/usr/bin/env python3
"""Offline issuance audit of the prospective archive (read-only; no downloads, no Actions).

Inputs: the archive (forecasts/, ledger.json, rrfs/collection/) and audit/runs.json, a committed snapshot of the daily
feed runs' metadata (run id, start time). For every daily run it derives the run's 15:10 UTC schedule-slot date
(missed_day.bound_issue_date) and checks what the run actually archived:
  - the forecast record written by the run is for the run's own slot date (otherwise an HRRR fallback/back-fill);
  - each record's issue cycle is 12Z on the issue date, its valid window is exactly 12Z D+1 to 12Z D+2, and its
    on_time flag matches generated_at < valid start;
  - the ledger status matches the records;
  - the RRFS sidecar written by the run is for the same slot date (the RRFS/HRRR date coupling);
  - a slot date with no record and no RRFS sidecar is reported with the run that should have produced it.
"""
import json
import sys
from datetime import datetime, timedelta
from pathlib import Path

from missed_day import bound_issue_date

ROOT = Path(__file__).resolve().parents[2]


def main():
    base = ROOT / "research/severe/conus-v1"
    arch, rrfs = base / "prospective", base / "rrfs/collection"
    runs = json.loads((arch / "audit/runs.json").read_text())
    ledger = {e["issue_date"]: e for e in json.loads((arch / "ledger.json").read_text())}
    recs = {f.stem: json.loads(f.read_text()) for f in sorted((arch / "forecasts").glob("20*.json"))}
    side = {f.stem: json.loads(f.read_text()) for f in sorted(rrfs.glob("20*.json"))}
    rec_by_run = {r.get("generator", {}).get("run_id"): d for d, r in recs.items()}
    side_by_run = {s.get("generator", {}).get("run_id"): d for d, s in side.items()}
    rows, issues = [], []
    for run in sorted(runs, key=lambda r: r["run_started_at"]):
        start = datetime.fromisoformat(run["run_started_at"].replace("Z", "+00:00"))
        slot = str(bound_issue_date(start))
        row = {"run_id": run["run_id"], "event": run["event"], "started": run["run_started_at"], "slot_date": slot,
               "record_written": rec_by_run.get(run["run_id"]), "rrfs_written": side_by_run.get(run["run_id"]),
               "ledger_status_for_slot": ledger.get(slot, {}).get("status")}
        row["record_matches_slot"] = row["record_written"] in (None, slot)
        row["rrfs_matches_slot"] = row["rrfs_written"] in (None, slot)
        if run["event"] == "workflow_dispatch" and row["record_written"] is None and slot not in recs:
            row["finding"] = (f"no record for slot {slot}: the run archived nothing for its own date"
                              + ("" if slot in side else "; RRFS also not collected for it"))
            issues.append(row["finding"])
        rows.append(row)
    checks = []
    for d, r in recs.items():
        D = datetime.fromisoformat(d + "T00:00:00+00:00")
        vs, ve = datetime.fromisoformat(r["valid_start"]), datetime.fromisoformat(r["valid_end"])
        ok = {"issue_cycle_12z": r["issue_cycle"] == (D + timedelta(hours=12)).isoformat(),
              "valid_window_exact": vs == D + timedelta(days=1, hours=12) and ve == D + timedelta(days=2, hours=12),
              "on_time_flag_consistent": r["on_time"] == (datetime.fromisoformat(r["generated_at"]) < vs),
              "ledger_consistent": ledger.get(d, {}).get("status") == ("on_time" if r["on_time"] else "late")}
        checks.append({"issue_date": d, "generated_at": r["generated_at"], "run_id": r.get("generator", {}).get("run_id"), **ok})
        issues += [f"{d}: {k} failed" for k, v in ok.items() if not v]
    out = {"runs": rows, "records": checks, "issues": issues,
           "summary": {"daily_runs": sum(r["event"] == "workflow_dispatch" for r in rows), "records": len(recs),
                       "rrfs_sidecars": len(side), "all_record_checks_pass": all(all(v for k, v in c.items() if isinstance(v, bool)) for c in checks),
                       "runs_whose_record_is_not_their_slot": [r["run_id"] for r in rows if not r["record_matches_slot"]],
                       "runs_whose_rrfs_is_not_their_slot": [r["run_id"] for r in rows if not r["rrfs_matches_slot"]],
                       "slots_without_record": sorted({r["slot_date"] for r in rows if r.get("finding")})}}
    (arch / "audit/issuance.json").write_text(json.dumps(out, indent=1) + "\n")
    print(json.dumps(out["summary"], indent=1))
    for r in rows:
        print(r["started"], r["event"], "slot", r["slot_date"], "record", r["record_written"], "rrfs", r["rrfs_written"], r.get("finding", ""))
    return 0 if out["summary"]["all_record_checks_pass"] else 1


if __name__ == "__main__":
    sys.exit(main())
