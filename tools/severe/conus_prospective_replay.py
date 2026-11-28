#!/usr/bin/env python3
"""Replay maps for preliminary-scored prospective windows (research archive only; display, no new scores).

For every preliminary-scored issue date whose record carries the three lagged-HRRR arms (hrrr-lag/PROSPECTIVE.md):
  - the archived forecast probabilities, verified against the record's SHA-256;
  - the exact SPC filtered-wind snapshot used for the score (prelim/reports/spc-YYMMDD-wind.csv), verified against the
    score's source_sha256. If the snapshot is not kept it is re-fetched, and used only if its SHA-256 still matches;
  - the same 25-mile labels as the scorer (conus_prospective.labels_from_points).
Writes prelim/replay/<date>.png and <date>.json:
  - lag_hrrr, lag_12z18 and lag_full on one probability scale, with the 5% flagged area and the reports;
  - a lag_full vs lag_12z18 panel (what adding the 06Z run did): flagged area added and removed;
  - per arm, nationally and in Florida/Gulf: hits, misses and false-alarm area at >= 5%. With zero qualifying
    reports, the flagged area by region (a false-alarm check).
Dates without lagged arms, or whose snapshot cannot be verified, are listed in replay/index.md with the reason.
"""
import argparse
import hashlib
import json
import urllib.request
from pathlib import Path

import numpy as np

import conus_prospective as C

ARMS = ("lag_hrrr", "lag_12z18", "lag_full")
T = 0.05
FL = "florida_gulf_south"


def snapshot(prelim_dir, rec):
    tag = rec["source"].split("/")[-1][:6]
    path = prelim_dir / "reports" / f"spc-{tag}-wind.csv"
    if not path.exists():
        try:
            with urllib.request.urlopen(urllib.request.Request(rec["source"], headers={"User-Agent": "forecast-ops-research"}), timeout=60) as r:
                data = r.read()
        except Exception as e:
            return None, f"SPC snapshot not kept and not re-fetchable ({e!r})"[:200]
        if hashlib.sha256(data).hexdigest() != rec["source_sha256"]:
            return None, "SPC file has changed since scoring (SHA-256 differs); exact snapshot unavailable"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    if C.sha(path) != rec["source_sha256"]:
        return None, "kept SPC snapshot does not match the score's SHA-256"
    return path, None


def stats(p, y, reg, km2):
    out = {}
    for scope in ("national", FL):
        m = np.ones(len(y), bool) if scope == "national" else reg == FL
        f = m & (p >= T)
        out[scope] = {"report_points": int((m & (y > 0)).sum()), "hits": int((f & (y > 0)).sum()), "misses": int((m & (y > 0) & ~f).sum()),
                      "flagged_area_km2": float(f.sum() * km2), "false_alarm_area_km2": float((f & (y == 0)).sum() * km2)}
    return out


