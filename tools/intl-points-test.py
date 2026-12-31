#!/usr/bin/env python3
"""Offline checks for tools/intl-points.py (ICON, GEM, UKMO, ARPEGE point files). No network, no eccodes, no h5py needed.
Optional: --feed FILE ... validates generated feeds; --publishable FILE exits 3 if it should not replace the published one."""
import argparse, datetime as dt, importlib.util, json, math, os, re, sys
from pathlib import Path

_s = importlib.util.spec_from_file_location("intl_points", Path(__file__).with_name("intl-points.py"))
ip = importlib.util.module_from_spec(_s); _s.loader.exec_module(ip)
nop = ip.nop
UTC = dt.timezone.utc
c12 = dt.datetime(2026, 12, 29, 12, tzinfo=UTC)
c06 = dt.datetime(2026, 12, 29, 6, tzinfo=UTC)

# ---- licences: each publisher's own licence ID (heads-up#84 8197697769), never relabelled as public domain or CC BY ----
EXPECT = {"arpege": "Etalab-2.0", "gem": "ECCC-End-Use", "icon": "GeoNutzV", "ukmo": "pending-review"}
assert {k: m["license"] for k, m in ip.MODELS.items()} == EXPECT
assert ip.MODELS["ukmo"]["licenseActual"] == "CC-BY-SA-4.0", "UKMO: ShareAlike, kept off the commercial path"
assert ip.MODELS["gem"]["attribution"] == "Data Source: Environment and Climate Change Canada" and "AMQPS" in ip.MODELS["gem"]["retrieval"]
assert ip.MODELS["arpege"]["attribution"] == "Météo-France" and ip.MODELS["arpege"]["licenseUrl"] == "https://www.etalab.gouv.fr/licence-ouverte-open-licence/", \
    "ARPEGE carries its Licence Ouverte 2.0 link, printed beside its credit (ws4, #84 8198653063)"
assert "DWD" in ip.MODELS["icon"]["attribution"] and "GeoNutzV" in ip.MODELS["icon"]["legalNotice"] and "blended" in ip.MODELS["icon"]["changeNotice"]
for k, m in ip.MODELS.items():
    assert m["terms"].startswith("https://") and m["attribution"] and m["sourceUrl"].startswith("https://"), k
assert not any("open-meteo" in (m["root"] + m["terms"]).lower() for m in ip.MODELS.values()), "no Open-Meteo"

# ---- paths and steps, as published (checked against the live listings on 2026-12-29) ----
assert ip.MODELS["icon"]["url"](c12, "T_2M", 6) == "https://opendata.dwd.de/weather/nwp/v1/m/icon/p/T_2M/r/2026-12-29T12%3A00/s/PT006H00M.grib2"
ih = ip.MODELS["icon"]["hours"]
assert ih(c12)[:79] == list(range(79)) and ih(c12)[79:] == list(range(81, 181, 3)) and len(ih(c12)) == 113
assert ih(c06)[-1] == 120 and len(ih(c06)) == 93
assert ip.MODELS["gem"]["url"](c12, "AirTemp_AGL-2m", 6) == \
    "https://dd.weather.gc.ca/today/model_gdps/15km/12/006/20261229T12Z_MSC_GDPS_AirTemp_AGL-2m_LatLon0.15_PT006H.grib2"
gh = ip.MODELS["gem"]["hours"](c12)
assert gh[:85] == list(range(85)) and gh[85:] == list(range(87, 241, 3)), "GEM files are hourly only to 84 h (Dec 29 12Z run)"
assert ip.MODELS["ukmo"]["url"](dt.datetime(2026, 12, 29, 0, tzinfo=UTC), "temperature_at_screen_level", 12) == \
    ("https://met-office-atmospheric-model-data.s3.eu-west-2.amazonaws.com/global-deterministic-10km/20261229T0000Z/"
     "20261229T1200Z-PT0012H00M-temperature_at_screen_level.nc"), "UKMO names each file by its VALID time"
uh = ip.MODELS["ukmo"]["hours"](dt.datetime(2026, 12, 29, 0, tzinfo=UTC))
assert uh == list(range(55)) + list(range(57, 145, 3)) + list(range(150, 169, 6)) and len(uh) == 89
assert ip.MODELS["ukmo"]["hours"](c06)[-1] == 69
assert ip.MODELS["arpege"]["url"](c12, None, 30) == ("https://meteofrance-pnt.s3.rbx.io.cloud.ovh.net/pnt/2026-12-29T12:00:00Z/arpege/025/SP1/"
                                                      "arpege__025__SP1__025H048H__2026-12-29T12:00:00Z.grib2")
