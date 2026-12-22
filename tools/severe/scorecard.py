#!/usr/bin/env python3
"""Weekly NadoCast scorecard from frozen, as-issued forecasts and SPC preliminary reports.

Rules: docs/severe-scorecard-rules-v1.md (fixed before scoring) and -v2.md (proposed; the default here).
A v2 report carries the v1 overall line as a labelled sensitivity. Offline: reads an
inputs directory prepared by tools/severe/scorecard_inputs.py (or a synthetic test fixture):

  inputs/manifest.json            {"rows": [{"id", "file", "commit", ...}], "grid", "mask", "climatology"}
  inputs/forecasts/<id>.json      forecast files exactly as published
  inputs/reports/YYMMDD_rpts_filtered.csv and inputs/reports/retrieval.json
  inputs/outlooks/day2otlk_YYYYMMDD_HHMM_<hazard>.nolyr.geojson (optional comparator)

Unavailable report files are listed and never scored as zero-event days.
"""
import argparse
import hashlib
import json
import random
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.severe.verify_daily import HAZARDS, parse_spc, score  # noqa: E402

RULES = {"v1": "scorecard-rules-v1", "v2": "scorecard-rules-v2"}
BINS = [(0.0, 0.02), (0.02, 0.05), (0.05, 0.15), (0.15, 0.30), (0.30, 1.0000001)]
OUTSIDE = 0.02
REGIONS = {"SW": lambda lon, lat: lon < -87.5 and lat < 37.5, "SE": lambda lon, lat: lon >= -87.5 and lat < 37.5,
           "NW": lambda lon, lat: lon < -87.5 and lat >= 37.5, "NE": lambda lon, lat: lon >= -87.5 and lat >= 37.5}
SCOREABLE_AFTER = timedelta(hours=12)
BOOT, SEED = 10000, 20261222


def sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def iso(text):
    return datetime.fromisoformat(text.replace("Z", "+00:00"))


def report_status(path, retrieval, valid_end, now):
    """'ok', 'pending' or 'unavailable' for one SPC filtered report file."""
    if now < valid_end + SCOREABLE_AFTER:
        return "pending", "the window ended less than 12 h ago (or has not ended)"
    meta = retrieval.get(path.name)
    if not path.exists() or not meta or meta.get("http_status") != 200:
        return "unavailable", "report file not retrieved (HTTP %s)" % (meta or {}).get("http_status")
    if iso(meta["retrieved_at"]) < valid_end + SCOREABLE_AFTER:
        return "pending", "retrieved less than 12 h after the window ended"
    headers = [line.split(",")[1] for line in path.read_text(encoding="utf-8-sig").splitlines() if line.startswith("Time,")]
    if headers != ["F_Scale", "Speed", "Size"]:
        return "unavailable", "not the three-section SPC filtered CSV"
    return "ok", None


def in_ring(lon, lat, ring):
    inside, j = False, len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][:2]
        xj, yj = ring[j][:2]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def polygons(geom):
    if geom["type"] == "Polygon":
        yield geom["coordinates"]
    elif geom["type"] == "MultiPolygon":
        yield from geom["coordinates"]
    elif geom["type"] == "GeometryCollection":
        for g in geom["geometries"]:
            yield from polygons(g)


def is_probability_label(label):
    try:
        return 0 < float(str(label)) < 1
    except ValueError:
        return False


NONCONVECTIVE = re.compile(r"non[- ]?(thunderstorm|tstm|convective)", re.I)
CORRECTION = re.compile(r"corrects? previous non[- ]?(thunderstorm|tstm|convective)", re.I)


def is_nonconvective(remarks):
    """Remarks say the report was not a thunderstorm. 'Corrects previous non-tstm ... report' is a correction
    TO thunderstorm wind (100 such rows in 2022-23, none the other way), so that phrase is ignored."""
    return bool(NONCONVECTIVE.search(CORRECTION.sub("", remarks or "")))
OUTLOOK_CODE = {"wind": "wind", "tornado": "torn", "hail": "hail"}
PRIMARY_TIMES = {1: ("1200",), 2: ("0600", "0700")}  # issued before the model run was prepared
LATE_TIMES = {1: (), 2: ("1730",)}  # issued after it (context only)


