#!/usr/bin/env python3
"""Build the severe-verification-v1 data set (index plus per-case files) for the Forecast verification page.

Offline: reads input directories prepared by tools/severe/scorecard_inputs.py and the SPC-report climatology
from tools/severe/spc_climatology.py, scores every cohort with tools/severe/scorecard.py, and writes

  <output>/index.json                      cohorts, metrics, comparators, per-case additive terms
  <output>/cases/<cohort>/<run_id>.json    as-issued file reference, time-matched reports, metrics
  <output>/outlooks/<file>                 SPC outlook GeoJSON exactly as retrieved (referenced by sha256)

Pending, unavailable, superseded and ineligible cases are listed with a reason and never scored. All report
data are SPC preliminary; every number is labelled preliminary.
"""
import argparse
import csv
import hashlib
import json
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from tools.severe.scorecard import BINS, is_nonconvective, iso, run  # noqa: E402
from tools.severe.scorecard_inputs import REPORTS  # noqa: E402
from tools.severe.verify_daily import storm_day_time  # noqa: E402

SCHEMA = "severe-verification-v1"
BOOT, SEED = 10000, 20261222
REGIONS = {"all": lambda lon, lat: True,
           "sw": lambda lon, lat: lon < -87.5 and lat < 37.5, "se": lambda lon, lat: lon >= -87.5 and lat < 37.5,
           "nw": lambda lon, lat: lon < -87.5 and lat >= 37.5, "ne": lambda lon, lat: lon >= -87.5 and lat >= 37.5}
REGION_LABELS = {"all": "Whole area", "sw": "Southwest (west of 87.5W, south of 37.5N)", "se": "Southeast (east of 87.5W, south of 37.5N)",
                 "nw": "Northwest (west of 87.5W, north of 37.5N)", "ne": "Northeast (east of 87.5W, north of 37.5N)"}
RULES = {
    "scorecard-rules-v2": {
        "path": "docs/severe-scorecard-rules-v2.md",
        "summary": "Primary (proposed, local). Every SPC filtered thunderstorm wind report counts, with or without a speed; the magnitude stays unknown.",
        "wind_event": "Any thunderstorm wind report in the SPC filtered file within 25 mi and the 12Z-12Z window. Unknown speed counts (kept as unknown, never as a measured 50 kt). A measured or estimated speed below 50 kt does not count. Exact duplicates collapse; remarks saying not a thunderstorm are set aside.",
        "hail_event": "Hail of at least 1.00 in within 25 mi; points near an unknown-size report only are not scored (unchanged).",
        "tornado_event": "Any tornado report within 25 mi (unchanged)."},
    "scorecard-rules-v1": {
        "path": "docs/severe-scorecard-rules-v1.md",
        "summary": "As registered before scoring. Sensitivity: only wind reports with a speed of at least 50 kt count.",
        "wind_event": "Wind report with a speed of at least 50 kt within 25 mi; points near unknown-speed reports only are not scored.",
        "hail_event": "Hail of at least 1.00 in within 25 mi; points near an unknown-size report only are not scored.",
        "tornado_event": "Any tornado report within 25 mi."},
}
CLIM_DEF = {("wind", "v2"): "wind_v2", ("wind", "v1"): "wind_v1", ("tornado", "v2"): "tornado", ("hail", "v2"): "hail"}
SPC_ID = {1: ("spc-0600", "SPC Day 1 06Z outlook"), 2: ("spc-0700", "SPC Day 2 07Z outlook")}
PRODUCT = {
    "regional-v07": {"kind": "issued", "kind_label": "Issued research feed: published before each window (preliminary reports)",
                     "model_version": "v0.7", "grid_path": "assets/severe-daily/grid.json", "mask_path": "assets/severe-daily/display-mask.json",
                     "converted": False, "region": "regional-box"},
    "conus-a9ff6aa7": {"kind": "replay", "kind_label": "Research replay of the CONUS preview: never issued (preliminary reports)",
                       "model_version": "CONUS candidate a9ff6aa7", "grid_path": "assets/severe-conus/grid.json", "mask_path": None,
                       "converted": True, "region": "conus"},
}