assert [ip.MODELS["arpege"]["url"](c12, None, h).split("__")[3] for h in (0, 24, 25, 48, 49, 72, 73, 102)] == \
    ["000H024H", "000H024H", "025H048H", "025H048H", "049H072H", "049H072H", "073H102H", "073H102H"]
ah = ip.MODELS["arpege"]["hours"](c12)
assert ah == list(range(49)) + list(range(51, 103, 3)) and all(any(a <= h <= b for a, b in ip.MF_WINDOWS) for h in ah)
assert ip.MODELS["arpege"]["records"]["tcc"] == (0, 6, 1) and ip.MODELS["arpege"]["records"]["tp"] == (0, 1, 52), "matched by GRIB2 codes"
assert abs(ip.dew_point_k(293.15, 50.0) - 273.15 - 9.26) < 0.05 and abs(ip.dew_point_k(273.15, 100.0) - 273.15) < 1e-9
assert ip.dew_point_k(280.0, 120.0) == ip.dew_point_k(280.0, 100.0), "RH over 100 % is capped"
for k, m in ip.MODELS.items():
    assert set(m["fields"]) == {"temperature_2m", "dew_point_2m", "precipitation", "wind_u_10m", "wind_v_10m", "wind_gusts_10m", "cloud_cover"}, k
    assert m["fields"]["precipitation"][2] == "acc", k

# ---- the file collector, with decode replaced by synthetic values ----
PTS = [{"id": "cvg", "name": "CVG", "lat": 39.04456, "lon": -84.67229}, {"id": "den", "name": "Denver (DEN)", "lat": 39.8561, "lon": -104.6737}]


def fake_run(model, hours, table, unpublished=(), broken=(), stamps=True):
    """table(var, h) -> per-point values. Returns the feed from the real assembly path."""
    saved = ip.MODELS[model]
    # the real decode() path runs (unit aliases, byte count, evidence); only the download and GRIB/NetCDF read are faked
    ip.LAST_MODIFIED.clear()
    if stamps:
        for h in hours: ip.LAST_MODIFIED[f"None|{h}"] = "2026-12-29T14:59:43Z"   # the package Last-Modified ARPEGE's licence needs
    ip.MODELS[model] = {**saved, "hours": lambda c: hours, "locator": "nearest", "url": lambda c, var, h: f"{var}|{h}",
                        "decoder": "nc" if saved["decoder"] == "nc" else "grib"}
    real = (ip.FileCollector._grib, ip.FileCollector._nc)

    def read(self, url, h):
        var = url.split("|")[0]
        if (var, h) in unpublished: raise FileNotFoundError(var)
        if (var, h) in broken: raise ValueError("bad message")
        self.grid.setdefault("g", [{"index": i, "lat": p["lat"], "lon": p["lon"], "dist_km": 0.5} for i, p in enumerate(PTS)])
        vals, units = table(var, h)
        return vals, units, 100, "0" * 64
    ip.FileCollector._grib = ip.FileCollector._nc = read
    try:
        return ip.build(model, c12, PTS, 4)[0]
    finally:
        ip.FileCollector._grib, ip.FileCollector._nc = real; ip.MODELS[model] = saved


def icon_table(var, h):
    if var == "TOT_PREC": return [h * 1.5, h * 0.5], "kg m-2"          # totals since the start: 1.5 and 0.5 mm per hour
    if var in ("T_2M", "TD_2M"): return [273.15 + h, 263.15], "K"
    if var == "U_10M": return [3.0, 0.0], "m s-1"
    if var == "V_10M": return [-4.0, 0.0], "m s-1"
    if var == "VMAX_10M": return [10.0, 5.0], "m s-1"
    if var == "CLCT": return [50.0, 100.0], "%"
    raise KeyError(var)


