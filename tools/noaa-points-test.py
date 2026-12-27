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
            if name == "ptype": assert "instantaneous" in f["flagTiming"], "say the flags are instantaneous"
            if name == "ptype": assert all(v in (None, "rain", "snow", "sleet", "freezing_rain", "mix") for v in arr); continue
            assert all(v is None or (isinstance(v, (int, float)) and math.isfinite(v)) for v in arr), name
            if name == "temperature_2m": assert all(v is None or -60 < v < 55 for v in arr)
            if name == "precipitation": assert all(v is None or 0 <= v < 300 for v in arr)
            if name.endswith("_flag"): assert all(v in (None, 0, 1) for v in arr), name
            if name.startswith("ptype_probability_"): assert all(v is None or 0 <= v <= 100 for v in arr) and "Unconditional" in f["ptypeProbability"], name
            if name == "thunder_probability": assert all(v is None or 0 <= v <= 100 for v in arr), name
            if name == "snowfall": assert all(v is None or 0 <= v < 200 for v in arr), name
            if name == "surface_pressure": assert all(v is None or 400 < v < 1100 for v in arr), name
            if name in ("cloud_cover", "frozen_precip_percent"): assert all(v is None or 0 <= v <= 100 for v in arr), name
    if "snowfall" in f["units"]:  # only a model's own snowfall, never a conversion (an owner decision)
        assert f["model"] in ("nbm", "hrrr") and "ASNOW" in f["snowfall"] and f["units"]["snowfall"] == "cm", f["snowfall"]
    if "thunder_probability" in f["units"]: assert "window probabilities" in f["thunderProbability"]
    assert f["license"] in ("public-domain", "CC-BY-4.0") and f["accumulation"] == "hour-ending"
    if f["license"] == "CC-BY-4.0": assert "ECMWF" in f["attribution"]
    assert set(f["units"].values()) <= {"°C", "kn", "m/s", "mm", "cm", "m", "%", "°", "J/kg", "K", "hPa", "0/1", "category"}, f["units"]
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

f = offline_build(missing_hours=(2,))  # a forecast hour not yet published: null with the reason, the rest intact
h = f["points"][0]["members"]["deterministic"]["hourly"]
assert h["temperature_2m"] == [0.0, 1.0, None, 3.0], h
assert h["precipitation"][2] is None and h["precipitation"][1] == 1.0
assert f["unavailableHours"]["temperature_2m"] == [2]
assert any("forecast-hour file not published" in r for r in f["unavailableWhy"]["temperature_2m"])
try:
    offline_build(missing_hours=(0, 1, 2, 3))  # nothing published: the run fails loudly, no empty file is written
    raise AssertionError("a cycle with no files must not produce a feed")
except SystemExit as e:
    assert "no .idx files found" in str(e) or "no member files" in str(e), e

# latest_cycle: the newest cycle is incomplete (last hour not out yet), so the one before is chosen
calls = []
def fetch_lc(url, rng=None, limit=0):
    calls.append(url)
    if "hrrr.t12z" in url: raise FileNotFoundError(url)
    return b"1:0:d=x:TMP:2 m above ground:anl:"
orig = m.fetch; m.fetch = fetch_lc
try:
    got = m.latest_cycle("hrrr", now=m.dt.datetime(2026, 12, 26, 12, 40, tzinfo=m.UTC))
finally:
    m.fetch = orig
assert got == m.dt.datetime(2026, 12, 26, 11, tzinfo=m.UTC), got
assert calls[0].endswith("hrrr.t12z.wrfsfcf48.grib2.idx"), "completeness is judged by the last forecast hour"
calls.clear(); m.fetch = fetch_lc
try:
    got = m.latest_cycle("hrrr", now=m.dt.datetime(2026, 12, 26, 14, 40, tzinfo=m.UTC), every=6)
finally:
    m.fetch = orig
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

# points-parity.py (offline Open-Meteo method parity; derived values are measurements, never published)
s2 = importlib.util.spec_from_file_location("points_parity", Path(__file__).with_name("points-parity.py"))
pp = importlib.util.module_from_spec(s2); s2.loader.exec_module(pp)
T = ["2026-12-27T01:00Z", "2026-12-27T02:00Z", "2026-12-27T03:00Z", "2026-12-27T06:00Z"]
mem = {"hourly": {"precipitation": [2.0, 1.0, 0.5, None], "frozen_precip_percent": [100.0, 40.0, None, 150.0]},
       "intervals": {"precipitation": [{"s": "2026-12-27T03:00Z", "e": "2026-12-27T06:00Z", "v": 3.0}]}}
