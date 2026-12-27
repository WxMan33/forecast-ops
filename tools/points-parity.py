#!/usr/bin/env python3
"""Offline parity check: Open-Meteo's legacy snow method, rebuilt from our own NOAA point files, against the models'
native snowfall. PREVIEW ONLY. The output is a measurement, not a forecast: it is never written to feeds/ and nothing
reads it. Turning precipitation into snowfall is an owner decision (heads-up #84), so every derived number here is
labelled "derived" and carries its inputs.

The method, as described in ChatGPT's source audit (heads-up #84 8127323583) and written here independently:
  snow water (mm) for each precipitation window = precipitation (mm) x CPOFP (%) / 100, kept between 0 and the window's
    precipitation. CPOFP is the model's percent of precipitation falling frozen at the window's end (the valid time).
  snow depth (cm) = snow water (mm) x 0.7, i.e. 7:1.
A window with precipitation but no defined CPOFP (the model writes -50 where it sees no precipitation, stored as null)
counts as no snow, and is counted in "undefinedFrozen".
The audit mentions a packing-related rounding step without its exact form; "rounded" repeats the sums with each window's
snow water rounded to 0.1 mm, so its size can be seen.

Native references: the same file's own snowfall (HRRR ASNOW) when present, and optionally an NBM file (NBM ASNOW) at the
same points. Totals compare only hours that every compared source covers, and only windows lying wholly inside them, so an hourly
source and a 3-hourly one are summed over exactly the same hours.

Usage: points-parity.py FILE [--nbm NBMFILE] [--hours N] > parity.json"""
import argparse, datetime as dt, hashlib, json, math, sys

RATIO = 0.7  # cm of snow per mm of water (7:1)


def _t(x): return dt.datetime.strptime(x, "%Y-%m-%dT%H:%MZ")


