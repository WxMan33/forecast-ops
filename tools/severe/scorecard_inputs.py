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


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--ref", default="origin/main")
    ap.add_argument("--day", type=int, default=2, choices=(1, 2))
    ap.add_argument("--hazard", default="wind")
    ap.add_argument("--output", required=True, type=Path)
    ap.add_argument("--no-download", action="store_true")
    a = ap.parse_args()
    out = a.output
    for sub in ("forecasts", "reports", "outlooks"):
        (out / sub).mkdir(parents=True, exist_ok=True)
    rel = f"assets/severe-daily/day{a.day}.json"
    rows, seen = [], set()
    for commit in git("log", "--format=%H", "--reverse", a.ref, "--", rel).decode().split():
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
        rows.append({"id": rid, "file": f"forecasts/{name}", "commit": commit, "sha256": digest,
                     "source": f"forecast-ops {a.ref} {rel} as committed by the daily publisher"})
    for name in ("grid.json", "display-mask.json"):
        (out / name).write_bytes(git("show", f"{a.ref}:assets/severe-daily/{name}"))
    scores = json.loads(git("show", f"{a.ref}:research/severe/baseline-v07/development-scores.json"))
    clim = {k: v["training_climatology"]["mean_probability"] for k, v in scores["products"].items()}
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
            retrieval[name] = fetch(REPORTS.format(d=vs), out / "reports" / name)
            for t in ("0600", "0700", "1730"):
                url = OUTLOOK.format(d=init, n=a.day, t=t, h=a.hazard)
                dest = out / "outlooks" / url.rsplit("/", 1)[1]
                res = fetch(url, dest)
                if res["http_status"] != 200 and dest.exists():
                    dest.unlink()
                retrieval[dest.name] = res
    rpath.write_text(json.dumps(retrieval, indent=1) + "\n")
    (out / "manifest.json").write_text(json.dumps({"ref": a.ref, "ref_commit": git("rev-parse", a.ref).decode().strip(),
                                                    "grid": "grid.json", "mask": "display-mask.json", "climatology": clim,
                                                    "rows": rows}, indent=1) + "\n")
    print(f"{len(rows)} forecasts; {sum(1 for v in retrieval.values() if v.get('http_status') == 200)} files retrieved")


if __name__ == "__main__":
    main()
