#!/usr/bin/env python3
"""ICON-EPS (DWD, global icosahedral) point values: TOT_PREC and T_2M for every member at chosen steps, at the nearest
grid cell to each point. For the Open-Meteo parity check only (preview): DWD publishes no snowfall or snowline for the
global EPS, so the only snow fallback that can run for US points is precipitation masked by below-freezing 2 m
temperature, and that is computed offline from these values, never here.

Layout (DWD open data, v1): https://opendata.dwd.de/weather/nwp/v1/m/icon-eps/p/<VAR>/r/<run>/e/<member>/s/PT###H00M.grib2
Grid cell centres come from CLAT and CLON (same layout, member 01, step 0).

Needs Python 3 with eccodes (pip install eccodes) and numpy.
Usage: icon-eps-points.py --run 2026-12-27T12:00 --points a.json [b.json ...] [--steps 0,6,...,48] [--members 40] > out.json
Output: per point, the grid cell used and its distance, and per member and step TOT_PREC (kg/m2 = mm, accumulated
from the run start, as DWD writes it) and T_2M (deg C), plus the SHA-256 of every file read."""
import argparse, hashlib, json, math, sys, urllib.request
import numpy as np
import eccodes

BASE = "https://opendata.dwd.de/weather/nwp/v1/m/icon-eps/p/{var}/r/{run}/e/{mem:02d}/s/PT{step:03d}H00M.grib2"


def get(url, tries=3):
    for k in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=120) as r: return r.read()
        except Exception as e:
            if k == tries - 1: raise RuntimeError(f"{url}: {e}")


def values(blob):
    """all values of the (single) GRIB message in blob, and its units"""
    g = eccodes.codes_new_from_message(blob)
    try: return eccodes.codes_get_values(g), eccodes.codes_get(g, "units")
    finally: eccodes.codes_release(g)


def degrees(a, units):
    a = np.asarray(a, dtype=float)
    return np.degrees(a) if units.lower().startswith("rad") or np.nanmax(np.abs(a)) <= math.pi + 1e-6 else a


def nearest(lat, lon, glat, glon):
    """index and great-circle distance (km) of the nearest cell centre"""
    p1, p2 = np.radians(lat), np.radians(glat)
    dl = np.radians(glon - lon)
    c = np.sin(p1) * np.sin(p2) + np.cos(p1) * np.cos(p2) * np.cos(dl)
    i = int(np.argmax(c))
    return i, round(6371.0 * math.acos(min(1.0, float(c[i]))), 2)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--run", required=True, help="run time as DWD lists it, e.g. 2026-12-27T12:00")
    ap.add_argument("--points", nargs="+", required=True, help="JSON files with a 'points' list of {id, lat, lon}")
    ap.add_argument("--steps", default=",".join(str(h) for h in range(0, 49, 6)))
    ap.add_argument("--members", type=int, default=40)
    a = ap.parse_args()
    pts = [p for f in a.points for p in json.load(open(f))["points"]]
    steps = [int(s) for s in a.steps.split(",")]
    files = {}

    def fetch(var, mem, step):
        url = BASE.format(var=var, run=a.run, mem=mem, step=step)
        blob = get(url)
        files[url] = hashlib.sha256(blob).hexdigest()
        return values(blob)

    (clat, ulat), (clon, ulon) = fetch("CLAT", 1, 0), fetch("CLON", 1, 0)
    glat, glon = degrees(clat, ulat), degrees(clon, ulon)
    cells = [nearest(p["lat"], p["lon"], glat, glon) for p in pts]
    out = {"model": "icon-eps (DWD, global icosahedral)", "run": a.run, "steps": steps, "members": a.members,
           "units": {"tot_prec": "kg/m2 (mm), accumulated from the run start", "t_2m": "deg C"},
           "points": [{"id": p["id"], "lat": p["lat"], "lon": p["lon"], "cell": i, "cellLat": round(float(glat[i]), 4),
                       "cellLon": round(float(glon[i]), 4), "distanceKm": d, "members": {}} for p, (i, d) in zip(pts, cells)]}
    for mem in range(1, a.members + 1):
        for step in steps:
            tp, utp = fetch("TOT_PREC", mem, step)
            t2, ut2 = fetch("T_2M", mem, step)
            if ut2 not in ("K", "k"): sys.exit(f"T_2M in {ut2!r}: expected K")
            for p, (i, _) in zip(out["points"], cells):
                m = p["members"].setdefault(f"{mem:02d}", {"tot_prec": [], "t_2m": []})
                m["tot_prec"].append(round(float(tp[i]), 3))
                m["t_2m"].append(round(float(t2[i]) - 273.15, 2))
        print(f"member {mem:02d} done", file=sys.stderr)
    out["files"] = files
    json.dump(out, sys.stdout, separators=(",", ":"))
    print()


if __name__ == "__main__":
    main()
