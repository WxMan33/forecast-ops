"""M-13 rain and lightning loaders (MRMS PrecipRate, GLM L2 LCFA) for the P0 truth, on synthetic fixtures with injected
decoders. No network, no data. Each check names what it would catch if the code were changed."""
import calendar
import hashlib
import importlib.util
import json
import math
import os
import random
import sys

HERE = os.path.dirname(os.path.abspath(__file__))


def _load(name, rel):
    spec = importlib.util.spec_from_file_location(name, os.path.join(HERE, "..", "tools", "truth", rel))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


R = _load("truth_rain", "rain.py")
L = _load("truth_loaders", "loaders.py")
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
T = calendar.timegm((2021, 6, 1, 12, 0, 0))


def north(km_):
    return (CVG[0] + km_ / (6371.0088 * math.pi / 180), CVG[1])


def mrms_name(t):
    y, mo, d, hh, mi, ss = __import__("time").gmtime(t)[:6]
    return "CONUS/PrecipRate_00.00/%04d%02d%02d/MRMS_PrecipRate_00.00_%04d%02d%02d-%02d%02d%02d.grib2.gz" % (y, mo, d, y, mo, d, hh, mi, ss)


def glm_name(t, sat="16"):
    g = __import__("time").gmtime(t)
    return "GLM-L2-LCFA/%04d/%03d/%02d/OR_GLM-L2-LCFA_G%s_s%04d%03d%02d%02d%02d0_e%04d%03d%02d%02d%02d0_c%04d%03d%02d%02d%02d0.nc" % (
        g.tm_year, g.tm_yday, g.tm_hour, sat, g.tm_year, g.tm_yday, g.tm_hour, g.tm_min, g.tm_sec,
        g.tm_year, g.tm_yday, g.tm_hour, g.tm_min, g.tm_sec, g.tm_year, g.tm_yday, g.tm_hour, g.tm_min, g.tm_sec)


def enc(obj):
    return json.dumps(obj, sort_keys=True).encode()


def dec(b):
    return json.loads(b)


# ---- file names ----
check("mrms_time: NODD PrecipRate name -> valid time", R.mrms_time(mrms_name(T + 120)) == T + 120)
check("mrms_time: other MRMS fields and other names are not PrecipRate",
      R.mrms_time("CONUS/MergedReflectivityQCComposite_00.50/20210601/MRMS_MergedReflectivityQCComposite_00.50_20210601-120000.grib2.gz") is None
      and R.mrms_time("MRMS_PrecipRate_00.00_20210601-1200.grib2.gz") is None)
check("glm_start: scan start from the s-field (year + day of year)", R.glm_start(glm_name(T + 40)) == T + 40)
check("glm_start: day of year 366 in a leap year", R.glm_start(glm_name(calendar.timegm((2020, 12, 31, 23, 59, 40))))
      == calendar.timegm((2020, 12, 31, 23, 59, 40)))
check("glm_start: tenths of a second are floored to the 20 s slot",
      R.glm_start("OR_GLM-L2-LCFA_G16_s20211521200207_e20211521200407_c20211521200430.nc") == calendar.timegm((2021, 6, 1, 12, 0, 20))
      and R.glm_start("OR_GLM-L2-LCFA_G16_s20211521200399_e20211521200599_c20211521200599.nc") == calendar.timegm((2021, 6, 1, 12, 0, 20)))
check("glm_start: a stamp at 19.9 s is still the slot at 0 s", R.glm_start("OR_GLM-L2-LCFA_G16_s20211521200199_e20211521200399_c20211521200420.nc")
      == calendar.timegm((2021, 6, 1, 12, 0, 0)))
check("glm_start: an L1b or other file is not LCFA", R.glm_start("OR_GLM-L1b-LCFA_G16_s20211521200000_e20211521200200_c20211521200227.nc") is None)

# ---- frame reduction ----
lat, lon = [CVG[0], north(1.999)[0], north(2.001)[0]], [CVG[1]] * 3  # 2.0 km exactly is 2.0000000000001 in floating point
check("frame_rate: max over pixels within 2 km (1.999 km in)", R.frame_rate(lat, lon, [0.1, 3.0, 50.0], CVG) == 3.0)
check("frame_rate: a pixel at 2.001 km is outside", R.frame_rate(lat[:1] + lat[2:], lon[:2], [0.1, 50.0], CVG) == 0.1)
check("frame_rate: any negative value near the venue is missing, whatever the sentinel",
      R.frame_rate(lat, lon, [0.0, -3.0, 0.0], CVG) is None and R.frame_rate(lat, lon, [0.0, -999.0, 0.0], CVG) is None
      and R.frame_rate(lat, lon, [0.0, -0.5, 0.0], CVG) is None)
