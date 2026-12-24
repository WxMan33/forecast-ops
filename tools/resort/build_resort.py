#!/usr/bin/env python3
"""Build a resort forecast-point fixture: DEM estimates where none are supplied (AWS Terrain Tiles, Terrarium), NWS points (one per location, cached)
and gridpoint elevations (one per distinct cell), HRRR terrain (one GRIB field, cells looked up locally), station ages (IEM).
Usage: build_resort.py LAYOUT.json HRRR_HGT.grib2 OUT.json"""
import json, math, sys, io, time, urllib.request
from datetime import datetime, timezone
import eccodes
from PIL import Image
UA = {"User-Agent": "forecast-ops-preview (resort points)"}
get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=30).read()
lay = json.load(open(sys.argv[1])); Z = 14; tiles = {}
def dem(lat, lon):
    n = 2 ** Z; x = (lon + 180) / 360 * n; y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    tx, ty = int(x), int(y)
    if (tx, ty) not in tiles: tiles[(tx, ty)] = Image.open(io.BytesIO(get(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{tx}/{ty}.png"))).convert("RGB")
    r, g, b = tiles[(tx, ty)].getpixel((min(255, int((x - tx) * 256)), min(255, int((y - ty) * 256))))
    return round(r * 256 + g + b / 256 - 32768, 1)
asof = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
for l in lay["locations"]:
    if l.get("elevations"): continue   # supplied (e.g. EPQS at OSM nodes): keep, never overwrite with the tile DEM
    l["elevations"] = [{"kind": "dem", "m": dem(l["lat"], l["lon"]), "source": f"AWS Terrain Tiles (Terrarium z{Z}; USGS 3DEP in the US), terrain estimate, not a surveyed terminal height", "asOf": asof}]
nwsPoints, nwsElevM, cache = {}, {}, {}
for l in lay["locations"]:
    k = (l["lat"], l["lon"])
    if k not in cache: cache[k] = json.loads(get(f"https://api.weather.gov/points/{l['lat']:.4f},{l['lon']:.4f}"))["properties"]; time.sleep(0.3)
    p = cache[k]; nwsPoints[l["id"]] = {"gridId": p["gridId"], "gridX": p["gridX"], "gridY": p["gridY"]}
for p in {(v["gridId"], v["gridX"], v["gridY"]) for v in nwsPoints.values()}:
    g = json.loads(get(f"https://api.weather.gov/gridpoints/{p[0]}/{p[1]},{p[2]}"))["properties"]["elevation"]
    nwsElevM[f"nws:{p[0]}/{p[1]},{p[2]}"] = round(g["value"], 1); time.sleep(0.3)
h = eccodes.codes_new_from_message(open(sys.argv[2], "rb").read())
la = eccodes.codes_get_double_array(h, "latitudes"); lo = eccodes.codes_get_double_array(h, "longitudes"); hv = eccodes.codes_get_double_array(h, "values"); nx = eccodes.codes_get(h, "Nx")
hrrrTerrainM, hrrrNearest = {}, {}
for l in lay["locations"]:
    best = None
    for j in range(560, 620):
        for i in range(640, 700):
            k = j * nx + i; d = (la[k] - l["lat"]) ** 2 + ((lo[k] - 360 - l["lon"]) * math.cos(math.radians(l["lat"]))) ** 2
            if best is None or d < best[0]: best = (d, i, j, k)
    key = f"hrrr:{best[1]},{best[2]}"; hrrrTerrainM[key] = round(hv[best[3]], 1); hrrrNearest[l["id"]] = key
cur = {}
for net in {s["network"] for s in lay["stations"]}:
    for r in json.loads(get(f"https://mesonet.agron.iastate.edu/api/1/currents.json?network={net}"))["data"]: cur[(net, r["station"])] = r.get("utc_valid")
for s in lay["stations"]:
    t = cur.get((s["network"], s["id"])); s["lastReportT"] = int(datetime.fromisoformat(t.replace("Z", "+00:00")).timestamp() * 1000) if t else None
json.dump({"layout": lay, "lookups": {"nwsPoints": nwsPoints, "nwsElevM": nwsElevM, "hrrrTerrainM": hrrrTerrainM, "nowMs": int(time.time() * 1000)},
           "check": {"hrrrNearestByGribLatLon": hrrrNearest},
           "sources": {"geometry": lay.get("geometryNote"), "dem": "as supplied per location (EPQS/3DEP), else AWS Terrain Tiles: terrain estimates", "nws": "api.weather.gov points + gridpoint elevation",
                       "hrrr": "NOAA HRRR HGT surface, 2026-12-24 12Z f00 (noaa-hrrr-bdp-pds)", "stations": "IEM currents (mesonet.agron.iastate.edu)"},
           "builtAt": asof}, open(sys.argv[3], "w"), indent=1)
print("ok", len(lay["locations"]), "locations,", len(nwsElevM), "NWS cells,", len(set(hrrrNearest.values())), "HRRR cells")
