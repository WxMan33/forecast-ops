#!/usr/bin/env python3
"""Report-neighbourhood climatology from SPC filtered preliminary reports, same event rules as the scorecard.

For every 12Z-12Z day from --start to --end, reads SPC's YYMMDD_rpts_filtered.csv (downloaded once into
--cache, with HTTP status, time and sha256 recorded), labels each unmasked grid point (report within
25 miles) under the scorecard rules, and writes per-date event and scored-point counts plus pooled rates:

  wind_v2   every thunderstorm wind report counts (measured below 50 kt does not)    rules v2 primary
  wind_v1   only reports with a speed of at least 50 kt; points near unknown-speed reports are not scored
  tornado   every tornado report
  hail      hail of at least 1.00 in; points near unknown-size reports are not scored

Missing or malformed files are listed and left out (never counted as no-report days).
"""
import argparse
import csv
import hashlib
import json
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.severe.scorecard import apply_rules  # noqa: E402
from tools.severe.scorecard_inputs import REPORTS, fetch  # noqa: E402
from tools.severe.verify_daily import EARTH_KM, RADIUS_KM, parse_spc  # noqa: E402

DEFS = ("wind_v2", "wind_v1", "tornado", "hail")


def near(lon, lat, reports):
    """Boolean mask of grid points within 25 miles of any report (haversine, same constants as verify_daily)."""
    hit = np.zeros(lon.shape, bool)
    if not reports:
        return hit
    la, lo = np.radians(lat), np.radians(lon)
    for r in reports:
        rl, rn = np.radians(r["lat"]), np.radians(r["lon"])
        x = np.sin((la - rl) / 2) ** 2 + np.cos(la) * np.cos(rl) * np.sin((lo - rn) / 2) ** 2
        hit |= 2 * EARTH_KM * np.arcsin(np.minimum(1.0, np.sqrt(x))) <= RADIUS_KM
    return hit


def label_counts(reports, lon, lat):
    """{definition: (events, scored_points)} for one day's parsed reports."""
    out = {}
    wind = [r for r in reports if r["hazard"] == "wind"]
    known = near(lon, lat, [r for r in wind if not r["magnitude_unknown"]])
    unk = near(lon, lat, [r for r in wind if r["magnitude_unknown"]])
    v2, _ = apply_rules(wind, "v2")  # same set-aside and dedup as the scorer
    out["wind_v2"] = (int(near(lon, lat, v2).sum()), int(lon.size))
    out["wind_v1"] = (int(known.sum()), int((known | ~unk).sum()))
    out["tornado"] = (int(near(lon, lat, [r for r in reports if r["hazard"] == "tornado"]).sum()), int(lon.size))
    hail = [r for r in reports if r["hazard"] == "hail"]
    hk = near(lon, lat, [r for r in hail if not r["magnitude_unknown"]])
    hu = near(lon, lat, [r for r in hail if r["magnitude_unknown"]])
    out["hail"] = (int(hk.sum()), int((hk | ~hu).sum()))
    return out


def valid_csv(path):
    heads = [row[1] for row in csv.reader(path.read_text(encoding="utf-8-sig").splitlines()) if row and row[0] == "Time" and len(row) > 1]
    return heads == ["F_Scale", "Speed", "Size"]


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--start", default="2022-01-01")
    ap.add_argument("--end", default="2023-12-31")
    ap.add_argument("--cache", required=True, type=Path)
    ap.add_argument("--grid", action="append", required=True, help="name=grid.json:mask.json (mask has a 'hidden' index list)")
    ap.add_argument("--output", required=True, type=Path)
    ap.add_argument("--no-download", action="store_true")
    a = ap.parse_args()
    a.cache.mkdir(parents=True, exist_ok=True)
    rpath = a.cache / "retrieval.json"
    retrieval = json.loads(rpath.read_text()) if rpath.exists() else {}
    grids = {}
    for spec in a.grid:
        name, files = spec.split("=", 1)
        gpath, mpath = files.split(":")
        coords = json.loads(Path(gpath).read_text())["coordinates"]
        hidden = set(json.loads(Path(mpath).read_text()).get("hidden", []))
        keep = [c for i, c in enumerate(coords) if i not in hidden]
        grids[name] = {"lon": np.array([c[0] for c in keep]), "lat": np.array([c[1] for c in keep]),
                       "grid_sha256": hashlib.sha256(Path(gpath).read_bytes()).hexdigest(),
                       "mask_sha256": hashlib.sha256(Path(mpath).read_bytes()).hexdigest(), "points": len(keep)}
    d, end = date.fromisoformat(a.start), date.fromisoformat(a.end)
    days, missing = [], []
    while d <= end:
        name = f"{d:%y%m%d}_rpts_filtered.csv"
        path = a.cache / name
        if not a.no_download and not (retrieval.get(name, {}).get("http_status") == 200 and path.exists()):
            retrieval[name] = fetch(REPORTS.format(d=d), path)
            rpath.write_text(json.dumps(retrieval, indent=1) + "\n")
        if not path.exists() or retrieval.get(name, {}).get("http_status") != 200 or not valid_csv(path):
            missing.append({"date": d.isoformat(), "file": name, "http_status": retrieval.get(name, {}).get("http_status")})
        else:
            vs = datetime(d.year, d.month, d.day, 12, tzinfo=timezone.utc)
            reps = parse_spc(path, vs, vs + timedelta(days=1))
            days.append({"date": d.isoformat(), "file": name, "sha256": retrieval[name]["sha256"],
                         "counts": {g: label_counts(reps, v["lon"], v["lat"]) for g, v in grids.items()}})
        d += timedelta(days=1)

    def pooled(sel, g, k):
        ev, n = sum(x["counts"][g][k][0] for x in sel), sum(x["counts"][g][k][1] for x in sel)
        return {"rate": ev / n if n else None, "events": ev, "scored_points": n, "dates": len(sel)}

    season = [x for x in days if x["date"][5:7] in ("11", "12")]
    out = {"schema_version": 1, "source": "NOAA/NWS SPC filtered preliminary storm reports (YYMMDD_rpts_filtered.csv)",
           "period": {"start": a.start, "end": a.end}, "radius_km": RADIUS_KM, "window": "12Z-12Z",
           "definitions": {k: v.strip() for k, v in (line.split(None, 1) for line in __doc__.split("\n") if line.startswith("  ") and line.split()[0] in DEFS)},
           "missing": missing,
           "grids": {g: {"grid_sha256": v["grid_sha256"], "mask_sha256": v["mask_sha256"], "points": v["points"],
                         "annual": {k: pooled(days, g, k) for k in DEFS},
                         "nov_dec": {k: pooled(season, g, k) for k in DEFS}} for g, v in grids.items()},
           "days": days}
    a.output.write_text(json.dumps(out, indent=1) + "\n")
    print(json.dumps({g: {k: round(v["annual"][k]["rate"], 6) for k in DEFS} for g, v in out["grids"].items()}), len(days), "days,", len(missing), "missing")


if __name__ == "__main__":
    main()
