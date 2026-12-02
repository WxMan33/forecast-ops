#!/usr/bin/env python3
"""Offline issuance audit of the prospective archive (read-only; no downloads, no Actions).

Inputs: the archive (forecasts/, ledger.json, rrfs/collection/) and audit/runs.json, a committed snapshot of the daily
feed runs' metadata (run id, start time). For every daily run it derives the run's 15:10 UTC schedule-slot date
(missed_day.bound_issue_date) and checks EVERY item the run wrote (a run may write several):
  - each forecast record and each RRFS sidecar attributed to the run must be for the run's own slot date; any
    other date is an off-slot write (a confirmed mismatch);
  - each record's issue cycle is 12Z on the issue date, its valid window is exactly 12Z D+1 to 12Z D+2, its on_time
    flag equals generated_at < valid start, and the ledger status matches.
Reported separately, as their own results and not as failures:
  - expected missing slots: a daily run whose slot date has no record (e.g. 2026-12-01), with RRFS status;
  - unattributed items: records or sidecars without a run id (written before the run-id field existed), or
    whose run id is not in runs.json.
Exit status 1 on any confirmed mismatch (off-slot write or failed record check), else 0.
"""
import json
import sys
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path

from missed_day import bound_issue_date

ROOT = Path(__file__).resolve().parents[2]


def audit(arch, rrfs, runs):
    ledger = {e["issue_date"]: e for e in json.loads((arch / "ledger.json").read_text())}
    recs = {f.stem: json.loads(f.read_text()) for f in sorted((arch / "forecasts").glob("20*.json"))}
    side = {f.stem: json.loads(f.read_text()) for f in sorted(Path(rrfs).glob("20*.json"))}
    run_ids = {r["run_id"] for r in runs}
    written = defaultdict(lambda: {"records": [], "rrfs": []})  # run id -> every date it wrote
    unattributed = []
    for kind, items in (("records", recs), ("rrfs", side)):
        for d, item in items.items():
            rid = (item.get("generator") or {}).get("run_id")
            if rid and rid in run_ids:
                written[rid][kind].append(d)
            else:
                unattributed.append({"kind": "record" if kind == "records" else "rrfs_sidecar", "date": d,
                                     "run_id": rid, "why": "no run id in the item" if not rid else "run id not in runs.json"})
    runs_out, off_slot, missing = [], [], []
    for run in sorted(runs, key=lambda r: r["run_started_at"]):
        start = datetime.fromisoformat(run["run_started_at"].replace("Z", "+00:00"))
        slot = str(bound_issue_date(start))
        w = written.get(run["run_id"], {"records": [], "rrfs": []})
        row = {"run_id": run["run_id"], "event": run["event"], "started": run["run_started_at"], "slot_date": slot,
               "records_written": sorted(w["records"]), "rrfs_written": sorted(w["rrfs"]),
               "ledger_status_for_slot": ledger.get(slot, {}).get("status")}
        for kind in ("records", "rrfs"):
            for d in w[kind]:
                if d != slot:
                    off_slot.append({"run_id": run["run_id"], "slot_date": slot, "kind": kind, "date_written": d})
        if run["event"] == "workflow_dispatch" and slot not in recs:
            missing.append({"slot_date": slot, "run_id": run["run_id"], "ledger_status": row["ledger_status_for_slot"],
                            "rrfs_collected_for_slot": slot in side})
        runs_out.append(row)
    checks, failed = [], []
    for d, r in recs.items():
        D = datetime.fromisoformat(d + "T00:00:00+00:00")
        vs, ve = datetime.fromisoformat(r["valid_start"]), datetime.fromisoformat(r["valid_end"])
        ok = {"issue_cycle_12z": r["issue_cycle"] == (D + timedelta(hours=12)).isoformat(),
              "valid_window_exact": vs == D + timedelta(days=1, hours=12) and ve == D + timedelta(days=2, hours=12),
              "on_time_flag_consistent": r["on_time"] == (datetime.fromisoformat(r["generated_at"]) < vs),
              "ledger_consistent": ledger.get(d, {}).get("status") == ("on_time" if r["on_time"] else "late")}
        checks.append({"issue_date": d, "generated_at": r["generated_at"], **ok})
        failed += [f"{d}: {k}" for k, v in ok.items() if not v]
    summary = {"daily_runs": sum(r["event"] == "workflow_dispatch" for r in runs_out), "records": len(recs),
               "rrfs_sidecars": len(side), "confirmed_mismatches": len(off_slot) + len(failed),
               "off_slot_writes": off_slot, "failed_record_checks": failed,
               "expected_missing_slots": missing, "unattributed_items": unattributed}
    return {"summary": summary, "runs": runs_out, "records": checks}


def main():
    base = ROOT / "research/severe/conus-v1"
    arch = base / "prospective"
    out = audit(arch, base / "rrfs/collection", json.loads((arch / "audit/runs.json").read_text()))
    (arch / "audit/issuance.json").write_text(json.dumps(out, indent=1) + "\n")
    print(json.dumps(out["summary"], indent=1))
    return 1 if out["summary"]["confirmed_mismatches"] else 0


if __name__ == "__main__":
    sys.exit(main())