f = fake_run("icon", [0, 1, 2, 3, 6], icon_table)
cvg = f["points"][0]["members"]["deterministic"]
assert f["method"] == "intl-points-v1" and f["license"] == "GeoNutzV" and "licenseNote" not in f
assert f["attribution"] == "Source: Deutscher Wetterdienst (DWD), ICON global" and f["legalNotice"] and f["changeNotice"], f["attribution"]
FEEDS = {"icon": f}
assert cvg["hourly"]["temperature_2m"] == [0.0, 1.0, 2.0, 3.0, 6.0]
assert cvg["hourly"]["precipitation"] == [None, 1.5, 1.5, 1.5, None], "differences of the running total, hour-ending"
assert cvg["intervals"]["precipitation"] == [{"s": "2026-12-29T15:00Z", "e": "2026-12-29T18:00Z", "v": 4.5}], "a 3 h step is one interval, never split"
assert cvg["quality"]["wind_gusts_10m"] == {"upstream_unavailable": [0]}, "VMAX_10M has no analysis value, by design"
assert not any("not published" in r for v in f["unavailableWhy"].values() for r in v), "a by-design gap never blocks publishing"
assert cvg["hourly"]["wind_speed_10m"][0] == round(5.0 * nop.KN, 1) and cvg["hourly"]["wind_direction_10m"][0] == round((math.degrees(math.atan2(-3, 4)) + 360) % 360)
assert cvg["hourly"]["cloud_cover"][0] == 50.0
assert f["derived"]["wind_gusts_10m"].startswith("ICON VMAX_10M")


def ukmo_table(var, h):
    if var.startswith("precipitation_accumulation-PT"): return [float(var[-3:-1]) * 2, 0.0], "kg m-2"  # window length x 2 mm
    if var == "wind_speed_at_10m": return [10.0, 0.0], "m s-1"
    if var == "wind_direction_at_10m": return [270.0, 0.0], "°"                                      # from the west
    if var.startswith("temperature"): return [274.15, 270.15], "K"
    if var == "wind_gust_at_10m": return [12.0, 3.0], "m s-1"
    if var == "cloud_amount_of_total_cloud": return [0.25, 1.0], "1"
    raise KeyError(var)


f = fake_run("ukmo", [0, 1, 2, 3, 6, 12], ukmo_table)
cvg = f["points"][0]["members"]["deterministic"]
assert cvg["hourly"]["precipitation"] == [None, 2.0, 2.0, 2.0, None, None], "the PT01H window for 1 h steps"
assert [x["v"] for x in cvg["intervals"]["precipitation"]] == [6.0, 12.0], "PT03H for the 3 h step, PT06H for the 6 h step"
assert cvg["hourly"]["wind_direction_10m"][1] == 270 and cvg["hourly"]["wind_speed_10m"][1] == round(10 * nop.KN, 1), "from-direction kept"
assert cvg["hourly"]["cloud_cover"][0] == 25.0, "a 0-1 fraction becomes %"
assert "1.5 m" in f["temperatureHeight"]
assert f["license"] == "pending-review" and "CC-BY-SA-4.0" in f["licenseNote"] and "not cleared" in f["licenseNote"]
FEEDS["ukmo"] = f

f = fake_run("arpege", [0, 1, 2, 3], lambda v, h: {"2t": ([293.15, 273.15], "K"), "2r": ([50.0, 0.0], "%"), "tp": ([h * 1.0, 0.0], "kg m-2"),
             "10u": ([1.0, 1.0], "m s-1"), "10v": ([1.0, 1.0], "m s-1"), "gust": ([5.0, 5.0], "m s-1"), "tcc": ([40.0, 0.0], "%")}[v])
cvg, den = (p["members"]["deterministic"] for p in f["points"])
assert cvg["hourly"]["dew_point_2m"] == [9.3] * 4, cvg["hourly"]["dew_point_2m"]
assert den["hourly"]["dew_point_2m"] == [None] * 4 and den["quality"]["dew_point_2m"] == {"missing": [0, 1, 2, 3]}, "RH 0 % has no dew point"
assert cvg["hourly"]["precipitation"] == [None, 1.0, 1.0, 1.0] and cvg["quality"]["wind_gusts_10m"] == {"upstream_unavailable": [0]}
assert "Magnus" in f["derived"]["dew_point_2m"] and f["attribution"] == "Météo-France" and f["dataUpdated"] == "2026-12-29T14:59:43Z"
FEEDS["arpege"] = f
FEEDS["gem"] = fake_run("gem", [0, 1], lambda v, h: ([h * 1.0, 0.0], "kg m-2") if "Precip" in v else ([273.15, 273.15], "K") if "Temp" in v or "Dew" in v
                        else ([1.0, 1.0], "m s-1") if "Wind" in v else ([10.0, 10.0], "%"))