def windows(member, name, times):
    """(hours, end time, value) for each window with a value: hourly entries, then longer windows under intervals.
    hours is the set of hour-ending times the window covers, so sources with different window lengths compare over the
    same hours."""
    out = [({t}, t, v) for t, v in zip(times, member["hourly"].get(name, [])) if v is not None]
    for w in member.get("intervals", {}).get(name, []):
        if w.get("v") is None: continue
        s, e = _t(w["s"]), _t(w["e"])
        out.append(({(s + dt.timedelta(hours=k)).strftime("%Y-%m-%dT%H:%MZ") for k in range(1, int((e - s).total_seconds() // 3600) + 1)}, w["e"], w["v"]))
    return out


def covered(member, name, times):
    """hour-ending times covered by a window with a value"""
    return set().union(*[h for h, _, _ in windows(member, name, times)]) if member["hourly"].get(name) is not None else set()


def inside(member, name, times, keep):
    """windows that lie entirely within the common hours"""
    return [(t, v) for h, t, v in windows(member, name, times) if h <= keep]


def derive(member, times, keep):
    cp = dict(zip(times, member["hourly"].get("frozen_precip_percent", [])))
    swe = swe_r = 0.0
    undefined = snowy = 0
    for t, p in inside(member, "precipitation", times, keep):
        f = cp.get(t)
        if f is None:
            if p > 0: undefined += 1
            continue
        s = min(max(p * f / 100.0, 0.0), p)
        swe += s; swe_r += round(s, 1)
        snowy += s > 0
    return {"snowWaterMm": round(swe, 2), "depthCm7to1": round(swe * RATIO, 2), "depthCm7to1Rounded": round(swe_r * RATIO, 2),
            "snowyWindows": snowy, "undefinedFrozen": undefined}


def native(member, times, keep):
    return round(sum(v for _, v in inside(member, "snowfall", times, keep)), 2) if "snowfall" in member["hourly"] else None


def common(parts, limit):
    """hours every source covers, then trimmed so each source's windows tile them exactly"""
    keep = set(limit)
    for m, name, times in parts: keep &= covered(m, name, times)
    while True:  # drop hours some source covers only with a window reaching outside them, until nothing changes
        before = len(keep)
        for m, name, times in parts:
            keep &= set().union(*[h for h, _, _ in windows(m, name, times) if h <= keep] or [set()])
        if len(keep) == before: return keep


def by_point(rows):
    out = {}
    for r in rows: out.setdefault(r["point"], []).append(r)
    res = []
    for pid, rs in out.items():
        v = sorted(r["derived"]["depthCm7to1"] for r in rs)
        mid = len(v) // 2
        med = v[mid] if len(v) % 2 else round((v[mid - 1] + v[mid]) / 2, 2)
        ctl = [r["derived"]["depthCm7to1"] for r in rs if r["member"] == "control"]
        res.append({"point": pid, "members": len(rs), "hours": rs[0]["hours"],
                    "derivedDepthCm7to1": {"min": v[0], "median": med, "max": v[-1], "control": ctl[0] if ctl else None},
                    "native": rs[0]["native"], "undefinedFrozen": sum(r["derived"]["undefinedFrozen"] for r in rs)})
    return res


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("file"); ap.add_argument("--nbm"); ap.add_argument("--hours", type=int, help="only the first N hours of the run")
    ap.add_argument("--by-point", action="store_true", help="ensembles: one row per point (members' min, median, max, control) instead of one per member")
    a = ap.parse_args()
    sha = lambda path: hashlib.sha256(open(path, "rb").read()).hexdigest()
    f = json.load(open(a.file))
    if "frozen_precip_percent" not in f["units"]: sys.exit(f"{a.file}: no frozen_precip_percent (collect with --fields snowparity)")
    nbm = json.load(open(a.nbm)) if a.nbm else None
    if nbm and nbm["model"] != "nbm": sys.exit("--nbm must be an NBM file")
    c0, last = dt.datetime.strptime(f["cycle"], "%Y-%m-%dT%H:%M:%SZ"), _t(f["times"][-1])
    span = a.hours if a.hours else int((last - c0).total_seconds() // 3600)
    limit = {(c0 + dt.timedelta(hours=k)).strftime("%Y-%m-%dT%H:%MZ") for k in range(1, span + 1)}  # every hour, whatever the step
    nbm_pts = {p["id"]: p for p in nbm["points"]} if nbm else {}
    rows = []
    for p in f["points"]:
        np_ = nbm_pts.get(p["id"])
        nm = np_ and next(iter(np_["members"].values()))
        for label, m in p["members"].items():
            parts = [(m, "precipitation", f["times"])] + ([(m, "snowfall", f["times"])] if "snowfall" in m["hourly"] else []) + ([(nm, "snowfall", nbm["times"])] if nm else [])
            keep = common(parts, limit)
            d = derive(m, f["times"], keep)
            r = {"point": p["id"], "member": label, "hours": len(keep), "precipitationMm": round(sum(v for _, v in inside(m, "precipitation", f["times"], keep)), 2),
                 "derived": d, "native": {}}
            if "snowfall" in m["hourly"]: r["native"][f"{f['model']}AsnowCm"] = native(m, f["times"], keep)
            if nm: r["native"]["nbmAsnowCm"] = native(nm, nbm["times"], keep)
            rows.append(r)

    def stats(key):
        pairs = [(r["derived"]["depthCm7to1"], r["native"][key]) for r in rows if r["native"].get(key) is not None]
        pairs = [(x, y) for x, y in pairs if x > 0 or y > 0]
        if not pairs: return None
        diff = [x - y for x, y in pairs]
        return {"counts": "member-points" if f.get("memberCount", 1) > 1 else "points", "pointsWithSnow": len(pairs), "meanDerivedCm": round(sum(x for x, _ in pairs) / len(pairs), 2),
                "meanNativeCm": round(sum(y for _, y in pairs) / len(pairs), 2), "meanDiffCm": round(sum(diff) / len(diff), 2),
                "meanAbsDiffCm": round(sum(map(abs, diff)) / len(diff), 2),
                "rmseCm": round(math.sqrt(sum(d * d for d in diff) / len(diff)), 2),
                "derivedOnly": sum(1 for x, y in pairs if x > 0 and y == 0), "nativeOnly": sum(1 for x, y in pairs if y > 0 and x == 0)}
    keys = sorted({k for r in rows for k in r["native"]})
    out = {"kind": "parity-measurement", "preview": True,
           "label": "DERIVED for comparison only: precipitation x CPOFP, 7:1 (Open-Meteo legacy method, reimplemented). "
                    "Not a forecast; not used by any page or feed.",
           "inputs": {"file": {"model": f["model"], "cycle": f["cycle"], "source": f["source"], "sha256": sha(a.file), "fields": ["precipitation", "frozen_precip_percent"] + (["snowfall"] if any("snowfall" in m["hourly"] for p in f["points"] for m in p["members"].values()) else [])},
                      **({"nbm": {"cycle": nbm["cycle"], "source": nbm["source"], "sha256": sha(a.nbm), "fields": ["snowfall"]}} if nbm else {})},
           "method": {"snowWater": "min(max(precipitation x CPOFP/100, 0), precipitation), per window, CPOFP at the window end",
                      "depth": f"snow water x {RATIO} (7:1)", "rounded": "same, each window's snow water rounded to 0.1 mm",
                      "undefinedFrozen": "windows with precipitation but CPOFP null (-50, no precipitation seen): counted as no snow"},
           "summary": {k: stats(k) for k in keys},
           "roundingEffectCm": round(sum(r["derived"]["depthCm7to1Rounded"] - r["derived"]["depthCm7to1"] for r in rows), 2),
           "undefinedFrozenWindows": sum(r["derived"]["undefinedFrozen"] for r in rows),
           "rows": by_point(rows) if a.by_point else rows}
    json.dump(out, sys.stdout, indent=1)
    print()


if __name__ == "__main__":
    main()