check("frame_rate: a negative value outside the radius doesn't matter", R.frame_rate(lat, lon, [0.0, 1.0, -3.0], CVG) == 1.0)
check("frame_rate: NaN near the venue is missing", R.frame_rate(lat, lon, [0.0, float("nan"), 0.0], CVG) is None)
check("frame_rate: no pixel within 2 km is missing, not dry", R.frame_rate([north(5)[0]], [CVG[1]], [0.0], CVG) is None)
check("frame_rate: 0-360 longitudes give the same distances", R.frame_rate([CVG[0]], [CVG[1] + 360], [2.0], CVG) == 2.0)
check("km: mean radius 6371.0088 km, as in M-16a", abs(R.km(CVG, north(10)) - 10.0) < 1e-9)

# ---- MRMS frames ----
W = (T, T + 600)


def mfile(rate, version=None):
    d = {"lat": [CVG[0]], "lon": [CVG[1]], "value": [rate]}
    if version:
        d["version"] = version
    return enc(d)


files = {mrms_name(T + s): mfile(1.0 if s >= 240 else 0.0) for s in range(0, 601, 120)}
files[mrms_name(T - 120)] = mfile(9.0)
files["other/readme.txt"] = b"x"
fr, meta = R.mrms_frames(files, CVG, W, dec)
check("mrms_frames: frames valid inside the window only, sorted, with rates", fr == [(T + s, 1.0 if s >= 240 else 0.0) for s in range(0, 601, 120)])
check("mrms_frames: version 'v12 (by date)' recorded when the file has none (register condition), files listed",
      meta["mrms_version"] == "v12 (by date)" and len(meta["files"]) == 6)
check("mrms_frames: a decoder valid_time matching the name (to the minute) is accepted",
      R.mrms_frames({mrms_name(T + 120): enc({"lat": [CVG[0]], "lon": [CVG[1]], "value": [0.0], "valid_time": T + 120})}, CVG, W, dec)[0] == [(T + 120, 0.0)])
check("mrms_frames: a name with seconds (12:02:30) matches a GRIB valid time to the minute (12:02)",
      R.mrms_frames({mrms_name(T + 150): enc({"lat": [CVG[0]], "lon": [CVG[1]], "value": [0.0], "valid_time": T + 120})}, CVG, W, dec)[0] == [(T + 150, 0.0)])
check("mrms_frames: a decoder valid_time that doesn't match the name is refused",
      raises(lambda: R.mrms_frames({mrms_name(T + 120): enc({"lat": [CVG[0]], "lon": [CVG[1]], "value": [0.0], "valid_time": T + 60})}, CVG, W, dec), R.IntegrityError))
check("mrms_frames: decoder version is recorded when given", R.mrms_frames({mrms_name(T): mfile(0.0, "v12.2")}, CVG, W, dec)[1]["mrms_version"] == "v12.2")
check("mrms_frames: two versions in one case are refused",
      raises(lambda: R.mrms_frames({mrms_name(T): mfile(0.0, "v12.1"), mrms_name(T + 120): mfile(0.0, "v12.2")}, CVG, W, dec), R.IntegrityError))
check("mrms_frames: a missing pixel gives a None frame (M-16a then refuses), never a dry one",
      R.mrms_frames({mrms_name(T): mfile(-3.0)}, CVG, W, dec)[0] == [(T, None)])
t_old = calendar.timegm((2020, 10, 13, 23, 58, 0))
check("mrms_frames: before MRMS v12 (2020-10-14) is refused",
      raises(lambda: R.mrms_frames({mrms_name(t_old): mfile(0.0)}, CVG, (t_old, t_old + 600), dec), R.IntegrityError))
t_v12 = calendar.timegm((2020, 10, 14, 0, 0, 0))
check("mrms_frames: 2020-10-14 00:00 is v12", R.mrms_frames({mrms_name(t_v12): mfile(0.0)}, CVG, (t_v12, t_v12 + 60), dec)[0] == [(t_v12, 0.0)])
check("mrms_frames: two files valid at the same time are refused",
      raises(lambda: R.mrms_frames({mrms_name(T): mfile(0.0), mrms_name(T).replace(".gz", ""): mfile(0.0)}, CVG, W, dec), R.IntegrityError))
check("mrms_frames: unequal decoder arrays are refused",
      raises(lambda: R.mrms_frames({mrms_name(T): enc({"lat": [1, 2], "lon": [1], "value": [0]})}, CVG, W, dec), R.IntegrityError))
