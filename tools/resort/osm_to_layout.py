#!/usr/bin/env python3
"""OSM aerialway ways (+ EPQS ends) -> resort layout for build_resort.py.
Usage: osm_to_layout.py OSM.json CONFIG.json OUT.json
Bottom/top = lower/higher EPQS end (OSM way direction is not always bottom-to-top). assets[].line keeps the full
OSM node order as GeoJSON [lon, lat]; lineReversed says whether that order runs top-to-bottom."""
import json, sys
osm, cfg = json.load(open(sys.argv[1])), json.load(open(sys.argv[2]))
SRC_GEO = "OpenStreetMap way {w} (ODbL, (c) OpenStreetMap contributors), fetched {t}"
SRC_EL = "USGS 3DEP via EPQS at the OSM end node: ground-elevation estimate, not a surveyed terminal height"
skip = {str(k) for k in cfg.get("skip", {})}
assets, locs = [], []
for w in osm["ways"]:
    wid = str(w["id"]); t = w["tags"].get("aerialway")
    if wid in skip or not t: continue
    a = f"osm-{wid}"; name = w["tags"].get("name") or f"Unnamed {t.replace('_', ' ')} (OSM {wid})"
    e = osm["ends"][wid]; c = w["coords"]
    ends = [(c[0], e["first"]), (c[-1], e["last"])]; rev = ends[0][1] > ends[1][1]
    if rev: ends.reverse()
    src = SRC_GEO.format(w=wid, t=osm["fetchedAt"][:10])
    assets.append({"id": a, "name": name, "type": t, "typeGroup": cfg["typeGroups"].get(t, "other"), "osmWay": int(wid), "osmNodes": len(c),
                   "line": c, "lineReversed": rev, "source": src, "verified": False, "flags": cfg.get("flags", {}).get(wid, [])})
    for end, ((lon, lat), el) in zip(("bottom", "top"), ends):
        tid = f"t-{a}-{end}"
        z = cfg.get("terminalZones", {}).get(tid) or cfg.get("assetZones", {}).get(a)
        if z is None:
            for band in cfg.get("zoneBands", []):
                if band["minM"] <= el < band["maxM"]: z = band["zone"]; break
        L = {"id": tid, "kind": "terminal", "name": f"{name} {end}", "assetId": a, "zoneId": z, "lat": lat, "lon": lon, "verified": False,
             "geometrySource": src, "elevations": [{"kind": "dem", "m": el, "source": SRC_EL, "asOf": osm["fetchedAt"][:10]}]}
        if tid in cfg.get("exposed", []): L["exposed"] = True
        for r in cfg.get("resortElevations", []):
            if r["terminal"] == tid: L["elevations"].append({"kind": "resort", "m": round(r["ft"] / 3.28084, 1), "source": r["source"], "asOf": r["asOf"]})
        locs.append(L)
zl = []
for z in cfg["zones"]:
    t = next(l for l in locs if l["id"] == z["representativeOf"])
    zl.append({"id": z["id"], "kind": "zone", "name": z["name"], "zoneId": z["zoneId"], "lat": t["lat"], "lon": t["lon"], "verified": False,
               "representativeOf": t["id"], "elevations": [x for x in t["elevations"] if x["kind"] == "dem"]})
by = {}
for a in assets: by[a["typeGroup"]] = by.get(a["typeGroup"], 0) + 1
inv = dict(cfg["inventory"]); inv["mappedLines"] = len(assets); inv["mappedByType"] = by
lay = {k: cfg[k] for k in ("id", "name", "tz", "geometryNote", "resortFigures", "areas", "stations")}
lay.update({"inventory": inv, "excluded": cfg.get("skip", {}), "boundary": osm.get("boundary"), "assets": assets, "locations": zl + locs,
            "osmSource": osm.get("source") or "OpenStreetMap API 0.6, (c) OpenStreetMap contributors, ODbL"})
json.dump(lay, open(sys.argv[3], "w"), indent=1)
print(len(assets), "assets", len(lay["locations"]), "locations", by)
