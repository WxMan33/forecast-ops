#!/usr/bin/env python3
"""Offline checks for tools/noaa-points.py (no network): record selection, accumulation windows, unit conversion,
the NBM alternate-row index, and the payload shape. Optional: --feed FILE validates a generated feed."""
import argparse, importlib.util, json, math, sys
from pathlib import Path

s = importlib.util.spec_from_file_location("noaa_points", Path(__file__).with_name("noaa-points.py"))
m = importlib.util.module_from_spec(s); s.loader.exec_module(m)

idx = """1:0:d=2026122612:TMP:2 m above ground:8 hour fcst:
2:100:d=2026122612:TMP:2 m above ground:8 hour fcst:ens std dev
3:200:d=2026122612:APCP:surface:6-8 hour acc fcst:
4:300:d=2026122612:APCP:surface:0-8 hour acc fcst:
5:400:d=2026122612:APCP:surface:7-8 hour acc fcst:prob >0.254
6:500:d=2026122612:VIS:surface:8 hour fcst:
"""
rows = m.inventory(idx)
assert m.find(rows, "TMP", "2 m above ground", "8 hour fcst") == (0, 99), "deterministic record, not std dev"
assert m.find(rows, "TMP", "2 m above ground", "7 hour fcst") is None, "wrong valid hour accepted"
assert m.acc_windows(rows, "APCP", "surface", 8) == {6: (200, 299), 0: (300, 399)}, "probability records must be ignored"
assert m.find(rows, "VIS", "surface", "8 hour fcst") == (500, None)
assert m.inventory(idx)[-1][2] is None, "last record has an open end"

# conversions
assert m.convert("temperature_2m", 273.15, "K") == 0.0
assert m.convert("wind_gusts_10m", 10, "m s**-1") == round(10 * m.KN, 1)
assert m.convert("precipitation", -0.0004, "kg m**-2") == 0.0, "differencing noise never goes negative"
assert m.convert("cloud_cover", 100.4, "%") == 100.0
assert m.convert("temperature_2m", None, "K") is None, "missing stays null"
assert m.convert("frozen_precip_percent", -50, "%") is None, "GEFS -50 means no precipitation, not a percentage"
assert m.convert("frozen_precip_percent", 37.25, "%") == 37.2
assert m.label(None) == "deterministic" and m.label("c00") == "control" and m.label("p07") == "member07"
assert m.plain(["1", "0", "d", "TMP", "2 m above ground", "9 hour fcst", "ENS=+1", ""], m.MODELS["gefs"]["ens"])
assert not m.plain(["1", "0", "d", "TMP", "2 m above ground", "9 hour fcst", "ENS=+1", ""]), "member tag rejected for deterministic files"
assert not m.plain(["1", "0", "d", "TMP", "2 m above ground", "9 hour fcst", "ENS=+1", "prob >0"], m.MODELS["gefs"]["ens"])


# ---- point files: one validated entry per site (Brad's standing venue rule, heads-up#84 8136347406) ----
root = Path(__file__).with_name("points")
for f in ("points.json", "region-snowmaking.json"):
    assert m.load_points(root / f), f"{f} must pass its own validator"
assert [p["id"] for p in m.load_points(root / "points.json")] == ["cvg", "den"], "no sites added by this change"
def refused(doc, text):
    try: m.check_points(doc)
    except SystemExit as e: assert text in str(e), (text, str(e)); return
    raise AssertionError(f"accepted: {doc}")
ok = {"id": "v001", "name": "v001", "lat": 39.1, "lon": -84.5, "kind": "venue"}
assert m.check_points({"points": [ok]}) == [ok], "a cleared venue with only its public ID is accepted"
assert m.check_points({"note": "x", "points": [{"id": "cvg", "name": "CVG", "lat": 39.04, "lon": -84.67}]}), "kind is optional"
for extra in ("customer", "event", "booking", "contact", "email", "phone", "notes", "address"):
    refused({"points": [{**ok, extra: "x"}]}, f"fields that are not allowed: ['{extra}']")
refused({"points": [ok], "customers": []}, "unexpected top-level keys")
refused({"points": []}, "non-empty list")
refused({"points": [{"id": "v001", "lat": 39.1, "lon": -84.5}]}, "missing ['name']")
refused({"points": [{**ok, "name": "Smith wedding"}]}, "its name must be its public point ID")
refused({"points": [{**ok, "kind": "private"}]}, "kind 'private'")
refused({"points": [{**ok, "id": "smith-wedding", "name": "smith-wedding"}]}, "must be v followed by 3 or more digits")
refused({"points": [{**ok, "id": "v01", "name": "v01"}]}, "must be v followed by 3 or more digits")
refused({"points": [{"id": "v002", "name": "Smith wedding", "lat": 39.1, "lon": -84.5}]}, "is a venue ID: it needs kind")
assert m.check_points({"points": [{**ok, "id": "v1234", "name": "v1234"}]}), "longer venue IDs are fine"
refused({"points": [{**ok, "id": "Bad ID"}]}, "id 'Bad ID'")
refused({"points": [ok, {**ok, "lat": 40.0}]}, "repeats id 'v001'")
refused({"points": [ok, {**ok, "id": "v002", "name": "v002", "lat": 39.1001}]}, "within 0.5 km of 'v001'")
refused({"points": [{**ok, "lat": 61.2}]}, "lat 61.2 is outside")
refused({"points": [{**ok, "lon": "-84.5"}]}, "lon '-84.5' is outside")
refused({"points": [{**ok, "lat": True}]}, "lat True is outside")
try: m.load_points(root / "missing.json"); raise AssertionError("missing file accepted")
except SystemExit as e: assert "cannot read" in str(e)
print("ok - point files")

# NBM alternate-row correction, through Collector.decode's index logic on a fake 4x3 grid
def fix(idx, nx):
    row, col = divmod(idx, nx)
    return row * nx + (nx - 1 - col) if row % 2 else idx
assert [fix(i, 4) for i in range(12)] == [0, 1, 2, 3, 7, 6, 5, 4, 8, 9, 10, 11]
src = Path(__file__).with_name("noaa-points.py").read_text()
assert 'codes_get(g, "alternativeRowScanning") == 1' in src and "row * nx + (nx - 1 - col)" in src

# snowmaking field set: flags -> ptype mapping
raw = {"rain_flag": [[1, 0, 1, 0, None, 1, 1]], "snow_flag": [[0, 1, 1, 0, 0, 1, 0]], "freezing_rain_flag": [[0, 0, 0, 0, 0, 1, 0]],
       "ice_pellets_flag": [[0, 0, 0, 0, 0, 0, 1]],
       "surface_pressure": [[98770.0] * 7]}
hh, _ = m.hourly_for(raw, {"surface_pressure": "Pa", "rain_flag": "(Code table 4.222)"}, 0)
assert hh["ptype"] == ["rain", "snow", "mix", None, None, "freezing_rain", "sleet"], hh["ptype"]
assert hh["surface_pressure"][0] == 987.7 and hh["rain_flag"][:4] == [1, 0, 1, 0]

# NBM: hourly through f048, 6-hourly cycles only (ws3 review)
nh = m.MODELS["nbm"]["hours"](m.dt.datetime(2026, 12, 26, 12, tzinfo=m.UTC))
assert nh[:48] == list(range(1, 49)) and nh[48:50] == [51, 54], nh[:52]
assert "if flip > plain" in src and "undecided = flip == plain" in src, "runtime guard on the alternate-row flip; a tie is not cached"

# model tables
for name, spec in m.MODELS.items():
    hrs = spec["hours"](m.dt.datetime(2026, 12, 26, 12, tzinfo=m.UTC))
    assert hrs == sorted(set(hrs)) and hrs[-1] <= {"nbm": 264, "gfs": 240}.get(name, 168), name
    assert spec["root"] in ("https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com/",) or \
        (spec["root"].startswith("https://noaa-") and spec["root"].endswith(".s3.amazonaws.com/")), "official NOAA/ECMWF AWS buckets only"
assert "open-meteo.com" not in src.lower() and "http" not in src.replace("https://noaa-", "").replace("https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com/", "").replace("https://storage.googleapis.com/ecmwf-open-data/", ""), "official hosts only, no Open-Meteo"
# the longer outlook (Brad, #84 8155629450): the exact last hours and cadences NOAA publishes
_c = m.dt.datetime(2026, 12, 26, 12, tzinfo=m.UTC)
assert nh[-20:] == list(range(171, 193, 3)) + list(range(198, 265, 6)) and len(nh) == 108, nh[-20:]
assert m.MODELS["gefs"]["hours"](_c) == list(range(0, 169, 3)) and m.MODELS["gfs"]["hours"](_c)[-24:] == list(range(171, 241, 3))