def replay(a):
    from conus_calibration import check_frozen
    from conus_followup import SAMPLE_KM2
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    fitted, _ = check_frozen(C.ROOT / "research/severe/conus-v1/frozen/models.pkl", C.ROOT / "research/severe/conus-v1/frozen/manifest.json")
    coords, keep = np.asarray(fitted["coords"]), fitted["keep"]
    reg = C._regions(coords, keep)
    prelim, fdir = a.archive / "prelim", a.archive / "forecasts"
    outd = prelim / "replay"
    outd.mkdir(parents=True, exist_ok=True)
    index = []
    for f in sorted(prelim.glob("20*.json")):
        rec = json.loads(f.read_text())
        d = rec["issue_date"]
        if rec.get("status") != "scored":
            continue
        meta = json.loads((fdir / f"{d}.json").read_text())
        npz = fdir / meta["probabilities"]["file"]
        if C.sha(npz) != meta["probabilities"]["sha256"]:
            raise ValueError(f"{npz}: probabilities changed after archiving")
        with np.load(npz) as z:
            if not all(k in z.files for k in ARMS):
                index.append(f"| {d} | not replayed: record predates the lagged-HRRR arms |")
                continue
            P = {k: z[k].astype(np.float64) for k in ARMS}
            idx = z["sample_index"]
        if not all(np.isfinite(P[k]).all() for k in ARMS):
            index.append(f"| {d} | not replayed: a lagged-HRRR arm was not issued on time (NaN) |")
            continue
        if (outd / f"{d}.json").exists() and not a.force:
            index.append(f"| {d} | [map]({d}.png) · [counts]({d}.json) |")
            continue
        snap, why = snapshot(prelim, rec)
        if snap is None:
            index.append(f"| {d} | not replayed: {why} |")
            continue
        reps, _ = read_reports(snap)
        c = coords[idx]
        y = C.labels_from_points(c, reps)
        if len(reg) != len(idx):
            raise ValueError("region index does not match the archived sample rows")
        r = reg  # _regions is ordered like sample_index (the supported samples)
        S = {k: stats(P[k], y, r, SAMPLE_KM2) for k in ARMS}
        fa, f12 = P["lag_full"] >= T, P["lag_12z18"] >= T
        change = {}
        for scope in ("national", FL):
            m = np.ones(len(y), bool) if scope == "national" else r == FL
            change[scope] = {"flagged_area_added_km2": float((m & fa & ~f12).sum() * SAMPLE_KM2),
                             "flagged_area_removed_km2": float((m & f12 & ~fa).sum() * SAMPLE_KM2),
                             "report_points_gained": int((m & fa & ~f12 & (y > 0)).sum()),
                             "report_points_lost": int((m & f12 & ~fa & (y > 0)).sum())}
        zero = int(y.sum()) == 0
        by_region = {k: {rr: float(((r == rr) & (P[k] >= T)).sum() * SAMPLE_KM2) for rr in sorted(set(r.tolist()))} for k in ARMS} if zero else None
        res = {"issue_date": d, "valid": [meta["valid_start"], meta["valid_end"]], "spc_source": rec["source"],
               "spc_sha256": rec["source_sha256"], "qualifying_reports": rec["reports"], "threshold": T, "arms": S,
               "lag_full_vs_lag_12z18": change, "zero_report_window": zero, "flagged_area_by_region_km2": by_region,
               "note": "display only; scores are in the preliminary scorecard"}
        (outd / f"{d}.json").write_text(json.dumps(res, indent=1) + "\n")
        fig, ax = plt.subplots(1, 4, figsize=(26, 5.4), constrained_layout=True)
        rp = np.array([[q["lon"], q["lat"]] for q in reps]) if reps else np.zeros((0, 2))
        vmax = float(min(0.6, max(0.10, max(P[k].max() for k in ARMS))))  # one shared scale for all three arms
        for j, k in enumerate(ARMS):
            sc = ax[j].scatter(c[:, 0], c[:, 1], c=P[k], s=4, cmap="viridis", vmin=0, vmax=vmax)
            fl = P[k] >= T
            ax[j].scatter(c[fl, 0], c[fl, 1], s=4, facecolors="none", edgecolors="orange", linewidths=0.4)
            if len(rp):
                ax[j].scatter(rp[:, 0], rp[:, 1], s=10, c="red", marker="x")
            n, fg = S[k]["national"], S[k][FL]
            ax[j].set_title(f"{k} (max {P[k].max():.1%}): hits {n['hits']}/{n['report_points']}, FA {n['false_alarm_area_km2']:,.0f} km² "
                            f"| FL/Gulf {fg['hits']}/{fg['report_points']}, FA {fg['false_alarm_area_km2']:,.0f} km²", fontsize=8)
        fig.colorbar(sc, ax=ax[:3], shrink=0.7, label=f"probability (shared scale 0 to {vmax:.0%})")
        both = fa & f12
        ax[3].scatter(c[:, 0], c[:, 1], s=2, c="0.9")
        ax[3].scatter(c[both, 0], c[both, 1], s=4, c="0.55", label="flagged by both")
        ax[3].scatter(c[fa & ~f12, 0], c[fa & ~f12, 1], s=4, c="tab:blue", label="added by 06Z (lag_full only)")
        ax[3].scatter(c[f12 & ~fa, 0], c[f12 & ~fa, 1], s=4, c="tab:purple", label="removed by 06Z (lag_12z18 only)")
        if len(rp):
            ax[3].scatter(rp[:, 0], rp[:, 1], s=10, c="red", marker="x", label="SPC wind reports")
        ch = change["national"]
        ax[3].set_title(f"lag_full vs lag_12z18 at 5%: +{ch['flagged_area_added_km2']:,.0f} / −{ch['flagged_area_removed_km2']:,.0f} km²; "
                        f"report pts +{ch['report_points_gained']} / −{ch['report_points_lost']}", fontsize=8)
        ax[3].legend(loc="lower left", fontsize=7, markerscale=2)
        for j in range(4):
            ax[j].set_xlim(-125, -66); ax[j].set_ylim(24, 50)
        fig.suptitle(f"Issue {d} (valid {meta['valid_start'][:13]}Z to {meta['valid_end'][:13]}Z); "
                     f"{rec['reports']['spc_all_wind']} SPC wind reports ({rec['reports']['spc_ge58mph']} >= 58 mph)"
                     + ("; zero-report window: false-alarm check" if zero else ""))
        fig.savefig(outd / f"{d}.png", dpi=80)
        plt.close(fig)
        index.append(f"| {d} | [map]({d}.png) · [counts]({d}.json) |")
        print(f"replayed {d}", flush=True)
    (outd / "index.md").write_text("# Replay maps (display only)\n\n| Issue date | Replay |\n|---|---|\n" + "\n".join(index) + "\n")


def read_reports(path):
    import csv
    import io
    reps = []
    for r in csv.DictReader(io.StringIO(path.read_text(errors="replace"))):
        try:
            lat, lon = float(r["Lat"]), float(r["Lon"])
        except (KeyError, ValueError):
            continue
        spd = (r.get("Speed") or "").strip().upper()
        reps.append({"lat": lat, "lon": lon, "mph": int(spd) if spd.isdigit() else None})
    return reps, C.sha(path)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--archive", type=Path, default=C.ARCHIVE)
    p.add_argument("--force", action="store_true")
    replay(p.parse_args())


if __name__ == "__main__":
    main()
