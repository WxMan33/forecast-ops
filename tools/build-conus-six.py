#!/usr/bin/env python3
"""Build the six-product CONUS replay feed (research only) for the CONUS Severe preview.

Input: one or more offline replay files written by `tools/severe/conus_preview_build.py replay-products`
(status "offline_conus_research_replay", operational_forecast_eligible false, Day 1 + Day 2 windows, each
with tornado / wind / hail probabilities on the 40,311-sample CONUS grid, null where unsupported).

Output, alongside (never inside) the published Day 2 wind feed in assets/severe-conus/:
  assets/severe-conus-six/index.json                    cases, products, sha256 of every product file,
                                                         a reference to the shared grid, the freshness rule
  assets/severe-conus-six/<issue-date>-day<D>-<hazard>.json   one file per case x product (values only)

The grid is NOT copied: every product points at assets/severe-conus/grid.json (sha256 recorded). The builder
refuses to write unless each input's coordinates match that grid to 1e-5 deg (the grid is rounded to 5 dp),
its supported mask matches exactly, values are null exactly where unsupported and in [0, 1] elsewhere, and
the issue date is in 2024. Values are copied unchanged (already rounded to 6 dp by the exporter).

Usage: python3 tools/build-conus-six.py RUN.json [RUN.json ...]
Then:  python3 tools/build-conus-display.py --six   (prebuilt contours for every case x product)"""
import hashlib, json, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FEED, OUT = ROOT / "assets/severe-conus", ROOT / "assets/severe-conus-six"
HAZARDS = ("tornado", "wind", "hail")
DEFINITIONS = {
    "tornado": "Probability of a tornado report within 25 miles of the sampled grid center during the 24-hour valid window (12Z-12Z)",
    "wind": "Probability of a thunderstorm wind report of at least 50 kt within 25 miles of the sampled grid center during the 24-hour valid window (12Z-12Z)",
    "hail": "Probability of a hail report of at least 1 inch within 25 miles of the sampled grid center during the 24-hour valid window (12Z-12Z)",
}
WINDOW_KEYS = ("model", "feature_schema", "timing_protocol", "model_init_time", "assumed_issuance_time",
               "release_lag_assumption_hours", "historical_public_availability_verified", "valid_start", "valid_end",
               "radius_km", "window_hours", "first_forecast_hour", "last_forecast_hour")
sha = lambda b: hashlib.sha256(b).hexdigest()
dump = lambda o: json.dumps(o, separators=(",", ":")).encode()


def fail(msg):
    raise SystemExit("refusing to write: " + msg)


