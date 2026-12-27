#!/usr/bin/env python3
"""Offline parity check for ICON-EPS (DWD global ensemble), which publishes no snowfall and no snowline. PREVIEW ONLY:
a measurement, never written to feeds/ and read by nothing. Turning precipitation into snow is an owner decision
(heads-up #84), so every number made here is labelled "derived" and carries its inputs.

For US points, the only branch of Open-Meteo's ICON-EPS snow fallback that can run (per its docs and ChatGPT's audit,
written here independently) is precipitation masked by below-freezing 2 m temperature:
  precipitation per window = TOT_PREC at the window's end minus TOT_PREC at its start (DWD accumulates from the run
    start); a negative difference (packing noise) counts as 0 and is counted in "negativeSteps";
  frozen share = 100 % where T_2M at the window's end is below 0 °C, else 0 % (the headline, like CPOFP at the end);
    also reported: the share of the window's hours below 0 °C with T_2M interpolated linearly between the window's two
    steps ("interp"). Open-Meteo interpolates temperature to hourly, so a +2 -> -2 °C window is about half snow there
    and all snow in the headline; the two bracket it (ws4, #84 8128785017);
  snow water = precipitation x frozen share; depth (cm) = snow water (mm) x 0.7, i.e. 7:1.
Each member is turned into the same layout as a noaa-points file (windows under "intervals", the frozen share as
"frozen_precip_percent" at each window's end), so the window matching and the 7:1 arithmetic are the reviewed ones in
points-parity.py.

Compared at the same points and over the same hours with: GEFS derived (APCP x CPOFP, 7:1) from a noaa-points GEFS file
collected with --fields snowparity, and NBM ASNOW (native) from a noaa-points NBM file. Totals cover only hours every
source covers, and only windows lying wholly inside them.

Input: the JSON written by icon-eps-points.py (per point, per member: tot_prec and t_2m at each step).
Usage: icon-parity.py ICON.json [--gefs GEFS.json] [--nbm NBM.json] [--hours N] > icon-parity.json"""
import argparse, datetime as dt, hashlib, importlib.util, json, sys
from pathlib import Path

_s = importlib.util.spec_from_file_location("points_parity", Path(__file__).with_name("points-parity.py"))
pp = importlib.util.module_from_spec(_s); _s.loader.exec_module(pp)


def fmt(t): return t.strftime("%Y-%m-%dT%H:%MZ")


def as_member(icon, mem, interp=False):
    """one ICON member as a noaa-points member: 6 h (or whatever the steps are) windows, frozen share at each end;
    with interp, the share of the window's hours whose linearly interpolated T_2M is below 0 °C"""
    c0 = dt.datetime.strptime(icon["run"], "%Y-%m-%dT%H:%M")
    times = [fmt(c0 + dt.timedelta(hours=h)) for h in icon["steps"]]
    tp, t2 = mem["tot_prec"], mem["t_2m"]
    iv, frozen, neg = [], [None] * len(times), 0
    for i in range(1, len(times)):
        if tp[i] is None or tp[i - 1] is None: continue
        d = tp[i] - tp[i - 1]
        if d < 0: neg += 1; d = 0.0
        iv.append({"s": times[i - 1], "e": times[i], "v": round(d, 3)})
    for i, t in enumerate(t2):
        if t is None: continue
        if not interp or i == 0:
            frozen[i] = 100.0 if t < 0 else 0.0
        elif t2[i - 1] is not None:
            n = icon["steps"][i] - icon["steps"][i - 1]
            frozen[i] = round(100.0 * sum(t2[i - 1] + (t - t2[i - 1]) * k / n < 0 for k in range(1, n + 1)) / n, 2)
    return times, {"hourly": {"precipitation": [None] * len(times), "frozen_precip_percent": frozen},
                   "intervals": {"precipitation": iv}}, neg


def median(v):
    v = sorted(v); m = len(v) // 2
    return v[m] if len(v) % 2 else round((v[m - 1] + v[m]) / 2, 2)


def spread(vals, control=None):
    return {"min": min(vals), "median": median(vals), "max": max(vals), **({"control": control} if control is not None else {})}


