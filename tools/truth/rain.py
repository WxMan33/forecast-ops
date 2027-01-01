"""M-13 rain and lightning loaders for the P0 truth (M-16a): MRMS PrecipRate frames and GOES GLM L2 LCFA flashes for one venue.

Fixture-only until a job is preflighted: every case is opened through loaders.Loader (pinned development list, holdouts refused,
licence preflight, per-file SHA-256), and only then decoded. Register rows (r23): `mrms-core` (PrecipRate, R and P CLEAR;
record the MRMS version per case; display "Radar data: NOAA/NSSL MRMS. Data Source: Environment and Climate Change Canada.")
and `goes-glm-lcfa` (R and P CLEAR; label it satellite total lightning, not ground strokes; no safety use without Brad).

The GRIB2 and NetCDF decoding is injected (decode_mrms, decode_glm), so this module is standard library only and the decoders
(eccodes / h5py, rows `cfgrib-eccodes` and `python-scientific`) are a separate adapter. The decoded-array contract is checked
here, fail closed:
  decode_mrms(bytes) -> {"lat": [...], "lon": [...], "value": [...], optional "version": str, optional "valid_time": epoch s}
                        (flat, equal lengths; mm/h; valid_time, to the minute, must match the file name)
  decode_glm(bytes)  -> {"flash_time": [...epoch s], "flash_lat": [...], "flash_lon": [...],
                         optional "flash_quality_flag": [...ints, 0 = good]}                    (equal lengths)
A negative PrecipRate is never a rate: it is read as missing, whatever sentinel MRMS uses, so no sentinel can pass as "dry".
GLM flashes are kept whatever their quality flag (a dropped flash could make a false all-clear); the centroid is used as given.
Flagged flashes (flag != 0) are also listed separately, for M-16a's reporting-only count and sensitivity (ws8, #84).
"""
import calendar
import math
import re
from collections import Counter

RAIN_RADIUS_KM = 2.0     # M-16a: max PrecipRate over pixels within 2 km of the venue
MRMS_V12_FROM = calendar.timegm((2020, 10, 14, 0, 0, 0))  # register condition: MRMS v12 from 2020-10-14
V12_BY_DATE = "v12 (by date)"  # the recorded version when the file doesn't carry one: inferred from the date, not read (ws12)
MRMS_RE = re.compile(r"(?:^|/)MRMS_PrecipRate_00\.00_(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.grib2(?:\.gz)?$")
GLM_RE = re.compile(r"(?:^|/)OR_GLM-L2-LCFA_G(\d{2})_s(\d{4})(\d{3})(\d{2})(\d{2})(\d{2})(\d)_e\d{14}_c\d{14}\.nc$")


class IntegrityError(Exception):
    pass


def km(a, b):
    """Great-circle distance in km between (lat, lon) points (mean Earth radius 6371.0088 km), as in M-16a."""
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371.0088 * math.asin(math.sqrt(h))


def mrms_time(path):
    """Valid time (epoch s, UTC) from an MRMS PrecipRate file name, or None if the name isn't one."""
    m = MRMS_RE.search(path)
    if not m:
        return None
    y, mo, d, hh, mi, ss = (int(x) for x in m.groups())
    return calendar.timegm((y, mo, d, hh, mi, ss))


GLM_FILE_S = 20  # GLM L2 LCFA files every 20 s


def glm_start(path):
    """The 20 s slot (epoch s, UTC, a multiple of GLM_FILE_S) that a GLM L2 LCFA file's scan start falls in, or None if the
    name isn't one. The start stamp carries tenths of a second (sYYYYJJJHHMMSSt); it is floored to its slot, because M-16a's
    missing-file check looks for exact slot starts (ws9, #84)."""
    m = GLM_RE.search(path)
    if not m:
        return None
    _, y, doy, hh, mi, ss, _tenth = m.groups()
    t = calendar.timegm((int(y), 1, 1, int(hh), int(mi), int(ss))) + (int(doy) - 1) * 86400
    return t - t % GLM_FILE_S


def _finite(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)