def git(*args):
    return subprocess.run(["git", "-C", str(ROOT), *args], check=True, capture_output=True).stdout


def zulu(dt):
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def classify_rows(path, vs, ve, hazard, rules):
    """Every row of the hazard's section, with in_window, counts_as_event and the reason (same rules as scoring)."""
    section = {"tornado": "F_Scale", "wind": "Speed", "hail": "Size"}[hazard]
    out, cur, seen = [], None, set()
    for n, row in enumerate(csv.reader(path.read_text(encoding="utf-8-sig").splitlines()), 1):
        if not row:
            continue
        if row[0] == "Time" and len(row) > 1:
            cur = row[1]
            continue
        if cur != section or len(row) < 7:
            continue
        rec = {"hazard": hazard, "time": None, "lat": None, "lon": None, "magnitude": None, "magnitude_unit": None,
               "magnitude_known": False, "in_window": False, "counts_as_event": False, "why": "", "source_row": n,
               "location": f"{row[2]}, {row[3]} {row[4]}".strip(", ")}
        try:
            t = storm_day_time(vs.date().isoformat(), row[0])
            rec.update(time=zulu(t), lat=float(row[5]), lon=float(row[6]))
        except (ValueError, TypeError):
            rec["why"] = "time or position could not be read"
            out.append(rec)
            continue
        rec["in_window"] = vs <= t < ve
        raw = row[1].strip().upper()
        if hazard != "tornado" and raw not in ("", "UNK"):
            try:
                v = float(raw)
                rec.update(magnitude=v / 100 if hazard == "hail" else v, magnitude_unit="in" if hazard == "hail" else "mph", magnitude_known=True)
            except ValueError:
                pass
        if hazard == "tornado":
            rec["magnitude"], rec["magnitude_unit"], rec["magnitude_known"] = (row[1] if raw not in ("", "UNK") else None), "EF", raw not in ("", "UNK")
        key = (rec["time"], rec["lat"], rec["lon"])
        comments = ",".join(row[7:])
        if not rec["in_window"]:
            rec["why"] = "outside the 12Z-12Z window"
        elif rules == "v2" and key in seen:
            rec["why"] = "duplicate of an earlier row (rules v2)"
        elif hazard == "tornado":
            rec["counts_as_event"], rec["why"] = True, "tornado report"
        elif hazard == "hail":
            if not rec["magnitude_known"]:
                rec["why"] = "unknown size: nearby points not scored"
            elif rec["magnitude"] >= 1.0:
                rec["counts_as_event"], rec["why"] = True, "hail at least 1.00 in"
            else:
                rec["why"] = "hail below 1.00 in"
        else:
            if rules == "v2" and is_nonconvective(comments):
                rec["why"] = "remarks say not a thunderstorm (rules v2: set aside)"
            elif not rec["magnitude_known"]:
                if rules == "v2":
                    rec["counts_as_event"], rec["why"] = True, "unknown speed (damage or estimate): counts under rules v2; magnitude stays unknown"
                else:
                    rec["why"] = "unknown speed: nearby points not scored (rules v1)"
            elif rec["magnitude"] * 0.868976 >= 50:
                rec["counts_as_event"], rec["why"] = True, "speed at least 50 kt"
            else:
                rec["why"] = "speed below 50 kt: does not count"
        if rec["in_window"]:
            seen.add(key)
        out.append(rec)
    return out