check("mrms_frames: a decoder output without values is refused",
      raises(lambda: R.mrms_frames({mrms_name(T): enc({"lat": [1], "lon": [1]})}, CVG, W, dec), R.IntegrityError))
check("mrms_frames: an out-of-range latitude is refused",
      raises(lambda: R.mrms_frames({mrms_name(T): enc({"lat": [91.0], "lon": [1], "value": [0]})}, CVG, W, dec), R.IntegrityError))

# ---- GLM ----
def gfile(flashes):
    return enc({"flash_time": [f[0] for f in flashes], "flash_lat": [f[1] for f in flashes], "flash_lon": [f[2] for f in flashes]})


g = {glm_name(T + s): gfile([(T + s + 5, *CVG)] if s == 100 else []) for s in range(-20, 601, 20)}
g[glm_name(T - 40)] = gfile([(T - 35, *CVG)])
fl, starts, gm = R.glm_flashes(g, W, dec)
check("glm_flashes: files starting in [t0 - 20 s, t1]; every flash kept", fl == [(float(T + 105), CVG[0], CVG[1])] and starts[0] == T - 20
      and starts[-1] == T + 600 and len(starts) == 32)
check("glm_flashes: satellite recorded", gm["satellites"] == ["16"])
check("glm_flashes: a missing GLM file leaves a hole in file_starts (M-16a refuses)",
      T + 300 not in R.glm_flashes({k: v for k, v in g.items() if k != glm_name(T + 300)}, W, dec)[1])
check("glm_flashes: two satellites in one case are refused",
      raises(lambda: R.glm_flashes({glm_name(T): gfile([]), glm_name(T + 20, "18"): gfile([])}, W, dec), R.IntegrityError))
check("glm_flashes: a NaN flash time is refused", raises(lambda: R.glm_flashes({glm_name(T): gfile([(float("nan"), *CVG)])}, W, dec), R.IntegrityError))
check("glm_flashes: unequal arrays are refused",
      raises(lambda: R.glm_flashes({glm_name(T): enc({"flash_time": [1.0], "flash_lat": [], "flash_lon": []})}, W, dec), R.IntegrityError))
check("glm_flashes: two files with the same scan start are refused",
      raises(lambda: R.glm_flashes({glm_name(T): gfile([]), glm_name(T).replace("_c2", "_c3"): gfile([])}, W, dec), R.IntegrityError))


check("glm_flashes: two files in one 20 s slot are refused",
      raises(lambda: R.glm_flashes({"OR_GLM-L2-LCFA_G16_s20211521200000_e20211521200200_c20211521200220.nc": gfile([]),
                                    "OR_GLM-L2-LCFA_G16_s20211521200105_e20211521200305_c20211521200325.nc": gfile([])},
                                   (T, T + 60), dec), R.IntegrityError))


# ---- GLM quality flags: kept, and listed separately (ws8, #84) ----
def qfile(flashes, flags):
    d = json.loads(gfile(flashes))
    d["flash_quality_flag"] = flags
    return enc(d)


A, B = (T + 5.0, *CVG), (T + 25.0, *CVG)
fl, st, gm = R.glm_flashes({glm_name(T): qfile([A], [0]), glm_name(T + 20): qfile([B], [4])}, (T, T + 60), dec)
check("glm flags: a flagged flash is kept in flashes and also listed as flagged", fl == [A, B] and gm["flagged"] == [B])
fl, st, gm = R.glm_flashes({glm_name(T): qfile([A], [0]), glm_name(T + 20): gfile([B])}, (T, T + 60), dec)
check("glm flags: any file without flags -> flagged is None (unknown, not 'none flagged')", gm["flagged"] is None and fl == [A, B])
fl, st, gm = R.glm_flashes({glm_name(T): gfile([A]), glm_name(T + 20): qfile([B], [4])}, (T, T + 60), dec)
check("glm flags: a file without flags before one with flags still gives None", gm["flagged"] is None)
check("glm flags: all zero -> an empty list", R.glm_flashes({glm_name(T): qfile([A, B], [0, 0])}, (T, T + 60), dec)[2]["flagged"] == [])
check("glm flags: a flag array of the wrong length is refused",
      raises(lambda: R.glm_flashes({glm_name(T): qfile([A], [0, 1])}, (T, T + 60), dec), R.IntegrityError))
check("glm flags: a non-integer flag is refused",
      raises(lambda: R.glm_flashes({glm_name(T): qfile([A], [0.5])}, (T, T + 60), dec), R.IntegrityError)
      and raises(lambda: R.glm_flashes({glm_name(T): qfile([A], [True])}, (T, T + 60), dec), R.IntegrityError))


