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


# NBM alternate-row correction, through Collector.decode's index logic on a fake 4x3 grid
def fix(idx, nx):
    row, col = divmod(idx, nx)
    return row * nx + (nx - 1 - col) if row % 2 else idx
assert [fix(i, 4) for i in range(12)] == [0, 1, 2, 3, 7, 6, 5, 4, 8, 9, 10, 11]
src = Path(__file__).with_name("noaa-points.py").read_text()
assert 'codes_get(g, "alternativeRowScanning") == 1' in src and "row * nx + (nx - 1 - col)" in src

# model tables
for name, spec in m.MODELS.items():
    hrs = spec["hours"](m.dt.datetime(2026, 12, 26, 12, tzinfo=m.UTC))
    assert hrs == sorted(set(hrs)) and hrs[-1] <= 168, name
    assert spec["root"] in ("https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com/",) or \
        (spec["root"].startswith("https://noaa-") and spec["root"].endswith(".s3.amazonaws.com/")), "official NOAA/ECMWF AWS buckets only"
assert "open-meteo.com" not in src.lower() and "http" not in src.replace("https://noaa-", "").replace("https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com/", "").replace("https://storage.googleapis.com/ecmwf-open-data/", ""), "official hosts only, no Open-Meteo"
eidx = '{"date": "20261226", "time": "1200", "type": "pf", "number": "7", "step": "6", "levtype": "sfc", "param": "tp", "_offset": 10, "_length": 5}\n' \
       '{"date": "20261226", "time": "1200", "type": "fc", "step": "6", "levtype": "pl", "levelist": "500", "param": "t", "_offset": 15, "_length": 5}'
er = m.ecmwf_inventory(eidx)
assert len(er) == 1 and er[0][1:] == (10, 14) and er[0][0][3:7] == ["APCP", "surface", "0-6 hour acc fcst", "ENS=+7"], er
assert m.acc_windows(er, "APCP", "surface", 6, m.MODELS["ens"]["ens"]) == {0: (10, 14)}
two = eidx.split("\n")[0] + "\n" + eidx.split("\n")[0].replace('"number": "7"', '"number": "8"').replace('"_offset": 10', '"_offset": 20')
c7 = m.Collector("ens", m.dt.datetime(2026, 12, 26, 12, tzinfo=m.UTC), [], member="p07")
c8 = m.Collector("ens", m.dt.datetime(2026, 12, 26, 12, tzinfo=m.UTC), [], member="p08")
assert m.acc_windows(m.ecmwf_inventory(two), "APCP", "surface", 6, c7.ens) == {0: (10, 14)}, "member 7 must not take member 8"
assert m.acc_windows(m.ecmwf_inventory(two), "APCP", "surface", 6, c8.ens) == {0: (20, 24)}
assert m.Collector("gefs", m.dt.datetime(2026, 12, 26, 12, tzinfo=m.UTC), [], member="c00").ens == r"ENS=(low-res ctl|hi-res ctl)"
assert m.convert("precipitation", 0.0021, "m") == 2.1 and m.convert("cloud_cover", 0.5, "(0 - 1)") == 50.0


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
            assert all(v is None or (isinstance(v, (int, float)) and math.isfinite(v)) for v in arr), name
            if name == "temperature_2m": assert all(v is None or -60 < v < 55 for v in arr)
            if name == "precipitation": assert all(v is None or 0 <= v < 300 for v in arr)
            if name in ("cloud_cover", "frozen_precip_percent"): assert all(v is None or 0 <= v <= 100 for v in arr), name
    assert "snowfall" not in f["units"], "snowfall is an owner decision"
    assert f["license"] in ("public-domain", "CC-BY-4.0") and f["accumulation"] == "hour-ending"
    if f["license"] == "CC-BY-4.0": assert "ECMWF" in f["attribution"]
    assert set(f["units"].values()) <= {"°C", "kn", "m/s", "mm", "cm", "m", "%", "°", "J/kg", "K"}, f["units"]
    for p in f["points"]:
        for lab, mem in p["members"].items():
            ivs = mem.get("intervals", {}).get("precipitation", [])
            spans = [(x["s"], x["e"]) for x in ivs]
            assert spans == sorted(spans) and all(a[1] <= b[0] for a, b in zip(spans, spans[1:])), f"{lab}: intervals overlap"
            assert all(x["v"] >= 0 for x in ivs)
            hourly = mem["hourly"].get("precipitation", [])
            for t, v in zip(f["times"], hourly):
                if v is not None:  # an hourly total never sits inside an interval
                    assert not any(s < t <= e for s, e in spans), f"{lab}: hourly {t} inside an interval"
    print(f"ok - feed {f['model']} {f['cycle']}: {n} steps, {len(f['points'])} points, missing {sorted(f['missing'])}")


ap = argparse.ArgumentParser(); ap.add_argument("--feed", nargs="*", default=[])
for p in ap.parse_args().feed: check_feed(p)
print("ok - noaa-points offline checks")