def _check_lengths(d, keys, what):
    if not isinstance(d, dict) or any(k not in d for k in keys):
        raise IntegrityError("%s decoder output lacks %s" % (what, keys))
    n = {len(d[k]) for k in keys}
    if len(n) != 1:
        raise IntegrityError("%s decoder arrays differ in length" % what)


def _check_coords(lats, lons, what):
    for la, lo in zip(lats, lons):
        if not (_finite(la) and _finite(lo) and -90 <= la <= 90 and -180 <= lo <= 360):
            raise IntegrityError("%s coordinate out of range: %r, %r" % (what, la, lo))


def frame_rate(lats, lons, values, venue, radius_km=RAIN_RADIUS_KM):
    """Max PrecipRate (mm/h) over pixels within radius_km of the venue (inclusive), or None if there are no such pixels or any
    of them is missing (negative or not finite). 0-360 longitudes work as they are."""
    near = []
    for la, lo, v in zip(lats, lons, values):
        if km((la, lo), venue) <= radius_km:  # haversine is the same for lon and lon + 360, so 0-360 grids need no folding
            near.append(v)
    if not near or any(not _finite(v) or v < 0 for v in near):
        return None
    return float(max(near))


def native_cadence(times):
    """The native cadence (s) of one file series (ws8, fail-closed): the SMALLEST positive spacing between distinct sorted
    valid times that occurs AT LEAST TWICE. None if no spacing repeats (fewer than three times, say).
    A native 2-minute series with heavy loss still has repeated 120 s pairs, so it stays 120 and the loss shows up in M-16a as
    missing frames (unknown or refused); a native 4-minute series never has 120 s, so it is 240. Erring low only adds
    unknowns; it never hides missing data (a median could read a lossy 2-minute series as 240: ws12)."""
    ts = sorted(set(times))
    counts = Counter(b - a for a, b in zip(ts, ts[1:]))
    repeated = [d for d, n in counts.items() if n >= 2]
    return min(repeated) if repeated else None