ALL = set(T) | {"2026-12-27T04:00Z", "2026-12-27T05:00Z"}
d = pp.derive(mem, T, ALL)
# 2.0 x 100% + 1.0 x 40% + (0.5, CPOFP undefined: no snow, counted) + 3 h window 3.0 x 150% capped at 3.0
assert d["snowWaterMm"] == 5.4 and d["undefinedFrozen"] == 1 and d["snowyWindows"] == 3, d
assert d["depthCm7to1"] == round(5.4 * 0.7, 2), d
mem2 = {"hourly": {"precipitation": [0.04, 0.04], "frozen_precip_percent": [100.0, 100.0]}}
d2 = pp.derive(mem2, T[:2], set(T[:2]))
assert d2["snowWaterMm"] == 0.08 and d2["depthCm7to1Rounded"] == 0.0, d2  # 0.1 mm rounding drops light snow
mem3 = {"hourly": {"precipitation": [1.0], "frozen_precip_percent": [-0.0]}}
assert pp.derive(mem3, T[:1], set(T[:1]))["snowWaterMm"] == 0.0
assert pp.derive(mem, T, {T[0]})["snowWaterMm"] == 2.0  # only hours every compared source covers
assert pp.derive(mem, T, set(T))["snowWaterMm"] == 2.4  # the 3 h window isn't wholly inside: left out, not counted at its end hour
# an hourly reference against a 3-hourly source: both summed over the same three hours, not just the window's end hour
H3 = ["2026-12-27T01:00Z", "2026-12-27T02:00Z", "2026-12-27T03:00Z"]
src = {"hourly": {"precipitation": [None, None, None], "frozen_precip_percent": [None, None, 100.0]},
       "intervals": {"precipitation": [{"s": "2026-12-27T00:00Z", "e": "2026-12-27T03:00Z", "v": 3.0}]}}
ref = {"hourly": {"snowfall": [1.0, 1.0, 1.0]}}
keep = pp.common([(src, "precipitation", H3), (ref, "snowfall", H3)], set(H3))
assert keep == set(H3) and pp.native(ref, H3, keep) == 3.0 and pp.derive(src, H3, keep)["snowWaterMm"] == 3.0, keep
ref2 = {"hourly": {"snowfall": [None, 1.0, 1.0]}}  # the reference misses an hour: the whole 3 h window drops out
keep2 = pp.common([(src, "precipitation", H3), (ref2, "snowfall", H3)], set(H3))
assert keep2 == set() and pp.native(ref2, H3, keep2) == 0, keep2
# staggered windows: two sets that both tile hours 1-8 compare over all 8; offset sets share no whole window (ws4)
H8 = [f"2026-12-27T{h:02d}:00Z" for h in range(1, 9)]
iv = lambda pairs: {"hourly": {"x": [None] * 8}, "intervals": {"x": [{"s": f"2026-12-27T{a:02d}:00Z", "e": f"2026-12-27T{b:02d}:00Z", "v": 1.0} for a, b in pairs]}}
assert pp.common([(iv([(0, 3), (3, 6), (6, 8)]), "x", H8), (iv([(0, 2), (2, 5), (5, 8)]), "x", H8)], set(H8)) == set(H8)  # both tile 1-8
assert pp.common([(iv([(0, 3), (3, 6)]), "x", H8), (iv([(1, 4), (4, 7)]), "x", H8)], set(H8)) == set()
# --by-point: the true median for an even member count
rows = [{"point": "a", "member": f"m{i}", "hours": 3, "derived": {"depthCm7to1": v, "undefinedFrozen": 0}, "native": {}} for i, v in enumerate([1.0, 2.0, 4.0, 9.0])]
assert pp.by_point(rows)[0]["derivedDepthCm7to1"]["median"] == 3.0
print("ok - parity method checks")