# NBM past f192: 6 h files, each step one 6 h precipitation window, never split into hours (no invented hourly
# amounts) and never overlapping. Index records copied in shape from the real 2026-12-28 00Z files (f189 to f264).
def nbm_rows(h):
    recs = [("TMP", "2 m above ground", f"{h} hour fcst"), ("APCP", "surface", f"{h-1}-{h} hour acc fcst")]
    if h % 6 == 0: recs += [("APCP", "surface", f"{h-6}-{h} hour acc fcst"), ("ASNOW", "surface", f"{h-6}-{h} hour acc fcst")]
    return m.inventory("\n".join(f"{i+1}:{1000*(i+1)}:d=2026122800:{v}:{lv}:{t}:" for i, (v, lv, t) in enumerate(recs)) + "\n99:99000:d=2026122800:END:x:y:")
tail = [h for h in m.MODELS["nbm"]["hours"](m.dt.datetime(2026, 12, 28, 0, tzinfo=m.UTC)) if h >= 186]
c = m.Collector("nbm", m.dt.datetime(2026, 12, 28, 0, tzinfo=m.UTC), [{"id": "x", "lat": 39.0, "lon": -84.7}])
c.m = {**c.m, "hours": lambda _c: tail}
c._idx = nbm_rows
c.decode = lambda h, rng, var: ([6.0 if var in ("APCP", "ASNOW") else 1.0], "kg m**-2" if var == "APCP" else "K", None)
hrs, raw, units, missing, unavailable, errors = c.run()
assert hrs == [186, 189, 192] + list(range(198, 265, 6)) and not errors
sp = c.spans["precipitation"]
assert [sp[i] for i in sorted(sp)] == [(186, 192)] + [(h - 6, h) for h in range(198, 265, 6)], sp
hh, iv = m.hourly_for(raw, units, 0, hrs, c.spans, c.cycle)
assert all(v is None for v in hh["precipitation"][2:]), "a 6 h total is never an hourly amount"
pi = iv["precipitation"]
assert [(x["s"], x["e"]) for x in pi][:2] == [("2027-01-04T18:00Z", "2027-01-05T00:00Z"), ("2027-01-05T00:00Z", "2027-01-05T06:00Z")] and pi[-1]["e"] == "2027-01-08T00:00Z", pi[:2]
assert all(a["e"] <= b["s"] for a, b in zip(pi, pi[1:])) and len(pi) == 13, "windows chain end to end, no overlap"
assert 1 in unavailable.get("precipitation", []), "f189 has no window covering 186-189: a gap, not a guess"
# HRRR and RRFS winds are grid-relative on their Lambert grid (ws3, heads-up#84): rotated to east/north per point.
cone = m.lambert_cone(38.5, 38.5)
assert abs(cone - m.math.sin(m.math.radians(38.5))) < 1e-12 and abs(m.lambert_cone(33, 45) - 0.630477) < 1e-5, "cone: tangent and secant cases"
assert m.earth_relative(10.0, 0.0, -97.5, cone, 262.5) == (10.0, 0.0), "no turn on the grid's central meridian"
ue, ve = m.earth_relative(10.0, 0.0, -67.5, cone, 262.5)
assert abs(m.math.hypot(ue, ve) - 10) < 1e-9 and abs(m.math.degrees(m.math.atan2(-ve, ue)) - cone * 30) < 1e-9, "speed kept; Maine turns by cone x 30 deg"
# the known case: HRRR 500 hPa u/v as written beside GFS (earth-relative) at 24 CONUS points, 2026-12-28 12Z f006. Unrotated,
# HRRR minus GFS direction trends with longitude by about the cone (-0.54 deg per deg); rotated, the trend is gone.
_fx = json.loads((Path(__file__).resolve().parent.parent / "tests/fixtures/points-wind/hrrr-gfs-500hpa-2026122812-f006.json").read_text())["points"]
_dir = lambda u, v: (m.math.degrees(m.math.atan2(-u, -v)) + 360) % 360
def _trend(rot):
    xs, ys = [], []
    for r in _fx:
        u, v = m.earth_relative(r["u_grid"], r["v_grid"], r["cell_lon"], cone, 262.5) if rot else (r["u_grid"], r["v_grid"])
        xs.append(r["cell_lon"]); ys.append(((_dir(u, v) - _dir(r["gfs_u"], r["gfs_v"]) + 180) % 360) - 180)
    mx, my = sum(xs) / len(xs), sum(ys) / len(ys)
    return sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sum((x - mx) ** 2 for x in xs), sum(abs(y) for y in ys) / len(ys)
(_s0, _e0), (_s1, _e1) = _trend(False), _trend(True)
assert len(_fx) >= 20 and _s0 < -0.4 and abs(_s1) < 0.15 and _e1 < 0.6 * _e0, (len(_fx), _s0, _s1, _e0, _e1)
# in the collector: every u/v pair is turned at its grid cell's longitude; one grid-relative component alone is refused
wc_ = m.Collector("hrrr", m.dt.datetime(2026, 12, 28, 12, tzinfo=m.UTC), [{"id": "a", "lat": 46.5, "lon": -67.5}, {"id": "b", "lat": 39, "lon": -97.5}])
wc_.rot, wc_.rot_lons = {"UGRD": (cone, 262.5), "VGRD": (cone, 262.5)}, [-67.5, -97.5]
wraw = {"wind_u_10m": [[10.0, None], [10.0, 3.0]], "wind_v_10m": [[0.0, 5.0], [0.0, 4.0]]}
wc_.rotate_winds(wraw)
assert wraw["wind_u_10m"][1] == [10.0, 3.0] and wraw["wind_v_10m"][0][1] == 5.0 and abs(wraw["wind_v_10m"][0][0] + 10 * m.math.sin(m.math.radians(cone * 30))) < 1e-9
assert wc_.rotated == {"cone": round(cone, 6), "LoV": 262.5}
hw, _ = m.hourly_for(wraw, {"wind_u_10m": "m s**-1"}, 0)
assert hw["wind_direction_10m"][0] == round((_dir(*m.earth_relative(10.0, 0.0, -67.5, cone, 262.5)) + 360) % 360) and hw["wind_speed_10m"][1] is None
wc_.rot = {"UGRD": (cone, 262.5)}
try: wc_.rotate_winds(wraw); raise AssertionError("one grid-relative component must be refused")
except SystemExit: pass
assert m.Collector("gfs", m.dt.datetime(2026, 12, 28, 12, tzinfo=m.UTC), []).rot == {}, "earth-relative models are never turned"
rc_ = m.Collector("hrrr", m.dt.datetime(2026, 12, 28, 12, tzinfo=m.UTC), [{"id": "a", "lat": 46.5, "lon": -67.5}])  # through run()
rc_.m = {**rc_.m, "hours": lambda _c: [1], "fields": {"wind_u_10m": ("UGRD", "10 m above ground", "inst"), "wind_v_10m": ("VGRD", "10 m above ground", "inst")}}
rc_._idx = lambda h: m.inventory("1:0:d=2026122812:UGRD:10 m above ground:1 hour fcst:\n2:100:d=2026122812:VGRD:10 m above ground:1 hour fcst:\n3:200:d=x:END:x:y:")
def _rdec(h, rng, var):  # what decode records for a grid-relative HRRR record
    rc_.rot[var], rc_.rot_lons = (cone, 262.5), [-67.5]; return [10.0 if var == "UGRD" else 0.0], "m s**-1", None
rc_.decode = _rdec
_, rraw, _, _, _, rerr = rc_.run()
assert not rerr and (round(rraw["wind_u_10m"][0][0], 6), round(rraw["wind_v_10m"][0][0], 6)) == tuple(round(x, 6) for x in m.earth_relative(10.0, 0.0, -67.5, cone, 262.5)), rraw
# decode reads the flag from the GRIB itself: a grid-relative wind on a grid we can't rotate is refused, not used as is
from eccodes import codes_grib_new_from_samples, codes_set, codes_get_message, codes_release as _rel
def _msg(rel, grid="regular_ll"):
    g = codes_grib_new_from_samples("GRIB2")
    try:
        for k_, v_ in (("dataDate", 20261228), ("dataTime", 1200), ("discipline", 0), ("parameterCategory", 2), ("parameterNumber", 2),
                       ("typeOfFirstFixedSurface", 103), ("scaledValueOfFirstFixedSurface", 10), ("forecastTime", 6)): codes_set(g, k_, v_)
        codes_set(g, "uvRelativeToGrid", rel)
        return codes_get_message(g)
    finally: _rel(g)
