#!/usr/bin/env python3
"""Prepare scorecard inputs: as-issued daily forecasts from git history plus SPC files.

Reads every committed version of assets/severe-daily/day{N}.json on a branch (the publisher's
commits), keeps one file per model_init_time byte for byte, and downloads the matching SPC filtered
preliminary report file and SPC Day N probabilistic outlooks, recording HTTP status, retrieval time
and sha256. Nothing is regenerated; failed downloads are recorded, not filled in.
"""
import argparse
import hashlib
import json
import subprocess
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REPORTS = "https://www.spc.noaa.gov/climo/reports/{d:%y%m%d}_rpts_filtered.csv"
OUTLOOK = "https://www.spc.noaa.gov/products/outlook/archive/{d:%Y}/day{n}otlk_{d:%Y%m%d}_{t}_{h}.nolyr.geojson"
OUTLOOK_TIMES = {1: ("1200",), 2: ("0600", "0700", "1730")}
OUTLOOK_HAZARDS = ("wind", "torn", "hail")


def git(*args):
    return subprocess.run(["git", "-C", str(ROOT), *args], check=True, capture_output=True).stdout


def fetch(url, dest):
    now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "forecast-ops-scorecard"}), timeout=60) as r:
            body, status = r.read(), r.status
    except urllib.error.HTTPError as e:
        return {"url": url, "http_status": e.code, "retrieved_at": now}
    except (urllib.error.URLError, TimeoutError) as e:
        return {"url": url, "http_status": None, "error": str(e), "retrieved_at": now}
    dest.write_bytes(body)
    return {"url": url, "http_status": status, "retrieved_at": now, "sha256": hashlib.sha256(body).hexdigest()}