def mrms_frames(files, venue, window, decode_mrms, radius_km=RAIN_RADIUS_KM):
    """files: {path: bytes} (already opened by Loader.open_case). Returns (frames, meta): frames = sorted [(t, rate or None)]
    for PrecipRate files valid in window = (t0, t1) inclusive, PLUS the last file at or before t0 (ws8/ws9: M-16a counts the
    window start observed only with a frame at or before t0; a frame too far before it is refused there as a gap, not here);
    meta = {"mrms_version", "files", "cadence_s", "frames_present", "frames_expected"}: cadence_s the native cadence of ALL
    the case's PrecipRate files (not only the window's; None if no spacing repeats); frames_present the frames returned;
    frames_expected the cadence grid from the first returned frame (or t0 if none) to t1, None without a cadence.
    Refuses (IntegrityError) a duplicate valid time, a bad decoder output, or a time before MRMS v12 (2020-10-14)."""
    t0, t1 = window
    before = [t for t in map(mrms_time, files) if t is not None and t <= t0]
    lo = max(before) if before else t0
    frames, versions, used = {}, set(), []
    for path in sorted(files):
        t = mrms_time(path)
        if t is None or not (lo <= t <= t1):
            continue
        if t in frames:
            raise IntegrityError("two PrecipRate files valid at %d" % t)
        if t < MRMS_V12_FROM:
            raise IntegrityError("PrecipRate before MRMS v12 (2020-10-14): %s" % path)
        d = decode_mrms(files[path])
        _check_lengths(d, ("lat", "lon", "value"), "MRMS")
        _check_coords(d["lat"], d["lon"], "MRMS")
        frames[t] = frame_rate(d["lat"], d["lon"], d["value"], venue, radius_km)
        if "valid_time" in d and d["valid_time"] != t - t % 60:
            raise IntegrityError("PrecipRate valid time in the file (%r) doesn't match its name: %s" % (d["valid_time"], path))
        versions.add(d.get("version") or V12_BY_DATE)
        used.append(path)
    if len(versions) > 1:
        raise IntegrityError("MRMS version changes inside one case window: %s" % sorted(versions))
    cadence = native_cadence(t for t in map(mrms_time, files) if t is not None)
    first = min(frames) if frames else t0
    return sorted(frames.items()), {"mrms_version": next(iter(versions)) if versions else None, "files": used,
                                    "cadence_s": cadence, "frames_present": len(frames),
                                    "frames_expected": (t1 - first) // cadence + 1 if cadence else None}


def glm_flashes(files, window, decode_glm):
    """files: {path: bytes}. Returns (flashes, file_starts, meta): every flash [(t, lat, lon)] from GLM files whose scan starts
    in [t0 - 20 s, t1]; file_starts for M-16a's missing-file refusal; meta = {"files", "satellites", "flagged"}.
    meta["flagged"]: the flashes whose quality flag is non-zero (they stay in flashes too), or None if any file's decoder gave
    no flags, so "no flag data" is never read as "nothing flagged".
    Refuses a duplicate scan start, a bad decoder output, or GLM files from more than one satellite in one case."""
    t0, t1 = window
    starts, flashes, sats, used, flagged = set(), [], set(), [], []
    for path in sorted(files):
        s = glm_start(path)
        if s is None or not (t0 - 20 <= s <= t1):
            continue
        if s in starts:
            raise IntegrityError("two GLM files in the 20 s slot at %d" % s)
        d = decode_glm(files[path])
        keys = ("flash_time", "flash_lat", "flash_lon") + (("flash_quality_flag",) if "flash_quality_flag" in d else ())
        _check_lengths(d, keys, "GLM")
        _check_coords(d["flash_lat"], d["flash_lon"], "GLM")
        if any(not _finite(x) for x in d["flash_time"]):
            raise IntegrityError("GLM flash time not finite in %s" % path)
        starts.add(s)
        sats.add(GLM_RE.search(path).group(1))
        these = [(float(t), float(la), float(lo)) for t, la, lo in zip(d["flash_time"], d["flash_lat"], d["flash_lon"])]
        flashes += these
        if "flash_quality_flag" not in d:
            flagged = None
        elif flagged is not None:
            q = d["flash_quality_flag"]
            if any(not isinstance(x, int) or isinstance(x, bool) for x in q):
                raise IntegrityError("GLM quality flag not an integer in %s" % path)
            flagged += [f for f, x in zip(these, q) if x != 0]
        used.append(path)
    if len(sats) > 1:
        raise IntegrityError("GLM files from several satellites in one case: %s" % sorted(sats))
    return sorted(flashes), sorted(starts), {"files": used, "satellites": sorted(sats),
                                             "flagged": sorted(flagged) if flagged is not None else None}


def venue_case(loader, case, venue, window, decode_mrms, decode_glm):
    """One venue case for M-16a, in the Loader's order (development list, holdouts refused, preflight, SHA-256), then decoded.
    Returns {"frames", "flashes", "file_starts", "flagged", "cadence_s", "meta"} (flagged as in glm_flashes: a list, or None if
    no flag data; cadence_s the case's native MRMS cadence, to pass to M-16a, also in meta["mrms"]).
    Refuses (IntegrityError) a case whose PrecipRate spacings never repeat: its cadence can't be detected."""
    files = loader.open_case(case)
    frames, mmeta = mrms_frames(files, venue, window, decode_mrms)
    if mmeta["cadence_s"] is None:
        raise IntegrityError("case %s: no PrecipRate spacing repeats, so the MRMS cadence can't be detected" % case)
    flashes, starts, gmeta = glm_flashes(files, window, decode_glm)
    return {"frames": frames, "flashes": flashes, "file_starts": starts, "flagged": gmeta["flagged"], "cadence_s": mmeta["cadence_s"],
            "meta": {"case": case, "mrms": mmeta, "glm": gmeta,
                     "attribution": ["Radar data: NOAA/NSSL MRMS. Data Source: Environment and Climate Change Canada.",
                                     "NOAA GOES GLM (satellite total lightning, not ground strokes)"]}}