# ---- native cadence (ws8): smallest spacing that occurs at least twice in the case's PrecipRate file series ----
check("native_cadence: a 2-minute series -> 120", R.native_cadence(range(T, T + 3600, 120)) == 120)
check("native_cadence: a 4-minute series -> 240 (run as 240, not as 120 with every other frame missing)",
      R.native_cadence(range(T, T + 3600, 240)) == 240)
check("native_cadence: a 2-minute series with a few gaps -> still 120",
      R.native_cadence([t for t in range(T, T + 3600, 120) if t not in (T + 600, T + 1200, T + 1800)]) == 120)
check("native_cadence: order and duplicates don't matter",
      R.native_cadence([T + 240, T, T + 120, T + 120]) == 120 and R.native_cadence([T, T, T, T + 120, T + 240]) == 120)
rng = random.Random(13)
lossy = [t for t in range(T, T + 12 * 3600, 120) if rng.random() >= 0.6]
check("native_cadence: a 2-minute series with 60% of frames dropped at random -> 120 (ws8), not 240",
      R.native_cadence(lossy) == 120 and len(lossy) < 0.5 * 360)
rng = random.Random(55)
lossy55 = [t for t in range(T, T + 3 * 3600, 120) if rng.random() >= 0.55]
check("native_cadence: ws12's probe, a 2-minute series with 55% dropped -> 120", R.native_cadence(lossy55) == 120)
shifted = [T + 1080 if t == T + 1200 else t for t in range(T, T + 3600, 240)]
check("native_cadence: a 4-minute series with a single stray 120 s pair -> 240 (ws8)",
      sorted(b - a for a, b in zip(shifted, shifted[1:])).count(120) == 1 and R.native_cadence(shifted) == 240)
check("native_cadence: a stray file inserted mid-gap makes two 120 s spacings -> 120 (errs low: only adds unknowns)",
      R.native_cadence(sorted(list(range(T, T + 3600, 240)) + [T + 1320])) == 120)
check("native_cadence: the smallest repeated spacing wins, not the commonest",
      R.native_cadence([T, T + 120, T + 240, T + 480, T + 720, T + 960, T + 1200]) == 120)
check("native_cadence: no spacing repeats -> None (two times, or all different)",
      R.native_cadence([T, T + 120]) is None and R.native_cadence([T, T + 120, T + 360]) is None
      and R.native_cadence([T]) is None and R.native_cadence([]) is None)
four = {mrms_name(t): mfile(0.0) for t in range(T - 1200, T + 1200, 240)}
fr4, m4 = R.mrms_frames(four, CVG, (T, T + 600), dec)
check("mrms_frames: records the native cadence of all the case's files, not just the window's",
      m4["cadence_s"] == 240 and [t for t, _ in fr4] == [T, T + 240, T + 480])
check("mrms_frames: frames present / expected (grid from the first frame to t1)", m4["frames_present"] == 3 and m4["frames_expected"] == 3)
holey = {p_: b_ for p_, b_ in four.items() if p_ != mrms_name(T + 240)}
mh = R.mrms_frames(holey, CVG, (T, T + 600), dec)[1]
check("mrms_frames: a missing frame shows as present < expected", mh["cadence_s"] == 240 and mh["frames_present"] == 2 and mh["frames_expected"] == 3)
fr4c, m4c = R.mrms_frames(four, CVG, (T + 60, T + 600), dec)
check("mrms_frames: expected counts from the frame before t0", m4c["frames_present"] == 3 and m4c["frames_expected"] == 3)
m4d = R.mrms_frames(four, CVG, (T + 230, T + 490), dec)[1]
check("mrms_frames: ... so a window starting 230 s after a frame expects 3 (T, T+240, T+480), not 2",
      m4d["frames_present"] == 3 and m4d["frames_expected"] == 3)
fr4b, _ = R.mrms_frames(four, CVG, (T + 60, T + 600), dec)
check("mrms_frames: includes the last file at or before t0 (so M-16a sees the window start observed)",
      [t for t, _ in fr4b] == [T, T + 240, T + 480])
check("mrms_frames: only the last one before t0, not earlier ones", fr4b[0][0] == T and len(fr4b) == 3)
check("mrms_frames: a file exactly at t0 is the one; nothing earlier is added", [t for t, _ in fr4] == [T, T + 240, T + 480])
check("mrms_frames: no file at or before t0 -> the series starts after t0 (M-16a then treats t0 as missing)",
      [t for t, _ in R.mrms_frames({mrms_name(T + 120): mfile(0.0), mrms_name(T + 240): mfile(0.0)}, CVG, (T, T + 300), dec)[0]]
      == [T + 120, T + 240])
