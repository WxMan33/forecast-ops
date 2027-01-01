"""M-13 decoder adapter (tools/truth/decoders.py) on synthetic GRIB2 and NetCDF4 files built here with eccodes and h5py.
No downloaded files, no network. Needs tools/truth/requirements-decoders.txt (its own CI job)."""
import calendar
import gzip
import importlib.util
import io
import math
import os
import sys

import eccodes
import h5py
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))


def _load(name, rel):
    spec = importlib.util.spec_from_file_location(name, os.path.join(HERE, "..", "tools", "truth", rel))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


R = _load("truth_rain", "rain.py")
D = _load("truth_decoders", "decoders.py")
FAILS = []


def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        FAILS.append(name)


def raises(fn, exc=Exception):
    try:
        fn()
    except exc:
        return True
    return False


CVG = (39.0446, -84.6723)
T = calendar.timegm((2021, 6, 1, 12, 2, 0))


# ---- synthetic MRMS PrecipRate GRIB2 ----
def grib(setv, ni=60, nj=50, la1=None, lo1=None, jpos=False, ineg=False, pid=(209, 6, 1), date=20210601, time=1202,
         packing="grid_simple", step=0.01):
    """A PrecipRate-like GRIB2 on a 0.01 deg grid around CVG. setv(lat, lon) -> value, None = bitmap missing."""
    la1 = la1 if la1 is not None else (round(CVG[0] - 0.25, 3) if jpos else round(CVG[0] + 0.25, 3))
    lo1 = lo1 if lo1 is not None else (round(CVG[1] + 360 + 0.3, 3) if ineg else round(CVG[1] + 360 - 0.3, 3))
    h = eccodes.codes_grib_new_from_samples("GRIB2")
    try:
        for k, v in (("discipline", pid[0]), ("parameterCategory", pid[1]), ("parameterNumber", pid[2]),
                     ("Ni", ni), ("Nj", nj), ("iScansNegatively", 1 if ineg else 0), ("jScansPositively", 1 if jpos else 0),
                     ("latitudeOfFirstGridPointInDegrees", la1), ("longitudeOfFirstGridPointInDegrees", lo1),
                     ("latitudeOfLastGridPointInDegrees", round(la1 + (step if jpos else -step) * (nj - 1), 3)),
                     ("longitudeOfLastGridPointInDegrees", round(lo1 + (-step if ineg else step) * (ni - 1), 3)),
                     ("iDirectionIncrementInDegrees", step), ("jDirectionIncrementInDegrees", step),
                     ("dataDate", date), ("dataTime", time), ("packingType", packing), ("bitsPerValue", 16), ("decimalScaleFactor", 2)):
            eccodes.codes_set(h, k, v)
        eccodes.codes_set(h, "bitmapPresent", 1)
        eccodes.codes_set(h, "missingValue", -5555.0)
        vals = []
        for j in range(nj):
            lat = la1 + (step if jpos else -step) * j
            for i in range(ni):
                lon = lo1 + (-step if ineg else step) * i
                v = setv(lat, lon - 360 if lon > 180 else lon)
                vals.append(-5555.0 if v is None else v)
        eccodes.codes_set_values(h, np.array(vals))
        return eccodes.codes_get_message(h)
    finally:
        eccodes.codes_release(h)


def near(lat, lon, km_=2.0):
    return R.km((lat, lon), CVG) <= km_


dec = D.mrms_decoder(CVG)
name = "CONUS/PrecipRate_00.00/20210601/MRMS_PrecipRate_00.00_20210601-120200.grib2.gz"


def one_frame(body, nm=name):
    return R.mrms_frames({nm: body}, CVG, (T - 600, T + 600), dec)