def apply_rules(reports, rules):
    """Rules v2 report handling. Returns (reports to score, {reason: count} for those set aside).

    v2: wind reports without a speed count as events (magnitude kept unknown); a measured speed below 50 kt
    does not count (parse_spc already drops it); exact duplicates (hazard, time, lat, lon) collapse to one;
    a row whose remarks say it was not a thunderstorm is set aside. Hail and tornado are unchanged. v1 is as registered.
    """
    if rules != "v2":
        return reports, {}
    seen, kept, dropped = set(), [], {"duplicate": 0, "non_convective": 0}
    for r in reports:
        key = (r["hazard"], r["time_utc"], r["lat"], r["lon"])
        if key in seen:
            dropped["duplicate"] += 1
            continue
        seen.add(key)
        if r["hazard"] == "wind" and is_nonconvective(r.get("comments", "")):
            dropped["non_convective"] += 1
            continue
        kept.append({**r, "magnitude_unknown": False, "counted_with_unknown_magnitude": r["magnitude"] is None} if r["hazard"] == "wind" else r)
    return kept, dropped


def outlook_probabilities(path, grid, valid_start, valid_end, outside=OUTSIDE):
    """Per-point probability from an SPC probabilistic outlook (highest containing DN contour)."""
    data = json.loads(Path(path).read_text())
    shapes = []
    for f in data.get("features", []):
        p = f.get("properties", {})
        if not isinstance(p.get("DN"), (int, float)) or not is_probability_label(p.get("LABEL")):
            continue  # SIGN (hatched), CIG1-3 (conditional intensity) and "Less Than 5%" are not probability contours
        if iso(p["VALID_ISO"]) != valid_start or iso(p["EXPIRE_ISO"]) != valid_end:
            raise ValueError("outlook window does not match the forecast window")
        for poly in polygons(f["geometry"]):
            xs = [c[0] for c in poly[0]]
            ys = [c[1] for c in poly[0]]
            shapes.append((p["DN"] / 100.0, poly, (min(xs), max(xs), min(ys), max(ys))))
    issue = next((f["properties"].get("ISSUE_ISO") for f in data.get("features", [])), None)
    probs = []
    for lon, lat in grid:
        best = None
        for value, poly, (x0, x1, y0, y1) in shapes:
            if (best is None or value > best) and x0 <= lon <= x1 and y0 <= lat <= y1 and in_ring(lon, lat, poly[0]) and not any(in_ring(lon, lat, hole) for hole in poly[1:]):
                best = value
        probs.append(outside if best is None or best <= 0 else best)
    return probs, issue


def calibration(pairs):
    out = []
    for lo, hi in BINS:
        sel = [(p, y) for p, y in pairs if lo <= p < hi]
        out.append({"bin": [lo, min(hi, 1.0)], "points": len(sel),
                    "mean_forecast": sum(p for p, _ in sel) / len(sel) if sel else None,
                    "observed_frequency": sum(y for _, y in sel) / len(sel) if sel else None})
    return out


def brier(pairs):
    return sum((p - y) ** 2 for p, y in pairs) / len(pairs) if pairs else None


def bss(model, ref):
    return None if model is None or not ref else 1 - model / ref


def summarise(rows, key, clim):
    """Pooled scores for rows (each with per-point (forecast, comparator, label, lon, lat) tuples)."""
    pts = [t for r in rows for t in r["_points"]]
    f = [(t[0], t[2]) for t in pts]
    c = [(clim, t[2]) for t in pts]
    out = {"dates": len(rows), "event_dates": sum(1 for r in rows if r["positive_points"]), "points": len(pts),
           "positive_points": sum(t[2] for t in pts), "brier": brier(f), "brier_climatology": brier(c)}
    out["bss_climatology"] = bss(out["brier"], out["brier_climatology"])
    with_spc = [r for r in rows if r.get("_spc")]
    if with_spc:
        sp = [t for r in with_spc for t in r["_points"]]
        out["spc"] = {"dates": len(with_spc), "points": len(sp), "brier_nadocast": brier([(t[0], t[2]) for t in sp]),
                      "brier_spc": brier([(t[1], t[2]) for t in sp]),
                      "brier_spc_outside_zero": brier([(t[3], t[2]) for t in sp])}
        out["spc"]["bss_vs_spc"] = bss(out["spc"]["brier_nadocast"], out["spc"]["brier_spc"])
        out["spc"]["bss_vs_spc_outside_zero"] = bss(out["spc"]["brier_nadocast"], out["spc"]["brier_spc_outside_zero"])
    out["exploratory"] = out["dates"] < 10 or out["event_dates"] < 3
    return out