# ARPEGE without a package Last-Modified is refused: the licence needs the update date
try:
    fake_run("arpege", [0, 1], lambda v, h: ([273.15, 273.15], "K") if v == "2t" else ([50.0, 50.0], "%") if v == "2r" else ([1.0, 1.0], "m s-1")
             if v in ("10u", "10v", "gust") else ([0.0, 0.0], "kg m-2") if v == "tp" else ([5.0, 5.0], "%"), stamps=False)
    raise AssertionError("ARPEGE without an update date must not be written")
except SystemExit as e:
    assert "update date" in str(e)

# ---- end to end through the page's own gate (assets/ops-point.js, run in node): the three cleared agency feeds pass
#      validate(..., {commercial: true}) and print their credit; UKMO is refused; a missing required term is refused ----
import subprocess, tempfile, copy
JS = r"""
const P = require(process.argv[1]), files = JSON.parse(require('fs').readFileSync(0, 'utf8'));
const out = {};
for (const [k, f] of Object.entries(files)) { const pay = P.fromNoaaPoints(f, { point: 'cvg' });
  out[k] = { problems: pay.error ? [pay.error] : P.validate(pay, { commercial: true }), credit: P.credit(pay.source),
             prov: P.toModel(pay, [Date.parse(f.times[1])], {}).provenance }; }
console.log(JSON.stringify(out));"""
cases = dict(FEEDS)
cases["icon_no_legal"] = {k: v for k, v in FEEDS["icon"].items() if k != "legalNotice"}
cases["arpege_no_date"] = {k: v for k, v in FEEDS["arpege"].items() if k != "dataUpdated"}
cases["gem_no_link"] = {k: v for k, v in FEEDS["gem"].items() if k != "licenseUrl"}
cases["gem_as_ccby"] = {**FEEDS["gem"], "license": "CC-BY-SA-4.0"}
opsjs = str(Path(__file__).resolve().parent.parent / "assets" / "ops-point.js")
res = json.loads(subprocess.run(["node", "-e", JS, opsjs], input=json.dumps(cases), capture_output=True, text=True, check=True).stdout)
for k in ("icon", "gem", "arpege"): assert res[k]["problems"] == [], (k, res[k]["problems"])
assert res["arpege"]["credit"] == "Météo-France, data updated 2026-12-29", res["arpege"]["credit"]
assert res["gem"]["credit"].startswith("Data Source: Environment and Climate Change Canada") and "processed by Forecast Ops" in res["gem"]["credit"], \
    res["gem"]["credit"]   # ECCC: the exact credit, and the values shown as ours, never as an official ECCC product (ws11)
assert res["icon"]["credit"].startswith("Source: Deutscher Wetterdienst (DWD)") and "blended" in res["icon"]["credit"]
assert res["icon"]["prov"]["legalNotice"] and res["arpege"]["prov"]["dataUpdated"], "the terms travel with the values into exports"
assert any("not cleared for commercial use" in x for x in res["ukmo"]["problems"])
assert res["icon_no_legal"]["problems"] == ["a GeoNutzV source needs source.legalNotice"]
assert res["arpege_no_date"]["problems"] == ["a Etalab-2.0 source needs source.dataUpdated"]
assert res["gem_no_link"]["problems"] == ["a ECCC-End-Use source needs source.licenseUrl"]
assert any("not cleared" in x for x in res["gem_as_ccby"]["problems"])

# a step whose file is not published yet is recorded so, and the run is not publishable; a broken message is an error
f = fake_run("icon", [0, 1, 2], icon_table, unpublished={("T_2M", 2)}, broken={("CLCT", 1)})
cvg = f["points"][0]["members"]["deterministic"]
assert cvg["quality"]["temperature_2m"] == {"upstream_unavailable": [2]} and cvg["quality"]["cloud_cover"] == {"error": [1]}
assert any("not published" in r for r in f["unavailableWhy"]["temperature_2m"])
# a running total needs both ends: a missing earlier total leaves the step null, never a guess
f = fake_run("gem", [0, 1, 2], lambda v, h: ([h * 1.0, 0.0], "kg m-2") if "Precip" in v else ([273.15, 273.15], "K") if "Temp" in v or "Dew" in v
             else ([1.0, 1.0], "m s-1") if "Wind" in v else ([10.0, 10.0], "%"), unpublished={("Precip-Accum_Sfc", 1)})