# run cost report (tools/points-run-report.py) against a fake API: a run that published HRRR and kept GFS
s3 = importlib.util.spec_from_file_location("points_run_report", Path(__file__).with_name("points-run-report.py"))
rr = importlib.util.module_from_spec(s3); s3.loader.exec_module(rr)
import base64 as _b64
_hrrr = json.dumps({"stats": {"bytes": 223475666, "seconds": 90.8, "messages": 224, "errorCount": 0}}).encode()
_api = {
    "repos/o/r/actions/runs/7": {"event": "schedule", "conclusion": "success", "run_started_at": "2026-12-28T02:20:05Z", "updated_at": "2026-12-28T02:23:35Z"},
    "repos/o/r/actions/runs/7/timing": {"billable": {"UBUNTU": {"total_ms": 0}}, "run_duration_ms": 210000},
    "repos/o/r/actions/runs/7/jobs": {"jobs": [{"steps": [
        {"name": "Collect", "started_at": "2026-12-28T02:20:30Z", "completed_at": "2026-12-28T02:23:00Z", "conclusion": "success"},
        {"name": "Publish", "started_at": "2026-12-28T02:23:00Z", "completed_at": "2026-12-28T02:23:20Z", "conclusion": "success"}]}]},
    "repos/o/r/commits?sha=main&since=2026-12-28T02:20:05Z&until=2026-12-28T02:23:35Z&per_page=20": [
        {"sha": "c1", "parents": [{"sha": "p1"}], "commit": {"committer": {"name": rr.COMMITTER}, "author": {"name": rr.COMMITTER}}}],
    "repos/o/r": {"size": 51200},
    "repos/o/r/git/trees/c1?recursive=1": {"tree": [
        {"type": "blob", "path": "feeds/points/hrrr-sites.json", "size": 130000, "sha": "bh2"},
        {"type": "blob", "path": "feeds/points/gfs-sites.json", "size": 250000, "sha": "bg1"},
        {"type": "blob", "path": "index.html", "size": 9, "sha": "x"}]},
    "repos/o/r/git/trees/p1?recursive=1": {"tree": [
        {"type": "blob", "path": "feeds/points/hrrr-sites.json", "size": 126596, "sha": "bh1"},
        {"type": "blob", "path": "feeds/points/gfs-sites.json", "size": 250000, "sha": "bg1"}]},
    "repos/o/r/git/blobs/bh2": {"content": _b64.b64encode(_hrrr).decode()},
}
_r = rr.report(lambda p: _api[p], "o/r", 7)
assert _r["wallSeconds"] == 210 and _r["billedMinutes"] == 0 and _r["commit"] == "c1"
_pub = {f["file"]: f for f in _r["files"]}
assert _pub["feeds/points/hrrr-sites.json"]["downloadedBytes"] == 223475666 and _pub["feeds/points/hrrr-sites.json"]["growthBytes"] == 3404
assert _pub["feeds/points/gfs-sites.json"]["status"] == "not published" and "index.html" not in _pub
assert _r["storage"]["bytesAdded"] == 3404 and [s["seconds"] for s in _r["steps"]] == [150, 20]
_t = rr.text(_r)
assert "223.5 MB" in _t and "gfs-sites.json: not published" in _t and "none expected" in _t
# a billed run must stand out, and a run that published nothing has no commit
_api["repos/o/r/actions/runs/7/timing"] = {"billable": {"UBUNTU": {"total_ms": 180000}}}
_api["repos/o/r/commits?sha=main&since=2026-12-28T02:20:05Z&until=2026-12-28T02:23:35Z&per_page=20"] = []
_api["repos/o/r/commits?sha=main&since=2026-12-28T02:20:05Z&per_page=20"] = []
_r = rr.report(lambda p: _api[p], "o/r", 7)
assert _r["billedMinutes"] == 3.0 and _r["commit"] is None and "CHECK: billed" in rr.text(_r)
# a removed file, the head_sha fallback when the commit time falls outside the window, and a truncated tree
_api["repos/o/r/actions/runs/7"]["head_sha"] = "p1"
_api["repos/o/r/commits?sha=main&since=2026-12-28T02:20:05Z&per_page=20"] = [
    {"sha": "c1", "parents": [{"sha": "p1"}], "commit": {"committer": {"name": "GitHub"}, "author": {"name": rr.COMMITTER}}}]
_api["repos/o/r/git/trees/c1?recursive=1"]["tree"] = [e for e in _api["repos/o/r/git/trees/c1?recursive=1"]["tree"] if "gfs" not in e["path"]]
_r = rr.report(lambda p: _api[p], "o/r", 7)
_pub = {f["file"]: f for f in _r["files"]}
assert _r["commit"] == "c1" and _pub["feeds/points/gfs-sites.json"]["status"] == "removed"
assert _r["storage"]["bytesAdded"] == 3404 - 250000 and "REMOVED" in rr.text(_r)
_api["repos/o/r/git/trees/c1?recursive=1"]["truncated"] = True
try:
    rr.report(lambda p: _api[p], "o/r", 7); raise AssertionError("truncated tree accepted")