def score(icon, gefs=None, nbm=None, hours=None):
    c0 = dt.datetime.strptime(icon["run"], "%Y-%m-%dT%H:%M")
    span = hours or max(icon["steps"])
    limit = {fmt(c0 + dt.timedelta(hours=k)) for k in range(1, span + 1)}
    g_pts = {p["id"]: p for p in gefs["points"]} if gefs else {}
    n_pts = {p["id"]: p for p in nbm["points"]} if nbm else {}
    rows = []
    for p in icon["points"]:
        mems = {k: as_member(icon, m) for k, m in sorted(p["members"].items())}
        times = next(iter(mems.values()))[0]
        alt = {k: as_member(icon, m, interp=True)[1] for k, m in sorted(p["members"].items())}
        gp, npt = g_pts.get(p["id"]), n_pts.get(p["id"])
        nm = npt and next(iter(npt["members"].values()))
        parts = [(m, "precipitation", times) for _, m, _ in mems.values()]
        if gp: parts += [(m, "precipitation", gefs["times"]) for m in gp["members"].values()]
        if nm: parts.append((nm, "snowfall", nbm["times"]))
        keep = pp.common(parts, limit)
        ic = {k: pp.derive(m, times, keep) for k, (_, m, _) in mems.items()}
        best = max(len(pp.covered(m, "precipitation", times) & limit) for _, m, _ in mems.values())
        r = {"point": p["id"], "hours": len(keep), "iconCellKm": p.get("distanceKm"),
             "hoursDropped": len(limit) - len(keep),
             "iconMembersShort": sum(len(pp.covered(m, "precipitation", times) & limit) < best for _, m, _ in mems.values()),
             "iconDerivedCm7to1": spread([d["depthCm7to1"] for d in ic.values()]),
             "iconDerivedInterpCm7to1": spread([pp.derive(m, times, keep)["depthCm7to1"] for m in alt.values()]),
             "iconPrecipMm": spread([round(sum(v for _, v in pp.inside(m, "precipitation", times, keep)), 2) for _, m, _ in mems.values()]),
             "iconMembersWithSnow": sum(d["depthCm7to1"] > 0 for d in ic.values()), "iconMembers": len(ic),
             "iconNegativeSteps": sum(n for _, _, n in mems.values())}
        if gp:
            gd = {k: pp.derive(m, gefs["times"], keep)["depthCm7to1"] for k, m in gp["members"].items()}
            r["gefsDerivedCm7to1"] = spread(list(gd.values()), gd.get("control"))
            r["gefsMembersWithSnow"] = sum(v > 0 for v in gd.values()); r["gefsMembers"] = len(gd)
        if nm: r["nbmAsnowCm"] = pp.native(nm, nbm["times"], keep)
        rows.append(r)
    return rows


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("icon"); ap.add_argument("--gefs"); ap.add_argument("--nbm"); ap.add_argument("--hours", type=int)
    a = ap.parse_args()
    sha = lambda path: hashlib.sha256(open(path, "rb").read()).hexdigest()
    icon = json.load(open(a.icon))
    gefs = json.load(open(a.gefs)) if a.gefs else None
    nbm = json.load(open(a.nbm)) if a.nbm else None
    if gefs and ("frozen_precip_percent" not in gefs["units"] or gefs["model"] != "gefs"): sys.exit("--gefs must be a GEFS file with frozen_precip_percent")
    if nbm and nbm["model"] != "nbm": sys.exit("--nbm must be an NBM file")
    rows = score(icon, gefs, nbm, a.hours)
    snowy = [r for r in rows if r["iconDerivedCm7to1"]["max"] > 0 or (r.get("gefsDerivedCm7to1") or {}).get("max", 0) > 0 or (r.get("nbmAsnowCm") or 0) > 0]
    out = {"kind": "parity-measurement", "preview": True,
           "label": "DERIVED for comparison only: ICON-EPS precipitation masked by T_2M < 0 °C, and GEFS precipitation x CPOFP, "
                    "both at 7:1 (Open-Meteo's methods, reimplemented). NBM ASNOW is native. Not a forecast; not used by any page or feed.",
           "inputs": {"icon": {"model": icon["model"], "run": icon["run"], "steps": icon["steps"], "sha256": sha(a.icon),
                               "fields": ["TOT_PREC", "T_2M"], "files": len(icon.get("files", {}))},
                      **({"gefs": {"cycle": gefs["cycle"], "sha256": sha(a.gefs), "fields": ["precipitation", "frozen_precip_percent"]}} if gefs else {}),
                      **({"nbm": {"cycle": nbm["cycle"], "sha256": sha(a.nbm), "fields": ["snowfall"]}} if nbm else {})},
           "summary": {"points": len(rows), "pointsWithAnySnow": len(snowy),
                       "meanIconMedianCm": round(sum(r["iconDerivedCm7to1"]["median"] for r in snowy) / len(snowy), 2) if snowy else None,
                       "meanIconInterpMedianCm": round(sum(r["iconDerivedInterpCm7to1"]["median"] for r in snowy) / len(snowy), 2) if snowy else None,
                       "meanGefsMedianCm": (lambda g: round(sum(r["gefsDerivedCm7to1"]["median"] for r in g) / len(g), 2) if g else None)(
                           [r for r in snowy if "gefsDerivedCm7to1" in r]),
                       "pointsWithoutGefs": sum("gefsDerivedCm7to1" not in r for r in rows) if gefs else None,
                       "meanNbmCm": round(sum(r.get("nbmAsnowCm") or 0 for r in snowy) / len(snowy), 2) if snowy and nbm else None},
           "points": rows}
    json.dump(out, sys.stdout, indent=1); print()


if __name__ == "__main__":
    main()
