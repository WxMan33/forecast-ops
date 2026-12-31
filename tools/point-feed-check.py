#!/usr/bin/env python3
"""The checks a generated point file must pass before noaa-points.yml publishes it, on their own: check_feed (the feed's
shape, units, ranges, intervals and data-quality contract) and publishable (no decode errors, no missing field, no hour
lost to an unpublished file). tools/noaa-points-test.py runs the same functions in its offline suite; this file lets the
workflow use them without running that whole suite, so an unrelated assertion in the suite can never stop a valid
feed from being published (ws2's item 6, heads-up#84).
  python tools/point-feed-check.py --feed FILE [FILE ...]   exit 1 (with the assertion) if a feed is malformed
  python tools/point-feed-check.py --publishable FILE       exit 3 (with the reason) if it shouldn't replace the published one
  python tools/point-feed-check.py --feed FILE --sites POINTS   also: every point in the feed is one of POINTS' reviewed
      sites for the feed's model (tools/points/points.json or region-snowmaking.json), with the same name and position
      (Brad's standing venue rule, on the output: whatever the collector was given, nothing off the list is published)
"""
import argparse, datetime as dt, importlib.util, json, math, sys
from pathlib import Path

_s = importlib.util.spec_from_file_location("noaa_points", Path(__file__).with_name("noaa-points.py"))
m = importlib.util.module_from_spec(_s); _s.loader.exec_module(m)


def check_feed(path):
    f = json.loads(Path(path).read_text())
    assert f["schema"] == 2 and (f["method"] == "noaa-points-v1" or (f["method"] == "intl-points-v1" and f["model"] == "gem")), (f["method"], f["model"])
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
            if name in ("thunder_probability", "nbm_pop"): assert all(v is None or 0 <= v <= 100 for v in arr), name
            if name.startswith("snowfall_probability_gt_"): assert all(v is None for v in arr) and "never summed" in f["snowfallProbability"], name
            if name == "snowfall": assert all(v is None or 0 <= v < 200 for v in arr), name
            if name == "surface_pressure": assert all(v is None or 400 < v < 1100 for v in arr), name
            if name in ("cloud_cover", "frozen_precip_percent"): assert all(v is None or 0 <= v <= 100 for v in arr), name
    if "snowfall" in f["units"]:  # only a model's own snowfall, never a conversion (an owner decision)
        assert f["model"] in ("nbm", "hrrr") and f"{f['model'].upper()} ASNOW" in f["snowfall"] and f["units"]["snowfall"] == "cm", f["snowfall"]
    if "thunder_probability" in f["units"]: assert "window probabilities" in f["thunderProbability"]
    if "nbm_pop" in f["units"]:  # NBM's own PoP, labelled as such, only from NBM
        assert f["model"] == "nbm" and "NBM PoP" in f["nbmPop"] and "window probabilities" in f["nbmPop"]
    assert "precipitation_probability" not in f["units"], "no point file carries an unlabelled PoP"
    if "soil_temperature_0cm" in f["units"]:  # HRRR's TSOIL 0 m, from the wrfprs file
        assert f["model"] == "hrrr" and "TSOIL" in f["soilTemperature"] and f["units"]["soil_temperature_0cm"] == "°C"
        assert all(-60 < v < 70 for pt in f["points"] for mb in pt["members"].values() for v in mb["hourly"]["soil_temperature_0cm"] if v is not None)
    if "temperature_2m_max" in f["units"]:  # NBM's own 12 h extremes, as window values only
        assert f["model"] == "nbm" and "12 h maximum" in f["temperatureExtremes"] and f["units"]["temperature_2m_min"] == "°C"
        for pt in f["points"]:
            for mb in pt["members"].values():
                for k in ("temperature_2m_max", "temperature_2m_min"):
                    assert all(v is None for v in mb["hourly"].get(k, [])), f"{k}: window values never in hours"
                    for x in mb.get("intervals", {}).get(k, []):
                        s0, e0 = dt.datetime.fromisoformat(x["s"].replace("Z", "+00:00")), dt.datetime.fromisoformat(x["e"].replace("Z", "+00:00"))
                        assert e0 - s0 == dt.timedelta(hours=12) and e0.hour == (0 if k.endswith("max") else 12) and -60 < x["v"] < 55, (k, x)
    # ECCC End-use Licence: GEM only (ws11, register r21), with its exact credit, licence link and a processed-by notice
    if f["license"] == "ECCC-End-Use":
        assert f["model"] == "gem" and f["attribution"] == "Data Source: Environment and Climate Change Canada", (f["model"], f["attribution"])
        assert f["licenseUrl"] == "https://eccc-msc.github.io/open-data/en/licence/" and "processed by Forecast Ops" in f.get("changeNotice", ""), "ECCC: licence link and change notice"
    assert f["license"] in ("public-domain", "CC-BY-4.0", "ECCC-End-Use") and f["accumulation"] == "hour-ending"
    if f["license"] == "CC-BY-4.0": assert "ECMWF" in f["attribution"]
    assert set(f["units"].values()) <= {"°C", "kn", "m/s", "mm", "cm", "m", "%", "°", "J/kg", "K", "hPa", "0/1", "category"}, f["units"]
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


FEED_POINT_KEYS = {"id", "name", "lat", "lon", "grid", "members"}


def check_sites(path, sites):
    """Every point in the feed is a reviewed site from the points file SITES for the feed's model: same id, name, lat and
    lon, and no other keys. A failure names the point by its position only, never by id or name: the reason can reach a
    public log, and a point that isn't on the list may be a private one."""
    f = json.loads(Path(path).read_text())
    listed = {p["id"]: p for p in m.load_points(sites, f["model"])}
    assert f["points"], "no points"
    for i, p in enumerate(f["points"]):
        assert isinstance(p, dict) and set(p) <= FEED_POINT_KEYS, f"point {i}: keys other than {sorted(FEED_POINT_KEYS)}"
        site = listed.get(p.get("id"))
        assert site is not None, f"point {i}: not one of {Path(sites).name}'s reviewed sites for {f['model']}"
        assert all(p.get(k) == site[k] for k in ("name", "lat", "lon")), f"point {i}: name or position differs from {Path(sites).name}"
    assert len({p["id"] for p in f["points"]}) == len(f["points"]), "a site appears twice"


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0]); ap.add_argument("--feed", nargs="*", default=[])
    ap.add_argument("--publishable", help="exit 3 (with the reason) if this feed should not replace the published one")
    ap.add_argument("--sites", help="with --feed: the points file the feed's sites must come from")
    a = ap.parse_args(argv)
    if not a.feed and not a.publishable: ap.error("give --feed FILE or --publishable FILE")
    if a.sites and not a.feed: ap.error("--sites goes with --feed")
    for p in a.feed:
        check_feed(p)
        if a.sites: check_sites(p, a.sites)
    if a.publishable:
        ok, why = publishable(a.publishable)
        print(("publishable: " if ok else "not publishable: ") + why)
        if not ok: return 3
    return 0


if __name__ == "__main__":
    sys.exit(main())