assert f["points"][0]["members"]["deterministic"]["hourly"]["precipitation"] == [None, None, None]

# ---- a package is downloaded once per run, even when it fails ----
col = ip.FileCollector("arpege", c12, PTS)
tries = []
col._read_package = lambda url: (tries.append(url), (_ for _ in ()).throw(FileNotFoundError(url)))[1]
for h in (1, 2, 3):
    try: col._package(ip.MODELS["arpege"]["url"](c12, None, h), h, "2t"); raise AssertionError("must fail")
    except FileNotFoundError: pass
assert len(tries) == 1, tries
col._read_package = lambda url: ({("2t", 1): ([1.0, 2.0], "K")}, 10, "s")
u25 = ip.MODELS["arpege"]["url"](c12, None, 25)
assert col._package(u25, 1, "2t") == ([1.0, 2.0], "K", 10, "s") and col._package(u25, 1, "2t")[2] == 0, "package bytes counted once"
try: col._package(u25, 2, "2t"); raise AssertionError("must fail")
except LookupError: pass

# ---- --newer-than: a run that would only repeat the published cycle downloads nothing ----
import tempfile
with tempfile.TemporaryDirectory() as td:
    pub = Path(td, "icon-sites.json"); pub.write_text(json.dumps({"cycle": "2026-12-29T12:00:00Z"}))
    assert not ip.is_newer(c12, pub) and not ip.is_newer(c06, pub) and ip.is_newer(c12 + dt.timedelta(hours=6), pub)
    assert ip.is_newer(c06, Path(td, "absent.json")), "no published file yet: collect"
    pub.write_text("not json"); assert ip.is_newer(c06, pub), "an unreadable published file never blocks a fresh run"

# ---- RangeFile: blocks are read once and reassembled exactly ----
blob = bytes(range(256)) * 1000
calls = []
real_fetch = nop.fetch
nop.fetch = lambda url, rng=None, limit=None: (calls.append(rng), blob[rng[0]:rng[1] + 1])[1]
try:
    rf = ip.RangeFile("u", len(blob)); rf.BLOCK = 4096
    rf.seek(5000); a = rf.read(10000); rf.seek(5000); b = rf.read(10000); rf.seek(-10, 2); c = rf.read(100)
    assert a == b == blob[5000:15000] and c == blob[-10:] and len(calls) == len(set(calls)) == 4, calls
finally:
    nop.fetch = real_fetch


# ---- generated feeds ----
def check_feed(path):
    f = json.loads(Path(path).read_text())
    assert f["schema"] == 2 and f["method"] == "intl-points-v1" and f["model"] in ip.MODELS
    m = ip.MODELS[f["model"]]
    assert f["license"] == m["license"] and f["licenseTerms"] == m["terms"] and f["attribution"].startswith(m["attribution"])
    if f["license"] == ip.PENDING: assert f["licenseNote"].startswith("not cleared for commercial use")
    for k in ip.TERM_KEYS: assert f.get(k) == m.get(k), k
    if f["model"] == "arpege": assert re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", f["dataUpdated"]), "Licence Ouverte: the update date"
    n = len(f["times"])
    assert n and f["points"] and f["memberCount"] == 1
    assert set(f["units"].values()) <= {"°C", "kn", "mm", "%", "°"}, f["units"]
    for p in f["points"]:
        assert p["grid"]["dist_km"] < 20, p["grid"]
        mem = p["members"]["deterministic"]
        for name, arr in mem["hourly"].items():
            assert len(arr) == n and name in f["units"], name
            assert all(v is None or (isinstance(v, (int, float)) and math.isfinite(v)) for v in arr), name
            lim = {"temperature_2m": (-60, 55), "dew_point_2m": (-80, 40), "precipitation": (0, 300), "wind_speed_10m": (0, 200),
                   "wind_gusts_10m": (0, 250), "wind_direction_10m": (0, 360), "cloud_cover": (0, 100)}[name]
            assert all(v is None or lim[0] <= v <= lim[1] for v in arr), (name, [v for v in arr if v is not None and not lim[0] <= v <= lim[1]][:3])
        ivs = [(x["s"], x["e"]) for x in mem.get("intervals", {}).get("precipitation", [])]
        assert ivs == sorted(ivs) and all(a[1] <= b[0] for a, b in zip(ivs, ivs[1:])), "intervals overlap"
        for t, v in zip(f["times"], mem["hourly"].get("precipitation", [])):
            assert v is None or not any(s < t <= e for s, e in ivs), "an hourly total inside an interval"
        for name, arr in mem["hourly"].items():  # quality contract v1: every null has exactly one code, no value has one
            coded = {}
            for code, ix in mem["quality"].get(name, {}).items():
                assert code in nop.QUALITY_CODES and f["qualityReasons"][name][code]
                for i in ix: assert i not in coded; coded[i] = code
            assert {i for i, v in enumerate(arr) if v is None} == set(coded), (p["id"], name)
    print(f"ok - feed {f['model']} {f['cycle']}: {n} steps, {len(f['points'])} points, {f['stats']['bytes'] / 1e6:.1f} MB")