def main(paths):
    index = json.loads((FEED / "index.json").read_text())
    grid_bytes = (FEED / index["grid"]["file"]).read_bytes()
    if sha(grid_bytes) != index["grid"]["sha256"]:
        fail("published grid.json does not match its recorded sha256")
    grid = json.loads(grid_bytes)
    coords, supported = grid["coordinates"], [bool(x) for x in grid["supported"]]
    OUT.mkdir(exist_ok=True)
    cases, model_sha = [], None
    for p in sorted(paths, key=lambda q: json.loads(Path(q).read_text())["issue_date"]):
        raw = Path(p).read_bytes(); d = json.loads(raw)
        issue = d.get("issue_date", "")
        if d.get("schema_version") != 1 or d.get("status") != "offline_conus_research_replay" or d.get("operational_forecast_eligible") is not False:
            fail(f"{p}: not an offline research replay")
        if not issue.startswith("2024-") or len(issue) != 10:
            fail(f"{p}: six-product replays must be 2024 cases")
        if model_sha is None:
            model_sha = d["model_sha256"]
        if d["model_sha256"] != model_sha or d["model_sha256"] != index["model"]["sha256"]:
            fail(f"{p}: model sha256 differs from the frozen CONUS model recorded in assets/severe-conus/index.json")
        if len(d["coordinates"]) != len(coords) or max(max(abs(a[0] - b[0]), abs(a[1] - b[1])) for a, b in zip(d["coordinates"], coords)) > 1e-5:
            fail(f"{p}: coordinates differ from assets/severe-conus/grid.json")
        if [bool(x) for x in d["supported"]] != supported:
            fail(f"{p}: supported mask differs from the published grid")
        if sorted(w["day"] for w in d["windows"]) != [1, 2]:
            fail(f"{p}: expected exactly Day 1 and Day 2 windows")
        cid = "six-" + issue
        products = {}
        for w in sorted(d["windows"], key=lambda w: w["day"]):
            if set(w["probabilities"]) != set(HAZARDS):
                fail(f"{p} day {w['day']}: expected tornado, wind and hail")
            for hz in HAZARDS:
                v = w["probabilities"][hz]
                if len(v) != len(coords) or any((x is None) != (not s) for x, s in zip(v, supported)):
                    fail(f"{p} day {w['day']} {hz}: values must be null exactly where unsupported")
                if any(x is not None and not (0 <= x <= 1) for x in v):
                    fail(f"{p} day {w['day']} {hz}: probability outside [0, 1]")
                key = f"day{w['day']}-{hz}"
                body = {"id": f"{cid}:{key}", "case_id": cid, "product": key, "day": w["day"], "hazard": hz,
                        "issue_date": issue, "status": "offline_conus_research_replay", "operational_forecast_eligible": False,
                        "definition": DEFINITIONS[hz], "model_sha256": d["model_sha256"],
                        "predictor_artifact_sha256": d["predictor_artifact_sha256"],
                        "grid": {"file": "../severe-conus/" + index["grid"]["file"], "sha256": index["grid"]["sha256"]},
                        **{k: w[k] for k in WINDOW_KEYS if k in w}, "probabilities": {hz: v}}
                blob = dump(body)
                name = f"{issue}-{key}.json"
                (OUT / name).write_bytes(blob)
                vals = [x for x in v if x is not None]
                products[key] = {"file": name, "sha256": sha(blob), "bytes": len(blob), "day": w["day"], "hazard": hz,
                                 "model_init_time": w["model_init_time"], "valid_start": w["valid_start"], "valid_end": w["valid_end"],
                                 "first_forecast_hour": w.get("first_forecast_hour"), "last_forecast_hour": w.get("last_forecast_hour"),
                                 "historical_public_availability_verified": w.get("historical_public_availability_verified"),
                                 "model_sha256": d["model_sha256"], "max": max(vals), "supported": len(vals)}
                print(cid, key, len(blob), "bytes", flush=True)
        label = __import__("datetime").date.fromisoformat(issue).strftime("%b %-d, %Y")
        cases.append({"id": cid, "kind": "replay", "case_type": "six_products", "label": "Six products · " + label,
                      "description": f"Archived {label} case: all six frozen CONUS candidates (Day 1 and Day 2; tornado, damaging wind, severe hail). Research only, not a forecast.",
                      "issue_date": issue, "source": {"file": Path(p).name, "sha256": sha(raw), "predictor_artifact_sha256": d["predictor_artifact_sha256"]},
                      "reports": {"status": "not_included", "note": "Storm reports are not included for this replay. That does not mean no storms were reported."},
                      "products": products})
    out = {"schema_version": 1, "status": "research_replay", "operational_forecast_eligible": False,
           "description": "Six-product CONUS replays (research only). Separate from the published Day 2 wind feed in assets/severe-conus/, which is unchanged.",
           "model": {"name": index["model"]["name"], "file": index["model"]["file"], "sha256": model_sha, "arm": "conus_gbt"},
           "grid": {"file": "../severe-conus/" + index["grid"]["file"], "sha256": index["grid"]["sha256"], "samples": len(coords), "supported": sum(supported)},
           "definitions": DEFINITIONS,
           "freshness": {"replay": "No clock expiry: a replay describes a fixed 2024 window. A replay product is STALE when its prebuilt display geometry was built from a different product file (manifest case_sha256 differs from the product sha256, or the geometry file fails its own sha256), or when its model sha256 differs from this index's model sha256.",
                         "current": "The saved current forecast (assets/severe-conus/) is STALE once its valid_end has passed."},
           "display": {"manifest": "../severe-conus-six-display/manifest.json"},
           "cases": cases}
    (OUT / "index.json").write_text(json.dumps(out, indent=1) + "\n")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    main(sys.argv[1:])