_fetch, dc = m.fetch, m.Collector("gfs", m.dt.datetime(2026, 12, 28, 12, tzinfo=m.UTC), [{"id": "a", "lat": 30.0, "lon": 15.0}])  # inside the sample grid
try:
    m.fetch = lambda url, rng=None, **kw: _msg(0)
    dc.decode(6, (0, 1), "UGRD"); assert dc.rot == {}, "earth-relative: nothing to turn"
    m.fetch = lambda url, rng=None, **kw: _msg(1)
    try: dc.decode(6, (0, 1), "UGRD"); raise AssertionError("grid-relative on a lat-lon grid must be refused")
    except ValueError as e: assert "no rotation is known" in str(e), e
finally: m.fetch = _fetch

# NBM snow odds (ws0/ws4): ASNOW exceedance probabilities, one 6 h window ending on each synoptic hour through f054,
# never the 1 h windows NBM also writes, never chained or summed. Record shapes copied from the real 2026-12-28 12Z files.
SIX = [x[2] for x in m.SNOW_ODDS_IN]
def odds_rows(cyc_h, drop=()):
    def rows(h):
        recs = [("TMP", "2 m above ground", f"{h} hour fcst", "")]
        recs += [("ASNOW", "surface", f"{h-1}-{h} hour acc fcst", f"prob >{t}") for t in ("0.00254", "0.0127", "0.0254", "0.1016")]
        if (cyc_h + h) % 6 == 0 and 6 <= h <= m.SNOW_ODDS_LAST:
            recs += [("ASNOW", "surface", f"{h-6}-{h} hour acc fcst", f"prob >{t}") for t in SIX if (h, t) not in drop]
        return m.inventory("\n".join(f"{i+1}:{1000*(i+1)}:d=20261228{cyc_h:02d}:{v}:{lv}:{t}:{q}{':prob fcst 255/255' if q else ''}"
                                     for i, (v, lv, t, q) in enumerate(recs)) + "\n999:999000:d=x:END:x:y:")
    return rows
picked = []
def odds_decode(h, rng, var):
    picked.append((h, rng)); return [101.0 if h == 54 else -1.0 if h == 48 else 40.0], "%", None
oc = m.Collector("nbm", m.dt.datetime(2026, 12, 28, 12, tzinfo=m.UTC), [{"id": "x", "lat": 39.0, "lon": -84.7}])
ohrs = list(range(1, 49)) + [51, 54, 57, 60]
oc.m = {**oc.m, "hours": lambda _c: ohrs, "fields": {k: v for k, v in oc.m["fields"].items() if k.startswith("snowfall_probability_gt_")}}
oc._idx = odds_rows(12, drop={(30, "0.0254")})
oc.decode = odds_decode
hrs, raw, units, missing, unavailable, errors = oc.run()
assert not errors and len(oc.m["fields"]) == 8, errors
s1 = oc.spans["snowfall_probability_gt_1in"]
assert sorted(s1.values()) == [(h - 6, h) for h in range(6, 55, 6) if h != 30], s1
assert unavailable == {"snowfall_probability_gt_1in": [ohrs.index(30)]}, "a missing window is a gap; f057/f060 (none published) are not"
assert all(h % 6 == 0 for h, _ in picked) and len(picked) == 8 * 9 - 1, "only the 6 h windows are read (71 = 8 x 9 - 1 dropped)"
rows30 = odds_rows(12)(30)
assert m.find_prob_window(rows30, "ASNOW", "surface", 24, 30, "prob >0.0254") != m.find_prob(rows30, "ASNOW", "surface", "29-30 hour acc fcst", "prob >0.0254")
hh, iv = m.hourly_for(raw, units, 0, hrs, oc.spans, oc.cycle)
assert all(v is None for v in hh["snowfall_probability_gt_4in"]), "window odds are never hourly values"
w = iv["snowfall_probability_gt_4in"]
assert [(x["s"], x["e"]) for x in w][:2] == [("2026-12-28T12:00Z", "2026-12-28T18:00Z"), ("2026-12-28T18:00Z", "2026-12-29T00:00Z")] and w[-1]["e"] == "2026-12-30T18:00Z", w[:2]
assert [x["v"] for x in w][-2:] == [0.0, 100.0] and len(iv["snowfall_probability_gt_1in"]) == 8, "clamped to 0-100; the gap is left out, not filled"
oc13 = m.Collector("nbm", m.dt.datetime(2026, 12, 28, 13, tzinfo=m.UTC), [{"id": "x", "lat": 39.0, "lon": -84.7}])
oc13.m = oc.m; oc13._idx = odds_rows(13); oc13.decode = odds_decode
oc13.run()
assert sorted(oc13.spans["snowfall_probability_gt_0p1in"].values())[:2] == [(5, 11), (11, 17)], "an off-hour run: windows still end on 00/06/12/18Z"
fd = m.feed_dict("nbm", oc.cycle, m.MODELS["nbm"], "", [], [], {}, {}, {}, {}, {})
assert fd["snowfallProbability"].startswith("exceedance probability per published window, never summed")
assert all(m.UNITS[k] == "%" for k in m.SNOW_ODDS) and m.SNOW_ODDS["snowfall_probability_gt_12in"][2] == "probacc6:prob >0.3048"
assert [round(x[0] * 0.0254, 5) for x in m.SNOW_ODDS_IN] == [float(x[2]) for x in m.SNOW_ODDS_IN], "inch labels match the metre thresholds"
eidx = '{"date": "20261226", "time": "1200", "type": "pf", "number": "7", "step": "6", "levtype": "sfc", "param": "tp", "_offset": 10, "_length": 5}\n' \
       '{"date": "20261226", "time": "1200", "type": "fc", "step": "6", "levtype": "pl", "levelist": "500", "param": "t", "_offset": 15, "_length": 5}'
er = m.ecmwf_inventory(eidx)
assert len(er) == 1 and er[0][1:] == (10, 14) and er[0][0][3:7] == ["APCP", "surface", "0-6 hour acc fcst", "ENS=+7"], er
assert m.acc_windows(er, "APCP", "surface", 6, m.MODELS["ens"]["ens"]) == {0: (10, 14)}
two = eidx.split("\n")[0] + "\n" + eidx.split("\n")[0].replace('"number": "7"', '"number": "8"').replace('"_offset": 10', '"_offset": 20')
# AIFS Single: ECMWF open data, every run, 6-hourly to 168 h, the same mirror swap as IFS and ENS
a18 = m.dt.datetime(2026, 12, 27, 18, tzinfo=m.UTC)
assert m.MODELS["aifs"]["key"](a18, 6) == "20261227/18z/aifs-single/0p25/oper/20261227180000-6h-oper-fc.grib2"
assert m.MODELS["aifs"]["hours"](a18) == list(range(0, 169, 6)) and m.MODELS["aifs"]["license"] == "CC-BY-4.0"
assert m.index_url(m.MODELS["aifs"], a18, 6, None).endswith("/20261227180000-6h-oper-fc.index")
assert set(m.MODELS["aifs"]["fields"]) <= set(m.MODELS["ifs"]["fields"]) and "wind_gusts_10m" not in m.MODELS["aifs"]["fields"]
assert m.MIRRORS["aifs"] == m.MIRRORS["ifs"] == m.MIRRORS["ens"]
assert "AIFS" in m.MODELS["aifs"]["attribution"] and "CC BY 4.0" in m.MODELS["aifs"]["attribution"]
c7 = m.Collector("ens", m.dt.datetime(2026, 12, 26, 12, tzinfo=m.UTC), [], member="p07")
c8 = m.Collector("ens", m.dt.datetime(2026, 12, 26, 12, tzinfo=m.UTC), [], member="p08")
assert m.acc_windows(m.ecmwf_inventory(two), "APCP", "surface", 6, c7.ens) == {0: (10, 14)}, "member 7 must not take member 8"
assert m.acc_windows(m.ecmwf_inventory(two), "APCP", "surface", 6, c8.ens) == {0: (20, 24)}
assert m.Collector("gefs", m.dt.datetime(2026, 12, 26, 12, tzinfo=m.UTC), [], member="c00").ens == r"ENS=(low-res ctl|hi-res ctl)"
assert m.convert("precipitation", 0.0021, "m") == 2.1 and m.convert("cloud_cover", 0.5, "(0 - 1)") == 50.0