rain_at = lambda lat, lon: 7.5 if near(lat, lon, 1.9) and lat > CVG[0] else 0.0
fr, meta = one_frame(gzip.compress(grib(rain_at)))
check("mrms: a gzipped GRIB2 frame -> the max PrecipRate within 2 km", fr == [(T, 7.5)])
check("mrms: no version in the file is recorded as 'v12 (by date)'", meta["mrms_version"] == "v12 (by date)")
check("mrms: an uncompressed body works too", one_frame(grib(rain_at))[0] == [(T, 7.5)])
check("mrms: PNG packing (as MRMS uses) decodes", one_frame(grib(rain_at, packing="grid_png"))[0] == [(T, 7.5)])
check("mrms: lat increasing (jScansPositively) gives the same answer", one_frame(grib(rain_at, jpos=True))[0] == [(T, 7.5)])
check("mrms: lon decreasing (iScansNegatively) gives the same answer", one_frame(grib(rain_at, ineg=True))[0] == [(T, 7.5)])
check("mrms: a bitmap-missing pixel within 2 km -> missing frame, never dry",
      one_frame(grib(lambda la, lo: None if near(la, lo, 1.5) and lo < CVG[1] else 0.0))[0] == [(T, None)])
check("mrms: MRMS's -3 (no coverage) within 2 km -> missing frame",
      one_frame(grib(lambda la, lo: -3.0 if near(la, lo, 1.0) else 0.0))[0] == [(T, None)])
for code, what in ((-1.0, "missing"), (-3.0, "no coverage"), (-2.0, "an unlisted negative code"), (-999.0, "-999")):
    body_c = grib(lambda la, lo, c=code: c if R.km((la, lo), CVG) < 1.0 else 0.0)
    dc = dec(body_c)
    check("mrms sentinel %g (%s) within 2 km -> missing frame, never a rate or dry" % (code, what),
          one_frame(body_c)[0] == [(T, None)] and code not in dc["value"] and D.MISSING in dc["value"])
check("mrms sentinels: the table codes are -1 (missing) and -3 (no coverage)", D.PRECIPRATE_CODES == {-1.0: "missing", -3.0: "no coverage"})
check("mrms: 0 is a valid dry value, not missing", one_frame(grib(lambda la, lo: 0.0))[0] == [(T, 0.0)])
check("mrms: a small positive rate passes through as a rate", abs(one_frame(grib(lambda la, lo: 0.1 if R.km((la, lo), CVG) < 1.0 else 0.0))[0][0][1] - 0.1) < 1e-4)
check("mrms: a 0-360 venue longitude crops the same box (ws12)",
      D.mrms_decoder((CVG[0], CVG[1] + 360))(grib(rain_at))["value"] == dec(grib(rain_at))["value"]
      and R.mrms_frames({name: grib(rain_at)}, CVG, (T - 600, T + 600), D.mrms_decoder((CVG[0], CVG[1] + 360)))[0] == [(T, 7.5)])
check("mrms: missing and -3 pixels farther than the box are ignored",
      one_frame(grib(lambda la, lo: None if R.km((la, lo), CVG) > 8 else (-3.0 if R.km((la, lo), CVG) > 5 else 0.25)))[0] == [(T, 0.25)])
check("mrms: rain just outside 2 km doesn't count", one_frame(grib(lambda la, lo: 30.0 if 2.05 < R.km((la, lo), CVG) < 3 else 0.0))[0] == [(T, 0.0)])

# the crop keeps every pixel within 2 km and little else
body = grib(lambda la, lo: 0.0)
d = dec(body)
got = set(zip(np.round(d["lat"], 6), np.round(d["lon"], 6)))
la1, lo1 = round(CVG[0] + 0.25, 3), round(CVG[1] + 360 - 0.3, 3) - 360
allpts = [(round(la1 - 0.01 * j, 6), round(lo1 + 0.01 * i, 6)) for j in range(50) for i in range(60)]
within = {p for p in allpts if R.km(p, CVG) <= 2.0}
check("mrms crop: every grid point within 2 km is returned", within and within <= got)
check("mrms crop: only a small box is returned (not the whole grid)", len(got) < 100 and len(d["value"]) == len(got))
check("mrms crop: the decoder returns valid_time from the GRIB", d["valid_time"] == T)