def conus(a, out):
    """CONUS research preview: every assets/severe-conus/current-*.json in the branch history, converted to the
    daily schema for scoring (wind only; tornado/hail arrays are zero placeholders and never reported). The raw
    file is kept byte for byte beside the converted one, with its hash."""
    (out / "raw").mkdir(exist_ok=True)
    rows, seen = [], set()
    g = json.loads(git("show", f"{a.ref}:assets/severe-conus/grid.json"))
    unsupported = {i for i, s in enumerate(g["supported"]) if not s}
    for commit in git("log", "--format=%H", "--reverse", a.ref, "--", "assets/severe-conus").decode().split():
        names = [n for n in git("ls-tree", "--name-only", commit, "assets/severe-conus/").decode().split() if n.rsplit("/", 1)[-1].startswith("current-")]
        for path in names:
            raw = git("show", f"{commit}:{path}")
            fc, digest = json.loads(raw), hashlib.sha256(raw).hexdigest()
            if fc.get("day") != a.day or fc.get("hazard") != a.hazard or (fc["id"], digest) in seen:
                continue
            seen.add((fc["id"], digest))
            n = len(fc["probabilities"][a.hazard])
            rid = datetime.fromisoformat(fc["model_init_time"]).strftime("%Y%m%d%H") + f"-day{a.day}-conus"
            conv = {"id": rid, "day": a.day, "model_init_time": fc["model_init_time"], "prepared_at": fc["prepared_at"],
                    "valid_start": fc["valid_start"], "valid_end": fc["valid_end"], "model_sha256": fc["model_sha256"],
                    "available_before_target_start": datetime.fromisoformat(fc["prepared_at"]) < datetime.fromisoformat(fc["valid_start"]),
                    "research_replay": "CONUS research preview (operational_forecast_eligible false); converted from " + path,
                    "probabilities": {h: [0.0 if x is None else x for x in fc["probabilities"][a.hazard]] if h == a.hazard else [0.0] * n for h in ("tornado", "wind", "hail")}}
            nulls = {i for i, x in enumerate(fc["probabilities"][a.hazard]) if x is None}
            if nulls - unsupported:
                raise SystemExit(f"{path} at {commit}: null probability at a supported point")  # nulls only outside coverage (masked, never scored)
            (out / "raw" / f"{rid}@{digest[:12]}.json").write_bytes(raw)
            name = f"{rid}@{digest[:12]}.json"
            (out / "forecasts" / name).write_text(json.dumps(conv))
            rows.append({"id": rid, "file": f"forecasts/{name}", "commit": commit, "sha256": digest, "raw_file": f"raw/{name}", "repo_path": path,
                         "source": f"forecast-ops {a.ref} {path} (research preview, converted)"})
    (out / "grid.json").write_text(json.dumps({"coordinates": g["coordinates"]}))
    (out / "display-mask.json").write_text(json.dumps({"rule": "CONUS 'supported' flag false (beyond 25 miles of US land)",
                                                        "hidden": sorted(unsupported)}))
    sc = json.loads(git("show", f"{a.climatology_ref}:research/severe/conus-v1/calibration-study/scorecard.json"))
    assert sc["product"] == f"day{a.day}_{a.hazard}"
    clim = {sc["product"]: sc["primary"]["national"]["climatology_rate"]}
    return rows, clim, {"fixture": None, "kind": "research_replay", "climatology_source": f"{a.climatology_ref} research/severe/conus-v1/calibration-study/scorecard.json primary.national.climatology_rate (2022-23)",
                        "grid_source_sha256": hashlib.sha256(git("show", f"{a.ref}:assets/severe-conus/grid.json")).hexdigest()}


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--ref", default="origin/main")
    ap.add_argument("--day", type=int, default=2, choices=(1, 2))
    ap.add_argument("--hazard", default="wind")
    ap.add_argument("--output", required=True, type=Path)
    ap.add_argument("--no-download", action="store_true")
    ap.add_argument("--source", default="daily", choices=("daily", "conus"),
                    help="daily: assets/severe-daily (issued production); conus: assets/severe-conus research preview (scored as research replay)")
    ap.add_argument("--climatology-ref", default=None, help="conus: ref holding research/severe/conus-v1/calibration-study/scorecard.json")
    a = ap.parse_args()
    out = a.output
    for sub in ("forecasts", "reports", "outlooks"):
        (out / sub).mkdir(parents=True, exist_ok=True)
    rel = f"assets/severe-daily/day{a.day}.json"
    rows, seen = [], set()
    if a.source == "conus":
        rows, clim, extra = conus(a, out)
    for commit in ([] if a.source == "conus" else git("log", "--format=%H", "--reverse", a.ref, "--", rel).decode().split()):
        try:
            raw = git("show", f"{commit}:{rel}")
            fc = json.loads(raw)
        except (subprocess.CalledProcessError, ValueError):
            continue
        rid, digest = fc.get("id"), hashlib.sha256(raw).hexdigest()
        if not rid or (rid, digest) in seen:
            continue
        seen.add((rid, digest))  # a run republished with new content keeps every version (rules v2 picks one)
        name = f"{rid}@{digest[:12]}.json"
        (out / "forecasts" / name).write_bytes(raw)
        rows.append({"id": rid, "file": f"forecasts/{name}", "commit": commit, "sha256": digest, "repo_path": rel,
                     "source": f"forecast-ops {a.ref} {rel} as committed by the daily publisher"})
    if a.source == "daily":
        for name in ("grid.json", "display-mask.json"):
            (out / name).write_bytes(git("show", f"{a.ref}:assets/severe-daily/{name}"))
        scores = json.loads(git("show", f"{a.ref}:research/severe/baseline-v07/development-scores.json"))
        clim, extra = {k: v["training_climatology"]["mean_probability"] for k, v in scores["products"].items()}, {}
    retrieval = {}
    rpath = out / "reports/retrieval.json"
    if rpath.exists():
        retrieval = json.loads(rpath.read_text())
    if not a.no_download:
        for r in {x["id"]: x for x in rows}.values():
            fc = json.loads((out / r["file"]).read_text())
            vs, init = datetime.fromisoformat(fc["valid_start"]), datetime.fromisoformat(fc["model_init_time"])
            if datetime.now(timezone.utc) < datetime.fromisoformat(fc["valid_end"]) + timedelta(hours=12):
                continue
            name = f"{vs:%y%m%d}_rpts_filtered.csv"
            if not (retrieval.get(name, {}).get("http_status") == 200 and (out / "reports" / name).exists()):
                retrieval[name] = fetch(REPORTS.format(d=vs), out / "reports" / name)
            # Day 1: SPC's 06Z issuance is archived as _1200 (valid 12Z); Day 2: 0600 (daylight) or 0700 (standard), and 1730
            for t in OUTLOOK_TIMES[a.day]:
                for h in OUTLOOK_HAZARDS:
                    url = OUTLOOK.format(d=init, n=a.day, t=t, h=h)
                    dest = out / "outlooks" / url.rsplit("/", 1)[1]
                    if retrieval.get(dest.name, {}).get("http_status") == 200 and dest.exists():
                        continue
                    res = fetch(url, dest)
                    if res["http_status"] != 200 and dest.exists():
                        dest.unlink()
                    retrieval[dest.name] = res
    rpath.write_text(json.dumps(retrieval, indent=1) + "\n")
    (out / "manifest.json").write_text(json.dumps({"ref": a.ref, "ref_commit": git("rev-parse", a.ref).decode().strip(),
                                                    "grid": "grid.json", "mask": "display-mask.json", "climatology": clim,
                                                    "rows": rows, **extra}, indent=1) + "\n")
    print(f"{len(rows)} forecasts; {sum(1 for v in retrieval.values() if v.get('http_status') == 200)} files retrieved")


if __name__ == "__main__":
    main()