# ---- Winter parity fields (ws5, heads-up#84 8196818604) ----
# Day-labelled running totals: HRRR writes ASNOW and FRZR at f24 and f48 as "0-1 day" / "0-2 day acc fcst". They're read in
# hours only when no hour-labelled window exists, so the GFS (which writes both "18-24 hour" and "0-1 day") is unchanged.
dl = m.inventory("1:0:d=2026122912:ASNOW:surface:0-1 day acc fcst:\n2:100:d=2026122912:APCP:surface:18-24 hour acc fcst:\n"
                 "3:200:d=2026122912:APCP:surface:0-1 day acc fcst:\n4:300:d=2026122912:ASNOW:surface:0-2 day acc fcst:\n9:900:d=x:END:x:y:")
assert m.acc_windows(dl, "ASNOW", "surface", 24) == {0: (0, 99)}, "a 0-1 day total is the 0-24 h window"
assert m.acc_windows(dl, "ASNOW", "surface", 48) == {0: (300, 899)} and m.acc_windows(dl, "ASNOW", "surface", 23) == {}
assert m.acc_windows(dl, "APCP", "surface", 24) == {18: (100, 199)}, "an hour-labelled window wins: the GFS keeps its records"

# HRRR snow and ice: each hour is the difference of two running totals; WEASD's own 1 h window is read as published
HCYC = m.dt.datetime(2026, 12, 29, 12, tzinfo=m.UTC)
def hrrr_rows(h):
    tot = "anl" if h == 0 else (f"0-{h // 24} day acc fcst" if h % 24 == 0 else f"0-{h} hour acc fcst")
    recs = [("ASNOW", tot), ("FRZR", tot), ("WEASD", f"{h} hour fcst")] + ([("WEASD", f"{h-1}-{h} hour acc fcst"), ("WEASD", tot)] if h else [])
    return m.inventory("\n".join(f"{i+1}:{10000*h + 100*(i+1)}:d=2026122912:{v}:surface:{t}:" for i, (v, t) in enumerate(recs)) + "\n99:99999999:d=x:END:x:y:")
REC = {}
for h in range(0, 50):
    for row, a, b in hrrr_rows(h): REC[a] = (row[3], row[5], h)
def hrrr_decode(h, rng, var):
    v, t, hh = REC[rng[0]]
    assert hh == h and v == var, (h, rng, var)
    if t.endswith("hour fcst"): raise AssertionError("the snowpack (WEASD N hour fcst) must never be read")
    if v == "ASNOW": return [0.002 * h if h != 30 else 0.002 * 30 - 0.0000004], "unknown", None  # metres, running total
    if v == "FRZR": return [0.5 * max(0, h - 40)], "kg m**-2", None
    if v == "WEASD":
        if t == f"{h-1}-{h} hour acc fcst": return [1.5], "kg m**-2", None
        raise AssertionError(f"WEASD must be read from its 1 h window, not {t}")
hc = m.Collector("hrrr", HCYC, [{"id": "x", "lat": 39.0, "lon": -84.7}])
hc.m = {**hc.m, "hours": lambda _c: list(range(0, 49)), "fields": {k: v for k, v in hc.m["fields"].items() if k in m.HRRR_WINTER}}
hc._idx = hrrr_rows; hc.decode = hrrr_decode
hrs, raw, units, missing, unavailable, errors = hc.run()
assert not errors and not unavailable and not missing, (errors, unavailable, missing)
hh, iv = m.hourly_for(raw, {**units, **hc.m["units"]}, 0, hrs, hc.spans, HCYC)
assert hh["snowfall"][0] is None and all(v == 0.2 for v in hh["snowfall"][1:30] + hh["snowfall"][31:]), hh["snowfall"][20:32]
assert hh["snowfall"][24] == 0.2 and hh["snowfall"][48] == 0.2, "f24 and f48 ('0-1 day', '0-2 day') minus the hour before"
assert hh["snow_water_equivalent"][1:] == [1.5] * 48 and hh["freezing_rain"][41:44] == [0.5, 0.5, 0.5] and hh["freezing_rain"][40] == 0.0
assert not iv, "every HRRR hour is a 1 h value: nothing under intervals"
assert hc.spans["snowfall"][hrs.index(24)] == (23, 24) and hc.spans["freezing_rain"][hrs.index(48)] == (47, 48)
assert m.convert("snowfall", -0.0000004, "m") == 0.0, "differencing noise in a running total never goes negative"
fdh = m.feed_dict("hrrr", HCYC, m.MODELS["hrrr"], "", [], [], {}, {}, {}, {}, {})
assert "HRRR ASNOW" in fdh["snowfall"] and "running totals" in fdh["snowfall"] and "not WEASD the snowpack" in fdh["snowWaterEquivalent"]
assert "not ice accretion" in fdh["freezingRain"] and fdh["snowWaterEquivalent"].endswith("no ratio is applied")
fdg = m.feed_dict("gfs", HCYC, m.MODELS["gfs"], "", [], [], {}, {}, {}, {}, {})
assert "publishes no snowfall depth" in fdg["snowfall"] and "snowfall" not in m.MODELS["gfs"]["fields"] and "snow_water_equivalent" not in m.MODELS["gfs"]["fields"]
assert {"rain_flag", "snow_flag", "freezing_rain_flag", "ice_pellets_flag", "surface_pressure", "soil_temperature_0_10cm"} <= set(m.MODELS["gfs"]["fields"])
assert "GFS TSOIL 0-0.1 m" in fdg["soilTemperature"] and "instantaneous" in fdg["flagTiming"]
assert "snowfall" not in m.MODELS["gefs"]["fields"] and "snow_water_equivalent" not in m.MODELS["gefs"]["fields"], "GEFS has no snowfall record"
assert set(m.MODELS["rrfs"]["fields"]) == set(m.COMMON), "RRFS is untouched"

# NBM percentiles: only the 6 h windows ending 00/06/12/18Z through f054, never the 1 h ones; under intervals
def pct_rows(h):
    recs = [("ASNOW", f"{h-1}-{h} hour acc@(fcst,dt=1 hour),missing=0", f"{q}% level") for q in (10, 50, 90)]
    if (12 + h) % 6 == 0 and 6 <= h <= 54:
        recs += [("ASNOW", f"{h-6}-{h} hour acc@(fcst,dt=6 hour),missing=0", f"{q}% level") for q in (10, 50, 90) if (h, q) != (30, 50)]
    return m.inventory("\n".join(f"{i+1}:{1000*(i+1)}:d=2026122912:{v}:surface:{t}:{q}" for i, (v, t, q) in enumerate(recs)) + "\n999:999000:d=x:END:x:y:")
