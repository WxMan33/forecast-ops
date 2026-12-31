"""Storm-relative sampling of environment fields (research only, local).

Every sample is taken on a regular local grid (x east, y north, km) at a point
placed relative to a storm, and only from "clean" cells: those farther than
buffer_km from any core echo (>= core_dbz).  This keeps storm-contaminated
model or analysis values (outflow, anvil shading, convective feedback) out of
the "environment".

Points, for a storm at centre c moving with vector m and with low-level
storm-relative inflow wind w (the wind relative to the storm, 0-1 km):
  ahead     c + d * m/|m|        where the storm is going
  inflow    c - d * w/|w|        where the low-level air feeding it comes from
  cold_pool c - d * m/|m|        behind the storm, where outflow sits
Distances are the caller's choice; defaults are in DEFAULTS.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
from scipy import ndimage

DEFAULTS = {"distance_km": 30.0, "radius_km": 15.0, "buffer_km": 20.0,
            "core_dbz": 35.0, "min_clean_frac": 0.5}


@dataclass(frozen=True)
class Grid:
    x0_km: float   # x of column 0
    y0_km: float   # y of row 0
    dx_km: float   # square cells

    def coords(self, shape):
        ny, nx = shape
        x = self.x0_km + self.dx_km * np.arange(nx)
        y = self.y0_km + self.dx_km * np.arange(ny)
        return np.meshgrid(x, y)


def _unit(vec):
    u, v = vec
    s = math.hypot(u, v)
    if s < 1e-6:
        return None
    return (u / s, v / s)


def points(centre, motion, sr_inflow, distance_km=DEFAULTS["distance_km"]):
    """Sampling points; a point is None when its direction is undefined (calm vector)."""
    cx, cy = centre
    out = {}
    m, w = _unit(motion), _unit(sr_inflow)
    out["ahead"] = None if m is None else (cx + distance_km * m[0], cy + distance_km * m[1])
    out["cold_pool"] = None if m is None else (cx - distance_km * m[0], cy - distance_km * m[1])
    out["inflow"] = None if w is None else (cx - distance_km * w[0], cy - distance_km * w[1])
    return out


def clean_mask(refl_dbz, grid: Grid, buffer_km=DEFAULTS["buffer_km"], core_dbz=DEFAULTS["core_dbz"]):
    """True where no core echo lies within buffer_km.  Missing reflectivity (NaN) is not clean."""
    core = np.nan_to_num(refl_dbz, nan=-99.0) >= core_dbz
    if not core.any():
        clean = np.ones(refl_dbz.shape, bool)
    else:
        dist_km = ndimage.distance_transform_edt(~core) * grid.dx_km
        clean = dist_km > buffer_km
    return clean & np.isfinite(refl_dbz)


def sample(field, refl_dbz, grid: Grid, point, radius_km=DEFAULTS["radius_km"],
           buffer_km=DEFAULTS["buffer_km"], core_dbz=DEFAULTS["core_dbz"],
           min_clean_frac=DEFAULTS["min_clean_frac"]):
    """Median of field over clean cells within radius_km of point.

    Returns (value, info).  value is NaN, with info["reason"], when the point is
    undefined, the disc leaves the grid, or too few clean cells remain.
    """
    if point is None:
        return float("nan"), {"reason": "undefined direction"}
    X, Y = grid.coords(field.shape)
    disc = (X - point[0]) ** 2 + (Y - point[1]) ** 2 <= radius_km ** 2
    if not disc.any():
        return float("nan"), {"reason": "outside grid"}
    ny, nx = field.shape
    xmax, ymax = grid.x0_km + grid.dx_km * (nx - 1), grid.y0_km + grid.dx_km * (ny - 1)
    if (point[0] - radius_km < grid.x0_km or point[0] + radius_km > xmax
            or point[1] - radius_km < grid.y0_km or point[1] + radius_km > ymax):
        return float("nan"), {"reason": "disc leaves grid"}
    ok = disc & clean_mask(refl_dbz, grid, buffer_km, core_dbz) & np.isfinite(field)
    frac = ok.sum() / disc.sum()
    info = {"clean_frac": float(frac), "n": int(ok.sum())}
    if frac < min_clean_frac:
        info["reason"] = "contaminated"
        return float("nan"), info
    return float(np.median(field[ok])), info
