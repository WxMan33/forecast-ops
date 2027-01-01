"""M-13 decoder adapter: MRMS PrecipRate GRIB2 (eccodes) and GOES GLM L2 LCFA NetCDF4 (h5py), producing the decoded-array
contract rain.py checks. Fixture-tested only (synthetic files built in the test); no network.

Register r23: eccodes/eccodeslib/eckitlib (`cfgrib-eccodes`), h5py/numpy (`python-scientific`), attrs/cffi/findlibs/pycparser
(`python-support`), all R and P CLEAR. Install: tools/truth/requirements-decoders.txt (hash-pinned wheels).

Fail closed: anything that isn't what we expect raises IntegrityError instead of guessing.
  MRMS: one GRIB2 message; discipline 209, category 6, number 1 (MRMS PrecipRate, mm/h); a regular lat/lon grid with rows in
    order (no alternative row scanning, i points consecutive). Bitmap-missing points come out as MISSING (-9999.0), so
    rain.frame_rate reads them as missing, never as rain or dry. Only the box around the venue is returned (ws12: the full
    CONUS grid is about 24.5M pixels), chosen with numpy before any Python loop.
  GLM: flash_lat, flash_lon, flash_time_offset_of_first_event (CF: _Unsigned, _FillValue, scale_factor, add_offset;
    units "seconds since ..."), optional flash_quality_flag. A fill value in a flash's time or position refuses the file (a
    flash is never dropped); a fill value in its quality flag counts as flagged (unknown quality).
"""
import calendar
import gzip
import io
import math
import re

import numpy as np

RAIN_RADIUS_KM = 2.0  # as rain.RAIN_RADIUS_KM (M-16a)


class IntegrityError(Exception):
    """A file that isn't what we expect. Standalone (not rain.IntegrityError) so this module loads without rain.py;
    rain.mrms_frames / glm_flashes let it propagate, so the case is refused either way."""


MISSING = -9999.0
# In-band PrecipRate codes. Primary source: NSSL's MRMS GRIB2 user tables, github.com/NOAA-National-Severe-Storms-Laboratory/
# mrms-support, GRIB2_TABLES/UserTable_MRMS_v12.{0,1,2}.csv line 55 (commit 3edf7c25, 2024-07-12; v12.2 file SHA-256
# ce73a093...2738), columns Missing / Range Folded / No Coverage: "209,6,1,PrecipRate,2-min,mm/hr,-1,n/a,-3". It matches the
# "Operational MRMS GRIB2 Tables" page (nssl.noaa.gov/projects/mrms/operational/tables.php, 410 from here on 1 Jan 2027) and
# pysteps' reader (masks -3). 0 is a valid "no rain" value (dry). Correctness doesn't depend on the exact codes: every negative
# value, listed or not, is mapped to MISSING, never a rate and never dry (ws8, #84).
PRECIPRATE_CODES = {-1.0: "missing", -3.0: "no coverage"}
PRECIPRATE_ID = (209, 6, 1)   # MRMS GRIB2 table: discipline 209 (MRMS), category 6 (precipitation), number 1 PrecipRate mm/h
KM_PER_DEG = 6371.0088 * math.pi / 180
UNITS_RE = re.compile(r"^seconds since (\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)\s*(?:Z|UTC)?$")


def _box(venue, half_km):
    """(lat_min, lat_max, lon_min, lon_max) in degrees, lon in -180..180, covering every point within half_km of venue."""
    la, lo = venue
    lo = lo - 360 if lo > 180 else lo  # a 0-360 venue longitude (ws12); grid longitudes are folded the same way
    dlat = half_km / KM_PER_DEG
    c = math.cos(math.radians(min(89.0, abs(la) + dlat)))
    dlon = half_km / (KM_PER_DEG * c)
    return la - dlat, la + dlat, lo - dlon, lo + dlon


