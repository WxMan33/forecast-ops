#!/usr/bin/env python3
"""Audit the preliminary prospective scores (read-only; no downloads, no new scores).

For every preliminary-scored record: verify the archived probabilities (SHA-256), check that the SPC file used is
for the record's own valid window (convective day = valid_start date), verify the kept SPC snapshot (SHA-256), recompute
labels and per-region sums with the scorer's own functions, and compare them exactly with the stored score. Also
reports coverage (archive, on-time, scored, paired) and event-day counts, nationally and for Florida/Gulf.
A score whose SPC snapshot was not kept (scored before snapshots were kept) is reported as not re-derivable offline.
"""
import json
import sys
from datetime import datetime
from pathlib import Path

import numpy as np

import conus_prospective as C


def main():
    arch = Path(sys.argv[1]) if len(sys.argv) > 1 else C.ARCHIVE
    from conus_calibration import check_frozen
    fitted, _ = check_frozen(C.ROOT / "research/severe/conus-v1/frozen/models.pkl", C.ROOT / "research/severe/conus-v1/frozen/manifest.json")
    coords, keep = np.asarray(fitted["coords"]), fitted["keep"]
    reg = C._regions(coords, keep)
    ledger = json.loads((arch / "ledger.json").read_text())
    rows, events = [], {}
    for f in sorted((arch / "prelim").glob("20*.json")):
        rec = json.loads(f.read_text())
        d = rec["issue_date"]
        meta = json.loads((arch / "forecasts" / f"{d}.json").read_text())
        npz = arch / "forecasts" / meta["probabilities"]["file"]
        r = {"issue_date": d, "status": rec["status"], "valid": [meta["valid_start"], meta["valid_end"]],
             "probabilities_sha_ok": C.sha(npz) == meta["probabilities"]["sha256"], "on_time": meta["on_time"]}
        if rec["status"] != "scored":
            rows.append(r); continue
        tag = datetime.fromisoformat(meta["valid_start"]).strftime("%y%m%d")
        r["spc_file_matches_valid_window"] = rec["source"].endswith(f"/{tag}_rpts_filtered_wind.csv")
        snap = arch / "prelim" / "reports" / f"spc-{tag}-wind.csv"
        r["reports"] = rec["reports"]
        with np.load(npz) as z:
            probs = {k: z[k] for k in C.BASE_MODELS + tuple(C.LAG_ARMS) if k in z.files}
            idx = z["sample_index"]
        r["models_scored"] = sorted(rec["variants"]["spc_all_wind"])
        r["rows_per_model"] = sorted({sum(v[0] for v in regs.values()) for m, regs in rec["variants"]["spc_all_wind"].items()
                                      if m != "v07_frozen_box"})
        if not snap.exists():
            r["rederived"] = "not possible offline: SPC snapshot not kept (scored before snapshots were kept)"
        elif C.sha(snap) != rec["source_sha256"]:
            r["rederived"] = "kept snapshot SHA-256 differs from the score record"
        else:
            import csv, io
            reps = []
            for q in csv.DictReader(io.StringIO(snap.read_text(errors="replace"))):
                try:
                    lat, lon = float(q["Lat"]), float(q["Lon"])
                except (KeyError, ValueError):
                    continue
                spd = (q.get("Speed") or "").strip().upper()
                reps.append({"lat": lat, "lon": lon, "mph": int(spd) if spd.isdigit() else None})
            c = coords[idx]
            ok = True
            for variant, pts in (("spc_all_wind", reps), ("spc_ge58mph", [p for p in reps if p["mph"] is not None and p["mph"] >= 58])):
                y = C.labels_from_points(c, pts).astype(np.float64)
                again = json.loads(json.dumps(C.day_sums(meta, probs, y, idx, reg)))
                ok &= again == rec["variants"][variant]
                nat = int(y.sum()); fl = int(y[reg == "florida_gulf_south"].sum())
                events.setdefault(variant, []).append((d, nat, fl))
            r["rederived"] = "identical" if ok else "DIFFERS"
        rows.append(r)
    paired = [x for x in rows if x["status"] == "scored" and all(k in x.get("models_scored", []) for k in C.LAG_ARMS)
              and next(e for e in ledger if e["issue_date"] == x["issue_date"]).get("lagged_candidates") == "ok"]
    summary = {"archive_days": len(ledger), "on_time": sum(e["status"] == "on_time" for e in ledger),
               "missed": [e["issue_date"] for e in ledger if e["status"] == "missed"],
               "late": [e["issue_date"] for e in ledger if e["status"] == "late"],
               "scored": sum(x["status"] == "scored" for x in rows), "paired_scored": len(paired),
               "rederived_identical": sum(x.get("rederived") == "identical" for x in rows),
               "not_rederivable_offline": [x["issue_date"] for x in rows if str(x.get("rederived", "")).startswith("not possible")],
               "event_days": {v: {"national": sum(1 for _, n, _ in e if n > 0), "florida_gulf": sum(1 for _, _, f in e if f > 0),
                                  "by_date": {d: {"national_report_points": n, "florida_gulf_report_points": f} for d, n, f in e}}
                              for v, e in events.items()}}
    out = {"summary": summary, "records": rows}
    (arch / "prelim" / "audit.json").write_text(json.dumps(out, indent=1) + "\n")
    print(json.dumps(summary, indent=1))


if __name__ == "__main__":
    main()
