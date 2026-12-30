#!/usr/bin/env python3
"""Extract HRRR surface fields at the Mountain Operations test points from NOAA's public HRRR archive
(noaa-hrrr-bdp-pds on AWS Open Data). Reads only the needed GRIB messages by byte range from the .idx files,
decodes them with ecCodes and keeps the nearest grid cell for each point, plus the cell's index and terrain
height so a shared-cell check is possible. Offline fixture builder: nothing in the site calls this.

usage: hrrr_points.py INIT(YYYYMMDDHH) LAST_FCST_HOUR OUT.json [HOURS_TO_REDO]
"""
import json, math, sys, time, urllib.request
import eccodes

BUCKET = "https://noaa-hrrr-bdp-pds.s3.amazonaws.com"
POINTS = json.load(open(__file__.rsplit("/", 1)[0] + "/points.json"))["points"]
# (idx match, key, kind) - kind "acc1" takes the (f-1)-f hour bucket, "acc0" the 0-f accumulation
FIELDS = [
    ("TMP:2 m above ground", "t2mK", "inst"), ("DPT:2 m above ground", "td2mK", "inst"),
    ("UGRD:10 m above ground", "u10", "inst"), ("VGRD:10 m above ground", "v10", "inst"),
    ("GUST:surface", "gust", "inst"), ("UGRD:700 mb", "u700", "inst"), ("VGRD:700 mb", "v700", "inst"),
    ("APCP:surface", "apcp1", "acc1"), ("ASNOW:surface", "asnow0", "acc0"), ("SNOD:surface", "snod", "inst"),
    ("CSNOW:surface", "csnow", "inst"), ("CRAIN:surface", "crain", "inst"), ("CFRZR:surface", "cfrzr", "inst"),
    ("CICEP:surface", "cicep", "inst"), ("HGT:0C isotherm", "frzlvl", "inst"), ("VIS:surface", "vis", "inst"),
    ("HGT:surface", "terrain", "inst"), ("PRES:surface", "psfc", "inst"),
]

def get(url, rng=None, tries=4):
    for k in range(tries):
        try:
            req = urllib.request.Request(url, headers={"Range": f"bytes={rng[0]}-{rng[1]}"} if rng else {})
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except Exception:
            if k == tries - 1: raise
            time.sleep(2 * (k + 1))

def idx_ranges(text, f):
    lines = [l.split(":") for l in text.strip().split("\n")]
    out = {}
    for i, l in enumerate(lines):
        start, desc, step = int(l[1]), l[3] + ":" + l[4], l[5]
        end = int(lines[i + 1][1]) - 1 if i + 1 < len(lines) else None
        for match, key, kind in FIELDS:
            if desc != match: continue
            if kind == "inst" and ("acc" in step or "ave" in step): continue
            if kind == "acc1" and step != (f"{f-1}-{f} hour acc fcst" if f > 0 else "x"): continue
            # GRIB2 writes a whole-day accumulation in days: the 0-24 h total at f24 is "0-1 day acc fcst"
            if kind == "acc0" and step not in (f"0-{f} hour acc fcst", f"0-{f // 24} day acc fcst" if f and f % 24 == 0 else "x"): continue
            if key not in out: out[key] = (start, end)
    return out

def nearest(lats, lons, la, lo):
    best, bi = 1e18, -1
    cl = math.cos(math.radians(la))
    for i in range(len(lats)):
        d = (lats[i] - la) ** 2 + ((lons[i] - lo) * cl) ** 2
        if d < best: best, bi = d, i
    return bi, math.sqrt(best) * 111.0

def main(init, last, out, only=None):
    day, hh = init[:8], init[8:]
    cells, nx, res = None, None, {"source": "NOAA HRRR (noaa-hrrr-bdp-pds, AWS Open Data)", "init": f"{day[:4]}-{day[4:6]}-{day[6:]}T{hh}:00Z",
                                    "grid": "HRRR CONUS 3 km Lambert", "points": {}, "hours": []}
    prior = json.load(open(out)) if only else None
    if prior: res, cells = prior, None
    for f in (only if only else range(0, last + 1)):
        base = f"{BUCKET}/hrrr.{day}/conus/hrrr.t{hh}z.wrfsfcf{f:02d}.grib2"
        rngs = idx_ranges(get(base + ".idx").decode(), f)
        row = {"f": f, "valid": None, "missing": [k for _, k, kind in FIELDS if k not in rngs and not (f == 0 and kind != "inst")]}
        vals = {p["id"]: {} for p in POINTS}
        for key, (a, b) in rngs.items():
            if b is None: continue
            gid = eccodes.codes_new_from_message(get(base, (a, b)))
            try:
                if cells is None:
                    lats, lons = eccodes.codes_get_double_array(gid, "latitudes"), eccodes.codes_get_double_array(gid, "longitudes")
                    nx = eccodes.codes_get(gid, "Nx")
                    cells = {}
                    for p in POINTS:
                        i, km = nearest(lats, [x - 360 if x > 180 else x for x in lons], p["lat"], p["lon"])
                        cells[p["id"]] = i
                        res["points"][p["id"]] = {"cell": [int(i % nx), int(i // nx)], "cellLat": round(lats[i], 4), "cellLon": round(lons[i] - 360 if lons[i] > 180 else lons[i], 4), "distKm": round(km, 2)}
                if row["valid"] is None:
                    vd, vt = eccodes.codes_get(gid, "validityDate"), eccodes.codes_get(gid, "validityTime")
                    row["valid"] = f"{str(vd)[:4]}-{str(vd)[4:6]}-{str(vd)[6:]}T{vt // 100:02d}:00Z"
                v = eccodes.codes_get_double_array(gid, "values")
                for pid, i in cells.items(): vals[pid][key] = round(float(v[i]), 4)
            finally:
                eccodes.codes_release(gid)
        row["values"] = vals
        if prior: res["hours"] = [row if h["f"] == f else h for h in res["hours"]]
        else: res["hours"].append(row)
        print(f"f{f:02d} {row['valid']} fields={len(rngs)} missing={row['missing']}", file=sys.stderr)
    json.dump(res, open(out, "w"), separators=(",", ":"))

if __name__ == "__main__":
    # optional 4th argument: comma-separated forecast hours to re-extract into an existing OUT.json
    main(sys.argv[1], int(sys.argv[2]), sys.argv[3], [int(x) for x in sys.argv[4].split(",")] if len(sys.argv) > 4 else None)
