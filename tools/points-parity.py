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
same points. Totals compare only hours that every compared source covers.

Usage: points-parity.py FILE [--nbm NBMFILE] [--hours N] > parity.json"""
import argparse, hashlib, json, math, sys

RATIO = 0.7  # cm of snow per mm of water (7:1)


def windows(member, name, times):
    """(end time, value) for each precipitation window: hourly entries, then longer windows under intervals."""
    out = [(t, v) for t, v in zip(times, member["hourly"].get(name, [])) if v is not None]
    out += [(w["e"], w["v"]) for w in member.get("intervals", {}).get(name, []) if w.get("v") is not None]
    return out


def derive(member, times, keep):
    cp = dict(zip(times, member["hourly"].get("frozen_precip_percent", [])))
    swe = swe_r = 0.0
    undefined = snowy = 0
    for t, p in windows(member, "precipitation", times):
        if t not in keep: continue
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
    return round(sum(v for t, v in windows(member, "snowfall", times) if t in keep), 2) if "snowfall" in member["hourly"] else None


def covered(f, member, name):
    """end times of windows that carry a value for this field"""
    return {t for t, v in windows(member, name, f["times"])}


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("file"); ap.add_argument("--nbm"); ap.add_argument("--hours", type=int, help="only the first N hours of the run")
    a = ap.parse_args()
    sha = lambda path: hashlib.sha256(open(path, "rb").read()).hexdigest()
    f = json.load(open(a.file))
    if "frozen_precip_percent" not in f["units"]: sys.exit(f"{a.file}: no frozen_precip_percent (collect with --fields snowparity)")
    nbm = json.load(open(a.nbm)) if a.nbm else None
    if nbm and nbm["model"] != "nbm": sys.exit("--nbm must be an NBM file")
    limit = set(f["times"][:a.hours]) if a.hours else set(f["times"])
    nbm_pts = {p["id"]: p for p in nbm["points"]} if nbm else {}
    rows = []
    for p in f["points"]:
        np_ = nbm_pts.get(p["id"])
        nm = np_ and next(iter(np_["members"].values()))
        for label, m in p["members"].items():
            keep = covered(f, m, "precipitation") & limit
            if "snowfall" in m["hourly"]: keep &= covered(f, m, "snowfall")
            if nm: keep &= covered(nbm, nm, "snowfall")
            d = derive(m, f["times"], keep)
            r = {"point": p["id"], "member": label, "hours": len(keep), "precipitationMm": round(sum(v for t, v in windows(m, "precipitation", f["times"]) if t in keep), 2),
                 "derived": d, "native": {}}
            if "snowfall" in m["hourly"]: r["native"][f"{f['model']}AsnowCm"] = native(m, f["times"], keep)
            if nm: r["native"]["nbmAsnowCm"] = native(nm, nbm["times"], keep)
            rows.append(r)

    def stats(key):
        pairs = [(r["derived"]["depthCm7to1"], r["native"][key]) for r in rows if r["native"].get(key) is not None]
        pairs = [(x, y) for x, y in pairs if x > 0 or y > 0]
        if not pairs: return None
        diff = [x - y for x, y in pairs]
        return {"pointsWithSnow": len(pairs), "meanDerivedCm": round(sum(x for x, _ in pairs) / len(pairs), 2),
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
           "rows": rows}
    json.dump(out, sys.stdout, indent=1)
    print()


if __name__ == "__main__":
    main()