def mrms_decoder(venue, radius_km=RAIN_RADIUS_KM):
    """A decode_mrms(bytes) for rain.mrms_frames that returns only the pixels in a box around venue (half-width radius_km plus
    one grid cell), plus 'valid_time' (epoch s) for rain.py to check against the file name."""
    import eccodes

    def decode(body):
        if body[:2] == b"\x1f\x8b":
            body = gzip.decompress(body)
        try:
            h = eccodes.codes_new_from_message(body)
        except Exception as e:
            raise IntegrityError("MRMS: not a GRIB message (%s)" % e)
        if h is None:
            raise IntegrityError("MRMS: not a GRIB message")
        try:
            return _read(h, body)
        except eccodes.CodesInternalError as e:
            raise IntegrityError("MRMS: GRIB key missing or unreadable (%s)" % e)
        finally:
            eccodes.codes_release(h)

    def _read(h, body):
        g = lambda k: eccodes.codes_get(h, k)  # a missing key (e.g. GRIB1 has no discipline) raises -> IntegrityError
        if len(body) != g("totalLength"):
            raise IntegrityError("MRMS: more than one message, or trailing bytes")
        pid = (g("discipline"), g("parameterCategory"), g("parameterNumber"))
        if pid != PRECIPRATE_ID:
            raise IntegrityError("MRMS: not PrecipRate (discipline/category/number %r)" % (pid,))
        if g("gridType") != "regular_ll" or g("jPointsAreConsecutive") != 0 or g("alternativeRowScanning") != 0:
            raise IntegrityError("MRMS: unexpected grid layout")
        ni, nj = g("Ni"), g("Nj")
        la1, lo1 = g("latitudeOfFirstGridPointInDegrees"), g("longitudeOfFirstGridPointInDegrees")
        di, dj = g("iDirectionIncrementInDegrees"), g("jDirectionIncrementInDegrees")
        isign = -1 if g("iScansNegatively") else 1
        jsign = 1 if g("jScansPositively") else -1
        valid = calendar.timegm((g("validityDate") // 10000, g("validityDate") // 100 % 100, g("validityDate") % 100,
                                 g("validityTime") // 100, g("validityTime") % 100, 0))
        eccodes.codes_set(h, "missingValue", MISSING)
        vals = eccodes.codes_get_values(h)
        if vals.size != ni * nj or not (di > 0 and dj > 0):
            raise IntegrityError("MRMS: grid size or increments don't match the values")
        grid = vals.reshape(nj, ni)
        lats = la1 + jsign * dj * np.arange(nj)
        lons = lo1 + isign * di * np.arange(ni)
        lons = np.where(lons > 180, lons - 360, lons)
        a, b, c, d = _box(venue, radius_km + math.hypot(di, dj) * KM_PER_DEG)
        rows = np.nonzero((lats >= a) & (lats <= b))[0]
        cols = np.nonzero((lons >= c) & (lons <= d))[0]
        sub = grid[np.ix_(rows, cols)]
        sub = np.where(sub < 0, MISSING, sub)  # -1 missing, -3 no coverage, any other negative: missing (PRECIPRATE_CODES)
        la_out = np.repeat(lats[rows], cols.size)
        lo_out = np.tile(lons[cols], rows.size)
        return {"lat": la_out.tolist(), "lon": lo_out.tolist(), "value": sub.ravel().tolist(), "valid_time": valid}

    return decode


def _attr(v, name):
    if name not in v.attrs:
        return None
    x = v.attrs[name]
    if isinstance(x, bytes):
        return x.decode()
    if isinstance(x, np.ndarray):
        if x.dtype.kind in "SO":
            return b"".join(x.tolist()).decode() if x.dtype.kind == "S" else str(x.tolist()[0])
        return x.tolist()[0] if x.size == 1 else x.tolist()
    return x.item() if isinstance(x, np.generic) else x


def _cf(v, fill_refuses, what):
    """CF-decode one variable: (values as float array, fill mask)."""
    raw = v[()]
    raw = np.atleast_1d(np.asarray(raw))
    uns = _attr(v, "_Unsigned")
    if isinstance(uns, str) and uns.lower() == "true" and raw.dtype.kind == "i":
        raw = raw.view(raw.dtype.str.replace("i", "u"))
    fill = _attr(v, "_FillValue")
    mask = np.zeros(raw.shape, bool)
    if fill is not None:
        f = np.asarray(fill, dtype=v.dtype)
        if isinstance(uns, str) and uns.lower() == "true" and f.dtype.kind == "i":
            f = f.view(f.dtype.str.replace("i", "u"))
        mask = raw == f
    if fill_refuses and mask.any():
        raise IntegrityError("GLM: fill value in %s" % what)
    out = raw.astype(np.float64)
    sf, ao = _attr(v, "scale_factor"), _attr(v, "add_offset")
    if sf is not None:
        out = out * float(sf)
    if ao is not None:
        out = out + float(ao)
    return out, mask


def _epoch_from_units(u):
    m = UNITS_RE.match((u or "").strip())
    if not m:
        raise IntegrityError("GLM: flash time units not 'seconds since ...': %r" % (u,))
    y, mo, d, hh, mi = (int(x) for x in m.groups()[:5])
    return calendar.timegm((y, mo, d, hh, mi, 0)) + float(m.group(6))


def decode_glm(body):
    """decode_glm(bytes) for rain.glm_flashes: {'flash_time', 'flash_lat', 'flash_lon', optional 'flash_quality_flag'}."""
    import h5py
    try:
        f = h5py.File(io.BytesIO(body), "r")
    except OSError as e:
        raise IntegrityError("GLM: not a NetCDF4/HDF5 file (%s)" % e)
    with f:
        need = ("flash_lat", "flash_lon", "flash_time_offset_of_first_event")
        if any(k not in f for k in need):
            raise IntegrityError("GLM: missing %s" % [k for k in need if k not in f])
        lat, _ = _cf(f["flash_lat"], True, "flash_lat")
        lon, _ = _cf(f["flash_lon"], True, "flash_lon")
        tv = f["flash_time_offset_of_first_event"]
        toff, _ = _cf(tv, True, "flash time")
        t = _epoch_from_units(_attr(tv, "units")) + toff
        out = {"flash_time": t.tolist(), "flash_lat": lat.tolist(), "flash_lon": lon.tolist()}
        if "flash_quality_flag" in f:
            q, qmask = _cf(f["flash_quality_flag"], False, "flash_quality_flag")
            out["flash_quality_flag"] = [1 if m else int(x) for x, m in zip(q.tolist(), qmask.tolist())]
    return out