def bootstrap(rows, clim, spc=False):
    """Date-resampled BSS interval; per-date sums make each replicate cheap (same result as pooling points)."""
    if len(rows) < 2:
        return None
    sums = [(len(r["_points"]), sum((t[0] - t[2]) ** 2 for t in r["_points"]),
             sum(((t[1] if spc else clim) - t[2]) ** 2 for t in r["_points"])) for r in rows]
    rng, vals = random.Random(SEED), []
    for _ in range(BOOT):
        pick = [sums[rng.randrange(len(sums))] for _ in sums]
        n, se_f, se_r = (sum(x[k] for x in pick) for k in range(3))
        if n and se_r:
            vals.append(1 - se_f / se_r)
    vals.sort()
    return {"replicates": len(vals), "p05": vals[int(0.05 * len(vals))], "p50": vals[len(vals) // 2], "p95": vals[int(0.95 * len(vals)) - 1]} if vals else None


def pick_versions(specs, inputs):
    """Rules v2: one version per run id, the last prepared before valid_start; the rest are superseded."""
    by, out, superseded = {}, [], []
    for spec in specs:
        fc = json.loads((inputs / spec["file"]).read_text())
        by.setdefault(fc.get("id"), []).append((fc, spec))
    for rid, vers in by.items():
        before = sorted((v for v in vers if iso(v[0]["prepared_at"]) < iso(v[0]["valid_start"])), key=lambda v: iso(v[0]["prepared_at"]))
        keep = before[-1] if before else vers[-1]
        out.append(keep[1])
        superseded += [{"id": rid, "status": "superseded", "forecast_sha256": sha256(inputs / s["file"]), "model_sha256": f.get("model_sha256"),
                        "prepared_at": f.get("prepared_at"), "model_init_time": f.get("model_init_time"),
                        "valid_start": f.get("valid_start"), "valid_end": f.get("valid_end"), "source_commit": s.get("commit"), "why": "republished before the window; a later version is scored"}
                       for f, s in vers if s is not keep[1]]
    return out, superseded


def run(inputs, hazard="wind", day=2, now=None, rules="v2", with_v1=True, keep_rows=False):
    inputs = Path(inputs)
    now = now or datetime.now(timezone.utc)
    man = json.loads((inputs / "manifest.json").read_text())
    grid = json.loads((inputs / man["grid"]).read_text())["coordinates"]
    hidden = set(json.loads((inputs / man["mask"]).read_text()).get("hidden", []))
    clim = man["climatology"][f"day{day}_{hazard}"]
    retrieval = json.loads((inputs / "reports/retrieval.json").read_text())
    rows = []
    specs, skipped = pick_versions(man["rows"], inputs)
    for spec in specs:
        path = inputs / spec["file"]
        fc = json.loads(path.read_text())
        base = {"id": fc.get("id"), "model_init_time": fc.get("model_init_time"), "prepared_at": fc.get("prepared_at"),
                "valid_start": fc.get("valid_start"), "valid_end": fc.get("valid_end"), "model_sha256": fc.get("model_sha256"),
                "forecast_sha256": sha256(path), "source_commit": spec.get("commit"), "source": spec.get("source")}
        if fc.get("day") != day:
            continue
        vs, ve = iso(fc["valid_start"]), iso(fc["valid_end"])
        if not fc.get("available_before_target_start") or iso(fc["prepared_at"]) >= vs:
            skipped.append({**base, "status": "ineligible", "why": "not prepared before the window"})
            continue
        rfile = inputs / "reports" / f"{vs:%y%m%d}_rpts_filtered.csv"
        status, why = report_status(rfile, retrieval, ve, now)
        if status != "ok":
            skipped.append({**base, "status": status, "why": why, "report_file": rfile.name})
            continue
        reports, set_aside = apply_rules(parse_spc(rfile, vs, ve), rules)
        result, _, nb = score(fc, grid, reports, hidden)
        labels = {i: f["properties"]["observed_report_neighborhood"] for i, f in enumerate(nb[hazard]["features"])}
        kept = [i for i in range(len(grid)) if i not in hidden]
        lab = dict(zip(kept, [labels[n] for n in range(len(kept))]))
        spc_probs = spc_zero = issue = None
        init = iso(fc["model_init_time"])
        cands = sorted((inputs / "outlooks").glob(f"day{day}otlk_{init:%Y%m%d}_*_{OUTLOOK_CODE[hazard]}.nolyr.geojson")) if (inputs / "outlooks").exists() else []
        primary = next((c for c in cands if c.name.split("_")[2] in PRIMARY_TIMES[day]), None)
        late = next((c for c in cands if c.name.split("_")[2] in LATE_TIMES[day]), None)
        spc_err = late_probs = late_issue = late_err = None
        if primary:
            try:
                spc_probs, issue = outlook_probabilities(primary, grid, vs, ve)
                spc_zero, _ = outlook_probabilities(primary, grid, vs, ve, outside=0.0)
            except (ValueError, KeyError) as e:
                spc_probs, spc_err = None, str(e)
        if late:
            try:
                late_probs, late_issue = outlook_probabilities(late, grid, vs, ve)
            except (ValueError, KeyError) as e:
                late_probs, late_err = None, str(e)
        p = fc["probabilities"][hazard]
        pts = [(p[i], spc_probs[i] if spc_probs else None, lab[i], spc_zero[i] if spc_zero else None, grid[i][0], grid[i][1],
                late_probs[i] if late_probs else None) for i in kept if lab[i] is not None]
        h = result["hazards"][hazard]
        rows.append({**base, "status": "scored", "truth_version": "preliminary", "report_file": rfile.name,
                     "report_file_sha256": sha256(rfile), "report_retrieved_at": retrieval[rfile.name]["retrieved_at"],
                     "qualifying_reports": result["reports"][hazard]["qualifying_report_count"],
                     "unknown_magnitude_reports": result["reports"][hazard]["unknown_magnitude_report_count"],
                     "points": len(pts), "positive_points": sum(t[2] for t in pts), "excluded_unknown_points": h["excluded_unknown_points"],
                     "brier": brier([(t[0], t[2]) for t in pts]), "mean_probability": sum(t[0] for t in pts) / len(pts),
                     "spc_comparator": {"file": primary.name, "sha256": sha256(primary), "issued": issue,
                                        "brier": brier([(t[1], t[2]) for t in pts])} if spc_probs else ({"unavailable": spc_err or "no outlook file"}),
                     "spc_late_comparator": {"file": late.name, "sha256": sha256(late), "issued": late_issue,
                                             "brier": brier([(t[6], t[2]) for t in pts])} if late_probs else ({"unavailable": late_err or "no outlook file"}),
                     "reports_set_aside": set_aside, "max_forecast": max(p[i] for i in kept),
                     "_points": pts, "_spc": bool(spc_probs), "_late": bool(late_probs), "_reports": reports, "_kept": kept, "_grid_index": [i for i in kept if lab[i] is not None]})
    ids = [r["id"] for r in rows]
    if len(ids) != len(set(ids)):
        raise ValueError("a forecast appears twice")
    report = {"schema_version": 1, "rules": RULES[rules], "hazard": hazard, "day": day,
              "generated_at": now.isoformat().replace("+00:00", "Z"),
              "fixture": man.get("fixture"), "climatology": clim,
              "overall": summarise(rows, None, clim),
              "bss_climatology_interval": bootstrap(rows, clim),
              "bss_vs_spc_interval": bootstrap([r for r in rows if r["_spc"]], clim, spc=True),
              "calibration": {"nadocast": calibration([(t[0], t[2]) for r in rows for t in r["_points"]]),
                              "spc": calibration([(t[1], t[2]) for r in rows if r["_spc"] for t in r["_points"]])},
              "regions": {}, "rows": [{k: v for k, v in r.items() if not k.startswith("_")} for r in rows], "not_scored": skipped}
    for name, inside in REGIONS.items():
        sub = [{**r, "_points": [t for t in r["_points"] if inside(t[4], t[5])]} for r in rows]
        for r in sub:
            r["positive_points"] = sum(t[2] for t in r["_points"])
        report["regions"][name] = summarise(sub, name, clim)
    if keep_rows:
        report["_rows"] = rows
    if rules == "v2" and with_v1:
        v1 = run(inputs, hazard, day, now, rules="v1", with_v1=False)
        report["v1_sensitivity"] = {"label": "v1 sensitivity: wind reports without a speed excluded (scorecard-rules-v1)",
                                    "overall": v1["overall"], "bss_climatology_interval": v1["bss_climatology_interval"], "bss_vs_spc_interval": v1["bss_vs_spc_interval"]}
    return report


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--inputs", required=True, type=Path)
    ap.add_argument("--hazard", default="wind", choices=HAZARDS)
    ap.add_argument("--day", default=2, type=int, choices=(1, 2))
    ap.add_argument("--output", required=True, type=Path)
    ap.add_argument("--rules", default="v2", choices=("v1", "v2"))
    a = ap.parse_args()
    rep = run(a.inputs, a.hazard, a.day, rules=a.rules)
    a.output.write_text(json.dumps(rep, indent=1, allow_nan=False) + "\n")
    print(json.dumps({k: rep.get(k) for k in ("rules", "hazard", "day", "overall", "bss_climatology_interval", "bss_vs_spc_interval", "v1_sensitivity")}, indent=1))


if __name__ == "__main__":
    main()