check("mrms_frames: the earlier file is checked like the rest (a bad one refuses)",
      raises(lambda: R.mrms_frames({mrms_name(T - 120): enc({"lat": [1], "lon": [1]}), mrms_name(T + 120): mfile(0.0)}, CVG,
                                   (T, T + 300), dec), R.IntegrityError))
check("mrms_frames: one file -> cadence None, expected None",
      R.mrms_frames({mrms_name(T): mfile(0.0)}, CVG, W, dec)[1]["cadence_s"] is None
      and R.mrms_frames({mrms_name(T): mfile(0.0)}, CVG, W, dec)[1]["frames_expected"] is None)
check("mrms_frames: non-PrecipRate names don't count toward the cadence",
      R.mrms_frames({mrms_name(T): mfile(0.0), mrms_name(T + 120): mfile(0.0), mrms_name(T + 240): mfile(0.0), glm_name(T + 60): b"x"},
                    CVG, W, dec)[1]["cadence_s"] == 120)


# ---- through the Loader: holdouts refused first, then preflight, then SHA, then decoding ----
def sha(b):
    return hashlib.sha256(b).hexdigest()


case_files = {mrms_name(T): mfile(0.0), mrms_name(T + 240): mfile(0.0), mrms_name(T + 480): mfile(0.0), glm_name(T): gfile([])}
man = {"dev-1": {p: sha(b) for p, b in case_files.items()}, "HOLD-1": {p: sha(b) for p, b in case_files.items()}}
opened, decoded = [], []


def opener(p):
    opened.append(p)
    return case_files[p]


def dec_count(b):
    decoded.append(1)
    return dec(b)


ld = L.Loader({"dev-1": "fold0"}, {"HOLD-1"}, man, lambda paths: {"decision": "ALLOW"}, opener)
out = R.venue_case(ld, "dev-1", CVG, (T, T + 60), dec_count, dec_count)
check("venue_case: frames, flashes and file starts for M-16a, with both attributions",
      out["frames"] == [(T, 0.0)] and out["flashes"] == [] and out["file_starts"] == [T]
      and "Radar data: NOAA/NSSL MRMS. Data Source: Environment and Climate Change Canada." in out["meta"]["attribution"]
      and any("not ground strokes" in a for a in out["meta"]["attribution"]) and out["flagged"] is None)
check("venue_case: the case's native MRMS cadence, from all its files (the window holds one), top level and in meta",
      out["cadence_s"] == 240 and out["meta"]["mrms"]["cadence_s"] == 240)
opened.clear()
decoded.clear()
check("venue_case: a holdout is refused before any file is opened or decoded",
      raises(lambda: R.venue_case(ld, "HOLD-1", CVG, (T, T + 60), dec_count, dec_count), L.HoldoutRefused) and opened == [] and decoded == [])
ld2 = L.Loader({"dev-1": "fold0"}, {"HOLD-1"}, man, lambda paths: {"decision": "REFUSE"}, opener)
check("venue_case: a refused preflight opens and decodes nothing",
      raises(lambda: R.venue_case(ld2, "dev-1", CVG, (T, T + 60), dec_count, dec_count), PermissionError) and opened == [] and decoded == [])
bad = dict(man, **{"dev-1": dict(man["dev-1"], **{mrms_name(T): "0" * 64})})
ld3 = L.Loader({"dev-1": "fold0"}, {"HOLD-1"}, bad, lambda paths: {"decision": "ALLOW"}, opener)
one_files = {mrms_name(T): mfile(0.0), glm_name(T): gfile([])}
ld4 = L.Loader({"dev-1": "fold0"}, set(), {"dev-1": {p: sha(b) for p, b in one_files.items()}}, lambda paths: {"decision": "ALLOW"},
               lambda p: one_files[p])
check("venue_case: a case whose PrecipRate spacings never repeat (here one file) is refused (no cadence)",
      raises(lambda: R.venue_case(ld4, "dev-1", CVG, (T, T + 60), dec, dec), R.IntegrityError))
check("venue_case: a hash mismatch decodes nothing", raises(lambda: R.venue_case(ld3, "dev-1", CVG, (T, T + 60), dec_count, dec_count), L.IntegrityError)
      and decoded == [])

print("%d failed" % len(FAILS))
sys.exit(1 if FAILS else 0)