def publishable(path):
    f = json.load(open(path))
    if f["stats"]["errorCount"]: return False, f"{f['stats']['errorCount']} decode errors"
    if f["missing"]: return False, f"missing fields: {sorted(f['missing'])}"
    lost = sorted(k for k, v in f["unavailableWhy"].items() for r in v if "not published" in r)
    return (False, f"hours lost to unpublished files in {lost}") if lost else (True, "ok")


ap = argparse.ArgumentParser(); ap.add_argument("--feed", nargs="*", default=[]); ap.add_argument("--publishable")
a = ap.parse_args()
for p in a.feed: check_feed(p)
if a.publishable:
    ok, why = publishable(a.publishable)
    print(("publishable: " if ok else "not publishable: ") + why)
    if not ok: sys.exit(3)
# ---- sites: main() reads points.json for its own model, so the GEFS/ENS-only Broadcast PoP ring (cvg-r*) never reaches
# an ICON, GEM, UKMO or ARPEGE file (ws3, #84). build() is stubbed to capture the sites; nothing is downloaded ----
_doc = json.loads(Path(__file__).with_name("points").joinpath("points.json").read_text())
_mine = [p["id"] for p in _doc["points"] if "models" not in p]
assert any("models" in p for p in _doc["points"]), "points.json has sites limited to other collectors"
_orig = (ip.build, sys.argv)
class _Got(Exception): pass
def _cap(model, cycle, pts, workers): raise _Got([p["id"] for p in pts])
ip.build = _cap
try:
    for _m in sorted(ip.MODELS):
        sys.argv = ["intl-points.py", "--model", _m, "--cycle", "2026122912", "--out", "/nonexistent"]
        try: ip.main(); raise AssertionError(f"{_m}: build() not reached")
        except _Got as g: assert g.args[0] == _mine, (_m, g.args[0])
finally:
    ip.build, sys.argv = _orig
# ---- GEM terms and fetch (ws11, register r23): the ECCC licence link and processed-by notice, and ONE whole-file GET per
#      announced file (no Range blocks: about 958 requests a run, ~1,900 a day, far under MSC's 86,400) ----
assert ip.MODELS["gem"]["licenseUrl"] == "https://eccc-msc.github.io/open-data/en/licence/" == ip.MODELS["gem"]["terms"]
assert "processed by Forecast Ops" in ip.MODELS["gem"]["changeNotice"] and FEEDS["gem"]["changeNotice"] == ip.MODELS["gem"]["changeNotice"]
assert "github.com/WxMan33/forecast-ops" in nop.UA["User-Agent"], "a meaningful User-Agent naming the project (MSC usage policy)"
from eccodes import codes_grib_new_from_samples, codes_set, codes_set_values, codes_get_message, codes_release
_g = codes_grib_new_from_samples("regular_ll_sfc_grib2")
for _k, _v in [("Ni", 4), ("Nj", 3), ("latitudeOfFirstGridPointInDegrees", 90), ("longitudeOfFirstGridPointInDegrees", 0),
               ("latitudeOfLastGridPointInDegrees", -90), ("longitudeOfLastGridPointInDegrees", 270),
               ("iDirectionIncrementInDegrees", 90), ("jDirectionIncrementInDegrees", 90)]: codes_set(_g, _k, _v)