def case_terms(row, clim, clim_season):
    """Additive per-region terms for one scored case. Point tuple: (p, spc, y, spc0, lon, lat, late)."""
    terms = {}
    for name, inside in REGIONS.items():
        pts = [t for t in row["_points"] if inside(t[4], t[5])]
        bins = []
        for lo, hi in BINS:
            sel = [t for t in pts if lo <= t[0] < hi]
            bins.append({"n": len(sel), "sum_forecast": sum(t[0] for t in sel), "events": sum(t[2] for t in sel)})
        terms[name] = {
            "n_points": len(pts), "sum_forecast": sum(t[0] for t in pts), "events": sum(t[2] for t in pts),
            "brier_sum": sum((t[0] - t[2]) ** 2 for t in pts),
            "brier_clim_sum": sum((clim - t[2]) ** 2 for t in pts),
            "brier_clim_season_sum": sum((clim_season - t[2]) ** 2 for t in pts),
            "comparators": {"spc-primary": {"brier_sum": sum((t[1] - t[2]) ** 2 for t in pts)} if row["_spc"] else None,
                            "spc-primary-outside0": {"brier_sum": sum((t[3] - t[2]) ** 2 for t in pts)} if row["_spc"] else None,
                            "spc-1730": {"brier_sum": sum((t[6] - t[2]) ** 2 for t in pts)} if row["_late"] else None},
            "bins": bins}
    return terms


def paired(per_date, rng_seed=SEED):
    """per_date: array of (n, se_model, se_comparator). Point values and 2.5-97.5% whole-date bootstrap."""
    a = np.asarray(per_date, float)
    if len(a) == 0:
        return None
    n, sm, sc = a.sum(0)
    out = {"paired_dates": len(a), "brier_model": sm / n, "brier_comparator": sc / n, "diff": (sm - sc) / n,
           "bss": 1 - sm / sc if sc else None, "diff_ci95": None, "bss_ci95": None}
    if len(a) >= 2:
        idx = np.random.default_rng(rng_seed).integers(0, len(a), (BOOT, len(a)))
        s = a[idx].sum(1)
        diff = (s[:, 1] - s[:, 2]) / s[:, 0]
        ok = s[:, 2] > 0
        b = 1 - s[ok, 1] / s[ok, 2]
        out["diff_ci95"] = [float(np.quantile(diff, 0.025)), float(np.quantile(diff, 0.975))]
        out["bss_ci95"] = [float(np.quantile(b, 0.025)), float(np.quantile(b, 0.975))] if ok.any() else None
    return out


def metrics(cases, region="all"):
    t = [c["terms"][region] for c in cases]
    n = sum(x["n_points"] for x in t)
    if not n:
        return None
    ev = sum(x["events"] for x in t)
    m = {"n_dates": len(t), "event_dates": sum(1 for x in t if x["events"]), "n_points": n, "events": ev,
         "brier": sum(x["brier_sum"] for x in t) / n, "mean_forecast": sum(x["sum_forecast"] for x in t) / n,
         "observed_rate": ev / n}
    cs = sum(x["brier_clim_sum"] for x in t)
    m["bss_vs_clim"] = 1 - m["brier"] * n / cs if cs else None
    p = paired([(x["n_points"], x["brier_sum"], x["brier_clim_sum"]) for x in t])
    m["bss_ci95"] = p["bss_ci95"] if p else None
    m["forecast_to_observed"] = m["mean_forecast"] / m["observed_rate"] if ev else None
    ratio = m["forecast_to_observed"]
    m["tendency"] = None if ratio is None else "high" if ratio > 1.25 else "low" if ratio < 0.8 else "about right"
    m["low_sample"] = m["n_dates"] < 10 or m["event_dates"] < 3
    return m


