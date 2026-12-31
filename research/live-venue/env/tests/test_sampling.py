"""Storm-relative sampling checks on synthetic grids (no real data)."""
import math
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sampling import Grid, clean_mask, points, sample  # noqa: E402

G = Grid(-100.0, -100.0, 1.0)          # 201 x 201 km, 1 km cells
SHAPE = (201, 201)
X, Y = G.coords(SHAPE)


def storm(cx=0.0, cy=0.0, r=5.0, dbz=50.0):
    refl = np.full(SHAPE, 0.0)
    refl[(X - cx) ** 2 + (Y - cy) ** 2 <= r ** 2] = dbz
    return refl


def test_point_geometry():
    p = points((0, 0), motion=(10, 0), sr_inflow=(0, 5), distance_km=30)
    assert p["ahead"] == pytest.approx((30, 0))
    assert p["cold_pool"] == pytest.approx((-30, 0))
    # storm-relative wind blowing toward +y: the air comes from the south
    assert p["inflow"] == pytest.approx((0, -30))
    # diagonal inflow toward the north-east comes from the south-west, on both axes
    q = points((10, 20), motion=(0, -7), sr_inflow=(3, 4), distance_km=10)
    assert q["inflow"] == pytest.approx((4, 12))
    assert q["ahead"] == pytest.approx((10, 10)) and q["cold_pool"] == pytest.approx((10, 30))


def test_calm_vectors_give_undefined_points():
    p = points((0, 0), motion=(0, 0), sr_inflow=(0, 0))
    assert p == {"ahead": None, "cold_pool": None, "inflow": None}
    v, info = sample(np.zeros(SHAPE), storm(), G, p["ahead"])
    assert math.isnan(v) and info["reason"] == "undefined direction"


def test_clean_mask_buffer():
    m = clean_mask(storm(r=5), G, buffer_km=20)
    assert not m[100, 100 + 20]      # 20 km from centre, 15 km from core edge
    assert m[100, 100 + 30]          # 25 km from core edge
    refl = storm()
    refl[0, 0] = np.nan
    assert not clean_mask(refl, G)[0, 0]   # missing radar is not clean


def test_east_west_gradient_sampled_on_the_right_side():
    field = X.copy()                 # value = x in km
    p = points((0, 0), motion=(10, 0), sr_inflow=(0, 5), distance_km=50)
    ahead, _ = sample(field, storm(), G, p["ahead"])
    behind, _ = sample(field, storm(), G, p["cold_pool"])
    assert ahead == pytest.approx(50, abs=0.5) and behind == pytest.approx(-50, abs=0.5)


def test_contamination_is_excluded():
    field = np.full(SHAPE, 1.0)
    refl = storm()
    # a second storm 50 km east: its cells carry a contaminated value
    refl2 = storm(cx=50)
    refl = np.maximum(refl, refl2)
    field[(X - 50) ** 2 + Y ** 2 <= 25 ** 2] = 99.0
    v, info = sample(field, refl, G, (40, 30), radius_km=15, buffer_km=20)
    assert v == 1.0 and info["clean_frac"] < 1.0
    v2, info2 = sample(field, refl, G, (50, 0), radius_km=15)
    assert math.isnan(v2) and info2["reason"] == "contaminated"


def test_disc_leaving_grid_is_refused():
    v, info = sample(np.zeros(SHAPE), storm(), G, (95, 0), radius_km=15)
    assert math.isnan(v) and info["reason"] == "disc leaves grid"
