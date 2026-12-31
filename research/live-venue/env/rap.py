"""RAP / HRRR GRIB2 point-profile reader (research only, local).

RAP and HRRR are CLEAR in ws11's register (rap-nodd, hrrr-nodd; credit "NOAA
RAP; no endorsement").  Every job that reads them must first pass
tools/licence/preflight.py check --strict-env.

The pressure-level files (RAP awp130pgrb, HRRR wrfprs) are on Lambert
conformal grids, and their winds are grid-relative (GRIB key
uvRelativeToGrid = 1).  They are rotated to earth-relative here; without it,
wind directions are wrong by n*(lon - LoV), several degrees at the domain edges.
"""
from __future__ import annotations

import math

import numpy as np

G = 9.80665


def rotate_to_earth(u_grid, v_grid, lon_deg, lov_deg, latin_deg):
    """Grid-relative to earth-relative winds on a tangent Lambert conformal grid."""
    n = math.sin(math.radians(latin_deg))
    dlon = (np.asarray(lon_deg) - lov_deg + 180.0) % 360.0 - 180.0
    a = np.radians(n * dlon)
    ca, sa = np.cos(a), np.sin(a)
    return ca * u_grid + sa * v_grid, -sa * u_grid + ca * v_grid


def nearest_index(lat2d, lon2d, lat, lon):
    """Index of the grid point nearest (lat, lon), by great-circle distance."""
    # haversine is periodic in longitude, so 0..360 and -180..180 grids both work
    la1, lo1 = np.radians(lat2d), np.radians(lon2d)
    la0, lo0 = math.radians(lat), math.radians(lon)
    d = np.sin((la1 - la0) / 2) ** 2 + np.cos(la0) * np.cos(la1) * np.sin((lo1 - lo0) / 2) ** 2
    j, i = np.unravel_index(np.argmin(d), d.shape)
    km = 2 * 6371.0 * math.asin(math.sqrt(float(d[j, i])))
    return int(j), int(i), km


def point_profile(path, lat, lon):
    """Profile at the grid point nearest (lat, lon) from a RAP/HRRR pressure-level file.

    Returns a dict of numpy arrays, surface first and pressure decreasing:
    p_hpa, z_msl_m, t_c, td_c, u, v (earth-relative, m/s), plus point metadata.
    Levels at or below ground (p >= surface pressure) are dropped.
    """
    import eccodes  # imported here so the pure functions test without eccodes

    want = {("gh", "isobaricInhPa"), ("t", "isobaricInhPa"), ("r", "isobaricInhPa"),
            ("u", "isobaricInhPa"), ("v", "isobaricInhPa"), ("sp", "surface"),
            ("orog", "surface"), ("2t", "heightAboveGround"), ("2d", "heightAboveGround"),
            ("10u", "heightAboveGround"), ("10v", "heightAboveGround")}
    vals, grid, idx = {}, None, None
    # NCEP packs each u/v pair into one GRIB message; without multi-field
    # support eccodes returns only the first field and every v is lost.
    eccodes.codes_grib_multi_support_on()
    with open(path, "rb") as f:
        while True:
            h = eccodes.codes_grib_new_from_file(f)
            if h is None:
                break
            try:
                key = (eccodes.codes_get(h, "shortName"), eccodes.codes_get(h, "typeOfLevel"))
                if key not in want:
                    continue
                lev = eccodes.codes_get(h, "level")
                if key[1] == "heightAboveGround" and lev not in (2, 10):
                    continue
                if eccodes.codes_get(h, "gridType") != "lambert":
                    raise ValueError(f"{path}: grid is {eccodes.codes_get(h, 'gridType')}, not lambert")
                if eccodes.codes_get(h, "Latin1InDegrees") != eccodes.codes_get(h, "Latin2InDegrees"):
                    raise ValueError(f"{path}: secant Lambert grid (Latin1 != Latin2); rotation assumes a tangent cone")
                if (key[0], key[1], lev) in vals:
                    raise ValueError(f"{path}: duplicate message {key[0]} {key[1]} {lev}")
                if idx is None:
                    ny, nx = eccodes.codes_get(h, "Ny"), eccodes.codes_get(h, "Nx")
                    la = eccodes.codes_get_array(h, "latitudes").reshape(ny, nx)
                    lo = eccodes.codes_get_array(h, "longitudes").reshape(ny, nx)
                    j, i, km = nearest_index(la, lo, lat, lon)
                    idx = j * nx + i
                    grid = {"lov": eccodes.codes_get(h, "LoVInDegrees"),
                            "latin": eccodes.codes_get(h, "Latin1InDegrees"),
                            "grid_lat": float(la[j, i]), "grid_lon": float(lo[j, i]), "dist_km": km,
                            "rel": eccodes.codes_get(h, "uvRelativeToGrid")}
                vals[(key[0], key[1], lev)] = float(eccodes.codes_get_double_element(h, "values", idx))
            finally:
                eccodes.codes_release(h)

    missing = sorted(k for k in [("sp", "surface", 0), ("orog", "surface", 0), ("2t", "heightAboveGround", 2),
                                 ("2d", "heightAboveGround", 2), ("10u", "heightAboveGround", 10),
                                 ("10v", "heightAboveGround", 10)] if k not in vals)
    if missing:
        raise KeyError(f"{path}: missing {missing}")
    levs = sorted({k[2] for k in vals if k[1] == "isobaricInhPa" and k[0] == "t"}, reverse=True)
    sp = vals[("sp", "surface", 0)] / 100.0
    rows = [(sp, vals[("orog", "surface", 0)], vals[("2t", "heightAboveGround", 2)] - 273.15,
             vals[("2d", "heightAboveGround", 2)] - 273.15,
             vals[("10u", "heightAboveGround", 10)], vals[("10v", "heightAboveGround", 10)])]
    for p in levs:
        if p >= sp:
            continue
        if any((c, "isobaricInhPa", p) not in vals for c in ("gh", "r", "u", "v")):
            raise KeyError(f"{path}: incomplete level {p} hPa")
        t_c = vals[("t", "isobaricInhPa", p)] - 273.15
        rh = min(max(vals[("r", "isobaricInhPa", p)], 1.0), 100.0)
        rows.append((float(p), vals[("gh", "isobaricInhPa", p)], t_c, dewpoint_from_rh(t_c, rh),
                     vals[("u", "isobaricInhPa", p)], vals[("v", "isobaricInhPa", p)]))
    if len(rows) < 2:
        raise ValueError(f"{path}: no isobaric level above the surface")
    a = np.array(rows)
    u, v = a[:, 4], a[:, 5]
    if grid["rel"] == 1:
        u, v = rotate_to_earth(u, v, grid["grid_lon"], grid["lov"], grid["latin"])
    return {"p_hpa": a[:, 0], "z_msl_m": a[:, 1], "t_c": a[:, 2], "td_c": a[:, 3], "u": u, "v": v,
            "meta": grid}


def dewpoint_from_rh(t_c, rh_pct):
    """Dewpoint (deg C) from temperature and RH over water (Bolton 1980 saturation vapour pressure)."""
    es = 6.112 * math.exp(17.67 * t_c / (t_c + 243.5))
    e = es * rh_pct / 100.0
    x = math.log(e / 6.112)
    return 243.5 * x / (17.67 - x)