codes_set_values(_g, [280.0] * 12); codes_set(_g, "dataDate", int(c12.strftime("%Y%m%d"))); codes_set(_g, "dataTime", c12.hour * 100)
codes_set(_g, "stepUnits", 1); codes_set(_g, "endStep", 6); _msg = codes_get_message(_g); codes_release(_g)
_calls, _real = [], ip.nop.fetch
ip.nop.fetch = lambda url, rng=None, **k: (_calls.append((url, rng)), _msg)[1]
try:
    _got = ip.FileCollector("gem", c12, PTS[:1])._grib("https://dd2.weather.gc.ca/x.grib2", 6)
finally:
    ip.nop.fetch = _real
assert _calls == [("https://dd2.weather.gc.ca/x.grib2", None)] and _got[0] == [280.0], f"GEM: one whole-file GET per file ({_calls})"
# the publish gate (tools/point-feed-check.py): an intl-points feed passes only as GEM under its ECCC terms
_spec = importlib.util.spec_from_file_location("point_feed_check", Path(__file__).with_name("point-feed-check.py"))
_fc = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(_fc)
def _gate(f):
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as t: json.dump(f, t)
    try: _fc.check_feed(t.name); return True
    except AssertionError: return False
    finally: os.unlink(t.name)
assert _gate(FEEDS["gem"]), "GEM under ECCC-End-Use passes the publish gate"
assert not _gate({**FEEDS["icon"]}), "another intl-points model is not let through by the GEM line"
assert not _gate({**FEEDS["gem"], "licenseUrl": "https://eccc-msc.github.io/open-data/licence/readme_en/"}), "ECCC: the current licence link only"
assert not _gate({k: v for k, v in FEEDS["gem"].items() if k != "changeNotice"}), "ECCC: values are labelled as processed by Forecast Ops"
assert not _gate({**FEEDS["gem"], "attribution": "Environment Canada"}), "ECCC: the exact credit line"
# --manifest: the licence preflight manifest of a whole GEM cycle (tools/gem-collect.sh checks it before the read) lists
# exactly the files the read fetches, downloads nothing, and the register (tools/licence, r23 row eccc-gdps-15km) allows
# every one at scope P: a field or path the register does not cover fails here, offline, before any run
with tempfile.TemporaryDirectory() as _t:
    _orig = (ip.build, sys.argv, ip.nop.fetch)
    ip.build = ip.nop.fetch = lambda *a, **k: (_ for _ in ()).throw(AssertionError("--manifest downloads nothing"))
    _root = "https://dd2.weather.gc.ca/20261229/WXO-DD/model_gdps/15km/"   # as the 240 h announcements name it (#84 8260088329)
    Path(f"{_t}/ann.jsonl").write_text("".join(json.dumps({"url": f"{_root}12/240/20261229T12Z_MSC_GDPS_{f[0]}_LatLon0.15_PT240H.grib2",
                                                             "pubTime": "20261229T164817"}) + "\n" for f in ip.MODELS["gem"]["fields"].values()))
    sys.argv = ["intl-points.py", "--model", "gem", "--announced", f"{_t}/ann.jsonl", "--out", _t, "--manifest", f"{_t}/m.json"]
    _root0 = ip.MODELS["gem"]["root"]
    try: ip.main()
    finally: ip.build, sys.argv, ip.nop.fetch = _orig
    assert ip.MODELS["gem"]["root"] == _root, ip.MODELS["gem"]["root"]
    _man = json.loads(Path(f"{_t}/m.json").read_text())
    _g = ip.MODELS["gem"]; _hrs = _g["hours"](c12.replace(day=29))
    assert _man["action"] == "download" and _man["scope"] == "P" and len(_man["data"]) == len(_hrs) * len(_g["fields"]) == 137 * 7, len(_man["data"])
    assert set(_man["data"]) == {_g["url"](c12.replace(day=29), f[0], h) for h in _hrs for f in _g["fields"].values()}
    sys.path.insert(0, str(Path(__file__).with_name("licence"))); import preflight as _pf
    _r = _pf.check_manifest(_man, _pf.load_register(), audit_path=f"{_t}/a.jsonl", installed=[])
    assert _r["decision"] == "ALLOW" and {i["rows"][0] for i in _r["items"]} == {"eccc-gdps-15km"}, _r["decision"]
    ip.MODELS["gem"]["root"] = _root0
print("ok - intl-points offline checks")