except SystemExit as e:
    assert "truncated" in str(e)
print("ok - run report checks")

# ICON-EPS parity (tools/icon-parity.py) on tiny synthetic files, answers worked out by hand
s4 = importlib.util.spec_from_file_location("icon_parity", Path(__file__).with_name("icon-parity.py"))
ip = importlib.util.module_from_spec(s4); s4.loader.exec_module(ip)
_icon = {"model": "icon-eps", "run": "2026-12-27T12:00", "steps": [0, 6, 12], "points": [{"id": "a", "distanceKm": 9.1, "members": {
    "01": {"tot_prec": [0.0, 2.0, 5.0], "t_2m": [1.0, -1.0, 2.0]},     # 2 mm frozen (-1 °C at 18Z) -> 1.4 cm; 3 mm warm -> 0
    "02": {"tot_prec": [0.0, 1.0, 0.9], "t_2m": [-1.0, -1.0, -1.0]}}}]}  # 1 mm frozen -> 0.7 cm; a negative step -> 0, counted
_gt = ["2026-12-27T12:00Z", "2026-12-27T15:00Z", "2026-12-27T18:00Z", "2026-12-27T21:00Z", "2026-12-28T00:00Z"]
_gm = lambda v: {"hourly": {"precipitation": [None] * 5, "frozen_precip_percent": [None, 100.0, 100.0, 0.0, 0.0]},
                 "intervals": {"precipitation": [{"s": _gt[i], "e": _gt[i + 1], "v": v} for i in range(4)]}}
_gefs = {"model": "gefs", "times": _gt, "points": [{"id": "a", "members": {"control": _gm(1.0), "member01": _gm(2.0)}}]}
_nt = [f"2026-12-27T{h:02d}:00Z" for h in range(13, 24)] + ["2026-12-28T00:00Z"]
_nbm = {"model": "nbm", "times": _nt, "points": [{"id": "a", "members": {"deterministic": {"hourly": {"snowfall": [0.1] * 12}}}}]}
_r = ip.score(_icon, _gefs, _nbm)[0]
assert _r["hours"] == 12 and _r["iconDerivedCm7to1"] == {"min": 0.7, "median": 1.05, "max": 1.4} and _r["iconNegativeSteps"] == 1
assert _r["iconMembersWithSnow"] == 2 and _r["iconPrecipMm"] == {"min": 1.0, "median": 3.0, "max": 5.0}
assert _r["gefsDerivedCm7to1"] == {"min": 1.4, "median": 2.1, "max": 2.8, "control": 1.4}  # 2 frozen 3 h windows x 1 or 2 mm
assert _r["nbmAsnowCm"] == 1.2 and _r["iconCellKm"] == 9.1
_r = ip.score(_icon, _gefs, _nbm, hours=6)[0]  # first 6 hours only: ICON's first window, GEFS's first two
assert _r["hours"] == 6 and _r["iconDerivedCm7to1"]["max"] == 1.4 and _r["gefsDerivedCm7to1"]["control"] == 1.4 and _r["nbmAsnowCm"] == 0.6
_r = ip.score(_icon)[0]  # ICON alone
assert _r["hours"] == 12 and "gefsDerivedCm7to1" not in _r and "nbmAsnowCm" not in _r
# interp: member 01's first window goes +1 -> -1 °C over 6 h: interpolated hours +0.67, +0.33, 0, -0.33, -0.67, -1 -> 3 of 6
# below 0 -> 50 % of 2 mm -> 0.7 cm (headline 1.4); second window -1 -> +2: -0.5, 0, +0.5, ... -> 1 of 6 below 0 ->
# 3 mm / 6 -> 0.35 cm (headline 0): member 01 = 1.05 cm. Member 02 all -1 -> 100 % of 1 mm -> 0.7 cm. Median 0.875.
_r = ip.score(_icon, _gefs, _nbm)[0]
assert _r["iconDerivedInterpCm7to1"] == {"min": 0.7, "median": 0.88, "max": 1.05}, _r["iconDerivedInterpCm7to1"]
assert _r["hoursDropped"] == 0 and _r["iconMembersShort"] == 0
_short = json.loads(json.dumps(_icon)); _short["points"][0]["members"]["02"]["tot_prec"][2] = None  # member 02 loses its last step
_r = ip.score(_short)[0]
assert _r["hours"] == 6 and _r["hoursDropped"] == 6 and _r["iconMembersShort"] == 1
print("ok - icon parity checks")
