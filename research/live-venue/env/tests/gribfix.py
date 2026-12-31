"""Synthetic Lambert-conformal GRIB2 files for rap.point_profile tests (no real data).

Messages are built with eccodes from its generic GRIB2 sample switched to grid
template 3.30. NCEP packs u and v into ONE message (sections 4-7 repeated);
pair() reproduces that by splicing two single-field messages.
"""
from __future__ import annotations

import struct

import numpy as np

NX, NY = 6, 5
GRID = {"lat1": 38.0, "lon1": 270.0, "lov": 265.0, "latin": 25.0, "dx": 13545.0}

# (shortName, typeOfLevel) -> (discipline, category, number, surface type, scale)
PARAMS = {
    ("gh", "isobaricInhPa"): (0, 3, 5, 100), ("t", "isobaricInhPa"): (0, 0, 0, 100),
    ("r", "isobaricInhPa"): (0, 1, 1, 100), ("u", "isobaricInhPa"): (0, 2, 2, 100),
    ("v", "isobaricInhPa"): (0, 2, 3, 100), ("sp", "surface"): (0, 3, 0, 1),
    ("orog", "surface"): (0, 3, 5, 1), ("2t", "heightAboveGround"): (0, 0, 0, 103),
    ("2d", "heightAboveGround"): (0, 0, 6, 103), ("10u", "heightAboveGround"): (0, 2, 2, 103),
    ("10v", "heightAboveGround"): (0, 2, 3, 103),
}


def message(short, tol, level, value, uv_rel=1, latin2=None, grid_type="lambert"):
    """One GRIB2 message with a constant field `value`."""
    import eccodes
    h = eccodes.codes_grib_new_from_samples("GRIB2")
    try:
        if grid_type == "lambert":
            eccodes.codes_set(h, "gridDefinitionTemplateNumber", 30)
            for k, v in (("Nx", NX), ("Ny", NY), ("latitudeOfFirstGridPointInDegrees", GRID["lat1"]),
                         ("longitudeOfFirstGridPointInDegrees", GRID["lon1"]), ("LaDInDegrees", GRID["latin"]),
                         ("LoVInDegrees", GRID["lov"]), ("Latin1InDegrees", GRID["latin"]),
                         ("Latin2InDegrees", GRID["latin"] if latin2 is None else latin2),
                         ("DxInMetres", GRID["dx"]), ("DyInMetres", GRID["dx"])):
                eccodes.codes_set(h, k, v)
        else:
            for k, v in (("Ni", NX), ("Nj", NY)):
                eccodes.codes_set(h, k, v)
        eccodes.codes_set(h, "resolutionAndComponentFlags", 8 if uv_rel else 0)
        disc, cat, num, sfc = PARAMS[(short, tol)]
        eccodes.codes_set(h, "discipline", disc)
        eccodes.codes_set(h, "parameterCategory", cat)
        eccodes.codes_set(h, "parameterNumber", num)
        eccodes.codes_set(h, "typeOfFirstFixedSurface", sfc)
        if sfc == 100:
            eccodes.codes_set(h, "scaleFactorOfFirstFixedSurface", 0)
            eccodes.codes_set(h, "scaledValueOfFirstFixedSurface", int(level * 100))
        elif sfc == 103:
            eccodes.codes_set(h, "scaleFactorOfFirstFixedSurface", 0)
            eccodes.codes_set(h, "scaledValueOfFirstFixedSurface", int(level))
        eccodes.codes_set_values(h, np.full(NX * NY, float(value)))
        return eccodes.codes_get_message(h)
    finally:
        eccodes.codes_release(h)


def _sections(msg):
    """Split a single-field GRIB2 message into (section0, [(num, bytes), ...])."""
    out, i = [], 16
    while msg[i:i + 4] != b"7777":
        n = struct.unpack(">I", msg[i:i + 4])[0]
        out.append((msg[i + 4], msg[i:i + n]))
        i += n
    return msg[:16], out


def pair(m1, m2):
    """One message holding both fields, sections 4-7 repeated (as NCEP packs u and v)."""
    s0, a = _sections(m1)
    _, b = _sections(m2)
    head = b"".join(x for n, x in a if n < 4)
    body = b"".join(x for n, x in a if n >= 4) + b"".join(x for n, x in b if n >= 4)
    total = 16 + len(head) + len(body) + 4
    s0 = s0[:8] + struct.pack(">Q", total)
    return s0 + head + body + b"7777"


def rap_like(path, levels=(1000, 925, 850, 700, 500, 300), sp_hpa=950.0, ug=10.0, vg=0.0,
             uv_rel=1, drop=(), packed=True, latin2=None, grid_type="lambert", duplicate=None):
    """Write a small RAP-like pressure-level file.

    drop: keys (short, tol, level) to leave out; duplicate: one key to write twice.
    Isobaric t falls 6.5 K/km from 290 K at 1000 hPa (heights from a fixed table).
    """
    z = {1000: 110, 925: 760, 850: 1460, 700: 3010, 500: 5570, 300: 9160}
    kw = dict(uv_rel=uv_rel, latin2=latin2, grid_type=grid_type)
    msgs = []

    def add(short, tol, level, value):
        if (short, tol, level) not in drop:
            msgs.append(((short, tol, level), message(short, tol, level, value, **kw)))

    add("sp", "surface", 0, sp_hpa * 100)
    add("orog", "surface", 0, 500.0)
    add("2t", "heightAboveGround", 2, 293.15)
    add("2d", "heightAboveGround", 2, 283.15)
    for lev in levels:
        add("gh", "isobaricInhPa", lev, z[lev])
        add("t", "isobaricInhPa", lev, 290.0 - 6.5 * z[lev] / 1000)
        add("r", "isobaricInhPa", lev, 70.0)
    out = [m for _, m in msgs]
    for su, sv, tol, lev in [("10u", "10v", "heightAboveGround", 10)] + \
            [("u", "v", "isobaricInhPa", L) for L in levels]:
        mu = None if (su, tol, lev) in drop else message(su, tol, lev, ug, **kw)
        mv = None if (sv, tol, lev) in drop else message(sv, tol, lev, vg, **kw)
        if packed and mu and mv:
            out.append(pair(mu, mv))
        else:
            out += [m for m in (mu, mv) if m]
    if duplicate is not None:
        out.append(message(*duplicate, 1.0, **kw))
    with open(path, "wb") as f:
        f.write(b"".join(out))
    return path