pk = []
def pct_decode(h, rng, var): pk.append(h); return [0.0254 * (rng[0] // 1000)], "unknown", None
pc = m.Collector("nbm", HCYC, [{"id": "x", "lat": 39.0, "lon": -84.7}])
pc.m = {**pc.m, "hours": lambda _c: list(range(1, 49)) + [51, 54, 57, 60], "fields": dict(m.SNOW_PCT)}
pc._idx = pct_rows; pc.decode = pct_decode
hrs, raw, units, missing, unavailable, errors = pc.run()
assert not errors and unavailable == {"snowfall_p50": [hrs.index(30)]}, unavailable
assert all(h % 6 == 0 for h in pk) and len(pk) == 3 * 9 - 1, "only the 6 h percentile windows are read"
hh, iv = m.hourly_for(raw, {**units, **m.MODELS["nbm"]["units"]}, 0, hrs, pc.spans, HCYC)
assert all(v is None for v in hh["snowfall_p50"]) and len(iv["snowfall_p50"]) == 8 and len(iv["snowfall_p90"]) == 9
assert iv["snowfall_p10"][0] == {"s": "2026-12-29T12:00Z", "e": "2026-12-29T18:00Z", "v": 10.16}, iv["snowfall_p10"][0]
assert m.find_pct_window(pct_rows(24), "ASNOW", "surface", 18, 24, "50% level") and not m.find_pct_window(pct_rows(24), "ASNOW", "surface", 23, 24, "50% level")
assert {"ice_accumulation", "snowfall_p10", "snowfall_p50", "snowfall_p90"} <= set(m.MODELS["nbm"]["fields"]) and "snow_liquid_ratio" not in m.MODELS["nbm"]["fields"]
assert m.FIELD_SET_MODELS["nbm-ratio"] == ("nbm",) and m.FIELD_SET_MODELS["ens-ptype"] == ("ens",), "the costly fields stay opt-in"

# ECMWF: sf (accumulated from the start), ptype, sp and the top soil layer from the open-data index
ex = "\n".join(json.dumps({"date": "20261229", "time": "0000", "type": t, "step": "24", "levtype": lt, "param": p, "_offset": o, "_length": 10, **x})
               for t, lt, p, o, x in [("fc", "sfc", "sf", 0, {}), ("fc", "sfc", "ptype", 10, {}), ("fc", "sfc", "sp", 20, {}),
                                      ("fc", "sol", "sot", 30, {"levelist": "1"}), ("fc", "sol", "sot", 40, {"levelist": "2"}),
                                      ("pf", "sfc", "sf", 50, {"number": "7"})])
er = m.ecmwf_inventory(ex)
assert [r[0][3:7] for r in er] == [["SF", "surface", "0-24 hour acc fcst", ""], ["PTYPE", "surface", "24 hour fcst", ""], ["PRES", "surface", "24 hour fcst", ""],
                                   ["TSOIL", "soil layer 1", "24 hour fcst", ""], ["SF", "surface", "0-24 hour acc fcst", "ENS=+7"]], [r[0][3:7] for r in er]
assert m.acc_windows(er, "SF", "surface", 24, m.Collector("ens", HCYC, [], member="p07").ens) == {0: (50, 59)} and m.find(er, "TSOIL", "soil layer 1", "24 hour fcst") == (30, 39)
assert m.convert("snow_water_equivalent", 0.0021, "m of water equivalent") == 2.1 and m.convert("snow_water_equivalent", 2.1, "kg m**-2") == 2.1
assert m.convert("snow_water_equivalent", -0.00001, "m of water equivalent") == 0.0 and m.convert("freezing_rain", 1.234, "kg m**-2") == 1.23
for bad in (("snow_water_equivalent", 1.0, "m"), ("freezing_rain", 1.0, "m"), ("snowfall_p50", 1.0, "kg m**-2")):
    try: m.convert(*bad); raise AssertionError(f"unknown unit accepted: {bad}")
    except ValueError: pass
assert m.convert("snowfall_p50", 0.0254, "m") == 2.54 and m.convert("ptype_code", 5.0000001, "(Code table 4.201)") == 5
assert m.convert("soil_temperature_l1", 276.6187, "K") == 3.5
assert "snow_water_equivalent" not in m.MODELS["ens"]["fields"] and "ptype_code" not in m.MODELS["ens"]["fields"], "ENS snow and type are opt-in"
assert m.FIELD_SETS["ens-snow"] == {"snow_water_equivalent": ("SF", "surface", "acc")} and m.FIELD_SET_ONLY == {"ens-snow"} and m.FIELD_SET_MODELS["ens-snow"] == ("ens",)
assert {"snow_water_equivalent", "ptype_code", "surface_pressure", "soil_temperature_l1"} <= set(m.MODELS["ifs"]["fields"]) and "snow_water_equivalent" in m.MODELS["aifs"]["fields"]
codes = [0, 1, 5, 6, 7, 8, 12, 3, 2, None]
eh, _ = m.hourly_for({"ptype_code": [codes]}, {"ptype_code": "(Code table 4.201)"}, 0)
assert eh["ptype"] == [None, "rain", "snow", "snow", "mix", "sleet", "freezing_rain", "freezing_rain", None, None], eh["ptype"]
eq, er_ = m.quality_for(eh, {}, {"ptype_code": codes}, [f"t{i}" for i in range(10)], list(range(1, 11)), {"ptype_code": {9}}, {}, {"ptype_code": ["no PTYPE record"]}, set())
assert eq["ptype"] == {"na": [0], "missing": [8], "upstream_unavailable": [9]} and eq["ptype_code"] == {"upstream_unavailable": [9]}, eq
fdi = m.feed_dict("ifs", HCYC, m.MODELS["ifs"], "", [], [], {}, {}, {}, {}, {})
assert "12 freezing drizzle -> freezing_rain" in fdi["ptype"] and "instantaneous" in fdi["flagTiming"] and "ECMWF sf" in fdi["snowWaterEquivalent"] and "sot level 1" in fdi["soilTemperature"]
assert "ECMWF sf" in m.feed_dict("ens", HCYC, {**m.MODELS["ens"], "fields": m.FIELD_SETS["ens-snow"]}, "", [], [], {}, {}, {}, {}, {})["snowWaterEquivalent"]
assert "snowWaterEquivalent" not in m.feed_dict("ens", HCYC, m.MODELS["ens"], "", [], [], {}, {}, {}, {}, {}), "the default ENS file says nothing about snow"
print("ok - winter parity fields")

def check_feed(path):
    f = json.loads(Path(path).read_text())
    assert f["schema"] == 2 and f["method"] == "noaa-points-v1"
    n = len(f["times"])
    assert n and f["points"]
    for p in f["points"]:
        assert p["grid"]["dist_km"] < 20, p["grid"]
        assert p["members"], "at least one member"
        for name, arr in ((n, a) for mem in p["members"].values() for n, a in mem["hourly"].items()):
            assert len(arr) == n, name
            assert name in f["units"], name
            if name == "ptype": assert "instantaneous" in f["flagTiming"], "say the flags are instantaneous"
            if name == "ptype": assert all(v in (None, "rain", "snow", "sleet", "freezing_rain", "mix") for v in arr); continue
            assert all(v is None or (isinstance(v, (int, float)) and math.isfinite(v)) for v in arr), name
            if name == "temperature_2m": assert all(v is None or -60 < v < 55 for v in arr)
            if name == "precipitation": assert all(v is None or 0 <= v < 300 for v in arr)
            if name.endswith("_flag"): assert all(v in (None, 0, 1) for v in arr), name
            if name.startswith("ptype_probability_"): assert all(v is None or 0 <= v <= 100 for v in arr) and "Unconditional" in f["ptypeProbability"], name
            if name == "thunder_probability": assert all(v is None or 0 <= v <= 100 for v in arr), name
            if name.startswith("snowfall_probability_gt_"): assert all(v is None for v in arr) and "never summed" in f["snowfallProbability"], name
            if name == "snowfall": assert all(v is None or 0 <= v < 200 for v in arr), name
            if name.startswith("snowfall_p"): assert all(v is None for v in arr) and "never added up" in f["snowfallPercentiles"], name
            if name == "snow_water_equivalent": assert all(v is None or 0 <= v < 200 for v in arr) and "Not a depth" in f["snowWaterEquivalent"], name
            if name in ("freezing_rain", "ice_accumulation"): assert all(v is None or 0 <= v < 100 for v in arr), name
            if name == "ptype_code": assert all(v is None or (isinstance(v, int) and 0 <= v <= 255) for v in arr), name
            if name == "snow_liquid_ratio": assert all(v is None or 0 <= v <= 100 for v in arr), name
            if name.startswith("soil_temperature"): assert all(v is None or -60 < v < 70 for v in arr), name
            if name == "surface_pressure": assert all(v is None or 400 < v < 1100 for v in arr), name
            if name in ("cloud_cover", "frozen_precip_percent"): assert all(v is None or 0 <= v <= 100 for v in arr), name
    if "snowfall" in f["units"]:  # only a model's own snowfall, never a conversion (an owner decision)
        assert f["model"] in ("nbm", "hrrr") and "ASNOW" in f["snowfall"] and f["units"]["snowfall"] == "cm", f["snowfall"]
    if "thunder_probability" in f["units"]: assert "window probabilities" in f["thunderProbability"]
    assert f["license"] in ("public-domain", "CC-BY-4.0") and f["accumulation"] == "hour-ending"
    if f["license"] == "CC-BY-4.0": assert "ECMWF" in f["attribution"]
    assert set(f["units"].values()) <= {"°C", "kn", "m/s", "mm", "cm", "m", "%", "°", "J/kg", "K", "hPa", "0/1", "category", "ratio", "code"}, f["units"]
    for p in f["points"]:
        for lab, mem in p["members"].items():
            ivs = mem.get("intervals", {}).get("precipitation", [])
            spans = [(x["s"], x["e"]) for x in ivs]
            assert spans == sorted(spans) and all(a[1] <= b[0] for a, b in zip(spans, spans[1:])), f"{lab}: intervals overlap"
            assert all(x["v"] >= 0 for x in ivs)
            odds = [mem.get("intervals", {}).get(k, []) for k in m.SNOW_ODDS]  # 6 h windows ending 00/06/12/18Z, 0-100 %
            for x in (x for o in odds for x in o):
                s_, e_ = (m.dt.datetime.strptime(x[k], "%Y-%m-%dT%H:%MZ") for k in ("s", "e"))
                assert e_ - s_ == m.dt.timedelta(hours=6) and e_.hour % 6 == 0 and 0 <= x["v"] <= 100, x
            byw = {}
            for o in odds:
                for x in o: byw.setdefault(x["s"], []).append(x["v"])
            assert all(all(a >= b - 0.05 for a, b in zip(v, v[1:])) for v in byw.values() if len(v) == len(odds)), f"{lab}: odds rise with the threshold"
            hourly = mem["hourly"].get("precipitation", [])
            for t, v in zip(f["times"], hourly):
                if v is not None:  # an hourly total never sits inside an interval
                    assert not any(s < t <= e for s, e in spans), f"{lab}: hourly {t} inside an interval"
    check_quality(f)
    print(f"ok - feed {f['model']} {f['cycle']}: {n} steps, {len(f['points'])} points, missing {sorted(f['missing'])}")


def check_quality(f):
    """Data-quality contract v1: every null has exactly one code, no value has one, codes and indices are valid, and
    every code used has a reason."""
    assert f.get("qualityVersion") == 1 and "indices into times" in f["indexing"], "quality contract v1 header"
    n = len(f["times"])
    for p in f["points"]:
        for lab, mem in p["members"].items():
            q = mem["quality"]
            for name, arr in mem["hourly"].items():
                coded = {}
                for code, ix in q.get(name, {}).items():
                    assert code in m.QUALITY_CODES, f"{p['id']}/{lab}/{name}: unknown code {code}"
                    assert ix == sorted(set(ix)) and all(0 <= i < n for i in ix), f"{p['id']}/{lab}/{name}/{code}: bad indices"
                    assert f["qualityReasons"].get(name, {}).get(code), f"{name}/{code}: no reason given"
                    for i in ix:
                        assert i not in coded, f"{p['id']}/{lab}/{name}: index {i} has two codes"
                        coded[i] = code
                nulls = {i for i, v in enumerate(arr) if v is None}
                assert nulls == set(coded), (f"{p['id']}/{lab}/{name}: unflagged nulls {sorted(nulls - set(coded))[:5]}, "
                                             f"codes on values {sorted(set(coded) - nulls)[:5]}")
            assert set(q) <= set(mem["hourly"]), f"{p['id']}/{lab}: quality for a field not in hourly"


def publishable(path):
    """(ok, reason). A feed is published only if it decoded cleanly: no errors, no missing field, and no hour lost to a
    file that wasn't published yet. Gaps that are part of the model's design (hours between 3 or 6 h windows,
    visibility past its range) don't block."""
    f = json.load(open(path))
    if f["stats"]["errorCount"]: return False, f"{f['stats']['errorCount']} decode errors"
    if f["missing"]: return False, f"missing fields: {sorted(f['missing'])}"
    lost = sorted(k for k, v in f["unavailableWhy"].items() for r in (v if isinstance(v, list) else v) if "not published" in r)
    if lost: return False, f"hours lost to unpublished files in {lost}"
    return True, "ok"


ap = argparse.ArgumentParser(); ap.add_argument("--feed", nargs="*", default=[])
ap.add_argument("--publishable", help="exit 3 (with the reason) if this feed should not replace the published one")
a = ap.parse_args()
for p in a.feed: check_feed(p)
if a.publishable:
    ok, why = publishable(a.publishable)
    print(("publishable: " if ok else "not publishable: ") + why)
    if not ok: sys.exit(3)
print("ok - noaa-points offline checks")


# ---- stale and unavailable behaviour, with the network replaced (no eccodes, no requests) ----
def offline_build(missing_hours=(), members_missing=()):
    cyc = m.dt.datetime(2026, 12, 26, 12, tzinfo=m.UTC)
    def fake_fetch(url, rng=None, limit=0):
        h = int(url.split("wrfsfcf")[1][:2]) if "wrfsfcf" in url else int(url.split(".f")[-1][:3])
        if h in missing_hours or any(f"ge{x}." in url for x in members_missing): raise FileNotFoundError(url)
        tt = "anl" if h == 0 else f"{h} hour fcst"
        lines = [f"1:0:d=2026122612:TMP:2 m above ground:{tt}:", f"2:100:d=2026122612:APCP:surface:{max(h - 1, 0)}-{h} hour acc fcst:", "3:200:d=x:END:x:x:"]
        if "gefs" in url: lines = [l.replace(f"{tt}:", f"{tt}:ENS=+1") if "TMP" in l else l for l in lines]
        return "\n".join(lines).encode()
    def fake_decode(self, h, rng, var):
        self.grid.setdefault("g", [{"index": 0, "lat": 39.0, "lon": -84.7, "dist_km": 1.0}])
        self.evidence.append({"hour": h}); return [273.15 + h if var == "TMP" else 1.0], "K" if var == "TMP" else "kg m**-2", None
    orig = (m.fetch, m.Collector.decode, dict(m.MODELS["hrrr"]))
    m.fetch, m.Collector.decode = fake_fetch, fake_decode
    m.MODELS["hrrr"] = {**orig[2], "hours": lambda c: [0, 1, 2, 3], "fields": {"temperature_2m": m.COMMON["temperature_2m"], "precipitation": m.COMMON["precipitation"]}}
    m.IDX_CACHE.clear()
    try:
        return m.build("hrrr", cyc, [{"id": "cvg", "name": "CVG", "lat": 39.0, "lon": -84.7}], 2)[0]
    finally:
        m.fetch, m.Collector.decode = orig[0], orig[1]; m.MODELS["hrrr"] = orig[2]; m.IDX_CACHE.clear()


f = offline_build()
h = f["points"][0]["members"]["deterministic"]["hourly"]
assert h["temperature_2m"] == [0.0, 1.0, 2.0, 3.0] and h["precipitation"] == [None, 1.0, 1.0, 1.0], h
assert f["unavailableHours"] == {} and f["missing"] == {}
assert f["points"][0]["members"]["deterministic"]["quality"] == {"precipitation": {"na": [0]}}  # no accumulation at f000
assert "analysis time" in f["qualityReasons"]["precipitation"]["na"]
check_quality(f)

f = offline_build(missing_hours=(2,))  # a forecast hour not yet published: null with the reason, the rest intact
h = f["points"][0]["members"]["deterministic"]["hourly"]
assert h["temperature_2m"] == [0.0, 1.0, None, 3.0], h
assert h["precipitation"][2] is None and h["precipitation"][1] == 1.0
assert f["unavailableHours"]["temperature_2m"] == [2]
assert any("forecast-hour file not published" in r for r in f["unavailableWhy"]["temperature_2m"])
assert f["points"][0]["members"]["deterministic"]["quality"] == {"temperature_2m": {"upstream_unavailable": [2]},
                                                                 "precipitation": {"na": [0], "upstream_unavailable": [2]}}
assert "not published" in f["qualityReasons"]["temperature_2m"]["upstream_unavailable"]
check_quality(f)
import copy
for bad in ("unflagged", "on a value", "unknown code", "no reason"):  # the checker refuses each break of the contract
    g = copy.deepcopy(f); q = g["points"][0]["members"]["deterministic"]["quality"]
    if bad == "unflagged": q["temperature_2m"] = {}
    if bad == "on a value": q["temperature_2m"]["upstream_unavailable"] = [1, 2]
    if bad == "unknown code": q["temperature_2m"] = {"zero": [2]}
    if bad == "no reason": g["qualityReasons"].pop("temperature_2m")
    try: check_quality(g); raise RuntimeError(bad)
    except AssertionError: pass
try:
    offline_build(missing_hours=(0, 1, 2, 3))  # nothing published: the run fails loudly, no empty file is written
    raise AssertionError("a cycle with no files must not produce a feed")
except SystemExit as e:
    assert "no .idx files found" in str(e) or "no member files" in str(e), e

# quality_for, one case per rule (synthetic values)
T = ["2026-12-28T18:00Z", "2026-12-28T19:00Z", "2026-12-28T20:00Z", "2026-12-28T21:00Z"]
H = [0, 1, 2, 3]
hv = {"precipitation": [None, None, None, 0.0], "rain_flag": [0, 1, None, 0], "snow_flag": [0, 0, None, 0],
      "freezing_rain_flag": [0, 0, None, 0], "ice_pellets_flag": [0, 0, None, 0], "ptype": [None, "rain", None, None],
      "frozen_precip_percent": [None, None, 40.0, None], "temperature_2m": [1.0, None, None, 2.0],
      "wind_speed_10m": [3.0, None, None, 4.0], "wind_direction_10m": [90, None, None, 180]}
iv = {"precipitation": [{"s": "2026-12-28T18:00Z", "e": "2026-12-28T21:00Z", "v": 0.4}]}
rk = {"frozen_precip_percent": [-50.0, None, 40.0, -50.0], "wind_u_10m": [1.0, None, 1.0, 1.0], "wind_v_10m": [1.0, 1.0, None, 1.0]}
q, why = m.quality_for(hv, iv, rk, T, H, {"temperature_2m": {1}, "rain_flag": {2}, "snow_flag": {2}, "freezing_rain_flag": {2},
                                          "ice_pellets_flag": {2}, "wind_u_10m": {1}},
                       {"temperature_2m": {2}, "wind_v_10m": {2}}, {"temperature_2m": ["no TMP record at this hour (1 steps)"]},
                       {"precipitation"})
assert q["precipitation"] == {"na": [0, 1, 2]}, q            # f000 analysis is inside the interval here: interval wins
assert q["ptype"] == {"na": [0, 3], "upstream_unavailable": [2]}, q  # all flags 0 = nothing falling; a lost flag = upstream
assert q["frozen_precip_percent"] == {"na": [0, 3], "missing": [1]}, q  # -50 sentinel = na; a plain gap stays missing
assert q["temperature_2m"] == {"upstream_unavailable": [1], "error": [2]}, q
assert q["wind_speed_10m"] == {"upstream_unavailable": [1], "error": [2]} == q["wind_direction_10m"], q
assert q["rain_flag"] == {"upstream_unavailable": [2]} and "nothing falling" in " ".join(why["ptype"]["na"])
q, _ = m.quality_for({"precipitation": [None, 1.0]}, {}, {}, T[:2], H[:2], {}, {}, {}, {"precipitation"})
assert q == {"precipitation": {"na": [0]}}, q                  # no interval: f000 accumulation is na by the analysis rule
q, _ = m.quality_for({"visibility": [None, 5.0]}, {}, {}, T[:2], H[:2], {}, {}, {}, set())
assert q == {"visibility": {"missing": [0]}}, q                # a null with no recorded cause is never called na
assert m.ecmwf_inventory('{"param": "10fg3", "levtype": "sfc", "step": "99", "_offset": 5, "_length": 10, "date": "20261228", "time": "1200"}')[0][0][3:6] == ["GUST", "surface", "99 hour fcst"]

# latest_cycle: the newest cycle is incomplete (last hour not out yet), so the one before is chosen
calls = []
def fetch_lc(url, rng=None, limit=0):
    calls.append(url)
    if "hrrr.t12z" in url: raise FileNotFoundError(url)
    return b"1:0:d=x:TMP:2 m above ground:anl:"
def exists_lc(url):   # the every-hour completeness check uses HEAD requests: answer them from the same fake, offline
    calls.append(url)
    return "hrrr.t12z" not in url
orig, orig_exists = m.fetch, m.exists; m.fetch, m.exists = fetch_lc, exists_lc
try:
    got = m.latest_cycle("hrrr", now=m.dt.datetime(2026, 12, 26, 12, 40, tzinfo=m.UTC))
finally:
    m.fetch, m.exists = orig, orig_exists
assert got == m.dt.datetime(2026, 12, 26, 11, tzinfo=m.UTC), got
assert calls[0].endswith("hrrr.t12z.wrfsfcf48.grib2.idx"), "completeness is judged by the last forecast hour"
calls.clear(); m.fetch, m.exists = fetch_lc, exists_lc
try:
    got = m.latest_cycle("hrrr", now=m.dt.datetime(2026, 12, 26, 14, 40, tzinfo=m.UTC), every=6)
finally:
    m.fetch, m.exists = orig, orig_exists
assert got == m.dt.datetime(2026, 12, 26, 6, tzinfo=m.UTC), got  # 12Z incomplete in the fake, so the 06Z 48 h run
assert calls[0].endswith("hrrr.t12z.wrfsfcf48.grib2.idx")
import tempfile
for body, want in (({"stats": {"errorCount": 0}, "missing": {}, "unavailableWhy": {"visibility": {"no VIS surface record at this hour": 38}}}, True),
                   ({"stats": {"errorCount": 2}, "missing": {}, "unavailableWhy": {}}, False),
                   ({"stats": {"errorCount": 0}, "missing": {"cape": "x"}, "unavailableWhy": {}}, False),
                   ({"stats": {"errorCount": 0}, "missing": {}, "unavailableWhy": {"temperature_2m": ["forecast-hour file not published (3 steps)"]}}, False)):
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as tf: json.dump(body, tf)
    assert publishable(tf.name)[0] is want, body
print("ok - stale and unavailable checks")


# ---- one HRRR pass for two point sets (sites + Snowmaking region): each file must equal its own separate run ----
def offline_sets(sets, dry=()):
    """build_sets over the given point sets with the network replaced. A point's values depend on the point only (as a
    grid cell's do); precipitation is null at points whose id is in dry, to exercise "missing" per set."""
    cyc = m.dt.datetime(2026, 12, 26, 12, tzinfo=m.UTC)
    def fake_fetch(url, rng=None, limit=0):
        h = int(url.split("wrfsfcf")[1][:2])
        tt = "anl" if h == 0 else f"{h} hour fcst"
        return "\n".join([f"1:0:d=2026122612:TMP:2 m above ground:{tt}:", f"2:100:d=2026122612:APCP:surface:{max(h - 1, 0)}-{h} hour acc fcst:",
                          "3:200:d=x:END:x:x:"]).encode()
    def fake_decode(self, h, rng, var):
        near = self.grid.setdefault("g", [{"index": round(p["lat"] * 1000 - p["lon"]), "lat": p["lat"], "lon": p["lon"], "dist_km": 1.0} for p in self.points])
        with self.lock: self.evidence.append({"hour": h, "var": var})
        if var == "TMP": return [273.15 + h + p["lat"] / 10 for p in self.points], "K", near
        return [None if p["id"] in dry else p["lat"] / 100 for p in self.points], "kg m**-2", near
    orig = (m.fetch, m.Collector.decode, dict(m.MODELS["hrrr"]))
    m.fetch, m.Collector.decode = fake_fetch, fake_decode
    m.MODELS["hrrr"] = {**orig[2], "hours": lambda c: [0, 1, 2, 3], "fields": {"temperature_2m": m.COMMON["temperature_2m"], "precipitation": m.COMMON["precipitation"]}}
    m.IDX_CACHE.clear()
    try:
        return m.build_sets("hrrr", cyc, sets, 2)
    finally:
        m.fetch, m.Collector.decode = orig[0], orig[1]; m.MODELS["hrrr"] = orig[2]; m.IDX_CACHE.clear()


def same_bytes(f):  # everything but the two run-time fields
    return json.dumps({**f, "generatedAt": None, "stats": {**f["stats"], "seconds": None}}, separators=(",", ":"), ensure_ascii=False)


SITES = [{"id": "cvg", "name": "CVG", "lat": 39.04456, "lon": -84.67229}, {"id": "den", "name": "Denver (DEN)", "lat": 39.8561, "lon": -104.6737}]
REGION = [{"id": f"g{la}_{lo}", "name": f"{la}N {lo}W", "lat": la, "lon": -lo} for la in (37, 38, 39) for lo in (80, 81)]
for dry in ((), tuple(p["id"] for p in REGION), ("cvg",)):
    (fa, eva), (fb, evb) = offline_sets([SITES, REGION], dry)
    (sa, sev), = offline_sets([SITES], dry)
    (sb, _), = offline_sets([REGION], dry)
    assert same_bytes(fa) == same_bytes(sa), f"sites file differs from its own run (dry {dry})"
    assert same_bytes(fb) == same_bytes(sb), f"region file differs from its own run (dry {dry})"
    assert eva is evb and sorted(map(str, eva)) == sorted(map(str, sev)), "the same messages, fetched once for both"
    assert fa["generatedAt"] == fb["generatedAt"] and fa["cycle"] == fb["cycle"] == sa["cycle"]
(fa, _), (fb, _) = offline_sets([SITES, REGION], tuple(p["id"] for p in REGION))
assert fa["missing"] == {} and list(fb["missing"]) == ["precipitation"], "missing is worked out per file, not over both"

# the command line: one pass only when both files pick the same cycle; otherwise each gets its own pass, as today
def run_main(argv, cycles, also_fails=False, fail_with=RuntimeError):
    calls, saved = [], (m.latest_cycle, m.build, m.build_sets, m.write, sys.argv)
    m.latest_cycle = lambda model, now=None, every=None: (_ for _ in ()).throw(SystemExit("no cycle")) if cycles.get(every) is None else cycles[every]
    def build(model, cycle, pts, w):
        calls.append(("build", cycle.hour, len(pts)))
        if also_fails and len(pts) == 6: raise fail_with("hrrr 2026122718: no .idx files found")
        return {"n": len(pts)}, []
    m.build, m.build_sets = build, lambda model, cycle, sets, w: calls.append(("sets", cycle.hour, [len(s) for s in sets])) or [({"n": len(s)}, []) for s in sets]
    m.write = lambda model, cycle, feed, ev, out, note=None: calls.append(("write", out, cycle.hour, feed["n"]))
    with tempfile.TemporaryDirectory() as td:
        sp, rp = Path(td, "s.json"), Path(td, "r.json")
        sp.write_text(json.dumps({"points": SITES})); rp.write_text(json.dumps({"points": REGION}))
        sys.argv = ["noaa-points.py", "--model", "hrrr", "--points", str(sp), "--out", "S"] + [x.replace("REGION", str(rp)) for x in argv]
        try: m.main()
        finally: m.latest_cycle, m.build, m.build_sets, m.write, sys.argv = saved
    return calls
T = lambda h: m.dt.datetime(2026, 12, 27, h, tzinfo=m.UTC)
ALSO = ["--also-points", "REGION", "--also-out", "R", "--also-every", "6"]
assert run_main([], {None: T(18)}) == [("build", 18, 2), ("write", "S", 18, 2)], "without --also-points: unchanged"
assert run_main(ALSO, {None: T(18), 6: T(18)}) == [("sets", 18, [2, 6]), ("write", "S", 18, 2), ("write", "R", 18, 6)], "same cycle: one pass"
assert run_main(ALSO, {None: T(19), 6: T(18)}) == [("build", 19, 2), ("write", "S", 19, 2), ("build", 18, 6), ("write", "R", 18, 6)], \
    "different cycles: two passes, each on its own cycle"
assert run_main(ALSO, {None: T(19), 6: T(18)}, also_fails=True) == [("build", 19, 2), ("write", "S", 19, 2), ("build", 18, 6)], \
    "region pass fails: sites file still written, region left empty (the workflow then runs it on its own)"
assert run_main(ALSO, {None: T(19), 6: T(18)}, also_fails=True, fail_with=SystemExit) == [("build", 19, 2), ("write", "S", 19, 2), ("build", 18, 6)], \
    "the collector's own failure (SystemExit) in the region pass must not fail the sites file either (ws3)"
assert run_main(ALSO, {None: T(19), 6: None}) == [("build", 19, 2), ("write", "S", 19, 2)], "no region cycle: sites only"
assert run_main(["--cycle", "2026122718"] + ALSO, {}) == [("sets", 18, [2, 6]), ("write", "S", 18, 2), ("write", "R", 18, 6)]
wf = (Path(__file__).parent.parent / ".github/workflows/noaa-points.yml").read_text()
# HRRR sites take the 6-hourly runs: at 02:27Z an hourly 01Z run whose last index is up can still be mid-publish
seen = []
def fake_fetch(url, limit=None):
    seen.append(url)
    if "t01z" in url or "t02z" in url or "t00z" in url: return b""
    raise FileNotFoundError(url)
real_fetch, m.fetch = m.fetch, fake_fetch
real_exists = m.exists
def fake_exists(url):
    try: fake_fetch(url); return True
    except FileNotFoundError: return False
m.exists = fake_exists
try:
    at = m.dt.datetime(2026, 12, 28, 2, 27, tzinfo=m.UTC)
    assert m.latest_cycle("hrrr", now=at) == m.dt.datetime(2026, 12, 28, 2, tzinfo=m.UTC), "hourly: newest run with an index"
    seen.clear(); c6 = m.latest_cycle("hrrr", now=at, every=6)
    assert c6 == m.dt.datetime(2026, 12, 28, 0, tzinfo=m.UTC) and not any("t01z" in u or "t02z" in u for u in seen), "--every 6 never looks at hourly runs"
    # every hour's index must answer: the 01Z case, its last hour indexed while f016 isn't, falls back to 00Z
    hole = lambda url: "t01z" in url and "f16" not in url or "t00z" in url
    m.fetch = lambda url, limit=None: b"" if hole(url) else (_ for _ in ()).throw(FileNotFoundError(url))
    m.exists = hole
    seen.clear()
    m.fetch = lambda url, limit=None: (seen.append(url), b"")[1] if hole(url) else (_ for _ in ()).throw(FileNotFoundError(url))
    got = m.latest_cycle("hrrr", now=m.dt.datetime(2026, 12, 28, 1, 40, tzinfo=m.UTC))
    assert got == m.dt.datetime(2026, 12, 28, 0, tzinfo=m.UTC), f"a run with an unindexed earlier hour is skipped ({got})"
    assert m.latest_cycle("hrrr", now=m.dt.datetime(2026, 12, 28, 1, 40, tzinfo=m.UTC), every=6) == m.dt.datetime(2026, 12, 28, 0, tzinfo=m.UTC)
finally:
    m.fetch, m.exists = real_fetch, real_exists
assert "hrrr-sites) args=\"--model hrrr --every 6 --fields snowmaking --also-points tools/points/region-snowmaking.json --also-out out/hrrr-snowmaking-region --also-every 6\"" in wf
assert "hrrr-snowmaking-region) args=\"--model hrrr --every 6 --fields snowmaking --points tools/points/region-snowmaking.json\"" in wf, \
    "the region keeps its own run when the shared pass left no file"
assert 'if [ "$j" = hrrr-snowmaking-region ] && [ -f "$dir/$model/latest.json" ]; then' in wf
# ECMWF: run the workflow's own job-selection lines under each schedule, with the ENS switch off (default) and on
import subprocess, re
sel = wf[wf.index('case "$SCHEDULE" in'):wf.index('ens-sites"; fi') + len('ens-sites"; fi')]
def jobs_for(schedule, ens):
    out = subprocess.run(["bash", "-c", sel + '\necho "$jobs"'], env={"SCHEDULE": schedule, "ECMWF_ENS": ens, "PATH": "/usr/bin:/bin"},
                         capture_output=True, text=True, check=True).stdout.split()
    return out
assert 'ECMWF_ENS: "on"' in wf and wf.count("ECMWF_ENS:") == 1, "one ENS switch, on (Brad, heads-up#84 8161377534)"
assert '- cron: "50 8,20 * * *"' in wf
assert jobs_for("50 8,20 * * *", "off") == ["ifs-sites", "aifs-sites"]
assert jobs_for("50 8,20 * * *", "on") == ["ifs-sites", "aifs-sites", "ens-sites"]
assert '- cron: "35 5,11,17,23 * * *"' in wf and jobs_for("35 5,11,17,23 * * *", "on") == ["gfs-sites", "gefs-sites"], "GFS + GEFS at cycle + 5:35"
assert '"5 5,11,17,23' not in wf, "the old 5:05 time is gone everywhere (cron and job selection move together)"
for sch in ("20 2,8,14,20 * * *", "35 5,11,17,23 * * *"):
    assert not {"ifs-sites", "aifs-sites", "ens-sites"} & set(jobs_for(sch, "on")), f"no ECMWF on the NOAA schedule {sch}"
assert jobs_for("", "off")[-2:] == ["ifs-sites", "aifs-sites"] and jobs_for("", "on")[-1] == "ens-sites", "a manual run follows the switch"
assert 'ifs-sites|aifs-sites|ens-sites) args="--model ${j%-sites} --mirror gcs" ;;' in wf
for mdl in ("ifs", "aifs", "ens"):
    assert m.MIRRORS[mdl]["gcs"].startswith("https://storage.googleapis.com/ecmwf-open-data/") and "ECMWF" in m.MODELS[mdl]["attribution"]
# ECMWF cycles at 08:50 and 20:50: IFS/ENS take the 00/12Z run; AIFS's 06/18Z run is not out yet (it posts ~5.5 h
# after the cycle), so it steps back to 00/12Z too. Only 00Z and 12Z files "exist" here.
real_fetch, real_exists = m.fetch, m.exists
up = lambda url: "/00z/" in url or "/12z/" in url
m.fetch = lambda url, limit=None: b"" if up(url) else (_ for _ in ()).throw(FileNotFoundError(url))
m.exists = up
try:
    for hh, want in ((8, 0), (20, 12)):
        at = m.dt.datetime(2026, 12, 28, hh, 50, tzinfo=m.UTC)
        for mdl in ("ifs", "ens", "aifs"):
            got = m.latest_cycle(mdl, now=at)
            assert got == m.dt.datetime(2026, 12, 28, want, tzinfo=m.UTC), f"{mdl} at {hh}:50 picks {got}"
finally:
    m.fetch, m.exists = real_fetch, real_exists
print("ok - one-pass checks")