check("mrms: a file whose GRIB time doesn't match its name is refused",
      raises(lambda: one_frame(grib(rain_at, time=1204)), R.IntegrityError))
check("mrms: a non-PrecipRate field (e.g. 209/9/0) is refused", raises(lambda: dec(grib(rain_at, pid=(209, 9, 0))), D.IntegrityError))
check("mrms: two messages in one file are refused", raises(lambda: dec(grib(rain_at) + grib(rain_at)), D.IntegrityError))
check("mrms: trailing bytes after the message are refused", raises(lambda: dec(grib(rain_at) + b"xx"), D.IntegrityError))
check("mrms: not a GRIB file is refused", raises(lambda: dec(b"hello world, not grib"), D.IntegrityError))
def grib1():
    h = eccodes.codes_grib_new_from_samples("GRIB1")
    try:
        return eccodes.codes_get_message(h)
    finally:
        eccodes.codes_release(h)


def relayout(body, **kv):
    h = eccodes.codes_new_from_message(body)
    try:
        for k, v in kv.items():
            eccodes.codes_set(h, k, v)
        return eccodes.codes_get_message(h)
    finally:
        eccodes.codes_release(h)


check("mrms: a GRIB1 message is refused (as IntegrityError, not an eccodes error)", raises(lambda: dec(grib1()), D.IntegrityError))
check("mrms: a truncated message is refused", raises(lambda: dec(grib(rain_at)[:-4]), D.IntegrityError))
check("mrms: alternative row scanning is refused", raises(lambda: dec(relayout(grib(rain_at), alternativeRowScanning=1)), D.IntegrityError))
check("mrms: j-consecutive points are refused", raises(lambda: dec(relayout(grib(rain_at), jPointsAreConsecutive=1)), D.IntegrityError))
d10 = D.mrms_decoder(CVG, 10.0)(body)
got10 = set(zip(np.round(d10["lat"], 6), np.round(d10["lon"], 6)))
within10 = {p for p in allpts if R.km(p, CVG) <= 10.0}
check("mrms crop: at a 10 km radius, every grid point within 10 km is returned (box scaled by cos(lat))", within10 <= got10)
check("mrms: a box at a grid edge returns what's there (no wraparound)",
      len(D.mrms_decoder((CVG[0] + 0.25, CVG[1] - 0.3))(body)["value"]) < 40)

# ---- synthetic GLM L2 LCFA NetCDF4 ----
SF, AO = np.float32(0.0003814756), np.float32(-5.0)


def glm(times, lats, lons, flags=None, units="seconds since 2021-06-01 12:02:00.000", bytes_units=False, fill_time_at=None,
        drop=None, lat_fill_at=None):
    bio = io.BytesIO()
    with h5py.File(bio, "w") as f:
        n = len(times)
        raw = np.array([int(round((t - AO) / SF)) for t in times], dtype=np.int64)
        raw = raw.astype(np.uint16).view(np.int16)
        if fill_time_at is not None:
            raw[fill_time_at] = -1
        tv = f.create_dataset("flash_time_offset_of_first_event", data=raw, dtype="i2")
        tv.attrs["_Unsigned"] = np.bytes_("true")
        tv.attrs["scale_factor"] = SF
        tv.attrs["add_offset"] = AO
        tv.attrs["_FillValue"] = np.int16(-1)
        tv.attrs["units"] = np.bytes_(units) if bytes_units else units
        la = np.array(lats, dtype="f4")
        if lat_fill_at is not None:
            la[lat_fill_at] = -999.0
        lv = f.create_dataset("flash_lat", data=la)
        lv.attrs["_FillValue"] = np.float32(-999.0)
        f.create_dataset("flash_lon", data=np.array(lons, dtype="f4"))
        if flags is not None:
            qv = f.create_dataset("flash_quality_flag", data=np.array(flags, dtype="i2"))
            qv.attrs["_FillValue"] = np.int16(-1)
        if drop:
            del f[drop]
    return bio.getvalue()