def build_cohort(spec, inputs, clim_doc, now, out_dir, outlooks_out, scorer_commit):
    ps, day, hazard, rules = spec["product_set"], spec["day"], spec["hazard"], spec["rules"]
    prod = PRODUCT[ps]
    cid = f"{ps}-d{day}-{hazard}-{rules}"
    rules_version = f"scorecard-rules-{rules}"
    grid_name = "regional" if ps.startswith("regional") else "conus"
    cdef = CLIM_DEF[(hazard, rules)]
    cg = clim_doc["grids"][grid_name]
    clim, clim_season = cg["annual"][cdef]["rate"], cg["nov_dec"][cdef]["rate"]
    rep = run(inputs, hazard, day, now, rules=rules, with_v1=False, keep_rows=True)
    man = json.loads((inputs / "manifest.json").read_text())
    by_file = {r["sha256"]: r for r in man["rows"]}
    retrieval = json.loads((inputs / "reports/retrieval.json").read_text())
    ref_commit = man["ref_commit"]
    grid_sha = hashlib.sha256(git("show", f"{ref_commit}:{prod['grid_path']}")).hexdigest()
    mask_sha = hashlib.sha256(git("show", f"{ref_commit}:{prod['mask_path']}")).hexdigest() if prod["mask_path"] else None
    spc_id, spc_label = SPC_ID[day]
    cases, details = [], {}
    for row in rep["_rows"]:
        mrow = next(r for r in man["rows"] if r["commit"] == row["source_commit"] and r["id"] == row["id"])
        if hashlib.sha256(git("show", f"{mrow['commit']}:{prod['grid_path']}")).hexdigest() != grid_sha:
            raise SystemExit(f"{row['id']}: grid at the publishing commit differs from the scoring grid")
        vs, ve = iso(row["valid_start"]), iso(row["valid_end"])
        rfile = inputs / "reports" / row["report_file"]
        recs = classify_rows(rfile, vs, ve, hazard, rules)
        counted = sum(r["counts_as_event"] for r in recs)
        scored_reports = [r for r in row["_reports"] if r["hazard"] == hazard and not r["magnitude_unknown"]]
        if counted != len(scored_reports):
            raise SystemExit(f"{cid} {row['id']}: case report classification ({counted}) disagrees with scoring ({len(scored_reports)})")
        terms = case_terms(row, clim, clim_season)
        known = sum(1 for r in recs if r["in_window"] and r["magnitude_known"])
        unknown = sum(1 for r in recs if r["in_window"] and not r["magnitude_known"])
        excl = {"sub_threshold": sum(1 for r in recs if "below" in r["why"]),
                "non_convective": row["reports_set_aside"].get("non_convective", 0),
                "duplicate": row["reports_set_aside"].get("duplicate", 0),
                "unknown_not_scored": sum(1 for r in recs if "not scored" in r["why"])}
        ev_pts = [t for t in row["_points"] if t[2]]
        outlooks = []
        for cmp_id, key in ((spc_id, "spc_comparator"), ("spc-1730", "spc_late_comparator")):
            c = row[key]
            if "file" in c:
                shutil.copyfile(inputs / "outlooks" / c["file"], outlooks_out / c["file"])
                outlooks.append({"id": cmp_id, "path": f"outlooks/{c['file']}", "url": retrieval[c["file"]]["url"],
                                 "sha256": c["sha256"], "issued_at": c["issued"], "retrieved_at": retrieval[c["file"]]["retrieved_at"]})
        detail_rel = f"cases/{cid}/{row['id']}.json"
        case = {"run_id": row["id"], "rules_version": rules_version, "init": row["model_init_time"], "valid_start": row["valid_start"],
                "valid_end": row["valid_end"], "published": row["prepared_at"], "status": "scored", "reason": None,
                "reports": {"url": retrieval[row["report_file"]]["url"], "sha256": row["report_file_sha256"], "fetched_at": row["report_retrieved_at"],
                            "count": known + unknown, "known_magnitude": known, "unknown_magnitude": unknown, "counted": counted, "excluded": excl},
                "brier": row["brier"], "max_forecast": row["max_forecast"], "hit_any": any(t[0] >= 0.05 for t in ev_pts),
                "detail": detail_rel, "terms": terms}
        cases.append(case)
        details[detail_rel] = {
            "schema": SCHEMA, "run_id": row["id"], "cohort": cid, "rules_version": rules_version, "kind": prod["kind"], "preliminary": True,
            "valid_start": row["valid_start"], "valid_end": row["valid_end"], "init": row["model_init_time"], "published": row["prepared_at"],
            "model": {"version": prod["model_version"], "sha256": row["model_sha256"]},
            "forecast_ref": {"repo": "WxMan33/forecast-ops", "repo_path": mrow["repo_path"], "commit": mrow["commit"], "sha256": mrow["sha256"],
                             "hazard_key": hazard, "grid_path": prod["grid_path"], "grid_commit": mrow["commit"], "grid_sha256": grid_sha,
                             "mask_path": prod["mask_path"], "mask_commit": ref_commit if prod["mask_path"] else None, "mask_sha256": mask_sha,
                             "mask_note": "Scoring mask (main); the forecast's own commit may predate it" if prod["mask_path"] else "Points with grid 'supported' false are outside coverage and not scored",
                             "converted": prod["converted"]},
            "reports": recs, "spc_outlooks": outlooks,
            "metrics": {"brier": row["brier"], "n_points": row["points"], "events": row["positive_points"],
                        "mean_forecast": row["mean_probability"], "max_forecast": row["max_forecast"],
                        "comparators": {{"spc-primary": spc_id, "spc-primary-outside0": spc_id + "-outside0"}.get(k, k): (v["brier_sum"] / terms["all"]["n_points"] if v else None)
                                        for k, v in terms["all"]["comparators"].items()}}}
    for s in rep["not_scored"]:
        vs = s.get("valid_start")
        cases.append({"run_id": s["id"], "rules_version": rules_version, "init": s.get("model_init_time"), "valid_start": vs, "valid_end": s.get("valid_end"),
                      "published": s.get("prepared_at"), "status": s["status"], "reason": s["why"],
                      "reports": {"url": REPORTS.format(d=iso(vs)) if vs else None} if s["status"] in ("pending", "unavailable") else None,
                      "brier": None, "max_forecast": None, "hit_any": None, "detail": None, "terms": None})
    cases.sort(key=lambda c: (c["valid_start"] or "", c["published"] or ""))
    scored = [c for c in cases if c["status"] == "scored"]
    comparators = []
    for cmp_id, label, key, avail, extra in (
            ("climatology", f"Climatology, SPC reports 2022-23 ({clim:.4f})", "brier_clim_sum", True, None),
            ("climatology-nov-dec", f"Climatology, Nov-Dec 2022-23 only ({clim_season:.4f})", "brier_clim_season_sum", True, None),
            (spc_id, spc_label + " (outside contours = 0.02)", "spc-primary", True, None),
            (spc_id + "-outside0", spc_label + " (sensitivity: outside contours = 0)", "spc-primary-outside0", True, None),
            ("spc-1730", "SPC Day 2 1730Z outlook (issued after the model run)", "spc-1730", False, None)):
        if cmp_id == "spc-1730" and day != 2:
            continue
        rows = []
        for c in scored:
            t = c["terms"]["all"]
            if key.startswith("brier_"):
                rows.append((t["n_points"], t["brier_sum"], t[key]))
            elif t["comparators"][key]:
                rows.append((t["n_points"], t["brier_sum"], t["comparators"][key]["brier_sum"]))
        p = paired(rows)
        comparators.append({"id": cmp_id, "label": label, "available_before_model": avail,
                            "missing_dates": len(scored) - len(rows), **(p or {"paired_dates": 0})})
    for c in scored:  # keep the generic key internal; expose the real id
        for t in c["terms"].values():
            t["comparators"] = {spc_id: t["comparators"]["spc-primary"], spc_id + "-outside0": t["comparators"]["spc-primary-outside0"],
                                **({"spc-1730": t["comparators"]["spc-1730"]} if day == 2 else {})}
    rel = []
    for k, (lo, hi) in enumerate(BINS):
        b = [c["terms"]["all"]["bins"][k] for c in scored]
        n = sum(x["n"] for x in b)
        rel.append({"lower": lo, "upper": min(hi, 1.0), "n_points": n, "n_dates": sum(1 for x in b if x["n"]),
                    "mean_forecast": sum(x["sum_forecast"] for x in b) / n if n else None,
                    "observed_rate": sum(x["events"] for x in b) / n if n else None})
    statuses = [c["status"] for c in cases]
    models = sorted({r["model_sha256"] for r in rep["_rows"]})
    train = man["climatology"].get(f"day{day}_{hazard}")
    return {
        "id": cid, "kind": prod["kind"], "kind_label": prod["kind_label"], "product_set": ps, "day": day, "hazard": hazard,
        "region": prod["region"], "rules_version": rules_version,
        "sensitivity_of": f"{ps}-d{day}-{hazard}-v2" if rules == "v1" else None,
        "model": {"version": prod["model_version"], "sha256": models[0] if len(models) == 1 else models},
        "reports": {"source": "spc-filtered-preliminary", "event_rule": RULES[rules_version][f"{hazard}_event"], "radius_mi": 25, "window": "12Z-12Z"},
        "dates": {"first": scored[0]["valid_start"][:10] if scored else None, "last": scored[-1]["valid_start"][:10] if scored else None,
                  "published_first": min(c["valid_start"] for c in cases)[:10] if cases else None, "published_last": max(c["valid_start"] for c in cases)[:10] if cases else None},
        "counts": {"published": len({c["run_id"] for c in cases}), "scored": statuses.count("scored"), "pending": statuses.count("pending"),
                   "unavailable": statuses.count("unavailable"), "superseded": statuses.count("superseded"), "ineligible": statuses.count("ineligible"),
                   "event_dates": sum(1 for c in scored if c["terms"]["all"]["events"])},
        "common_date_ids": [],
        "climatology": {"value": clim, "source": f"SPC filtered reports {clim_doc['period']['start']}..{clim_doc['period']['end']}, {cdef}, {grid_name} grid",
                        "same_event_definition": True, "season_value": clim_season,
                        "training_value": train,
                        "note": "Rebuilt from SPC preliminary reports with the cohort's own event rule. The model's training climatology "
                                f"({train:.4f}, NCEI Storm Events) is a different event source and is shown for reference only." if train is not None else
                                "Rebuilt from SPC preliminary reports with the cohort's own event rule."},
        "metrics": metrics(scored), "reliability": rel, "comparators": comparators,
        "regions": {k: metrics(scored, k) for k in REGIONS} if scored else {},
        "cases": cases,
    }, details