g = D.decode_glm(glm([0.5, 10.25, 19.9], [39.05, 39.1, 38.9], [-84.67, -84.6, -84.7], flags=[0, 3, -1]))
t0 = calendar.timegm((2021, 6, 1, 12, 2, 0))
check("glm: flash times = units epoch + CF-decoded offset (unsigned, scale, offset)",
      all(abs(a - b) < 0.001 for a, b in zip(g["flash_time"], [t0 + 0.5, t0 + 10.25, t0 + 19.9])))
check("glm: positions read as given", np.allclose(g["flash_lat"], [39.05, 39.1, 38.9], atol=1e-5) and np.allclose(g["flash_lon"], [-84.67, -84.6, -84.7], atol=1e-5))
check("glm: quality flags read, and a fill value counts as flagged (unknown quality)", g["flash_quality_flag"] == [0, 3, 1])
check("glm: fractional seconds in the units are kept",
      abs(D.decode_glm(glm([1.0], [39.0], [-84.6], units="seconds since 2021-06-01 12:02:00.500"))["flash_time"][0] - (t0 + 1.5)) < 0.001)
check("glm: bytes-typed units attribute works", D.decode_glm(glm([1.0], [39.0], [-84.6], bytes_units=True))["flash_time"][0] - t0 - 1.0 < 0.001)
check("glm: an offset above 32767 raw (the _Unsigned range) decodes", abs(D.decode_glm(glm([19.99], [39.0], [-84.6]))["flash_time"][0] - t0 - 19.99) < 0.001)
check("glm: no quality flag variable -> no flag key (unknown, not zero)", "flash_quality_flag" not in D.decode_glm(glm([1.0], [39.0], [-84.6])))
check("glm: zero flashes -> empty lists", D.decode_glm(glm([], [], [], flags=[])) == {"flash_time": [], "flash_lat": [], "flash_lon": [], "flash_quality_flag": []})
check("glm: a fill value in a flash time refuses the file (never dropped)",
      raises(lambda: D.decode_glm(glm([1.0, 2.0], [39.0, 39.0], [-84.6, -84.6], fill_time_at=1)), D.IntegrityError))
check("glm: a fill value in a flash latitude refuses the file",
      raises(lambda: D.decode_glm(glm([1.0], [39.0], [-84.6], lat_fill_at=0)), D.IntegrityError))
check("glm: a missing flash variable refuses", raises(lambda: D.decode_glm(glm([1.0], [39.0], [-84.6], drop="flash_lon")), D.IntegrityError))
check("glm: units that aren't 'seconds since' refuse", raises(lambda: D.decode_glm(glm([1.0], [39.0], [-84.6], units="hours since 2021-06-01 12:00:00")), D.IntegrityError))
check("glm: not an HDF5 file refuses", raises(lambda: D.decode_glm(b"not a netcdf file"), D.IntegrityError))

# ---- end to end through rain.glm_flashes ----
gname = "OR_GLM-L2-LCFA_G16_s20211521202000_e20211521202200_c20211521202220.nc"
fl, st, gm = R.glm_flashes({gname: glm([0.5, 10.25], [39.05, 39.1], [-84.67, -84.6], flags=[0, 3])}, (t0, t0 + 60), D.decode_glm)
check("glm end to end: flashes, slot start and flagged list", len(fl) == 2 and st == [t0] and len(gm["flagged"]) == 1
      and abs(gm["flagged"][0][0] - (t0 + 10.25)) < 0.001)

print("%d failed" % len(FAILS))
sys.exit(1 if FAILS else 0)