def lead_comparison(d1, d2):
    a = {c["valid_start"][:10]: c for c in d1["cases"] if c["status"] == "scored"}
    b = {c["valid_start"][:10]: c for c in d2["cases"] if c["status"] == "scored"}
    common = sorted(set(a) & set(b))
    d1["common_date_ids"], d2["common_date_ids"] = common, common
    rows = []
    for d in common:
        ta, tb = a[d]["terms"]["all"], b[d]["terms"]["all"]
        if ta["n_points"] != tb["n_points"] or ta["events"] != tb["events"]:
            raise SystemExit(f"lead comparison {d}: Day 1 and Day 2 scored different points or events")
        rows.append((ta["n_points"], ta["brier_sum"], tb["brier_sum"]))
    p = paired(rows)
    clim1 = paired([(a[d]["terms"]["all"]["n_points"], a[d]["terms"]["all"]["brier_sum"], a[d]["terms"]["all"]["brier_clim_sum"]) for d in common])
    clim2 = paired([(b[d]["terms"]["all"]["n_points"], b[d]["terms"]["all"]["brier_sum"], b[d]["terms"]["all"]["brier_clim_sum"]) for d in common])
    return {"id": f"{d1['product_set']}-{d1['hazard']}-{d1['rules_version']}-d1-vs-d2", "product_set": d1["product_set"], "hazard": d1["hazard"],
            "rules_version": d1["rules_version"], "cohorts": [d1["id"], d2["id"]], "common_dates": common,
            "event_dates": sum(1 for d in common if a[d]["terms"]["all"]["events"]),
            "day1_vs_day2": {"brier_day1": p and p["brier_model"], "brier_day2": p and p["brier_comparator"], "diff_day1_minus_day2": p and p["diff"],
                             "diff_ci95": p and p["diff_ci95"]} if p else None,
            "bss_vs_clim": {"day1": clim1 and clim1["bss"], "day1_ci95": clim1 and clim1["bss_ci95"],
                            "day2": clim2 and clim2["bss"], "day2_ci95": clim2 and clim2["bss_ci95"]}}


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--regional-d1", type=Path, required=True)
    ap.add_argument("--regional-d2", type=Path, required=True)
    ap.add_argument("--conus", type=Path, required=True)
    ap.add_argument("--climatology", type=Path, required=True)
    ap.add_argument("--output", type=Path, required=True)
    ap.add_argument("--now", help="ISO time treated as now (reproducible builds)")
    a = ap.parse_args()
    now = iso(a.now) if a.now else datetime.now(timezone.utc)
    clim_doc = json.loads(a.climatology.read_text())
    if a.output.exists():
        shutil.rmtree(a.output)
    (a.output / "outlooks").mkdir(parents=True)
    scorer_commit = git("rev-parse", "HEAD").decode().strip()
    dirty = bool(git("status", "--porcelain", "--", "tools/severe").strip())
    specs = [dict(product_set="regional-v07", day=d, hazard=h, rules=r, inputs=a.regional_d1 if d == 1 else a.regional_d2)
             for d in (1, 2) for h in ("wind", "hail", "tornado") for r in (("v2", "v1") if h == "wind" else ("v2",))]
    specs.append(dict(product_set="conus-a9ff6aa7", day=2, hazard="wind", rules="v2", inputs=a.conus))
    specs.append(dict(product_set="conus-a9ff6aa7", day=2, hazard="wind", rules="v1", inputs=a.conus))
    cohorts, details = [], {}
    for s in specs:
        c, d = build_cohort(s, s["inputs"], clim_doc, now, a.output, a.output / "outlooks", scorer_commit)
        cohorts.append(c)
        details.update(d)
    by = {c["id"]: c for c in cohorts}
    leads = [lead_comparison(by[f"regional-v07-d1-{h}-{r}"], by[f"regional-v07-d2-{h}-{r}"])
             for h in ("wind", "hail", "tornado") for r in (("v2", "v1") if h == "wind" else ("v2",))]
    index = {"schema": SCHEMA, "generated_at": zulu(now), "preliminary": True,
             "notice": "Preliminary: SPC filtered storm reports, subject to correction. Not final verification. Rules v2 is proposed and local.",
             "scorer": {"version": "verification_build 1", "commit": scorer_commit, "uncommitted_changes": dirty, "rules_path": "docs/severe-scorecard-rules-v2.md"},
             "rules": RULES, "regions": [{"id": k, "label": v} for k, v in REGION_LABELS.items()],
             "climatology_source": {"period": clim_doc["period"], "missing_dates": len(clim_doc["missing"]), "source": clim_doc["source"]},
             "cohorts": cohorts, "lead_comparisons": leads}
    (a.output / "index.json").write_text(json.dumps(index, indent=1, allow_nan=False) + "\n")
    for rel, body in details.items():
        p = a.output / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(body, indent=1, allow_nan=False) + "\n")
    size = sum(f.stat().st_size for f in a.output.rglob("*") if f.is_file())
    print(json.dumps({c["id"]: {**c["counts"], "bss": c["metrics"] and round(c["metrics"]["bss_vs_clim"], 3)} for c in cohorts}, indent=0))
    print(f"{len(details)} case files; {size / 1e6:.1f} MB total")


if __name__ == "__main__":
    main()
